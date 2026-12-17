import {openSetup} from './setup.js';
import {gitBranch,gitReminders,earlierChange,closingGaps} from './closing.js';
import {openAi} from './ai.js';
import {renderEvidence} from './evidence.js';
import {bridge,copyText,mac,terminal} from './platform.js';
const copyShortcut=mac?'⌘C':'Ctrl+C';
const $ = selector => document.querySelector(selector);
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
const shapes = {
 list:'<path d="M10 6h11m-11 6h11m-11 6h11M3 5l1 1 2-2M3 11l1 1 2-2M3 17l1 1 2-2"/>',
 code:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8L14 2ZM14 2v6h6M9 12l-2 2 2 2m6-4 2 2-2 2"/>',
 branch:'<circle cx="6" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M6 8v8m12-7.5c0 6-12 2.5-12 8"/>',
 check:'<path d="M4 12l5 5L20 6"/>',
 more:'<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="19" cy="12" r="1.9"/></g>',
 target:'<circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="5.5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/>',
 settings:'<path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
 file:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6"/><path d="M8 14l3 3 5-5"/>',
 handoff:'<circle cx="9" cy="7" r="4"/><path d="M2 20v-2q1-5 8-5M13 15h9l-3-3M22 20h-9l3 3"/>',
 sunrise:'<path d="M3 18h18M6 22h12M7 14a5 5 0 0 1 10 0M12 2v3M3 6l2 2M21 6l-2 2M2 13h2M20 13h2"/>',
 sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
 moon:'<path d="M20.7 13A9 9 0 0 1 11 3.3 9 9 0 1 0 20.7 13Z"/>',
 chevron:'<path d="m9 5 7 7-7 7"/>', close:'<path d="m6 6 12 12M18 6 6 18"/>',
 pause:'<path d="M9 6v12M15 6v12"/>', refresh:'<path d="M20 8V3l-3 3A8 8 0 1 0 3.7 16M20 3h-5"/>',
 pen:'<path d="m4 20 4-1 12-12-3-3L5 16l-1 4m10-13 3 3"/>',
 link:'<path d="m10 14 4-4m-6 6-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 2 1-1a4 4 0 1 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 0)"/>',
 info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.1"/>',
 grip:'<circle cx="8" cy="5" r=".7"/><circle cx="16" cy="5" r=".7"/><circle cx="8" cy="12" r=".7"/><circle cx="16" cy="12" r=".7"/><circle cx="8" cy="19" r=".7"/><circle cx="16" cy="19" r=".7"/>',
 up:'<path d="m6 14 6-6 6 6"/>', down:'<path d="m6 10 6 6 6-6"/>'
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${shapes[name] || ''}</svg>`;
document.querySelectorAll('[data-icon]').forEach(element => element.innerHTML = icon(element.dataset.icon));
const periodClock = new Intl.DateTimeFormat('en-GB', {year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', hourCycle:'h23' });
function currentPeriod(now = new Date()) {
  const parts = Object.fromEntries(periodClock.formatToParts(now).map(part=>[part.type,part.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const hour = Number(parts.hour);
  const morning = hour >= 6 && hour < 18;
  const start = new Date(now);
  start.setHours(hour<6?-6:morning?6:18,0,0,0);
  const next = new Date(start);
  next.setHours(start.getHours()+12);
  return {key:start.getTime(), date, mode:morning?'morning':'evening', nextAt:next.getTime()};
}
let period = currentPeriod();
let mode = period.mode;
document.body.dataset.mode = mode;
let selectedProject = 'all';
let desktopToken;
let data, draft, draftRevision, draftDate, dirty = false, expanded = new Set(), dragging, completedOpen=false;
let toastTimer, dialogGeneration=0, reviewPollTimer, periodTimer, autoTimer, refreshing=false, saving=false, connectionError='', selectedBriefDate=null, panel='',noteOpen=false;
const briefExpanded=new Map();
let drafts={}, uiWrites=Promise.resolve(), pendingWrites=0, draftError=false;
function draftStatus(){return draftError?'暂存失败':pendingWrites?'正在暂存':'草稿已暂存';}
function saveUi(update){
  pendingWrites++;
  uiWrites=uiWrites.then(async()=>{
    try{
      await api('/api/ui',update);
      if(update.foldedChecks){
        for(const [key,value] of Object.entries(update.foldedChecks)){
          if(value===null)foldedChecks.delete(key);
          else foldedChecks.set(key,value);
        }
      }
      if(update.date===draftDate)draftError=false;
      return true;
    }catch{
      if(update.date===draftDate)draftError=true;
      toast('本机暂存失败，请检查数据目录后保存。');
    }finally{
      pendingWrites--;
      if(dirty&&!saving)$('#save-hint').textContent=draftStatus();
    }
  });
  return uiWrites;
}
function persistDraft(){
  if(!dirty||!draftDate)return;
  const current=drafts[draftDate];
  if(!draftError&&current?.revision===draftRevision&&JSON.stringify(current.draft)===JSON.stringify(draft))return;
  const entry={draft:structuredClone(draft),revision:draftRevision};
  drafts[draftDate]=entry;
  saveUi({date:draftDate,entry});
}
function clearDraft(date){
  delete drafts[date];
  saveUi({date,entry:null});
}
const tools = {};
const sourceText=ids=>[...new Set(ids||[])].map(id=>escape(tools[id]||id)).join(' · ');
function sourceLabel(ids){
  const text=sourceText(ids);
  return text?'<span class="tool-label">'+text+'</span>':'';
}
const finished = task => ['completed','cancelled','answered'].includes(task.stage);
const projectLabel=name=>data.git_checks.find(g=>g.members?.includes(name))?.project||name;
function directoryLabel(name){
  const repo=data.git_checks.find(g=>g.members?.includes(name));
  if(!repo||repo.members.length<2)return name;
  return name===repo.project&&repo.primary?name+' · 主目录':name+' · 同仓工作树';
}
const inScope=name=>selectedProject==='all'||projectLabel(name)===selectedProject;
const localView=()=>data.projects.filter(p=>inScope(p.name)).every(p=>p.local_only&&!p.needs_preview);
const taskInScope=task=>!!task&&(inScope(task.project)||task.related?.some(r=>inScope(r.project)));
const visibleTasks = () => data.tasks.filter(taskInScope);
const getTask = key => data.tasks.find(task => task.key === key);
const clueInScope=c=>inScope(c.project)||c.keys.some(k=>taskInScope(getTask(k)));
const reposFor=(project,tasks)=>[...new Set([project,...tasks.flatMap(t=>t?.related?.map(r=>r.project)||[])].map(projectLabel))].join(' + ');
const repoLabel=task=>reposFor(task.project,[task]);
const chip = task => `<span class="project-chip">${escape(repoLabel(task))}</span>`;
const inactiveProject=name=>!data.projects.some(p=>projectLabel(p.name)===name&&!p.inactive);
function linkNote(task){
  const links=task?.related?.filter(r=>projectLabel(r.project)!==projectLabel(task.project))||[];
  if(!links.length)return '';
  return `<small class="link-note">${escape(links.map(r=>projectLabel(r.project)+' · '+(r.verified?'有工具修改记录':'回复路径与 Git 改动一致')).join('，'))}。进展保存在 ${escape(task.project)}。</small>`;
}

// 所有单选菜单都使用同一套键盘和定位逻辑。焦点保留在触发按钮。
let menu=null;
function picker(id,label,items,current,name=''){
  const selected=items.find(([value])=>value===current)||items[0];
  if(!selected)return '';
  return `<span class="picker"><input type="hidden" name="${name}" value="${escape(selected[0])}">
    <button type="button" role="combobox" class="picker-button" id="${id}" aria-label="${label}" aria-haspopup="listbox" aria-expanded="false" data-options="${escape(JSON.stringify(items))}">
      <span>${escape(selected[1])}</span>${icon('down')}</button></span>`;
}
function dismissMenu(){
  if(!menu)return;
  menu.button.setAttribute('aria-expanded','false');
  menu.button.removeAttribute('aria-controls');
  menu.button.removeAttribute('aria-activedescendant');
  menu.list.remove();
  menu=null;
}
function highlight(index){
  const {button,list,items}=menu;
  menu.index=(index+items.length)%items.length;
  const option=list.children[menu.index];
  for(const row of list.children)row.classList.toggle('active',row===option);
  button.setAttribute('aria-activedescendant',option.id);
  const box=option.getBoundingClientRect(),bounds=list.getBoundingClientRect();
  if(box.top<bounds.top+5)list.scrollTop-=bounds.top+5-box.top;
  else if(box.bottom>bounds.bottom-5)list.scrollTop+=box.bottom-bounds.bottom+5;
}
function choose(index){
  const {button,items}=menu;
  const [value,text]=items[index], input=button.previousElementSibling;
  dismissMenu();
  if(button.id==='project'&&value===null){
    openMenu(button,true);
    highlight(index);
    return;
  }
  if(input.value===value)return;
  input.value=value;
  button.querySelector('span').textContent=text;
  button.dispatchEvent(new Event('change',{bubbles:true}));
  document.getElementById(button.id)?.focus({preventScroll:true});
}
function openMenu(button,expanded=false){
  dismissMenu();
  let items=JSON.parse(button.dataset.options);
  const selected=button.previousElementSibling.value;
  if(button.id==='project'){
    const older=items.filter(([value])=>value!=='all'&&value!==selected&&inactiveProject(value));
    if(older.length)items=[...items.filter(i=>!older.includes(i)),
      ...expanded?older:[[null,'较早或无活动的项目 · '+older.length+' ›']]];
  }
  const list=document.createElement('div');
  list.className='choice-list';
  list.id='choice-list';
  list.setAttribute('role','listbox');
  list.setAttribute('aria-label',button.getAttribute('aria-label'));
  list.innerHTML=items.map(([value,label],index)=>`<div role="option" aria-selected="${selected===value}" id="choice-${index}">${icon('check')}<span>${escape(label)}</span></div>`).join('');
  (button.closest('dialog')||document.body).append(list);
  button.setAttribute('aria-controls',list.id);
  button.setAttribute('aria-expanded','true');
  menu={button,list,items,index:0};
  const rect=button.getBoundingClientRect();
  const below=innerHeight-rect.bottom-18, above=rect.top-18;
  list.style.minWidth=Math.min(innerWidth-24,Math.max(168,rect.width))+'px';
  const up=below<Math.min(316,list.scrollHeight)&&above>below;
  list.style.maxHeight=Math.max(40,Math.min(316,up?above:below))+'px';
  const left=button.closest('.setup-history,.range-label')?rect.right-list.offsetWidth:rect.left;
  list.style.left=Math.max(12,Math.min(left,innerWidth-list.offsetWidth-12))+'px';
  list.style.top=(up?rect.top-list.offsetHeight-6:rect.bottom+6)+'px';
  list.onmousedown=event=>event.preventDefault();
  Array.from(list.children).forEach((row,i)=>{
    row.onpointermove=()=>{if(menu&&menu.index!==i)highlight(i);};
    row.onclick=()=>choose(i);
  });
  highlight(Math.max(0,items.findIndex(([value])=>value===selected)));
}
document.addEventListener('pointerdown',event=>{
  if(menu&&!menu.button.contains(event.target)&&!menu.list.contains(event.target))dismissMenu();
},true);
document.addEventListener('click',event=>{
  const button=event.target.closest('.picker-button');
  if(button)menu?.button===button?dismissMenu():openMenu(button);
});
document.addEventListener('keydown',event=>{
  const button=event.target.closest('.picker-button')||(menu?.list.contains(event.target)?menu.button:null);
  if(!button)return;
  if(!menu){
    if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();openMenu(button);}
    else return;
    if(event.key.startsWith('Arrow'))return;
  }
  if(event.key==='Tab'){dismissMenu();return;}
  if(!['Escape','ArrowDown','ArrowUp','Home','End','Enter',' '].includes(event.key))return;
  event.preventDefault();
  if(event.key==='Escape')dismissMenu();
  else if(event.key==='Enter'||event.key===' ')choose(menu.index);
  else if(event.key==='Home')highlight(0);
  else if(event.key==='End')highlight(menu.items.length-1);
  else highlight(menu.index+(event.key==='ArrowDown'?1:-1));
});
window.addEventListener('resize',dismissMenu);
window.addEventListener('blur',dismissMenu);
document.addEventListener('scroll',event=>{if(menu&&event.target!==menu.list)dismissMenu();},true);
document.addEventListener('focusin',event=>{if(menu&&event.target!==menu.button&&!menu.list.contains(event.target))dismissMenu();});
$('#dialog').addEventListener('close',dismissMenu);

// 保持山脊与天空在两种主题下的位置一致。
function landscape(){
  let seed=51;
  const random=()=>((seed=seed*16807%2147483647)/2147483647);
  function ridge(points,opacity){
    let line='M0 180';
    for(let x=0;x<600;x+=1.5){
      const pos=x/50,index=Math.floor(pos),mix=pos-index;
      const y=points[index]*(1-mix)+points[index+1]*mix+Math.sin(x*.19)*1.3+Math.sin(x*.45)*.65+random()*2;
      line+=' L'+x+' '+y.toFixed(1);
    }
    return `<path fill="url(#range)" opacity="${opacity}" d="${line} L600 180Z"/>`;
  }
  return `<svg viewBox="0 0 600 180" preserveAspectRatio="none" focusable="false">
    <defs>
      <linearGradient id="range" x2="0" y2="1"><stop stop-color="var(--ridge)"/><stop offset="1" stop-color="var(--mist)"/></linearGradient>
      <mask id="crescent"><rect width="600" height="180" fill="white"/><circle cx="481" cy="77" r="17" fill="black"/></mask>
    </defs>
    <circle class="dawn" cx="487" cy="99" r="20" fill="#fffeed"/>
    <g class="dusk" fill="#fffbe5"><circle cx="474" cy="83" r="17" mask="url(#crescent)"/>
      ${Array.from({length:15},()=>`<circle cx="${290+random()*307}" cy="${55+random()*45}" r="${.55+random()*.92}"/>`).join('')}
    </g>
    ${ridge([145,134,126,133,126,109,118,94,112,103,112,90,98],.36)}
    ${ridge([166,147,139,134,117,129,107,121,103,117,108,119,85],.5)}
    ${ridge([179,156,151,142,148,119,133,115,128,137,108,97,114],.68)}
    ${ridge([181,171,170,158,153,164,136,147,133,119,131,112,106],.9)}
  </svg>`;
}
$('#landscape').innerHTML=landscape();

function toast(message,success=false,undo=null) {
  const node=$('#toast');
  node.textContent=message;
  node.classList.toggle('success',success);
  if(success)node.insertAdjacentHTML('afterbegin',icon('check'));
  if(undo){
    const button=document.createElement('button');
    button.textContent='撤销';
    button.onclick=()=>{node.hidden=true;clearTimeout(toastTimer);void undo();};
    node.append(button);
  }
  node.hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>node.hidden=true,undo?5000:success?2200:4200);
}
function setDirty() { dirty=true; persistDraft(); $('.save-control').hidden=false; $('#save').disabled=saving; $('#save').textContent='保存'; $('#save-hint').textContent=saving?'正在保存':draftStatus(); }
async function api(url, body) {
  if(!desktopToken)throw Error('请从 Daysill 桌面窗口打开。');
  let response;
  const headers={'X-Work-Token':desktopToken};
  if(body!==undefined)headers['Content-Type']='application/json';
  // WebKit can serialize Origin as "null" on same-origin POSTs if this
  // request inherits the page's no-referrer policy. Keep the exact origin
  // for loopback API calls only. Cross-origin requests and redirects stay blocked.
  try{response=await fetch(url,{headers,mode:'same-origin',referrerPolicy:'same-origin',
    redirect:'error',signal:AbortSignal.timeout(40000),
    ...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});}
  catch{throw Error('暂时连不上本机服务。已有内容和草稿仍保留，可重新启动工作回顾后重试。');}
  const result=await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || '操作未完成，请重试。'),{status:response.status});
  return result;
}
function accept(next, keepDraft=false) {
  if(data&&next.date<data.date)return;
  if(keepDraft&&data&&!connectionError&&JSON.stringify(next)===JSON.stringify(data)){
    clearTimeout(reviewPollTimer);
    schedulePoll();
    return;
  }
  if(data&&(next.settings_revision<data.settings_revision||next.ai_revision<data.ai_revision||next.prefs_revision<data.prefs_revision||
    (next.settings_revision===data.settings_revision&&Object.entries(data.versions).some(([key,value])=>(next.versions[key]??value)<value))))return;
  const changedDay=Boolean(data&&next.date!==data.date);
  if(dirty)persistDraft();
  const preserve=keepDraft && dirty && !changedDay;
  data=next;
  Object.assign(tools,next.labels.tools);
  connectionError='';
  if (!preserve) {
    draft=structuredClone(data.plan); draftRevision=data.prefs_revision; draftDate=data.date; dirty=false;
    const recovery=drafts[data.date];
    if(recovery?.draft&&typeof recovery.draft.note==='string'&&Array.isArray(recovery.draft.order)){
      draft=recovery.draft;draftRevision=recovery.revision;dirty=true;
    }
  }
  const valid=new Set(data.tasks.filter(task=>!finished(task)).map(task=>task.key));
  const explicitOrder=draft.manual_order??true;
  draft.manual_order=explicitOrder;
  draft.order=explicitOrder?[...new Set([...draft.order.filter(key=>valid.has(key)),...data.plan.order])]:[...data.plan.order];
  if (!draft.manual_focus||!valid.has(draft.focus)||!onAgenda(getTask(draft.focus))) {
    draft.focus=data.plan.focus; draft.goal=data.plan.goal; draft.manual_focus=data.plan.manual_focus;
  }
  if(changedDay)toast('已切换到新一天。未保存的旧草稿可从“找回草稿”查看。');
  selectedProject=projectLabel(selectedProject);
  if (!data.projects.some(project=>project.name===selectedProject)) selectedProject='all';
  render();
  clearTimeout(reviewPollTimer);
  schedulePoll();
}
function schedulePoll(){
  const scanning=data.git_checks?.some(item=>item.scanning)??data.git_check?.scanning;
  if(!document.hidden && (data.collecting||data.review_job?.status==='running'||scanning))
    reviewPollTimer=setTimeout(()=>load(true),data.git_checks?.some(g=>g.scanning&&!g.checked_at)?500:2000);
}
function syncPeriod() {
  clearTimeout(periodTimer);
  const next = currentPeriod();
  if (next.key !== period.key) {
    period=next;
    mode=next.mode;panel='';noteOpen=false;
    document.body.dataset.mode=mode;
    if (data) { render(); void refreshRecords(true); }
  }
  periodTimer=setTimeout(syncPeriod,Math.max(100,next.nextAt-Date.now()));
}
async function load(keepDraft=false) {
  try {
    const next=await api('/api/view');
    // 查看项目或展开选择器时，轮询不能拆掉正在选择的 DOM。
    if(keepDraft&&menu&&data&&next.date===data.date){
      clearTimeout(reviewPollTimer);
      reviewPollTimer=setTimeout(()=>load(true),1500);
      return true;
    }
    accept(next,keepDraft);return true;
  }
  catch(problem) {
    connectionError=problem.message;
    if(data)render();else{$('#content').innerHTML=`<p class="empty">${escape(problem.message)}</p><button class="secondary" id="retry">重新连接</button>`;$('#retry').onclick=()=>load().then(ok=>{if(ok)refreshRecords(true);});}
    return false;
  }
}
async function refreshRecords(automatic=false,directory){
  let target=directory??selectedProject;
  if(!automatic&&data?.cli_issue)return action('ai');
  if(refreshing||!data||automatic&&document.hidden)return;
  if(data.review_job?.status==='running'){await load(true);return;}
  if(!automatic&&target!=='all'){
    const choices=data.projects.filter(p=>!p.local_only&&inScope(p.name));
    if(!choices.length)return action('ai');
    if(choices.length>1&&!directory){
      openDialog('选择一个工作目录',`<p class="hint">同仓有多个已授权目录，这次只整理选中的一个。</p>
        ${choices.map(p=>'<button type="button" class="brief-row">'+escape(directoryLabel(p.name))+'</button>').join('')}`);
      $('#dialog-body').querySelectorAll('button').forEach((b,i)=>b.onclick=()=>{
        $('#dialog').close();void refreshRecords(false,choices[i].name);
      });
      return;
    }
    if(choices.length===1&&!directory)target=choices[0].name;
    if(!choices.some(p=>p.name===target))return toast('项目范围已变化，请重新选择。');
  }
  refreshing=true;if(!automatic)render();
  try{
    const result=await api('/api/refresh',{manual:!automatic,project:automatic?'all':target});
    accept(result,true);
    if(!automatic)toast(result.refresh_failures?.length?'部分项目未能读取，保留上次结果。':
      data.review_job?.status==='running'?'正在整理'+(target==='all'?'已授权项目':' · '+target):data.review_job?.message||'整理已结束。');
  }
  catch(problem){if(!problem.status)connectionError=problem.message;toast(problem.message);}
  finally{refreshing=false;render();}
}
function scheduleAutoRefresh(){
  clearTimeout(autoTimer);
  const interval=data?.auto_refresh_ms||300000;
  autoTimer=setTimeout(async()=>{if(!document.hidden)await load(true);scheduleAutoRefresh();},interval-Date.now()%interval+2000);
}
function pauseLine(task) { return task.paused_actions.length ? `<span class="pause">${icon('pause')}<span>${escape(task.pause_label)}已暂停</span></span>` : ''; }
function taskRow(task) {
  const open=expanded.has(task.key);
  const local=task.local_clue&&!task.user_updated_at;
  const linked=repoLabel(task);
  const description=(linked===projectLabel(task.project)?'':linked+' · ')+
    (task.continuity||(local&&!task.review_ref?task.local_detail||'最近活动 '+formatTime(task.updated_at):task.summary));
  const context=task.wait_reason&&!task.focus_paused?`<span class="wait-label">${onAgenda(task)?'今天手动安排':escape(task.wait_reason)}</span>`:'';
  const editing=open&&inlineEditor?.key===task.key;
  const actions=editing?'<div id="inline-slot"></div>':`${linkNote(task)}<div class="task-actions">
    ${resumeButton(task)}
    ${evidenceButton(task)}
    ${handoffButton(task)}
    <button class="text-button" data-action="edit-row" data-key="${escape(task.key)}">${icon('pen')}更新进展</button>
    ${finished(task)||task.wait_reason||task.delivery?'':`<button class="text-button" data-action="ignore" data-key="${escape(task.key)}">${task.ignored?'恢复推荐':'暂不推荐'}</button>`}
    </div>${task.user_note?'<div class="note-inline">已保存你的纠正</div>':''}`;
  return `<article class="task ${open?'selected':''}" data-task="${escape(task.key)}"><button class="task-main" data-action="expand" data-key="${escape(task.key)}" aria-expanded="${open}"><span class="task-copy"><span class="task-title">${escape(task.title)}${task.needs_review&&!local?'<span class="review-mark">待复核</span>':''}</span>${sourceLabel(task.source_tools)}${context}<span class="task-description">${escape(description)}</span>${pauseLine(task)}</span><span class="task-trailing"><span>${escape(task.status)}</span>${icon('chevron')}</span></button>${open?actions:''}</article>`;
}
function gitFileState(entry){
  if(entry.conflict)return '冲突';
  if(entry.xy==='??')return '未跟踪';
  const kind=entry.xy.includes('D')?'删除':entry.xy.includes('R')?'重命名':entry.xy.includes('A')?'新增':'修改';
  return kind+' · '+(entry.xy[0]==='.'?'未暂存':entry.xy[1]==='.'?'已暂存':'部分暂存');
}

function evidenceButton(task,arrow=false){
  return `<button class="text-button" data-action="${task.review_ref?'brief-evidence':'evidence'}" data-key="${escape(task.review_ref||task.key)}">查看依据${arrow?' '+icon('chevron'):''}</button>`;
}
function handoffButton(task){
  return task?`<button class="text-button" title="预览并复制脱敏接续上下文" data-action="handoff" data-key="${escape(task.key)}">接续上下文</button>`:'';
}

function commitList(ids){
  return ids.slice(0,3).map(id=>id.slice(0,9)).join('、')+(ids.length>3?'…':'');
}
function commitLabel(tree,id){
  const title=tree.commitSubjects?.[id];
  return title?title+'（'+id.slice(0,7)+'）':id.slice(0,9);
}

function gitSync(tree){
  if(tree.unavailable)return tree.issue||'未读到工作树状态';
  if(tree.detached)return tree.historyIssue|| (tree.unreferenced?'未找到包含此提交的分支':'分离状态，无上游');
  if(tree.historyIssue)return tree.historyIssue;
  if(!tree.upstream)return tree.localOnly===undefined?'未设上游，推送状态未知':
    tree.localOnly?'未设上游 · 本机远端记录中未找到 '+tree.localOnly+' 笔提交':'未设上游 · 提交已包含在本机远端记录中';
  if(tree.ahead===null)return '缺少上游记录，无法比较';
  const state=[tree.ahead&&'领先 '+tree.ahead,tree.behind&&'落后 '+tree.behind].filter(Boolean);
  const status=tree.scoped?`共仓领先 ${tree.branchAhead}、落后 ${tree.branchBehind}，其中 ${tree.ahead} 笔涉及所选目录`:
    state.join('、')||'与本地记录一致';
  const sync=status+' · '+tree.upstream;
  const target=tree.release;
  if(!target||!tree.ahead)return sync;
  if(!target.included)return sync+'。未能核对正式分支 '+target.branch;
  const included=target.included;
  const proof=included.length?`已包含 ${included.length} 笔（${commitList(included)}）`:'未包含这些提交';
  return sync+`。本机记录显示正式分支 ${target.branch} ${proof}`;
}

function gitCheck(){
  const checks=data.git_checks||[];
  const older=checks.filter(g=>selectedProject==='all'&&inactiveProject(g.project)&&!g.trees.some(t=>
    t.detached||t.ahead||t.localOnly||t.stashCount||t.entries?.length));
  return checks.filter(g=>!older.includes(g)).map(gitPanel).join('')+
    (older.length?`<details class="completed" data-brief-section="older-git" ${briefExpanded.get('older-git')?'open':''}>
      <summary>${icon('chevron')}较早或无活动的仓库 · ${older.length}</summary>${older.map(gitPanel).join('')}</details>`:'');
}
function gitPanel(git){
  if(!git || (selectedProject!=='all' && selectedProject!==git.project))return '';
  const prefix='git-'+git.project;
  const trees=git.trees;
  const groups={check:[],unassigned:[],shared:[],common:[],paused:[],matched:[],other:[],trees:[]};
  const commits=new Set(),includedCommits=new Set();
  let unknownAhead=0, untracked=0, tracked=0, extras=0, uncertain=0;
  const stash=Math.max(0,...trees.map(t=>t.stashCount||0));
  const localIds=new Set();
  let localCount=0;
  for(const tree of trees){
    if(tree.unreferenced||(!tree.unavailable&&!tree.detached&&tree.upstream&&tree.ahead===null))uncertain++;
    if(tree.localOnly){
      if(tree.pendingCommits)for(const id of tree.pendingCommits)localIds.add(id);
      else localCount+=tree.localOnly;
    }else if(tree.commitTimes)for(const id of Object.keys(tree.commitTimes))commits.add(id);
    else unknownAhead+=tree.ahead||0;
    for(const id of tree.release?.included||[])includedCommits.add(id);
    tracked+=tree.tracked||0;
    untracked+=tree.untracked||0;
    const branch=escape(gitBranch(tree));
    const counts=tree.unavailable?'':` · ${tree.tracked} 已跟踪改动 · ${tree.untracked} 未跟踪`;
    const last=tree.lastGood;
    const reference=last?`<p>上次读到 ${last.count} 个文件，其中 ${last.matched} 个同版（${formatTime(last.at)}），未计入本次。</p>`:'';
    groups.trees.push(`<article><strong>${branch}</strong><p>${escape(gitSync(tree))}${counts}</p>${reference}
      ${(tree.pendingCommits||[]).slice(0,5).map(id=>'<p class="git-proof">'+escape(commitLabel(tree,id))+'</p>').join('')}
      ${tree.pendingCommits?.length>5?'<p>另有 '+(tree.pendingCommits.length-5)+' 笔提交</p>':''}
      ${tree.compareIssue?`<p class="brief-warning">${escape(tree.compareIssue)}，未确认的改动仍会列出。</p>`:''}</article>`);
    for(const item of tree.entries||[]){
      const owners=item.tasks.map(task=>escape(task.title)+(task.paused?'（提交暂停）':'')).join('、');
      const evidence=item.match?`与 ${escape(item.match.branch)} 的 ${escape(item.match.commit)} 文件版本一致`:'';
      const name=escape(item.file.split('/').at(-1));
      groups[item.group].push(`<article><div class="git-file"><strong>${name}</strong><small>${gitFileState(item)}</small></div>
        <p>${branch} · ${escape(item.from?item.from+' → '+item.file:item.file)}</p>
        ${owners?`<p>${owners}</p>`:''}${evidence?`<p class="git-proof">${evidence}</p>`:''}</article>`);
    }
    for(const item of tree.other||[]){
      extras+=item.count;
      groups.other.push(`<p>${branch} · ${escape(item.folder)} · ${item.count} 个文件</p>`);
    }
  }
  const missing=trees.filter(t=>t.unavailable).length;
  const partial=missing>0||trees.some(t=>t.incompleteComparison);
  const detached=trees.filter(t=>t.detached&&!t.unavailable).length;
  const changes=tracked+untracked-extras;
  const ahead=commits.size+unknownAhead;
  for(const id of localIds)if(!commits.has(id))localCount++;
  const lead=ahead&&(includedCommits.size===ahead?'正式分支已包含 '+ahead+' 笔':git.scoped||unknownAhead&&trees.length>1?trees.filter(t=>t.ahead>0).length+' 个分支领先':'本地领先 '+ahead+' 笔');
  const conflicts=trees.reduce((n,t)=>n+(t.entries||[]).filter(f=>f.conflict).length,0);
  let summary=[conflicts&&conflicts+' 个文件有合并冲突',trees.length>1&&trees.length+' 棵工作树',detached&&'游离 HEAD',changes>conflicts&&(changes-conflicts)+' 个未提交改动',
    lead,localCount&&'未设上游 '+localCount+' 笔',stash&&'暂存栈 '+stash+' 条',!detached&&uncertain&&uncertain+' 处待确认'].filter(Boolean).join(' · ');
  if(!summary)summary=uncertain?uncertain+' 处待确认':'暂无额外待核对项';
  if(partial)summary=missing?`已读取 ${trees.length-missing}/${trees.length} 棵工作树`:'文件状态已读取 · 分支比对不完整';
  if(git.unavailable)summary=git.unavailable;
  else if(git.failed_at)summary=git.checked_at?'更新失败 · 上次结果':'读取失败';
  if(git.scanning)summary='正在检查工作树…';
  const section=(id,title,note='',count=groups[id].length)=>{
    if(!count)return '';
    const name=prefix+'-'+id, open=briefExpanded.get(name)??(id==='check'||id==='trees'&&Boolean(partial));
    return `<details data-brief-section="${escape(name)}" ${open?'open':''}>
      <summary>${title}<span>${count}</span>${icon('chevron')}</summary>
      ${note?`<p class="git-note">${note}</p>`:''}${groups[id].join('')}</details>`;
  };
  const expanded=briefExpanded.get(prefix)??(groups.check.length>0&&trees.some(t=>t.generic));
  return `<details class="git-check" data-brief-section="${escape(prefix)}" ${expanded?'open':''}>
    <summary>${icon('branch')}<strong>${escape(git.project)}</strong><span>${summary}</span>${icon('chevron')}</summary>
    <div class="git-panel">
      <div class="git-head"><small>${escape(git.project)} · ${git.checked_at?'本机 '+formatTime(git.checked_at):'尚无快照'}</small>
        <div class="git-tools">
          <button type="button" class="text-button" data-key="${escape(git.project)}" data-action="git-open">打开目录</button>
          <button type="button" class="text-button" data-key="${escape(git.project)}" data-action="git-copy">复制路径</button>
          <button type="button" class="text-button" data-key="${escape(git.project)}" data-action="git-refresh" ${git.scanning?'disabled':''}>${icon('refresh')}只查 Git</button>
        </div></div>
      ${git.unavailable?`<p class="local-note">${escape(git.unavailable)}，仍可查看本机会话。</p>`:git.failed_at?`<p class="brief-warning">${escape(git.failure||'读取失败，请刷新 Git')}</p>`:''}
      ${missing?`<p class="brief-warning">${missing} 棵工作树未读到，统计仅含本次读到的工作树。可点“只查 Git”重试。</p>`:''}
      ${trees.length?`<p class="git-total">${tracked} 个已跟踪改动${tracked&&!git.failed_at&&!git.scanning?`<span data-lines-for="${escape(git.project)}" title="相对 HEAD 的已跟踪文本净变化，含已暂存改动"></span>`:''} · ${untracked} 个未跟踪${stash?' · 暂存栈有 '+stash+' 条':''}</p>`:''}
      ${section('trees','工作树与分支',git.scoped?'按当前项目的模块范围检查，仅对比本机已有的上游记录。':'仅对比本机已有的上游记录，未联网核实推送状态。')}
      ${section('check','未提交改动','包括暂存区、工作区改动与未跟踪的代码文件。')}
      ${section('unassigned','待确认归属','未匹配到事项关联文件，可能属于已有需求或本地资料。')}
      ${section('shared','多项共用','同一个文件只列一次，按各事项保留暂停安排。')}
      ${section('common','共享模块','共享模块的改动暂不归到具体事项。')}
      ${section('paused','已暂停提交','保留改动记录，不催提交。')}
      ${section('matched','与其他分支同版','只核对文件版本，未取消任何改动，也不代表需求已验收。')}
      ${section('other','本地资料与工具文件','未跟踪的工具目录、日志、图片和附件按目录汇总。',extras)}
    </div></details>`;
}

// Reuse the in-flight request as well as the result across WebView re-renders.
const lineCounts=new Map();
async function showLineCounts(details){
  const label=details.querySelector('[data-lines-for]');
  if(!label||label.dataset.requested)return;
  label.dataset.requested='1';
  const project=label.dataset.linesFor;
  const git=data.git_checks.find(g=>g.project===project);
  if(!git?.checked_at)return;
  const version=[data.settings_revision,git.repoKey,git.checked_at,git.signatures?.check].join('/');
  let entry=lineCounts.get(project);
  if(entry?.version!==version){
    entry={version,request:api('/api/git-lines',{project})};
    lineCounts.set(project,entry);
  }
  try{
    const stats=await entry.request;
    if(stats&&label.isConnected)label.textContent=' （+'+stats.added+' / -'+stats.removed+'）';
  }catch{
    if(lineCounts.get(project)===entry)lineCounts.delete(project);
    delete label.dataset.requested;
  }
}
async function gitDirectory(project,open){
  try{
    const result=await api('/api/git-directory',{project,open});
    if(open)return;
    try{await copyText(result.folder);toast('已复制仓库路径。',true);}
    catch{
      openDialog('复制仓库路径',`<p class="hint">请按 ${copyShortcut} 复制。</p><textarea readonly id="git-path" rows="3">${escape(result.folder)}</textarea>`);
      $('#git-path').select();
    }
  }catch(problem){toast(problem.message);}
}
async function refreshGitOnly(project){
  const button=document.querySelector(project?`[data-action="git-refresh"][data-key="${CSS.escape(project)}"]`:'[data-action="git-refresh-all"]');
  button.disabled=true;
  button.textContent='正在检查…';
  try{accept(await api('/api/git-refresh',{project}),true);}
  catch(problem){if(!await load(true)||!data.git_checks?.some(item=>(!project||item.project===project)&&item.scanning))toast(problem.message);}
  finally{if(button.isConnected)render();}
}

function relatesToProject(brief,item){
  if(selectedProject==='all')return true;
  if((item.task_keys||[item.task_key]).some(k=>taskInScope(getTask(k))))return true;
  if(item.project)return inScope(item.project);
  return item.task_keys?.some(key=>inScope(key.split('/')[0]))||
    (item.task_key&&inScope(item.task_key.split('/')[0]))||item.evidence?.some(ref=>inScope(brief.evidence?.[ref.id]?.project));
}
function latestProgress(){
  return data.briefs?.find(brief=>brief.activity_count&&(selectedProject==='all'||brief.progress.some(item=>relatesToProject(brief,item))));
}
function coverageText(batches){
  const list=(batches||[]).filter(row=>inScope(row.project));
  if(!list.length)return '';
  const count=key=>list.reduce((sum,b)=>sum+(b[key]||0),0);
  const skipped=key=>list.reduce((sum,b)=>sum+(b.skips?.[key]||0),0);
  const start=list.map(b=>b.start).filter(Boolean).sort()[0],end=list.map(b=>b.end).filter(Boolean).sort().at(-1);
  const range=start?start.slice(5).replace('-','/')+(end!==start?' – '+end.slice(5).replace('-','/'):'')+' · ':'';
  const details=[['old','较早'],['unchanged','无新增'],['ended','已结束'],['question','旧咨询'],['limit','超过上限']]
    .map(([k,label])=>skipped(k)?label+' '+skipped(k):'').filter(Boolean);
  const missed=count('sent')-count('covered');
  const n=list.reduce((sum,b)=>sum+Object.values(b.skips||{}).reduce((a,v)=>a+v,0),0);
  return `<details class="review-range" data-brief-section="review-range" ${briefExpanded.get('review-range')?'open':''}>
    <summary>${icon('chevron')}${escape(range)}整理 ${count('sent')} 段会话 · 跳过 ${n} 段</summary>
    <p>今日活跃 ${count('today')} 段 · 近期上下文 ${count('sent')-count('today')} 段${missed?' · 模型未归纳 '+missed+' 段':''}</p>
    ${details.length?'<p>跳过原因 · '+details.join('，')+'</p>':''}
    <p>${escape(coverageRange(list))}历史未完事项保存在本机。</p></details>`;
}
function coverageRange(list){
  const modes=new Set(list.map(b=>b.range||'legacy'));
  if(modes.size>1)return '按各次整理时的范围统计。';
  const [mode]=modes;
  if(mode==='smart'||mode==='legacy')return '近 3 天与最近 3 个活跃日，最远回看 '+(mode==='smart'?15:14)+' 天。';
  return mode==='1'?'仅当天。':'近 '+mode+' 天，含当天。';
}
function renderBrief(){
  if(localView())return activityPanel();
  const briefs=data.briefs||[];
  const brief=briefs.find(item=>item.date===selectedBriefDate)||latestProgress()||
    briefs.find(b=>b.gaps.some(item=>relatesToProject(b,item)))||briefs[0];
  if(!brief)return `<section class="brief-empty"><h2>暂无回顾</h2><p>开工或收工时会自动整理，也可以现在手动整理。</p><button class="text-button" data-action="refresh">${icon('refresh')}整理工作记录</button></section>`;
  const modelProjects=data.projects.filter(p=>!p.local_only);
  const inProject=item=>relatesToProject(brief,item);
  const items=(group)=>brief[group].map((item,index)=>({item,index})).filter(({item})=>inProject(item));
  const next=items('next_steps').filter(({item})=>item.current!==false&&getTask(item.task_key)&&!finished(getTask(item.task_key))&&!getTask(item.task_key).paused_actions.includes(item.action_kind));
  const coverage=brief.coverage||{};
  const limited=coverage.included_messages<coverage.total_messages||coverage.truncated_messages;
  const open=(group,defaultOpen=false)=>briefExpanded.get(`${brief.date}:${group}`)??defaultOpen;
  const sameDay=item=>new Date(item.observed_at).toLocaleDateString('sv-SE',{timeZone:data.timezone})===brief.date;
  const progress=items('progress').filter(({item})=>sameDay(item)),gaps=items('gaps');
  const background=items('progress').filter(({item})=>!sameDay(item));
  const dateMenu=picker('brief-date','选择回顾日期',briefs.map(item=>[item.date,
    item.date.slice(5).replace('-','月')+'日'+(item.activity_count?'':' · 暂无新记录')]),brief.date);
  const summary=selectedProject==='all'||modelProjects.length===1?brief.summary:
    (progress[0]?.item.detail||gaps[0]?.item.detail||'这份回顾中没有该项目的进展条目。可在全部事项中核对。');
  const gapRows=gaps.map(({item,index})=>{
    const linked=item.task_keys.map(getTask).filter(Boolean);
    const paused=linked.find(task=>task.pause_label);
    const status=paused?paused.pause_label+'已暂停':[...new Set(linked.map(task=>task.status))].join('、');
    const key=brief.date+':gap-'+index;
    const glyph=paused?'pause':linked.some(task=>task.stage==='pending_handoff')?'handoff':'file';
    return `<details class="gap" data-brief-section="${key}" ${open('gap-'+index)?'open':''}>
      <summary><span class="gap-icon ${paused?'amber':''}">${icon(glyph)}</span>
      <strong>${escape(item.title)}</strong><small>${escape(status)}</small>${icon('chevron')}</summary>
      <div class="gap-info"><p>${escape(item.detail)}</p>
        <button class="text-button" data-action="brief-evidence" data-key="${brief.date}|gaps|${index}">查看依据</button>
        ${linked.map(task=>`<button class="text-button" data-action="feedback" data-key="${escape(task.key)}">${linked.length===1?'更新进展':'更新 · '+escape(task.title)}</button>`).join('')}
      </div></details>`;
  }).join('');
  const entry=({item,index})=>{
    const members=item.task_keys.map(getTask).filter(Boolean);
    const match=members.find(t=>t?.review_ref===brief.date+'|progress|'+index);
    const state=item.closedStage?data.labels.stages[item.closedStage]:match?.continuity?match.status:
      item.delivery||(match?.review_state==='reference'||item.state==='reference'?'仅供参考':'');
    const detail=item.closedStage?'':item.delivery?item.detail.replace(/[，,。；\s]*待(?:本人|用户|自己|我)?(?:验收|确认)[。！!]*$/,''):item.detail;
    return `<article class="brief-item"><h3>${escape(item.localTitle||item.title)}</h3>
      <small>${escape(formatTime(item.observed_at))} · ${sourceText(item.tools)}</small>
      ${state?`<span class="result-label">${escape(state)}</span>`:''}${detail?`<p>${escape(detail)}</p>`:''}
      ${match?.continuity?`<p>${escape(match.continuity)}</p>`:''}
      <div class="brief-controls"><button class="text-button" data-action="brief-evidence" data-key="${brief.date}|progress|${index}">${icon('link')}查看依据</button>
      ${members.map(task=>`<button class="text-button" data-action="feedback" data-key="${escape(task.key)}">${icon('pen')}${state?'调整状态':'更新进展'}</button>`).join('')}</div></article>`;
  };
  return `<section class="brief-card">
    <div class="brief-heading"><strong>${icon('file')}${modelProjects.length===1&&data.projects.length>1?escape(modelProjects[0].name)+' · ':''}${brief.date===data.date?'今日小结':'历史回顾'}</strong>${dateMenu}</div>
    <h2>${progress.length} 条当日进展${gaps.length?'，'+gaps.length+' 项待跟进':''}</h2>
    ${coverageText(coverage.batches)}
    <p class="brief-summary">${escape(summary)}</p>
    <details class="progress" data-brief-section="${brief.date}:progress" ${open('progress')?'open':''}>
      <summary>${icon('file')}${brief.date===data.date?'查看今日进展':'查看当日进展'}${icon('chevron')}</summary>
      ${progress.map(entry).join('')||'<p class="local-note">当天没有新增进展。</p>'}${selectedProject==='all'?`<div class="plan-check">${escape(brief.plan_check.text)}
      ${brief.plan_check.evidence.length?`<button class="text-button" data-action="brief-evidence" data-key="${brief.date}|plan_check|0">查看依据</button>`:''}</div>
      ` :''}
    </details>
    ${background.length?`<details class="progress" data-brief-section="${brief.date}:earlier" ${open('earlier')?'open':''}>
      <summary>此前进展 · ${background.length}${icon('chevron')}</summary>${background.map(entry).join('')}</details>`:''}
    ${brief.stale?'<p class="brief-warning">任务或安排有变化，保留上次回顾供参考。</p>':''}
    ${limited&&!coverage.batches?.length?`<p class="field-hint">本次回顾覆盖 ${coverage.included_messages} / ${coverage.total_messages} 条工作线索，其他线索可在本机记录查看。</p>`:''}
    </section>
    <div class="section-title"><h2>后续安排</h2><button class="text-button" data-action="ledger">全部事项 ${icon('chevron')}</button></div>
    ${gapRows||'<p class="empty">这份回顾没有列出待跟进项。</p>'}
    ${next.length?`<details class="tomorrow" data-brief-section="${brief.date}:next_steps" ${open('next_steps')?'open':''}>
      <summary>${icon('sunrise')}<strong>${brief.date===data.date?'明日第一件事':'接续建议'}</strong><span>${escape(next[0].item.title)}</span>${icon('chevron')}</summary>
      ${next.map(({item,index})=>`<article class="brief-item"><h3>${escape(item.title)}</h3><p>${escape(item.action)}</p><p>${escape(item.why)}</p>
      <button class="text-button" data-action="brief-evidence" data-key="${brief.date}|next_steps|${index}">查看依据</button></article>`).join('')}
    </details>`:''}`;
}
function taskGroups(active) {
  return [...new Set(active.map(task=>projectLabel(task.project)))].map(project=>{
    const items=active.filter(task=>projectLabel(task.project)===project);
    return `<section class="project-group"><div class="group-label"><h2>${escape(project)}</h2><span>${items.length} 项</span></div>${items.map(taskRow).join('')}</section>`;
  }).join('');
}
function renderLedger() {
  const items=arranged();
  const delivered=visibleTasks().filter(t=>t.delivery&&!finished(t));
  const ignored=visibleTasks().filter(t=>t.ignored&&!t.delivery&&!finished(t)&&!onAgenda(t));
  const older=items.filter(t=>t.inactive&&!onAgenda(t)&&!ignored.includes(t));
  const list=items.filter(t=>!older.includes(t)&&!ignored.includes(t));
  const ready=list.filter(onAgenda), waiting=list.filter(task=>task.wait_reason&&!onAgenda(task));
  const records=visibleTasks().filter(t=>t.record_only&&!t.delivery&&!onAgenda(t)&&!finished(t)&&!ignored.includes(t));
  const possible=records.filter(t=>t.continuity_state==='possible');
  const other=records.filter(t=>t.continuity_state!=='possible');
  const implemented=list.filter(task=>task.implemented_only&&!onAgenda(task)&&!task.wait_reason);
  const id='waiting-'+selectedProject;
  const open=briefExpanded.get(id)??!ready.length;
  const done=visibleTasks().filter(finished);
  return `
    ${ready.length?taskGroups(ready):older.length||waiting.length||implemented.length||done.length||records.length||ignored.length||delivered.length?'':'<p class="empty">暂时没有可直接推进的事项。</p>'}
    ${possible.length?`<details class="completed" data-brief-section="possible" ${briefExpanded.get('possible')?'open':''}><summary>${icon('chevron')}可能已处理 · ${possible.length}</summary><p class="field-hint">后来有会话提到相同编号。可在「查看依据」中对照，仍需跟进时可更新进展。</p>${taskGroups(possible)}</details>`:''}
    ${delivered.length?`<details class="completed" data-brief-section="delivered" ${briefExpanded.get('delivered')?'open':''}><summary>${icon('chevron')}对话已收尾 · ${delivered.length}</summary><p class="field-hint">根据会话判断，无需再次确认。仍有工作时可在「更新进展」中改为待处理。</p>${taskGroups(delivered)}</details>`:''}
    ${ignored.length?`<details class="completed" data-brief-section="ignored" ${briefExpanded.get('ignored')?'open':''}><summary>${icon('chevron')}暂不推荐 · ${ignored.length}</summary>${taskGroups(ignored)}</details>`:''}
    ${implemented.length?`<details class="completed" data-brief-section="implemented" ${briefExpanded.get('implemented')?'open':''}><summary>${icon('chevron')}已实现 <span class="count">${implemented.length}</span></summary>${taskGroups(implemented)}</details>`:''}
    ${waiting.length?`<details class="completed" data-brief-section="${escape(id)}" ${open?'open':''}><summary>${icon('chevron')}等待事项 <span class="count">${waiting.length}</span></summary>${taskGroups(waiting)}</details>`:''}
    ${done.length?`<details class="completed" id="ended-items" ${completedOpen?'open':''}><summary>${icon('chevron')}已结束事项 <span class="count">${done.length}</span></summary>${done.map(taskRow).join('')}</details>`:''}
    ${other.length?`<details class="completed" data-brief-section="reviewed" ${(briefExpanded.get('reviewed')??!ready.length)?'open':''}><summary>${icon('chevron')}其他记录 <span class="count">${other.length}</span></summary>${taskGroups(other)}</details>`:''}
    ${older.length?`<details class="completed" data-brief-section="older" ${briefExpanded.get('older')?'open':''}><summary>${icon('chevron')}较早事项 · ${older.length}</summary>${taskGroups(older)}</details>`:''}
    ${data.clues.some(clueInScope)?briefRow('查看本机记录','local','','','file'):''}`;
}
function arranged() {
  const active=visibleTasks().filter(task=>!finished(task)&&(!task.record_only||onAgenda(task)));
  return draft.order.map(key=>active.find(task=>task.key===key)).filter(Boolean);
}
function dial(){return `<svg class="art" aria-hidden="true" viewBox="0 0 120 126" fill="none">
<defs>
<linearGradient id="ring" x1="0" x2=".4" y2="1"><stop stop-color="white"/><stop offset="1" stop-color="var(--accent)" stop-opacity=".47"/></linearGradient>
<linearGradient id="needle" x2=".8" y2=".9"><stop stop-color="var(--accent)" stop-opacity=".38"/><stop offset="1" stop-color="var(--accent)"/></linearGradient>
</defs>
<circle cx="62" cy="65" r="48" stroke="var(--accent)" stroke-opacity=".10" stroke-dasharray="2 4"/>
<g transform="rotate(14 62 64)">
<ellipse cx="64" cy="68" rx="35" ry="37" fill="var(--accent)" opacity=".09"/>
<g fill="url(#needle)"><rect x="58" y="21" width="8" height="14" rx="3"/><rect x="53" y="16" width="18" height="9" rx="4"/><rect x="83" y="32" width="12" height="8" rx="3" transform="rotate(38 89 37)"/></g>
<circle cx="62" cy="65" r="35" fill="url(#ring)" stroke="#fff" stroke-width="1.4"/><circle cx="62" cy="65" r="29" fill="var(--glass)" stroke="var(--accent)" stroke-opacity=".23"/>
<path d="M62 65V42A23 23 0 0 1 82 76Z" fill="var(--accent)" opacity=".16"/>
<g stroke="var(--accent)" stroke-width="1.9" stroke-linecap="round" opacity=".45"><path d="M62 41v3m0 42v3M38 65h3m42 0h3M45 48l2 2M77 80l2 2M45 82l2-2M77 50l2-2"/></g>
<path d="m53 58 9 7 13-14" stroke="url(#needle)" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="62" cy="65" r="3.7" fill="var(--accent)"/>
</g>
<path d="M18 37q.5 7 7 8-6.5.5-7 8-.5-7.5-7-8 6.5-1 7-8Z" fill="#f1b068"/>
<path d="M100 82q.5 8 8 9-7.5.5-8 9-.5-8.5-8-9 7.5-1 8-9Z" fill="var(--accent)" opacity=".47"/>
<circle cx="26" cy="94" r="2.7" fill="var(--accent)" opacity=".28"/>
</svg>`}

function navTo(next=''){
  if(!data)return;
  panel=next;
  inlineEditor=null;
  noteOpen=false;
  if(panel==='brief'){
    selectedBriefDate=null;
    const recent=latestProgress()||data.briefs?.[0];
    if(recent)briefExpanded.set(recent.date+':progress',true);
  }
  render();
  $('#content').scrollTop=0;
}
function onAgenda(task){
  return !task.delivery&&!task.focus_paused&&(!task.ignored&&!task.inactive&&!task.record_only&&!task.implemented_only&&!task.wait_reason||(draft.manual_focus&&task.key===draft.focus));
}
function mainFocus(){
  const tasks=arranged().filter(onAgenda);
  if(mode==='evening'&&!draft.manual_focus&&!draft.manual_order){
    const byKey=new Map(tasks.map(t=>[t.key,t]));
    const next=data.plan.evening_order?.find(key=>byKey.has(key));
    if(next)return byKey.get(next);
  }
  return tasks.find(task=>task.key===draft.focus)||tasks[0];
}
function waitingHome(all){
  const choose=all.some(task=>!task.focus_paused);
  return `<section class="brief-empty"><h2>暂时没有能直接推进的事</h2>
    <p>等条件具备后再安排。你也可以查看每项在等什么。</p>
    <button class="text-button" data-action="waiting">查看等待事项 ${icon('chevron')}</button>
    ${choose?'<button class="text-button" data-action="focus">手动选重点</button>':''}</section>`;
}
function headline(task){
  if(!task)return arranged().length?waitingHome(arranged()):'<p class="empty">当前没有可推进的事项。</p>';
  const morning=mode==='morning';
  const goal=task.key===draft.focus?draft.goal:task.outcome;
  const label=!morning?'下次先做':task.key!==draft.focus?'项目建议':'今日重点';
  const snapshot=task.branch_snapshot;
  const meta=task.local_detail?[formatTime(task.updated_at),snapshot?.changed?'当前分支 '+snapshot.changed+' 个文件改动':'',
    snapshot?.pending?snapshot.pending+' 笔未推送':snapshot?.localOnly?snapshot.localOnly+' 笔仅见于本机':''].filter(Boolean).join(' · '):'';
  return `<section class="focus-card simple-card">
    ${dial()}
    <div class="focus-label">${icon('target')}${label}<small>·　${escape(repoLabel(task))}</small></div>
    <h2>${escape(task.morning_title)}</h2>
    ${sourceLabel(task.source_tools)}
    <p>${escape(goal||task.reason)}</p>
    ${meta?`<small class="focus-snapshot">${escape(meta)}</small>`:''}
    ${pauseLine(task)}
    <div class="focus-tools">
      ${resumeButton(task)}
      ${evidenceButton(task)}
      ${handoffButton(task)}
      ${morning?'<button class="text-button" data-action="focus">调整重点</button>':''}
      ${!draft.manual_focus&&!task.ignored?`<button class="text-button" data-action="ignore" data-key="${escape(task.key)}">暂不推荐</button>`:''}
      <button class="icon-button" title="更新重点进展" aria-label="更新重点进展" data-action="feedback" data-key="${escape(task.key)}">${icon('pen')}</button>
    </div>
  </section>`;
}
function briefRow(label,action,key,project='',glyph='file',tone=''){
  return `<button class="brief-row ${tone}" data-action="${action}" data-key="${escape(key)}">
    <span class="row-ico">${icon(glyph)}</span><span class="task-copy">${escape(label)}</span>
    ${project&&selectedProject==='all'?`<small>${escape(projectLabel(project))}</small>`:''}${icon('chevron')}</button>`;
}
// 只根据本机快照提问。没有联网验证的领先记录不能标记为漏推。
const foldedChecks=new Map();
function happenedToday(at){
  return Number.isFinite(at)&&at<=Date.now()&&currentPeriod(new Date(at)).date===data.date;
}
function gitQuestions(){
  const checks=(data.git_checks||[]).filter(g=>inScope(g.project));
  return gitReminders(checks,foldedChecks,happenedToday).map(question=>{
    const {git,files,branches,slot,key,affected,text,kind,urgent}=question;
    const trees=git.trees||[];
    const details=[],earlier=[];
    const selectedFiles=files&&new Set(files);
    for(const tree of trees){
      if(branches?.has(tree)){
        const {count,today,ids}=branches.get(tree);
        const label=(slot==='local'?' · 未设上游 · ':' · 领先 ')+count+' 笔'+(today===null?' · 日期未核实':` · 今天 ${today} 笔`);
        details.push([gitBranch(tree)+label,gitSync(tree)]);
        for(const id of ids.slice(0,30))details.push([commitLabel(tree,id),formatTime(tree.commitTimes[id])]);
        if(ids.length>30)details.push(['另有 '+(ids.length-30)+' 笔提交','请在仓库中查看完整历史。']);
      }
      if(files)for(const item of tree.entries||[]){
        if(!selectedFiles.has(item))continue;
        const old=!urgent&&earlierChange(item,happenedToday);
        const stamp=Number.isFinite(item.changedAt)?' · '+formatTime(item.changedAt):'';
        (old?earlier:details).push([item.file,gitBranch(tree)+' · '+gitFileState(item)+stamp]);
      }
    }
    const row=briefRow(text,affected||details.length||earlier.length?'peek':'inspect',key,affected?'':git.project,kind==='trees'?'branch':'code',urgent?'urgent':kind==='trees'?'blue':'orange');
    return {...question,details,earlier,row};
  });
}
async function restoreGitChecks(){
  const folded=gitQuestions().filter(q=>q.folded);
  if(await saveUi({foldedChecks:Object.fromEntries(folded.map(q=>[q.foldKey,null]))}))render();
}
function peekCheck(key){
  const item=gitQuestions().find(value=>value.key===key);
  if(!item){toast('Git 状态已变化，请查看最新提醒。');return;}
  if(item.affected){
    openDialog('Git 检查未完成',`<p class="brief-warning">${escape(item.text)}</p>
      <p class="dialog-subtitle">以下项目没有最新的 Git 状态，仍可回顾会话。</p>
      ${item.affected.map(name=>`<article class="evidence-item">${escape(name)}</article>`).join('')}
      <div class="dialog-actions"><button class="primary" id="open-git">Git 详情</button></div>`);
    $('#open-git').onclick=()=>{$('#dialog').close();navTo('git');};
    return;
  }
  const note=item.kind==='trees'?'仅对比本机已有的远端记录，未联网确认推送状态。':
    item.urgent?'以下文件有合并冲突。':'以下文件仍有本地改动，请按交付安排决定是否提交。';
  const list=rows=>rows.map(([file,state])=>`<article class="evidence-item"><strong>${escape(file)}</strong><p>${escape(state)}</p></article>`).join('');
  openDialog(item.text,`<p class="dialog-subtitle">${escape(item.project)} · 本机 ${escape(formatTime(item.at))}</p>
    <p class="check-note">${note}</p>
    ${list(item.details)}
    ${item.earlier.length&&item.details.length?`<details class="check-older"><summary>更早遗留 · ${item.earlier.length} 个文件</summary>${list(item.earlier)}</details>`:list(item.earlier)}
    <div class="dialog-actions">${item.urgent?'':'<button class="secondary" id="fold-check">本次收起</button>'}<button class="primary" id="open-git">Git 详情</button></div>`);
  $('#open-git').onclick=()=>{$('#dialog').close();action('inspect',key);};
  if(!item.urgent)$('#fold-check').onclick=async event=>{
    const button=event.currentTarget;
    button.disabled=true;
    const saved=await saveUi({foldedChecks:{[item.foldKey]:item.signature}});
    if(!saved){button.disabled=false;return;}
    if(button.isConnected)$('#dialog').close();
    render();toast('已收起，有新改动时再提醒。',true);
  };
}
function closingTasks(){
  return closingGaps(data.briefs||[],relatesToProject).map(({brief,gap,index})=>{
    const label=gap.closing==='conflict'?'记录有冲突':'确认约定进展';
    return briefRow(label+' · '+gap.title,'brief-evidence',brief.date+'|gaps|'+index,gap.project,'info','orange');
  });
}
function checkRows(){
  const git=gitQuestions();
  const visible=git.filter(q=>!q.folded&&!q.older);
  const earlier=git.filter(q=>!q.folded&&q.older);
  const urgent=visible.filter(q=>q.urgent);
  const first=[],other=[],seen=new Set(urgent.map(q=>q.project));
  for(const q of visible){
    if(q.urgent)continue;
    (seen.has(q.project)?other:first).push(q);
    seen.add(q.project);
  }
  const visibleRows=[...urgent.map(q=>q.row),...first.map(q=>q.row),...closingTasks(),...other.map(q=>q.row)];
  const limit=4;
  const restore=git.some(q=>q.folded)?'<button class="text-button" data-action="restore">恢复提醒</button>':'';
  const more=visibleRows.length>limit&&panel!=='checks'?`<button class="text-button more-checks" data-action="checks">还有 ${visibleRows.length-limit} 项 · 查看全部</button>`:'';
  const scanning=data.git_checks?.some(g=>inScope(g.project)&&(g.scanning||(!g.checked_at&&!g.failed_at&&!g.unavailable)));
  const empty=scanning?'正在检查今天的改动…':restore?'提醒已收起，有新改动时再提示。':'目前没有需要你处理的收工提醒。';
  const count=visibleRows.length?' · '+visibleRows.length+' 项':'';
  return `<div class="section-title check-title"><h2>收工前看一眼${count}</h2>${restore}${more}</div>`+
    visibleRows.slice(0,panel==='checks'?undefined:limit).join('')+
    (earlier.length?`<details class="completed git-earlier" data-brief-section="earlier-changes" ${briefExpanded.get('earlier-changes')?'open':''}>
      <summary>${icon('chevron')}更早遗留 · ${earlier.length} 个仓库 · ${earlier.reduce((n,q)=>n+q.earlier.length,0)} 个文件</summary>
      ${earlier.map(q=>q.row).join('')}</details>`:'')+
    (scanning||!visibleRows.length&&!earlier.length?`<p class="local-note">${empty}</p>`:'');
}
function eveningHome(){
  const focus=mainFocus();
  const lead=focus?`<details class="next-focus" data-brief-section="next-focus" ${briefExpanded.get('next-focus')?'open':''}>
      <summary>${icon('target')}<b>下次先做</b><span>${escape(focus.morning_title)}</span>${icon('chevron')}</summary>
      <p>${escape(repoLabel(focus))} · ${escape(focus.key===draft.focus?draft.goal:focus.outcome)}</p>
      <div class="task-actions">${resumeButton(focus)}${evidenceButton(focus)}${handoffButton(focus)}
      <button class="text-button" data-action="feedback" data-key="${escape(focus.key)}">更新进展</button>
      ${!draft.manual_focus&&!focus.ignored?`<button class="text-button" data-action="ignore" data-key="${escape(focus.key)}">暂不推荐</button>`:''}</div></details>`:'';
  const report='<button class="text-button report-link" data-action="report">'+icon('file')+'今日汇报</button>';
  const checks='<section class="closing-checks">'+checkRows()+'</section>';
  if(localView()){
    const today=visibleTasks().filter(t=>t.stage!=='cancelled'&&happenedToday(Date.parse(t.updated_at))&&(!t.record_only||t.delivery||finished(t)))
      .sort((a,b)=>Date.parse(b.updated_at)-Date.parse(a.updated_at));
    const updates=today.slice(0,3).map(t=>briefRow((finished(t)?t.status+' · ':t.delivery?t.delivery+' · ':'')+t.title,
      'evidence',t.key,t.project,'file','compact')).join('');
    return checks+`<div class="section-title"><h2>今日进展</h2>${report}<button class="text-button" data-action="ledger">全部事项 ${icon('chevron')}</button></div>
      ${updates||'<p class="local-note">今天还没有新的会话进展。</p>'}`+lead;
  }
  const current=data.briefs?.find(b=>b.date===data.date);
  const progress=[],chores=[];
  current?.progress.forEach((step,i)=>{
    if(!step.current&&step.closedStage!=='completed')return;
    const links=step.task_keys.map(getTask).filter(Boolean);
    if(step.kind==='question'||links.some(t=>t.key===focus?.key||t.wait_reason||t.focus_paused||t.ignored))return;
    const project=step.project||links[0]?.project||step.evidence?.map(ref=>current.evidence?.[ref.id]?.project).find(Boolean)||'';
    if(!relatesToProject(current,step)||!happenedToday(step.observed_at))return;
    const state=step.closedStage==='completed'?'已验收':step.delivery;
    (step.kind==='chore'?chores:progress).push(briefRow((state?state+' · ':'')+(step.localTitle||step.title),'brief-evidence',current.date+'|progress|'+i,project,'file','compact'));
  });
  const updates=progress.concat(chores).slice(0,2);
  return checks+`
    <div class="section-title"><h2>今日进展</h2>${report}<button class="text-button" data-action="brief">全部进展 ${icon('chevron')}</button></div>
    ${coverageText(current?.coverage?.batches)}
    ${updates.join('')||'<p class="local-note">暂无其他今日进展。</p>'}`+lead;
}
function setupProjects(){
  return openSetup({api,openDialog,escape,icon,picker,formatTime,directoryLabel,apply:async body=>{
    await uiWrites;
    const next=await api('/api/setup',body);
    panel='';expanded.clear();inlineEditor=null;
    accept(next,true);
    toast(next.projects.length?'项目设置已保存，正在本机整理。':'已停止采集。',true);
  }}).catch(e=>toast(e.message));
}
function activityPanel(limit=0,shown=[],report=''){
  const seen=new Set(shown.map(t=>t.key));
  const all=[];
  for(const clue of data.clues){
    if(!clueInScope(clue))continue;
    const keys=clue.keys.filter(key=>!seen.has(key)&&(inScope(clue.project)||taskInScope(getTask(key))));
    if(clue.keys.length&&!keys.length)continue;
    if(limit)for(const key of keys)seen.add(key);
    all.push({...clue,keys});
  }
  if(!all.length&&shown.length)return '';
  const eligible=limit&&mode==='morning'?all.filter(c=>!c.keys.length||c.keys.some(k=>{
    const t=getTask(k);return t&&!finished(t)&&!t.delivery&&!t.ignored&&t.review_state!=='reference';
  })):all;
  if(!eligible.length&&all.length)return shown.length?'':`<section class="brief-empty"><h2>暂无需要跟进的事项</h2><p>已答复和已交付的内容可在全部事项查看。</p><button class="text-button" data-action="ledger">全部事项 ${icon('chevron')}</button></section>`;
  const rows=limit?eligible.filter(c=>!c.keys.length||c.keys.some(k=>!getTask(k)?.inactive)).slice(0,limit):eligible;
  if(!rows.length&&limit&&all.length)return report+briefRow('查看较早的工作线索','local','','','file');
  const covered=new Set(rows.flatMap(c=>c.keys));
  const other=limit?[]:visibleTasks().filter(t=>t.record_only&&!seen.has(t.key)&&!covered.has(t.key));
  if(!rows.length)return other.length?taskGroups(other):`<p class="empty">${data.collecting?'正在读取本机记录…':'暂无会话线索。可查看 Git 详情或检查记录来源。'}</p>`;
  const snapshots=new Set();
  return `<div class="section-title"><h2>最近的工作线索</h2>${report}${all.some(c=>inScope(c.project))?'<button class="text-button" data-action="copy">复制脱敏 Prompt</button>':''}</div>
    ${rows.map(c=>{
      const task=c.keys.length===1?getTask(c.keys[0]):null;
      const subject=limit&&task?.review_ref?task.title:c.topic||c.question;
      const title=subject.replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/g,' ').replace(/\s+/g,' ').trim()||'查看本次提问';
      const headline=title.length>90?title.slice(0,90)+'…':title;
      const repos=reposFor(c.project,c.keys.map(getTask));
      const snapshot=c.git&&c.project+'/'+c.git.branch;
      const showGit=snapshot&&!snapshots.has(snapshot);
      if(snapshot)snapshots.add(snapshot);
      const id='activity-'+c.project+'-'+c.start+'-'+c.keys.join(',');
      return `<article class="activity" data-record-project="${escape(projectLabel(c.project))}"><div class="activity-meta"><b>${escape(repos)}</b>${c.branch?`<span>${icon('branch')} ${escape(c.branch)}</span>`:''}
        ${c.subdir?`<span>↳ ${escape(c.subdir)}</span>`:''}
        <small>${escape(formatTime(c.start))}${c.end>c.start?' – '+escape(formatTime(c.start).slice(0,-5)===formatTime(c.end).slice(0,-5)?formatTime(c.end).slice(-5):formatTime(c.end)):''} · ${c.sessions} 段会话</small></div>
        <div class="clue-tools">${sourceLabel(c.tools)}${task&&(task.delivery||finished(task))?`<span class="result-label">${escape(task.status)}</span>`:''}${limit&&mode==='morning'&&task?resumeButton(task):''}</div>
        <details data-brief-section="${escape(id)}" ${briefExpanded.get(id)?'open':''}><summary>${escape(headline)} ${icon('chevron')}</summary>
        ${c.topic!==headline?`<p>${escape(c.topic)}</p>`:''}
        ${c.question!==c.topic?`<p>最近提问 · ${escape(c.question)}</p>`:''}
        <small>最初诉求 · ${escape(tools[c.origin.tool]||c.origin.tool)} · ${escape(formatTime(c.origin.at))}${c.origin.line?' · 第 '+Number(c.origin.line)+' 行':''}</small>
        ${c.keys.map(key=>`${linkNote(getTask(key))}<div class="clue-links">
          ${c.keys.length>1?`<small>${escape(getTask(key)?.title)}</small>`:''}
          ${getTask(key)?evidenceButton(getTask(key)):''}
          ${handoffButton(getTask(key))}
          <button class="text-button" data-action="feedback" data-key="${escape(key)}">更新进展</button></div>`).join('')}
        </details>
        ${limit&&c.question&&c.question!==c.topic&&c.question!==headline?`<p class="last-request">最近提问 · ${escape(c.question.slice(0,140))}</p>`:''}
        ${limit&&task?.review_ref?`<small>${escape(task.wait_reason||task.status)} · ${escape(task.summary.slice(0,100))}</small>`:''}
        ${showGit?`<div class="git-snapshot">${repos===projectLabel(c.project)?'当前分支':escape(projectLabel(c.project))+' 当前分支'} · <b>${c.git.changed}</b> 个文件变更${clueGitStatus(c.git)}</div>`:''}</article>`;
    }).join('')}
    ${limit&&all.length>limit?`<button class="text-button" data-action="local">查看全部线索 ${icon('chevron')}</button>`:''}
    ${other.length?`<details class="local-rows"><summary>其他本机记录</summary>${taskGroups(other)}</details>`:''}`;
}
function clueGitStatus(git){
  if(git.localOnly)return ' · 未设上游 · <b>'+git.localOnly+'</b> 笔仅见于本机';
  if(git.localOnly===0)return ' · 未设上游，远端记录已包含';
  if(git.pending===null)return ' · 未设上游或无法比较';
  return ' · <b>'+git.pending+'</b> 个提交未推送';
}
async function showHandoff(key){
  try{
    const {text}=await api('/api/handoff',{key});
    openDialog('接续上下文',`<p class="hint">可直接修改这份脱敏摘要。新增内容请自行核对，修改仅用于本次复制。</p>
      <textarea id="handoff-text" aria-label="脱敏接续上下文" rows="12">${escape(text)}</textarea>
      <div class="dialog-actions"><button class="primary" id="copy-handoff">复制上下文</button></div>`);
    $('#copy-handoff').onclick=async()=>{
      if(!$('#handoff-text').value.trim())return $('#handoff-text').focus();
      try{await copyText($('#handoff-text').value);$('#dialog').close();toast('已复制，可粘贴到新会话。',true);}
      catch{$('#handoff-text').select();$('#copy-handoff').textContent='请按 '+copyShortcut+' 复制';}
    };
  }catch(e){toast(e.message);}
}
async function showReport(){
  try{
    const {report}=await api('/api/report',{project:selectedProject});
    openDialog('今日工作汇报',`<p class="hint">已在本机生成脱敏草稿。新增内容请自行核对，修改仅用于本次复制。</p>
      <textarea id="work-report" aria-label="脱敏汇报预览" rows="12">${escape(report)}</textarea>
      <div class="dialog-actions"><button class="primary" id="copy-report">复制 Markdown</button></div>`);
    $('#copy-report').onclick=async()=>{
      if(!$('#work-report').value.trim())return $('#work-report').focus();
      try{await copyText($('#work-report').value);$('#dialog').close();toast('已复制今日工作汇报。',true);}
      catch{$('#work-report').select();$('#copy-report').textContent='请按 '+copyShortcut+' 复制';}
    };
  }catch(e){toast(e.message);}
}
async function ignoreTask(key,undoVersion){
  const task=getTask(key);
  if(undoVersion!==undefined&&(!task?.ignored||task.record_revision!==undoVersion))
    return toast('事项已有更新，请在全部事项中核对。');
  if(!task)return;
  try{
    const result=await api('/api/feedback',{key,revision:task.record_revision,ignore:!task.ignored});
    if(!task.ignored&&draft.focus===key)draft.manual_focus=false;
    accept(result,true);
    const ignored=result.tasks.find(t=>t.key===key&&t.ignored);
    if(!task.ignored&&ignored)toast('已暂不推荐，有新活动时再提示。',true,()=>ignoreTask(key,ignored.record_revision));
    else toast(task.ignored?'已恢复推荐。':'事项已有新活动。',true);
  }catch(e){toast(e.message);}
}
async function copyPrompt(){
  try{
    const {prompt}=await api('/api/prompt',{project:selectedProject});
    try{
      await copyText(prompt);
      toast('已复制脱敏 Prompt，发送前请核对内容。',true);
    }catch{
      openDialog('复制本地整理 Prompt',`<p class="hint">未能直接写入剪贴板，请核对后按 ${copyShortcut} 复制。</p><textarea readonly id="prompt-text" rows="10">${escape(prompt)}</textarea>`);
      $('#prompt-text').select();
    }
  }catch(e){toast(e.message);}
}
function pageContent(){
  if(data.settings_issue)return `<section class="brief-card"><h2>需要恢复项目设置</h2><p>${escape(data.settings_issue)}</p></section>`;
  if(!data.projects.length&&!panel){
    return `<section class="welcome">
      <p>选好工作目录，Daysill 会把散落的对话和 Git 变更整理成线索。</p>
      <div class="welcome-line"><span class="row-ico">${icon('sunrise')}</span><div><b>开工接着做</b><small>看上次的提问，找回工作进度</small></div></div>
      <div class="welcome-line"><span class="row-ico">${icon('moon')}</span><div><b>收工前查漏</b><small>一起看待核对事项和未推送的提交</small></div></div>
      <button id="begin-setup" class="primary" data-action="setup">选择项目与来源 ${icon('chevron')}</button>
      <small>仅在本机处理 · 不调用 AI</small></section>`;
  }
  if(!panel){
    if(mode==='evening')return eveningHome();
    const focus=mainFocus();
    if(focus){
      const following=arranged().filter(t=>t.key!==focus.key&&onAgenda(t)).slice(0,2);
      return morningPanel(focus,following);
    }
    if(arranged().some(task=>task.wait_reason))return waitingHome(arranged());
    if(data.clues.some(clueInScope)){
      if(!localView())return activityPanel(3);
      return `<section class="brief-empty"><h2>暂无需要继续的工作</h2><p>已收尾的对话和其他记录仍在「全部事项」里。</p>
        <button class="text-button" data-action="ledger">查看全部事项 ${icon('chevron')}</button></section>`;
    }
    return `<section class="brief-empty"><h2>${data.collecting?'正在读取本机记录…':'暂时没有新的会话线索'}</h2>
      <p>可以查看 Git 详情，或检查项目和来源设置。</p><button class="text-button" data-action="setup">项目与来源 ${icon('chevron')}</button></section>`;
  }
  const back=`<button class="text-button back-brief" data-action="home">${icon('chevron')}返回${mode==='morning'?'开工':'收工'}</button>`;
  if(panel==='ledger')return back+renderLedger();
  if(panel==='git')return `<div class="git-toolbar">${back}<button type="button" class="text-button" data-action="git-refresh-all" ${data.git_checks.some(g=>g.scanning)?'disabled':''}>${icon('refresh')}全部刷新 Git</button></div>`+gitCheck();
  if(panel==='checks')return back+checkRows();
  if(panel==='brief')return back+renderBrief();
  if(panel==='local')return back+activityPanel();
  const local=localView();
  return back+briefRow('项目与来源','setup','','','settings')+
    briefRow(data.review_enabled?'AI 整理 · 已启用':'AI 整理 · 仅本地','ai','','','sunrise')+
    (local?'':briefRow('立即整理有变化的项目','refresh','','','refresh'))+
    briefRow(local?'本机记录':'完整回顾与历史进展',local?'local':'brief','','','file')+
    (data.clues.some(c=>inScope(c.project))?briefRow('复制脱敏 Prompt','copy','','','link'):'')+
    (bridge?briefRow('桌面菜单 · 快捷键、自启与退出','desktop','','','more'):'')+
    (!local&&data.clues.some(clueInScope)?briefRow('本机记录','local','','','list'):'')+
    (visibleTasks().some(task=>!finished(task)&&!task.delivery&&!task.focus_paused)?briefRow('调整今日重点','focus','','','target'):'')+
    (arranged().filter(onAgenda).length>2?briefRow('调整推进顺序','order','','','settings'):'')+
    briefRow('为什么这样安排','why','','','info')+
    '<p class="local-note">切换项目只影响显示。手动整理仅处理已授权且有新活动的项目。</p>';
}

function morningPanel(focus,following){
  const visible=following.map((task,index)=>{
    const open=inlineEditor?.key===task.key;
    return `<article class="follow ${open?'editing':''}" data-row="${escape(task.key)}">
      <div class="next-row" draggable="${!inlineEditor&&following.length>1}" data-key="${escape(task.key)}">
        <span class="drag-handle rank" title="拖动调整顺序">0${index+2}</span>
        <button type="button" class="row-trigger" data-action="inline" data-key="${escape(task.key)}" aria-expanded="${open}">
          <span class="task-copy"><span class="task-title">${escape(task.morning_title)}</span>
          ${sourceLabel(task.source_tools)}
          ${pauseLine(task)||`<span class="task-description">${escape(task.suggested_from?task.outcome:task.reason)}</span>`}</span>${selectedProject==='all'?chip(task):''}
          ${icon(open?'up':'chevron')}
        </button>
      </div>${open?'<div id="inline-slot"></div>':''}</article>`;
  }).join('');
  const sort=following.length>1?`<button class="text-button" data-action="order">调整顺序 ${icon('chevron')}</button>`:'';
  return headline(focus)+(visible?`<div class="section-title"><h2>接着做</h2>${sort}</div>${visible}`:'');
}
let inlineEditor=null;
const edits=new Map();
function swapTasks(first,second){
  const a=draft.order.indexOf(first),b=draft.order.indexOf(second);
  if(a<0||b<0||a===b||first===draft.focus||second===draft.focus)return false;
  // 只交换两个可见任务的位置，保留重点、暂停项及其他项目的位置。
  [draft.order[a],draft.order[b]]=[draft.order[b],draft.order[a]];
  draft.manual_order=true;
  setDirty();
  return true;
}
function clearDrag(){
  dragging=null;
  document.querySelectorAll('.dragging,.drop-above,.drop-below').forEach(node=>node.classList.remove('dragging','drop-above','drop-below'));
}
function bindDrag(row){
  row.ondragstart=event=>{
    dragging=row.dataset.key;
    event.dataTransfer.effectAllowed='move';
    event.dataTransfer.setData('text/plain',dragging);
    row.classList.add('dragging');
  };
  row.ondragover=event=>{
    if(!dragging||row.dataset.key===dragging)return;
    event.preventDefault();
    event.dataTransfer.dropEffect='move';
    row.classList.add(draft.order.indexOf(dragging)<draft.order.indexOf(row.dataset.key)?'drop-below':'drop-above');
  };
  row.ondragleave=event=>{
    if(!row.contains(event.relatedTarget))row.classList.remove('drop-above','drop-below');
  };
  row.ondragend=clearDrag;
  row.ondrop=event=>{
    event.preventDefault();
    const source=dragging;
    clearDrag();
    if(!source||!swapTasks(source,row.dataset.key))return;
    render();
    void savePlan(true);
  };
}
function animateRows(change){
  if(matchMedia('(prefers-reduced-motion: reduce)').matches){change();return;}
  const rows=()=>document.querySelectorAll('#content .follow,#content .task,#content .focus-card');
  const key=node=>node.dataset.row||node.dataset.task||'focus';
  const heights=new Map(Array.from(rows(),node=>[key(node),node.getBoundingClientRect().height]));
  change();
  for(const node of rows()){
    const before=heights.get(key(node)),after=node.getBoundingClientRect().height;
    if(!before||!after||Math.abs(after-before)<1)continue;
    node.animate([{height:before+'px',overflow:'hidden'},{height:after+'px',overflow:'hidden'}],
      {duration:190,easing:'cubic-bezier(.22,.75,.32,1)'});
  }
}
function render() {
  if(dragging)clearDrag();
  if(menu&&!menu.button.closest('dialog'))dismissMenu();
  const activeInput=$('#inline-slot')?.contains(document.activeElement)?document.activeElement:null;
  const scrollTop=$('#content').scrollTop;
  document.body.dataset.mode=mode;
  if(bridge&&!mac&&mode!==frameMode){
    frameMode=mode;
    bridge.postMessage('sky-'+mode);
  }
  $('#morning').setAttribute('aria-pressed',String(mode==='morning'));
  $('#evening').setAttribute('aria-pressed',String(mode==='evening'));
  $('#validation').hidden=!data.validation_mode;
  const names=[...new Set(data.projects.map(p=>projectLabel(p.name)))];
  $('#project-slot').innerHTML=names.length?picker('project','筛选项目',[['all','全部项目'],...names.map(name=>[name,name])],selectedProject):`<strong class="brand">${icon('sunrise')} Daysill · 晓暮</strong>`;
  if($('#project'))$('#project').onchange=event=>{
    selectedProject=event.target.previousElementSibling.value;
    saveUi({selectedProject});
    inlineEditor=null;
    render();
    $('#content').scrollTop=0;
  };
  const local=new Date(data.date+'T12:00:00');
  const weekday=new Intl.DateTimeFormat('zh-CN',{timeZone:data.timezone,weekday:'short'}).format(local);
  $('#date').textContent=`${Number(data.date.slice(5,7))}月${Number(data.date.slice(8,10))}日   ${weekday}`;
  $('#heading').textContent=data.settings_issue?'采集已暂停':!names.length?'从最近的项目开始':({ledger:'全部事项',git:'Git 详情',brief:'完整回顾',local:'本机记录',checks:'收工前看一眼',more:'更多选项'})[panel]||(mode==='evening'?'收工回顾':'今天先做什么');
  $('.save-control').hidden=!dirty&&!saving;
  $('#content').innerHTML=pageContent();
  $('#quick').hidden=!names.length;
  $('#window').classList.toggle('welcome-only',!names.length);
  $('.mode-switch').hidden=!names.length;
  $('#quick').querySelectorAll('[data-page]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.page===panel)));
  $('footer').hidden=!names.length;
  if($('#inline-slot')){
    $('#inline-slot').append(inlineEditor.form);
    activeInput?.focus({preventScroll:true});
  }else inlineEditor=null;
  $('#content').scrollTop=scrollTop;
  $('#note-area').hidden=!noteOpen;
  $('#note-title').textContent=noteOpen?'收起补充':draft.note?'查看补充':'补充进展';
  if($('#note').value!==draft.note)$('#note').value=draft.note;
  $('#save').disabled=!dirty||saving;
  $('#save-hint').textContent=saving?'正在保存':dirty?draftStatus():draft.saved_at?'已保存':'按需调整';
  const oldDrafts=Object.keys(drafts).filter(date=>date!==data.date);
  $('#draft-recovery').hidden=!oldDrafts.length;
  $('#draft-recovery').textContent=`找回草稿 · ${oldDrafts.length}`;
  const selectedProjects=data.projects.filter(p=>inScope(p.name));
  const visibleSources=data.sources.filter(source=>inScope(source.project));
  const localOnly=selectedProjects.every(p=>p.local_only);
  const enabled=new Set(selectedProjects.flatMap(p=>p.enabled_tools||[]));
  $('#source-label').textContent=enabled.size?'来源 '+enabled.size:'仅 Git';
  const broken=visibleSources.some(source=>!['available','no_public_messages_in_range'].includes(source.status))||selectedProjects.some(project=>project.diagnostics.length);
  const initial=selectedProjects.filter(p=>p.initializing).length;
  $('.source-dot').classList.toggle('warning',broken);
  $('#sources').title=broken?'部分来源不可用，点击检查':'查看记录来源';
  const updated=selectedProjects.map(project=>project.last_scan_at).filter(Boolean).sort().at(-1);
  const briefAt=$('#brief-date')?data.briefs?.find(item=>item.date===$('#brief-date').previousElementSibling.value)?.generated_at:data.last_brief_at;
  const cliIssue=!localOnly&&data.cli_issue;
  $('#updated').textContent=cliIssue?'核对 CLI':selectedProjects.some(p=>p.needs_preview)?'AI · 确认范围':localOnly?'仅本地 · AI 设置':'AI 整理';
  $('#updated').title=localOnly?'设置 AI 整理':(briefAt?'上次回顾 '+formatTime(briefAt):'还没有 AI 回顾')+' · 点击设置';
  $('#refresh').hidden=localOnly||!!cliIssue;
  $('#refresh').lastChild.textContent=selectedProject==='all'?'立即整理':'整理本项目';
  $('#refresh').title=selectedProject==='all'?'立即整理已授权且有新活动的项目':'仅整理当前项目 · '+selectedProject;
  const running=data.review_job?.status==='running';
  const reviewFailed=data.review_enabled&&['failed','interrupted','cancelled'].includes(data.review_job?.status);
  $('#refresh').disabled=running||refreshing;
  $('#refresh').classList.toggle('spinning',running||refreshing);
  $('#cancel-review').hidden=!running;
  const failedMessage=reviewFailed?data.review_job.message:'';
  const cliNotice=cliIssue&&!failedMessage.includes(cliIssue)?cliIssue+'原回顾仍可查看。':'';
  $('#notice').hidden=!initial&&!cliIssue&&!broken&&!data.plan.adjusted_focus&&!running&&!reviewFailed&&!connectionError&&!refreshing&&!data.scan_error;
  $('#notice').dataset.tone=connectionError||cliIssue||reviewFailed||broken||data.scan_error?'warning':'info';
  $('#notice-text').textContent=connectionError||data.scan_error||(refreshing?'正在读取最新工作记录…':running?data.review_job.message+'…':cliNotice||failedMessage||(broken?'部分来源暂时不可读，已有状态仍保留。':initial?'正在首次读取本机记录，还剩 '+initial+' 个项目…':data.plan.adjusted_focus?'原重点已结束或暂停，当前展示可推进的事项。':''));
  const stamp=updated&&formatTime(updated);
  $('#connection-label').textContent=connectionError?'连接中断':(stamp?'采集 '+(happenedToday(Date.parse(updated))?stamp.slice(-5):stamp):'等待采集')+(!running&&selectedProjects.some(p=>p.pending)?' · 待整理':'');
  $('#connection-label').title=stamp?'上次采集 '+stamp:'等待采集';
  $('#content').querySelectorAll('[data-action]').forEach(button=>button.onclick=()=>action(button.dataset.action,button.dataset.key));
  const completed=$('#ended-items');
  if(completed)completed.addEventListener('toggle',()=>{if(completed.isConnected)completedOpen=completed.open;});
  if($('#brief-date'))$('#brief-date').onchange=event=>{selectedBriefDate=event.target.previousElementSibling.value;render();$('#content').scrollTop=0;};
  document.querySelectorAll('[data-brief-section]').forEach(section=>section.addEventListener('toggle',()=>{
    if(!section.isConnected)return;
    const id=section.dataset.briefSection;
    if(section.open&&!briefExpanded.get(id)&&section.matches('.next-focus,.activity details'))
      section.scrollIntoView({block:'nearest'});
    briefExpanded.set(id,section.open);
  }));
  for(const details of document.querySelectorAll('details.git-check')){
    const show=()=>{if(details.open&&details.isConnected)void showLineCounts(details);};
    details.addEventListener('toggle',show);
    show();
  }
  document.querySelectorAll('.next-row[draggable="true"]').forEach(bindDrag);
}
function openDialog(title,html) { dismissMenu();dialogGeneration++;$('#dialog-title').textContent=title;$('#dialog-body').innerHTML=html;if(!$('#dialog').open)$('#dialog').showModal(); }
function action(name,key) {
  if(name==='setup')return setupProjects();
  if(name==='ai')return openAi({api,openDialog,escape,accept,toast,picker,formatTime,directoryLabel,collecting:()=>data.collecting});
  if(name==='copy')return copyPrompt();
  if(name==='report')return showReport();
  if(name==='handoff')return showHandoff(key);
  if(name==='resume')return resumeTask(key);
  if(name==='ignore')return ignoreTask(key);
  if(name==='expand'){
    if(inlineEditor?.key===key)inlineEditor=null;
    expanded.has(key)?expanded.delete(key):expanded.add(key);
    animateRows(render);
    const row=document.querySelector(`[data-task="${CSS.escape(key)}"]`);
    row?.querySelector('.task-main')?.focus({preventScroll:true});
    if(expanded.has(key))row?.querySelector('.task-actions')?.scrollIntoView({block:'nearest'});
  }
  if(name==='feedback')editFeedback(key);
  if(name==='evidence')showEvidence(key);
  if(name==='focus')editFocus();
  if(name==='order')editOrder();
  if(name==='why')showWhy();
  if(name==='home')return navTo();
  if(name==='waiting'){
    briefExpanded.set('waiting-'+selectedProject,true);
    return navTo('ledger');
  }
  if(name==='desktop'){bridge?.postMessage('review-menu');return;}
  if(name==='peek')return peekCheck(key);
  if(name==='restore')return restoreGitChecks();
  if(['ledger','checks','brief','local'].includes(name))return navTo(name);
  if(name==='inspect'){
    const [project,part]=JSON.parse(key);
    const prefix='git-'+project;
    briefExpanded.set(prefix,true);
    briefExpanded.set(prefix+'-'+part,true);
    navTo('git');
    const find=key=>document.querySelector('[data-brief-section="'+CSS.escape(key)+'"]');
    (find(prefix+'-'+part)||find(prefix))?.scrollIntoView({block:'start'});
  }
  if(name==='inline'||name==='edit-row'){
    inlineEditor=inlineEditor?.key===key?null:{key,form:feedbackForm(key,true)};
    animateRows(render);
    const row=document.querySelector(`[data-row="${CSS.escape(key)}"],[data-task="${CSS.escape(key)}"]`);
    row?.querySelector('.row-trigger,.task-main').focus({preventScroll:true});
    revealEditor(row);
  }
  if(name==='refresh')refreshRecords();
  if(name==='git-refresh')void refreshGitOnly(key);
  if(name==='git-refresh-all')void refreshGitOnly();
  if(name==='git-open'||name==='git-copy')void gitDirectory(key,name==='git-open');
  if(name==='brief-evidence')showBriefEvidence(key);
}
function revealEditor(row){
  if(!row||!inlineEditor)return;
  const reveal=()=>{if(row.isConnected&&!menu)row.scrollIntoView({block:'nearest'});};
  const motion=row.getAnimations()[0];
  if(motion)motion.onfinish=reveal;
  else reveal();
}
function resumeButton(task){
  const supported=(task?.resume_tools||task?.source_tools)?.filter(t=>data.labels.resumeTools.includes(t));
  if(!supported?.length)return '';
  return `<button class="text-button resume-primary" title="复制${terminal}续聊命令，含工作目录和会话 ID" data-action="resume" data-key="${escape(task.key)}">复制续聊${supported.length>1?icon('chevron'):''}</button>`;
}
function resumeOptions(records){
  return new Map(records.filter(r=>r.resume).map(r=>[r.shellCommand||r.powershell||r.resume,r]));
}
async function resumeTask(key){
  const task=getTask(key);
  if(!task)return;
  const generation=dialogGeneration;
  try{
    const [date,group,index]=task.review_ref?.split('|')||[];
    const result=await api(date?'/api/brief-evidence?'+new URLSearchParams({date,group,index,key}):
      '/api/evidence?'+new URLSearchParams({key}));
    if(generation!==dialogGeneration||dialog.open||!document.querySelector(`[data-action="resume"][data-key="${CSS.escape(key)}"]`))return;
    const choices=resumeOptions(result.records);
    if(!choices.size)return toast('没有可用的续聊命令，可用接续上下文继续。');
    const [cmd,record]=choices.entries().next().value;
    if(choices.size===1&&(record.shellCommand||record.powershell)){
      try{
        await copyText(cmd);
        toast('已复制 '+tools[record.tool]+' 续聊命令，粘贴到 '+terminal+' 即可。',true);
        return;
      }catch{/* Keep a selectable command available below. */}
    }
    openDialog('选择续聊会话',`<p class="dialog-subtitle">${escape(task.morning_title)}</p>`);
    resumeButtons(result.records);
  }catch(e){toast(e.message);}
}
function resumeButtons(records){
  const commands=resumeOptions(records);
  if(!commands.size)return;
  const row=document.createElement('div');
  row.className='resume-tools';
  row.innerHTML='<p class="field-hint">仅供本机 '+terminal+' 使用，命令含会话 ID，不会自动执行。</p>';
  for(const [cmd,record] of commands){
    const button=document.createElement('button');
    button.className='text-button';
    const suffix=' · '+(tools[record.tool]||record.tool)+(commands.size>1?' · '+formatTime(record.at):'');
    const label='复制续聊命令'+suffix;
    button.textContent=label;
    button.title=record.folder||'请先切换到原工作目录';
    button.onclick=async()=>{
      try{
        await copyText(cmd);
        button.textContent='已复制'+suffix;
        setTimeout(()=>button.textContent=label,1800);
      }
      catch{
        const field=document.createElement('input');field.readOnly=true;field.value=cmd;
        button.replaceWith(field);field.select();
      }
    };
    const folder=document.createElement('small');
    folder.textContent=record.folder||'请先切换到原工作目录';
    row.append(button,folder);
  }
  const more=document.createElement('details');
  more.className='proof-resume';
  more.innerHTML=`<summary>${icon('chevron')}续聊命令 · ${commands.size} 个会话</summary>`;
  more.open=!$('#dialog-body .proof-stream');
  more.append(row);
  $('#dialog-body .dialog-subtitle')?.after(more);
}
async function showBriefEvidence(key){
  const [date,group,index]=key.split('|');
  openDialog('回顾依据','<p class="empty">正在读取…</p>');
  const generation=dialogGeneration;
  try{
    const result=await api('/api/brief-evidence?'+new URLSearchParams({date,group,index,full:'1'}));
    if(generation!==dialogGeneration||!$('#dialog').open)return;
    renderEvidence(result,{escape,formatTime,tools,api,resumeButtons});
  }catch(problem){if(generation===dialogGeneration&&$('#dialog').open)$('#dialog-body').innerHTML=`<p class="form-error">${escape(problem.message)}</p>`;}
}
async function showEvidence(key) {
  openDialog('查看依据','<p class="empty">正在读取…</p>');
  const generation=dialogGeneration;
  try {
    const result=await api('/api/evidence?'+new URLSearchParams({key,full:'1'}));
    if(generation!==dialogGeneration||!$('#dialog').open)return;
    renderEvidence(result,{escape,formatTime,tools,api,resumeButtons});
  } catch(problem){if(generation===dialogGeneration&&$('#dialog').open)$('#dialog-body').innerHTML=`<p class="form-error">${escape(problem.message)}</p>`;}
}
let stampFormat,stampZone;
function formatTime(value){
  if(!value)return '';
  if(!stampFormat||stampZone!==data.timezone){
    stampZone=data.timezone;
    stampFormat=new Intl.DateTimeFormat('zh-CN',{timeZone:stampZone,month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
  }
  return stampFormat.format(new Date(value));
}
function feedbackForm(key,inline){
  const task=getTask(key);
  const form=document.createElement('form');
  form.className='feedback-form';
  const previous=edits.get(key);
  const fields=previous||{version:task.record_revision??data.versions[task.project],stage:task.delivery?'auto':task.stage,paused:task.paused_actions,note:task.manual_note||''};
  const options=Object.entries(data.labels.stages).filter(([value])=>value!=='answered'||task.kind==='inquiry');
  if(task.delivery)options.unshift(['auto',task.delivery+' · 自动判断']);
  const id=inline?'row-stage':'dialog-stage';
  form.innerHTML=`<div class="edit-line"><span>当前状态</span>${picker(id,'当前状态',options,fields.stage,'stage')}</div>
    <div class="edit-line"><span>暂停操作</span><div class="toggle-group" role="group" aria-label="暂停操作">
      ${Object.entries(data.labels.pauses).map(([value,label])=>`<button class="toggle" type="button" data-pause="${value}" aria-pressed="${fields.paused.includes(value)}">${icon('check')}${escape(label)}</button>`).join('')}
    </div></div>
    <textarea aria-label="进展说明" name="note" rows="2" maxlength="2000" placeholder="补充进展，验收完成时可留空">${escape(fields.note)}</textarea>
    <p class="form-error" role="alert" hidden></p>
    <div class="dialog-actions">${inline?`<button type="button" class="text-button view-proof">${icon('link')}查看依据</button>`:''}
    <button type="button" class="secondary discard">取消</button><button type="submit" class="primary">保存进展</button></div>`;
  const read=()=>({version:fields.version,stage:form.elements.stage.value,note:form.elements.note.value,
    paused:Array.from(form.querySelectorAll('[data-pause][aria-pressed=true]'),button=>button.dataset.pause)});
  form.oninput=form.onchange=()=>edits.set(key,read());
  form.querySelectorAll('[data-pause]').forEach(button=>button.onclick=()=>{
    button.setAttribute('aria-pressed',String(button.getAttribute('aria-pressed')!=='true'));
    edits.set(key,read());
  });
  if(inline)form.querySelector('.view-proof').onclick=()=>task.review_ref?showBriefEvidence(task.review_ref):showEvidence(key);
  const close=()=>{
    edits.delete(key);
    if(inline){if(inlineEditor?.form===form)inlineEditor=null;animateRows(render);}
    else if(form.isConnected)$('#dialog').close();
  };
  form.querySelector('.discard').onclick=close;
  form.onsubmit=async event=>{
    event.preventDefault();
    const submit=form.querySelector('[type=submit]'),error=form.querySelector('.form-error');
    const current=read();
    if(current.stage==='auto'){
      if(!current.note.trim()&&!current.paused.length){close();return;}
      error.hidden=false;error.textContent='如需手动更新，请先选择当前状态。';return;
    }
    error.hidden=true;
    const controls=form.querySelectorAll('button,textarea');
    controls.forEach(button=>button.disabled=true);
    submit.textContent='保存中…';
    try{
      const next=await api('/api/feedback',{key,revision:current.version,stage:current.stage,paused_actions:current.paused,note:current.note});
      edits.delete(key);
      if(inlineEditor?.form===form)inlineEditor=null;
      if(!inline&&form.isConnected)$('#dialog').close();
      animateRows(()=>accept(next,true));
      const ended=['completed','answered','cancelled'].includes(current.stage);
      toast(ended?`${data.labels.stages[current.stage]}，已移入「已结束事项」。`:'进展已保存。',true);
    }catch(problem){
      error.textContent=problem.message;error.hidden=false;
      if(problem.status===409){
        const reload=document.createElement('button');
        reload.className='text-button';reload.type='button';reload.textContent='查看最新状态';
        reload.onclick=async()=>{if(await load(true)){close();editFeedback(key);}};
        error.append(' ',reload);
      }
    }finally{controls.forEach(button=>button.disabled=false);submit.textContent='保存进展';}
  };
  return form;
}
function editFeedback(key){
  const task=getTask(key);
  openDialog('更新进展',`<p class="dialog-subtitle">${escape(task.project)} · ${escape(task.title)}</p>`);
  $('#dialog-body').append(feedbackForm(key,false));
}
function editFocus(){
  const today=draftDate;
  const expected=task=>{
    if(task.key===draft.focus&&draft.manual_focus)return draft.goal;
    return task.local_detail?'继续推进「'+task.title+'」并核对结果':task.outcome;
  };
  const options=draft.order.map(getTask).filter(task=>task&&!finished(task)&&!task.delivery&&!task.focus_paused);
  const choices=options
    .map(task=>[task.key,repoLabel(task)+' · '+task.title+(task.wait_reason?'（'+task.wait_reason+'）':'')]);
  const current=mainFocus()||choices.map(([k])=>getTask(k)).find(taskInScope);
  if(!current)return;
  openDialog('调整今日重点',`<form id="focus-form" novalidate>
    <div class="form-field">全部项目共用一个今日重点${picker('focus-choice','今天最重要的一项',choices,current.key,'focus')}</div>
    <p class="field-hint">可以临时选择等待中的事项，只安排到今天。已暂停的操作继续保留。</p>
    <label class="form-field">希望看到的结果<textarea name="goal" rows="3" maxlength="300">${escape(expected(current))}</textarea></label>
    <div class="dialog-actions"><button class="secondary" type="button" id="cancel-focus">取消</button><button class="primary" type="submit">保存重点</button></div></form>`);
  $('#cancel-focus').onclick=()=>$('#dialog').close();
  const form=$('#focus-form');
  $('#focus-choice').onchange=()=>{
    const task=getTask(form.elements.focus.value);
    if(task)form.elements.goal.value=expected(task);
  };
  form.onsubmit=event=>{
    event.preventDefault();
    if(!form.elements.goal.value.trim()){form.elements.goal.focus();form.elements.goal.placeholder='请填写希望看到的结果';return;}
    if(today!==draftDate){$('#dialog').close();return toast('已跨天，请重新安排今日重点。');}
    const chosen=getTask(form.elements.focus.value);
    if(!chosen||finished(chosen)||chosen.delivery||chosen.focus_paused){
      $('#dialog').close();return toast('事项状态已变化，请重新选择重点。');
    }
    draft.focus=chosen.key;draft.goal=form.elements.goal.value.trim();draft.manual_focus=true;
    setDirty();$('#dialog').close();
    if(!taskInScope(chosen)){
      selectedProject=projectLabel(chosen.project);
      saveUi({selectedProject});
    }
    navTo();void savePlan(true);
  };
}
function editOrder(){
  const today=draftDate,order=[...draft.order];
  openDialog('调整推进顺序',`<p class="dialog-subtitle">以下顺序适用于全部项目，今日重点保持置顶。</p><div id="order-list"></div><div class="dialog-actions"><button class="secondary" id="cancel-order">取消</button><button class="primary" id="finish-order">保存顺序</button></div>`);
  $('#cancel-order').onclick=()=>$('#dialog').close();
  const paint=()=>{
    const items=order.map(getTask).filter(task=>task&&!finished(task)&&onAgenda(task)&&task.key!==draft.focus);
    $('#order-list').innerHTML=items.map((task,index)=>`<div class="order-row"><div>${chip(task)}<span class="task-title">${escape(task.title)}</span></div><div class="order-row-controls"><button class="icon-button" data-move="-1" data-key="${escape(task.key)}" aria-label="上移${escape(task.title)}" ${index===0?'disabled':''}>${icon('up')}</button><button class="icon-button" data-move="1" data-key="${escape(task.key)}" aria-label="下移${escape(task.title)}" ${index===items.length-1?'disabled':''}>${icon('down')}</button></div></div>`).join('')||'<p class="empty">当前没有其他待排序事项。</p>';
    $('#order-list').querySelectorAll('[data-move]').forEach(button=>button.onclick=()=>{
      const index=items.findIndex(task=>task.key===button.dataset.key);
      const other=items[index+Number(button.dataset.move)];
      if(!other)return;
      const a=order.indexOf(button.dataset.key),b=order.indexOf(other.key);
      [order[a],order[b]]=[order[b],order[a]];
      $('#dialog').dataset.edited='yes';paint();
    });
  };paint();$('#finish-order').onclick=()=>{
    $('#dialog').close();
    if(today!==draftDate||order.length!==draft.order.length||order.some(k=>!draft.order.includes(k)))
      return toast('事项已变化，请重新调整顺序。');
    draft.order=order;draft.manual_order=true;
    setDirty();navTo();void savePlan(true);
  };
}
function showWhy(){
  const ordered=arranged().filter(onAgenda);const focus=mainFocus();
  const top=focus?[focus,...ordered.filter(task=>task.key!==focus.key).slice(0,2)]:[];
  openDialog('为什么这样安排',`<p class="dialog-subtitle">优先保留你今天指定的重点。开工优先看主线、优先级和待自己验收的功能。收工更看重今天的断点和能对应到具体任务的 Git 改动。同等条件下，多轮讨论优先，再看最近活动。等别人或缺环境的事项留在「全部事项」。${data.plan.inherited_from?'当前重点承接 '+escape(data.plan.inherited_from)+' 的未完成安排。':''}</p><ol class="why-list">${top.map(task=>`<li><strong>${escape(task.project)} · ${escape(task.title)}</strong><p>${draft.manual_focus&&task.key===draft.focus?'你手动选为了今天的重点。':escape(task.reason)}</p>${task.suggested_from?`<p class="field-hint">最近依据 · ${escape(formatTime(task.updated_at))}</p>`:''}</li>`).join('')}</ol>`);
}
function recoverDrafts(){
  const saved=drafts;
  const dates=Object.keys(saved).filter(date=>date!==data.date).sort().reverse();
  openDialog('找回未保存的草稿',`<p class="dialog-subtitle">跨天或关闭窗口时，未保存内容会留在这台电脑。带入今天后仍需点击保存。</p>${dates.map(date=>`<article class="evidence-item"><h3>${escape(date)}</h3><label class="form-field">当时的目标<textarea readonly rows="2">${escape(saved[date].draft?.goal||'')}</textarea></label><label class="form-field">当时的补充<textarea readonly rows="3">${escape(saved[date].draft?.note||'')}</textarea></label><button class="secondary" data-recover="${escape(date)}">带入今天的补充</button></article>`).join('')||'<p class="empty">没有其他日期的草稿。</p>'}`);
  $('#dialog-body').querySelectorAll('[data-recover]').forEach(button=>button.onclick=()=>{
    const date=button.dataset.recover;
    const old=saved[date].draft;
    const text=`${date} 未保存的补充：\n${old.note||old.goal||''}`;
    const combined=[draft.note,text].filter(Boolean).join('\n\n');
    if(combined.length>2000){toast('合并后超过 2000 字，请从上方复制需要的部分。');return;}
    draft.note=combined;draft.recovered_from=[...new Set([...(draft.recovered_from||[]),date])];setDirty();mode='evening';panel='';noteOpen=true;render();$('#dialog').close();toast('已带入今天的补充，点击保存后完成恢复。');
  });
}
$('#close-dialog').onclick=()=>$('#dialog').close();
$('#dialog').addEventListener('close',()=>dialogGeneration++);
$('#dialog').onclick=event=>{if(event.target===$('#dialog')){const rect=$('#dialog').getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)$('#dialog').close();}};
for(const value of ['morning','evening'])$('#'+value).onclick=()=>{syncPeriod();mode=value;navTo();};
$('#quick').querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>navTo(panel===b.dataset.page?'':b.dataset.page));
$('#note-toggle').onclick=()=>{noteOpen=!noteOpen;render();if(noteOpen)$('#note').focus();};
$('#note').oninput=event=>{draft.note=event.target.value;setDirty();};
let queuedPlanDate=null;
$('#save').onclick=()=>savePlan(false);
async function savePlan(planOnly){
  if(saving){if(planOnly)queuedPlanDate=draftDate;return;}
  const button=$('#save');saving=true;button.disabled=true;$('#save-hint').textContent='正在保存';
  try{
    // Confirming order or focus must not also confirm an unfinished note.
    const submitted=JSON.stringify(draft),savedDate=draftDate,recovered=planOnly?[]:draft.recovered_from||[];
    const note=planOnly?data.plan.note:draft.note;
    const keepNote=planOnly&&(draft.note!==note||!!draft.recovered_from?.length);
    const next=await api('/api/day',{revision:draftRevision,date:draftDate,focus:draft.focus,manual_focus:!!draft.manual_focus,manual_order:!!draft.manual_order,order:draft.order,goal:draft.goal,note});
    const dayMoved=draftDate!==savedDate;
    const changed=dayMoved||JSON.stringify(draft)!==submitted||keepNote;
    for(const date of recovered)clearDraft(date);
    if(changed){
      accept(next,true);
      if(draftDate===savedDate)draftRevision=next.prefs_revision;
      else if(!keepNote&&JSON.stringify(drafts[savedDate]?.draft)===submitted)clearDraft(savedDate);
      persistDraft();
    }
    else{clearDraft(savedDate);dirty=false;accept(next);}
    $('#reload-plan').hidden=true;
    if(!queuedPlanDate)toast(dayMoved?'已保存上一天的内容，当前继续显示新一天。':
      planOnly?(changed?'安排已保存，其他编辑仍为草稿。':'今日安排已保存。'):
      changed?'已保存提交时的内容，随后输入的内容仍保留为草稿。':'今日安排与补充已保存。',!changed);
  }catch(problem){
    queuedPlanDate=null;toast(problem.message);if(problem.status===409)$('#reload-plan').hidden=false;
  }finally{
    saving=false;render();
    const again=queuedPlanDate===draftDate&&dirty;
    queuedPlanDate=null;
    if(again)void savePlan(true);
  }
}
$('#reload-plan').onclick=()=>{
  openDialog('重新载入今日安排？','<p>未保存的今日安排将被替换。</p><div class="dialog-actions"><button class="secondary" id="keep">保留草稿</button><button class="primary" id="replace">重新载入</button></div>');
  $('#keep').onclick=()=>$('#dialog').close();
  $('#replace').onclick=async()=>{
    try{const next=await api('/api/view');clearDraft(draftDate);dirty=false;$('#reload-plan').hidden=true;accept(next);$('#dialog').close();}
    catch(problem){$('#dialog-body p').textContent=problem.message;}
  };
};
$('#updated').onclick=()=>action('ai');
$('#refresh').onclick=()=>refreshRecords();
$('#cancel-review').onclick=async()=>{try{await api('/api/review/cancel',{});await load(true);toast('已请求停止，已保存的任务与回顾仍保留。');}catch(problem){toast(problem.message);}};
$('#draft-recovery').onclick=recoverDrafts;
$('#sources').onclick=()=>{
  const shown=inScope;
  const projects=data.projects.filter(p=>shown(p.name));
  const enabled=[...new Set(projects.flatMap(p=>p.enabled_tools||[]))];
  const problem=code=>data.labels.sourceProblems[code]||'暂时无法读取';
  const localIssues=projects.flatMap(p=>p.diagnostics.filter(d=>d.tool==='local').map(d=>p.name+' · '+problem(d.code)));
  const info=`<div class="manual-evidence"><strong>${selectedProject==='all'?'全部项目':escape(selectedProject)} · 记录来源</strong>
    <p>按已授权的工作目录匹配会话。${projects.some(p=>!p.local_only)?'已授权项目可发送脱敏摘要，详情见 AI 整理。':'当前范围仅在本机处理记录。'}</p>
    ${enabled.map(id=>{
      const sessions=new Set(data.sources.filter(s=>shown(s.project)&&s.tool===id&&s.status==='available').map(s=>s.key));
      const issues=projects.flatMap(p=>p.diagnostics.filter(d=>d.tool===id).map(d=>problem(d.code)));
      for(const s of data.sources)if(shown(s.project)&&s.tool===id&&!['available','no_public_messages_in_range'].includes(s.status))issues.push(problem(s.status));
      const status=issues.length?[...new Set(issues)].join('、'):sessions.size?sessions.size+' 段会话':'暂无符合范围的会话';
      return `<p class="tool-count"><strong>${escape(tools[id]||id)}</strong><span>${escape(status)}</span></p>`;
    }).join('')}${localIssues.map(text=>`<p>${escape(text)}</p>`).join('')}<p class="field-hint">${projects.length?'仅采集配置范围内的记录。':'尚未接入项目，不读取会话。'}</p></div>`;
  const sources=data.sources.filter(source=>shown(source.project)).map(source=>`<article class="evidence-item"><strong>${escape(tools[source.tool]||source.tool)}</strong>
    <p class="evidence-caption">${escape(source.project)} · ${escape(source.name)}</p>
    ${source.models?.length?`<p>记录中的模型 · ${escape(source.models.join('、'))}</p>`:''}
    <p>${source.status==='available'?'记录可读':escape(problem(source.status))}</p></article>`).join('');
  openDialog('记录来源',(info+sources)||'<p class="empty">暂无可读来源。</p>');
};
window.addEventListener('beforeunload',()=>persistDraft());
window.addEventListener('focus',()=>{syncPeriod();if(data)load(true);});
document.addEventListener('visibilitychange',()=>{if(!data)return;if(!document.hidden){syncPeriod();load(true).then(ok=>{if(ok)refreshRecords(true);});}else{persistDraft();clearTimeout(reviewPollTimer);}});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!event.defaultPrevented&&!event.isComposing&&!event.repeat&&!menu&&!dialog.open){
    if(inlineEditor){inlineEditor=null;render();return;}
    if(noteOpen){noteOpen=false;render();return;}
    bridge?.postMessage('hide-window');return;
  }
  if(!(event.ctrlKey||event.metaKey)||event.key.toLowerCase()!=='s')return;
  event.preventDefault();
  if(menu)return;
  const form=event.target.closest('.feedback-form');
  if(form)form.querySelector('[type=submit]').click();
  else if(dirty&&!$('#dialog').open)$('#save').click();
});
// A standalone browser can only see the static shell. The secret lives in this module.
document.body.classList.toggle('mac',mac);
let frameMode;
const dialog=$('#dialog');
dialog.addEventListener('input',()=>dialog.dataset.edited='yes');
dialog.addEventListener('change',()=>dialog.dataset.edited='yes');
dialog.addEventListener('close',()=>delete dialog.dataset.edited);
if(!bridge){
  $('#content').textContent='请使用 Daysill 桌面窗口打开。';
}else{
  bridge.addEventListener('message',async event=>{
    if(event.data==='wake'){syncPeriod();if(data)await load(true);return;}
    if(event.data==='flush'||event.data==='flush-hidden'){
      persistDraft();
      await uiWrites;
      const hold=event.data==='flush-hidden'&&(saving||edits.size>0||dialog.open&&dialog.dataset.edited==='yes');
      bridge.postMessage(draftError?'save-failed':hold?'keep-view':'flushed');
      return;
    }
    if(desktopToken||event.data?.type!=='daysill-start'||!/^[0-9a-f]{64}$/.test(event.data.token))return;
    desktopToken=event.data.token;
    document.body.classList.toggle('sky-frame',event.data.skyFrame===true);
    try{
      const ui=await api('/api/ui');
      for(const [key,value] of Object.entries(ui.foldedChecks||{}))foldedChecks.set(key,value);
      drafts=ui.drafts;
      selectedProject=ui.selectedProject;
      syncPeriod();
      await load();
      if(dirty&&draft?.note){noteOpen=true;render();}
      if(document.activeElement===document.body||document.activeElement?.matches('#project,#begin-setup'))
        $('#window').focus({preventScroll:true});
      scheduleAutoRefresh();
      if(mac)bridge.postMessage('home-ready');
    }catch{
      $('#content').textContent='读取本机草稿失败，请从'+(mac?'菜单栏':'托盘')+'重新连接。';
    }
  });
  bridge.postMessage('daysill-ready');
}
