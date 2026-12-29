// One compiler for full builds and compatibility updates. This CLI only
// prepares binaries from a clean baseline. The caller reviews and signs separately.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, cp, lstat, mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildV1BookmarkPackage } from './build-v1-bookmark-package.mjs';
import { currentBookmarkletBuildTargets } from './build-current-bookmarklets.mjs';
import { baselineId, checkHost, slots } from './build-compatibility-update.mjs';
import { hashInputs } from './v1-release-preflight.mjs';

export async function bundleComponents(repository, programPayloadRoot) {
  // Bundled CommonJS dependencies (notably yauzl) still require Node built-ins.
  // Keep the runtime self-contained while providing require in both ESM entries.
  const nodeEsmBanner = { js: 'import { createRequire as cloudigCreateRequire } from "node:module"; const require = cloudigCreateRequire(import.meta.url);' };
  const engine = await build({
    entryPoints: [path.join(repository, "src", "engine", "main.mts")],
    bundle: true,
    outfile: path.join(programPayloadRoot, "engine", "engine.mjs"),
    format: "esm",
    banner: nodeEsmBanner,
    legalComments: "linked",
    metafile: true,
    minify: true,
    platform: "node",
    sourcemap: false,
    target: ["node20.19"]
  });

  const parserWorker = await build({
    entryPoints: [path.join(repository, "src/app/parser/record-worker-entry.mts")],
    bundle: true, outfile: path.join(programPayloadRoot, "engine/record-parser-worker.mjs"),
    format: "esm", banner: nodeEsmBanner, legalComments: "linked", metafile: true, minify: true,
    platform: "node", sourcemap: false, target: ["node20.19"]
  });

  const renderer = await build({
    entryPoints: [path.join(repository, "src", "ui", "shared", "conversation-renderer", "browser-entry.mts")],
    bundle: true,
    outdir: path.join(programPayloadRoot, "web", "runtime"),
    entryNames: "conversation-renderer",
    assetNames: "assets/[name]-[hash]",
    format: "iife",
    globalName: "CloudigConversationRenderer",
    legalComments: "linked",
    loader: { ".ttf": "file", ".woff": "file", ".woff2": "file" },
    metafile: true,
    minify: true,
    platform: "browser",
    sourcemap: false,
    target: ["chrome120"]
  });
  return { engine, parserWorker, renderer };
}

async function prepare(baseDir, destDir) {
  assert(baseDir && destDir, 'Expected the original unsigned payload and a fresh staging directory');
  const root=await realpath('.'), base=await realpath(baseDir);
  const parent=await realpath(path.dirname(destDir)), dest=path.resolve(destDir);
  assert.equal(parent,path.dirname(dest));
  assert(parent.startsWith(root+path.sep) && base.startsWith(root+path.sep));
  assert(!dest.startsWith(base+path.sep) && ['tmp','tests/private','artifacts'].some(p=>dest.startsWith(path.join(root,p)+path.sep)));
  const read=async file=>JSON.parse(await readFile(file,'utf8'));
  const sha=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
  const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
  const commit=git('rev-parse','HEAD');
  const stamp='app/build-provenance.json',runtime='app/runtime-lock.json';
  const prior=await read(path.join(base,stamp)), lock=await read(path.join(base,runtime));
  const product=(await read('release/v1-preflight-spec.json')).product.version;
  assert.equal(prior.product,product);
  assert(prior.source.working_tree_clean && prior.compatibility_pin_sha256===await sha('release/compatibility-public.pem'));
  const parentId=baselineId(base);
  assert.deepEqual((await readdir(base)).sort(),['Cloudig.exe','LICENSE','NOTICE.md','app','bookmarks','docs']);
  const files=['src','package-lock.json','package.json','release/compatibility-slots.json','release/compatibility-public.pem',
    'scripts/build-v1-components.mjs','scripts/build-v1-bookmark-package.mjs','scripts/bookmarklet-targets.mjs',
    'scripts/archive-bookmarklet-targets.mjs','scripts/bookmarklet-layout.mjs','scripts/bookmark-package-policy.mjs',
    'scripts/build-current-bookmarklets.mjs','BOOKMARKLET_CHANGELOG.md',...currentBookmarkletBuildTargets.map(t=>'bookmarklets/'+t.min)];
  const fingerprint=()=>hashInputs(root,files,{excludeNativeBuildOutputs:true});
  const inputs=fingerprint(), clean=!git('status','--porcelain');
  await mkdir(dest);
  await cp(base,dest,{recursive:true,filter:async file=>{
    const rel=path.relative(base,file).replaceAll('\\','/');
    if (rel==='bookmarks'||rel===stamp||rel===runtime)return false;
    assert(!(await lstat(file)).isSymbolicLink(),'Unexpected link in base');
    return true;
  }});
  const set=await buildV1BookmarkPackage(path.join(dest,'bookmarks'));
  const builds=await bundleComponents(root,path.join(dest,'app'));
  for(const bundle of Object.values(builds))
    assert(!Object.keys(bundle.metafile.inputs).some(f=>/^https?:/iu.test(f)));
  await copyFile('src/adapters/parser/contracts/parser-history.json',path.join(dest,'app/web/shared/parser-history.json'));
  await copyFile('src/ui/shell/pages/reader/reader-conversation.js',path.join(dest,'app/web/pages/reader/reader-conversation.js'));
  lock.bookmarks.set=set.bookmark_set_version;
  const put=async(file,data)=>writeFile(path.join(dest,file),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
  await put(runtime,lock);
  assert.equal(fingerprint().aggregate_sha256,inputs.aggregate_sha256,'Component inputs changed');
  assert.equal(commit,git('rev-parse','HEAD'));
  await put(stamp,{...prior,inherited_host:{source:prior.source,inputs:prior.inputs,baseline:parentId,sha256:await sha(path.join(base,stamp))},
    source:{commit,commit_time:git('show','-s','--format=%cI',commit),working_tree_clean:clean&&!git('status','--porcelain')},
    inputs:{file_count:inputs.file_count,total_bytes:inputs.total_bytes,aggregate_sha256:inputs.aggregate_sha256},
    bookmarks:{...prior.bookmarks,set:set.bookmark_set_version,manifest_sha256:await sha(path.join(dest,'bookmarks/bookmark-package.json'))}});
  checkHost(base,dest);
  const changes=[];
  for(const file of slots) if(await sha(path.join(base,file))!==await sha(path.join(dest,file))) changes.push(file);
  console.log({base:parentId,target:baselineId(dest),set:set.bookmark_set_version,changes});
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) await prepare(...process.argv.slice(2));
