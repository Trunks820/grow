import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { adapters } from './local-ai.mjs';
import {streamable,digestFile,jsonLines} from './session-stream.mjs';
import { normalize as normalizePath } from './sources/common.mjs';

// 只读取已确定范围的文件，不扫描账号目录，不调用模型。
export const hash = value => crypto.createHash('sha256').update(value).digest('hex');
export {normalizePath};
// The desktop serializes picker replies as an internal envelope. Only
// expose text from the answer field, never the tool name or question IDs.
export function pickerReply(value){
  const text=String(value??'').trim();
  if(!/^<send_user_message_question_reply\b/i.test(text))return null;
  const match=/^<send_user_message_question_reply>\s*([\s\S]*?)\s*<\/send_user_message_question_reply>$/i.exec(text);
  if(!match)return '';
  try{
    const replies=JSON.parse(match[1]);
    if(!Array.isArray(replies))return '';
    return replies.flatMap(r=>Array.isArray(r?.answer)?r.answer:[r?.answer])
      .filter(s=>typeof s==='string'&&!/send_user_message_question_reply|questionItemId|request_user_input_async/i.test(s))
      .map(s=>s.trim()).filter(Boolean).join('、');
  }catch{return '';}
}
export function redact(value) {
  return String(value)
    .replace(/(?:密码|口令|密钥|令牌|签名|passwd|session[_-]?id|access[_-]?key|secret[_-]?key|auth[_-]?key|token)\s*["']?\s*[:=：]\s*[^\r\n，。；]+/gi,'[凭据已隐藏]')
    .replace(/\b(?:Bearer|Basic)\s+[^\s"'`,;，。；]+/gi,'[凭据已隐藏]')
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, '[凭据已隐藏]')
    .replace(/\b(?:sk-|ghp_|github_pat_|xox[baprs]-)[A-Za-z0-9_-]{8,}/g, '[凭据已隐藏]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[凭据已隐藏]')
    .replace(/(?:authorization|cookie|set-cookie)\s*[:=][^\r\n]+/gi, '[敏感请求头已隐藏]')
    .replace(/(["']?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}]+)/gi, '$1[凭据已隐藏]')
    .replace(/https?:\/\/[^\s<>"')]+/gi, '[网址已隐藏]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[地址已隐藏]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[邮箱已隐藏]')
    .replace(/\b(?:1[3-9]\d{9}|\d{17}[\dXx])\b/g, '[个人号码已隐藏]');
}

function instant(value) {
  if (typeof value !== 'string' || !/T.*(?:Z|[+-]\d\d:\d\d)$/i.test(value)) return NaN;
  return Date.parse(value);
}

function inspectRows(rows) {
  const shapes = new Map();
  for (const { value } of rows) {
    const key = `${value.type ?? 'unknown'}:${value.payload?.type ?? ''}`;
    const shape = shapes.get(key) ?? { type: key, count: 0, fields: new Set(), payload_fields: new Set(), channels: new Set() };
    shape.count++;
    Object.keys(value).forEach(field => shape.fields.add(field));
    Object.keys(value.payload ?? {}).forEach(field => shape.payload_fields.add(field));
    if (typeof value.payload?.channel === 'string') shape.channels.add(value.payload.channel);
    shapes.set(key, shape);
  }
  return [...shapes.values()].map(shape => ({ ...shape, fields: [...shape.fields], payload_fields: [...shape.payload_fields], channels: [...shape.channels] }));
}

export function collectSource(source, config, schemaOnly, previous) {
  const coverage = { id: source.id, tool: source.tool, file: source.file, status: 'unread', scope_basis: source.scope_basis,
    records: 0, public_messages: 0, in_window: 0, linked_context: 0, excluded_records: 0, duplicate_messages: 0, diagnostics: [] };
  if (!fs.existsSync(source.file)) return { coverage: { ...coverage, status: 'missing' }, events: [] };
  const size = fs.statSync(source.file).size;
  const adapter=adapters.get(source.tool);
  if(!adapter)throw Error('Unsupported source');
  let rows=[],resume,sessionMessages;
  if(adapter.readSession){
    if(schemaOnly)return {coverage:{...coverage,status:'schema_read'},shapes:[],events:[]};
    sessionMessages=adapter.readSession(source,config.project.path);
    if(!sessionMessages)return {coverage:{...coverage,status:'scope_mismatch'},events:[]};
    coverage.records=sessionMessages.length;
    coverage.session_sha256=hash(JSON.stringify(sessionMessages));
  }else if(streamable(source)&&!schemaOnly){
    const digest=digestFile(source.file,previous?.coverage.bytes);
    coverage.file_sha256=digest.file_sha256;
    coverage.bytes=digest.bytes;
    if(digest.prefix&&digest.prefix===previous?.raw_sha256&&previous.coverage.status==='available'){
      const turn=previous.events.findLast(e=>e.role==='user');
      if(Number.isSafeInteger(turn?.evidence.offset)&&turn.evidence.offset<previous.coverage.bytes){
        resume={...turn.evidence,model:turn.model,branch:turn.branch};
        coverage.records=resume.line-1;
      }
    }
    rows=jsonLines(source.file,coverage,resume);
  }else{
    if (size > 64 * 1024 * 1024) return { coverage: { ...coverage, status: 'size_limit' }, events: [] };
    const bytes = fs.readFileSync(source.file);
    coverage.file_sha256 = hash(bytes);
    coverage.bytes = bytes.length;
    let text;
    try{text=(adapter.decode?adapter.decode(bytes):bytes).toString('utf8').replace(/^\uFEFF/,'');}
    catch{return {coverage:{...coverage,status:'read_error',diagnostics:[{code:'invalid_compressed_session'}]},events:[]};}
    const lines = adapter.wholeJson&&source.file.endsWith('.json')?[text]:text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
      if (!lines[index].trim()) continue;
      try { rows.push({ line: index + 1, value: JSON.parse(lines[index]) }); }
      catch { coverage.diagnostics.push({ code: 'invalid_json', line: index + 1 }); }
    }
    coverage.records = rows.length;
  }
  if (schemaOnly) return { coverage: { ...coverage, status: coverage.diagnostics.length ? 'partial' : 'schema_read' }, shapes: inspectRows(rows), events: [] };

  const begin = instant(config.window.start);
  const end = instant(config.window.end);
  const contextBegin = source.context_start ? instant(source.context_start) : begin;
  const events=resume?previous.events.filter(e=>e.evidence.line<resume.line):[];
  const seen=new Set(events.map(e=>e.id));
  for(const e of events)coverage[e.period]++;
  coverage.public_messages=events.length;
  const messages=sessionMessages??adapter.messages(rows,source,config.project.path,coverage.diagnostics,resume);
  if(!messages)return {coverage:{...coverage,status:'scope_mismatch'},events:[]};
  // Gemini's local lookup key hashes a filename. Only its validated header
  // contains the real conversation ID accepted by the resume command.
  if(source.tool==='gemini')coverage.resume_id=rows[0]?.value?.sessionId||null;
  // Ignore internal sessions even if a CLI disregards its no-history flag.
  if(messages.some(r=>r.role==='user'&&r.body?.trimStart().startsWith('[DAYSILL_INTERNAL_REVIEW_V1]')))
    return {coverage:{...coverage,status:'no_public_messages_in_range'},events:[]};
  coverage.excluded_records+=Math.max(0,coverage.records-messages.length-events.length);
  for (const {line,offset,length,role,body,time,nativeId,phase=role==='user'?'user':'public_text',branch,model,edits} of messages) {
    if (role === 'user' && /^# AGENTS\.md instructions\b/.test(body ?? '') && body.includes('<INSTRUCTIONS>')) {
      coverage.excluded_records++;
      continue;
    }
    if (!body?.trim()) { coverage.excluded_records++; continue; }
    const timestamp = instant(time);
    if (!Number.isFinite(timestamp)) { coverage.diagnostics.push({ code: 'public_message_missing_time', line }); continue; }
    if (timestamp < contextBegin || timestamp >= end) { coverage.excluded_records++; continue; }
    const id = hash(JSON.stringify([source.tool, source.session_id, nativeId ?? null, time, role, body]));
    if (seen.has(id)) { coverage.duplicate_messages++; continue; }
    seen.add(id);
    const period = timestamp >= begin ? 'in_window' : 'linked_context';
    coverage[period]++;
    coverage.public_messages++;
    const key = hash(JSON.stringify([source.tool, source.session_id, nativeId ?? (source.tool==='claude_code'?[time,role,phase,line]:[time, role, phase])]));
    const reply=role==='user'&&source.tool==='codex'?pickerReply(body):null;
    const related=reply===null?config.repositoryLinks?.({edits,role,phase,body,timestamp}):null;
    events.push({ id, key, project: config.project.name, tool: source.tool, session_id: source.session_id,
      timestamp: new Date(timestamp).toISOString(), period, role, phase,
      branch:typeof branch==='string'&&branch.length<=256&&!/^(?:HEAD|unknown|\(detached\))$/i.test(branch)?branch:null,
      model: role === 'assistant' && typeof model==='string' ? redact(model).slice(0,120) : null,
      text:redact(reply??body),...(reply!==null?{picker_reply:true}:{}),
      evidence: { source_id: source.id, file: source.file, line,offset,length },
      ...(related?.length?{related}:{}),completion_status: 'unverified' });
  }
  coverage.status = coverage.diagnostics.length ? 'partial' : events.length ? 'available' : 'no_public_messages_in_range';
  return { coverage, events };
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log('node work-record-reader.mjs --manifest <JSON> [--schema-only] [--output <new JSON>]\n按明确文件读取公开消息；不扫描目录。时间使用带时区的 ISO 格式，结束时间不包含。输出文件已存在时拒绝覆盖。');
    return;
  }
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const name = args[index];
    if (name === '--schema-only') options.schemaOnly = true;
    else if (['--manifest', '--output'].includes(name) && args[index + 1]) options[name.slice(2)] = args[++index];
    else throw Error(`Unknown or incomplete option: ${name}`);
  }
  if (!options.manifest) throw Error('--manifest is required');
  const config = JSON.parse(fs.readFileSync(options.manifest, 'utf8'));
  if (config.version !== 1 || !config.project?.name || !path.isAbsolute(config.project.path ?? '') || !Array.isArray(config.sources)) throw Error('Invalid manifest');
  if (!(instant(config.window?.start) < instant(config.window?.end))) throw Error('Invalid window; explicit timezone required');
  const ids = new Set();
  for (const source of config.sources) {
    if (!source.id || ids.has(source.id) || !source.session_id || !path.isAbsolute(source.file ?? '') ||
      source.context_start && !(instant(source.context_start) <= instant(config.window.start))) throw Error('Invalid source');
    ids.add(source.id);
  }
  const readings = config.sources.map(source => collectSource(source, config, options.schemaOnly));
  const byId = new Map();
  for (const reading of readings) for (const event of reading.events) if (!byId.has(event.id)) byId.set(event.id, event);
  const events = [...byId.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.id.localeCompare(b.id));
  const result = { schema_version: 1, generated_at: new Date().toISOString(), project: config.project, window: config.window,
    coverage_scope: 'explicit_files_only', source_discovery: 'not_performed',
    sources: readings.map(reading => reading.coverage),
    ...(options.schemaOnly ? { shapes: readings.map((reading, index) => ({ source_id: config.sources[index].id, shapes: reading.shapes ?? [] })) } : {}),
    events, events_sha256: hash(JSON.stringify(events)),
    notes: ['来源只覆盖配置中的明确文件，不代表该工具或项目的全部历史。', '旧需求背景不计作当天新增工作。', '助手完成声明不是验收或上线证据。', '跨工具任务关联须另有需求、产物或明确交接依据。', '已过滤常见敏感信息；对外分享前仍需检查业务内容。'] };
  const text = JSON.stringify(result, null, 2) + '\n';
  if (options.output) {
    const output = path.resolve(options.output);
    if (config.sources.some(source => normalizePath(source.file) === normalizePath(output))) throw Error('Output cannot be a source file');
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, text, { encoding: 'utf8', flag: 'wx' });
    console.log(JSON.stringify({ output, messages: events.length, events_sha256: result.events_sha256, sources: result.sources.map(({ id, status, in_window, linked_context }) => ({ id, status, in_window, linked_context })) }));
  } else console.log(text);
}

if (process.argv[1] && normalizePath(fileURLToPath(import.meta.url)) === normalizePath(process.argv[1])) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
