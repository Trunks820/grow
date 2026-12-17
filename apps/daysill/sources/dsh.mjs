import {digestTool} from '../vendor/grow-loop/catalog.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {zstdDecompressSync} from 'node:zlib';
import {entries,within,prefix,uuid,session,same,iso,publicText,textOf} from './common.mjs';

export function locate(options){return {root:options?.root||path.join(os.homedir(),'.dsh','sessions')};}
const folder=(loc,dir)=>path.join(loc.root,'--'+dir.replace(/:[\\/]/g,'-').replace(/[\\/]/g,'-')+'--');
const valid=id=>uuid.test(id.replace(/^session-/,''));
const filename='session.v4.jsonl.zstd';
export const reviewCLI={
  ...digestTool('dsh'),
  note:'单次模式需要启动 Daysill 时已有 DEEPSEEK_API_KEY 环境变量。不会读取桌面端登录或修改你的 DSH 配置。',
  help:['headless','--help'],requires:['--json','--permission-mode','--approval-policy','stdin'],
  env:cwd=>({DSH_HOME:path.join(cwd,'dsh'),DSH_PERMISSION_MODE:'read-only'}),
  args({model,policy}){
    const disabled=['tool-bash','tool-pwsh','tool-jobs','tool-fs','tool-fs-search','tool-working-directory',
      'tool-skill','tool-subagent-control','tool-subagent','tool-subagent-fork','tool-workflow','tool-todo','tool-goal',
      'tool-web','skill-filesystem','agent-instructions','mcp-resources','session-title-llm','session-telemetry-otel'];
    const patch=disabled.map(id=>'- id: '+id+'\n  disabled: true\n');
    if(model)patch.push('- id: agent-default-model\n  config:\n    provider: deepseek-official\n    model: '+JSON.stringify(model)+'\n');
    return ['headless','--patch',policy('yml',patch.join('')),'--permission-mode','read-only','--approval-policy','never','--json','-'];
  },
  decode({events}){
    const end=events.at(-1);
    if(end?.type==='final'&&end.reason?.kind==='completed'&&!events.some(e=>/^tool_|^error$/.test(e.type)))return end.text;
  }
};
export function sessions(loc,root){
  const dir=folder(loc,root);
  if(!within(loc.root,dir))return [];
  return entries(dir).filter(d=>d.isDirectory()&&valid(d.name)&&within(dir,path.join(dir,d.name,filename)))
    .map(d=>session(path.join(dir,d.name,filename),d.name,root));
}
export function allowed(loc,s){
  return valid(s.session_id)&&within(loc.root,s.file)&&same(path.join(folder(loc,s.workspace_path),s.session_id,filename),s.file);
}
export function projects(loc,add,roots){
  const prefixes=roots?.map(dir=>folder(loc,dir).slice(0,-2).toLowerCase()+'-');
  for(const sub of entries(loc.root)){
    if(!sub.isDirectory())continue;
    const dir=path.join(loc.root,sub.name);
    if(prefixes&&!prefixes.some(p=>dir.toLowerCase().startsWith(p)))continue;
    const files=entries(dir).filter(d=>d.isDirectory()&&valid(d.name)).map(d=>path.join(dir,d.name,filename))
      .filter(file=>within(loc.root,file)).map(file=>({file,at:fs.statSync(file).mtimeMs})).sort((a,b)=>b.at-a.at);
    for(const {file,at} of files.slice(0,3)){
      try{
        const bytes=zstdDecompressSync(prefix(file),{maxOutputLength:256*1024});
        const h=JSON.parse(bytes.toString('utf8').split('\n',1)[0]);
        if(h.type==='session'&&h.version===4&&h.id===path.basename(path.dirname(file))&&!h.parentSession&&
           typeof h.cwd==='string'&&path.isAbsolute(h.cwd)&&same(folder(loc,h.cwd),dir)){add(h.cwd,at);break;}
      }catch{continue;}
    }
  }
}
// Node 24 reads one Zstd frame at a time.
export function decode(bytes){
  const frames=[],limit=64*1024*1024;let total=0,offset=0;
  while(offset<bytes.length){
    if(total>=limit||frames.length>=65536)throw Error('source_size_limit');
    const {buffer,engine}=zstdDecompressSync(bytes.subarray(offset),{info:true,maxOutputLength:limit-total});
    const used=engine.bytesWritten;
    engine.close();
    if(!(used>0&&used<=bytes.length-offset))throw Error('invalid_frame');
    frames.push(buffer);offset+=used;total+=buffer.length;
  }
  return Buffer.concat(frames,total);
}
export function messages(rows,source,root){
  const header=rows[0]?.value;
  if(header?.type!=='session'||header.version!==4||header.id!==source.session_id||!same(header.cwd,root)||
      header.parentSession||header.delegationDepth>0)return null;
  const out=[];
  for(const {value:r,line} of rows){
    if(r?.type==='user/message'&&r.data?.source?.kind==='working-directory')break;
    const user=r?.type==='user/message',agent=r?.type==='assistant/message';
    if((!user&&!agent)||r.surfaceOp!=='append')continue;
    const m=user?r.data:r.data?.message;
    if(m?.role!==(user?'user':'assistant')||m?.source?.kind!==(user?'user':'model'))continue;
    out.push({line,role:m.role,body:publicText(textOf(m.content)),time:iso(r.time),nativeId:m.id||r.seq,model:m.source.model});
  }
  return out;
}
