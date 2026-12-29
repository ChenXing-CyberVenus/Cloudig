using Cloudig.Desktop.Core;
using System.Text.Json.Nodes;
using System.Net;
using System.Net.Http;
using Cloudig.Bookmarks;

internal static class CompatibilityChecks
{
    private sealed class NetworkProbe(params HttpStatusCode[] responses) : HttpMessageHandler
    {
        public int Count;
        public readonly List<Uri> Requests=[];
        public bool UsedRawMedia;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken token)
        {
            Requests.Add(request.RequestUri!);
            if(request.RequestUri!.Host=="api.github.com")
                UsedRawMedia=request.Headers.Accept.Any(h=>h.MediaType=="application/vnd.github.raw+json")
                    && request.Headers.UserAgent.Count>0 && request.Headers.Authorization==null;
            var code=responses[Count++];
            return Task.FromResult(new HttpResponseMessage(code){Content=new StringContent("checked")});
        }
    }

    public static async Task RunAsync(string root,string seed)
    {
        System.Diagnostics.Trace.Listeners.Add(new System.Diagnostics.TextWriterTraceListener(Console.Out)); System.Diagnostics.Trace.AutoFlush=true;
        root=Path.GetFullPath(root);
        if(Path.GetDirectoryName(root)!=Path.GetFullPath("tests/private") || !Path.GetFileName(root).StartsWith("compatibility-")) throw new ArgumentException();
        var scope=Path.Combine(root,Guid.NewGuid().ToString("N"));
        var original=Path.Combine(root,"base");
        var chrome=Path.Combine(scope,"profile");
        var file=Path.Combine(chrome,"Default","Bookmarks");
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        File.WriteAllText(file,seed);
        File.WriteAllText(Path.Combine(chrome,"Local State"),"""{"profile":{"last_used":"Default","info_cache":{"Default":{"name":"Private"}}}}""");
        var browser=BookmarkBrowserState.Closed;
        BookmarkCapabilityHost Host()=>new(Path.Combine(original,"bookmarks/bookmark-package.json"),Path.Combine(original,"bookmarks/artifacts"),
            Path.Combine(scope,"backup"),Path.Combine(scope,"device.json"),chrome,browserState:()=>browser);
        var api=Host();
        var pin=File.ReadAllText(Path.Combine(root,"pin.pem"));
        var feed="one";
        var mode="";
        var requests=new List<string>();
        long bytes=0;
        Task<byte[]> Fetch(string name,int limit,CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            if(mode=="offline") throw new InvalidOperationException("offline startup touched the network");
            var path=feed.EndsWith(".json") && name=="latest.json" ? Path.Combine(root,feed) : Path.Combine(root,feed=="bad-result.json"?"two":feed,name);
            var data=File.ReadAllBytes(path);
            if(name!="latest.json")
            {
                requests.Add(name);
                if(mode=="break" && requests.Count==2) throw new HttpRequestException("interrupted");
                if(mode=="damage") data[0]^=1;
                bytes+=data.Length;
            }
            return Task.FromResult(data);
        }
        void Check(bool ok,string label)
        {
            if(!ok) throw new InvalidDataException("Compatibility: "+label);
            Console.WriteLine("PASS "+label);
        }
        CompatibilityUpdates Receiver(string? key=null,string? location=null)=>new(original,location??scope,"1.0.15",key??pin,Fetch);
        const string probeUrl="1.0.15/blocks/abc";
        var retry=new NetworkProbe(HttpStatusCode.ServiceUnavailable,HttpStatusCode.OK);
        using(var http=new HttpClient(retry))
            Check((await CompatibilityUpdates.DownloadAsync(http,probeUrl,128,default)).Length==7 &&
                retry.Count==2,"503 gets a bounded retry");
        var fallback=new NetworkProbe(HttpStatusCode.ServiceUnavailable,HttpStatusCode.BadGateway,HttpStatusCode.OK);
        using(var http=new HttpClient(fallback))
        {
            var reads=0;
            await CompatibilityUpdates.DownloadAsync(http,probeUrl,128,default,()=>reads++);
            Check(reads==1 && fallback.UsedRawMedia && fallback.Requests.Count==3 &&
                fallback.Requests[0].Host=="raw.githubusercontent.com" &&
                fallback.Requests[2].AbsoluteUri=="https://api.github.com/repos/ChenXing-CyberVenus/Cloudig/contents/1.0.15/blocks/abc?ref=compat-v1",
                "two transient errors use the same public GitHub path and branch");
        }
        var missing=new NetworkProbe(HttpStatusCode.NotFound);
        using(var http=new HttpClient(missing))
        {
            try { await CompatibilityUpdates.DownloadAsync(http,probeUrl,128,default);throw new InvalidDataException(); }
            catch(HttpRequestException e) { Check(e.StatusCode==HttpStatusCode.NotFound && missing.Count==1,"404 is not retried"); }
        }
        var interrupted=new NetworkProbe(HttpStatusCode.BadGateway);
        using(var http=new HttpClient(interrupted))
        using(var stop=new CancellationTokenSource(80))
        {
            try { await CompatibilityUpdates.DownloadAsync(http,probeUrl,128,stop.Token);throw new InvalidDataException(); }
            catch(OperationCanceledException) { Check(interrupted.Count==1,"cancel interrupts network retry"); }
        }
        var absent=new CompatibilityUpdates(original,scope,"1.0.16",pin,
            (_,_,_)=>throw new HttpRequestException("no optional channel",null,HttpStatusCode.NotFound));
        Check((await absent.CheckAsync(api,default)).Status=="bundled","no separate offer on a new host");
        var update=Receiver();
        Task<ComponentView> View()=>update.CheckAsync(api,default);
        Task<ComponentView> Apply(ComponentView offer,bool sync=true)=>update.InstallAsync(offer.Ticket!,sync,api,(_,_)=>{},default);
        await update.StartAsync(api,default);
        feed="baseline";
        var fresh=await View();
        Check(fresh.Status=="current" && fresh.Ticket==null && update.RequestedBlocks==0 &&
            update.EditionRoot==null && !update.Pending,"signed bootstrap requires no approval, install or payload");
        foreach(var name in new[]{"tampered","expired","traversal","incomplete","wrong-host"})
        {
            feed=name+".json";
            var invalid=await View();
            Check(invalid.Status=="failed" && requests.Count==0 && update.EditionRoot==null,name+" rejected before payload "+invalid.Code);
        }
        feed="one";
        var rotation=Receiver(File.ReadAllText(Path.Combine(root,"other.pem")));
        Check((await rotation.CheckAsync(api,default)).Code=="COMPAT_SIGNATURE","different embedded key refuses old signer");
        var lowSpace=new CompatibilityUpdates(original,scope,"1.0.15",pin,Fetch){FreeSpace=_=>1};
        var spaceOffer=await lowSpace.CheckAsync(api,default);
        Check((await lowSpace.InstallAsync(spaceOffer.Ticket!,false,api,(_,_)=>{},default)).Code=="COMPAT_SPACE" && requests.Count==0,"low space stops before payload");
        await api.InstallAsync("light",["chatgpt","claude"]);
        var prior=File.ReadAllText(file);
        browser=BookmarkBrowserState.Open;
        var single=await View();
        Check(single.Status=="available" && single.Groups!.SequenceEqual(["bookmarks"]) && single.Chrome=="installed","single platform "+single);
        mode="damage";
        Check((await Apply(single)).Code=="COMPAT_BLOCK","tampered block");
        mode="break"; requests.Clear();bytes=0;
        var broken=await Apply(single);
        Check(broken.Code=="COMPAT_NETWORK" && requests.Count==2 && update.EditionRoot==null,"interrupted with old set intact "+broken);
        mode="";
        var first=requests[0];requests.Clear();
        var resume=await View();
        var installed=await Apply(resume);
        Check(installed.Status=="installed" && !requests.Contains(first) && bytes==single.Bytes && resume.Bytes<single.Bytes,
            $"resume verified parts and hot apply {bytes} B {installed.Code}");
        var loaded=update.EditionRoot!;
        var occupied=Directory.GetFiles(loaded,"*",SearchOption.AllDirectories).Length;
        Check(occupied==CompatibilityUpdates.Slots.Length+1,"no unexpected executable files");
        Check((await api.QueryAsync("light")).ChangelogError.Length==0,"collection and localized upgrade notes readable");
        Check((await View()).Status=="current" && (await Apply(single)).Code=="COMPAT_STALE" && bytes==single.Bytes,"repeat does not download");
        var queued=await api.ReviewUpgradeAsync();
        Check(queued.Automatic && queued.RequiresExit && queued.Platforms.SequenceEqual(["chatgpt"]) && File.ReadAllText(file)==prior,"wait for Chrome without mutation");
        mode="offline";api=Host();update=Receiver();
        await update.StartAsync(api,default);
        browser=BookmarkBrowserState.Closed;
        var approved=await api.ReviewUpgradeAsync();
        Check(approved.Automatic && !approved.RequiresExit && approved.Review!=null,"approved target survives offline restart");
        var result=await api.ApplyUpgradeAsync(approved.Review!,false);
        Check(result.Updated==1 && api.SyncStatus=="current" && File.ReadAllText(file)!=prior && !(await api.QueryAsync("light")).AutoUpdateBookmarks,"one approved Chrome slot read back, preferences unchanged");
        mode="";feed="equivocation.json";
        Check((await View()).Code=="COMPAT_REPLAY","same sequence with other bytes rejected");
        feed="two";var joint=await View();
        Check(joint.Groups!.Order().SequenceEqual(new[]{"bookmarks","parser","reader"}),"atomic group covers all three components");
        var before=bytes;
        var ready=await Apply(joint);
        Check(ready.Status=="ready" && ready.Active==1 && update.EditionRoot==loaded && bytes-before==joint.Bytes,
            $"joint staged, session untouched {bytes-before} B {ready.Code}");
        mode="offline";api=Host();update=Receiver();
        await update.StartAsync(api,default);
        Check(update.Trial && update.EditionRoot!=loaded && update.EditionRoot!=null,"verified next-launch trial");
        var trial=update.EditionRoot!;
        foreach(var name in CompatibilityUpdates.Slots)
            if(!File.ReadAllBytes(Path.Combine(trial,name)).SequenceEqual(File.ReadAllBytes(Path.Combine(root,"next",name)))) throw new Exception(name);
        Check(true,$"{CompatibilityUpdates.Slots.Length} files byte-identical to target");
        api=Host();update=Receiver();await update.StartAsync(api,default);
        Check(!update.Trial && update.Recovery=="COMPAT_INTERRUPTED" && update.EditionRoot==loaded,"power loss during first boot returns to prior set");
        mode="";
        Check((await View()).Code=="COMPAT_ROLLBACK","failed batch not retried silently");
        feed="one";Check((await View()).Status=="current","last good still readable");
        feed="two";var other=Path.Combine(scope,"other");update=Receiver(location:other);api=Host();
        var direct=await View();
        Check((await Apply(direct)).Status=="ready","skip directly from baseline");
        var doc=JsonNode.Parse(File.ReadAllText(file))!;
        var items=doc["roots"]!["bookmark_bar"]!["children"]![0]!["children"]!.AsArray();
        var claude=items.First(n=>n!["meta_info"]!["cloudig_id"]!.GetValue<string>().StartsWith("claude"))!;
        claude["url"]="javascript:custom";
        var sums=ChromeBookmarkChecksums.Compute(doc.AsObject());
        doc["checksum"]=sums.Md5;doc["checksum_sha256"]=sums.Sha256;File.WriteAllText(file,doc.ToJsonString());
        var customized=File.ReadAllText(file);
        api=Host();update=Receiver(location:other);await update.StartAsync(api,default);update.ConfirmStartup();
        Check((await api.ReviewUpgradeAsync()).Review==null && File.ReadAllText(file)==customized,"changed bookmark never overwritten");
        var moved=Path.Combine(scope,"moved");Directory.Move(other,moved);
        api=Host();update=Receiver(location:moved);await update.StartAsync(api,default);
        Check(update.EditionRoot!.StartsWith(moved) && (await View()).Active==2,"portable relocation");
        feed="one";
        Check((await View()).Code=="COMPAT_REPLAY","reject older signed sequence");
        File.AppendAllText(Path.Combine(update.EditionRoot!,"app/engine/engine.mjs"),"damaged");
        api=Host();update=Receiver(location:moved);await update.StartAsync(api,default);
        Check(update.EditionRoot==null && update.Recovery=="COMPAT_FILE" && (await View()).Code=="COMPAT_REPLAY","offline corruption fallback retains high water");
        foreach(var group in new[]{"parser","reader"})
        {
            feed=group;api=Host();update=Receiver(location:Path.Combine(scope,group));
            var isolated=await View();
            Check(isolated.Groups!.SequenceEqual([group]) && isolated.Chrome==null &&
                (await Apply(isolated,false)).Status=="ready","independent "+group);
            await update.StartAsync(api,default);update.ConfirmStartup();
            Check((await View()).Status=="current","activated "+group);
        }
        feed="bad-result.json";update=Receiver(location:Path.Combine(scope,"bad"));
        var bad=await View();
        Check((await Apply(bad)).Code=="COMPAT_FILE" && update.EditionRoot==null,"whole-file hash independently checked");
        feed="one";update=Receiver(location:Path.Combine(scope,"skip"));
        var only=await View();
        Check((await Apply(only,false)).Chrome=="skipped" && (await api.ReviewUpgradeAsync()).Review==null,"Cloudig only never changes Chrome");
        if(Environment.GetEnvironmentVariable("CLOUDIG_TEST_ISOLATED_CHROME")=="1")
        {
            var expected=(await api.QueryAsync("light")).Platforms.Single(p=>p.Id=="chatgpt").InstalledVersion;
            var exe=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Google/Chrome/Application/chrome.exe");
            var start=new System.Diagnostics.ProcessStartInfo(exe){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true};
            foreach(var a in new[]{"--headless=new","--no-first-run","--no-default-browser-check","--disable-background-networking","--disable-component-update",
                "--disable-extensions","--disable-sync","--user-data-dir="+chrome,"--dump-dom","about:blank"}) start.ArgumentList.Add(a);
            using var chromeProcess=System.Diagnostics.Process.Start(start)!;
            var output=chromeProcess.StandardOutput.ReadToEndAsync();var errors=chromeProcess.StandardError.ReadToEndAsync();
            await chromeProcess.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(45));
            await Task.WhenAll(output,errors);
            var retained=await api.QueryAsync("light");
            Check(chromeProcess.ExitCode==0 && expected.Length>0 && retained.Platforms.Single(p=>p.Id=="chatgpt").InstalledVersion==expected,"real isolated Chrome restart retains installed script");
        }
    }
}
