import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { load } from 'js-yaml';
import { PUBLIC_EXAMPLES_SITE, publicExampleRoute } from '../src/ui/shell/pages/document/examples-links.js';

// The URLs are stable. Resolve each excerpt and example from this build, never
// from a section index, a previous edition's ID or a private capture.
const guides = [
    ['chatgpt-branches', '导出 ChatGPT 对话树，切换分支阅读', 'Export ChatGPT conversations with all branches',
        'ChatGPT', 'ChatGPT-整树-Chat.html', '分支与阅读记忆', 'Branches and reading memory'],
    ['claude-offline', '离线阅读 Claude 对话与 Artifacts', 'Read Claude conversations and Artifacts offline',
        'Claude', 'Claude-整树-Artifacts.html', 'HTML 与采云', 'HTML and Cloudig'],
    ['gemini-export', '导出 Gemini 对话与 Canvas', 'Export Gemini conversations and Canvas',
        'Gemini', 'Gemini-全量-Canvas多模态.html', '对话导出', 'Exporting a Conversation'],
    ['cloudig-standard', '采云标准 · 核心概念', 'Cloudig Standard · Core concepts']
];
const languages = ['zh-CN', 'en'];
const file = (language, slug) => 'guides/' + language + '/' + slug + '.html';
const profile = 'https://github.com/ChenXing-CyberVenus';
function localText(lang, zh, en) {
    if (lang) return lang === 'en' ? en : zh;
    return '<span lang="zh-CN">' + zh + '</span><span lang="en">' + en + '</span>';
}
function community(lang = '') {
    return '<div class="cloudig-community"><a href="' + profile + '/Cloudig" rel="noreferrer">☆ GitHub Star</a>'
        + '<a href="' + profile + '" rel="noreferrer">' + localText(lang, '关注晨星', 'Follow ChenXing') + ' ↗</a></div>';
}
function author(lang = '') {
    const text = localText(lang, 'AI伦理哲学家、工程师——深思熟虑的激进。',
        'AI-sexual, ethicist, philosopher &amp; engineer — Thoughtfully Radical.');
    const links = '<div class="author-links"><a href="https://www.zhihu.com/people/ti-er-58" rel="noreferrer">'
        + localText(lang,'知乎','Zhihu') + '</a><a href="https://x.com/CX_CyberVenus" rel="noreferrer">X</a>'
        + '<a href="https://osis.blog/" rel="noreferrer">osis.blog</a></div>';
    const name = '<strong>晨星 ChenXing.CyberVenus</strong>';
    const body = '<p>' + text + '</p>' + links;
    return lang ? '<aside class="guide-author">' + name + body + '</aside>'
        : '<div class="site-author">' + community() + '<details><summary>' + name + '</summary>' + body + '</details></div>';
}
const esc = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const number = n => String(n).padStart(2, '0');
const block = (title, body) => '<section><h2>' + esc(title) + '</h2>' + body + '</section>';
function unique(items, label) {
    assert.equal(items.length, 1, 'Expected one guide source for ' + label);
    return items[0];
}
function section(source, name) {
    return unique(source.sections.filter(s => s.label.replace(/^(?:[\d.]+|[一二三四五六七八九十]+、)\s*/u, '') === name), name);
}
function standardExcerpt(source, english) {
    const sections = [...JSDOM.fragment(source.html).querySelectorAll('section.standard-section')];
    const find = title => unique(sections.filter(s => s.firstElementChild.textContent.trim() === title), title);
    const core = find(english ? '1.1 Core standards' : '1.1 核心标准');
    const credits = english ? [find('Authors of the Chinese Standard'), find('English Translation')] : [find('本文档作者')];
    return {
        article: core.outerHTML,
        description: core.querySelector('.standard-meaning p').textContent,
        credits: credits.map(c => c.outerHTML).join('')
    };
}
function platformExcerpt({ guide, tr, docs, catalog, doc }) {
    const [slug, , , platform, demo, zh, en] = guide;
    const { platforms, features, bookmark } = docs;
    const isTree = slug === 'chatgpt-branches';
    const intro = section(isTree ? features : bookmark, tr(zh, en));
    const instructions = JSDOM.fragment(intro.html);
    if (slug === 'gemini-export') {
        // Take the complete export procedure, without the separate screenshot appendix.
        const list = unique(instructions.querySelectorAll('ol'), intro.label);
        while (list.nextSibling) list.nextSibling.remove();
    }
    for (const a of instructions.querySelectorAll('a[data-document-target="platforms"]')) {
        a.setAttribute('href', doc('platforms'));
        a.removeAttribute('data-document-target');
    }
    const rows = catalog.examples.filter(e => e.platform_name === platform);
    const links = new Map(rows.map(e => [e.html.file, e.id]));
    assert.equal(links.size, rows.length, 'Duplicate example file for ' + platform);
    function example(name, action) {
        const hash = '#platforms/' + links.get(name) + '/' + action;
        assert(publicExampleRoute(hash), 'Missing or invalid public example for ' + name);
        return doc(hash.slice(1));
    }
    const primary = example(demo, 'reader');
    const table = JSDOM.fragment(section(platforms, platform).html);
    for (const link of table.querySelectorAll('a[data-example-file]')) {
        const name = link.dataset.exampleFile;
        link.setAttribute('href', example(name, 'view'));
        link.removeAttribute('data-example-file');
        links.delete(name);
    }
    assert.equal(links.size, 0, 'Examples absent from ' + platform + ' table: ' + [...links]);
    let description = instructions.querySelector('p').textContent.split('\n')[0];
    if (slug === 'gemini-export') {
        const limit = tr('Gemini 不支持分支。', 'Gemini does not support branches.');
        assert(table.textContent.includes(limit), 'Review Gemini branch support in the updated platform guide');
        description = [platform, ...Array.from(table.querySelectorAll('tbody tr td:first-child'), td => td.textContent), limit].join(' · ');
    }
    const author = tr('本文档作者', 'Authors of This Document');
    const profiles = section(platforms, tr('三类书签', 'Three Bookmarklet Profiles'));
    const html = fragment => [...fragment.children].map(e => e.outerHTML).join('');
    return {
        primary, description,
        article: block(intro.label, html(instructions))
            + block(platforms.title + ' · ' + platform, section(platforms, tr('概览', 'Overview')).html + '<div class="examples">' + html(table) + '</div>')
            + block(profiles.label, profiles.html),
        credits: block(platforms.title, section(platforms, author).html)
            + (isTree ? block(features.title, section(features, author).html) : '<a href="' + doc('bookmark') + '">' + esc(bookmark.title) + '</a>')
    };
}

const previews = {
    home: [
        ['保存、整理、离线阅读 13 个平台的 AI 对话。查看中英文指南，在线试读公开范例。',
            '星夜阅览室中并排展示英文界面的交互函数图和采集原图。导出 AI 对话，离线阅读。']
    ],
    'chatgpt-branches': [
        ['用采云整树书签保存 ChatGPT 对话，在阅览室切换分支并恢复阅读位置。',
            '破晓阅览室打开 ChatGPT 分支对话，蓝色、紫色、橙色三根柱子依次降低。'],
        ['Export a full ChatGPT conversation tree, switch branches and return to your reading position in Cloudig.',
            'Cloudig Reader in Dawn displays a ChatGPT chart with three colored bars and an adjustable parameter.']
    ],
    'claude-offline': [
        ['把 Claude 对话与可取得的 Artifacts 保存到本地，在采云中离线阅读。',
            '星夜阅览室里的 Claude 作品窗口显示一周的橙色柱状图，可切换版本。'],
        ['Save Claude chats and available Artifacts locally, then read them offline in Cloudig.',
            'Cloudig Reader in StarNight shows the first version of a Claude artifact with a weekly bar chart.']
    ],
    'gemini-export': [
        ['导出 Gemini 对话，试读包含图表、交互作品与 Canvas 文稿的公开范例。',
            '破晓阅览室里的 Gemini Canvas 作品用蓝色曲线比较复利与单利。'],
        ['Export a Gemini conversation and explore a public example with charts, interactive tools and Canvas documents.',
            'In Dawn, a Gemini Canvas calculator shows compound and simple interest above three sliders.']
    ],
    'cloudig-standard': [
        ['阅读采云标准的七项核心概念，了解 AI 对话、身份、时间、形貌和标记如何记录。',
            '星夜版采云展示英文《采云标准》中的一段对话，金色批注落在原句上。'],
        ['Explore seven Cloudig concepts for recording AI conversations, including identity, style, time and marks.',
            'Cloudig Standard in StarNight, showing a discussion with portraits and highlighted passages.']
    ]
};
function sharing(slug, lang, url, title, image) {
    const english = lang === 'en';
    const [description, alt] = previews[slug][english ? 1 : 0];
    const tags = {
        'og:type': slug === 'home' ? 'website' : 'article',
        'og:site_name': '采云 Cloudig', 'og:locale': english ? 'en_US' : 'zh_CN',
        'og:url': url, 'og:title': title, 'og:description': description,
        'og:image': image, 'og:image:secure_url': image, 'og:image:type': 'image/jpeg',
        'og:image:width': '1200', 'og:image:height': '630', 'og:image:alt': alt,
        'twitter:card': 'summary_large_image', 'twitter:title': title,
        'twitter:description': description, 'twitter:image': image, 'twitter:image:alt': alt
    };
    return Object.entries(tags).map(([key,value]) =>
        '<meta ' + (key.startsWith('og:') ? 'property' : 'name') + '="' + key + '" content="' + esc(value) + '">').join('\n');
}

export async function buildGuides({ index, base, siteRoot, catalog, put, cardImage }) {
    const read = name => readFile(path.join(siteRoot, name), 'utf8');
    const citation = load(await read('CITATION.cff'));
    const { product } = JSON.parse(await readFile(new URL('../release/v1-preflight-spec.json', import.meta.url), 'utf8'));
    assert.equal(citation.version, product.version, 'Update the Cloudig citation and its release date');
    assert.equal(citation.url, PUBLIC_EXAMPLES_SITE);
    const git = citation['repository-code'];
    const digest = createHash('sha256').update(await read('installer.js')).digest();
    const integrity = 'sha256-' + digest.toString('base64');
    const installerScript = prefix => '<script src="' + prefix + 'installer.js?v=' + digest.toString('hex').slice(0,16) + '" integrity="' + integrity + '"></script>';
    const guideScript = installerScript('../../');
    const license = (await read('LICENSE')).split(/\r?\n/u)[1];
    assert.match(license, /^JOG-\d+\.\d+$/u);
    const site = new URL(base, PUBLIC_EXAMPLES_SITE).href;
    const urls = [site];
    let menu = '<details class="guide-menu"><summary>阅读指南 · Guides</summary>';
    for (const lang of languages) {
        const english = lang === 'en';
        const tr = (zh, en) => english ? en : zh;
        const other = tr('en', 'zh-CN');
        const doc = topic => '../../?lang=' + lang + '#' + topic;
        const docs = {};
        for (const name of ['features', 'platforms', 'bookmark', 'standard']) {
            docs[name] = JSON.parse(await read('pages/document/content/' + name + '-' + lang + '.json'));
            assert.equal(docs[name].language, lang);
        }
        const label = tr('采云标准', 'Cloudig Standard');
        const jog = '<a href="' + doc('license') + '">' + license + '</a>'
            + '<a href="' + doc('roadmap/history-chronicle-66') + '">' + tr('采云史中的 JOG', 'JOG in Cloudig’s history') + '</a>'
            + '<a href="https://chenxing-cybervenus.github.io/JOG/chenxing/?lang=' + tr('zh', 'en') + '">'
            + tr('JOG 晨星版', 'JOG ChenXing Edition') + ' ↗</a>';
        menu += '<div lang="' + lang + '">';
        for (const [i, guide] of guides.entries()) {
            const [slug, zh, en, platform] = guide;
            const title = tr(zh, en);
            const rel = file(lang, slug);
            const canonical = site + rel;
            const headline = title + ' · ' + tr('采云 Cloudig', 'Cloudig');
            const image = site + await cardImage(lang + '-' + slug);
            urls.push(canonical);
            menu += '<a href="./' + rel + '" title="' + esc(title) + '">' + esc(title) + '</a>';
            const { primary, description, article, credits } = platform
                ? platformExcerpt({ guide, tr, docs, catalog, doc }) : standardExcerpt(docs.standard, english);
            const buttons = [
                tr('试读 ChatGPT 整树范例', 'Read the ChatGPT tree'), tr('试读 Claude Artifacts 范例', 'Read the Claude Artifacts example'),
                tr('试读 Gemini Canvas 范例', 'Read the Gemini Canvas example'), tr('阅读完整标准与批注', 'Read the full annotated standard')
            ];
            const nav = guides.map(([key, , , name], j) => '<a href="' + key + '.html"' + (j === i ? ' aria-current="page"' : '')
                + '><b>' + number(j+1) + '</b>' + (name || label) + '</a>').join('');
            const extras = platform
                ? [[doc('bookmark'), docs.bookmark.title], [doc('archive'), docs.features.title]]
                : [[git + '/tree/main/docs/docs/schemas', 'JSON Schema'], [doc('platforms'), docs.platforms.title]];
            const page = `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="script-src '${integrity}'; connect-src https://api.github.com/repos/ChenXing-CyberVenus/Cloudig/releases/latest; object-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(headline)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${canonical}">
${sharing(slug, lang, canonical, headline, image)}
${languages.map(l => '<link rel="alternate" hreflang="' + l + '" href="' + site + file(l, slug) + '">').join('\n')}
<link rel="icon" href="../../assets/welcome/OsisLogo-Simple.svg" type="image/svg+xml">
<link rel="stylesheet" href="../guide.css">
${guideScript}
</head>
<body>
<header><a class="brand" href="${doc('standard')}"><img src="../../assets/welcome/OsisLogo-Simple.svg" alt="" width="42" height="42">采云 Cloudig</a>
<div><a href="../${other}/${slug}.html" lang="${other}" hreflang="${other}">${tr('English', '中文')}</a>
<a href="${git}/releases" target="_blank" rel="noopener noreferrer">GitHub Releases</a>
<a class="guide-download" href="${git}/releases/latest" title="Cloudig · Windows" rel="noreferrer" data-site-download>${tr('下载采云', 'Download')} ↓</a></div></header>
<div class="layout">
<nav aria-label="${tr('阅读指南', 'Reading guides')}"><small>CLOUDIG · DOCUMENTATION</small><p>${tr('从云端带走<br>在此地长存', 'From the cloud.<br>Here to stay.')}</p>${nav}</nav>
<main><small>${number(i+1)} / ${number(guides.length)}　·　CLOUDIG　V${citation.version}</small>
<h1>${esc(title)}</h1>
<div class="guide-actions"><a class="cta" href="${primary || doc('standard')}">${buttons[i]}　↗</a>${community(lang)}</div>
${article.replaceAll('<table>', '<div class="scroller" role="region" tabindex="0" aria-label="' + (platform || label) + '"><table>').replaceAll('</table>', '</table></div>')}
<div class="links">${extras.map(([href, text]) => '<a href="' + href + '">' + esc(text) + ' ↗</a>').join('')}</div>
<details class="credits"><summary>${tr('原文与署名', 'Sources and credits')}</summary>${credits}</details>
${author(lang)}
</main></div>
<footer><span>${citation.authors.map(a=>a.name).join(' × ')} · ${esc(citation.title)} V${citation.version}</span>
<div class="links"><a href="../../CITATION.cff" download>${tr('引用软件', 'Cite software')}</a>${jog}<a href="${git}">GitHub ↗</a></div></footer>
</body></html>
`;
            // No scripts from excerpts, examples or page markup. Only the pinned
            // download action in the header is allowed; reading needs no JS.
            assert(!/<script|data-example-file|href="#(?:platform-catalog)?"/iu.test(page.replace(guideScript, '')), 'Unresolved or active guide content: ' + rel);
            await put(rel, page);
        }
        menu += '</div>';
    }
    menu += '<a href="./CITATION.cff" download>引用软件 · Cite Cloudig</a>'
        + '<a href="?lang=zh-CN#roadmap/history-chronicle-66">JOG · 采云史</a><a href="?lang=en#roadmap/history-chronicle-66">JOG · Cloudig History</a></details>';
    await put('sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + urls.map(url => '  <url><loc>' + url + '</loc></url>\n').join('') + '</urlset>\n');
    for (const marker of ['<!-- GUIDE_CANONICAL -->', '<!-- GUIDE_MENU -->', '<!-- SITE_AUTHOR -->', '<!-- INSTALLER_SCRIPT -->']) assert.equal(index.split(marker).length, 2);
    const homeCard = sharing('home','zh-CN',site,'采云 Cloudig · 保存与离线阅读 AI 对话', site + await cardImage('home'));
    return index.replace('<!-- GUIDE_CANONICAL -->', '<link rel="canonical" href="' + site + '">\n' + homeCard)
        .replace('<!-- INSTALLER_SCRIPT -->', installerScript('./'))
        .replace('<!-- GUIDE_MENU -->', menu).replace('<!-- SITE_AUTHOR -->', author());
}
