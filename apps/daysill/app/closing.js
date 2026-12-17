// The evening page and the Windows tray use the same grouping and dismissal rules.
export function gitBranch(tree){
  return tree.branch && !tree.detached ? tree.branch : tree.label+(tree.head?' · HEAD '+tree.head.slice(0,8):'');
}

// A branch without a detailed commit list still has a meaningful ahead count.
function promptBranches(git,seen,happenedToday,local=false){
  const branches=new Map();
  for(const tree of git.trees){
    const count=local?tree.localOnly:tree.ahead;
    if(!count||tree.unavailable)continue;
    if(!tree.pendingCommits){
      branches.set(tree,{count,today:null,ids:[]});
      continue;
    }
    const pending=tree.pendingCommits.filter(id=>{
      const key=(git.repoKey||git.project)+'/'+id;
      if(seen.has(key))return false;
      seen.add(key);
      return true;
    });
    if(pending.length)branches.set(tree,{count:pending.length,ids:pending,
      today:pending.filter(id=>happenedToday(tree.commitTimes?.[id])).length});
  }
  return branches;
}
export function gitReminders(repositories,foldedChecks,happenedToday){
  const isEarlier=item=>earlierChange(item,happenedToday);
  const rows=[];
  const seen=new Set();
  const failures=new Map();
  for(const git of repositories){
    if(git.unavailable||!git.failed_at)continue;
    const reason=git.failure||'读取 Git 状态失败';
    if(!failures.has(reason))failures.set(reason,[]);
    failures.get(reason).push(git.project);
  }
  for(const git of repositories){
    if(git.unavailable)continue;
    const trees=git.trees||[];
    const entries=trees.flatMap(t=>t.entries||[]);
    const ask=(text,kind='trees',urgent=false,files=null,branches=null,slot=kind,affected=null)=>{
      const key=JSON.stringify([git.project,kind,urgent?text:slot]);
      const foldKey=git.repoKey+'-'+slot;
      const signature=git.signatures?.[slot];
      const folded=!urgent&&!!signature&&foldedChecks.get(foldKey)===signature;
      const older=!urgent&&!!files?.length&&files.every(isEarlier);
      const today=files?.some(f=>happenedToday(f.changedAt))||!!branches&&[...branches.values()].some(b=>b.today>0);
      rows.push({project:git.project,key,kind,foldKey,signature,folded,text,urgent,today,files,branches,slot,git,older,affected,at:git.checked_at,active:git.has_activity});
    };
    if(git.failed_at){
      const reason=git.failure||'读取 Git 状态失败';
      const affected=failures.get(reason);
      if(affected?.[0]===git.project){
        ask((affected.length>1?affected.length+' 个项目 · ':'')+reason,'trees',true,null,null,'failure',affected.length>1?affected:null);
      }
    }else if(trees.some(t=>t.unavailable||t.incompleteComparison)){
      ask('部分 Git 状态没有查全，点开查看原因','trees',true);
    }
    if(git.failed_at||!git.checked_at)continue;
    const conflicts=entries.filter(x=>x.conflict);
    const checks=trees.flatMap(t=>(t.entries||[]).filter(x=>x.group==='check'&&!x.conflict&&(t.generic||happenedToday(x.changedAt))));
    if(conflicts.length)ask(`${conflicts.length} 个文件仍有合并冲突`,'check',true,conflicts);
    if(trees.some(t=>t.detached&&!t.unavailable))ask('当前有工作树处于游离 HEAD，请核对分支','trees',true);
    if(checks.length){
      const today=checks.filter(x=>happenedToday(x.changedAt)).length;
      const older=checks.filter(isEarlier).length;
      const unknown=checks.length-today-older;
      const label=[today&&'今天 '+today+' 个',unknown&&unknown+' 个时间未知',older&&'更早 '+older+' 个'].filter(Boolean).join(' · ');
      ask('未提交改动 · '+label,'check',false,checks);
    }
    const ahead=promptBranches(git,seen,happenedToday);
    if(ahead.size){
      const values=[...ahead.values()];
      const count=values.reduce((n,v)=>n+v.count,0);
      const today=values.reduce((n,v)=>n+(v.today||0),0);
      const when=values.some(v=>v.today===null)?'部分日期未核实':'今天 '+today+' 笔'+(count>today?'，此前 '+(count-today)+' 笔':'');
      ask(`本地领先 ${count} 笔提交 · ${when}`,'trees',false,null,ahead);
    }
    const local=promptBranches(git,seen,happenedToday,true);
    if(local.size){
      const count=[...local.values()].reduce((n,v)=>n+v.count,0);
      const label=local.size===1?gitBranch(local.keys().next().value):local.size+' 个分支';
      ask(label+' 未设上游 · '+count+' 笔仅见于本机','trees',false,null,local,'local');
    }
  }
  return rows.sort((a,b)=>Number(b.urgent)-Number(a.urgent)||Number(b.today)-Number(a.today)||
    Number(b.kind==='trees')-Number(a.kind==='trees')||Number(b.active)-Number(a.active));
}
export function earlierChange(item,happenedToday){
  return Number.isFinite(item.changedAt)&&item.changedAt<Date.now()&&!happenedToday(item.changedAt);
}

export function closingGaps(briefs,include=()=>true){
  const rows=[],seen=new Set();
  for(const brief of briefs){
    brief.gaps.forEach((gap,index)=>{
      if(!gap.closing||!include(brief,gap))return;
      const key=gap.task_keys[0];
      if(seen.has(key))return;
      seen.add(key);
      rows.push({brief,gap,index});
    });
  }
  return rows;
}
