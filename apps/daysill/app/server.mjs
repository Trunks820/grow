import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { saveJson, persistState, localCompanion, lockState } from '../project-activity-sync.mjs';
import { dataDirectory, readProjects, settingsFile } from '../settings.mjs';
import {redact,normalizePath,pickerReply} from '../work-record-reader.mjs';
import {createReviewer} from './review-engine.mjs';
import {reviewTrigger,nextWindow} from './rhythm.mjs';
import {scanGit,describeGit,groupRepositories,reminderSignatures,diffStat,gitProblem} from './git-check.mjs';
import {localDate,taskVersion,composeBriefs} from './daily-brief.mjs';
import {taskViews,planDay,recentWindow} from './agenda.mjs';
import {evidenceReader,attachment,clearAttachments} from './evidence.mjs';
import {workspaceInfo,projectRoots} from '../project-scope.mjs';
import {isLocalAbsolute} from '../sources/common.mjs';
import {adapters} from '../local-ai.mjs';
import {getSetup,discoverProjects,saveSetup,lastGitActivity,sourceProblems} from './setup.mjs';
import {groupActivity,reviewActivity,publicClue,promptFor,requestText,dailyReport,handoffFor,summaryCleaner,dateKey} from './clues.mjs';
import {guardPacket} from './review-safety.mjs';
import {gitReminders,closingGaps} from './closing.js';

const directory = path.dirname(fileURLToPath(import.meta.url));
// The owning desktop process supplies the secret on a private pipe, never via argv,
// a discoverable endpoint, the environment or the WebView profile.
if (process.argv[2] !== '--desktop' || process.stdin.isTTY) throw Error('请打开 Daysill 桌面应用。');
const mac=process.platform==='darwin';
if(mac)process.umask(0o077);
const desktop = createInterface({input:process.stdin, terminal:false});
const [secret] = await once(desktop, 'line');
if (!/^[0-9a-f]{64}$/.test(secret)) throw Error('Invalid desktop handshake');
const token = Buffer.from(secret, 'ascii');
const configFile = settingsFile();
if (!fs.existsSync(configFile)) saveJson(configFile, {version:1, watch_from:new Date().toISOString(), projects:[]});
let settingsRevision=0,settingsIssue='';
const projectConfigs=[];
const backup=path.join(dataDirectory(),'settings.last-good.json');
try{
  const settings=JSON.parse(fs.readFileSync(configFile,'utf8').replace(/^\uFEFF/,''));
  projectConfigs.push(...readProjects(configFile,settings).map(config=>({file:configFile,config})));
  settingsRevision=settings.revision??0;
  if(!fs.existsSync(backup))try{saveJson(backup,settings);}catch{/* Backup is optional. */}
}catch{
  settingsIssue='项目配置读取失败，采集和整理已暂停。请退出晓暮，备份数据目录，检查 settings.json 和 rules.json。'+
    (fs.existsSync(backup)?'可核对 settings.last-good.json 后手动恢复项目设置，再重新打开。':'修复配置后重新打开，原记录仍保留。');
}
let collections=0;
const runtime = path.join(dataDirectory(), 'runtime');
const config = {timezone:Intl.DateTimeFormat().resolvedOptions().timeZone};
fs.mkdirSync(runtime, { recursive: true });
const prefsFile = path.join(runtime, 'preferences.json');
const uiFile = path.join(runtime, 'ui.json');
let origin;
const stages = { needs_work: '待处理', implemented: '已实现', pending_acceptance: '待验收', pending_handoff: '待核对交接', answered: '已答复', completed: '已验收完成', cancelled: '已取消' };
const ended = task => ['completed','cancelled','answered'].includes(task.stage);
const pauses = { implementation: '实现', acceptance: '验收', commit: '提交', merge: '合并', deployment: '发布' };
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const prefs = () => fs.existsSync(prefsFile) ? read(prefsFile) : { revision: 0, days: {} };
const day = () => localDate(new Date(),config.timezone);
const error = (message, status = 400) => Object.assign(new Error(message), { status });
const jobFile=path.join(runtime,'review-job.json');
let reviewJob=fs.existsSync(jobFile)?read(jobFile):{status:'idle'};
if(reviewJob.status==='running'){reviewJob={status:'interrupted',message:'上次复核中断，已有任务状态已保留。'};saveJson(jobFile,reviewJob);}
let reviewAbort;
let lastRefreshAttempt=0;
const rhythmFile=path.join(runtime,'rhythm.json');
const diagnosticFile=path.join(runtime,'diagnostics.json');
// Only fixed application messages, never git stderr, paths or conversation text.
function diagnose(area,reason){
  try{
    let rows=[];
    try{const saved=read(diagnosticFile);if(Array.isArray(saved))rows=saved;}catch{}
    const last=rows.at(-1);
    if(last?.area===area&&last.reason===reason)last.count++;
    else rows.push({area,reason,count:1});
    rows.at(-1).at=new Date().toISOString();
    saveJson(diagnosticFile,rows.slice(-30));
  }catch{/* A failed diagnostic must not prevent recovery. */}
}
if(settingsIssue)diagnose('settings','配置无法读取');
let rhythm=fs.existsSync(rhythmFile)?read(rhythmFile):{};
const reviewer=createReviewer(runtime,loadProjects,gitViews);
const enabled=()=>projectConfigs.some(reviewer.approved);
let alarm,deferredWindow=false;
function scheduleReview(){
  clearTimeout(alarm);
  if(closing||!enabled())return;
  alarm=setTimeout(()=>{
    requestWindow();
    scheduleReview();
  },nextWindow(new Date(),reviewer.settings));
}
function requestWindow(){
  if(closing||!enabled()||!reviewTrigger(new Date(),config.timezone,rhythm.slots??[],false,reviewer.settings))return;
  if(reviewJob.status==='running')deferredWindow=true;
  else collectNow(true);
}
function reviewFailure(e){
  // Provider error text and stderr are private. The transport supplies fixed
  // user messages, including labels that start with Latin letters.
  const message=e.reviewMessage||(/^[\u4e00-\u9fff]|^CLI |^Windows /.test(e.message)?e.message:'本次未能完成整理。');
  return redact(message).slice(0,150);
}
function reviewSummary(results,updated){
  const problems=results.filter(r=>r.status==='failed'||r.status==='blocked');
  if(!problems.length)return updated?'已更新 '+updated+' 个项目的回顾。':'没有新增线索，未调用模型。';
  const summary=problems.slice(0,2).map(({project,status,message})=>
    project+(status==='blocked'?' 未发送，':' 整理失败，')+message).join(' ');
  return summary+(problems.length>2?' 另有 '+(problems.length-2)+' 个项目未更新。':'')+'已保留原回顾。';
}
function startReview(trigger,unread,only){
  if(!trigger||!enabled()||closing||reviewJob.status==='running')return;
  const date=day();
  if(trigger.slot){
    if(rhythm.slots?.includes(trigger.slot))return;
    rhythm.slots=[...(rhythm.slots||[]).filter(x=>x.startsWith(date+'/')),trigger.slot];
    saveJson(rhythmFile,rhythm);
  }
  reviewAbort=new AbortController();
  const signal=reviewAbort.signal;
  reviewJob={status:'running',trigger:trigger.kind,project:only||null,message:'正在核对新增线索',results:[],started_at:new Date().toISOString()};
  saveJson(jobFile,reviewJob);
  void (async()=>{
    let updated=0,blocked=reviewer.channelIssue();
    try{
      for(const p of loadProjects().filter(p=>(!only||p.config.project.name===only)&&reviewer.approved(p))){
        signal.throwIfAborted();
        const name=p.config.project.name;
        reviewJob.message='正在整理 · '+name;
        try{
          if(unread.includes(name))throw Error('本机采集未完成。');
          let coverage;
          const result=await reviewer.run(p,gitViews([p]),date,signal,!!blocked,c=>{coverage=c;});
          if(result==='updated')updated++;
          reviewJob.results.push({project:name,status:result,coverage,...(result==='blocked'?{message:reviewFailure(blocked)}:{})});
        }catch(e){
          if(signal.aborted)throw e;
          if(e.block)blocked=e;
          reviewJob.results.push({project:name,status:e.block?'blocked':'failed',message:reviewFailure(e)});
        }
      }
      reviewJob.status=reviewJob.results.some(r=>['blocked','failed'].includes(r.status))?'failed':'completed';
      reviewJob.message=reviewSummary(reviewJob.results,updated);
    }catch{
      reviewJob.status=signal.aborted?'cancelled':'failed';
      reviewJob.message=signal.aborted?'已停止本次整理。':'本次整理未完成，原回顾保留。';
    }finally{
      reviewJob.finished_at=new Date().toISOString();
      saveJson(jobFile,reviewJob);
      reviewAbort=null;
      refreshTray();
      if(deferredWindow){deferredWindow=false;requestWindow();}
    }
  })();
}
// Keep the Git snapshot local to this process, independent of tracker/AI jobs.
const gitJobs = new Map((config.validation_mode?[]:projectConfigs).map(({config})=>[config.project.name,{config}]));
// 对仓库分批调度。队列中的仓库也标为检查中，防止用户刷新时重复启动。
const gitQueues=[Promise.resolve(),Promise.resolve()];
let gitCursor=0;
async function refreshGit(force=false, name,exact=false) {
  const jobs=[...gitJobs.values()].filter(job=>!name||(exact?job.config.project.name===name:inRepository(name,job.config.project.name)));
  let tasks;
  await Promise.all(jobs.map(job=>{
    if(job.running)return job.running;
    if(!force&&Date.now()-Date.parse(job.failedAt||job.snapshot?.checked_at)<60000)return;
    tasks??=new Map(loadProjects().map(p=>[p.config,p.state.tasks]));
    job.lastGit=lastGitActivity(job.config.project.path);
    const slot=gitCursor++%gitQueues.length;
    job.running=gitQueues[slot].then(async()=>{
      // Large workspace batches can still be queued at exit or after deselection.
      if(closing||gitJobs.get(job.config.project.name)!==job)return;
      const snapshot=await scanGit(job.config.project.path,job.snapshot,job.config,tasks.get(job.config));
      if(snapshot.trees.every(tree=>tree.unavailable))throw Object.assign(Error('No readable worktree'),{reason:snapshot.trees[0]?.issue});
      job.snapshot=snapshot;
      job.failure=null;
      job.unavailable=null;
      job.failedAt=null;
    }).catch(e=>{
      job.failedAt=new Date().toISOString();
      job.unavailable=!fs.existsSync(path.join(job.config.project.path,'.git'))?'当前目录没有 Git 仓库':null;
      job.failure=job.unavailable?null:e.reason||gitProblem(e);
      if(job.failure)diagnose('git',job.failure);
      if(job.unavailable)job.snapshot=null;
    })
      .finally(()=>{job.running=null;});
    gitQueues[slot]=job.running;
    return job.running;
  }));
  if(tasks)refreshTray();
}
function inRepository(selected,name){
  const key=gitJobs.get(selected)?.snapshot?.repoKey;
  return name===selected||!!key&&gitJobs.get(name)?.snapshot?.repoKey===key;
}
// Only already enrolled directories have a trusted Git snapshot. The
// presentation group is never used as a collection or AI authorization ID.
function withWorktrees(info){
  for(const p of info.projects){
    const job=gitJobs.get(p.name);
    if(!job)continue;
    const dir=job.config.project.path;
    p.path=dir;
    const repo=job.snapshot;
    if(!repo||job.failedAt)continue;
    const tree=repo.trees.find(t=>normalizePath(t.cwd)===normalizePath(dir));
    if(!tree)continue;
    p.repository=repo.repoKey;
    p.primary=repo.primary;
    p.branch=tree.detached?'游离 HEAD':tree.branch;
  }
  return info;
}
// Only the trusted server resolves a directory. Never launch a path provided by a page.
async function repositoryDirectory(project,open){
  const folder=gitJobs.get(project)?.config.project.path;
  if(!folder)throw error('请选择已接入的项目。');
  if(!open)return {folder};
  if(!isLocalAbsolute(folder)||!fs.statSync(folder,{throwIfNoEntry:false})?.isDirectory())
    throw error('目录不可用，请复制路径后核对。');
  const child=spawn(mac?'/usr/bin/open':path.join(process.env.SystemRoot,'explorer.exe'),[folder],{stdio:'ignore',windowsHide:false});
  try{await once(child,'spawn');}catch{throw error('无法打开目录，请复制路径后手动打开。');}
  child.unref();
  return {opened:true};
}
const diffCache=new WeakMap();
async function repositoryLines(project){
  if(!gitJobs.has(project))throw error('请选择已接入的项目。');
  const trees=new Map();
  for(const [name,job] of gitJobs){
    if(!inRepository(project,name)||job.failedAt)continue;
    for(const tree of job.snapshot?.trees||[]){
      if(!tree.unavailable&&tree.files.some(f=>f.xy!=='??')&&(!trees.has(tree.cwd)||name===project))trees.set(tree.cwd,tree);
    }
  }
  const total={added:0,removed:0};
  if(!trees.size)return null;
  for(const tree of trees.values()){
    if(!diffCache.has(tree)){
      // Expanding a batch of repositories shares the same bounded Git queue.
      const slot=gitCursor++%gitQueues.length;
      gitQueues[slot]=gitQueues[slot].then(()=>closing?null:diffStat(tree)).catch(()=>null);
      diffCache.set(tree,gitQueues[slot]);
    }
    const stats=await diffCache.get(tree);
    if(!stats)return null;
    total.added+=stats.added;total.removed+=stats.removed;
  }
  return total;
}
function gitViews(projects){
  return projects.flatMap(project=>{
    const name=project.config.project.name,job=gitJobs.get(name);
    return job?[{project:name,trees:[],...describeGit(job.snapshot,project),unavailable:job.unavailable,failure:job.failure,
      scoped:Boolean(project.config.scope?.modules?.length),other_business:!!project.config.scope?.other_business,
      has_activity:project.state.tasks.length>0,scanning:Boolean(job.running),failed_at:job.failedAt||null}]:[];
  });
}

function maskHistory(state){
  for(const source of Object.values(state.sources)){
    const codex=source.descriptor.tool==='codex';
    if(!codex&&source.reader_version===5)continue;
    for(const event of source.events){
      if(codex&&event.role==='user'&&!event.picker_reply){
        const answer=pickerReply(event.text);
        if(answer!==null){event.text=redact(answer);event.picker_reply=true;}
      }
      if(source.reader_version!==5)event.text=redact(event.text);
    }
  }
  for(const task of state.tasks){
    task.title=redact(pickerReply(task.title)===null?task.title:'会话答复');
    if(!task.user_override)task.summary=redact(task.summary);
    for(const ref of task.evidence||[]){
      const reply=pickerReply(ref.quote);
      if(reply!==null){
        const event=state.sources[ref.source]?.events.find(e=>e.key===ref.event_key&&e.picker_reply);
        ref.quote=(event?.text||reply).slice(0,180);
      }
      ref.quote=redact(ref.quote);
    }
  }
}
function loadProjects() {
  return projectConfigs.map(item=>{
    try{
      const state=read(path.join(item.config.state_dir,'state.json'));
      if(state.project.name!==item.config.project.name||state.project.path!==item.config.project.path||
         !Array.isArray(state.tasks)||!state.sources)throw Error('scope_mismatch');
      // Hide revoked sources at read time too. Persisted evidence survives re-enabling.
      const active=new Set(item.config.sources);
      const roots=projectRoots(item.config);
      state.sources=Object.fromEntries(Object.entries(state.sources).filter(([,s])=>!s.duplicate&&active.has(s.descriptor.tool)&&
        workspaceInfo(item.config,s.descriptor.workspace_path||item.config.project.path,roots)));
      state.tasks=state.tasks.filter(t=>!t.sources.length||t.sources.every(key=>Object.hasOwn(state.sources,key)));
      maskHistory(state);
      state.diagnostics=state.diagnostics?.filter(d=>d.tool==='local'||active.has(d.tool))??[];
      return {...item,state};
    }catch{
      const initializing=collections>0&&!fs.existsSync(path.join(item.config.state_dir,'state.json'));
      return {...item,initializing,state:{project:item.config.project,tasks:[],sources:{},artifacts:{},revision:0,
        local_only:true,diagnostics:[{tool:'local',code:'state_unavailable'}]}};
    }
  });
}

// 仅展示、查看原文、人工纠正使用。模型侧 loadProjects 始终只读取原有主记录。
function withLocalRecords(projects){
  return projects.flatMap(project=>{
    const local=localCompanion(project.config);
    if(!local)return [project];
    const file=path.join(local.state_dir,'state.json');
    if(!fs.existsSync(file))return [project];
    try{
      const state=read(file);
      if(!state.local_only||state.project.name!==project.state.project.name||state.project.path!==project.state.project.path)throw Error('scope_mismatch');
      maskHistory(state);
      return [project,{config:local,state}];
    }catch{
      project.localReadFailure=true;
      return [project];
    }
  });
}

// Review gaps are useful context. Only anchored, still-current exceptions
// belong on the closing screen. Older briefs without classification stay in history.
function closingReason(brief, gap, task, versions, date) {
  const action = gap.closing_action;
  if (!action || action === 'none' || gap.task_keys.length !== 1 || !task ||
      ended(task) || task.local_clue || task.paused_actions.includes(action) ||
      !versions.has(task.key) || versions.get(task.key) !== brief.task_versions?.[task.key]) return null;
  const refs = gap.evidence || [];
  if (action === 'conflict') {
    const sources = new Set(refs.filter(ref=>brief.evidence?.[ref.id]?.project===task.project).map(ref=>ref.id));
    return sources.size >= 2 && !task.focus_paused ? 'conflict' : null;
  }
  if (task.blocked || !['implementation','acceptance','commit','merge','deployment','handoff'].includes(action)) return null;
  if (gap.due_date && (!/^\d{4}-\d{2}-\d{2}$/.test(gap.due_date) ||
      localDate(gap.due_date) !== gap.due_date || gap.due_date > date)) return null;
  const userProof = refs.some(ref=>{
    const row = brief.evidence?.[ref.id];
    return row?.kind === 'message' && row.role === 'user' && row.project === task.project &&
      localDate(row.at) === brief.date && ref.quote?.trim() && !/[?？]/.test(ref.quote);
  });
  return userProof ? 'promise' : null;
}

function presentTasks(records,briefs,gitChecks,preferences=prefs(),proofs){
  const local=records.filter(p=>!reviewer.approved(p));
  const localRows=new Map(groupActivity(local,gitChecks,true).filter(g=>g.task).map(g=>[g.task,g]));
  const today=preferences.days[day()];
  const manualKey=today?.manual_focus!==false?today?.focus:null;
  return taskViews(records,briefs,stages,pauses,gitChecks,localRows,{manualKey,proofs});
}

function view() {
  const projects = loadProjects();
  const preferences = prefs();
  const date = day();
  const briefs=composeBriefs(reviewer,projects);
  const records=withLocalRecords(projects);
  const gitChecks=gitViews(projects);
  const tasks=presentTasks(records,briefs,gitChecks,preferences);
  const plan=planDay(tasks,preferences,date);
  const ready=new Set(tasks.filter(t=>!ended(t)&&!t.ignored&&!t.inactive&&!t.record_only&&!t.implemented_only&&!t.wait_reason&&!t.focus_paused).map(t=>t.key));
  const recent=new Set(tasks.filter(t=>!t.inactive).flatMap(t=>[t.project,...t.related.map(r=>r.project)]));
  const taskVersions=new Map(projects.filter(reviewer.canRead).flatMap(({state})=>state.tasks.map(task=>[`${state.project.name}/${task.id}`,taskVersion(task)])));
  const taskByKey = new Map(tasks.map(task=>[task.key,task]));
  const owner=new Map(tasks.flatMap(t=>t.member_keys.map(k=>[k,t.key])));
  const repositories=groupRepositories(gitChecks);
  const pending=new Set(projects.filter(p=>reviewer.pending(p,gitChecks)).map(p=>p.config.id));
  for(const repo of repositories)repo.signatures=reminderSignatures(repo);
  const result={ date, timezone: config.timezone, validation_mode: Boolean(config.validation_mode),
    settings_revision:settingsRevision,ai_revision:reviewer.settings.revision,collecting:collections>0,
    clues:groupActivity(projects,gitChecks).slice(0,150).map(g=>({
      ...publicClue(g),keys:[...new Set(g.keys.map(k=>owner.get(k)).filter(Boolean))]
    })),
    git_check:repositories[0]||null,git_checks:repositories,
    review_enabled:enabled(),review_job:reviewJob.status==='failed'&&reviewJob.results?.some(r=>r.status==='failed'||r.status==='blocked')
      ?{...reviewJob,message:reviewSummary(reviewJob.results)}:reviewJob,
    cli_issue:enabled()?reviewer.channelIssue()?.reviewMessage:null,
    pending_records:pending.size>0,
    scan_error:settingsIssue?null:rhythm.scanError||null,settings_issue:settingsIssue,
    last_brief_at:briefs[0]?.generated_at||null,
    auto_refresh_ms:300000,last_refresh_attempt:lastRefreshAttempt||null,
    briefs:briefs.slice(0,14).map(({evidence,signature,task_versions,plan_signature,...brief})=>({...brief,
      gaps:brief.gaps.map(gap=>({...gap,closing:closingReason({date:brief.date,evidence,task_versions},
        gap,taskByKey.get(gap.task_keys[0]),taskVersions,date)})),
      next_steps:brief.next_steps.map(step=>{
        const task=taskByKey.get(step.task_key);
        const current=task_versions[step.task_key]===taskVersions.get(step.task_key)&&ready.has(step.task_key);
        return {...step,current,...(current&&task?.continuity?{title:task.title,action:task.outcome,why:task.summary}:{})};
      }),
      stale:brief.date===date&&brief.progress.some(row=>row.linked&&row.newer)})),
    versions: Object.fromEntries(records.map(({ state,config }) => [state.project.name+(config.local_supplement?'/cc':''), state.revision])), prefs_revision: preferences.revision,
    projects: projects.map(({state,config,localReadFailure,initializing})=>{
      const local=!reviewer.approved({config});
      const extra=records.find(p=>p.config.local_supplement&&p.state.project.name===state.project.name)?.state;
      const ccState=extra||state;
      const diagnostics=[...(initializing?[]:state.diagnostics||[]),...(extra?.diagnostics||[])];
      if(localReadFailure)diagnostics.push({tool:'local',code:'local_read_failed'});
      const cc=config.claude_code?.enabled?{since:config.watch_from,checked:ccState?.last_scan_at||null,
        count:Object.values(ccState?.sources||{}).filter(s=>s.descriptor.tool==='claude_code'&&s.events.length>0).length,
        issue:diagnostics.some(d=>d.tool==='claude_code')}:null;
      const localCount=local||extra?Object.keys(ccState?.sources||{}).length:state.tasks.filter(task=>task.local_clue).length;
      const lastGit=gitJobs.get(state.project.name)?.lastGit||0;
      const inactive=!recent.has(state.project.name)&&lastGit<Date.now()-recentWindow;
      return {name:state.project.name,initializing,inactive,local_only:local,pending:pending.has(config.id),needs_preview:reviewer.legacy({config}),last_scan_at:state.last_scan_at,cc,local_count:localCount,diagnostics,
        watch_from:config.watch_from,enabled_tools:config.sources};
    }), tasks:tasks.map(t=>({...t,title:t.morning_title||t.title})),
    sources: records.flatMap(({ state }) => Object.entries(state.sources).map(([key, source]) => ({ key, project: state.project.name,
      tool:source.descriptor.tool,name:source.descriptor.name||source.descriptor.tool,status:source.coverage.status,
      models:[...new Set(source.events.map(event=>event.model).filter(Boolean))] }))),
    plan,
    labels: { stages, pauses,sourceProblems,tools:Object.fromEntries([...adapters].map(([id,a])=>[id,a.name])),
      resumeTools:Object.keys(resumePrefixes) } };
  if(trayEnabled){
    try{publishTray(result);}catch{sendTip('晓暮 Daysill\n暂时无法读取进展');}
  }
  return result;
}

// The Windows host stays alive when its web view is released. Reuse snapshots
// and the same rules as "全部项目", without starting another scan or model call.
const trayEnabled=process.platform==='win32'&&process.env.DAYSILL_TRAY==='1';
let trayTimer,lastTip;
function refreshTray(){
  if(!trayEnabled||closing)return;
  clearTimeout(trayTimer);
  trayTimer=setTimeout(()=>{
    if(closing)return;
    try{view();}catch{sendTip('晓暮 Daysill\n暂时无法读取进展');}
  },250);
  trayTimer.unref();
}
function sendTip(text){
  if(text===lastTip||closing)return;
  lastTip=text;
  process.stdout.write('tray '+JSON.stringify(text)+'\n');
}
function publishTray(result){
  clearTimeout(trayTimer);
  const app='晓暮 Daysill';
  if(result.settings_issue)return sendTip(app+'\n项目配置需要恢复');
  if(!result.projects.length)return sendTip(app+'\n点击打开，选择项目与来源');
  const focus=result.tasks.find(t=>t.key===result.plan.focus);
  let title=focus?'已安排':'暂无';
  if(focus)try{
    const clean=summaryCleaner(reviewer.settings.words)(focus.title)
      .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g,' ').trim();
    guardPacket(clean);
    if(clean)title=clean;
  }catch{/* Never fall back to a raw title or a private note. */}
  const today=at=>Number.isFinite(at)&&at<=Date.now()&&dateKey(at)===result.date;
  const folded=new Map(Object.entries(ui.foldedChecks||{}));
  const git=gitReminders(result.git_checks,folded,today);
  const count=git.filter(q=>!q.folded&&!q.older).length+closingGaps(result.briefs).length;
  const pending=result.git_checks.some(g=>g.scanning);
  const status=pending?'检查中…':count+' 项';
  const prefix=app+'\n今日重点 · ',suffix='\n收工提醒 · '+status;
  const limit=63-prefix.length-suffix.length;
  if(title.length>limit){
    let short='';
    for(const {segment} of new Intl.Segmenter('zh').segment(title)){
      if(short.length+segment.length>=limit)break;
      short+=segment;
    }
    title=short+'…';
  }
  sendTip(prefix+title+suffix);
}

function resolveTask(key) {
  for (const project of withLocalRecords(loadProjects())) {
    const task = project.state.tasks.find(task => `${project.state.project.name}/${task.id}` === key);
    if (task) return { ...project, task };
  }
  throw error('这项任务已不存在，请刷新。', 404);
}
function handoff(key){
  const project=resolveTask(key);
  const briefs=composeBriefs(reviewer,[project]);
  const task=presentTasks([project],briefs,gitViews([project])).find(t=>t.key===key);
  if(!task)throw error('事项已合并或有变化，请重新选择。',409);
  const [date,,index]=task.review_ref?.split('|')||[];
  const brief=briefs.find(b=>b.date===date);
  const record=brief?.progress[Number(index)];
  const step=brief?.next_steps.find(s=>s.task_key===key);
  try{
    let context=record&&{detail:record.detail,newer:record.newer,next:step?.action};
    if(!context&&!ended(task)){
      const local=reviewActivity([project],[],reviewer.settings.range??'smart').find(g=>g.task===key);
      if(local?.conclusion&&!local.answerBefore)context={detail:local.conclusion,local:true};
    }
    if(task.continuity)context={detail:task.continuity,local:true,next:task.continuity_state==='partial'?task.outcome:''};
    if(task.record_only&&context)context.next='';
    return {text:handoffFor(task,context,reviewer.settings.words)};
  }catch{throw error('接续内容未通过脱敏检查，请核对敏感词设置。');}
}

const resumePrefixes={codex:'codex resume',claude_code:'claude --resume',gemini:'gemini --resume',
  antigravity:'agy --conversation',antigravity_cli:'agy --conversation',dsh:'dsh tui --resume',grok:'grok --resume'};
function resumeCommand(tool,id){
  // A desktop history is not necessarily addressable by its CLI.
  if(!Object.hasOwn(resumePrefixes,tool)||typeof id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_-]{5,99}$/.test(id))return null;
  return resumePrefixes[tool]+' '+id;
}
function resumeInfo(tool,id,folder){
  const resume=resumeCommand(tool,id);
  if(!resume)return {};
  // Only use the enrolled working directory. Shell quoting differs by host.
  if(mac){
    if(!isLocalAbsolute(folder)||/[\x00-\x1f\u0085\u2028\u2029]/.test(folder))return {resume};
    const literal=path.resolve(folder).replaceAll("'","'\\''");
    return {resume,folder,shellCommand:`cd -- '${literal}' && ${resume}`};
  }
  if(!/^[a-z]:[\\/]/i.test(folder)||/[\x00-\x1f\u0085\u2018-\u201b\u2028\u2029]/.test(folder))return {resume};
  const literal=path.resolve(folder).replaceAll("'","''");
  return {resume,folder,powershell:`& { Set-Location -LiteralPath '${literal}' -ErrorAction Stop; ${resume} }`};
}
// Supplement only the visible evidence dialog, never outgoing review packets,
// persisted quotes, attachments, or the command for resuming the original chat.
function laterEvidence(project,briefs,key,ref){
  if(!project||!key)return [];
  const proofs=new Map();
  const task=presentTasks([project],briefs,gitViews([project]),prefs(),proofs).find(t=>t.key===key);
  if(!task||ref&&task.review_ref!==ref)return [];
  const seen=new Set(),records=[];
  for(const {event,source} of proofs.get(key)||[]){
    if(seen.has(event.id))continue;
    seen.add(event.id);
    const text=event.role==='user'?requestText(event.text):event.text;
    records.push({role:event.role,tool:event.tool,title:'后续线索 · '+project.state.sources[source].descriptor.name,
      at:event.timestamp,line:event.evidence?.line,quote:redact(text).slice(0,64000),truncated:text.length>64000});
  }
  return records;
}
function evidence(key,full=false) {
  const project=resolveTask(key);
  const { state, task, config } = project;
  const expand=full?evidenceReader():null;
  const records = (task.evidence || []).map(ref => {
    const source = state.sources[ref.source];
    const event = source?.events.find(item => item.key === ref.event_key);
    const model=event?.model?' · '+event.model:'';
    const current=Boolean(event&&event.text.includes(ref.quote));
    const quote=current&&event.role==='user'?requestText(event.text).slice(0,200):ref.quote;
    return { tool: source?.descriptor.tool || 'unknown', name: (source?.descriptor.name || '会话记录')+model,
      ...(current?resumeInfo(source.descriptor.tool,source.descriptor.tool==='gemini'?source.coverage.resume_id:source.descriptor.session_id,
        source.descriptor.workspace_path||config.project.path):{}),
      quote: redact(quote), role:event?.role, at: event?.timestamp || null, line: event?.evidence.line || null,current,
      ...(current&&expand?expand(config,source,event):{}) };
  });
  if(full)records.push(...laterEvidence(project,composeBriefs(reviewer,[project]),key));
  return { title: task.title, records, manual: task.user_override || null,
    history: (task.history || []).filter(row => row.kind === 'user_feedback').slice(-6).reverse().map(row => ({ at: row.at, note: row.note, stage: stages[row.stage] })) };
}

function briefEvidence(date,group,index,key,full=false) {
  const projects=loadProjects();
  const briefs=composeBriefs(reviewer,projects);
  const brief=briefs.find(item=>item.date===date);
  if(!brief||!['progress','gaps','next_steps','plan_check'].includes(group))throw error('这条回顾不存在。',404);
  const item=group==='plan_check'?brief.plan_check:brief[group][Number(index)];
  if(!item)throw error('这条回顾不存在。',404);
  if(key&&!item.task_keys?.includes(key))throw error('回顾已更新，请重新选择事项。',409);
  const expand=full?evidenceReader():null;
  const records=(item.evidence||[]).map(ref=>{
    const row=brief.evidence[ref.id];
    const {session,folder,sourceKey,eventId,...entry}=row;
    const p=projects.find(p=>p.config.project.name===row.project);
    const source=p?.state.sources[sourceKey];
    const event=source?.events.find(e=>e.id===eventId);
    return {...entry,...resumeInfo(row.tool,session,folder),quote:redact(ref.quote),...(expand&&event?expand(p.config,source,event):{})};
  });
  if(full&&['progress','next_steps'].includes(group)){
    const project=projects.find(p=>p.config.project.name===item.project);
    const taskKey=item.task_keys?.[0]||item.task_key;
    const progress=group==='progress'?Number(index):brief.progress.findIndex(r=>r.task_keys[0]===taskKey&&r.linked);
    records.push(...laterEvidence(project,briefs,taskKey,date+'|progress|'+progress));
  }
  return {date,generated_at:brief.generated_at,title:item.localTitle||item.title||'计划与进展',records};
}

function feedback(body) {
  const selected = resolveTask(body.key);
  const members=view().tasks.find(t=>t.key===body.key)?.member_keys||[body.key];
  let release;
  try { release=lockState(selected.config.state_dir); }
  catch(e){throw error(e.code==='EEXIST'?'这个项目正在采集，请稍后再保存。':'无法写入项目记录，请检查目录权限和空间。',409);}
  try {
    const state = read(path.join(selected.config.state_dir, 'state.json'));
    if (body.revision !== state.revision) throw error('任务记录已变化。请刷新并核对后再保存。', 409);
    const task = state.tasks.find(item => item.id === selected.task.id);
    if(typeof body.ignore==='boolean'){
      if(body.ignore)task.ignored_version=state.tasks.filter(t=>members.includes(state.project.name+'/'+t.id))
        .map(taskVersion).sort().join('/');
      else delete task.ignored_version;
      state.revision++;
      persistState(selected.config,state);
      return view();
    }
    if (!Object.hasOwn(stages, body.stage) || !Array.isArray(body.paused_actions) || body.paused_actions.some(action => !Object.hasOwn(pauses, action))) throw error('请选择有效的状态和暂停操作。');
    if(body.stage==='answered' && task.kind!=='inquiry')throw error('“已答复”仅用于咨询事项，功能实现请按验收状态记录。');
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (note.length > 2000) throw error('进展说明请控制在 2000 字以内。');
    if ((['cancelled','answered'].includes(body.stage) || ended(task) && body.stage !== task.stage) && !note) throw error('请补充取消、答复或重新打开的依据。');
    if (body.stage === 'completed' && body.paused_actions.length) throw error('还有暂停操作，请确认处理方式后再标为完成。');
    const at = new Date().toISOString();
    const before = { stage: task.stage, paused_actions: [...task.paused_actions], summary: task.summary };
    task.stage = body.stage;
    delete task.ignored_version;
    for(const other of state.tasks){
      if(other===task)continue;
      if(ended(task)&&members.includes(state.project.name+'/'+other.id))other.closed_by=task.id;
      else if(other.closed_by===task.id)delete other.closed_by;
    }
    task.paused_actions = [...new Set(body.paused_actions)].sort();
    if (note) task.summary = note;
    const manualNote=note||task.user_override?.manual_note||'';
    task.user_override = { id: crypto.randomUUID(), at, stage: task.stage, paused_actions: task.paused_actions,
      manual_note:manualNote,note: manualNote || `在工作回顾窗口更新为「${stages[task.stage]}」`, origin: 'local_user_interface' };
    task.needs_review = false;
    task.review_reasons = [];
    task.last_reviewed_at = at;
    task.history.push({ at, kind: 'user_feedback', before, stage: task.stage, paused_actions: task.paused_actions, note: task.user_override.note });
    state.revision++;
    state.history.push({ at, kind: 'user_feedback', revision: state.revision, task: task.id, stage: task.stage });
    persistState(selected.config, state);
  } finally { release(); }
  return view();
}

function saveDay(body) {
  const preferences = prefs();
  if (body.revision !== preferences.revision || body.date !== day()) throw error('今日安排已更新或日期已变化，请刷新后再保存。', 409);
  const current = view();
  const active = new Map(current.tasks.filter(task => !ended(task)).map(task => [task.key, task]));
  if (body.focus !== null && (!active.has(body.focus)||active.get(body.focus).focus_paused)) throw error('该重点任务状态已变化，请重新选择。', 409);
  if (!Array.isArray(body.order) || body.order.some(key => !active.has(key)) || new Set(body.order).size !== body.order.length) throw error('任务顺序已变化，请刷新后调整。', 409);
  const goal = String(body.goal || '').trim();
  const note = String(body.note || '').trim();
  if (goal.length > 300 || note.length > 2000) throw error('今日目标最多 300 字，进展最多 2000 字。');
  if (body.focus && !goal) throw error('请写下今天希望看到的结果。');
  preferences.days[body.date] = { focus: body.focus, manual_focus:body.manual_focus===true, manual_order:body.manual_order===true, order: body.order, goal, note, saved_at: new Date().toISOString() };
  preferences.revision++;
  saveJson(prefsFile, preferences);
  return view();
}

// Drafts and project selection must survive a port change. They never enter an AI packet.
const ui = fs.existsSync(uiFile) ? read(uiFile) : {selectedProject:'all',drafts:{}};
function saveUi(body) {
  const next = {...ui, drafts:{...ui.drafts}};
  if(body.foldedChecks!==undefined){
    const changes=body.foldedChecks;
    if(!changes||typeof changes!=='object'||Array.isArray(changes))throw error('收起状态无效。');
    next.foldedChecks={...ui.foldedChecks};
    for(const [key,signature] of Object.entries(changes)){
      if(!/^[a-f0-9]{64}-(check|trees|local)$/.test(key)||signature!==null&&!/^[a-f0-9]{64}$/.test(signature))
        throw error('收起状态无效。');
      if(signature===null)delete next.foldedChecks[key];
      else if(typeof signature==='string')next.foldedChecks[key]=signature;
    }
  }else if (body.selectedProject !== undefined) {
    if (body.selectedProject !== 'all' && !projectConfigs.some(p=>p.config.project.name===body.selectedProject))
      throw error('项目不存在。',400);
    next.selectedProject = body.selectedProject;
  } else {
    const {date,entry} = body;
    if (typeof date!=='string' || !/^\d{4}-\d\d-\d\d$/.test(date)) throw error('日期无效。',400);
    if (entry===null) delete next.drafts[date];
    else {
      const draft = entry?.draft;
      if (!Number.isInteger(entry?.revision) || !Array.isArray(draft?.order) ||
          typeof draft.note!=='string' || draft.note.length>2000 ||
          typeof draft.goal!=='string' || draft.goal.length>300) throw error('草稿无效。',400);
      next.drafts[date] = {draft, revision:entry.revision, at:new Date().toISOString()};
    }
  }
  saveJson(uiFile,next);
  Object.assign(ui,next);
  if(body.foldedChecks!==undefined)refreshTray();
  return {saved:true};
}

async function refresh(manual=false,checkWindow=false,project='all') {
  const only=manual&&project!=='all'?project:null;
  const selected=only?projectConfigs.filter(p=>p.config.project.name===only):projectConfigs;
  if(manual&&project!=='all'&&(!only||selected.length!==1||!reviewer.approved(selected[0])))
    throw error('请选择已授权的项目，或重新确认 AI 整理范围。');
  const trigger=enabled()&&(manual||checkWindow)?reviewTrigger(new Date(),config.timezone,rhythm.slots??[],manual,reviewer.settings):null;
  const git=refreshGit(manual,only,true);
  if(!projectConfigs.length||trigger&&reviewJob.status==='running'||!trigger&&Date.now()-lastRefreshAttempt<60000)return view();
  if(!only)lastRefreshAttempt=Date.now();
  const failures = [];
  let index=0;
  async function worker(){
    while(!closing&&index<selected.length){
    const item=selected[index++];
    await new Promise(resolve => {
      const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.resolve(directory, '../project-activity-sync.mjs'), 'sync', '--config', item.file,'--project',item.config.project.name], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      let expired=false,output='';
      const timer=setTimeout(()=>{expired=true;child.kill();},30000);
      child.stderr.on('data',chunk=>{if(output.length<256)output+=chunk.toString().slice(0,256);});
      child.on('error',()=>{clearTimeout(timer);});
      child.on('close',code=>{
        clearTimeout(timer);
        if(code!==0){
          const cause=/DAYSILL_SYNC ([A-Z_]+)/.exec(output)?.[1];
          const reason=expired?'采集超时，将自动重试':({EEXIST:'项目正在写入',EACCES:'没有目录权限',EPERM:'没有写入权限',
            ENOENT:'找不到文件',ENOSPC:'磁盘空间不足',INVALID_JSON:'记录格式损坏'})[cause]||'采集进程异常';
          failures.push(item.config.project.name);
          problems.add(reason);
          diagnose('sync',reason);
        }
        resolve();
      });
    });
    }
  }
  const problems=new Set();
  await Promise.all([worker(),worker()]);
  if(!only&&!failures.length){
    if(rhythm.scanError){delete rhythm.scanError;saveJson(rhythmFile,rhythm);}
  }else if(!only){
    rhythm.scanError=`${[...new Set(failures)].join('、')} · ${[...problems].join('、')}，已保留上次结果。`;
    saveJson(rhythmFile,rhythm);
  }
  if(!closing&&trigger){await git;startReview(trigger,failures,only);}
  return { ...view(), refresh_failures: [...new Set(failures)] };
}

async function readBody(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) throw error('仅接受 JSON 请求。', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > 32768) throw error('提交内容过长。', 413); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw error('提交内容无法读取。'); }
}

const staticFiles = { '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/style.css': ['style.css', 'text/css; charset=utf-8'] };
staticFiles['/setup.js']=['setup.js','text/javascript; charset=utf-8'];
staticFiles['/ai.js']=['ai.js','text/javascript; charset=utf-8'];
staticFiles['/evidence.js']=['evidence.js','text/javascript; charset=utf-8'];
staticFiles['/platform.js']=['platform.js','text/javascript; charset=utf-8'];
staticFiles['/closing.js']=['closing.js','text/javascript; charset=utf-8'];
let writes = Promise.resolve();
let scanTimer;
function configure(body){
  if(reviewJob.status==='running')throw error('请先停止正在进行的 AI 整理。',409);
  const {configs,revision}=saveSetup(body);
  clearAttachments();
  settingsRevision=revision;
  projectConfigs.splice(0,projectConfigs.length,...configs.map(config=>({file:configFile,config})));
  reviewer.reconcile();
  scheduleReview();
  gitJobs.clear();
  for(const config of configs)gitJobs.set(config.project.name,{config});
  clearTimeout(scanTimer);
  lastRefreshAttempt=0;
  delete rhythm.scanError;
  if(!projectConfigs.some(item=>item.config.project.name===ui.selectedProject))saveUi({selectedProject:'all'});
  if(projectConfigs.length){
    collectNow();
    scheduleScan();
  }
  return view();
}
function collectNow(checkWindow=false){
  collections++;
  writes=writes.then(()=>refresh(false,checkWindow)).catch(()=>{rhythm.scanError='本机采集失败，已保留上次结果。';})
    .finally(()=>{collections--;});
}
function scheduleScan(){
  const interval=300000;
  scanTimer=setTimeout(()=>{
    collectNow();
    scheduleScan();
  },interval-Date.now()%interval);
}
const server = http.createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'");
  const send = (status, data) => { response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); response.end(JSON.stringify(data)); };
  try {
    if ('http://'+request.headers.host !== origin) throw error('Unsupported host', 403);
    const url = new URL(request.url, origin);
    if (url.origin !== origin) throw error('Unsupported origin',403);
    if (request.method === 'GET' && Object.hasOwn(staticFiles,url.pathname)) {
      const [file, type] = staticFiles[url.pathname]; response.writeHead(200, { 'Content-Type': type }); response.end(fs.readFileSync(path.join(directory, file))); return;
    }
    if (request.method === 'GET' && url.pathname === '/favicon.ico') { response.writeHead(204); response.end(); return; }
    const provided=Buffer.from(request.headers['x-work-token']||'');
    if (provided.length!==token.length || !crypto.timingSafeEqual(provided,token))
      throw error('桌面会话已失效，请重新打开晓暮。',403);
    if (request.headers.origin!==undefined&&request.headers.origin!==origin)
      throw error('窗口来源校验失败，请从'+(mac?'菜单栏':'托盘')+'重新连接后台。',403);
    if (request.method === 'GET' && url.pathname === '/api/health') { send(200, { app:'daysill', version:process.env.DAYSILL_VERSION, pid:process.pid }); return; }
    if (request.method === 'GET' && url.pathname === '/api/ui') { send(200,ui); return; }
    if(settingsIssue&&url.pathname!=='/api/view'&&url.pathname!=='/api/ui')throw error(settingsIssue,409);
    if (request.method === 'GET' && url.pathname === '/api/setup') { send(200,withWorktrees(getSetup(loadProjects())));return; }
    if(request.method==='GET'&&url.pathname==='/api/ai'){send(200,withWorktrees(reviewer.status()));return;}
    if(request.method==='GET'&&url.pathname==='/api/outgoing'){send(200,reviewer.logs());return;}
    if (request.method === 'GET' && url.pathname === '/api/view') { send(200, view()); return; }
    if (request.method === 'GET' && url.pathname === '/api/evidence') { send(200, evidence(url.searchParams.get('key'),url.searchParams.has('full'))); return; }
    if (request.method === 'GET' && url.pathname === '/api/brief-evidence') { send(200,briefEvidence(url.searchParams.get('date'),url.searchParams.get('group'),url.searchParams.get('index'),url.searchParams.get('key'),url.searchParams.has('full')));return; }
    if (request.method !== 'POST') throw error('未找到这个入口。', 404);
    if (request.headers.origin !== origin) throw error('页面已过期，请重新打开。',403);
    const body = await readBody(request);
    if(url.pathname==='/api/attachment'){
      try{
        const reveal=body.reveal===true;
        const result=attachment(body.ticket,reveal);
        if(!reveal){send(200,result);return;}
        const child=spawn(mac?'/usr/bin/open':path.join(process.env.SystemRoot,'explorer.exe'),[mac?'-R':'/select,',result],
          {stdio:'ignore',windowsHide:false});
        await once(child,'spawn');
        send(200,{opened:true});return;
      }catch{throw error('附件不可用、已变化或预览已过期，请重新查看依据。');}
    }
    if(url.pathname==='/api/discover'){send(200,discoverProjects(body.sources,body.folder));return;}
    if(url.pathname==='/api/handoff'){send(200,handoff(body.key));return;}
    if(url.pathname==='/api/report'){
      const projects=loadProjects().filter(p=>body.project==='all'||inRepository(body.project,p.config.project.name));
      const date=day();
      const brief=composeBriefs(reviewer,projects).find(b=>b.date===date);
      let report;
      try{report=dailyReport(brief,projects,date,reviewer.settings.words,groupRepositories(gitViews(projects)));}
      catch{throw error('汇报未通过脱敏检查，请核对敏感词设置。');}
      if(!report)throw error('今天还没有可汇报的工作进展。');
      send(200,{report});return;
    }
    if(url.pathname==='/api/prompt'){
      const projects=loadProjects().filter(p=>body.project==='all'||inRepository(body.project,p.config.project.name));
      let prompt;
      try{prompt=promptFor(reviewActivity(projects,gitViews(projects),reviewer.settings.range??'smart'),'all',reviewer.settings.words);}
      catch(e){throw error(e.code==='sensitive_field'?e.message:'脱敏检查未通过，请核对敏感词替换表。');}
      if(!prompt)throw error('当前没有可复制的工作线索。',400);
      send(200,{prompt});return;
    }
    if (url.pathname === '/api/ui') { send(200,saveUi(body)); return; }
    if(url.pathname==='/api/git-directory'){send(200,await repositoryDirectory(body.project,body.open===true));return;}
    if(url.pathname==='/api/git-lines'){send(200,await repositoryLines(body.project));return;}
    if (url.pathname === '/api/git-refresh') {
      if(body.project!==undefined&&!gitJobs.has(body.project))throw error('请选择已接入的项目。');
      await refreshGit(true,body.project);
      send(200, view()); return;
    }
    const action = { '/api/setup':()=>configure(body), '/api/feedback': () => feedback(body), '/api/day': () => saveDay(body), '/api/refresh':()=>refresh(body.manual===true,false,body.project),
      '/api/ai/preview':()=>reviewer.prepare(body),
      '/api/ai':()=>{
        if(reviewJob.status==='running')throw error('请先停止正在进行的 AI 整理。',409);
        reviewer.confirm(body);clearAttachments();scheduleReview();
        reviewJob={status:'idle'};
        saveJson(jobFile,reviewJob);
        return view();
      },
      '/api/review/cancel':()=>{reviewAbort?.abort();return view();},
    }[url.pathname];
    if (!action) throw error('未找到这个入口。', 404);
    // Progress uses its project's exclusive lock + revision. Day preferences
    // have a separate revision. Neither should wait for unrelated collectors.
    if(url.pathname==='/api/feedback'||url.pathname==='/api/day'){send(200,action());return;}
    const job = writes.then(action); writes = job.catch(() => {});
    send(200, await job);
  } catch (problem) { send(problem.status || 500, { error: problem.status ? problem.message : '本机记录暂时无法读取，请稍后重试。' }); }
});
let closing=false;
function stop() {
  if (closing) return;
  closing=true;
  clearTimeout(trayTimer);
  clearTimeout(alarm);
  clearTimeout(scanTimer);
  reviewAbort?.abort();
  desktop.close();
  process.stdin.destroy();
  server.close();
  // WebView2 can leave a speculative socket open even after all requests finish.
  // Draft writes are acknowledged before the shell issues stop.
  server.closeAllConnections();
}
desktop.on('line', message=>{
  if(message==='resume'){requestWindow();scheduleReview();return;}
  if (message!=='stop') return;
  if (reviewJob.status==='running') process.stdout.write('busy\n');
  else {
    process.stdout.write('stopping\n');
    stop();
  }
});
// EOF also covers a desktop crash. Never leave an unaffiliated background service.
desktop.on('close',stop);
server.listen(0, '127.0.0.1', () => {
  if (closing) return;
  const port = server.address().port;
  origin = 'http://127.0.0.1:'+port;
  process.stdout.write(String(port)+'\n');
  refreshTray();
  if (projectConfigs.length) {
    reviewer.reconcile();
    collectNow(true);
    scheduleScan();
    scheduleReview();
  }
});
