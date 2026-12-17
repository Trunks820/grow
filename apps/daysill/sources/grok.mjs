import {digestTool} from '../vendor/grow-loop/catalog.mjs';
import os from 'node:os';
import path from 'node:path';
import {entries,readMeta,within,session,uuid,same,iso,publicText} from './common.mjs';

export function locate(options){return {root:options?.root||path.join(os.homedir(),'.grok','sessions')};}
export const reviewCLI={
  ...digestTool('grok'),
  help:['help'],requires:['--single','stdin','--tools','--disallowed-tools','--deny','--max-turns',
    '--no-memory','--no-subagents','--disable-web-search','--verbatim','streaming-messages-json','dontAsk'],
  env:()=>({GROK_DISABLE_AUTOUPDATER:'1'}),
  args:({modelArgs})=>['--no-memory','--no-subagents','--disable-web-search','--max-turns','1',
    '--tools','read_file','--disallowed-tools','read_file,Agent,list_mcp_resources,read_mcp_resource,call_mcp_tool',
    '--deny','MCPTool(*)','--permission-mode','dontAsk','--verbatim','--output-format','streaming-messages-json',
    ...modelArgs,'--single'],
  decode({events}){
    const end=events.at(-1);
    if(end?.type!=='result'||end.subtype!=='success'||end.is_error||end.num_turns>1||
      events.some(e=>e.type==='error'||e.type==='tool_use'||e.type==='tool_result'||
        e.message?.content?.some?.(part=>part.type==='tool_use'||part.type==='tool_result')))return;
    return end.result;
  }
};
const valid=id=>uuid.test(id.replace(/^session-/,''));
function main(dir,id,root){
  const file=path.join(dir,'summary.json');
  if(!within(dir,file))return false;
  const summary=readMeta(file);
  return summary.info?.id===id&&same(summary.info.cwd,root)&&!summary.parent_session_id&&
    !/subagent|child|delegated/i.test(String(summary.session_kind));
}
export function projects(loc,add,roots){
  for(const sub of entries(loc.root)){
    if(!sub.isDirectory())continue;
    let dir;try{dir=decodeURIComponent(sub.name);}catch{continue;}
    if(!path.isAbsolute(dir)||/^[\\/]{2}/.test(dir))continue;
    if(roots){add(dir,0);continue;}
    for(const row of sessions(loc,dir))add(dir,Date.parse(row.updated_at));
  }
}
export function sessions(loc,root){
  const dir=path.join(loc.root,encodeURIComponent(root));
  if(!within(loc.root,dir))return [];
  const out=[];
  for(const entry of entries(dir)){
    const folder=path.join(dir,entry.name),file=path.join(folder,'updates.jsonl');
    if(!entry.isDirectory()||!valid(entry.name)||!within(dir,file)||!main(folder,entry.name,root))continue;
    out.push(session(file,entry.name,root));
  }
  return out;
}
export function allowed(loc,s){
  const dir=path.join(loc.root,encodeURIComponent(s.workspace_path),s.session_id);
  return valid(s.session_id)&&same(s.file,path.join(dir,'updates.jsonl'))&&within(loc.root,s.file)&&main(dir,s.session_id,s.workspace_path);
}
export function messages(rows,source){
  const out=[];let model=null,previous=null;
  for(const {value:r,line} of rows){
    const p=r?.params,u=p?.update,meta=p?._meta;
    if(r?.method!=='session/update'||p?.sessionId!==source.session_id)continue;
    const user=u?.sessionUpdate==='user_message_chunk',agent=u?.sessionUpdate==='agent_message_chunk';
    if(!user&&!agent){previous=null;continue;}
    if(user&&(!Number.isInteger(u._meta?.promptIndex)||u._meta?.syntheticReason))continue;
    if(u.content?.type!=='text'||typeof u.content.text!=='string')continue;
    if(user)model=u._meta?.modelId??null;
    const time=iso(meta?.agentTimestampMs??r.timestamp*1000);
    const chunk=agent&&meta?.chunkId;
    if(chunk&&previous?.chunk===chunk&&previous?.prompt===meta?.promptId&&previous.body!==u.content.text){
      previous.body+=u.content.text;
      continue;
    }
    previous={line,role:user?'user':'assistant',body:u.content.text,time,model,chunk,prompt:meta?.promptId,
      nativeId:[meta?.eventId,time,chunk||u._meta?.promptIndex,line]};
    out.push(previous);
  }
  return out.map(item=>({...item,body:publicText(item.body)}));
}
