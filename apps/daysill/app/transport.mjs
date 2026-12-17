import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {agentInfo, textAgents, probeAgent, runAgent} from '../vendor/grow-loop/run-agent.mjs';
import {redact} from '../work-record-reader.mjs';
import {textDrivers} from '../vendor/grow-loop/text-drivers.mjs';
import {isDiscoveryId,toolNames} from '../vendor/grow-loop/catalog.mjs';

const limit=256*1024;
const timeoutMs=300000;
const shell=path.resolve(import.meta.dirname,process.platform==='darwin'?'../../MacOS/Daysill':'../Daysill.exe');
const inputError=message=>Object.assign(Error(message),{status:400});
// Only application-authored messages may pass through to the review panel.
const cliError=(message,code='cli_failed',block=false)=>Object.assign(inputError(message),{reviewMessage:message,code,block});

export function normalizeBase(raw){
  let url;
  try{url=new URL(String(raw??'').trim());}catch{throw inputError('请填写完整的 API 根地址，例如 http://127.0.0.1:11434/v1');}
  if(url.username||url.password||/[?#]/.test(url.href))throw inputError('地址中不能包含登录信息、查询参数或片段。');
  let pathname;
  try{pathname=decodeURIComponent(url.pathname);}catch{throw inputError('API 路径编码无效。');}
  if(pathname!==redact(pathname)||/[\r\n?#]/.test(pathname))
    throw inputError('请填写不含凭据的 API 根地址，密钥单独填写。');
  const loopback=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if(url.protocol!=='https:'&&!(loopback&&url.protocol==='http:'))throw inputError('远程服务请使用 HTTPS，本机可用 HTTP。');
  url.pathname=url.pathname.replace(/\/+$/,'').replace(/\/chat\/completions$/i,'').replace(/\/+$/,'')||'/';
  return url.href.replace(/\/$/,'');
}
export function protectedKey(value,seal){
  if(!value)return '';
  try{
    const input=seal?Buffer.from(value,'utf8').toString('base64'):value;
    const output=execFileSync(shell,[seal?'--seal-key':'--open-key'],{
      input:input+'\n',encoding:'ascii',windowsHide:true,timeout:6000,maxBuffer:16384,stdio:['pipe','pipe','ignore']
    }).trim();
    if(!/^[a-zA-Z0-9+/]+=*$/.test(output))throw Error();
    return seal?output:Buffer.from(output,'base64').toString('utf8');
  }catch{throw inputError(process.platform==='darwin'?'无法通过当前用户的钥匙串保护或读取密钥，请检查访问权限。':'当前 Windows 用户无法保存或读取密钥，请重新输入。');}
}

// Only read file metadata during discovery. Run probes on explicit selection.
// A missing executable suspends sending. It must not invalidate past project grants.
export const isCLI=mode=>isDiscoveryId(mode)&&mode!=='off'&&mode!=='api';
export const cliLabel=mode=>isCLI(mode)?textDrivers.get(mode)?.label ?? toolNames[mode] ?? mode:undefined;
export function installed(mode){
  const info=agentInfo(mode);
  return info?.review ? {exe:info.exe,fingerprint:info.fingerprint} : null;
}
export function discoverCLI(){
  return textAgents().map(({tool:id,label,note,authCheck,exe,fingerprint})=>({id,label,note,authCheck,exe,fingerprint}));
}
export function cliProblem(mode,expected,found=installed(mode)){
  if(!isCLI(mode))return null;
  if(!found)return cliError('找不到 '+cliLabel(mode)+' 或只读授权已失效。请检查安装和登记，原有回顾仍可查看。','cli_missing',true);
  if(!expected||found.fingerprint!==expected)return cliError(cliLabel(mode)+' 已更新或位置变化，请核对后重新确认。','cli_changed',true);
  return null;
}
function localOptions(tool,runtime,signal,fingerprint){
  const cwd=path.join(runtime,'internal-review');
  fs.mkdirSync(cwd,{recursive:true});
  return {role:'digest',tool,cwd,signal,fingerprint,timeoutMs};
}

export async function probe(mode,runtime,signal,expected,model){
  const {info}=await probeAgent({...localOptions(mode,runtime,signal,expected),model});
  return {exe:info.exe,fingerprint:info.fingerprint};
}

export function requestBody(settings,prompt){
  return settings.mode==='api'?JSON.stringify({model:settings.model,messages:[{role:'user',content:prompt}],stream:false}):prompt;
}

async function callHttp(settings,body,onSubmit,signal){
  const key=protectedKey(settings.credential,false);
  const headers={'Content-Type':'application/json',Accept:'application/json'};
  if(key)headers.Authorization='Bearer '+key;
  const url=normalizeBase(settings.baseUrl)+'/chat/completions';
  const deadline=AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]);
  deadline.throwIfAborted();
  onSubmit();
  let res;
  try{res=await fetch(url,{method:'POST',redirect:'error',signal:deadline,headers,body});}
  catch{throw Error(deadline.aborted?'模型请求超时（300 秒）。':'无法连接模型服务，请检查地址。');}
  if(!res.ok){await res.body?.cancel();throw Error('模型服务返回 HTTP '+res.status+'，未重试。');}
  const chunks=[];let size=0;
  try{
    for await(const chunk of res.body){
      size+=chunk.byteLength;
      if(size>limit)throw Error('模型返回过长。');
      chunks.push(chunk);
    }
  }catch(err){
    if(deadline.aborted)throw Error('模型响应超时（300 秒）。');
    throw err;
  }
  try{
    const answer=JSON.parse(Buffer.concat(chunks).toString('utf8')).choices?.[0]?.message?.content;
    if(typeof answer==='string')return answer;
  }catch{}
  throw Error('未收到兼容的 Chat Completions 响应。');
}

export async function submit(settings,body,runtime,onSubmit,signal){
  if(settings.mode==='api')return callHttp(settings,body,onSubmit,signal);
  const {mode,model,fingerprint}=settings;
  const result=await runAgent({...localOptions(mode,runtime,signal,fingerprint),model,prompt:body,onSubmit});
  return result.text;
}
