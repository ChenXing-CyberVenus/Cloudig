using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Cloudig.Desktop.Core;

/// <summary>One exact reference, one user-chosen browser file. The work frame
/// can neither add a reference nor ask the native client to fetch an address.</summary>
internal sealed class PersonalWorkComponents
{
    internal const int Limit = 32*1024*1024;
    internal sealed record Item(string Id, string Name, string Alias, string Mime, string Hash, int Bytes, bool Enabled, bool Temporary, bool Local);
    private sealed record State(Item[] Items, string[] Disabled);
    private sealed record Receipt(string Content, string Proof);
    private readonly string _store, _temporary, _config;
    private readonly byte[] _key;
    private readonly Dictionary<string,Item> _items = new(StringComparer.Ordinal);
    private readonly HashSet<string> _disabled = new(StringComparer.Ordinal);
    private readonly HashSet<string> _sessions = new();
    private bool _unreadable;
    private static readonly JsonSerializerOptions Wire = new(JsonSerializerDefaults.Web);
    internal PersonalWorkComponents(string app,string staging,string? device,string? key) {
        _store=Path.Combine(app,"optional-components","personal");
        _temporary=staging;
        _key=key is null?RandomNumberGenerator.GetBytes(32):Convert.FromHexString(key);
        var account=Digest(_key)[..16];
        _config=Path.Combine(device??_store,"libraries-"+account+".json");
        try {
            VerifiedDownloadClient.PlainPath(_config);
            if(!File.Exists(_config))return;
            if(new FileInfo(_config).Length>4*1024*1024)throw new InvalidDataException();
            var record=JsonSerializer.Deserialize<Receipt>(File.ReadAllBytes(_config))??throw new InvalidDataException();
            var content=Convert.FromBase64String(record.Content);
            if(!CryptographicOperations.FixedTimeEquals(HMACSHA256.HashData(_key,content),Convert.FromBase64String(record.Proof)))throw new InvalidDataException();
            var state=JsonSerializer.Deserialize<State>(content)??throw new InvalidDataException();
            foreach(var item in state.Items) {
                if(!Regex.IsMatch(item.Id,@"^personal-[0-9a-f]{64}$")||item.Temporary)throw new InvalidDataException();
                _items.Add(item.Id,item);
            }
            _disabled.UnionWith(state.Disabled);
        } catch(Exception e) when(e is InvalidDataException or IOException or UnauthorizedAccessException or FormatException or JsonException or ArgumentException) {
            _items.Clear(); _disabled.Clear(); _unreadable=true;
        }
    }
    private static string Digest(byte[] bytes)=>Convert.ToHexStringLower(SHA256.HashData(bytes));
    private void Save() {
        if(_unreadable) throw new InvalidDataException("LIBRARY_STATE");
        var content=JsonSerializer.SerializeToUtf8Bytes(new State(_items.Values.Where(i=>!i.Temporary).ToArray(),_disabled.ToArray()));
        if(content.Length>2*1024*1024) throw new InvalidDataException("LIBRARY_LIMIT");
        WriteOwned(_config,JsonSerializer.SerializeToUtf8Bytes(new Receipt(Convert.ToBase64String(content),Convert.ToBase64String(HMACSHA256.HashData(_key,content)))),true);
    }
    private static void WriteOwned(string path,byte[] bytes,bool replace) {
        VerifiedDownloadClient.PlainPath(path);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        VerifiedDownloadClient.PlainPath(path);
        var stage=path+"."+Guid.NewGuid().ToString("N")+".part";
        try {
            using(var output=new FileStream(stage,FileMode.CreateNew,FileAccess.Write,FileShare.None)){output.Write(bytes);output.Flush(true);}
            File.Move(stage,path,replace);
        } finally { if(File.Exists(stage))File.Delete(stage); }
    }
    private string Location(Item item) => Path.Combine(item.Temporary?_temporary:_store,item.Id+".bin");
    private byte[] Verified(Item item) {
        var path=Location(item); VerifiedDownloadClient.PlainPath(path);
        if(!File.Exists(path)||new FileInfo(path).Length!=item.Bytes)throw new InvalidDataException("LIBRARY_CHANGED");
        var bytes=File.ReadAllBytes(path);
        if(Digest(bytes)!=item.Hash)throw new InvalidDataException("LIBRARY_CHANGED");
        return bytes;
    }
    internal bool Unreadable=>_unreadable;
    internal bool Disabled(string id)=>_disabled.Contains(id);
    internal Item[] Snapshot()=>_items.Values.ToArray();
    internal byte[] Catalog() {
        return JsonSerializer.SerializeToUtf8Bytes(new { disabled=_disabled.ToArray(), libraries=_items.Values.Select(i=>new {
            id=i.Id,name=i.Name,enabled=i.Enabled,delivery="personal",files=new[]{new {file="content",bytes=i.Bytes,mime=i.Mime,aliases=new[]{i.Alias}}}
        })},Wire);
    }
    internal LocalFileResponse Read(string id,string method,string headers) {
        if(!_items.TryGetValue(id,out var item)||!item.Enabled)return new(null,404,"Unavailable",headers);
        if(method is not ("HEAD" or "GET"))return new(null,405,"Not allowed",headers);
        var bytes=Verified(item);
        return new(method=="HEAD"?null:new MemoryStream(bytes,false),200,"OK",headers+$"Content-Type: {item.Mime}\r\nContent-Length: {item.Bytes}\r\n");
    }
    internal void SwitchOptional(string id,bool enabled) {
        var previous=_disabled.Contains(id);
        if(enabled)_disabled.Remove(id);else _disabled.Add(id);
        try{Save();}catch{if(previous)_disabled.Add(id);else _disabled.Remove(id);throw;}
    }
    internal void Change(string id,string action){
        if(!_items.TryGetValue(id,out var prior))throw new InvalidDataException("LIBRARY_GONE");
        var file=Location(prior);
        if(action=="remove"){
            VerifiedDownloadClient.PlainPath(file);
            _items.Remove(id);
            try {
                if(!prior.Temporary)Save();
                if(File.Exists(file))File.Delete(file);
            } catch {_items[id]=prior;if(!prior.Temporary)Save();throw;}
            return;
        }
        if(action=="keep"&&prior.Temporary){
            var saved=prior with {Temporary=false};
            Store(saved,Verified(prior));return;
        }
        if(action is not ("enable" or "disable"))throw new InvalidDataException("LIBRARY_ACTION");
        if(action=="enable")Verified(prior);
        _items[id]=prior with {Enabled=action=="enable"};
        try{if(!prior.Temporary)Save();}catch{_items[id]=prior;throw;}
    }
    private void Store(Item item,byte[] bytes){
        var file=Location(item);
        VerifiedDownloadClient.PlainPath(file);
        if(File.Exists(file))Verified(item);else WriteOwned(file,bytes,false);
        if(item.Temporary)_sessions.Add(file);
        var previous=_items.GetValueOrDefault(item.Id);_items[item.Id]=item;
        try{if(!item.Temporary)Save();}
        catch {if(previous is null)_items.Remove(item.Id);else _items[item.Id]=previous;throw;}
    }
    internal async Task<Item> AddAsync(string name,string alias,string mime,bool temporary,string? picked,CancellationToken ct) {
        name=name.Trim();alias=alias.Trim();
        if(name.Length is <1 or >100 ||name.Any(char.IsControl)||alias.Length is <1 or >2048||alias.Any(char.IsControl)||
           mime is not ("text/javascript" or "text/css")||_items.Count>=512)throw new InvalidDataException("LIBRARY_INPUT");
        if(_items.Values.Any(i=>i.Alias==alias))throw new InvalidDataException("LIBRARY_DUPLICATE");
        if(!Uri.TryCreate(alias,UriKind.Absolute,out var url)||!IsExternal(url))throw new InvalidDataException("LIBRARY_URL");
        byte[] bytes;
        if(picked is not null){
            var ext=Path.GetExtension(picked).ToLowerInvariant();
            if(mime=="text/css"?ext!=".css":ext is not (".js" or ".mjs"))throw new InvalidDataException("LIBRARY_TYPE");
            VerifiedDownloadClient.PlainPath(picked);
            await using var source=File.OpenRead(picked);
            if(source.Length is <1 or >Limit)throw new InvalidDataException("LIBRARY_SIZE");
            bytes=new byte[source.Length];await source.ReadExactlyAsync(bytes,ct);
        }else bytes=await FetchAsync(url,mime,ct);
        var text=new UTF8Encoding(false,true).GetString(bytes);
        if(text.Contains('\0')||Regex.IsMatch(text,@"^\s*(?:\uFEFF\s*)?<(?:!doctype|html|head|script|body)\b",RegexOptions.IgnoreCase))
            throw new InvalidDataException("LIBRARY_TYPE");
        var hash=Digest(bytes);
        var entry=new Item("personal-"+Digest(Encoding.UTF8.GetBytes(_config+"\n"+alias+"\n"+hash)),name,alias,mime,hash,bytes.Length,true,temporary,picked is not null);
        ct.ThrowIfCancellationRequested();Store(entry,bytes);return entry;
    }
    internal void Close(){
        foreach(var path in _sessions){VerifiedDownloadClient.PlainPath(path);if(File.Exists(path))File.Delete(path);}
        CryptographicOperations.ZeroMemory(_key);
    }
    internal static bool IsExternal(Uri url)=>url.IsAbsoluteUri && url.Scheme=="https"&&url.IsDefaultPort&&url.UserInfo.Length==0&&
        url.Fragment.Length==0&&url.HostNameType==UriHostNameType.Dns&&url.IdnHost.Contains('.')&&
        !url.IdnHost.EndsWith(".local",StringComparison.OrdinalIgnoreCase)&&!url.IdnHost.EndsWith(".invalid",StringComparison.OrdinalIgnoreCase);
    internal static bool PublicAddress(IPAddress ip) {
        if(ip.IsIPv4MappedToIPv6)ip=ip.MapToIPv4();
        var b=ip.GetAddressBytes();
        if(b.Length==16)return (b[0]&0xe0)==0x20 && !(b[0]==0x20 && (b[1]==2 || b[1]==1 && (b[2]<2 || b[2]==13 && b[3]==184)));
        return b.Length==4 && b[0] is not (0 or 10 or 127 or >=224) &&
            !(b[0]==100 && b[1] is >=64 and <128) && !(b[0]==169 && b[1]==254) &&
            !(b[0]==172 && b[1] is >=16 and <=31) && !(b[0]==192 && b[1] is 0 or 168) &&
            !(b[0]==198 && (b[1] is 18 or 19 || b[1]==51 && b[2]==100)) && !(b[0]==203 && b[1]==0 && b[2]==113);
    }
    // Only a direct, explicitly chosen public file. No ambient cookies or
    // credentials, no redirects, no second DNS resolution between check and use.
    private static async ValueTask<Stream> Connect(SocketsHttpConnectionContext context,CancellationToken token) {
        var addresses=await Dns.GetHostAddressesAsync(context.DnsEndPoint.Host,token);
        foreach(var ip in addresses.Where(PublicAddress).OrderBy(i=>i.AddressFamily==AddressFamily.InterNetwork?0:1)){
            var socket=new Socket(ip.AddressFamily,SocketType.Stream,ProtocolType.Tcp);
            try{await socket.ConnectAsync(ip,443,token);return new NetworkStream(socket,true);}
            catch(SocketException){socket.Dispose();}
            catch{socket.Dispose();throw;}
        }
        throw new IOException("LIBRARY_NETWORK");
    }
    private static async Task<byte[]> FetchAsync(Uri url,string mime,CancellationToken ct){
        using var client=new HttpClient(new SocketsHttpHandler { AllowAutoRedirect=false,UseCookies=false,UseProxy=false,ConnectCallback=Connect }){Timeout=Timeout.InfiniteTimeSpan};
        using var limit=CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(TimeSpan.FromSeconds(30));
        using var response=await client.GetAsync(url,HttpCompletionOption.ResponseHeadersRead,limit.Token);
        if(response.StatusCode!=HttpStatusCode.OK)throw new InvalidDataException("LIBRARY_HTTP_"+(int)response.StatusCode);
        var type=response.Content.Headers.ContentType?.MediaType?.ToLowerInvariant();
        if(mime=="text/css"?type!="text/css":type is not ("text/javascript" or "application/javascript" or "application/ecmascript" or "text/ecmascript"))
            throw new InvalidDataException("LIBRARY_TYPE");
        if(response.Content.Headers.ContentLength>Limit)throw new InvalidDataException("LIBRARY_SIZE");
        await using var source=await response.Content.ReadAsStreamAsync(limit.Token);
        using var output=new MemoryStream();
        var buffer=new byte[81920];
        int read;
        while((read=await source.ReadAsync(buffer,limit.Token))>0){
            if(output.Length+read>Limit)throw new InvalidDataException("LIBRARY_SIZE");
            output.Write(buffer,0,read);
        }
        if(output.Length==0)throw new InvalidDataException("LIBRARY_SIZE");
        return output.ToArray();
    }
}
