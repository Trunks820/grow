import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import {appData} from './database.mjs';
import {entries,isLocalAbsolute,normalize,prefix,readMeta,session,uuid,within} from './common.mjs';
import * as claude from './claude_code.mjs';

const children=dir=>entries(dir).filter(e=>e.isDirectory()&&!e.isSymbolicLink()).map(e=>path.join(dir,e.name));
function* sandboxes(loc){
  // An app index pointing to the regular Claude Code history is not a
  // second source. Only separate on-disk Code transcripts qualify.
  for(const base of ['claude-code-sessions','local-agent-mode-sessions']){
    const parent=path.join(loc.root,base);
    if(!within(loc.root,parent))continue;
    for(const account of children(parent)){
      for(const org of children(account)){
        for(const dir of children(org)){
          if(!/^local_[\w-]+$/.test(path.basename(dir)))continue;
          const root=path.join(dir,'.claude','projects'),meta=dir+'.json';
          if(within(loc.root,root)&&within(loc.root,meta)&&fs.statSync(root).isDirectory())yield {root,meta};
        }
      }
    }
  }
}
// A location is scoped to one discovery pass. Never enumerate every
// sandbox again for each project or for each message in that pass.
const codeIndex=new WeakMap();
function codeSessions(loc){
  if(codeIndex.has(loc))return codeIndex.get(loc);
  const index=new Map();
  for(const box of sandboxes(loc)){
    const id=readMeta(box.meta)?.cliSessionId;
    if(typeof id!=='string'||!uuid.test(id))continue;
    claude.projects(box,dir=>{
      for(const row of claude.sessions(box,dir)){
        if(row.session_id!==id||!claude.allowed(box,row))continue;
        index.set(row.file,row);
      }
    });
  }
  codeIndex.set(loc,index);
  return index;
}
export const claudeDesktop={
  locate(options){return {root:options?.root||path.join(appData(),'Claude')};},
  check(loc){if(sandboxes(loc).next().done)throw Error('source_missing');},
  projects(loc,add){
    for(const s of codeSessions(loc).values())add(s.workspace_path,Date.parse(s.updated_at));
  },
  sessions(loc,root){
    const key=normalize(root);
    return [...codeSessions(loc).values()].filter(s=>normalize(s.workspace_path)===key);
  },
  allowed(loc,s){
    if(!within(loc.root,s.file))return false;
    const parts=path.relative(loc.root,s.file).split(path.sep);
    if(parts.length!==8||!['local-agent-mode-sessions','claude-code-sessions'].includes(parts[0])||
       !/^local_[\w-]+$/.test(parts[3])||parts[4]!=='.claude'||parts[5]!=='projects')return false;
    const dir=path.join(loc.root,...parts.slice(0,4)),meta=dir+'.json';
    return within(loc.root,meta)&&readMeta(meta)?.cliSessionId===s.session_id&&
      claude.allowed({root:path.join(dir,'.claude','projects')},s);
  },
  messages:claude.messages
};

const qoderIndex=new WeakMap();
function transcripts(loc){
  if(qoderIndex.has(loc))return qoderIndex.get(loc);
  const groups=new Map();
  for(const dir of children(loc.root)){
    const logs=path.join(dir,'transcript');
    if(!within(loc.root,logs))continue;
    for(const entry of entries(logs)){
      if(!entry.isFile()||!entry.name.endsWith('.jsonl'))continue;
      const file=path.join(logs,entry.name),id=path.basename(file,'.jsonl');
      if(!within(loc.root,file)||!/^[a-zA-Z0-9_-]{1,160}$/.test(id))continue;
      // Encoded project names are not reversible. Require the session's own cwd.
      for(const line of prefix(file).toString('utf8').split(/\r?\n/)){
        if(!line.includes('"cwd"'))continue;
        let r;
        try{r=JSON.parse(line);}catch{continue;}
        if(r.sessionId!==id||!isLocalAbsolute(r.cwd)||r.isSidechain)break;
        const key=normalize(r.cwd);
        if(!groups.has(key))groups.set(key,[]);
        groups.get(key).push(session(file,id,r.cwd));
        break;
      }
    }
  }
  qoderIndex.set(loc,groups);
  return groups;
}
export const qoder={
  locate(options){return {root:options?.root||path.join(os.homedir(),'.qoder','projects')};},
  projects(loc,add){
    for(const rows of transcripts(loc).values())for(const s of rows)add(s.workspace_path,Date.parse(s.updated_at));
  },
  sessions(loc,root){return transcripts(loc).get(normalize(root))||[];},
  allowed(loc,s){
    const parts=path.relative(loc.root,s.file).split(path.sep);
    return parts.length===3&&parts[1]==='transcript'&&parts[2]===s.session_id+'.jsonl'&&within(loc.root,s.file);
  },
  messages:claude.messages
};
