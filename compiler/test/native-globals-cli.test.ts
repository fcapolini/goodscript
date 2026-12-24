/**
 * The globals a native program has without importing them: what they give is typed, so
 * that it can be read without writing the type out. Built by `gsc`, since what it declares
 * to the program is the point.
 */

import { execFile, execFileSync } from 'child_process';
import * as fs from 'fs';
import { createServer } from 'http';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { afterAll, describe, expect, it } from 'vitest';
import { compileCommand } from '../src/cli/commands.js';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-globals-'));
afterAll(() => fs.rmSync(directory, { recursive: true, force: true }));

async function build(source: string, mode: 'gc' | 'ownership'): Promise<string> {
  const at = fs.mkdtempSync(path.join(directory, 'case-'));
  const file = path.join(at, 'main-gs.ts');
  fs.writeFileSync(file, source);
  const binary = path.join(at, 'app');
  const result = await compileCommand({
    files: [file], gsTarget: 'cpp', gsMemory: mode, outDir: path.join(at, 'out'), output: binary,
  });
  expect(result.errors).toEqual([]);
  return binary;
}

async function run(source: string, mode: 'gc' | 'ownership'): Promise<string[]> {
  const binary = await build(source, mode);
  return execFileSync(binary, { cwd: path.dirname(binary), encoding: 'utf-8' }).trimEnd().split('\n');
}

describe.each(['gc', 'ownership'] as const)('native globals (%s)', mode => {
  it('types what FileSystem and FileSystemAsync give', async () => {
    expect(await run(`
FileSystem.writeText('a.txt', 'one\\ntwo');
const text = FileSystem.readText('a.txt');
for (const line of text.split('\\n')) console.log(line.length, line.toUpperCase());
FileSystem.mkdir('d');
FileSystem.writeText('d/x', '1');
const names = FileSystem.readDir('d');
console.log(names.length, names.join(',').length);
async function main(): Promise<void> {
  const again = await FileSystemAsync.readText('a.txt');
  console.log(again.length, again.indexOf('two'));
}
main();
`, mode)).toEqual(['3 ONE', '3 TWO', '1 1', '7 4']);
  }, 120000);

  it('makes usable directories with mkdir, parents too when asked', async () => {
    expect(await run(`
FileSystem.mkdir('a', true);
FileSystem.writeText('a/x', '1');
FileSystem.mkdir('b/c/d', true);
FileSystem.mkdir('b/c/d', true);
FileSystem.writeText('b/c/d/x', '2');
FileSystem.mkdir('e', false);
FileSystem.writeText('e/x', '3');
try { FileSystem.mkdir('f/g'); console.log('made'); } catch { console.log('no parent'); }
async function main(): Promise<void> {
  await FileSystemAsync.mkdir('h/i', true);
  await FileSystemAsync.writeText('h/i/x', '4');
  console.log(FileSystem.readText('a/x') + FileSystem.readText('b/c/d/x') + FileSystem.readText('e/x') + FileSystem.readText('h/i/x'));
}
main();
`, mode)).toEqual(['no parent', '1234']);
  }, 120000);

  it('reads the bytes of a file, and writes them again', async () => {
    expect(await run(`
function total(bytes: Uint8Array): number { let sum = 0; for (const b of bytes) sum += b; return sum; }
function maybe(path: string): Uint8Array | null { return FileSystem.exists(path) ? FileSystem.readBytes(path) : null; }
FileSystem.writeText('f', 'abé');
const bytes = FileSystem.readBytes('f');
console.log(bytes.length, bytes[0], bytes[3], total(bytes), bytes.slice(0, 2).join(','), bytes.indexOf(98));
FileSystem.writeBytes('g', bytes);
console.log(FileSystem.readText('g'), maybe('g')?.length, maybe('none') === null);
async function main(): Promise<void> {
  const again: Uint8Array = await FileSystemAsync.readBytes('g');
  await FileSystemAsync.writeBytes('h', again.slice(1));
  console.log(await FileSystemAsync.readText('h'), again.length + 1);
}
main();
`, mode)).toEqual(['4 97 169 559 97,98 1', 'abé 4 true', 'bé 5']);
  }, 120000);

  it.each([
    ['a new one', 'const a = new Uint8Array(3); console.log(a.length);'],
    ['writing a byte', 'const a = FileSystem.readBytes("f"); a[0] = 300;'],
    ['adding to a byte', 'const a = FileSystem.readBytes("f"); a[0]++;'],
    ['a method that changes it', 'const a = FileSystem.readBytes("f"); a.fill(0);'],
  ])('says that a Uint8Array can only be read: %s', async (_, source) => {
    const file = path.join(directory, 'refused-gs.ts');
    fs.writeFileSync(file, source);
    const result = await compileCommand({ files: [file], gsTarget: 'cpp', gsMemory: mode, noEmit: true });
    expect(result.errors.join('\n')).toContain('the bytes of a Uint8Array can only be read');
  }, 60000);

  it('takes FileStat and FileType by name', async () => {
    expect(await run(`
function latest(paths: string[]): FileStat | null {
  let found: FileStat | null = null;
  for (const p of paths) if (FileSystem.exists(p)) found = FileSystem.stat(p);
  return found;
}
function describe(s?: FileStat): string { return s ? 'size ' + s.size : 'none'; }
FileSystem.writeText('a.txt', 'abc');
const all: FileStat[] = [FileSystem.stat('a.txt')];
const one = latest(['a.txt']);
console.log(all.length, all[0].size, all[0].path, all[0].type === FileType.File);
if (one !== null) console.log(describe(one), describe(), latest([])?.size);
`, mode)).toEqual(['1 3 a.txt true', 'size 3 none undefined']);
  }, 120000);

  it('types what HTTP and HTTPAsync give, and takes HttpResponse by name', async () => {
    const web = createServer((_, res) => res.end('hello'));
    await new Promise<void>(resolve => web.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(web.address() as { port: number }).port}/`;
    try {
      const binary = await build(`
function show(r: HttpResponse): void { console.log(r.status, r.body.length, r.headers.has('content-length')); }
async function main(): Promise<void> {
  show(await HTTPAsync.fetch('${url}'));
}
const reply = HTTP.syncFetch('${url}');
console.log(reply.body.toUpperCase());
main();
`, mode);
      const { stdout } = await promisify(execFile)(binary);
      expect(stdout.trimEnd().split('\n')).toEqual(['HELLO', '200 5 true']);
    } finally {
      web.closeAllConnections();
      web.close();
    }
  }, 120000);

  it('asks what the options of syncFetch and fetch say', async () => {
    const web = createServer((req, res) => {
      let body = '';
      req.on('data', data => { body += data; });
      req.on('end', () => {
        const answer = () => res.end(`${req.method} ${req.headers['x-a'] ?? '-'} ${body || '-'}`);
        if (req.url === '/slow') setTimeout(answer, 2000);
        else answer();
      });
    });
    await new Promise<void>(resolve => web.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(web.address() as { port: number }).port}/`;
    try {
      const binary = await build(`
const url = '${url}';
const headers = new Map<string, string>();
headers.set('X-A', '1');
console.log(HTTP.syncFetch(url).body);
console.log(HTTP.syncFetch(url, {}).body);
console.log(HTTP.syncFetch(url, { method: 'PUT', headers, body: 'b', timeout: 5000 }).body);
const options: HttpOptions = { method: 'DELETE' };
console.log(HTTP.syncFetch(url, options).body);
function get(given?: HttpOptions): string { return HTTP.syncFetch(url, given).body; }
console.log(get(), get({ body: 'z', method: 'POST' }));
try { HTTP.syncFetch(url + 'slow', { timeout: 50 }); } catch { console.log('timed out'); }
async function main(): Promise<void> {
  const reply = await HTTPAsync.fetch(url, { method: 'POST', body: 'q' });
  console.log(reply.body, options.method);
}
main();
`, mode);
      const { stdout } = await promisify(execFile)(binary);
      expect(stdout.trimEnd().split('\n')).toEqual(
        ['GET - -', 'GET - -', 'PUT 1 b', 'DELETE - -', 'GET - - POST - z', 'timed out', 'POST - q DELETE']);
    } finally {
      web.closeAllConnections();
      web.close();
    }
  }, 120000);

  it('leaves a program its own types of those names', async () => {
    expect(await run(`
interface HttpResponse { code: number }
interface FileStat { name: string }
const reply: HttpResponse = { code: 7 };
const file: FileStat = { name: 'n' };
console.log(reply.code, file.name);
`, mode)).toEqual(['7 n']);
  }, 120000);
});
