using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Cloudig.Desktop.Core;

public sealed record UpdatePart(string Hash, int Size);
public sealed record UpdateFile(string Name, string Hash, int Size, UpdatePart[] Parts);
public sealed record UpdateBatch(int Format, string Host, string Baseline, int Sequence, long Expires, string Source,
    string Zh, string En, UpdateFile[] Files);
internal sealed record SignedBatch(string Id, byte[] Envelope, UpdateBatch Batch);
public sealed record ComponentView(string Status, int Active, int Sequence = 0, long Bytes = 0,
    string[]? Groups = null, string? Zh = null, string? En = null, string? Ticket = null,
    string? Code = null, string? Chrome = null);
internal sealed record BatchEnvelope(byte[] Payload, byte[] Signature);

public sealed partial class CompatibilityUpdates
{
    private const int MiB = 1024 * 1024;
    private const int ManifestLimit = 128 * 1024;
    private static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase, AllowDuplicateProperties = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow, RespectNullableAnnotations = true,
        RespectRequiredConstructorParameters = true, MaxDepth = 12
    };
    internal static readonly string[] Slots = JsonSerializer.Deserialize<string[]>(
        typeof(CompatibilityUpdates).Assembly.GetManifestResourceStream("Cloudig.CompatibilitySlots.json")!)!;
    private static readonly HttpClient Client = new(new HttpClientHandler
    {
        AllowAutoRedirect = false, UseCookies = false, AutomaticDecompression = DecompressionMethods.None
    });
    private readonly string _pin, _version, _base, _home;
    private readonly Func<string,int,CancellationToken,Task<byte[]>> _fetch;
    private readonly Lazy<string> _baseline;
    internal Func<string,long> FreeSpace {get;init;}=root=>new DriveInfo(Path.GetPathRoot(root)!).AvailableFreeSpace;

    // Regular builds have exactly one embedded trust anchor. No device setting,
    // environment variable or web command can replace it or select another server.
    public static CompatibilityUpdates? Open(string root, string device, string host)
    {
        using var key = typeof(CompatibilityUpdates).Assembly.GetManifestResourceStream("Cloudig.CompatibilityPublic.pem");
        if (key is null) return null;
        using var reader = new StreamReader(key);
        return new(root,device,host,reader.ReadToEnd(),null);
    }

    internal CompatibilityUpdates(string root,string device,string host,string pin,
        Func<string,int,CancellationToken,Task<byte[]>>? fetch)
    {
        _base = root; _pin = pin; _version = host;
        _home = Path.Combine(device,"compatibility",host+"-"+Hash(Encoding.UTF8.GetBytes(pin.Trim()))[..12]);
        _fetch = fetch ?? GitHubAsync;
        _baseline = new(() => Hash(Encoding.UTF8.GetBytes(string.Join('\n',Slots.Select(n => FileHash(Path.Combine(root,n)))))));
    }

    // Select by the original 45 bundled files, never by the active update. Blocks
    // are shared across baselines. The signed baseline is still required on read.
    public int RequestedBlocks => Volatile.Read(ref _requestedBlocks);
    public int FallbackReads => Volatile.Read(ref _fallbackReads);
    private int _fallbackReads;
    private int _requestedBlocks;
    private async Task<byte[]> FetchAsync(string path,int limit,CancellationToken token)
    {
        if(path!="latest.json") Interlocked.Increment(ref _requestedBlocks);
        return await _fetch(path,limit,token);
    }
    private Task<byte[]> GitHubAsync(string path,int limit,CancellationToken token)
    {
        var relative=path=="latest.json" ? _baseline.Value+"/latest.json" : path;
        return DownloadAsync(Client,$"{_version}/{relative}",limit,token,()=>Interlocked.Increment(ref _fallbackReads));
    }

    internal static async Task<byte[]> DownloadAsync(HttpClient client,string relative,int limit,CancellationToken token,Action? usedFallback=null)
    {
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromSeconds(limit==ManifestLimit ? 12 : 45));
        var stop=timeout.Token;
        for(var attempt=0;;attempt++)
        {
            var delay=TimeSpan.FromMilliseconds(350*(1<<attempt)+Random.Shared.Next(150));
            try
            {
                // One anonymous Contents API request after two transient failures
                // on raw. Same repository, ref and file. No redirects or credentials.
                const string repo="ChenXing-CyberVenus/Cloudig";
                var api=attempt==2;
                using var request=new HttpRequestMessage(HttpMethod.Get,api
                    ? $"https://api.github.com/repos/{repo}/contents/{relative}?ref=compat-v1"
                    : $"https://raw.githubusercontent.com/{repo}/compat-v1/{relative}");
                request.Headers.UserAgent.ParseAdd("Cloudig-ComponentUpdater/1");
                if(api)request.Headers.Accept.ParseAdd("application/vnd.github.raw+json");
                using var response=await client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,stop);
                if(response.StatusCode==HttpStatusCode.OK)
                {
                    await response.Content.LoadIntoBufferAsync(limit,stop);
                    var bytes=await response.Content.ReadAsByteArrayAsync(stop);
                    if(api)usedFallback?.Invoke();
                    return bytes;
                }
                var retry=response.Headers.RetryAfter;
                var minimum=retry?.Delta ?? (retry?.Date-DateTimeOffset.UtcNow);
                if(attempt>=3 || response.StatusCode is not (HttpStatusCode.RequestTimeout or
                    HttpStatusCode.BadGateway or HttpStatusCode.ServiceUnavailable or HttpStatusCode.GatewayTimeout
                    or HttpStatusCode.InternalServerError) || minimum>TimeSpan.FromSeconds(5))
                    throw new HttpRequestException("Component download failed.",null,response.StatusCode);
                if(minimum is {} wait && wait>delay) delay=wait;
            }
            catch(HttpRequestException e) when (attempt<3 && e.StatusCode==null &&
                e.HttpRequestError is HttpRequestError.ConnectionError or HttpRequestError.ResponseEnded or HttpRequestError.NameResolutionError)
            { /* Retry only transient reads, inside the original deadline. */ }
            await Task.Delay(delay,stop);
        }
    }

    internal static string Hash(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));
    private static string FileHash(string file)
    {
        using var stream = File.OpenRead(file);
        return Convert.ToHexStringLower(SHA256.HashData(stream));
    }
    private static bool Digest(string? value, int count = 64) =>
        value?.Length == count && value.All(c => c is >= 'a' and <= 'f' or >= '0' and <= '9');
    private static void Require(bool ok,string code = "COMPAT_FORMAT")
    {
        if (!ok) throw new InvalidDataException(code);
    }

    private SignedBatch ReadSigned(byte[] bytes)
    {
        Require(bytes.Length <= ManifestLimit);
        var envelope = JsonSerializer.Deserialize<BatchEnvelope>(bytes,Json) ?? throw new InvalidDataException();
        using var verifier = ECDsa.Create();
        verifier.ImportFromPem(_pin);
        Require(verifier.ExportParameters(false).Curve.Oid.Value == ECCurve.NamedCurves.nistP256.Oid.Value &&
            verifier.VerifyData((byte[])[.."Cloudig/compat/1\n"u8,..envelope.Payload],envelope.Signature,
                HashAlgorithmName.SHA256,DSASignatureFormat.IeeeP1363FixedFieldConcatenation),"COMPAT_SIGNATURE");
        var batch = JsonSerializer.Deserialize<UpdateBatch>(envelope.Payload,Json) ?? throw new InvalidDataException();
        Require(batch.Format==1 && batch.Host==_version && batch.Baseline==_baseline.Value,"COMPAT_HOST");
        Require(batch.Sequence>0 && Digest(batch.Source,40) && batch.Files.Length==Slots.Length);
        foreach(var title in new[]{batch.Zh,batch.En}) Require(!string.IsNullOrWhiteSpace(title) && title.Length<=180 && !title.Any(char.IsControl));
        var total = 0L;
        for(var i=0;i<Slots.Length;i++)
        {
            var file = batch.Files[i] ?? throw new InvalidDataException();
            Require(file.Name==Slots[i] && Digest(file.Hash) && file.Size is >0 and <=32*MiB && file.Parts.Length is >0 and <=33);
            total += file.Size;
            foreach(var p in file.Parts) Require(p is not null && Digest(p.Hash) && p.Size is >0 and <=MiB);
        }
        Require(total<=128*MiB && batch.Files.Sum(f=>f.Parts.Sum(p=> (long)p.Size))<=128*MiB);
        return new(Hash(envelope.Payload),bytes,batch);
    }

    internal static string Failure(Exception e) => e switch {
        InvalidDataException when e.Message.StartsWith("COMPAT_",StringComparison.Ordinal) && e.Message.Length<=32 => e.Message,
        OperationCanceledException => "COMPAT_TIMEOUT", HttpRequestException => "COMPAT_NETWORK",
        IOException or UnauthorizedAccessException => "COMPAT_STORAGE", CryptographicException => "COMPAT_SIGNATURE",
        _ => "COMPAT_FORMAT"
    };
}
