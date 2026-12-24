/**
 * @goodscript/http compiled natively, on the runtime's HTTP classes, against a
 * server here. The expected lines are what Node prints, with `fetch` doing the work.
 */

import { execFile } from 'child_process';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http';
import { promisify } from 'util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

const PROGRAM = `
import { Http } from '@goodscript/http';
import type { HttpOptions } from '@goodscript/http';
const base = 'BASE_URL';
async function show(path: string, options?: HttpOptions): Promise<void> {
  const r = await Http.tryFetch(path.startsWith('/') ? base + path : path, options);
  if (r.success) console.log(r.response.status, r.response.statusText, r.response.ok, r.response.body);
  else console.log(r.error.replace(base, 'BASE'));
}
async function main(): Promise<void> {
  const r = await Http.fetch(base + '/hello');
  console.log(r.status, r.statusText, r.ok, r.body, r.headers.get('content-type'), r.headers.get('x-a'), r.headers.get('x-b'), r.headers.get('Content-Type') === undefined);
  console.log(Array.from(r.headers.keys()).filter(k => k.startsWith('x-')));
  await show('/echo');
  await show('/echo', { method: 'post', body: 'hi ü', headers: new Map<string, string>([['X-Custom', ' v '], ['Authorization', 'k']]) });
  await show('/echo', { method: 'PUT', body: '{}', headers: new Map<string, string>([['Content-Type', 'application/json']]) });
  await show('/echo', { method: 'DELETE' });
  await show('/echo', { method: 'POST' });
  await show('/echo?q=a b&é=1#frag');
  await show('/a/../echo/./x');
  await show('/404'); await show('/500'); await show('/bom');
  for (const code of ['301', '302', '303', '307', '308']) await show('/r' + code, { method: 'POST', body: 'b' });
  await show('/r302:echo?rel');
  await show('/loop'); await show('/drop');
  await show('/delay', { timeout: 100 });
  await show('/delay', { timeout: 5000 });
  await show('/hello', { method: 'HEAD' });
  await show('/echo', { method: 'GET', body: 'x' });
  await show('not a url');
  await show('http://127.0.0.1:1/');
  try { await Http.fetch(base + '/delay', { timeout: 50 }); } catch (e) { console.log((e as Error).name, (e as Error).message.replace(base, 'BASE')); }
  const all = await Promise.all([Http.fetch(base + '/delay'), Http.fetch(base + '/echo/2')]);
  console.log(all[0].status, all[1].status);
}
main();
console.log('started');
`;

// Options whose type nothing in the program names or builds
const PLAIN = `
import { Http } from '@goodscript/http';
async function main(): Promise<void> {
  const r = await Http.fetch('BASE_URL/hello');
  console.log(r.status, r.body);
  const s = Http.syncFetch('BASE_URL/404');
  console.log(s.status, s.ok, s.body);
}
main();
`;

// The runtime's own calls, which a program may make without the package
const RUNTIME = `
function show(status: number, body: string): void { console.log(status, body); }
async function main(): Promise<void> {
  const a = HTTP.syncFetch('BASE_URL/hello');
  show(a.status, a.body);
  const b = HTTP.post('BASE_URL/echo?q=a b', 'x', 'text/csv');
  show(b.status, b.body);
  const c = await HTTPAsync.fetch('BASE_URL/r302');
  show(c.status, c.body);
  const d = await HTTPAsync.post('BASE_URL/echo', '', 'text/plain');
  show(d.status, d.body);
  try { HTTP.syncFetch('http://127.0.0.1:1/'); } catch (e) { console.log((e as Error).message); }
  try { await HTTPAsync.fetch('nowhere'); } catch (e) { console.log((e as Error).message); }
}
main();
`;

const answer = (req: IncomingMessage, res: ServerResponse): void => {
  let body = '';
  req.on('data', (c: string) => { body += c; });
  req.on('end', () => {
    const url = req.url!;
    res.sendDate = false;
    const send = (status: number, headers: Record<string, string | string[]>, text: string): void => { res.writeHead(status, headers); res.end(text); };
    if (url === '/hello') send(200, { 'Content-Type': 'text/plain', 'X-B': '2', 'x-a': ['1', '3'] }, 'Hello, wörld 😀');
    else if (url.startsWith('/echo')) send(200, {}, JSON.stringify([req.method, url, body, req.headers['content-type'] ?? null, req.headers['x-custom'] ?? null, req.headers.accept, req.headers.authorization ?? null]));
    else if (url === '/404') send(404, {}, 'nope');
    else if (url === '/500') send(500, {}, '');
    else if (url === '/delay') setTimeout(() => send(200, {}, 'late'), 500);
    else if (url.startsWith('/r')) send(Number(url.slice(2, 5)), { Location: url.length > 5 ? url.slice(6) : '/echo' }, 'moved');
    else if (url === '/loop') send(302, { Location: '/loop' }, '');
    else if (url === '/bom') send(200, {}, '\uFEFFx');
    else if (url === '/drop') req.socket.destroy();
    else send(404, {}, 'Not Found');
  });
};

describe.each(['gc', 'ownership'] as const)('standard library: http (%s)', mode => {
  const harness = new CppHarness();
  let server: Server;
  let base = '';

  beforeAll(async () => {
    server = createServer(answer);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => {
    harness.dispose();
    server.closeAllConnections();
    server.close();
  });

  // (not execFileSync: the server answers from this process)
  const run = async (source: string): Promise<string[]> => {
    const binary = harness.build({ 'main.ts': source.replaceAll('BASE_URL', base) }, mode);
    const { stdout } = await promisify(execFile)(binary, { timeout: 30000 });
    return stdout.trim().split('\n');
  };

  it('requests as fetch does', async () => {
    expect(await run(PROGRAM)).toEqual([
      "started",
      "200 OK true Hello, wörld 😀 text/plain 1, 3 2 true",
      "[ 'x-a', 'x-b' ]",
      "200 OK true [\"GET\",\"/echo\",\"\",null,null,\"*/*\",null]",
      "200 OK true [\"POST\",\"/echo\",\"hi ü\",\"text/plain;charset=UTF-8\",\"v\",\"*/*\",\"k\"]",
      "200 OK true [\"PUT\",\"/echo\",\"{}\",\"application/json\",null,\"*/*\",null]",
      "200 OK true [\"DELETE\",\"/echo\",\"\",null,null,\"*/*\",null]",
      "200 OK true [\"POST\",\"/echo\",\"\",null,null,\"*/*\",null]",
      "200 OK true [\"GET\",\"/echo?q=a%20b&%C3%A9=1\",\"\",null,null,\"*/*\",null]",
      "200 OK true [\"GET\",\"/echo/x\",\"\",null,null,\"*/*\",null]",
      "404 Not Found false nope",
      "500 Internal Server Error false ",
      "200 OK true x",
      "200 OK true [\"GET\",\"/echo\",\"\",null,null,\"*/*\",null]",
      "200 OK true [\"GET\",\"/echo\",\"\",null,null,\"*/*\",null]",
      "200 OK true [\"GET\",\"/echo\",\"\",null,null,\"*/*\",null]",
      "200 OK true [\"POST\",\"/echo\",\"b\",\"text/plain;charset=UTF-8\",null,\"*/*\",null]",
      "200 OK true [\"POST\",\"/echo\",\"b\",\"text/plain;charset=UTF-8\",null,\"*/*\",null]",
      "200 OK true [\"GET\",\"/echo?rel\",\"\",null,null,\"*/*\",null]",
      "TypeError: fetch failed",
      "TypeError: fetch failed",
      "Error: Request timeout after 100ms: BASE/delay",
      "200 OK true late",
      "200 OK true ",
      "TypeError: Request with GET/HEAD method cannot have body.",
      "TypeError: Failed to parse URL from not a url",
      "TypeError: fetch failed",
      "Error Request timeout after 50ms: BASE/delay",
      "200 200",
    ]);
  }, 180000);

  it('has the runtime calls HTTP and HTTPAsync', async () => {
    expect(await run(RUNTIME)).toEqual([
      '200 Hello, wörld 😀',
      '200 ["POST","/echo?q=a%20b","x","text/csv",null,"*/*",null]',
      '200 ["GET","/echo","",null,null,"*/*",null]',
      '200 ["POST","/echo","","text/plain",null,"*/*",null]',
      'HTTP request failed: network',
      'HTTP request failed: url',
    ]);
  }, 180000);

  // (syncFetch is not written for Node yet, so what this prints is not from there)
  it('fetches without options, and synchronously', async () => {
    expect(await run(PLAIN)).toEqual(['200 Hello, wörld 😀', '404 false nope']);
  }, 180000);
});
