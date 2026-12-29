using System.IO;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using Cloudig.Desktop.Core;
using Microsoft.Web.WebView2.Core;

namespace Cloudig.Desktop;
public partial class MainWindow
{
    // Only the explicit fixed-EXE audit injects HTTP responses. The UI, bridge,
    // version lookup, hit testing and native external request remain production.
    private sealed class UpdateAuditHttp : HttpMessageHandler
    {
        public string Scenario = "no_release";
        public bool Cancelled;
        public int Calls;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken token)
        {
            Calls++;
            if(Scenario=="waiting") { try { await Task.Delay(Timeout.Infinite,token); } catch(OperationCanceledException) { Cancelled=true;throw; } }
            if(Scenario=="unavailable")return new(HttpStatusCode.ServiceUnavailable);
            if(Scenario=="current")return new(HttpStatusCode.OK){Content=new StringContent(JsonSerializer.Serialize(new{tag_name="v"+ProductVersion!.Split('+')[0],draft=false,prerelease=false,published_at="2026-12-25T00:00:00Z",assets=Array.Empty<object>()}))};
            if(Scenario=="no_release")return new(request.RequestUri!.AbsoluteUri==ReleaseUpdateClient.LatestApi?HttpStatusCode.NotFound:HttpStatusCode.OK);
            return new(HttpStatusCode.OK){Content=new StringContent(JsonSerializer.Serialize(new { tag_name="v99.0.0",draft=false,prerelease=false,published_at="2026-09-25T00:00:00Z",assets=new[]{"Setup","Full"}.Select(kind=>new{
                name=$"Cloudig-99.0.0-{kind}.exe",state="uploaded",size=kind=="Setup"?6700000:343000000,
                digest="sha256:"+new string(kind=="Setup"?'0':'1',64),
                browser_download_url=ReleaseUpdateClient.RepositoryUrl+$"/releases/download/v99.0.0/Cloudig-99.0.0-{kind}.exe"})}))};
        }
    }

    private async Task VerifyUpdateCheckAsync(VisualAuditOptions audit)
    {
        var live=audit.Query.Contains("interaction=components-live",StringComparison.Ordinal);
        async Task Wait(string expression)
        {
            for(var i=0;i<(live ? 2400 : 200);i++)
            {
                if(await WebView.CoreWebView2.ExecuteScriptAsync(expression)=="true")return;
                if(live && i%10==0 && await WebView.CoreWebView2.ExecuteScriptAsync("!!document.querySelector('[data-auto-update=failed],[data-component-status=failed]')")=="true")
                    throw new InvalidDataException("Online update failed. See component-check and components-installed.");
                await Task.Delay(50);
            }
            throw new TimeoutException("Update check: "+expression);
        }
        async Task Pointer(string selector){
            // The document-ready signal may precede the startup curtain's fade.
            // Wait for a genuine pointer hit; never click through an overlay.
            await Wait($$"""
                (()=>{const n=document.querySelector({{JsonSerializer.Serialize(selector)}}),r=n?.getBoundingClientRect();return Boolean(r?.width&&r.height&&n.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)))})()
                """);
            var raw=await WebView.CoreWebView2.ExecuteScriptAsync($$"""
                (()=>{const n=document.querySelector({{JsonSerializer.Serialize(selector)}}),r=n?.getBoundingClientRect();if(!r||!r.width||!r.height)return null;const x=r.left+r.width/2,y=r.top+r.height/2;return n.contains(document.elementFromPoint(x,y))?{x,y}:null})()
                """);
            if(raw=="null")throw new InvalidDataException("Update pointer covered: "+selector);
            using var p=JsonDocument.Parse(raw);var x=p.RootElement.GetProperty("x").GetDouble();var y=p.RootElement.GetProperty("y").GetDouble();
            foreach(var type in new[]{"mouseMoved","mousePressed","mouseReleased"})await WebView.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",JsonSerializer.Serialize(new{type,x,y,button="left",buttons=type=="mousePressed"?1:0,clickCount=1}));
        }
        async Task Capture(string id){await using var output=File.Create(Path.ChangeExtension(audit.OutputFile,id+".png"));await WebView.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,output);}
        var production=_releaseUpdates;
        using var handler=new UpdateAuditHttp();using var http=new HttpClient(handler);
        if(!live)_releaseUpdates=new ReleaseUpdateClient(http);
        var original=WebView.Source;
        try
        {
            if(live || (Rehearsal && audit.Query.Contains("interaction=components-auto",StringComparison.Ordinal)))
            {
                if(_components==null || (live && (!NetworkRehearsal || Rehearsal)))
                    throw new InvalidDataException("Use a separate online acceptance library.");
                if(live && audit.Query.Contains("&inspect=1",StringComparison.Ordinal))
                {
                    await Pointer("[data-action=check-update]");
                    await Wait("!!document.querySelector('[data-component-status=current]')");
                    await Capture("current");
                    if(_components.RequestedBlocks!=0)throw new InvalidDataException("Unexpected component download");
                    return;
                }
                async Task Phase(string phase,string shot)
                {
                    var match=JsonSerializer.Serialize(phase);
                    await Wait($"Boolean(document.querySelector('[data-auto-update]')?.dataset.autoUpdate==={match})");
                    await Capture(shot);
                    TraceVisualAudit("auto-update-stage",shot);
                }
                async Task<bool> Approve(string shot)
                {
                    var before=_components.RequestedBlocks;
                    await Phase("found",shot);
                    await Task.Delay(2100);
                    var centered=await WebView.CoreWebView2.ExecuteScriptAsync("""
                        (()=>{const d=document.querySelector('dialog[data-auto-update=found][open]'),r=d?.getBoundingClientRect();
                        return !!r && Math.abs((r.left+r.right-innerWidth)/2)<1 && Math.abs((r.top+r.bottom-innerHeight)/2)<1
                            && d.scrollWidth<=d.clientWidth+1 && d.scrollHeight<=d.clientHeight+1;})()
                        """);
                    if(centered!="true" || _components.RequestedBlocks!=before || (shot=="found"&&before!=0))
                        throw new InvalidDataException("Centering or pre-consent download check failed.");
                    TraceVisualAudit("component-offer","centered;blocks-before-click="+before);
                    if(audit.Query.Contains("&decline-update=1",StringComparison.Ordinal))
                    {
                        await Pointer("[data-auto-update=found] .auto-update-later");
                        await Task.Delay(1700);
                        if(_components.RequestedBlocks!=before ||
                            await WebView.CoreWebView2.ExecuteScriptAsync("!!document.querySelector('[data-auto-update]')")!="false")
                            throw new InvalidDataException("Decline must not download or advance to the next batch.");
                        TraceVisualAudit("component-declined","no downloads");
                        return false;
                    }
                    if(live && await WebView.CoreWebView2.ExecuteScriptAsync("!!document.querySelector('[data-auto-update=found] .auto-update-choice input:not(:checked)')")=="true")
                        await Pointer("[data-auto-update=found] .auto-update-choice");
                    await Pointer("[data-auto-update=found] .auto-update-action");
                    return true;
                }
                if(_components.Activated!=null)
                {
                    await Phase("activated","activated");
                    if(_bookmarks.SyncStatus!="current")throw new InvalidDataException("Chrome did not sync after startup.");
                    return;
                }
                if(!live && _sessionEdition==null)
                {
                    if(!await Approve("found"))return;
                    await Phase("downloading","downloading");
                    await Wait("Boolean(document.querySelector('[data-auto-update=found]'))");
                }
                if(!await Approve(live?"found":"combined"))return;
                if(live)
                {
                    await Wait("!!document.querySelector('[data-auto-update=downloading],[data-auto-update=ready]')");
                    await Capture("online-progress");
                }
                else await Phase("downloading","combinedProgress");
                await Phase("ready","restart");
                const string button="[data-auto-update=ready] .auto-update-action";
                await Wait("(()=>{const b=document.querySelector('[data-auto-update=ready] .auto-update-action'),r=b.getBoundingClientRect();return r.width>0&&r.bottom<innerHeight&&r.right<innerWidth&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()");
                if(audit.Query.Contains("&test-restart=1",StringComparison.Ordinal))
                {
                    await Pointer(button);
                    for(int n=0;n<60&&!_closing;n++)await Task.Delay(50);
                    if(!_closing)throw new InvalidDataException("Restart control did not close the verified instance.");
                }
                return;
            }
            if(audit.Query.Contains("interaction=components",StringComparison.Ordinal))
            {
                handler.Scenario="current";
                _bookmarkAuditState=BookmarkBrowserState.Closed;
                if(audit.Query.Contains("sync-on-launch=1",StringComparison.Ordinal))
                {
                    var offer=await _bookmarks.ReviewUpgradeAsync();
                    if(!offer.Automatic || offer.Review==null || (await _bookmarks.ApplyUpgradeAsync(offer.Review,false)).Updated<1)
                        throw new InvalidDataException("Missing deferred Chrome upgrade");
                }
                if (audit.Query.Contains("seed-chrome=1",StringComparison.Ordinal))
                {
                    await _bookmarks.InstallAsync("light",["chatgpt","claude"]);
                }
                await Pointer("[data-action=check-update]");
                var step=audit.Query.Contains("inspect=1",StringComparison.Ordinal) ? "current" : "available";
                if(_components==null) step="bundled";
                await Wait($"Boolean(document.querySelector('[data-component-status={step}]'))");
                const string fit="(()=>{const d=document.querySelector('.cloudig-update-dialog'),r=d.getBoundingClientRect();return r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&d.scrollWidth<=d.clientWidth+1&&d.scrollHeight<=d.clientHeight+1})()";
                await Wait(fit);await Capture(step);
                await Pointer(".component-versions summary");
                await Wait("document.querySelector('.component-versions').innerText.includes('Parser ')");
                await Capture("versions");
                await Pointer(".component-versions summary");
                if(step=="available")
                {
                    await Pointer("[data-component-install]");
                    await Wait("Boolean(document.querySelector('[data-component-status=downloading]'))");
                    await Capture("progress");
                    var state=audit.Query.Contains("&hot=1",StringComparison.Ordinal) ? "installed":"ready";
                    await Wait($"Boolean(document.querySelector('[data-component-status={state}]'))");
                    await Wait(fit);
                    await Capture(state);
                    if(audit.Query.Contains("seed-chrome=1",StringComparison.Ordinal) && state=="installed")
                    {
                        for(int i=0;i<100 && _bookmarks.SyncStatus!="current";i++) await Task.Delay(100);
                        await Wait("Boolean(document.querySelector('[data-component-synced]'))");
                        await Capture("synced");
                        if(_bookmarks.SyncStatus!="current") throw new InvalidDataException("Chrome sync failed: "+_bookmarks.SyncStatus);
                    }
                }
                await Pointer("[data-update-close]");
                TraceVisualAudit("compatibility-pointer-passed",step+";chrome="+_bookmarks.SyncStatus);
                return;
            }
            handler.Scenario="available";var startupBefore=handler.Calls;
            var startup=await QueryUpdateAsync(true,default);var duplicate=await QueryUpdateAsync(true,default);
            if(startup.GetProperty("status").GetString()!="available"||duplicate.GetProperty("status").GetString()!="already_checked"||handler.Calls!=startupBefore+1)throw new InvalidDataException("Startup update must query exactly once per process");
            await WebView.CoreWebView2.ExecuteScriptAsync($$"""
                (async()=>{const {checkStartupUpdate}=await import('./update-check.js');await checkStartupUpdate({host:document.querySelector('.overlay-root'),language:document.documentElement.lang,check:async()=>({{startup.GetRawText()}}),open:()=>document.querySelector('[data-action=check-update]').click()})})()
                """);
            await Wait("Boolean(document.querySelector('.cloudig-update-notice'))");await Capture("startup-notice");
            await Pointer(".cloudig-update-notice .cloudig-button");await Wait("Boolean(document.querySelector('[data-update-status=available]'))&&!document.querySelector('[data-update-install]').hidden");await Capture("install-offer");await Pointer("[data-update-close]");
            handler.Scenario="no_release";
            await Pointer("[data-action=check-update]");await Wait("Boolean(document.querySelector('[data-update-status=no_release]'))");
            const string geometry="(()=>{const d=document.querySelector('.cloudig-update-dialog'),r=d.getBoundingClientRect();return r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&d.scrollWidth<=d.clientWidth+1&&document.querySelector('[data-action=check-update]').closest('[inert]')!==null&&[...d.querySelectorAll('footer .cloudig-button')].filter(b=>!b.hidden).every(b=>{const range=document.createRange();range.selectNodeContents(b);const t=range.getBoundingClientRect(),q=b.getBoundingClientRect();return t.left>=q.left-1&&t.right<=q.right+1&&t.top>=q.top-1&&t.bottom<=q.bottom+1})})()";
            await Wait(geometry);await Capture("no-release");
            handler.Scenario="available";await Pointer("[data-update-retry]");await Wait("Boolean(document.querySelector('[data-update-status=available]'))");await Wait(geometry);await Capture("available");
            const string fullOption=".release-options label:last-child";
            await Wait("document.querySelectorAll('.release-options input').length===2&&document.querySelector('.release-options input').checked");
            await Wait("new Set([...document.querySelectorAll('.cloudig-update-dialog footer .cloudig-button')].filter(b=>!b.hidden).map(b=>b.offsetTop)).size===1");
            await Pointer(fullOption);
            await Wait("document.querySelector('.release-options label:last-child input').checked");
            await Capture("full-selected");
            var external=new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
            void CaptureExternal(object? sender,CoreWebView2NewWindowRequestedEventArgs e){e.Handled=true;if(e.IsUserInitiated)external.TrySetResult(e.Uri);else external.TrySetException(new InvalidDataException("Update link not user initiated"));}
            WebView.CoreWebView2.NewWindowRequested-=OnNewWindowRequested;WebView.CoreWebView2.NewWindowRequested+=CaptureExternal;
            try{await Pointer("[data-update-release]");if(await external.Task.WaitAsync(TimeSpan.FromSeconds(5))!=ReleaseUpdateClient.RepositoryUrl+"/releases")throw new InvalidDataException("Wrong release destination");}
            finally{WebView.CoreWebView2.NewWindowRequested-=CaptureExternal;WebView.CoreWebView2.NewWindowRequested+=OnNewWindowRequested;}
            handler.Scenario="unavailable";await Pointer("[data-update-retry]");await Wait("Boolean(document.querySelector('[data-update-status=unavailable]'))");await Wait(geometry);
            await Pointer("[data-update-close]");await Wait("!document.querySelector('.cloudig-update-dialog')&&!document.querySelector('[data-action=check-update]').closest('[inert]')");
            handler.Scenario="waiting";await Pointer("[data-action=check-update]");await Wait("Boolean(document.querySelector('[data-update-status=checking]'))");await Capture("checking");await Task.Delay(100);
            foreach(var type in new[]{"keyDown","keyUp"})await WebView.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent",JsonSerializer.Serialize(new{type,key="Escape",code="Escape",windowsVirtualKeyCode=27}));
            await Wait("!document.querySelector('.cloudig-update-dialog')&&document.activeElement.matches('[data-action=check-update]')");
            for(var i=0;i<100&&!handler.Cancelled;i++)await Task.Delay(20);
            if(!handler.Cancelled||WebView.Source!=original)throw new InvalidDataException("Update cancellation or host preservation failed");
            if(!audit.Query.Contains("route=welcome",StringComparison.Ordinal))await VerifyAuthorContactAsync();
            TraceVisualAudit("update-check-pointer-roundtrip-passed","mock-http;startup-once;notice-real-pointer;install-offer;no-release;available;unavailable;cancelled;release-external;native-pointer;no-browser-launch");
        }
        finally{_releaseUpdates=production;}
    }
}
