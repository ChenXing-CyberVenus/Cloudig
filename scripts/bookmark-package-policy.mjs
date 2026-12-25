import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { currentBookmarkletBuildTargets } from "./build-current-bookmarklets.mjs";
import { pendingBookmarkletTestTargets } from "./refresh-bookmarklet-test-set.mjs";
import { webPlatforms } from "../src/ui/shell/platforms.js";

export const platformOrder = webPlatforms.map(([id,name])=>[id,id==="yuanbao"?"腾讯元宝":name]);
export const platformCount = platformOrder.length;
export const variantCount = currentBookmarkletBuildTargets.length;
export const treeCount = currentBookmarkletBuildTargets.filter(t=>t.id.endsWith(":all-branches")).length;

// Owner decision 2026-12-13. No further long-page trial for this one exact
// artifact. Do not relabel it as tested, or exempt a future revision.
export function productBookmarkReview(root=fileURLToPath(new URL("../", import.meta.url))) {
  const pending=[], waived=[];
  for (const {id,version,min} of pendingBookmarkletTestTargets) {
    if(id==="chatgpt:full" && version==="1.0.118-full" &&
       createHash("sha256").update(readFileSync(join(root,"bookmarklets",min))).digest("hex")==="8ed6add15ab37765e13a394af107f6f61ae8bda916bed529185d72b88dc806fd") {
      waived.push({id, version, scope:"long-page-retest", reason:"owner-decision-2026-12-13"});
    } else pending.push({id,version});
  }
  return { pending, waived };
}
