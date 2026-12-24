/**
 * A binary `gsc` builds speaks TLS to an https URL. What is sent is looked at by
 * a server that only records the first byte: 0x16 starts a TLS handshake, where
 * a request in the clear would start with its method.
 */

import { execFile } from 'child_process';
import * as fs from 'fs';
import { createServer } from 'net';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { describe, expect, it, vi } from 'vitest';
import { ZigCompiler } from '../src/backend/cpp/zig-compiler.js';
import { compileCommand } from '../src/cli/commands.js';

const PROGRAM = (url: string) => `
function failed(e: Error): void { console.log('failed'); }
async function main(): Promise<void> {
  try { HTTP.syncFetch('${url}'); } catch (e) { failed(e as Error); }
  try { HTTP.post('${url}', 'secret', 'text/plain'); } catch (e) { failed(e as Error); }
  try { await HTTPAsync.fetch('${url}'); } catch (e) { failed(e as Error); }
  try { await HTTPAsync.post('${url}', 'secret', 'text/plain'); } catch (e) { failed(e as Error); }
}
main();
`;

describe.each(['gc', 'ownership'] as const)('https from a compiled program (%s)', mode => {
  it('is never sent in the clear', async () => {
    const first: number[] = [];
    const server = createServer(socket => {
      socket.once('data', data => {
        first.push(data[0]);
        socket.destroy();
      });
      socket.on('error', () => {});
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-https-'));
    try {
      const file = path.join(directory, 'main-gs.ts');
      fs.writeFileSync(file, PROGRAM(`https://127.0.0.1:${port}/`));
      const binary = path.join(directory, 'app');
      const result = await compileCommand({
        files: [file], gsTarget: 'cpp', gsMemory: mode, outDir: path.join(directory, 'out'), output: binary,
      });
      expect(result.errors).toEqual([]);
      const { stdout } = await promisify(execFile)(binary, { timeout: 30000 });
      expect(stdout.trim().split('\n')).toEqual(['failed', 'failed', 'failed', 'failed']);
      expect(first).toEqual([0x16, 0x16, 0x16, 0x16]);
    } finally {
      server.close();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }, 300000);
});

const WITHOUT = (url: string, plain: string) => `
import { Http } from '@goodscript/http';
async function main(): Promise<void> {
  try { HTTP.syncFetch('${url}'); } catch (e) { console.log((e as Error).message); }
  try { await HTTPAsync.fetch('${url}'); } catch (e) { console.log((e as Error).message); }
  const secure = await Http.tryFetch('${url}');
  console.log(secure.success ? 'fetched' : secure.error);
  const clear = await Http.fetch('${plain}');
  console.log(clear.status, clear.body);
}
main();
`;

describe('a machine without OpenSSL', () => {
  it('still builds programs that make requests, which have plain HTTP only', async () => {
    const detect = vi.spyOn(ZigCompiler.prototype as any, 'detectOpenSSL').mockResolvedValue(false);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const server = createServer(socket => {
      socket.once('data', () => socket.end('HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nplain'));
      socket.on('error', () => {});
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-no-ssl-'));
    try {
      fs.mkdirSync(path.join(directory, 'node_modules', '@goodscript'), { recursive: true });
      fs.symlinkSync(path.join(import.meta.dirname, '../../stdlib/http'),
        path.join(directory, 'node_modules', '@goodscript', 'http'));
      const file = path.join(directory, 'main-gs.ts');
      fs.writeFileSync(file, WITHOUT(`https://127.0.0.1:${port}/`, `http://127.0.0.1:${port}/`));
      const binary = path.join(directory, 'app');
      const result = await compileCommand({
        files: [file], gsTarget: 'cpp', outDir: path.join(directory, 'out'), output: binary,
      });
      expect(result.errors).toEqual([]);
      expect(warn.mock.calls.join()).toContain('this binary has no HTTPS');
      const { stdout } = await promisify(execFile)(binary, { timeout: 30000 });
      expect(stdout.trim().split('\n')).toEqual([
        'HTTPS not supported: this binary was built without OpenSSL',
        'HTTPS not supported: this binary was built without OpenSSL',
        'TypeError: fetch failed: this binary was built without OpenSSL, so it has no HTTPS',
        '200 plain',
      ]);
    } finally {
      detect.mockRestore();
      warn.mockRestore();
      server.close();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }, 300000);
});
