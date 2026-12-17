import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import {realpathSync} from 'node:fs';
import {lstat} from 'node:fs/promises';
import { projectRoots } from '../project-scope.mjs';
import { hash, normalizePath } from '../work-record-reader.mjs';
import { findPathExecutable } from '../vendor/grow-loop/cli.mjs';

const run = promisify(execFile);
const fields = raw => raw.split('\0').filter(Boolean);
const key = file => process.platform === 'win32' ? file.toLowerCase() : file;
const gitPath=findPathExecutable(process.platform==='win32'?'git.exe':'git',process.cwd(),
  (process.env.PATH??'').split(path.delimiter).map(d=>d.replace(/^"(.*)"$/,'$1')).filter(d=>path.isAbsolute(d)));

// All paths come from the configured checkout or its own worktree registry.
// No shell, remote refresh, optional index write or command text in responses.
async function git(cwd, args, signal, input = '',excludePaths=false) {
  if(!gitPath)throw Object.assign(Error('Git unavailable'),{code:'ENOENT'});
  const command = run(gitPath, [
    '--no-optional-locks', ...(excludePaths?[]:['--literal-pathspecs']),
    '-c', 'core.fsmonitor=false', '-c', 'submodule.recurse=false', ...args
  ], { cwd, signal, windowsHide: true, encoding: 'utf8', timeout: 6500, maxBuffer: 16 * 1024 * 1024,
    // Git 2.44 rejects --no-lazy-fetch. Deny all transports even on versions
    // that ignore the newer environment switch (including partial clones).
    env: { ...process.env, GIT_TERMINAL_PROMPT:'0', GIT_NO_LAZY_FETCH:'1', GIT_ALLOW_PROTOCOL:'', LC_ALL:'C' } });
  command.child.stdin.on('error', () => {}); // A failed Git process may close its pipe first.
  command.child.stdin.end(input);
  return (await command).stdout;
}

function parseStatus(raw) {
  const records = fields(raw);
  const header = {};
  const files = [];
  for (let i = 0; i < records.length; i++) {
    const line = records[i];
    if (line.startsWith('# ')) {
      const split = line.indexOf(' ', 2);
      header[line.slice(2, split)] = line.slice(split + 1);
    } else if (line.startsWith('? ')) {
      files.push({ file: line.slice(2), xy: '??' });
    } else {
      // v2 records have a fixed prefix followed by a path which may contain spaces.
      const prefix = { '1': 8, '2': 9, u: 10 }[line[0]];
      if (!prefix) throw Error('Unexpected Git status record');
      const parts = line.split(' ');
      const entry = { file: parts.slice(prefix).join(' '), xy: parts[1] };
      if (line[0] !== 'u') entry.indexOid = parts[7];
      if (line[0] === '2') entry.from = records[++i];
      if (line[0] === 'u') entry.conflict = true;
      if (line[0] === '1' && parts[2] === 'N...' && /^100(644|755)$/.test(parts[5]) &&
          ['M.', '.M', 'A.'].includes(entry.xy)) {
        entry.mode = parts[5];
        if (entry.xy[1] === '.') entry.oid = parts[7];
      }
      files.push(entry);
    }
  }
  const head = header['branch.oid'];
  const branch = header['branch.head'];
  if (!head || !branch) throw Error('Missing branch state');
  const upstream = header['branch.upstream'];
  const counts = header['branch.ab']?.match(/^\+(\d+) -(\d+)$/);
  return { head, branch, upstream, files, stashCount:Number(header.stash||0), detached: branch === '(detached)',
    ahead: counts ? Number(counts[1]) : null, behind: counts ? Number(counts[2]) : null };
}

// Only suppress a one-sided change if the whole version, including its mode,
// matches a committed branch tip. Never discard staged work hidden by a later edit.
async function compareTips(cwd, tree, tips, signal) {
  const pending = tree.files.filter(entry => entry.mode);
  if (!pending.length) return;
  if (pending.length > 80 || pending.reduce((sum, entry) => sum + entry.file.length, 0) > 16000) {
    tree.incompleteComparison = true;
    return;
  }
  const modified = pending.filter(entry => !entry.oid);
  if (modified.length) {
    // Without -w this hashes files in memory. Avoid running clean filters.
    const oids = (await git(cwd, ['hash-object','--no-filters','--', ...modified.map(e => e.file)], signal)).trim().split(/\r?\n/);
    if (oids.length !== modified.length) throw Error('Missing Git hash');
    modified.forEach((entry, i) => { entry.oid = oids[i]; });
  }
  const candidates = tips.filter(tip => tip.oid !== tree.head);
  if (!candidates.length) return;
  if (candidates.length > 96) tree.incompleteComparison = true;
  const selected = candidates.slice(0, 96);
  const input = selected.flatMap(tip => pending.map(entry => tip.oid + ':' + entry.file + '\0')).join('');
  const blobs = fields(await git(cwd, ['cat-file','--batch-check=%(objectmode) %(objectname)','-Z'], signal, input));
  if (blobs.length !== selected.length * pending.length) throw Error('Incomplete Git comparison');
  const matches = selected.map((tip, index) => ({
    tip, same: pending.filter((entry, i) => blobs[index * pending.length + i] === entry.mode + ' ' + entry.oid)
  }));
  // Prefer one branch explaining the whole group over several partial matches.
  for (const { tip, same } of matches.sort((a,b) => b.same.length - a.same.length)) {
    for (const entry of same) entry.match ??= tip;
  }
}

async function commonDir(cwd, signal) {
  const [common, top] = (await git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir', '--show-toplevel'], signal)).trimEnd().split(/\r?\n/);
  if (!common || !top || path.relative(cwd, top)) throw Error('Not a checkout root');
  return key(realpathSync.native(common));
}

// A slow checkout must not consume the time allowed to read later checkouts.
// Limit concurrent processes, and collect every status before walking history.
async function forTrees(trees, inspect) {
  let next = 0;
  async function worker() {
    while (next < trees.length) await inspect(trees[next++]);
  }
  await Promise.all(Array.from({ length: Math.min(trees.length, 3) }, worker));
}

const timedOut = problem => problem?.killed || problem?.name === 'AbortError';

export function gitProblem(problem){
  const message=String(problem?.stderr||'');
  if(problem.code==='ENOENT')return '找不到 Git，请检查安装和 PATH 后重启晓暮';
  if(timedOut(problem))return 'Git 检查超时，请稍后刷新';
  if(/unknown (?:option|switch)|unrecognized option/i.test(message))return '本机 Git 不支持所需参数，请升级 Git';
  if(/dubious ownership|not owned by/i.test(message))return 'Git 拒绝访问，请核对仓库所有者';
  if(/transport .*not allowed|promisor remote|missing blob|bad object/i.test(message))return '本地 Git 对象不完整，已禁止联网补取';
  if(/permission denied|access denied/i.test(message)||problem.code==='EACCES')return '没有读取 Git 或仓库的权限';
  if(/not a git repository/i.test(message))return 'Git 无法识别该仓库，请核对工作树路径';
  if(problem.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER')return 'Git 输出过大，请检查改动范围';
  return '读取 Git 状态失败，请在项目目录检查 git status';
}

async function readCheckout(tree, common, previous, root) {
  const { cwd } = tree;
  for (let attempt = 0; attempt < 2; attempt++) {
    let step = '核对仓库';
    try {
      const signal = AbortSignal.timeout(15000);
      if (normalizePath(cwd)!==normalizePath(root) && await commonDir(cwd, signal) !== common) throw Error('Worktree belongs to another repository');
      step = '读取文件状态';
      const raw = await git(cwd, [
        'status', '--porcelain=v2', '--branch', '--ahead-behind', '--show-stash', '--untracked-files=all', '-z',
        ...(tree.paths?['--',...tree.paths]:[])
      ], signal,'',tree.excludePaths);
      Object.assign(tree, parseStatus(raw));
      // Read only the metadata of visible changes. Missing timestamps (e.g. deletes)
      // remain undated and must never silently fall into the older group.
      const changed=tree.files.filter(f=>!f.conflict&&(f.xy!=='??'||!isLocalArtifact(f.file)));
      for(let i=0;i<changed.length;i+=24){
        await Promise.all(changed.slice(i,i+24).map(async entry=>{
          try{
            const info=await lstat(path.join(cwd,entry.file));
            entry.mtime=info.mtimeMs;
            entry.size=info.size;
          }catch{ /* The file may have been removed since status. */ }
        }));
      }
      return;
    } catch (problem) {
      if (timedOut(problem) && attempt === 0) continue;
      tree.unavailable = true;
      tree.issue = step+'时出错。'+gitProblem(problem);
      const prior = previous?.trees.find(item => item.cwd === cwd && item.head === tree.head);
      if (prior) tree.lastGood = prior.unavailable ? prior.lastGood : {
        at: previous.checked_at, count: prior.files.length, matched: prior.files.filter(item => item.match).length
      };
      return;
    }
  }
}

// Keep the real upstream count. Only the evening prompt discounts commits
// reachable from the explicitly configured remote-tracking release ref.
async function compareAhead(tree, refs, targets, signal, hasRemote) {
  if(tree.detached||tree.head==='(initial)')return;
  const local=!tree.upstream;
  const paths=tree.paths||[];
  const source=refs.get('refs/heads/'+tree.branch);
  const base=refs.get(source?.upstream)?.oid;
  const range=(base||'@{upstream}')+'..'+tree.head;
  const revisions=local?[tree.head,'--not','--remotes']:[range];
  const history=(cmd,options)=>git(tree.cwd,[cmd,...options,...revisions,'--',...paths],signal,'',tree.excludePaths);
  async function count(){
    const n=(await history('rev-list',['--count'])).trim();
    if(!/^\d+$/.test(n))throw Error('Invalid count');
    return Number(n);
  }
  if(local){
    // No network request. A remote name alone does not prove a branch was pushed.
    if(!hasRemote)return;
    tree.localOnly=await count();
    if(!tree.localOnly||tree.localOnly>1024)return;
  }else{
    if(tree.ahead===null)return;
    if(tree.paths){
      tree.branchAhead=tree.ahead;
      tree.branchBehind=tree.behind;
      tree.behind=null;
    }
    if(!tree.ahead)return;
  }
  const rule=targets?.[tree.branch];
  const release=!local&&rule?.release&&source?.upstream==='refs/remotes/'+rule.upstream
    && tree.upstream===rule.upstream?rule.release:null;
  if(release)tree.release={branch:release};
  if(!local&&(tree.ahead>1024||source&&source.oid!==tree.head)){
    if(tree.paths)tree.ahead=await count();
    return;
  }
  // Subjects stay in the desktop snapshot. A NUL delimiter preserves spaces and tabs.
  const raw=await history('log',['--no-show-signature','--no-notes','--no-decorate','--no-patch','--format=%H%x00%ct%x00%s','-z','-n','1025']);
  const values=raw.split('\0');
  const times={},subjects={};
  for(let i=0;i<values.length-1;i+=3){
    const [id,seconds,subject]=values.slice(i,i+3);
    if(!/^\d+$/.test(seconds)||!/^[0-9a-f]{40,64}$/.test(id)||subject===undefined)throw Error('Invalid commit');
    times[id]=Number(seconds)*1000;
    subjects[id]=subject.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,180);
  }
  const commits=Object.keys(times);
  if(!local&&tree.paths)tree.ahead=commits.length;
  else if((local?tree.localOnly:tree.ahead)!==commits.length)return;
  tree.pendingCommits=commits;
  tree.commitTimes=times;
  tree.commitSubjects=subjects;
  const tip = release && refs.get('refs/remotes/' + release)?.oid;
  if (!tip || !commits.length) return;
  try {
    // Check the full graph, not path-simplified history or matching file contents.
    const remaining = await git(tree.cwd, ['rev-list',range,'^' + tip,'--'],signal);
    const pending = new Set(remaining.split(/\r?\n/).filter(Boolean));
    tree.release.head = tip;
    tree.release.included = commits.filter(id => !pending.has(id));
    tree.pendingCommits = commits.filter(id => pending.has(id));
  } catch { /* Without proof, keep all the reminders. */ }
}

async function compareCheckout(tree, tips, refs, targets, hasRemote) {
  if (tree.unavailable) return;
  const { cwd } = tree;
  const signal = AbortSignal.timeout(18000);
  try {
    await compareAhead(tree, refs, targets, signal, hasRemote);
  } catch {
    if (!tree.upstream) {
      if(tree.localOnly===undefined)tree.historyIssue='未能核实本机远端记录';
    }else if (tree.paths) {
      tree.ahead = null;
      tree.historyIssue = '未能按目录核实本地领先数';
    }
  }
  if (tree.detached) {
    try {
      const containing = await git(cwd, ['for-each-ref', '--count=1', '--format=%(refname)',
        '--contains=' + tree.head, 'refs/heads', 'refs/remotes'], signal);
      tree.unreferenced = !containing.trim();
    } catch (problem) {
      tree.historyIssue = timedOut(problem) ? '分支归属检查超时' : '分支归属检查失败';
    }
  }
  if (tips===false||!tree.files.some(entry => entry.mode)) return;
  try {
    if (tips) await compareTips(cwd, tree, tips, signal);
    else tree.compareIssue = '未能列出分支版本';
    if (tree.incompleteComparison) tree.compareIssue = '达到同版比对数量上限';
  } catch (problem) {
    tree.compareIssue = timedOut(problem) ? '同版比对超时' : '同版比对失败';
  }
}

const watchesFiles=task=>!['completed','cancelled','answered'].includes(task.stage)&&task.watch_files?.length;
export async function scanGit(root, previous, config, tasks=[]) {
  const scope=config?.scope?.modules?.length?config.scope:null;
  const allowed=config?.scope?projectRoots(config):null;
  const signal = AbortSignal.timeout(18000);
  const common = await commonDir(root, signal);
  const registry = await git(root, ['worktree', 'list', '--porcelain', '-z'], signal);
  const main=fields(registry)[0]?.slice('worktree '.length);
  const trees = registry.split('\0\0').filter(Boolean)
    .map(block => fields(block)).filter(block => !block.includes('bare'))
    .map(block => {
      const cwd = block.find(line => line.startsWith('worktree '))?.slice(9);
      if (!cwd || !path.isAbsolute(cwd)) throw Error('Invalid worktree path');
      const branch = block.find(line => line.startsWith('branch '))?.slice(7).replace(/^refs\/heads\//,'');
      const head = block.find(line => line.startsWith('HEAD '))?.slice(5);
      if(allowed&&!allowed.has(normalizePath(cwd)))return null;
      const linked=normalizePath(cwd)!==normalizePath(root);
      const label=linked&&path.basename(cwd)===path.basename(root)?path.basename(path.dirname(cwd)):path.basename(cwd);
      if(!scope||(scope.other_business&&linked))return {cwd,label,branch,head};
      const paths=[...scope.modules,...(linked?scope.shared_modules:[])];
      if(!paths.length||paths.some(part=>!/^[a-z0-9_-]+$/i.test(part)))throw Error('Invalid Git scope');
      if(scope.other_business)return {cwd,label,branch,head,paths:paths.map(p=>':(top,exclude,literal)'+p),excludePaths:true,scoped:true};
      return { cwd, label, branch, head, paths, scoped:true };
    }).filter(Boolean);
  if (!trees.length) throw Error('Empty worktree list');
  await forTrees(trees, tree => readCheckout(tree, common, previous, root));
  const needsTips=!!scope||!!config?.scope?.branch_prefixes?.length||tasks.some(watchesFiles);
  let tips=needsTips?undefined:false;
  const refs = new Map();
  if(needsTips||Object.keys(config?.scope?.release_targets||{}).length)try {
    const rows = await git(root, ['for-each-ref', '--sort=-committerdate', '--format=%(objectname)%09%(refname)%09%(upstream)',
      'refs/heads', 'refs/remotes'], AbortSignal.timeout(8000));
    const unique = new Map();
    for (const row of rows.trim().split(/\r?\n/)) {
      const [oid, name, upstream] = row.split('\t');
      if (!name || name.endsWith('/HEAD')) continue;
      refs.set(name, {oid, upstream});
      if(!needsTips)continue;
      if(scope?.branch_prefixes?.length){
        const branch=name.replace(/^refs\/(heads\/|remotes\/[^/]+\/)/,'').toLowerCase();
        const matchesScope=scope.branch_prefixes.some(prefix=>branch.startsWith(prefix.toLowerCase()));
        if(scope.other_business?matchesScope:!matchesScope)continue;
      }
      if (!unique.has(oid) || name.startsWith('refs/heads/')) {
        unique.set(oid, { oid, local: name.startsWith('refs/heads/'), branch: name.replace(/^refs\/(heads|remotes)\//, '') });
      }
    }
    if(needsTips)tips = [...unique.values()].sort((a,b) => Number(b.local) - Number(a.local));
  } catch { /* File status remains useful without branch comparisons. */ }
  const unbound=trees.filter(t=>!t.unavailable&&!t.detached&&!t.upstream&&t.head!=='(initial)');
  let hasRemote=false;
  if(unbound.length){
    try{hasRemote=!!(await git(root,['remote'],AbortSignal.timeout(6500))).trim();}
    catch{for(const t of unbound)t.historyIssue='未能读取远端配置';}
  }
  await forTrees(trees, tree => compareCheckout(tree, tips, refs, config?.scope?.release_targets,hasRemote));
  for (const tree of trees) tree.incompleteComparison = Boolean(tree.historyIssue || tree.compareIssue);
  return { checked_at: new Date().toISOString(), repoKey: hash(common), primary:!!main&&normalizePath(root)===normalizePath(main), trees };
}

// Only compute line counts for an opened panel, never during collection.
// HEAD includes staged + unstaged net changes, excluding untracked files.
export async function diffStat(tree){
  if(tree.unavailable||!tree.files.some(f=>f.xy!=='??')||tree.files.some(f=>f.conflict))return null;
  try{
    const base=tree.head==='(initial)'?'--cached':tree.head;
    const raw=await git(tree.cwd,['diff','--no-ext-diff','--no-textconv','--shortstat',base,'--',...(tree.paths||[])],
      AbortSignal.timeout(6500),'',tree.excludePaths);
    const added=Number(raw.match(/(\d+) insertion/)?.[1]||0);
    const removed=Number(raw.match(/(\d+) deletion/)?.[1]||0);
    return added||removed?{added,removed}:null;
  }catch{return null;}
}

// Reminders for the same repository survive a date change and a WebView restart.
// File names, commit messages and absolute paths never enter the UI preference file.
export function reminderSignatures(git){
  const result={};
  if(!git.repoKey||git.failed_at||git.unavailable)return result;
  for(const slot of ['check','trees','local']){
    const parts=[];
    for(const t of git.trees){
      if(t.unavailable)continue;
      const value=slot==='check'?t.changeSignature:
        (slot==='local'?t.localOnly:t.ahead)&&[t.head,t.upstream,t.pendingCommits??(t.localOnly??t.ahead)];
      if(value)parts.push([t.worktreeId,t.branch,value]);
    }
    if(parts.length)result[slot]=hash(JSON.stringify(parts));
  }
  return result;
}

// Git never changes a task. Only filtered counts and relative paths may enter a review.
export function describeGit(snapshot, project) {
  if (!snapshot || !project) return null;
  const watched = new Map();
  for (const task of project.state.tasks) {
    if (!watchesFiles(task)) continue;
    for (const file of task.watch_files || []) {
      const relative = key(path.relative(project.config.project.path, file).replaceAll('\\','/'));
      if (!watched.has(relative)) watched.set(relative, new Set());
      watched.get(relative).add(task);
    }
  }
  const generic=watched.size===0;
  // Only the tracker has evidence that a watched file actually changed.
  // Match its absolute path so an old copy in a linked checkout stays quiet.
  const lastChange = new Map();
  if (watched.size) {
    for (const row of project.state.history || []) {
      if (row.kind !== 'scan') continue;
      for (const change of row.changes || []) {
        if (change.kind === 'artifact_changed' && change.file)
          lastChange.set(normalizePath(change.file), Date.parse(row.at));
      }
    }
  }
  const trees = snapshot.trees.map(({ files, cwd, paths, ...tree }) => {
    tree.worktreeId=hash(normalizePath(cwd));
    if (tree.unavailable) return tree;
    const entries = [];
    const other = new Map();
    const versions=[];
    for (const {file, xy, from, match, conflict,mtime,size,indexOid} of files) {
      const owners = [...new Set([...(watched.get(key(file)) || []), ...(from && watched.get(key(from)) || [])])];
      const untracked = xy === '??';
      if (untracked && !owners.length && (file.endsWith('/') || isLocalArtifact(file))) {
        const folder = file.includes('/') ? file.split('/')[0] + '/' : '根目录';
        other.set(folder, (other.get(folder) || 0) + 1);
        continue;
      }
      const paused = owners.filter(task => task.paused_actions.includes('commit'));
      const commonFile=project.config.scope?.shared_modules?.includes(file.split('/')[0]);
      const group = conflict || generic ? 'check' : match ? 'matched' : !owners.length ? (commonFile?'common':'unassigned')
        : paused.length === owners.length ? 'paused' : owners.length > 1 ? 'shared' : 'check';
      const changedAt = generic ? mtime : group === 'check' && !conflict
        ? lastChange.get(normalizePath(path.join(cwd,file))) ?? (from ? lastChange.get(normalizePath(path.join(cwd,from))) : undefined)
        : undefined;
      if(group==='check'&&!conflict)versions.push([file,xy,from,indexOid,mtime,size,changedAt]);
      entries.push({ file, xy, from, conflict, group, changedAt,
        match: match && { branch: match.branch, commit: match.oid.slice(0,10) },
        tasks: owners.map(task => ({ title: task.title, paused: paused.includes(task) })) });
    }
    return { ...tree, generic, entries, changeSignature:versions.length?hash(JSON.stringify(versions)):null,
      other: [...other].map(([folder, count]) => ({ folder, count })),
      untracked: files.filter(f => f.xy === '??').length,
      tracked: files.filter(f => f.xy !== '??').length };
  });
  return { project: project.state.project.name, checked_at: snapshot.checked_at, repoKey: snapshot.repoKey, primary:snapshot.primary,trees };
}

function isLocalArtifact(file){
  return /(?:^|\/)(?:node_modules|__pycache__|\.cache|\.next|\.gradle|dist|target|out|obj|build|coverage|\.vs|bin\/(?:debug|release))\//i.test(file)
    || /\.(?:log|class|py[co]|obj|o|pdb|exe|dll|so|dylib|jar|war|tmp|bak|xlsx?|pptx?|pdf|png|jpe?g|gif|webp|zip|rar|7z|gz|docx?)$/i.test(file);
}

// Group the display only. A checkout's data, review grant and model input
// always stay scoped to its original directory. Never match a remote URL or name.
export function groupRepositories(checks){
  const repos=new Map();
  for(const check of checks){
    const id=check.repoKey||'directory:'+check.project;
    if(!repos.has(id))repos.set(id,[]);
    repos.get(id).push(check);
  }
  return [...repos.values()].map(parts=>{
    const main=parts.find(g=>g.primary)||parts[0];
    const members=parts.map(g=>g.project);
    if(parts.length===1)return {...main,members};
    const trees=new Map();
    for(const part of parts)for(const tree of part.trees){
      const prior=trees.get(tree.worktreeId);
      if(!prior||prior.unavailable||part===main&&!tree.unavailable)trees.set(tree.worktreeId,tree);
    }
    return {...main,members,trees:[...trees.values()],
      has_activity:parts.some(p=>p.has_activity),scanning:parts.some(p=>p.scanning),
      scoped:parts.some(p=>p.scoped),failed_at:parts.find(p=>p.failed_at)?.failed_at||null,
      failure:parts.find(p=>p.failure)?.failure,
      checked_at:parts.map(p=>p.checked_at).filter(Boolean).sort()[0]};
  });
}
