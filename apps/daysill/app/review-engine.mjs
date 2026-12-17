// Only compact, approved project summaries cross the provider boundary.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {hash} from '../work-record-reader.mjs';
import {streamable} from '../session-stream.mjs';
import {saveJson,ensurePublicSourcesFresh} from '../project-activity-sync.mjs';
import {workspaceInfo} from '../project-scope.mjs';
import {adapters,location} from '../local-ai.mjs';
import {guardPacket,safeText,verifyScope} from './review-safety.mjs';
import {reviewWindow,dateKey,sanitizedRows,selectSessions,ranges} from './clues.mjs';
import {discoverInstalled} from '../vendor/grow-loop/discovery.mjs';
import {installed,isCLI,cliLabel,cliProblem,normalizeBase,probe,protectedKey,requestBody,submit} from './transport.mjs';
import {inventory,sourceProblems} from './setup.mjs';
import {makePart} from './daily-brief.mjs';
import {personalReview} from './task-availability.mjs';

const instructions=['review-instructions.txt','brief-instructions.txt'].map(file=>
  fs.readFileSync(path.join(import.meta.dirname,file),'utf8').trim()).join('\n');
const invalid=message=>Object.assign(Error(message),{status:400});
const read=(file,fallback)=>fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):fallback;
const blank={mode:'off',morning:'09:00',evening:'18:00',range:'smart',grants:{},words:[],model:'',baseUrl:'',revision:0};
const clock=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
const validSchedule=s=>typeof s.morning==='string'&&typeof s.evening==='string'&&
  clock.test(s.morning)&&clock.test(s.evening)&&s.morning<s.evening;
const clean=value=>typeof value==='string'?value.trim():'';
const destination=s=>s.mode==='api'?s.baseUrl:cliLabel(s.mode)||'仅本地';
function projectFields(c){
  return [c.id,c.project.name,
    c.project.path,c.watch_from,[...c.sources].sort().map(id=>[id,adapters.get(id).locate(c.locations[id])]),c.scope];
}
const historyScope=c=>hash(JSON.stringify([...projectFields(c),c.separate_paths||[]]));
function grant(s,c,version=4){
  const fields=[s.mode,s.baseUrl,s.model,s.fingerprint||'',s.words,...projectFields(c)];
  if(version>=2)fields.push('context-and-subdirs-v1',c.separate_paths||[]);
  if(version>=3)fields.push('dated-increments-v1');
  if(version>=4)fields.push('calendar-window-v1',s.range);
  return hash(JSON.stringify(fields));
}
function enabled(s,c){
  return (s.mode==='api'||isCLI(s.mode))&&validSchedule(s)&&ranges.includes(s.range)&&c.sources.length>0&&s.grants[c.id]===grant(s,c);
}
function parseOptions(body,old,projects){
  const {mode,morning,evening}=body;
  if(!['off','api'].includes(mode)&&!isCLI(mode))throw invalid('请选择检测到的整理通道。');
  if(!validSchedule(body))throw invalid('早间整理须早于晚间整理。');
  if(typeof body.words!=='string'||body.words.length>4000)throw invalid('敏感词表过长。');
  const words=body.words.split(/\r?\n/).filter(line=>line.trim()).map(line=>{
    const i=line.indexOf('=');
    const key=(i<0?line:line.slice(0,i)).trim();
    const sub=i<0?'':line.slice(i+1).trim();
    if(!key||key.length>120||sub.length>120)throw invalid('每行写一个敏感词或“敏感词=代号”。');
    return [key,sub||'[已替换]'];
  }).sort((a,b)=>b[0].length-a[0].length);
  if(words.length>64)throw invalid('最多配置 64 个敏感词。');
  const range=body.range??old.range??'smart';
  if(!ranges.includes(range))throw invalid('请选择可用的整理范围。');
  const next={...blank,revision:old.revision+1,mode,morning,evening,range,words,grants:{}};
  if(mode==='off')return next;
  next.model=clean(body.model);
  if(next.model.length>140||/[\r\n]/.test(next.model))throw invalid('模型名称无效。');
  if(mode==='api'){
    next.baseUrl=normalizeBase(body.baseUrl);
    if(!next.model)throw invalid('请填写服务提供的模型名称。');
  }else{
    if(next.model&&!/^[\w][\w.\/:+-]{0,95}$/.test(next.model))throw invalid('请输入正确的模型名或留空。');
    const info=installed(mode);
    if(!info)throw invalid('未找到所选工具，请先在本机安装并登录。');
    if(body.fingerprint!==info.fingerprint)throw invalid('工具已变化，请重新打开设置并核对。');
    next.fingerprint=info.fingerprint;
  }
  if(!Array.isArray(body.projects)||!body.projects.length)throw invalid('请选择至少一个允许整理的项目，或关闭 AI。');
  for(const id of body.projects){
    const p=projects.find(p=>p.config.id===id);
    if(!p?.config.sources.length)throw invalid('项目或来源已变更，请重新选择。');
    next.grants[id]=grant(next,p.config);
  }
  return next;
}
// Only a known source failure can exclude a project from a batch. Never
// return a path, a source's raw exception, or a partially constructed packet.
function sourceFailure(state,scope){
  const reasons=new Set();
  function add(tool,code){
    const name=tool==='local'?'本机':adapters.get(tool)?.name||'记录来源';
    const reason=Object.hasOwn(sourceProblems,code)?sourceProblems[code]:'暂时无法读取';
    reasons.add(name+' · '+reason);
  }
  for(const d of state.diagnostics||[])add(d.tool,d.code);
  for(const {descriptor,coverage,scope_hash} of Object.values(state.sources)){
    if(coverage.status==='no_public_messages_in_range'&&scope_hash===scope)continue;
    if(coverage.status!=='available')add(descriptor.tool,coverage.status);
    else if(scope_hash!==scope)add(descriptor.tool,'stale_scope');
  }
  if(!reasons.size)for(const s of Object.values(state.sources))add(s.descriptor.tool,s.coverage.status);
  const reason=[...reasons].join('；')||'本机记录尚未就绪';
  return Object.assign(invalid('记录暂不可用 · '+reason),{code:'source_unavailable',reason});
}
export function reviewPacket(s,project,git,previous,previousPart,date=dateKey(Date.now())){
  const {config,state}=project;
  if(!enabled(s,config))throw invalid('此项目未授权。');
  const failed=new Set(state.diagnostics?.map(d=>d.tool));
  // Only complete, current sources are eligible. An unavailable optional reader
  // does not prevent a verified core reader from contributing to the review.
  const scope=hash(JSON.stringify(config.scope));
  const sources=Object.fromEntries(Object.entries(state.sources).filter(([,source])=>
    !failed.has(source.descriptor.tool)&&source.coverage.status==='available'&&source.scope_hash===scope));
  if(failed.has('local')||(!Object.keys(sources).length&&(failed.size||Object.keys(state.sources).length)))
    throw sourceFailure(state,scope);
  const filtered={...state,sources};
  verifyScope(filtered,config);
  const {rows:all,skips,active}=reviewWindow({config,state:filtered},git,previousPart,date,s.range);
  const groups=selectSessions(all,previousPart);
  skips.limit=all.length-groups.length;
  const coverage={date,skips,active,range:s.range,sent:groups.length,
    start:groups.length?dateKey(Math.min(...groups.map(g=>g.start))):null,
    end:groups.length?dateKey(Math.max(...groups.map(g=>g.end))):null,
    today:groups.filter(g=>g.lastDay===date).length};
  const rows=sanitizedRows(groups,s.words);
  guardPacket(instructions,'整理指令');
  guardPacket(s.model,'模型名');
  const prompt='[DAYSILL_INTERNAL_REVIEW_V1]\n'+instructions+'\n'+JSON.stringify(rows);
  const body=requestBody(s,prompt);
  // Git is a point-in-time annotation. Bind a result to the approved source
  // events (including content IDs) and scope, independent of the working tree.
  const refs=groups.map(g=>[g.lastSource,g.branch,g.subdir,g.refs]);
  const digest='events:'+hash(JSON.stringify([s.grants[config.id],date,refs]));
  const cursors=Object.fromEntries(groups.map(g=>[g.lastSource,g.cursor]));
  const remaining=all.filter(g=>!Object.hasOwn(cursors,g.lastSource));
  const signature=rows=>hash(JSON.stringify(rows.map(g=>[g.lastSource,g.cursor])));
  // Do not drain a large backlog in a chain of paid requests after one run.
  const unchanged=previous===digest||previousPart?.deferred===signature(all);
  return {body,groups,rows,digest,unchanged,total:all.length,coverage,cursors,
    previousPart,deferred:remaining.length?signature(remaining):null};
}
function checkOriginals({state,config},groups){
  const sources={};
  for(const {lastSource} of groups){
    if(sources[lastSource])continue;
    const source=state.sources[lastSource],d=source?.descriptor;
    if(!d||!workspaceInfo(config,d.workspace_path)||!adapters.get(d.tool).allowed(location(d.tool,config),d)||
      (!adapters.get(d.tool).readSession&&!streamable(d)&&fs.statSync(d.file).size>64*1024*1024))
      throw Error('记录来源已变化，请重新采集。');
    sources[lastSource]=source;
  }
  ensurePublicSourcesFresh({sources},config);
}
function responseObject(answer){
  const text=answer.trim();
  let start=-1,depth=0,quoted=false,escaped=false,result;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){
      if(escaped)escaped=false;
      else if(c==='\\')escaped=true;
      else if(c==='"')quoted=false;
      continue;
    }
    if(depth&&c==='"'){quoted=true;continue;}
    if(c==='{'){
      if(!depth)start=i;
      depth++;
    }else if(c==='}'&&depth>0){
      depth--;
      if(depth>0)continue;
      if(result)throw Error('模型返回了多个 JSON 对象。');
      try{result=JSON.parse(text.slice(start,i+1));}catch{throw Error('模型未返回有效 JSON。');}
    }
  }
  if(depth||!result)throw Error('模型未返回有效 JSON。');
  return result;
}
// Only trust a reference to the exact redacted row sent in this request.
// Never store the model's quote or allow it to supply user evidence.
function actionBasis(basis,ids,rows,state){
  const {id,field,quote}=basis||{};
  if(!ids.includes(id)||!['用户诉求','最近提问','末轮指示','助手结论'].includes(field)||
     typeof quote!=='string'||quote.trim().length<2||quote.length>80)return null;
  const row=rows[id-1],fromAssistant=field==='助手结论';
  if(!row||row.id!==id||!row[field]?.includes(quote)||/^\[.+\]$/.test(quote.trim()))return null;
  if(fromAssistant&&(state==='needs_my_review'||row.结论早于末次提问))return null;
  if(fromAssistant&&/^(?:如有需要|建议|可选|可自行|可以考虑|有空时|不妨)/.test(quote.trim()))return null;
  if(state==='needs_my_review'&&(!personalReview(quote)||!personalReview(row[field])))return null;
  return {id,field};
}

export function parseReview(answer,groups,rows=[]){
  const raw=responseObject(answer);
  if(!Array.isArray(raw?.items)||!raw.items.length||raw.items.length>groups.length)throw Error('模型未返回可核对的事项。');
  const seen=new Set();
  const items=raw.items.map(item=>{
    const ids=item?.ids;
    if(!Array.isArray(ids)||!ids.length||ids.length>groups.length)throw Error('回顾缺少线索编号。');
    for(const id of ids){
      if(!Number.isInteger(id)||!groups[id-1]||seen.has(id))throw Error('线索编号无效或重复。');
      seen.add(id);
    }
    const hasReply=ids.some(id=>groups[id-1].answer);
    const title=safeText(clean(item.title));
    const progress=hasReply?safeText(clean(item.progress)):'仅有提问，实际进展待核对。';
    const next=hasReply?safeText(clean(item.next)):'';
    if(!title||!progress||title.length>120||progress.length>600||next.length>300||
        title==='事项名称'||progress==='当前进展'||next==='下一步')throw Error('回顾内容不完整或过长。');
    const kind=['feature','bugfix','chore','question'].includes(item.kind)?item.kind:null;
    const state=['in_progress','needs_my_review','waiting_external','resolved','delivered'].includes(item.state)?item.state:null;
    const priority=['high','medium','low'].includes(item.priority)?item.priority:null;
    const actionable=state==='in_progress'||state==='needs_my_review';
    const basis=actionable&&next?actionBasis(item.basis,ids,rows,state):null;
    return {ids,title,progress,next:basis?next:'',kind,state,priority,basis};
  });
  return {items,covered:seen.size};
}

// A preview is a short-lived in-memory capability, not a value that can be restored from disk.
export function createReviewer(runtime,loadProjects,gitViews){
  const settingsPath=path.join(runtime,'ai.json'),resultsPath=path.join(runtime,'reviews.json');
  const logPath=path.join(runtime,'outgoing.json');
  let settings=read(settingsPath,blank),preview=null;
  const store=read(resultsPath,{days:{},last:{}});
  const approved=project=>enabled(settings,project.config);
  // A previous grant permits reading the matching local history, never sending
  // additional turns or subfolders without a new preview and consent.
  const legacy=({config:c})=>[1,2,3].some(v=>settings.grants[c.id]===grant(settings,c,v));
  const canRead=p=>approved(p)||legacy(p);
  function acceptsPart(project,part){
    const {config:c,state}=project;
    if(!canRead(project)||part.name!==c.project.name)return false;
    if(part.historyScope)return part.historyScope===historyScope(c);
    if(part.grant===settings.grants[c.id]||[1,2,3].some(v=>part.grant===grant(settings,c,v)))return true;
    // Up to 0.5.6 only the combined grant was saved. For another provider,
    // reconstruct visibility from local, in-scope originals without granting
    // permission to submit anything or rewriting historical data.
    if(!state||!part.items?.length||!/^[a-f0-9]{64}$/.test(part.grant))return false;
    const scope=hash(JSON.stringify(c.scope));
    return part.items.every(item=>item.events?.length&&item.events.every(ref=>{
      const source=state.sources[ref.source],d=source?.descriptor;
      return d&&source.coverage.status==='available'&&source.scope_hash===scope&&c.sources.includes(d.tool)&&
        ref.source===d.tool+':'+d.session_id&&workspaceInfo(c,d.workspace_path)&&
        source.events.some(e=>e.project===c.project.name&&e.period==='in_window'&&e.id===ref.id&&e.key===ref.key&&
          Date.parse(e.timestamp)>=Date.parse(c.watch_from));
    }));
  }
  const channelIssue=()=>cliProblem(settings.mode,settings.fingerprint);
  function memory(project){
    const {config,state}=project;
    const saved=store.ledger?.[config.id];
    if(saved?.scope===historyScope(config))return saved;
    // Seed the local index from valid evidence on upgrade without editing old days.
    const ledger={scope:historyScope(config),seen:{},items:[]};
    const used=new Set();
    for(const date of Object.keys(store.days).sort().reverse()){
      const part=store.days[date][config.id];
      if(!part||!acceptsPart(project,part))continue;
      for(const item of part.items){
        if(!item.keys.some(k=>used.has(k)))ledger.items.push(item);
        for(const k of item.keys)used.add(k);
        for(const ref of item.events){
          const e=state.sources[ref.source]?.events.find(e=>e.key===ref.key&&e.id===ref.id);
          if(e&&(!ledger.seen[ref.source]||Date.parse(e.timestamp)>=ledger.seen[ref.source].at))
            ledger.seen[ref.source]={key:e.key,id:e.id,at:Date.parse(e.timestamp)};
        }
      }
    }
    return ledger;
  }
  function packetFor(project,git,date){
    return reviewPacket(settings,project,git,store.last[project.config.id],memory(project),date);
  }
  function status(){
    const {channels,tools}=inventory();
    const projects=loadProjects();
    const selected=new Set(projects.flatMap(p=>p.config.sources));
    const current=channels.find(c=>c.id===settings.mode);
    return {
      revision:settings.revision,mode:settings.mode,morning:validSchedule(settings)?settings.morning:blank.morning,
      evening:validSchedule(settings)?settings.evening:blank.evening,
      model:settings.model,baseUrl:settings.baseUrl,hasKey:!!settings.credential,
      range:settings.range??'smart',words:settings.words.map(([k,v])=>k+'='+v).join('\n'),
      channels,cliLabel:cliLabel(settings.mode),
      detectedAgents:discoverInstalled().filter(a=>!channels.some(c=>c.id===a.tool)).map(({tool,detection})=>({tool,detection})),
      sources:tools.filter(t=>selected.has(t.id)).map(t=>t.name),
      cliChanged:isCLI(settings.mode)&&settings.fingerprint!==current?.fingerprint,
      projects:projects.map(p=>({id:p.config.id,name:p.config.project.name,allowed:approved(p),needsPreview:legacy(p),eligible:p.config.sources.length>0,
        recent:Object.values(p.state.sources).some(s=>s.coverage.status==='available'&&s.events.some(e=>e.period==='in_window'&&Date.parse(e.timestamp)>=Date.now()-7*86400000))}))
    };
  }
  function reconcile(){
    preview=null;
    const current=loadProjects().filter(canRead);
    const grants=Object.fromEntries(current.map(p=>[p.config.id,settings.grants[p.config.id]]));
    if(Object.keys(grants).length!==Object.keys(settings.grants).length){
      const next={...settings,revision:settings.revision+1,grants};
      if(next.comparisonGrants)next.comparisonGrants=Object.fromEntries(
        Object.entries(next.comparisonGrants).filter(([id])=>Object.hasOwn(grants,id)));
      saveJson(settingsPath,next);settings=next;
    }
  }
  async function prepare(body){
    preview=null;
    if(body.revision!==settings.revision)throw invalid('设置已发生变化，请重新打开。');
    const all=loadProjects(),next=parseOptions(body,settings,all);
    const changed=all.filter(p=>enabled(next,p.config)&&settings.grants[p.config.id]!==next.grants[p.config.id]);
    if(isCLI(next.mode)&&changed.length)await probe(next.mode,runtime,undefined,next.fingerprint,next.model);
    const git=gitViews(all);
    const packets=[],skipped=[];
    for(const p of changed){
      const name=p.config.project.name;
      try{
        const packet=reviewPacket(next,p,git,store.last[p.config.id],memory(p));
        packets.push({name,body:packet.groups.length?packet.body:'',count:packet.groups.length});
      }catch(e){
        if(e.code==='source_unavailable'){
          delete next.grants[p.config.id];
          skipped.push({name,reason:e.reason});
          continue;
        }
        if(e.code==='sensitive_field')throw invalid(name+' · '+e.message+'本次未发送。');
        throw invalid(name+' · 无法生成授权预览，请重新采集并核对记录范围。');
      }
    }
    const total=Object.keys(next.grants).length;
    const result={target:next.mode==='off'?'关闭':destination(next),packets,skipped,total};
    // An entirely failed preview must never save a channel or revoke prior grants.
    if(skipped.length&&!total)return {...result,ticket:null};
    preview={id:crypto.randomUUID(),next,expires:Date.now()+300000,revision:settings.revision,needsConsent:!!changed.length};
    return {...result,ticket:preview.id};
  }
  function confirm(body){
    const current=preview;
    if(!current||current.id!==body.ticket||current.expires<Date.now()||current.revision!==settings.revision)
      throw invalid('预览已过期，请重新预览。');
    if(current.needsConsent&&body.consent!==true)throw invalid('请确认首次外发预览。');
    const next=current.next;
    if(isCLI(next.mode)&&installed(next.mode)?.fingerprint!==next.fingerprint)
      throw invalid('工具在预览后发生变化，未保存。请重新打开设置。');
    if(next.mode==='api'){
      const key=clean(body.apiKey);
      if(key.length>2048||/[\r\n]/.test(key))throw invalid('密钥格式无效。');
      if(key)next.credential=protectedKey(key,true);
      else if(body.keepKey&&next.baseUrl===settings.baseUrl&&settings.credential)next.credential=settings.credential;
    }
    saveJson(settingsPath,next);settings=next;preview=null;
    return status();
  }
  function logs(){
    return read(logPath,[]);
  }
  async function run(project,git,date,signal,blocked=false,report=()=>{}){
    const s=settings,{config}=project;
    const packet=packetFor(project,git,date);
    if(!packet.groups.length||packet.unchanged){
      report({...packet.coverage,sent:0,today:0,start:null,end:null,skips:{...packet.coverage.skips,limit:packet.total}});
      return packet.total||packet.coverage.skips.unchanged?'unchanged':'empty';
    }
    if(blocked)return 'blocked';
    const guard=()=>{
      signal.throwIfAborted();
      if(s!==settings||!enabled(settings,config))throw Error('授权已变更。');
    };
    const onSubmit=()=>{
      guard();
      checkOriginals(project,packet.groups);
      const log={at:new Date().toISOString(),target:destination(s),mode:s.mode,body:packet.body};
      saveJson(logPath,[log,...logs().slice(0,29)]);
    };
    let answer;
    try{answer=await submit(s,packet.body,runtime,onSubmit,signal);}
    catch(e){if(signal.aborted)throw Error('整理已停止。');throw e;}
    guard();
    const latest=loadProjects().find(p=>p.config.id===config.id);
    if(!latest||packetFor(latest,[],date).digest!==packet.digest)
      throw Error('工作线索已变化，未采用过期结果。');
    checkOriginals(latest,packet.groups);
    const next=withReview(store,latest,packet,answer,date,s.grants[config.id]);
    saveJson(resultsPath,next);
    Object.assign(store,next);
    report(next.days[date][config.id].coverage);
    return 'updated';
  }
  return {get settings(){return settings;},get results(){return store;},approved,canRead,acceptsPart,channelIssue,legacy,prepare,confirm,logs,status,reconcile,run,
    pending(project,git){
      if(!approved(project))return false;
      try{const p=packetFor(project,git);return !!p.groups.length&&!p.unchanged;}
      catch{return false;}
    }
  };
}

export function withReview(store,project,packet,answer,date,grant){
  const parsed=parseReview(answer,packet.groups,packet.rows);
  const part=makePart(project,packet.groups,parsed,date,grant,packet.digest);
  part.historyScope=historyScope(project.config);
  part.total=packet.total;
  part.coverage={...packet.coverage,covered:parsed.covered};
  const id=project.config.id;
  const before=packet.previousPart;
  const touched=new Set(part.items.flatMap(item=>item.keys));
  // Keep an existing cross-tool association when only one of its chats has
  // changed. Do not guess based on a file name, title, branch or project.
  const retained=[];
  for(const old of before?.items||[]){
    const matches=part.items.filter(item=>item.keys.some(k=>old.keys.includes(k)));
    if(!matches.length){
      retained.push(old);
      continue;
    }
    const remaining=old.keys.filter(k=>!touched.has(k));
    if(!remaining.length)continue;
    const keepSources=new Set(project.state.tasks.filter(t=>remaining.includes(project.config.project.name+'/'+t.id)).flatMap(t=>t.sources));
    const kept=old.events.filter(e=>keepSources.has(e.source));
    if(!kept.length)continue;
    if(matches.length!==1){
      retained.push({...old,keys:remaining,events:kept});
      continue;
    }
    const item=matches[0];
    item.keys.push(...remaining);
    item.events.push(...kept);
    item.versions={...old.versions,...item.versions};
  }
  const ledger={scope:part.historyScope,seen:{...before?.seen,...packet.cursors},
    deferred:packet.deferred,items:[...part.items,...retained]};
  const prior=store.days[date]?.[id];
  if(prior){
    const earlier=new Set(prior.items.flatMap(i=>i.keys));
    part.items=[...part.items,...retained.filter(i=>i.keys.some(k=>earlier.has(k)))];
  }
  return {days:{...store.days,[date]:{...store.days[date],[id]:part}},ledger:{...store.ledger,[id]:ledger},
    last:{...store.last,[id]:packet.digest}};
}
