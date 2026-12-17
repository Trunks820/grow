import fs from 'node:fs';
import path from 'node:path';
import {additionalTools,adapters} from './local-ai.mjs';
import {normalize} from './sources/common.mjs';

// The desktop resolves portable mode and aliases before acquiring the directory mutex.
// All children receive the same absolute directory. Settings cannot redirect state writes.
export function dataDirectory() {
  const root = process.env.DAYSILL_DATA_DIR;
  if (!root || !path.isAbsolute(root)) throw Error('需要由 Daysill 指定数据目录。');
  return fs.realpathSync.native(root);
}

const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
export function settingsFile() {
  return path.join(dataDirectory(), 'settings.json');
}

export function readProjects(file,settings=read(file)) {
  const root = dataDirectory();
  if (path.resolve(file) !== settingsFile()) throw Error('项目设置必须位于当前数据目录。');
  if (settings.version !== 1 || !Array.isArray(settings.projects)) throw Error('无法读取项目设置。');
  const rulesFile = path.join(root, 'rules.json');
  const rules = fs.existsSync(rulesFile) ? read(rulesFile) : {};
  const ids = new Set(), names = new Set(['all']);
  const projects=settings.projects.filter(p=>p.enabled!==false).map(project => {
    const {id, name, sources = []} = project;
    if (typeof id !== 'string' || !/^[a-z0-9_-]{1,64}$/i.test(id) || ids.has(id.toLowerCase()) ||
        typeof name !== 'string' || !name.trim() || names.has(name) || /[\\/]/.test(name) ||
        !path.isAbsolute(project.path) || !Array.isArray(sources) || sources.some(s=>!adapters.has(s))) throw Error('项目编号、名称或目录无效。');
    ids.add(id.toLowerCase());
    names.add(name);
    const watchFrom = project.watch_from ?? settings.watch_from;
    if (!Number.isFinite(Date.parse(watchFrom))) throw Error('请指定记录开始时间。');
    const scope = {local_only:true, linked_paths:project.linked_paths ?? []};
    const rule = Object.hasOwn(rules, id) ? rules[id] : {};
    for (const field of ['modules','shared_modules','branch_prefixes','topics','related','other_topics']) {
      const words = rule[field] ?? [];
      if (!Array.isArray(words) || words.some(w=>typeof w !== 'string'||!w.trim())) throw Error('项目规则无效。');
      scope[field] = words;
    }
    scope.release_targets = rule.release_targets ?? {};
    scope.other_business = rule.other_business === true;
    const roots=[project.path,...scope.linked_paths].map(normalize);
    // A separately configured child keeps its own grants, even while disabled.
    const separate_paths=settings.projects.filter(p=>p!==project)
      .flatMap(p=>[p.path,...(p.linked_paths||[])]).map(normalize)
      .filter(key=>roots.some(root=>key.startsWith(root+'/'))).sort();
    return {
      version:1, id, project:{name, path:path.resolve(project.path)}, watch_from:watchFrom,
      state_dir:path.join(root, 'projects', id), scope, sources,separate_paths,
      locations:settings.locations??{},
      claude_code:{enabled:sources.includes('claude_code')},
      local_tools:sources.filter(tool=>additionalTools.includes(tool)),
      review_tools:[], seed_sources:[], tasks:[]
    };
  });
  // Derived only in memory. Other projects never enter a provider's grant or packet.
  for(const config of projects){
    config.peers=projects.filter(other=>other!==config&&!other.scope.topics.length&&!other.scope.other_business)
      .map(other=>({id:other.id,path:other.project.path,sources:other.sources,watch:other.watch_from}));
  }
  return projects;
}
