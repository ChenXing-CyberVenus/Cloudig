import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { observeAuxiliarySnapshot, writeAuxiliarySnapshot } from "../../../src/adapters/storage/auxiliary.mts";

test("auxiliary snapshots plateau and failed writes leave no owned temporary file", async () => {
  const base = path.join(process.cwd(), "tmp");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(path.join(base, "disk-lifecycle-"));
  const relative = "Data/Indexes/Catalog/snapshot.json";
  try {
    for (let index = 0; index < 24; index++) {
      const expected = await observeAuxiliarySnapshot(root, relative);
      assert.equal(await writeAuxiliarySnapshot(root, relative, Buffer.from(JSON.stringify({ index })), expected), "written");
      assert.deepEqual(await readdir(path.join(root, "Data/Indexes/Catalog")), ["snapshot.json"]);
    }
    assert.equal(await writeAuxiliarySnapshot(root, relative, Buffer.from("conflict"), undefined), "conflict");
    assert.deepEqual(await readdir(path.join(root, "Data/Indexes/Catalog")), ["snapshot.json"]);
    const directoryTarget = "Data/Indexes/Catalog/blocked.json";
    await mkdir(path.join(root, directoryTarget));
    await assert.rejects(writeAuxiliarySnapshot(root, directoryTarget, Buffer.from("failure"), undefined));
    assert.deepEqual((await readdir(path.join(root, "Data/Indexes/Catalog"))).sort(), ["blocked.json", "snapshot.json"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("desktop and exact EXE audit do not depend on unbounded system extraction", async () => {
  const project = await readFile("src/desktop/Cloudig.Desktop/Cloudig.Desktop.csproj", "utf8");
  assert.match(project, /<IncludeNativeLibrariesForSelfExtract>false<\/IncludeNativeLibrariesForSelfExtract>/u);
  assert.doesNotMatch(project, /<IncludeAllContentForSelfExtract>true/u);
  const audit = await readFile("scripts/run-v1-visual-matrix.mjs", "utf8");
  assert.match(audit, /DOTNET_BUNDLE_EXTRACT_BASE_DIR: auditExtractRoot/u);
  assert.match(audit, /await exit;/u);
  assert.match(audit, /rm\(auditExtractRoot,/u);
});

test("review retirement is limited to the inspected, complete, unchanged slot", {skip: process.platform !== "win32"}, async () => {
  const { hashInputs } = await import(pathToFileURL(path.resolve("scripts/v1-release-preflight.mjs")).href);
  await mkdir(path.resolve("tmp"), { recursive: true });
  const root = await mkdtemp(path.resolve("tmp", "audit-retire-"));
  const review = path.join(root, "artifacts/v1-visual-audit/review");
  const receipt = path.join(review, "visual-audit-matrix.json");
  const image = path.join(review, "welcome__dawn__zh-CN__1280x720.png");
  const finish = (digest: string, ...extra: string[]) => spawnSync(process.execPath,
    [path.resolve("scripts/run-v1-visual-matrix.mjs"), "--finish-review", digest, ...extra], { cwd: root, encoding: "utf8" });
  const stamp = () => hashInputs(root, ["artifacts/v1-visual-audit/review"]).aggregate_sha256;
  const metadata = (temporary_review: boolean) => JSON.stringify({
    schema: "cloudig/visual-audit-matrix/1.0.0", temporary_review,
    runtime: { owned_temporary_data_cleaned: true }, scenarios: [{ png: path.basename(image) }]
  });
  try {
    await mkdir(review, {recursive:true});
    await writeFile(image, "preview");
    await writeFile(receipt, metadata(false));
    assert.notEqual(finish(stamp()).status, 0);
    await writeFile(receipt, metadata(true));
    const first = stamp();
    await writeFile(image, "changed");
    assert.notEqual(finish(first).status, 0);
    assert.notEqual(finish(stamp(), "--output", root).status, 0);
    await writeFile(path.join(review, "unrelated.txt"), "keep");
    assert.notEqual(finish(stamp()).status, 0);
    assert.equal(await readFile(image, "utf8"), "changed");
    await rm(path.join(review, "unrelated.txt"));
    const done = finish(stamp());
    assert.equal(done.status, 0, done.stderr);
    assert.deepEqual(await readdir(path.dirname(review)), []);
  } finally { await rm(root, { recursive:true }); }
});
