// Use the packaged Windows host, isolated data roots and its existing offscreen
// surface. Simulate a blocked completion, not a missing WebView2 installation.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";

const executable = path.resolve(process.argv[2] ?? "artifacts/v1-desktop/app/Cloudig.exe");
assert(existsSync(executable), "Build the desktop host before testing");
const folder = path.resolve("artifacts/v1-visual-audit");
mkdirSync(folder, {recursive:true});
const output = mkdtempSync(path.join(folder, "webview-startup-"));
console.log(output);
for (const [mode, theme, language, width, height] of [
  ["normal", "dawn", "zh-CN", 1280, 720],
  ["retry", "dawn", "zh-CN", 1440, 900],
  ["exit", "star-night", "zh-CN", 1280, 720],
  ["error", "dawn", "en", 1280, 720],
  ["late", "star-night", "en", 1920, 1080]
]) {
  const root = path.join(output, mode);
  const base = path.join(output, mode);
  const params = new URLSearchParams({screenshot:"1",fixture:"sample",route:"welcome",theme,language,phase:"start",interaction:"startup"});
  if (mode !== "normal") params.set("boot-probe",mode);
  const start = performance.now();
  await new Promise((resolve, reject) => {
    const child = spawn(executable, ["--library-root",root,"--visual-audit-output",base+".png",
      "--visual-audit-query","?"+params,"--visual-audit-width",String(width),"--visual-audit-height",String(height)],
      {windowsHide:true,stdio:"ignore"});
    child.once("error",reject);
    child.once("exit",(code,signal)=>code===0 ? resolve() : reject(new Error(mode+" failed "+(signal??code))));
  });
  const ms = Math.round(performance.now()-start);
  const trace = readFileSync(base+".trace.txt","utf8");
  const log = path.join(root,"appdata/logs/webview.log");
  const events = existsSync(log) ? readFileSync(log,"utf8") : "";
  const attempts = mode === "retry" || mode === "error" ? 2 : 1;
  assert.doesNotMatch(trace,/startup-failed|capture-failed/u);
  assert.match(trace,/native-loading-motion-passed/u);
  assert.equal(trace.match(/webview-environment-starting/gu)?.length,attempts);
  assert.equal(trace.match(/engine-starting/gu)?.length,1);
  assert.equal(trace.match(/navigation-assign/gu)?.length ?? 0,mode==="exit" ? 0 : 1);
  if (mode === "normal") {
    assert.doesNotMatch(trace,/webview-recovery-visible/u);
    assert.doesNotMatch(events,/Slow|Failed|Retained|Pending|Retry/u);
    if (events.includes("CacheBusy")) assert.match(events,/WV_CacheRecovered/u);
  } else {
    assert.match(trace,/webview-recovery-visible/u);
    assert(existsSync(base+".recovery.png"));
    assert.match(events,mode==="error"?/WV_ControlFailed/u:/WV_ControlSlow/u);
    if(attempts===2) {
      assert.match(events,/WV_Retry/u);
      assert.match(trace,/webview-recovery-action\s+StartupRetry/u);
    }
    if(mode==="late"){
      assert.match(events,/WV_ReadyAfterDelay/u);
      assert(ms>=20_000);
    }
  }
  if(mode==="exit"){
    assert.match(trace,/webview-recovery-action\s+StartupExit/u);
    assert.match(events,/WV_StartupCancelled/u);
    assert.doesNotMatch(events,/WV_ReadyAfterDelay/u);
    assert.doesNotMatch(trace,/loading-visible\s+valid|library-ready|capture-complete/u);
    assert(!existsSync(path.join(root,"CloudigLibrary.json")));
    assert(ms<15_000,"Exit waited for a blocked browser");
  }else{
    assert.match(trace,/webview-core-ready[\s\S]*navigation-assign[\s\S]*loading-visible[\s\S]*capture-complete/u);
    assert(existsSync(base+".png"));
  }
  const profiles=readdirSync(path.join(root,"cache/WebView2"));
  assert.equal(profiles.length,0,mode+" leaked profile(s)");
  assert.equal(trace.match(/cache-profile-removed/gu)?.length,attempts);
  console.log(JSON.stringify({mode,theme,language,width,height,attempts,ms,profiles:profiles.length,events:events.match(/WV_\w+/gu)??[]}));
}
