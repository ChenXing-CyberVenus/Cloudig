import type { AdapterManifest, SourceAdapter } from "../../app/parser/adapter.mts";
import { parseChatGptItems } from "./chatgpt-light.mts";

export const CHATGPT_FULL_MANIFEST: AdapterManifest = {
  id: "chatgpt-full-v1",
  version: "3.0.30",
  family: "chatgpt",
  routes: [{
    format: "exporter-html",
    platform: "chatgpt",
    payload: "osis.chatgpt.chat-export/full-v1",
    profile: "full"
  }],
  target: "cloudig/conversation/1.0.5",
  update_from: [{
    adapter: "chatgpt-full-v1",
    version: "1.3.0",
    action: "reparse_source"
  }, ...["2.0.0", "2.0.1", "3.0.0", "3.0.1", "3.0.2", "3.0.3", "3.0.4", "3.0.5", "3.0.6", "3.0.7", "3.0.8", "3.0.9", "3.0.10", "3.0.11", "3.0.12", "3.0.13", "3.0.14", "3.0.15", "3.0.16", "3.0.17", "3.0.18", "3.0.19", "3.0.20", "3.0.21", "3.0.22", "3.0.23", "3.0.24", "3.0.25", "3.0.26", "3.0.27", "3.0.28", "3.0.29"].map(version => ({ adapter: "chatgpt-full-v1", version, action: "reparse_source" as const }))]
};

export const chatGptFullAdapter: SourceAdapter = Object.freeze({
  manifest: CHATGPT_FULL_MANIFEST,
  parse: (context) => parseChatGptItems(context, {
    payload: "osis.chatgpt.chat-export/full-v1",
    profile: "full"
  })
});
