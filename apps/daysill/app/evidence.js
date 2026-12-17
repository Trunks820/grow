// Render a small, inert Markdown subset. Do not create HTML, external links
// or image requests from conversation text.
function messageMarkup(text,escape){
  const lines=text.replace(/\r\n?/g,'\n').split('\n');
  const inline=s=>s.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map(t=>{
    if(t.startsWith('`')&&t.endsWith('`')&&t.length>2)return '<code>'+escape(t.slice(1,-1))+'</code>';
    if(t.startsWith('**')&&t.endsWith('**')&&t.length>4)return '<strong>'+escape(t.slice(2,-2))+'</strong>';
    return escape(t);
  }).join('');
  const blocks=[];
  let paragraph=[];
  function flush(){
    if(!paragraph.length)return;
    blocks.push('<p>'+paragraph.map(inline).join('<br>')+'</p>');
    paragraph=[];
  }
  for(let i=0;i<lines.length;i++){
    const line=lines[i],fence=line.match(/^\s*(```|~~~)(.*)$/);
    if(fence){
      flush();const code=[];
      while(++i<lines.length&&!lines[i].trimStart().startsWith(fence[1]))code.push(lines[i]);
      blocks.push('<pre><code>'+escape(code.join('\n'))+'</code></pre>');
      continue;
    }
    if(!line.trim()){flush();continue;}
    if(line.includes('|')&&/^\s*\|?\s*:?-{3,}:?\s*\|[\s|:-]*$/.test(lines[i+1]||'')){
      flush();
      const row=(s,col)=>'<tr>'+s.trim().replace(/^\||\|$/g,'').split('|').map(t=>'<'+col+'>'+inline(t.trim())+'</'+col+'>').join('')+'</tr>';
      const rows=[row(line,'th')];i++;
      while(lines[i+1]?.includes('|'))rows.push(row(lines[++i],'td'));
      blocks.push('<div class="proof-table"><table>'+rows.join('')+'</table></div>');continue;
    }
    const heading=line.match(/^#{1,6}\s+(.+)/);
    const point=line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.+)/);
    if(heading){flush();blocks.push('<h4>'+inline(heading[1])+'</h4>');}
    else if(point){flush();blocks.push('<div class="proof-point">'+inline(point[1])+'</div>');}
    else if(/^>\s?/.test(line)){flush();blocks.push('<blockquote>'+inline(line.slice(1).trim())+'</blockquote>');}
    else if(/^[-_*]{3,}$/.test(line)){flush();blocks.push('<hr>');}
    else paragraph.push(line);
  }
  flush();return blocks.join('');
}

function showPreview(file,result,escape){
  const dialog=document.createElement('dialog');
  dialog.className='attachment-preview';
  const header=document.createElement('header');
  const name=document.createElement('strong');
  name.textContent=file.name;
  const close=document.createElement('button');
  close.textContent='关闭';close.className='text-button';close.onclick=()=>dialog.close();
  header.append(name,close);
  const markdown=/\.md$/i.test(file.name);
  const content=document.createElement(result.image?'img':markdown?'div':'pre');
  if(result.image){
    content.alt=file.name;content.src=result.image;
    content.onclick=()=>content.classList.toggle('actual-size');
  }else{
    const text=result.text+(result.truncated?'\n… 只显示前 64000 字':'');
    if(markdown){content.className='proof-content';content.innerHTML=messageMarkup(text,escape);}
    else content.textContent=text;
  }
  dialog.append(header,content);
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);dialog.showModal();
}

function fileCard(file,api,escape){
  const card=document.createElement('div');card.className='proof-attachment';
  const preview=async(reveal,button)=>{
    button.disabled=true;
    try{
      const result=(!reveal&&file.image)?file:await api('/api/attachment',{ticket:file.ticket,reveal});
      if(!reveal&&card.isConnected&&card.closest('dialog')?.open)showPreview(file,result,escape);
    }catch(e){card.querySelector('small').textContent=e.message;}
    finally{button.disabled=false;}
  };
  const name=document.createElement('span');name.textContent=file.name;
  const hint=document.createElement('small');
  if(file.image){
    const button=document.createElement('button');
    const img=document.createElement('img');
    button.title='放大图片';img.src=file.image;img.alt=file.name;img.loading='lazy';
    button.append(img);button.onclick=()=>preview(false,button);card.append(button);
  }
  const meta=document.createElement('div');meta.append(name,hint);card.append(meta);
  hint.textContent=file.image?'会话图片 · 点击放大':file.ticket?
    (Math.ceil(file.size/1024)+' KB · 本机文件'):'仅保留引用，文件不可用或超出项目范围';
  if(file.ticket){
    const action=(text,reveal)=>{
      const button=document.createElement('button');button.textContent=text;button.className='text-button';
      button.onclick=()=>preview(reveal,button);card.append(button);
    };
    if(!file.image&&file.type!=='file')action('预览',false);
    action('定位',true);
  }
  return card;
}

export function renderEvidence(result,{escape,formatTime,tools,api,resumeButtons}){
  const body=document.querySelector('#dialog-body');
  body.innerHTML=`<p class="dialog-subtitle proof-title">${escape(result.title)}</p>
    ${result.manual?`<div class="manual-evidence"><strong>你的更新 · ${escape(formatTime(result.manual.at))}</strong><p>${escape(result.manual.note)}</p></div>`:''}
    <div class="proof-stream"></div>`;
  const stream=body.querySelector('.proof-stream');
  const records=result.records.slice().sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  if(records[0]?.role==='user'&&records[0].quote===result.title)body.querySelector('.proof-title').hidden=true;
  if(!records.length)stream.textContent='暂无可展示的会话摘录。';
  for(const row of records){
    const user=row.role==='user';
    const article=document.createElement('article');
    article.className='proof-turn '+(user?'from-user':'from-tool');
    article.innerHTML=`<div class="proof-meta"><strong>${user?'你':escape(tools[row.tool]||'助手')}</strong>
      <span>${escape(formatTime(row.at))}</span></div>
      <div class="proof-content">${messageMarkup(row.quote||'',escape)}</div>
      <div class="proof-files"></div>
      <small class="proof-source">${escape(row.title||row.name||tools[row.tool])}${row.line?' · 第 '+Number(row.line)+' 行':''}${row.current===false?' · 原记录有变化':''}${row.truncated?' · 已截取前 64000 字':''}</small>`;
    for(const file of row.files||[])article.querySelector('.proof-files').append(fileCard(file,api,escape));
    stream.append(article);
  }
  resumeButtons(records);
  document.querySelector('#dialog').scrollTop=0;
  for(const box of stream.querySelectorAll('.proof-content')){
    if(box.scrollHeight<245)continue;
    box.classList.add('is-folded');
    const expand=document.createElement('button');
    expand.textContent='展开全文';expand.className='text-button proof-expand';
    expand.setAttribute('aria-expanded','false');
    expand.onclick=()=>{
      const folded=box.classList.toggle('is-folded');
      expand.textContent=folded?'展开全文':'收起';
      expand.setAttribute('aria-expanded',String(!folded));
      if(folded)box.scrollIntoView({block:'nearest'});
    };
    box.after(expand);
  }
}
