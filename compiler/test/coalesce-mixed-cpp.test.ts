/**
 * What it comes to is of either type or nothing, so both sides are made that before one is taken.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'string | undefined ?? number | undefined': `
function s(b: boolean): string | undefined { return b ? 'a' : undefined; }
function n(b: boolean): number | undefined { return b ? 7 : undefined; }
for (const x of [true, false]) for (const y of [true, false]) {
  const r = s(x) ?? n(y);
  console.log(r, typeof r, r === undefined);
}`,
  'parameters, and three types in a row': `
function pick(a: string | null, b: number | null): string | number | null { return a ?? b; }
console.log(pick('x', 1), pick(null, 2), pick(null, null));
function three(a?: string, b?: number, c?: boolean): string | number | boolean | undefined { return a ?? b ?? c; }
console.log(three('x'), three(undefined, 0), three(undefined, undefined, false), three());`,
  'objects of two classes': `
class Cat { constructor(public name: string) {} say(): string { return this.name + ' meow'; } }
class Dog { constructor(public name: string) {} say(): string { return this.name + ' woof'; } }
function cat(b: boolean): Cat | undefined { return b ? new Cat('Tom') : undefined; }
function dog(b: boolean): Dog | null { return b ? new Dog('Rex') : null; }
const p = cat(false) ?? dog(true);
console.log(p?.say(), p?.name);
const q = cat(true) ?? dog(false);
if (q) console.log(q.say()); 
const none = cat(false) ?? dog(false);
console.log(none?.say(), none === null);`,
  'arrays, objects and optional fields': `
function xs(b: boolean): number[] | undefined { return b ? [1, 2] : undefined; }
function n(b: boolean): number | null { return b ? 0 : null; }
class P { constructor(public v: number) {} }
function p(b: boolean): P | undefined { return b ? new P(4) : undefined; }
console.log(xs(true) ?? n(true), xs(false) ?? n(true), xs(false) ?? n(false));
const m = p(false) ?? n(true);
console.log(typeof m === 'number' ? m + 1 : 'other');
const k = p(true) ?? n(true);
if (k instanceof P) console.log(k.v);
const o: { a?: string; b?: number } = { b: 3 };
console.log(o.a ?? o.b, \`\${o.a ?? o.b}\`);`,
  'what a Map gives, assigned and passed on': `
const m = new Map<string, string>([['a', 'A']]);
const nums = new Map<string, number>([['b', 2]]);
for (const k of ['a', 'b', 'c']) { const v = m.get(k) ?? nums.get(k); console.log(v === undefined ? 'missing' : v); }
let r: string | number | undefined;
r = m.get('z') ?? nums.get('b'); console.log(r);
r = m.get('z') ?? nums.get('z') ?? 'end'; console.log(r);
function f(v: string | number | undefined): string { return typeof v === 'string' ? \`s:\${v}\` : typeof v === 'number' ? \`n:\${v}\` : 'none'; }
console.log(f(m.get('a') ?? nums.get('a')), f(m.get('q') ?? nums.get('b')), f(m.get('q') ?? nums.get('q')));`,
  'each side is evaluated once and only if needed, also with await': `
let calls = 0;
function s(v: string | undefined): string | undefined { calls++; return v; }
function n(v: number | undefined): number | undefined { calls++; return v; }
const a = s('x') ?? n(1); const b = s(undefined) ?? n(1);
console.log(a, b, calls);
const u = s('') || n(0); console.log(u);
const w = s('q') && n(5); console.log(w);
async function g(v: string | undefined): Promise<string | undefined> { return v; }
async function main() { const z = (await g(undefined)) ?? n(9); console.log(z); console.log((await g('k')) ?? n(9)); }
main();`,
  'objects against text, and values kept in variables and fields': `
class P { constructor(public v: number) {} }
function p(b: boolean): P | null { return b ? new P(4) : null; }
function show(v: P | string | number | null): string { return v instanceof P ? \`P\${v.v}\` : v === null ? 'none' : \`\${typeof v} \${v}\`; }
console.log(show(p(true) ?? 'x'), show(p(false) ?? 'x'), show(p(false) ?? 3));
let kept: string | number | null = null;
function set(v: string | null, w: number | null): void { kept = v ?? w ?? kept; }
set(null, null); console.log(kept); set(null, 5); console.log(kept); set('s', 5); console.log(kept); set(null, null); console.log(kept);
class Conf { name: string | null = null; port?: number; label(): string | number | undefined { return this.name ?? this.port; } }
const c = new Conf(); console.log(c.label()); c.port = 80; console.log(c.label()); c.name = 'web'; console.log(c.label());
const table: (string | number | undefined)[] = [undefined as string | undefined ?? 1, c.name ?? c.port];
console.log(table);`,
  'unions, optional calls, dates and sets': `
function u(k: number): string | number | undefined { return k === 0 ? 'zero' : k === 1 ? 1 : undefined; }
function b(k: number): boolean | null { return k === 0 ? false : null; }
for (const i of [0, 1, 2]) for (const j of [0, 1]) console.log(String(u(i) ?? b(j)), typeof (u(i) ?? b(j)) === 'boolean');
function opt<T, U>(a: T | null, x: U): T | U { return a ?? x; }
console.log(opt<string, string>(null, 'k'));
const fs: { f?: () => number; g?: string } = {};
console.log(fs.f?.() ?? fs.g ?? 'neither');
fs.g = 'gg'; console.log(fs.f?.() ?? fs.g); fs.f = () => 8; console.log(fs.f?.() ?? fs.g);
const d: Date | undefined = undefined as Date | undefined;
const e = d ?? u(1); console.log(e);
const s = new Set([1]); const mm: Set<number> | null = s.size > 5 ? s : null;
const t = mm ?? u(0); console.log(t);`,
  'shapes, bigints and related classes': `
interface A { a: number } interface B { b: string }
function fa(x: boolean): A | undefined { return x ? { a: 1 } : undefined; }
function fb(x: boolean): B | undefined { return x ? { b: 'two' } : undefined; }
const r = fa(false) ?? fb(true);
if (r && 'b' in r) console.log(r.b); 
console.log(fa(true) ?? fb(true), fa(false) ?? fb(false));
function big(x: boolean): bigint | null { return x ? 10n : null; }
function arr(x: boolean): string[] | null { return x ? ['q'] : null; }
console.log(big(false) ?? arr(true), big(true) ?? arr(true), big(false) ?? arr(false));
let v: string | number | null = null;
v ??= big(false) === null ? 4 : 'x'; console.log(v);
class Base { constructor(public id: number) {} } class Sub extends Base { x = 1; }
function sub(x: boolean): Sub | null { return x ? new Sub(1) : null; }
function base(x: boolean): Base | null { return x ? new Base(2) : null; }
console.log((sub(false) ?? base(true))?.id, (base(false) ?? sub(true))?.id, (sub(false) ?? base(false))?.id);`,
  'elements that are not there, in loops': `
class Node1 { constructor(public v: number, public next: Node1 | null = null) {} }
class Leaf { constructor(public s: string) {} }
class Tree { left: Node1 | null = null; leaf: Leaf | null = null;
  any(): Node1 | Leaf | null { return this.left ?? this.leaf; } }
const t = new Tree(); console.log(t.any());
for (let i = 0; i < 3; i++) { t.leaf = new Leaf('l' + i); const g = t.any(); console.log(g instanceof Leaf ? g.s : 'no'); t.left = new Node1(i); const h = t.any(); console.log(h instanceof Node1 ? h.v : 'no'); t.left = null; }
const list: (Node1 | Leaf)[] = [];
for (const x of [t.left, new Node1(5)]) { const y = x ?? t.leaf; if (y) list.push(y); }
console.log(list.length, list);
const words = ['a', 'b']; const nn: (number | undefined)[] = [undefined, 3];
for (let i = 0; i < 3; i++) console.log(nn[i] ?? words[i] ?? null);`,
  'a ?? b ?? null of elements': `
const words = ['a', 'b']; const nn: (number | undefined)[] = [undefined, 3];
console.log(nn[2] ?? words[2] ?? null);
console.log(nn[0] ?? words[0], nn[5] ?? words[1] ?? 'end', nn[5] ?? words[5] ?? 'end');
const cs: string[] = ['x'];
console.log(cs[4] ?? words[4] ?? null, cs[4] ?? words[1] ?? null);
const y: string | number = nn[1] ?? words[0]; console.log(y);`,
  'objects moved between fields many times': `
class Cat { constructor(public n: string) {} } class Dog { constructor(public n: string) {} }
class Home { cat?: Cat; dog: Dog | null = null; spare: Cat | Dog | null = null;
  pet(): Cat | Dog | null { return this.cat ?? this.dog ?? this.spare; }
  move(): void { this.spare = this.cat ?? this.dog; this.cat = undefined; this.dog = null; } }
const h = new Home(); console.log(h.pet());
h.dog = new Dog('Rex'); console.log(h.pet()?.n); h.cat = new Cat('Tom'); console.log(h.pet()?.n);
h.move(); console.log(h.pet()?.n, h.cat === undefined, h.dog === null);
for (let i = 0; i < 1000; i++) { h.cat = i % 2 ? new Cat('c' + i) : undefined; h.dog = i % 3 ? new Dog('d' + i) : null; h.move(); }
console.log(h.pet()?.n, h.spare instanceof Dog);
function f(a?: string, b: number | null = null): string { const v = a ?? b; if (v === null) return 'nothing'; if (typeof v === 'number') return (v * 2).toString(); return v.toUpperCase(); }
console.log(f(), f('x'), f(undefined, 4), f('', 4) === '');
const j = JSON.stringify({ v: (undefined as string | undefined) ?? (null as number | null) }); console.log(j);`,
  'null as the last resort is printed as null': `
const cs: string[] = ['x']; const ws = ['a'];
console.log(cs[4] ?? null);
console.log(cs[4] ?? ws[4] ?? null);
const q = cs[4] ?? null; console.log(q);
console.log(\`\${cs[4] ?? null} \${cs[0] ?? null}\`, String(cs[7] ?? null));`,
  'an element or null': `
const xs = [1, 2]; const m = new Map<string, number>([['a', 1]]);
function at(i: number): number | null { return xs[i] ?? null; }
console.log(at(0), at(5), (xs[1] ?? null) === null, (xs[7] ?? null) === null);
console.log(m.get('b') ?? null, m.get('a') ?? null);
const s: string | null = ['q'][3] ?? null; console.log(s);`,
  'an element, or a value of another type where there is none': `
const words = ['a', 'b']; const counts = [1, 2]; const m: Record<string, number> = { a: 1 };
console.log(words[0] ?? 0, words[9] ?? 0, counts[9] ?? 'none', counts[1] ?? 'none');
console.log(m['zz'] ?? 'no key', m['a'] ?? 'no key', words[9] ?? counts[9] ?? false);
function say(i: number): string | number { return words[i] ?? i; }
console.log(say(0), say(7));
console.log(\`\${words[5] ?? 5}\`, typeof (words[5] ?? 5), words[5] ?? counts[5] ?? null);
class P { constructor(public n: number) {} } const ps = [new P(1)];
console.log(ps[4] ?? 'no P', (ps[0] ?? 'no P') === ps[0]);`,
  'the same with calls, objects, lists and bigints': `
let calls = 0;
function dflt(): string { calls++; return 'd'; }
const ns = [5]; const rows: { id: number }[] = [{ id: 1 }]; const lists: number[][] = [[1]];
console.log(ns[0] ?? dflt(), calls, ns[3] ?? dflt(), calls);
console.log((rows[3] ?? { id: 0 }).id, (rows[0] ?? { id: 9 }).id, (lists[4] ?? []).length, lists[4] ?? 'no list');
const fs: { f?: () => number; g?: string } = {}; fs.f = () => 8; fs.g = 'gg';
console.log(fs.f?.() ?? fs.g);
class C { name: string | null = null; port?: number; } const c = new C(); c.port = 80; c.name = 'web';
console.log(c.name ?? c.port);
const big = [1n]; console.log(big[2] ?? 'none', big[0] ?? 'none', big[2] ?? 0);
function g(x: string | number): string { return typeof x; }
console.log(g(ns[0] ?? 'x'), g(ns[8] ?? 'x'));
const all: (string | number)[] = [ns[0] ?? '-', ns[1] ?? '-']; console.log(all.join());`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('a ?? b of two types that may both be absent', () => {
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
