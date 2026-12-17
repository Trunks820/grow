import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {appData,databaseReader,visibleMessage} from './database.mjs';
import {isLocalAbsolute,uuid,readMeta,same,within} from './common.mjs';

function folder(uri){
  if(typeof uri==='string'){
    if(isLocalAbsolute(uri))return uri;
    try{
      const url=new URL(uri);
      if(url.protocol==='file:'&&!url.host)return fileURLToPath(url);
    }catch{}
  }
  if(uri&&typeof uri==='object'&&(!uri.scheme||uri.scheme==='file')&&!uri.authority){
    if(isLocalAbsolute(uri.fsPath))return uri.fsPath;
    const raw=uri.path;
    if(typeof raw==='string')return process.platform==='win32'?raw.replace(/^\/(?=[a-z]:\/)/i,''):raw;
  }
}

// Never reconstruct a path from .cursor/projects/<slug>. Distinct folders
// can have identical slugs. Resolve only explicit local workspace identities.
function workspace(db,key){
  if(!/^[a-f0-9]{32}$/i.test(key))return;
  const dir=path.resolve(db.location(),'../../workspaceStorage');
  const file=path.join(dir,key,'workspace.json');
  if(within(dir,file))return folder(readMeta(file)?.folder);
}
const asTime=t=>typeof t==='string'&&/^\d{13}$/.test(t)?Number(t):t;
function index(db,id){
  const rows=db.prepare(`SELECT composerId AS id,workspaceId,coalesce(lastUpdatedAt,createdAt) AS updated,
    CASE WHEN json_valid(CAST(value AS TEXT)) THEN json_extract(CAST(value AS TEXT),'$.workspaceIdentifier.uri') END AS uri
    FROM composerHeaders WHERE isSubagent IS NOT 1 ${id?'AND composerId=?':''}`);
  const result=[],folders=new Map();
  for(const row of rows.iterate(...(id?[id]:[]))){
    if(!uuid.test(row.id))continue;
    let directory;
    if(row.uri){
      let uri=row.uri;
      if(typeof uri==='string'&&uri.startsWith('{'))uri=JSON.parse(uri);
      directory=folder(uri);
    }else{
      if(!folders.has(row.workspaceId))folders.set(row.workspaceId,workspace(db,row.workspaceId));
      directory=folders.get(row.workspaceId);
    }
    if(isLocalAbsolute(directory))result.push({id:row.id,directory,updated:asTime(row.updated)});
  }
  return result;
}

function messages(db,{id,directory}){
  const meta=db.prepare(`SELECT json_extract(CAST(value AS TEXT),'$.fullConversationHeadersOnly') AS headers,
    json_extract(CAST(value AS TEXT),'$.gitWorktree.worktreePath') AS worktree,
    json_extract(CAST(value AS TEXT),'$.composerId') AS owner
    FROM cursorDiskKV WHERE key=?`).get('composerData:'+id);
  if(!meta)return [];
  if((meta.worktree&&!same(meta.worktree,directory))||(meta.owner&&meta.owner!==id))return null;
  const headers=JSON.parse(meta.headers);
  if(!Array.isArray(headers))throw Error('index_unavailable');
  const bubble=db.prepare(`SELECT json_extract(CAST(value AS TEXT),'$.type') AS kind,
    json_extract(CAST(value AS TEXT),'$.text') AS body,
    json_extract(CAST(value AS TEXT),'$.createdAt') AS time,
    json_extract(CAST(value AS TEXT),'$.bubbleId') AS native,
    json_extract(CAST(value AS TEXT),'$.isSimulatedMsg') AS simulated,
    json_extract(CAST(value AS TEXT),'$.toolFormerData') IS NOT NULL AS tool
    FROM cursorDiskKV WHERE key=?`);
  const out=[];
  for(const h of headers){
    if(!uuid.test(h?.bubbleId)||![1,2].includes(h.type))continue;
    const row=bubble.get('bubbleId:'+id+':'+h.bubbleId);
    if(!row||row.kind!==h.type||row.simulated||row.tool||h.isSimulatedMsg||
       (row.native&&row.native!==h.bubbleId))continue;
    const msg=visibleMessage({role:row.kind===1?'user':'assistant',body:row.body,
      time:asTime(row.time??h.createdAt),id:h.bubbleId});
    if(msg)out.push(msg);
  }
  return out;
}
export const cursor=databaseReader(()=>path.join(appData(),'Cursor','User','globalStorage'),'state.vscdb',index,messages);
