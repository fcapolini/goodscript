/**
 * Promises on the event loop: what runs, and in which order. The expected lines
 * are those Node prints for the same program.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const programs: Array<[string, string, string[]]> = [
  ['run what follows a promise after the code that is running, and before any timer', `
async function a(): Promise<number> { console.log('a start'); await null; console.log('a resumed'); return 1; }
console.log('before');
setTimeout(() => console.log('timeout'), 10);
a().then(v => console.log('then', v));
new Promise<void>(resolve => { console.log('executor'); resolve(); }).then(() => console.log('then 2'));
console.log('after');
`, ['before', 'a start', 'executor', 'after', 'a resumed', 'then 2', 'then 1', 'timeout']],

  ['give each step of two async functions its turn, as Node does', `
async function task(name: string, steps: number): Promise<void> {
  for (let i = 0; i < steps; i++) { console.log(name, i); await null; }
}
const a = task('a', 3);
const b = task('b', 3);
Promise.all([a, b]).then(() => console.log('both'));
setTimeout(() => { console.log('t1'); Promise.resolve().then(() => console.log('micro in t1')); }, 10);
setTimeout(() => console.log('t2'), 30);
console.log('sync end');
`, ['a 0', 'b 0', 'sync end', 'a 1', 'b 1', 'a 2', 'b 2', 'both', 't1', 'micro in t1', 't2']],

  ['wait for new Promise, timers, all, race and any', `
function sleep(ms: number): Promise<void> { return new Promise(resolve => setTimeout(resolve, ms)); }
function later<T>(ms: number, v: T): Promise<T> { return new Promise(resolve => setTimeout(() => resolve(v), ms)); }
async function main(): Promise<void> {
  await sleep(10);
  console.log('slept');
  const x = await later(10, 5);
  console.log(x + 1);
  const all = await Promise.all([later(30, 1), later(10, 2)]);
  console.log(all[0] + all[1]);
  const list: Promise<string>[] = [];
  for (const s of ['c', 'a', 'b']) list.push(later(10, s));
  console.log((await Promise.all(list)).join(','));
  console.log(await Promise.race([later(40, 'slow'), later(10, 'fast')]));
  console.log(await Promise.any([Promise.reject(new Error('no')), later(10, 'yes')]));
}
main();
`, ['slept', '6', '3', 'c,a,b', 'fast', 'yes']],

  ['handle rejections with try, catch, then and finally', `
async function fail(msg: string): Promise<number> { throw new Error(msg); }
async function main(): Promise<void> {
  try { await fail('one'); } catch (e) { console.log('caught', (e as Error).message); }
  const r = await fail('two').catch(e => { console.log('handled', e.message); return -1; });
  console.log(r);
  await fail('three').then(v => console.log(v), e => console.log('rejected', e.message));
  await Promise.resolve(1).finally(() => console.log('fin')).then(v => console.log(v));
  fail('four').catch((e: Error) => console.log(e.message)).finally(() => console.log('done'));
  const p = new Promise<number>((resolve, reject) => { reject(new Error('five')); resolve(1); });
  try { await p; } catch (e) { if (e instanceof Error) console.log(e.message); }
}
main();
`, ['caught one', 'handled two', '-1', 'rejected three', 'fin', '1', 'four', 'five', 'done']],

  ['chain then and catch, through methods of a class', `
class Service {
  private items: string[] = [];
  async add(item: string): Promise<this> { await null; this.items.push(item); return this; }
  load(): Promise<string> { return Promise.resolve(this.items.join()); }
  async fail(): Promise<void> { throw new Error('svc'); }
  async only(): Promise<number> { throw new Error('only throws'); }
}
async function main(): Promise<void> {
  const s = new Service();
  await s.add('a');
  console.log(await s.load());
  await s.fail().catch(e => console.log(e.message));
  await s.only().catch(e => console.log(e.message));
  const chained = await Promise.resolve(2).then(x => x * 10).then(x => \`v\${x}\`).then(async x => { await null; return x + '!'; });
  console.log(chained);
  await Promise.resolve().then(() => { throw new Error('inside'); }).catch((e: unknown) => console.log(e instanceof Error ? e.message : 'other'));
  const value = await Promise.reject<number>(new Error('nope')).catch(() => 0);
  console.log(value);
}
main().then(() => console.log('main done'));
`, ['a', 'svc', 'only throws', 'v20!', 'inside', '0', 'main done']],

  ['give every outcome with allSettled', `
async function num(n: number): Promise<number> { if (n < 0) throw new Error('negative'); return n * 2; }
async function main(): Promise<void> {
  const rs = await Promise.allSettled([num(1), num(-1)]);
  for (const r of rs) {
    if (r.status === 'fulfilled') console.log('ok', r.value);
    else console.log('bad', r.reason.message);
  }
  const list: Promise<number>[] = [num(3)];
  const more = await Promise.allSettled(list);
  console.log(more.length, more[0].status);
  console.log(more.filter(r => r.status === 'fulfilled').length);
}
main();
`, ['ok 2', 'bad negative', '1 fulfilled', '1']],

  ['race and collect promises of different types', `
function sleep(ms: number): Promise<void> { return new Promise(resolve => setTimeout(resolve, ms)); }
async function slow(): Promise<string> { await sleep(30); return 'slow'; }
async function main(): Promise<void> {
  const a = await Promise.race([slow(), sleep(10)]);
  console.log(a ?? 'timed out');
  const b = await Promise.race([sleep(50), slow()]);
  console.log(b);
  console.log(await Promise.any([Promise.reject(new Error('x')), slow()]));
  try { await Promise.any([Promise.reject(new Error('x'))]); } catch (e) { console.log('all rejected'); }
  try { await Promise.all([slow(), Promise.reject(new Error('all fails'))]); } catch (e) { console.log((e as Error).message); }
}
main();
`, ['timed out', 'slow', 'slow', 'all rejected', 'all fails']],

  ['keep objects and closures alive while their async code waits', `
class Counter {
  private n = 0;
  async bump(by: number): Promise<number> { await null; this.n += by; return this.n; }
  async show(): Promise<void> { await null; console.log('n', this.n); }
}
function make(): Promise<number> { return new Counter().bump(4); }
async function main(): Promise<void> {
  console.log(await make());
  await new Counter().show();
  const prefix = 'item';
  const run = async (i: number) => { await null; return \`\${prefix} \${i}\`; };
  const results = await Promise.all([1, 2, 3].map(run));
  console.log(results.join(';'));
  const double = async (x: number): Promise<number> => x * 2;
  console.log(await double(21));
  await Promise.all([1, 2].map(async i => { await null; console.log('each', i); }));
  const nothing = async () => console.log('nothing');
  await nothing();
}
main();
`, ['4', 'n 0', 'item 1;item 2;item 3', '42', 'each 1', 'each 2', 'nothing']],

  ['keep promises in fields, arrays and variables', `
function delayed(v: number, ms: number): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    if (v < 0) { reject(new Error('neg')); return; }
    setTimeout(() => resolve(v), ms);
  });
}
async function retry(n: number): Promise<number> {
  for (let i = 0; i < n; i++) {
    try { return await delayed(i - 2, 10); } catch (e) { console.log('retry', i); }
  }
  return 99;
}
class Deferred {
  resolve!: (v: string) => void;
  promise: Promise<string>;
  constructor() { this.promise = Promise.resolve(''); }
  start(): void { this.promise = new Promise(r => { this.resolve = r; }); }
}
async function main(): Promise<void> {
  console.log(await retry(5));
  const d = new Deferred();
  d.start();
  setTimeout(() => d.resolve('later'), 10);
  console.log(await d.promise);
  const cache = new Map<string, Promise<number>>();
  cache.set('k', delayed(7, 10));
  const hit = cache.get('k');
  if (cache.has("k")) console.log(await cache.get("k")!);
  const [x, y] = await Promise.all([delayed(1, 20), delayed(2, 10)]);
  console.log(x, y);
  let total = 0;
  await Promise.all([1, 2, 3].map(async n => { total += await delayed(n, 10); }));
  console.log(total);
  const fns: Array<() => Promise<number>> = [() => delayed(4, 10), async () => 5];
  for (const f of fns) console.log(await f());
  for await (const v of [delayed(8, 10), delayed(9, 10)]) console.log(v);
}
main();
`, ['retry 0', 'retry 1', '0', 'later', '7', '1 2', '3', '4', '5', '8', '9']],

  ['await at the top level of a module', `
const wait = (ms: number) => new Promise<number>(resolve => setTimeout(() => resolve(ms), ms));
console.log('start');
const v = await wait(10);
console.log('got', v);
for (const n of [20, 10]) console.log(await wait(n));
export {};
`, ['start', 'got 10', '20', '10']],

  ['run recursive async arrows, async generators, intervals and timeouts', `
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
async function* ticks(n: number): AsyncGenerator<number> {
  for (let i = 0; i < n; i++) { await sleep(10); yield i; }
}
function timeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);
}
async function main(): Promise<void> {
  const down = async (n: number): Promise<number> => n > 0 ? await down(n - 1) + 1 : 0;
  console.log(await down(3));
  for await (const t of ticks(3)) console.log('tick', t);
  let count = 0;
  await new Promise<void>(resolve => {
    const id = setInterval(async () => {
      await sleep(10);
      count++;
      if (count === 2) { clearInterval(id); resolve(); }
    }, 30);
  });
  console.log('count', count);
  console.log(await timeout(Promise.resolve('in time'), 10));
  try { await timeout(sleep(40), 10); } catch (e) { console.log((e as Error).message); }
}
main();
`, ['3', 'tick 0', 'tick 1', 'tick 2', 'count 2', 'in time', 'timeout']],

  ['end while a promise is still pending', `
async function main(): Promise<void> {
  console.log('before');
  await new Promise<void>(() => {});
  console.log('never');
}
main();
`, ['before']],

];

const unhandled = `
async function fail(): Promise<void> { await null; throw new Error('boom'); }
console.log('start');
fail();
setTimeout(() => console.log('never'), 10);
`;

describe.skipIf(!hasCompiler()).each<Mode>(['gc', 'ownership'])('Promises and the event loop (%s)', mode => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  it.each(programs)('should %s', (_, source, expected) => {
    expect(cpp.run(source, mode)).toEqual(expected);
  }, 120000);

  it('should stop with an error at a rejection nothing handles', () => {
    const result = cpp.exec(cpp.build(unhandled, mode));
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('start\n');
    expect(result.stderr).toContain('Uncaught (in promise) Error: boom');
  }, 120000);
});
