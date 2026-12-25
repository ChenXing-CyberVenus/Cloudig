// Optional offline Chrome gate. PLAYWRIGHT_ENTRY may point to the entry file of an existing Node runtime.
import { buildPreviewLayout } from "../scripts/bookmarklet-preview-layout.mjs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(process.env.PLAYWRIGHT_ENTRY || import.meta.url);
const { chromium } = require("playwright");
const browser = await chromium.launch({ channel: "chrome", headless: true, ignoreDefaultArgs: ["--hide-scrollbars"] });
const plans = ["deepseek", "kimi", "doubao", "mistral", "muse", "claude", "chatgpt", "gemini", "chatglm"];
try {
    for (let platform of plans) {
        const { tag, selector, live, passive, child, style } = await buildPreviewLayout(platform), p = await browser.newPage({ offline: true, viewport: { width: 960, height: 720 } }), errs = [];
        await p.route("**/*", r => r.abort());
        p.on("pageerror", e => errs.push(e.message.slice(0, 80)));
        await p.route("https://fixture.invalid/", r => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>host</title>" + tag + "<body><section style=\"width:100%\"></section>" }));
        await p.goto("https://fixture.invalid/");
        const attach = async (kind, n) => p.evaluate(({ selector, n, kind, child, style }) => {
            const wrapper = document.querySelector("section");
            wrapper.replaceChildren();
            const f = document.createElement("iframe");
            f.style.cssText = "display:block;width:100%;height:140px;border:0";
            if (selector.startsWith("."))
                wrapper.className = selector.slice(1).split(" ")[0];
            else
                f.className = selector.split(".")[1];
            f.setAttribute("sandbox", kind ? "allow-scripts" : "");
            const guard = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline';script-src " + (kind ? "'unsafe-inline'" : "'none'") + "\">";
            f.srcdoc = "<!doctype html><html><head>" + guard + (kind ? (child || window.osisViewTag()) : style) + "<style>body{margin:0;font:16px/26px Arial}main{margin:32px 0}</style></head><body><main>" + ("<div>long line with enough text for reflow while narrowing the viewport</div>").repeat(n) + "<div id=\"tail\">last</div></main></body></html>";
            wrapper.append(f);
        }, { selector, n, kind, child, style });
        const stages = [];
        for (let [kind, n] of [[false, 22], [true, 22], [false, 162], [true, 162]]) {
            if (!kind && !passive || kind && !live)
                continue;
            await attach(kind, n);
            for (let w of n > 99 ? [880] : [880, 334, 880]) {
                await p.setViewportSize({ width: w, height: 720 });
                await p.waitForTimeout(600);
                const f = await (await p.locator("section iframe").elementHandle()).contentFrame();
                const v = await f.evaluate(() => [innerHeight, document.scrollingElement.scrollHeight, innerWidth - document.documentElement.clientWidth, getComputedStyle(document.documentElement).scrollbarWidth]);
                stages.push(v);
                assert(await f.evaluate(() => document.querySelector("#tail").offsetHeight > 0 && document.documentElement.getClientRects().length > 0), platform + " empty layout tree");
                if (n < 99) {
                    assert.equal(v[0], v[1], platform + " secondary vertical scroll");
                    assert(v[0] > 400 && v[0] < 1600);
                    assert(await f.evaluate(() => innerHeight - document.querySelector("#tail").getBoundingClientRect().bottom >= 31), platform + " last margin");
                }
                else {
                    assert.equal(v[0], 3600);
                    assert(v[1] > v[0]);
                    assert(await f.evaluate(() => { scrollTo(0, document.scrollingElement.scrollHeight); return document.querySelector("#tail").getBoundingClientRect().bottom <= innerHeight; }));
                }
                assert.equal(v[3], "thin");
            }
        }
        assert.deepEqual(errs, []);
        assert(stages[1][0] > stages[0][0]);
        assert.equal(stages[0][0], stages[2][0]);
        console.log(JSON.stringify([platform, stages, errs]));
        await p.close();
    }
}
finally {
    await browser.close();
}
