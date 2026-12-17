import {redact,normalizePath} from '../work-record-reader.mjs';
import {projectRoots,workspaceInfo} from '../project-scope.mjs';

// 出站前再过滤一次。原始事件只保存在本机，摘录仍须匹配原始事件。
export function safeText(text){
  return redact(text??'')
    .replace(/<(environment_context|permissions|app-context|INSTRUCTIONS|system-reminder|tool_result|thinking|analysis|codex_apps_client_time_context)\b[^>]*>[\s\S]*?<\/\1>/gi,'[上下文已省略]')
    .replace(/```[\s\S]*?(?:```|$)/g,'[代码块已省略]')
    .replace(/(?:\b(?:Bearer|Basic)\s+)[^\s"'`,;，。；]+/gi,'[凭据已隐藏]')
    .replace(/((?:密码|口令|密钥|令牌|cookie|session[_-]?id|access[_-]?key|secret[_-]?key|api[_-]?key|password|passwd|token|authorization|auth[_-]?key|签名)\s*["']?\s*[:=：]\s*)[^\r\n，。；]+/gi,'[凭据已隐藏]')
    .replace(/(?:https?|ssh|ftp|jdbc|redis|mysql|mongodb|postgres(?:ql)?):[^\s<>"'`，。；]+/gi,'[网址已隐藏]')
    .replace(/(?:[a-z]:[\\/]|\\\\|\/(?:home|Users|var|tmp|mnt|opt|Volumes|private|Applications|Library|System|usr|etc|Developer)\/)[^\r\n`，。；、）)\]<>"]+/gi,'[本机路径]')
    .replace(/\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\b/gi,'[标识已隐藏]')
    .replace(/\b[a-z0-9_-]{40,}\b/gi,'[标识已隐藏]')
    .replace(/\+?\d{9,}/g,'[编号已隐藏]')
    .replace(/(?:客户姓名|真实姓名|联系人|手机号码?|电话号码?|身份证号?|银行卡号?|收款账号|银行账号|邮箱|客户名称|商户名称|员工姓名|customerName|fullName|phoneNumber|accountNo|accountName|mobileNo|openId|userId)\s*["']?\s*[:=：]\s*[^，,。；;\r\n}]+/gi,'[个人信息已隐藏]')
    .replace(/^\s*(?:\+{3} |-{3} |@@ |diff --git |at [\w.$]+\(|curl |set-cookie:|select .{0,500}\bfrom\b|insert into |update .+ set |delete from ).*$/gim,'[技术明细已省略]')
    .trim();
}
export function verifyScope(state,config){
  if(config.local_supplement||
     state.project.name!==config.project.name||normalizePath(state.project.path)!==normalizePath(config.project.path))throw Error('项目范围未确认，未发送。');
  const roots=projectRoots(config);
  const enabled=new Set(config.sources);
  for(const [key,item] of Object.entries(state.sources)){
    const d=item.descriptor;
    if(!enabled.has(d.tool)||key!==d.tool+':'+d.session_id||
       !workspaceInfo(config,d.workspace_path||config.project.path,roots))throw Error('记录来源不在已启用的范围内，未发送。');
    if(!['available','no_public_messages_in_range'].includes(item.coverage.status))throw Error('存在不完整的对话来源，暂时保留上次整理。');
    for(const event of item.events){
      if(event.tool!==d.tool||event.session_id!==d.session_id||event.project!==config.project.name||
         !['assistant','user'].includes(event.role)||!['in_window','linked_context'].includes(event.period)||
         event.role==='assistant'&&!['final','final_answer','commentary','PLANNER_RESPONSE','public_text'].includes(event.phase))throw Error('发现未确认的消息类型，未发送。');
    }
  }
}
// Check the original string values. JSON adds backslashes before quotes and
// newlines that do not exist in the text. Field names here are app constants.
export function guardPacket(input,field='正文'){
  if(input&&typeof input==='object'){
    for(const [key,value] of Object.entries(input))guardPacket(value,Array.isArray(input)?field:key);
    return;
  }
  if(typeof input!=='string')return;
  const cause=/(?:\bBearer\s+[a-z0-9+_.-]{6,}|-----BEGIN [^-]*PRIVATE KEY-----|(?:sk-|github_pat_|ghp_|xox[baprs]-)[a-z0-9_-]{9,}|\beyJ[\w-]{8,}\.[\w-]+\.[\w-]+)/i.test(input)?'疑似凭据':
    /https?:\/\//i.test(input)?'网址':/(?:[a-z]:[\\/]|\/(?:Users|Volumes|private|home)\/)/i.test(input)?'本机路径':
    /\b[\w.-]+@[\w.-]+\.[a-z]{2,}\b/i.test(input)?'邮箱':'';
  if(cause)throw Object.assign(Error('「'+field+'」仍含'+cause+'，请检查替换规则。'),{code:'sensitive_field'});
}
