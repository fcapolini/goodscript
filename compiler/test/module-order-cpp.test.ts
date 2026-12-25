/**
 * The order of a module's functions and variables does not matter in JavaScript, by the time they are called. C++ knows
 * only what is above, and takes a function of the C library if it has one of that name
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'a generic function calls an arrow function with the name of a C one': `
const wait = (n: number): number => { console.log('mine', n); return n; };
function g<T>(x: T): T { wait(0); return x; }
console.log(g(1));`,
  'generic functions, classes and methods use what the module declares': `
const wait = (n: number): number => { console.log('mine', n); return n; };
const index = (s: string): string => 'index ' + s;
const LIMIT = 3; const names = ['a', 'b']; let count = 0; const table = new Map<string, number>([['k', 4]]);
const shout = (s: string) => s.toUpperCase();
const made = ((k: number) => (n: number): number => n * k)(3);
const wrap = <T>(x: T): T[] => [x, x];
const viaGeneric = (n: number): number => twice(n, (v) => v + 1);
const boxed = (n: number): number => new Box<number>(n).get();
function twice<T>(x: T, f: (v: T) => T): T { count++; wait(0); return f(f(x)); }
function first<T>(l: T[]): T | undefined { return l.length > LIMIT ? undefined : l[0]; }
function show<T>(x: T): string { return shout(\`\${x}\`) + index('x') + names.length + (table.get('k') ?? 0) + made(2) + wrap(x).length; }
class Box<T> { tag = shout('tag'); size = LIMIT; constructor(private v: T) { wait(1); } get(): T { count++; return this.v; } name(): string { return this.tag + index('box') + this.size; } }
class Plain { map<T>(x: T): string { wait(3); return shout(\`\${x}\`); } get up(): string { return shout('up'); } }
async function later<T>(x: T): Promise<T> { await pause(1); count += LIMIT; return x; }
const pause = (ms: number): Promise<void> => new Promise<void>((resolve) => { setTimeout(() => resolve(), ms); });
function* each<T>(l: T[]): Generator<T> { for (const x of l) { wait(l.length); yield x; } }
console.log(twice(1, (v) => v * 5), first([1, 2]), first([1, 2, 3, 4]), show(5), show('t'));
const b = new Box<string>('in'); console.log(b.get(), b.name(), new Plain().map(true), new Plain().up); console.log(viaGeneric(1), boxed(8));
later('l').then((v) => { console.log(v, count); }); for (const x of each(['p', 'q'])) console.log(x); console.log(count);`,
  'generic code uses variables with the names of C functions': `
interface Handler<T> { (x: T): string }
const handlers: Array<(n: number) => string> = [];
const log = (s: string): void => { console.log('log', s); };
const read = (n: number): string => 'read ' + n; const close = (n: number): void => { console.log('close', n); }; const time = 5; const y1 = 2; const remove = (s: string): string => 'removed ' + s; const abs = (n: number): number => n + 100; const send = 'send';
function run<T>(x: T, n: number): T { log(read(n) + time + y1 + remove('r') + abs(-1) + send); close(n); handlers.push((k) => read(k)); return x; }
class Q<T> { items: T[] = []; private free = (n: number): number => abs(n) + n; add(x: T): this { this.items.push(x); log(String(this.free(1))); return this; } }
console.log(run('x', 3), handlers.length, handlers[0](9), new Q<string>().add('z').items.length);`,
  'an arrow function calls a later one with the name of a C one': `
const a = (n: number): number => { return wait(0) + n; };
const wait = (n: number): number => { console.log('mine', n); return 7; };
console.log(a(1));`,
  'two arrow functions call each other': `
const a = (n: number): number => (n <= 0 ? 0 : b(n - 1) + 1);
const b = (n: number): number => (n <= 0 ? 0 : a(n - 1) + 1);
const c = () => d() + 1; const d = () => 4;
console.log(a(5), c());`,
  'arrow functions use later ones, constants and variables': `
const a = (n: number): number => { return b(n) + LIMIT; };
const LIMIT = 4;
const b = function (n: number): number { return n * 2 + total; };
let total = 3;
const c = { go: (): number => a(1) };
const start = a(2);
console.log(a(1), c.go(), start);`,
  'circles of every kind: async, generators, defaults, no written return type': `
class Tree { kids: Tree[] = []; constructor(public name: string) {} }
const isEven = (n: number): boolean => (n === 0 ? true : isOdd(n - 1));
const isOdd = (n: number): boolean => (n === 0 ? false : isEven(n - 1));
const node = (t: Tree, depth: number = 0): string => t.name + depth + list(t.kids, depth + 1);
const list = (l: Tree[], depth?: number, sep = ','): string => l.map((k) => node(k, depth)).join(sep);
const ping = async (n: number): Promise<string> => { if (n <= 0) return 'done'; await Promise.resolve(); return pong(n - 1); };
const pong = async (n: number): Promise<string> => { await Promise.resolve(); return 'p' + await ping(n); };
const up = (n: number, log: string[]): void => { log.push('up' + n); if (n > 0) down(n - 1, log); };
const down = (n: number, log: string[]): void => { log.push('down' + n); if (n > 0) up(n - 1, log); else if (n < 0) down(0, log); };
const walk = function* (t: Tree): Generator<string> { yield t.name; for (const x of below(t)) yield x; };
const below = function* (t: Tree): Generator<string> { for (const k of t.kids) for (const x of walk(k)) yield x; };
const p1 = (n: number) => (n > 3 ? n : p2(n + 1)); const p2 = (n: number): number => p1(n * 2);
const find = (t: Tree, name: string): Tree | null => (t.name === name ? t : among(t.kids, name));
const among = (l: Tree[], name: string): Tree | null => { for (const k of l) { const f = find(k, name); if (f) return f; } return null; };
function gen<T>(x: T): string { return \`\${x}\${isEven(3)}\`; }
const t = new Tree('r'); t.kids.push(new Tree('a'), new Tree('b')); t.kids[0].kids.push(new Tree('c'));
console.log(isEven(10), isOdd(7), [1, 2, 3].filter(isOdd), node(t), list(t.kids), list(t.kids, 5, ';'), p1(1), gen('g'));
const log: string[] = []; up(3, log); down(-1, log); console.log(log.join(' ')); console.log([...walk(t)]); console.log(find(t, 'c')?.name, find(t, 'z'));
const fs: Array<(n: number) => boolean> = [isEven, isOdd]; console.log(fs.map((f) => f(4)), typeof isEven);
ping(3).then((s) => { console.log(s); });
const q1 = (n: number) => { if (n > 0) q2(n - 1); console.log('q1', n); }; const q2 = (n: number): void => { q1(n - 1); }; q1(2);
const r1 = (n: number) => { if (n > 5) return 'end'; return r2(n); }; const r2 = (n: number): string => r3(n + 1); const r3 = (n: number): string => r1(n) + n; console.log(r1(3));`,
  'a module is set up by its own arrow functions': `
// a module whose variables come from its own arrow functions
const memo = new Map<number, number>();
const fib = (n: number): number => { const m = memo.get(n); if (m !== undefined) return m; const v = n < 2 ? n : prev(n, 1) + prev(n, 2); memo.set(n, v); return v; };
const prev = (n: number, k: number): number => fib(n - k);
const START = fib(20);
const table = ["a", "b"].length;
const compose = <A, B, C>(f: (a: A) => B, g: (b: B) => C) => (a: A): C => g(f(a));
const inc = (n: number): number => n + 1;
const both = compose(inc, (n: number) => prev(n, 1));
function use<T extends { id: number }>(xs: T[]): number { return xs.reduce((s, x) => s + inc(x.id) + START, 0); }
console.log(START, table, both(10), use([{ id: 1 }, { id: 2 }]));`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('What a module declares further down', () => {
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
