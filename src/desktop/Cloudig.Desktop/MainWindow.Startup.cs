using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using Cloudig.Desktop.Core;
using Microsoft.Web.WebView2.Core;
using WebView2 = Microsoft.Web.WebView2.Wpf.WebView2;

namespace Cloudig.Desktop;

public partial class MainWindow
{
    private readonly CancellationTokenSource _stopStartup = new();
    private TaskCompletionSource? _retryBrowser;
    private bool _startupExit;
    private readonly WebViewLog _webViewLog;
    private string? _browserBuild;

    // Each attempt has its own control, profile and exit event. Timing out a
    // .NET wait does not cancel the SDK's underlying native initialization.
    private async Task InitializeBrowserAsync()
    {
        var token = _stopStartup.Token;
        using var sweep = CancellationTokenSource.CreateLinkedTokenSource(token);
        sweep.CancelAfter(TimeSpan.FromSeconds(2));
        try
        {
            int pending = await Task.Run(() => WebViewCacheSession.CollectAbandoned(_layout.WebViewUserDataRoot, sweep.Token), token);
            if (pending > 0) _webViewLog.Record(WebViewEvent.HousekeepingDeferred);
        }
        catch (OperationCanceledException) when (!token.IsCancellationRequested && sweep.IsCancellationRequested)
        { _webViewLog.Record(WebViewEvent.HousekeepingDeferred); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        { _webViewLog.Record(WebViewEvent.HousekeepingDeferred, error: error.HResult); }

        for (int attempt = 1; ; attempt++)
        {
            token.ThrowIfCancellationRequested();
            var clock = Stopwatch.StartNew();
            var exit = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            _browserExited = exit;
            _webViewEnvironment = null;
            _browserBuild = null;
            bool control = false;
            try
            {
                _webViewCache = WebViewCacheSession.Create(_layout.WebViewUserDataRoot);
                TraceVisualAudit("webview-environment-starting");
                var create = CoreWebView2Environment.CreateAsync(userDataFolder: _webViewCache.ProfileRoot,
                    options: new CoreWebView2EnvironmentOptions($"{LocalFileResponses.BrowserArguments} --disk-cache-size={CloudigCachePolicy.DiskCacheBytes} --media-cache-size={CloudigCachePolicy.MediaCacheBytes}"));
                if (await WaitForBrowserAsync(create, WebViewEvent.EnvironmentSlow, clock, attempt))
                {
                    var environment = await create;
                    _webViewEnvironment = environment;
                    _browserBuild = environment.BrowserVersionString;
                    environment.BrowserProcessExited += (_, _) => exit.TrySetResult();
                    TraceVisualAudit("webview-environment-ready", _browserBuild);
                    control = true;
                    clock.Restart();
                    var initialize = WebView.EnsureCoreWebView2Async(environment);
                    if (await WaitForBrowserAsync(initialize, WebViewEvent.ControlSlow, clock, attempt))
                    {
                        token.ThrowIfCancellationRequested();
                        _webViewCache.RegisterBrowser(checked((int)WebView.CoreWebView2.BrowserProcessId));
                        TraceVisualAudit("webview-core-ready");
                        return;
                    }
                }
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
            catch (Exception error)
            {
                token.ThrowIfCancellationRequested();
                var code = control ? WebViewEvent.ControlFailed : WebViewEvent.EnvironmentFailed;
                var saved = _webViewLog.Record(code, clock.ElapsedMilliseconds, error.HResult, _browserBuild);
                TraceVisualAudit("browser-init-failed", code.ToString());
                if (_layout.VisualAudit is not null && !(IsBootProbe("error") && attempt == 1)) throw;
                await OfferBrowserRecoveryAsync(null, code, saved, attempt);
            }
            token.ThrowIfCancellationRequested();
            _webViewLog.Record(WebViewEvent.Retry, version: _browserBuild);
            TraceVisualAudit("webview-retry");
            var parent = (Grid)WebView.Parent;
            var position = parent.Children.IndexOf(WebView);
            WebView.Dispose();
            await RetireBrowserAsync();
            token.ThrowIfCancellationRequested();
            parent.Children.RemoveAt(position);
            WebView = new WebView2 { Visibility = Visibility.Hidden, DefaultBackgroundColor = System.Drawing.Color.Black };
            Grid.SetRow(WebView, 1);
            WebView.SizeChanged += (_, _) => ApplyViewportScale();
            parent.Children.Insert(position, WebView);
        }
    }

    private async Task<bool> WaitForBrowserAsync(Task initialization, WebViewEvent stage, Stopwatch clock, int attempt)
    {
        // Observe a possible late fault without letting an abandoned operation
        // publish a browser or mutate any later attempt.
        _ = initialization.ContinueWith(t => { _ = t.Exception; }, CancellationToken.None,
            TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
        var token = _stopStartup.Token;
        bool probe = stage == WebViewEvent.ControlSlow && attempt == 1 && IsBootProbe();
        if (probe && IsBootProbe("error"))
        {
            await initialization.WaitAsync(token);
            throw new InvalidOperationException("Injected initialization failure");
        }
        var pending = probe ? Task.Delay(Timeout.Infinite, token) : initialization;
        var completed = await Task.WhenAny(pending, Task.Delay(probe && !IsBootProbe("late") ? 350 : 20_000, token));
        token.ThrowIfCancellationRequested();
        if (completed != pending)
        {
            var saved = _webViewLog.Record(stage, clock.ElapsedMilliseconds, version: _browserBuild);
            TraceVisualAudit("webview-slow", stage.ToString());
            if (!await OfferBrowserRecoveryAsync(probe && IsBootProbe("late") ? initialization : pending, stage, saved, attempt)) return false;
        }
        await initialization.WaitAsync(token);
        token.ThrowIfCancellationRequested();
        if (completed != pending) _webViewLog.Record(WebViewEvent.ReadyAfterDelay, clock.ElapsedMilliseconds, version: _browserBuild);
        return true;
    }

    private async Task<bool> OfferBrowserRecoveryAsync(Task? pending, WebViewEvent code, bool saved, int attempt)
    {
        var token = _stopStartup.Token;
        var retry = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _retryBrowser = retry;
        try
        {
            ShowBrowserRecovery(code, pending != null, saved);
            if (attempt == 1 && IsBootProbe()) await AuditBrowserRecoveryAsync();
            token.ThrowIfCancellationRequested();
            if (pending == null) { await retry.Task.WaitAsync(token); return false; }
            return await Task.WhenAny(retry.Task, pending).WaitAsync(token) == pending;
        }
        finally
        {
            _retryBrowser = null;
            StartupFailure.Visibility = Visibility.Collapsed;
            StartupRetry.Visibility = Visibility.Collapsed;
            StartupCode.Text = "";
        }
    }

    private void ShowBrowserRecovery(WebViewEvent code, bool slow, bool saved)
    {
        bool en = false, night = false;
        try
        {
            var file = new FileInfo(Path.Combine(_layout.LibraryRoot!, "CloudigLibrary.json"));
            if (file.Exists && file.Length < 1024 * 1024 && !file.Attributes.HasFlag(FileAttributes.ReparsePoint))
            {
                using var json = JsonDocument.Parse(File.ReadAllBytes(file.FullName));
                var settings = json.RootElement.GetProperty("settings");
                en = settings.GetProperty("language").GetString() == "en";
                night = (settings.TryGetProperty("style", out var style) ? style : settings).GetProperty("theme").GetString() is "StarNight" or "star-night";
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException or KeyNotFoundException or InvalidOperationException) { }
        if (_layout.VisualAudit is { } audit)
        {
            en = audit.Query.Contains("language=en", StringComparison.Ordinal);
            night = audit.Query.Contains("theme=star-night", StringComparison.Ordinal);
        }
        static SolidColorBrush Ink(string value) => new((Color)ColorConverter.ConvertFromString(value));
        var accent = Ink(night ? "#FFA92E" : "#A52525");
        StartupFailure.Background = Ink(night ? "#202028" : "#DCC5AD");
        _surfaceTheme = night ? "star-night" : "dawn";
        _surfaceLanguage = en ? "en" : "zh-CN";
        StartupCard.Background = Ink(night ? "#303038" : "#F5EADB");
        StartupCard.BorderBrush = Ink(night ? "#65616E" : "#B4A08A");
        StartupHeading.Foreground = accent;
        StartupFailureText.Foreground = Ink(night ? "#ECEAF0" : "#32251F");
        StartupCode.Foreground = Ink(night ? "#CDC9DC" : "#695544");
        StartupExit.Foreground = accent;
        StartupExit.Background = StartupCard.Background;
        StartupExit.BorderBrush = accent;
        StartupRetry.Background = StartupRetry.BorderBrush = Ink(night ? "#5125A5" : "#A52525");
        StartupRetry.Foreground = Ink(night ? "#FFA92E" : "#FFFFFF");
        StartupHeading.Text = slow ? (en ? "Cloudig is taking longer to open" : "采云启动较慢") : (en ? "Cloudig could not open its interface" : "采云界面启动失败");
        StartupFailureText.Text = slow
            ? (en ? "The WebView2 display component is still starting. You can wait here or retry. Your library has not been opened yet." : "界面组件 WebView2 仍在启动。你可以继续等候，也可以重试。采云还没有打开资料库。")
            : (en ? "The WebView2 display component could not start. Retry or exit Cloudig. If the problem persists, check the WebView2 Runtime." : "界面组件 WebView2 未能启动。请重试或退出采云。如果问题持续，请检查 WebView2 运行时。");
        StartupCode.Text = "WV_" + code + (saved ? "   ·   appdata\\logs\\webview.log" : "");
        StartupExit.Content = en ? "Exit Cloudig" : "退出采云";
        StartupRetry.Content = en ? "Retry" : "重试";
        StartupRetry.Visibility = StartupFailure.Visibility = Visibility.Visible;
        if (_layout.VisualAudit is null) StartupRetry.Focus();
    }

    private void RetryStartup(object sender, RoutedEventArgs e) => _retryBrowser?.TrySetResult();
    private void ExitStartup(object sender, RoutedEventArgs e) { _startupExit = true; Close(); }

    private async Task RetireBrowserAsync()
    {
        if (_webViewCache is not { } cache) return;
        _webViewCache = null;
        // A registered browser may legitimately need several seconds to flush
        // its profile. An incomplete controller may never have started one.
        if (_webViewEnvironment is not null)
        {
            try { await _browserExited.Task.WaitAsync(TimeSpan.FromMilliseconds(cache.Registered ? 8000 : 1800)); }
            catch (TimeoutException)
            {
                _webViewLog.Record(WebViewEvent.ProcessExitPending, version: _browserBuild);
                TraceVisualAudit("cache-retained", "Browser exit not confirmed");
                return;
            }
        }
        try
        {
            if (_layout.VisualAudit != null)
            {
                var size = cache.Footprint();
                TraceVisualAudit("cache-profile-footprint", $"files={size.Files};bytes={size.Bytes}");
            }
            var browserExited = _webViewEnvironment is not null && _browserExited.Task.IsCompletedSuccessfully;
            var build = _browserBuild;
            if (await cache.RemoveAfterExitAsync(browserExited, code => _webViewLog.Record(code, version: build)))
                TraceVisualAudit("cache-profile-removed");
            else
            {
                _webViewLog.Record(WebViewEvent.CacheRetained, version: build);
                TraceVisualAudit("cache-retained", "Exit unconfirmed");
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            _webViewLog.Record(WebViewEvent.CacheRetained, error: ex.HResult, version: _browserBuild);
            TraceVisualAudit("cache-retained", ex.Message);
        }
    }
}
