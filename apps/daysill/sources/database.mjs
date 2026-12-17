import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {isLocalAbsolute,same,within,session,iso,publicText,normalize} from './common.mjs';

export const appData=()=>process.platform==='darwin'?path.join(os.homedir(),'Library','Application Support'):
  process.env.APPDATA||path.join(os.homedir(),'AppData','Roaming');

// A single read transaction binds project ownership, message selection and parts
// to the same SQLite snapshot, including committed writes still in the WAL.
function snapshot(file,read){
  const db=new DatabaseSync(file,{readOnly:true,allowExtension:false});
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA busy_timeout=250; BEGIN');
    return read(db);
  }finally{db.close();}
}

export function databaseReader(defaultRoot,filename,index,messages){
  const cache=new WeakMap();
  function catalog(loc){
    if(!cache.has(loc)){
      const byFolder=new Map();
      for(const item of snapshot(loc.database,db=>index(db))){
        if(!isLocalAbsolute(item.directory)||!iso(item.updated)||!validId(item.id))continue;
        const key=normalize(item.directory);
        if(!byFolder.has(key))byFolder.set(key,[]);
        byFolder.get(key).push(session(loc.database,item.id,item.directory,item.updated));
      }
      cache.set(loc,byFolder);
    }
    return cache.get(loc);
  }
  return {
    locate(options){
      const root=options?.root||defaultRoot();
      return {root,database:options?.database||path.join(root,filename)};
    },
    check(loc){
      if(!isLocalAbsolute(loc.database)||!within(loc.root,loc.database)||
         !isLocalAbsolute(fs.realpathSync.native(loc.database)))throw Error('access_denied');
    },
    projects(loc,add){
      for(const rows of catalog(loc).values()){
        let newest=0;
        for(const r of rows)newest=Math.max(newest,Date.parse(r.updated_at));
        add(rows[0].workspace_path,newest);
      }
    },
    sessions(loc,root){return catalog(loc).get(normalize(root))||[];},
    allowed(loc,s){return validId(s.session_id)&&same(s.file,loc.database)&&within(loc.root,s.file);},
    readSession(source,root){
      return snapshot(source.file,db=>{
        const [owner]=index(db,source.session_id);
        if(!owner||!same(owner.directory,root))return null;
        return messages(db,owner);
      });
    }
  };
}
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,160}$/.test(id);
export function visibleMessage(row){
  if(!['user','assistant'].includes(row.role)||typeof row.body!=='string')return null;
  const body=publicText(row.body);
  if(!body||/^<(?:system|tool_result|task-notification|command-[\w-]+)\b/i.test(body))return null;
  return {body,role:row.role,time:iso(row.time),nativeId:row.id,model:row.model};
}

const table=(db,name)=>!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
function index(db,id){
  // OpenCode v2 uses session_v2 even when the legacy schema remains on disk.
  const v2=table(db,'session_v2');
  const name=v2?'session_v2':'session';
  const cols=db.prepare(`PRAGMA table_info(${name})`).all().map(r=>r.name);
  if(!cols.includes('directory'))throw Error('index_unavailable');
  const conditions=['parent_id IS NULL'];
  if(cols.includes('time_deleted'))conditions.push('time_deleted IS NULL');
  if(cols.includes('task_type'))conditions.push("task_type='interactive'");
  if(cols.includes('revert'))conditions.push('revert IS NULL');
  if(id)conditions.push('id=?');
  const rows=db.prepare(`SELECT id,directory,time_updated AS updated FROM ${name}
    WHERE ${conditions.join(' AND ')}`).all(...(id?[id]:[]));
  if(id&&rows.length)rows[0].v2=v2;
  return rows;
}
function messages(db,{id,directory,v2}){
  if(v2&&db.prepare("SELECT 1 FROM session_message WHERE session_id=? AND type='location-switched' LIMIT 1").get(id))return null;
  const sql=v2?`SELECT id,type AS role,time_created AS time,
    json_extract(data,'$.text') AS text,json_extract(data,'$.model.id') AS model,
    json_extract(data,'$.time.completed') AS completed
    FROM session_message WHERE session_id=? AND type IN ('user','assistant')
    AND json_extract(data,'$.error') IS NULL ORDER BY seq`:
    `SELECT id,json_extract(data,'$.role') AS role,time_created AS time,
      json_extract(data,'$.path.cwd') AS cwd,
      coalesce(json_extract(data,'$.modelID'),json_extract(data,'$.modelId')) AS model
    FROM message WHERE session_id=? AND json_extract(data,'$.role') IN ('user','assistant')
    AND json_extract(data,'$.error') IS NULL AND json_extract(data,'$.synthetic') IS NOT 1
    AND json_extract(data,'$.summary') IS NOT 1
    AND coalesce(json_extract(data,'$.semantics.kind'),'user_prompt') IN ('user_prompt','assistant_response')
    AND coalesce(json_extract(data,'$.anchor.origin'),'realUser') NOT IN ('synthetic','backgroundResult','subagentResult')
    AND coalesce(json_extract(data,'$.semantics.uiVisibility'),'visible')='visible'
    AND coalesce(json_extract(data,'$.semantics.transcriptVisibility'),'visible')='visible'
    AND coalesce(json_extract(data,'$.visibility'),'visible') NOT IN ('hidden','debug')
    ORDER BY time_created,id`;
  const parts=v2? (table(db,'session_part')?db.prepare(`SELECT json_extract(data,'$.text') AS text
    FROM session_part WHERE message_id=? AND session_id=? AND type='text' ORDER BY ordinal`):null):
    db.prepare(`SELECT json_extract(data,'$.text') AS text FROM part
      WHERE message_id=? AND session_id=? AND json_extract(data,'$.type')='text'
      AND json_extract(data,'$.synthetic') IS NOT 1 AND json_extract(data,'$.ignored') IS NOT 1
      ORDER BY time_created,id`);
  const inline=v2?db.prepare(`SELECT json_extract(c.value,'$.text') AS text
    FROM session_message m,json_each(m.data,'$.content') c
    WHERE m.id=? AND m.session_id=? AND json_extract(c.value,'$.type')='text' ORDER BY c.key`):null;
  const out=[];
  for(const row of db.prepare(sql).iterate(id)){
    if(row.cwd&&!same(row.cwd,directory))return null;
    if(v2&&row.role==='assistant'&&!row.completed)continue;
    let body=row.text;
    if(!v2||row.role==='assistant'){
      let blocks=parts?.all(row.id,id)||[];
      if(!blocks.length&&inline)blocks=inline.all(row.id,id);
      body=blocks.map(b=>b.text).filter(t=>typeof t==='string').join('\n');
    }
    const message=visibleMessage({...row,body});
    if(message)out.push(message);
  }
  return out;
}

export const zcode=databaseReader(()=>path.join(process.env.ZCODE_DATA_BASE_DIR||os.homedir(),'.zcode','cli','db'),'db.sqlite',index,messages);
export const opencode=databaseReader(()=>path.join(process.env.XDG_DATA_HOME||path.join(os.homedir(),'.local','share'),'opencode'),'opencode.db',index,messages);
