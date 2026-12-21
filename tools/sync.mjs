// Share source code while keeping each installable directory complete on its own.
import { readFileSync, mkdirSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = join(root, 'packages/agent-core');
const check = process.argv.includes('--check');
const hashes = {};
let changes = 0;
const read = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
function write(relative, text) {
  const dest = join(root, relative);
  if (existsSync(dest) && read(dest) === text) return;
  changes++;
  if (check) return console.error('Out of sync:', relative);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, text);
}
function distribute(name, targets) {
  const file = read(join(source, name));
  const content = name.endsWith('.mjs')
    ? '// Generated from packages/agent-core/' + name + ' in Trunks820/grow. Run npm run sync.\n' + file
    : file;
  for (const target of targets) write(target, content);
  const me = targets.find(t => t.startsWith('skills/grow-me/vendor/grow-loop/'));
  if (me) hashes[me.slice('skills/grow-me/vendor/grow-loop/'.length)] = createHash('sha256').update(content).digest('hex');
}

// Deliberately list the modules: never copy unrelated files or local settings into a release.
const common = ['acp.mjs', 'registry.mjs', 'catalog.mjs', 'cli.mjs', 'discovery.mjs', 'text-drivers.mjs', 'run-agent.mjs'];
const modules = [...common, 'agents.mjs', 'host.mjs', 'io.mjs', 'local-probe.mjs', 'redact.mjs', 'reviewer.mjs', 'workspace.mjs',
  ...readdirSync(join(source, 'adapters')).filter(name => /^[a-z][a-z0-9-]*\.mjs$/.test(name)).sort().map(name => 'adapters/' + name)];
for (const file of modules) {
  const targets = ['skills/grow-loop/src/' + file, 'skills/grow-me/vendor/grow-loop/src/' + file];
  if (file === 'catalog.mjs') targets.push('skills/grow-me/assets/agent-catalog.mjs');
  if (common.includes(file)) targets.push('apps/daysill/vendor/grow-loop/' + file);
  distribute(file, targets);
}
distribute('LICENSE', ['skills/grow-me/vendor/grow-loop/LICENSE', 'apps/daysill/vendor/grow-loop/LICENSE']);
write('skills/grow-me/vendor/grow-loop/sha256.json', JSON.stringify(hashes, null, 2) + '\n');
if (check && changes) {
  console.error('Run npm run sync at the grow root and commit the generated files.');
  process.exitCode = 1;
} else console.log('Shared sources OK. Updated ' + changes + ' files.');
