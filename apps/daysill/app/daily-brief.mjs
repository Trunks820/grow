// Daily views are composed locally from validated per-project results.
import {hash} from '../work-record-reader.mjs';
import {availability,blocker,confirmsResult,deliveryLabel,personalReview,requiredCheck} from './task-availability.mjs';
import {requestText} from './clues.mjs';

export function localDate(value=new Date(),timezone) {
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return null;
  return new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
}
export const taskVersion=t=>hash(JSON.stringify([t.sources,t.local_heads]));
const ended=t=>['completed','answered','cancelled'].includes(t.stage);
function actionKind(text){
  if(/提交|推送|\b(?:commit|push)\b/i.test(text))return 'commit';
  if(/合并|\bmerge\b/i.test(text))return 'merge';
  if(/发版|部署|发布|上线/.test(text))return 'deployment';
  if(/验收|验证|复验|测试/.test(text))return 'acceptance';
  return 'implementation';
}

// Model output may organize evidence and suggest a next action. Only a person can
// change local completion, pauses or corrections. Never accept model-supplied quotations.
export function makePart({state,config},groups,parsed,date,grant,digest){
  const tasks=new Map(state.tasks.map(t=>[state.project.name+'/'+t.id,t]));
  const items=parsed.items.map(item=>{
    const events=[],keys=new Set();
    for(const id of item.ids){
      const g=groups[id-1];
      const source=state.sources[g.lastSource];
      if(source?.coverage.status!=='available'||!g.refs?.length)throw Error('原始依据已经变化。');
      for(const ref of g.refs){
        const event=source.events.find(e=>e.key===ref.key&&e.id===ref.id);
        if(!event||event.phase==='commentary')throw Error('关联依据已经变化。');
        events.push({source:g.lastSource,key:event.key,id:event.id});
      }
      if(tasks.has(g.task))keys.add(g.task);
    }
    return {...item,events,keys:[...keys],versions:Object.fromEntries([...keys].map(k=>[k,taskVersion(tasks.get(k))]))};
  });
  return {date,grant,digest,at:new Date().toISOString(),name:config.project.name,
    total:groups.length,covered:parsed.covered,items};
}

export function composeBriefs(reviewer,projects){
  const allowed=projects.filter(reviewer.canRead||reviewer.approved);
  if(!allowed.length)return [];
  const days=reviewer.results.days;
  // Older unresolved work can still own a task even after its date leaves
  // the 14-entry history picker. The server limits the picker separately.
  return Object.keys(days).sort().reverse().flatMap(date=>{
    const batches=[];
    const progress=[],gaps=[],next_steps=[],evidence={},task_versions={};
    let at='',total=0,covered=0;
    for(const {config,state} of allowed){
      const part=days[date]?.[config.id];
      if(!part||part.name!==config.project.name)continue;
      if(reviewer.acceptsPart?!reviewer.acceptsPart({config,state},part):part.grant!==reviewer.settings.grants[config.id])continue;
      if(part.coverage)batches.push({project:part.name,...part.coverage});
      const tasks=new Map(state.tasks.map(t=>[state.project.name+'/'+t.id,t]));
      const project=state.project.name;
      const candidates=[];
      at=at>part.at?at:part.at;
      total+=part.total;covered+=part.covered;
      for(const item of part.items){
        const refs=[];
        const lastBySource=new Map();
        let latestUser;
        const requests=new Map(),answers=new Map();
        for(const ref of item.events){
          const source=state.sources[ref.source];
          if(source?.coverage.status!=='available')continue;
          const row=source.events.find(e=>e.id===ref.id&&e.key===ref.key);
          if(!row)continue;
          if(row.role==='user'&&!row.picker_reply&&(!latestUser||row.timestamp>latestUser.timestamp))latestUser=row;
          if(row.role==='user'&&!row.picker_reply){
            if(!requests.has(ref.source))requests.set(ref.source,[]);
            requests.get(ref.source).push(row);
          }else if(row.role==='assistant'&&(!answers.has(ref.source)||row.timestamp>answers.get(ref.source).timestamp))answers.set(ref.source,row);
          const id='local-'+row.id;
          const tool=source.descriptor.name?.split(' · ')[0]||row.tool;
          const title=[tool,source.descriptor.subdir].filter(Boolean).join(' · ');
          evidence[id]={kind:'message',project,title,at:row.timestamp,line:row.evidence?.line,role:row.role,
            folder:source.descriptor.workspace_path||config.project.path,sourceKey:ref.source,eventId:row.id,
            tool:source.descriptor.tool,session:source.descriptor.tool==='gemini'?source.coverage.resume_id:source.descriptor.session_id};
          refs.push({id,quote:(row.role==='user'?requestText(row.text):row.text).slice(0,200)});
          lastBySource.set(ref.source,Math.max(lastBySource.get(ref.source)||0,Date.parse(row.timestamp)));
        }
        if(!refs.length||refs.length!==item.events.length)continue;
        const keys=item.keys.filter(k=>tasks.has(k));
        // A merged row has one editable owner. Preserve an earlier correction
        // even if a later review returns the same identifiers in another order.
        keys.sort((a,b)=>(Date.parse(tasks.get(b).user_override?.at)||0)-(Date.parse(tasks.get(a).user_override?.at)||0));
        const observed_at=Math.max(...lastBySource.values());
        // Old reviews have no classification. These are display hints, never a
        // transition of the user's stored task stage or proof of acceptance.
        const decision=latestUser?requestText(latestUser.text):'';
        const closed=confirmsResult(decision);
        const kind=item.kind||(/(?:\bREADME\b|错别字|文案小修)/i.test(item.title)?'chore':'feature');
        const self=personalReview(decision);
        let stateHint=item.state||(self?'needs_my_review':'in_progress');
        if(self&&stateHint==='waiting_external'&&!blocker(item.progress)&&!blocker(decision))stateHint='needs_my_review';
        if(closed)stateHint='resolved';
        const record={project,title:item.title,detail:item.progress,task_keys:keys,evidence:refs,observed_at,
          kind,state:stateHint,priority:item.priority||'medium',
          tools:[...new Set(item.events.map(ref=>state.sources[ref.source].descriptor.tool))]};
        // Old summaries may echo the follow-up verbatim. Recover the desktop
        // label from this same task, without exporting an older request.
        if(keys.length===1&&lastBySource.size===1&&/^(?:今天再|接着|继续|再把|然后|再补|接下来)/.test(decision)&&
           decision.startsWith(item.title.slice(0,12))){
          const owner=tasks.get(keys[0]);
          const source=state.sources[lastBySource.keys().next().value];
          const first=source?.events.find(e=>e.period==='in_window'&&e.role==='user'&&Date.parse(e.timestamp)>(owner.since||0));
          if(first&&localDate(first.timestamp)!==localDate(latestUser.timestamp)){
            record.localTitle=requestText(owner.title).split(/[，,。]\s*先/)[0].trim();
          }
        }
        progress.push(record);
        if(!keys.length||keys.length!==item.keys.length)continue;
        for(const key of keys)task_versions[key]=taskVersion(tasks.get(key));
        // Older saved reviews can contain several time windows of one conversation.
        // An old action cannot outlive a more recent exchange with no next step.
        record.newer=[...lastBySource].some(([source,at])=>state.sources[source].events.some(e=>
          e.period==='in_window'&&e.phase!=='commentary'&&!e.picker_reply&&Date.parse(e.timestamp)>at));
        let owed='';
        for(const [source,asks] of requests){
          const answer=answers.get(source);
          if(!answer||asks.some(e=>e.timestamp>answer.timestamp))continue;
          owed=requiredCheck(asks.sort((a,b)=>a.timestamp.localeCompare(b.timestamp)).map(e=>requestText(e.text)),answer.text);
          if(owed)break;
        }
        candidates.push({record,item,self,owed});
      }
      const used=new Set();
      for(const {record,item,self,owed} of candidates.sort(byActivity)){
        const keys=record.task_keys;
        if(keys.some(k=>used.has(k)))continue;
        for(const key of keys)used.add(key);
        record.linked=true;
        const members=keys.map(k=>tasks.get(k));
        const manual=members.find(t=>t.user_override);
        if(manual&&ended(manual))record.closedStage=manual.stage;
        if(record.newer||members.some(ended))continue;
        record.current=true;
        if(!manual&&record.state==='resolved'){
          record.delivery=deliveryLabel(members,state,record);
          continue;
        }
        const legacy=!Object.hasOwn(item,'basis');
        record.legacy_action=legacy&&record.state==='in_progress'&&!owed&&!self;
        const personal=self||!!(item.basis&&record.state==='needs_my_review');
        if(!manual&&record.state!=='waiting_external'){
          if(personal)record.state='needs_my_review';
          else if(owed)record.state='in_progress';
          record.delivery=personal||owed?'':deliveryLabel(members,state,{...record,basis:item.basis});
          if(record.delivery){
            record.state=record.delivery==='对话已确认'?'resolved':'delivered';
            continue;
          }
        }
        if(!manual&&(record.state==='delivered'||record.kind==='question'))continue;
        // Legacy review suggestions without a user hand-off stay searchable.
        // Do not rewrite the saved review, mark acceptance or call a model again.
        if(!manual&&!personal&&!owed&&(record.state==='needs_my_review'||
           (record.state==='in_progress'&&!legacy&&!item.basis))){
          record.state='reference';
          continue;
        }
        const states=members.map(t=>availability({...t,local_clue:false,review_state:record.state,
          summary:t.user_override?t.summary:item.progress},state));
        const wait=states
          .find(r=>r.wait_reason);
        if(wait){
          if(wait.blocked)record.state='waiting_external';
          gaps.push({...record,detail:wait.wait_reason,closing_action:'none'});
          continue;
        }
        if(!manual&&record.state==='waiting_external'){
          gaps.push({...record,detail:'等待外部条件',closing_action:'none'});
          continue;
        }
        if(manual)record.state=manual.stage==='pending_acceptance'?'needs_my_review':'in_progress';
        const verify=record.state==='needs_my_review';
        let next=manual?'':item.next;
        if(verify&&(!next||item.state!=='needs_my_review'))next='验收「'+item.title+'」';
        if(!manual&&!verify&&owed&&(!item.basis||!next||item.state!=='in_progress'))next=owed;
        const action=actionKind(next);
        const kind=verify&&action==='implementation'?'acceptance':action;
        if(!next||states.some(r=>r.implemented_only)||record.state==='resolved'||record.kind==='question')continue;
        if(members.some(t=>t.paused_actions.includes(kind)||verify&&t.paused_actions.includes('acceptance'))){
          gaps.push({...record,detail:'相关操作已暂停',closing_action:'none'});
          continue;
        }
        next_steps.push({project,task_key:keys[0],title:item.title,action:next,why:item.progress,
          action_kind:kind,evidence:record.evidence,observed_at:record.observed_at});
      }
    }
    if(!progress.length)return [];
    progress.sort(byActivity);
    gaps.sort(byActivity);
    next_steps.sort(byActivity);
    const summary=(next_steps.length?'有 '+next_steps.length+' 条接续建议。':'')+'AI 根据本机线索整理，请以实际验收为准。';
    return [{date,summary,progress,gaps,next_steps,task_versions,evidence,engine:'daysill',
      generated_at:at,activity_count:covered,coverage:{total_messages:total,included_messages:covered,batches},
      plan_check:{status:'not_set',text:'整理只使用脱敏线索，手动安排与备注保留在本机。',evidence:[]}}];
  });
}

function byActivity(a,b){
  return (b.record??b).observed_at-(a.record??a).observed_at;
}
