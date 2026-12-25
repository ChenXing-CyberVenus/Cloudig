using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Automation.Peers;
using System.Windows.Automation.Provider;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Cloudig.Desktop.Core;

namespace Cloudig.Desktop;
public partial class MainWindow
{
    private int _linkPrompts;
    private bool _linkAuditFailed;

    // Exercise the actual modal and only substitute the OS process launch, never the decision.
    private void ObserveBrowserPrompt(ExternalLinkConfirmation dialog, VisualAuditOptions audit, bool blocked)
    {
        bool testing = audit.Query.Contains("assistant-review=external-links-", StringComparison.Ordinal);
        var sequence = ++_linkPrompts;
        var approve = !blocked && (testing ? sequence == 2 : audit.Query.Contains("interaction=bookmark-document", StringComparison.Ordinal));
        TraceVisualAudit(blocked ? "external-blocked" : "external-confirm");
        dialog.Loaded += async (_, _) =>
        {
            try
            {
                await Dispatcher.Yield(DispatcherPriority.Render);
                var target = approve ? dialog.OpenAction : dialog.CancelAction;
                if (dialog.Owner != this || dialog.ShowActivated || dialog.ShowInTaskbar || !dialog.CancelAction.IsDefault
                    || !dialog.CancelAction.IsCancel || dialog.OpenAction.IsVisible == blocked || dialog.OpenAction.IsEnabled == blocked
                    || string.IsNullOrWhiteSpace(dialog.Address.Text) || dialog.Reason.ActualHeight <= 0)
                    throw new InvalidDataException("Invalid external dialog state");
                var point = target.TranslatePoint(new Point(target.ActualWidth / 2, target.ActualHeight / 2), dialog);
                var hit = dialog.InputHitTest(point) as DependencyObject;
                while (hit is not null && hit != target) hit = VisualTreeHelper.GetParent(hit);
                if (hit != target) throw new InvalidDataException("No native hit target");
                if (testing && sequence == 1)
                {
                    var dpi = VisualTreeHelper.GetDpi(dialog);
                    var bitmap = new RenderTargetBitmap((int)Math.Ceiling(dialog.ActualWidth * dpi.DpiScaleX),
                        (int)Math.Ceiling(dialog.ActualHeight * dpi.DpiScaleY), dpi.PixelsPerInchX, dpi.PixelsPerInchY, PixelFormats.Pbgra32);
                    bitmap.Render(dialog);
                    var encoder = new PngBitmapEncoder();
                    encoder.Frames.Add(BitmapFrame.Create(bitmap));
                    using var output = File.Create(Path.ChangeExtension(audit.OutputFile, ".prompt.png"));
                    encoder.Save(output);
                }
                if (testing && (blocked != audit.Query.Contains("external-links-untrusted", StringComparison.Ordinal)
                    || !dialog.Address.Text.Equals(_expectedLink, StringComparison.Ordinal)))
                    throw new InvalidDataException("External destination or trust mismatch");
                ((IInvokeProvider)new ButtonAutomationPeer(target).GetPattern(PatternInterface.Invoke)).Invoke();
            }
            catch (Exception e)
            {
                TraceVisualAudit("external-audit-failed", e.GetType().Name);
                _linkAuditFailed = true;
                dialog.Close();
            }
        };
    }

    private string? _expectedLink;
    private async Task VerifyLinkClicksAsync(Func<string, Task<string>> read, Func<string, bool, Task> point, bool blocked)
    {
        const string link = ".cloudig-figure-rail[data-kind=linked] figure a[href]";
        var first = new Uri(JsonSerializer.Deserialize<string>(await read("document.querySelector('" + link + "').href"))!).AbsoluteUri;
        _expectedLink = first;
        // Cancel, allow once, cancel again. A blocked dialog only has Close.
        async Task Click(string selector, int i)
        {
            await point(selector, true);
            for (var n = 0; n < 160 && (_linkPrompts < i || _externalPromptOpen); n++) await Task.Delay(50);
            var plans = _bookmarkDocumentExternalRequests;
            if (_linkPrompts != i || _linkAuditFailed || _externalPromptOpen || plans.Count != (blocked || i == 1 ? 0 : 1)
                || plans.Any(plan => plan != first)) throw new InvalidDataException("External link consent failed at click " + i);
        }
        for (var i = 1; i <= 3; i++) await Click(link, i);

        // Also exercise both WebView fallbacks independently of Reader event delegation.
        // The diagnostic anchor is outside the article and is removed before the final capture.
        const string probe = "#cloudig-audit-link";
        try
        {
            _expectedLink = "https://example.invalid/external?q=cloudig&language=en#section";
            await read("(()=>{const a=document.createElement('a');a.id='cloudig-audit-link';a.href='" + _expectedLink
                + "';a.style.cssText='position:fixed;left:48px;top:125px;z-index:2147483647;padding:20px';a.textContent='Audit';a.target='_blank';document.body.append(a);})()");
            await Click(probe, 4);
            await read("document.getElementById('cloudig-audit-link').target='_self'");
            await Click(probe, 5);
        }
        finally { await read("document.getElementById('cloudig-audit-link')?.remove()"); }
        TraceVisualAudit("external-link-clicks-passed", blocked ? "blocked" : "cancel-approve-cancel");
    }
}
