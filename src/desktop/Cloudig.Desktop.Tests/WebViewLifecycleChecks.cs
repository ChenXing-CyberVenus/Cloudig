using System.Diagnostics;
using System.Text.Json;
using Cloudig.Desktop.Core;

internal static class WebViewLifecycleChecks
{
    public static async Task Run()
    {
        var root = Path.GetFullPath(Path.Combine("tmp", $"webview-lifecycle-{Guid.NewGuid():N}"));
        var cache = Path.Combine(root, "cache", "WebView2");
        var device = Directory.CreateDirectory(Path.Combine(root, "appdata")).FullName;
        using var host = Process.GetCurrentProcess();
        static void Check(bool fact, string message)
        {
            if (!fact) throw new InvalidOperationException(message);
        }
        string Seed(bool liveBrowser = false, string? name = null)
        {
            var dir = Path.Combine(cache, name ?? $"w_{Guid.NewGuid():N}");
            var profile = Directory.CreateDirectory(Path.Combine(dir, "profile", "EBWebView")).FullName;
            File.WriteAllText(Path.Combine(profile, "metrics.pma"), "sample");
            File.WriteAllText(Path.Combine(dir, "owner.json"), JsonSerializer.Serialize(new
            {
                Schema = "cloudig/webview-cache/1.0.0",
                HostPid = int.MaxValue,
                HostStarted = 1L,
                BrowserPid = liveBrowser ? (int?)host.Id : null,
                BrowserStarted = liveBrowser ? (long?)host.StartTime.ToUniversalTime().Ticks : null,
                BrowserStartedKnown = liveBrowser
            }));
            return dir;
        }
        try
        {
            var stale = Seed();
            var running = Seed(true);
            var active = WebViewCacheSession.Create(cache);
            var unknown = Seed(name: "w_renamed");
            var foreign = Seed();
            File.WriteAllText(Path.Combine(foreign, "notes.txt"), "not cache");
            var broken = Seed();
            File.WriteAllText(Path.Combine(broken, "owner.json"), "{");
            var nested = Seed();
            File.WriteAllText(Path.Combine(nested, "profile", "keep.txt"), "unrelated");
            var unmarked = Seed();
            File.Delete(Path.Combine(unmarked, "owner.json"));
            var untouched = new[] { running, unknown, foreign, broken, nested, unmarked };
            WebViewCacheSession.CollectAbandoned(cache, default, () => false);
            Check(Directory.Exists(stale), "Unknown browser in use");
            using (File.Open(Path.Combine(stale, "profile", "EBWebView", "metrics.pma"), FileMode.Open, FileAccess.Read, FileShare.None))
            {
                WebViewCacheSession.CollectAbandoned(cache, default, () => true);
                Check(Directory.Exists(stale), "Locked profile");
            }
            WebViewCacheSession.CollectAbandoned(cache, default, () => true);
            Check(!Directory.Exists(stale), "Retired session survived");
            Check(untouched.All(x => File.Exists(Path.Combine(x, "profile", "EBWebView", "metrics.pma"))), "Removed an unrelated session");
            var receipt = Path.Combine(Path.GetDirectoryName(active.ProfileRoot)!, "owner.json");
            Check(File.Exists(receipt), "Live host's cache removed");
            var data = Directory.CreateDirectory(Path.Combine(active.ProfileRoot, "EBWebView")).FullName;
            var handle = Path.Combine(data, "metrics.pma");
            File.WriteAllText(handle, "test");
            Check(!await active.RemoveAfterExitAsync(false), "Exit not confirmed");
            var events = new List<WebViewEvent>();
            var busy = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            Task<bool> cleaning;
            using (File.Open(handle, FileMode.Open, FileAccess.Read, FileShare.None))
            {
                cleaning = active.RemoveAfterExitAsync(true, e => { events.Add(e); busy.TrySetResult(); });
                await busy.Task.WaitAsync(TimeSpan.FromSeconds(5));
                Check(File.Exists(receipt), "Lost owner during handle contention");
            }
            Check(await cleaning && !File.Exists(receipt) && events.SequenceEqual([WebViewEvent.CacheBusy, WebViewEvent.CacheRecovered]), "Late handle did not recover");
            var stuck = WebViewCacheSession.Create(cache);
            var held = Path.Combine(Directory.CreateDirectory(Path.Combine(stuck.ProfileRoot, "EBWebView")).FullName, "locked");
            using (File.Create(held))
            {
                try { await stuck.RemoveAfterExitAsync(true); throw new Exception("Deleted reserved profile"); }
                catch (IOException) { }
                Check(File.Exists(Path.Combine(Path.GetDirectoryName(stuck.ProfileRoot)!, "owner.json")), "Missing deferred owner");
            }
            var log = new WebViewLog(device);
            for (int i = 0; i < 70; ++i) Check(log.Record(WebViewEvent.ControlSlow, i, -1, "private/path"), "Logging unavailable");
            var file = Path.Combine(device, "logs", "webview.log");
            var lines = File.ReadAllLines(file);
            Check(lines.Length == 65 && lines[1].Contains(" 6ms ") && lines[^1].Contains(" 69ms 0xFFFFFFFF") &&
                !lines.Any(x => x.Contains("private/")), "Unbounded or unsafe diagnostics");
            File.WriteAllText(file, "unrelated");
            Check(!log.Record(WebViewEvent.Retry) && File.ReadAllText(file) == "unrelated", "Overwrote unknown log");
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, true);
        }
    }
}
