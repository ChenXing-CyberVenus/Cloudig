using System.IO.Compression;
using System.Text.Json;
using System.Text.RegularExpressions;
using static Cloudig.Desktop.Core.PublicationHttp;
using static Cloudig.Desktop.Core.VerifiedDownloadClient;

namespace Cloudig.Desktop.Core;

internal sealed class ExamplePacks(HttpClient? http)
{
    private readonly PublicationHttp _client = new(http);
    private const int MaxFile=256*1024*1024, MaxBlock=32*1024*1024;
    private sealed record Part(int Block,int Start,int Length,bool Base64,int Offset);
    private static string Text(JsonElement e,string key) => e.GetProperty(key).GetString()??"";
    private static void CheckFile(JsonElement meta,string path){
        Require(Text(meta,"path")==path && ValidHash(Text(meta,"sha256")) &&
            meta.GetProperty("bytes").GetInt32() is >0 and <=MaxFile);
    }
    public static void CheckCatalog(JsonElement catalog)
    {
        Require(Text(catalog,"format")=="cloudig/public-examples/1");
        var transport=catalog.GetProperty("transport");
        Require(ValidHash(Text(transport,"archive_sha256")) && Text(transport,"format")=="cloudig/example-packs/2" && ValidHash(Text(transport,"sha256")) &&
            transport.GetProperty("bytes").GetInt32() is >0 and <=8*1024*1024);
        var rows=catalog.GetProperty("examples");
        Require(rows.GetArrayLength() is >0 and <=2500);
        var keys=new HashSet<string>(); var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach(var row in rows.EnumerateArray()){
            var id=Text(row,"id"); var file=Text(row.GetProperty("html"),"file");
            Require(Regex.IsMatch(id,@"\Aexample-[a-f0-9]{20}\z") && keys.Add(id) && names.Add(file));
            Require(file.Length is >5 and <=180 && file.EndsWith(".html",StringComparison.Ordinal)
                && Path.GetFileName(file)==file && file.IndexOfAny(Path.GetInvalidFileNameChars())<0 &&
                !Regex.IsMatch(file,@"^(CON|AUX|PRN|NUL|COM[0-9]|LPT[0-9])(\.|$)",RegexOptions.IgnoreCase));
            CheckFile(row.GetProperty("html"),"html/"+file);
            CheckFile(row.GetProperty("record"),"records/"+id+".json");
            Require(Regex.IsMatch(Text(row,"platform"),@"\A[a-z0-9_-]{1,64}\z") &&
                Text(row,"profile") is "light" or "full" or "tree");
        }
    }
    private static byte[] Inflate(JsonElement pack,byte[] stored)
    {
        int raw=pack.GetProperty("raw").GetInt32();
        if(raw==stored.Length)return stored;
        using var input=new MemoryStream(stored);
        using Stream decoder=pack.TryGetProperty("coding",out var codec) && codec.GetString()=="br"
            ?new BrotliStream(input,CompressionMode.Decompress):new GZipStream(input,CompressionMode.Decompress);
        var bytes=new byte[raw];
        decoder.ReadExactly(bytes);
        Require(decoder.ReadByte()==-1);
        return bytes;
    }
    private static void Copy(byte[] raw, Part part,byte[] output){
        var source=raw.AsSpan(part.Start,part.Length);
        if(!part.Base64)source.CopyTo(output.AsSpan(part.Offset));
        else Require(System.Buffers.Text.Base64.EncodeToUtf8(source,output.AsSpan(part.Offset),out _,out _)
            == System.Buffers.OperationStatus.Done);
    }
    // An older archive may still contain this exact example. Its index only
    // supplies a recipe, never the authoritative filename, size or final hash.
    private async Task<byte[]> Restore(string root,JsonElement transport, JsonElement file, Action<DownloadProgress>? progress,CancellationToken token)
    {
        var candidate=Path.Combine(root,"docs","examples","Cloudig-Examples.zip");
        if(!File.Exists(candidate))candidate=Environment.GetEnvironmentVariable("CLOUDIG_EXAMPLE_EDITION");
        if(!string.IsNullOrWhiteSpace(candidate)&&Path.IsPathFullyQualified(candidate)&&!candidate.StartsWith(@"\\",StringComparison.Ordinal)&&File.Exists(candidate)){
            try{
                PlainPath(candidate);
                using var stream=File.OpenRead(candidate);
                Require(stream.Length<1024*1024*1024);
                using var zip=new ZipArchive(stream,ZipArchiveMode.Read);
                var index=zip.GetEntry("index.json")??throw new InvalidDataException("Missing example index");
                Require(index.Length is >0 and <=8*1024*1024);
                var bytes = new byte[(int)index.Length];
                await using(var input=index.Open())await input.ReadExactlyAsync(bytes,token);
                return await RestoreEntry(transport,file,bytes,zip,progress,token);
            }catch(Exception e)when(e is IOException or InvalidDataException or UnauthorizedAccessException or JsonException or KeyNotFoundException or InvalidOperationException or FormatException or OverflowException or ArgumentException or NotSupportedException){
                // Missing, changed or damaged local entries may use the current
                // published recipe. Never fall back for a cancelled operation.
                token.ThrowIfCancellationRequested();
            }
        }
        var rawTable=await _client.Get("example-data/index.json",transport.GetProperty("bytes").GetInt32(),token,Text(transport,"sha256"));
        return await RestoreEntry(transport,file,rawTable,null,progress,token);
    }

    private async Task<byte[]> RestoreEntry(JsonElement transport,JsonElement file,byte[] rawTable,ZipArchive? offline,Action<DownloadProgress>? progress,CancellationToken token)
    {
        async Task<byte[]> Read(string name,int count,string digest){
            if(offline==null)return await _client.Get("example-data/"+name,count,token,digest);
            var entry=offline.GetEntry(name)??throw new InvalidDataException("Missing offline block");
            Require(entry.Length==count);
            var bytes=new byte[count];await using var input=entry.Open();await input.ReadExactlyAsync(bytes,token);
            Require(Hash(bytes)==digest);return bytes;
        }
        using var table=JsonDocument.Parse(rawTable);
        var index=table.RootElement;
        Require(Text(index,"format")==Text(transport,"format"));
        var f=index.GetProperty("files").EnumerateArray().Single(row=>Text(row,"path")==Text(file,"path"));
        int total=file.GetProperty("bytes").GetInt32();
        Require(Text(f,"sha256")==Text(file,"sha256") && f.GetProperty("bytes").GetInt32()==total);
        var blocks=index.GetProperty("packs").EnumerateArray().ToArray();
        var parts=new List<Part>(); int offset=0;
        Require(f.GetProperty("parts").GetArrayLength() is >0 and <=65536);
        foreach(var t in f.GetProperty("parts").EnumerateArray()){
            Require(t.GetArrayLength()==4);
            int id=t[0].GetInt32(),start=t[1].GetInt32(),length=t[2].GetInt32(),mode=t[3].GetInt32();
            Require(id>=0&&id<blocks.Length&&mode is 0 or 1);
            int raw=blocks[id].GetProperty("raw").GetInt32();
            Require(raw is >0 and <=MaxBlock && length>0 && start>=0 && start<=raw-length);
            parts.Add(new Part(id,start,length,mode==1,offset));
            offset+=mode==1 ? 4*((length+2)/3):length;
            Require(offset<=total);
        }
        Require(offset==total);
        var output=new byte[total]; int done=0;long transfer=0,expanded=0;
        foreach(var group in parts.GroupBy(p=>p.Block)){
            var pack=blocks[group.Key]; string hash=Text(pack,"sha256");
            int size=pack.GetProperty("bytes").GetInt32();
            Require(ValidHash(hash)&&size>0&&size<=pack.GetProperty("raw").GetInt32() && (transfer+=size)<=512L*1024*1024);
            Require((expanded+=pack.GetProperty("raw").GetInt32())<=1024L*1024*1024);
            var bytes=Inflate(pack,await Read(hash+".bin",size,hash));
            foreach(var part in group){
                token.ThrowIfCancellationRequested();Copy(bytes,part,output);
                done+=part.Base64?4*((part.Length+2)/3):part.Length;
            }
            progress?.Invoke(new(done,total));
        }
        Require(Hash(output)==Text(file,"sha256")); return output;
    }

    public async Task<VerifiedDownloadResult> Save(JsonElement catalog, string root,string id,string format,Action<DownloadProgress>? progress,CancellationToken token)
    {
        CheckCatalog(catalog);
        Require(format is "html" or "json");
        var entry=catalog.GetProperty("examples").EnumerateArray().Single(x=>Text(x,"id")==id);
        var meta=entry.GetProperty(format=="html"?"html":"record");
        var rel=Text(meta,"path");var hash=Text(meta,"sha256");int bytes=meta.GetProperty("bytes").GetInt32();
        var folder=Path.Combine(Path.GetFullPath(root),"docs","examples",format=="html"?"html":"records");
        PlainPath(folder);Directory.CreateDirectory(folder);PlainPath(folder);
        var target=Path.Combine(folder,Path.GetFileName(rel));
        for(int i=0;i<2;i++){
            PlainPath(target);
            if(!File.Exists(target))break;
            await using var stream=File.OpenRead(target);
            if(stream.Length==bytes&&Convert.ToHexStringLower(await System.Security.Cryptography.SHA256.HashDataAsync(stream,token))==hash){
                progress?.Invoke(new(bytes,bytes));return new(target,true);
            }
            if(i==1)throw new IOException("The requested file already exists with different contents.");
            target=Path.Combine(folder,Path.GetFileNameWithoutExtension(rel)+"-"+hash[..12]+Path.GetExtension(rel));
        }
        var data=await Restore(root,catalog.GetProperty("transport"),meta,progress,token);
        var staging=Path.Combine(folder,".cloudig-"+Guid.NewGuid().ToString("N")+".part");
        try{
            await using(var stream=new FileStream(staging,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                await stream.WriteAsync(data,token);stream.Flush(true);
            }
            token.ThrowIfCancellationRequested();PlainPath(folder);PlainPath(target);File.Move(staging,target,false);
            return new(target,false);
        } finally {if(File.Exists(staging)){PlainPath(staging);File.Delete(staging);}}
    }
}
