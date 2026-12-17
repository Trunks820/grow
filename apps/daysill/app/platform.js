// The native host is the sole source of the desktop capability. Browser
// tabs that open the loopback URL do not have either bridge.
const handler=window.webkit?.messageHandlers?.daysill;
export const mac=!!handler;
const events=new EventTarget();
if(mac)window.addEventListener('daysill-host',e=>events.dispatchEvent(new MessageEvent('message',{data:e.detail})));
export const bridge=mac?Object.assign(events,{
  postMessage(value){handler.postMessage(value).catch(()=>{});}
}):window.chrome?.webview;
export const terminal=mac?'终端（zsh）':'PowerShell';
export async function copyText(text){
  if(!mac)return navigator.clipboard.writeText(text);
  if(await handler.postMessage({copy:text})!==true)throw Error('无法复制');
}
export const localPath=p=>mac?/^\/(?!\/)/.test(p):/^[a-z]:[\\/]/i.test(p);
export const pathKey=p=>mac?p.replace(/\/+$/,''):p.replaceAll('\\','/').replace(/\/+$/,'').toLowerCase();
