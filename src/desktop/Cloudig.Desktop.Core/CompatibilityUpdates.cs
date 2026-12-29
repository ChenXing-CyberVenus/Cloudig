using System.IO.Compression;
using System.Text.Json;
using Cloudig.Bookmarks;

namespace Cloudig.Desktop.Core;

public sealed partial class CompatibilityUpdates
{
    private sealed record Choice(string Id,string? Chrome);
    private sealed record Journal(int High=0,string? HighId=null,Choice? Current=null,Choice? Previous=null,
        Choice? Ready=null,bool Trying=false,string? Failed=null);
    private sealed record Offer(SignedBatch Signed, ComponentView View,string? Fingerprint);
    private readonly SemaphoreSlim _operations = new(1,1);
    private Journal _state = new();
    private SignedBatch? _running;
    private Offer? _offer;
    private bool _readOnly;
    private int Active => _running?.Batch.Sequence ?? 0;
    public string? EditionRoot => _running is null ? null : Root(_running.Id);
    public bool Trial => !_readOnly && _state.Trying;
    public bool Pending => !_readOnly && _state.Ready!=null && !_state.Trying;
    public string? Recovery {get;private set;}
    private string Root(string id)
    {
        Require(Digest(id));
        return Path.Combine(_home,"editions",id);
    }

    // Check existing parents before creating any children. Neither a feed nor
    // a restored local journal can introduce a path outside this closed set.
    private string Safe(string path)
    {
        for(string? part=path;part is not null;part=Path.GetDirectoryName(part))
        {
            try { Require((File.GetAttributes(part) & FileAttributes.ReparsePoint)==0,"COMPAT_LINK"); }
            catch(FileNotFoundException) { }
            catch(DirectoryNotFoundException) { }
            if(part.Equals(Path.GetDirectoryName(_home),StringComparison.OrdinalIgnoreCase)) return path;
        }
        throw new InvalidDataException("COMPAT_PATH");
    }
    private void Write(string path,byte[] bytes)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(Safe(path))!);
        var tmp = path+"."+Guid.NewGuid().ToString("N")+".tmp";
        try
        {
            using(var output=new FileStream(tmp,FileMode.CreateNew,FileAccess.Write,FileShare.None))
            {
                output.Write(bytes);
                output.Flush(true);
            }
            File.Move(tmp,path,true);
        }
        finally { if(File.Exists(tmp)) File.Delete(tmp); }
    }
    private string Index => Path.Combine(_home,"current.json");
    private void Commit(Journal next)
    {
        Write(Index,JsonSerializer.SerializeToUtf8Bytes(next,Json));
        _state=next;
    }
    private byte[] ReadSmall(string file)
    {
        Require(new FileInfo(Safe(file)).Length<=ManifestLimit);
        return File.ReadAllBytes(file);
    }
    private static bool Matches(string path,long size,string hash) =>
        File.Exists(path) && new FileInfo(path).Length==size && FileHash(path)==hash;
    private async Task<SignedBatch> VerifyAsync(string id,CancellationToken token)
    {
        var root=Root(id);
        var signed=ReadSigned(ReadSmall(Path.Combine(root,"signed.json")));
        Require(id==signed.Id);
        foreach(var f in signed.Batch.Files)
        {
            token.ThrowIfCancellationRequested();
            Require(Matches(Safe(Path.Combine(root,f.Name)),f.Size,f.Hash),"COMPAT_FILE");
        }
        var bookmarks=Path.Combine(root,"bookmarks");
        await BookmarkPackageLoader.LoadAsync(Path.Combine(bookmarks,"bookmark-package.json"),Path.Combine(bookmarks,"artifacts"),token);
        // The human-readable changelog is hash-checked above. Its prose is never an activation requirement.
        return signed;
    }

    public async Task StartAsync(BookmarkCapabilityHost bookmarks,CancellationToken token)
    {
        if(!File.Exists(Index)) return;
        try
        {
            _state=JsonSerializer.Deserialize<Journal>(ReadSmall(Index),Json) ?? throw new InvalidDataException();
            Require(_state.High>0 && Digest(_state.HighId) && (!_state.Trying || _state.Ready!=null));
            if(_state.Ready is {} trial)
            {
                try
                {
                    Require(!_state.Trying,"COMPAT_INTERRUPTED");
                    var verified=await VerifyAsync(trial.Id,token);
                    Require(verified.Batch.Sequence==_state.High && trial.Id==_state.HighId);
                    Commit(_state with { Trying=true });
                    await bookmarks.SwitchAsync(Root(trial.Id),trial.Chrome,()=>{},token);
                    _running=verified;
                    return;
                }
                catch(Exception error) when (!token.IsCancellationRequested)
                {
                    Recovery=Failure(error);
                    Commit(_state with {Trying=false,Failed=trial.Id,Ready=null});
                }
            }
            while(_state.Current is {} current)
            {
                try
                {
                    var verified=await VerifyAsync(current.Id,token);
                    Require(verified.Batch.Sequence<=_state.High);
                    await bookmarks.SwitchAsync(Root(current.Id),current.Chrome,()=>{},token);
                    _running=verified;
                    break;
                }
                catch(Exception error) when (!token.IsCancellationRequested)
                {
                    Recovery=Failure(error);
                    Commit(_state with {Current=_state.Previous,Previous=null,Failed=current.Id});
                }
            }
            Sweep();
        }
        catch(Exception error) when (!token.IsCancellationRequested)
        {
            _readOnly=true; Recovery=Failure(error);
        }
    }
    // Called only after the Engine handshake and the actual Reader module load,
    // before opening or recovering the selected Library. A crash leaves Trying set.
    public ComponentView? Activated {get;private set;}
    public void ConfirmStartup()
    {
        if(!_state.Trying || _readOnly) return;
        Require(_state.Ready!=null && _state.Ready.Id==_running?.Id);
        Commit(_state with {Previous=_state.Current,Current=_state.Ready,Ready=null,Trying=false,Failed=null});
        Activated=new("activated",Active,Active,Zh:_running!.Batch.Zh,En:_running.Batch.En);
        Sweep();
    }

    private string? Local(UpdateFile f)
    {
        if(EditionRoot is {} root && Matches(Safe(Path.Combine(root,f.Name)),f.Size,f.Hash)) return Path.Combine(root,f.Name);
        var original=Path.Combine(_base,f.Name);
        return Matches(original,f.Size,f.Hash) ? original : null;
    }
    private string Block(UpdatePart p)=>Safe(Path.Combine(_home,"blocks",p.Hash));
    private bool Cached(UpdatePart p)=>Matches(Block(p),p.Size,p.Hash);
    private static string Group(string path) => path.StartsWith("bookmarks/",StringComparison.Ordinal) ? "bookmarks" :
        path.StartsWith("app/engine/",StringComparison.Ordinal) || path=="app/web/shared/parser-history.json" ? "parser" : "reader";
    private void Fresh(SignedBatch s)
    {
        Require(s.Batch.Expires>DateTimeOffset.UtcNow.ToUnixTimeSeconds(),"COMPAT_EXPIRED");
        Require(s.Batch.Sequence>_state.High || s.Batch.Sequence==_state.High && s.Id==_state.HighId,"COMPAT_REPLAY");
        Require(s.Id!=_state.Failed,"COMPAT_ROLLBACK");
    }
    public async Task<ComponentView> CheckAsync(BookmarkCapabilityHost bookmarks,CancellationToken token)
    {
        if(!await _operations.WaitAsync(0,token)) return new("busy",Active);
        try
        {
            if(_readOnly) return new("failed",Active,Code:Recovery);
            if(_state.Ready!=null) return new("ready",Active,_state.High,Chrome:_state.Ready.Chrome switch {null or "skip"=>null,"manual"=>"manual",_=>"pending"});
            _offer=null;
            byte[] envelope;
            try { envelope=await FetchAsync("latest.json",ManifestLimit,token); }
            catch(HttpRequestException e) when(e.StatusCode==System.Net.HttpStatusCode.NotFound &&
                _running==null && _state.High==0)
            {
                // A newly shipped host may have no independent component channel yet.
                // Report only the local bundle. A missing block or prior channel is still an error.
                return new("bundled",0);
            }
            var signed=ReadSigned(envelope);
            if(signed.Id==_running?.Id) return new("current",Active,Chrome:bookmarks.SyncStatus);
            Fresh(signed);
            var b=signed.Batch;
            var changed=b.Files.Where(f=>!Matches(Path.Combine(EditionRoot??_base,f.Name),f.Size,f.Hash)).ToArray();
            // An initial signed inventory lets a new installation verify that it
            // is current without a spurious zero-byte update or a journal write.
            if(changed.Length==0)
            {
                _offer=null;
                return new("current",Active,Chrome:bookmarks.SyncStatus);
            }
            var groups=changed.Select(f=>Group(f.Name)).Distinct().ToArray();
            var bytes=changed.Where(f=>!Matches(Safe(Path.Combine(Root(signed.Id),f.Name)),f.Size,f.Hash) && Local(f)==null).SelectMany(f=>f.Parts).Distinct().Where(p=>!Cached(p)).Sum(p=>(long)p.Size);
            var target=groups.Contains("bookmarks") ? await bookmarks.SyncFingerprintAsync(token) : null;
            var view=new ComponentView("available",Active,b.Sequence,bytes,groups,b.Zh,b.En,signed.Id,
                Chrome:target is null ? null : target=="manual" ? "manual" : target.Contains("-auto-",StringComparison.Ordinal) ? "automatic" : "installed");
            _offer=new(signed,view,target);
            return view;
        }
        catch(Exception error) when(!token.IsCancellationRequested) {return new("failed",Active,Code:Failure(error),Chrome:bookmarks.SyncStatus);}
        finally { _operations.Release(); }
    }

    public async Task<ComponentView> InstallAsync(string ticket,bool sync,BookmarkCapabilityHost bookmarks,
        Action<long,long> progress,CancellationToken token,Action<string>? phase=null)
    {
        await _operations.WaitAsync(token);
        try
        {
            var offer=_offer;
            if(_readOnly || _state.Ready!=null || offer==null || offer.Signed.Id!=ticket || ticket==_running?.Id)
                return new("failed",Active,Code:"COMPAT_STALE");
            var signed=offer.Signed;
            var b=signed.Batch;
            Fresh(signed);
            var root=Root(ticket);
            var files=b.Files.Where(f=>!Matches(Safe(Path.Combine(root,f.Name)),f.Size,f.Hash)).ToArray();
            var need=files.Where(f=>Local(f)==null).SelectMany(f=>f.Parts).Distinct().Where(p=>!Cached(p)).Sum(p=>(long)p.Size);
            Require(FreeSpace(_home)>=files.Sum(f=>(long)f.Size)+need+2*MiB,"COMPAT_SPACE");
            Commit(_state with {High=b.Sequence,HighId=ticket});
            long done=0;
            progress(0,need);
            foreach(var f in files)
            {
                token.ThrowIfCancellationRequested();
                byte[] data;
                if(Local(f) is {} local) data=File.ReadAllBytes(local);
                else
                {
                    using var archive=new MemoryStream();
                    foreach(var part in f.Parts)
                    {
                        var cached=Cached(part);
                        var block=cached ? File.ReadAllBytes(Block(part)) : await FetchAsync("blocks/"+part.Hash,part.Size,token);
                        Require(block.Length==part.Size && Hash(block)==part.Hash,"COMPAT_BLOCK");
                        if(!cached)
                        {
                            Write(Block(part),block);
                            done+=part.Size;
                            progress(done,need);
                        }
                        archive.Write(block);
                    }
                    archive.Position=0;
                    using var unzip=new GZipStream(archive,CompressionMode.Decompress);
                    data=new byte[f.Size];
                    unzip.ReadExactly(data);
                    Require(unzip.ReadByte()==-1);
                }
                Require(data.Length==f.Size && Hash(data)==f.Hash,"COMPAT_FILE");
                Write(Path.Combine(root,f.Name),data);
            }
            Write(Path.Combine(root,"signed.json"),signed.Envelope);
            phase?.Invoke("verifying");
            await VerifyAsync(ticket,token);
            Fresh(signed);
            token.ThrowIfCancellationRequested();
            var changedBookmarks=offer.View.Groups!.Contains("bookmarks");
            var approval=changedBookmarks ? offer.Fingerprint=="manual" ? "manual" : sync ? offer.Fingerprint : "skip" : _state.Current?.Chrome;
            var selected=new Choice(ticket,approval);
            phase?.Invoke("installing");
            _offer=null;
            if(offer.View.Groups!.Any(g=>g!="bookmarks"))
            {
                Commit(_state with {Ready=selected,Trying=false});
                return new("ready",Active,b.Sequence,Chrome:!changedBookmarks ? null : approval switch { null or "skip"=>null,"manual"=>"manual",_=>"pending"});
            }
            await bookmarks.SwitchAsync(root,approval,()=>{
                Commit(_state with {Previous=_state.Current,Current=selected,Failed=null});
                _running=signed;
            },token);
            return new("installed",Active,b.Sequence,Chrome:bookmarks.SyncStatus);
        }
        catch(Exception error) when(!token.IsCancellationRequested)
        {
            System.Diagnostics.Trace.WriteLine($"Compatibility installation: {Failure(error)}");
            return new("failed",Active,Code:Failure(error));
        }
        finally { _operations.Release(); }
    }

    // Only at cold startup. Retain the last working edition and any interrupted
    // download. Never recurse into a user-supplied directory or delete unknown files.
    private void Sweep()
    {
        try
        {
            var keep=new[]{_state.HighId,_state.Current?.Id,_state.Previous?.Id,_state.Ready?.Id};
            var parent=Safe(Path.Combine(_home,"editions"));
            if(Directory.Exists(parent))
            foreach(var dir in Directory.EnumerateDirectories(parent))
            {
                var name=Path.GetFileName(dir);
                if(!Digest(name) || keep.Contains(name)) continue;
                foreach(var slot in Slots.Append("signed.json"))
                {
                    var file=Safe(Path.Combine(dir,slot));
                    if(File.Exists(file)) File.Delete(file);
                }
                foreach(var folder in Slots.SelectMany(name=>{
                    var list=new List<string>();var path=Path.GetDirectoryName(name);
                    while(!string.IsNullOrEmpty(path)){list.Add(path);path=Path.GetDirectoryName(path);}
                    return list;
                }).Distinct().OrderByDescending(p=>p.Length).Append(""))
                {
                    var path=Safe(Path.Combine(dir,folder));
                    if(Directory.Exists(path) && !Directory.EnumerateFileSystemEntries(path).Any()) Directory.Delete(path);
                }
            }
            var blocks=Safe(Path.Combine(_home,"blocks"));
            if(_state.Current?.Id==_state.HighId && Directory.Exists(blocks))
                foreach(var block in Directory.EnumerateFiles(blocks))
                    if(Digest(Path.GetFileName(block))) File.Delete(Safe(block));
        }
        catch(Exception e) when(e is IOException or UnauthorizedAccessException or InvalidDataException) { }
    }
}
