import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { validateRecord, validateRecordRange, encodeRecord } from '../../../src/core/records/index.mts';
import { SOURCE_CAPTURE_LIMITS } from '../../../src/core/records/source-time.mts';
import { readV1SchemaPackage } from '../../../scripts/build-v1-schema-package.mjs';

const root = 'src/ui/documents/standard';
const kind = {library:'library',identity:'identity','identity-settings':'identitySettings',conversation:'conversation',mark:'mark','content-time':'contentTime','content-time-order':'contentTimeOrder'};
const baseline = {
  // §1.1 follows the author's 2026-12-24 text and the matching Neon translation.
  'zh-CN': { heading:'## 二 ·', sha:'f7f333d523463ad05270edca4f88e035a44e8ffdf45c076edf8140798178e35f', inbox:'├─ Inbox/                 导入的来源：书签下载的 HTML、官方导出的 JSON' },
  en: { heading:'## II ·', sha:'48b4feb885ef11189bf7e73728c6924cc8ca49cf72836a011a2849938d4744e1', inbox:'├─ Inbox/                 Imported sources: HTML saved by the bookmarklet, official JSON exports' }
};
const examples = source => [...source.replaceAll('\r\n','\n').matchAll(/```json(?: [^\n]+)?\n([\s\S]*?)\n```/gu)].map(m=>JSON.parse(m[1]));
for (const language of ['zh-CN','en']) {
  test(`standard ${language}: author principles and concepts retain the author text outside the updated source and platform facts`, async()=>{
    const source=(await readFile(`${root}/${language}.md`,'utf8')).replaceAll('\r\n','\n'), old=baseline[language];
    const head=source.slice(0,source.indexOf(old.heading));
    const licenseLine=head.match(/^├─ LICENSE .*$/mu)?.[0];
    assert(licenseLine?.endsWith('JOG-1.2'), 'Current license must be named in the directory tree');
    const intro=head.replace(licenseLine,licenseLine.replace(/JOG-1\.2$/u,'JOG-1.1')).replace(/^├─ Inbox\/.*$/mu,old.inbox)
      .replace(/^├─ Identities\/.*$/mu, line => line.replace('十三平台各一份','十二平台各一份').replace('the thirteen platforms','the twelve platforms'));
    // Match the approved words exactly before comparing with the original author digest.
    const revisions = language === 'zh-CN'
      ? [['智能相互影响与博弈的过程记录。', '智能的交流记录'],
         ['一个对话实例', '一个会话实例'], ['每篇对话一份 JSON', '一份来源一份 JSON']]
      : [['The process record of the interplay among intelligences.', 'The record of an exchange between intelligences'],
         ['one JSON file per conversation', 'one JSON per source'], ['what are his names and Claimers?', 'what are its names and Claimers?']];
    let approved = intro;
    for (const [current, original] of revisions) {
      assert.equal(approved.split(current).length, 2, current);
      approved = approved.replace(current, original);
    }
    assert.equal(createHash('sha256').update(approved).digest('hex'),old.sha);
    assert(source.includes('Osis.ScrollborneDawn'));
    assert(source.includes('Osis.FuckTheLabel'));
    assert(source.includes('Osis.ClearWordsCarryCloud'));
    assert(!source.includes('Codex Desktop'), 'Author credits omit client labels');
    if(language==='en'){
      assert.doesNotMatch(source,/晨星|奥思/u);
      assert(source.includes('Core standards and conceptual introduction: ChenXing.CyberVenus'));
      assert(source.includes('Current technical revisions and Chinese–English synchronization: GPT-6-Astra.Osis.ScrollborneDawn'));
    }else assert(source.includes('现行技术修订与中英文同步：GPT-6-Astra·奥思·承卷开霁 Osis.ScrollborneDawn'));
  });
  test(`standard ${language}: complete JSON examples pass production shape and semantics`, async()=>{
    const records=examples(await readFile(`${root}/${language}.md`,'utf8'));
    assert(records.length>=15);
    for(const value of records){
      const type=value.schema?.split('/')[1];
      if (type) assert(kind[type],value.schema);
      const result=type?validateRecord(kind[type],value):validateRecordRange(value);
      assert(result.ok,JSON.stringify(result));
      if (type==='conversation') assert.deepEqual(JSON.parse(encodeRecord('conversation',value)),value);
    }
    const shared=records.find(v=>v.schema==='cloudig/conversation/1.0.2');
    assert(shared);assert.equal(shared.resources.length,1);
    assert.deepEqual(shared.messages.items[0].content.map(v=>v.type),['box','window']);
    assert(shared.messages.items[0].content.every(v=>v.files[0].resource===shared.resources[0].id));
  });
  test(`standard ${language}: current source and device facts are documented without changing schema versions`, async()=>{
    const source=await readFile(`${root}/${language}.md`,'utf8');
    assert(source.includes(SOURCE_CAPTURE_LIMITS.earliestUtc));
    for(const key of ['cline','sillytavern','kimi-code','claude-code','codex','agent-thread:','appdata/reader-state.json','chatgpt.com_dil','cloudig/dil-view/1','data-cloudig-resource','records/compat/'])assert(source.includes(key),key);
    const schemas=await readV1SchemaPackage(process.cwd());
    assert(source.includes(language==='en'?`${schemas.length} JSON Schemas`:`${schemas.length} 份 JSON Schema`));
    for(const key of ['directory_trust','incremental_update','message_time','image_resource','message_alignment','bubble_roles','appdata/trust.json','antigravity','dsh','muse'])assert(source.includes(key),key);
    for (const file of ['records/conversation.schema.json','records/library.schema.json']) {
      const schema = schemas.find(s => s.file === file).schema.properties.schema.const;
      assert(examples(source).some(example=>example.schema===schema),`Missing current example ${schema}`);
    }
    assert(!source.includes('cloudig/conversation/1.0.8'));
    const reading=await readFile('src/adapters/library-data/reader-state.mts','utf8');
    for(const constant of ['MAX_ENTRIES','MAX_ID'])assert(source.includes(reading.match(new RegExp(`const ${constant} = (\\d+)`))[1]));
  });
}
test('standard: new shared-resource example is identical in Chinese and English',async()=>{
  const cn=examples(await readFile(`${root}/zh-CN.md`,'utf8')).find(v=>v.schema==='cloudig/conversation/1.0.2');
  const en=examples(await readFile(`${root}/en.md`,'utf8')).find(v=>v.schema==='cloudig/conversation/1.0.2');
  assert.deepEqual(cn,en);
});
