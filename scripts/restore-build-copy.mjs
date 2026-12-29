// Local testing only. Never assemble a program from a live Library or an updated app.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmdirSync, writeFileSync } from 'node:fs';
import { moveComponent } from './v1-program-install.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const managed = ['app', 'bookmarks', 'docs', 'NOTICE.md', 'LICENSE', 'Cloudig.exe'];
const sha = b => createHash('sha256').update(b).digest('hex');
function plain(p) {
  assert(p.startsWith(root + path.sep));
  for (let f = p; f !== path.dirname(root); f = path.dirname(f)) {
    const info = lstatSync(f, { throwIfNoEntry: false });
    assert(!info?.isSymbolicLink(), 'Linked workspace path: ' + f);
    if (f === path.resolve(root)) break;
  }
  return p;
}
function member(key) {
  const parts = key.split('/');
  assert(managed.includes(parts[0]) && parts.every(p => p && p !== '.' && p !== '..' && !/[:\\\0]|[. ]$/u.test(p)));
  return key;
}
function slot(name) {
  assert(name === 'payload' || /^compatibility-(demo|online)-[0-9]+$/u.test(name));
  const desktop = name === 'payload';
  const parent = plain(path.join(root, desktop ? 'artifacts/v1-desktop' : 'tests/private/' + name));
  return { desktop, dest: plain(path.join(parent, desktop ? 'payload' : 'host')), parts: plain(path.join(parent, 'retired-program')) };
}
function source(release) {
  assert(/^\d+\.\d+\.\d+\/rc\d+$/u.test(release));
  const dir = path.join(root, 'releases', release);
  const read = file => readFileSync(plain(path.join(dir, file)));
  const raw = read('SHA256-before-signing.json');
  const manifest = JSON.parse(raw), published = JSON.parse(read('github-publication.json'));
  assert.equal(published.status, 'published-and-verified');
  assert.equal(published.tag, 'v' + manifest.product_version);
  assert.equal(manifest.product_version, release.split('/')[0]);
  assert.equal(manifest.unsigned_backup.path, 'Cloudig-' + manifest.product_version + '-unsigned-backup.zip');
  const entries = new Map(manifest.files.map(f => [member(f.path), f]));
  assert.equal(entries.size, manifest.file_count);
  assert.equal(entries.size, manifest.files.length);
  return { entries, receipt: sha(raw), backup: manifest.unsigned_backup, read };
}

// Capture differing bytes only. Does not retire files or change any existing recipe.
function snapshot(name, release) {
  const { desktop, dest, parts } = slot(name);
  const { entries, receipt } = source(release);
  const delta = {};
  assert(!existsSync(parts));
  if (desktop) assert.deepEqual(readdirSync(dest).sort(), [...managed].sort());
  function visit(key) {
    const p = path.join(dest, key);
    const info = lstatSync(p);
    if (info.isDirectory()) return readdirSync(p).forEach(child => visit(key + '/' + child));
    assert(info.isFile() && entries.has(key), 'Unexpected file: ' + key);
    const bytes = readFileSync(p), hash = sha(bytes);
    if (hash !== entries.get(key).sha256) {
      assert(!desktop, 'Payload differs from the build frozen for signing');
      delta[key] = hash;
      mkdirSync(parts, { recursive: true });
      if (!existsSync(path.join(parts, hash))) writeFileSync(path.join(parts, hash), bytes, { flag: 'wx' });
    }
    entries.delete(key);
  }
  managed.forEach(visit);
  assert.equal(entries.size, 0);
  mkdirSync(parts, { recursive: true });
  writeFileSync(path.join(parts, 'receipt.json'), JSON.stringify({ name, release, receipt, delta }, null, 2) + '\n', { flag: 'wx' });
  console.log(name, 'different files:', Object.keys(delta).length);
}

export async function restoreBuildCopy(name = 'payload') {
  const { desktop, dest, parts } = slot(name);
  if (desktop && (existsSync(dest) || !existsSync(parts))) return;
  const live = managed.filter(key => existsSync(path.join(dest, key)));
  if (live.length === managed.length) return;
  assert.equal(live.length, 0, 'Partial workspace, refusing to mix builds');
  const recipe = JSON.parse(readFileSync(plain(path.join(parts, 'receipt.json'))));
  assert.equal(recipe.name, name);
  const { entries, receipt, backup, read } = source(recipe.release);
  assert.equal(receipt, recipe.receipt);
  for (const key of Object.keys(recipe.delta)) assert(!desktop && entries.has(key));
  if (desktop) {
    const current = readFileSync(plain(path.join(path.dirname(dest), 'app/app/build-provenance.json')));
    assert.equal(sha(current), entries.get('app/build-provenance.json').sha256, 'Build changed. Rebuild the desktop payload.');
  }
  const bytes = read(backup.path);
  assert.equal(bytes.length, backup.bytes);
  assert.equal(sha(bytes), backup.sha256);
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(bytes);
  assert.equal(Object.keys(zip.files).length, entries.size);
  const stage = plain(path.join(path.dirname(dest), '.program-restore'));
  // A prior lock/interruption can leave verified parts behind. Never activate extras.
  if (!existsSync(stage)) mkdirSync(stage);
  const pending = new Set();
  for (const key of entries.keys()) {
    const parts = key.split('/');
    for (let i = 1; i < parts.length; ++i) pending.add(parts.slice(0, i).join('/'));
  }
  function checkStage(prefix = '') {
    for (const e of readdirSync(path.join(stage, prefix), { withFileTypes: true })) {
      const key = prefix + e.name;
      if (e.isDirectory() && pending.has(key)) checkStage(key + '/');
      else assert(e.isFile() && entries.has(key), 'Unexpected recovery file: ' + key);
    }
  }
  checkStage();
  for (const [key, f] of entries) {
    const hash = recipe.delta[key] ?? f.sha256;
    assert(/^[a-f0-9]{64}$/u.test(hash));
    const file = path.join(stage, key);
    if (existsSync(file)) {
      assert.equal(sha(readFileSync(file)), hash, key);
      continue;
    }
    const data = hash === f.sha256 ? await zip.file('Cloudig/' + key).async('nodebuffer') :
      readFileSync(plain(path.join(parts, hash)));
    assert.equal(sha(data), hash, key);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, data, { flag: 'wx' });
  }
  // Keep the existing test data and offline feeds exactly where they are.
  if (desktop) await moveComponent(stage, dest, 24);
  else {
    const moved = [];
    try {
      for (const key of managed) {
        assert(!existsSync(path.join(dest, key)));
        await moveComponent(path.join(stage, key), path.join(dest, key), 24);
        moved.push(key);
      }
    } catch (error) {
      for (const key of moved.reverse()) await moveComponent(path.join(dest, key), path.join(stage, key));
      throw error;
    }
    rmdirSync(stage);
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , name, release] = process.argv;
  if (release) snapshot(name, release);
  else await restoreBuildCopy(name);
}
