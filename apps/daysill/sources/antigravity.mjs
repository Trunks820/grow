import {digestTool} from '../vendor/grow-loop/catalog.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {uuid,query,session,within,same,textOf} from './common.mjs';

export const reviewCLI={
  ...digestTool('agy'),
  // Keep the reviewed executable stable during a batch. Does not change the
  // user's own CLI settings, other terminals or standalone updater.
  env:()=>({AGY_CLI_DISABLE_AUTO_UPDATE:'1'}),
  requires:['--input-format','--output-format','stream-json','--settings','--mode','--sandbox','--disable-slash-commands'],
  args({modelArgs}){
    const deny=['read_file','write_file','read_url','execute_url','download_url','command','mcp'].map(action=>action+'(*)');
    return ['--input-format','stream-json','--output-format','stream-json','--disable-slash-commands',
      '--mode','plan','--sandbox','--settings',JSON.stringify({permissions:{deny}}),...modelArgs];
  },
  encode:prompt=>JSON.stringify({event:'user',message:{content:prompt}})+'\n',
  decode({events}){
    const results=events.filter(e=>e.event==='result');
    if(results.length!==1||events.some(e=>e.event==='error'||e.event?.startsWith('tool')||
      e.event==='step_update'&&!['user_input','agent_response','planner_response','thinking'].includes(e.step_update?.step_type)))return;
    const {result}=results[0];
    if(result?.status==='SUCCESS'&&!(result.num_turns>1))return result.response;
  }
};

export function locate(options){
  const root=options?.root||path.join(os.homedir(),'.gemini','antigravity');
  return {root,database:options?.database||path.join(root,'conversation_summaries.db')};
}
function workspace(raw){
  try{
    const items=JSON.parse(raw);
    if(!Array.isArray(items)||items.length!==1||typeof items[0]!=='string')return;
    if(path.isAbsolute(items[0]))return path.resolve(items[0]);
    const url=new URL(items[0]);
    if(url.protocol==='file:'&&!url.host)return path.resolve(fileURLToPath(url));
  }catch{}
}
const updated=t=>Date.parse(String(t).replace(' ','T').replace(/(\.\d{3})\d+(?=[+-]|Z)/,'$1'));
export function projects(loc,add){
  for(const item of query(loc.database,'SELECT workspace_uris, MAX(last_modified_time) AS t FROM conversation_summaries GROUP BY workspace_uris'))
    add(workspace(item.workspace_uris),updated(item.t));
}
export function sessions(loc,root){
  const like='%'+path.basename(root).replaceAll('%','\\%').replaceAll('_','\\_')+'%';
  return query(loc.database,"SELECT conversation_id,workspace_uris,last_modified_time FROM conversation_summaries WHERE workspace_uris LIKE ? ESCAPE '\\'",[like])
    .filter(r=>uuid.test(r.conversation_id)&&same(workspace(r.workspace_uris),root)).map(r=>{
      const dir=path.join(loc.root,'brain',r.conversation_id,'.system_generated','logs');
      const full=path.join(dir,'transcript_full.jsonl');
      return session(fs.existsSync(full)?full:path.join(dir,'transcript.jsonl'),r.conversation_id,root,updated(r.last_modified_time));
    });
}
export function allowed(loc,s){
  return uuid.test(s.session_id)&&within(loc.root,s.file)&&within(path.join(loc.root,'brain',s.session_id),s.file);
}
export function messages(rows,source,root,diagnostics){
  if(path.basename(path.resolve(source.file,'../../..'))!==source.session_id||!source.scope_basis?.length)return null;
  const out=[];let model=null;
  for(const {line,value:r} of rows){
    if(typeof r?.model==='string')model=r.model;
    if(!['USER_INPUT','PLANNER_RESPONSE'].includes(r?.type))continue;
    const role=r.type==='USER_INPUT'?'user':'assistant';
    let body=textOf(r.content);
    if(role==='user')body=body.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/)?.[1]??body;
    if(body&&r.truncated_fields?.includes?.('content'))diagnostics.push({code:'source_content_truncated',line});
    out.push({line,role,body,time:r.created_at,phase:r.type,nativeId:r.step_index,model});
  }
  return out;
}
