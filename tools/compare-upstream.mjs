// Runs the same commands through upstream `skills` and through bskills, each in its own temp HOME
// and project, and compares exit codes, SKILLS_* codes, JSON output and every file and link left behind.
//
//   node tools/compare-upstream.mjs <upstream cli.mjs> <bskills binary> [name filter]
//
// Scenarios use local folders and local git repositories only. Exits 1 when anything differs.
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
    } else found[name] = `file ${(stat.mode & 0o777).toString(8)} ${plain(readFileSync(path, 'utf8'), world)}`;
  };
  for (const child of readdirSync(world.root)) if (child !== 'repo' && child !== 'source') visit(join(world.root, child));
  return found;
}

const text = (path) => (world) => put(world.root, path);
const add = (...more) => ['add', '{source}', '-y', ...more];

// A step is a command line, or a function that changes the world between commands. `json: true`
// also compares stdout as JSON.
const scenarios = {
  'version flag is accepted': [['--version']],
  'help': [['--help']],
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
