using System.Net;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

namespace Cloudig.Desktop.Core;

// No caller-supplied host, redirects, cookies, or URL credentials. This channel
// carries public documentation and inert content, never application updates.
internal sealed class PublicationHttp(HttpClient? http = null)
{
    private static readonly Uri Origin = new("https://chenxing-cybervenus.github.io/Cloudig/");
    private static readonly HttpClient Default = new(new HttpClientHandler {
        AllowAutoRedirect = false, UseCookies = false, AutomaticDecompression = DecompressionMethods.All
    }) { Timeout = Timeout.InfiniteTimeSpan };

    internal static void Require(bool ok)
    {
        if (!ok) throw new InvalidDataException("Invalid Cloudig publication.");
    }
    internal static string Hash(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));
    internal static bool ValidHash(string? value) => value is { Length: 64 } && Regex.IsMatch(value, "^[0-9a-f]+$");
    internal async Task<byte[]> Get(string path, int limit, CancellationToken token, string? hash=null)
    {
        Require(limit>0 && limit<=32*1024*1024 && Regex.IsMatch(path, @"\A[a-zA-Z0-9_./-]+\z") &&
                !path.Contains("..") && !path.StartsWith('/'));
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromSeconds(hash == null ? 12 : 60));
        using var request=new HttpRequestMessage(HttpMethod.Get,new Uri(Origin,path));
        request.Headers.CacheControl=new(){ NoCache=true };
        using var response=await (http??Default).SendAsync(request,HttpCompletionOption.ResponseHeadersRead,timeout.Token);
        response.EnsureSuccessStatusCode();
        if(response.Content.Headers.ContentLength is long n) Require(n<=limit);
        await using var source=await response.Content.ReadAsStreamAsync(timeout.Token);
        using var result=new MemoryStream();
        var buffer=new byte[65536];
        int count;
        while((count=await source.ReadAsync(buffer,timeout.Token))>0){
            Require(result.Length+count<=limit);result.Write(buffer,0,count);
        }
        var bytes=result.ToArray();
        if(hash!=null)Require(bytes.Length==limit && Hash(bytes)==hash);
        return bytes;
    }
}
