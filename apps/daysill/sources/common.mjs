import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

export const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const sha=value=>createHash('sha256').update(value).digest('hex');
// Preserve distinct paths on case-sensitive volumes. Windows keeps the same
// canonical identity used for existing enrollment IDs and permissions.
export const normalize=p=>process.platform==='win32'?
  path.resolve(p.replace(/^\\\\\?\\/, '')).replaceAll('\\','/').toLowerCase():path.resolve(p);
export function isLocalAbsolute(p){
  return typeof p==='string'&&!/[\0\r\n]/.test(p)&&
    (process.platform==='win32'?/^[a-z]:[\\/]/i.test(p):/^\/(?!\/)/.test(p));
}
export const same=(a,b)=>typeof a==='string' && path.isAbsolute(a) && normalize(a)===normalize(b);
export const entries=dir=>fs.existsSync(dir)?fs.readdirSync(dir,{withFileTypes:true}):[];
export const iso=t=>t!=null&&Number.isFinite(new Date(t).getTime())?new Date(t).toISOString():null;
export function within(folder,target){
  if(!fs.existsSync(folder)||!fs.existsSync(target)||fs.lstatSync(target).isSymbolicLink())return false;
  const rel=path.relative(fs.realpathSync(folder),fs.realpathSync(target));
  return !!rel && rel!=='..' && !rel.startsWith('..'+path.sep) && !path.isAbsolute(rel);
}
export function readMeta(file) {
  if(fs.statSync(file).size>2*1024*1024)throw Error('metadata_too_large');
  return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
}
export function prefix(file,limit=65536) {
  const fd=fs.openSync(file,'r');
  try {
    const chunk=Buffer.alloc(limit);
    return chunk.subarray(0,fs.readSync(fd,chunk,0,limit,0));
  } finally {fs.closeSync(fd);}
}
export function query(file,sql,params=[]){
  const db=new DatabaseSync(file,{readOnly:true});
  try{return db.prepare(sql).all(...params);}finally{db.close();}
}
export function textOf(parts){
  return typeof parts==='string'?parts:Array.isArray(parts)?parts.filter(p=>
    !p?.thought&&!p?.thinking&&(p?.type==null||['input_text','text','output_text'].includes(p.type))&&
    typeof p.text==='string').map(p=>p.text).join('\n'):'';
}
export function publicText(body){
  const text=body.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi,'')
    .replace(/<(think|thinking|reasoning|analysis)>[\s\S]*?<\/\1>/gi,'').trim();
  return /<\/?(?:think|thinking|analysis|reasoning|system-reminder)\b/i.test(text)?'':text;
}
export function session(file,id,workspace,updated){
  return {file,session_id:id,workspace_path:workspace,updated_at:iso(updated??fs.statSync(file).mtime)};
}
