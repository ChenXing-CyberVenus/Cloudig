using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text.Json;
using Cloudig.Desktop.Core;

namespace Cloudig.Desktop;

public partial class MainWindow
{
    private bool _startupUpdateChecked;
    private PreparedUpdate? _preparedUpdate;
    private static string? ProductVersion => typeof(MainWindow).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
    private async Task<JsonElement> QueryUpdateAsync(bool startup, CancellationToken token) {
        if (startup && _startupUpdateChecked) return Json("{\"status\":\"already_checked\"}");
        if (startup) _startupUpdateChecked = true;
        // The first confirmation after a successful restart must work offline too.
        if(startup && _components?.Activated is {} activated)
            return JsonSerializer.SerializeToElement(new {status="activated",simulation=NetworkRehearsal,components=ComponentJson(activated with {Chrome=_bookmarks.SyncStatus})});
        var components=CheckComponentsAsync(token);
#if COMPATIBILITY_LAB
        if(Rehearsal) return JsonSerializer.SerializeToElement(new {status="rehearsal",current_version=ProductVersion?.Split('+')[0],
            can_install=false, components=await components, recovery=_components?.Recovery});
#endif
        var result = await _releaseUpdates.CheckAsync(ProductVersion, token);
        return JsonSerializer.SerializeToElement(new { simulation=NetworkRehearsal, status = result.Status, current_version = result.CurrentVersion, latest_version = result.LatestVersion,
            can_install = result.Installer is not null,
            download = result.Installer is {} primary ? new { bytes=primary.Bytes, ticket=primary.Sha256 } : null,
            full_download = result.FullInstaller is {} full ? new { bytes=full.Bytes, ticket=full.Sha256 } : null,
            components=await components, recovery=_components?.Recovery });
    }
    private async Task<JsonElement> PrepareUpdateAsync(WebBridgeRequest request, CancellationToken token) {
        ExactProperties(request.Payload, "ticket");
        var ticket = RequiredString(request.Payload, "ticket");
        if (_webRequests.Count != 1 || _pickerTokens.Count != 0) throw new IOException("请先完成正在进行的操作，再更新。 / Finish the active operation before updating.");
        if (_preparedUpdate is not null) { PortableUpdateClient.Discard(_preparedUpdate); _preparedUpdate = null; }
        var result = await _releaseUpdates.CheckAsync(ProductVersion, token);
        if (result.Status != "available" || result.Installer is null) throw new IOException("暂时没有可自动安装的新版，请重试或查看发布页。 / No verified installer is available; retry or check the releases page.");
        // Re-query the release. Never silently change download size or package.
        var selected = result.Installer.Sha256 == ticket ? result.Installer :
            result.FullInstaller?.Sha256 == ticket ? result.FullInstaller : null;
        if (selected is null) throw new IOException("更新内容已变化，请重新检查。 / The release changed. Check again.");
        var prepared = await Task.Run(() => new PortableUpdateClient().PrepareAsync(selected, _layout.BaseDirectory, _libraryRoot!,
            progress => Dispatcher.BeginInvoke(() => PostEvent(request, JsonSerializer.SerializeToElement(new { phase = "downloading", bytes = progress.Bytes, total = progress.Total }))), token), token);
        if (token.IsCancellationRequested || _resourcesClosed) { PortableUpdateClient.Discard(prepared); throw new OperationCanceledException(token); }
        _preparedUpdate = prepared;
        return JsonSerializer.SerializeToElement(new { capability = _preparedUpdate.Capability, version = _preparedUpdate.Version });
    }
    private JsonElement ScheduleUpdate(JsonElement payload) {
        ExactProperties(payload, "capability");
        if (_preparedUpdate is null || RequiredString(payload, "capability") != _preparedUpdate.Capability || _webRequests.Count != 1 || _pickerTokens.Count != 0 || _closing) throw new IOException("更新请求已失效，或另一个操作尚未完成。 / The update expired or another operation is still active.");
        var prepared = _preparedUpdate;
        using var helper = Process.Start(PortableUpdateClient.HelperStartInfo(prepared)) ?? throw new IOException("The update helper could not start.");
        _preparedUpdate = null;
        // Reply before disposing the bridge. The helper validates the frozen
        // installer, waits for this exact owner to exit, then installs/restarts.
        _ = Dispatcher.BeginInvoke(async () => {
            _closing = true; Hide(); await _startupFinished.Task;
            try { await ShutdownResourcesAsync(); }
            catch (Exception error) { TraceVisualAudit("update-shutdown-error", error.Message); }
            finally { _closeAllowed = true; Close(); }
        });
        return Json("{\"installing\":true}");
    }
}
