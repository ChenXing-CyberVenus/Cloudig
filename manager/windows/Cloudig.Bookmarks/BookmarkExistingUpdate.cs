using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace Cloudig.Bookmarks;

public sealed record BookmarkUpgradeSlot(string Guid, string Variant, string Platform, string ScriptHash,string? OriginalHash=null);
public sealed record BookmarkUpdateSummary(string Set, int Updated, int Skipped, bool Deferred = false,
    IReadOnlyList<BookmarkUpgradeSlot>? Candidates = null);
public sealed class BookmarkUpgradeChangedException() : InvalidOperationException("The installed bookmarks changed during review.");

public sealed partial class BookmarkFileEditor
{
    private const string ScriptHashTag = "cloudig_script_hash";
    internal int SkippedUpdates { get; private set; }
    internal IReadOnlyList<BookmarkUpgradeSlot>? ApprovedUpdates { get; init; }

    internal static BookmarkUpgradeSlot[] Slots(Dictionary<string, BookmarkDefinition> plan,LiveBookmarkSnapshot original) =>
        plan.Select(pair => new BookmarkUpgradeSlot(pair.Key, pair.Value.VariantId, pair.Value.Id, pair.Value.Sha256,
            LiveUpdate.Hash(original.Items.Single(n=>n.Guid==pair.Key).Url)))
            .OrderBy(slot => slot.Guid, StringComparer.Ordinal).ToArray();

    // Chrome may percent-encode a stored URL. Old installs have a hash of the
    // exact URL. New installs also retain the hash of its decoded script.
    private static bool HasInstalledBytes(JsonObject node, JsonObject meta)
    {
        var url = BookmarkJson.RequiredString(node, "url");
        if (!url.StartsWith("javascript:", StringComparison.OrdinalIgnoreCase)) return false;
        var expected = MetaValue(meta, HashTag, LegacyHashTag);
        if (string.IsNullOrEmpty(expected)) return false;
        var actual = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(url)));
        if (string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase)) return true;
        var script = LiveUpdate.Hash(url);
        if (string.Equals(script, (string?)meta[ScriptHashTag], StringComparison.OrdinalIgnoreCase)) return true;
        var initial = Encoding.UTF8.GetBytes("javascript:");
        using var digest = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        digest.AppendData(initial);
        digest.AppendData(LiveUpdate.ScriptBytes(url));
        return string.Equals(Convert.ToHexString(digest.GetHashAndReset()),expected,StringComparison.OrdinalIgnoreCase);
    }

    internal Dictionary<string, BookmarkDefinition> InstalledUpdates(LiveBookmarkSnapshot snapshot)
    {
        if (_target.InstallationId.Length == 0 || _target.ManagedFolderGuid.Length == 0 ||
            !string.Equals(snapshot.FolderGuid,_target.ManagedFolderGuid,StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("Stored bookmark folder identity has changed.");
        var versions = _package.Platforms.SelectMany(p => p.Variants).ToDictionary(v=>v.VariantId,StringComparer.Ordinal);
        var result = new Dictionary<string, BookmarkDefinition>(StringComparer.Ordinal);
        SkippedUpdates = 0;
        foreach (var item in snapshot.Items)
        {
            if (!versions.TryGetValue(item.Slot,out var next) || string.IsNullOrEmpty(item.Version))
            {
                SkippedUpdates++;
                continue;
            }
            if (EquivalentBookmarkUrl(item.Url,next.Url) || BookmarkChangelog.IsNewerVersion(item.Version,next.Version)) continue;
            if (!item.Verified || !BookmarkChangelog.IsNewerVersion(next.Version,item.Version))
            {
                SkippedUpdates++;
                continue;
            }
            result.Add(item.Guid,next);
        }
        // Also runs on the actual document read by the closed-Chrome transaction.
        if (ApprovedUpdates is not null && !Slots(result,snapshot).SequenceEqual(ApprovedUpdates))
            throw new BookmarkUpgradeChangedException();
        return result;
    }

    private bool UpdateInstalled(JsonObject document, DateTime now, Counters counters, out string folderGuid)
    {
        var roots = BookmarkJson.RequiredObject(document,"roots");
        var snapshot = SelectLiveFolder(roots);
        var plan = InstalledUpdates(snapshot);
        folderGuid = snapshot.FolderGuid;
        if (plan.Count == 0) return false;
        var folder = LocateTargetFolder(roots,allowUnownedContainer:false)!;
        var children = DirectChildren(folder).ToArray();
        foreach (var item in snapshot.Items)
        {
            if (!plan.TryGetValue(item.Guid,out var next)) continue;
            var node = children[item.Index];
            var meta = BookmarkJson.RequiredObject(node,"meta_info");
            var title = DefaultTitle(next,next.Profile);
            if (item.Title == item.DefaultTitle || (item.DefaultTitle is null && IsKnownPreviousDefaultTitle(item.Title,next)))
                node["name"] = title;
            node["url"] = next.Url;
            meta[VersionTag] = next.Version;
            meta[DefaultTitleTag] = title;
            meta[HashTag] = next.Sha256;
            meta[ScriptHashTag] = LiveUpdate.Hash(next.Url);
            counters.Updated++;
        }
        folder["date_modified"] = ChromeTime(now);
        if (SkippedUpdates == 0) GetOrCreateMeta(folder)[SetVersionTag] = _package.BookmarkSetVersion;
        return true;
    }
}

public sealed partial class BookmarkManager
{
    private async Task<LiveBookmarkSnapshot> InstalledSnapshotAsync(BookmarkInstallTarget target,CancellationToken token)
    {
        var store=ChromeProfileDiscovery.Discover(_userDataDirectory).SelectMany(p=>p.Stores)
            .Single(s=>ChromeProfileDiscovery.SameLogicalStore(s.Path,target.StorePath));
        var package=await BookmarkPackageLoader.LoadAsync(_manifestPath,_artifactRoot,token);
        var editor=new BookmarkFileEditor(package,target:target,backupRoot:_backupRoot);
        LiveBookmarkSnapshot snapshot;
        if(store.Kind=="local") snapshot=LiveBookmarkSnapshot.Read(store,editor.SelectLiveFolder);
        else
        {
            var document=BookmarkJson.ParseObject(ChromeProfileDiscovery.ReadBookmarkJson(store));
            ChromeBookmarkChecksums.AssertValid(document);
            snapshot=editor.SelectLiveFolder(BookmarkJson.RequiredObject(document,"roots"));
        }
        return snapshot;
    }

    public async Task<IReadOnlyDictionary<string,string>> InstalledVersionsAsync(BookmarkInstallTarget target,CancellationToken token)
    {
        var snapshot=await InstalledSnapshotAsync(target,token);
        return snapshot.Items.ToDictionary(i=>i.Slot,i=>i.Verified && i.Version is {Length:>0 and <=64} ? i.Version : "");
    }
    public async Task<string?> InstalledFingerprintAsync(BookmarkInstallTarget target,CancellationToken token)
    {
        var snapshot=await InstalledSnapshotAsync(target,token);
        if(snapshot.Items.Count==0) return null;
        var rows=snapshot.Items.OrderBy(i=>i.Guid,StringComparer.Ordinal).Select(i=>new {
            i.Guid,i.Slot,i.Verified,i.Version,hash=LiveUpdate.Hash(i.Url)
        });
        return Convert.ToHexStringLower(SHA256.HashData(System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(
            new {target.StorePath,target.InstallationId,snapshot.FolderGuid,rows})));
    }

    // Upgrade is intentionally unable to create a folder, add a missing slot,
    // change profile, relocate anything, or switch to another Chrome account.
    public async Task<BookmarkUpdateSummary> ReviewInstalledAsync(BookmarkInstallTarget target,
        string? reviewedSet, bool browserOpen, bool allowLive, Action requireClosed, CancellationToken token,
        BookmarkUpdateSummary? approved = null, Func<string,Task>? beforeWrite = null)
    {
        using var manifest = System.Text.Json.JsonDocument.Parse(await File.ReadAllBytesAsync(_manifestPath,token));
        var set = manifest.RootElement.GetProperty("bookmark_set_version").GetString()
            ?? throw new InvalidDataException("Bookmark package version missing.");
        if (approved is not null && (approved.Set != set || approved.Candidates is not { Count: > 0 }))
            throw new BookmarkUpgradeChangedException();
        if (set == reviewedSet) return new(set,0,0);
        var store = ChromeProfileDiscovery.Discover(_userDataDirectory).SelectMany(profile=>profile.Stores)
            .SingleOrDefault(store=>ChromeProfileDiscovery.SameLogicalStore(store.Path,target.StorePath))
            ?? throw new FileNotFoundException("Saved Chrome profile was not found.");
        var requiresExit = browserOpen && (!allowLive || store.Kind != "local");
        if (approved is not null && requiresExit) return new(set,0,0,true);
        target = target with { StorePath=store.Path, PlaceFirst=false, PlacementPending=false };
        var package = await BookmarkPackageLoader.LoadAsync(_manifestPath,_artifactRoot,token);
        var editor = new BookmarkFileEditor(package,target:target,backupRoot:_backupRoot) { ApprovedUpdates = approved?.Candidates };
        token.ThrowIfCancellationRequested();
        LiveBookmarkSnapshot Read()
        {
            if (store.Kind == "local") return LiveBookmarkSnapshot.Read(store,editor.SelectLiveFolder);
            var document = BookmarkJson.ParseObject(ChromeProfileDiscovery.ReadBookmarkJson(store));
            ChromeBookmarkChecksums.AssertValid(document);
            return editor.SelectLiveFolder(BookmarkJson.RequiredObject(document,"roots"));
        }
        var initial = Read();
        var plan = editor.InstalledUpdates(initial);
        if (approved is null)
            return new(set,0,editor.SkippedUpdates,requiresExit,BookmarkFileEditor.Slots(plan,initial));
        void CheckReadback()
        {
            var actual=Read();
            foreach(var (id,item) in plan)
                if(!actual.Items.Any(row=>row.Guid==id && row.Slot==item.VariantId &&
                    LiveUpdate.Hash(row.Url)==LiveUpdate.Hash(item.Url)))
                    throw new IOException("Chrome did not retain the approved bookmark update.");
        }
        if (browserOpen)
        {
            var targets = plan.Values.ToDictionary(v=>v.VariantId,v=>(BookmarkDisplayName.Format(v.Label,v.Profile,v.Version),v.Url,v.Version));
            if (beforeWrite != null) await beforeWrite(set);
            var result = LiveUpdate.Execute(store,_backupRoot,LiveChromeEditor.Executable(),Read,targets,false,
                validateInitial: snapshot => {
                    if (snapshot.FolderGuid!=initial.FolderGuid || !initial.Items.SequenceEqual(snapshot.Items))
                        throw new IOException("Chrome bookmarks changed during the automatic update.");
                    token.ThrowIfCancellationRequested();
                });
            CheckReadback();
            return new(set,result.Count,editor.SkippedUpdates);
        }
        requireClosed();
        if (beforeWrite != null) await beforeWrite(set);
        var resultClosed = new BookmarkTransaction(editor,_backupRoot).Execute([store],BookmarkOperation.UpdateInstalled,DateTime.UtcNow,
            () => {token.ThrowIfCancellationRequested();requireClosed();});
        CheckReadback();
        return new(set,resultClosed.UpdatedCount,editor.SkippedUpdates);
    }
}
