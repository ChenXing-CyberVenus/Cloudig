using System.IO;
using System.Text.Json;

namespace Cloudig.Desktop;

public partial class MainWindow
{
    private async Task VerifyAssistantCardsAsync(VisualAuditOptions audit, Func<string,Task<string>> read,
        Func<string,Task> capture, Func<string,Task> check, Func<string,bool,Task> point)
    {
        bool Review(string name) => audit.Query.Split('&').Contains("assistant-review=" + name, StringComparer.Ordinal);
        async Task Show(string selector, string label)
        {
            var q = JsonSerializer.Serialize(selector);
            var locate = $$"""
              (() => {
                const s=document.querySelector('.reader-conversation-scroll'), n=document.querySelector({{q}});
                if (!s) return false;
                if (!n) { s.scrollTop=s.scrollHeight; return false; }
                const r=n.getBoundingClientRect(),v=s.getBoundingClientRect();
                s.scrollTop+=r.top-v.top-Math.max(18,(v.height-r.height)/2);
                return r.width>0 && r.height>0;
              })()
              """;
            for (int i=0; i<150; i++) {
                if(await read(locate)=="true") {
                    await Task.Delay(450);
                    await read(locate); await Task.Delay(200);
                    await capture(label);
                    TraceVisualAudit("overflow "+label+" "+await read("""
                        (()=>{const s=document.querySelector('.reader-conversation-scroll'),edge=s.getBoundingClientRect().right;
                        if(s.scrollWidth<=s.clientWidth+1)return [];
                        return [...s.querySelectorAll('.cloudig-message *')].filter(e=>e.getBoundingClientRect().right>edge+3).slice(0,8)
                        .map(e=>[e.tagName,e.className?.baseVal??e.className,Math.round(e.getBoundingClientRect().right-edge)])})()
                        """));
                    TraceVisualAudit("assistant-geometry "+label+" "+await read($$"""
                      (()=>{const n=document.querySelector({{q}}),s=n.closest('.reader-conversation-scroll');
                      return [s.clientWidth,s.scrollWidth,n.offsetWidth,n.offsetHeight,document.querySelectorAll('.cloudig-message').length]})()
                      """));
                    return;
                }
                await Task.Delay(130);
            }
            await capture("missing-"+label);
            TraceVisualAudit("missing "+label+" "+await read("""
               [...new Set([...document.querySelectorAll('.cloudig-message-list [data-source]')].map(n=>n.dataset.source))].slice(-40)
               """));
            throw new InvalidDataException("Missing visible card "+selector);
        }
        async Task AuditProcesses()
        {
            await check("""
              [...document.querySelectorAll('.cloudig-process-group-axis-avatar')].every(n=>
                n.querySelector('svg path') || n.querySelector('img')?.naturalWidth>0 || n.textContent.trim().length>0)
              """);
            TraceVisualAudit("process-icons "+await read("""
              [...document.querySelectorAll('.cloudig-process-group-axis-avatar')].map(n=>n.querySelector('svg')?'tool':n.querySelector('img')?'image':'initial')
              """));
        }
        async Task ApproveWork(bool remember = false) {
            const string alert = "dialog[data-trust-dialog=run]";
            await check($"!!document.querySelector('{alert}:modal')");
            await capture("run-consent");
            if (remember) await point(alert+" input[type=checkbox]",true);
            await point(alert+" .trust-primary",true);
            await check($"!document.querySelector('{alert}')");
        }
        if (Review("task-widgets"))
        {
            await Show(".cloudig-interactive-box", "widget-paused");
            await check("document.querySelectorAll('.cloudig-interactive-box').length>=2");
            await read("document.querySelectorAll('.cloudig-interactive-box').forEach((n,i)=>n.dataset.testWork=i)");
            for (int i=0; i<2; i++)
            {
                var box=$".cloudig-interactive-box[data-test-work='{i}']";
                await Show(box,"widget"+i);
                await point(box+" [data-work-run]",true);
                if(i==0) await ApproveWork(true);
                await check($"document.querySelector(\"{box}\")?.dataset.state==='ready'");
                await Show(box,"widget-running"+i);
                if(i==0) continue;
                var frame=_savedWorkAuditFrames.Last(f=>!_destroyedSavedWorkAuditFrames.Contains(f));
                var changed=await frame.ExecuteScriptAsync("""
                    (()=>{const before=document.body.innerText;
                    document.querySelector('button[data-step="10"]')?.click();
                    return document.body.innerText!==before})()
                    """);
                if(changed!="true") throw new InvalidDataException("Widget control did not update the live view");
                await capture("widget-changed");
            }
            return;
        }
        if (Review("delivered-media"))
        {
            foreach (var ext in new[]{"wav","mp4"})
            {
                var button=$".cloudig-resource-preview[aria-label$='.{ext}']";
                await Show(button,ext+"-file");
                await point(button,true);
                const string modal="dialog.cloudig-interactive-window:modal";
                await check($"document.querySelector('{modal}')?.dataset.state==='ready'");
                var frame=_savedWorkAuditFrames.Last(f=>!_destroyedSavedWorkAuditFrames.Contains(f));
                var media = ext=="wav" ? "audio" : "video";
                var decoded=false;
                for(int i=0;i<60 && !decoded;i++) {
                    await Task.Delay(150);
                    decoded = (await frame.ExecuteScriptAsync($"(()=>{{const m=document.querySelector('{media}');return !!m && m.duration>0 && !m.error}})()"))=="true";
                }
                if(!decoded)throw new InvalidDataException("No decoded media in the file viewer");
                await frame.ExecuteScriptAsync($"(()=>{{const m=document.querySelector('{media}');m.muted=true;m.play().catch(()=>{{}})}})()");
                await Task.Delay(750);
                if(await frame.ExecuteScriptAsync($"document.querySelector('{media}').currentTime>0")!="true")
                    throw new InvalidDataException("Saved media failed to advance");
                await capture(ext+"-open");
                await point(modal+" .cloudig-interactive-close",true);
                await check($"!document.querySelector('{modal}')");
            }
            return;
        }
        if (Review("answer-image"))
        {
            const string media=".cloudig-saved-media .cloudig-media-player video";
            await Show(media,"inline-video");
            await check($"document.querySelector('{media}').duration>0");
            await read($"(()=>{{const v=document.querySelector('{media}');v.muted=true;v.play().catch(()=>{{}})}})()");
            await check($"document.querySelector('{media}').currentTime>0");
            await capture("inline-playing");
            const string selector=".cloudig-media-viewport img[alt*='IANA']";
            await Show(selector,"inline-picture");
            await check($"document.querySelector(\"{selector}\").naturalWidth>0");
            await Show(".cloudig-resource-preview[aria-label*='IANA']","saved-picture");
            return;
        }
        if(Review("work-lifetime")){
            const string all=".cloudig-interactive-box";
            long RendererBytes(){
                long total=0;
                foreach(var process in WebView.CoreWebView2.Environment.GetProcessInfos().Where(p=>p.Kind==Microsoft.Web.WebView2.Core.CoreWebView2ProcessKind.Renderer)){
                    try{using var p=System.Diagnostics.Process.GetProcessById(process.ProcessId);total+=p.PrivateMemorySize64;}
                    catch(ArgumentException){}catch(InvalidOperationException){}
                }
                return total;
            }
            async Task<string> Probe(){
                var status=new List<string>();
                foreach(var frame in _savedWorkAuditFrames.ToArray()){
                    if(_destroyedSavedWorkAuditFrames.Contains(frame))continue;
                    try{
                        var data=await frame.ExecuteScriptAsync("[window.probeIndex,window.probeTicks,document.querySelector('input')?.value]");
                        status.Add(data);
                    }catch(Exception)when(!_savedWorkAuditFrames.Contains(frame)){}
                }
                return "["+string.Join(",",status)+"]";
            }
            await check("document.querySelectorAll('.cloudig-interactive-box').length===12");
            await read("document.querySelectorAll('.cloudig-interactive-box').forEach((n,i)=>n.dataset.testWork=i)");
            var start=RendererBytes();
            for(var index=0;index<12;index++){
                var work=$"{all}[data-test-work='{index}']";
                await read($"document.querySelector(\"{work}\").scrollIntoView({{block:'center'}})");
                await check($"!!document.querySelector(\"{work} [data-work-run]\")");
                await point(work+" [data-work-run]",true);
                if(index==0)await ApproveWork(true);
                await check($"document.querySelector(\"{work}\").dataset.state==='ready'");
                if(index==0){
                    var first=_savedWorkAuditFrames.Last(f=>!_destroyedSavedWorkAuditFrames.Contains(f));
                    await first.ExecuteScriptAsync("(()=>{const i=document.querySelector('input');i.value='preserved';i.dispatchEvent(new Event('input',{bubbles:true}));})()");
                }
                await Task.Delay(160);
            }
            var height=await read("document.querySelector('.reader-conversation-scroll').scrollHeight");
            await capture("last-work");
            TraceVisualAudit("lifetime-before",start+";"+RendererBytes()+";"+height+";"+await Probe());
            await Task.Delay(5500);
            var idle=await Probe();
            await Task.Delay(1100);
            var final=await Probe();
            TraceVisualAudit("lifetime-after",RendererBytes()+";"+await read("document.querySelector('.reader-conversation-scroll').scrollHeight")+";"+idle+";"+final);
            await read("document.querySelector('[data-test-work=\"0\"]').scrollIntoView({block:'center'})");
            await Task.Delay(900);
            await capture("first-work-return");
            var resumed=await Probe();
            TraceVisualAudit("lifetime-return",resumed);
            static Dictionary<int,int> Counters(string results){
                using var doc=JsonDocument.Parse(results);
                return doc.RootElement.EnumerateArray().ToDictionary(row=>row[0].GetInt32(),row=>row[1].GetInt32());
            }
            var before=Counters(idle);var after=Counters(final);
            if(after.Count is < 2 or > 5 || before[0]!=after[0] || before[11]>=after[11] || Counters(resumed)[0]<=after[0]
               || !resumed.Contains("preserved",StringComparison.Ordinal))
                throw new InvalidDataException("Background work was not reclaimed or the edited work did not resume");
            await check($"document.querySelector('.reader-conversation-scroll').scrollHeight==={height}");
            for(var pass=1;pass<=2;pass++){
                for(var n=1;n<12;n++){
                    var item=$"document.querySelector('[data-test-work=\"{n}\"]')";
                    await read(item+".scrollIntoView({block:'center'})");
                    await check(item+".dataset.state==='ready'");
                    await Task.Delay(180);
                }
                await Task.Delay(5300);
                TraceVisualAudit("lifetime-pass"+pass,RendererBytes()+";"+await Probe());
                if(pass==1)await read("document.querySelector('[data-test-work=\"0\"]').scrollIntoView({block:'center'})");
            }
            await Task.Delay(7800);
            TraceVisualAudit("lifetime-late",RendererBytes()+";"+await Probe());
            return;
        }
        if(Review("library-resolve")){
            const string work=".cloudig-interactive-window";
            await Show(work,"custom-start");
            await point(work+" [data-work-run]",true);
            await ApproveWork(true);
            await check("!!document.querySelector('.cloudig-library-link')");
            await capture("missing-library");
            await point(".cloudig-library-link",true);
            await check("document.querySelector('.lib-field input[type=url]')?.value==='https://cdn.jsdelivr.net/npm/dayjs@1.11.13/dayjs.min.js'");
            await capture("missing-prefilled");
            await point(".lib-operations .lib-primary",true);
            for(int i=0;i<95;i++){
                if(await read("!!document.querySelector('.lib-row[data-row^=personal-],.lib-error')")=="true")break;
                await Task.Delay(350);
            }
            await check("!!document.querySelector('.lib-row[data-row^=personal-]')");
            await point(".lib-close",true);
            await check("!!document.querySelector('.cloudig-interactive-window[data-state=ready]')");
            await Task.Delay(600);
            await capture("custom-loaded");
            return;
        }
        if(Review("libraries") || Review("library-web")){
            await capture("libraries-entry");
            await point(".libraries-launch",true);
            await check("document.querySelectorAll('.lib-row').length>=35");
            await check("[...document.querySelectorAll('.lib-tools,.lib-manager,.lib-detail,.lib-list')].every(n=>n.scrollWidth<=n.clientWidth+1)");
            await capture("libraries-list");
            await point(".lib-tabs [data-kind=optional]",true);
            await check("document.querySelectorAll('.lib-row').length===2");
            await point(".lib-addresses summary",true);
            await capture("libraries-detail");
            await point(".lib-tabs [data-kind=bundled]",true);
            await read("(()=>{const q=document.querySelector('.lib-search input');q.value='three';q.dispatchEvent(new Event('input'));})()");
            await check("document.querySelectorAll('.lib-row').length>=4");
            await capture("libraries-search");
            await read("(()=>{const q=document.querySelector('.lib-search input');q.value='recharts';q.dispatchEvent(new Event('input'));})()");
            await check("document.querySelectorAll('.lib-row').length===1 && !!document.querySelector('.lib-modules[open] li[data-match=true]') && document.querySelector('.lib-modules li').textContent.includes('recharts')");
            await check("[...document.querySelectorAll('.lib-modules li,.lib-detail,.lib-list')].every(n=>n.scrollWidth<=n.clientWidth+1)");
            await capture("libraries-modules");
            await read("(()=>{const q=document.querySelector('.lib-search input');q.value='math.js';q.dispatchEvent(new Event('input'));})()");
            await check("document.querySelector('.lib-detail h3')?.textContent==='Math.js'");
            await capture("libraries-math");
            await point(".lib-tabs [data-kind=personal]",true);
            await point(".lib-hero .lib-primary",true);
            await check("!!document.querySelector('.lib-field input[type=url]')");
            await capture("libraries-add");
            if(Review("library-web")){
                await read("(()=>{const u=document.querySelector('.lib-field input[type=url]');u.value='https://cdn.jsdelivr.net/npm/dayjs@1.11.13/dayjs.min.js';u.dispatchEvent(new Event('input'));})()");
                await point(".lib-operations .lib-primary",true);
                for(int i=0;i<95;i++){
                    if(await read("!!document.querySelector('.lib-row[data-row^=personal-],.lib-error')")=="true")break;
                    await Task.Delay(350);
                }
                await capture("libraries-fetched");
                await check("!!document.querySelector('.lib-row[data-row^=personal-]')");
                await point(".lib-operations [data-change=disable]",true);
                await check("!!document.querySelector('[data-change=enable]')");
                await point(".lib-operations [data-change=enable]",true);
                await check("!!document.querySelector('[data-change=disable]')");
                await point(".lib-operations [data-remove]",true);
                await point(".lib-operations [data-change=remove]",true);
                await check("!document.querySelector('.lib-row[data-row^=personal-]')");
            }
            await point(".lib-close",true);
            await check("!document.querySelector('.lib-manager')");
            return;
        }
        if(Review("inbox-filter")) {
            await check("document.querySelectorAll('.archiver-source-row').length===7");
            const string statusDrop = "[data-compact=false] [data-status-menu=more], [data-compact=true] [data-status-menu=all]";
            await check("""
                (() => {
                  const host=document.querySelector('[data-source-statuses]'), bounds=host.getBoundingClientRect();
                  const buttons=[...host.querySelectorAll('button')].filter(b=>b.offsetWidth && getComputedStyle(b).visibility==='visible');
                  return (buttons.length===4 || buttons.length===1) && buttons.every(b=>{
                    const box=b.getBoundingClientRect();
                    return box.left>=bounds.left-1 && box.right<=bounds.right+1 && Math.abs(box.top+box.height/2-bounds.top-bounds.height/2)<1;
                  });
                })()
                """);
            await point(statusDrop,true);
            await check("!!document.querySelector('.archiver-status-menu [data-status-option=update_action]')");
            await capture("status-menu");
            await point("[data-status-option=update_action]",true);
            await check("document.querySelectorAll('.archiver-source-row').length===0 && !!document.querySelector('[data-status-menu=more][data-selected=true]')");
            await capture("status-update");
            if(await read("document.querySelector('[data-source-statuses]').dataset.compact==='true'")=="true") {
                await point("[data-status-menu=all]",true);
                await point("[data-status-option=all]",true);
            } else await point("[data-source-status=all]",true);
            await check("document.querySelectorAll('.archiver-source-row').length===7");
            await check("""
                (() => {
                  const text = n => {const r=document.createRange();r.selectNodeContents(n);return r.getBoundingClientRect()};
                  const gap = group => {
                    const labels = Array.from(document.querySelectorAll(group+" button"),text);
                    return labels.slice(1).map((r,i)=>r.left-labels[i].right);
                  };
                  const bar=document.querySelector(".archiver-selected-actions");
                  const archive=gap(".archiver-selected-actions"), files=gap(".archiver-file-actions");
                  return Math.abs(files[0]-12)<1 && Math.abs(bar.getBoundingClientRect().right-bar.parentElement.getBoundingClientRect().right)<1
                    && archive.length===4 && archive.slice(0,3).every(px=>Math.abs(px-12)<1)
                    && Math.abs(archive[3]-20)<1;
                })()
                """);
            await point("[data-source-select-all]",true);
            await check("!!document.querySelector('[data-source-delete]:enabled')");
            await point("[data-source-directory]",true);
            await check("!!document.querySelector('.inbox-all input:checked')");
            const string work=".inbox-choice input[value='Inbox/Work'][data-scope=tree]";
            await point(work+" + span",true);
            await check("document.querySelectorAll('.inbox-choice input:checked').length===5");
            await point(".inbox-choice input[value='Inbox/Work/Notes'] + span",true);
            await check("!!document.querySelector(\".inbox-choice input[value='Inbox/Work']:indeterminate\")");
            await check("Array.from(document.querySelectorAll('.inbox-choice .trust-shield')).length>=7 && Array.from(document.querySelectorAll('.inbox-choice .trust-shield')).every(n=>n.querySelector('svg').getBoundingClientRect().width>12 && getComputedStyle(n,'::before').content==='none')");
            await capture("folder-mixed");
            await point(".archiver-inbox-filter .cloudig-button-filled",true);
            await check("document.querySelectorAll('.archiver-source-row').length===2 && document.querySelector('[data-source-delete]').disabled && document.querySelector('[data-trust-batch=source]').disabled");
            await point("[data-source-select-all]",true);
            await point("[data-trust-batch=source]",true);
            await point("dialog[data-trust-dialog=batch] .trust-selected summary",true);
            await check("document.querySelectorAll('.trust-selected-items p').length===2");
            await point("dialog[data-trust-dialog=batch] .trust-dismiss",true);
            await check("!!document.querySelector('[data-source-directory][data-filtered=true]') && document.querySelector('[data-source-status=all]').textContent.endsWith(' 2')");
            await capture("folder-selected");
            await point("[data-source-select-all]",true);
            await point("[data-archiver-parse-all]",true);
            await check("Array.from(document.querySelectorAll('.cloudig-parse-confirmation li strong'),n=>n.textContent).sort().join('|')==='Work/Cloudig/Tests/Report.json|Work/Meeting.json'");
            await capture("folder-plan");
            await point(".cloudig-parse-confirmation footer .cloudig-button-outline",true);
            await point("[data-source-directory]",true);
            await point(".inbox-all span",true);
            await point(".archiver-inbox-filter .cloudig-button-filled",true);
            await check("document.querySelectorAll('.archiver-source-row').length===7");
            return;
        }
        if(Review("trust-files")){
            var library=Path.GetFullPath(Path.Combine(Path.GetDirectoryName(audit.OutputFile)!,"Library"));
            if(_libraryRoot==null||!String.Equals(library,Path.GetFullPath(_libraryRoot),StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("Missing isolated test library");
            var folder=Path.Combine(library,"Inbox");
            var file=Directory.GetFiles(folder,"*.html").Single();
            await check("document.querySelectorAll('.archiver-source-row').length===2");
            for(int n=0;n<111;n++)File.Copy(file,Path.Combine(folder,$"source-{n}.html"));
            await point("[data-source-refresh]",true);
            await check("document.querySelectorAll('.archiver-source-row').length===113");
            await capture("refreshed");
            await point("[data-source-select-all]",true);
            await check("!!document.querySelector('[data-trust-batch=source]:enabled')");
            var timer=System.Diagnostics.Stopwatch.StartNew();
            await point("[data-trust-batch=source]",true);
            const string dlg="dialog[data-trust-dialog=batch]";
            await check($"!!document.querySelector('{dlg}:modal .trust-primary')");
            TraceVisualAudit("batch-open-ms "+timer.ElapsedMilliseconds);
            await capture("bulk");
            await point(dlg+" button[data-level=trusted]",true);
            timer.Restart();
            await point(dlg+" .trust-primary",true);
            await check("document.querySelectorAll('.archiver-source-row .trust-shield[data-level=trusted]').length===113");
            TraceVisualAudit("batch-save-ms "+timer.ElapsedMilliseconds);
            await capture("applied");
            return;
        }
        if(Review("trust-folders")) {
            await check("!!document.querySelector('.archiver-source-file .work-trust-badge')");
            await capture("trust-archiver");
            await point(".archiver-source-file .work-trust-badge",true);
            await check("!!document.querySelector('dialog[data-trust-dialog=file]:modal')");
            await check("!!document.querySelector('dialog[data-trust-dialog=file] button[data-level=trusted]:enabled')");
            await capture("trust-source");
            await point("dialog[data-trust-dialog=file] .trust-help",true);
            await check("document.querySelectorAll('dialog[data-trust-dialog=guide]:modal .trust-level-info').length===3");
            await check("Array.from(document.querySelectorAll('dialog[data-trust-dialog=guide] .trust-level-info p'),n=>n.textContent).join('|')===Array.from(document.querySelectorAll('dialog[data-trust-dialog=file] .trust-choices small'),n=>n.textContent).join('|')");
            await check("document.querySelectorAll('dialog[data-trust-dialog=guide] .trust-rules strong').length===3");
            await capture("file-help");
            await point("dialog[data-trust-dialog=guide] .trust-primary",true);
            await check("!!document.querySelector('dialog[data-trust-dialog=file]:modal button[data-level=standard][aria-pressed=true]')");
            await point("dialog[data-trust-dialog=file] .trust-dismiss",true);
            foreach (var level in new[]{"untrusted","standard"}){
                await point("[data-source-directory-manage]",true);
                await check("!!document.querySelector('dialog[data-trust-dialog=directory]:modal')");
                await point($"dialog[data-trust-dialog=directory] button[data-level={level}]",true);
                await point("dialog[data-trust-dialog=directory] .trust-primary",true);
                await check($"!document.querySelector('dialog[data-trust-dialog=directory]') && document.querySelectorAll('.archiver-source-row .work-trust-badge[data-level={level}]').length===2");
                if(level=="untrusted"){
                    await point(".archiver-source-file .work-trust-badge",true);
                    await check("!!document.querySelector('dialog[data-trust-dialog=file] .trust-isolation') && !!document.querySelector('dialog[data-trust-dialog=file] button[data-level=standard][aria-pressed=true]')");
                    await capture("file-isolated");
                    await point("dialog[data-trust-dialog=file] .trust-dismiss",true);
                }
            }
            foreach(var group in new[]{"source","archive"}){
                var trustButton=$"[data-trust-batch={group}]";
                var marker=$".archiver-{group}-row .archiver-row-marker";
                await check($"!!document.querySelector('{trustButton}:disabled:not([hidden])')");
                await point(marker,true);
                await check($"!!document.querySelector('{trustButton}:enabled')");
                await point(trustButton,true);
                await check("!!document.querySelector('dialog[data-trust-dialog=file]:modal')");
                await point("dialog[data-trust-dialog=file] .trust-dismiss",true);
                await point(marker,true);
                await point("[data-"+group+"-select-all]",true);
                await check($"!!document.querySelector('{trustButton}:enabled:not([hidden])')");
            }
            await capture("batch-controls");
            foreach(var group in new[]{"source","archive"}){
                const string scope="dialog[data-trust-dialog=batch]";
                await point("[data-trust-batch="+group+"]",true);
                await check($"!!document.querySelector('{scope} .trust-primary:disabled')");
                await point(scope+" .trust-selected summary",true);
                await check($"document.querySelectorAll('{scope} .trust-selected-items p').length===2");
                await point(scope+" button[data-level=trusted]",true);
                await check($"!!document.querySelector('{scope} .trust-warning:not([hidden])')");
                await capture("batch-trusted-"+group);
                await point(scope+" button[data-level=untrusted]",true);
                await check($"!document.querySelector('{scope} .trust-warning:not([hidden])')");
                await capture("batch-"+group);
                await point(scope+" .trust-primary",true);
                await check($"!document.querySelector('{scope}') && document.querySelectorAll('.archiver-{group}-row .work-trust-badge[data-level=untrusted]').length===2");
                if(group=="source")await check("document.querySelectorAll('.archiver-archive-row .work-trust-badge[data-level=standard]').length===2");
            }
            const string directory="dialog[data-trust-dialog=directory]";
            const string trusted="button[data-level=trusted]";
            await check("!document.querySelector('[data-archive-directory-new]')");
            await point("[data-source-directory-manage]",true);
            await check("!!document.querySelector('.trust-folder[data-folder=Inbox][aria-pressed=true]') && !document.querySelector('.trust-folder[data-folder=Conversations]')");
            await check("!!document.querySelector('dialog[data-trust-dialog=directory] button[data-level=trusted][hidden]:disabled')");
            await check("!document.querySelector('dialog[data-trust-dialog=directory] footer .trust-link, dialog[data-trust-dialog=directory] .trust-warning:not([hidden])')");
            await capture("trust-folder");
            await point(".trust-folder-actions button",true);
            await check("!!document.querySelector('dialog[data-trust-dialog=folder]:modal [data-new-directory-trust]')");
            await read("(()=>{const n=document.querySelector('dialog[data-trust-dialog=folder]');n.querySelector('input').value='My exports';const s=n.querySelector('select');s.value='trusted';s.dispatchEvent(new Event('change'))})()");
            await check("!!document.querySelector('dialog[data-trust-dialog=folder] .trust-warning:not([hidden])')");
            await capture("inbox-create");
            await point("dialog[data-trust-dialog=folder] .trust-primary",true);
            await check("document.querySelector('.trust-folder[aria-pressed=true]')?.dataset.folder==='Inbox/My exports' && !!document.querySelector('dialog[data-trust-dialog=directory] button[data-level=trusted][aria-pressed=true]')");
            await check("!!document.querySelector('dialog[data-trust-dialog=directory] .trust-warning:not([hidden])')");
            await capture("trust-inbox");
            await point(directory+" .trust-dismiss",true);
            await point("[data-archive-directory-manage]",true);
            await check("!!document.querySelector('.reader-directory-list-pane button')");
            await point(".reader-directory-list-pane button",true);
            await check("!!document.querySelector('.reader-directory-editor [data-new-directory-trust]') && document.querySelector('.reader-directory-editor select').value===''");
            await point(".reader-directory-save",true);
            await check("!!document.querySelector('.reader-directory-error:not([hidden])')");
            await read("(()=>{const n=document.querySelector('.reader-directory-editor');n.querySelector('input').value='Reading';n.querySelector('input').dispatchEvent(new Event('input',{bubbles:true}));const s=n.querySelector('select');s.value='trusted';s.dispatchEvent(new Event('change'))})()");
            await check("!!document.querySelector('.reader-directory-editor .trust-warning:not([hidden])')");
            await capture("trust-create");
            await point(".reader-directory-save",true);
            await check("!document.querySelector('.reader-directory-dialog')");
            await point("[data-archive-directory-manage]",true);
            await check("!!document.querySelector('.reader-directory-entry .directory-row-trust[data-level=trusted] .trust-shield')");
            await point(".directory-row-trust",true);
            await check("!!document.querySelector('dialog[data-single]:modal button[data-level=trusted][aria-pressed=true]') && !document.querySelector('dialog[data-single] .trust-tree')");
            await capture("trust-direct");
            await point(directory+" button[data-level=untrusted]",true);
            await point(directory+" .trust-primary",true);
            await check("!document.querySelector('dialog[data-single]') && !!document.querySelector('.directory-row-trust[data-level=untrusted] .trust-shield')");
            await point(".reader-directory-row",true);
            await capture("trust-management");
            await point(".reader-directory-intro .trust-link",true);
            await check("document.querySelector('dialog[data-trust-dialog=directory]:modal .trust-folder[aria-pressed=true]')?.dataset.folder==='Conversations/Reading' && !document.querySelector('.trust-folder[data-folder=Inbox]')");
            await check("!!document.querySelector('dialog[data-trust-dialog=directory] button[data-level=untrusted][aria-pressed=true]') && !document.querySelector('dialog[data-trust-dialog=directory] .trust-check input').checked");
            await capture("trust-confirmed");
            await point(directory+" .trust-help",true);
            await check("!!document.querySelector('dialog[data-trust-dialog=guide]:modal')");
            await point("dialog[data-trust-dialog=guide] .trust-dismiss",true);
            await point(directory+" .trust-check input",true);
            await check("!!document.querySelector('dialog[data-trust-dialog=directory] button[data-level=standard][aria-pressed=true]')");
            foreach(var dir in new[]{"Conversations","Archives"}){
                await point($".trust-folder[data-folder={dir}]",true);
                await check($"!!document.querySelector('{directory} {trusted}[hidden]:disabled')");
            }
            await point(directory+" .trust-dismiss",true);
            await point(".reader-directory-close",true);
            await check("!document.querySelector('.reader-directory-dialog, .work-trust-dialog')");
            return;
        }
        if(Review("trust-map")){
            const string load=".cloudig-map-online:not([hidden])";
            const string badge=".reader-conversation-tags .work-trust-badge";
            foreach(var level in new[]{"standard","untrusted","trusted"}){
                if(level!="standard"){
                    await point(badge,true);
                    await point("dialog[data-trust-dialog=file] button[data-level="+level+"]",true);
                    await point("dialog[data-trust-dialog=file] .trust-primary",true);
                    await check($"!document.querySelector('dialog[data-trust-dialog=file]') && document.querySelector('{badge}')?.dataset.level==='{level}'");
                }
                await Show(load,"map-"+level);
                await check($"document.querySelector('{load}').disabled==={(level=="untrusted"?"true":"false")}");
                if(level=="untrusted")await point(load,true);
                await check("!document.querySelector('.cloudig-map-window')");
            }
            return;
        }
        async Task RestrictedSource(string box) {
            await check($"!document.querySelector('{box} [data-work-run],{box} .work-trust-badge,iframe.cloudig-interactive-frame')");
            await point(box+" [data-work-restriction]",true);
            await check($"document.querySelector('{box} [data-work-restriction]')?.getAttribute('aria-expanded')==='true' && !!document.querySelector('{box} .cloudig-restriction-reason:not([hidden])') && !document.querySelector('iframe.cloudig-interactive-frame,dialog[data-trust-dialog=run]')");
            await capture("restriction-reason");
            await point(box+" [data-work-source]",true);
            await check($"document.querySelector('{box}')?.dataset.state==='source' && !document.querySelector('iframe.cloudig-interactive-frame,dialog[data-trust-dialog=run]')");
        }
        if(Review("folder-isolation")){
            const string box="[data-work-format=react] .cloudig-interactive-window";
            const string header=".reader-conversation-tags .work-trust-badge";
            const string file="dialog[data-trust-dialog=file]";
            await Show(box,"isolated-before");
            await check($"document.querySelector('{header}')?.dataset.level==='untrusted' && !document.querySelector('iframe.cloudig-interactive-frame')");
            await point(header,true);
            await check($"!!document.querySelector('{file} .trust-isolation')");
            await point(file+" button[data-level=trusted]",true);
            await point(file+" .trust-primary",true);
            await check($"!document.querySelector('{file}') && document.querySelector('{header}')?.dataset.level==='untrusted'");
            await Show(box,"isolated-after");
            await point(header,true);
            await check($"!!document.querySelector('{file} button[data-level=trusted][aria-pressed=true]') && !!document.querySelector('{file} .trust-isolation')");
            await capture("folder-overrides-trust");
            await point(file+" .trust-dismiss",true);
            await RestrictedSource(box);
            await capture("folder-source-only");
            return;
        }
        if(Review("trust") || Review("offline-libraries")){
            const string card="[data-work-format=react] .cloudig-interactive-window";
            const string header=".reader-conversation-tags .work-trust-badge";
            const string file="dialog[data-trust-dialog=file]";
            await Show(card,"before-run");
            const string modal="dialog.cloudig-interactive-window:modal";
            const string cleanBody="!document.querySelector('.reader-conversation-scroll .work-trust-badge,.cloudig-trust-caption,.cloudig-trust-card')";
            await check($"document.querySelector('{card}')?.dataset.state==='paused' && !document.querySelector('iframe.cloudig-interactive-frame') && {cleanBody} && !!document.querySelector('{header}')");
            if(Review("offline-libraries")){
                await point(card+" .cloudig-interactive-enlarge",true);
                await check($"document.querySelectorAll('{modal} > header .work-trust-badge').length===1");
                await capture("enlarged-badge");
                await point(modal+" .cloudig-interactive-close",true);
                await check(cleanBody);
                await Show(".cloudig-work-open","window-entry");
                await point(".cloudig-work-open",true);
                await check("!!document.querySelector('dialog[data-trust-dialog=run]:modal')");
                await point("dialog[data-trust-dialog=run] .trust-dismiss",true);
                await check($"document.querySelectorAll('{modal} > header .work-trust-badge').length===1 && !document.querySelector('iframe.cloudig-interactive-frame')");
                await capture("standalone-badge");
                await point(modal+" .cloudig-interactive-close",true);
                await check(cleanBody);
                await Show(card,"inline-return");
            }
            await point(card+" [data-work-run]",true);
            await check("!!document.querySelector('dialog[data-trust-dialog=run]:modal')");
            await point("dialog[data-trust-dialog=run] .trust-dismiss",true);
            await check("!document.querySelector('iframe.cloudig-interactive-frame')");
            foreach(var level in new[]{"untrusted","trusted","untrusted"}){
                await point(header,true);
                await check($"!!document.querySelector('{file}:modal')");
                await point(file+" button[data-level="+level+"]",true);
                await check($"!!document.querySelector('{file} .trust-warning:not([hidden])')==={(level=="trusted"?"true":"false")}");
                await capture("trust-"+level);
                await point(file+" .trust-primary",true);
                await check($"!document.querySelector('{file}') && document.querySelector('{header}')?.dataset.level==='{level}'");
                await Show(card,level+"-mount");
                if (level=="trusted"){
                    // The level change itself authorizes the visible Box. No Run or approval click.
                    await check($"document.querySelector('{card}')?.dataset.state==='ready' && !document.querySelector('dialog[data-trust-dialog=run],{card} [data-work-run]')");
                    await Task.Delay(2200);
                    await capture("trusted-ready");
                    if(Review("offline-libraries")){
                        var proved=false;
                        for(var attempt=0;attempt<60 && !proved;attempt++){
                            foreach(var frame in _savedWorkAuditFrames.ToArray()){
                                if(_destroyedSavedWorkAuditFrames.Contains(frame))continue;
                                if(await frame.ExecuteScriptAsync("document.querySelector('output[data-library-result=passed]')?.textContent==='7 / 7 offline'")=="true"){proved=true;break;}
                            }
                            if(!proved)await Task.Delay(100);
                        }
                        if(!proved){await capture("runtime-error");throw new InvalidDataException("The offline library probe did not produce all seven results.");}
                        await capture("runtime-pass");
                        await Show(".cloudig-work-open","trusted-window-entry");
                        await point(".cloudig-work-open",true);
                        await check($"document.querySelector('{modal}')?.dataset.state==='ready' && !document.querySelector('dialog[data-trust-dialog=run],{modal} [data-work-run]')");
                        await capture("trusted-window-ready");
                        await point(modal+" .cloudig-interactive-close",true);
                        await check($"!document.querySelector('{modal}')");
                    }
                } else {
                    await check($"document.querySelector('{card}')?.dataset.state==='paused' && !document.querySelector('iframe.cloudig-interactive-frame')");
                    await RestrictedSource(card);
                    await capture("untrusted-source");
                }
            }
            return;
        }
        if (Review("optional") || Review("preview-components")) {
            // Verify a missing component without contacting a public server.
            if (Review("optional") && !audit.Query.Split('&').Contains("work-offline=1")) throw new InvalidDataException("Use the offline component service");
            await check("document.querySelectorAll('.cloudig-work-open').length>=9");
            await read("document.querySelectorAll('.cloudig-work-open')[8].dataset.sample='optional'");
            await point("[data-sample=optional]", true);
            await ApproveWork(true);
            const string pending = "dialog[data-state=optional]";
            await check($"!!document.querySelector('{pending} .cloudig-component-name')");
            await capture("optional-offer");
            await point(pending+" .cloudig-library-link",true);
            await check("!!document.querySelector('dialog.lib-manager:modal .lib-row')");
            await check("document.querySelector('.lib-row[aria-pressed=true]')?.dataset.row==='tfjs-4.22.0'");
            await capture("libraries-from-work");
            await point("dialog.lib-manager .lib-close",true);
            if(Review("preview-components")){
                await point(pending+" [data-delivery=session]",true);
                for(var i=0;i<300;i++){
                    if(await read("!!document.querySelector('dialog[data-state=ready]:modal')")=="true")break;
                    if(await read("!!document.querySelector('dialog[data-state=optional] [data-delivery=session]')")=="true" && i>2)break;
                    await Task.Delay(400);
                }
                await check("!!document.querySelector('dialog[data-state=ready]:modal [data-save-components]')");
                await capture("previewed");
                return;
            }
            await point(pending+" .cloudig-interactive-close",true);
            await check("!document.querySelector('dialog:modal')");
            await point("[data-sample=optional]",true);
            await check($"!!document.querySelector('{pending} .cloudig-component-name')");
            await point(pending+" .cloudig-interactive-status button",true);
            await check($"document.querySelector('{pending} .cloudig-interactive-status')?.textContent.includes('503')");
            await capture("optional-retry");
            return;
        }
        if (Review("canvas")) {
            foreach (var format in new[] { "react", "document", "html", "slides" }) {
                var host = $"[data-work-format={format}]";
                var view = host + " .cloudig-interactive-window";
                await Show(view, format+"-mount");
                if(format=="document"&&await read($"!!document.querySelector('{view} .cloudig-paper')")=="true"){
                    await check($"!document.querySelector('{view} iframe')");
                    await Show(view,"document-inline");
                    continue;
                }
                await check($"document.querySelector('{view}')?.dataset.state==='paused' && !document.querySelector('{view} iframe')");
                await point(view+" [data-work-run]",true);
                if(format=="react")await ApproveWork(true);
                await check($"document.querySelector('{view}')?.dataset.state==='ready'");
                await Task.Delay(format=="react" ? 1600 : 450);
                await check($"!document.querySelector('{view}').dataset.runtimeDiagnostic");
                await Show(view,format+"-inline");
                if (format!="react") continue;
                await read($"document.querySelector('{view} iframe').dataset.audit='live'");
                await point(view+" .cloudig-interactive-enlarge",true);
                await check($"!!document.querySelector('{view}:modal iframe[data-audit=live]')");
                await Task.Delay(450);
                await capture("canvas-large");
                await point(view+" .cloudig-interactive-close",true);
                await check($"!!document.querySelector('{view}.cloudig-interactive-box iframe[data-audit=live]')");
                await capture("canvas-return");
            }
            return;
        }
        if (Review("tool-images")) {
            const string target=".cloudig-message:has(.cloudig-tool-image)";
            await Show(target,"tool-order");
            await check("document.querySelectorAll('.cloudig-tool-image').length===3");
            await read("document.querySelectorAll('.cloudig-tool-image').forEach((n,i)=>n.dataset.readOrder=i)");
            for(var index=0;index<3;index++){
                var section=$".cloudig-tool-image[data-read-order='{index}']";
                var group=$".cloudig-process-group:has({section})";
                if(await read($"document.querySelector(\"{group}\")?.open===false")=="true")await point(group+" > summary",true);
                await check($"!!document.querySelector(\"{section} img\")?.naturalWidth");
                await Show(section+" img","tool-image-"+index);
            }
            await check("document.querySelectorAll('.cloudig-tool-image img').length===3");
            return;
        }
        if(Review("photo-strips") || Review("photo-places") || Review("profile-photo")){
            async Task Enlarge(string selector, bool multiple){
                await point(selector,true);
                await check("!!document.querySelector('.cloudig-gallery-browser[open] .cloudig-gallery-frame img')?.naturalWidth");
                await point(".cloudig-gallery-browser[open] .cloudig-gallery-zoom",true);
                await check("""
                    (()=>{const f=document.querySelector('.cloudig-gallery-frame[data-zoom]'),i=f?.querySelector('img');
                      if(!i?.naturalWidth||f.scrollWidth<=f.clientWidth)return false;
                      const b=i.getBoundingClientRect(),r=f.getBoundingClientRect();
                      return b.left+f.scrollLeft>=r.left-1&&b.top+f.scrollTop>=r.top-1&&
                        b.right+f.scrollLeft<=r.left+f.scrollWidth+1&&b.bottom+f.scrollTop<=r.top+f.scrollHeight+1;})()
                    """);
                await capture("zoom");
                if(Review("profile-photo")){
                    const string facts="""
                      (()=>{const n=document.querySelector('dialog[open] .cloudig-gallery-frame'),r=n.getBoundingClientRect();
                        return {x:r.left+n.clientWidth*n.clientWidth/n.scrollWidth/2,y:r.bottom-4,
                          both:n.scrollHeight>n.clientHeight+1,v:r.top+n.clientHeight*n.clientHeight/n.scrollHeight/2,right:r.right-4}})()
                      """;
                    async Task Mouse(string type,double x,double y,bool down=false){
                        await WebView.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",
                          JsonSerializer.Serialize(new{type,x,y,button=down||type=="mouseReleased"?"left":"none",buttons=down?1:0,clickCount=type=="mouseMoved"?0:1}));
                        await Task.Delay(80);
                    }
                    await Mouse("mouseMoved",4,4);
                    await check("""
                      (()=>{const n=document.querySelector('dialog[open] .cloudig-gallery-frame');
                      return n.hasAttribute("data-scroll-region") && getComputedStyle(n,"::-webkit-scrollbar").width==="8px"
                        && getComputedStyle(n).getPropertyValue("--cloudig-scroll-thumb").trim()==="transparent"})()
                      """);
                    using var pos=JsonDocument.Parse(await read(facts));
                    double coord(string key)=>pos.RootElement.GetProperty(key).GetDouble();
                    async Task Drag(double x,double y,bool vertical){
                        await Mouse("mouseMoved",x,y);
                        await check("document.querySelector('dialog[open] .cloudig-gallery-frame').classList.contains('cloudig-scroll-operating')");
                        await Mouse("mousePressed",x,y,true);
                        var dx=vertical?0:64;var dy=vertical?48:0;
                        await Mouse("mouseMoved",x+dx,y+dy,true);
                        await Mouse("mouseReleased",x+dx,y+dy);
                        await check("document.querySelector('dialog[open] .cloudig-gallery-frame')."+(vertical?"scrollTop":"scrollLeft")+">1");
                    }
                    await Drag(coord("x"),coord("y"),false);
                    if(pos.RootElement.GetProperty("both").GetBoolean())await Drag(coord("right"),coord("v"),true);
                    await capture("drag");
                }

                await point(".cloudig-gallery-browser[open] .cloudig-gallery-zoom",true);
                if(multiple){
                    await point(".cloudig-gallery-browser[open] .cloudig-gallery-arrow:last-child",true);
                    await check("document.querySelector('.cloudig-gallery-browser[open] .cloudig-gallery-count').textContent.startsWith('2 /')");
                }
                await capture("full");
                await point(".cloudig-gallery-browser[open] .cloudig-gallery-header .cloudig-box-button",true);
                await check("!document.querySelector('.cloudig-gallery-browser[open]')");
            }
            if(Review("profile-photo")){
                const string open=".cloudig-agent-card:has(.agent-frames) .agent-card-open";
                await Show(open,"profile");
                await point(open,true);
                await check("!!document.querySelector('.cloudig-agent-sheet[open] .agent-frame-open')");
                await read("document.querySelector('.cloudig-agent-sheet[open] .agent-frame-open').scrollIntoView({block:'center'})");
                await check("""
                    (()=>{const img=document.querySelector('.agent-sheet-body .agent-frames .cloudig-gallery-stage img');
                      if(!img?.naturalWidth || getComputedStyle(img).objectFit!=='contain')return false;
                      const b=img.getBoundingClientRect(),p=img.closest('.cloudig-gallery-stage').getBoundingClientRect();
                      return b.width>80 && b.height>100 && b.top>=p.top-1 && b.bottom<=p.bottom+1;})()
                    """);
                await capture("atlas");
                await Enlarge(".agent-sheet-body .agent-frame-open",false);
                await check("!!document.querySelector('.cloudig-agent-sheet[open]')");
                await point(".cloudig-agent-sheet[open] header button",true);
            }else{
                var places=Review("photo-places");
                var areas=places? new[]{"places"} : new[]{"photo-strip","recipe","featured","carousel"};
                foreach(var name in areas){
                    var root=name=="photo-strip"?".cloudig-photo-strip":".cloudig-box-"+name;
                    var target=root+" .cloudig-gallery-stage";
                    await Show(target,name);
                    await check("(()=>{const g=document.querySelector('"+target+"');return g.clientHeight>80&&g.scrollWidth<=g.clientWidth+2&&g.querySelectorAll('img').length>=3&&[...g.querySelectorAll('img')].every(i=>i.naturalWidth&&i.clientHeight>36&&i.clientWidth>40)})()");
                    await capture(name+"-loaded");
                    if(name=="featured"||places)await Enlarge(target+" .cloudig-gallery-tile",true);
                    var marked=await read("(()=>{const list=document.querySelectorAll('"+target+"');if(list.length<2)return false;list[list.length-1].dataset.auditAlbum='last';return true;})()");
                    if(marked=="true"){
                        await Show(target+"[data-audit-album=last]",name+"-last");
                        await check("[...document.querySelectorAll('"+target+"[data-audit-album=last] img')].every(n=>n.naturalWidth>0)");
                    }
                    if(name=="carousel"){
                        const string next=".cloudig-box-carousel:has(.cloudig-gallery-stage) .cloudig-box-pager button:last-child";
                        if(await read("!!document.querySelector('"+next+"')")== "true"){
                            await point(next,true);
                            await Show(".cloudig-box-carousel:has(.cloudig-gallery-stage) .cloudig-gallery-stage","more-products");
                        }
                    }
                }
            }
            return;
        }
        if(Review("answer-records")){
            const string question=".cloudig-message-envelope .vibe-answers .cloudig-question";
            await Show(question,"reply");
            await check("""
              (()=>{
                const users=[...document.querySelectorAll(".cloudig-message-envelope .cloudig-message-user")],
                      normal=document.querySelector(".cloudig-message-list > .cloudig-message-user");
                const name=n=>n.querySelector('.cloudig-message-name')?.textContent;
                const bubble=n=>getComputedStyle(n.querySelector('.cloudig-message-content')).backgroundColor;
                return users.length===5 && normal && users.every(u=>name(u)===name(normal) && bubble(u)===bubble(normal)
                    && u.querySelector('.cloudig-avatar') && !u.querySelector('time,.cloudig-model-tag')
                    && !!u.previousElementSibling?.querySelector('.vibe-answers') && !u.closest('.cloudig-message-assistant'))
                    && !document.querySelector('.vibe-reply,.vibe-response');
              })()
              """);
            await point(question+" summary",true);
            await check("!!document.querySelector('.vibe-answers details[open] .cloudig-choice-line')");
            await capture("options");return;
        }
        if (Review("external-links-untrusted") || Review("external-links-standard") || Review("external-links-trusted"))
        {
            await Show(".cloudig-figure-rail[data-kind=linked]", "link");
            await VerifyLinkClicksAsync(read, point, Review("external-links-untrusted"));
            return;
        }
        if(Review("figure-galleries")){
            const string photos=".cloudig-figure-rail[data-kind=photos]";
            await Show(photos,"photos");
            await check("""
              (()=>{const g=document.querySelectorAll('.cloudig-figure-rail[data-kind=photos]'),v=document.querySelector('.cloudig-figure-rail[data-kind=linked]');
                if(g.length<2||!v)return false;
                const imgs=[...g[0].querySelectorAll('img')], t=g[0].querySelector('.cloudig-figure-track');
                return imgs.length===4 && imgs.every(i=>i.naturalWidth && i.height===imgs[0].height)
                  && t.scrollWidth>t.clientWidth && g[1].querySelectorAll('figure').length===2
                  && v.querySelectorAll('figure a[href]').length===2;})()
              """);
            await point(photos+" .cloudig-figure-open",false);
            await capture("rail");
            await point(photos+" .cloudig-rail-next",true);
            await check("document.querySelector('.cloudig-figure-track').scrollLeft>20");
            await capture("rail-next");
            await point(photos+" .cloudig-rail-back",true);
            await check("document.querySelector('.cloudig-figure-track').scrollLeft<2");
            await point(photos+" .cloudig-figure-open",true);
            await check("!!document.querySelector('dialog[open] .cloudig-gallery-caption a[href]')");
            await point("dialog[open] .cloudig-gallery-arrow:last-child",true);
            await check("document.querySelector('dialog[open] .cloudig-gallery-count').textContent.startsWith('2 /')");
            await capture("rail-viewer");
            await point("dialog[open] .cloudig-gallery-header button",true);
            await Show(".cloudig-figure-rail[data-kind=linked]","linked");
            return;
        }
        if(Review("agent-question")){
            const string q=".cloudig-journal-card[data-kind=choices] .cloudig-question";
            await Show(q,"compact");
            await check("!document.querySelector('.cloudig-journal-card[data-kind=choices] details').open");
            await point(q+" summary",true);
            await check("!!document.querySelector('.cloudig-question[open] .cloudig-choice-line')");
            await Show(q,"options");
            await point(q+" summary",true);
            const string work=".cloudig-child-message .cloudig-window-entry:has(.cloudig-work-title)";
            await Show(work,"delivered-work");
            await point(work+" .cloudig-work-open",true);
            await ApproveWork();
            const string dialog="dialog.cloudig-interactive-window:modal";
            await check($"!!document.querySelector('{dialog}[data-state=ready] iframe.cloudig-interactive-frame')");
            await Task.Delay(300);
            await capture("delivered-open");
            await point(dialog+" .cloudig-interactive-close",true);
            await check($"!document.querySelector('{dialog}')");
            return;
        }
        if(Review("discussion-line")){
            await Show(".cloudig-duet .cloudig-message-user.cloudig-child-message","child");
            await check("[...document.querySelectorAll('.cloudig-duet .cloudig-message-user.cloudig-child-message>.cloudig-message-content')].every(e=>getComputedStyle(e).borderRightWidth==='0px')");
            return;
        }
        if(Review("placed-file")){
            await Show(".cloudig-attachment-name[title$='.pdf' i]","link");
            await check("""
              (()=>{const n=document.querySelector('.cloudig-attachment-name[title$=".pdf" i]'),m=n.closest('.cloudig-message-content');
                const rich=[...m.querySelectorAll('.cloudig-rich')];
                return rich.some(p=>p.compareDocumentPosition(n)&4)&&rich.some(p=>n.compareDocumentPosition(p)&4)})()
              """);
            await Show(".cloudig-attachment-name[title$='.jpg' i]","delivery");
            await check("""
              (()=>{const n=document.querySelector('.cloudig-attachment-name[title$=".jpg" i]'),m=n.closest('.cloudig-message-content');
                const h=[...m.querySelectorAll('h2')].find(t=>t.textContent.includes("K01-C")),img=m.querySelector('.cloudig-image');
                return h && img && (img.compareDocumentPosition(h)&4) && (h.compareDocumentPosition(n)&4)
                  && ![...m.querySelectorAll('.cloudig-rich')].some(p=>n.compareDocumentPosition(p)&4)})()
              """);
            await Show(".cloudig-delivery-jump","inventory");
            await check("""
              (()=>{const links=[...document.querySelectorAll('.cloudig-delivery-jump')];
                if(links.length!==4)return false;
                const names=[...links[0].closest('.cloudig-message-content').querySelectorAll(':scope > :is(.cloudig-attachment,.cloudig-file-details) .cloudig-attachment-name')];
                return names.length===4 && names.every((n,i)=>n.title===links[i].textContent)})()
              """);
            await read("document.querySelectorAll('.cloudig-delivery-jump').forEach((n,i)=>n.dataset.entry=i)");
            for(var i=0;i<4;i++){
                var target=".cloudig-delivery-jump[data-entry='"+i+"']";
                await point(target,true);
                await check("document.activeElement?.querySelector('.cloudig-attachment-name')?.title===document.querySelectorAll('.cloudig-delivery-jump')["+i+"].textContent");
                await capture("jump-"+i);
            }return;
        }
        if(Review("agent-card")){
            const string open=".cloudig-agent-card .agent-card-open";
            await Show(open,"agent");
            await point(open,true);
            await check("!!document.querySelector('.cloudig-agent-sheet[open] .agent-sheet-body pre') && document.querySelector('.cloudig-agent-sheet[open]').scrollWidth<=document.querySelector('.cloudig-agent-sheet[open]').clientWidth+1");
            await capture("agent-sheet");
            await point(".cloudig-agent-sheet[open] header button",true);
            await check("!document.querySelector('.cloudig-agent-sheet[open]')");
            return;
        }
        if (Review("place-gallery")) {
            const string panel=".cloudig-box-map:has(.cloudig-gallery-tile):has(.cloudig-local-map-open)";
            await Show(panel,"places");
            if(await read("!!document.querySelector('.cloudig-place-tabs button:nth-child(2)')")=="true"){
                await point(".cloudig-place-tabs button:nth-child(2)",true);
                await check("document.querySelector('.cloudig-place-tabs button:nth-child(2)').getAttribute('aria-pressed')==='true'");
                await capture("place-selected");
                await point(".cloudig-place-tabs button:first-child",true);
            }
            await point(panel+" .cloudig-local-map-open",true);
            await check("!!document.querySelector('.cloudig-local-map[open] .cloudig-place-pin')");
            await capture("offline-map");
            await point(".cloudig-local-map[open] > button",true);
            await check("!document.querySelector('.cloudig-local-map[open]')");
            await point(panel+" .cloudig-gallery-tile",true);
            await check("!!document.querySelector('.cloudig-gallery-browser[open] img')?.naturalWidth");
            var before=await read("document.querySelector('.cloudig-gallery-browser[open] .cloudig-gallery-count').textContent");
            await point(".cloudig-gallery-browser[open] .cloudig-gallery-arrow:last-child",true);
            await check("document.querySelector('.cloudig-gallery-browser[open] .cloudig-gallery-count').textContent!=="+before);
            await capture("photo");
            await point(".cloudig-gallery-browser[open] .cloudig-gallery-header button",true);
            await check("!document.querySelector('.cloudig-gallery-browser[open]')");
            return;
        }
        if (Review("vibe-draft")) {
            // The saved collaboration draft follows the completed question form.
            const string host=".cloudig-window-entry[data-work-format=document]";
            await Show(".vibe-panel:has(.vibe-choice)", "answers");
            await check("""
                (()=>{
                  const form=document.querySelector('.vibe-panel:has(.vibe-choice)');
                  const draft=[...document.querySelectorAll('.cloudig-window-entry[data-work-format=document]')].find(n=>form.compareDocumentPosition(n)&4);
                  if(!draft)return false;
                  draft.dataset.auditDraft='true';
                  return true;
                })()
                """);
            var view=host+"[data-audit-draft] .cloudig-interactive-window";
            await Show(view,"draft");
            await check($"!!document.querySelector('{view}[data-state=ready] .cloudig-paper')&&!document.querySelector('{view} iframe')");
            await Show(view,"draft-preview");
            await point(view+" .cloudig-paper-toggle",true);
            await check($"!!document.querySelector('{view} .cloudig-paper-clip.is-full')");
            await Show(view,"draft-expanded");
            await check($"(()=>{{const n=document.querySelector('{view} .cloudig-interactive-body');return n.clientHeight>440&&n.scrollHeight<=n.clientHeight+1}})()");
            await point(view+" .cloudig-interactive-enlarge",true);
            await check($"!!document.querySelector('{view}:modal .cloudig-paper')");
            await capture("draft-full");
            await point(view+" .cloudig-interactive-close",true);
            return;
        }
        if (Review("vibe-data")) {
            await Show(".vibe-schedule:has(.vibe-inner)","schedule");
            await check("document.querySelectorAll('.vibe-schedule').length===1&&[...document.querySelectorAll('.vibe-schedule')].every(n=>n.clientWidth>150&&n.scrollWidth<=n.clientWidth+1)");
            await Show(".vibe-panel:has(.vibe-choice)","question");
            await point(".vibe-choice summary",true);
            await check("!!document.querySelector('.vibe-choice details[open]')");
            await Show(".vibe-panel:has(.vibe-ring)","donut");
            await Show(".vibe-panel:has(.cloudig-box-chart):not(:has(.vibe-stock-options))","trend");
            TraceVisualAudit("OpenUI vertical overflow "+await read("""
                [...document.querySelectorAll('.vibe-panel, .vibe-panel *')].filter(n=>n.clientHeight&&n.scrollHeight>n.clientHeight+2&&['auto','scroll'].includes(getComputedStyle(n).overflowY)).map(n=>[n.className,n.scrollHeight,n.clientHeight]).slice(0,18)
                """));
            const string stock=".vibe-panel:has(.vibe-stock-options)";
            await Show(stock,"stock");
            await point(".vibe-stock-options .cloudig-box-tabs:last-child button:last-child",true);
            await check("!!document.querySelector('.vibe-stock-options .cloudig-box-tabs:last-child button:last-child[aria-pressed=true]')");
            await capture("stock-percent");
            return;
        }
        if (Review("zai-diagrams")) {
            const string images=".cloudig-diagram-display img";
            await Show(images,"diagram");
            await check("[...document.querySelectorAll('.cloudig-diagram-display img')].filter(i=>i.complete&&i.naturalWidth&&i.naturalHeight).length>=5");
            await point(".cloudig-diagram [data-diagram-view=source]",true);
            await check("!!document.querySelector('.cloudig-diagram [data-diagram-view=source][aria-pressed=true]')");
            await capture("diagram-source");
            return;
        }
        if (Review("vibe")) {
            await Show(".vibe-panel:has(.vibe-choice)", "callback");
            await point(".vibe-choice summary",true);
            await check("!!document.querySelector('.vibe-choice details[open]')");
            await Show(".vibe-panel:has(.vibe-check)", "checklist");
            var before=await read("document.querySelector('.vibe-check input').checked");
            await point(".vibe-check input",true);
            await check($"document.querySelector('.vibe-check input').checked!=={before}");
            await Show(".vibe-panel:has(.vibe-weather)", "weather");
            await point(".vibe-panel:has(.vibe-weather) button:nth-child(2)",true);
            await check("document.querySelector('.vibe-panel:has(.vibe-weather) button:nth-child(2)').getAttribute('aria-pressed')==='true'");
            const string calc=".vibe-panel:has(.vibe-stat):has(input[type=range])";
            await Show(calc,"calculator");
            var numbers="Array.from(document.querySelectorAll('.vibe-panel:has(.vibe-stat):has(input[type=range]) .vibe-number'),n=>n.textContent)";
            var old=await read(numbers);
            await point(calc+" .cloudig-box-tabs button:nth-child(2)",true);
            await check("JSON.stringify("+numbers+")!==JSON.stringify("+old+")");
            await Show(".vibe-panel:has(.vibe-ring):has(input[type=range])","budget");
            var changed=await read(numbers);
            await point(".vibe-panel:has(.vibe-ring) input[type=range]",true);
            await check("JSON.stringify("+numbers+")===JSON.stringify("+changed+")");
            await capture("budget-changed");return;
        }
        if (Review("vibe-code")){
            await Show(".vibe-panel:has(.vibe-reply)","history");
            await point(".vibe-choice summary",true);
            await check("!!document.querySelector('.vibe-choice details[open]')");
            await Show(".cloudig-message-list .cloudig-attachment","read-file");
            await AuditProcesses();return;
        }
        if (Review("muse-project")){
            await Show(".cloudig-project-files","files");
            await point(".cloudig-project-files > summary",true);
            await check("!!document.querySelector('.cloudig-project-files[open] .cloudig-resource-save')");
            await Show(".cloudig-project-file","directory");return;
        }
        if (Review("visualize")){
            // Inline works mount only on intersection. Bring the target into
            // view before waiting for its own frame to report ready.
            await Show("[data-visualize=inline]","inline-start");
            await point("[data-visualize=inline] [data-work-run]",true);
            await ApproveWork(true);
            await Show("[data-visualize=inline]:has([data-state=ready])","inline");
            await Show("[data-visualize=wide]","wide-start");
            await point("[data-visualize=wide] [data-work-run]",true);
            await Show("[data-visualize=wide]:has([data-state=ready])","wide");
            await Show(".cloudig-archive-chart","chart");
            await point(".cloudig-archive-chart .cloudig-box-tabs button:last-child",true);
            await check("!!document.querySelector('.cloudig-archive-chart table')");
            await capture("data");
            await Show(".cloudig-space-page","page");
            await point(".cloudig-space-page > summary",true);
            await Show(".cloudig-space-page [data-visualize]","inside-start");
            await point(".cloudig-space-page [data-visualize] [data-work-run]",true);
            await Show(".cloudig-space-page [data-visualize]:has([data-state=ready])","inside");
            return;
        }
        if (Review("agent-text")) {
            await Show(".cloudig-message-list > :is(.cloudig-message,.cloudig-message-envelope) .cloudig-message-content","text");
            await point(".cloudig-message-list > :is(.cloudig-message,.cloudig-message-envelope) .cloudig-message-content",false);
            await AuditProcesses();
            const string fold=".cloudig-process-axis-row > details:not([open]) > summary";
            if(await read("!!document.querySelector('.cloudig-process-axis-row > details:not([open])')")=="true"){
                await point(fold,true);
                await check("!!document.querySelector('.cloudig-process-axis-row > details[open]')");
                await capture("process");
            }
            return;
        }
        if (Review("site-icons")) {
            const string citation=".cloudig-dil-citations a .cloudig-dil-site-icon";
            const string standalone=".cloudig-dil-site-icon:not(.cloudig-dil-citations *)";
            foreach (var (selector,label) in new[] {(citation,"citation"),(standalone,"standalone")}) {
                await Show(selector,label);
                await check("(()=>{const i=document.querySelector('"+selector+" img'),r=i?.getBoundingClientRect();return i?.naturalWidth>0&&r.width>=8&&r.width<=32&&Math.abs(r.width-r.height)<1&&(['blob:','data:'].includes(new URL(i.src).protocol)||new URL(i.src).origin==='https://cloudig-runtime.local')})()");
                await point(selector,false);
                await capture("painted-"+label);
            }
            return;
        }
        if (Review("quote") || Review("reply")) {
            const string quote=".cloudig-message-link:enabled:has(.cloudig-message-excerpt)";
            const string reply=quote+"[data-relation=reply_to]";
            var target=Review("reply") ? reply : quote;
            await Show(target,"quote");
            await check("!document.querySelector('.cloudig-message-content:has(.cloudig-message-excerpt) a.cg-quote')");
            await point(target,true);
            await check("!!document.querySelector('[data-search-focus=true]')");
            await capture("quoted-message");
            return;
        }
        if (Review("muse-files")) {
            await Show(".cloudig-message-list .cloudig-muse-speech","text");
            await point(".cloudig-message-list .cloudig-muse-speech",false);
            await Show(".cloudig-message-list :is(.cloudig-file,.cloudig-attachment,.cloudig-interactive-box,.cloudig-window-entry)","files");
            await Show(".cloudig-attachment:has(.cloudig-muse-icon)","source-icon");
            await check("document.querySelector('.cloudig-attachment .cloudig-muse-icon img')?.naturalWidth>0");
            await check("!!document.querySelector('.cloudig-attachment:has(.cloudig-muse-icon) .cloudig-resource-save')");
            await AuditProcesses();
            return;
        }
        if (Review("duet-recommendations")) {
            await Show(".cloudig-duet-example","examples");
            await check("!!document.querySelector('.cloudig-duet-example .cloudig-journal-row')");
            await Show(".cloudig-plugin-quantity","plugin");
            await check("!!document.querySelector('.reader-conversation-tags .work-trust-badge') && !document.querySelector('.reader-conversation-scroll .work-trust-badge,.cloudig-trust-caption,.cloudig-trust-card')");
            await check("!!document.querySelector('.cloudig-journal-card[data-kind=plugin_suggestion] img') && !!document.querySelector('.cloudig-plugin-quantity')?.textContent.trim()");
            return;
        }
        if (Review("duet-rules")) {
            await Show(".cloudig-journal-card[data-kind=standing_rule]","standing-rules");
            await check("!!document.querySelector('.cloudig-journal-card[data-kind=standing_rule] p')?.textContent.trim()");
            return;
        }
        if (Review("duet-prose")) {
            const string connector=".cloudig-journal-card[data-kind=connector_suggestion]";
            await Show(connector,"apps");
            await check("(()=>{const n=document.querySelector('.cloudig-journal-card[data-kind=connector_suggestion]');const p=n.parentElement;return Math.abs(n.getBoundingClientRect().left-p.getBoundingClientRect().left-p.clientLeft-parseFloat(getComputedStyle(p).paddingLeft))<2})()");
            await point(connector+" details > summary",true);
            await check("!!document.querySelector('.cloudig-journal-card[data-kind=connector_suggestion] details[open]')");
            await capture("app-details");
            await point(connector+" details > summary",true);
            await Show(".cloudig-duet-part:has(progress)","fields");
            await Show(".cloudig-interactive-box","bars");
            await Task.Delay(800);await capture("painted-bars");
            await Show(".cloudig-process-group-axis-avatar .cloudig-tool-avatar","tools");
            await AuditProcesses();
            await Show(".cloudig-message:has(.footnotes) .cloudig-task-item","rich-list");
            await Show(".cloudig-message:has(.footnotes) .katex-display","equations");
            await Show(".cloudig-message:has(.footnotes) .cloudig-diagram","diagram");
            await Task.Delay(500); await capture("painted-diagram");
            await Show(".cloudig-rich:has(.footnotes)","prose");
            await check("!!document.querySelector('.cloudig-rich:has(.footnotes) sup:not(.footnote-ref)')&&!!document.querySelector('.cloudig-rich:has(.footnotes) sub')");
            await point(".cloudig-rich:has(.footnotes) details > summary",true);
            await check("!!document.querySelector('.cloudig-rich:has(.footnotes) details[open]')");
            await capture("expanded");
            await point(".footnote-ref a",true);
            await check("document.activeElement.classList.contains('footnote-item')");
            await point(".footnote-item a.footnote-backref",true);
            await check("!!document.activeElement.closest('.footnote-ref')");
            await Show(".cloudig-message:has(.footnotes) ~ .cloudig-message .cloudig-interactive-box","flow");
            await Task.Delay(900);await capture("painted-flow");
            await AuditProcesses();
            return;
        }
        if(Review("work")||Review("chat")) {
            await Show(Review("work")?".cloudig-attachment":".cloudig-message", "reference");
            await point(Review("work")?".cloudig-attachment":".cloudig-message",false);
            return;
        }
        if(Review("pronunciation")){
            await Show(".cloudig-language-card:has(audio)","pronunciation");
            await check("[...document.querySelectorAll('.cloudig-language-card audio')].some(e=>e.readyState>0)");
            await Show(".cloudig-language-card:has(audio)","pronunciation-ready");
            await Show(".cloudig-rating","rating");
            await check("!!document.querySelector('a.cloudig-rating[href^=https]')");
            return;
        }
        if(Review("video")){
            const string clip=".cloudig-dil-work .cloudig-media-player[data-mode=offline] video";
            await Show(clip,"offline-clip");
            await check("document.querySelector('.cloudig-dil-work video')?.readyState>0");
            await point(clip,true);
            await check("document.querySelector('.cloudig-dil-work video')?.currentTime>0");
            await capture("playing");
            await read("(()=>{const v=document.querySelector('.cloudig-dil-work video');v.currentTime=v.duration/2})()");
            await check("(()=>{const v=document.querySelector('.cloudig-dil-work video');return !v.seeking&&v.currentTime>=v.duration*.48&&v.videoWidth>0})()");
            await capture("seek");return;
        }
        if(Review("dot") && await read("!!document.querySelector('.cloudig-portrait-album')")=="true") {
            const string toggle=".cloudig-portrait-album > summary";
            await Show(toggle,"portrait");
            await point(toggle,true);
            await check("document.querySelector('.cloudig-portrait-album[open] .cloudig-fold-body img')?.naturalWidth > 0");
            await capture("frames");
            await point(toggle,true);
            await check("!document.querySelector('.cloudig-portrait-album[open]')");
        }
        await Show(".cloudig-duet .cloudig-muse-speech","conversation");
        await point(".cloudig-duet .cloudig-muse-speech",false);
        await Show(".cloudig-message-user .cloudig-muse-speech","reply");
        TraceVisualAudit("duet-bubbles "+await read("""
            (() => {
              const list=document.querySelector('.cloudig-duet');
              const measure=(role)=>{
                const right=role==='user', boxes=new Set(), marks=new Set(), fills=new Set(), avatars=new Set();
                let count=0, lines=0;
                for(const item of list.querySelectorAll('.cloudig-message-'+role+':not(.cloudig-child-message)')){
                  const edge=item.getBoundingClientRect();
                  const inset=node=>{const r=node.getBoundingClientRect();return Math.round(right?edge.right-r.right:r.left-edge.left)};
                  for(const n of item.querySelectorAll(':scope > .cloudig-message-content > .cloudig-muse-speech')){
                    if(!n.offsetWidth)continue;
                    count++;boxes.add(inset(n));const s=getComputedStyle(n);
                    fills.add(s.backgroundColor+' / '+s.backgroundImage);
                    if(item.matches('.cloudig-muse-followup,.cloudig-muse-same-minute'))lines++;
                  }
                  const avatar=item.querySelector(':scope > header .cloudig-avatar');
                  if(avatar?.offsetWidth)avatars.add(inset(avatar));
                  const reactions=item.querySelector(':scope > .cloudig-source-marks');
                  if(reactions?.offsetWidth)marks.add(inset(reactions));
                }
                return {count,lines,boxes:[...boxes],marks:[...marks],avatars:[...avatars],fills:[...fills]};
              };
              return {user:measure('user'),assistant:measure('assistant')};
            })()
            """));
        TraceVisualAudit("user-geometry "+await read("""
            (()=>{const n=document.querySelector('.cloudig-message-user .cloudig-muse-speech');
            return [n,n.parentElement,n.closest('article'),n.closest('.cloudig-message-list')].filter(Boolean).map(e=>{
              const r=e.getBoundingClientRect(),s=getComputedStyle(e);
              return [e.className,r.left,r.right,s.justifySelf,s.gridColumn,s.marginInlineStart,s.gridTemplateColumns]})})()
            """));
        if(Review("dot")){
            await Show(".cloudig-journal-card[data-kind=activity]","activity");
            await Show(".cloudig-post-cover","post");
            await point(".cloudig-post-preview:has(.cloudig-post-cover) .cloudig-work-open",true);
            await check("!!document.querySelector('dialog .cloudig-post-section')");
            await Task.Delay(400); await capture("post-body");
            if(await read("!!document.querySelector('dialog .cloudig-box-choices button')")=="true"){
                await point("dialog .cloudig-box-choices button",true);
                await check("!!document.querySelector('dialog .cloudig-box-feedback')");
            }
            await point(".cloudig-dil-window .cloudig-interactive-close",true);
            await Show(".cloudig-message:has(.cloudig-post-cover) ~ .cloudig-message .cloudig-post-cover","post-links");
            await point(".cloudig-message:has(.cloudig-post-cover) ~ .cloudig-message .cloudig-post-preview:has(.cloudig-post-cover) .cloudig-work-open",true);
            await check("!!document.querySelector('dialog .cloudig-post-section')");
            await Task.Delay(300);await capture("linked-page");
            await point(".cloudig-dil-window .cloudig-interactive-close",true);
            const string selector=".cloudig-route:has(.cloudig-route-tabs)";
            await Show(selector,"route");
            await point(selector+" .cloudig-route-tab:nth-child(2)",true);
            await check("!!document.querySelector('.cloudig-route-tab:nth-child(2)[aria-pressed=true]')");
            await check("!document.querySelector('.cloudig-route-art ~ .cloudig-route-details .cloudig-box-map')");
            await point(selector+" .cloudig-route-pin",true);
            await check("!!document.querySelector('.cloudig-route-details .cloudig-box-product[data-selected=true]')");
            await point(selector+" .cloudig-route-details .cloudig-box-product:nth-child(2) .cloudig-place-name",true);
            await check("!!document.querySelector('.cloudig-route .cloudig-route-pin[aria-pressed=true]')");
            await capture("first-leg");
            await point(selector+" .cloudig-route-expand",true);
            await check("!!document.querySelector('dialog.cloudig-map-detail[open]')");
            await point("dialog.cloudig-map-detail .cloudig-route-tab:nth-child(3)",true);
            await check("!!document.querySelector('dialog.cloudig-map-detail .cloudig-route-tab:nth-child(3)[aria-pressed=true]')");
            await capture("route-zoom");
            await point("dialog.cloudig-map-detail > button",true);
            await check("!!document.querySelector('.cloudig-route-holder .cloudig-route-tab:nth-child(3)[aria-pressed=true]')");
        }else if(Review("duet")){
            await Show(".cloudig-journal-card[data-kind=location_request]","permission");
            await Show(".cloudig-duet-map .cloudig-box-map","places");
            await point(".cloudig-duet-map .cloudig-place-pin",true);
            await check("!!document.querySelector('.cloudig-duet-map [data-selected=true]')");
            await Show(".cloudig-duet-map:has(.cloudig-duet-tabs button)","days");
            await point(".cloudig-duet-tabs button:nth-child(2)",true);
            await check("!!document.querySelector('.cloudig-duet-tabs button:nth-child(2)[aria-pressed=true]')");
            await capture("day");
            await Show(".cloudig-journal-card[data-kind=plugin_suggestion]","plugin");
            await Show("[data-source='claude.ai_duet_connector_use_case_row_v1']","connectors");
        }else if(Review("gemini")||Review("gemini-info")){
            await Show("[data-source='gemini.google.com_agent_card']","task");
            await Show(".cloudig-child-message [data-kind=mail]","task-mail");
            await Show(".cloudig-child-message [data-kind=calendar]","task-calendar");
            if(Review("gemini-info")){
                const string file=".cloudig-file-details:has(.cloudig-attachment-name[title$='.wav' i])";
                await Show(file,"audio-info");
                await point(file+" summary",true);
                await check("!!document.querySelector('.cloudig-file-details[open] .cloudig-file-explanation')");
                await capture("missing-audio-info");
            }else await Show(".cloudig-saved-media","media");
            await Show(".cloudig-message:has(.cloudig-attachment):has(.cloudig-work-open) .cloudig-attachment","delivery");
            await Show(".cloudig-message:has(.cloudig-attachment):has(.cloudig-work-open) .cloudig-attachment:has(.cloudig-attachment-name[title$='.csv' i])","parallel");
        }else if(Review("grok")){
            await Show(".cloudig-saved-media","voice");
            await Show(".cloudig-bot-page","page");
            await Show(".cloudig-offer-rows:has(.cloudig-box-pager)","offers");
            await point(".cloudig-offer-rows .cloudig-box-pager button:last-child",true);
            await Show(".cloudig-bot-page .cloudig-box-map","map");
            await point(".cloudig-bot-page .cloudig-place-pin:nth-of-type(2)",true);
            await check("!!document.querySelector('.cloudig-bot-page .cloudig-place-pin:nth-of-type(2)[aria-pressed=true]')");
            await Show(".cloudig-rich:has(.bot-notes) .cloudig-note-ref","native-note");
            await point(".cloudig-rich:has(.bot-notes) details > summary",true);
            await check("!!document.querySelector('.cloudig-rich:has(.bot-notes) details[open]')");
            await point(".cloudig-note-ref",true);
            await check("document.activeElement.classList.contains('footnote-item')");
            await capture("native-return");
            await point(".bot-notes .footnote-backref",true);
            await check("document.activeElement.classList.contains('cloudig-note-ref')");
        }else if(Review("muse")){
            await Show(".cloudig-muse-card .cloudig-location-plot","map");
            await Show("[data-kind=hotel_results_v2]","hotel");
        }else throw new InvalidDataException("Unknown assistant review");
    }
}
