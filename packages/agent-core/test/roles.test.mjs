import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAgent, agentInfo } from '../run-agent.mjs';
import { discoverCLI, submit, probe, cliLabel } from '../../../apps/daysill/app/transport.mjs';
import { createReviewer } from '../../../apps/daysill/app/review-engine.mjs';
import { hash } from '../../../apps/daysill/work-record-reader.mjs';
import { autoAdapter } from '../adapters/auto.mjs';
import { probeLocalReview } from '../../../skills/grow-me/vendor/grow-loop/src/local-probe.mjs';
import { textDrivers } from '../text-drivers.mjs';

// No real PATH, home directory, account, model or project is used.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'grow-roles-'));
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  for (const [key,value] of Object.entries({HOME:root,USERPROFILE:root,APPDATA:root,LOCALAPPDATA:root,XDG_CONFIG_HOME:root,PATH:bin,FAKE_MODE:'success'})) {
    const prior=process.env[key];
    process.env[key]=value;
    t.after(()=>{ if (prior===undefined) delete process.env[key]; else process.env[key]=prior; });
  }
  assert.equal(os.homedir(),root);
  // The Windows launcher may still hold its working directory while the child exits.
  t.after(() => fs.promises.rm(root, {recursive:true, force:true, maxRetries:10}));
  const script = path.join(bin, 'local.cjs');
  const trace = path.join(root, 'trace');
  const exe = path.join(bin, process.platform === 'win32' ? 'grok.cmd' : 'grok');
  fs.writeFileSync(exe, process.platform === 'win32'
    ? '@echo off\r\n"' + process.execPath + '" "' + script + '" %*\r\n'
    : '#!/bin/sh\nexec "' + process.execPath + '" "' + script + '" "$@"\n', {mode:0o755});
  fs.writeFileSync(script, `
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    const mode = process.env.FAKE_MODE;
    const log = kind => fs.appendFileSync(${JSON.stringify(trace)}, kind+'\\n');
    if (args[0] === '--version') { console.log('grok 1.2.3'); process.exit(); }
    if (args[0] === '--help') { console.log('acp'); process.exit(); }
    if (args[0] === 'help') { console.log(${JSON.stringify(textDrivers.get('grok').requires.join(' ')+' --sandbox --permission-mode')}); process.exit(); }
    if (args.includes('stdio') || args.includes('acp')) {
      require('node:readline').createInterface({input:process.stdin}).on('line', line => {
        const {method,id} = JSON.parse(line);
        log(method);
        const result = method === 'initialize' ? {protocolVersion:mode==='old'?2:1,agentCapabilities:{}}
          : method === 'session/new' ? (['rpc-unsupported','rpc-badmodel','rpc-generic','rpc-data-false','rpc-model-token','rpc-model-unknown','rpc-not-impl','rpc-perm','rpc-denied','rpc-access-underscore','rpc-eacces','rpc-403code','rpc-429code','rpc-401'].includes(mode) ? null : {
            sessionId:'S',
            modes:mode==='readonly' ? {currentModeId:'read-only',availableModes:[{id:'read-only'}]} : undefined,
            configOptions:mode==='config-reject' ? [{id:'m',category:'model',type:'select',currentValue:'default',options:[{value:'default'},{value:'custom-model'}]}] : undefined
          })
          : method === 'session/set_config_option' && mode === 'config-reject' ? {
            configOptions:[{id:'m',category:'model',type:'select',currentValue:'default',options:[{value:'default'},{value:'custom-model'}]}]
          } : null;
        if (result) console.log(JSON.stringify({jsonrpc:'2.0',id,result}));
        else if (method === 'session/new' && mode === 'rpc-unsupported')
          console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32601,message:'Method not found'}}));
        else if (method === 'session/new' && mode === 'rpc-badmodel')
          console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32602,message:'unsupported model'}}));
        else if (method === 'session/new' && mode === 'rpc-generic')
          console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32099,message:'backend rejected'}}));
        else if (method === 'session/new' && mode === 'rpc-data-false')
          console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32099,message:'backend rejected',data:{unsupported:false}}}));
        else if (method === 'session/new' && mode === 'rpc-model-token')
          console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32099,message:'Model request failed: invalid access token'}}));
        else if (method === 'session/new' && mode === 'rpc-model-unknown')
          console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32099,message:'Model provider returned an unknown error'}}));
        else if (method === 'session/new' && mode === 'rpc-not-impl')
          console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32099,message:'not implemented'}}));
        else if (method === 'session/new' && mode === 'rpc-perm')
          console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32099,message:'403 workspace permission denied'}}));
        else if (method === 'session/new' && mode === 'rpc-denied')
          console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32099,message:'Access is denied.'}}));
        else if (method === 'session/new' && mode === 'rpc-access-underscore')
          console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32602,message:'ACCESS_DENIED'}}));
        else if (method === 'session/new' && mode === 'rpc-eacces')
          console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32099,message:'EACCES: 拒绝访问'}}));
        else if (method === 'session/new' && mode === 'rpc-403code')
          console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:403,message:'Request rejected'}}));
        else if (method === 'session/new' && mode === 'rpc-429code')
          console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:429,message:'Too Many Requests'}}));
        else if (method === 'session/new' && mode === 'rpc-401')
          console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32099,message:'401 Unauthorized: missing credential'}}));
        else if (method === 'session/prompt' && mode === 'rpc-prompt')
          console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32099,message:'prompt rejected'}}));
        else if (method === 'session/prompt') process.exit(0);
      });
    } else {
      const prompt = fs.readFileSync(0,'utf8');
      if (prompt !== 'test') process.exit(2);
      log(args.includes('plan')?'review':args.includes('acceptEdits')?'implement':'text');
      if (mode==='quota') { console.error('429 secret-never-return');process.exit(1); }
      if (mode==='auth') { console.error('not logged in');process.exit(1); }
      if (mode==='tool') console.log(JSON.stringify({type:'tool_use'}));
      if (mode==='notice') console.log('Update available: 1.2.3 -> 1.3.0\\n');
      if (mode==='malformed') console.log('{"type":"tool_use"');
      if (mode==='error') console.log('Fatal error: secret-never-return');
      if (mode==='error-event') console.log(JSON.stringify({type:'error',message:'secret-never-return'}));
      if (mode==='expired') {
        console.log(JSON.stringify({type:'result',is_error:true,usage:{input_tokens:18,output_tokens:2}}));
        console.error('unknown session secret-never-return');process.exit(1);
      }
      const said = text => console.log(JSON.stringify({type:'assistant',message:{content:[{type:'text',text}]}}));
      if (mode==='code-failure') {
        said('Added retry when amap returns 429 rate limit');
        console.log(JSON.stringify({type:'tool_result',content:'expect(res.status).toBe(401) Unauthorized, permission denied'}));
        process.exit(1);
      }
      if (mode==='auth-event') {console.log(JSON.stringify({type:'error',message:'401 Unauthorized'}));process.exit(1);}
      if (mode==='unfinished') {said('The handler answers not logged in with 401');process.exit(0);}
      console.log(JSON.stringify({type:'result',subtype:'success',num_turns:1,result:'answer',session_id:'s1'}));
    }
  `);
  const calls = () => fs.existsSync(trace) ? fs.readFileSync(trace, 'utf8').trim().split('\n') : [];
  const invoke = (mode, role, extra = {}) => {
    process.env.FAKE_MODE = mode;
    return runAgent({role,tool:'grok',cwd:root,prompt:'test',fingerprint:agentInfo('grok').fingerprint,...extra});
  };
  return {root,exe,calls,invoke};
}

test('the same AI can serve Me and Daysill without saving an account or choosing a protocol', async t=>{
  const {root,calls,invoke,exe} = fixture(t);
  const reviewer = {host:'cursor', reviewer:'grok', reviewerModel:'default',request:'demo'};
  const selected = await probeLocalReview(reviewer);
  const again = await probeLocalReview({...reviewer,reuse:selected.selection.fingerprint});
  assert.equal(again.action,'rechecked');
  assert.equal(again.selection.executor.kind,'auto');
  assert.equal((await invoke('success','gap')).text,'answer');
  const channel = discoverCLI().find(c=>c.id==='grok');
  const settings = {mode:'grok',fingerprint:channel.fingerprint,model:''};
  let sent=0;
  const send = () => submit(settings,'test',root,()=>sent++,new AbortController().signal);
  assert.equal(await send(),'answer');
  assert.deepEqual(calls(),['text','text']);
  fs.appendFileSync(exe,'\n');
  await assert.rejects(send(),{code:'cli_changed'});
  assert.equal(sent,1);
});

test('same tool is eligible only for fresh Me gap checks, with no reusable host session', async t=>{
  const {calls,invoke}=fixture(t);
  const options={host:'grok',hostModel:'grok-a',reviewer:'grok',reviewerModel:'grok-a',request:'session'};
  assert.equal((await probeLocalReview(options)).reason,'current_host');
  const me={...options,purpose:'gap'};
  const pick=await probeLocalReview(me);
  assert.equal(pick.action,'selected');
  const reuse=pick.selection.fingerprint;
  assert.equal((await probeLocalReview({...options,reuse})).reason,'current_host');
  assert.equal((await probeLocalReview({...me,reuse})).action,'rechecked');
  assert.equal((await probeLocalReview({...me,reuse,reviewerModel:'grok-b'})).reason,'selection_changed');
  await assert.rejects(invoke('success','gap',{resumeSessionId:'old'}),{code:'cli_permission'});
  assert.deepEqual(calls(),[]);
});

test('negotiate before sending, fall back only before a prompt and never replay a lost answer',async t=>{
  const {calls,invoke}=fixture(t);
  assert.equal((await invoke('old','implement')).text,'answer');
  assert.deepEqual(calls(),['initialize','implement']);
  assert.equal((await invoke('rpc-unsupported','implement')).text,'answer');
  assert.deepEqual(calls().slice(-3),['initialize','session/new','implement']);
  assert.equal((await invoke('rpc-badmodel','implement')).text,'answer');
  assert.deepEqual(calls().slice(-3),['initialize','session/new','implement']);
  assert.equal((await invoke('success','implement',{model:'custom-model'})).text,'answer');
  assert.deepEqual(calls().slice(-3),['initialize','session/new','implement']);
  await assert.rejects(invoke('success','implement',{model:'custom-model',transport:'acp'}),{agentCode:'ACP_CONFIG'});
  // Refused config change, unrecognized RPC errors, permission/auth/quota denials all fail closed without fallback.
  await assert.rejects(invoke('config-reject','implement',{model:'custom-model'}),{agentCode:'ACP_CONFIG'});
  assert.deepEqual(calls().slice(-3),['initialize','session/new','session/set_config_option']);
  await assert.rejects(invoke('rpc-generic','implement'),{agentCode:'ACP_RPC'});
  assert.deepEqual(calls().slice(-2),['initialize','session/new']);
  await assert.rejects(invoke('rpc-data-false','implement'),{agentCode:'ACP_RPC'});
  assert.deepEqual(calls().slice(-2),['initialize','session/new']);
  await assert.rejects(invoke('rpc-model-token','implement'),{code:'cli_auth'});
  assert.deepEqual(calls().slice(-2),['initialize','session/new']);
  await assert.rejects(invoke('rpc-model-unknown','implement'),{agentCode:'ACP_RPC'});
  assert.deepEqual(calls().slice(-2),['initialize','session/new']);
  await assert.rejects(invoke('rpc-not-impl','implement'),{agentCode:'ACP_RPC'});
  assert.deepEqual(calls().slice(-2),['initialize','session/new']);
  for (const permMode of ['rpc-perm','rpc-denied','rpc-access-underscore','rpc-eacces','rpc-403code']) {
    await assert.rejects(invoke(permMode,'implement'),{code:'cli_permission'});
    assert.deepEqual(calls().slice(-2),['initialize','session/new']);
  }
  await assert.rejects(invoke('rpc-429code','implement'),{code:'cli_quota'});
  assert.deepEqual(calls().slice(-2),['initialize','session/new']);
  await assert.rejects(invoke('rpc-401','implement'),{code:'cli_auth'});
  assert.deepEqual(calls().slice(-2),['initialize','session/new']);
  await assert.rejects(invoke('rpc-prompt','implement'),{agentCode:'ACP_RPC'});
  assert.deepEqual(calls().slice(-3),['initialize','session/new','session/prompt']);
  await assert.rejects(invoke('broken','implement'),{code:'cli_failed'});
  assert.deepEqual(calls().slice(-3),['initialize','session/new','session/prompt']);
  assert.equal((await invoke('success','review')).text,'answer');
  assert.equal(calls().at(-1),'review');
});

test('one-shot models are isolated and failures do not trigger a second call',async t=>{
  const {calls,invoke}=fixture(t);
  for (const mode of ['auth','quota','tool']) {
    await assert.rejects(invoke(mode,'gap'),e => {
      assert.equal(e.code,mode==='tool'?'cli_failed':'cli_'+mode);
      assert.doesNotMatch(e.message,/secret-never-return/);
      return true;
    });
  }
  assert.deepEqual(calls(),['text','text','text']);
});

test('only harmless notices are skipped, malformed events and unrecognised messages fail closed', async t => {
  const {invoke,calls}=fixture(t);
  assert.equal((await invoke('notice','gap')).text,'answer');
  assert.equal((await invoke('notice','review')).text,'answer');
  for (const mode of ['malformed','error']) await assert.rejects(invoke(mode,'digest'),{code:'cli_failed'});
  await assert.rejects(invoke('error-event','review'),{code:'cli_failed'});
  assert.deepEqual(calls(),['text','review','text','text','review']);
});

test('only what the CLI reports about itself can mean login or quota, never words from the work', async t => {
  const {invoke,calls}=fixture(t);
  for (const role of ['review','gap']) {
    await assert.rejects(invoke('code-failure',role),{code:'cli_failed'});
    await assert.rejects(invoke('unfinished',role),{code:'cli_failed'});
    await assert.rejects(invoke('auth-event',role),{code:'cli_auth'});
  }
  assert.deepEqual(calls(),['review','review','review','text','text','text']);
});

test('single-answer drivers reject failed turns, extra tool activity or missing completion markers', () => {
  for (const [tool,ok,bad] of [
    ['codex',{events:[{type:'item.completed',item:{type:'agent_message',text:'answer'}},{type:'turn.completed'}]},
      {events:[{type:'item.completed',item:{type:'agent_message',text:'partial'}}]}],
    ['claude',{json:{type:'result',subtype:'success',result:'answer'}},
      {json:{type:'result',subtype:'success',result:'partial',is_error:true}}],
    ['agy',{events:[{event:'result',result:{status:'SUCCESS',response:'answer'}}]},
      {events:[{event:'tool_call'},{event:'result',result:{status:'SUCCESS',response:'partial'}}]}],
    ['agy',{events:[{event:'result',result:{status:'SUCCESS',response:'answer'}}]},
      {events:[{event:'result',result:{status:'SUCCESS',response:'partial',denied_actions:[{}]}}]}],
    ['dsh',{events:[{type:'final',reason:{kind:'completed'},text:'answer'}]},
      {events:[{type:'tool_started'},{type:'final',reason:{kind:'completed'},text:'partial'}]}],
    ['gemini',{json:{response:'answer',stats:{tools:{totalCalls:0}}}},
      {json:{response:'partial',stats:{tools:{totalCalls:1}}}}]
  ]) {
    const driver=textDrivers.get(tool);
    assert.equal(driver.decode(ok),'answer',tool);
    assert.equal(driver.decode(bad),undefined,tool);
  }
});

test('an ACP-only workspace route cannot silently use the Gemini digest driver',async t=>{
  const {exe,root,calls}=fixture(t);
  fs.copyFileSync(exe,path.join(path.dirname(exe),'gemini'+path.extname(exe)));
  const flags=textDrivers.get('gemini').requires.join(' ');
  fs.writeFileSync(path.join(path.dirname(exe),'local.cjs'),
    "console.log(process.argv.includes('--version') ? '1.2.3' : "+JSON.stringify(flags)+");");
  const settings={tool:'gemini',cwd:root,fingerprint:agentInfo('gemini').fingerprint,prompt:'test'};
  await assert.rejects(runAgent({...settings,role:'review',onSubmit:()=>assert.fail('submitted')}),{code:'cli_version'});
  assert.deepEqual(calls(),[]);
});

test('native cancellation and an expired session produce different receipts without replay', async t => {
  const {root,calls}=fixture(t);
  const taskFilePath=path.join(root,'task.md');
  fs.writeFileSync(taskFilePath,'test');
  const cfg={kind:'auto',agent:'grok'};
  const resolvedCommand=autoAdapter.resolveCommand(cfg,root);
  const run=signal=>autoAdapter.run({cfg,stage:'implement',instanceId:'dev',repoDir:root,runDir:root,
    taskFilePath,signal,resolvedCommand,resumeSessionId:'native:s1'});
  const controller=new AbortController();
  controller.abort();
  const cancelled=await run(controller.signal);
  assert.equal(cancelled.status,'interrupted');
  assert.equal(cancelled.infra_error,null);
  process.env.FAKE_MODE='expired';
  const expired=await run();
  assert.equal(expired.infra_error,'INFRA_RESUME');
  assert.equal(expired.transport,'native');
  assert.deepEqual(expired.usage,{input_tokens:18,output_tokens:2});
  assert.equal(expired.final_md,null);
  assert.doesNotMatch(JSON.stringify(expired),/secret-never-return/);
  assert.deepEqual(calls(),['implement']);
});

test('Daysill checks ACP read-only mode before saving Kimi or OpenCode, without a prompt',async t=>{
  const {root,exe,calls}=fixture(t);
  for (const tool of ['kimi','opencode']) {
    fs.copyFileSync(exe,path.join(path.dirname(exe),tool+path.extname(exe)));
    const {fingerprint}=agentInfo(tool);
    process.env.FAKE_MODE='unsafe';
    await assert.rejects(probe(tool,root,undefined,fingerprint),{code:'cli_permission'});
    process.env.FAKE_MODE='readonly';
    await probe(tool,root,undefined,fingerprint);
    await assert.rejects(probe(tool,root,undefined,fingerprint,'missing'),{agentCode:'ACP_CONFIG'});
  }
  assert.equal(calls().filter(c=>c==='session/new').length,6);
  assert.ok(!calls().includes('session/prompt'));
});

test('Daysill retains history and grants while the chosen program is missing, but still revokes a changed scope',async t=>{
  const {root,calls}=fixture(t);
  const config={id:'p',project:{name:'demo',path:root},watch_from:'2026-01-01',scope:[],sources:['codex'],locations:{codex:{root}}};
  const project={config,state:{sources:{}}};
  for (const mode of ['kimi','opencode','my-registered-agent']) {
    const fields=[mode,'','','previous',[],'p','demo',root,config.watch_from,[['codex',{root}]],[],
      'context-and-subdirs-v1',[],'dated-increments-v1','calendar-window-v1','smart'];
    const grants={p:hash(JSON.stringify(fields))};
    const settings={mode,words:[],baseUrl:'',model:'',range:'smart',morning:'09:00',evening:'18:00',
      fingerprint:'previous',revision:1,grants};
    fs.writeFileSync(path.join(root,'ai.json'),JSON.stringify(settings));
    const reviewer=createReviewer(root,()=>[project],()=>[]);
    reviewer.reconcile();
    assert.deepEqual(reviewer.settings.grants,grants);
    assert.equal(reviewer.canRead(project),true);
    assert.equal(reviewer.acceptsPart(project,{name:'demo',grant:grants.p}),true);
    assert.equal(reviewer.channelIssue().code,'cli_missing');
    assert.ok(cliLabel(mode));
    await assert.rejects(submit(settings,'test',root,()=>assert.fail('submitted')),{code:'cli_missing'});
    config.scope=['changed'];
    reviewer.reconcile();
    assert.deepEqual(reviewer.settings.grants,{});
    config.scope=[];
  }
  assert.deepEqual(calls(),[]);
});
