import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {adapters,location} from '../local-ai.mjs';
import {within,textOf,isLocalAbsolute} from '../sources/common.mjs';
import {redact,normalizePath} from '../work-record-reader.mjs';
import {originalLine,digestFile,fingerprint} from '../session-stream.mjs';
import {workspaceInfo,requestText} from '../project-scope.mjs';

const mb=1024*1024;
const previews=new Map();
export function clearAttachments(){previews.clear();}
const supportedImage=/\.(png|jpe?g|webp|gif)$/i;
const supportedText=/\.(txt|md|csv|log|json|yaml|yml|xml|ini|toml|html|css|py|ts|js|sql|java|cs)$/i;
const safeName=name=>redact(path.basename(String(name||'附件'))).replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,180);

function imageData(bytes){
  if(!bytes?.length||bytes.length>6*mb)return;
  const tag=bytes.toString('hex',0,12);
  const type=tag.startsWith('89504e470d0a1a0a')?'png':tag.startsWith('ffd8ff')?'jpeg':
    /^47494638(37|39)61/.test(tag)?'gif':/^52494646.{8}57454250/.test(tag)?'webp':'';
  if(type)return 'data:image/'+type+';base64,'+bytes.toString('base64');
}

// Never resolve a URL, markdown link or a path supplied by a model. Only
// selected local checkouts and Codex's own clipboard image pattern qualify.
function allowedFile(config,file){
  if(!isLocalAbsolute(file)||file.length>1024||/[:\x00-\x1f"<>|?*]/.test(file.slice(process.platform==='win32'?2:0))||
    file.split(/[\\/]/).some(s=>s.startsWith('.')||/[. ]$/.test(s)))return false;
  const dir=path.dirname(file);
  const clip=(normalizePath(dir)===normalizePath(os.tmpdir())||process.platform==='darwin'&&normalizePath(dir)===normalizePath(fs.realpathSync.native(os.tmpdir())))&&
    /^codex-clipboard-[a-f0-9-]{36}\.(png|jpg|jpeg|webp)$/i.test(path.basename(file));
  if(!clip&&!workspaceInfo(config,dir))return false;
  if(!fs.lstatSync(file,{throwIfNoEntry:false})?.isFile())return false;
  return within(clip?os.tmpdir():dir,file)&&normalizePath(fs.realpathSync.native(file))===normalizePath(file);
}

function fileChoice(config,raw,name){
  const item={name:safeName(name),type:'file'};
  try{
    if(!allowedFile(config,raw))return item;
    const stat=fs.statSync(raw);
    const ticket=randomUUID();
    previews.set(ticket,{config,file:raw,size:stat.size,mtime:stat.mtimeMs,expires:Date.now()+600000});
    item.ticket=ticket;
    item.size=stat.size;
    if(supportedImage.test(raw)&&stat.size<=6*mb)item.type='image';
    else if(supportedText.test(raw)&&stat.size<=mb)item.type='text';
  }catch{/* A deleted, moved or inaccessible file remains a named reference. */}
  return item;
}

// Tickets are issued only while opening the matching evidence. Never accept
// a filename from the renderer or pass it to a command interpreter.
export function attachment(ticket,reveal){
  const entry=previews.get(ticket);
  if(!entry||Date.now()>entry.expires||!allowedFile(entry.config,entry.file))throw Error();
  const {file,size,mtime}=entry,stat=fs.statSync(file);
  if(stat.size!==size||stat.mtimeMs!==mtime)throw Error();
  if(reveal)return file;
  if(supportedImage.test(file)&&size<=6*mb){
    const image=imageData(fs.readFileSync(file));
    if(image)return {image};
  }
  if(supportedText.test(file)&&size<=mb){
    const raw=fs.readFileSync(file,'utf8');
    if(!raw.includes('\0'))return {text:redact(raw.slice(0,64000)),truncated:raw.length>64000};
  }
  throw Error();
}

function filesIn(text){
  if(!/^# Files mentioned by the user:[ \t]*\r?$/m.test(text))return [];
  const files=[];
  for(const line of text.split(/\r?\n/)){
    if(/^# My request|^Distinguish instructions/.test(line))break;
    const m=line.match(/^## (.{1,200}?):\s*((?:[a-z]:[\\/]|\/).{1,1020})$/i);
    if(m){
      const file=m[2].trim(),name=path.basename(file);
      files.push({path:name.toLowerCase()===m[1].trim().toLowerCase()?file:'',name});
    }
    if(files.length>=16)break;
  }
  return files;
}

// Reopen only public user turns from the approved reader and the exact
// collected file revision. No binary data is persisted or used in prompts.
export function evidenceReader(){
  previews.clear();
  const cache=new Map();
  let remaining=96*mb,imageBudget=12*mb;
  function attachments(config,source,event){
    const d=source.descriptor;
    if(event.role!=='user'||!['codex','claude_code'].includes(d.tool)||!config.sources.includes(d.tool)||
      !workspaceInfo(config,d.workspace_path||config.project.path))return [];
    if(!adapters.get(d.tool).allowed(location(d.tool,config),d))return [];
    const stamp=fingerprint(d.file);
    if(!cache.has(d.file))cache.set(d.file,{stamp,digest:digestFile(d.file).file_sha256});
    const checked=cache.get(d.file);
    if(stamp!==checked.stamp||checked.digest!==source.raw_sha256)return [];
    let raw;
    if(Number.isSafeInteger(event.evidence.offset)){
      if(event.evidence.length>remaining)return [];
      remaining-=event.evidence.length;
      raw=originalLine(d.file,event.evidence);
    }else{
      const size=fs.statSync(d.file).size;
      if(size>remaining||size>64*mb)return [];
      remaining-=size;
      raw=JSON.parse(fs.readFileSync(d.file,'utf8').replace(/^\uFEFF/,'').split(/\r?\n/)[event.evidence.line-1]);
    }
    if(!raw||fingerprint(d.file)!==stamp)return [];
    const message=d.tool==='codex'?raw.payload:raw.message;
    if(message?.role!=='user'||(d.tool==='codex'?raw.type!=='response_item'||message.type!=='message':
      raw.type!=='user'||raw.isSidechain||raw.sessionId!==d.session_id))return [];
    const text=textOf(message.content);
    const files=filesIn(text).map(f=>fileChoice(config,f.path,f.name));
    let index=0;
    const candidates=files.filter(f=>supportedImage.test(f.name));
    for(const part of Array.isArray(message.content)?message.content:[]){
      if(!part||files.length>=24)break;
      if(['document','input_file','file'].includes(part.type)){
        const name=safeName(part.filename||part.name||part.title||'文件附件');
        if(!files.some(f=>f.name===name))files.push({name,type:'file'});
      }
      if(!['image','input_image','image_url'].includes(part.type))continue;
      const url=part.image_url?.url||part.image_url;
      const data=part.source?.type==='base64'?part.source.data:typeof url==='string'&&/^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(url)?url.slice(url.indexOf(',')+1):null;
      let item=candidates[index++];
      if(!item){item={name:'图片 '+index,type:'file'};files.push(item);}
      if(typeof data!=='string'||data.length>8*mb||data.length*0.75>imageBudget)continue;
      const image=imageData(Buffer.from(data,'base64'));
      if(image){item.image=image;item.type='image';imageBudget-=data.length*0.75;}
    }
    return files;
  }
  return (config,source,event)=>{
    if(!event||source?.coverage.status!=='available'||event.period!=='in_window')return {};
    const text=event.role==='user'?requestText(event.text):event.text;
    let files=[];
    try{files=attachments(config,source,event);}catch{/* Missing original, retain the local text. */}
    return {quote:redact(text).slice(0,64000),truncated:text.length>64000,files};
  };
}
