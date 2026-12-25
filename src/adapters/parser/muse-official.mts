import path from 'node:path';
import type { AdapterManifest, SourceMessageFacts } from '../../app/parser/adapter.mts';
import { isJsonObject, type JsonObject } from '../../core/contracts/types.mts';
import { validCaptureTime } from '../../core/records/source-time.mts';
import { finishOfficial, list, metadataResource, nativeTime, object, officialSelector, text, type OfficialRecordInput } from './official-record.mts';
import { projectMarkdownWithDiagrams } from './markdown-diagrams.mts';
import { normalizedZipPath } from './official-zip.mts';

export const MUSE_ZIP_MANIFEST: AdapterManifest = {
  id: 'muse-official-zip', version: '1.0.0', family: 'muse',
  routes: [{ format: 'zip-container', platform: 'muse', payload: 'muse-eyi', profile: 'container' }],
  target: 'cloudig/conversation/1.0.0', update_from: []
};

const title = 'Muse · 官方导出（混合时间线）';
const invalid = () => new TypeError('Muse 导出清单缺少有效的对话记录。 / Invalid Muse conversation manifest.');
// The transcript is a second rendering of turns, not another conversation.
// Even side chats can have channels=["main"]. The export has no thread key.
function museTurns(record: JsonObject): JsonObject[] {
  if (!Array.isArray(record['turns']) || !Array.isArray(record['workspace_files'])) throw invalid();
  const ids = new Set<string>();
  return record['turns'].map(turn => {
    if (!isJsonObject(turn) || typeof turn['content'] !== 'string' || !text(turn['turn_id'])
      || (turn['role'] !== 'user' && turn['role'] !== 'assistant')
      || (turn['resources'] != null && (!Array.isArray(turn['resources']) || !turn['resources'].every(isJsonObject)))) throw invalid();
    const id = String(turn['turn_id']);
    if (ids.has(id)) throw new TypeError('Muse 消息编号重复。 / Duplicate Muse turn ID.');
    ids.add(id);
    return turn;
  });
}

export function summarizeMuse(record: JsonObject, length: number, hash: string): JsonObject {
  const turns = museTurns(record);
  return { schema: 'cloudig/container-record/1.0.0', selector: officialSelector('muse', hash), ordinal: 1, offset: 0, length,
    item_sha256: hash, title, messages: turns.length, empty_messages: turns.filter(t => !t['content'] && !list(t['resources']).length).length };
}

function assetPath(raw: unknown): string | undefined {
  if (raw == null || raw === '') return;
  if (typeof raw !== 'string' || !/^(workspace|files)\//u.test(raw) || normalizedZipPath(raw) !== raw) throw invalid();
  return raw;
}

function fileMetadata(raw: JsonObject): JsonObject {
  if (typeof raw['metadata_json'] === 'string') {
    try { return object(JSON.parse(raw['metadata_json'])); } catch { /* Optional exporter metadata. */ }
  }
  return {};
}

function contentBlocks(body: string, role: string): JsonObject[] {
  if (role === 'user') return body ? [{type:'text', text:body}] : [];
  // Preserve the original marker even though EYI supplies no widget payload.
  return body.split(/(\[\[hatch_widget:[\w-]+\]\])/gu).flatMap((part, i): JsonObject[] =>
    i % 2 ? [{type:'unknown', kind:'muse-widget', text:part}] : projectMarkdownWithDiagrams(part));
}

export function extractMuseOfficial(input: OfficialRecordInput, paths: Map<JsonObject,string>) {
  const turns = museTurns(input.record);
  const messages: JsonObject[] = [], facts: SourceMessageFacts[] = [], resources: JsonObject[] = [], references: JsonObject[] = [];
  const byPath = new Map<string, JsonObject>();
  const workspace = new Map<string, string>();
  for (const raw of list(input.record['workspace_files'])) {
    const row = object(raw), key = assetPath(row['bundled_file_path']), name = assetPath(row['workspace_path']);
    if (!name && !key) throw invalid();
    if (key && name) workspace.set(key, name);
  }
  function file(row: JsonObject): string {
    const key = assetPath(row['bundled_file_path']), prior = key && byPath.get(key);
    if (prior) return String(prior['id']);
    const meta = fileMetadata(row), original = (key && workspace.get(key)) ?? assetPath(row['workspace_path']) ?? key;
    const mime = text(row['mime_type']) ?? text(meta['mime_type']);
    const url = text(row['uri']), label = text(row['label']) ?? text(meta['filename']) ?? original ?? (url && !url.includes('://') ? url : undefined);
    let name = path.posix.basename(label?.replaceAll('\\','/') || 'Muse');
    if (!path.extname(name) && mime === 'video/mp4') name += '.mp4';
    const kind = mime?.startsWith('video/') ? 'video' : mime?.startsWith('audio/') ? 'audio' : 'file';
    const id = metadataResource(resources, {name, kind, ...(mime ? {mime} : {})});
    const resource = resources.at(-1)!;
    const size = row['size_bytes'] ?? meta['size_bytes'] ?? meta['bytes_len'];
    const sha = text(meta['sha256']);
    const source = { ...(original ? {name:original} : {}), ...(mime ? {mime} : {}), ...(url ? {url} : {}),
      ...(Number.isSafeInteger(size) && Number(size) >= 0 ? {bytes:Number(size)} : {}),
      ...(sha && /^[0-9a-f]{64}$/iu.test(sha) ? {sha256:sha.toLowerCase()} : {}) };
    if (Object.keys(source).length) resource['original'] = source;
    if (key) { paths.set(resource,key); byPath.set(key,resource); }
    if (url && /^https?:\/\//iu.test(url)) resource['url'] = url;
    return id;
  }

  for (const turn of turns) {
    const id = String(turn['turn_id']), role = String(turn['role']), timestamp = nativeTime(turn['created_at']);
    const content = contentBlocks(String(turn['content']),role), citations: string[] = [];
    for (const value of list(turn['resources'])) {
      const resource = object(value);
      if (resource['kind'] === 'citation') {
        const ref = 's' + (references.length + 1), url = text(resource['uri']), label = text(resource['label']);
        references.push({id:ref,kind:'web',...(url ? {url} : {}),...(label ? {title:label} : {})});
        citations.push(ref);
      } else content.push({type:'attachment',resource:file(resource)});
    }
    if (citations.length) content.push({type:'citations', sources:citations});
    messages.push({id, role, ...(timestamp ? {timestamp} : {}), content});
    facts.push({id,role});
  }
  // Workspace entries belong to the export. Do not invent a speaker or attach
  // them to the last turn. Linked uploads already have a resource ID.
  for (const row of list(input.record['workspace_files'])) file(object(row));
  const at = validCaptureTime(input.record['exported_at']);
  return finishOfficial({...input,...(at ? {captured:{at,from:'source_json:exported_at'}} : {})}, MUSE_ZIP_MANIFEST, input.source.sha256,
    {title, messages, facts, resources, references, limitations:[{code:'muse_combined_timeline',
      detail:'The export combines chats without thread, reply or reaction data. Original turn order is retained.'}]});
}
