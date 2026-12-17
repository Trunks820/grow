import path from 'node:path';
import fs from 'node:fs';
import {normalizePath,hash,pickerReply} from './work-record-reader.mjs';

// A shared repository is only a discovery boundary. Its current branch does
// not establish the business topic of a chat or the owner of a file.
export function projectRoots(config) {
  const main=path.resolve(config.project.path);
  const roots=[main];
  for(const dir of config.scope?.linked_paths||[]){
    if(!path.isAbsolute(dir))throw Error('需要完整的工作树路径。');
    roots.push(path.resolve(dir));
  }
  const linked=config.scope?.worktrees??(config.review_tools?.length?config.claude_code?.worktrees:null);
  for(const name of linked||[]){
    if(!/^[a-zA-Z0-9_-]+$/.test(name))throw Error('工作树名称无效。');
    roots.push(path.resolve(config.codex.root,'worktrees',name,path.basename(main)));
  }
  return new Map(roots.map(dir=>[normalizePath(dir),dir]));
}

// Walk upward only through existing local directories. A nested checkout, worktree
// marker, inaccessible ancestor or junction is a boundary, never an alias.
export function gitOwner(raw){
  if(typeof raw!=='string'||!path.isAbsolute(raw)||/^[/\\]{2}(?!\?\\[a-z]:)/i.test(raw))return null;
  try{
    let dir=path.resolve(raw.replace(/^\\\\\?\\/,''));
    while(dir!==path.dirname(dir)){
      const stat=fs.lstatSync(dir);
      if(!stat.isDirectory()||stat.isSymbolicLink())return null;
      const marker=path.join(dir,'.git');
      const meta=fs.lstatSync(marker,{throwIfNoEntry:false});
      if(meta){
        if(meta.isSymbolicLink())return null;
        if(meta.isDirectory()&&fs.lstatSync(path.join(marker,'HEAD')).isFile())return dir;
        if(meta.isFile()&&meta.size<4096&&/^gitdir: .+/.test(fs.readFileSync(marker,'utf8')))return dir;
        return null;
      }
      dir=path.dirname(dir);
    }
  }catch{}
  return null;
}
export function workspaceInfo(config,raw,roots=projectRoots(config)){
  if(typeof raw!=='string'||!path.isAbsolute(raw))return null;
  const key=normalizePath(raw);
  if(roots.has(key))return {root:roots.get(key),subdir:''};
  if(!config.scope?.local_only||![...roots.keys()].some(r=>key.startsWith(r+'/')))return null;
  if(config.separate_paths?.some(p=>key===p||key.startsWith(p+'/')))return null;
  const owner=gitOwner(raw);
  if(!owner||!roots.has(normalizePath(owner)))return null;
  const subdir=path.relative(owner,path.resolve(raw.replace(/^\\\\\?\\/,''))).replaceAll('\\','/');
  if(!subdir||subdir.split('/').some(part=>part==='..'||part.toLowerCase()==='.git'))return null;
  return {root:owner,subdir};
}

// Associations are local annotations on the original conversation. No secondary
// source, task, quote, filename or grant is created in the other repository.
export function repositoryLinks(peers,cwd){
  if(!peers?.length)return;
  const roots=peers.map(p=>({...p,key:normalizePath(p.path)})).sort((a,b)=>b.key.length-a.key.length);
  return ({edits,role,phase,body,timestamp})=>{
    const links=new Map();
    function match(raw,verified){
      if(typeof raw!=='string'||raw.length>2048||raw.includes('\0')||/^[\\/]{2}(?!\?\\[a-z]:)/i.test(raw))return;
      const file=normalizePath(path.resolve(cwd,raw.replace(/^\\\\\?\\/,'')));
      const target=roots.find(p=>file.startsWith(p.key+'/'));
      if(!target||timestamp<Date.parse(target.watch))return;
      const rel=file.slice(target.key.length+1);
      if(!rel||rel.split('/').some(s=>s==='.git'||s.includes(':')))return;
      if(verified){
        // Do not follow links or cross into a nested repository.
        let dir=target.path;
        try{
          for(const part of rel.split('/').slice(0,-1)){
            dir=path.join(dir,part);
            if(!fs.lstatSync(dir).isDirectory()||fs.lstatSync(path.join(dir,'.git'),{throwIfNoEntry:false}))return;
          }
        }catch{return;}
      }
      const key=hash(file);
      if(!links.has(key))links.set(key,{project:target.id,file:key,verified});
    }
    for(const file of edits||[])match(file,true);
    if(role==='assistant'&&phase!=='commentary'){
      // A reported edit is only a candidate. The UI also requires an exact
      // changed path in the destination checkout's live Git snapshot.
      for(const line of body.replace(/```[\s\S]*?(?:```|$)/g,'').split(/\r?\n/)){
        if(!/(?:已(?:经)?(?:修改|更新|调整|新增|改动|修复|完成|写入)|修改了|更新了|changed|modified|updated|edited|added)/i.test(line)||
            /(?:不用|不要|未改|没有|不需要|无需|尚未|did not|not (?:modified|changed)|[?？])/i.test(line))continue;
        for(const m of line.matchAll(/(?:[a-z]:[\\/]|(?:\.\.[\\/])+)[^"'`<>|?*，。；、\r\n()[\]]+?\.[a-z0-9_-]+(?=[\s"'`，。；、:：.,;()[\]#]|$)/gi))
          match(m[0],false);
      }
    }
    return [...links.values()].slice(0,100);
  };
}

export function scopedReading(reading,source,config){
  const scope=config.scope;
  if(!scope||!reading.events.length)return reading;
  const workspace=workspaceInfo(config,source.workspace_path||config.project.path);
  if(!workspace)throw Error('source_outside_scope');
  const dedicated=normalizePath(workspace.root)!==normalizePath(config.project.path);
  if(!scope.topics?.length || (scope.other_business&&dedicated)){
    // 子目录沿用所属工作树的业务范围。
    const events=reading.events.map(e=>({...e,text:maskLocalPath(e.text)}));
    const visible=events.filter(e=>e.role!=='user'||!/^\s*<(?:environment_context|system-reminder|permissions instructions|app-context)\b/.test(e.text));
    const inWindow=visible.filter(e=>e.period==='in_window').length;
    return {events:inWindow?visible:[],coverage:{...reading.coverage,in_window:inWindow,public_messages:inWindow?visible.length:0,linked_context:inWindow?visible.length-inWindow:0}};
  }
  const turns=[];
  for(const event of reading.events){
    if(event.role==='user'){
      if(/^\s*<environment_context>[\s\S]*<\/environment_context>\s*$/.test(event.text))continue;
      turns.push([event]);
    }else turns.at(-1)?.push(event);
  }
  const mentions=(words,text)=>words.some(word=>text.includes(word.toLowerCase()));
  const events=[];
  let active=dedicated;
  for(const turn of turns){
    const user=turn[0].text.toLowerCase();
    const reply=turn.slice(1).map(event=>event.text).join('\n').toLowerCase();
    const direct=mentions(scope.topics,user);
    const foreign=mentions(scope.other_topics,user);
    if(foreign){active=false;if(scope.other_business)events.push(...turn);continue;}
    const related=new Set(scope.related.filter(term=>reply.includes(term.toLowerCase())));
    const supported=!mentions(scope.other_topics,reply) && mentions(scope.topics,reply) && related.size>=1;
    if(direct||supported)active=true;
    if(scope.other_business){if(!active)events.push(...turn);continue;}
    if(!active)continue;
    events.push(turn[0]);
    // Keep the user turn, but do not send an unrelated or mixed reply to the model.
    for(const event of turn.slice(1)){
      if(!mentions(scope.other_topics,event.text.toLowerCase()))events.push(event);
    }
  }
  const inWindow=events.filter(e=>e.period==='in_window').length;
  const visible=inWindow?events.map(event=>({...event,
    text:maskLocalPath(event.text)
  })):[];
  return {events:visible,coverage:{...reading.coverage,in_window:inWindow,
    public_messages:inWindow?events.length:0,linked_context:inWindow?events.length-inWindow:0}};
}

function maskLocalPath(text){
  const safe=text.replace(/[A-Za-z]:[\\/][^\s`，。；、）)\]<>"]+/g,'[本机路径]');
  return process.platform!=='darwin'?safe:safe.replace(/\/(?:Users|Volumes|private|tmp|opt|Applications|Library|System|usr|etc)\/[^\r\n`，。；、）)\]<>"]+/g,'[本机路径]');
}
export function requestText(value){
  const text=String(value??'').trim();
  if(!text.startsWith('#'))return pickerReply(text)??text;
  const marker=/^#{1,4}[ \t]*My request(?: for Codex)?[ \t]*[:：][ \t]*/im.exec(text);
  if(marker&&!/```|~~~/.test(text.slice(0,marker.index))){
    const body=text.slice(marker.index+marker[0].length).trim();
    return pickerReply(body)??body;
  }
  if(/^#{1,4}\s*Files mentioned by the user\b/i.test(text))return '';
  return text;
}
function substantial(e){
  const words=requestText(e.text).replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/g,'')
    .replace(/[\s，。！,.!？?~～、]/g,'');
  return !!words&&!/^(?:(?:好的?|好嘞|嗯+|收到|对|行|是的|ok|yes|谢谢|辛苦了|可以|你|那就|先|再|直接|继续|下一步|按(?:照)?(?:原|这个)?方案[一二三四五六七八九十\dAB]?|往下|改|做|搞|执行|开始|测(?:试)?一下|验证一下|看一下|goon|continue|proceed|thanks)(?:吧|了|下|呀)?){1,6}$/i.test(words.slice(0,80));
}
export function userContext(events){
  const users=events.filter(e=>e.role==='user'&&!e.picker_reply&&pickerReply(e.text)===null&&requestText(e.text));
  const topic=users.find(substantial)||users[0];
  const last=users.findLast(substantial);
  return {topic,latest:last||topic,tail:users.at(-1),depth:users.length,hasTopic:!!last};
}

// A user can return to the same chat after accepting or cancelling work.
// Keep the previous task immutable and give the follow-up its own local key.
export function taskCutoff(task,tasks){
  if(!task)return 0;
  const owner=task.closed_by&&tasks.find(t=>t.id===task.closed_by);
  const closed=[task,owner].filter(t=>t&&['completed','cancelled','answered'].includes(t.stage));
  return Math.max(task.since||0,...closed.map(t=>Date.parse(t.user_override?.at||t.last_reviewed_at)||0));
}

// Local mode keeps a clue, not a model verdict. Never infer acceptance, change
// an existing pause, or merge two threads from a module or branch name alone.
export function localClues(state, config) {
  const changes=[];
  const {topics=[],related=[]}=config.scope;
  for(const [key,source] of Object.entries(state.sources)){
    if(source.duplicate||!config.sources.includes(source.descriptor.tool))continue;
    if(source.coverage.status!=='available')continue;
    let task=state.tasks.findLast(t=>t.sources.includes(key));
    const since=taskCutoff(task,state.tasks);
    const events=source.events.filter(e=>e.period==='in_window'&&e.phase!=='commentary'&&Date.parse(e.timestamp)>since);
    const users=events.filter(e=>e.role==='user');
    const generic=!topics.length||config.scope.other_business;
    const context=userContext(users);
    const request=generic?context.topic:
      users.find(e=>mentionsIn(e.text,topics))||users.find(e=>mentionsIn(e.text,related))||users[0];
    if(!request)continue;
    const tag=users.map(e=>e.text.match(/(?:需求编号|需求单号|需求号|工单号)\s*[:：#]?\s*([A-Z]{1,10}[-_]?[0-9]{3,})\b/i)?.[1]).filter(Boolean);
    const code=new Set(tag).size===1?tag[0].toUpperCase():null;
    const text=events.map(e=>e.text).join('\n');
    const titleText=requestText(request.text).split(/\r?\n/).map(s=>s.trim().replace(/^#+\s*/,'')).
      find(line=>line&&!/^(?:<|```|Files mentioned|Distinguish instructions|[-*] \[|[{\[]["']|[A-Za-z]:[\\/])/i.test(line));
    const label=generic?'':related.filter(term=>text.includes(term)).slice(0,2).join('、');
    const topic=label||shortSubject(titleText)||'待确认的工作记录';
    const id=(config.local_supplement?'cc-local-':'local-')+hash(since?key+'@'+since:key).slice(0,16);
    if(task?.local_clue&&since>(task.since||0))task=null;
    const last=events.at(-1);
    const quote=e=>({source:key,event_key:e.key,kind:e.role==='user'?'user_decision':'assistant_report',quote:e.text.slice(0,180)});
    if(!task){
      task={id,since,title:(code?code+' · ':'')+topic,kind:'follow_up',stage:'needs_work',local_clue:true,
        summary:'已读取相关会话，进度待核对。',needs_review:true,review_reasons:['仅本机整理，请核对会话中的实际进展。'],
        paused_actions:[],watch_files:[],sources:[],history:[],source_event_keys:[],evidence:[],local_heads:{}};
      state.tasks.push(task);
    }
    if(!task.local_clue)continue;
    const head=hash(JSON.stringify(['context',...events.map(event=>event.id)]));
    if(generic&&!task.user_override&&task.sources.length<=1)task.title=(code?code+' · ':'')+topic;
    if(task.local_heads[key]===head)continue;
    task.local_heads[key]=head;
    if(!task.sources.includes(key))task.sources.push(key);
    const refs=[...new Set([request,context.latest,context.tail,last].filter(Boolean))].map(quote);
    task.evidence=[...task.evidence.filter(ref=>ref.source!==key),...refs];
    task.source_event_keys=task.evidence.map(ref=>ref.event_key);
    task.needs_review=true;
    task.history.push({kind:'local_activity',at:last.timestamp,source:key});
    changes.push({kind:'local_activity',task:task.id,source:key});
  }
  return changes;
}
export function shortSubject(value,max=64){
  const text=String(value||'').replace(/\s+/g,' ').trim();
  const chars=Array.from(text);
  if(chars.length<=max)return text;
  const head=chars.slice(0,max-1).join('');
  const cuts=[...head.matchAll(/[。！？；，、,.!?；\s]/gu)].filter(m=>m.index>=12);
  const end=cuts.at(-1)?.index;
  return (end?head.slice(0,end):head).trimEnd()+'…';
}
function mentionsIn(text,terms){
  const value=text.toLowerCase();
  return terms.some(term=>value.includes(term.toLowerCase()));
}
