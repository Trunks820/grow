import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAgent, agentInfo } from '../run-agent.mjs';
import { discoverCLI, submit } from '../../../apps/daysill/app/transport.mjs';
import { probeLocalReview } from '../../../skills/grow-me/vendor/grow-loop/src/local-probe.mjs';
import { textDrivers } from '../text-drivers.mjs';

// No real PATH, home directory, account, model or project is used.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'grow-roles-'));
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  const prior = process.env;
  process.env = { ...prior, HOME: root, USERPROFILE: root, APPDATA: root, PATH: bin, FAKE_MODE:'success' };
  t.after(() => { process.env = prior; fs.rmSync(root, {recursive:true, force:true}); });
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
    if (args[0] === 'help') { console.log(${JSON.stringify(textDrivers.get('grok').requires.join(' ')+' --sandbox --permission-mode')}); process.exit(); }
    if (args.includes('stdio')) {
      require('node:readline').createInterface({input:process.stdin}).on('line', line => {
        const {method,id} = JSON.parse(line);
        log(method);
        const result = method === 'initialize' ? {protocolVersion:mode==='old'?2:1,agentCapabilities:{}}
          : method === 'session/new' ? {sessionId:'S'} : null;
        if (result) console.log(JSON.stringify({jsonrpc:'2.0',id,result}));
        else if (method === 'session/prompt') process.exit(0);
      });
    } else {
      const prompt = fs.readFileSync(0,'utf8');
      if (prompt !== 'test') process.exit(2);
      log(args.includes('plan')?'review':args.includes('acceptEdits')?'implement':'text');
      if (mode==='quota') { console.error('429 secret-never-return');process.exit(1); }
      if (mode==='auth') { console.error('not logged in');process.exit(1); }
      if (mode==='tool') console.log(JSON.stringify({type:'tool_use'}));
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

test('negotiate before sending, fall back only before a prompt and never replay a lost answer',async t=>{
  const {calls,invoke}=fixture(t);
  assert.equal((await invoke('old','implement')).text,'answer');
  assert.deepEqual(calls(),['initialize','implement']);
  await assert.rejects(invoke('broken','implement'),{code:'cli_failed'});
  assert.deepEqual(calls(),['initialize','implement','initialize','session/new','session/prompt']);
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
