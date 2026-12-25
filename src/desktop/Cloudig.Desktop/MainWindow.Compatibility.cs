using Cloudig.Desktop.Core;
using System.IO;
using System.Reflection;
using System.Text.Json;

namespace Cloudig.Desktop;
public partial class MainWindow
{
#if COMPATIBILITY_LAB
    // The offline fixture remains available only in its separate test build.
    private bool Rehearsal => _layout.VisualAudit==null || _layout.VisualAudit.Query.Contains("&rehearsal=1",StringComparison.Ordinal);
#else
    private bool Rehearsal => false;
#endif
    // A real-network rehearsal changes only the profile, never the key, URL or consent path.
    private bool NetworkRehearsal => _layout.LibraryArgumentExplicit &&
        Path.GetFileName(_layout.LibraryRoot) is { } name && name.StartsWith("CloudigOnline-",StringComparison.Ordinal)
        && Guid.TryParseExact(name["CloudigOnline-".Length..],"D",out _)
        && StringComparer.OrdinalIgnoreCase.Equals(Path.GetDirectoryName(_layout.LibraryRoot),
            Path.TrimEndingDirectorySeparator(_layout.BaseDirectory));
    private CompatibilityUpdates? _components;
    private string? _sessionEdition;
    private bool _restartComponents;
    private string SelectedEngine => _sessionEdition==null ? _layout.EngineScript :
        Path.Combine(_sessionEdition,"app","engine","engine.mjs");

    private async Task StartComponentsAsync()
    {
        var version=typeof(MainWindow).Assembly.GetName().Version!.ToString(3);
#if COMPATIBILITY_LAB
        if (!_layout.LibraryArgumentExplicit) throw new InvalidOperationException("An isolated audit is required.");
#endif
        if (Rehearsal || NetworkRehearsal)
        {
            var marker=Path.Combine(_layout.DeviceRoot,"ComponentAudit","seeded.txt");
            if(!File.Exists(marker))
            {
                await Task.Run(()=>_bookmarks.InstallAsync("light",["chatgpt","claude"]));
                await File.WriteAllTextAsync(marker,"Isolated bookmark fixture");
            }
        }
#if COMPATIBILITY_LAB
        using var input=new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("Cloudig.LabPublic.pem")!);
        _components=new CompatibilityUpdates(_layout.BaseDirectory,_layout.DeviceRoot,version,input.ReadToEnd(),async (path,limit,token)=>{
            var folder=Rehearsal ? (_components?.EditionRoot==null ? "one":"two") : "";
            var file=Path.Combine(_layout.BaseDirectory,"feed",folder,path);
            if(new FileInfo(file).Length>limit) throw new InvalidDataException();
            await Task.Delay(Rehearsal && path.StartsWith("blocks/",StringComparison.Ordinal) ? 280 : 90,token);
            return await File.ReadAllBytesAsync(file,token);
        });
#else
        _components=CompatibilityUpdates.Open(_layout.BaseDirectory,_layout.DeviceRoot,version);
#endif
        if(_components==null) return;
        await Task.Run(()=>_components.StartAsync(_bookmarks,_stopStartup.Token));
        _sessionEdition=_components.EditionRoot;
        TraceVisualAudit("components-selected",(_sessionEdition==null?"baseline":Path.GetFileName(_sessionEdition))+
            ";trial="+_components.Trial+";recovery="+_components.Recovery);
    }

    private async Task VerifyComponentStartupAsync()
    {
        // The loading GIF may paint before deferred JS is evaluated. The shell
        // sets bootState only after its static Reader imports have resolved,
        // before its first request to the (still closed) Library.
        const string ready="""
            Boolean(document.documentElement.dataset.bootState==='loading'
              && typeof globalThis.CloudigConversationRenderer?.createConversationRenderer==='function'
              && [...document.styleSheets].some(s=>s.href?.includes('/runtime/conversation-renderer.css') && s.cssRules.length>0))
            """;
        using var deadline=CancellationTokenSource.CreateLinkedTokenSource(_stopStartup.Token);
        deadline.CancelAfter(TimeSpan.FromSeconds(18));
        if(_engine is null) throw new InvalidDataException("COMPAT_ENGINE");
        while(await WebView.CoreWebView2.ExecuteScriptAsync(ready).WaitAsync(deadline.Token)!="true")
            await Task.Delay(60,deadline.Token);
        TraceVisualAudit("compatibility-health","worker;engine;reader;css");
    }

    private async Task<JsonElement> ComponentDetailsAsync(CancellationToken token)
    {
        var active=_components?.EditionRoot??_layout.BaseDirectory;
        using var manifest=JsonDocument.Parse(await File.ReadAllBytesAsync(Path.Combine(active,"bookmarks/bookmark-package.json"),token));
        using var history=JsonDocument.Parse(await File.ReadAllBytesAsync(Path.Combine(active,"app/web/shared/parser-history.json"),token));
        var installed=await _bookmarks.InstalledVersionsAsync(token);
        var slots=manifest.RootElement.GetProperty("platforms").EnumerateArray().SelectMany(p=>
            p.GetProperty("variants").EnumerateArray().Where(v=>installed?.ContainsKey(v.GetProperty("id").GetString()!)==true)
            .Select(v=>new {name=p.GetProperty("label").GetString(),profile=v.GetProperty("profile").GetString(),
                available=v.GetProperty("version").GetString(),installed=installed![v.GetProperty("id").GetString()!]})).ToArray();
        var renderer=CompatibilityUpdates.Slots.Where(s=>s.StartsWith("app/web/",StringComparison.Ordinal) && !s.EndsWith(".json",StringComparison.Ordinal))
            .Select(s=>CompatibilityUpdates.Hash(File.ReadAllBytes(Path.Combine(active,s))));
        var reader=CompatibilityUpdates.Hash(System.Text.Encoding.ASCII.GetBytes(string.Join("/",renderer)))[..10];
        return ComponentJsonDetails(manifest.RootElement.GetProperty("bookmark_set_version").GetString(),
            history.RootElement.GetProperty("current_parser").GetString(),reader,installed==null?null:slots);
    }

    private static JsonElement ComponentJsonDetails(string? bookmarks,string? parser,string reader,object? chrome) =>
        JsonSerializer.SerializeToElement(new {bookmarks,parser,reader,chrome});

    private static JsonElement ComponentJson(ComponentView view) =>
        JsonSerializer.SerializeToElement(view,JsonSerializerOptions.Web);
    private async Task<JsonElement> CheckComponentsAsync(CancellationToken token)
    {
        if(_components==null) return ComponentJson(new("bundled",0));
        var result=await Task.Run(()=>_components.CheckAsync(_bookmarks,token),token);
        TraceVisualAudit("component-check",$"{result.Status};{result.Code};bytes={result.Bytes};requests={_components.RequestedBlocks};fallback={_components.FallbackReads}");
        return ComponentJson(result);
    }
    private async Task<JsonElement> InstallComponentsAsync(WebBridgeRequest request,CancellationToken token)
    {
        ExactProperties(request.Payload,"ticket","sync");
        var ticket=RequiredString(request.Payload,"ticket");
        var sync=RequiredBoolean(request.Payload,"sync");
        if(_components==null || _closing || _preparedUpdate!=null)
            return ComponentJson(new("failed",0,Code:"COMPAT_UNAVAILABLE"));
        void Report(string phase,long bytes=0,long total=0) =>
            Dispatcher.BeginInvoke(()=>PostEvent(request,JsonSerializer.SerializeToElement(new{phase,bytes,total})));
        var result=await Task.Run(()=>_components.InstallAsync(ticket,sync,_bookmarks,
            (bytes,total)=>Report("downloading",bytes,total),token,phase=>Report(phase)),token);
        TraceVisualAudit("components-installed",$"{result.Status};{result.Sequence};{result.Code};requests={_components.RequestedBlocks};fallback={_components.FallbackReads}");
        return ComponentJson(result);
    }
    private JsonElement RestartForComponents(JsonElement payload)
    {
        ExactProperties(payload);
        var auditBlocked=_layout.VisualAudit!=null;
        if((Rehearsal || NetworkRehearsal) && _layout.VisualAudit?.Query.Contains("&test-restart=1",StringComparison.Ordinal)==true
            && _componentPage=="welcome")auditBlocked=false;
        if (_components?.Pending!=true || _webRequests.Count!=1 || _closing || _pickerTokens.Count!=0 ||
            auditBlocked || _externalPromptOpen || _exitPromptOpen) return Json("{\"busy\":true}");
        Dispatcher.BeginInvoke(()=>{
            if(_closing || _exitPromptOpen || _externalPromptOpen) return;
            _restartComponents=true;
            Close();
        });
        return Json("{\"busy\":false}");
    }
}
