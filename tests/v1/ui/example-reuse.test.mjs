import assert from 'node:assert/strict';
import { writeFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { messageDefinitions } from '../../../src/core/records/sequence.mts';
import test from 'node:test';
import { desktopCatalog, readEdition } from '../../../scripts/example-edition.mjs';
import { buildPlatformExamples, exampleBuildRoot } from '../../../scripts/build-platform-examples.mts';

test('a cold preview writes only its own catalog and counts current, nested and legacy definitions', async () => {
  const publicFile = 'src/ui/shell/pages/document/content/examples.json';
  const original = await readFile(publicFile);
  const sources = JSON.parse(original).examples;
  const item = sources.filter(e => e.profile === 'tree').sort((a,b) => a.html.bytes - b.html.bytes)[0];
  const base = path.resolve('tests/private');
  await mkdir(base, {recursive:true});
  const dir = await mkdtemp(path.join(base, 'example-build-'));
  const preview = {input:path.join(dir,'input'),output:path.join(dir,'output')};
  try {
    await mkdir(preview.input);
    const {index,unpack}=await readEdition(undefined,JSON.parse(original));
    await writeFile(path.join(preview.input,item.html.file),await unpack(index.files.find(f=>f.path===item.html.path)));
    await assert.rejects(buildPlatformExamples(false, {preview:{...preview,output:exampleBuildRoot}}), /inside tests/);
    const manifest = await buildPlatformExamples(false, {preview});
    const [row] = manifest.examples;
    assert.equal(row.html.sha256, item.html.sha256);
    const record = JSON.parse(await readFile(path.join(preview.output,row.record.path),'utf8'));
    assert(Array.isArray(record.messages));
    assert(row.messages > 0);
    assert.equal(row.messages, messageDefinitions(record).length);
    assert.deepEqual(await buildPlatformExamples(true, {preview}),manifest);
    assert.deepEqual(await readFile(publicFile),original);
    const items = [{id:'one'}, {id:'two'}, {id:'three'}];
    assert.deepEqual(messageDefinitions({messages:{items}}),items);
    const seq = [{id:'one',messages:[items[1]]},{branches:[[{ref:{id:'two'}}],[items[2]]]}];
    assert.deepEqual(messageDefinitions({messages:seq}).map(m=>m.id), ['one','two','three']);
  } finally {
    if (path.dirname(dir) === base) await rm(dir, {recursive:true});
  }
});

test('explicit reuse validates all existing source/HTML/JSON pairs without refreshing their identities or waterlines', async () => {
  const before = await desktopCatalog();
  const catalog = await readFile('src/ui/shell/pages/document/content/examples.json');
  const {index,transport} = await readEdition(undefined,before);
  assert.equal(index.files.length,before.examples.length*2);
  assert.deepEqual(transport,before.transport);
  assert.deepEqual(await desktopCatalog(),before);
  await assert.rejects(readEdition(undefined,{...before,transport:{...transport,sha256:'0'.repeat(64)}}));
  assert.deepEqual(await readFile('src/ui/shell/pages/document/content/examples.json'), catalog);
  await assert.rejects(buildPlatformExamples(false, { reuseExisting: true }), /only be verified/);
  await assert.rejects(buildPlatformExamples(true, { refreshFiles: ['Claude-全量-Artifacts.html'] }), /write operation/);
  await assert.rejects(buildPlatformExamples(false, { refreshFiles: ['missing.html'] }), /Unknown refresh source/);
});
