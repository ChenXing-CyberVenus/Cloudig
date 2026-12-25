import { messageDefinitions } from "./sequence.mts";
import { isJsonObject, type JsonObject } from '../contracts/types.mts';
import { blockHtml, htmlResourceImages } from './html-resources.mts';

/** Inspect ALL branches, including hidden process content. An image used on
 * another branch is not an unplaced attachment of the currently visible one. */
export function referencedResources(blocks: readonly JsonObject[]): Set<string> {
  const used = new Set<string>(), pending = [...blocks];
  while (pending.length) {
    const block = pending.pop()!;
    for (const field of ['resource', 'rendered', 'input_resource', 'output_resource', 'preview']) {
      if (typeof block[field] === 'string') used.add(block[field]);
    }
    const html = blockHtml(block);
    if (isJsonObject(block['rendered_themes'])) for (const id of Object.values(block['rendered_themes'])) if (typeof id === 'string') used.add(id);
    if (html !== undefined) for (const image of htmlResourceImages(html)) used.add(image.id);
    for (const field of ['content', 'files']) if (Array.isArray(block[field])) pending.push(...block[field].filter(isJsonObject));
  }
  return used;
}

export type ConversationArt = { image: JsonObject; caption: string; frames?: JsonObject };

/** Both consumers receive the same projected record. Keep identity and channel
 * art out of the gallery without dropping the files from whole-book exports. */
export function conversationIllustrations(conversation: JsonObject) {
  const messages = messageDefinitions(conversation);
  const blocks = (Array.isArray(messages) ? messages : []).filter(isJsonObject).flatMap(m => Array.isArray(m['content']) ? m['content'].filter(isJsonObject) : []);
  const used = referencedResources(blocks);
  const resources = (Array.isArray(conversation['resources']) ? conversation['resources'] : []).filter(isJsonObject);
  const images = new Map(resources.filter(r => r['kind'] === 'image' && r['availability'] === 'embedded').map(r => [r['id'], r]));
  const art: ConversationArt[] = [];
  const portraits = Array.isArray(conversation['portraits']) ? conversation['portraits'].filter(isJsonObject) : [];
  for (const portrait of portraits) {
    const image = images.get(portrait['resource']);
    if (!image) continue;
    if (!portrait['inline']) art.push({ image, caption: String(portrait['name'] ?? '') });
    images.delete(image['id']);
  }
  const style = conversation['style'];
  const channel = isJsonObject(style) ? images.get(style['channel_icon']) : undefined;
  if (channel) {
    art.push({ image: channel, caption: '' });
    images.delete(channel['id']);
  }
  for (const id of used) images.delete(id);

  // chatgpt-dot.mts writes an ownership-checked pair in this order at the
  // end of the resource table. 1.0.5 only references the still on Identity.
  // Never infer a pair from an upload name or take an image from a message.
  const source = conversation['source'];
  if (conversation['platform'] === 'chatgpt' && isJsonObject(source)
    && isJsonObject(source['exporter']) && source['exporter']['id'] === 'chatgpt-bookmarklet'
    && /^https:\/\/chatgpt\.com\/dots\//u.test(String(source['url'])) && portraits.length === 1) {
    const portrait = art.find(a => a.image['id'] === portraits[0]!['resource']);
    const sheet = resources.at(-2);
    if (portrait && portrait.image === resources.at(-1) && portrait.image['name'] === 'portrait.png'
      && sheet?.['name'] === 'avatar-frames.png' && sheet['mime'] === 'image/png' && images.get(sheet['id']) === sheet) {
      portrait.frames = sheet;
      images.delete(sheet['id']);
    }
  }
  return { art, unplaced: [...images.values()] };
}

export function conversationImages(conversation: JsonObject): JsonObject[] {
  return conversationIllustrations(conversation).unplaced;
}
