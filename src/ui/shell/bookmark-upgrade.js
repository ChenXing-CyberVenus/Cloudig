import { webSources } from "./platforms.js";
import { localizePlatformLabel } from "./platform-labels.js";

function ask(host, language, platforms, requiresExit, retry, remember) {
  const doc = host.ownerDocument, en = language === "en";
  const dialog = doc.createElement("dialog");
  dialog.className = "cloudig-dialog bookmark-retry-dialog bookmark-upgrade";
  dialog.setAttribute("aria-labelledby", "bookmark-upgrade-title");
  dialog.setAttribute("aria-describedby", "bookmark-upgrade-details");
  const title = doc.createElement("h2");
  title.id = "bookmark-upgrade-title";
  title.textContent = en ? "Bookmark updates available" : "采云书签有更新";
  const details = doc.createElement("p"), n = platforms.length;
  details.id = "bookmark-upgrade-details";
  details.textContent = en
    ? (n === 1 ? "An update is available for 1 installed bookmark." : `Updates are available for ${n} installed bookmarks.`)
    : `检测到 ${n} 枚已安装的书签有新版本。`;
  const list = doc.createElement("ul");
  for (const [id, name, icon] of webSources) {
    const count = platforms.filter(platform => platform === id).length;
    if (!count) continue;
    const item = doc.createElement("li"), image = doc.createElement("img");
    image.src = icon;
    image.alt = "";
    item.append(image,localizePlatformLabel(id,name,language));
    if (count > 1) {
      const badge = doc.createElement("span");
      badge.textContent = `×${count}`;
      item.append(badge);
    }
    list.append(item);
  }
  const note = doc.createElement("p");
  note.className = "bookmark-upgrade-note";
  note.textContent = requiresExit
    ? (retry ? (en ? "Chrome is still running. " : "Chrome 仍在运行。") : "") +
      (en ? "Quit Chrome completely, then select Update now." : "请完全退出 Chrome，再点「立即更新」。")
    : (en ? "Update your bookmarks to keep up with changes to these sites." : "建议及时更新，以适配最新的平台页面。");
  const choice = doc.createElement("label"), checkbox = doc.createElement("input"), label = doc.createElement("span");
  choice.className = "cloudig-choice cloudig-checkbox bookmark-live-choice";
  checkbox.type = "checkbox";
  checkbox.checked = remember;
  label.textContent = en ? "Update automatically next time" : "以后自动更新书签，不再询问";
  choice.append(checkbox,label);
  const footer = doc.createElement("footer"), later = doc.createElement("button"), update = doc.createElement("button");
  later.className = "cloudig-button cloudig-button-outline";
  update.className = "cloudig-button cloudig-button-filled";
  later.textContent = en ? "Not now" : "暂不更新";
  update.textContent = en ? "Update now" : "立即更新";
  later.onclick = () => dialog.close();
  update.onclick = () => dialog.close("apply");
  footer.append(later,update);
  dialog.append(title,details,list,note,choice,footer);
  host.append(dialog);
  return new Promise(resolve => {
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "apply" ? checkbox.checked : null);
    }, { once:true });
    dialog.showModal();
    later.focus();
  });
}

// A dismissal ends this startup. Only an opted-in automatic update may
// reschedule itself while waiting for the existing Chrome exit requirement.
export async function runBookmarkUpgrade({host, language, request, notice, defer, beforeWrite}) {
  const offer = await request("shell.bookmarks.reviewUpgrade", {});
  if (offer.interrupted || offer.sync) return offer;
  if (!offer.review || !offer.platforms?.length) return;
  if (offer.automatic && offer.requires_exit) { defer(); return; }
  let retry = false, remember = false;
  for (;;) {
    const en = language() === "en";
    if (!offer.automatic) {
      const choice = await ask(host, language(), offer.platforms, offer.requires_exit || retry, retry, remember);
      if (choice === null) return;
      remember = choice;
    }
    const dismiss = notice(en ? "Updating Cloudig bookmarks…" : "正在更新采云书签…",
      en ? "Please wait." : "请稍候。", 0);
    let result;
    try {
      await beforeWrite(offer.automatic);
      result = await request("shell.bookmarks.applyUpgrade", {review:offer.review, remember});
    } finally { dismiss(); }
    if (!result.deferred) return result;
    if (offer.automatic) { defer(); return; }
    retry = true;
  }
}
