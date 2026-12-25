import { platformImportGuides, guideImagePath } from './platform-import-guide-content.js';
import { importFileArt } from './platform-import-art.js';

export function appendGuideText(element, text) {
  // Emphasis only: never rewrite the author's text or insert explanations.
  for (const part of text.split(/(privacy\.openai\.com|Cloudig\\Inbox\\|conversations(?:-000|\*)?\.(?:json|zip)|chat-export-\*\.(?:json|zip)|manifest-\*\.json|OpenAI-export\.zip|User Online Activity|export_url|Download data|Export your data)/g)) {
    if (!part) continue;
    if (part === 'privacy.openai.com') {
      const link = element.ownerDocument.createElement('a'); link.href = 'https://privacy.openai.com/'; link.textContent = part;
      link.target = '_blank'; link.rel = 'noopener noreferrer'; link.dataset.guideWebsite = ''; element.append(link);
    } else if (/^(?:Cloudig\\|conversations|chat-export-|manifest-|OpenAI-export|User Online Activity|export_url|Download data|Export your data)/.test(part)) {
      const strong = element.ownerDocument.createElement('strong'); strong.textContent = part; element.append(strong);
    } else element.append(element.ownerDocument.createTextNode(part));
  }
}

export function mountPlatformImportGuide({ host, platform, language, onBack }) {
  const document = host.ownerDocument, controller = new AbortController();
  const view = document.createElement('section'); view.className = 'archiver-import-guide'; view.dataset.importGuide = platform;
  host.append(view);
  let current = platform, locale = language, zoom = null;
  const positions = new Map();
  const lastGuide = new Map();
  const en = () => locale === 'en';
  function closeZoom() { const closing = zoom; zoom = null; if (closing) { closing.close?.(); closing.remove(); } }
  function remember() { positions.set(current, view.querySelector('[data-guide-scroll]')?.scrollTop ?? 0); }
  function render() {
    closeZoom();
    const guide = platformImportGuides.find(item => item.id === current);
    if (!guide) throw new Error('Platform guide unavailable');
    lastGuide.set(guide.group, current);
    view.dataset.importGuide = current; view.replaceChildren();
    const header = document.createElement('header'); header.className = 'archiver-guide-heading';
    const title = document.createElement('h1'); title.textContent = en() ? `${guide.name} · Import Guide` : `${guide.name} · 平台文件导入指南`;
    const back = document.createElement('button'); back.type = 'button'; back.className = 'cloudig-button cloudig-button-filled'; back.dataset.guideBack = '';
    back.textContent = en() ? 'Back to Import' : '返回导入'; header.append(title, back);
    const nav = document.createElement('nav'); nav.setAttribute('aria-label', en() ? 'Platform guides' : '平台指南');
    const groups = document.createElement('div'); groups.className = 'archiver-guide-groups';
    for (const [group, label] of [['official', en() ? 'Official exports' : 'AI 平台官方导出'], ['agent', 'Agent Tool']]) {
      const button = document.createElement('button'); button.type = 'button'; button.dataset.guideGroup = group;
      button.textContent = label; button.setAttribute('aria-pressed', String(guide.group === group)); groups.append(button);
    }
    const tabs = document.createElement('div'); tabs.className = 'archiver-guide-platforms';
    for (const item of platformImportGuides.filter(g => g.group === guide.group)) {
      const button = document.createElement('button'); button.type = 'button'; button.dataset.guidePlatform = item.id;
      button.textContent = item.name; button.setAttribute('aria-pressed', String(item.id === current)); tabs.append(button);
    }
    nav.append(groups, tabs);
    const body = document.createElement('div'); body.className = 'archiver-guide-scroll'; body.dataset.scrollRegion = ''; body.dataset.guideScroll = '';
    if (guide.group === 'official' && !guide.methods.some(m => m.steps.some(step => step.figures.length))) {
      const file = document.createElement('div'); file.className = 'archiver-guide-file';
      const name = document.createElement('code'), label = document.createElement('strong'), icon = document.createElement('img');
      icon.src = `/assets/platforms/${guide.icon}`; icon.alt = '';
      label.textContent = en() ? 'File to import' : '要导入的文件';
      name.textContent = guide.file;
      file.innerHTML = importFileArt(guide.file.endsWith('.zip'));
      file.prepend(icon, label); file.append(name);
      body.append(file);
    }
    if (guide.shortcut) {
      const info = document.createElement('p'); info.className = 'archiver-guide-shortcut';
      appendGuideText(info, guide.shortcut[en() ? 'en' : 'zh']); body.append(info);
    }
    for (const [methodIndex, method] of guide.methods.entries()) {
      const section = document.createElement('section'); section.className = 'archiver-guide-method';
      if (method.title) { const h2 = document.createElement('h2'); h2.textContent = method.title[en() ? 1 : 0]; section.append(h2); }
      if (methodIndex === 0 && guide.website && !guide.websiteInline) {
        const website = document.createElement('p'), link = document.createElement('a'); website.className = 'archiver-guide-website';
        website.append(document.createTextNode(en() ? 'Sign in: ' : '登录网站：'));
        link.href = guide.website; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.dataset.guideWebsite = ''; link.textContent = guide.website;
        website.append(link); section.append(website);
      }
      const steps = document.createElement('ol'); steps.className = 'archiver-guide-steps';
      for (const step of method.steps) {
        const item = document.createElement('li'), text = document.createElement('p'); text.dataset.guideStep = '';
        appendGuideText(text, step[en() ? 'en' : 'zh']); item.append(text);
        for (const figure of step.figures) {
          const image = document.createElement('img'), button = document.createElement('button');
          image.src = guideImagePath(guide, figure); image.alt = `${guide.name} · ${en() ? 'Figure' : '图'} ${String(figure).padStart(2, '0')}`;
          button.type = 'button'; button.className = 'archiver-guide-image'; button.dataset.guideZoom = String(figure);
          button.title = en() ? 'Enlarge image' : '放大图片'; button.setAttribute('aria-label', `${button.title} · ${image.alt}`);
          button.append(image); item.append(button);
        }
        steps.append(item);
      }
      section.append(steps); body.append(section);
    }
    if (guide.defaultPaths?.length) {
      const paths = document.createElement('section'); paths.className = 'archiver-guide-paths';
      const label = document.createElement('h2'); label.textContent = en() ? 'Default folders' : '默认目录';
      const hint = document.createElement('p'); hint.textContent = en() ? 'Paste a path into the File Explorer address bar.' : '复制路径，粘贴到文件资源管理器的地址栏。';
      paths.append(label, hint);
      for (const path of guide.defaultPaths) {
        const row = document.createElement('div'), code = document.createElement('code'), copy = document.createElement('button');
        code.textContent = path; copy.type = 'button'; copy.dataset.guideCopy = ''; copy.textContent = en() ? 'Copy path' : '复制路径';
        copy.setAttribute('aria-label', copy.textContent + ' ' + path);
        row.append(code, copy); paths.append(row);
      }
      const status = document.createElement('span'); status.setAttribute('role','status'); paths.append(status);
      body.append(paths);
    }
    view.append(header, nav, body); body.scrollTop = positions.get(current) ?? 0;
  }
  view.addEventListener('click', async event => {
    if (event.target.closest('[data-guide-back]')) { onBack(); return; }
    const group = event.target.closest('[data-guide-group]')?.dataset.guideGroup;
    const id = event.target.closest('[data-guide-platform]')?.dataset.guidePlatform;
    if (group || id) {
      remember();
      current = id ?? lastGuide.get(group) ?? platformImportGuides.find(g => g.group === group).id;
      render();
      view.querySelector(group ? `[data-guide-group="${group}"]` : `[data-guide-platform="${current}"]`).focus({ preventScroll: true });
      return;
    }
    const copy = event.target.closest('[data-guide-copy]');
    if (copy) {
      const code = copy.previousElementSibling, status = view.querySelector('.archiver-guide-paths [role=status]');
      try {
        await document.defaultView.navigator.clipboard.writeText(code.textContent);
        status.textContent = en() ? 'Path copied.' : '已复制路径。';
      } catch {
        if (!code.isConnected) return;
        document.getSelection()?.selectAllChildren(code);
        status.textContent = en() ? 'Copy failed. Press Ctrl+C to copy the selected path.' : '复制失败，请按 Ctrl+C 复制选中的路径。';
      }
      return;
    }
    const imageButton = event.target.closest('[data-guide-zoom]');
    if (!imageButton) return;
    closeZoom();
    const dialog = document.createElement('dialog'); dialog.className = 'archiver-guide-lightbox'; dialog.dataset.guideLightbox = '';
    const heading = document.createElement('header'), label = document.createElement('span'), close = document.createElement('button');
    label.textContent = imageButton.querySelector('img').alt;
    close.type = 'button'; close.className = 'cloudig-button cloudig-button-filled'; close.textContent = en() ? 'Close' : '关闭'; close.dataset.guideZoomClose = '';
    heading.append(label, close);
    const scroll = document.createElement('div'); scroll.dataset.scrollRegion = ''; scroll.className = 'archiver-guide-lightbox-scroll';
    scroll.append(imageButton.querySelector('img').cloneNode(true)); dialog.append(heading, scroll); host.append(dialog); zoom = dialog;
    dialog.setAttribute('aria-label', label.textContent);
    close.addEventListener('click', closeZoom, { signal: controller.signal });
    dialog.addEventListener('close', () => { dialog.remove(); if (zoom === dialog) zoom = null; imageButton.focus({ preventScroll: true }); }, { once: true });
    dialog.addEventListener('click', event => { if (event.target === dialog) { const r = dialog.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) closeZoom(); } });
    dialog.showModal();
  }, { signal: controller.signal });
  render(); view.querySelector('[data-guide-back]').focus({ preventScroll: true });
  return { updateLanguage(next) { if (next === locale) return; remember(); locale = next; render(); }, cleanup() { closeZoom(); controller.abort(); view.remove(); } };
}
