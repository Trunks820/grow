import {selectionBar,worktreeGroups,detectionSummary} from './setup.js';
import {mac} from './platform.js';
const $=q=>document.querySelector(q);
function skippedProjects(check,escape){
  const groups=new Map();
  for(const {name,reason} of check.skipped){
    if(!groups.has(reason))groups.set(reason,[]);
    groups.get(reason).push(name);
  }
  return `<section class="brief-warning skipped-projects" role="status">
    <strong>${check.ticket?'以下 '+check.skipped.length+' 个项目将跳过 AI 整理':'全部项目暂不可用，设置未保存'}</strong>
    ${[...groups].map(([reason,names])=>`<p>${escape(reason)}<br>${escape(names.join('、'))}</p>`).join('')}
    ${check.ticket?'确认后仅在本机保留这些项目。来源恢复后需重新勾选授权。':'原设置不变。请在「项目与来源」核对后重新检查。'}
  </section>`;
}
function packetPreview(item,mode,escape){
  if(!item.count)return '<p class="hint">还没有可整理的线索。出现新活动后，将按下列范围发送摘要。</p>';
  const input=mode==='api'?JSON.parse(item.body).messages[0].content:item.body;
  const rows=JSON.parse(input.split('\n').at(-1));
  return `<div class="ai-rows">${rows.map(r=>{
    const stats=r.当前Git统计;
    return `<article><b>${r.id} · ${escape(r.项目)}${r.分支?' / '+escape(r.分支):''}${r.子目录?' · '+escape(r.子目录):''}</b>
      <small>最近活动 ${escape(r.最近活动日期)} · 今日 ${Number(r.今日提问轮数)||0} 轮</small>
      ${r.近期主题?`<p>近期主题 · ${escape(r.近期主题)}</p>`:''}
      <p>${escape(r.用户诉求||'未提取到诉求')}</p>
      ${r.最近提问?`<p>最近提问 · ${escape(r.最近提问)}</p>`:''}
      ${r.末轮指示?`<p>末轮指示 · ${escape(r.末轮指示)}</p>`:''}
      ${r.助手结论?`<p>${r.结论早于末次提问?'此前助手':'助手'} · ${escape(r.助手结论)}</p>`:''}
      ${stats?`<small>当前 ${escape(stats.分支)} · ${stats.变更文件} 个变更${stats.未设上游仅本机?' · '+stats.未设上游仅本机+' 笔仅见于本机':stats.未推送!==null?' · '+stats.未推送+' 个未推送':''}</small>`:''}
      ${r.相对路径.length?`<small>${escape(r.相对路径.join('、'))}</small>`:''}
    </article>`;
  }).join('')}</div><details><summary>查看完整请求正文</summary><pre>${escape(item.body)}</pre></details>`;
}
export async function openAi({api,openDialog,escape,accept,toast,picker,formatTime,directoryLabel,collecting}){
  openDialog('AI 整理','<p class="empty">正在读取本机设置…</p>');
  const modal=$('#dialog'),body=$('#dialog-body');
  let info;
  try{info=await api('/api/ai');}catch(e){body.textContent=e.message;return;}
  if(!modal.open||$('#dialog-title').textContent!=='AI 整理')return;
  let mode=info.mode;
  const cli=()=>info.channels.find(c=>c.id===mode);
  function fail(message){
    $('#ai-problem').textContent=message;
    $('#ai-problem').hidden=false;
    $('#ai-problem').scrollIntoView({block:'nearest'});
  }
  body.innerHTML=`<form class="ai-form" autocomplete="off">
    <p class="hint">选一个工具统一整理。添加记录请到「项目与来源」。</p>
    <small id="ai-sources" class="hint"></small>
    <div class="channels"><button type="button" data-mode="off">仅本地</button><button type="button" data-mode="api">兼容 API</button></div>
    <p class="hint" id="channel-note"></p>
    <div class="cli-heading"><h3 id="cli-count"></h3><button type="button" class="text-button" id="cli-reload">检测整理工具</button></div>
    <small id="cli-result" class="scan-result" role="status"></small>
    <div class="channels cli-grid" id="cli-list"></div>
    <small id="cli-detected" class="hint" hidden></small>
    <small class="cli-path" hidden></small>
    <div class="range-box">
      <div class="range-label">整理范围${picker('ai-range','整理范围',[
        ['smart','智能回溯（默认）'],['1','仅今天'],['3','近 3 天'],['7','近 7 天'],['15','近 15 天']
      ],info.range||'smart')}</div>
      <p class="hint" id="range-note"></p>
    </div>
    <div id="wire">
      <div id="api-fields">
        <label>API 地址 · baseUrl<input type="url" id="api-base" autocomplete="off" placeholder="http://127.0.0.1:11434/v1" value="${escape(info.baseUrl)}"></label>
        <label>API Key · 可留空<input type="password" id="api-key" autocomplete="new-password" maxlength="2048" placeholder="${info.hasKey?'地址不变时，留空沿用已保存密钥':'本机服务可免密钥'}"></label>
        ${info.hasKey?'<label class="ai-choice"><input id="remove-key" type="checkbox">清除已保存的密钥</label>':''}
      </div>
      <label>模型 · model<input type="text" id="ai-model" maxlength="140" value="${escape(info.model)}"></label>
      <div class="time-choices">
        <label>早间定时整理<input type="time" id="ai-am" value="${escape(info.morning)}"></label>
        <label>晚间定时整理<input type="time" id="ai-pm" value="${escape(info.evening)}"></label>
      </div>
      <h3>允许整理的项目</h3>
      <p class="hint">发送前可预览提问、助手结论和 Git 摘要。同仓子目录一并整理，单独接入的目录除外。</p>
      ${info.projects.some(p=>p.needsPreview)?'<p class="hint">旧回顾仍可查看。新版支持最长 15 天，请点「检查并保存」核对时间和项目范围。</p>':''}
      ${info.projects.some(p=>directoryLabel(p.name)!==p.name)?'<p class="hint">同仓工作树在回顾中合并展示。每个目录单独授权，分别发送。</p>':''}
      <div class="selection-bar"></div>
      <div class="grants">${worktreeGroups(info.projects,(p,repo)=>`<label class="ai-choice" title="${escape(p.path)}">
        <input data-project-id="${info.projects.indexOf(p)}" type="checkbox" ${p.recent?'data-recent':''} ${p.eligible&&(p.allowed||p.needsPreview)?'checked':''} ${p.eligible?'':'disabled'}>
        <span>${escape(repo?(p.primary?'主目录':'工作树 · '+p.name):directoryLabel(p.name))}${p.eligible?'':' · 尚未接入会话来源'}
        ${repo?`<small class="dir" title="${escape(p.path)}">${escape(p.path?.length>30?'…'+p.path.slice(-29):p.path)}</small>`:''}</span>${repo&&p.branch?`<em>${escape(p.branch)}</em>`:''}</label>`,escape)||'<p class="hint">请先在“项目与来源”里选择项目。</p>'}</div>
    </div>
    <details class="word-options" ${info.words?'open':''}><summary>敏感词替换</summary>
      <p class="hint">每行写一个词，或用“原词=代号”。同时应用于复制的 Prompt。</p>
      <textarea rows="3" id="ai-words" maxlength="4000" aria-label="敏感词替换表">${escape(info.words)}</textarea>
    </details>
    <div id="ai-preview" hidden></div>
    <p id="ai-problem" class="form-error" role="alert" hidden></p>
    <div class="dialog-actions"><button type="button" class="text-button" id="open-log">查看发送记录</button>
      <button type="submit" class="primary" id="ai-apply">保存</button></div>
  </form>`;
  const form=body.querySelector('form'),save=$('#ai-apply'),preview=$('#ai-preview');
  modal.addEventListener('close',()=>{form.querySelector('#api-key').value='';},{once:true});
  let ticket=null,skipped=0;
  const rangeButton=$('#ai-range'),range=rangeButton.previousElementSibling;
  function showRange(){
    const smart=range.value==='smart';
    $('#range-note').textContent=(smart?'按项目取近 3 天和最近 3 个活跃日，最多 15 天。':'按本机自然日计算，含今天。')+
      '保留历史待办。';
  }
  rangeButton.onchange=()=>{showRange();changed();};
  showRange();
  selectionBar(form,'[data-project-id]',()=>{modal.dataset.edited='yes';changed();});
  function changed(){
    ticket=null;skipped=0;preview.hidden=true;preview.replaceChildren();$('#ai-problem').hidden=true;
    save.disabled=mode!=='off'&&mode!=='api'&&!cli();
    save.textContent=mode==='off'?'保存':'检查并保存';
  }
  function switchMode(next){
    if(next!==mode)$('#ai-model').value=next===info.mode?info.model:'';
    mode=next;changed();
    for(const btn of form.querySelectorAll('[data-mode]'))btn.setAttribute('aria-pressed',String(btn.dataset.mode===mode));
    $('#wire').hidden=mode==='off';
    $('.range-box').hidden=mode==='off';
    $('#api-fields').hidden=mode!=='api';
    $('#api-base').disabled=mode!=='api';
    $('#ai-model').placeholder=mode==='api'?'填写服务提供的模型名':'留空使用 CLI 默认模型';
    const found=cli();
    $('.cli-path').hidden=!found;
    $('.cli-path').textContent=found?'程序位置 · '+found.exe:'';
    $('#channel-note').textContent=mode==='off'?'不调用模型。仍可在本机复制脱敏 Prompt。关闭后清除通道授权及已保存的密钥。':
      mode==='api'?'使用 Chat Completions。远程服务需要 HTTPS，密钥由'+(mac?'当前用户的 macOS 钥匙串保护。':'当前 Windows 用户加密保存。'):
      !found?'未找到 '+(info.cliLabel||'此前的 CLI')+'，整理已暂停。请重新检测或改选，应用不会自动切换。':
      [(mode===info.mode&&info.cliChanged)?'程序已更新或移动。核对下方路径后，点「检查并保存」重新确认。旧回顾和手动进展会保留。':'',
        found.note||(found.authCheck?'保存前检查 CLI 登录状态。':'保存前检查命令兼容性，登录和额度以实际调用为准。'),
        '请核对程序位置。整理会使用该工具的服务和额度。'].join('');
  }
  function renderDetected(){
    const agents=info.detectedAgents||[];
    const line=$('#cli-detected');
    line.hidden=!agents.length;
    const hints={registered:'本机登记',name:'名称匹配',acp:'ACP 配置',desktop:'桌面应用',package:'安装包'};
    line.textContent=agents.length?'其他本机线索（未接入整理） · '+agents.map(a=>a.tool+'（'+hints[a.detection]+'）').join('、'):'';
  }
  function renderChannels(){
    renderDetected();
    $('#ai-sources').textContent=info.sources.length?'已选来源 · '+info.sources.join('、'):'暂未选择记录来源';
    $('#cli-count').textContent=info.channels.length?'本机整理工具 · '+info.channels.length:'未找到支持整理的本机 CLI';
    $('#cli-list').innerHTML=info.channels.map(c=>
      `<button type="button" data-mode="${escape(c.id)}">${escape(c.label)}</button>`).join('');
    for(const btn of form.querySelectorAll('[data-mode]'))btn.onclick=()=>switchMode(btn.dataset.mode);
    switchMode(mode);
  }
  $('#cli-reload').onclick=async()=>{
    const button=$('#cli-reload'),status=$('#cli-result');
    button.textContent='检测中…';
    status.textContent='';
    form.inert=true;
    try{
      const next=await api('/api/ai');
      if(!form.isConnected)return;
      if(next.revision!==info.revision){status.textContent='设置已发生变化，请重新打开。';return;}
      status.textContent=detectionSummary(info.channels,next.channels);
      const same=JSON.stringify(info.channels)===JSON.stringify(next.channels);
      info=next;
      if(!same)renderChannels();else renderDetected();
    }catch(e){if(form.isConnected)status.textContent=e.message;}
    finally{
      form.inert=false;button.textContent='检测整理工具';
      if(form.isConnected&&modal.open)button.focus({preventScroll:true});
    }
  };
  form.addEventListener('input',event=>{if(!event.target.matches('.project-filter'))changed();});
  form.onkeydown=e=>{if(e.key==='Enter'&&e.target.matches('.project-filter'))e.preventDefault();};
  renderChannels();
  $('#open-log').onclick=async()=>{
    let logs;
    try{logs=await api('/api/outgoing');}catch(e){fail(e.message);return;}
    if(!form.isConnected)return;
    openDialog('发送记录',`<div class="ai-form"><p class="hint">本机最近 30 次提交的脱敏请求，包含失败尝试。API 显示请求正文，CLI 显示 Daysill 交给工具的输入。不会记录鉴权头。</p>
      ${logs.map(log=>`<details><summary>${escape(formatTime(log.at))} · ${escape(log.target)}</summary><pre>${escape(log.body)}</pre></details>`).join('')||'<p class="empty">暂无发送记录。</p>'}</div>`);
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    if(save.disabled)return;
    const options={revision:info.revision,mode,fingerprint:cli()?.fingerprint,baseUrl:$('#api-base').value,model:$('#ai-model').value,
      morning:mode==='off'?info.morning:$('#ai-am').value,evening:mode==='off'?info.evening:$('#ai-pm').value,words:$('#ai-words').value,
      range:range.value,projects:[...form.querySelectorAll('[data-project-id]:checked:not(:disabled)')].map(el=>info.projects[Number(el.dataset.projectId)].id)};
    if(mode!=='off'&&!options.projects.length)return fail('请勾选至少一个项目。要关闭 AI 整理，请选择「仅本地」。');
    const key=$('#api-key').value,keep=!$('#remove-key')?.checked;
    save.disabled=true;form.inert=true;
    try{
      const consent=!!ticket;
      if(!ticket){
        save.textContent=mode==='off'?'正在保存…':collecting()?'等待本机采集完成…':'正在生成预览…';
        const check=await api('/api/ai/preview',options);
        if(!form.isConnected||!modal.open)return;
        ticket=check.ticket;
        skipped=check.skipped.length;
        if(check.packets.length||skipped){
          const unchanged=check.total-check.packets.length;
          preview.hidden=false;
          preview.innerHTML=skipped?skippedProjects(check,escape):'';
          if(ticket)preview.insertAdjacentHTML('beforeend',`<h3>${check.packets.length?'将发送内容预览':'确认整理范围'}</h3>
          <p class="hint">${escape(rangeButton.textContent.trim())} · ${check.total} 个项目${unchanged?'，含 '+unchanged+' 个已授权项目':''}。接收方 · ${escape(check.target)}。每个项目独立发送脱敏摘要，可能消耗额度。</p>
          ${check.packets.map((item,i)=>`<details ${i===0?'open':''}><summary>${escape(item.name)} · ${item.count} 条线索</summary>${packetPreview(item,mode,escape)}</details>`).join('')}
          <p class="hint">仅包含项目、分支、相对路径、诉求与结论摘要、Git 统计。请核对敏感内容，再允许早晚和手动整理。</p>`);
          save.textContent=!ticket?'重新检查':skipped?'确认启用 '+check.total+' 个项目':'确认并启用';
          preview.scrollIntoView({block:'start'});
          return;
        }
      }
      save.textContent='正在保存…';
      const next=await api('/api/ai',{ticket,consent,keepKey:keep,apiKey:mode==='api'?key:''});
      $('#api-key').value='';
      modal.close();accept(next,true);toast(skipped?'AI 整理已保存，'+skipped+' 个项目仅保留在本机。':next.review_enabled&&next.pending_records?'已启用 AI，可在底部点击「立即整理」。':next.review_enabled?'AI 整理设置已保存。':'已保存，仅在本机处理。',true);
    }catch(e){if(form.isConnected){changed();fail(e.message);}}
    finally{form.inert=false;save.disabled=mode!=='off'&&mode!=='api'&&!cli();}
  };
}
