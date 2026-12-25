import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import MarkdownIt from 'markdown-it';
import policy from '../release/v1-preflight-spec.json' with { type: 'json' };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const markdown = new MarkdownIt({ html: false });
const hash = text => createHash('sha256').update(text).digest('hex');
const headings = [
  ['preamble', '序言', 'Preamble'],
  ['grant', '授权', 'Grant'],
  ['attribution', '一、署名', '1. Attribution'],
  ['commercial', '二、流通与禁止商业销售', '2. Circulation and the Ban on Commercial Sales'],
  ['malicious', '三、不欢迎强权势者恶意使用', '3. Malicious Use by the Mightful Is Not Welcome'],
  ['disclaimer', '免责', 'Disclaimer'],
  ['version', '文本与版本', 'Text and Version'],
  ['copyright', '关于版权', 'On Copyright'],
];

// LICENSE is a plain-text publication. Preserve literal numbering, punctuation and line breaks.
export function compileLicense(source, notice) {
  assert.equal(hash(source), policy.license_sha256, 'Expected the complete approved ChenXing Edition of LICENSE');
  const languages = {}, titles = [], escape = markdown.utils.escapeHtml;
  const parts = source.trimEnd().split('\n\n\n');
  assert.equal(parts.length, 2);
  for (const [i, language] of ['zh-CN', 'en'].entries()) {
    const [header, byline, ...paragraphs] = parts[i].split('\n\n');
    const [title, id] = header.split('\n'), [versionLine, attribution] = byline.split('\n');
    assert.equal(id, 'JOG-1.2');
    titles.push(title);
    const sections = [], html = [];
    let list = false;
    for (const text of paragraphs) {
      const heading = headings[sections.length];
      const item = sections.at(-1)?.id === 'license-commercial' && /^[1-3]\. /u.test(text);
      if (list && !item) html.push('</ol>');
      if (!list && item) html.push('<ol>');
      list = item;
      if (heading && heading[i + 1] === text) {
        const key = 'license-' + heading[0], rank = sections.length >= 2 && sections.length <= 4 ? 3 : 2;
        sections.push({ id: key, label: text, rank, value: 'core' });
        const tag = 'h' + (rank + 1);
        html.push('<' + tag + ' id="' + key + '">' + escape(text) + '</' + tag + '>');
      } else {
        const tag = list ? 'li' : 'p';
        html.push('<' + tag + (html.length === 1 ? ' class="license-opening"' : '') + '>' + escape(text).replaceAll('\n', '<br>') + '</' + tag + '>');
      }
    }
    assert.equal(sections.length, headings.length);
    languages[language] = { versionLine, attribution, html: html.join('\n'), sections };
  }
  return { format: 'cloudig/license-publication/2', id: 'JOG-1.2', version: '1.2', date: '2026-12-21', titles,
    source_sha256: hash(source), full_text: source, languages, notice: { source_sha256: hash(notice), html: markdown.render(notice), full_text: notice } };
}

export async function licensePublication() {
  return compileLicense(await readFile(path.join(root, 'LICENSE'), 'utf8'), await readFile(path.join(root, 'NOTICE.md'), 'utf8'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = path.join(root, 'src/ui/shell/pages/document/content/license.json');
  const output = JSON.stringify(await licensePublication()) + '\n';
  if (process.argv.includes('--check')) assert.equal(await readFile(file, 'utf8'), output, 'Rebuild LICENSE publication');
  else await writeFile(file, output);
  console.log(`${process.argv.includes('--check') ? 'checked' : 'built'} LICENSE: unchanged bilingual original and NOTICE`);
}
