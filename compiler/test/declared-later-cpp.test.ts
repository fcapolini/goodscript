/**
 * A function inside another that uses what is declared after it, there by the time it is called. C++ knows only what
 * is above, and takes a function of the C library if it has one of that name
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'one use of each kind': `
{ function f(): number { const a = (): number => later(1) + 1; const later = (n: number): number => n * 2; return a(); } console.log(f()); }
{ function f(): number { const show = (): number => total + 1; const total = [1, 2].length; return show(); } console.log(f()); }
{ function f(n: number): boolean { return e(n); function e(n: number): boolean { return n === 0; } } console.log(f(4)); }
{ function f(): number { function a(): number { return k + 1; } const k = [1, 2].length; return a(); } console.log(f()); }
{ function f(): () => number { const a = (): number => late.length; const late = "text"; return a; } console.log(f()()); }
{ if (true) { const a = (): number => b() + 1; const b = (): number => 3; console.log(a()); } }
{ function f(): void { const stop = (): void => { clearTimeout(t); console.log("stopped"); }; const t = setTimeout(() => { console.log("no"); }, 50); stop(); } f(); }
{ function f(): void { let n = 0; const t = setInterval(() => { n++; console.log(n); if (n === 3) clearInterval(t); }, 2); } f(); }`,
  'in a method, and a variable given its value later': `
class C { v = 2; m(): number { const a = (): number => b() + this.v; const b = (): number => this.v; return a(); } } console.log(new C().m());
{ function f(): void { let s: string; let k: number[]; let g: (a: number) => number; s = "a"; k = [1]; g = (a: number) => a + 1; console.log(s, k, g(1)); } f(); }`,
  'with arguments left out': `
class Item { constructor(public name: string) {} }
function opt(flag: boolean): string {
  const start = (): string => fmt('a') + fmt('b', 2) + fmt('c', 2, '!') + again('d');
  let n = 0;
  const fmt = (s: string, k?: number, end = '.'): string => { n++; return n > 6 ? start() : s + (k ?? 0) + end + n; };
  function again(s: string, k?: number): string { return flag && n < 5 ? start() : s + (k ?? 'none'); }
  return start();
}
console.log(opt(false), opt(true));
{ function f(): number { const r = (): number => late(1) + late(1, 2) + late(1, 2, 4); let k = r2(); const late = (a: number, b?: number, c = 3): number => a + (b ?? 5) + c + k; function r2(): number { return 2; } k++; return r(); } console.log(f()); }`,
  'of values of every type': `
class Item { constructor(public name: string) {} }
function kinds(): (() => string)[] {
  const all: (() => string)[] = [];
  all.push(() => s, () => String(n), () => list.join('-'), () => item.name, () => maybe ?? 'null', () => String(map.get('k')), () => obj.p + obj.q, () => String(flag), () => u + '', () => (none === undefined ? 'undef' : none), () => tup[1], () => fn(3), () => String(big), () => d.toISOString(), () => (set.has(1) ? 'has' : 'not'));
  const s = 'text'; const n = 5; const list = [1, 2]; const item = new Item('it'); const maybe: string | null = n > 2 ? null : 'x'; const map = new Map<string, number>([['k', 9]]);
  const obj = { p: 1, q: 'q' }; const flag = true; const u: string | number = n > 2 ? 'str' : 4; const none: string | undefined = undefined; const tup: [number, string] = [1, 'two']; const fn = (x: number) => 'fn' + x; const big = 10n; const d = new Date(0); const set = new Set([1]);
  return all;
}
console.log(kinds().map((f) => f()));
function lets(): string { const show = (): string => \`\${x} \${y ?? 'none'} \${z.length}\`; let x = 1; let y: string | undefined; let z: number[] = []; x++; const one = show(); y = 'why'; z.push(1); z = [...z, 2]; return one + '|' + show(); }
console.log(lets());
function destr(): string { const f = (): string => a + b + rest.length + c; const { a, b } = { a: 1, b: 'b' }; const [c, rest] = [7, 'r']; return f(); }
console.log(destr());`,
  'in every place, async and generators too': `
const wait = (ms: number): Promise<void> => new Promise<void>((r) => { setTimeout(() => r(), ms); });
function use(): Promise<string> { return run(); async function run(): Promise<string> { await wait(1); return helper(k); } function helper(n: number): string { return 'h' + n + extra; } }
const k = 3; const extra = '!';
async function flow(): Promise<string> { const log: string[] = []; const stop = (): void => { clearTimeout(timer); log.push('stopped'); }; const timer = setTimeout(() => { log.push('no'); }, 20); const done = later(); stop(); await done; const p: Promise<number> = new Promise<number>((r) => { setTimeout(() => { log.push(typeof p); r(1); }, 1); }); await p; return log.join(); async function later(): Promise<void> { await wait(2); log.push('later' + (await val())); } async function val(): Promise<number> { return num; } }
const num = 8;
function loops(): string { let out = ''; for (let i = 0; i < 3; i++) { const show = (): string => sep + v + i; const v = i * 2; const sep = i > 0 ? ',' : ''; if (i === 1) continue; out += show(); } outer: for (const a of [1, 2]) { for (const b of [1, 2]) { const t = (): number => s + a; const s = b; if (b === 2) continue outer; out += t(); } } return out; }
function shadow(): string { const f = (): string => 'f' + x; { const x = 'inner'; const g = (): string => x + y; const y = 'Y'; console.log(g()); } const x = 'outer'; const h = [1].map((x): (() => string) => () => x + f()); return h[0]() + f(); }
function sw(n: number): string { switch (n) { case 1: { return one(); function one(): string { return 'one' + n; } } default: { const d = (): string => e + n; const e = 'e'; return d(); } } }
class C { base = 10; run(xs: number[]): number[] { return xs.map(step); function step(x: number): number { return x + inc; } } go(): string { const a = (): string => b() + this.base; const b = (): string => 'b' + this.base; return a(); } get g(): number { const f = (): number => z; const z = 4; return f(); } constructor() { const init = (): void => { this.base += more; }; const more = 5; init(); } static s(): number { return i(); function i(): number { return 1; } } }
const inc = 1;
const arrow = (n: number): string => { const a = (): string => b + n; const b = 'B'; return a(); };
function gen(): number[] { return [...it()]; function* it(): Generator<number> { yield* two(); yield 3; } function* two(): Generator<number> { yield 1; yield 2; } }
function local(): boolean { const e = (n: number): boolean => (n === 0 ? true : o(n - 1)); const o = (n: number): boolean => (n === 0 ? false : e(n - 1)); return e(4); }
function deep(): number { const outer = (): number => { const inner = (): number => far + near; const near = 2; return inner(); }; const far = 40; return outer(); }
function generic<T>(xs: T[]): T[] { const out: T[] = []; const walk = (i: number): void => { if (i < last) { out.push(xs[i]); next(i); } }; const next = (i: number): void => { walk(i + 1); }; const last = xs.length; walk(0); return out; }
function tryIt(): string { try { const a = (): string => { throw new Error(m); }; const m = 'thrown'; return a(); } catch (e) { const s = (): string => t + (e as Error).message; const t = 'T'; return s(); } finally { const c = (): void => { console.log(w); }; const w = 'fin'; c(); } }
use().then((s) => { console.log(s); }); flow().then((s) => { console.log(s); });
console.log(loops(), shadow(), sw(1), sw(2), new C().run([1, 2]), new C().go(), new C().g, C.s(), arrow(1), gen(), local(), deep(), generic(['a', 'b']), tryIt());`,
  'kept by what outlives the block, without holding itself': `
// what does not hold itself, and stays allowed in ownership mode
class Bus { fs: Array<(n: number) => void> = []; on(f: (n: number) => void): () => void { this.fs.push(f); return () => { this.fs = []; }; } fire(n: number): void { const l = this.fs; for (const f of l) f(n); } }
function once(): void { const bus = new Bus(); const off = bus.on((n) => { console.log('got', n); off(); }); bus.fire(1); bus.fire(2); }
once();
function poll(done: (n: number) => void): void { let n = 0; const tick = (): void => { n++; if (n < limit) setTimeout(tick, 1); else finish(); }; const limit = 3; const finish = (): void => { done(n); }; tick(); }
poll((n) => { console.log('polled', n); });
function counter(): { up: () => number; show: () => string } { const show = (): string => label + n; const up = (): number => { n += step; return n; }; let n = 0; const step = 2; const label = 'n='; return { up, show }; }
const c = counter(); c.up(); c.up(); console.log(c.show());
function nullable(): string { const get = (): string => found?.name ?? 'nobody'; const found: { name: string } | null = Math.max(1, 2) > 1 ? { name: 'someone' } : null; return get(); }
console.log(nullable());
function assignedFn(): number { const go = (): number => step(2); let step = (n: number): number => n * 2; const a = go(); step = (n) => n * 10; return a + go(); }
console.log(assignedFn());
function manyTimes(): number { let t = 0; for (let i = 0; i < 1000; i++) { const f = (): number => g(i) + 1; const g = (n: number): number => n % 7; t += f(); } return t; }
console.log(manyTimes());
class Tree { kids: Tree[] = []; constructor(public v: number) {} }
function sum(t: Tree): number { const node = (x: Tree): number => x.v + list(x.kids) + bonus; const list = (l: Tree[]): number => l.reduce((s, k) => s + node(k), 0); const bonus = 1; return node(t); }
const t = new Tree(1); t.kids.push(new Tree(2), new Tree(3)); console.log(sum(t));
async function ids(): Promise<number[]> { const out: number[] = []; const work = async (id: number): Promise<void> => { await Promise.resolve(); if (id < max) out.push(id); }; const max = 3; await Promise.all([1, 2, 3].map(work)); return out; }
ids().then((l) => { console.log(l); });`,
  'with the name of a C function': `
{ function f(): number { const a = (): number => wait(0) + 1; const wait = (n: number): number => { console.log('mine', n); return 7; }; return a(); } console.log(f()); }`,
};

/** Closures that keep each other: fine where there is a collector, refused where references are counted */
const CIRCLES: Record<string, string> = {
  'an object and the closure it is made with': `class H { constructor(public go: () => number) {} id = 4; } function a(): number { const h: H = new H(() => h.id); return h.go(); } console.log(a());`,
  'two that call each other and are kept': `function f(): () => number { let c = 0; const a = (): number => { c++; return c > 5 ? c : b(); }; const b = (): number => { c++; return a(); }; return a; } console.log(f()());`,
  'two async ones': `async function s(): Promise<string> { const x = async (n: number): Promise<string> => { await Promise.resolve(); return n > 0 ? await y(n - 1) : 'x' + end; }; const y = async (n: number): Promise<string> => { await Promise.resolve(); return n > 0 ? await x(n - 1) : 'y' + end; }; const end = '.'; return x(3); } s().then((v) => { console.log(v); });`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('What a function declares further down', () => {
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

  it.each(Object.entries(CIRCLES))('%s', (_, code) => {
    const source = `${code}\nexport {};\n`;
    const js = ts.transpileModule(source, { compilerOptions: options }).outputText;
    const node = execFileSync('node', ['--input-type=module', '-e', js]).toString().trim().split('\n');
    expect(cpp.run(source, 'gc')).toEqual(node);
    expect(() => cpp.run(source, 'ownership')).toThrow(/in ownership mode: it would hold a closure that holds/);
  }, 60000);
});
