import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { platformImportGuides, guideImagePath } from '../src/ui/shell/pages/archiver/platform-import-guide-content.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = path.resolve(root, '../阅读器美术素材/功能文档截图');
const target = path.join(root, 'src/ui/shell/pages/archiver/assets/import-guide');
const savedManuscript = path.join(root, 'src/ui/documents/platform-import/zh-CN.txt');
const writing = process.argv.includes('--write');
const catalogOnly = process.argv.includes('--catalog-only');
assert(!(writing && catalogOnly), 'Choose either full asset sync or guide catalog only');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
if (writing) { await mkdir(target, { recursive: true }); await mkdir(path.dirname(savedManuscript), { recursive: true }); }
const entries = [];
for (const guide of platformImportGuides) for (const method of guide.methods) for (const step of method.steps) for (const n of step.figures) {
  const original = `${guide.imagePrefix ?? guide.name}导出-${String(n).padStart(2, '0')}.png`;
  const destination = path.join(target, path.basename(guideImagePath(guide, n)));
  const bytes = await readFile(path.join(source, original));
  if (writing) await copyFile(path.join(source, original), destination);
  assert.equal(sha(await readFile(destination)), sha(bytes), original);
  entries.push({ source: original, file: path.basename(destination), bytes: bytes.length, sha256: sha(bytes), width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) });
}
assert(entries.length && new Set(entries.map(e=>e.file)).size===entries.length);
// The published copy includes individually approved revisions. An image sync
// must never overwrite it using an older external draft.
const manifestPath = path.join(target, 'manifest.json');
const approved = JSON.parse(await readFile(manifestPath,'utf8'));
assert.equal(sha(await readFile(savedManuscript)),approved.manuscript_sha256,'Review changes to the published manuscript separately');
const scope=platformImportGuides.map(g=>g.id);
const guides=platformImportGuides.map(g=>({id:g.id,website:g.website??null,figures:g.methods.flatMap(m=>m.steps.flatMap(s=>s.figures)).length}));
const compare=(a,b)=>a.file.localeCompare(b.file,'en');
const sorted=entries.toSorted(compare);
if(catalogOnly) {
  assert.deepEqual(sorted, approved.entries.toSorted(compare));
  await writeFile(manifestPath,JSON.stringify({...approved,scope,guides},null,2)+'\n');
}
else if(writing) await writeFile(manifestPath,JSON.stringify({...approved,scope,guides,entries:sorted},null,2)+'\n');
else {
  assert.deepEqual(scope,approved.scope);
  assert.deepEqual(guides,approved.guides);
  assert.deepEqual(sorted,approved.entries.toSorted(compare));
}
console.log(JSON.stringify({ mode: writing ? 'write' : catalogOnly ? 'catalog' : 'check', guides: guides.length, images: entries.length, bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0), manuscript_sha256: approved.manuscript_sha256 }));
