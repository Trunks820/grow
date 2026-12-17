import fs from 'node:fs';
import {createHash} from 'node:crypto';

export const streamable=s=>['codex','claude_code','claude_desktop','qoder'].includes(s.tool)&&s.file.endsWith('.jsonl');
const block=512*1024, rowLimit=32*1024*1024;
export function fingerprint(file){
  const s=fs.statSync(file,{bigint:true});
  if(!s.isFile())throw Error('source_not_file');
  return [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':');
}

// For a growing file verify the old bytes before reusing any prior events.
// A rewrite followed by an append can otherwise look exactly like a normal turn.
export function digestFile(file,priorLength=0){
  const fd=fs.openSync(file,'r');
  try{
    const size=fs.fstatSync(fd).size;
    const digest=createHash('sha256'),buf=Buffer.allocUnsafe(block);
    let pos=0,prefix;
    while(pos<size){
      const stop=priorLength>pos&&priorLength<size?priorLength:size;
      const count=fs.readSync(fd,buf,0,Math.min(block,stop-pos),pos);
      if(!count)throw Error('source_changed');
      digest.update(buf.subarray(0,count));
      pos+=count;
      if(pos===priorLength&&pos<size)prefix=digest.copy().digest('hex');
    }
    return {bytes:size,file_sha256:digest.digest('hex'),prefix};
  }finally{fs.closeSync(fd);}
}

// The resume point is the beginning of the last public user turn. Replaying
// the turn retains pending tool results, partial writes and branch transitions.
export function* jsonLines(file,coverage,resume){
  const fd=fs.openSync(file,'r');
  let pos=resume?.offset||0,begin=pos,line=resume?.line||1;
  let parts=[],length=0;
  const consume=(piece,complete)=>{
    length+=piece.length;
    if(length>rowLimit)throw Error('row_size_limit');
    if(piece.length)parts.push(piece);
    if(!complete)return;
    const raw=parts.length===1?parts[0]:Buffer.concat(parts,length);
    const offset=begin;
    begin+=length+1;
    length=0;parts=[];
    const at=line++;
    const text=raw.toString('utf8').trim();
    if(!text)return;
    try{
      const value=JSON.parse(text);
      coverage.records++;
      return {line:at,value,offset,length:raw.length};
    }catch{
      coverage.diagnostics.push({code:'invalid_json',line:at});
    }
  };
  try{
    while(pos<coverage.bytes){
      const buf=Buffer.allocUnsafe(Math.min(block,coverage.bytes-pos));
      const n=fs.readSync(fd,buf,0,buf.length,pos);
      if(!n)throw Error('source_changed');
      pos+=n;
      let from=0;
      for(let i=buf.indexOf(10);i>=0&&i<n;i=buf.indexOf(10,from)){
        const row=consume(buf.subarray(from,i),true);
        if(row)yield row;
        from=i+1;
      }
      if(from<n)consume(buf.subarray(from,n),false);
    }
    if(length){
      const row=consume(Buffer.alloc(0),true);
      if(row)yield row;
    }
  }finally{fs.closeSync(fd);}
}

export function originalLine(file,evidence){
  const {offset,length}=evidence;
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(length)||length<=0||length>rowLimit)return null;
  const fd=fs.openSync(file,'r');
  try{
    const buf=Buffer.allocUnsafe(length);
    if(fs.readSync(fd,buf,0,length,offset)!==length)throw Error('source_changed');
    return JSON.parse(buf.toString('utf8').trim());
  }finally{fs.closeSync(fd);}
}
