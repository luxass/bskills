// Runs the same commands through upstream `skills` and through bskills, each in its own temp HOME
// and project, and compares exit codes, SKILLS_* codes, JSON output and every file and link left behind.
//
//   node tools/compare-upstream.mjs <upstream cli.mjs> <bskills binary> [name filter]
//
// Scenarios use local folders and local git repositories only. Exits 1 when anything differs.
import { isUtf8 } from 'node:buffer';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

const [upstreamPath, binaryPath, filter = ''] = process.argv.slice(2);
if (!upstreamPath || !binaryPath) {
  console.error('Usage: node tools/compare-upstream.mjs <upstream cli.mjs> <bskills binary> [name filter]');
  process.exit(2);
}
const programs = {
  upstream: [process.execPath, resolve(upstreamPath)],
  bskills: [resolve(binaryPath)],
};

const REMOTE = 'https://git.example.com/team/skills.git';
const skillMd = (name, extra = '') => `---\nname: ${name}\ndescription: The ${name} skill\n${extra}---\n\n# ${name}\n`;

function put(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const gitEnv = (home) => ({
  PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com',
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
});

function commit(world, message) {
  const git = (...args) => execFileSync('git', args, { cwd: world.repo, env: gitEnv(world.home), stdio: 'ignore' });
  if (!existsSync(join(world.repo, '.git'))) git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', message);
}

/** A project, a HOME, a source folder and a git repository with the same skills. */
function makeWorld() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'bskills-compare-')));
  const world = { root, home: join(root, 'home'), project: join(root, 'project'), source: join(root, 'source'), repo: join(root, 'repo') };
  for (const dir of [world.home, world.project]) mkdirSync(dir);
  const files = {
    'skills/alpha/SKILL.md': skillMd('alpha'),
    'skills/alpha/scripts/run.sh': '#!/bin/sh\necho alpha\n',
    'skills/beta/SKILL.md': skillMd('beta'),
    'skills/hidden/SKILL.md': skillMd('hidden', 'metadata:\n  internal: true\n'),
    'skills/broken/SKILL.md': '---\nname: broken\n---\n',
  };
  for (const dir of [world.source, world.repo]) {
    put(dir, files);
    chmodSync(join(dir, 'skills/alpha/scripts/run.sh'), 0o755);
  }
  commit(world, 'first');
  // Git fetches this https URL from the local repository, so sources look like real remote ones.
  writeFileSync(join(world.home, '.gitconfig'), `[url "file://${world.repo}"]\n\tinsteadOf = ${REMOTE}\n[safe]\n\tdirectory = *\n`);
  return world;
}

function run(program, world, args, options = {}) {
  const result = spawnSync(program[0], [...program.slice(1), ...args.map((a) => fill(a, world))], {
    cwd: options.cwd ? join(world.root, options.cwd) : world.project,
    env: { PATH: process.env.PATH, HOME: world.home, TMPDIR: world.root, CI: '1', NO_COLOR: '1', NODE_DISABLE_COMPILE_CACHE: '1', DISABLE_TELEMETRY: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file', ...options.env },
    input: '', encoding: 'utf8', timeout: 60_000,
  });
  return { status: result.status ?? `signal ${result.signal}`, stdout: result.stdout, stderr: result.stderr };
}

const fill = (text, world) => text.replace('{source}', world.source).replace('{repo}', world.repo).replace('{root}', world.root);

/** Paths that differ between two runs, and times, become fixed words. */
const plain = (text, world) => text.replaceAll(world.root, '<ROOT>').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '<TIME>');

/** The error and warning codes in the output. Their wording may differ. */
const codes = (output) => [...new Set(output.match(/\b(?:B?SKILLS)_[A-Z0-9_]+\b/g) ?? [])].sort().join(' ') || 'none';

/** Every file, folder and link of the project and HOME, and whatever else is left in the root. */
function snapshot(world) {
  const found = {};
  const visit = (path) => {
    const name = relative(world.root, path);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) found[name] = `link ${plain(readlinkSync(path), world)}`;
    else if (stat.isDirectory()) {
      found[name] = `dir ${(stat.mode & 0o777).toString(8)}`;
      for (const child of readdirSync(path)) visit(join(path, child));
    } else {
      // Decoding invalid UTF-8 would turn different bytes into the same replacement character.
      const bytes = readFileSync(path);
      const content = isUtf8(bytes) ? 'text ' + plain(bytes.toString(), world) : 'bytes ' + bytes.toString('hex');
      found[name] = `file ${(stat.mode & 0o777).toString(8)} ${content}`;
    }
  };
  for (const child of readdirSync(world.root)) if (child !== 'repo' && child !== 'source') visit(join(world.root, child));
  return found;
}

const text = (path) => (world) => put(world.root, path);
const add = (...more) => ['add', '{source}', '-y', ...more];

// A step is a command line, or a function that changes the world between commands. `--json`
// also compares stdout as JSON.
const scenarios = {
  'version flag is accepted': [['--version']],
  'help': [['--help']],
  'grouped help flags': [
    ['config', 'init', '-gh'], ['config', '-xh'], ['config', '--help=true'], ['config', '--', '-gh'],
    ['use', '-ha'], ['use', '-ah'], ['use', '-sh'], ['use', '--skill', '-hh'], ['list', '-gh'],
  ],
  'unknown command': [['frobnicate']],
  'init': [['init', 'my-skill'], ['init', 'my-skill']],
  'init in the folder itself': [['init']],
  'list empty': [['list', '--json'], ['list', '-g', '--json'], ['list']],
  'list unknown agent': [['list', '-a', 'nope', '--json']],
  'add one agent': [add('-a', 'claude-code'), ['list', '--json']],
  'add two agents': [add('-a', 'claude-code', 'cursor'), ['list', '--json']],
  'add copies': [add('-a', 'claude-code', 'cursor', '--copy'), ['list', '--json']],
  'add globally': [add('-g', '-a', 'claude-code', 'codex'), ['list', '-g', '--json']],
  'add one skill': [add('-s', 'alpha', '-a', 'claude-code'), ['list', '--json']],
  'add skill that is not there': [add('-s', 'nope', '-a', 'claude-code')],
  'add unknown agent': [add('-a', 'nope')],
  'add missing folder': [['add', '{root}/nowhere', '-y']],
  'add without source': [['add']],
  'add list only': [['add', '{source}', '--list']],
  'add all': [['add', '{source}', '--all']],
  'add json': [add('-a', 'claude-code', '--json')],
  'add internal': [add('-s', 'hidden', '-a', 'claude-code')],
  'add twice': [add('-a', 'claude-code'), add('-a', 'claude-code'), ['list', '--json']],
  'add git': [['add', 'file://{repo}', '-y', '-a', 'claude-code'], ['list', '--json']],
  'add git ref': [['add', `${REMOTE}#main`, '-y', '-a', 'claude-code'], ['list', '--json']],
  'add git missing ref': [['add', `${REMOTE}#nope`, '-y', '-a', 'claude-code']],
  'add link that leaves the skill': [
    (w) => { writeFileSync(join(w.root, 'secret'), 'secret'); symlinkSync('../../../secret', join(w.source, 'skills/alpha/leak')); },
    add('-a', 'claude-code'),
  ],
  'add name that leaves the folder': [
    (w) => put(w.source, { 'skills/evil/SKILL.md': skillMd('../../../evil') }), add('-a', 'claude-code'),
  ],
  'remove one': [add('-a', 'claude-code', 'cursor'), ['remove', 'alpha', '-y'], ['list', '--json']],
  'remove from one agent': [add('-a', 'claude-code', 'cursor'), ['remove', 'alpha', '-a', 'claude-code', '-y'], ['list', '--json']],
  'remove all': [add('-a', 'claude-code'), ['remove', '--all'], ['list', '--json']],
  'remove globally': [add('-g', '-a', 'claude-code'), ['remove', 'beta', '-g', '-y'], ['list', '-g', '--json']],
  'remove what is not there': [add('-a', 'claude-code'), ['remove', 'nope', '-y']],
  'restore from lock': [
    (w) => put(w.source, { 'skills/alpha/raw.bin': Buffer.from([0, 0xfe, 1, 0xff, 13, 10, 0]) }),
    add('-a', 'claude-code'), (w) => { rmSync(join(w.project, '.agents'), { recursive: true, force: true }); rmSync(join(w.project, '.claude'), { recursive: true, force: true }); },
    ['install'], ['list', '--json'],
  ],
  'restore git from lock': [
    ['add', 'file://{repo}', '-y', '-a', 'claude-code'], (w) => rmSync(join(w.project, '.agents'), { recursive: true, force: true }), ['install'],
  ],
  'install without lock': [['install']],
  'update nothing': [['update', '-y'], ['update', '-g', '-y']],
  'update changed git source': [
    ['add', REMOTE, '-y', '-g', '-a', 'claude-code'],
    (w) => { put(w.repo, { 'skills/alpha/SKILL.md': skillMd('alpha') + 'new\n' }); commit(w, 'second'); },
    ['update', '-g', '-y'],
  ],
  'update changed git source in project': [
    ['add', 'file://{repo}', '-y', '-a', 'claude-code'],
    (w) => { put(w.repo, { 'skills/alpha/SKILL.md': skillMd('alpha') + 'new\n' }); commit(w, 'second'); },
    ['update', '-p', '-y'],
  ],
  'update removed skill': [
    ['add', REMOTE, '-y', '-g', '-a', 'claude-code'],
    (w) => { rmSync(join(w.repo, 'skills/beta'), { recursive: true }); commit(w, 'second'); },
    ['update', '-g', '-y'],
  ],
  'sync': [
    (w) => put(w.project, { 'package.json': '{"name":"p","dependencies":{"dep":"1.0.0"}}', 'node_modules/dep/package.json': '{"name":"dep","version":"1.0.0"}', 'node_modules/dep/skills/gamma/SKILL.md': skillMd('gamma') }),
    ['sync', '-y', '-a', 'claude-code', '--no-frozen-lockfile'], ['list', '--json'], ['sync', '-y', '-a', 'claude-code', '--no-frozen-lockfile'],
  ],
  'sync frozen': [
    (w) => put(w.project, { 'package.json': '{"name":"p"}', 'node_modules/dep/package.json': '{"name":"dep","version":"1.0.0"}', 'node_modules/dep/skills/gamma/SKILL.md': skillMd('gamma') }),
    ['sync', '-y', '-a', 'claude-code'],
  ],
  'sync without node_modules': [['sync', '-y']],
  'broken project lock': [text({ 'project/skills-lock.json': '{ nope' }), ['list', '--json'], ['install'], add('-a', 'claude-code')],
  'newer project lock': [text({ 'project/skills-lock.json': '{"version": 99, "skills": {}}\n' }), add('-a', 'claude-code')],
  'broken config': [text({ 'project/skills.config.yaml': 'mode: [' }), ['list', '--json'], add('-a', 'claude-code')],
  'config file sets copy mode': [text({ 'project/skills.config.yaml': '# keep me\nmode: copy\n' }), add('-a', 'claude-code', 'cursor'), ['config', 'list', '--json']],
  'config file sets symlink mode': [text({ 'project/skills.config.yaml': 'mode: symlink\n' }), add('-a', 'claude-code', 'cursor')],
  'config list': [['config', 'list', '--json'], ['config']],
  'config set and get': [['config', 'set', 'mode', 'copy'], ['config', 'get', 'mode'], ['config', 'list', '--json'], ['config', 'set', '-g', 'telemetry', 'false'], ['config', 'unset', 'mode']],
  'config unknown key': [['config', 'set', 'nope', 'x'], ['config', 'get', 'nope']],
  'migrate nothing': [['migrate', '-y']],
  'use without skill': [['use']],
  'find without query': [['find']],
};


// More cases of `sync` and `install`.
const DEP = { 'package.json': '{"name":"p","dependencies":{"dep":"1.0.0"}}', 'node_modules/dep/package.json': '{"name":"dep","version":"1.0.0"}', 'node_modules/dep/skills/gamma/SKILL.md': skillMd('gamma') };
const project = (files) => (w) => put(w.project, files);
const drop = (...paths) => (w) => { for (const p of paths) rmSync(join(w.project, p), { recursive: true, force: true }); };
const S = ['sync', '-y', '-a', 'claude-code', '--no-frozen-lockfile'];
const second = (w) => { put(w.repo, { 'skills/alpha/SKILL.md': skillMd('alpha') + 'new\n' }); commit(w, 'second'); };
const editLock = (change) => (w) => { const p = join(w.project, 'skills-lock.json'); const lock = JSON.parse(readFileSync(p, 'utf8')); change(lock.skills, lock); writeFileSync(p, JSON.stringify(lock, null, 2) + '\n'); };
const gone = (w) => { rmSync(join(w.repo, 'skills/beta'), { recursive: true }); commit(w, 'gone'); };
const gitAdd = ['add', REMOTE, '-y', '-a', 'claude-code'];
const remoteManifest = JSON.stringify({ name: 'p', skills: [{ source: REMOTE, skills: ['alpha'] }] });
Object.assign(scenarios, {
  'sync copy': [project(DEP), [...S, '--copy']],
  'sync dry run': [project(DEP), [...S, '--dry-run']],
  'sync two agents': [project(DEP), ['sync', '-y', '-a', 'claude-code', 'cursor', '--no-frozen-lockfile'], ['list', '--json']],
  'sync yes without agent': [project(DEP), ['sync', '-y', '--no-frozen-lockfile']],
  'sync all agents': [project(DEP), ['sync', '-y', '-a', '*', '--no-frozen-lockfile']],
  'sync unknown agent': [project(DEP), ['sync', '-y', '-a', 'nope']],
  'sync without a terminal or yes': [project(DEP), ['sync', '-a', 'claude-code', '--no-frozen-lockfile']],
  'sync eve': [project(DEP), ['sync', '-y', '-a', 'eve', '--no-frozen-lockfile']],
  'sync removes stale': [project(DEP), S, project({ 'package.json': '{"name":"p"}' }), S],
  'sync removes stale copy': [project(DEP), [...S, '--copy'], project({ 'package.json': '{"name":"p"}' }), S],
  'sync frozen stale': [project(DEP), S, project({ 'package.json': '{"name":"p"}' }), ['sync', '-y', '-a', 'claude-code']],
  'sync keeps edited stale copy': [project(DEP), [...S, '--copy'], (w) => { put(w.project, { 'package.json': '{"name":"p"}' }); const f = join(w.project, '.claude/skills/gamma/SKILL.md'); if (existsSync(f)) writeFileSync(f, 'mine'); }, S],
  'sync keeps an added skill': [add('-a', 'claude-code'), project({ ...DEP, 'node_modules/dep/skills/alpha/SKILL.md': skillMd('alpha') }), S],
  'sync keeps a foreign folder': [project({ ...DEP, '.claude/skills/gamma/SKILL.md': skillMd('gamma') + 'mine\n' }), S],
  'sync changed package': [project(DEP), S, project({ 'node_modules/dep/skills/gamma/SKILL.md': skillMd('gamma') + 'new\n' }), ['sync', '-y', '-a', 'claude-code'], S],
  'sync include exclude': [project({ ...DEP, 'node_modules/dep/skills/delta/SKILL.md': skillMd('delta') }), [...S, '--include', 'dep#gamma'], [...S, '--exclude', 'dep#gamma']],
  'sync gitignore': [project(DEP), [...S, '--gitignore']],
  'sync gitignore auto in a repository': [(w) => { put(w.project, DEP); execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: w.project, env: gitEnv(w.home) }); put(w.project, { '.gitignore': 'node_modules\n' }); rmSync(join(w.project, '.git/hooks'), { recursive: true, force: true }); }, [...S, '--gitignore', 'auto'], [...S, '--gitignore', 'never']],
  'sync bad gitignore': [project(DEP), [...S, '--gitignore=nope']],
  'sync recursive': [project({ 'package.json': '{"name":"p","workspaces":["packages/*"]}', 'packages/a/package.json': '{"name":"a","dependencies":{"dep":"1.0.0"}}', 'packages/a/node_modules/dep/package.json': '{"name":"dep","version":"1.0.0"}', 'packages/a/node_modules/dep/skills/gamma/SKILL.md': skillMd('gamma') }), S, [...S, '-r']],
  'sync pnpm link': [(w) => { put(w.project, { 'package.json': DEP['package.json'], 'node_modules/.pnpm/dep@1.0.0/node_modules/dep/package.json': '{"name":"dep","version":"1.0.0"}', 'node_modules/.pnpm/dep@1.0.0/node_modules/dep/skills/gamma/SKILL.md': skillMd('gamma') }); symlinkSync('.pnpm/dep@1.0.0/node_modules/dep', join(w.project, 'node_modules/dep')); }, S, ['list', '--json']],
  'sync link out of node_modules': [(w) => { put(w.project, DEP); put(w.root, { 'outside/evil/SKILL.md': skillMd('evil') }); symlinkSync(join(w.root, 'outside/evil'), join(w.project, 'node_modules/dep/skills/evil')); }, S],
  'sync broken manifests': [project({ 'package.json': '{ nope' }), S, project({ 'package.json': '{"name":"p","skills":"x"}' }), S, project({ 'package.json': '{"name":"p","skills":["not-installed"]}' }), S],
  'sync remote': [project({ 'package.json': remoteManifest }), S, second, drop('.agents', '.claude'), ['sync', '-y', '-a', 'claude-code'], S, project({ 'package.json': '{"name":"p"}' }), S],
  'sync remote frozen without lock': [project({ 'package.json': remoteManifest }), ['sync', '-y', '-a', 'claude-code']],
  'sync broken lock': [project({ ...DEP, 'skills-lock.json': '{ nope' }), S],
  'sync newer lock': [project({ ...DEP, 'skills-lock.json': '{"version": 99, "skills": {}}\n' }), S],
  'install node_modules': [project(DEP), S, drop('.agents', '.claude'), ['install', '-a', 'claude-code'], ['list', '--json']],
  'install node_modules gone': [project(DEP), S, drop('.agents', '.claude', 'node_modules'), ['install', '-a', 'claude-code']],
  'install pinned': [gitAdd, second, drop('.agents', '.claude'), ['install', '-a', 'claude-code'], ['install', '-a', 'claude-code', '--no-frozen-lockfile'], ['list', '--json']],
  'install frozen changed': [gitAdd, second, editLock((s) => { for (const e of Object.values(s)) delete e.commit; }), drop('.agents', '.claude'), ['install', '-a', 'claude-code']],
  'install unfrozen changed': [gitAdd, second, editLock((s) => { for (const e of Object.values(s)) delete e.commit; }), drop('.agents', '.claude'), ['install', '-a', 'claude-code', '--no-frozen-lockfile']],
  'install pins commits': [gitAdd, editLock((s) => { for (const e of Object.values(s)) delete e.commit; }), ['install', '-a', 'claude-code', '--no-frozen-lockfile']],
  'install frozen changed local': [add('-a', 'claude-code'), (w) => put(w.source, { 'skills/alpha/SKILL.md': skillMd('alpha') + 'new\n' }), drop('.agents', '.claude'), ['install', '-a', 'claude-code'], ['install', '-a', 'claude-code', '--no-frozen-lockfile']],
  'install one source gone': [gitAdd, project({}), add('-a', 'claude-code', '-s', 'alpha'), (w) => rmSync(w.source, { recursive: true }), drop('.agents', '.claude'), ['install', '-a', 'claude-code', '--no-frozen-lockfile']],
  'install copy': [gitAdd, drop('.agents', '.claude'), ['install', '-a', 'claude-code', '--copy']],
  'install locked copies': [[...gitAdd, '--copy'], drop('.agents', '.claude'), ['install', '-a', 'claude-code']],
  'install dry run': [gitAdd, drop('.agents', '.claude'), ['install', '-a', 'claude-code', '--dry-run']],
  'install more agents': [gitAdd, ['install', '-a', 'claude-code', 'cursor', 'windsurf']],
  'install edited': [gitAdd, project({ '.agents/skills/alpha/SKILL.md': 'mine' }), ['install', '-a', 'claude-code'], ['install', '-a', 'claude-code', '--force']],
  'install unknown agent': [gitAdd, ['install', '-a', 'nope']],
  'install skill gone upstream': [add('-a', 'claude-code'), (w) => rmSync(join(w.source, 'skills/beta'), { recursive: true }), drop('.agents', '.claude'), ['install', '-a', 'claude-code', '--no-frozen-lockfile']],
  'install lock without url': [project({ 'skills-lock.json': '{"version":2,"skills":{"alpha":{"source":"x","sourceType":"git","computedHash":"x"}}}\n' }), ['install', '-a', 'claude-code', '--no-frozen-lockfile']],
  'install v1 lock': [add('-a', 'claude-code'), editLock((s, lock) => { lock.version = 1; }), drop('.agents', '.claude'), ['install', '-a', 'claude-code'], ['install', '-a', 'claude-code', '--no-frozen-lockfile']],
  'experimental names': [project(DEP), ['experimental_sync', '-y', '-a', 'claude-code', '--no-frozen-lockfile'], drop('.agents', '.claude'), ['experimental_install', '-a', 'claude-code']],
  'ci and i': [gitAdd, drop('.agents', '.claude'), ['ci', '-a', 'claude-code'], drop('.agents', '.claude'), ['i', '-a', 'claude-code']],
  'check and update a pinned skill as JSON': [
    gitAdd, second, drop('.agents', '.claude'), ['install', '-a', 'claude-code', '--frozen-lockfile'],
    ['check', '-p', '--json'], ['upgrade', '-p', '-y', '--json'], ['check', '-p', '--json'],
  ],
  'update one skill while another disappears and returns': [
    gitAdd, gone, second, ['update', '-p', '-y', '--json'],
    (w) => { put(w.repo, { 'skills/beta/SKILL.md': skillMd('beta') + 'back\n' }); commit(w, 'back'); },
    ['check', '-p', '--json'], ['update', '-p', '-y', '--json'], ['check', '-p', '--json'],
  ],
  'migrate legacy skills as JSON': [
    project({ '.windsurf/skills/demo/SKILL.md': skillMd('demo'), '.roo/skills/other/SKILL.md': skillMd('other') }),
    ['migrate', '--all', '--dry-run', '--json'], ['migrate', '--all', '--json'], ['ls', '--json'],
    ['migrate', '--all', '--json'], ['rm', '--all', '--json'],
  ],
  'global Git policy and local config as JSON': [
    ['config', 'set', '-g', 'git.minimumAge', '10'], ['config', 'get', 'git.minimumAge', '--json'],
    ['config', 'set', '-g', 'git.verifiedOnly', 'true'], ['config', 'set', 'wellKnown.maxIndexSize', '3MiB'],
    ['config', 'path', '--json'], ['config', 'validate', '--json'], ['config', 'ls', '--json'],
    ['config', 'rm', '-g', 'git.minimumAge'], ['config', 'list', '--json'],
  ],
  'prune deleted skill': [gitAdd, gone, ['update', '-y', '-p', '--prune'], ['list', '--json']],
  'prune deleted skill json': [gitAdd, gone, ['update', '-y', '-p', '--prune', '--json']],
  'prune keeps an edited skill': [gitAdd, gone, project({ '.agents/skills/beta/SKILL.md': 'mine' }), ['update', '-y', '-p', '--prune']],
  'prune copies': [[...gitAdd, '--copy'], gone, ['update', '-y', '-p', '--prune']],
  'prune globally': [[...gitAdd, '-g'], gone, ['update', '-y', '-g', '--prune']],
  'prune one name keeps the others': [gitAdd, (w) => { rmSync(join(w.repo, 'skills'), { recursive: true }); put(w.repo, { 'README.md': 'x' }); commit(w, 'gone'); }, ['update', 'alpha', '-y', '-p', '--prune']],
  'prune with a broken source': [gitAdd, (w) => rmSync(w.repo, { recursive: true }), ['update', '-y', '-p', '--prune']],
  'prune read-only agent folder': [gitAdd, gone, (w) => chmodSync(join(w.project, '.claude/skills'), 0o555), ['update', '-y', '-p', '--prune'], (w) => chmodSync(join(w.project, '.claude/skills'), 0o755), ['update', '-y', '-p', '--prune']],
});

const isJson = (args) => args.includes('--json');
function parsed(text, world) {
  try { return JSON.stringify(JSON.parse(plain(text, world))); } catch { return `not JSON: ${plain(text, world).trim()}`; }
}

function play(program, steps) {
  const world = makeWorld();
  try {
    return steps.map((step) => {
      if (typeof step === 'function') { step(world); return { change: true }; }
      const result = run(program, world, step);
      return { args: step.join(' '), status: result.status, json: isJson(step) ? parsed(result.stdout, world) : undefined, files: snapshot(world), output: plain(result.stdout + result.stderr, world) };
    });
  } finally { rmSync(world.root, { recursive: true, force: true }); }
}

let failed = 0;
let ran = 0;
for (const [name, steps] of Object.entries(scenarios)) {
  if (!name.includes(filter)) continue;
  ran++;
  const theirs = play(programs.upstream, steps);
  const ours = play(programs.bskills, steps);
  const differences = [];
  theirs.forEach((want, i) => {
    const got = ours[i];
    if (want.change || differences.length > 0) return;
    if (want.status !== got.status) differences.push(`exit status: upstream ${want.status}, bskills ${got.status}`);
    if (codes(want.output) !== codes(got.output)) differences.push(`codes: upstream ${codes(want.output)}, bskills ${codes(got.output)}`);
    if (want.json !== got.json) differences.push(`JSON:\n    upstream ${want.json}\n    bskills  ${got.json}`);
    for (const path of new Set([...Object.keys(want.files), ...Object.keys(got.files)])) {
      if (want.files[path] !== got.files[path]) differences.push(`${path}:\n    upstream ${want.files[path] ?? 'missing'}\n    bskills  ${got.files[path] ?? 'missing'}`);
    }
    if (differences.length > 0) differences.unshift(`after \`skills ${want.args}\``, `upstream said: ${want.output.trim().slice(0, 600)}`, `bskills said: ${got.output.trim().slice(0, 600)}`);
  });
  if (differences.length > 0) { failed++; console.log(`DIFF  ${name}\n  ${differences.join('\n  ')}`); } else console.log(`same  ${name} (exit ${theirs.filter((s) => !s.change).map((s) => s.status).join(", ")})`);
}
console.log(`${ran - failed} of ${ran} scenarios match`);
process.exit(failed > 0 || ran === 0 ? 1 : 0);
