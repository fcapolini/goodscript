/**
 * A T that is only ever null still has to be something that C++ can hold, and a variable that holds only null is nothing of whatever type is wanted where it goes.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'null given to a T | null': `
function show<T>(v: T | null): string { return v === null ? 'none' : \`some \${v}\`; }
console.log(show(null));
console.log(show(3), show('a'));
const n = null;
console.log(show(n));`,
  'null given to a T with another to use instead': `
function orElse<T>(v: T | null | undefined, other: T): T { return v ?? other; }
console.log(orElse(null, 5), orElse(undefined, 'x'), orElse(3, 4));
console.log(orElse(null, [1, 2]));`,
  'null given to a plain T': `
function id<T>(v: T): T { return v; }
console.log(id(null), id(undefined));
const x = id(null);
console.log(x === null);
function wrap<T>(v: T): T[] { return [v]; }
console.log(wrap(null), wrap(null).length);`,
  'a generic class of null': `
class Box<T> { constructor(public value: T | null) {} has(): boolean { return this.value !== null; } }
const b = new Box<number>(null);
console.log(b.has(), new Box(4).has(), new Box<string>(null).has());
const e = new Box(null);
console.log(e.has());`,
  'null where nothing says what T is': `
class P { constructor(public n: number) {} }
function name<T extends P>(v: T | null): string { return v ? \`P\${v.n}\` : 'no one'; }
console.log(name(null), name(new P(2)));
function first<T>(xs: T[] | null): T | undefined { return xs ? xs[0] : undefined; }
console.log(first(null), first([7]));
function run<T>(f: (() => T) | null): T | null { return f ? f() : null; }
console.log(run(null), run(() => 4));`,
  'null given to generic arrows and methods': `
const show = <T,>(v: T | null, label = 'v'): string => \`\${label}:\${v === null}\`;
console.log(show(null), show(null, 'w'), show(2));
class Util { static isNone<T>(v: T | null | undefined): boolean { return v === null || v === undefined; } pick<T>(a: T | null, b: T | null): T | null { return a ?? b; } }
const u = new Util();
console.log(Util.isNone(null), Util.isNone(1), u.pick(null, 3), u.pick(null, null));`,
  'members of a T | null that extends a type': `
class P { constructor(public n: number) {} twice(): number { return this.n * 2; } }
interface Named { name: string }
function name<T extends P>(v: T | null): string { return v ? \`P\${v.n} \${v.twice()}\` : 'no one'; }
console.log(name(new P(2)));
function call<T extends Named>(v: T | undefined): string { if (v === undefined) return 'nobody'; return v.name; }
console.log(call({ name: 'Ann' }), call(undefined));
function len<T extends string>(v: T | null): number { return v === null ? -1 : v.length; }
console.log(len('abc'));
function size<T extends { length: number }>(v?: T): number { return v ? v.length : 0; }
console.log(size('abcd'), size([1, 2]));`,
  'a T | null of objects, numbers and strings': `
class P { constructor(public n: number) {} twice(): number { return this.n * 2; } }
function must<T>(v: T | null): T { if (v === null) throw new Error('none'); return v; }
function or<T>(v: T | undefined, o: T): T { return v !== undefined ? v : o; }
function list<T>(v: T | null): T[] { const out: T[] = []; if (v) out.push(v); if (v !== null) { const w: T = v; out.push(w); } return out; }
console.log(must(new P(1)).twice(), must(3), must('s'));
console.log(or(new P(2), new P(3)).n, or(undefined, new P(3)).n);
console.log(list(new P(4)).length, list('x'), list(0));`,
  'variables that are only ever null': `
const n = null;
const u = undefined;
const xs = [n, null];
console.log(xs.length, xs[0] === null, n);
let m: null = null;
m = null;
console.log(m === null, m);`,
  'what a generic function gives for null, used as another type': `
function id<T>(v: T): T { return v; }
function opt(v: string | null): string { return v ?? 'none'; }
class P { constructor(public n: number) {} }
function pn(p: P | null): number { return p ? p.n : -1; }
const x = id(null);
console.log(opt(x), pn(x), typeof x);
let s: string | null = 'a';
s = id(null);
console.log(s, JSON.stringify(id(null)), JSON.stringify([id(null)]), \`\${id(null)}\`, String(id(null)));
const o = { a: id(null), b: 1 };
console.log(o, JSON.stringify(o));
console.log([id(null), id(null)], id([null]));
const pair = id<[null, number]>([null, 1]);
console.log(pair);`,
  'generic interfaces and lists given null': `
interface Res<T> { ok: boolean; value: T | null }
function res<T>(v: T | null): Res<T> { return { ok: v !== null, value: v }; }
console.log(res(null), res(3), res(null).value === null);
class Node2<T> { next: Node2<T> | null = null; constructor(public value: T) {} }
const nd = new Node2(null);
console.log(nd.value, nd.next, nd);
const b: Node2<null> = new Node2<null>(null);
console.log(b.value === null);
b.next = nd;
console.log(b.next.value);`,
  'callbacks and promises that give null': `
function use<T>(f: () => T): T { return f(); }
console.log(use(() => null), use(() => undefined), use(() => 3));
use(() => { console.log('hi'); });
function map<T, U>(xs: T[], f: (x: T) => U): U[] { const out: U[] = []; for (const x of xs) out.push(f(x)); return out; }
console.log(map([1, 2], () => null), map([null, null], x => x === null), map([null], x => x));
async function later<T>(v: T): Promise<T> { return v; }
async function main() { const r = await later(null); console.log(r, r === null, await later(undefined), await later(2)); }
main();`,
  'several type parameters, rest parameters and nested generics': `
function both<A, B>(a: A | null, b: B | null): string { return \`\${a === null} \${b === null}\`; }
console.log(both(null, null), both(1, null), both(null, 'b'));
function rest<T>(...xs: (T | null)[]): number { return xs.filter(x => x !== null).length; }
console.log(rest(null, null), rest(1, null, 2), rest());
function eq<T>(a: T, b: T): boolean { return a === b; }
console.log(eq(null, null), eq(undefined, undefined));
const cond = Math.random() < 2;
function show<T>(v: T | null): string { return v === null ? 'none' : \`some \${v}\`; }
console.log(show(cond ? null : null), show(cond ? null : 'x'));
function outer(): void { function inner<T>(v: T | null, w?: T): boolean { return v === null && w === undefined; } console.log(inner(null), inner(null, undefined), inner(null, 2)); }
outer();
const dflt = <T,>(v: T | null = null): boolean => v === null;
console.log(dflt(), dflt(null), dflt(1));`,
  'constants of a module that are null or undefined': `
const NONE = null;
const MISSING = undefined;
function find(k: string): string | null { return k === 'a' ? 'A' : NONE; }
function get(k: string): string | undefined { return k === 'a' ? 'A' : MISSING; }
console.log(find('a'), find('b'), get('b'), NONE, MISSING);
function isNone(v: string | null): boolean { return v === NONE; }
console.log(isNone(null), isNone('x'));
let held: string | null = NONE;
console.log(held);
held = find('a'); console.log(held);`,
  'a null constant passed, assigned and stored': `
class P { constructor(public n: number) {} }
const n = null;
const u = undefined;
function opt(v: string | null | undefined): string { return v ?? 'none'; }
function pn(p: P | null): number { return p ? p.n : -1; }
console.log(opt(n), opt(u), pn(n));
let s: string | null = 'a';
s = n;
console.log(s);
const xs: (number | null)[] = [1, n];
console.log(xs, xs.length);
const o: { a: string | null; p: P | null } = { a: n, p: n };
console.log(o);`,
  'generic classes that hold null': `
class Tree<K, V> { left: Tree<K, V> | null = null; constructor(public key: K, public val: V | null) {} }
const t = new Tree('k', null);
t.left = new Tree('j', null);
console.log(t.val, t.left.key, t);
class Maybe<T> {
  private constructor(private v: T | null) {}
  static of<T>(v: T | null): Maybe<T> { return new Maybe<T>(v); }
  static none<T>(): Maybe<T> { return new Maybe<T>(null); }
  map<U>(f: (x: T) => U): Maybe<U> { return this.v === null ? Maybe.none<U>() : Maybe.of<U>(f(this.v)); }
  or(o: T): T { return this.v ?? o; }
}
console.log(Maybe.of(null).map(() => 1).or(9), Maybe.of(2).map(x => x + 1).or(9), Maybe.of(2).map(() => null).or(null));`,
  'a generic result where an optional is wanted': `
function id<T>(v: T): T { return v; }
class P { constructor(public n: number) {} }
function opt(v?: string | null): string { return \`\${v ?? "none"}\`; }
console.log(opt(id(null)));
let p: P | null = new P(1);
p = id(null);
console.log(p);
function g(): string | null { return id(null); }
console.log(g());
const f = (): P | null => id(null);
console.log(f());
const u: string | number | null = id(null);
console.log(u);
const ok = id<string | null>(null);
console.log(ok, [id(null), 'x']);`,
  'the text and JSON of a null variable': `
const n = null;
console.log(\`\${n}\`, String(n), JSON.stringify(n), JSON.stringify([n]), JSON.stringify({ a: n }), 'a' + n);`,
  'fields that are only ever null': `
interface Opt { a: null; b: number }
const o: Opt = { a: null, b: 2 };
console.log(o, o.a === null, JSON.stringify(o));
const p = { a: null, c: undefined, xs: [null] };
console.log(p, JSON.stringify(p));
function f(x: Opt): boolean { return x.a === null; }
console.log(f(o), f({ a: null, b: 1 }));
type Shape = { kind: 'none'; v: null } | { kind: 'some'; v: number };
function read(s: Shape): number { return s.kind === 'some' ? s.v : -1; }
console.log(read({ kind: 'none', v: null }), read({ kind: 'some', v: 4 }));
const q: { v: string | null } = { v: o.a };
console.log(q, q.v ?? 'gone');
class Leaf { readonly left: null = null; right: null; constructor(public v: number) { this.right = null; } }
const lf = new Leaf(2);
console.log(lf, lf.left === null, lf.right, JSON.stringify(lf));`,
  'a T that extends a class or a shape, narrowed': `
class P { constructor(public n: number) {} }
function pick<T extends P>(a: T | null, b: T | null): T | null { return a ?? b; }
console.log(pick(null, new P(3))?.n, pick<P>(null, null));
function firstOf<T extends { id: number }>(xs: T[], id: number): T | undefined {
  let found: T | undefined;
  for (const x of xs) if (x.id === id) found = x;
  if (found) { console.log('found', found.id); return found; }
  return undefined;
}
console.log(firstOf([{ id: 1, a: 'x' }, { id: 2, a: 'y' }], 2)?.a, firstOf([{ id: 1 }], 5));
function longest<T extends string | null>(v: T | undefined): number { return v ? v.length : 0; }
console.log(longest('abc'), longest(undefined));
class Repo<T extends P> { private last: T | null = null; add(x: T | null): void { if (x) { this.last = x; console.log(x.n); } } n(): number { return this.last ? this.last.n : 0; } }
const r = new Repo<P>(); r.add(null); r.add(new P(8)); console.log(r.n());`,
  'null variables inside a function': `
function opt(v: string | null | undefined): string { return v ?? 'none'; }
function f(): void {
  const n = null;
  const u = undefined;
  console.log(opt(n), opt(u));
  let s: string | null = 'a';
  s = n;
  console.log(s, s === null);
  const xs: (number | null)[] = [1, n];
  console.log(xs);
}
f();`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Generics given null, and values that are only ever null', () => {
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
