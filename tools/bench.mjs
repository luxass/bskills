// Times the same commands on upstream `skills` and on bskills, and prints a table.
//
//   node tools/bench.mjs <upstream cli.mjs> <bskills binary> [--runs 15] [--skills 25] [--markdown FILE] [--json FILE]
//
// Every command runs in its own temporary HOME and project, without the network. A time is the whole
// process, from start to exit, as a user at a shell gets it. Exits 1 when a command fails.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at < 0 ? fallback : args.splice(at, 2)[1];
};
const runs = Number(option('--runs', '15'));
const skillCount = Number(option('--skills', '25'));
const markdownFile = option('--markdown', '');
const jsonFile = option('--json', '');
const [upstreamPath, binaryPath] = args;
if (!upstreamPath || !binaryPath || !(runs > 0) || !(skillCount > 0)) {
  console.error('Usage: node tools/bench.mjs <upstream cli.mjs> <bskills binary> [--runs N] [--skills N] [--markdown FILE] [--json FILE]');
  process.exit(2);
}

const programs = {
  upstream: [process.execPath, resolve(upstreamPath)],
  bskills: [resolve(binaryPath)],
};
const WARMUPS = 2;
// GNU time gives the peak memory of a process. Without it, the table has no memory columns.
const GNU_TIME = ['/usr/bin/time', '/bin/time'].find((path) => existsSync(path) && spawnSync(path, ['--version']).status === 0);

const root = mkdtempSync(join(tmpdir(), 'bskills-bench-'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));

/** A folder with `skillCount` skills, as a source for `add`. */
function makeSource() {
  const source = join(root, 'source');
  for (let i = 0; i < skillCount; i++) {
    const name = `skill-${String(i).padStart(2, '0')}`;
    const dir = join(source, 'skills', name);
    mkdirSync(join(dir, 'references'), { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: Benchmark skill number ${i}\n---\n\n# ${name}\n\n${'A line of instructions.\n'.repeat(40)}`);
    writeFileSync(join(dir, 'references', 'notes.md'), 'Reference notes.\n'.repeat(200));
    writeFileSync(join(dir, 'helper.sh'), '#!/bin/sh\necho ok\n');
  }
  return source;
}

/** An empty HOME with Claude Code in it, and an empty project. */
function makeWorld(name) {
  const world = { home: join(root, name, 'home'), project: join(root, name, 'project') };
  mkdirSync(join(world.home, '.claude'), { recursive: true });
  mkdirSync(world.project, { recursive: true });
  return world;
}

function run(program, world, commandArgs, { wrapper = [] } = {}) {
  const [command, ...first] = [...wrapper, ...programs[program]];
  const started = process.hrtime.bigint();
  const result = spawnSync(command, [...first, ...commandArgs], {
    cwd: world.project,
    env: { PATH: process.env.PATH, HOME: world.home, TMPDIR: root, CI: '1', NO_COLOR: '1', DISABLE_TELEMETRY: '1', GIT_CONFIG_NOSYSTEM: '1' },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  if (result.status !== 0) {
    console.error(`${program} ${commandArgs.join(' ')} exited with ${result.status}\n${result.stdout}${result.stderr}`);
    process.exit(1);
  }
  return { ms, stderr: result.stderr };
}

const source = makeSource();
const ADD = ['add', source, '--skill', '*', '-a', 'claude-code', '-y'];

/** A world where `program` has installed the skills, kept as a template to copy. */
const installed = {};
for (const program of Object.keys(programs)) {
  installed[program] = makeWorld(`installed-${program}`);
  run(program, installed[program], ADD);
}

let worldCount = 0;
const emptyWorld = () => makeWorld(`world-${worldCount++}`);
const installedWorld = (program) => {
  const world = { home: join(root, `world-${worldCount}`, 'home'), project: join(root, `world-${worldCount++}`, 'project') };
  cpSync(installed[program].home, world.home, { recursive: true, verbatimSymlinks: true });
  cpSync(installed[program].project, world.project, { recursive: true, verbatimSymlinks: true });
  return world;
};

// Each scenario: a title, the world for one run, and the command. Only the command is timed.
const scenarios = [
  ['`--version`', emptyWorld, ['--version']],
  ['`--help`', emptyWorld, ['--help']],
  [`\`list\` with ${skillCount} skills`, installedWorld, ['list']],
  [`\`list --json\` with ${skillCount} skills`, installedWorld, ['list', '--json']],
  [`\`add\` ${skillCount} skills from a folder`, emptyWorld, ADD],
  [`\`remove --all\` with ${skillCount} skills`, installedWorld, ['remove', '--all', '-y']],
];

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

function measure(program, makeScenarioWorld, commandArgs) {
  const times = [];
  for (let i = 0; i < WARMUPS + runs; i++) {
    const { ms } = run(program, makeScenarioWorld(program), commandArgs);
    if (i >= WARMUPS) times.push(ms);
  }
  let peakMb = null;
  if (GNU_TIME) {
    const { stderr } = run(program, makeScenarioWorld(program), commandArgs, { wrapper: [GNU_TIME, '-f', 'PEAK_KB=%M'] });
    peakMb = Number(/PEAK_KB=(\d+)/.exec(stderr)?.[1]) / 1024;
  }
  return { median: median(times), min: Math.min(...times), peakMb };
}

const rows = scenarios.map(([title, makeScenarioWorld, commandArgs]) => {
  const row = { title, upstream: measure('upstream', makeScenarioWorld, commandArgs), bskills: measure('bskills', makeScenarioWorld, commandArgs) };
  console.error(`${title}: upstream ${row.upstream.median.toFixed(1)} ms, bskills ${row.bskills.median.toFixed(1)} ms`);
  return row;
});

const ms = (value) => (value < 10 ? value.toFixed(1) : value.toFixed(0));
const lines = [];
if (GNU_TIME) {
  lines.push('| Command | upstream | bskills | Faster | upstream memory | bskills memory |', '| --- | ---: | ---: | ---: | ---: | ---: |');
} else {
  lines.push('| Command | upstream | bskills | Faster |', '| --- | ---: | ---: | ---: |');
}
for (const row of rows) {
  const cells = [row.title, `${ms(row.upstream.median)} ms`, `${ms(row.bskills.median)} ms`, `${(row.upstream.median / row.bskills.median).toFixed(0)}x`];
  if (GNU_TIME) cells.push(`${row.upstream.peakMb.toFixed(0)} MB`, `${row.bskills.peakMb.toFixed(0)} MB`);
  lines.push(`| ${cells.join(' | ')} |`);
}
const nodeVersion = process.version;
lines.push('', `Median of ${runs} runs after ${WARMUPS} warm-ups, on ${process.platform} ${process.arch}. Upstream runs on Node.js ${nodeVersion}. A time is the whole process, from start to exit.`);
const table = `${lines.join('\n')}\n`;

console.log(table);
if (markdownFile) writeFileSync(markdownFile, table);
if (jsonFile) writeFileSync(jsonFile, `${JSON.stringify({ runs, warmups: WARMUPS, skills: skillCount, platform: process.platform, arch: process.arch, node: nodeVersion, rows }, null, 2)}\n`);
