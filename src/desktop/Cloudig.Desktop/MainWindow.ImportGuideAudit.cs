using System.IO;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace Cloudig.Desktop;
public partial class MainWindow
{
    private async Task VerifyPlatformImportGuideAsync(VisualAuditOptions audit)
    {
        async Task<string> Read(string script) => await WebView.CoreWebView2.ExecuteScriptAsync(script);
        async Task Check(string script)
        {
            for (var n = 0; n < 100; n++) { if (await Read(script) == "true") return; await Task.Delay(50); }
            throw new InvalidDataException("Platform guide: " + script);
        }
        async Task Point(string selector)
        {
            var quoted = JsonSerializer.Serialize(selector);
            await Read($$"""document.querySelector({{quoted}})?.scrollIntoView({block:'center',behavior:'instant'})""");
            await Task.Delay(100);
            var raw = await Read($$"""(()=>{const n=document.querySelector({{quoted}});if(!n)return null;const r=n.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return n.contains(document.elementFromPoint(x,y))?{x,y}:null;})()""");
            if (raw == "null") throw new InvalidDataException("Guide control covered: " + selector);
            using var point = JsonDocument.Parse(raw); var x = point.RootElement.GetProperty("x").GetDouble(); var y = point.RootElement.GetProperty("y").GetDouble();
            foreach (var type in new[] { "mouseMoved", "mousePressed", "mouseReleased" })
                await WebView.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", JsonSerializer.Serialize(new { type, x, y, button = "left", buttons = type == "mousePressed" ? 1 : 0, clickCount = 1 }));
            await Task.Delay(160);
        }
        async Task Capture(string suffix)
        {
            await using var output = File.Create(Path.ChangeExtension(audit.OutputFile, suffix + ".png"));
            await WebView.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, output);
        }
        using var manifest = JsonDocument.Parse(await File.ReadAllBytesAsync(Path.Combine(_layout.WebRoot,"pages","archiver","assets","import-guide","manifest.json")));
        var expected = manifest.RootElement.GetProperty("guides").EnumerateArray().ToDictionary(
            row => row.GetProperty("id").GetString()!,
            row => (url: row.GetProperty("website").GetString(), figures:row.GetProperty("figures").GetInt32()));
        await Check($"document.querySelectorAll('[data-json-help]').length==={expected.Count}&&!document.querySelector('button button')");
        var original = WebView.Source;
        // The right rail stays available in the import picker. A mounted but
        // display:none document must fail this audit just like a missing one.
        await Point("[data-json-help=codex]");
        await Check("!!document.querySelector('[data-import-guide=codex]')");
        await VerifyRailDocuments();
        await Check("document.querySelector('[data-import-guide=codex]')?.offsetWidth>0");
        await Point("[data-guide-back]");
        await Check("!!document.querySelector('[data-json-help=codex]')");
        var top = await Read("document.querySelector('.archiver-json-groups').scrollTop");
        await VerifyRailDocuments();
        await Check($"Math.abs(document.querySelector('.archiver-json-groups').scrollTop-({top}))<1");
        TraceVisualAudit("import-document-return-passed", "all six rail entries from the picker and its nested guide");

        async Task VerifyRailDocuments()
        {
            foreach (var (topic, article) in new[] { ("archive","features"), ("bookmark","bookmark"), ("platforms","platforms"), ("json","standard"), ("roadmap","history"), ("license","license") })
            {
                await Point($"[data-doc-topic='{topic}']");
                await Check($"!!document.querySelector('[data-page=archiver][data-document={article}] .standard-document')");
                var visible = await Read("""
                    (() => {
                        const docs = document.querySelectorAll('.archiver-center > .standard-document');
                        const d = docs[0], r = d.getBoundingClientRect();
                        return docs.length === 1 && r.width > 300 && r.height > 240 &&
                            d.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) &&
                            !!d.querySelector('.standard-return')?.offsetWidth &&
                            !document.querySelector('[data-json-index]').offsetWidth;
                    })()
                    """);
                if (visible != "true" || topic == "archive") await Capture("rail-" + topic);
                if (visible != "true") throw new InvalidDataException("Invisible Archiver document over platform picker: " + topic);
            }
            await Point(".archiver-center .standard-return");
            await Check("!document.querySelector('.standard-document') && document.querySelector('[data-json-index]')?.offsetWidth>0");
        }
        var facts = new List<object>();
        foreach (var entry in expected)
        {
            await Point($"[data-json-help='{entry.Key}']");
            await Check($"document.querySelector('[data-import-guide]')?.dataset.importGuide==='{entry.Key}'");
            await Check($"document.querySelectorAll('.archiver-guide-image img').length==={entry.Value.figures}&&[...document.querySelectorAll('.archiver-guide-image img')].every(n=>n.complete&&n.naturalWidth>0)");
            await Check("""
                (() => {
                    const n = document.querySelector('[data-import-guide]'), r = n.getBoundingClientRect(), s = n.querySelector('[data-guide-scroll]');
                    return r.top >= 0 && r.bottom <= innerHeight+1 && r.right <= innerWidth && n.scrollWidth <= n.clientWidth+1
                        && s.scrollWidth <= s.clientWidth+1 && getComputedStyle(s).fontSize === '16px'
                        && [...s.querySelectorAll('img')].every(i => {
                            const b = i.getBoundingClientRect();
                            if (!i.complete || !i.naturalWidth || !b.width || !b.height) return false;
                            // Platform badges are scalable vectors. Only screenshots are capped at their native pixels.
                            if (i.closest('.archiver-guide-file')) return b.width <= 44 && b.height <= 44 && getComputedStyle(i).objectFit === 'contain';
                            return b.width <= i.naturalWidth+.5 && Math.abs(b.height-b.width*i.naturalHeight/i.naturalWidth) < 1;
                        });
                })()
                """);
            await Capture("guide-" + entry.Key);
            if (entry.Value.url is not null)
            {
                var requested = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
                void External(object? sender, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; if (e.IsUserInitiated) requested.TrySetResult(e.Uri); }
                WebView.CoreWebView2.NewWindowRequested -= OnNewWindowRequested; WebView.CoreWebView2.NewWindowRequested += External;
                try { await Point("[data-guide-website]"); if (await requested.Task.WaitAsync(TimeSpan.FromSeconds(5)) != entry.Value.url || WebView.Source != original) throw new InvalidDataException("Guide link did not stay external"); }
                finally { WebView.CoreWebView2.NewWindowRequested -= External; WebView.CoreWebView2.NewWindowRequested += OnNewWindowRequested; }
            }
            await Check($"document.querySelector('[data-guide-platform][aria-pressed=true]')?.dataset.guidePlatform==='{entry.Key}'");
            if (entry.Value.figures > 0)
            {
                await Point("[data-guide-zoom]");
                await Check("document.querySelector('[data-guide-lightbox]')?.open&&document.querySelector('[data-guide-lightbox]')===document.querySelector(':modal')");
                if (entry.Key == "claude") await Capture("guide-zoom");
                foreach (var type in new[] { "keyDown", "keyUp" }) await WebView.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent", JsonSerializer.Serialize(new { type, key = "Escape", code = "Escape", windowsVirtualKeyCode = 27 }));
                await Check("!document.querySelector('[data-guide-lightbox]')&&document.activeElement.matches('[data-guide-zoom]')");
            }
            if (entry.Value.url is null)
                await Check("!document.querySelector('[data-guide-website]')&&document.querySelector('[data-guide-copy]')?.previousElementSibling.textContent.startsWith('%USERPROFILE%')");
            if (entry.Key == "claude")
            {
                var initial = await Read("JSON.stringify({top:document.querySelector('.archiver-guide-heading').getBoundingClientRect().top,scroll:document.querySelector('[data-guide-scroll]').scrollTop})");
                // Centering the first image before zoom can leave the thumb below
                // the top of the track. Start the drag on the actual visible thumb.
                var geometry = await Read("""
                    (() => {
                        const s = document.querySelector('[data-guide-scroll]'), r = s.getBoundingClientRect();
                        const center = (s.scrollTop + s.clientHeight/2) / s.scrollHeight;
                        return { x:r.right-4, y:r.top+r.height*center, bottom:r.bottom-8, start:s.scrollTop };
                    })()
                    """);
                TraceVisualAudit("guide-scroll-drag", geometry);
                using var g = JsonDocument.Parse(geometry); var x = g.RootElement.GetProperty("x").GetDouble(); var y = g.RootElement.GetProperty("y").GetDouble(); var bottom = g.RootElement.GetProperty("bottom").GetDouble();
                await WebView.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", JsonSerializer.Serialize(new { type = "mouseMoved", x, y }));
                await Task.Delay(200);
                await WebView.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", JsonSerializer.Serialize(new { type = "mousePressed", x, y, button = "left", buttons = 1, clickCount = 1 }));
                for (var i = 1; i <= 6; i++) await WebView.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", JsonSerializer.Serialize(new { type = "mouseMoved", x, y = y + (bottom - y) * i / 6, button = "left", buttons = 1 }));
                await WebView.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", JsonSerializer.Serialize(new { type = "mouseReleased", x, y = bottom, button = "left", buttons = 0, clickCount = 1 }));
                await Task.Delay(200);
                await Check($"document.querySelector('[data-guide-scroll]').scrollTop>{g.RootElement.GetProperty("start").GetDouble().ToString(System.Globalization.CultureInfo.InvariantCulture)}+100");
                var after = await Read("JSON.stringify({top:document.querySelector('.archiver-guide-heading').getBoundingClientRect().top,scroll:document.querySelector('[data-guide-scroll]').scrollTop})");
                var initialData = JsonDocument.Parse(JsonSerializer.Deserialize<string>(initial)!); var afterData = JsonDocument.Parse(JsonSerializer.Deserialize<string>(after)!);
                if (initialData.RootElement.GetProperty("top").GetDouble() != afterData.RootElement.GetProperty("top").GetDouble()) throw new InvalidDataException("Guide header scrolled away");
                await Capture("guide-scrolled");
                await Point("[data-guide-platform=qwen]"); await Check("document.querySelector('[data-import-guide]').dataset.importGuide==='qwen'");
                await Point("[data-guide-platform=claude]"); await Check("document.querySelector('[data-guide-scroll]').scrollTop>100");
                await Point("[data-guide-group=agent]"); await Point("[data-guide-platform=codex]");
                await Check("document.querySelector('[data-import-guide]').dataset.importGuide==='codex'");
                await Point("[data-guide-group=official]");
                await Check("document.querySelector('[data-import-guide]').dataset.importGuide==='claude'&&document.querySelector('[data-guide-scroll]').scrollTop>100");
            }
            facts.Add(new { platform = entry.Key, figures = entry.Value.figures, external = entry.Value.url });
            await Point("[data-guide-back]");
            await Check($"!document.querySelector('[data-import-guide]')&&document.activeElement.dataset.jsonHelp==='{entry.Key}'");
        }
        await File.WriteAllTextAsync(Path.ChangeExtension(audit.OutputFile, ".guide.json"), JsonSerializer.Serialize(facts));
        TraceVisualAudit("platform-import-guide-pointer-passed", $"{expected.Count} platforms, {expected.Values.Sum(g=>g.figures)} images, external links, modal Escape, fixed header, scrollbar drag, return focus");
    }
}
