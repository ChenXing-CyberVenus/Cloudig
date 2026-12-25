using System.Diagnostics;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Cloudig.Desktop.Core;

// A cache is a disposable session, never an authority on Library data.
public sealed class WebViewCacheSession
{
    private sealed record Owner(string Schema, int HostPid, long HostStarted, int? BrowserPid, long? BrowserStarted, bool BrowserStartedKnown);
    private const string Schema = "cloudig/webview-cache/1.0.0";
    private readonly string _directory;
    private Owner _owner;
    public string ProfileRoot => Path.Combine(_directory, "profile");
    public bool Registered => _owner.BrowserStartedKnown;

    private WebViewCacheSession(string directory, Owner owner) { _directory = directory; _owner = owner; }

    public static WebViewCacheSession Create(string root)
    {
        Directory.CreateDirectory(root);
        Plain(root); // Keep the existing storage policy. Cleanup applies stricter ancestry checks.
        using var process = Process.GetCurrentProcess();
        var current = new Owner(Schema, process.Id, process.StartTime.ToUniversalTime().Ticks, null, null, false);
        var target = Path.Combine(root, $"w_{Guid.NewGuid():N}");
        Directory.CreateDirectory(target);
        var session = new WebViewCacheSession(target, current);
        session.WriteOwner();
        return session;
    }

    // Only run before starting this instance's first browser. Old sessions may
    // have stopped after writing the host identity but before registering a PID.
    public static int CollectAbandoned(string root, CancellationToken token) =>
        CollectAbandoned(root, token, NoWebViewProcesses);

    internal static int CollectAbandoned(string root, CancellationToken token, Func<bool> noWebViewProcesses)
    {
        if (!Directory.Exists(root)) return 0;
        CheckParents(root);
        int retained = 0;
        bool? noBrowser = null;
        foreach (var directory in Directory.EnumerateDirectories(root))
        {
            token.ThrowIfCancellationRequested();
            if (!Regex.IsMatch(Path.GetFileName(directory), @"^w_[0-9a-f]{32}\z", RegexOptions.CultureInvariant)) continue;
            try
            {
                var owner = ReadOwner(directory);
                if (owner is null || !Exited(owner.HostPid, owner.HostStarted)) continue;
                if (owner is { BrowserPid: int pid, BrowserStarted: long ticks })
                {
                    if (!Exited(pid, ticks)) { retained++; continue; }
                }
                else if (Directory.Exists(Path.Combine(directory, "profile")) && !(noBrowser ??= noWebViewProcesses()))
                {
                    retained++;
                    continue;
                }
                RemoveSession(directory, owner, token);
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException) { retained++; }
        }
        return retained;
    }

    private static bool NoWebViewProcesses()
    {
        try
        {
            var processes = Process.GetProcessesByName("msedgewebview2");
            foreach (var process in processes) process.Dispose();
            return processes.Length == 0;
        }
        catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or InvalidOperationException or NotSupportedException) { return false; }
    }

    private static Owner? ReadOwner(string directory)
    {
        Plain(directory);
        var file = Path.Combine(directory, "owner.json");
        Plain(file);
        if (new FileInfo(file).Length > 2048) return null;
        using var data = JsonDocument.Parse(File.ReadAllBytes(file));
        var root = data.RootElement;
        if (root.ValueKind != JsonValueKind.Object || root.EnumerateObject().Count() != 6 ||
            !root.TryGetProperty("BrowserStartedKnown", out var known) || !root.TryGetProperty("BrowserPid", out _) ||
            !root.TryGetProperty("BrowserStarted", out _) || known.ValueKind is not (JsonValueKind.True or JsonValueKind.False)) return null;
        var o = root.Deserialize<Owner>();
        if (o is not { Schema: Schema, HostPid: > 0, HostStarted: > 0 } || o.HostStarted > DateTime.UtcNow.Ticks) return null;
        if (o.BrowserStartedKnown)
            return o.BrowserPid is > 0 && o.BrowserStarted >= o.HostStarted && o.BrowserStarted <= DateTime.UtcNow.Ticks ? o : null;
        return o is { BrowserPid: null, BrowserStarted: null } ? o : null;
    }

    public void RegisterBrowser(int pid)
    {
        using var process = Process.GetProcessById(pid);
        _owner = _owner with { BrowserPid = pid, BrowserStarted = process.StartTime.ToUniversalTime().Ticks, BrowserStartedKnown = true };
        WriteOwner();
    }

    // BrowserProcessExited can precede release of a transient metrics handle.
    // Keep the receipt until the final successful deletion, even across retries.
    public async Task<bool> RemoveAfterExitAsync(bool browserExited, Action<WebViewEvent>? observe = null)
    {
        if (!browserExited && Directory.Exists(ProfileRoot)) return false;
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                if (_owner.BrowserPid is { } pid && (_owner.BrowserStarted is not { } ticks || !Exited(pid, ticks)))
                    throw new IOException("Browser process is still releasing its profile.");
                await Task.Run(() => RemoveSession(_directory, _owner, CancellationToken.None)).ConfigureAwait(false);
                if (attempt > 0) observe?.Invoke(WebViewEvent.CacheRecovered);
                return true;
            }
            catch (Exception error) when (attempt < 4 && error is IOException or UnauthorizedAccessException)
            {
                if (attempt == 0) observe?.Invoke(WebViewEvent.CacheBusy);
                await Task.Delay(75 << attempt).ConfigureAwait(false);
            }
        }
    }

    public (long Bytes, int Files) Footprint()
    {
        long bytes = 0;
        int files = 0;
        if (Directory.Exists(ProfileRoot))
            foreach (var file in Directory.EnumerateFiles(ProfileRoot, "*", new EnumerationOptions { RecurseSubdirectories = true, AttributesToSkip = FileAttributes.ReparsePoint }))
            { bytes += new FileInfo(file).Length; files++; }
        return (bytes, files);
    }

    private void WriteOwner()
    {
        var temporary = Path.Combine(_directory, "owner.next");
        using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            JsonSerializer.Serialize(stream, _owner);
        File.Move(temporary, Path.Combine(_directory, "owner.json"), true);
    }

    private static bool Exited(int pid, long start)
    {
        try { using var process = Process.GetProcessById(pid); return process.HasExited || process.StartTime.ToUniversalTime().Ticks != start; }
        catch (ArgumentException) { return true; }
        catch (InvalidOperationException) { return true; }
        catch (System.ComponentModel.Win32Exception) { return false; }
    }

    internal static void CheckParents(string directory)
    {
        for (var p = new DirectoryInfo(directory); p != null; p = p.Parent)
            if ((p.Attributes & FileAttributes.ReparsePoint) != 0) throw new IOException("Linked directory.");
    }

    private static void Plain(string path)
    {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) throw new IOException("Cache contains a link.");
    }

    private static void RemoveSession(string directory, Owner owner, CancellationToken token)
    {
        CheckParents(directory);
        if (ReadOwner(directory) != owner) throw new IOException("Session ownership changed.");
        var files = new List<string>();
        var dirs = new List<string>();
        void Walk(string dir, int depth)
        {
            if (depth > 64) throw new IOException("Unexpected cache depth.");
            foreach (var entry in Directory.EnumerateFileSystemEntries(dir))
            {
                token.ThrowIfCancellationRequested();
                Plain(entry);
                var name = Path.GetFileName(entry);
                if (depth == 0 && name == "owner.json") continue;
                if ((depth == 0 && name != "profile") || (depth == 1 && name != "EBWebView") ||
                    (depth < 2 && !Directory.Exists(entry)))
                    throw new IOException("Unexpected session entry.");
                if (Directory.Exists(entry)) Walk(entry, depth + 1);
                else
                {
                    if (!owner.BrowserStartedKnown)
                    {
                        using var check = File.Open(entry, FileMode.Open, FileAccess.Read, FileShare.None);
                    }
                    files.Add(entry);
                }
            }
            if (depth != 0) dirs.Add(dir);
        }
        Walk(directory, 0);
        token.ThrowIfCancellationRequested();
        if (ReadOwner(directory) != owner) throw new IOException("Session ownership changed.");
        foreach (var path in files) { Plain(path); File.Delete(path); }
        foreach (var dir in dirs) { Plain(dir); Directory.Delete(dir); }
        File.Delete(Path.Combine(directory, "owner.json"));
        Directory.Delete(directory);
    }
}
