import {digestTool} from '../vendor/grow-loop/catalog.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {entries,session,within,same,sha,normalize,readMeta,publicText,textOf} from './common.mjs';

export const wholeJson=true;
export const reviewCLI={
  ...digestTool('gemini'),
  requires:['--admin-policy','--approval-mode','--allowed-mcp-server-names','--extensions','--output-format','--prompt'],
  args({modelArgs,policy}){
    const file=policy('toml','[[rule]]\ntoolName = "*"\ndecision = "deny"\npriority = 999\n');
    return ['--admin-policy',file,'--approval-mode','plan','--extensions','none',
      '--allowed-mcp-server-names','daysill-no-servers','--output-format','json',...modelArgs,
      '--prompt','请只按标准输入的摘要返回要求的 JSON，不调用任何工具。'];
  },
  decode({json}){
    if(!json.error&&!json.stats?.tools?.totalCalls)return json.response;
  }
};
export function locate(options){return {root:options?.root||path.join(os.homedir(),'.gemini','tmp')};}
const hashVariants=root=>new Set([root,root.toLowerCase(),root.replaceAll('\\','/'),root.replaceAll('\\','/').toLowerCase()].map(sha));
const accepts=name=>/^session-[a-z0-9_.-]+\.jsonl?$/i.test(name);
function registry(loc){
  const file=path.join(path.dirname(loc.root),'projects.json');
  return fs.existsSync(file)&&!fs.lstatSync(file).isSymbolicLink()?readMeta(file).projects||{}:{};
}
function locations(loc,root){
  const names=hashVariants(root);
  for(const [key,slug] of Object.entries(registry(loc)))if(same(key,root)&&/^[a-z0-9-]+$/.test(slug))names.add(slug);
  return [...names].map(name=>path.join(loc.root,name,'chats'));
}
export function projects(loc,add,roots){
  for(const [root,slug] of Object.entries(registry(loc))){
    if(!/^[a-z0-9-]+$/.test(slug))continue;
    if(roots){add(root,0);continue;}
    const dir=path.join(loc.root,slug,'chats');
    if(!within(loc.root,dir))continue;
    for(const f of entries(dir))if(f.isFile()&&accepts(f.name))add(root,fs.statSync(path.join(dir,f.name)).mtimeMs);
  }
}
export function sessions(loc,root){
  const out=[];
  for(const dir of locations(loc,root)){
    if(!within(loc.root,dir))continue;
    for(const f of entries(dir)){
      const file=path.join(dir,f.name);
      if(!f.isFile()||!accepts(f.name)||(file.endsWith('.json')&&fs.existsSync(file+'l')))continue;
      out.push(session(file,sha(normalize(file)),root));
    }
  }
  return out;
}
export function allowed(loc,s){
  return within(loc.root,s.file)&&accepts(path.basename(s.file))&&sha(normalize(s.file))===s.session_id&&
    locations(loc,s.workspace_path).some(dir=>same(path.dirname(s.file),dir));
}
export function messages(rows,source,root){
  const header=rows[0]?.value;
  if(!header?.sessionId||!hashVariants(root).has(header.projectHash)||header.kind==='subagent')return null;
  const byId=new Map();
  function add(m,line){
    if(m?.id&&['user','gemini'].includes(m.type))byId.set(m.id,{...m,line});
  }
  function patch(p,line){
    if(!p)return;
    for(const id of p.removeIds||[])byId.delete(id);
    for(const m of p.updates||[p]){
      const prior=byId.get(m.id);
      if(prior&&m.content!==undefined)byId.set(m.id,{...prior,content:m.content,displayContent:null,line});
    }
    if(Array.isArray(p.orderIds)){
      const ordered=p.orderIds.map(id=>byId.get(id)).filter(Boolean);
      byId.clear();for(const msg of ordered)byId.set(msg.id,msg);
    }
  }
  for(const {line,value:r} of rows){
    const m=r?.$set||r;
    if(m?.kind==='subagent'||m?.projectHash&&m.projectHash!==header.projectHash)return null;
    if(Array.isArray(m?.messages)){byId.clear();for(const msg of m.messages)add(msg,line);}
    else if(r?.$patch)patch(r.$patch,line);
    else if(r?.$rewindTo!==undefined){
      let remove=false;
      for(const id of byId.keys()){if(id===r.$rewindTo)remove=true;if(remove)byId.delete(id);}
      if(!remove)byId.clear();
    }else add(r,line);
  }
  return [...byId.values()].map(m=>{
    const user=m.type==='user';
    const body=publicText(textOf(user?(m.displayContent??m.content):m.content));
    if(user&&/^\s*(?:[/?]|<session_context>|<hook_context>)/i.test(body))return null;
    return {line:m.line,role:user?'user':'assistant',body,time:m.timestamp,nativeId:m.id,model:m.model};
  }).filter(Boolean);
}
