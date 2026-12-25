using System.Collections.Concurrent;
using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using static Cloudig.Desktop.Core.PublicationHttp;
using static Cloudig.Desktop.Core.VerifiedDownloadClient;

namespace Cloudig.Desktop.Core;

/// <summary>Local documents are always usable. A new edition is not current
/// until its two languages, figures and supporting data have been checked.
/// No executable files, template code, license or library settings are updated.</summary>
public sealed class DocumentEditions(string webRoot,string libraryRoot,HttpClient? http=null)
{
    public const string Prefix="https://cloudig.local/document-editions/";
    private readonly string _root=Path.Combine(libraryRoot,"docs","updates");
    private readonly string _web=Path.Combine(webRoot,"pages","document");
    private readonly PublicationHttp _remote=new(http);
    // Downloading an edition must never block an offline open. Serialize
    // stages and activations per topic, and lock the local pointer only for
    // load/use. No network operation holds a pointer lock.
    private readonly ConcurrentDictionary<string,SemaphoreSlim> _updates=new();
    private readonly ConcurrentDictionary<string,SemaphoreSlim> _pointers=new();
    private sealed record Asset(string path,int bytes,string sha256);
    private sealed record Edition(string id,string minimum,Asset[] files,string? source=null);
    private readonly ConcurrentDictionary<string,Edition> _editions=new();
    private readonly ConcurrentDictionary<string,string> _active=new();
    private readonly ConcurrentDictionary<string,string> _pending=new();
    // Keep compatibility tied to the actual host version, including future
    // maintenance branches. The test host uses the current baseline.
    private static readonly Version HostVersion=Version.TryParse(System.Diagnostics.FileVersionInfo.GetVersionInfo(Environment.ProcessPath!).ProductVersion?.Split('+')[0],out var running)
        && System.Reflection.Assembly.GetEntryAssembly()?.GetName().Name=="Cloudig" ? running : new Version(1,0,14);
    private static readonly string[] Topics=["platforms","bookmark","features","standard","history"];
    private static InvalidDataException Failure()=>new("This documentation edition is not supported.");
    private static string[] Required(string topic)=> [topic+"-zh-CN",topic+"-en",
        ..(topic=="history"?new[]{"history-dialogues"}:topic=="platforms"?new[]{"examples"}:Array.Empty<string>())];
    private string Store(string topic)=>Path.Combine(_root,topic);
    private string Pointer(string topic)=>Path.Combine(Store(topic),"current.json");
    private string Location(string topic,Asset item)=>Path.Combine(Store(topic),item.sha256+".bin");
    private static string Key(string topic,string id)=>topic+"/"+id;
    private static readonly Regex AllowedImage=new(@"\Aassets/(?:anthropic-mail|(?:bookmark-guide|function-guide|history-articles)/(?:[\w-]+/){0,3}[\w-]+)\.(?:png|webp|jpg)\z", RegexOptions.CultureInvariant);
    private static void Validate(string topic,Edition e)
    {
        if(!ValidHash(e.id)||e.files is not { Length: >0 and <=1024 }||
           !Version.TryParse(e.minimum,out var version)||version>HostVersion)throw Failure();
        var need=new HashSet<string>(Required(topic).Select(f=>"content/"+f+".json"));
        var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);long total=0;
        var proof=new StringBuilder();
        foreach(var a in e.files){
            if(a==null||a.path is not {Length: >0 and <=200}||!names.Add(a.path)||
               !(need.Remove(a.path)||AllowedImage.IsMatch(a.path))||
               !ValidHash(a.sha256)||a.bytes is <1 or >32*1024*1024||(total+=a.bytes)>384L*1024*1024)throw Failure();
            proof.Append(a.path).Append(' ').Append(a.bytes.ToString(CultureInfo.InvariantCulture)).Append(' ').Append(a.sha256).Append('\n');
        }
        Require(need.Count==0 && Hash(Encoding.UTF8.GetBytes(proof.ToString()))==e.id);
    }
    private static void ValidateBody(string topic,Asset a,byte[] data)
    {
        if(!a.path.StartsWith("content/",StringComparison.Ordinal)){
            bool ok=Path.GetExtension(a.path) switch{
                ".png"=>data.AsSpan().StartsWith(new byte[]{137,80,78,71,13,10,26,10}),
                ".webp"=>data.Length>12&&data.AsSpan(0,4).SequenceEqual("RIFF"u8)&&data.AsSpan(8,4).SequenceEqual("WEBP"u8),
                ".jpg"=>data.Length>3&&data[0]==255&&data[1]==216,
                _=>false
            };Require(ok);return;
        }
        using var doc=JsonDocument.Parse(data);var root=doc.RootElement;
        if(a.path=="content/examples.json"){ExamplePacks.CheckCatalog(root);return;}
        string kind=a.path=="content/history-dialogues.json"?"history-dialogue":topic=="platforms"?"bookmark":topic;
        Require(root.GetProperty("format").GetString()=="cloudig/"+kind+"-publication/1");
        if(kind=="history-dialogue"){Require(root.GetProperty("notes").ValueKind==JsonValueKind.Object);return;}
        Require(root.GetProperty("language").GetString()==(a.path.EndsWith("-en.json",StringComparison.Ordinal)?"en":"zh-CN"));
        Require(!string.IsNullOrWhiteSpace(root.GetProperty("title").GetString()));
        Require(root.GetProperty(topic switch{"history"=>"volumes","standard"=>"toc",_=>"sections"}).GetArrayLength()>0);
    }
    private static async Task<bool> Matches(string file,Asset a,CancellationToken token)
    {
        PlainPath(file);
        return File.Exists(file)&&new FileInfo(file).Length==a.bytes&&Hash(await File.ReadAllBytesAsync(file,token))==a.sha256;
    }
    private static async Task Put(string file,byte[] bytes,CancellationToken token)
    {
        var dir=Path.GetDirectoryName(file)!;PlainPath(dir);Directory.CreateDirectory(dir);PlainPath(dir);
        var tmp=Path.Combine(dir,Guid.NewGuid().ToString("N")+".part");
        try{
            await using(var output=new FileStream(tmp,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                await output.WriteAsync(bytes,token);output.Flush(true);
            }
            token.ThrowIfCancellationRequested();PlainPath(file);File.Move(tmp,file,true);
        }finally{if(File.Exists(tmp)){PlainPath(tmp);File.Delete(tmp);}}
    }
    private async Task<string> Load(string topic,CancellationToken token)
    {
        if(_active.TryGetValue(topic,out var active))return active;
        var pointer=Pointer(topic);PlainPath(pointer);
        if(!File.Exists(pointer))return "";
        Require(new FileInfo(pointer).Length<=1024*1024);
        var e=JsonSerializer.Deserialize<Edition>(await File.ReadAllBytesAsync(pointer,token))??throw Failure();
        Validate(topic,e);
        foreach(var a in e.files)Require(await Matches(Location(topic,a),a,token));
        _editions[Key(topic,e.id)]=e;
        _active[topic]=e.id;
        return e.id;
    }
    private async Task<string> Stage(string topic,CancellationToken token)
    {
        using var doc=JsonDocument.Parse(await _remote.Get("document-feed.json",1024*1024,token));
        Require(doc.RootElement.GetProperty("format").GetString()=="cloudig/document-feed/1");
        var e=doc.RootElement.GetProperty("topics").GetProperty(topic).Deserialize<Edition>()??throw Failure();
        Validate(topic,e);
        using var local=JsonDocument.Parse(await File.ReadAllBytesAsync(Path.Combine(_web,"document-feed.json"),token));
        var shipped=local.RootElement.GetProperty("topics").GetProperty(topic).GetProperty("id").GetString();
        if(e.id==shipped || e.source==shipped){_pending[topic]="";return "";}
        await Parallel.ForEachAsync(e.files,new ParallelOptions{MaxDegreeOfParallelism=4,CancellationToken=token},async(a,ct)=>{
            var file=Location(topic,a);
            if(await Matches(file,a,ct))return;
            var original=Path.Combine(_web,a.path);
            var bytes=await Matches(original,a,ct)?await File.ReadAllBytesAsync(original,ct):
                await _remote.Get("pages/document/"+a.path,a.bytes,ct,a.sha256);
            ValidateBody(topic,a,bytes);await Put(file,bytes,ct);
        });
        _editions[Key(topic,e.id)]=e;
        _pending[topic]=e.id;return e.id;
    }

    private async Task Retire(string topic,Edition old,Edition? next)
    {
        // Only retire files from the previous validated manifest and only
        // when their bytes still match. Leave unrelated and shared files alone.
        var keep=next?.files.Select(a=>a.sha256).ToHashSet()??[];
        foreach(var a in old.files.Where(a=>!keep.Contains(a.sha256)))
        {
            try {
                var file=Location(topic,a);
                if(await Matches(file,a,CancellationToken.None))File.Delete(file);
            } catch(Exception e) when(e is IOException or UnauthorizedAccessException or InvalidDataException) {}
        }
    }
    private async Task Use(string topic,string id,CancellationToken token)
    {
        Require(_pending.TryGetValue(topic,out var pending)&&id==pending);
        _active.TryGetValue(topic,out var previous);
        if(id==""){
            var pointer=Pointer(topic);PlainPath(pointer);if(File.Exists(pointer))File.Delete(pointer);
        }else{
            var entry=_editions[Key(topic,id)];
            await Put(Pointer(topic),JsonSerializer.SerializeToUtf8Bytes(entry),token);
        }
        _active[topic]=id;_pending.TryRemove(topic,out _);
        if(previous is {Length:>0} && previous!=id && _editions.TryRemove(Key(topic,previous),out var old))
            await Retire(topic,old,id.Length==0 ? null : _editions[Key(topic,id)]);
    }
    public string CatalogFile(){
        const string topic="platforms";
        if(_active.TryGetValue(topic,out var id)&&id.Length>0){
            var asset=_editions[Key(topic,id)].files.Single(a=>a.path=="content/examples.json");
            var file=Location(topic,asset);PlainPath(file);
            Require(new FileInfo(file).Length==asset.bytes && Hash(File.ReadAllBytes(file))==asset.sha256);
            return file;
        }
        return Path.Combine(_web,"content","examples.json");
    }
    private static LocalFileResponse Reply(byte[] data,string mime="application/json")=>
        new(new MemoryStream(data,false),200,"OK","Content-Type: "+mime+"\r\nX-Content-Type-Options: nosniff\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'none'\r\n");
    private static LocalFileResponse Denied(int status=404)=>new(null,status,"Document unavailable","Cache-Control: no-store\r\n");

    public async Task<LocalFileResponse> OpenAsync(string uri,string method,bool permitted,CancellationToken token=default)
    {
        if(!uri.StartsWith(Prefix,StringComparison.Ordinal))return Denied();
        var p=uri[Prefix.Length..].Split('/',3);
        if(p.Length<2||!Topics.Contains(p[0]))return Denied();
        var topic=p[0];
        try{
            if(method=="GET"&&p.Length==3&&ValidHash(p[1])){
                if(!_editions.TryGetValue(Key(topic,p[1]),out var e))return Denied();
                var a=e.files.SingleOrDefault(a=>a.path==p[2]);if(a==null)return Denied();
                var file=Location(topic,a);PlainPath(file);Require(new FileInfo(file).Length==a.bytes);
                var bytes=await File.ReadAllBytesAsync(file,token);Require(Hash(bytes)==a.sha256);
                return Reply(bytes,Path.GetExtension(a.path) switch{".png"=>"image/png",".jpg"=>"image/jpeg",".webp"=>"image/webp",_=>"application/json"});
            }
            if(method!="GET"&&!(method=="POST"&&permitted))return Denied(403);
            var local=method=="GET"&&p[1]=="local"&&p.Length==2;
            var stage=method=="POST"&&p[1]=="stage"&&p.Length==2;
            var activate=method=="POST"&&p[1]=="use"&&p.Length==3;
            var reject=method=="POST"&&p[1]=="reject"&&p.Length==3&&ValidHash(p[2]);
            if(!local&&!stage&&!activate&&!reject)return Denied();
            var update=_updates.GetOrAdd(topic,static _=>new SemaphoreSlim(1));
            var pointer=_pointers.GetOrAdd(topic,static _=>new SemaphoreSlim(1));
            if(!local)await update.WaitAsync(token);
            try{
                string id;
                if(stage)id=await Stage(topic,token);
                else{
                    await pointer.WaitAsync(token);
                    try{
                        if(local)id=await Load(topic,token);
                        else if(reject){
                            // The renderer rejected an otherwise intact edition. A delayed
                            // failure must never revoke a newer successful selection.
                            Require(_active.TryGetValue(topic,out var current)&&current==p[2]);
                            id="";
                            _active[topic]=id;
                            var marker=Pointer(topic);PlainPath(marker);
                            if(File.Exists(marker))File.Delete(marker);
                        }
                        else{id=p[2]=="bundled"?"":p[2];await Use(topic,id,token);}
                    }finally{pointer.Release();}
                }
                return Reply(JsonSerializer.SerializeToUtf8Bytes(new{id}));
            }finally{if(!local)update.Release();}
        }catch(Exception e)when(e is IOException or InvalidDataException or UnauthorizedAccessException or OperationCanceledException or HttpRequestException or JsonException or InvalidOperationException or KeyNotFoundException or ArgumentException or FormatException or OverflowException){
            // A transient local read failure is not a decision to use the bundled edition.
            return Denied(503);
        }
    }
}
