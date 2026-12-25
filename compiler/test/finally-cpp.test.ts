/**
 * A finally block, which may await, throw or return: it runs as ordinary code, and then the way the try was left is
 * gone on with
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'around a resource, with errors, catch clauses and overriding': `
const log: string[] = [];
const wait = (ms: number): Promise<void> => new Promise<void>((resolve) => { setTimeout(() => resolve(), ms); });
class Db {
  open = true;
  constructor(public name: string) {}
  async query(q: string): Promise<string> { await wait(1); if (q === 'bad') throw new Error('bad query'); return \`\${this.name}:\${q}\`; }
  async close(): Promise<void> { await wait(1); this.open = false; log.push(\`closed \${this.name}\`); }
}
async function run(q: string): Promise<string> {
  const db = new Db('db');
  try { return await db.query(q); } finally { await db.close(); log.push(\`open: \${db.open}\`); }
}
async function caught(q: string): Promise<string> {
  const db = new Db('c');
  try { return await db.query(q); }
  catch (e) { await wait(1); log.push((e as Error).message); return 'caught'; }
  finally { await db.close(); }
}
async function rethrown(): Promise<number> {
  try { await wait(1); throw new Error('one'); }
  catch (e) { throw new Error((e as Error).message + ' two'); }
  finally { await wait(1); log.push('finally'); }
}
async function falls(n: number): Promise<void> {
  try { if (n > 1) return; log.push('not left'); } finally { await wait(1); log.push(\`f\${n}\`); }
  log.push('after');
}
async function promised(): Promise<number> {
  const later = async (): Promise<number> => { await wait(2); log.push('later'); return 5; };
  try { return later(); } finally { log.push('before later'); await wait(0); }
}
async function kept(): Promise<number> { let n = 1; try { return n; } finally { await wait(1); n = 10; log.push(\`n \${n}\`); } }
async function over(): Promise<number> { try { throw new Error('lost'); } finally { await wait(1); return 7; } }
async function throwsOver(): Promise<number> { try { return 1; } finally { await wait(1); throw new Error('won'); } }
async function main(): Promise<void> {
  log.push(await run('good'));
  try { await run('bad'); } catch (e) { log.push('main ' + (e as Error).message); }
  log.push(await caught('bad')); log.push(await caught('fine'));
  try { await rethrown(); } catch (e) { log.push((e as Error).message); }
  await falls(1); await falls(2);
  log.push(String(await promised())); log.push(String(await kept())); log.push(String(await over()));
  try { await throwsOver(); } catch (e) { log.push((e as Error).message); }
  for (const l of log) console.log(l);
}
main();`,
  'left by break, continue, labels and return': `
const wait = (ms: number): Promise<void> => new Promise<void>((resolve) => { setTimeout(() => resolve(), ms); });
async function loops(): Promise<string> {
  let s = '';
  for (let i = 0; i < 6; i++) {
    try { if (i === 1) continue; if (i === 4) break; s += i; }
    finally { await wait(0); s += 'f'; }
    s += ';';
  }
  outer: for (const a of ['x', 'y', 'z']) {
    for (const b of [1, 2, 3]) {
      try {
        if (b === 2 && a === 'x') continue outer;
        if (a === 'y' && b === 3) break outer;
        for (const c of [1, 2, 3]) { if (c === 2) break; if (c === 3) continue; s += c; }
        switch (b) { case 1: s += 'one'; break; default: s += 'more'; }
        s += a + b;
      } finally { await wait(0); s += '!'; }
    }
  }
  let k = 0;
  while (true) { try { k++; if (k < 3) continue; return s + k; } finally { await wait(0); s += 'w'; } }
}
async function nested(how: number): Promise<string> {
  const out: string[] = [];
  const inner = async (): Promise<string> => {
    for (let i = 0; i < 3; i++) {
      try {
        try {
          if (how === 0) return 'value';
          if (how === 1) throw new Error('err');
          if (how === 2 && i === 1) break;
          if (how === 3) continue;
          out.push('body' + i);
        } finally { await wait(0); out.push('in' + i); }
        out.push('between');
      } finally { await wait(0); out.push('out' + i); if (how === 1) out.push('e'); }
    }
    return 'end';
  };
  try { out.push(await inner()); } catch (e) { out.push((e as Error).message); } finally { await wait(0); out.push('last'); }
  return out.join(' ');
}
async function switches(n: number): Promise<string> {
  let s = '';
  switch (n) {
    case 1: try { s += 'a'; break; } finally { await wait(0); s += 'b'; }
    case 2: s += 'c'; break;
    default: try { s += 'd'; } finally { await wait(0); s += 'e'; }
  }
  return s;
}
async function inFinally(): Promise<string> {
  let s = '';
  for (let i = 0; i < 3; i++) { try { s += i; if (i === 1) return 'no'; } finally { await wait(0); if (i === 1) continue; s += 'x'; } }
  try { s += 't'; } finally { try { await wait(0); throw new Error('E'); } catch (e) { await wait(0); s += (e as Error).message; } finally { await wait(0); s += 'z'; } }
  return s;
}
class Box {
  n = 0;
  async add(k: number): Promise<number> { this.n += k; try { if (this.n > 3) return this.n; await wait(0); return -1; } finally { await wait(0); this.n++; } }
  static async make(): Promise<Box | null> { try { return null; } finally { await wait(0); } }
}
const arrow = async (x: string) => { try { return x + '1'; } finally { await wait(0); console.log('arrow done'); } };
const objs = async () => { try { return { a: 1, b: 'two' }; } finally { await wait(0); } };
const list = async (): Promise<number[]> => { const l = [1, 2]; try { return l; } finally { await wait(0); l.push(3); } };
const maybe = async (b: boolean): Promise<string | undefined> => { try { if (b) return 'yes'; return undefined; } finally { await wait(0); } };
console.log(await loops());
for (const h of [0, 1, 2, 3]) console.log(await nested(h));
for (const n of [1, 2, 3]) console.log(await switches(n));
console.log(await inFinally());
const box = new Box(); console.log(await box.add(1)); console.log(await box.add(3)); console.log(box.n); console.log(await Box.make());
console.log(await arrow('q')); console.log((await objs()).b); console.log((await list()).length); console.log(await maybe(true), await maybe(false));
try { console.log('top'); } finally { await wait(1); console.log('top finally'); }
for (const i of [1, 2, 3]) { try { if (i === 2) continue; console.log(i); } finally { await wait(0); console.log('f' + i); } }`,
  'that does not await: throws, returns over, and runs after the value is worked out': `
class Item { constructor(public name: string) {} }
class Guard0 { held = false; use<T>(f: () => T): T { this.held = true; try { return f(); } finally { this.held = false; } } }
function a(): string { try { try { return 'x'; } finally { throw new Error('from finally'); } } catch (e) { return (e as Error).message; } }
function b(): number { try { return 1; } finally { return 2; } }
function c(): Item { const i = new Item('i'); try { return i; } finally { i.name = 'changed'; } }
function d(n: number): void { try { if (n === 1) return; console.log('d', n); } finally { console.log('d finally'); } console.log('d end'); }
function e(): string { let s = ''; for (const x of ['a', 'b', 'c', 'd']) { try { if (x === 'b') continue; if (x === 'd') break; s += x; } finally { s += '.'; } } return s; }
function f(): void { try { return console.log('void call'); } finally { console.log('after void'); } }
function g(): Item[] { const l = [new Item('1')]; try { return l; } finally { l.push(new Item('2')); } }
function h(m: Map<string, Item>): Item | undefined { try { return m.get('k'); } finally { m.clear(); } }
function n(k: number): string | null { try { if (k > 0) return null; return 's'; } finally { console.log('n'); } }
function bad(): never { throw new TypeError('called'); }
function i(): string { try { try { return 'x'; } finally { bad(); } } catch (err) { return err instanceof TypeError ? 'type' : 'other'; } }
function j(): string { try { throw new RangeError('r'); } catch (err) { if (err instanceof RangeError) return 'range'; throw err; } finally { console.log('j'); } }
function k(): number { let t = 0; const add = (v: number): number => { try { return t + v; } finally { t += v; } }; add(1); add(2); return add(3) * 100 + t; }
function l(): string { try { } finally { return 'only'; } }
class C { x = 0; constructor(v: number) { try { if (v === 0) return; this.x = v; } finally { console.log('constructed'); } } get y(): number { try { return this.x; } finally { this.x++; } } }
const inferred = (v: number) => { try { return v * 2; } finally { console.log('inferred'); } };
function pair(): { p: number; q: string } { try { return { p: 1, q: 'q' }; } finally { console.log('pair'); } }
function rec(): Record<string, number> { try { return { p: 1 }; } finally { console.log('rec'); } }
function union(v: number): string | number { try { return v > 0 ? v : 'neg'; } finally { console.log('u'); } }
function fn(): (z: number) => number { try { return (z: number) => z + 1; } finally { console.log('fn'); } }
function* gen(): Generator<number> { try { yield 1; yield 2; } finally { console.log('gen done'); } }
console.log(a(), b(), c().name); d(1); d(2); console.log(e()); f(); console.log(g().length);
const m = new Map<string, Item>([['k', new Item('kk')]]); console.log(h(m)?.name, m.size); console.log(n(1), n(0));
console.log(i(), j(), k(), l()); const cc = new C(4); new C(0); console.log(cc.y, cc.y); console.log(inferred(4), pair().q, rec().p, union(1), union(-1), fn()(3));
for (const v of gen()) { console.log(v); if (v === 1) break; }
const lock = new Guard0(); console.log(lock.use(() => 5), lock.held, lock.use(() => 'str')); lock.use(() => { console.log('nothing'); });
try { [1, 2].forEach((v) => { try { if (v === 2) throw new Error('stop'); } finally { console.log('each', v); } }); } catch (err) { console.log((err as Error).message); }`,
  'in generic functions, holding what is given while memory is reused': `
class Mutex {
  busy = false; log: string[] = [];
  async use<T>(f: () => Promise<T>): Promise<T> { this.busy = true; try { return await f(); } finally { await Promise.resolve(); this.busy = false; } }
  async pass<T>(f: () => Promise<T>): Promise<T> { try { return f(); } finally { await Promise.resolve(); this.log.push('passed'); } }
  async twice<T>(f: () => Promise<T>): Promise<T> { try { try { return await f(); } finally { await Promise.resolve(); this.log.push('in'); } } finally { await Promise.resolve(); this.log.push('out'); } }
}
async function timed<T>(name: string, f: () => T | Promise<T>): Promise<T> { try { return await f(); } finally { await Promise.resolve(); console.log('timed', name); } }
async function retry<T>(n: number, f: (i: number) => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) { try { return await f(i); } catch (e) { if (i >= n) throw e; await Promise.resolve(); } finally { await Promise.resolve(); console.log('try', i); } }
}
interface Row { id: number; name: string }
// the error, and what is returned, are held while a lot is allocated
async function churn(): Promise<number> { let n = 0; for (let r = 0; r < 60; r++) { const l: string[] = []; for (let i = 0; i < 4000; i++) l.push(\`item \${i} of \${r}\`); n += l.length; await Promise.resolve(); } return n; }
async function held(bad: boolean): Promise<Row[]> { try { if (bad) throw new Error('a message long enough to be on the heap ' + String(bad)); return [{ id: 1, name: 'a name long enough to be on the heap ' + String(bad) }]; } finally { await churn(); } }
async function main(): Promise<void> {
  const m = new Mutex();
  console.log(await m.use(async () => 5)); console.log(await m.use(async () => 'text')); await m.use(async () => { console.log('nothing given', m.busy); }); console.log(m.busy);
  console.log(await m.pass(async () => ({ id: 1, name: 'r' }))); await m.pass(async () => {}); console.log(await m.twice(async () => [1, 2])); await m.twice(async () => {}); console.log(m.log);
 
  console.log(await retry(3, async (i) => { if (i < 2) throw new Error('no'); return i; }));
  try { await retry(1, async (i) => { throw new Error('never ' + i); }); } catch (e) { console.log((e as Error).message); }
  console.log((await held(false))[0].name); try { await held(true); } catch (e) { console.log((e as Error).message); }
}
main();`,
  'with other types, methods, callbacks and for await': `
// generators keep their own way, and what is refused stays refused elsewhere
function* g(): Generator<number, string> { try { yield 1; return 'r'; } finally { console.log('done'); } }
const it = g(); console.log(it.next().value, it.next().value);
// a function* inside of which other functions await in finally
function* outer(): Generator<() => Promise<number>> { yield async () => { try { return 1; } finally { await Promise.resolve(); console.log('in made'); } }; }
async function* ag(): AsyncGenerator<number> { try { yield 1; yield 2; } finally { console.log('ag done'); } }
interface Shape { kind: 'c' | 's'; r?: number }
async function shape(b: boolean): Promise<Shape> { try { if (b) return { kind: 'c', r: 1 }; return { kind: 's' }; } finally { await Promise.resolve(); } }
async function un(b: number): Promise<string | number | null> { try { if (b === 0) return null; if (b === 1) return 'one'; return b; } finally { await Promise.resolve(); } }
async function opt(m: Map<string, number>, k: string): Promise<number | undefined> { try { return m.get(k); } finally { await Promise.resolve(); } }
async function nothing(): Promise<undefined> { try { return undefined; } finally { await Promise.resolve(); console.log('n'); } }
async function bare(b: boolean) { try { if (b) return; console.log('not bare'); } finally { await Promise.resolve(); console.log('bare finally'); } }
async function ends(b: boolean) { try { if (b) return 3; } finally { await Promise.resolve(); } return undefined; }
async function anyway(v: number) { for (;;) { try { if (v > 3) return v; v++; } catch { return -1; } finally { await Promise.resolve(); } } }
async function forAwait(): Promise<number> { let t = 0; try { for await (const x of ag()) { t += x; if (x === 1) return t; } return 0; } finally { await Promise.resolve(); console.log('fa'); } }
async function inBlock(): Promise<void> { const l = [1, 2]; try { console.log('b'); } finally { for (const x of l) { if (x === 2) break; await Promise.resolve(); console.log('fin', x); } const y = await un(2); console.log(y); } }
class Base { async stop(): Promise<string> { return 'base'; } }
class Sub extends Base { async stop(): Promise<string> { try { return await super.stop() + '+sub'; } finally { await Promise.resolve(); this.end(); } } end(): void { console.log('ended'); } }
const obj = { async run(): Promise<number> { try { return 9; } finally { await Promise.resolve(); console.log('obj'); } } };
async function shadow(): Promise<string> { const e = 'outer'; try { const e = 'inner'; if (e.length > 9) return e; throw new Error(e); } catch (e) { return (e as Error).message; } finally { await Promise.resolve(); console.log(e); } }
async function cb(l: number[]): Promise<number[]> { try { return await Promise.all(l.map(async (x) => { try { return x * 2; } finally { await Promise.resolve(); } })); } finally { await Promise.resolve(); } }
async function main(): Promise<void> {
  for (const f of outer()) console.log(await f());
  console.log(await shape(true), await shape(false), await un(0), await un(1), await un(2)); const m = new Map<string, number>([['a', 1]]); console.log(await opt(m, 'a'), await opt(m, 'b')); await nothing(); console.log('u');
  await bare(true); await bare(false); console.log(await ends(true), await ends(false), await anyway(1)); console.log(await forAwait()); await inBlock();
  console.log(await new Sub().stop(), await obj.run(), await shadow(), await cb([1, 2]));
  const never = async (): Promise<void> => { try { throw new Error('unhandled?'); } finally { await Promise.resolve(); } };
  await never().catch((e: Error) => { console.log(e.message); }).finally(() => { console.log('pf'); });
}
main();`,
  "errors of one's own, recursion and labels, without awaiting": `
// what a constructor and accessors return, own values, and errors of a class of one's own
class Res { closed = false; constructor(public id: number) {} close(): void { this.closed = true; console.log('close', this.id); } }
class Pool { items: Res[] = []; take(): Res { const r = new Res(this.items.length); this.items.push(r); return r; }
  with(f: (r: Res) => number): number { const r = this.take(); try { return f(r); } finally { r.close(); } } }
class MyError extends Error { constructor(m: string, public code: number) { super(m); this.name = 'MyError'; } }
function thrower(n: number): number { try { if (n) throw new MyError('mine', n); return 0; } catch (e) { if (e instanceof MyError && e.code === 1) return e.code; throw e; } finally { console.log('t', n); } }
function deep(n: number): number { try { if (n === 0) throw new MyError('deep', 7); return deep(n - 1); } finally { if (n === 2) console.log('unwound'); } }
function lab(): string { let s = ''; a: for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) { try { if (j === 1) continue a; if (i === 2) break a; s += \`\${i}\${j}\`; } finally { s += '-'; } } } return s; }
function swallow(): string { for (const x of [1, 2]) { try { throw new Error('gone' + x); } finally { continue; } } return 'swallowed'; }
function tern(b: boolean): number | undefined { try { return b ? 1 : undefined; } finally { console.log('tern'); } }
function sw(k: string): string { try { switch (k) { case 'a': return 'A'; case 'b': break; default: throw new Error(k); } return 'B'; } catch (e) { return 'E' + (e as Error).message; } finally { console.log('sw'); } }
const p = new Pool(); console.log(p.with((r) => r.id + 10), p.items[0].closed);
try { p.with((r) => { if (r.id >= 0) throw new MyError('in', 3); return 1; }); } catch (e) { console.log(e instanceof MyError ? e.code : -1); }
console.log(thrower(0), thrower(1)); try { thrower(2); } catch (e) { console.log(e instanceof MyError, (e as Error).name); }
try { deep(3); } catch (e) { console.log((e as Error).message); }
console.log(lab(), swallow(), tern(true), tern(false), sw('a'), sw('b'), sw('c'));
try { console.log('top'); } finally { console.log('top f'); }
for (const i of [1, 2, 3]) { try { if (i === 2) continue; if (i === 3) break; } finally { console.log('t' + i); } }`,
  'after returning a promise, which is waited for afterwards': `
function pause9(ms: number): Promise<void> { return new Promise<void>((resolve) => { setTimeout(() => resolve(), ms); }); }
const later = async (s: string): Promise<void> => { await pause9(1); console.log('later', s); };
async function a(): Promise<void> { try { return later('a'); } finally { console.log('a finally'); } }
async function b(): Promise<void> { try { return later('b'); } finally { await pause9(5); console.log('b finally'); } }
async function c(): Promise<void> { try { try { return later('c'); } finally { console.log('c1'); } } finally { await pause9(0); console.log('c2'); } }
async function d<T>(f: () => Promise<T>): Promise<T> { try { return f(); } finally { await pause9(9); console.log("d"); } }
async function e(): Promise<void> { try { return undefined; } finally { await pause9(0); console.log('e'); } }
async function main(): Promise<void> { await a(); await b(); await c(); await d(() => later('d')); console.log(await d(async () => 4)); await e(); console.log('end'); }
main();`,
  'in functions whose return type is not written': `
const o = { count: 0, get size() { try { return this.count; } finally { this.count++; } }, make(n: number) { try { return [n]; } finally { this.count++; } }, async wait(n: number) { try { return 'w' + n; } finally { await Promise.resolve(); this.count++; } } };
class K { v = 1; constructor(b: boolean) { try { try { if (b) return; } finally { if (b) throw new Error('ctor'); } } catch (e) { console.log((e as Error).message); } } get g() { try { return this.v; } finally { this.v = 5; } } static async s() { try { return new K(false); } finally { await Promise.resolve(); console.log('s'); } } set h(n: number) { try { if (n < 0) return; this.v = n; } finally { console.log('set', n); } } }
function outer(n: number) { function inner(k: number) { try { return { k }; } finally { console.log('inner'); } } async function ai(k: number) { try { return { k: k + n }; } finally { await Promise.resolve(); console.log('ai'); } } try { return inner(n).k; } finally { ai(1).then((r) => { console.log('ai', r.k); }); } }
const fs = [1, 2].map((x) => { try { return x * 3; } finally { console.log('m', x); } });
const as = Promise.all([1, 2].map(async (x) => { try { if (x === 1) return 'one'; return 'other'; } finally { await Promise.resolve(); console.log('am', x); } }));
const cbs: Array<() => void> = []; cbs.push(() => { try { return; } finally { console.log('cb'); } }); cbs[0]();
[3, 1, 2].sort((p, q) => { try { return p - q; } finally { o.count++; } }).forEach((v) => { console.log(v); });
setTimeout(async () => { try { console.log('timer'); } finally { await Promise.resolve(); console.log('timer f'); } }, 5);
console.log(o.size > 0, o.make(3), await o.wait(2)); const k = new K(true); console.log(k.g, k.g); (await K.s()).h = -1; console.log(outer(4)); console.log(fs, await as);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('A finally block', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  for (const mode of ['gc', 'ownership'] as Mode[]) {
    it.each(Object.entries(CASES))(`%s (${mode})`, (_, code) => {
      const source = `${code}\nexport {};\n`;
      const js = ts.transpileModule(source, { compilerOptions: options }).outputText;
      const node = execFileSync('node', ['--input-type=module', '-e', js]).toString().trim().split('\n');
      expect(cpp.run(source, mode)).toEqual(node);
    }, 60000);
  }
});
