/**
 * `get(k: 'n'): number; get(k: 's'): string; get(k: string): number | string { ... }`
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'methods and patterns': `
class A {
  moves(): string[];
  moves(n: number): string[];
  moves(n?: number): string[] { return ['a' + n]; }
  pick({ a }: { a: number }): string;
  pick({ b }: { b: string }): string;
  pick({ a, b }: { a?: number; b?: string }): string { return \`\${a} \${b}\`; }
}
function f({ a }: { a: number }): string;
function f({ a, b }: { a: number; b?: string }): string { return \`\${a} \${b}\`; }
const x = new A(); console.log(x.moves(), x.moves(3), x.pick({ a: 1 }), x.pick({ b: 'z' }), f({ a: 1 }));`,
  'a function': `
function get(k: 'n'): number;
function get(k: 's'): string;
function get(k: 'n' | 's'): number | string { return k === 'n' ? 5 : 'five'; }
const n = get('n'); console.log(n + 1, get('s').length);`,
  'arrays of objects or of strings': `
class Move { constructor(public to: string) {} san(): string { return 'M' + this.to; } }
class Game {
  private all = ['e4', 'd4', 'c4'];
  moves(): string[];
  moves({ square }: { square: string }): string[];
  moves({ verbose, square }: { verbose: true; square?: string }): Move[];
  moves({ verbose, square }: { verbose: false; square?: string }): string[];
  moves({ verbose, square }: { verbose?: boolean; square?: string }): string[] | Move[];
  moves({ verbose = false, square = undefined }: { verbose?: boolean; square?: string } = {}): string[] | Move[] {
    const found = this.all.filter(m => square === undefined || m === square);
    return verbose ? found.map(m => new Move(m)) : found;
  }
  at(i: number): string;
  at(name: string): number;
  at(k: number | string): string | number { return typeof k === 'number' ? this.all[k] : this.all.indexOf(k); }
}
const g = new Game(); console.log(g.moves(), g.moves({ square: 'd4' }), g.moves({ verbose: true }).map(m => m.san()));
for (const m of g.moves({ verbose: true, square: 'c4' })) console.log(m.to); console.log(g.at(1).toUpperCase(), g.at('c4') + 1);
const either = g.moves({ verbose: g.at(0) === 'e4' }); console.log(either.length);`,
  'async and generic functions, constructors and static methods': `
export function size(s: string): number;
export function size(xs: number[]): string;
export function size(v: string | number[]): number | string { return typeof v === 'string' ? v.length : 'n' + v.length; }
console.log(size('abc') * 2, size([1, 2]).length);
async function load(k: 'n'): Promise<number>; async function load(k: 's'): Promise<string>;
async function load(k: 'n' | 's'): Promise<number | string> { await Promise.resolve(); return k === 'n' ? 4 : 'four'; }
async function main(): Promise<void> { const n = await load('n'); console.log(n + 1, (await load('s')).length); } main();
function find(xs: number[], i: number): number | undefined; function find(xs: number[], i: number, other: number): number;
function find(xs: number[], i: number, other?: number): number | undefined { return i < xs.length ? xs[i] : other; }
console.log(find([1], 4), find([1], 4, 9) + 1);
class P { x: number; y: number; constructor(); constructor(x: number); constructor(x: number, y: number); constructor(x?: number, y?: number) { this.x = x ?? 0; this.y = y ?? this.x; } }
console.log(new P(), new P(1), new P(1, 2));
class Vec { constructor(public x: number) {} static of(x: number): Vec; static of(s: string): Vec; static of(v: number | string): Vec { return new Vec(typeof v === 'number' ? v : v.length); } plus(o: Vec): Vec; plus(n: number): Vec; plus(o: Vec | number): Vec { return new Vec(this.x + (typeof o === 'number' ? o : o.x)); } }
console.log(Vec.of(1).plus(2).plus(Vec.of('abcd')).x);
function wrap<T>(x: T): T[]; function wrap<T>(x: T, n: number): T[]; function wrap<T>(x: T, n = 1): T[] { const out: T[] = []; for (let i = 0; i < n; i++) out.push(x); return out; } console.log(wrap('a'), wrap(2, 3));
function each(f: (x: number) => void): void; function each(f: (x: number) => void, times: number): void; function each(f: (x: number) => void, times = 2): void { for (let i = 0; i < times; i++) f(i); } each(x => console.log(x)); each(x => console.log(x * 2), 1);`,
  'of an interface': `
interface Store { get(k: 'n'): number; get(k: 's'): string }
class Mem implements Store { get(k: 'n'): number; get(k: 's'): string; get(k: 'n' | 's'): number | string { return k === 'n' ? 1 : 'one'; } }
const m: Store = new Mem(); console.log(m.get('n') + 1, m.get('s').length);`,
  'of an abstract class': `
abstract class A { abstract at(i: number): number; abstract at(s: string): string; two(): number { return this.at(1) * 2; } }
class B extends A { at(i: number): number; at(s: string): string; at(v: number | string): number | string { return typeof v === 'number' ? v + 1 : v + '!'; } }
const b = new B(); console.log(b.two(), b.at('x').length, b.at(4) - 1); const a: A = b; console.log(a.at(3) + 1, a.at('y').toUpperCase());`,
  'calls in calls, in functions and after a line with no semicolon': `
function first<T>(xs: T[]): T | undefined; function first<T>(xs: T[], other: T): T; function first<T>(xs: T[], other?: T): T | undefined { return xs.length > 0 ? xs[0] : other; }
console.log(first(['a']), first([], 'z').length, first([1], 2) + 1, first<number>([]));
function conv(v: number): string; function conv(v: string): number; function conv(v: number | string): string | number { if (typeof v === 'number') return String(v); return v === '' ? 0 : conv('') + v.length; }
console.log(conv(conv('abc')).length, [1, 22].map(n => conv(n)).join('-'), \`\${conv('ab')}\`);
let t = 1
conv('q').toFixed(1)
conv(5).length
console.log(t)
if (t === 1) conv(5).trim(); else conv('a').toFixed(2);
function log(x: string): void; function log(x: number): void; function log(x: string | number): void { console.log('log', x); } log('a'); log(2);
function outer(): string { function inner(x: string): string; function inner(x: number): number; function inner(x: string | number): string | number { return x; } return inner('in').toUpperCase() + (inner(2) + 1); } console.log(outer());`,
  'chained and nested calls': `
class Node1 { constructor(public v: number, public next: Node1 | null = null) {} find(v: number): Node1 | null; find(v: number, must: true): Node1; find(v: number, must = false): Node1 | null { if (this.v === v) return this; if (this.next) return this.next.find(v); if (must) throw new Error('none'); return null; } }
const n = new Node1(1, new Node1(2)); console.log(n.find(2, true).v, n.find(9), n.find(1)?.v); const maybe: Node1 | undefined = n.v === 1 ? n : undefined; console.log(maybe?.find(2)?.v, maybe?.find(2, true).v); try { n.find(9, true); new Node1(3).find(7, true); } catch (e) { console.log((e as Error).message); }
class S { static parse(s: string): number; static parse(s: string, all: true): number[]; static parse(s: string, all?: boolean): number | number[] { const xs = s.split(',').map(x => Number(x)); return all ? xs : xs[0]; } } console.log(S.parse('4,5') + 1, S.parse('4,5', true).length); for (const x of S.parse('7,8', true)) console.log(x); const f = [...S.parse('1,2', true), S.parse('3')]; console.log(f);
class Sub extends S { m(): string; m(x: number): string; m(x?: number): string { return 'm' + (x ?? ''); } } console.log(new Sub().m(), new Sub().m(1));`,
  'promises, which settle when they would': `
async function load(k: 'n'): Promise<number>; async function load(k: 's'): Promise<string>; async function load(k: 'x'): Promise<string>; async function load(k: 'n' | 's' | 'x'): Promise<number | string> { if (k === 'x') throw new Error('bad'); await Promise.resolve(); return k === 'n' ? 4 : 'four'; }
const log = (s: string) => { console.log(s); };
Promise.resolve().then(() => log('t1')).then(() => log('t2')).then(() => log('t3')).then(() => log('t4')).then(() => log('t5'));
load('n').then(n => log('n' + (n + 1))); const p = load('s'); p.then(s => log(s.toUpperCase())); load('x').catch((e: Error) => log(e.message)); load('x').then(s => log(s), (e: Error) => log('2 ' + e.message));
async function g(): Promise<string> { return load('s'); } g().then(s => log('g ' + s.length));
async function all(): Promise<void> { const [a, b] = await Promise.all([load('n'), load('s')]); log(\`\${a + 1} \${b.length}\`); try { await load('x'); } catch (e) { log('caught ' + (e as Error).message); } } all();`,
  'constructors of a class held as a value': `
class A { v: string; constructor(a: number); constructor(a: string); constructor(a: number | string) { this.v = 'v' + a; } } const o = { A }; console.log(new o.A(1).v, new o.A('x').v, new A(2).v); function mk(C: typeof A): A { return new C('mk'); } console.log(mk(A).v);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Functions and methods with several signatures', () => {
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
