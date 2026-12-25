#!/usr/bin/env node
// Runs upstream's e2e cases that apply to the CLI against any `skills` program. GitHub is live;
// tools/skill-server.mjs stands in for skills.sh and for a website with skills.
//
//   node tools/live-tests.mjs [options] -- <program> [arguments]
//   node tools/live-tests.mjs --skip-unreachable -- /tmp/bskills
//   node tools/live-tests.mjs --filter rename -- node /path/to/skills/bin/cli.mjs
//
// Each case gets its own HOME, project and temp folder below one temp root, which is deleted at the
// end. A case that needs a service out of reach is SKIPPED with --skip-unreachable, never passed.
//
// The npm cases run no package manager: they use a prepared node_modules folder with the same shape.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  rmSync, writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';

import { FILE_SKILL, TAR_SKILL, ZIP_SKILL, skillText, startSkillServer, tarArchive } from './skill-server.mjs';

const USAGE = `Usage: node tools/live-tests.mjs [options] -- <program> [arguments]

  --filter <text>      Run only the cases whose name contains <text>
  --skip-unreachable   Skip the cases that need a service that cannot be reached
  --list               Print the names of the cases, and run none
  --timeout <seconds>  Limit for each run of the program (default 170)`;

/** The services a case can need, and a request that shows whether each works. */
const SERVICES = {
  'github.com': 'https://github.com/anthropics/skills/info/refs?service=git-upload-pack',
  'api.github.com': 'https://api.github.com/rate_limit',
  'raw.githubusercontent.com': 'https://raw.githubusercontent.com/vercel-labs/agent-skills/HEAD/README.md',
};
const GITHUB = ['github.com', 'api.github.com'];

/**
 * The variables a child may inherit, as in upstream's e2e/env.ts. The rest is dropped, so the program
 * cannot see an agent session, a config override or a CI marker of the caller.
 */
const PASSED_VARIABLES = [
  'PATH', 'Path', 'PATHEXT', 'SystemRoot', 'ComSpec', 'WINDIR', 'LANG',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'NODE_USE_ENV_PROXY',
  'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'GIT_SSL_CAINFO', 'GITHUB_TOKEN', 'GH_TOKEN',
];

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;

let program = [];
let timeoutMs = 170_000;
let tempRoot = '';
const children = new Set();

// ---------------------------------------------------------------------------------------------
// Sandbox

/** Runs a program to its end. The event loop stays free, since some cases host a server. */
function runProgram(command, args, { cwd, env, check = true }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    children.add(child);
    const out = [];
    const err = [];
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      children.delete(child);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      children.delete(child);
      const stdout = Buffer.concat(out).toString('utf8');
      const stderr = Buffer.concat(err).toString('utf8');
      const result = { code, stdout, stderr, output: (stdout + stderr).replace(ANSI, '') };
      const ending = timedOut ? `was stopped after ${timeoutMs / 1000} s` : `exited with ${code}`;
      if (timedOut || (check && code !== 0)) reject(new Error(`\`${args.join(' ')}\` ${ending}\n${result.output}`));
      else resolve(result);
    });
  });
}

function withLocalHosts(value) {
  return ['127.0.0.1', 'localhost', value].filter(Boolean).join(',');
}

/** A throwaway user: a HOME of its own and an empty project. */
class Sandbox {
  constructor(name) {
    this.root = mkdtempSync(join(tempRoot, `${name}-`));
    this.home = join(this.root, 'home');
    this.project = join(this.root, 'project');
    this.temp = join(this.root, 'tmp');
    for (const dir of [this.home, this.project, this.temp]) mkdirSync(dir);
  }

  env(extra = {}) {
    const env = {};
    for (const key of PASSED_VARIABLES) if (process.env[key] !== undefined) env[key] = process.env[key];
    return {
      ...env,
      HOME: this.home,
      USERPROFILE: this.home,
      TMPDIR: this.temp,
      TEMP: this.temp,
      TMP: this.temp,
      DISABLE_TELEMETRY: '1',
      NO_COLOR: '1',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      // Some cases host a server.
      NO_PROXY: withLocalHosts(process.env.NO_PROXY),
      no_proxy: withLocalHosts(process.env.no_proxy),
      ...extra,
    };
  }

  /** Runs the program under test. A status other than 0 fails the case, unless `check` is false. */
  skills(args, { env, check } = {}) {
    return runProgram(program[0], [...program.slice(1), ...args], { cwd: this.project, env: this.env(env), check });
  }

  async skillsJson(args, options) {
    const result = await this.skills([...args, '--json'], options);
    try {
      return JSON.parse(result.stdout);
    } catch {
      throw new Error(`Expected JSON from \`${args.join(' ')} --json\`:\n${result.output}`);
    }
  }

  path(...parts) {
    return join(this.project, ...parts);
  }

  homePath(...parts) {
    return join(this.home, ...parts);
  }

  projectLock() {
    return readJson(this.path('skills-lock.json'));
  }

  globalLock() {
    return readJson(this.homePath('.agents', '.skill-lock.json'));
  }
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function editJson(path, edit) {
  const json = readJson(path);
  edit(json);
  writeFileSync(path, JSON.stringify(json, null, 2));
}

function writeTree(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** The sorted names in a folder, or none when it does not exist. */
function entries(dir) {
  return existsSync(dir) ? readdirSync(dir).sort() : [];
}

function isSymlink(path) {
  return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
}

/** The name in the SKILL.md of an installed skill. */
function skillName(dir) {
  const path = join(dir, 'SKILL.md');
  assert.ok(existsSync(path), `No SKILL.md in ${dir} (contents: ${entries(dir).join(', ') || 'none'})`);
  const name = readFileSync(path, 'utf8').match(/^name:\s*["']?([^"'\n]+?)["']?\s*$/m)?.[1];
  assert.ok(name, `SKILL.md in ${dir} has no name`);
  return name;
}

// ---------------------------------------------------------------------------------------------
// Assertions

function includes(text, part) {
  assert.ok(text.includes(part), `Expected ${JSON.stringify(part)} in:\n${text}`);
}

function excludes(text, part) {
  assert.ok(!text.includes(part), `Did not expect ${JSON.stringify(part)} in:\n${text}`);
}

/** Checks the given fields, and ignores the others. */
function hasFields(value, fields) {
  assert.ok(value, `Expected an object with ${JSON.stringify(fields)}, got ${value}`);
  const picked = Object.fromEntries(Object.keys(fields).map((key) => [key, value[key]]));
  assert.deepEqual(picked, fields);
}

function names(list) {
  return list.map((item) => item.name).sort();
}

// ---------------------------------------------------------------------------------------------
// Cases

const cases = [];

/** Adds a case. `needs` names the services without which it cannot pass. */
function test(name, needs, run) {
  cases.push({ name, needs, run });
}

// e2e/github.e2e.ts

const REPOS = [
  {
    source: 'anthropics/skills', minSkills: 15, one: 'pdf', two: ['frontend-design', 'skill-creator'],
    known: ['pdf', 'frontend-design', 'skill-creator'],
  },
  {
    source: 'mattpocock/skills', minSkills: 20, one: 'tdd', two: ['grill-me', 'code-review'],
    known: ['tdd', 'grill-me', 'code-review'],
  },
  {
    // Snapshots on skills.sh serve this one, with a clone as the fallback.
    source: 'vercel-labs/agent-skills', minSkills: 5, one: 'web-design-guidelines',
    two: ['vercel-react-best-practices', 'vercel-composition-patterns'],
    known: ['web-design-guidelines', 'vercel-react-best-practices'],
  },
];

for (const repo of REPOS) {
  const { source, one, two } = repo;
  const group = `github: ${source}`;

  test(`${group}: lists skills without writing anything`, GITHUB, async () => {
    const box = new Sandbox('list');
    const { output } = await box.skills(['add', source, '--list']);
    for (const name of repo.known) includes(output, name);
    assert.deepEqual(entries(box.project), []);
  });

  test(`${group}: installs one skill into a single agent and records it in skills-lock.json`, GITHUB, async () => {
    const box = new Sandbox('one');
    const [installed] = await box.skillsJson(['add', source, '--skill', one, '-a', 'claude-code', '-y']);
    hasFields(installed, { name: one, status: 'installed', scope: 'project', agents: ['Claude Code'] });
    assert.equal(skillName(box.path('.claude', 'skills', one)), one);
    const lock = box.projectLock().skills[one];
    hasFields(lock, { source, sourceType: 'github' });
    assert.match(lock.skillPath, new RegExp(`(^|/)${one}/SKILL\\.md$`));
    assert.match(lock.computedHash, /^[0-9a-f]{64}$/);
  });

  test(`${group}: symlinks skills into several agents, lists them, then removes one`, GITHUB, async () => {
    const box = new Sandbox('multi');
    const all = [one, ...two].sort();
    const results = await box.skillsJson(['add', source, '--skill', one, ...two, '-a', 'claude-code', 'codex', 'cursor', '-y']);
    assert.deepEqual(names(results), all);
    for (const result of results) hasFields(result, { status: 'installed', mode: 'symlink' });
    for (const name of all) {
      const canonical = box.path('.agents', 'skills', name);
      const link = box.path('.claude', 'skills', name);
      assert.equal(skillName(canonical), name);
      assert.ok(isSymlink(link));
      assert.equal(realpathSync(link), realpathSync(canonical));
    }

    const listed = await box.skillsJson(['ls']);
    assert.deepEqual(names(listed), all);
    for (const entry of listed) {
      hasFields(entry, { scope: 'project', source, sourceType: 'github' });
      assert.ok(entry.agents.includes('Claude Code'));
    }
    assert.equal((await box.skillsJson(['ls', '-a', 'claude-code'])).length, all.length);

    await box.skills(['remove', one, '-y']);
    assert.ok(!existsSync(box.path('.agents', 'skills', one)));
    assert.ok(!existsSync(box.path('.claude', 'skills', one)));
    assert.equal(box.projectLock().skills[one], undefined);
    for (const name of two) {
      assert.equal(skillName(box.path('.claude', 'skills', name)), name);
      assert.ok(box.projectLock().skills[name]);
    }

    await box.skills(['remove', '--all']);
    assert.deepEqual(entries(box.path('.agents', 'skills')), []);
    assert.deepEqual(entries(box.path('.claude', 'skills')), []);
    assert.deepEqual(await box.skillsJson(['ls']), []);
  });

  test(`${group}: installs every skill with --skill "*"`, GITHUB, async () => {
    const box = new Sandbox('all');
    const results = await box.skillsJson(['add', source, '--skill', '*', '-a', 'codex', '-y']);
    assert.deepEqual(results.filter((result) => result.status !== 'installed'), []);
    assert.ok(results.length >= repo.minSkills, `only ${results.length} skills`);
    const dirs = entries(box.path('.agents', 'skills'));
    for (const name of repo.known) assert.ok(dirs.includes(name), `${name} is missing`);
    assert.equal(dirs.length, results.length);
    for (const dir of dirs) skillName(box.path('.agents', 'skills', dir));
    assert.deepEqual(Object.keys(box.projectLock().skills).sort(), dirs);
  });

  test(`${group}: restores project skills from skills-lock.json`, GITHUB, async () => {
    const box = new Sandbox('restore');
    await box.skills(['add', source, '--skill', ...two, '-a', 'codex', '-y']);
    const before = box.projectLock();
    rmSync(box.path('.agents'), { recursive: true, force: true });
    await box.skills(['install', '--frozen-lockfile']);
    for (const name of two) assert.equal(skillName(box.path('.agents', 'skills', name)), name);
    assert.deepEqual(box.projectLock(), before);
  });

  test(`${group}: installs and removes globally`, GITHUB, async () => {
    const box = new Sandbox('global');
    const [installed] = await box.skillsJson(['add', source, '--skill', one, '-g', '-a', 'claude-code', '-y']);
    hasFields(installed, { name: one, status: 'installed', scope: 'global' });
    assert.equal(skillName(box.homePath('.claude', 'skills', one)), one);
    assert.deepEqual(entries(box.project), []);
    const lock = box.globalLock();
    assert.equal(lock.version, 3);
    hasFields(lock.skills[one], { source, sourceType: 'github' });
    assert.match(lock.skills[one].skillFolderHash, /^[0-9a-f]{40}$/);
    assert.deepEqual(names(await box.skillsJson(['ls', '-g'])), [one]);
    assert.deepEqual(await box.skillsJson(['ls']), []);

    await box.skills(['remove', '-g', one, '-y']);
    assert.ok(!existsSync(box.homePath('.claude', 'skills', one)));
    assert.deepEqual(box.globalLock().skills, {});
    assert.deepEqual(await box.skillsJson(['ls', '-g']), []);
  });

  test(`${group}: reports a missing skill without installing anything`, GITHUB, async () => {
    const box = new Sandbox('missing');
    const result = await box.skills(['add', source, '--skill', 'definitely-not-a-real-skill-e2e', '-a', 'codex', '-y'], { check: false });
    assert.notEqual(result.code, 0);
    assert.deepEqual(entries(box.path('.agents', 'skills')), []);
  });
}

// e2e/blob.e2e.ts

const BLOB_SOURCE = 'vercel-labs/agent-skills';
const BLOB_SKILLS = ['web-design-guidelines', 'vercel-react-best-practices'];

/** Adds a case where tools/skill-server.mjs stands in for skills.sh, with files from a fresh clone. */
function snapshotTest(name, run) {
  test(`blob: ${name}`, [...GITHUB, 'raw.githubusercontent.com'], async () => {
    const box = new Sandbox('snapshots');
    const repo = join(box.root, 'repo');
    await runProgram('git', ['clone', '-q', '--depth', '1', `https://github.com/${BLOB_SOURCE}`, repo], { cwd: box.root, env: box.env() });
    const server = await startSkillServer({ snapshotsOf: repo });
    try {
      await run({ server, env: { SKILLS_DOWNLOAD_URL: server.url } });
    } finally {
      await server.close();
    }
  });
}

/** Checks that the skills came from the server. The program may ask for the other skills too. */
function hasDownloaded(server, skills) {
  for (const name of skills) assert.ok(server.requests.includes(`/api/download/${BLOB_SOURCE}/${name}`), `${name} was not downloaded`);
}

snapshotTest('installs from snapshots without cloning, identical to a git clone', async ({ server, env }) => {
  const install = async (extra) => {
    const box = new Sandbox('blob');
    const { output } = await box.skills(['add', BLOB_SOURCE, '--skill', ...BLOB_SKILLS, '-a', 'codex', '-y', ...extra], { env });
    return { box, output };
  };
  const blob = await install([]);
  excludes(blob.output, 'falling back');
  excludes(blob.output, 'Cloning repository');
  hasDownloaded(server, BLOB_SKILLS);
  const count = server.requests.length;
  const clone = await install(['--full-depth']);
  assert.equal(server.requests.length, count);
  for (const name of BLOB_SKILLS) {
    const fromBlob = blob.box.path('.agents', 'skills', name);
    const fromClone = clone.box.path('.agents', 'skills', name);
    assert.equal(skillName(fromBlob), name);
    assert.equal(readFileSync(join(fromBlob, 'SKILL.md'), 'utf8'), readFileSync(join(fromClone, 'SKILL.md'), 'utf8'));
    const { computedHash, skillPath } = clone.box.projectLock().skills[name];
    hasFields(blob.box.projectLock().skills[name], { computedHash, skillPath });
    assert.deepEqual(entries(fromBlob), entries(fromClone));
  }
});

snapshotTest('records the GitHub folder hash for global blob installs', async ({ server, env }) => {
  const box = new Sandbox('blob-global');
  const [name] = BLOB_SKILLS;
  const { output } = await box.skills(['add', BLOB_SOURCE, '--skill', name, '-g', '-a', 'claude-code', '-y'], { env });
  excludes(output, 'Cloning repository');
  hasDownloaded(server, [name]);
  assert.equal(skillName(box.homePath('.claude', 'skills', name)), name);
  const entry = box.globalLock().skills[name];
  hasFields(entry, { source: BLOB_SOURCE, sourceType: 'github' });
  assert.match(entry.skillFolderHash, /^[0-9a-f]{40}$/);
  includes((await box.skills(['check', '-g'], { env })).output, 'All global skills are up to date');
});

// e2e/rename.e2e.ts

const RENAMES = [
  { source: 'anthropics/skills', skill: 'pdf', alias: 'acme-pdf' },
  { source: BLOB_SOURCE, skill: 'web-design-guidelines', alias: 'acme-design' },
];

for (const { source, skill, alias } of RENAMES) {
  test(`rename: ${source}: installs under the new name and keeps it through update, list and remove`, GITHUB, async () => {
    const box = new Sandbox('rename');
    const [installed] = await box.skillsJson(['add', source, '--skill', skill, '--rename', alias, '-a', 'claude-code', '-y']);
    hasFields(installed, { name: alias, status: 'installed' });
    assert.deepEqual(entries(box.path('.claude', 'skills')), [alias]);
    assert.equal(skillName(box.path('.claude', 'skills', alias)), alias);
    const lock = box.projectLock();
    assert.deepEqual(Object.keys(lock.skills), [alias]);
    hasFields(lock.skills[alias], { source, sourceType: 'github', skillName: skill });
    assert.match(lock.skills[alias].skillPath, new RegExp(`(^|/)${skill}/SKILL\\.md$`));

    const listed = await box.skillsJson(['ls']);
    assert.equal(listed.length, 1);
    hasFields(listed[0], { name: alias, source, renamedFrom: skill, status: 'tracked' });
    includes((await box.skills(['ls'])).output, `(renamed from ${skill})`);

    const check = await box.skills(['check'], { check: false });
    excludes(check.output, 'has an update');
    assert.equal(check.code, 0);

    // A wrong hash forces an update: looked up by the source name, installed under the new one.
    const hash = lock.skills[alias].computedHash;
    editJson(box.path('skills-lock.json'), (json) => {
      json.skills[alias].computedHash = '0'.repeat(64);
    });
    const outdated = await box.skills(['check'], { check: false });
    includes(outdated.output, `${alias} has an update`);
    assert.equal(outdated.code, 1);
    includes((await box.skills(['update', '-p', '-y'])).output, `Updated ${alias}`);
    assert.deepEqual(entries(box.path('.claude', 'skills')), [alias]);
    assert.equal(skillName(box.path('.claude', 'skills', alias)), alias);
    hasFields(box.projectLock().skills[alias], { skillName: skill, computedHash: hash });

    await box.skills(['remove', alias, '-y']);
    assert.deepEqual(entries(box.path('.claude', 'skills')), []);
    assert.deepEqual(box.projectLock().skills, {});
  });

  test(`rename: ${source}: restores under the new name from skills-lock.json`, GITHUB, async () => {
    const box = new Sandbox('rename-restore');
    await box.skills(['add', source, '--skill', skill, '-a', 'codex', '-y']);
    await box.skills(['add', source, '--skill', skill, '--rename', alias, '-a', 'codex', '-y']);
    const before = box.projectLock();
    rmSync(box.path('.agents'), { recursive: true, force: true });
    await box.skills(['experimental_install', '--frozen-lockfile']);
    assert.deepEqual(entries(box.path('.agents', 'skills')), [alias, skill].sort());
    for (const name of [alias, skill]) assert.equal(skillName(box.path('.agents', 'skills', name)), name);
    assert.deepEqual(box.projectLock(), before);
  });
}

test('rename: rewrites the shared copy and links agents to it', GITHUB, async () => {
  const box = new Sandbox('rename-symlink');
  await box.skills(['add', 'anthropics/skills', '--skill', 'pdf', '--rename', 'acme-pdf', '-a', 'claude-code', 'codex', '-y']);
  const canonical = box.path('.agents', 'skills', 'acme-pdf');
  const link = box.path('.claude', 'skills', 'acme-pdf');
  assert.equal(skillName(canonical), 'acme-pdf');
  assert.ok(isSymlink(link));
  assert.equal(realpathSync(link), realpathSync(canonical));
  assert.ok(!existsSync(box.path('.agents', 'skills', 'pdf')));
});

test('rename: keeps the new name when a global skill is updated', GITHUB, async () => {
  const box = new Sandbox('rename-global');
  await box.skills(['add', 'anthropics/skills', '--skill', 'pdf', '--rename', 'acme-pdf', '-g', '-a', 'claude-code', '-y']);
  const { skillFolderHash, ...entry } = box.globalLock().skills['acme-pdf'];
  hasFields(entry, { source: 'anthropics/skills', sourceType: 'github', skillName: 'pdf' });
  assert.match(skillFolderHash, /^[0-9a-f]{40}$/);
  assert.equal(skillName(box.homePath('.claude', 'skills', 'acme-pdf')), 'acme-pdf');
  editJson(box.homePath('.agents', '.skill-lock.json'), (json) => {
    json.skills['acme-pdf'].skillFolderHash = '0'.repeat(40);
  });
  includes((await box.skills(['update', '-g', '-y'])).output, 'Updated acme-pdf');
  assert.deepEqual(entries(box.homePath('.claude', 'skills')), ['acme-pdf']);
  assert.equal(skillName(box.homePath('.claude', 'skills', 'acme-pdf')), 'acme-pdf');
  const { skills } = box.globalLock();
  assert.deepEqual(Object.keys(skills), ['acme-pdf']);
  hasFields(skills['acme-pdf'], { skillName: 'pdf', skillFolderHash });
});

test('rename: refuses to rename several skills at once without writing anything', GITHUB, async () => {
  const box = new Sandbox('rename-multiple');
  const result = await box.skills(['add', 'anthropics/skills', '--skill', 'pdf', 'docx', '--rename', 'acme', '-a', 'codex', '-y'], { check: false });
  assert.notEqual(result.code, 0);
  includes(result.output, '--rename installs one skill');
  assert.deepEqual(entries(box.project), []);
});

// Upstream renames both in one `installSkills` call; the CLI renames one skill per run.
test('rename: renames several skills, one per run', GITHUB, async () => {
  const box = new Sandbox('rename-several');
  for (const name of ['pdf', 'docx']) {
    await box.skills(['add', 'anthropics/skills', '--skill', name, '--rename', `acme-${name}`, '-a', 'claude-code', '-y']);
  }
  const listed = await box.skillsJson(['ls']);
  assert.deepEqual(listed.map((entry) => [entry.name, entry.renamedFrom]).sort(), [['acme-docx', 'docx'], ['acme-pdf', 'pdf']]);
  assert.equal(skillName(box.path('.claude', 'skills', 'acme-pdf')), 'acme-pdf');
  hasFields(box.projectLock().skills['acme-docx'], { skillName: 'docx' });
  const unknown = await box.skills(['add', 'anthropics/skills', '--skill', 'nope', '--rename', 'x', '-a', 'claude-code', '-y'], { check: false });
  assert.notEqual(unknown.code, 0);
  includes(unknown.output, 'SKILLS_NO_MATCHING_SKILLS');
});

// e2e/well-known.e2e.ts

// Upstream uses vercel.com as the website. Here tools/skill-server.mjs is one.

const SITE_SKILLS = [FILE_SKILL, TAR_SKILL, ZIP_SKILL];

function siteTest(name, run) {
  test(name, [], async () => {
    const site = await startSkillServer();
    try {
      await run(site, new Sandbox('site'));
    } finally {
      await site.close();
    }
  });
}

siteTest('well-known: lists skills from the discovery index', async (site, box) => {
  const { output } = await box.skills(['add', site.url, '--list']);
  for (const name of SITE_SKILLS) includes(output, name);
  assert.ok(site.requests.includes('/.well-known/agent-skills/index.json'));
  assert.deepEqual(entries(box.project), []);
});

siteTest('well-known: installs skill-md and archive artifacts, then removes them', async (site, box) => {
  await box.skills(['add', site.url, '--skill', ...SITE_SKILLS, '-a', 'claude-code', '-y']);
  const lock = box.projectLock().skills;
  for (const name of SITE_SKILLS) {
    assert.equal(skillName(box.path('.claude', 'skills', name)), name);
    hasFields(lock[name], { sourceUrl: site.url, sourceType: 'well-known' });
    assert.match(lock[name].wellKnownDigest, /^sha256:[0-9a-f]{64}$/);
  }
  for (const name of [TAR_SKILL, ZIP_SKILL]) {
    assert.equal(readFileSync(box.path('.claude', 'skills', name, 'rules', 'first.md'), 'utf8'), `# A rule of ${name}\n`);
  }
  await box.skills(['remove', ...SITE_SKILLS, '-y']);
  for (const name of SITE_SKILLS) assert.ok(!existsSync(box.path('.claude', 'skills', name)));
  assert.deepEqual(box.projectLock().skills, {});
});

siteTest('well-known: installs globally into the home directory', async (site, box) => {
  const installed = box.homePath('.claude', 'skills', FILE_SKILL);
  await box.skills(['add', site.url, '--skill', FILE_SKILL, '-g', '-a', 'claude-code', '-y']);
  assert.equal(skillName(installed), FILE_SKILL);
  hasFields(box.globalLock().skills[FILE_SKILL], { sourceType: 'well-known' });
  await box.skills(['remove', '-g', FILE_SKILL, '-y']);
  assert.ok(!existsSync(installed));
});

siteTest('site: updates a skill that the website changed', async (site, box) => {
  await box.skills(['add', site.url, '--skill', ...SITE_SKILLS, '-a', 'claude-code', '-y']);
  assert.equal((await box.skills(['check', '-p'], { check: false })).code, 0);
  site.skills[FILE_SKILL].body = Buffer.from(`${skillText(FILE_SKILL)}Second version.\n`);
  assert.equal((await box.skills(['check', '-p'], { check: false })).code, 1);
  await box.skills(['update', '-p', '-y']);
  includes(readFileSync(box.path('.claude', 'skills', FILE_SKILL, 'SKILL.md'), 'utf8'), 'Second version.');
  assert.equal((await box.skills(['check', '-p'], { check: false })).code, 0);
});

siteTest('site: restores skills from skills-lock.json', async (site, box) => {
  await box.skills(['add', site.url, '--skill', ...SITE_SKILLS, '-a', 'codex', '-y']);
  const before = box.projectLock();
  rmSync(box.path('.agents'), { recursive: true });
  await box.skills(['install', '--frozen-lockfile']);
  for (const name of SITE_SKILLS) assert.equal(skillName(box.path('.agents', 'skills', name)), name);
  assert.deepEqual(box.projectLock(), before);
});

siteTest('site: refuses a skill whose digest is wrong', async (site, box) => {
  site.digests[ZIP_SKILL] = `sha256:${'0'.repeat(64)}`;
  const { code } = await box.skills(['add', site.url, '--skill', ZIP_SKILL, '-a', 'claude-code', '-y'], { check: false });
  assert.notEqual(code, 0);
  assert.deepEqual(entries(box.project), []);
});

// e2e/api.e2e.ts, where the CLI has the same behavior. Upstream's other cases use only the library.

test('api: exposes the version and the supported agents', [], async () => {
  const box = new Sandbox('api-meta');
  assert.match((await box.skills(['--version'])).stdout.trim(), /^\d+\.\d+\.\d+/);
  writeTree(box.project, { 'src/demo/SKILL.md': skillText('demo') });
  const { output, code } = await box.skills(['add', './src', '-a', 'nope', '-y'], { check: false });
  assert.notEqual(code, 0);
  for (const agent of ['claude-code', 'codex', 'universal']) includes(output, agent);
});

test('api: detects agents from the sandbox HOME and project only', [], async () => {
  // `add -y` names the agents it found, or takes all of them when it found none.
  const box = new Sandbox('api-detect');
  writeTree(box.project, { 'src/demo/SKILL.md': skillText('demo') });
  const target = async () => (await box.skills(['add', './src', '-y'])).output.match(/Installing to.*/)?.[0] ?? '';
  assert.match(await target(), /^Installing to all \d+ agents/);
  mkdirSync(box.homePath('.bob'));
  assert.match(await target(), /^Installing to: IBM Bob,/);
});

test('api: installs and removes a GitHub source without printing', GITHUB, async () => {
  const box = new Sandbox('api-github');
  const pair = [...BLOB_SKILLS].sort();
  const run = await box.skills(['add', BLOB_SOURCE, '--skill', ...pair, '-a', 'claude-code', 'codex', '-y', '--quiet']);
  assert.equal(run.stdout.trim(), '');
  assert.equal(run.stderr.trim(), '');
  for (const name of pair) {
    assert.equal(skillName(box.path('.agents', 'skills', name)), name);
    assert.ok(isSymlink(box.path('.claude', 'skills', name)));
    hasFields(box.projectLock().skills[name], { source: BLOB_SOURCE, sourceType: 'github' });
  }
  assert.deepEqual(names(await box.skillsJson(['ls'])), pair);
  await box.skills(['remove', pair[0], '-y']);
  assert.ok(!existsSync(box.path('.agents', 'skills', pair[0])));
  assert.deepEqual(Object.keys(box.projectLock().skills), [pair[1]]);
});

test('api: pins a git clone to a ref', GITHUB, async () => {
  const box = new Sandbox('api-ref');
  await box.skills(['add', 'anthropics/skills#main', '--skill', 'pdf', '-a', 'codex', '-y']);
  hasFields(box.projectLock().skills.pdf, { source: 'anthropics/skills', sourceType: 'github', ref: 'main' });
  const missing = await box.skills(['add', 'anthropics/skills#no-such-branch-e2e', '--skill', 'pdf', '-a', 'codex', '-y'], { check: false });
  assert.notEqual(missing.code, 0);
  includes(missing.output, 'SKILLS_GIT_CLONE_FAILED');
});

siteTest('api: copies a well-known skill into a plain directory', async (site, box) => {
  await box.skills(['add', site.url, '--skill', FILE_SKILL, '-a', 'universal', '--copy', '-y']);
  const dir = box.path('.agents', 'skills', FILE_SKILL);
  assert.ok(lstatSync(dir).isDirectory());
  assert.equal(skillName(dir), FILE_SKILL);
});

test('api: reports failures with their codes', GITHUB, async () => {
  const box = new Sandbox('api-errors');
  const failures = [
    ['SKILLS_INVALID_AGENTS', [BLOB_SOURCE, '-a', 'nope']],
    ['SKILLS_NO_MATCHING_SKILLS', [BLOB_SOURCE, '--skill', 'nope', '-a', 'codex']],
    ['SKILLS_LOCAL_PATH_NOT_FOUND', ['./missing-dir']],
    ['SKILLS_GIT_AUTH_FAILED', ['vercel-labs/skills-e2e-repo-that-does-not-exist']],
  ];
  for (const [code, args] of failures) {
    const result = await box.skills(['add', ...args, '-y'], { check: false });
    assert.notEqual(result.code, 0);
    includes(result.output, code);
  }
  assert.deepEqual(entries(box.project), []);
});

// e2e/npm.e2e.ts, with a prepared node_modules in place of `npm install`

/** Writes an installed package, and names it in the package.json of the project. */
function addPackage(box, manifest, files) {
  writeTree(box.path('node_modules', manifest.name), { 'package.json': JSON.stringify(manifest), ...files });
  editJson(box.path('package.json'), (json) => {
    json.devDependencies = { ...json.devDependencies, [manifest.name]: manifest.version };
  });
}

function npmSandbox(name) {
  const box = new Sandbox(name);
  writeTree(box.project, { 'package.json': JSON.stringify({ name: `e2e-${name}`, private: true }) });
  return box;
}

test('npm: links skills shipped by a package and cleans up after uninstall', [], async () => {
  const box = npmSandbox('npm-registry');
  const version = '0.9.1';
  addPackage(box, { name: 'agent-browser', version }, { 'skills/agent-browser/SKILL.md': skillText('agent-browser') });
  const sync = (...extra) => box.skills(['sync', '-a', 'claude-code', '-y', ...extra]);
  await sync();
  const canonical = box.path('.agents', 'skills', 'agent-browser');
  const link = box.path('.claude', 'skills', 'agent-browser');
  assert.equal(skillName(link), 'agent-browser');
  assert.ok(isSymlink(canonical));
  assert.equal(realpathSync(canonical), realpathSync(box.path('node_modules', 'agent-browser', 'skills', 'agent-browser')));
  assert.equal(realpathSync(link), realpathSync(canonical));
  hasFields(box.projectLock().skills['agent-browser'], { source: 'agent-browser', sourceType: 'node_modules', version });

  await sync('--frozen-lockfile');

  rmSync(box.path('node_modules', 'agent-browser'), { recursive: true });
  editJson(box.path('package.json'), (json) => delete json.devDependencies);
  await sync();
  assert.equal(lstatSync(canonical, { throwIfNoEntry: false }), undefined);
  assert.equal(lstatSync(link, { throwIfNoEntry: false }), undefined);
  assert.equal(box.projectLock().skills['agent-browser'], undefined);
});

test('npm: syncs a package with dist/skills and a remote skills pack', GITHUB, async () => {
  const box = npmSandbox('npm-tarball');
  addPackage(
    box,
    { name: '@e2e/skill-lib', version: '1.2.3', files: ['dist'], skills: ['mattpocock/skills@tdd'] },
    { 'dist/skills/lib-helper/SKILL.md': skillText('lib-helper', 'Helper skill shipped in dist/skills') }
  );
  const sync = (...extra) => box.skills(['sync', '--copy', '-a', 'claude-code', '-y', ...extra]);
  const dry = await sync('--dry-run');
  includes(dry.output, 'lib-helper');
  assert.match(dry.output, /mattpocock\/skills ← @e2e\/skill-lib \(remote\)/);
  assert.deepEqual(entries(box.path('.agents')), []);
  assert.ok(!existsSync(box.path('skills-lock.json')));

  await sync('--exclude', '@e2e/skill-lib#tdd');
  assert.deepEqual(entries(box.path('.claude', 'skills')), ['lib-helper']);

  await sync();
  assert.equal(skillName(box.path('.claude', 'skills', 'lib-helper')), 'lib-helper');
  assert.equal(skillName(box.path('.claude', 'skills', 'tdd')), 'tdd');
  assert.ok(!isSymlink(box.path('.agents', 'skills', 'lib-helper')));
  const lock = box.projectLock().skills;
  hasFields(lock['lib-helper'], { source: '@e2e/skill-lib', sourceType: 'node_modules', version: '1.2.3' });
  hasFields(lock.tdd, { source: 'mattpocock/skills', sourceType: 'github' });
});

test('npm: does nothing in a project without skill-shipping dependencies', [], async () => {
  const box = npmSandbox('npm-empty');
  await box.skills(['sync', '-a', 'claude-code', '-y']);
  assert.deepEqual(entries(box.path('.agents', 'skills')), []);
  assert.deepEqual(entries(box.path('.claude', 'skills')), []);
});

// e2e/notion.e2e.ts: `ntn` is a stand-in on PATH, and a local server has the archives

const PAGE_ID = '0123456789abcdef0123456789abcdef';
const PAGE_UUID = '01234567-89ab-cdef-0123-456789abcdef';
const PAGE_URL = `https://www.notion.so/acme/Release-Notes-Skill-${PAGE_ID}`;

const FAKE_NTN = `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_NTN_LOG, JSON.stringify(args) + '\\n');
const route = JSON.parse(readFileSync(process.env.FAKE_NTN_ROUTES, 'utf8'))[args[1]];
if (args[0] !== 'api' || route === undefined || route.fail) {
  process.stderr.write((route?.fail ?? 'unknown route ' + args.join(' ')) + '\\n');
  process.exit(1);
}
process.stdout.write(JSON.stringify(route));
`;

/** A gzipped tar archive of text files below the folder `top`. */
function packArchive(top, files) {
  return tarArchive(Object.fromEntries(Object.entries(files).map(([path, text]) => [`${top}/${path}`, text])));
}

const ARCHIVES = {
  '/team-pack.tgz': packArchive('team-pack', {
    'skills/notion-alpha/SKILL.md': skillText('notion-alpha'),
    'skills/notion-beta/SKILL.md': skillText('notion-beta'),
    'skills/notion-beta/reference.md': '# Reference\n',
  }),
  '/other-pack.tgz': packArchive('other-pack', { 'skills/notion-gamma/SKILL.md': skillText('notion-gamma') }),
  '/page-skill.tgz': packArchive('page-skill', {
    'SKILL.md': skillText('release-notes'),
    'examples/sample.md': '# Sample\n',
  }),
};

/** Adds a case that runs with the stand-in for `ntn` and the archive server. */
function notionTest(name, run, routesOf = notionRoutes) {
  test(`notion: ${name}`, [], async () => {
    const server = createServer((request, response) => {
      const body = ARCHIVES[request.url];
      if (body) response.writeHead(200, { 'content-type': 'application/gzip', 'content-length': body.length }).end(body);
      else response.writeHead(404).end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const box = new Sandbox('notion');
      const bin = join(box.root, 'bin');
      const log = join(box.root, 'ntn-calls.log');
      const routes = join(box.root, 'ntn-routes.json');
      writeTree(box.root, {
        'bin/ntn': FAKE_NTN,
        'ntn-calls.log': '',
        'ntn-routes.json': JSON.stringify(routesOf(`http://127.0.0.1:${server.address().port}`)),
      });
      chmodSync(join(bin, 'ntn'), 0o755);
      const env = {
        PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
        FAKE_NTN_ROUTES: routes,
        FAKE_NTN_LOG: log,
      };
      const calls = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
      await run({ box, env, calls });
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
}

function notionRoutes(base) {
  const packs = [
    { id: 'pack-team', name: 'Team Pack', description: 'Shared team skills', version_id: 'v1' },
    { id: 'pack-other', name: 'Other Pack', description: 'Unrelated skills', version_id: 'v7' },
  ];
  return {
    '/v1/users/me': { object: 'user', bot: { workspace_name: 'Acme E2E' } },
    '/v1/ai/plugins': { results: packs, next_cursor: null, has_more: false },
    '/v1/ai/plugins/pack-team': { id: 'pack-team', version_id: 'v1', url: `${base}/team-pack.tgz` },
    '/v1/ai/plugins/pack-other': { id: 'pack-other', version_id: 'v7', url: `${base}/other-pack.tgz` },
    [`/v1/ai/skills/${PAGE_UUID}`]: { id: PAGE_UUID, version_id: 'p1', url: `${base}/page-skill.tgz` },
  };
}

notionTest('lists packs from the authenticated workspace', async ({ box, env, calls }) => {
  const { output } = await box.skills(['add', 'notion', '--list'], { env });
  for (const part of ['Acme E2E', 'Team Pack', 'Other Pack']) includes(output, part);
  assert.deepEqual(entries(box.project), []);
  const listCall = calls().find((args) => args[1] === '/v1/ai/plugins');
  for (const part of ['api', 'page_size==100', '--notion-version']) assert.ok(listCall?.includes(part), `${part} is missing`);
});

notionTest('installs a selected pack and removes its skills', async ({ box, env, calls }) => {
  await box.skills(['add', 'notion', '--skill', 'team-pack', '-a', 'claude-code', '-y'], { env });
  const skill = (name) => box.path('.claude', 'skills', name);
  assert.equal(skillName(skill('notion-alpha')), 'notion-alpha');
  assert.equal(skillName(skill('notion-beta')), 'notion-beta');
  assert.ok(existsSync(join(skill('notion-beta'), 'reference.md')));
  assert.ok(!existsSync(skill('notion-gamma')));
  assert.ok(!calls().some((args) => args[1] === '/v1/ai/plugins/pack-other'));
  await box.skills(['remove', 'notion-alpha', 'notion-beta', '-y'], { env });
  assert.deepEqual(entries(box.path('.claude', 'skills')), []);
});

notionTest('installs every pack without progress output with --quiet -y', async ({ box, env }) => {
  const { stdout } = await box.skills(['add', 'notion', '-a', 'codex', '--quiet', '-y'], { env });
  assert.equal(stdout.trim(), '');
  assert.deepEqual(entries(box.path('.agents', 'skills')), ['notion-alpha', 'notion-beta', 'notion-gamma']);
});

notionTest('installs a single skill from a Notion page URL with --quiet', async ({ box, env, calls }) => {
  const { stdout } = await box.skills(['add', PAGE_URL, '-a', 'claude-code', '--quiet', '-y'], { env });
  assert.equal(stdout.trim(), '');
  const dir = box.path('.claude', 'skills', 'release-notes');
  assert.equal(skillName(dir), 'release-notes');
  assert.ok(existsSync(join(dir, 'examples', 'sample.md')));
  assert.ok(calls().some((args) => args[1] === `/v1/ai/skills/${PAGE_UUID}`));
});

notionTest('locks Notion installs so update and restore fetch them through ntn again', async ({ box, env, calls }) => {
  await box.skills(['add', 'notion', '--skill', 'team-pack', '-a', 'codex', '-y'], { env });
  await box.skills(['add', PAGE_URL, '-a', 'codex', '-y'], { env });
  const { skills } = box.projectLock();
  hasFields(skills['notion-alpha'], {
    source: 'notion', sourceType: 'download', sourceUrl: 'notion://packs/pack-team', skillPath: 'skills/notion-alpha/SKILL.md',
  });
  hasFields(skills['release-notes'], {
    sourceType: 'download', sourceUrl: `https://www.notion.so/${PAGE_ID}`, skillPath: 'SKILL.md',
  });
  includes((await box.skills(['update', '-p', '-y'], { env })).output, 'All project skills are up to date');

  const before = calls().length;
  for (const name of ['notion-beta', 'release-notes']) rmSync(box.path('.agents', 'skills', name), { recursive: true });
  await box.skills(['install'], { env });
  for (const name of ['notion-beta', 'release-notes']) assert.equal(skillName(box.path('.agents', 'skills', name)), name);
  const routes = calls().slice(before).map((args) => args[1]);
  for (const route of ['/v1/ai/plugins/pack-team', `/v1/ai/skills/${PAGE_UUID}`]) assert.ok(routes.includes(route), `${route} was not fetched`);
});

notionTest(
  'surfaces ntn failures on stderr with --quiet',
  async ({ box, env }) => {
    const result = await box.skills(['add', 'notion', '--quiet', '-y'], { env, check: false });
    assert.notEqual(result.code, 0);
    assert.equal(result.stdout.trim(), '');
    includes(result.stderr, 'Unauthorized: run ntn login');
    assert.deepEqual(entries(box.project), []);
  },
  () => ({ '/v1/users/me': { fail: 'not logged in' }, '/v1/ai/plugins': { fail: 'Unauthorized: run ntn login' } })
);

test('notion: explains how to get ntn when it is not installed', [], async () => {
  const box = new Sandbox('notion-missing');
  const { output } = await box.skills(['add', 'notion', '--list'], { env: { PATH: box.temp }, check: false });
  includes(output, 'Notion CLI (ntn) is required');
  includes(output, 'ntn login');
});

// tests/local-lock.test.ts: the case that needs separate processes

test('local-lock: retains all entries across concurrent OS processes', [], async () => {
  const box = new Sandbox('lock-race');
  const all = Array.from({ length: 8 }, (_, i) => `skill-${i}`);
  for (const name of all) writeTree(box.root, { [`sources/${name}/SKILL.md`]: skillText(name) });
  await Promise.all(all.map((name) => box.skills(['add', join(box.root, 'sources', name), '-a', 'codex', '-y'])));
  assert.deepEqual(Object.keys(box.projectLock().skills), all);
  assert.deepEqual(entries(box.project), ['.agents', 'skills-lock.json']);
});

// ---------------------------------------------------------------------------------------------
// Runner

/** Why each service that the cases need is out of reach. */
async function findUnreachable(selected) {
  const needed = [...new Set(selected.flatMap((item) => item.needs))];
  const problems = await Promise.all(
    needed.map(async (service) => {
      try {
        const response = await fetch(SERVICES[service], { signal: AbortSignal.timeout(20_000) });
        await response.body?.cancel();
        return response.ok ? undefined : [service, `status ${response.status}`];
      } catch (error) {
        return [service, error.cause?.code ?? error.name];
      }
    })
  );
  return new Map(problems.filter(Boolean));
}

/** The full path of a command on PATH, since some cases replace PATH. */
function findCommand(command) {
  if (command.includes('/')) return realpathSync(command);
  const found = (process.env.PATH ?? '').split(delimiter).map((dir) => join(dir, command)).find((path) => existsSync(path));
  return found ?? command;
}

/** Hides the tokens that the program inherits, should it ever print one. */
function hideTokens(text) {
  for (const key of ['GITHUB_TOKEN', 'GH_TOKEN']) if (process.env[key]) text = text.replaceAll(process.env[key], '***');
  return text;
}

function cleanUp() {
  for (const child of children) child.kill('SIGKILL');
  if (tempRoot) rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5 });
}

async function main() {
  const split = process.argv.indexOf('--');
  const { values } = parseArgs({
    args: process.argv.slice(2, split < 0 ? undefined : split),
    options: {
      filter: { type: 'string', default: '' },
      'skip-unreachable': { type: 'boolean', default: false },
      list: { type: 'boolean', default: false },
      timeout: { type: 'string', default: '170' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) return console.log(USAGE);
  const selected = cases.filter((item) => item.name.includes(values.filter));
  if (values.list) return console.log(selected.map((item) => item.name).join('\n'));
  program = split < 0 ? [] : process.argv.slice(split + 1);
  timeoutMs = Number(values.timeout) * 1000;
  if (program.length === 0 || selected.length === 0 || !(timeoutMs > 0)) {
    console.error(program.length > 0 && selected.length === 0 ? `No case has "${values.filter}" in its name.` : USAGE);
    process.exitCode = 2;
    return;
  }

  program[0] = findCommand(program[0]);
  tempRoot = realpathSync(mkdtempSync(join(tmpdir(), 'skills-live-')));
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      cleanUp();
      process.exit(130);
    });
  }
  const counts = { PASSED: 0, FAILED: 0, SKIPPED: 0 };
  try {
    const unreachable = values['skip-unreachable'] ? await findUnreachable(selected) : new Map();
    for (const { name, needs, run } of selected) {
      const missing = needs.filter((service) => unreachable.has(service));
      if (missing.length > 0) {
        counts.SKIPPED++;
        console.log(`SKIPPED ${name} (${missing.map((service) => `${service}: ${unreachable.get(service)}`).join(', ')})`);
        continue;
      }
      const start = performance.now();
      const seconds = () => `${((performance.now() - start) / 1000).toFixed(1)} s`;
      try {
        await run();
        counts.PASSED++;
        console.log(`PASSED  ${name} (${seconds()})`);
      } catch (error) {
        counts.FAILED++;
        console.log(`FAILED  ${name} (${seconds()})`);
        console.log(hideTokens(String(error.message)).replace(ANSI, '').replace(/^/gm, '    '));
      }
    }
  } finally {
    cleanUp();
  }
  console.log(`\n${counts.PASSED} passed, ${counts.FAILED} failed, ${counts.SKIPPED} skipped, of ${selected.length}`);
  if (counts.FAILED > 0) process.exitCode = 1;
}

await main();
