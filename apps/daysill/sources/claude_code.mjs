import {digestTool} from '../vendor/grow-loop/catalog.mjs';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {entries,session,uuid,same,within,prefix,publicText,textOf} from './common.mjs';

export const reviewCLI={
  ...digestTool('claude'),
  auth:['auth','status'],
  loggedIn:({stdout})=>/"loggedIn"\s*:\s*true|^logged in\b/im.test(stdout),
  args:({modelArgs})=>['-p','--safe-mode','--tools','','--strict-mcp-config','--no-session-persistence',
    '--permission-mode','plan','--output-format','json',...modelArgs],
  decode({json}){
    if(json.type==='result'&&!json.is_error&&json.subtype==='success')return json.result;
  }
};

export function locate(options){
  return {root:options?.root||path.join(process.env.CLAUDE_CONFIG_DIR||path.join(os.homedir(),'.claude'),'projects')};
}
const folder=(loc,dir)=>path.join(loc.root,path.resolve(dir).replace(/[^A-Za-z0-9]/g,'-'));
const logs=dir=>entries(dir).filter(f=>f.isFile()&&f.name.endsWith('.jsonl')&&uuid.test(f.name.slice(0,-6)));

export function projects(loc,add,roots){
  const prefixes=roots?.map(dir=>folder(loc,dir).toLowerCase()+'-');
  for(const sub of entries(loc.root)){
    if(!sub.isDirectory())continue;
    const dir=path.join(loc.root,sub.name);
    if(prefixes&&!prefixes.some(p=>dir.toLowerCase().startsWith(p)))continue;
    // Encoded folder names are lossy. Only accept cwd from a matching main session.
    const files=logs(dir).map(f=>path.join(dir,f.name)).map(file=>({file,at:fs.statSync(file).mtimeMs})).sort((a,b)=>b.at-a.at);
    for(const {file,at} of files.slice(0,5)){
      if(!within(loc.root,file))continue;
      let found=false;
      for(const line of prefix(file).toString('utf8').split(/\r?\n/)){
        if(!line.includes('"cwd"'))continue;
        let r;try{r=JSON.parse(line);}catch{continue;}
        if(r?.isSidechain||r?.sessionId!==path.basename(file,'.jsonl')||typeof r.cwd!=='string'||!path.isAbsolute(r.cwd))continue;
        if(same(folder(loc,r.cwd),dir)){add(r.cwd,at);found=true;break;}
      }
      if(found)break;
    }
  }
}
export function sessions(loc,root){
  const dir=folder(loc,root);
  if(!within(loc.root,dir))return [];
  return logs(dir).map(f=>session(path.join(dir,f.name),f.name.slice(0,-6),root));
}
export function allowed(loc,s){
  return uuid.test(s.session_id)&&within(loc.root,s.file)&&same(s.file,path.join(folder(loc,s.workspace_path),s.session_id+'.jsonl'));
}
function visible(r){
  if(r.type!==r.message?.role||r.isSidechain||r.isMeta||r.isCompactSummary||r.isApiErrorMessage||
    r.toolUseResult!=null||r.sourceToolAssistantUUID||r.message?.model==='<synthetic>')return '';
  const blocks=r.message.content;
  if(r.type==='user'&&Array.isArray(blocks)&&blocks.some(p=>p?.type==='tool_result'))return '';
  const text=publicText(textOf(blocks));
  return /^<(?:task-notification|local-command-[\w-]+|command-[\w-]+|system|tool_result|teammate-message|bash-input|bash-stdout|bash-stderr)\b|^\[Request interrupted by user/i.test(text)?'':text;
}
export function messages(rows,source,root){
  if(path.basename(source.file)!==source.session_id+'.jsonl')return null;
  const out=[];
  const writes=new Map();
  let active=false,matched=false;
  for(const {line,value:r,offset,length} of rows){
    if(!r||r.sessionId!==source.session_id||!same(r.cwd,root)){
      if(r?.cwd||['user','assistant'].includes(r?.type)){active=false;writes.clear();}
      continue;
    }
    matched=true;
    if(!['user','assistant'].includes(r.type))continue;
    if(r.isSidechain||r.isMeta||r.isApiErrorMessage)continue;
    if(active&&Array.isArray(r.message?.content)){
      for(const part of r.message.content){
        if(r.type==='assistant'&&part?.type==='tool_use'&&part.id&&['Edit','MultiEdit','Write'].includes(part.name)&&
            typeof part.input?.file_path==='string')writes.set(part.id,part.input.file_path);
        if(r.type==='user'&&part?.type==='tool_result'&&writes.has(part.tool_use_id)){
          const file=writes.get(part.tool_use_id);
          writes.delete(part.tool_use_id);
          const request=out.findLast(e=>e.role==='user');
          if(request&&!part.is_error)(request.edits??=[]).push(file);
        }
      }
    }
    const body=visible(r);
    if(r.type==='user'&&!r.isMeta&&!r.toolUseResult&&!r.sourceToolAssistantUUID&&
        !(Array.isArray(r.message?.content)&&r.message.content.some(b=>b?.type==='tool_result'))){
      active=!!body;writes.clear();
    }
    if(!active||!body)continue;
    out.push({line,offset,length,role:r.type,body,time:r.timestamp,nativeId:r.uuid,model:r.message.model,branch:r.gitBranch});
  }
  return matched?out:null;
}
