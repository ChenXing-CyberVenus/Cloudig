using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Cloudig.Desktop.Core;

internal static class PublicationChecks
{
    private sealed class Mirror(string site) : HttpMessageHandler
    {
        public TaskCompletionSource? DownloadStarted, ResumeDownload;
        public bool Offline;
        public bool Corrupt;
        public int Hits;
        public readonly Dictionary<string,byte[]> Changes=new();
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken token)
        {
            if(ResumeDownload is { } resume){
                DownloadStarted!.TrySetResult();
                await resume.Task.WaitAsync(token);
            }
            if(Offline)throw new HttpRequestException("offline");
            Interlocked.Increment(ref Hits);
            var uri=request.RequestUri!;
            Require(uri.Host=="chenxing-cybervenus.github.io"&&uri.AbsolutePath.StartsWith("/Cloudig/",StringComparison.Ordinal),"Host");
            var path=Uri.UnescapeDataString(uri.AbsolutePath[9..]);
            var bytes=Changes.TryGetValue(path,out var value)?value:File.ReadAllBytes(Path.Combine(site,path));
            if(Corrupt&&(path.EndsWith(".bin")||path.StartsWith("pages/",StringComparison.Ordinal)))bytes=[0,1];
            return new HttpResponseMessage(HttpStatusCode.OK){Content=new ByteArrayContent(bytes)};
        }
    }
    private static void Require(bool ok,string reason){if(!ok)throw new Exception(reason);}
    private static string Hash(byte[] data)=>Convert.ToHexStringLower(SHA256.HashData(data));
    public static async Task CheckAsync(string parent)
    {
        if(!Path.GetFullPath(parent).StartsWith(Path.GetFullPath("tests/private")+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))throw new ArgumentException("Private folder required");
        var root=Path.Combine(parent,"library-"+Guid.NewGuid().ToString("N"));
        var site=Path.GetFullPath("artifacts/v1-document-site-live");
        var web=Path.GetFullPath("artifacts/v1-desktop/app/app/web");
        var mirror=new Mirror(site);using var http=new HttpClient(mirror);
        var store=new DocumentEditions(web,root,http);
        async Task<string?> Get(string path,bool ok=true,bool permitted=true){
            var method=path.EndsWith("/local",StringComparison.Ordinal)?"GET":"POST";
            var reply=await store.OpenAsync(DocumentEditions.Prefix+path,method,permitted);
            using var content=reply.Content;
            Require((reply.Status==200)==ok,path+" status "+reply.Status);
            if(!ok)return null;
            using var json=await JsonDocument.ParseAsync(content!);
            return json.RootElement.GetProperty("id").GetString();
        }
        var feed=JsonNode.Parse(File.ReadAllBytes(Path.Combine(site,"document-feed.json")))!;
        var feedTopics=feed["topics"]!;
        void Supply()=>mirror.Changes["document-feed.json"]=Encoding.UTF8.GetBytes(feed.ToJsonString());
        string Change(string topic,string name,string tag){
            var file="content/"+name+".json";var path="pages/document/"+file;
            var json=JsonNode.Parse(File.ReadAllBytes(Path.Combine(site,path)))!;
            if(name=="examples")json["examples"]![0]!["scenario"]="new sample "+tag;
            else json["title"]="Guide "+tag;
            var data=Encoding.UTF8.GetBytes(json.ToJsonString());
            mirror.Changes[path]=data;
            var row=feedTopics[topic]!;row["source"]=null;
            var list=row["files"]!.AsArray();var member=list.Single(x=>x!["path"]!.ToString()==file)!;
            member["bytes"]=data.Length; member["sha256"]=Hash(data);
            var text=string.Concat(list.Select(x=>x!["path"]+" "+x["bytes"]+" "+x["sha256"]+"\n"));
            var id=Hash(Encoding.UTF8.GetBytes(text));row["id"]=id;Supply();return id;
        }
        Require(await Get("platforms/local")==""&&mirror.Hits==0,"Cold offline opening");
        await Get("license/stage",false);await Get("standard/stage",false,false);
        Require(mirror.Hits==0,"Denied request escaped");
        mirror.DownloadStarted=new(TaskCreationOptions.RunContinuationsAsynchronously);
        mirror.ResumeDownload=new(TaskCreationOptions.RunContinuationsAsynchronously);
        var stalled=Get("standard/stage");
        await mirror.DownloadStarted.Task.WaitAsync(TimeSpan.FromSeconds(4));
        try{
            await Task.WhenAll(Get("standard/local"),Get("features/local")).WaitAsync(TimeSpan.FromSeconds(3));
        }finally{mirror.ResumeDownload.SetResult();}
        await stalled;
        mirror.ResumeDownload=null;
        foreach(var topic in new[]{"standard","features","history","bookmark","platforms"})
            Require(await Get(topic+"/stage")=="","Matched bundled source "+topic);
        foreach(var topic in new[]{"standard","features","history","bookmark","platforms"}){
            var version=Change(topic,topic=="platforms"?"examples":topic+"-en","a");
            Require(await Get(topic+"/stage")==version,"Stage "+topic);
            Require(await Get(topic+"/local")=="","Stage leaked");
            await Get(topic+"/use/"+version);
            var asset=feedTopics[topic]!["files"]![0]!;
            var body=await store.OpenAsync(DocumentEditions.Prefix+topic+"/"+version+"/"+asset["path"],"GET",false);
            using(var stream=body.Content)Require(body.Status==200&&stream!.Length==asset["bytes"]!.GetValue<int>(),"Missing image or data");
            Require((await store.OpenAsync(DocumentEditions.Prefix+topic+"/"+version+"/../LICENSE","GET",false)).Status!=200,"Outside asset");
            mirror.Offline=true;
            store=new DocumentEditions(web,root,http);
            Require(await Get(topic+"/local")==version,"Offline reload");
            await Get(topic+"/stage",false);
            mirror.Offline=false;
        }
        var current=await Get("platforms/local");
        Require(File.ReadAllText(store.CatalogFile()).Contains("new sample a"),"Wrong active catalog");
        var retired=store.CatalogFile();
        var next=Change("platforms","examples","b");
        mirror.Corrupt=true;await Get("platforms/stage",false);
        await Get("platforms/use/"+next,false);
        Require(await Get("platforms/local")==current,"Corrupt update replaced current");
        mirror.Corrupt=false;
        var previous=feedTopics["platforms"]!["minimum"]!.ToString();
        feedTopics["platforms"]!["minimum"]="9.0.0";Supply();await Get("platforms/stage",false);
        feedTopics["platforms"]!["minimum"]=previous;Supply();
        Require(await Get("platforms/stage")==next,"Retry");await Get("platforms/use/"+next);
        Require(!File.Exists(retired),"Superseded catalog block retained");
        await Get("platforms/reject/"+current,false);
        Require(await Get("platforms/local")==next,"Stale renderer failure revoked the latest edition");
        using var book=JsonDocument.Parse(File.ReadAllBytes(store.CatalogFile()));
        var rows=book.RootElement.GetProperty("examples");
        var example=rows.EnumerateArray().Single(r=>r.GetProperty("html").GetProperty("file").GetString()=="Kimi-整树-Agent.html");
        var client=new ExampleDownloadClient(http);
        foreach(var kind in new[]{"html","json"}){
            var meta=example.GetProperty(kind=="html"?"html":"record");
            var id=example.GetProperty("id").GetString()!;
            var path=Path.Combine(root,"docs","examples",meta.GetProperty("path").GetString()!);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);File.WriteAllText(path,"original");
            var catalog=store.CatalogFile();
            mirror.Corrupt=true;
            try{await client.DownloadAsync(catalog,root,id,kind,null,default);throw new Exception("Corrupt block accepted");}
            catch(InvalidDataException){}
            mirror.Corrupt=false;
            using var cancel=new CancellationTokenSource();
            try{await client.DownloadAsync(catalog,root,id,kind,_=>cancel.Cancel(),cancel.Token);throw new Exception("Cancel failed");}
            catch(OperationCanceledException){}
            var saved=await client.DownloadAsync(catalog,root,id,kind,null,default);
            Require(saved.Path!=path&&File.ReadAllText(path)=="original","Local edit overwritten");
            Require(Hash(File.ReadAllBytes(saved.Path))==meta.GetProperty("sha256").GetString(),"Bad document");
            mirror.Offline=true;
            Require((await client.DownloadAsync(catalog,root,id,kind,null,default)).Existing,"Offline reuse");
            mirror.Offline=false;
        }
        // Fresh offline extraction from the matching self-contained edition.
        mirror.Offline=true;
        var savedBundle=Environment.GetEnvironmentVariable("CLOUDIG_EXAMPLE_EDITION");
        try{
            Environment.SetEnvironmentVariable("CLOUDIG_EXAMPLE_EDITION",Path.GetFullPath("artifacts/v1-public-edition/Cloudig-Examples.zip"));
            // A changed whole-edition hash must not strand unchanged files.
            var revised=JsonNode.Parse(book.RootElement.GetRawText())!;
            revised["transport"]!["archive_sha256"]=new string('a',64);
            revised["transport"]!["sha256"]=new string('b',64);
            var offlineCatalog=Path.Combine(root,"revised.json");
            File.WriteAllText(offlineCatalog,revised.ToJsonString());
            foreach(var format in new[]{"html","json"}){
                var first=rows[0];
                var extracted=await client.DownloadAsync(offlineCatalog,root,first.GetProperty("id").GetString()!,format,null,default);
                Require(!extracted.Existing && Hash(File.ReadAllBytes(extracted.Path))==first.GetProperty(format=="html"?"html":"record").GetProperty("sha256").GetString(),"Offline bundle verification");
            }
            revised["examples"]![1]!["html"]!["sha256"]=new string('c',64);
            File.WriteAllText(offlineCatalog,revised.ToJsonString());
            var changedId=rows[1].GetProperty("id").GetString()!;
            try{await client.DownloadAsync(offlineCatalog,root,changedId,"html",null,default);throw new Exception("Changed offline file accepted");}
            catch(HttpRequestException){}
            foreach(var ext in new[]{"bmp","avif"}){
                var asset="/v_"+new string('a',43)+"/assets/r_"+new string('b',43)+"."+ext;
                Require(BridgePolicy.RuntimeUri(asset).AbsolutePath==asset,"Image transport extension");
            }
        }finally{ Environment.SetEnvironmentVariable("CLOUDIG_EXAMPLE_EDITION",savedBundle);mirror.Offline=false; }
        var corruptFile=store.CatalogFile();File.WriteAllBytes(corruptFile,[0]);
        store=new DocumentEditions(web,root,http);await Get("platforms/local",false);
        Require(store.CatalogFile().StartsWith(web,StringComparison.OrdinalIgnoreCase),"Failed to return to shipped edition");
        Require(await Get("platforms/stage")==next,"Cache repair");
        await Get("platforms/use/"+next);
        await Get("platforms/reject/"+next);
        Require(store.CatalogFile().StartsWith(web,StringComparison.OrdinalIgnoreCase),"Rejected edition still active");
        Require(!Directory.EnumerateFiles(root,"*.part",SearchOption.AllDirectories).Any(),"Partial files");
        Console.WriteLine("Publication update, integrity, language pairs, restart, rollback, cache repair and offline HTML/JSON checks passed.");
    }
}
