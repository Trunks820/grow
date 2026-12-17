import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {findPathExecutable,runBoundedCommand} from '../vendor/grow-loop/cli.mjs';
import {hash,redact} from '../work-record-reader.mjs';
import {adapters} from '../local-ai.mjs';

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
const drivers=new Map([...adapters.values()].flatMap(({reviewCLI:d})=>d?[[d.command,d]]:[]));
export const isCLI=mode=>drivers.has(mode);
export const cliLabel=mode=>drivers.get(mode)?.label;
export function installed(mode){
  const driver=drivers.get(mode);
  if(!driver)return null;
  const dirs=(process.env.PATH??'').split(path.delimiter).map(d=>d.replace(/^"(.*)"$/,'$1'))
    .filter(d=>path.isAbsolute(d)&&!/^[/\\]{2}/.test(d)&&!/[\\/]node_modules[\\/]\.bin[\\/]?$/i.test(d)&&path.resolve(d)!==process.cwd());
  const exe=findPathExecutable(driver.command,process.cwd(),dirs);
  if(!exe)return null;
  try{
    const real=fs.realpathSync.native(exe);
    const stat=fs.statSync(real);
    if(!stat.isFile()||/^[/\\]{2}/.test(real))return null;
    return {exe,fingerprint:hash(JSON.stringify([real,stat.size,stat.mtimeMs]))};
  }catch{return null;}
}
export function discoverCLI(){
  return [...drivers].flatMap(([id,driver])=>{
    const found=installed(id);
    return found?[{id,label:driver.label,note:driver.note||'',authCheck:!!driver.auth,...found}]:[];
  });
}
export function cliProblem(mode,expected,found=installed(mode)){
  if(!isCLI(mode))return null;
  if(!found)return cliError('找不到 '+cliLabel(mode)+'，请检查安装位置或改选通道。','cli_missing',true);
  if(!expected||found.fingerprint!==expected)return cliError(cliLabel(mode)+' 已更新或位置变化，请核对后重新确认。','cli_changed',true);
  return null;
}
function checked(mode,expected){
  const found=installed(mode);
  const problem=cliProblem(mode,expected,found);
  if(problem)throw problem;
  return found;
}
function cliEnv(driver,cwd){
  const env={...process.env,CLAUDE_CODE_SKIP_PROMPT_HISTORY:'1',NO_COLOR:'1',...driver.env?.(cwd)};
  for(const name of ['CODEX_THREAD_ID','CLAUDECODE','CLAUDE_CODE_SESSION_ID','DAYSILL_DATA_DIR','DAYSILL_VERSION'])delete env[name];
  return env;
}
export async function probe(mode,runtime,signal,expected){
  const driver=drivers.get(mode);
  const cwd=path.join(runtime,'internal-review');
  fs.mkdirSync(cwd,{recursive:true});
  if(!driver)throw inputError('未知的整理通道。');
  const env=cliEnv(driver,cwd);
  const check=args=>runBoundedCommand(checked(mode,expected).exe,args,{cwd,env,timeoutMs:12000,exactExecutable:true,signal});
  const info=await check(['--version']);
  if(!info.ok||!/\d+\.\d+/.test(info.stdout+info.stderr))throw cliError(driver.label+' 版本无法识别。','cli_version',true);
  if(driver.requires){
    const help=await check(driver.help||['--help']);
    const text=help.stdout+'\n'+help.stderr;
    if(!help.ok||!driver.requires.every(flag=>text.includes(flag)))throw cliError(driver.label+' 当前版本不支持所需的输入、权限或输出参数，请升级或改选通道。','cli_version',true);
  }
  if(driver.auth){
    const auth=await check(driver.auth);
    if(!auth.ok||!driver.loggedIn(auth))throw cliError(driver.label+' 登录状态未确认，请先在官方 CLI 登录。','cli_auth',true);
  }
  return checked(mode,expected);
}

// Only credential-free policy content goes on disk. Prompts go to stdin.
function policyFile(cwd,extension,content){
  const file=path.join(cwd,'review-'+hash(content).slice(0,20)+'.'+extension);
  try{fs.writeFileSync(file,content,{flag:'wx',mode:0o600});}
  catch(err){if(err.code!=='EEXIST')throw err;}
  const info=fs.lstatSync(file);
  if(!info.isFile()||info.size!==Buffer.byteLength(content)||fs.readFileSync(file,'utf8')!==content)
    throw Error('本机整理策略文件异常，已停止。');
  return file;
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
  const found=await probe(mode,runtime,signal,fingerprint);
  const driver=drivers.get(mode);
  const cwd=path.join(runtime,'internal-review');
  const env=cliEnv(driver,cwd);
  const args=driver.args({model,modelArgs:model?['--model',model]:[],policy:(ext,text)=>policyFile(cwd,ext,text)});
  const stdinText=driver.encode?driver.encode(body):body;
  signal.throwIfAborted();
  checked(mode,fingerprint);
  onSubmit();
  const result=await runBoundedCommand(found.exe,args,{
    exactExecutable:true,timeoutMs,env,cwd,stdinText,signal
  });
  signal.throwIfAborted();
  if(!result.ok){
    if(result.timedOut)throw cliError(driver.label+' 整理超时（300 秒）。','cli_timeout');
    if(/MISSING_CREDENTIAL|INVALID_CREDENTIAL|not authenticated|not logged in|authentication required|unauthorized/i.test(result.stderr))
      throw cliError(driver.label+' 尚未完成认证。'+(driver.note||'请先在官方 CLI 中登录。'),'cli_auth',true);
    throw cliError(driver.label+' 调用失败，请核对登录、权限和额度。');
  }
  try{
    const text=driver.decode({
      get json(){return JSON.parse(result.stdout);},
      get events(){return result.stdout.trim().split(/\r?\n/).map(s=>JSON.parse(s));}
    });
    if(typeof text==='string'&&text.trim())return text;
  }catch{}
  throw Error('未取得可靠的只读结果，保留上次回顾。');
}
