using System.Security.Cryptography;
using System.Text.Json;
using Cloudig.Bookmarks;

namespace Cloudig.Desktop.Core;

public enum BookmarkBrowserState
{
    Closed,
    Open,
    Unknown
}

public sealed class BookmarkCapabilityException : Exception
{
    public BookmarkCapabilityException(string code, string message, Exception? inner = null) : base(message, inner)
    {
        Code = code;
    }

    public string Code { get; }
}

public sealed record BookmarkStoreView(string Capability, string Label, string Kind, bool Selected);
public sealed record BookmarkFolderView(string Capability, string Name, string Path, int Depth, bool Selectable, bool Selected);
public sealed record BookmarkTargetView(
    string Store,
    string Parent,
    string DisplayPath,
    string FolderName,
    bool PlaceFirst,
    bool Exists,
    IReadOnlyList<BookmarkFolderView> Folders);
public sealed record BookmarkPlatformView(
    string Id,
    string Label,
    string Version,
    string RequestedProfile,
    string EffectiveProfile,
    bool Fallback,
    string Status,
    string InstalledVersion,
    IReadOnlyList<BookmarkUpgradeNote> UpgradeNotes);
public sealed record BookmarkShellSummary(
    string BookmarkSetVersion,
    string RequestedProfile,
    string BrowserState,
    string ChangelogError,
    BookmarkTargetView? Target,
    IReadOnlyList<BookmarkStoreView> Stores,
    IReadOnlyList<BookmarkPlatformView> Platforms,
    bool RequireChromeClosed = true,
    bool AutoUpdateBookmarks = false);
public sealed record BookmarkUpgradeOffer(string? Review, IReadOnlyList<string> Platforms,
    bool Automatic = false, bool RequiresExit = false, bool Interrupted = false, string? Sync = null);
public sealed record BookmarkShellMutation(int Added, int Updated, int Removed, BookmarkShellSummary Summary,bool PlacementPending=false);

public sealed class BookmarkCapabilityHost
{
    private BookmarkManager _manager;
    private readonly string _backupRoot;
    private string? _syncChoice;
    public string? SyncStatus {get;private set;}
    private readonly CloudigDeviceSettingsStore _settings;
    private readonly Func<BookmarkBrowserState> _browserState;
    private readonly string _userDataDirectory;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private Dictionary<string, string> _stores = new(StringComparer.Ordinal);
    private Dictionary<string, string> _folders = new(StringComparer.Ordinal);
    private string? _folderStore;
    private sealed record PendingReview(string Id, BookmarkDeviceSettings Settings, BookmarkUpdateSummary Plan);
    private PendingReview? _review;
    private readonly string _sessionInstallationId = Guid.NewGuid().ToString("D").ToLowerInvariant();

    public BookmarkCapabilityHost(
        string manifestPath,
        string artifactRoot,
        string backupRoot,
        string settingsFile,
        string? userDataDirectory = null,
        string? changelogPath = null,
        Func<BookmarkBrowserState>? browserState = null)
        : this(
            manifestPath,
            artifactRoot,
            backupRoot,
            new CloudigDeviceSettingsStore(settingsFile),
            userDataDirectory,
            changelogPath,
            browserState)
    {
    }

    public BookmarkCapabilityHost(
        string manifestPath,
        string artifactRoot,
        string backupRoot,
        CloudigDeviceSettingsStore settingsStore,
        string? userDataDirectory = null,
        string? changelogPath = null,
        Func<BookmarkBrowserState>? browserState = null)
    {
        _userDataDirectory = Path.GetFullPath(userDataDirectory ?? ChromeProfileDiscovery.DefaultUserDataDirectory);
        _backupRoot = backupRoot;
        _manager = new BookmarkManager(manifestPath, artifactRoot, backupRoot, _userDataDirectory, changelogPath);
        _settings = settingsStore;
        _browserState = browserState ?? DetectBrowserState;
    }

    internal async Task SwitchAsync(string root,string? choice,Action activate,CancellationToken token)
    {
        await _gate.WaitAsync(token);
        try
        {
            var folder=Path.Combine(root,"bookmarks");
            var manager=new BookmarkManager(Path.Combine(folder,"bookmark-package.json"),Path.Combine(folder,"artifacts"),
                _backupRoot,_userDataDirectory,Path.Combine(folder,"BOOKMARKLET_CHANGELOG.md"));
            activate();
            _manager=manager;
            _review=null;
            _syncChoice=choice;
            SyncStatus=choice switch { null=>null,"skip"=>"skipped","manual"=>"manual",_=>"pending" };
        }
        finally { _gate.Release(); }
    }

    private async Task<string?> FingerprintAsync(BookmarkDeviceSettings settings,CancellationToken token)
    {
        if(string.IsNullOrEmpty(settings.InstallationId) || string.IsNullOrEmpty(settings.ManagedFolderGuid)) return null;
        var target=new BookmarkInstallTarget(settings.StorePath,settings.ParentGuid,settings.FolderName,
            false,settings.InstallationId,settings.ManagedFolderGuid,false);
        var hash=await _manager.InstalledFingerprintAsync(target,token);
        return hash==null ? null : (settings.AllowLiveInstall ? "live-" : "closed-")+
            (settings.AutoUpdateBookmarks ? "auto-" : "once-")+hash;
    }

    public async Task<IReadOnlyDictionary<string,string>?> InstalledVersionsAsync(CancellationToken token)
    {
        await _gate.WaitAsync(token);
        try
        {
            var s=await LoadSettingsAsync(token);
            if(string.IsNullOrEmpty(s.InstallationId)||string.IsNullOrEmpty(s.ManagedFolderGuid)) return new Dictionary<string,string>();
            return await _manager.InstalledVersionsAsync(new BookmarkInstallTarget(s.StorePath,s.ParentGuid,s.FolderName,
                false,s.InstallationId,s.ManagedFolderGuid,false),token);
        }
        catch(Exception) when(!token.IsCancellationRequested) { return null; }
        finally { _gate.Release(); }
    }

    internal async Task<string?> SyncFingerprintAsync(CancellationToken token)
    {
        await _gate.WaitAsync(token);
        try { return await FingerprintAsync(await LoadSettingsAsync(token),token); }
        catch(Exception) when(!token.IsCancellationRequested) { return "manual"; }
        finally { _gate.Release(); }
    }

    /** Reading an offer never writes Chrome, creates a backup, or marks a set reviewed. */
    public async Task<BookmarkUpgradeOffer> ReviewUpgradeAsync(CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var previous = _review;
            _review = null;
            var settings = await LoadSettingsAsync(cancellationToken);
            if (string.IsNullOrEmpty(settings.StorePath) || string.IsNullOrEmpty(settings.InstallationId)
                || string.IsNullOrEmpty(settings.ManagedFolderGuid))
            {
                if(_syncChoice is not (null or "skip"))SyncStatus="changed";
                return new(null,[],Sync:SyncStatus);
            }
            // Never re-enter Chrome silently after a forced close during a write.
            if (!string.IsNullOrEmpty(settings.PendingBookmarkSet))
            {
                if(_syncChoice!=null)SyncStatus="manual";
                return new(null,[],Interrupted:true);
            }
            if (_syncChoice is "skip" or "manual") return new(null,[]);
            // An automatic retry only needs to poll Chrome, not reload the package or
            // the entire bookmarks file. Rebuild the offer as soon as Chrome exits.
            if (_syncChoice is null && previous is { Settings.AutoUpdateBookmarks: true, Plan.Deferred: true })
            {
                if (!settings.AutoUpdateBookmarks) return new(null,[]);
                if (previous.Settings == settings && SafeBrowserState() == BookmarkBrowserState.Open)
                {
                    _review = previous;
                    return new(previous.Id,previous.Plan.Candidates!.Select(slot=>slot.Platform).ToArray(),true,true);
                }
            }
            var plan = await CheckInstalledAsync(settings,null,cancellationToken);
            if (plan.Candidates is not { Count: > 0 })
            {
                if (_syncChoice!=null) SyncStatus=plan.Skipped>0 ? "manual" : "current";
                return new(null,[],Sync:SyncStatus);
            }
            if (_syncChoice!=null)
            {
                if(await FingerprintAsync(settings,cancellationToken)!=_syncChoice)
                {
                    SyncStatus="changed";
                    return new(null,[],Sync:SyncStatus);
                }
                SyncStatus=plan.Deferred ? "waiting" : "pending";
            }
            var review = new PendingReview(Capability("bu_"),settings,plan);
            _review = review;
            return new(review.Id,plan.Candidates.Select(slot=>slot.Platform).ToArray(),_syncChoice!=null || settings.AutoUpdateBookmarks,plan.Deferred);
        }
        catch (OperationCanceledException) { throw; }
        catch (Exception error) { throw Wrap(error); }
        finally { _gate.Release(); }
    }

    private Task<BookmarkUpdateSummary> CheckInstalledAsync(BookmarkDeviceSettings settings, BookmarkUpdateSummary? approved, CancellationToken token)
    {
        var browser = SafeBrowserState();
        if (browser == BookmarkBrowserState.Unknown) RequireClosedBrowser(browser);
        var target = new BookmarkInstallTarget(settings.StorePath,settings.ParentGuid,settings.FolderName,
            false,settings.InstallationId,settings.ManagedFolderGuid,false);
        return _manager.ReviewInstalledAsync(target,settings.ReviewedBookmarkSet,
            browser == BookmarkBrowserState.Open,settings.AllowLiveInstall,
            () => RequireClosedBrowser(SafeBrowserState()),token,approved,
            set => _settings.SaveAsync(settings with { PendingBookmarkSet = set }, token));
    }

    public async Task<BookmarkUpdateSummary> ApplyUpgradeAsync(string reviewId, bool remember, CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var review = _review;
            if (review is null || review.Id != reviewId) throw new BookmarkUpgradeChangedException();
            _review = null;
            var settings = await LoadSettingsAsync(cancellationToken);
            if (settings != review.Settings) throw new BookmarkUpgradeChangedException();
            if(_syncChoice!=null && await FingerprintAsync(settings,cancellationToken)!=_syncChoice)
            {
                SyncStatus="changed";
                throw new BookmarkUpgradeChangedException();
            }
            var summary = await CheckInstalledAsync(settings,review.Plan,cancellationToken);
            if (summary.Deferred) { _review = review with { Plan=review.Plan with { Deferred=true } }; return summary; }
            try
            {
                await _settings.SaveAsync(settings with { ReviewedBookmarkSet=summary.Set, PendingBookmarkSet=null,
                    AutoUpdateBookmarks=settings.AutoUpdateBookmarks || remember },cancellationToken);
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            {
                throw new BookmarkCapabilityException("CLOUDIG_BOOKMARK_SETTINGS_SAVE_FAILED","Could not save bookmark update progress.",error);
            }
            if(_syncChoice!=null) SyncStatus=summary.Skipped>0 ? "manual" : "current";
            return summary;
        }
        catch (BookmarkCapabilityException) { throw; }
        catch (OperationCanceledException) { throw; }
        catch (Exception error) { throw Wrap(error); }
        finally { _gate.Release(); }
    }

    public async Task<BookmarkShellSummary> QueryAsync(string profile, CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken);
        try { return await QueryCoreAsync(NormalizeProfile(profile), cancellationToken); }
        finally { _gate.Release(); }
    }

    public async Task<BookmarkShellSummary> QueryTargetAsync(string profile, string storeCapability, CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var storePath = Resolve(_stores, storeCapability, "CLOUDIG_BOOKMARK_STORE_STALE", "Chrome profile selection is stale.");
            return await QueryCoreAsync(NormalizeProfile(profile), cancellationToken, storePath);
        }
        finally { _gate.Release(); }
    }

    public async Task<BookmarkShellSummary> SaveInstallMethodAsync(string profile, bool requireChromeClosed, CancellationToken cancellationToken = default,
        bool? autoUpdateBookmarks = null)
    {
        var normalizedProfile = NormalizeProfile(profile);
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var current = await LoadSettingsAsync(cancellationToken);
            var next = current with { AllowLiveInstall = !requireChromeClosed, AutoUpdateBookmarks = autoUpdateBookmarks ?? current.AutoUpdateBookmarks };
            if (next != current) await _settings.SaveAsync(next, cancellationToken);
            return await QueryCoreAsync(normalizedProfile, cancellationToken);
        }
        finally { _gate.Release(); }
    }

    public async Task<BookmarkShellSummary> SaveTargetAsync(
        string profile,
        string storeCapability,
        string parentCapability,
        string folderName,
        bool placeFirst,
        CancellationToken cancellationToken = default,
        bool? requireChromeClosed = null,
        bool? autoUpdateBookmarks = null)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var current = await LoadSettingsAsync(cancellationToken);
            var storePath = Resolve(_stores, storeCapability, "CLOUDIG_BOOKMARK_STORE_STALE", "Chrome profile selection is stale.");
            if (storeCapability != _folderStore)
                throw new BookmarkCapabilityException("CLOUDIG_BOOKMARK_FOLDER_STALE", "Select a folder in the selected Chrome profile.");
            var parentGuid = Resolve(_folders, parentCapability, "CLOUDIG_BOOKMARK_FOLDER_STALE", "Chrome bookmark folder selection is stale.");
            var sameStore = SamePath(current.StorePath, storePath);
            var next = current with
            {
                StorePath = storePath,
                ParentGuid = parentGuid,
                FolderName = folderName,
                PlaceFirst = placeFirst,
                InstallationId = string.IsNullOrEmpty(current.InstallationId) ? _sessionInstallationId : current.InstallationId,
                ManagedFolderGuid = sameStore ? current.ManagedFolderGuid : string.Empty,
                PendingBookmarkSet = sameStore ? current.PendingBookmarkSet : null,
                ReviewedBookmarkSet = sameStore ? current.ReviewedBookmarkSet : null,
                PlacementPending = true,
                AutoUpdateBookmarks = autoUpdateBookmarks ?? current.AutoUpdateBookmarks,
                AllowLiveInstall = requireChromeClosed.HasValue ? !requireChromeClosed.Value : current.AllowLiveInstall
            };
            await _settings.SaveAsync(next, cancellationToken);
            return await QueryCoreAsync(NormalizeProfile(profile), cancellationToken);
        }
        finally { _gate.Release(); }
    }

    public async Task<string> ReadSourceAsync(string platform, string profile, CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            return await _manager.ReadSourceAsync(NormalizePlatform(platform), NormalizeProfile(profile), cancellationToken);
        }
        catch (BookmarkCapabilityException) { throw; }
        catch (Exception error) { throw Wrap(error); }
        finally { _gate.Release(); }
    }

    public Task<BookmarkShellMutation> InstallAsync(
        string profile,
        IEnumerable<string> platforms,
        CancellationToken cancellationToken = default, string? storeCapability = null, bool allowLiveInstall = false) =>
        MutateAsync(BookmarkOperation.InstallOrRepair, profile, platforms, cancellationToken, storeCapability, allowLiveInstall);

    public Task<BookmarkShellMutation> RemoveAsync(
        string profile,
        IEnumerable<string> platforms,
        CancellationToken cancellationToken = default, string? storeCapability = null) =>
        MutateAsync(BookmarkOperation.Remove, profile, platforms, cancellationToken, storeCapability);

    private async Task<BookmarkShellMutation> MutateAsync(
        BookmarkOperation operation,
        string profile,
        IEnumerable<string> platforms,
        CancellationToken cancellationToken, string? storeCapability, bool allowLiveInstall = false)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var browser = SafeBrowserState();
            var settings = await LoadSettingsAsync(cancellationToken);
            if (!settings.AllowLiveInstall && !allowLiveInstall) RequireClosedBrowser(browser);
            if (browser != BookmarkBrowserState.Closed &&
                (browser != BookmarkBrowserState.Open || operation != BookmarkOperation.InstallOrRepair)) RequireClosedBrowser(browser);
            var normalizedProfile = NormalizeProfile(profile);
            var selectedPlatforms = platforms.Select(NormalizePlatform).Distinct(StringComparer.Ordinal).ToArray();
            if (selectedPlatforms.Length == 0)
            {
                throw new BookmarkCapabilityException("CLOUDIG_BOOKMARK_SELECTION_INVALID", "Select at least one bookmark platform.");
            }
            var storePath = storeCapability is null ? null : Resolve(_stores, storeCapability, "CLOUDIG_BOOKMARK_STORE_STALE", "Chrome profile selection is stale.");
            var snapshot = await PrepareAsync(normalizedProfile, cancellationToken, storePath, settings);
            if (snapshot.SelectedStore is null || snapshot.Target is null)
            {
                if (browser == BookmarkBrowserState.Closed && storePath != null &&
                    ChromeProfileDiscovery.Discover(_userDataDirectory, includeEmpty: true).SelectMany(profile => profile.Stores)
                        .Any(store => store.AwaitingFirstBookmark && ChromeProfileDiscovery.SameLogicalStore(store.Path, storePath)))
                    throw new BookmarkCapabilityException("CLOUDIG_BOOKMARK_EMPTY_PROFILE", "The selected profile has no saved bookmark store yet.");
                throw new BookmarkCapabilityException("CLOUDIG_CHROME_PROFILE_MISSING", "No writable Chrome bookmark profile is available.");
            }
            // Chrome must never receive an installation ID that only lives in
            // this process. Persist its target first so a later settings failure
            // or restart can recognize the already-written folder on retry.
            if (browser == BookmarkBrowserState.Open && snapshot.SelectedStore.Kind != "local")
                throw new BookmarkCapabilityException("CLOUDIG_CHROME_OPEN","Close Chrome to change account bookmarks.");
            if (allowLiveInstall && (storeCapability is null || snapshot.SelectedStore.Kind != "local"))
                throw new BookmarkCapabilityException("CLOUDIG_BOOKMARK_STORE_STALE", "Select the local bookmark store again.");
            var prepared = snapshot.Settings with
            {
                StorePath = snapshot.SelectedStore.Path,
                ParentGuid = snapshot.Target.ParentGuid,
                FolderName = snapshot.Target.FolderName,
                PlaceFirst = snapshot.Target.PlaceFirst,
                InstallationId = snapshot.Target.InstallationId,
                ManagedFolderGuid = snapshot.Target.ManagedFolderGuid,
                PlacementPending = snapshot.Target.PlacementPending
            };
            if (prepared != snapshot.Settings) await _settings.SaveAsync(prepared, cancellationToken);
            int added, updated, removed;
            string managedFolderGuid;
            bool placementPending = false;
            if (browser == BookmarkBrowserState.Open)
            {
                var live = await _manager.UpdateOpenChromeAsync(snapshot.Target, normalizedProfile, selectedPlatforms, cancellationToken);
                (added,updated,managedFolderGuid,placementPending) = live;
                removed = 0;
            }
            else
            {
                RequireClosedBrowser(SafeBrowserState());
                var result = await _manager.ExecuteAsync([snapshot.SelectedStore.Path], operation, normalizedProfile, selectedPlatforms,
                    snapshot.Target, requireChromeClosed: false, cancellationToken: cancellationToken,
                    verifyWriteAllowed: () => RequireClosedBrowser(SafeBrowserState()));
                (added,updated,removed) = (result.AddedCount,result.UpdatedCount,result.RemovedCount);
                managedFolderGuid = result.Stores.Single().Mutation.ManagedFolderGuid;
            }
            var saved = prepared with
            {
                AllowLiveInstall = prepared.AllowLiveInstall || allowLiveInstall,
                ManagedFolderGuid = managedFolderGuid,
                PendingBookmarkSet = null,
                PlacementPending = placementPending
            };
            try
            {
                if (saved != prepared) await _settings.SaveAsync(saved, cancellationToken);
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or OperationCanceledException)
            {
                throw new BookmarkCapabilityException("CLOUDIG_BOOKMARK_SETTINGS_SAVE_FAILED",
                    "Chrome bookmarks were updated, but Cloudig could not finish saving the installation settings. Retry the same operation to complete them.", error);
            }
            return new BookmarkShellMutation(added, updated, removed, await QueryCoreAsync(normalizedProfile,cancellationToken), placementPending);
        }
        catch (BookmarkCapabilityException) { throw; }
        catch (Exception error) { throw Wrap(error); }
        finally { _gate.Release(); }
    }

    private async Task<BookmarkShellSummary> QueryCoreAsync(string profile, CancellationToken cancellationToken, string? preferredStorePath = null)
    {
        try
        {
            var snapshot = await PrepareAsync(profile, cancellationToken, preferredStorePath);
            // A background status query may finish between a pointer press
            // and confirmation. Keep handles for the same logical targets
            // only, and publish the new snapshot atomically under _gate.
            var stores = new Dictionary<string, string>(StringComparer.Ordinal);
            var folders = new Dictionary<string, string>(StringComparer.Ordinal);
            var storeViews = new List<BookmarkStoreView>();
            foreach (var store in snapshot.Stores)
            {
                var capability = _stores.FirstOrDefault(pair =>
                    ChromeProfileDiscovery.SameLogicalStore(pair.Value, store.Path)).Key ?? Capability("bs_");
                stores.Add(capability, store.Path);
                storeViews.Add(new BookmarkStoreView(
                    capability,
                    $"{store.ProfileDisplayName} · {(store.Kind == "account" ? "Chrome Account" : "Chrome Local")}",
                    store.Kind,
                    snapshot.SelectedStore is not null && SamePath(snapshot.SelectedStore.Path, store.Path)));
            }

            BookmarkTargetView? targetView = null;
            if (snapshot.SelectedStore is not null && snapshot.Target is not null)
            {
                var targetContext = await _manager.DescribeTargetAsync(snapshot.SelectedStore.Path, snapshot.Target, cancellationToken);
                var storeCapability = storeViews.Single(item => item.Selected).Capability;
                // Chrome uses identical root GUIDs across local/account stores.
                var retained = storeCapability == _folderStore
                    ? _folders.ToDictionary(pair => pair.Value, pair => pair.Key, StringComparer.OrdinalIgnoreCase)
                    : null;
                var folderViews = new List<BookmarkFolderView>();
                var parentCapability = string.Empty;
                // Discovery already enforces the bookmark-tree capacity. Do
                // not make valid later folders unreachable in the only chooser.
                foreach (var folder in targetContext.Folders)
                {
                    var capability = retained?.GetValueOrDefault(folder.Guid) ?? Capability("bf_");
                    folders.Add(capability, folder.Guid);
                    var selected = folder.Guid.Equals(targetContext.Target.ParentGuid, StringComparison.OrdinalIgnoreCase);
                    if (selected) parentCapability = capability;
                    folderViews.Add(new BookmarkFolderView(capability, DisplayText(folder.Name, 160), DisplayPath(folder.Path), folder.Depth, folder.Selectable, selected));
                }
                if (string.IsNullOrEmpty(parentCapability))
                {
                    throw new BookmarkCapabilityException("CLOUDIG_BOOKMARK_FOLDER_STALE", "The selected Chrome bookmark folder no longer exists.");
                }
                targetView = new BookmarkTargetView(
                    storeCapability,
                    parentCapability,
                    DisplayPath($"{snapshot.SelectedStore.ProfileDisplayName} / {targetContext.DisplayPath}"),
                    targetContext.Target.FolderName,
                    targetContext.Target.PlaceFirst,
                    targetContext.Exists,
                    folderViews);
            }

            var selectedStatus = snapshot.SelectedStore is null
                ? null
                : snapshot.Summary.Stores.FirstOrDefault(item => SamePath(item.Store.Path, snapshot.SelectedStore.Path));
            var platforms = snapshot.Summary.Bookmarks.Select(entry =>
            {
                var installed = selectedStatus?.Bookmarks.FirstOrDefault(item => item.Id == entry.Id);
                var status = selectedStatus is null ? "unavailable" : selectedStatus.Status == "invalid" ? "invalid" : installed?.Status ?? "missing";
                return new BookmarkPlatformView(
                    entry.Id,
                    entry.Label,
                    entry.Version,
                    DisplayProfile(entry.RequestedProfile),
                    DisplayProfile(entry.EffectiveProfile),
                    entry.Fallback,
                    status,
                    installed?.Version ?? string.Empty,
                    entry.UpgradeNotes.Take(3).ToArray());
            }).ToArray();
            var summary = new BookmarkShellSummary(
                snapshot.Summary.BookmarkSetVersion,
                DisplayProfile(profile),
                BrowserStateText(SafeBrowserState()),
                snapshot.Summary.BookmarkChangelogError,
                targetView,
                storeViews,
                platforms, !snapshot.Settings.AllowLiveInstall, snapshot.Settings.AutoUpdateBookmarks);
            _stores = stores;
            _folders = folders;
            _folderStore = targetView?.Store;
            return summary;
        }
        catch (BookmarkCapabilityException) { throw; }
        catch (Exception error) { throw Wrap(error); }
    }

    private async Task<Prepared> PrepareAsync(string profile, CancellationToken cancellationToken, string? preferredStorePath = null, BookmarkDeviceSettings? settings = null)
    {
        settings ??= await LoadSettingsAsync(cancellationToken);
        var discoveredProfiles = ChromeProfileDiscovery.Discover(_userDataDirectory,includeEmpty:SafeBrowserState()==BookmarkBrowserState.Open);
        var stores = discoveredProfiles
            .OrderByDescending(item => item.IsLastUsed)
            .ThenBy(item => item.DirectoryName.Equals("Default", StringComparison.OrdinalIgnoreCase) ? 0 : 1)
            .SelectMany(item => item.Stores.OrderBy(store => store.Kind == "account" ? 0 : 1))
            .ToArray();
        var selected = !string.IsNullOrWhiteSpace(preferredStorePath)
            ? stores.FirstOrDefault(store => ChromeProfileDiscovery.SameLogicalStore(store.Path, preferredStorePath))
            : stores.FirstOrDefault(store => ChromeProfileDiscovery.SameLogicalStore(store.Path, settings.StorePath)) ?? stores.FirstOrDefault();
        if (selected is null)
        {
            try
            {
                var emptySummary = await _manager.SummarizeAsync(profile, cancellationToken);
                return new Prepared(settings, emptySummary, stores, null, null);
            }
            catch (Exception error) { throw Wrap(error); }
        }
        var sameStore = ChromeProfileDiscovery.SameLogicalStore(selected.Path, settings.StorePath);
        var target = new BookmarkInstallTarget(
            selected.Path,
            sameStore ? settings.ParentGuid : string.Empty,
            settings.FolderName,
            settings.PlaceFirst,
            string.IsNullOrEmpty(settings.InstallationId) ? _sessionInstallationId : settings.InstallationId,
            sameStore ? settings.ManagedFolderGuid : string.Empty,
            sameStore && settings.PlacementPending);
        BookmarkManagerSummary summary;
        try { summary = await _manager.SummarizeAsync(profile, target, cancellationToken); }
        catch (Exception error) { throw Wrap(error); }
        return new Prepared(settings, summary, stores, selected, target);
    }

    private async Task<BookmarkDeviceSettings> LoadSettingsAsync(CancellationToken cancellationToken)
    {
        try { return await _settings.LoadAsync(cancellationToken); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or InvalidDataException or JsonException)
        {
            throw new BookmarkCapabilityException("CLOUDIG_BOOKMARK_SETTINGS_INVALID", "Cloudig bookmark settings are unavailable or use an unsupported version.", error);
        }
    }

    private static void RequireClosedBrowser(BookmarkBrowserState state)
    {
        if (state == BookmarkBrowserState.Open)
        {
            throw new BookmarkCapabilityException("CLOUDIG_CHROME_OPEN", "Close every Google Chrome window before changing bookmarks.");
        }
        if (state == BookmarkBrowserState.Unknown)
        {
            throw new BookmarkCapabilityException("CLOUDIG_CHROME_STATE_UNKNOWN", "Cloudig could not verify that Chrome is closed, so no bookmark file was changed.");
        }
    }

    private BookmarkBrowserState SafeBrowserState()
    {
        try { return _browserState(); }
        catch { return BookmarkBrowserState.Unknown; }
    }

    private static BookmarkBrowserState DetectBrowserState()
    {
        try { return ChromeProfileDiscovery.IsChromeRunning() ? BookmarkBrowserState.Open : BookmarkBrowserState.Closed; }
        catch { return BookmarkBrowserState.Unknown; }
    }

    private static BookmarkCapabilityException Wrap(Exception error) => error switch
    {
        BookmarkCapabilityException known => known,
        BookmarkUpgradeChangedException => new("CLOUDIG_BOOKMARK_UPGRADE_CHANGED", "The available bookmark updates changed. Review them in Archiver.",error),
        BookmarkRelocationRequiresClosedChromeException => new("CLOUDIG_CHROME_OPEN", FirstLine(error), error),
        InvalidOperationException when error.Message.StartsWith("Cloudig bookmark transaction failed; every written store was restored",StringComparison.Ordinal)
            => new("CLOUDIG_BOOKMARK_ROLLED_BACK","Chrome bookmarks were restored.",error),
        CryptographicException => new("CLOUDIG_BOOKMARK_CRYPTO_FAILED","Chrome bookmark encryption could not be verified.",error),
        TimeoutException => new("CLOUDIG_BOOKMARK_TIMEOUT","Chrome did not respond in time.",error),
        System.ComponentModel.Win32Exception => new("CLOUDIG_BOOKMARK_WINDOWS_FAILED","Windows could not complete the bookmark operation.",error),
        JsonException => new("CLOUDIG_BOOKMARK_DATA_INVALID","Invalid bookmark data.",error),
        AggregateException => new("CLOUDIG_BOOKMARK_RECOVERY_REQUIRED", FirstLine(error), error),
        UnauthorizedAccessException => new("CLOUDIG_BOOKMARK_ACCESS_DENIED", "Chrome bookmark files are not writable.", error),
        FileNotFoundException => new("CLOUDIG_BOOKMARK_PACKAGE_MISSING", "Cloudig bookmark package or Chrome bookmark file is missing.", error),
        InvalidDataException => new("CLOUDIG_BOOKMARK_DATA_INVALID", FirstLine(error), error),
        ArgumentException => new("CLOUDIG_BOOKMARK_REQUEST_INVALID", FirstLine(error), error),
        IOException {InnerException: AggregateException} => new("CLOUDIG_BOOKMARK_RECOVERY_REQUIRED","Could not verify restoration.",error),
        IOException when error.Message.StartsWith("在线更新未通过，本次涉及的书签已核对为原值",StringComparison.Ordinal)
            => new("CLOUDIG_BOOKMARK_ROLLED_BACK","The previous bookmarks were verified.",error),
        IOException => new("CLOUDIG_BOOKMARK_IO_FAILED", FirstLine(error), error),
        _ => new("CLOUDIG_BOOKMARK_OPERATION_FAILED", "Cloudig could not complete the bookmark operation.", error)
    };

    private static string NormalizeProfile(string value) => value switch
    {
        "light" => BookmarkProfiles.Light,
        "full" => BookmarkProfiles.Full,
        "tree" or "all_branches" or "all-branches" => BookmarkProfiles.AllBranches,
        _ => throw new BookmarkCapabilityException("CLOUDIG_BOOKMARK_PROFILE_INVALID", "Cloudig received an unknown bookmark profile.")
    };

    private static string DisplayProfile(string value) => value == BookmarkProfiles.AllBranches ? "tree" : value;

    private static string NormalizePlatform(string value)
    {
        if (string.IsNullOrWhiteSpace(value) || value.Length > 32 || !value.All(character => char.IsAsciiLetterOrDigit(character) || character == '-'))
        {
            throw new BookmarkCapabilityException("CLOUDIG_BOOKMARK_PLATFORM_INVALID", "Cloudig received an invalid bookmark platform.");
        }
        return value;
    }

    private static string Resolve(IReadOnlyDictionary<string, string> values, string capability, string code, string message) =>
        !string.IsNullOrWhiteSpace(capability) && values.TryGetValue(capability, out var value)
            ? value
            : throw new BookmarkCapabilityException(code, message);

    private static string Capability(string prefix)
    {
        var value = Convert.ToBase64String(RandomNumberGenerator.GetBytes(24)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        return prefix + value;
    }

    private static bool SamePath(string left, string right) =>
        !string.IsNullOrWhiteSpace(left)
        && !string.IsNullOrWhiteSpace(right)
        && Path.GetFullPath(left).TrimEnd(Path.DirectorySeparatorChar).Equals(
            Path.GetFullPath(right).TrimEnd(Path.DirectorySeparatorChar),
            StringComparison.OrdinalIgnoreCase);

    private static string BrowserStateText(BookmarkBrowserState value) => value switch
    {
        BookmarkBrowserState.Closed => "closed",
        BookmarkBrowserState.Open => "open",
        _ => "unknown"
    };

    private static string FirstLine(Exception error) => error.Message
        .Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
        .FirstOrDefault() ?? "Cloudig bookmark operation failed.";

    private static string DisplayPath(string value)
    {
        if (value.Length <= 300) return value;
        return $"{value[..120]} … {value[^160..]}";
    }

    private static string DisplayText(string value, int maximum) => value.Length <= maximum ? value : $"{value[..(maximum - 1)]}…";

    private sealed record Prepared(
        BookmarkDeviceSettings Settings,
        BookmarkManagerSummary Summary,
        IReadOnlyList<BookmarkStore> Stores,
        BookmarkStore? SelectedStore,
        BookmarkInstallTarget? Target);
}
