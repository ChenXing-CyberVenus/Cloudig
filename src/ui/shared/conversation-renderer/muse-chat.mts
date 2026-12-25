// Only the reading surface groups speech. Message anchors, actor IDs and
// individual block nodes keep their original order and event handlers.
const wideContent = "table,pre,figure,img,video,audio,svg,h1,h2,h3,hr,.katex-display,.cloudig-math-display";

export function groupSpeech(body: HTMLElement, legacyReaction=false, includeRich=false): void {
  let run: Element[] = [];
  function finish() {
    if (run.length && (includeRich || run.some(n => n.matches(".cloudig-rich,.cloudig-text")))) {
      const bubble = body.ownerDocument.createElement("div");
      bubble.className = "cloudig-muse-speech";
      if (run.some(n=>n.matches("[data-content-display],.cloudig-diagram,.cloudig-code,.cloudig-file,.cloudig-attachment,.cloudig-image") || n.querySelector(wideContent))) bubble.dataset["rich"]="true";
      if (run.length===1 && run[0]!.matches("[data-content-display],.cloudig-file,.cloudig-attachment,.cloudig-image,.cloudig-diagram")) bubble.dataset["panel"]="true";
      body.insertBefore(bubble,run[0]!);
      bubble.append(...run);
    }
    run = [];
  }
  for (const node of Array.from(body.children)) {
    if (node.matches('.cloudig-muse-card:is([data-kind="reply"],[data-kind="choice"])')) {
      finish();
      run.push(node);
    } else if (legacyReaction && node.matches(".cloudig-text") && run.length && !node.nextElementSibling &&
        /^\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*$/u.test(node.textContent ?? "")) {
      // Muse exports reactions as a separate final text block. An emoji typed
      // as part of Markdown (or as a standalone message) stays in the prose.
      node.classList.add("cloudig-muse-reaction");
      run.push(node);
    } else if (node.matches('.cloudig-rich,.cloudig-text') && (node.textContent?.trim() || node.querySelector(wideContent)) && (includeRich || !node.querySelector(wideContent))) {
      run.push(node);
    } else if (includeRich && node.getAttribute("data-category")==="content" &&
        node.matches("[data-content-display],.cloudig-file,.cloudig-attachment,.cloudig-image,.cloudig-math,.cloudig-code,.cloudig-diagram,.cloudig-saved-media")) {
      // Independent widgets keep their own controls and position, with one
      // speech surface and the same author edge as the adjacent words.
      finish(); run.push(node); finish();
    } else finish();
  }
  finish();
}

const groupInterval = 5 * 60 * 1000;

export function chatHeading(list: Element, article: HTMLElement, english: boolean): void {
  const badge = article.querySelector<HTMLElement>(":scope > header .cloudig-model-tag");
  if (badge && badge.textContent === article.querySelector(":scope > header .cloudig-message-name")?.textContent) badge.hidden = true;
  const time = article.querySelector<HTMLTimeElement>(":scope > header .cloudig-message-time[datetime]");
  if (!time || !article.matches(".cloudig-message-user,.cloudig-message-assistant")) return;
  const stamp = time.dateTime;
  const day = stamp.slice(0,10);
  const instant = Date.parse(stamp);
  if (!Number.isFinite(instant) || !/^\d{4}-\d{2}-\d{2}T\d\d:\d\d/u.test(stamp)) return;
  // Use the same recorded clock as the Reader. Do not introduce a local
  // midnight boundary when displaying a UTC instant.
  time.title = time.textContent || stamp;
  time.textContent = stamp.slice(11,16);
  if (day !== list.getAttribute("data-muse-day")) {
    const divider = article.ownerDocument.createElement("time");
    divider.className = "cloudig-muse-day";
    divider.dateTime = day;
    const label = article.ownerDocument.createElement("span");
    label.textContent = new Date(instant).toLocaleDateString(english ? "en-US" : "zh-CN",
      { year:"numeric",month:"long",day:"numeric",timeZone:"UTC" });
    divider.append(label);
    article.prepend(divider);
    list.setAttribute("data-muse-day",day);
    return;
  }
  const prev = list.lastElementChild;
  if (!prev || prev.hasAttribute("data-discussion-break") || article.hasAttribute("data-discussion-break") || prev.getAttribute("data-role") !== article.dataset["role"]) return;
  const prior = prev.querySelector<HTMLTimeElement>(":scope > header .cloudig-message-time[datetime]");
  if (!prior || prior.dateTime.slice(0,10) !== day) return;
  const delta = instant - Date.parse(prior.dateTime);
  if (!Number.isFinite(delta) || delta < 0 || delta > groupInterval) return;
  const sameCaption = [".cloudig-message-name",".cloudig-model-tag",".cloudig-request-mode"].every(selector =>
    article.querySelector(":scope > header "+selector)?.textContent === prev.querySelector(":scope > header "+selector)?.textContent);
  if (sameCaption && !article.querySelector(".cloudig-agent-avatar") && !prev.querySelector(".cloudig-agent-avatar")) {
    article.classList.add(prior.textContent === time.textContent ? "cloudig-muse-same-minute" : "cloudig-muse-followup");
    article.setAttribute("aria-label", [article.querySelector(".cloudig-message-name")?.textContent,time.title].join(" "));
  }
}
