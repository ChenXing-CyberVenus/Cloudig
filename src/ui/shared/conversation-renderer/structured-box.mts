import { agentCard } from "./agent-card.mts";
import { followReaderTheme } from "./reader-theme.mts";
import { renderTaskList } from "./task-card.mts";
import { containerDisplay } from "../../../core/records/content-container.mts";
import type { JsonObject, JsonValue } from "../../../core/contracts/types.mts";
import { quizBox, recipeBox, stepBox } from "./learning-boxes.mts";
import { chartBox, weatherBox, placesListBox } from "./data-boxes.mts";
import { botPage, botCards } from "./bot-content.mts";
import { mapBox } from "./map-box.mts";
import { nativeLayoutBox } from "./native-layout-box.mts";
import { searchReferenceBox, botArchiveCard } from "./archive-cards.mts";
import { vibeBox, vibeReceipt, vibeSchedule, vibeSession } from "./vibe-box.mts";
import { museCard } from "./muse-card.mts";
import { assistantNotice } from "./assistant-notice.mts";
import { duetCard } from "./duet-card.mts";
import { kimiCard } from "./kimi-cards.mts";
import { boxText as str, boxObject as obj, boxList as list, boxStrings as strings, boxElement as el, boxLabel as tr,
  boxButton as button, boxParagraph as p, boxHeading as heading, boxPager as pager, boxTabs as tabs,
  boxLink as link, boxCopy as copy, boxImages, galleryItems, type BoxContext } from "./box-controls.mts";

function translation(ctx: BoxContext, input: JsonObject): HTMLElement {
  const root = el(ctx, "section", "cloudig-box cloudig-box-translation");
  for (const [language, body, pronunciation] of [
    [str(input["source_language"]), str(input["source_text"]), ""],
    [str(input["target_language"]) || str(input["target_lang"]), str(input["translation"]), str(input["pronunciation"])]
  ]) {
    const column = el(ctx, "section", "cloudig-box-translation-column"), header = el(ctx, "header", "cloudig-box-toolbar");
    header.append(el(ctx, "span", "cloudig-box-muted", language), copy(ctx, () => body!)); column.append(header, p(ctx, body!));
    if (pronunciation) column.append(p(ctx, pronunciation, true)); root.append(column);
  }
  return root;
}

function optionsBox(ctx: BoxContext, input: JsonObject): HTMLElement {
  const root = el(ctx, "section", "cloudig-box cloudig-box-options"), options = list(input["options"]); let index = 0;
  const paint = () => {
    root.setAttribute("aria-label", str(input["title"])); root.replaceChildren(); const item = options[index]; if (!item) return;
    root.append(heading(ctx, str(item["title"])), p(ctx, str(item["description"])));
    const bullets = el(ctx, "ul", "cloudig-box-option-points"); for (const text of strings(item["bullets"])) bullets.append(el(ctx, "li", "", text));
    root.append(bullets, pager(ctx, options.length, index, n => { index = n; paint(); }));
  }; paint(); return root;
}

function productsBox(ctx: BoxContext, input: JsonObject, images: readonly JsonObject[], mode: "comparison" | "featured" | "carousel"): HTMLElement {
  const root = el(ctx, "section", `cloudig-box cloudig-box-products cloudig-box-${mode}`), products = list(input["products"]); let page = 0;
  const nodes = products.map((item, index) => {
      const product = el(ctx, "section", "cloudig-box-product"), name = str(item["name"]);
      const assigned = images.filter(i => str(i["source_id"]).startsWith(`product_${index}_`));
      const gallery = boxImages(ctx, galleryItems(assigned), name, "product");
      if (gallery) product.append(gallery);
      product.append(heading(ctx, name));
      if (str(item["price"])) product.append(p(ctx, str(item["price"])));
      if (str(item["blurb"])) product.append(p(ctx, str(item["blurb"])));
      const attributes = list(item["attributes"]);
      if (attributes.length && mode !== "comparison") {
        const dl = el(ctx, "dl", "cloudig-box-attributes");
        for (const a of attributes) dl.append(el(ctx, "dt", "cloudig-box-muted", str(a["label"])), el(ctx, "dd", "", str(a["value"])));
        product.append(dl);
      }
      return product;
  });
  const unassigned = boxImages(ctx, images.filter(i => !products.some((_, index) => str(i["source_id"]).startsWith(`product_${index}_`))).map(i => str(i["path"])), str(input["summary"]));
  if (mode === "comparison") {
    const region = el(ctx, "div", "cloudig-box-comparison-scroll"), table = el(ctx, "table", "cloudig-box-comparison-table"); region.dataset["scrollRegion"] = "";
    table.style.setProperty("--cloudig-product-count", String(Math.max(1, products.length)));
    const headers = el(ctx, "tr"), head = el(ctx, "thead"), body = el(ctx, "tbody");
    for (const node of nodes) { const th = el(ctx, "th"); th.scope = "col"; th.append(node); headers.append(th); }
    head.append(headers); table.append(head, body);
    // One table row per attribute. Missing/reordered attributes cannot shift the
    // adjacent product's values, and repeated labels retain their occurrences.
    const rows: { key: string; label: string }[] = [], seen = new Set<string>();
    const columns = products.map(product => {
      const count = new Map<string, number>(), values = new Map<string, string>();
      for (const attribute of list(product["attributes"])) {
        const label = str(attribute["label"]), occurrence = count.get(label) ?? 0, key = JSON.stringify([label, occurrence]); count.set(label, occurrence + 1);
        if (!seen.has(key)) { seen.add(key); rows.push({ key, label }); } values.set(key, str(attribute["value"]));
      } return values;
    });
    for (const row of rows) {
      const tr = el(ctx, "tr"); for (const column of columns) {
        const td = el(ctx, "td"), dl = el(ctx, "dl"); dl.append(el(ctx, "dt", "cloudig-box-muted", row.label), el(ctx, "dd", "", column.get(row.key) ?? "—")); td.append(dl); tr.append(td);
      } body.append(tr);
    }
    region.append(table); root.append(region); if (unassigned) root.append(unassigned); return root;
  }
  const paint = () => {
    root.replaceChildren(); const grid = el(ctx, "div", "cloudig-box-product-grid");
    // Reparent existing cards, so page changes do not allocate more image URLs.
    grid.append(...(mode === "carousel" ? nodes.slice(page * 2, page * 2 + 2) : nodes));
    root.append(grid);
    if (unassigned) root.append(unassigned);
    if (mode === "carousel" && products.length > 2) root.append(pager(ctx, Math.ceil(products.length / 2), page, n => { page = n; paint(); }));
  }; paint(); return root;
}

function itinerary(ctx: BoxContext, input: JsonObject): HTMLElement {
  const root = el(ctx, "section", "cloudig-box cloudig-box-itinerary"), days = list(input["days"]); let day = 0;
  const paint = () => {
    root.replaceChildren(heading(ctx, str(input["title"])), tabs(ctx, days.map(d => str(d["day_label"])), day, n => { day = n; paint(); }));
    const stops = el(ctx, "ol", "cloudig-box-stops");
    for (const stop of list(days[day]?.["stops"])) {
      const item = el(ctx, "li"); item.append(el(ctx, "span", "cloudig-box-muted", str(stop["time"])), heading(ctx, str(stop["name"])), p(ctx, str(stop["blurb"]))); stops.append(item);
    } root.append(stops);
  }; paint(); return root;
}

function links(ctx: BoxContext, input: JsonObject, images: readonly string[]): HTMLElement {
  const root = el(ctx, "section", "cloudig-box cloudig-box-links");
  for (const [index, item] of list(input["links"]).entries()) {
    const card = el(ctx, "section", "cloudig-box-link-card"), path = images[index]; if (path) card.append(ctx.image(path, str(item["title"])));
    card.append(p(ctx, str(item["domain"]), true), link(ctx, str(item["title"]), str(item["url"])), p(ctx, str(item["snippet"]))); root.append(card);
  } return root;
}

function compose(ctx: BoxContext, input: JsonObject): HTMLElement {
  const root = el(ctx, "section", "cloudig-box cloudig-box-compose"), variants = list(input["variants"]); let index = 0;
  const drafts = variants.map(v => ({ subject: str(v["subject"]), body: str(v["body"]) }));
  const paint = () => {
    root.replaceChildren(heading(ctx, str(input["summary_title"])));
    if (variants.length > 1) root.append(tabs(ctx, variants.map((v, n) => str(v["label"]) || String(n + 1)), index, n => { index = n; paint(); }));
    const draft = drafts[index]; if (!draft) return;
    if (input["kind"] === "email" || draft.subject) {
      const label = el(ctx, "label", "cloudig-box-field", tr(ctx, "主题", "Subject")), field = el(ctx, "input", "cloudig-box-input"); field.type = "text"; field.value = draft.subject;
      field.addEventListener("input", () => { draft.subject = field.value; }); label.append(field); root.append(label);
    }
    const label = el(ctx, "label", "cloudig-box-field", tr(ctx, "正文", "Message")), field = el(ctx, "textarea", "cloudig-box-input"); field.rows = 8; field.value = draft.body;
    field.dataset["scrollRegion"] = ""; field.addEventListener("input", () => { draft.body = field.value; }); label.append(field);
    root.append(label, copy(ctx, () => [draft.subject, draft.body].filter(Boolean).join("\n\n")));
    // A saved composition is not connected to the original Gmail/account or AI.
    // Editing and copying are local; no fake send action and no source rewrite.
  }; paint(); return root;
}

function officialTable(ctx: BoxContext, input: JsonObject): HTMLElement {
  const root = el(ctx, "section", "cloudig-box cloudig-box-table"), rows = Array.isArray(input["table"])
    ? input["table"].filter(Array.isArray).map(row => row as JsonValue[]) : [];
  if (str(input["title"])) root.append(heading(ctx, str(input["title"])));
  if (!rows.length) return root;
  const region = el(ctx, "div", "cloudig-box-table-scroll"); region.dataset["scrollRegion"] = "";
  const table = el(ctx, "table"), head = el(ctx, "thead"), body = el(ctx, "tbody");
  const header = rows[0]! as JsonValue[]; const headerRow = el(ctx, "tr");
  for (const cell of header) headerRow.append(el(ctx, "th", "", str(cell)));
  head.append(headerRow); table.append(head);
  for (const row of rows.slice(1)) { const tr = el(ctx, "tr"); for (const cell of row) tr.append(el(ctx, "td", "", str(cell))); body.append(tr); }
  table.append(body); region.append(table); root.append(region); return root;
}

function officialCode(ctx: BoxContext, input: JsonObject): HTMLElement {
  const root = el(ctx, "section", "cloudig-box cloudig-box-code");
  if (str(input["title"])) root.append(heading(ctx, str(input["title"])));
  const pre = el(ctx, "pre", "cloudig-code", str(input["code"] ?? input["json"] ?? input["content"])); pre.dataset["scrollRegion"] = "";
  if (str(input["language"])) pre.dataset["language"] = str(input["language"]);
  if (str(input["filename"])) pre.dataset["filename"] = str(input["filename"]);
  root.append(pre); return root;
}

function officialRichContent(ctx: BoxContext, input: JsonObject): HTMLElement {
  const root = el(ctx, "section", "cloudig-box cloudig-box-rich-content");
  if (str(input["title"])) root.append(heading(ctx, str(input["title"])));
  for (const item of list(input["items"])) {
    const card = el(ctx, "section", "cloudig-box-stack");
    if (str(item["title"])) card.append(heading(ctx, str(item["title"])));
    for (const subtitle of strings(item["subtitles"])) card.append(p(ctx, subtitle, true));
    if (str(item["text"])) card.append(p(ctx, str(item["text"])));
    if (str(item["url"])) card.append(link(ctx, str(item["title"]) || str(item["url"]), str(item["url"])));
    root.append(card);
  }
  return root;
}

function officialResources(ctx: BoxContext, input: JsonObject): HTMLElement {
  const root = el(ctx, "section", "cloudig-box cloudig-box-resources");
  if (str(input["title"])) root.append(heading(ctx, str(input["title"])));
  for (const item of list(input["resources"])) {
    const row = el(ctx, "div", "cloudig-box-resource-row");
    row.append(el(ctx, "strong", "", str(item["name"] ?? item["file_name"] ?? item["type"] ?? "Resource")));
    if (str(item["file_path"])) row.append(p(ctx, str(item["file_path"]), true));
    if (str(item["mime_type"])) row.append(p(ctx, str(item["mime_type"]), true));
    root.append(row);
  }
  return root;
}

export function nativeResult(value: JsonValue | undefined): JsonValue | undefined {
  if (typeof value === "string") { try { return JSON.parse(value) as JsonValue; } catch { return value; } }
  if (Array.isArray(value)) {
    const texts = list(value).flatMap(v => typeof v["text"] === "string" ? [v["text"] as string] : []);
    if (texts.length) return nativeResult(texts.join("\n"));
  } return value;
}

function questions(ctx: BoxContext, input: JsonObject, result: JsonValue | undefined): HTMLElement {
  const root = el(ctx, "section", "cloudig-box cloudig-box-questions"), recorded = obj(nativeResult(result));
  const answer = recorded["answers"] ?? recorded["answer"] ?? recorded["responses"];
  for (const [n, question] of list(input["questions"]).entries()) {
    const item = el(ctx, "section", "cloudig-box-stack"); item.append(heading(ctx, `${n + 1}. ${str(question["question"])}`));
    const ul = el(ctx, "ul", "cloudig-box-bullets"); for (const option of strings(question["options"])) ul.append(el(ctx, "li", "", option)); item.append(ul); root.append(item);
  }
  if (answer !== undefined) {
    root.append(heading(ctx, tr(ctx, "已保存的回答", "Saved answers")));
    // Never turn a recorded human answer into an invitation to send a new one.
    const render = (value: JsonValue): HTMLElement => {
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean" || value === null) return p(ctx, value === null ? "" : String(value));
      const section = el(ctx, "div", "cloudig-box-stack");
      if (Array.isArray(value)) for (const v of value) section.append(render(v));
      else for (const [key, v] of Object.entries(value)) { const entry = el(ctx, "div"); entry.append(el(ctx, "strong", "", key), render(v)); section.append(entry); }
      return section;
    }; root.append(render(answer));
  }
  return root;
}

/** Dispatch exact platform-native names. Unknown providers stay readable and
 * inert instead of being guessed as an executable format from their suffix. */
export function renderStructuredBox(ctx: BoxContext, block: JsonObject): HTMLElement {
  if (containerDisplay(block) === "window") return structuredWindow(ctx, block);
  const data = obj(block["data"]), input = obj(data["input"]), imageItems = list(data["images"]), images = imageItems.map(i => str(i["path"]));
  let root: HTMLElement;
  switch (block["source"]) {
    case "chat.mistral.ai_openui": return vibeBox(ctx,data);
    case "chat.mistral.ai_subagent": return vibeSession(ctx,data,true);
    case "chat.mistral.ai_artifact": return vibeSession(ctx,data,false);
    case "chat.mistral.ai_callback": return vibeReceipt(ctx,data);
    case "cloudig.agent_profile": return agentCard(ctx,block,data);
    case "chat.mistral.ai_schedule": return vibeSchedule(ctx,data);
    case "claude.ai_schedule": {
      const event = str(data["event"]), current = obj(data["current"]), receipt = obj(data["receipt"]);
      const kinds: Record<string, string> = {scheduled:tr(ctx,"创建提醒","Reminder created"), operation:tr(ctx,"任务操作","Task operation"), fired:tr(ctx,"收到提醒","Reminder delivered")};
      const states: Record<string,string> = {"已完成":"Completed","已启用":"Enabled","已暂停":"Paused","已触发":"Triggered","操作已停止":"Operation stopped","未见执行回执":"No execution receipt","已安排":"Scheduled","已返回回执":"Receipt received","操作失败":"Operation failed","操作已完成":"Operation completed"};
      const eventLabel = kinds[event] ?? tr(ctx,"定时任务","Scheduled task");
      const body = el(ctx, "div", "cloudig-fold-body");
      const subtitle = str(data["subtitle"]);
      const scheduled = str(receipt["display_when"]);
      for (const [index, line] of strings(data["lines"]).entries()) {
        if (!line) continue;
        // The saved summary already gives the exact time for these two exporter-generated rows.
        if (index === 0 && event === "scheduled" && scheduled && line === "预定触发：" + scheduled &&
            (subtitle === scheduled || subtitle.startsWith(scheduled + " · "))) continue;
        if (index === 0 && event === "fired" && subtitle && line === "实际触发：" + subtitle) continue;
        body.append(p(ctx, line));
      }
      const meta = el(ctx, "dl", "cloudig-reminder-meta");
      const zone = str(receipt["time_zone"]), observed = str(current["observed_at"]);
      if (zone) meta.append(el(ctx, "dt", "", tr(ctx,"时区","Time zone")), el(ctx, "dd", "", zone));
      if (observed) {
        const time = el(ctx, "time", "", observed.replace(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)(?:\.\d+)?Z$/, "$1 $2 UTC"));
        time.dateTime = observed; time.title = observed;
        const value = el(ctx, "dd"); value.append(time);
        meta.append(el(ctx, "dt", "", tr(ctx,"状态采集于","State observed at")), value);
      }
      if (meta.childElementCount) body.append(meta);
      const expandable = body.childElementCount > 0;
      root = el(ctx, expandable ? "details" : "section", "cloudig-schedule-task cloudig-claude-reminder");
      const summary = el(ctx, expandable ? "summary" : "header", "cloudig-reminder-header");
      const identity = el(ctx, "span", "cloudig-reminder-type", eventLabel);
      const state = str(data["status"]);
      if (state) {
        const stateLabel = ctx.language === "en" ? states[state] ?? state : state;
        identity.append(el(ctx, "span", "cloudig-reminder-state", (observed ? tr(ctx,"采集时：","At capture: ") : "") + stateLabel));
      }
      const title = el(ctx, "span", "cloudig-reminder-heading");
      title.append(identity);
      if (str(block["title"])) title.append(el(ctx, "strong", "", str(block["title"])));
      if (subtitle) title.append(el(ctx, "span", "cloudig-reminder-when", subtitle));
      summary.append(title);
      root.append(summary);
      if (expandable) root.append(body);
      break;
    }
    case "chatgpt.com_space_files": {
      root = el(ctx, "div", "cloudig-space-files");
      const files = list(block["files"]), versions = list(data["versions"]);
      for (const [index, version] of versions.entries()) {
        const file = files.find(f => f["path"] === version["path"]);
        if (!file || !ctx.file) continue;
        const card = ctx.file(str(file["resource"]), str(version["name"]));
        const source = tr(ctx, "Space 版 · 采集时", "Space version at capture");
        const label = el(ctx, "small", "cloudig-file-meta", versions.length > 1 ? source + " · " + (index+1) + "/" + versions.length : source);
        label.title = [str(version["page_id"]), str(version["file_id"])].filter(Boolean).join(" / ");
        (card.querySelector(".cloudig-file-info") ?? card).append(label);
        root.append(card);
      }
      break;
    }
    case "chatgpt.com_site": {
      root = el(ctx, "section", "cloudig-box cloudig-site-card");
      const title = str(block["title"]);
      root.append(heading(ctx, title));
      const preview = list(block["files"]).find(f => f["path"] === "preview");
      if (preview) root.append(ctx.image("preview", title));
      const url = str(data["url"]);
      if (url) root.append(link(ctx, tr(ctx, "打开原站", "Open site"), url));
      break;
    }
    case "claude.ai_duet_notice":
    case "chatgpt.com_dot_thread":
    case "chatgpt.com_dot_activity":
    case "chatgpt.com_dot_deleted":
    case "gemini.google.com_agent_card": root=assistantNotice(ctx,block);break;
    case "gemini.google.com_scheduled_task": {
      root = el(ctx, "section", "cloudig-box cloudig-box-task");
      renderTaskList(root, data, { language: ctx.language, richText: source => ctx.richText?.(source) ?? p(ctx, source) });
      break;
    }
    case "kimi.com_files":
    case "kimi.com_question":
    case "kimi.com_scheduled_task":
    case "kimi.com_plugin_recommendation":
    case "kimi.com_website_evidence": root = kimiCard(ctx, block); break;
    case "chatgpt.com_charts_widget_v2": {
      const rows=list(data["data"]),series=list(data["series"]),meta=obj(data["meta"]);
      const x=str(data["xKey"]??data["nameKey"]),title=str(meta["title"]),type=str(data["chartType"]);
      const rawKeys=series.map(s=>str(s["dataKey"]));
      root=el(ctx,"section","cloudig-box cloudig-archive-chart");
      const top=el(ctx,"div","cloudig-box-toolbar"),body=el(ctx,"div");
      const preview=list(block["files"]).find(f=>f["path"]==="chart.svg");
      const modes=[...(preview?[tr(ctx,"原图","Original")]:[]),tr(ctx,"数据","Data")];
      let original:HTMLElement|undefined;
      const table=el(ctx,"div","cloudig-box-data-table");table.dataset["scrollRegion"]="";
      const grid=el(ctx,"table"),head=el(ctx,"tr");
      for(const k of [x,...series.map(s=>str(s["label"]??s["dataKey"]))])head.append(el(ctx,"th","",k));
      grid.append(head);
      for(const row of rows){
        const tr=el(ctx,"tr");
        for(const key of [x,...rawKeys])tr.append(el(ctx,"td","",str(row[key])||"—"));
        grid.append(tr);
      }
      table.append(grid);
      function select(i:number){
        top.replaceChildren(heading(ctx,title),tabs(ctx,modes,i,select));
        if(preview&&i===0){original??=ctx.image("chart.svg",title);body.replaceChildren(original);}
        else body.replaceChildren(table);
      }
      root.dataset["chart"]=type;
      root.append(top,body);
      if(str(meta["description"]))root.append(p(ctx,str(meta["description"]),true));
      select(0);break;
    }
    case "chatgpt.com_image_v2":
    case "chatgpt.com_nav_list": root = searchReferenceBox(ctx, data); break;
    case "grok.com_bot_page": root=botPage(ctx,block); break;
    case "grok.com_bot_cards": root=botCards(ctx,data); break;
    case "grok.com_bot_widget":
    case "grok.com_bot_connector": root = botArchiveCard(ctx, data); break;
    case "gemini.google.com_quiz": root = quizBox(ctx, { title: data["title"] ?? block["title"] ?? "", questions: list(data["questions"]).map(q => {
      const choices = list(q["choices"]), correct = choices.findIndex(c => c["correct"] === true);
      return { prompt: q["question"] ?? "", hint: q["hint"] ?? "", options: choices.map((c, i) => ({ id: String(i), text: c["text"] ?? "", explanation: c["explanation"] ?? "" })), ...(correct >= 0 ? { correct_option_id: String(correct) } : {}) };
    }) }, true); break;
    case "chatgpt.com_genui": root = nativeLayoutBox(ctx, data); break;
    case "claude.ai_translation_display_v0": root = translation(ctx, input); break;
    case "claude.ai_quiz_display_v0": root = quizBox(ctx, input); break;
    case "claude.ai_recipe_display_v0": root = recipeBox(ctx, input, galleryItems(imageItems)); break;
    case "claude.ai_step_card_display_v0": root = stepBox(ctx, input); break;
    case "claude.ai_options_card_display_v0": root = optionsBox(ctx, input); break;
    case "claude.ai_comparison_card_display_v0": root = productsBox(ctx, input, imageItems, "comparison"); break;
    case "claude.ai_featured_card_display_v0": root = productsBox(ctx, input, imageItems, "featured"); break;
    case "claude.ai_product_carousel_display_v0": root = productsBox(ctx, input, imageItems, "carousel"); break;
    case "claude.ai_itinerary_display_v0": root = itinerary(ctx, input); break;
    case "claude.ai_link_preview_display_v0": root = links(ctx, input, images); break;
    case "claude.ai_message_compose_v1": root = compose(ctx, input); break;
    case "claude.ai_table_display_v0": root = officialTable(ctx, input); break;
    case "claude.ai_code_block_display_v0":
    case "claude.ai_json_block_display_v0": root = officialCode(ctx, input); break;
    case "claude.ai_rich_content_display_v0": root = officialRichContent(ctx, input); break;
    case "claude.ai_local_resource_display_v0": root = officialResources(ctx, input); break;
    case "claude.ai_image_gallery_display_v0": {
      root = el(ctx,"section","cloudig-box cloudig-photo-strip");
      const album=boxImages(ctx,galleryItems(imageItems),str(block["title"]),"strip");
      if(album)root.append(album);
      else root.append(p(ctx,str(block["title"])||tr(ctx,"未收录图片","Images not saved")));
      break;
    }
    case "chat.mistral.ai_chart": {
      const points=list(input["data"]), axis=str(input["xAxis"]), series=strings(input["yAxis"]);
      root=chartBox(ctx,{style:str(input["variant"]),title:str(input["title"]),
        x_axis:{title:axis,data:points.map(row=>String(row[axis]??""))},y_axis:{title:str(input["unit"])},
        series:series.map(name=>({name,values:points.map(row=>row[name]??null)}))});
      break;
    }
    case "chat.mistral.ai_checklist": {
      root=el(ctx,"section","cloudig-box cloudig-box-stack");
      const add=(items:JsonObject[])=>{
        const ul=el(ctx,"ul");
        for(const item of items){
          const li=el(ctx,"li"), label=el(ctx,"label"), check=ctx.document.createElement("input");
          check.type="checkbox"; check.checked=item["checked"]===true;
          label.append(check," "+str(item["text"])); li.append(label);
          const children=list(item["children"]); if(children.length)li.append(add(children)); ul.append(li);
        }
        return ul;
      };
      root.append(heading(ctx,str(input["title"])),add(list(input["items"])));break;
    }
    case "chat.mistral.ai_stock": {
      root=el(ctx,"section","cloudig-box cloudig-box-stack");
      const ranges=list(input["ranges"]), names=ranges.map(r=>str(r["label"]));
      const draw=(index:number)=>{
        const values=obj(ranges[index]?.["values"]), entries=Object.entries(values).filter(([,v])=>Array.isArray(v));
        const size=Math.max(0,...entries.map(([,v])=>(v as JsonValue[]).length));
        root.replaceChildren(tabs(ctx,names,index,draw),chartBox(ctx,{style:"line",title:str(input["asOf"]),
          x_axis:{title:names[index]??"",data:Array.from({length:size},(_,i)=>String(i+1))},
          series:entries.map(([name,values])=>({name,values}))}));
      };
      draw(Math.max(0,names.indexOf(str(input["defaultRange"]))));break;
    }
    case "claude.ai_chart_display_v0": root = chartBox(ctx, input); break;
    case "claude.ai_weather_fetch": root = weatherBox(ctx, input, obj(nativeResult(data["result"]))); break;
    case "claude.ai_places_list_display_v0": root = placesListBox(ctx, input, imageItems); break;
    case "claude.ai_places_map_display_v0": root = mapBox(ctx, input, {
      ...obj(nativeResult(data["result"])), ...(data["enriched_places"] ? {enriched_places:data["enriched_places"]} : {})
    }, imageItems, data["map"] ? obj(data["map"]) : undefined); break;
    case "claude.ai_ask_user_input_v0": root = questions(ctx, input, data["result"]); break;
    default: {
      if (str(block["source"]).startsWith("claude.ai_duet_")) { root = duetCard(ctx,block); break; }
      if (str(block["source"]).startsWith("muse.ai_")) { root = museCard(ctx,block); break; }
      root = el(ctx, "section", "cloudig-box cloudig-box-fallback");
      root.append(heading(ctx, str(block["title"]) || str(block["source"])));
      const original = el(ctx, "pre", "cloudig-tool-data", JSON.stringify(data, null, 2)); original.dataset["scrollRegion"] = ""; root.append(original);
      const gallery = boxImages(ctx, images, str(block["title"])); if (gallery) root.append(gallery);
    }
  }
  root.dataset["source"] = str(block["source"]); return root;
}

/** Display is independent of the native content format. A structured Window
 * uses the same card controls, created only when opened and aborted on close. */
function structuredWindow(ctx: BoxContext, block: JsonObject): HTMLElement {
  const root = el(ctx, "section", "cloudig-box cloudig-window-entry"), title = str(block["title"]) || str(block["source"]);
  let dismiss: (() => void) | undefined;
  const launch = button(ctx, tr(ctx, "打开作品", "Open work"), () => {
    if (dismiss) return;
    const controller = new AbortController(), dialog = el(ctx, "dialog", "cloudig-conversation-renderer cloudig-interactive-window cloudig-structured-window");
    dialog.dataset["theme"] = root.closest<HTMLElement>("[data-theme]")?.dataset["theme"] === "star-night" ? "star-night" : "dawn";
    const untheme=followReaderTheme(root,"dawn",theme=>{dialog.dataset["theme"]=theme;});
    const header = el(ctx, "header", "cloudig-interactive-header"), body = el(ctx, "div", "cloudig-interactive-body"); body.dataset["scrollRegion"] = "";
    const close = () => { if (!dismiss) return; dismiss = undefined; untheme(); controller.abort(); ctx.signal.removeEventListener("abort", close); dialog.close(); dialog.remove(); if (!ctx.signal.aborted) launch.focus(); };
    dismiss = close;
    const done = button(ctx, "×", close, "cloudig-interactive-close"); done.setAttribute("aria-label", tr(ctx, "关闭作品", "Close work")); done.title = done.getAttribute("aria-label")!;
    if(ctx.workTrust)header.append(ctx.workTrust.badge());
    header.append(el(ctx, "h2", "", title), done); body.append(renderStructuredBox({ ...ctx, signal: controller.signal }, { ...block, type: "box", display: "box" }));
    dialog.append(header, body); dialog.setAttribute("aria-label", title); ctx.document.body.append(dialog);
    dialog.addEventListener("cancel", event => { event.preventDefault(); close(); }); ctx.signal.addEventListener("abort", close, { once: true }); dialog.showModal();
  });
  root.append(heading(ctx, title), launch); return root;
}
