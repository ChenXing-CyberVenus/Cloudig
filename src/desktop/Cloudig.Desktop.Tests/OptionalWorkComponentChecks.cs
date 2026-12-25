using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using Cloudig.Desktop.Core;

internal static class OptionalWorkComponentChecks
{
    private sealed class Handler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> send) : HttpMessageHandler
    { protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token) => send(request, token); }
    private static void Require(bool value, string message) { if (!value) throw new Exception(message); }
    public static async Task RunAsync(string parent)
    {
        parent = Path.GetFullPath(parent);
        Require(parent.StartsWith(Path.GetFullPath("tests/private") + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase), "Use a project-private parent.");
        var root = Path.Combine(parent, "component-" + Guid.NewGuid().ToString("N")); Directory.CreateDirectory(root); var passed = false;
        try
        {
            var bytes = "public library\n"u8.ToArray(); var hash = Convert.ToHexString(SHA256.HashData(bytes));
            string Catalog(string digest = "") => JsonSerializer.Serialize(new { components = new[] { new { id = "test-1.0.0", files = new[] { new { file = "nested/library.js", url = "https://cdn.jsdelivr.net/npm/test@1.0.0/library.js", mime = "text/javascript", bytes = bytes.Length, sha256 = digest.Length > 0 ? digest : hash } } } } });
            var address = "https://cloudig.local/runtime/optional/test-1.0.0/nested/library.js";
            var requests = 0;
            using var http = new HttpClient(new Handler((_, _) => { Interlocked.Increment(ref requests); return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(bytes) }); }));
            var app = Path.Combine(root, "app"); var cache = Path.Combine(root, "cache");
            await using (var component = new OptionalWorkComponents(app, cache, http, Catalog()))
            {
                foreach (var verb in new[] { "HEAD", "GET" })
                    Require((await component.OpenAsync(address, verb)).Status == 404 && requests == 0, "Reading initiated a download");
                Require((await component.OpenAsync(address, "POST")).Status == 405 && requests == 0, "Missing user action");
                var installs = await Task.WhenAll(component.OpenAsync(address, "POST", true), component.OpenAsync(address, "POST", true));
                Require(installs.All(r => r.Status == 204), "Explicit install failed");
                var first = component.OpenAsync(address, "GET"); var second = component.OpenAsync(address, "GET");
                foreach (var response in await Task.WhenAll(first, second)) { Require(response.Status == 200, "Component did not load"); using var stream = response.Content!; using var copy = new MemoryStream(); await stream.CopyToAsync(copy); Require(copy.ToArray().SequenceEqual(bytes), "Component bytes differ"); }
                Require(requests == 1, "Parallel loads downloaded twice");
                Require((await component.OpenAsync(address.Replace("test-1.0.0", "not-in-catalog"), "GET")).Status == 404, "Unknown component accepted");
                Require((await component.OpenAsync(address, "POST")).Status == 405, "Write request accepted");
            }
            Require(File.ReadAllBytes(Path.Combine(app, "optional-components/test-1.0.0/nested/library.js")).SequenceEqual(bytes), "Not stored in app");
            Require(!Directory.EnumerateFiles(cache, "*", SearchOption.AllDirectories).Any(), "Temporary bytes retained");
            var moved = Path.Combine(root, "moved/app"); Directory.CreateDirectory(Path.GetDirectoryName(moved)!); Directory.Move(app, moved);
            await using (var reopened = new OptionalWorkComponents(moved, cache, http, Catalog())) { var response = await reopened.OpenAsync(address, "GET"); response.Content?.Dispose(); Require(response.Status == 200 && requests == 1, "Restart/move did not reuse verified component"); }
            await using (var wrong = new OptionalWorkComponents(Path.Combine(root, "bad/app"), cache, http, Catalog(new string('0', 64)))) Require((await wrong.OpenAsync(address, "POST", true)).Status == 422, "Bad digest installed");
            Require(!Directory.EnumerateFiles(Path.Combine(root, "bad"), "*", SearchOption.AllDirectories).Any(), "Bad component bytes retained");
            Require(!VerifiedDownloadClient.PublicDownloadUri(new("https://cdn.jsdelivr.net/file")), "Updater permissions broadened");
            Require(!OptionalWorkComponents.Handles("https://cloudig-work.invalid/runtime/optional/test-1.0.0/nested/library.js"), "Work origin received native component service");
            var previewApp=Path.Combine(root,"preview/app");
            var previewRequests=requests;
            await using(var preview=new OptionalWorkComponents(previewApp,cache,http,Catalog())){
                Require((await preview.OpenAsync(address,"POST",true,true)).Status==204,"Temporary preview failed");
                var local=await preview.OpenAsync(address,"GET"); local.Content?.Dispose();
                Require(local.Headers.Contains("X-Cloudig-Delivery: session") && !Directory.Exists(previewApp),"Preview installed persistent bytes");
                Require((await preview.OpenAsync(address,"POST",true)).Status==204 && requests==previewRequests+1,"Promotion fetched bytes again");
                Require((await preview.OpenAsync(address,"HEAD")).Headers.Contains("X-Cloudig-Delivery: installed"),"Session did not promote");
            }
            Require(!Directory.EnumerateFiles(cache,"*",SearchOption.AllDirectories).Any(),"Preview outlived session");
            var own=Path.Combine(root,"my.js");
            await File.WriteAllTextAsync(own,"window.tag = 47;");
            var key=Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
            var personal=Path.Combine(root,"personal/app");
            string id;
            var add=JsonSerializer.SerializeToElement(new {action="local",name="Test",alias="https://example.org/a.js",mime="text/javascript",temporary=false});
            const string routeBase="https://cloudig.local/runtime/optional/";
            var previousRequests=requests;
            await using(var client=new OptionalWorkComponents(personal,cache,http,Catalog(),key:key)){
                var result=await client.ManageAsync(add,own,default);
                id=result.GetProperty("selected").GetString()!;
                Require((await client.OpenAsync(routeBase+"catalog","POST",true)).Status==405,"Online catalog still accessible");
                Require((await client.OpenAsync(routeBase+id+"/content","HEAD")).Status==200,"File not available");
                await client.ManageAsync(JsonSerializer.SerializeToElement(new {action="disable",id}),null,default);
                Require((await client.OpenAsync(routeBase+id+"/content","HEAD")).Status==404,"Disabled file still available");
                await client.ManageAsync(JsonSerializer.SerializeToElement(new {action="enable",id}),null,default);
            }
            await using(var foreign=new OptionalWorkComponents(personal,cache,http,Catalog())){
                Require((await foreign.OpenAsync(routeBase+id+"/content","HEAD")).Status==404,"File authorized on foreign device");
            }
            await using(var client=new OptionalWorkComponents(personal,cache,http,Catalog(),key:key)){
                Require((await client.OpenAsync(routeBase+id+"/content","HEAD")).Status==200,"Lost after restart");
                var copy=Path.Combine(personal,"optional-components","personal",id+".bin");
                await File.WriteAllTextAsync(copy,"window.tag = 48;");
                Require((await client.OpenAsync(routeBase+id+"/content","HEAD")).Status==409,"Changed bytes used");
                await client.ManageAsync(JsonSerializer.SerializeToElement(new {action="remove",id}),null,default);
                Require(!File.Exists(copy)&&File.ReadAllText(own)=="window.tag = 47;" && requests==previousRequests,"Wrong side effects");
                foreach(var action in new[]{"preview","keep","disable","enable","remove"}){
                    await client.ManageAsync(JsonSerializer.SerializeToElement(new {action,id="test-1.0.0"}),null,default);
                    var status=(await client.OpenAsync(address,"HEAD")).Status;
                    Require(status==(action=="remove"?404:action=="disable"?403:200),"Optional library "+action);
                }
            }
            foreach(var forbidden in new[]{"127.0.0.1","169.254.169.254","::1","::ffff:192.168.1.1","fe80::1","10.0.0.1","0.0.0.0"})
                Require(!PersonalWorkComponents.PublicAddress(IPAddress.Parse(forbidden)),"Non-public address accepted");
            using var redirect = new HttpClient(new Handler((_, _) => { var response = new HttpResponseMessage(HttpStatusCode.Redirect); response.Headers.Location = new("https://untrusted.test/library.js"); return Task.FromResult(response); }));
            await using (var blocked = new OptionalWorkComponents(Path.Combine(root, "blocked/app"), cache, redirect, Catalog())) Require((await blocked.OpenAsync(address, "POST", true)).Status == 503, "Foreign redirect accepted");
            using var waiting = new HttpClient(new Handler(async (_, token) => { await Task.Delay(Timeout.Infinite, token); return new(HttpStatusCode.OK); }));
            var canceled = new OptionalWorkComponents(Path.Combine(root, "cancel/app"), cache, waiting, Catalog()); var pending = canceled.OpenAsync(address, "POST", true); await canceled.DisposeAsync(); Require((await pending).Status == 503, "Shutdown did not cancel download");
            if (Environment.GetEnvironmentVariable("CLOUDIG_TEST_PUBLIC_COMPONENTS") == "1") {
                // Opt-in live check, isolated from the installed program and user Library.
                using var manifest = JsonDocument.Parse(await File.ReadAllTextAsync("src/ui/runtime-dependencies/optional-components.json"));
                var routes = (from bundle in manifest.RootElement.GetProperty("components").EnumerateArray()
                              where bundle.GetProperty("delivery").GetString() == "on-demand"
                              from part in bundle.GetProperty("files").EnumerateArray()
                              select "https://cloudig.local/runtime/optional/" + bundle.GetProperty("id").GetString() + "/" + part.GetProperty("file").GetString()).ToList();
                var fresh = Path.Combine(root, "live", "app");
                await using (var service = new OptionalWorkComponents(fresh, cache)) {
                    foreach (var route in routes) {
                        Require((await service.OpenAsync(route,"HEAD")).Status==404, "Fresh install was not empty");
                        var receipt=await service.OpenAsync(route,"POST",true);
                        Require(receipt.Status==204, $"Install failed {receipt.Status} {route}");
                    }
                }
                using var offline = new HttpClient(new Handler((_,_)=>throw new Exception("Unexpected network request")));
                await using var local = new OptionalWorkComponents(fresh, cache, offline);
                foreach (var route in routes) {
                    var response = await local.OpenAsync(route,"GET");
                    using var stream = response.Content;
                    Require(response.Status==200 && stream?.Length>0,"Offline reload failed");
                }
                Console.WriteLine($"PASS live download and offline restart: {routes.Count} files");
            }
            passed = true; Console.WriteLine("PASS optional components: app/restart/move/parallel/hash/catalog/redirect/cancel/cache/update boundary");
        }
        finally { if (passed) { VerifiedDownloadClient.PlainPath(root); Directory.Delete(root, recursive: true); } }
    }
}
