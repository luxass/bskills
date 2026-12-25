#!/usr/bin/env node
// A local website that publishes test skills, to install from without a live service.
//
//   node tools/skill-server.mjs [port]
//   bskills add http://127.0.0.1:4873
//
// It serves the discovery index that any website can publish (`/.well-known/agent-skills/`), with one
// skill as a plain SKILL.md, one as a tar.gz archive and one as a zip archive. With `snapshotsOf` it
// also stands in for the download API of skills.sh. tools/live-tests.mjs uses both.

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { crc32, deflateRawSync, gzipSync } from 'node:zlib';

export const FILE_SKILL = 'hello-file';
export const TAR_SKILL = 'hello-tar';
export const ZIP_SKILL = 'hello-zip';

const INDEX = '/.well-known/agent-skills/index.json';
const SCHEMA = 'https://schemas.agentskills.io/discovery/0.2.0/schema.json';

export function skillText(name, description = `The ${name} skill`) {
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\nLive test fixture.\n`;
}

/** A gzipped tar archive of text files. */
export function tarArchive(files) {
  const blocks = [];
  for (const [path, text] of Object.entries(files)) {
    const body = Buffer.from(text);
    const header = Buffer.alloc(512);
    const octal = (value, length) => `${value.toString(8).padStart(length - 1, '0')}\0`;
    header.write(path, 0);
    header.write(octal(0o644, 8), 100);
    header.write(octal(0, 8), 108);
    header.write(octal(0, 8), 116);
    header.write(octal(body.length, 12), 124);
    header.write(octal(0, 12), 136);
    header.write(' '.repeat(8), 148);
    header.write('0', 156);
    header.write('ustar\x0000', 257);
    header.write(`${header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148);
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

/** A deflated zip archive of text files. */
export function zipArchive(files) {
  const locals = [];
  const directory = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = Buffer.from(path);
    const body = Buffer.from(text);
    const packed = deflateRawSync(body);
    // The fields that both headers share: version, flags, method, time, date, sums and lengths.
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(0x0800, 2);
    shared.writeUInt16LE(8, 4);
    shared.writeUInt16LE(0x21, 8);
    shared.writeUInt32LE(crc32(body), 10);
    shared.writeUInt32LE(packed.length, 14);
    shared.writeUInt32LE(body.length, 18);
    shared.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([Buffer.from('PK\x03\x04'), shared, name, packed]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    directory.push(Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), shared, tail, name);
    locals.push(local);
    offset += local.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06');
  end.writeUInt16LE(locals.length, 8);
  end.writeUInt16LE(locals.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

/** Each skill as `{ type, file, body }`. Change or delete one while the server runs to publish that. */
export function testSkills() {
  const files = (name) => ({ 'SKILL.md': skillText(name), 'rules/first.md': `# A rule of ${name}\n` });
  return {
    [FILE_SKILL]: { type: 'skill-md', file: 'SKILL.md', body: Buffer.from(skillText(FILE_SKILL)) },
    [TAR_SKILL]: { type: 'archive', file: 'skill.tar.gz', body: tarArchive(files(TAR_SKILL)) },
    [ZIP_SKILL]: { type: 'archive', file: 'skill.zip', body: zipArchive(files(ZIP_SKILL)) },
  };
}

/** The files of the skill `name` in a cloned repository, in the format of the skills.sh download API. */
function snapshot(repo, name) {
  const paths = readdirSync(repo, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  const isWanted = (path) => /[\\/]SKILL\.md$/.test(path) && new RegExp(`^name:\\s*${name}\\s*$`, 'm').test(readFileSync(path, 'utf8'));
  const main = paths.find(isWanted);
  if (!main) return undefined;
  const folder = dirname(main);
  const files = paths
    .filter((path) => path.startsWith(join(folder, '/')))
    .map((path) => ({ path: relative(folder, path).replaceAll('\\', '/'), contents: readFileSync(path, 'utf8') }));
  return JSON.stringify({ files, hash: createHash('sha256').update(JSON.stringify(files)).digest('hex') });
}

/**
 * Starts the server on 127.0.0.1. `requests` lists the paths it was asked for. `digests` replaces the
 * digest of a skill in the index. `snapshotsOf` is the folder of a cloned repository.
 */
export async function startSkillServer({ port = 0, snapshotsOf } = {}) {
  const skills = testSkills();
  const digests = {};
  const requests = [];
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://127.0.0.1');
    requests.push(pathname);
    const send = (body, type) => response.writeHead(200, { 'content-type': type }).end(body);
    if (pathname === INDEX) {
      const list = Object.entries(skills).map(([name, { type, file, body }]) => ({
        name,
        type,
        description: `The ${name} skill`,
        url: `${name}/${file}`,
        digest: digests[name] ?? `sha256:${createHash('sha256').update(body).digest('hex')}`,
      }));
      return send(JSON.stringify({ $schema: SCHEMA, skills: list }), 'application/json');
    }
    for (const [name, { file, body }] of Object.entries(skills)) {
      if (pathname === `${dirname(INDEX)}/${name}/${file}`) return send(body, 'application/octet-stream');
    }
    const download = pathname.match(/^\/api\/download\/[^/]+\/[^/]+\/([a-z0-9-]+)$/);
    const found = download && snapshotsOf && snapshot(snapshotsOf, download[1]);
    if (found) return send(found, 'application/json');
    response.writeHead(404).end();
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    skills,
    digests,
    requests,
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { url, skills } = await startSkillServer({ port: Number(process.argv[2] ?? 4873) });
  console.log(`Serving ${Object.keys(skills).join(', ')}\n\n  bskills add ${url}\n\nPress Ctrl+C to stop.`);
}
