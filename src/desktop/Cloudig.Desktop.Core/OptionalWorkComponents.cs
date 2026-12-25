using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text.Json;

namespace Cloudig.Desktop.Core;

/// <summary>Immutable optional PROGRAM files, not a persistent cache. Only the
/// the host can manage additional files. A work cannot supply a download URL.
/// Installed files travel in app; incomplete bytes belong to this run's cache.</summary>
public sealed partial class OptionalWorkComponents : IAsyncDisposable
{
    public const string Route = "/runtime/optional/";
    private const string Headers = "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n";
    private sealed record Entry(string Component, string File, Uri Url, long Bytes, string Sha256, string Mime);
    private readonly string _app, _staging;
    private readonly Dictionary<string, Entry> _entries = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, Lazy<Task<string>>> _loads = new(StringComparer.Ordinal);
    private readonly PersonalWorkComponents _personal;
    private readonly JsonElement _components;
    private readonly JsonElement _libraries;
    private readonly bool _deviceReady;
    private readonly HashSet<string> _reserved=new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string,byte> _sessionFiles = new(StringComparer.Ordinal);
    private readonly VerifiedDownloadClient _download;
    private readonly CancellationTokenSource _stop = new();
    private bool _closed;

    public OptionalWorkComponents(string app, string cache, HttpClient? http = null, string? catalogJson = null, string? device = null, string? key = null)
    {
        _app = Path.GetFullPath(app);
        _staging = Path.Combine(Path.GetFullPath(cache), "WorkComponents", Guid.NewGuid().ToString("N"));
        _download = new VerifiedDownloadClient(http, PublicComponentUri);
        using var stream = catalogJson is null ? typeof(OptionalWorkComponents).Assembly.GetManifestResourceStream("Cloudig.OptionalWorkComponents.json") : null;
        using var catalog = catalogJson is null ? JsonDocument.Parse(stream ?? throw new InvalidDataException("Missing component catalog.")) : JsonDocument.Parse(catalogJson);
        _components=catalog.RootElement.GetProperty("components").Clone();
        using var input=typeof(OptionalWorkComponents).Assembly.GetManifestResourceStream("Cloudig.WorkLibraries.json")!;
        using var builtIn=JsonDocument.Parse(input);
        _libraries=builtIn.RootElement.Clone();
        _personal=new PersonalWorkComponents(_app,_staging,device,key);
        _deviceReady=device is null||key is not null;
        foreach(var lib in _libraries.GetProperty("libraries").EnumerateArray())Reserve(lib);
        foreach (var component in _components.EnumerateArray())
        {
            foreach(var part in component.GetProperty("files").EnumerateArray()) Reserve(part);
            if (component.TryGetProperty("delivery", out var delivery) && delivery.GetString() == "bundled") continue;
            var id = component.GetProperty("id").GetString()!;
            foreach (var file in component.GetProperty("files").EnumerateArray())
            {
                var name = file.GetProperty("file").GetString()!;
                if (!PlainSegments(id) || id.Contains('/') || !PlainSegments(name)) throw new InvalidDataException("Invalid component catalog path.");
                var entry = new Entry(id, name, new Uri(file.GetProperty("url").GetString()!), file.GetProperty("bytes").GetInt64(), file.GetProperty("sha256").GetString()!, file.GetProperty("mime").GetString()!);
                if (!PublicComponentUri(entry.Url) || entry.Mime.Contains('\r') || entry.Mime.Contains('\n')) throw new InvalidDataException("Invalid component catalog source.");
                _entries.Add(Route + id + "/" + name, entry);
            }
        }
    }
    private void Reserve(JsonElement part) {
        if(part.TryGetProperty("aliases",out var addresses))
            foreach(var item in addresses.EnumerateArray())_reserved.Add(item.GetString()!);
        if(part.TryGetProperty("url",out var url))_reserved.Add(url.GetString()!);
    }
    private static bool PlainSegments(string value) => value.Length > 0 && value.Split('/').All(part => part is not ("" or "." or "..") && part.IndexOfAny(Path.GetInvalidFileNameChars()) < 0 && !part.EndsWith('.') && !part.EndsWith(' '));
    internal static bool PublicComponentUri(Uri uri) => uri.Scheme == "https" && uri.IsDefaultPort && uri.UserInfo.Length == 0 && uri.Host is
        "cdn.jsdelivr.net" or "cdn.tailwindcss.com" or "cdnjs.cloudflare.com" or "raw.githubusercontent.com" or "fonts.gstatic.com" or "www.apache.org" or "tfhub.dev" or "www.kaggle.com" or "storage.googleapis.com";
    public static bool Handles(string address) => Uri.TryCreate(address, UriKind.Absolute, out var uri) && uri.Scheme == "https" && uri.IsDefaultPort && uri.UserInfo.Length == 0 && uri.Host == "cloudig.local" && uri.AbsolutePath.StartsWith(Route, StringComparison.Ordinal);

    public async Task<LocalFileResponse> OpenAsync(string address, string method, bool explicitInstall = false, bool temporary = false)
    {
        if (_closed) return new(null, 503, "Component service closed", Headers);
        if (!Handles(address))return new(null,404,"Not Found",Headers);
        var path=Uri.UnescapeDataString(new Uri(address).AbsolutePath);
        if(path==Route+"catalog")return method=="GET"
            ? new(new MemoryStream(_personal.Catalog(),false),200,"OK",Headers+"Content-Type: application/json\r\n")
            : new(null,405,"Read only",Headers);
        if(path.StartsWith(Route+"personal-",StringComparison.Ordinal)&&path.EndsWith("/content",StringComparison.Ordinal)){
            try{return _personal.Read(path[Route.Length..^8],method,Headers);}
            catch(Exception e)when(e is IOException or UnauthorizedAccessException or InvalidDataException){return new(null,409,"Personal component changed",Headers);}
        }
        if (!_entries.TryGetValue(path,out var entry)) return new(null,404,"Not Found",Headers);
        if (_personal.Disabled(entry.Component)) return new(null,403,"Disabled",Headers);
        if (method is not ("GET" or "HEAD") && !(method == "POST" && explicitInstall)) return new(null, 405, "Method Not Allowed", Headers);
        var target = Path.Combine(_app, "optional-components", entry.Component, entry.File.Replace('/', Path.DirectorySeparatorChar));
        // A session copy lives only in our cache, flat and content addressed.
        var session = Path.Combine(_staging, entry.Sha256.ToLowerInvariant() + ".component");
        FileStream? stream = null;
        try
        {
            VerifiedDownloadClient.PlainPath(target);
            VerifiedDownloadClient.PlainPath(session);
            if (!File.Exists(target) && (method != "POST" || temporary) && (temporary || File.Exists(session))) target = session;
            if (method == "POST")
            {
                if(target==session)_sessionFiles.TryAdd(session,0);
                var load = _loads.GetOrAdd(target, _ => new Lazy<Task<string>>(() => InstallAsync(entry, target, session)));
                try { await load.Value; return new(null, 204, "No Content", Headers); }
                finally { _loads.TryRemove(new KeyValuePair<string, Lazy<Task<string>>>(target, load)); }
            }
            // A preview may be mounted by scrolling. Neither probing nor reading
            // a local component ever implies permission to fetch it.
            if (!File.Exists(target)) return new(null, 404, "Not installed", Headers);
            var headers = Headers + (target == session ? "X-Cloudig-Delivery: session\r\n" : "X-Cloudig-Delivery: installed\r\n") + $"Content-Type: {entry.Mime}\r\nContent-Length: {entry.Bytes}\r\n";
            if (method == "HEAD") return new(null, 200, "OK", headers);
            stream = new FileStream(target, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
            if (stream.Length != entry.Bytes || !Convert.ToHexString(await SHA256.HashDataAsync(stream, _stop.Token)).Equals(entry.Sha256, StringComparison.OrdinalIgnoreCase))
                return new(null, 409, "Local component differs", Headers);
            stream.Position = 0;
            var result = new LocalFileResponse(stream, 200, "OK", headers);
            stream = null;
            return result;
        }
        catch (InvalidDataException) { return new(null, 422, "Component verification failed", Headers); }
        catch (UnauthorizedAccessException) { return new(null, 403, "Component path not accessible", Headers); }
        catch (Exception error) when (error is IOException or HttpRequestException or OperationCanceledException)
        {
            return new(null, 503, "Optional component unavailable", Headers);
        }
        finally { stream?.Dispose(); }
    }
    private async Task<string> InstallAsync(Entry entry, string target, string session)
    {
        if (target != session && File.Exists(session) && !File.Exists(target))
        {
            // Saving after a preview works offline. Verify precisely the stream being copied.
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            VerifiedDownloadClient.PlainPath(target);
            var temp = target + "." + Guid.NewGuid().ToString("N") + ".part";
            try {
                await using (var input = File.OpenRead(session)) {
                    if (input.Length != entry.Bytes || !Convert.ToHexString(await SHA256.HashDataAsync(input, _stop.Token)).Equals(entry.Sha256, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("Session component differs");
                    input.Position = 0;
                    await using var output = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None);
                    await input.CopyToAsync(output, _stop.Token);
                }
                File.Move(temp, target, false); return target;
            } finally { if (File.Exists(temp)) { VerifiedDownloadClient.PlainPath(temp); File.Delete(temp); } }
        }
        // This is beside web/engine, not in the user's cache or business records.
        var result = await _download.SaveAsync(entry.Url, entry.Bytes, entry.Sha256, Path.GetDirectoryName(target)!, Path.GetFileName(target), null, _stop.Token, _staging);
        return result.Path;
    }
    public async ValueTask DisposeAsync()
    {
        if (_closed) return; _closed = true;
        _stop.Cancel();
        foreach (var task in _loads.Values.Where(item => item.IsValueCreated)) { try { await task.Value; } catch (Exception) { /* cancellation/failure already surfaced to the caller */ } }
        _personal.Close();
        if (Directory.Exists(_staging)) { VerifiedDownloadClient.PlainPath(_staging);
            foreach (var session in _sessionFiles.Keys) {
                if (File.Exists(session)) { VerifiedDownloadClient.PlainPath(session); File.Delete(session); }
            }
            Directory.Delete(_staging, recursive: false); }
        _stop.Dispose();
    }
}
