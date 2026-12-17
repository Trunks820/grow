import fs from 'node:fs';
import path from 'node:path';
import {adapters,location,issue} from '../local-ai.mjs';
import {dataDirectory,settingsFile,readProjects} from '../settings.mjs';
import {hash,normalizePath} from '../work-record-reader.mjs';
import {saveJson} from '../project-activity-sync.mjs';
import {gitOwner} from '../project-scope.mjs';
import {isLocalAbsolute} from '../sources/common.mjs';
import {discoverCLI} from './transport.mjs';

const read=()=>JSON.parse(fs.readFileSync(settingsFile(),'utf8').replace(/^\uFEFF/,''));
const day=86400000;
export const sourceProblems={
  source_missing:'未找到记录目录',index_unavailable:'未找到会话索引',access_denied:'没有读取权限',
  partial:'部分会话未读全',read_error:'读取失败，检查目录或版本',scope_mismatch:'无法确认会话所属目录',
  metadata_too_large:'索引过大',size_limit:'该格式超过 64 MB',row_size_limit:'单条记录超过 32 MB',
  source_changed:'会话仍在写入，下次自动重试',missing:'记录已移动',
  state_unavailable:'项目记录尚未就绪',local_sync_failed:'本机补充记录采集失败',
  stale_scope:'项目范围已变化，等待重新采集',no_public_messages_in_range:'当前范围内没有可预览的对话'
};
const invalid=(message,status=400)=>Object.assign(Error(message),{status});
function checkTools(ids){
  if(!Array.isArray(ids)||ids.some(id=>!adapters.has(id))||new Set(ids).size!==ids.length)
    throw invalid('来源选择无效。');
}
function directory(raw,scanParent=false){
  // Do not follow network locations, drive roots, the application or its private data.
  if(!isLocalAbsolute(raw))return null;
  try{
    const full=fs.realpathSync.native(raw);
    if(!isLocalAbsolute(full)||!fs.statSync(full).isDirectory()||full===path.parse(full).root)return null;
    const key=normalizePath(full);
    for(const excluded of [dataDirectory(),path.resolve(import.meta.dirname,'..')]){
      const folder=normalizePath(excluded);
      if(key===folder||key.startsWith(folder+'/')||(!scanParent&&folder.startsWith(key+'/')))return null;
    }
    return full;
  }catch{return null;}
}

// Discovery never runs a command in an unselected repository. Read only the
// final HEAD movement time. A worktree's external gitdir is not followed.
export function lastGitActivity(dir){
  let fd;
  try{
    const meta=path.join(dir,'.git'),logs=path.join(meta,'logs'),file=path.join(logs,'HEAD');
    if(!fs.lstatSync(meta).isDirectory()||!fs.lstatSync(logs).isDirectory())return 0;
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||!stat.size)return 0;
    fd=fs.openSync(file,'r');
    const tail=Buffer.alloc(Math.min(4096,stat.size));
    fs.readSync(fd,tail,0,tail.length,stat.size-tail.length);
    const row=tail.toString().trimEnd().split('\n').at(-1);
    const at=Number(row.split('\t',1)[0].match(/ (\d{9,11}) [+-]\d{4}$/)?.[1])*1000;
    return at>0&&at<=Date.now()?at:0;
  }catch{return 0;}
  finally{if(fd!==undefined)fs.closeSync(fd);}
}

const ignored=new Set(['node_modules','vendor','dist','build','target','out','coverage','__pycache__']);
function scanWorkspace(raw){
  const root=directory(raw,true);
  if(!root||fs.lstatSync(raw).isSymbolicLink())throw invalid('请选择本机工作目录，不能使用盘符根目录、链接或应用数据目录。');
  const rows=new Map();
  let skipped=0;
  function visit(dir,level){
    try{
      if(fs.lstatSync(path.join(dir,'.git'),{throwIfNoEntry:false})){
        const project=directory(dir);
        if(project&&gitOwner(dir))rows.set(normalizePath(project),{
          path:project,name:path.basename(project),updated:lastGitActivity(project),tools:[],git:true
        });
        else skipped++;
        return;
      }
      if(level>=2)return;
      for(const item of fs.readdirSync(dir,{withFileTypes:true})){
        if(!item.isDirectory()||item.isSymbolicLink()||item.name.startsWith('.')||ignored.has(item.name.toLowerCase()))continue;
        const child=directory(path.join(dir,item.name),true);
        if(child)visit(child,level+1);
      }
    }catch{skipped++;}
  }
  visit(root,0);
  return {rows,skipped};
}
// Both settings pages derive from the same inventory. Detection only checks
// known locations and executable metadata. Never probe a model here.
export function inventory(settings=read()){
  const channels=discoverCLI();
  const tools=[...adapters].map(([id,adapter])=>{
    let problem;
    try{location(id,settings);}catch(e){problem=issue(e);}
    const cli=adapters.get(adapter.family||id)?.reviewCLI;
    return {id,name:adapter.name,kind:adapter.kind,tier:adapter.tier,problem,
      channel:channels.find(c=>c.id===cli?.command)?.id};
  });
  return {tools,channels};
}
export function getSetup(projects){
  const settings=read();
  const selected=settings.sources??[...new Set(projects.flatMap(p=>p.config.sources))];
  const tools=inventory(settings).tools.map(tool=>{
    const {id}=tool;
    const tracked=projects.filter(p=>p.config.sources.includes(id));
    const successes=tracked.map(p=>p.state.last_success?.[id]).filter(Boolean).sort();
    let problem=tracked.flatMap(p=>p.state.diagnostics??[]).find(d=>d.tool===id)?.code;
    if(!problem)problem=tracked.flatMap(p=>Object.values(p.state.sources)).find(s=>s.descriptor.tool===id&&
       !['available','no_public_messages_in_range'].includes(s.coverage.status))?.coverage.status;
    return {...tool,selected:selected.includes(id),problem:tool.problem||problem,last:successes.at(-1),
      count:tracked.reduce((n,p)=>n+(p.state.catalog_counts?.[id]||0),0)};
  });
  return {revision:settings.revision??0,tools,sourceProblems,projects:settings.projects.map(p=>({
    path:p.path,name:p.name,enabled:p.enabled!==false,git:!!gitOwner(p.path)
  }))};
}
export function discoverProjects(ids,folder){
  checkTools(ids);
  const scan=folder===undefined?null:scanWorkspace(folder);
  const settings=read(),projects=scan?.rows||new Map(),issues={};
  const found=scan?[...projects.keys()]:null;
  const known=settings.projects.map(p=>p.path).sort((a,b)=>b.length-a.length);
  const cutoff=Date.now()-30*day;
  for(const id of ids){
    try{
      const adapter=adapters.get(id);
      adapter.projects(location(id,settings),(raw,time)=>{
        if(!Number.isFinite(time)||time<cutoff)return;
        if(typeof raw!=='string'||!path.isAbsolute(raw))return;
        if(found){
          const key=normalizePath(raw);
          if(!found.some(root=>key===root||key.startsWith(root+'/')))return;
        }
        const cwd=directory(raw.replace(/^\\\\\?\\/,''));
        if(!cwd)return;
        const owner=gitOwner(cwd);
        const match=owner&&known.find(p=>normalizePath(p).startsWith(normalizePath(owner)+'/')&&
          (normalizePath(p)===normalizePath(cwd)||normalizePath(cwd).startsWith(normalizePath(p)+'/')));
        const dir=match||directory(owner)||cwd;
        const key=normalizePath(dir);
        if(scan&&!projects.has(key))return;
        const row=projects.get(key)??{path:dir,name:path.basename(dir),updated:0,tools:[],git:!!owner};
        row.updated=Math.max(row.updated,time);
        if(!row.tools.includes(id))row.tools.push(id);
        projects.set(key,row);
      });
    }catch(e){issues[id]=issue(e);}
  }
  return {projects:[...projects.values()].sort((a,b)=>b.updated-a.updated||a.name.localeCompare(b.name)),
    issues,skipped:scan?.skipped||0};
}
export function saveSetup({revision,sources,paths,historyDays=7}){
  checkTools(sources);
  if(![1,3,7,15].includes(historyDays))throw invalid('请选择首次读取本机记录的天数。');
  const firstDay=new Date();
  firstDay.setHours(0,0,0,0);
  firstDay.setDate(firstDay.getDate()-historyDays+1);
  const settings=read();
  if(revision!==(settings.revision??0))throw invalid('设置已更新，请重新打开。',409);
  if(!Array.isArray(paths)||paths.some(p=>typeof p!=='string'||!path.isAbsolute(p)))throw invalid('请选择本机项目目录。');
  const known=new Map(settings.projects.map(p=>[normalizePath(p.path),p]));
  const names=new Set(['all',...settings.projects.map(p=>p.name.toLowerCase())]);
  const selected=new Set();
  for(const raw of paths){
    const prior=known.get(normalizePath(raw));
    const dir=directory(raw);
    if(!dir&&!(prior&&prior.enabled!==false))throw invalid('目录不可用。请检查本机路径，避开应用和数据目录。');
    const key=normalizePath(dir||prior.path);
    selected.add(key);
    if(known.has(key))continue;
    const title=path.basename(dir);
    let name=title;
    for(let i=2;names.has(name.toLowerCase());i++)name=title+' ('+i+')';
    names.add(name.toLowerCase());
    known.set(key,{id:'p-'+hash(key).slice(0,20),name,path:dir,watch_from:firstDay.toISOString()});
  }
  // Disabling a project only suspends collection. It neither deletes nor reassigns evidence.
  settings.sources=sources;
  settings.projects=[...known].map(([key,p])=>({...p,enabled:selected.has(key),sources:selected.has(key)?sources:[]}));
  settings.revision=revision+1;
  const configs=readProjects(settingsFile(),settings);
  saveJson(settingsFile(),settings);
  try{saveJson(path.join(dataDirectory(),'settings.last-good.json'),settings);}catch{/* Keep the accepted configuration. */}
  return {configs,revision:settings.revision};
}
