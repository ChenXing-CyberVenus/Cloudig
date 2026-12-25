import manifest from "../../runtime-dependencies/manifest.json" with { type: "json" };
import optional from "../../runtime-dependencies/optional-components.json" with { type: "json" };
import type { InteractiveFile, InteractiveFormat } from "./interactive-protocol.mts";
import { workFontCss, type WorkFont } from "./interactive-fonts.mts";
import { capturedDependencyAliases } from "./dependency-aliases.mts";
import { mapInteractiveAssets, readInteractiveAsset } from "./interactive-assets.mts";
import { previewKind } from "./file-preview-policy.mts";
import { usesVisualizeHost } from "./visualize-host.mts";

type ComponentPart = { url: string; label: string; bytes: number };

/** Only built-in optional entries can reach this path. No URL from an archive
 * is passed to the native downloader, even when a dependency is unknown. */
export class MissingWorkComponents extends Error {
  readonly labels: string[];
  readonly component?:string;
  readonly bytes: number;
  readonly #parts: ComponentPart[];
  constructor(parts: ComponentPart[]) {
    super("Optional work components are not installed");
    this.#parts = parts;
    const first=parts[0];if(first)this.component=new URL(first.url).pathname.split("/")[3]!;
    this.labels = [...new Set(parts.map(part => part.label))];
    this.bytes = parts.reduce((sum, part) => sum + part.bytes, 0);
  }
  async install(signal: AbortSignal, progress?: (done: number,total: number) => void, session=false): Promise<void> {
    let completed = 0;
    for (const part of this.#parts) {
      signal.throwIfAborted();
      progress?.(completed, this.#parts.length);
      const response = await fetch(part.url, { method: "POST", headers: { "X-Cloudig-Install": session?"session":"1" }, signal });
      if (response.status !== 204) throw new Error(`${part.label} · HTTP ${response.status}`);
      completed++;
    }
  }
}

type ExtraLibrary = { id:string;name:string;enabled:boolean;delivery:"personal"; files:{file:string;mime:string;bytes:number;aliases:string[]}[] };
type LibrarySettings={disabled:string[];libraries:ExtraLibrary[]};
async function libraries(signal:AbortSignal):Promise<LibrarySettings>{
  if(globalThis.location?.origin!=="https://cloudig.local")return {disabled:[],libraries:[]};
  const response=await fetch("https://cloudig.local/runtime/optional/catalog",{signal,cache:"no-store"});
  if(!response.ok)throw new Error("LIBRARY_STATE");
  return await response.json() as LibrarySettings;
}
export class DisabledLibrary extends Error {
  constructor(publicId:string,label:string){super(label);this.id=publicId}
  readonly id:string;
}
export async function loadInteractiveDependencies(files: readonly InteractiveFile[], signal: AbortSignal, base: string, format: InteractiveFormat = "html", source?: string): Promise<{ files: InteractiveFile[]; fontCss: string; temporary?:MissingWorkComponents }> {
  const sources = files.filter(f => /^(?:text\/|application\/(?:json|xml|javascript|ecmascript))/u.test(f.mime)).map(f => new TextDecoder().decode(f.bytes)).join("\n");
  const components = optional.components.filter(item => item.triggers.some(trigger => sources.includes(trigger)) || item.id==="libmedia-1.3.1"&&format==="document"&&files.some(f=>previewKind(f.path,f.mime)==="video"));
  const fonts = manifest.fonts.filter(font => sources.includes(font.family) || sources.includes(font.family.replaceAll(" ", "+")));
  const allFonts: WorkFont[] = [...fonts, ...components.flatMap<WorkFont>(item => "fonts" in item ? item.fonts ?? [] : [])];
  const requests: { file: string; path: string; mime: string; aliases: readonly string[]; label: string; optional?: boolean }[] = [];
  const supplied = new Set(files.flatMap(file => file.aliases ?? []));
  if (format === "react") {
    requests.push({ file: "react-work.js", path: "__cloudig_dependencies__/react-work.js", mime: "text/javascript", aliases: ["cloudig-runtime:react"], label: "React work runtime" });
  }
  const imports = new Set<string>();
  if (format==="react") for(const match of sources.matchAll(/(?:\bfrom\s*|\bimport\s*|\brequire\s*\(\s*)["']([@\w./-]+)["']/gu)) imports.add(match[1]!);
  const cssAliases = manifest.bundles.find(b=>b.file==="libraries/document-math.css")?.aliases ?? [];
  const cssLinks = cssAliases.filter(url=>sources.includes(url)&&!supplied.has(url));
  const mathModule=imports.has("katex");
  if (format === "document" || format === "design-system" || format === "slides" || cssLinks.length || mathModule) {
    requests.push({ file: "libraries/document-math.css", path: "__cloudig_dependencies__/document-math.css", mime: "text/css", aliases: ["cloudig-runtime:document-math",...cssLinks,...(mathModule?["cloudig-runtime:react-math-css"]:[])], label: "Document math styles and fonts" });
  }
  if (format === "document" && /(?:^|\n)\s*`{3,}mermaid\b/u.test(sources)) {
    requests.push({ file:"document-preview.js",path:"__cloudig_dependencies__/document-preview.js",mime:"text/javascript",aliases:["cloudig-runtime:document-preview"],label:"Document diagrams" });
  }
  if(format==="document"&&files.some(f=>["audio","video"].includes(previewKind(f.path,f.mime)??"")))requests.push({file:"libraries/media-controls.css",path:"__cloudig_dependencies__/media-controls.css",mime:"text/css",aliases:["cloudig-runtime:media-controls-css"],label:"Media control styles"});
  if (format === "document" && files.some(f => /\.(pptx|xlsx|docx|pdf|glb)$/iu.test(f.path) || f.mime === "application/pdf" || f.mime === "model/gltf-binary")) {
    requests.push({ file:"file-preview.js",path:"__cloudig_dependencies__/file-preview.js",mime:"text/javascript",aliases:["cloudig-runtime:file-preview"],label:"File preview" });
    if (files.some(f => /\.pdf$/iu.test(f.path) || f.mime === "application/pdf")) requests.push({ file:"pdf-worker.mjs",path:"__cloudig_dependencies__/pdf-worker.mjs",mime:"text/javascript",aliases:["cloudig-runtime:pdf-worker"],label:"PDF worker" });
  }
  const visual = format === "html" && usesVisualizeHost(source);
  if (visual) {
    const aliases = (manifest.bundles.find(b=>b.file==="visualize-plot.js")?.aliases ?? [])
      .filter(alias => sources.includes(alias) && !supplied.has(alias));
    if (aliases.length) requests.push({file:"visualize-plot.js",path:"__cloudig_dependencies__/visualize-plot.js",mime:"text/javascript",aliases,label:"Observable Plot"});
  }
  for (const library of manifest.libraries) {
    const aliases = capturedDependencyAliases(sources, library.aliases).filter(alias => !supplied.has(alias));
    const icons = visual && library.package === "lucide" && /data-lucide|lucide\.createIcons/u.test(sources);
    const asModule = library.react_global && imports.has(library.package);
    if (!asModule && !icons && !aliases.some(alias => sources.includes(alias)) && !("formats" in library && library.formats.includes(format))) continue;
    if (asModule) aliases.push("cloudig-runtime:module/"+library.package+"/"+library.react_global);
    requests.push({ file: library.file, path: `__cloudig_dependencies__/${library.file}`, mime: "text/javascript", aliases, label: `${library.package} ${library.version}` });
  }
  for (const font of fonts) {
    requests.push({ file: font.file, path: `__cloudig_dependencies__/${font.file}`, mime: "font/ttf", aliases: [font.alias], label: font.family });
  }
  const needed: ComponentPart[] = [];
  const settings=await libraries(signal);
  const reserved=new Set([...supplied,...requests.flatMap(r=>r.aliases),...components.flatMap(c=>c.files.flatMap(f=>f.aliases))]);
  // Exact resource requests only. A URL in prose or a different query string
  // must not select an executable file or make a disabled file block a document.
  const references=new Set<string>();
  if(settings.libraries.length)for(const found of sources.matchAll(/(?:\b(?:src|href)\s*=\s*|\bfrom\s*|\bimport\s*(?:\(\s*)?)["'](https:\/\/[^"'\s]+)["']/giu))
    references.add(found[1]!.replaceAll("&amp;","&"));
  const more=settings.libraries.filter(c=>c.files.some(f=>f.aliases.some(a=>!reserved.has(a)&&references.has(a))));
  for (const component of [...components,...more]) {
    const bundled = component.delivery === "bundled";
    if (component.delivery==="on-demand" && !component.files.some(f => f.aliases.some(a => !supplied.has(a) && sources.includes(a)))) continue;
    if(settings.disabled.includes(component.id)||("enabled" in component && !component.enabled))throw new DisabledLibrary(component.id,component.name);
    for (const file of component.files) {
      const aliases = file.aliases.filter(alias => !supplied.has(alias));
      if (component.delivery==="on-demand" && (!file.aliases.length || aliases.length)) {
        const url = new URL(`../optional/${component.id}/${file.file}`, base);
        if (url.origin === "https://cloudig.local") needed.push({url:url.href, label:component.name, bytes:file.bytes});
      }
      if(!aliases.length)continue;
      // License files are installed alongside the component, but aren't passed
      // to an untrusted work as executable files.
      requests.push({ file: `${bundled ? "components/" : ""}${component.id}/${file.file}`, path: `__cloudig_optional__/${component.id}/${file.file}`, mime: file.mime, aliases, label: component.name, optional: !bundled });
    }
  }
  const temporary: ComponentPart[]=[];
  if (needed.length) {
    const missing = await mapInteractiveAssets(needed, signal, async part => {
      const response = await fetch(part.url, {method:"HEAD",signal});
      if (response.status === 404) return part;
      if (response.headers?.get?.("X-Cloudig-Delivery")==="session") temporary.push(part);
      if (!response.ok) throw new Error(`${part.label} · HTTP ${response.status}`);
    });
    const parts = missing.filter((part): part is ComponentPart => !!part);
    if (parts.length) throw new MissingWorkComponents([...parts,...temporary]);
  }
  const dependencies: InteractiveFile[] = await mapInteractiveAssets(requests, signal, async request => {
    const url = new URL(request.file, request.optional ? new URL("../optional/", base).href : base).href;
    const fetchFile = async () => {
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error(`${request.label} · HTTP ${response.status}`);
      return response.arrayBuffer();
    };
    const bytes = request.optional?await fetchFile():await readInteractiveAsset(url,signal,fetchFile);
    return { path: request.path, mime: request.mime, bytes, aliases: [...request.aliases] };
  });
  return { ...(temporary.length?{temporary:new MissingWorkComponents(temporary)}:{}), files: dependencies.filter(file => file.aliases?.length), fontCss: workFontCss(allFonts) };
}
