import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { buildV1BookmarkPackage } from "../../../scripts/build-v1-bookmark-package.mjs";
import { currentBookmarkletBuildTargets } from "../../../scripts/build-current-bookmarklets.mjs";
import { bookmarkSetVersion } from "../../../scripts/bookmarklet-targets.mjs";

const projectRoot = process.cwd();

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

test("V1 package freezes every accepted platform and profile without rebuilding bookmarklets", async () => {
  const temporary = path.join(projectRoot, "tmp");
  await mkdir(temporary, { recursive: true });
  const scope = await mkdtemp(path.join(temporary, "cloudig-v1-bookmarks-"));
  const output = path.join(scope, "bookmarks");
  try {
    const manifest = await buildV1BookmarkPackage(output, { projectRoot });
    assert.equal(manifest.bookmark_set_version, bookmarkSetVersion);
    const platforms = [...new Set(currentBookmarkletBuildTargets.map(target => target.id.split(":")[0]))].sort();
    assert.equal(manifest.platform_count, platforms.length);
    assert.deepEqual(manifest.platforms.map(p=>p.id).sort(),platforms);
    assert.equal(manifest.variant_count, currentBookmarkletBuildTargets.length);
    assert.deepEqual(manifest.profiles, ["light", "full", "all_branches"]);

    const sourceById = new Map(currentBookmarkletBuildTargets.map((target) => [
      target.id.replace(":all-branches", ":all_branches"),
      target
    ]));
    assert.deepEqual(manifest.platforms.flatMap(p=>p.variants.map(v=>v.id)).sort(),[...sourceById.keys()].sort());
    for (const platform of manifest.platforms) {
      const fullTree = sourceById.has(platform.id+":all_branches");
      assert.deepEqual(platform.fallback,fullTree ? undefined : { all_branches:"full" });
      for (const variant of platform.variants) {
        const source = sourceById.get(variant.id);
        assert.ok(source, `missing current source for ${variant.id}`);
        const sourceBytes = await readFile(path.join(projectRoot, "bookmarklets", ...source.min.split("/")));
        const packagedBytes = await readFile(path.join(output, "artifacts", ...variant.artifact.split("/")));
        assert.deepEqual(packagedBytes, sourceBytes, `${variant.id} bytes changed in packaging`);
        assert.equal(variant.sha256, sha256(sourceBytes));
        assert.equal(variant.bytes, sourceBytes.byteLength);
      }
    }
  } finally {
    await rm(scope, { recursive: true, force: true });
  }
});
