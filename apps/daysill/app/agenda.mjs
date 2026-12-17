import {taskVersion} from './daily-brief.mjs';
import {availability,deliveryLabel} from './task-availability.mjs';
import {requestText,localOutline} from './clues.mjs';
import {hash,normalizePath} from '../work-record-reader.mjs';
import {userContext} from '../project-scope.mjs';
import {reconcileWork} from './continuity.mjs';
import path from 'node:path';

export const recentWindow=30*86400000;

const ended=t=>['completed','cancelled','answered'].includes(t.stage);
const fallback={
  pending_acceptance:'已有实现，核对验收结果。',pending_handoff:'确认交接进展，便于后续推进。',
  implemented:'核对实现与验收标准。',needs_work:'明确下一步并继续推进。'
};

// An incremental review supersedes only its own tasks, never a whole project.
function currentReviews(briefs){
  const records=new Map(),covered=new Set();
  for(const brief of briefs){
    const actions=new Map(brief.next_steps.map(step=>[step.task_key,step]));
    const waits=new Map(brief.gaps.map(g=>[g.task_keys[0],g.detail]));
    brief.progress.forEach((row,i)=>{
      if(!row.linked||row.task_keys.some(key=>covered.has(key)))return;
      for(const key of row.task_keys)covered.add(key);
      const key=row.task_keys[0];
      const record={...row,key,action:actions.get(key)?.action,wait:waits.get(key),
        date:brief.date,ref:brief.date+'|progress|'+i};
      for(const member of row.task_keys)records.set(member,record);
    });
  }
  return records;
}

// A dirty branch shared by many tasks is not evidence against any one task.
// Only an exact path or a referenced pending commit earns a continuation hint.
function signals(sources,check,resolveLink){
  let depth=0,git_link=false,last=0;
  const related=new Map();
  const trees=check&&!check.failed_at&&!check.unavailable?check.trees||[]:[];
  for(const source of sources){
    if(source?.coverage.status!=='available')continue;
    const events=source.events.filter(e=>e.period==='in_window'&&e.phase!=='commentary');
    for(const e of events)last=Math.max(last,Date.parse(e.timestamp)||0);
    for(const e of events)for(const link of e.related||[]){
      const target=resolveLink(link,e);
      if(!target)continue;
      if(!related.get(target.project)?.verified)related.set(target.project,target);
      if(target.changed)git_link=true;
    }
    const users=events.filter(e=>e.role==='user');
    depth+=users.length;
    const branch=users.at(-1)?.branch;
    const matches=branch?trees.filter(t=>!t.unavailable&&!t.detached&&t.branch===branch):[];
    if(git_link||matches.length!==1)continue;
    const tree=matches[0];
    const mentions=new Set(),commits=new Set();
    const fileKey=name=>process.platform==='win32'?name.toLowerCase():name;
    for(const e of events){
      if(e.branch!==branch)continue;
      const text=e.text.length>4096?e.text.slice(0,2048)+' '+e.text.slice(-2048):e.text;
      for(const word of text.replaceAll('\\','/').match(/[\w./-]{1,256}\.[\w-]+|\b[a-f0-9]{7,40}\b/gi)||[]){
        const ref=fileKey(word.replace(/^\.\//,''));
        if(/^[a-f0-9]{7,40}$/i.test(ref))commits.add(ref.toLowerCase());
        else{
          mentions.add(ref);
          if(source.descriptor.subdir)mentions.add(fileKey(source.descriptor.subdir)+'/'+ref);
        }
      }
    }
    git_link=tree.entries?.some(f=>mentions.has(fileKey(f.file)))||
      [...commits].some(s=>tree.pendingCommits?.some(hash=>hash.startsWith(s)));
  }
  return {depth,git_link,last,related:[...related.values()]};
}
export function taskViews(projects,briefs,stages,pauses,gitChecks=[],localRows=new Map(),options={}){
  const reviews=currentReviews(briefs);
  const peers=new Map(projects.map(p=>[p.config.id,p.config]));
  const files=new Map();
  // Resolve local keys only against the current selection, never against saved
  // names or remote URLs. An assistant mention alone is insufficient.
  function resolveLink(link,event){
    const target=peers.get(link.project);
    if(!target||!target.sources.includes(event.tool)||Date.parse(event.timestamp)<Date.parse(target.watch_from)||
      target.scope?.topics?.length||target.scope?.other_business)return;
    const project=target.project.name;
    if(!files.has(project)){
      const report=gitChecks.find(g=>g.project===project&&!g.failed_at&&!g.unavailable);
      const tree=report?.trees.find(t=>!t.unavailable&&t.worktreeId===hash(normalizePath(target.project.path)));
      files.set(project,new Set((tree?.entries||[]).map(f=>hash(normalizePath(path.join(target.project.path,f.file))))));
    }
    const changed=files.get(project).has(link.file);
    if(link.verified||changed)return {project,verified:!!link.verified,changed};
  }
  return projects.flatMap(project=>{
    const {state}=project;
    const views=projectTasks(state,reviews,stages,pauses,
      gitChecks.find(g=>g.project===state.project.name),resolveLink,localRows);
    reconcileWork(project,views,reviews,options);
    return views;
  });
}
function projectTasks(state,reviews,stages,pauses,check,resolveLink,localRows){
  const byId=new Map(state.tasks.map(t=>[state.project.name+'/'+t.id,t]));
  return state.tasks.flatMap(task=>{
    const key=state.project.name+'/'+task.id;
    const review=reviews.get(key);
    if(review&&review.key!==key)return [];
    const local=task.local_clue&&!task.user_override;
    const row=!review&&task.local_clue?localRows.get(key):null;
    const members=review?.task_keys||[key];
    // An unanswered request can reopen a conversation before the next AI run.
    const followUp=local&&review?.newer&&members.length===1?task.sources.flatMap(k=>{
      const events=state.sources[k]?.events.filter(e=>e.period==='in_window'&&!e.picker_reply&&
        e.phase!=='commentary'&&Date.parse(e.timestamp)>review.observed_at)||[];
      const context=userContext(events);
      return context.hasTopic&&events.at(-1)?.role==='user'?[context.latest]:[];
    }).sort((a,b)=>b.timestamp.localeCompare(a.timestamp))[0]:null;
    const outline=followUp?localOutline({topic:requestText(followUp.text),depth:1}):row?localOutline(row):null;
    const delivery=review&&!review.newer?review.delivery:
      deliveryLabel(members.map(k=>byId.get(k)),state);
    const readiness=availability(local&&(review?.action||review?.wait)?
      {...task,local_clue:false,review_state:review.state,summary:review.detail}:
      {...task,review_state:review?.state},state);
    if(review?.wait)Object.assign(readiness,{wait_reason:review.wait,blocked:true});
    if(local&&outline?.title&&!delivery&&!readiness.focus_paused){
      if(outline.wait)Object.assign(readiness,{record_only:false,wait_reason:outline.wait,blocked:true});
      else if(!outline.incidental)readiness.record_only=false;
    }
    if(delivery)Object.assign(readiness,{record_only:true,wait_reason:'',blocked:false});
    const reference=local&&!review?.newer&&review?.state==='reference';
    if(reference)readiness.record_only=true;
    const recommendation=!delivery&&review?.action&&!readiness.wait_reason?review:null;
    const title=(followUp&&outline.title)||review?.title||outline?.title||requestText(task.title)||'本机记录';
    const note=task.user_override?.manual_note||(task.user_override?.note===task.summary?task.summary:'');
    const original=task.summary==='已读取相关会话，进度待核对。'&&task.user_override?'':task.summary;
    const status=delivery?delivery:reference?'仅供参考':readiness.wait_reason&&task.stage==='needs_work'?'等待中':
      local&&recommendation?.state==='needs_my_review'?'待我验收':
      local&&review?.state==='resolved'&&!review.newer?'对话显示已结束':
      local?(recommendation?'建议跟进':outline&&!readiness.record_only?'可继续':'本机记录'):
      task.stage==='implemented'&&!task.user_override?'记录显示已实现':stages[task.stage];
    const sources=[...new Set(members.flatMap(k=>byId.get(k)?.sources||[]))];
    const {last,...work}=signals(sources.map(k=>{
      const source=state.sources[k],member=members.map(m=>byId.get(m)).find(t=>t?.sources.includes(k));
      const end=ended(member||task)?Date.parse((member||task).user_override?.at):0;
      if(!source||!member?.since&&!end)return source;
      return {...source,events:source.events.filter(e=>Date.parse(e.timestamp)>(member?.since||0)&&(!end||Date.parse(e.timestamp)<=end))};
    }),review||task.user_override||outline?check:null,resolveLink);
    const updated_at=followUp?.timestamp||(review?new Date(review.observed_at).toISOString():task.history?.at(-1)?.at||task.last_reviewed_at);
    const inactive=Math.max(last,Date.parse(updated_at)||0,Date.parse(task.user_override?.at)||0)<Date.now()-recentWindow;
    return {
      ...work,delivery,review_kind:review?.kind,review_state:review?.newer?null:review?.state,priority:review?.priority,
      ignored:!!task.ignored_version&&task.ignored_version===members.map(k=>taskVersion(byId.get(k))).sort().join('/'),
      key,id:task.id,kind:task.kind||'implementation',project:state.project.name,
      title,stage:task.stage,record_revision:state.revision,local_clue:!!task.local_clue,status,
      summary:note||outline?.detail||review?.detail||original||stages[task.stage],paused_actions:task.paused_actions,
      local_detail:outline?.detail,branch_snapshot:row?.git&&{changed:row.git.changed,pending:row.git.pending,localOnly:row.git.localOnly},
      member_keys:members,
      pause_label:task.paused_actions.map(action=>pauses[action]).join('、'),
      needs_review:task.needs_review,review_reasons:task.review_reasons,...readiness,
      morning_title:(!followUp&&review?.localTitle)||title,outcome:(followUp&&title)||recommendation?.action||note?.slice(0,300)||outline?.detail||
        (local?'核对「'+title+'」的最新进度':'推进「'+title+'」'),
      reason:note||review?.detail||outline?.detail||(task.needs_review?'关联记录有变化，请核对当前状态。':fallback[task.stage]||'按当前任务状态安排。'),
      suggested_from:recommendation?.date||null,review_ref:review?.newer&&members.length===1?null:review?.ref,
      source_tools:[...new Set(sources.map(source=>source.split(':')[0]))],
      updated_at,inactive,
      manual_note:note,user_note:task.user_override?.note||'',user_updated_at:task.user_override?.at||null
    };
  });
}

function rank(task,date,evening){
  const primary=!['chore','question'].includes(task.review_kind);
  const priority=task.priority==='high'?2:task.priority==='low'?0:1;
  const verify=task.stage==='pending_acceptance'||(!task.user_updated_at&&task.review_state==='needs_my_review');
  const deep=Math.min(4,Math.max(0,(task.depth||1)-1));
  const today=task.updated_at&&new Date(task.updated_at).toDateString()===new Date(date+'T12:00:00').toDateString();
  // Keep primary work above incidental edits in either view. Morning favors
  // high-value delivery. Closing favors a concrete, recent point of resumption.
  const value=(primary?40:0)+deep+(task.local_detail&&today?3:0)-(task.continuity_state==='possible'?36:0);
  return evening
    ?value+priority*2+(today?7:0)+(task.git_link?8:0)+(task.review_state==='in_progress'?3:0)
    :value+priority*8+(verify?6:0)+(task.git_link?2:0);
}
export function planDay(tasks,preferences,date){
  const active=tasks.filter(t=>!ended(t));
  const valid=new Map(active.map(t=>[t.key,t]));
  const ready=new Set(active.filter(t=>!t.ignored&&!t.inactive&&!t.record_only&&!t.implemented_only&&!t.wait_reason&&!t.focus_paused).map(t=>t.key));
  const time=t=>Date.parse(t.updated_at)||0;
  const compare=evening=>{
    const scores=new Map(active.map(t=>[t.key,ready.has(t.key)?rank(t,date,evening):-1]));
    return (a,b)=>scores.get(b.key)-scores.get(a.key)||time(b)-time(a)||a.key.localeCompare(b.key);
  };
  active.sort(compare(false));
  const saved=preferences.days[date]||{};
  const previousDate=Object.keys(preferences.days).filter(value=>value<date).sort().at(-1);
  const previous=preferences.days[previousDate]||{};
  const manualOrder=saved.manual_order??!!saved.order?.length;
  const owner=new Map(active.flatMap(t=>t.member_keys.map(k=>[k,t.key])));
  const priority=manualOrder?(saved.order||[]).map(k=>owner.get(k)).filter(key=>valid.has(key)):[];
  const order=[...new Set([...priority,...active.map(t=>t.key)])];
  const selected=owner.get(saved.focus),prior=owner.get(previous.focus);
  const manual=saved.manual_focus!==false&&valid.has(selected)&&!valid.get(selected).focus_paused&&!valid.get(selected).delivery;
  const inherited=!preferences.days[date]&&previous.manual_focus===true&&ready.has(prior);
  const focus=manual?selected:inherited?prior:order.find(key=>ready.has(key))||null;
  const evening_order=[...new Set([...priority,...active.filter(t=>ready.has(t.key)).sort(compare(true)).map(t=>t.key)])];
  const goal=(manual&&saved.goal)||(inherited&&previous.goal)||valid.get(focus)?.outcome||'';
  return {focus,manual_focus:manual,manual_order:manualOrder,order,evening_order,goal,note:saved.note||'',saved_at:saved.saved_at||null,
    inherited_from:inherited?previousDate:null,adjusted_focus:Boolean(saved.manual_focus&&saved.focus&&selected!==focus)};
}
