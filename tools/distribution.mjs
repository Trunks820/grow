// Local rehearsal only. This tool never pushes and never reads a token.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const initial = new Map([
  ['grow-me', '6c83c35f03725701d6762dd643bbda23309d7be5'],
  ['grow-loop', 'cf21bede9f0954090f2b67f47b6be31e10eacf7f']
]);
const [name, scratch, releaseTag] = process.argv.slice(2);
if (!initial.has(name) || !scratch) throw Error('Usage: node tools/distribution.mjs grow-me|grow-loop <new directory> [release tag]');
const root = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
const dir = resolve(scratch);
const remote = 'https://github.com/Trunks820/' + name + '.git';
const product = 'skills/' + name;
const git = (cwd, args, input) => execFileSync('git', args, {
  cwd, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' }
}).trimEnd();
const source = (...args) => git(root, args);
const sha = source('rev-parse', 'HEAD');
const version = JSON.parse(source('show', sha + ':' + product + '/package.json')).version;
const tag = name + '-v' + version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Expected a stable package version');
if (releaseTag) {
  if (releaseTag !== tag || source('rev-parse', 'refs/tags/' + tag + '^{commit}') !== sha) throw Error('Wrong release tag or commit');
  source('merge-base', '--is-ancestor', sha, 'origin/main');
}
mkdirSync(dir); // Refuse any existing directory, including the user's working clone.
const mirror = join(dir, 'candidate.git');
const client = join(dir, 'old-user');
const target = (...args) => git(mirror, args);
git(dir, ['clone', '-q', '--bare', '--single-branch', '--branch', 'main', '--no-tags', remote, mirror]);
const base = target('rev-parse', 'refs/heads/main');
git(dir, ['clone', '-q', '--no-local', '--single-branch', '--branch', 'main', mirror, client]);
const list = (run, tree) => run('ls-tree', '-z', tree).split('\0').filter(Boolean);
const github = line => line.endsWith('\t.github');
const previous = list(target, base);
const managed = commit => list(source, commit + ':' + product).filter(line => !github(line));
const next = managed(sha);
if (!next.some(line => line.endsWith('\tSKILL.md'))) throw Error('Invalid product root');
if (base !== initial.get(name)) {
  const message = target('log', '-1', '--format=%B', base);
  const origin = /^Grow-Source: ([a-f0-9]{40})$/m.exec(message)?.[1];
  if (!origin || !message.includes('Grow-Product: ' + name)) throw Error('The distribution branch advanced independently. Reconcile it before issuing a release.');
  source('merge-base', '--is-ancestor', origin, sha);
  if (JSON.stringify(managed(origin)) !== JSON.stringify(previous.filter(line => !github(line)))) throw Error('Unexpected target contents');
  const old = JSON.parse(source('show', origin + ':' + product + '/package.json')).version;
  const compare = new Intl.Collator('en', { numeric: true });
  if (releaseTag && origin !== sha && compare.compare(version, old) <= 0) throw Error('Bump the product version before releasing');
}

let head = base;
if (JSON.stringify(next) !== JSON.stringify(previous.filter(line => !github(line)))) {
  // Fetch objects locally only. The only parent of the distribution commit is the original main.
  target('fetch', '-q', '--no-tags', '--no-write-fetch-head', root, sha);
  const tree = git(mirror, ['mktree', '-z'], [...previous.filter(github), ...next].join('\0') + '\0');
  head = target('-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com',
    'commit-tree', tree, '-p', base, '-m', 'Release ' + tag, '-m', 'Grow-Product: ' + name + '\nGrow-Source: ' + sha);
  target('update-ref', 'refs/heads/main', head, base);
}
if (head !== base && target('show', '-s', '--format=%P', head) !== base) throw Error('Not a direct descendant');
git(client, ['pull', '--ff-only', '--quiet']);
if (git(client, ['rev-parse', 'HEAD']) !== head || git(client, ['status', '--porcelain']) ||
    JSON.stringify(list(target, head).filter(line => !github(line))) !== JSON.stringify(next) ||
    JSON.stringify(list(target, head).filter(github)) !== JSON.stringify(previous.filter(github))) throw Error('Upgrade verification failed');
if (readFileSync(join(client, 'SKILL.md'), 'utf8').split(/\r?\n/)[1] !== 'name: ' + name) throw Error('Wrong skill');
writeFileSync(join(dir, 'result.json'), JSON.stringify({ name, tag, source: sha, base, head }, null, 2) + '\n');
console.log(name, 'git pull --ff-only OK:', base, '->', head);
console.log('Standalone directory:', client);
