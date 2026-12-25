using System.Text;

namespace Cloudig.Desktop.Core;

public enum WebViewEvent
{
    EnvironmentSlow, ControlSlow, EnvironmentFailed, ControlFailed, ReadyAfterDelay,
    Retry, PageFailed, StartupCancelled, ProcessExitPending, CacheBusy, CacheRetained, CacheRecovered, HousekeepingDeferred
}

// Safe to show on a native failure screen. Never serialize an exception, URL,
// path, Windows name, source record or command line.
public sealed class WebViewLog(string deviceRoot)
{
    private const string Header = "Cloudig WebView2 1";
    private readonly object _gate = new();
    public bool Record(WebViewEvent code, long milliseconds = 0, int error = 0, string? version = null)
    {
        lock (_gate)
        {
            try
            {
                var dir = Path.Combine(deviceRoot, "logs");
                if (!Directory.Exists(deviceRoot))
                {
                    WebViewCacheSession.CheckParents(Path.GetDirectoryName(Path.GetFullPath(deviceRoot))!);
                    Directory.CreateDirectory(deviceRoot);
                }
                WebViewCacheSession.CheckParents(deviceRoot);
                Directory.CreateDirectory(dir);
                WebViewCacheSession.CheckParents(dir);
                var file = Path.Combine(dir, "webview.log");
                string[] old = [];
                if (File.Exists(file))
                {
                    var meta = new FileInfo(file);
                    if ((meta.Attributes & FileAttributes.ReparsePoint) != 0 || meta.Length > 32768) return false;
                    old = File.ReadAllLines(file);
                    if (old.FirstOrDefault() != Header) return false;
                }
                var build = Version.TryParse(version, out var parsed) ? parsed.ToString() : "-";
                var line = FormattableString.Invariant($"{DateTimeOffset.UtcNow:O} WV_{code} {milliseconds}ms 0x{error:X8} {build}");
                var temp = Path.Combine(dir, $"webview-{Guid.NewGuid():N}.tmp");
                var created = false;
                try
                {
                    using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                        created = true;
                        using var writer = new StreamWriter(stream, new UTF8Encoding(false));
                        writer.WriteLine(Header);
                        foreach (var entry in old.Skip(1).TakeLast(63)) writer.WriteLine(entry);
                        writer.WriteLine(line);
                    }
                    File.Move(temp, file, old.Length > 0);
                    created = false;
                }
                finally { if (created) File.Delete(temp); }
                return true;
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException) { return false; }
        }
    }
}
