using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Threading;
using Cloudig.Desktop.Core;

namespace Cloudig.Desktop;

public partial class MainWindow
{
    private bool _externalPromptOpen;
    private enum BrowserResult { Cancelled, Opened, Failed }

    private async Task<(LinkAccess Access, string? View)> LinkAccessAsync(string? view)
    {
        if (_engine is null || _closing || _resourcesClosed) return (LinkAccess.Unavailable, null);
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(8));
            var result = await _engine.SendAsync("reader.external.check",
                view is null ? Json("{}") : BookmarkJson(new { view }), timeout.Token);
            var scope = result.TryGetProperty("view", out var token) ? token.GetString() : null;
            if (result.TryGetProperty("allowed", out var allowed) && allowed.ValueKind == JsonValueKind.True)
                return (LinkAccess.Allowed, scope);
            var reason = result.TryGetProperty("reason", out var why) ? why.GetString() : null;
            return (reason switch {
                "isolated" => LinkAccess.Isolated,
                "untrusted" => LinkAccess.Untrusted,
                _ => LinkAccess.Unavailable
            }, scope);
        }
        catch (Exception error) when (error is EngineRemoteException or OperationCanceledException or IOException or InvalidOperationException or JsonException)
        {
            return (LinkAccess.Unavailable, null);
        }
    }

    // The WebView callback must return before entering the modal message loop.
    // File URIs come only from the packaged-example resolver, never from web content.
    private async Task<bool> ConfirmDestinationAsync(Uri destination, string? view)
    {
        if (_externalPromptOpen || _exitPromptOpen || _closing || _resourcesClosed) return false;
        _externalPromptOpen = true;
        try
        {
            await Dispatcher.Yield(DispatcherPriority.Background);
            var (access, scope) = destination.IsFile ? (LinkAccess.Allowed, null) : await LinkAccessAsync(view);
            if (_closing || _resourcesClosed) return false;
            bool Show(LinkAccess state)
            {
                var dialog = new ExternalLinkConfirmation(this, destination, state, _surfaceTheme == "star-night",
                    _surfaceLanguage == "en", _layout.VisualAudit is not null);
                if (_layout.VisualAudit is { } audit) ObserveBrowserPrompt(dialog, audit, state != LinkAccess.Allowed);
                return dialog.ShowDialog() == true && state == LinkAccess.Allowed;
            }
            if (!Show(access) || _closing || _resourcesClosed) return false;
            if (destination.IsFile) return true;
            // Native navigation without a token must still refer to the same view after consent.
            var current = await LinkAccessAsync(scope);
            if (_closing || _resourcesClosed) return false;
            if (current.Access == LinkAccess.Allowed && current.View == scope) return true;
            Show(current.Access == LinkAccess.Allowed ? LinkAccess.Unavailable : current.Access);
            return false;
        }
        catch (Exception error)
        {
            TraceVisualAudit("external-prompt-failed", error.GetType().Name);
            return false;
        }
        finally { _externalPromptOpen = false; }
    }

    private async Task<BrowserResult> RequestBrowserAsync(string url, string? view = null, bool reportFailure = true)
    {
        if (!BridgePolicy.IsExternalHttp(url)) return BrowserResult.Cancelled;
        var target = new Uri(url);
        if (!await ConfirmDestinationAsync(target, view) || _closing || _resourcesClosed) return BrowserResult.Cancelled;
        if (_layout.VisualAudit is not null)
        {
            _bookmarkDocumentExternalRequests.Add(target.AbsoluteUri);
            TraceVisualAudit("example-browser-launch-plan", target.IdnHost);
            return BrowserResult.Opened;
        }
        if (ExternalBrowserLauncher.TryOpen(target.AbsoluteUri)) return BrowserResult.Opened;
        if (reportFailure) MessageBox.Show(this, _surfaceLanguage == "en"
            ? "Could not open the default browser. Check Windows default browser settings and retry."
            : "无法打开默认浏览器。请检查 Windows 的默认浏览器设置后重试。",
            "采云 Cloudig", MessageBoxButton.OK, MessageBoxImage.Warning);
        return BrowserResult.Failed;
    }
}
