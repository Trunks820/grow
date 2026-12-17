// Local readers are independent of the model used to prepare a review.
import fs from 'node:fs';
import * as codex from './sources/codex.mjs';
import * as claude from './sources/claude_code.mjs';
import * as agy from './sources/antigravity.mjs';
import * as dsh from './sources/dsh.mjs';
import * as grok from './sources/grok.mjs';
import * as gemini from './sources/gemini.mjs';
import {zcode,opencode} from './sources/database.mjs';
import {cursor} from './sources/cursor.mjs';
import {claudeDesktop,qoder} from './sources/desktop.mjs';
import {isLocalAbsolute} from './sources/common.mjs';

function agySource(name,suffix){
  const {reviewCLI,...reader}=agy;
  return {...reader,name,tier:2,family:'antigravity',locate:options=>agy.locate({
    ...options,root:options?.root||agy.locate().root+suffix
  })};
}

export const adapters = new Map([
  ['codex', {name:'Codex',tier:1,kind:'桌面端 / CLI',...codex}],
  ['claude_code', {name:'Claude Code',tier:1,kind:'共享记录',...claude}],
  ['claude_desktop',{name:'Claude Code 桌面端',tier:2,family:'claude_code',kind:'独立记录',...claudeDesktop}],
  ['antigravity', {name:'Antigravity App',tier:2,...agy}],
  ['antigravity_ide',agySource('Antigravity IDE','-ide')],
  ['antigravity_cli',agySource('Antigravity CLI','-cli')],
  ['cursor',{name:'Cursor',tier:2,kind:'桌面端',...cursor}],
  ['zcode',{name:'ZCode',tier:2,kind:'桌面端 / CLI',...zcode}],
  ['opencode',{name:'OpenCode',tier:2,kind:'桌面端 / CLI',...opencode}],
  ['qoder',{name:'Qoder',tier:2,kind:'IDE',...qoder}],
  ['dsh', {name:'DeepSeek Harness',tier:2,...dsh}],
  ['grok', {name:'Grok Build',tier:2,...grok}],
  ['gemini', {name:'Gemini CLI',tier:2,...gemini}]
]);
export const additionalTools=[...adapters.keys()].filter(id=>!['codex','claude_code','antigravity'].includes(id));
export function location(tool,settings){
  const adapter=adapters.get(tool);
  const info=adapter.locate(settings.locations?.[tool]);
  if(!isLocalAbsolute(info.root)||!fs.statSync(info.root,{throwIfNoEntry:false})?.isDirectory())throw Error('source_missing');
  if(info.database&&(!isLocalAbsolute(info.database)||!fs.statSync(info.database,{throwIfNoEntry:false})?.isFile()))throw Error('index_unavailable');
  adapter.check?.(info);
  return info;
}
export function issue(err){
  if(['source_missing','index_unavailable','metadata_too_large'].includes(err.message))return err.message;
  return ['EPERM','EACCES'].includes(err.code)?'access_denied':'read_error';
}
