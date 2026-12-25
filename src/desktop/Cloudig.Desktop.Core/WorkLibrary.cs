using System.Security.Cryptography;
using System.Text.Json;

namespace Cloudig.Desktop.Core;

public sealed partial class OptionalWorkComponents
{
    private readonly SemaphoreSlim _management=new(1,1);
    private string Installed(Entry entry)=>Path.Combine(_app,"optional-components",entry.Component,entry.File.Replace('/',Path.DirectorySeparatorChar));
    private string Session(Entry entry)=>Path.Combine(_staging,entry.Sha256.ToLowerInvariant()+".component");
    private static long Size(string path) {
        VerifiedDownloadClient.PlainPath(path);
        return File.Exists(path)?new FileInfo(path).Length:0;
    }
    private static string Text(JsonElement element,string key)=>element.TryGetProperty(key,out var val)?val.GetString()??"":"";
    private JsonElement Describe(string? selected=null) {
        List<object> rows=new();
        foreach(var group in new[]{"libraries","icons","fonts"}){
            foreach(var component in _libraries.GetProperty(group).EnumerateArray()){
                var file=Text(component,"file");
                var sources=group=="fonts"?new[]{Text(component,"source")}:
                    component.TryGetProperty("aliases",out var list)?list.EnumerateArray().Select(a=>a.GetString()!).Where(a=>a.StartsWith("https://",StringComparison.Ordinal)).ToArray():Array.Empty<string>();
                rows.Add(new {id=file,name=group=="fonts"?Text(component,"family"):Text(component,"package"),
                    version=group=="fonts"?component.GetProperty("weight").ToString():Text(component,"version"),
                    kind="bundled",group,files=1,sources,hash=Text(component,"sha256"),enabled=true,
                    bytes=Size(Path.Combine(_app,"web","runtime","dependencies",file)),status="builtIn"});
            }
        }
        // One physical runtime can expose many modules. Report its size once.
        foreach(var bundle in _libraries.GetProperty("bundles").EnumerateArray()){
            var file=Text(bundle,"file");
            var runtime=Path.Combine(_app,"web","runtime");
            var folder=bundle.TryGetProperty("runtime",out var shared)&&shared.GetBoolean()?runtime:Path.Combine(runtime,"dependencies");
            var members=bundle.GetProperty("modules");
            var sources=bundle.TryGetProperty("aliases",out var aliases)?aliases.EnumerateArray().Select(v=>v.GetString()).ToArray():Array.Empty<string>();
            rows.Add(new {id=file,name=Text(bundle,"name"),zh=Text(bundle,"zh"),version="",modules=members,
                kind="bundled",group="runtimes",files=1,sources,enabled=true,
                bytes=Size(Path.Combine(folder,file)),status="builtIn"});
        }
        foreach(var item in _components.EnumerateArray()){
            var id=Text(item,"id");
            var bundled=Text(item,"delivery")=="bundled";
            var parts=item.GetProperty("files").EnumerateArray().ToArray();
            long bytes=0,stored=0,session=0; int count=0,live=0;
            foreach(var part in parts){
                bytes+=part.GetProperty("bytes").GetInt64();
                if(bundled)continue;
                var entry=_entries[Route+id+"/"+Text(part,"file")];
                long local=Size(Installed(entry)),temp=Size(Session(entry));
                stored+=local;session+=temp;
                if(local==entry.Bytes)count++;
                else if(temp==entry.Bytes)live++;
            }
            rows.Add(new {id,name=Text(item,"name"),kind=bundled?"bundled":"optional",group="components",
                sources=parts.Select(p=>Text(p,"url")).Where(s=>s.Length>0).Distinct().ToArray(),
                enabled=!_personal.Disabled(id),bytes,stored,session,files=parts.Length,
                status=bundled?"builtIn":count==parts.Length?"installed":count+live==parts.Length?"session":stored+session>0?"partial":"available"});
        }
        foreach(var item in _personal.Snapshot()){
            rows.Add(new {id=item.Id,name=item.Name,kind="personal",group=item.Mime=="text/css"?"CSS":"JavaScript",local=item.Local,
                sources=new[]{item.Alias},hash=item.Hash,enabled=item.Enabled,bytes=item.Bytes,files=1,status=item.Temporary?"session":"installed"});
        }
        return JsonSerializer.SerializeToElement(new {rows,selected,unreadable=_personal.Unreadable,deviceReady=_deviceReady});
    }

    public async Task<JsonElement> ManageAsync(JsonElement payload,string? picked,CancellationToken ct) {
        using var active=CancellationTokenSource.CreateLinkedTokenSource(ct,_stop.Token);
        await _management.WaitAsync(active.Token);
        try{
            var action=Text(payload,"action");
            if(action=="list")return Describe();
            var id=Text(payload,"id");
            if(action is "local" or "online"){
                if((action=="local")!=(picked is not null))throw new InvalidDataException("LIBRARY_INPUT");
                var alias=Text(payload,"alias").Trim();
                var temporary=payload.GetProperty("temporary").GetBoolean();
                if(!temporary&&!_deviceReady)throw new InvalidDataException("LIBRARY_DEVICE");
                if(_reserved.Contains(alias))throw new InvalidDataException("LIBRARY_RESERVED");
                var added=await _personal.AddAsync(Text(payload,"name"),alias,Text(payload,"mime"),temporary,picked,active.Token);
                return Describe(added.Id);
            }
            if(id.StartsWith("personal-",StringComparison.Ordinal)){
                _personal.Change(id,action);
                return Describe(id);
            }
            var files=_entries.Values.Where(f=>f.Component==id).ToArray();
            if(files.Length==0)throw new InvalidDataException("LIBRARY_FIXED");
            switch(action) {
                case "enable": case "disable":
                    if(!_deviceReady)throw new InvalidDataException("LIBRARY_DEVICE");
                    _personal.SwitchOptional(id,action=="enable");break;
                case "keep": case "preview":
                    foreach(var file in files) {
                        active.Token.ThrowIfCancellationRequested();
                        var result=await OpenAsync("https://cloudig.local"+Route+id+"/"+file.File,"POST",true,action=="preview");
                        if(result.Status!=204)throw new InvalidDataException("LIBRARY_HTTP_"+result.Status);
                    }
                    break;
                case "remove":
                    // Only remove the exact catalog files. Refuse to touch an
                    // unrelated replacement or any user files beside them.
                    var paths=new List<string>();
                    foreach(var file in files)foreach(var path in new[]{Installed(file),Session(file)}){
                        if(_loads.ContainsKey(path))throw new InvalidDataException("LIBRARY_BUSY");
                        VerifiedDownloadClient.PlainPath(path);
                        if(!File.Exists(path))continue;
                        await using var input=File.OpenRead(path);
                        if(input.Length!=file.Bytes || !Convert.ToHexString(await SHA256.HashDataAsync(input,active.Token)).Equals(file.Sha256,StringComparison.OrdinalIgnoreCase))
                            throw new InvalidDataException("LIBRARY_CHANGED");
                        paths.Add(path);
                    }
                    foreach(var path in paths) { VerifiedDownloadClient.PlainPath(path);File.Delete(path); }
                    break;
                default:throw new InvalidDataException("LIBRARY_ACTION");
            }
            return Describe(id);
        } finally{_management.Release();}
    }
}
