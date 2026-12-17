import {bridge,mac,localPath,pathKey} from './platform.js';
const $=selector=>document.querySelector(selector);
const pathHint=mac?'请提供以 / 开头的本机项目目录。':'请提供带盘符的本机项目目录。';

// Keep the original project indices so the form always submits individual
// IDs. Group only checkouts whose repository identity Git actually confirmed.
export function worktreeGroups(rows,choice,escape){
  const groups=new Map();
  for(const p of rows){
    const id=p.repository||p;
    if(!groups.has(id))groups.set(id,[]);
    groups.get(id).push(p);
  }
  return [...groups.values()].map(parts=>{
    if(parts.length===1)return choice(parts[0]);
    parts.sort((a,b)=>Number(b.primary)-Number(a.primary));
    const repo=parts[0].name;
    return `<div class="tree-family"><label class="tree-header"><input type="checkbox" data-family>
      <strong>${escape(repo)}</strong><small>${parts.length} 个目录</small></label>
      ${parts.map(p=>choice(p,repo)).join('')}</div>`;
  }).join('');
}

// Include folded sections, never disabled projects. A bulk selection is a
// draft until the user confirms it, just like individual checkboxes.
export function selectionBar(container,selector,onChange){
  const inputs=[...container.querySelectorAll(selector)];
  const boxes=inputs.filter(b=>!b.disabled);
  const bar=container.querySelector('.selection-bar');
  const initial=boxes.map(b=>b.checked);
  bar.hidden=!boxes.length;
  bar.innerHTML='<span role="status"></span><button class="text-button" type="button">全选</button><button class="text-button" type="button">取消全选</button><button class="text-button" type="button">恢复原选</button>';
  const [all,none,reset]=bar.querySelectorAll('button');
  const recent=document.createElement('button');
  recent.className='text-button';recent.type='button';recent.textContent='选近 7 天';
  recent.title='勾选最近 7 天有活动的匹配目录，保留已有选择';
  all.before(recent);
  const list=bar.nextElementSibling;
  const filter=document.createElement('input');
  filter.type='search';
  filter.className='project-filter';
  filter.placeholder=selector==='[data-project]'?'搜索仓库或路径':'搜索授权项目';
  filter.setAttribute('aria-label',filter.placeholder);
  if(inputs.length>1)bar.before(filter);
  const groups=[...list.querySelectorAll('details')];
  let folded=null;
  const matches=()=>boxes.filter(b=>!b.closest('label').hidden);
  const families=[...list.querySelectorAll('.tree-family')].map(node=>{
    const parent=node.querySelector('[data-family]');
    const children=[...node.querySelectorAll(selector)];
    const available=()=>children.filter(b=>!b.disabled&&!b.closest('label').hidden);
    parent.onchange=()=>{
      for(const child of available())child.checked=parent.checked;
      update();onChange(boxes);
    };
    return ()=>{
      const visible=available(),n=visible.filter(b=>b.checked).length;
      node.hidden=children.every(b=>b.closest('label').hidden);
      parent.checked=!!n&&n===visible.length;
      parent.disabled=!visible.length;
      parent.indeterminate=n>0&&n<visible.length;
      node.querySelector('.tree-header small').textContent=n+' / '+visible.length+' 个目录';
    };
  });
  const empty=document.createElement('p');
  empty.className='local-note';empty.hidden=true;empty.textContent='没有找到匹配的项目。';
  list.append(empty);
  function update(){
    families.forEach(updateFamily=>updateFamily());
    const n=boxes.filter(b=>b.checked).length;
    const shown=matches(),search=!!filter.value.trim();
    bar.querySelector('span').textContent='已选 '+n+' / '+boxes.length+(search?' · 匹配 '+shown.length:'');
    all.textContent=search?'全选匹配':'全选';
    none.textContent=search?'清除匹配':'取消全选';
    all.disabled=shown.every(b=>b.checked);
    none.disabled=shown.every(b=>!b.checked);
    recent.hidden=!shown.some(b=>b.hasAttribute('data-recent'))||shown.every(b=>b.hasAttribute('data-recent'));
    recent.disabled=!shown.some(b=>!b.checked&&b.hasAttribute('data-recent'));
    if(bar.querySelector('#batch-select'))bar.querySelector('#batch-select').hidden=search;
    reset.hidden=!boxes.some((b,i)=>b.checked!==initial[i]);
  }
  filter.oninput=()=>{
    const q=filter.value.trim().toLowerCase().replaceAll('\\','/');
    if(q&&!folded)list.style.minHeight=list.clientHeight+'px';
    if(!q)list.style.minHeight='';
    for(const b of inputs){
      const label=b.closest('label');
      const text=[label.textContent,label.querySelector('.dir')?.title,label.closest('.tree-family')?.querySelector('strong')?.textContent].join(' ');
      label.hidden=!text.toLowerCase().replaceAll('\\','/').includes(q);
    }
    if(q&&!folded)folded=groups.map(group=>group.open);
    groups.forEach((group,i)=>{
      group.hidden=!group.querySelector('label:not([hidden])');
      if(folded)group.open=q?!group.hidden:folded[i];
    });
    if(!q)folded=null;
    for(const h of list.querySelectorAll('h3'))h.hidden=!!q;
    empty.hidden=!q||inputs.some(b=>!b.closest('label').hidden);
    list.scrollTop=0;
    update();
  };
  function set(value){
    if(value===null)boxes.forEach((b,i)=>b.checked=initial[i]);
    else for(const b of matches()){
      if(value==='recent'){if(b.hasAttribute('data-recent'))b.checked=true;}
      else b.checked=value;
    }
    container.closest('dialog').dataset.edited='yes';
    update();
    onChange(boxes);
  }
  all.onclick=()=>set(true);
  recent.onclick=()=>set('recent');
  none.onclick=()=>set(false);
  reset.onclick=()=>set(null);
  boxes.forEach(b=>b.addEventListener('change',update));
  update();
  return update;
}

export function detectionSummary(before,after){
  const present=rows=>new Map(rows.filter(t=>t.problem!=='source_missing').map(t=>[t.id,t]));
  const old=present(before),now=present(after);
  const changes=[];
  const added=[...now.keys()].filter(id=>!old.has(id)).length;
  const lost=[...old.keys()].filter(id=>!now.has(id)).length;
  const changed=[...now].filter(([id,t])=>old.has(id)&&(old.get(id).fingerprint!==t.fingerprint||
    old.get(id).problem!==t.problem)).length;
  if(added)changes.push('新增 '+added+' 个');
  if(lost)changes.push('少了 '+lost+' 个');
  if(changed)changes.push(changed+' 个有变化');
  return changes.join('，')||'检测完成，暂无变化';
}
export async function openSetup({api,openDialog,escape,icon,picker,formatTime,apply,directoryLabel}){
  openDialog('项目与来源','<p class="empty">正在检查本机来源…</p>');
  const modal=$('#dialog'),body=$('#dialog-body');
  const setup=await api('/api/setup');
  if(!modal.open||$('#dialog-title').textContent!=='项目与来源')return;

  const problem=setup.sourceProblems;
  let tools=setup.tools;
  const selected=new Set(tools.filter(t=>t.selected).map(t=>t.id));
  // Keep the saved selection separate from the edits so the last project can be disabled.
  const projects=new Map(setup.projects.map(p=>[pathKey(p.path),{...p}]));
  const stopped=new Set(setup.projects.filter(p=>!p.enabled).map(p=>pathKey(p.path)));
  const hadProjects=setup.projects.some(p=>p.enabled);
  let busy=false,waiting='',batch=new Set(),report='',historyDays=15;
  const names=ids=>ids.map(id=>tools.find(t=>t.id===id)?.name).filter(Boolean).join(' · ');
  function issueMessage(text){
    const node=$('#setup-error');
    if(node){node.textContent=text;node.hidden=!text;}
  }
  function sourceStep(){
    $('#dialog-title').textContent='项目与来源';
    const visible=tools.filter(t=>t.problem!=='source_missing'||selected.has(t.id)||t.selected);
    const absent=tools.filter(t=>!visible.includes(t));
    function choice(t){
      const name=t.name;
      const checked=selected.has(t.id);
      const status=t.problem?problem[t.problem]||'部分记录不可读':t.last?t.count+' 段会话':
        t.kind||'已找到记录位置';
      return `<label class="setup-choice">
        <input type="checkbox" data-tool="${t.id}" ${checked?'checked':''} ${t.problem==='source_missing'&&!t.selected?'disabled':''}>
        <span><b>${escape(name)}</b><small>${escape(status)}${t.last&&!t.problem?' · '+escape(formatTime(t.last)):''}</small></span></label>`;
    }
    body.innerHTML=`<div class="setup">
      <p class="hint">选择要在本机读取的记录。查找项目会读取索引或会话开头，确认项目后才采集。AI 整理单独授权。</p>
      <div class="cli-heading"><h3>本机记录来源 · ${visible.length}</h3><button id="sources-reload" class="text-button">检测记录来源</button></div>
      <small id="detection-result" class="scan-result" role="status"></small>
      ${visible.length?`<div class="setup-options source-options">${visible.map(choice).join('')}</div>`:
        '<p class="hint">还没找到记录，也可以直接扫描 Git 仓库。</p>'}
      ${absent.length?`<details class="more-sources"><summary>${icon('chevron')} 未找到记录目录 · ${absent.length}</summary>
        <div class="setup-options">${absent.map(choice).join('')}</div></details>`:''}
      <button class="workspace-scan secondary" id="pick-workspace">${icon('branch')} 扫描 Git 仓库</button>
      <p class="hint setup-tip">也可以不选来源，只查 Git。</p>
      <p id="setup-error" role="status" hidden></p>
      <div class="dialog-actions"><button class="text-button" id="manual">直接选目录</button>
        <button id="discover" class="primary">查找会话项目 ${icon('chevron')}</button></div></div>`;
    const find=$('#discover');
    $('#sources-reload').onclick=async()=>{
      const page=body.querySelector('.setup');
      $('#sources-reload').textContent='检测中…';
      $('#detection-result').textContent='';
      page.inert=true;
      try{
        const next=await api('/api/setup');
        if(!modal.open||!page.isConnected)return;
        if(next.revision!==setup.revision)return issueMessage('设置已更新，请重新打开。');
        const result=detectionSummary(tools,next.tools);
        tools=next.tools;
        sourceStep();
        $('#detection-result').textContent=result+'，原勾选已保留';
        $('#sources-reload').focus({preventScroll:true});
      }catch(e){if(page.isConnected)issueMessage(e.message);}
      finally{page.inert=false;if(page.isConnected)$('#sources-reload').textContent='检测记录来源';}
    };
    function update(){
      find.disabled=busy||!selected.size;
      find.firstChild.textContent=busy?'查找中… ':selected.size?'查找会话项目 ':'先选择来源 ';
    }
    body.querySelectorAll('[data-tool]').forEach(el=>el.onchange=()=>{
      if(el.checked)selected.add(el.dataset.tool);else selected.delete(el.dataset.tool);
      update();
    });
    update();
    $('#manual').onclick=()=>projectStep(false);
    $('#pick-workspace').onclick=()=>{projectStep(false);pick('scan');};
    find.onclick=()=>discover();
    modal.scrollTop=0;
  }
  function pick(mode){
    if(waiting||busy||!bridge)return;
    waiting=mode;
    bridge.postMessage('choose-project');
  }
  async function discover(folder){
    if(busy)return;
    if(folder!==undefined&&!folder)return issueMessage('请先选择工作目录。');
    busy=true;
    const page=body.querySelector('.setup');
    page.querySelectorAll('input,button').forEach(el=>el.disabled=true);
    page.querySelector(folder?'#scan-path':'#discover').textContent='查找中…';
    try{
      const result=await api('/api/discover',{sources:[...selected],folder});
      if(!page.isConnected||!modal.open)return;
      batch=new Set();
      for(const row of result.projects){
        const key=pathKey(row.path),old=projects.get(key);
        projects.set(key,{...old,...row,name:old?.name||row.name,enabled:old?.enabled??false});
        if(folder&&!old?.enabled&&!stopped.has(key))batch.add(key);
      }
      for(const t of tools)if(selected.has(t.id))t.problem=result.issues[t.id];
      report=folder?`找到 ${result.projects.length} 个仓库${result.skipped?'，跳过 '+result.skipped+' 个不可读目录':''}`:'';
      busy=false;
      projectStep(true);
    }catch(e){
      busy=false;
      if(!page.isConnected||!modal.open)return;
      if(folder)projectStep(false);
      else sourceStep();
      issueMessage(e.message);
    }
  }
  function projectStep(scanned){
    $('#dialog-title').textContent='选择回顾项目';
    const issues=tools.filter(t=>selected.has(t.id)&&t.problem).map(t=>t.name+' · '+(problem[t.problem]||'部分记录不可读'));
    const rows=[...projects.values()];
    const group=(label,items,fold=false)=>{
      if(!items.length)return '';
      const choices=worktreeGroups(items,(p,repo)=>{
        const source=[p.branch|| (p.git?'Git':''),names(p.tools||[]),p.updated?formatTime(p.updated):''].filter(Boolean).join(' · ');
        const title=repo?(p.primary?'主目录':'工作树 · '+p.name):setup.projects.some(q=>q.path===p.path)?directoryLabel(p.name):p.name;
        const directory=p.path.length>48?p.path.slice(0,3)+'…'+p.path.slice(-40):p.path;
        return `<label class="setup-choice">
          <input type="checkbox" data-project="${rows.indexOf(p)}" ${p.updated>=Date.now()-7*86400000?'data-recent':''} ${p.enabled?'checked':''}>
          <span><b>${escape(title)}</b><small class="dir" title="${escape(p.path)}">${escape(directory)}</small>
          ${source?`<small>${escape(source)}</small>`:''}</span></label>`;
      },escape);
      return fold?`<details><summary>${icon('chevron')} ${label} · ${items.length}</summary>${choices}</details>`:
        `<h3>${label} · ${items.length}</h3>${choices}`;
    };
    const cutoff=Date.now()-30*86400000;
    const saved=new Set(setup.projects.filter(p=>p.enabled).map(p=>pathKey(p.path)));
    const wasSaved=p=>saved.has(pathKey(p.path));
    const pending=rows.filter(p=>!p.enabled&&!wasSaved(p)&&!stopped.has(pathKey(p.path)));
    const current=p=>batch.has(pathKey(p.path))||!batch.size;
    const list=group('未接入 · 最近的仓库',pending.filter(p=>current(p)&&p.git&&p.updated>=cutoff))+
      group('未接入 · 较早的仓库',pending.filter(p=>current(p)&&p.git&&!(p.updated>=cutoff)),true)+
      group('本次添加',rows.filter(p=>p.enabled&&!wasSaved(p)))+
      group('已接入的目录',rows.filter(wasSaved))+
      group('未接入 · 其他仓库',pending.filter(p=>!current(p)&&p.git),true)+
      group('未接入 · 会话目录',pending.filter(p=>!p.git),rows.some(p=>p.git))+
      group('已停用',rows.filter(p=>!p.enabled&&stopped.has(pathKey(p.path))),true);
    body.innerHTML=`<div class="setup">
      <p class="hint">${selected.size?escape(names([...selected]))+' · 同仓子目录一并读取，独立仓库和工作树单独选择。':'只查看本机 Git 变更，不读取会话。'}</p>
      ${selected.size?`<div class="setup-history">新项目首次读取本机记录${picker('setup-history','新项目首次读取本机记录',
        [1,3,7,15].map(n=>[String(n),n===1?'仅今天':'近 '+n+' 天']),String(historyDays))}</div>`:''}
      <div class="manual-path"><input id="manual-path" type="text" placeholder="粘贴或选择本机目录" aria-label="本机项目路径"><button class="secondary" id="add-path">选择文件夹</button><button class="secondary" id="scan-path">扫描仓库</button></div>
      <p class="hint" id="scan-hint" role="status"></p>
      <div class="selection-bar"></div>
      <div class="project-options">${list||`<p class="setup-empty">${scanned?'没有找到匹配项目，可换目录或直接添加。':'选择一个项目，或扫描多个仓库所在的工作区。'}</p>`}</div>
      <p class="hint">${hadProjects&&tools.some(t=>t.selected!==selected.has(t.id))?'更改来源后，已授权的项目需要重新预览才能继续 AI 整理。':'全选含折叠目录。停采后保留本机记录。'}</p>
      ${issues.length?`<p class="hint setup-tip">${escape(issues.join('　'))}</p>`:''}
      <p id="setup-error" role="status" hidden></p>
      <div class="dialog-actions"><button id="previous" class="text-button">返回来源</button>
        <button id="apply-projects" class="primary"></button></div></div>`;
    const save=$('#apply-projects'),input=$('#manual-path');
    if($('#setup-history'))$('#setup-history').onchange=event=>{historyDays=Number(event.target.previousElementSibling.value);};
    const syncSelection=selectionBar(body,'[data-project]',boxes=>{
      for(const el of boxes)rows[Number(el.dataset.project)].enabled=el.checked;
      update();
    });
    const bulk=batch.size&&batch.size<rows.length?document.createElement('button'):null;
    if(bulk){
      bulk.id='batch-select';bulk.className='text-button';
      body.querySelector('.selection-bar span').after(bulk);
    }
    const chosen=()=>[...body.querySelectorAll('[data-project]:checked')].map(el=>rows[Number(el.dataset.project)]);
    function update(){
      const count=chosen().length;
      const pasted=!!input.value.trim();
      save.textContent=busy?'正在保存…':count?'确认接入 '+count+' 个目录':hadProjects&&!pasted?'停止全部采集':'请选择项目';
      save.disabled=busy||(!count&&(!hadProjects||pasted));
      $('#scan-hint').textContent=pasted?'点「添加」勾选路径。保存只接入已勾选的目录。':
        report||'扫描当前目录和两层子目录，找到仓库即停止向下查找。';
      if(bulk)bulk.textContent=[...batch].every(k=>projects.get(k).enabled)?'清除本次':'选本次 '+batch.size+' 个';
    }
    body.querySelectorAll('[data-project]').forEach(el=>el.onchange=()=>{rows[Number(el.dataset.project)].enabled=el.checked;update();});
    update();
    if(bulk)bulk.onclick=()=>{
      modal.dataset.edited='yes';
      const enable=[...batch].some(k=>!projects.get(k).enabled);
      for(const k of batch)projects.get(k).enabled=enable;
      body.querySelectorAll('[data-project]').forEach(el=>el.checked=rows[Number(el.dataset.project)].enabled);
      syncSelection();
      if(enable)body.querySelectorAll('.project-options details').forEach(d=>{if(d.querySelector('input:checked'))d.open=true;});
      update();
    };
    $('#previous').onclick=()=>{batch.clear();report='';for(const [key,p] of projects)if(p.tools&&!p.enabled&&!setup.projects.some(item=>pathKey(item.path)===key))projects.delete(key);sourceStep();};
    input.oninput=()=>{issueMessage('');$('#add-path').textContent=input.value.trim()?'添加':'选择文件夹';update();};
    input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('#add-path').click();}};
    $('#add-path').onclick=()=>{
      if(input.value.trim())addPath(input.value.trim().replace(/^"|"$/g,''));
      else pick('add');
    };
    $('#scan-path').onclick=()=>input.value.trim()?discover(input.value.trim().replace(/^"|"$/g,'')):pick('scan');
    save.onclick=async()=>{
      const paths=chosen().map(p=>p.path);
      const pasted=input.value.trim();
      busy=true;update();
      body.querySelectorAll('input,button').forEach(el=>el.disabled=true);
      try{
        await apply({revision:setup.revision,sources:[...selected],paths,historyDays});
        modal.close();
      }catch(e){
        busy=false;projectStep(scanned);
        const retry=$('#manual-path');
        if(pasted){retry.value=pasted;retry.oninput();retry.focus();}
        issueMessage(e.message);
      }
    };
    modal.scrollTop=0;
  }
  function addPath(raw){
    if(!localPath(raw))return issueMessage(pathHint);
    const key=pathKey(raw);
    const project=projects.get(key)??{path:raw,name:raw.split(/[\\/]/).filter(Boolean).at(-1)};
    project.enabled=true;projects.set(key,project);
    projectStep(false);
    body.querySelector('[data-project="'+[...projects.keys()].indexOf(key)+'"]')?.scrollIntoView({block:'nearest'});
  }
  function folder(event){
    if(!waiting||event.data?.type!=='daysill-folder')return;
    const command=waiting;waiting='';
    if(event.data.unavailable&&$('#manual-path')){
      issueMessage('系统暂时无法打开文件夹选择器，请在上方粘贴项目路径。');
      $('#manual-path').focus();
      return;
    }
    if(event.data.path&&$('#manual-path')){
      if(command==='scan')discover(event.data.path);
      else addPath(event.data.path);
    }
  }
  bridge?.addEventListener('message',folder);
  modal.addEventListener('close',()=>bridge?.removeEventListener('message',folder),{once:true});
  sourceStep();
}
