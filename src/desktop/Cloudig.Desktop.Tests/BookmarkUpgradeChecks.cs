using System.Text.Json.Nodes;
using System.Text;
using System.Security.Cryptography;
using Cloudig.Bookmarks;
using Cloudig.Desktop.Core;

static class BookmarkUpgradeChecks
{
    public static async Task Run(string scope, string manifest, string artifacts, string seed)
    {
        var root = Path.Combine(scope,"Upgrade fixture");
        Directory.CreateDirectory(Path.Combine(root,"Default"));
        var file=Path.Combine(root,"Default","Bookmarks");
        File.Copy(Path.Combine(seed,"Default","Bookmarks"),file);
        File.Copy(Path.Combine(seed,"Local State"),Path.Combine(root,"Local State"));
        var browser=BookmarkBrowserState.Closed;
        var settingsPath=Path.Combine(scope,"upgrade-settings.json");
        var settings=new CloudigDeviceSettingsStore(settingsPath);
        var api=new BookmarkCapabilityHost(manifest,artifacts,Path.Combine(scope,"UpgradeBackups"),settings,root,browserState:()=>browser);
        void Require(bool valid,string message) { if(!valid) throw new InvalidOperationException("Upgrade fixture: "+message); }
        Require((await api.ReviewUpgradeAsync()).Review is null,"no install, no change");
        await api.InstallAsync("light",["chatgpt","claude"]);
        await api.InstallAsync("full",["chatgpt","gemini"]);
        var doc=JsonNode.Parse(await File.ReadAllTextAsync(file))!.AsObject();
        JsonArray Slots(JsonObject d) => d["roots"]!["bookmark_bar"]!["children"]![0]!["children"]!.AsArray();
        var items=Slots(doc);
        Require(items.Count==4,"four selected variants");
        var before=new Dictionary<string,string>();
        foreach(var node in items.OfType<JsonObject>()) {
            var meta=node["meta_info"]!;
            var slot=(string)meta["cloudig_id"]!;
            before[slot]=(string)node["url"]!;
            node["url"]="javascript:old-"+slot;
            meta["cloudig_sha256"]=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes((string)node["url"]!)));
            meta.AsObject().Remove("cloudig_script_hash");
            meta["cloudig_version"]="0.0.1-light";
            if(slot=="chatgpt:light")node["name"]="My own title";
            if(slot=="claude:light")node["url"]="javascript:my-edits";
            if(slot=="gemini:full")meta["cloudig_version"]="999.0.0-full";
        }
        var expectedOrder=items.Select(n=>(string)n!["guid"]!).ToArray();
        var sums=ChromeBookmarkChecksums.Compute(doc);doc["checksum"]=sums.Md5;doc["checksum_sha256"]=sums.Sha256;
        await File.WriteAllTextAsync(file,doc.ToJsonString());
        var original=await File.ReadAllBytesAsync(file);
        browser=BookmarkBrowserState.Open;
        var waiting=await api.ReviewUpgradeAsync();
        Require(waiting.RequiresExit && !waiting.Automatic && waiting.Platforms.Count==2 &&
            waiting.Platforms.All(id=>id=="chatgpt"),"count variants and exclude edited/newer scripts");
        Require((await api.ApplyUpgradeAsync(waiting.Review!,true)).Deferred,"wait for Chrome exit");
        Require(!(await settings.LoadAsync()).AutoUpdateBookmarks,"waiting is not consent to future updates");
        var deferredBytes=await File.ReadAllBytesAsync(file);
        Require(original.SequenceEqual(deferredBytes),"do not edit an open browser in closed mode");
        browser=BookmarkBrowserState.Closed;
        var beforeInterrupt=await settings.LoadAsync();
        Task pendingWrite;
        using (var held = File.Open(settingsPath, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            pendingWrite = settings.SaveAsync(beforeInterrupt with {PendingBookmarkSet="interrupted"});
            await Task.WhenAny(pendingWrite, Task.Delay(90));
        }
        await pendingWrite;
        Require(!Directory.EnumerateFiles(scope,".cloudig-device-*.tmp").Any(),"settings retry left a temporary file");
        Require((await api.ReviewUpgradeAsync()).Interrupted,"interrupted review must hand control back to the user");
        var interruptedBytes=await File.ReadAllBytesAsync(file);
        Require(original.SequenceEqual(interruptedBytes),"interrupted review must not touch Chrome");
        await settings.SaveAsync(beforeInterrupt);
        var offer=await api.ReviewUpgradeAsync();
        Require(offer.Review is not null && !offer.Automatic && !offer.RequiresExit,"existing user must be asked");
        Require(original.SequenceEqual(File.ReadAllBytes(file)) && beforeInterrupt == await settings.LoadAsync(),
            "preview alone never writes or records dismissal");
        var restarted=new BookmarkCapabilityHost(manifest,artifacts,Path.Combine(scope,"UpgradeBackups"),settings,root,browserState:()=>browser);
        var again=await restarted.ReviewUpgradeAsync();
        Require(again.Platforms.Count==2 && !again.Automatic,"next startup offers a dismissed update");
        var result=await restarted.ApplyUpgradeAsync(again.Review!,true);
        Require(result.Updated==2 && result.Skipped==1,"only two old unmodified entries should change");
        var updated=JsonNode.Parse(await File.ReadAllTextAsync(file))!.AsObject();
        ChromeBookmarkChecksums.AssertValid(updated);
        Require(expectedOrder.SequenceEqual(Slots(updated).Select(n=>(string)n!["guid"]!)),"same GUIDs and order, no new items");
        foreach(var node in Slots(updated).OfType<JsonObject>()) {
            var slot=(string)node["meta_info"]!["cloudig_id"]!;
            if(slot.StartsWith("chatgpt:"))Require((string)node["url"]! ==before[slot],"wrong profile after update");
            if(slot=="chatgpt:light")Require((string)node["name"]! =="My own title","renamed bookmark");
            if(slot=="claude:light")Require((string)node["url"]! =="javascript:my-edits","modified script");
            if(slot=="gemini:full")Require((string)node["url"]! =="javascript:old-"+slot,"newer script");
        }
        Require((await api.ReviewUpgradeAsync()).Review is null,"review is idempotent");
        var preference=await settings.LoadAsync();
        Require(preference.AutoUpdateBookmarks && !preference.AllowLiveInstall && preference.PendingBookmarkSet is null,
            "only update preference persisted");
        try { await restarted.ApplyUpgradeAsync(again.Review!,true);throw new Exception("replayed confirmation"); }
        catch (BookmarkCapabilityException ex) when(ex.Code=="CLOUDIG_BOOKMARK_UPGRADE_CHANGED") {}
        await File.WriteAllBytesAsync(file,original);
        await settings.SaveAsync(preference with {ReviewedBookmarkSet=null});
        browser=BookmarkBrowserState.Open;
        var deferred=await restarted.ReviewUpgradeAsync();
        Require(deferred.Automatic && deferred.RequiresExit && deferred.Review != null &&
            (await restarted.ReviewUpgradeAsync()).Review==deferred.Review,"wait for Chrome without rescanning");
        await restarted.SaveInstallMethodAsync("light",true,autoUpdateBookmarks:false);
        Require((await restarted.ReviewUpgradeAsync()).Review is null && original.SequenceEqual(File.ReadAllBytes(file)),
            "turning auto-update off cancels a waiting automatic update");
        await settings.SaveAsync(preference with {ReviewedBookmarkSet=null});
        var waitingAgain=await restarted.ReviewUpgradeAsync();
        browser=BookmarkBrowserState.Closed;
        var automatic=await restarted.ReviewUpgradeAsync();
        Require(automatic.Automatic && !automatic.RequiresExit && automatic.Review!=waitingAgain.Review &&
            automatic.Platforms.Count==2 && original.SequenceEqual(File.ReadAllBytes(file)),
            "automatic mode still previews before progress notice");
        var off=await restarted.SaveInstallMethodAsync("light",false,autoUpdateBookmarks:false);
        Require(!off.AutoUpdateBookmarks && !off.RequireChromeClosed,"independent installation and automatic choices");
        try { await restarted.ApplyUpgradeAsync(automatic.Review!,true);throw new Exception("stale opt-in"); }
        catch (BookmarkCapabilityException ex) when(ex.Code=="CLOUDIG_BOOKMARK_UPGRADE_CHANGED") {}
        var changed=await restarted.ReviewUpgradeAsync();
        await File.WriteAllTextAsync(file,updated.ToJsonString());
        try { await restarted.ApplyUpgradeAsync(changed.Review!,false);throw new Exception("changed bookmarks apply"); }
        catch (BookmarkCapabilityException ex) when(ex.Code=="CLOUDIG_BOOKMARK_UPGRADE_CHANGED") {}
        Require((await settings.LoadAsync()).PendingBookmarkSet is null,"stale selection made no write");
        await File.WriteAllBytesAsync(file,original);
        var once=await restarted.ReviewUpgradeAsync();
        Require((await restarted.ApplyUpgradeAsync(once.Review!,false)).Updated==2 && !(await settings.LoadAsync()).AutoUpdateBookmarks,
            "update once leaves automatic disabled");
    }
}
