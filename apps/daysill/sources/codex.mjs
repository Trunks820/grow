import {digestTool} from '../vendor/grow-loop/catalog.mjs';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {entries,query,session,uuid,same,textOf,within,prefix} from './common.mjs';

export const reviewCLI={
  ...digestTool('codex'),
  auth:['login','status'],
  loggedIn:({stdout,stderr})=>/^(logged in|authenticated)\b/im.test(stdout+'\n'+stderr),
  args({modelArgs}){
    const args=['exec','--ephemeral','--ignore-user-config','--skip-git-repo-check','--sandbox','read-only','--json',
      '-c','web_search="disabled"','-c','agents.enabled=false','-c','notify=[]'];
    for(const flag of ['shell_tool','unified_exec','apps','plugins','hooks','browser_use','browser_use_external',
      'computer_use','image_generation','view_image','skill_search','workspace_dependencies','code_mode_host'])args.push('--disable',flag);
    return [...args,...modelArgs,'-'];
  },
  decode({events}){
    if(events.at(-1)?.type==='turn.completed'&&!events.some(e=>['error','turn.failed'].includes(e.type)||
      /tool_call|command_execution|web_search|file_change|collab/.test(e.item?.type??'')))
      return events.findLast(e=>e.type==='item.completed'&&e.item?.type==='agent_message')?.item?.text;
  }
};

export function locate(options){
  const root=options?.root||process.env.CODEX_HOME||path.join(os.homedir(),'.codex');
  return {root,database:options?.database};
}
// Inventory uses the same index discovery as collection, without reading messages.
export function check(loc){
  if(loc.database)return loc.database;
  const names=entries(loc.root).filter(f=>f.isFile()&&/^state_\d+\.sqlite$/.test(f.name))
    .map(f=>f.name).sort((a,b)=>b.localeCompare(a,'en',{numeric:true}));
  const filename=names[0]&&path.join(loc.root,names[0]);
  if(filename)return filename;
  if(fs.statSync(path.join(loc.root,'sessions'),{throwIfNoEntry:false})?.isDirectory())return null;
  throw Error('index_unavailable');
}
// Some CLI installs have rollouts but no state index. Limit discovery to recent
// dated directories. Read the session header only, never guess a project from a title.
function recent(loc){
  const rows=[];
  // Installations use either a UTC or a local calendar day for rollout folders.
  for(let n=-1;n<=31;n++){
    const parts=new Date(Date.now()-n*86400000).toISOString().slice(0,10).split('-');
    const dir=path.join(loc.root,'sessions',...parts);
    if(!within(loc.root,dir))continue;
    for(const item of entries(dir)){
      if(!item.isFile()||!/^rollout-.*\.jsonl$/i.test(item.name))continue;
      const file=path.join(dir,item.name);
      if(!within(loc.root,file))continue;
      let header;
      try{header=JSON.parse(prefix(file).toString('utf8').split('\n',1)[0]);}catch{continue;}
      const meta=header?.payload;
      if(header?.type!=='session_meta'||!uuid.test(meta?.id)||meta.source?.subagent||!item.name.endsWith(meta.id+'.jsonl'))continue;
      rows.push(session(file,meta.id,meta.cwd));
    }
  }
  return rows;
}
export function projects(loc,add){
  const db=check(loc);
  if(!db){
    for(const s of recent(loc))add(s.workspace_path,Date.parse(s.updated_at));
    return;
  }
  for(const row of query(db,'SELECT cwd, MAX(updated_at) AS updated FROM threads GROUP BY cwd'))
    add(row.cwd,Number(row.updated)*1000);
}
export function sessions(loc,root,include){
  const db=check(loc);
  const accepts=dir=>include?include(dir):same(dir,root);
  if(!db)return recent(loc).filter(s=>accepts(s.workspace_path));
  const variants=[root,root.replaceAll('\\','/'),'\\\\?\\'+root];
  const patterns=variants.map(v=>v.replace(/[!%_]/g,'!$&')+(v.includes('/')?'/':'\\')+'%');
  const children=patterns.map(()=>"cwd LIKE ? ESCAPE '!'").join(' OR ');
  return query(db,'SELECT id,rollout_path,cwd,updated_at FROM threads WHERE cwd COLLATE NOCASE IN (?, ?, ?) OR '+children,[...variants,...patterns])
    .filter(row=>uuid.test(row.id)&&accepts(row.cwd)&&typeof row.rollout_path==='string')
    .map(row=>session(row.rollout_path.replace(/^\\\\\?\\/,''),row.id,row.cwd.replace(/^\\\\\?\\/,''),Number(row.updated_at)*1000));
}
export function allowed(loc,s){
  return uuid.test(s.session_id)&&path.basename(s.file).endsWith(s.session_id+'.jsonl')&&
    ['sessions','archived_sessions'].some(key=>within(path.join(loc.root,key),s.file)&&within(loc.root,s.file));
}
export function messages(rows,source,root,diagnostics,resume){
  const out=[];
  let model=resume?.model??null,branch=resume?.branch,own=true,request,verified=!!resume;
  for(const {line,value:row,offset,length} of rows){
    const p=row?.payload??{};
    if(!verified){
      if(row?.type!=='session_meta')continue;
      if(p.id!==source.session_id||!same(p.cwd,root))return null;
      if(p.source?.subagent||p.originator==='daysill')return [];
      verified=true;
      branch=p.git?.branch;
    }
    if(row?.type==='turn_context'){
      if(p.cwd)own=same(p.cwd,root);
      if(!own)request=null;
      if(typeof p.model==='string')model=p.model;
      if(p.git?.branch!==undefined)branch=p.git.branch;
    }
    // Keep only filenames of confirmed edits on the public turn. Discard patches,
    // command text and tool output, including failed and interrupted attempts.
    if(own&&request&&row?.type==='event_msg'&&p.type==='patch_apply_end'&&p.success===true&&
        p.changes&&typeof p.changes==='object'&&!Array.isArray(p.changes)){
      (request.edits??=[]).push(...Object.keys(p.changes).slice(0,200));
    }
    if(!own||row?.type!=='response_item'||p.type!=='message'||p.channel==='analysis')continue;
    if(p.role==='assistant'&&!['final','commentary'].includes(p.channel)&&!['final_answer','commentary'].includes(p.phase)){
      diagnostics.push({code:'unknown_assistant_visibility',line});continue;
    }
    if(!['assistant','user'].includes(p.role))continue;
    out.push({line,offset,length,role:p.role,body:textOf(p.content),time:row.timestamp,
      phase:p.channel??p.phase??'user',nativeId:p.id,model,branch});
    if(p.role==='user')request=out.at(-1);
  }
  return verified?out:null;
}
