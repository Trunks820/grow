// A local projection only. Never send extra history, change a review cursor,
// or transfer an acceptance, pause or dismissal to a different task.
import {requestText} from '../project-scope.mjs';
import {personalReview,requiredCheck} from './task-availability.mjs';
import {hash} from '../work-record-reader.mjs';

const day=86400000;
const reopened=/仍然?(?:有问题|失败|报错)|(?:没(?:有)?|未)(?:完成|通过|解决|修好|修复|实现|处理|交付)|复发|重开|重新(?:做|改|处理|打开)|不对|回退|撤销|有误|还是(?:不行|报错)|又(?:坏了|报错)|还(?:差|剩|没)|reopened|regression/i;
const done=/(?:已经|已|均已|全部)(?:全部|经|成功|分别|都)?(?:完成|交付|处理|实现|修复|解决|提交|合并|发布|上线|派发|分配|验收通过|验证通过)|(?:完成|处理完|修好|解决|搞定|做完|做好|派发完)了|验收通过|\b(?:fixed|resolved|completed|delivered)\b/i;
const uncertain=/[?？]|(?:准备|计划|预计|将要|将于|如果|假如|比如|示例|假设|待确认|待验证|待处理|部分完成|只完成|尚未|暂未|无法|不能|未能|失败|阻塞|未实测|并非|并不|不代表)|(?:^|\s)(?:not|if)\s/i;
const numbers=/\b[A-Z][A-Z0-9]{1,11}-\d{1,8}\b|(?:第\s*|#\s*|(?:需求|工单|任务|问题|条目)(?:编号|号)?\s*[:：]?\s*)\d{1,6}(?:\s*(?:、|,|，|和|及|与)\s*(?:第|#)?\s*\d{1,6})*(?!\d|[.\/:年月日分秒次个%])/gi;
function ids(text){
  const out=new Set();
  for(const [match] of text.matchAll(numbers)){
    if(/^[A-Z]/i.test(match))out.add(match.toUpperCase());
    else if(!match.startsWith('第')||/需求|条目|问题|任务|工单|列表|清单|第\s*\d+.{0,30}[项条]/.test(text))
      for(const n of match.match(/\d+/g))out.add(n);
  }
  if(!out.size&&/需求|工单|任务|条目/.test(text)){
    const pair=text.match(/(?:^|[^\d./-])(\d{1,5}(?:\s*、\s*\d{1,5})+)(?![\d.])/);
    if(pair)for(const n of pair[1].match(/\d+/g))out.add(n);
  }
  return [...out];
}
function listName(line){
  const name=line.match(/《([^》\n]{2,60})》/)?.[1]||
    line.match(/([\p{L}\d_-]{1,26}(?:清单|列表|需求表|任务表|工单表|排期表))/u)?.[1]||'';
  return name.replace(/^(?:请|按|根据|继续|处理|完成|查看|梳理|并|派发|已|修复|开发|实现|跟进|更新|核对|针对|来自|的)+/,'').toLowerCase();
}
function stageOK(title,claim){
  for(const scope of [/派发|分派|分配|拆分/,/部署|发布|上线/,/合并|merge/i,/提交|commit/i,/实测|验收|回归测试/]){
    if(scope.test(title)&&!scope.test(claim))return false;
  }
  return true;
}
function displayId(key){return key.includes('-')?key:'第 '+key+' 项';}
function linesOf(e){
  const text=e.role==='user'?requestText(e.text):e.text;
  const lines=[];
  for(const raw of text.replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/g,'').split(/[\n。；！;]/)){
    if(raw.length>480||!raw.trim()||/^(?:>|[{}<])/.test(raw.trim()))continue;
    let clause='';
    for(const part of raw.split(/[，,](?=\s*(?:[A-Z][A-Z0-9]{1,11}-\d|《|第\s*\d|#\d))/i)){
      if(clause&&(done.test(clause)||reopened.test(clause))){lines.push(clause);clause='';}
      clause+=(clause?'，':'')+part.trim();
    }
    lines.push(clause);
  }
  return lines;
}
function allowed(project){
  const {state,config}=project,scope=hash(JSON.stringify(config.scope));
  const failed=new Set(state.diagnostics?.map(d=>d.tool));
  const sources=new Map();
  for(const [key,s] of Object.entries(state.sources)){
    const tool=s.descriptor.tool;
    if(!config.sources.includes(tool)||s.duplicate||s.coverage.status!=='available'||
       failed.has(tool)||s.scope_hash!==scope)continue;
    sources.set(key,s);
  }
  return sources;
}

// Scan only once per project with outstanding numbered work. A whole-chat
// delivered label is never evidence for an individual ticket.
function indexEvents(sources,wanted,cutoff){
  const index=new Map();
  const relevant=new RegExp([...wanted].join('|'),'i');
  for(const [source,s] of sources){
    let prompt=null,lastKeys=[];
    for(const event of s.events){
      const at=Date.parse(event.timestamp);
      if(!(at>=cutoff)||event.period!=='in_window'||event.phase==='commentary'||event.picker_reply)continue;
      const user=event.role==='user';
      if(user)prompt=null;
      if(!prompt&&!relevant.test(event.text)&&!(user&&lastKeys.length&&reopened.test(event.text))){
        lastKeys=[];continue;
      }
      const lines=linesOf(event);
      const subjects=lines.map(line=>({line,keys:ids(line)})).filter(row=>row.keys.length);
      if(user&&subjects.length===1&&subjects[0].keys.some(k=>wanted.has(k)))prompt={...subjects[0],event};
      if(user&&!subjects.length&&lastKeys.length&&reopened.test(event.text)){
        subjects.push({line:event.text,keys:lastKeys});
      }
      // A direct reply with an unambiguous single request can omit the
      // number. Do not carry that association to any later answer.
      const implicit=!user&&prompt&&!subjects.length&&lines.length===1&&prompt.keys.length===1;
      if(implicit)subjects.push({line:lines[0],keys:prompt.keys});
      const replyHasResult=!user&&lines.some(l=>done.test(l)&&!uncertain.test(l));
      const blocked=new Set(subjects.filter(p=>reopened.test(p.line)).flatMap(p=>p.keys));
      for(const {line,keys} of subjects){
        const open=keys.some(key=>blocked.has(key));
        const complete=!open&&done.test(line)&&!uncertain.test(line)&&
          (!implicit||/^(?:已|已经)?(?:完成|修复|解决|处理完|交付|实现|搞定)(?:了)?$/.test(line));
        const direct=prompt&&keys.every(key=>prompt.keys.includes(key));
        const scope=listName(line)||(direct?listName(prompt.line):'');
        const proof={source,at,keys,line,scope,open,complete,user,replyHasResult,
          events:direct&&!user?[prompt.event,event]:[event]};
        for(const key of keys){
          if(!wanted.has(key))continue;
          if(!index.has(key))index.set(key,[]);
          index.get(key).push(proof);
        }
      }
      if(!user){
        lastKeys=subjects.length===1?subjects[0].keys:[];
        prompt=null;
      }else lastKeys=[];
    }
  }
  for(const values of index.values())values.sort((a,b)=>b.at-a.at);
  return index;
}

function compare(target,index,sources){
  const {view,keys,scope,own,after}=target;
  const covered=[],links=new Set();
  let corroborated=false;
  for(const key of keys){
    for(const hit of index.get(key)||[]){
      if(hit.at<=after)break;
      if(own.has(hit.source)||scope&&hit.scope&&scope!==hit.scope)continue;
      if(hit.open)break;
      const anchored=key.includes('-')||!!(scope&&scope===hit.scope);
      const pair=keys.length>1&&keys.every(id=>hit.keys.includes(id));
      // A bare number in a different list or a status on an unrelated
      // clause must not retire a reminder.
      if(!anchored&&!pair&&!(keys.length===1&&hit.keys.length===1&&!scope&&!hit.scope))continue;
      if(!hit.complete){
        if(hit.user)break;
        if(!hit.replyHasResult)continue;
      }
      links.add(hit);
      if(pair||anchored)corroborated=true;
      if(hit.complete&&anchored&&target.exact&&stageOK(view.title,hit.line)&&
         (hit.keys.length===1||/(?:均|全部|都已|一并|两项|all\b)/i.test(hit.line)))covered.push(key);
      break;
    }
  }
  if(!links.size)return;
  const tools=[...new Set([...links].map(h=>sources.get(h.source).descriptor.tool))];
  const names=[...new Set([...links].map(h=>sources.get(h.source).descriptor.name.split(' · ')[0]))].join('、');
  const remaining=keys.filter(key=>!covered.includes(key));
  const note=covered.length?names+' 有交付记录 · '+covered.map(displayId).join('、'):
    names+' 有同号进展，可能已处理';
  view.continuity=note;
  view.continuity_state=!remaining.length?'delivered':covered.length?'partial':'possible';
  view.resume_tools=view.source_tools;
  view.source_tools=[...new Set([...view.source_tools,...tools])];
  if(!remaining.length){
    view.delivery='其他会话已交付';
    view.status=view.delivery;
    view.record_only=true;
    view.review_state='delivered';
    view.outcome='';
  }else if(covered.length){
    const pending=remaining.map(displayId).join('、');
    view.title=view.morning_title='继续跟进'+(remaining[0].includes('-')?' ':'')+pending+(scope?' · '+scope:'');
    view.outcome='剩余待办 · '+pending;
    view.status='部分已交付';
    if(target.quiet){view.record_only=false;view.review_state='in_progress';}
  }else{
    view.status='可能已处理';
    view.outcome=note;
    if(corroborated&&target.legacy&&!view.git_link){
      view.record_only=true;
      view.review_state='reference';
      view.suggested_from=null;
    }
  }
  view.summary=view.reason=note;
  if(view.local_detail)view.local_detail=note;
  return [...links].flatMap(h=>h.events.map(event=>({source:h.source,event})));
}

export function reconcileWork(project,views,reviews,{manualKey,proofs}={}){
  const {state,config}=project;
  const original=new Map(state.tasks.map(t=>[state.project.name+'/'+t.id,t]));
  const candidates=[],wanted=new Set();
  let sources;
  for(const view of views){
    const task=original.get(view.key),review=reviews.get(view.key);
    if(!task?.local_clue||view.member_keys.length!==1||task.user_override||task.stage!=='needs_work'||
       task.paused_actions.length||view.ignored||view.delivery||view.wait_reason||view.inactive||
       view.review_state==='needs_my_review'||view.review_state==='waiting_external'||
       view.review_state==='resolved'||view.key===manualKey||review?.newer)continue;
    const after=Date.parse(view.updated_at);
    if(!Number.isFinite(after))continue;
    const quiet=review?.legacy_action&&!view.git_link&&Date.now()-after>=3*day&&
      !reopened.test(review.detail)&&!task.sources.some(key=>{
        const last=state.sources[key]?.events.findLast(e=>e.period==='in_window'&&e.phase!=='commentary'&&!e.picker_reply);
        return last&&(last.role==='user'||reopened.test(last.text));
      });
    if(quiet){
      view.record_only=true;view.review_state='reference';view.status='仅供参考';
      view.outcome='';view.suggested_from=null;
    }
    const keys=ids(view.title);
    if(!keys.length||keys.length>12)continue;
    sources??=allowed(project);
    if(!task.sources.every(key=>sources.has(key)))continue;
    const own=new Set(task.sources);
    const evidence=task.sources.flatMap(key=>sources.get(key).events.filter(e=>
      e.period==='in_window'&&e.phase!=='commentary'&&!e.picker_reply&&Date.parse(e.timestamp)>(task.since||0)));
    const anchors=evidence.filter(e=>/\d/.test(e.text)).flatMap(linesOf).filter(line=>ids(line).some(id=>keys.includes(id)));
    if(!keys.every(key=>anchors.some(line=>ids(line).includes(key))))continue;
    const scopes=new Set(anchors.map(listName).filter(Boolean));
    const [scope]=scopes;
    if(scopes.size>1||scope&&listName(view.title)&&scope!==listName(view.title))continue;
    const request=evidence.findLast(e=>e.role==='user');
    if(request&&personalReview(requestText(request.text)))continue;
    const answer=evidence.findLast(e=>e.role==='assistant');
    if(answer&&request&&requiredCheck([requestText(request.text)],answer.text))continue;
    const exact=anchors.some(line=>{
      const labels=ids(line);
      return labels.length===keys.length&&keys.every(id=>labels.includes(id));
    });
    candidates.push({view,keys,scope,own,after,quiet,exact,
      legacy:review?.legacy_action});
    for(const id of keys)wanted.add(id);
  }
  if(!candidates.length)return;
  const cutoff=Math.max(Date.parse(config.watch_from),Math.min(...candidates.map(t=>t.after)));
  const index=indexEvents(sources,wanted,cutoff);
  for(const target of candidates){
    const links=compare(target,index,sources);
    if(links&&proofs)proofs.set(target.view.key,links);
  }
}
