/**
 * An object type that holds itself (a tree, a list of links) is a class. A literal that nothing says to be
 * one is made one by what it is beside, or by its fields, which also tell the T of a generic one
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'beside one of a generic type': `
interface N<T> { v: T; next: N<T> | null }
const n1: N<number> = { v: 1, next: null };
const xs = [n1, { v: 2, next: n1 }];
console.log(xs.length, xs[1].v, xs[1].next!.v, xs);`,
  'beside one of a plain type': `
interface N { v: number; next: N | null }
const n1: N = { v: 1, next: null };
console.log([n1, { v: 3, next: n1 }], n1.v > 0 ? { v: 4, next: n1 } : n1);
const u: unknown[] = [n1, { v: 5, next: n1 }];
console.log(u);`,
  'types written as an alias, and trees': `
type N<T> = { v: T; next: N<T> | null };
const n1: N<string> = { v: 'a', next: null };
const xs = [n1, { v: 'b', next: n1 }];
interface Tree<T> { value: T; kids: Tree<T>[] }
const leaf: Tree<number> = { value: 1, kids: [] };
const ts = [leaf, { value: 2, kids: [leaf] }];
console.log(xs, ts, ts[1].kids[0].value);`,
  'in a generic function': `
interface N<T> { v: T; next: N<T> | null }
function cons<T>(v: T, next: N<T> | null): N<T> { return { v, next }; }
function list<T>(x: N<T>, v: T): N<T>[] { const ys = [x, { v, next: x }]; return ys; }
const n1 = cons(1, null);
console.log(list(n1, 2), [n1, { v: 3, next: cons(4, null) }].map(n => n.v));
n1.v = 9;
console.log([n1, { v: 3, next: n1 }]);`,
  'in a conditional, returned, in a field': `
interface N<T> { v: T; next: N<T> | null }
const n1: N<number> = { v: 1, next: null };
const on = n1.v > 0;
const a = on ? n1 : { v: 2, next: n1 };
const f = () => { if (on) return n1; return { v: 3, next: n1 }; };
const m = { first: [n1, { v: 4, next: null }] };
console.log(a, f(), m);`,
  'kept in a variable first': `
interface N<T> { v: T; next: N<T> | null }
const n1: N<number> = { v: 1, next: null };
const n2 = { v: 2, next: n1 };
const n3 = { v: 3, next: n2 };
const all = [n1, n2, n3];
n2.v = 7;
console.log(n2, n3, all, n3.next.v);
function sum(n: N<number> | null): number { let s = 0; while (n) { s += n.v; n = n.next; } return s; }
console.log(sum(n3), sum({ v: 1, next: n3 }), all.map(sum));`,
  'of the type of what is beside it': `
interface N<T> { v: T; next: N<T> | null }
const n1: N<string | number> = { v: 1, next: null };
const xs = [n1, { v: 'x', next: null }, { v: 2, next: { v: 'deep', next: n1 } }];
const on = xs.length > 2;
const c = on ? { v: 'c', next: n1 } : n1;
const d = on ? null : n1;
const e = d ?? { v: 5, next: n1 };
const m = new Map([['a', n1], ['b', { v: 9, next: n1 }]]);
const f = (k: number) => { if (k > 1) return { v: k, next: null }; return n1; };
const g = (k: number) => k > 1 ? n1 : { v: k, next: null };
console.log(xs, c, e, m, f(1), f(2), g(1));
const nested = [[n1], [{ v: 6, next: n1 }]];
const o = { all: [n1, { v: 7, next: null }] };
console.log(nested, o);`,
  'two type parameters': `
interface Tree<K, V> { key: K; value: V; left?: Tree<K, V>; right?: Tree<K, V> }
const t: Tree<string, number> = { key: 'm', value: 1 };
const ts = [t, { key: 'z', value: 2, left: t }, { key: 'q', value: 3 }];
function insert<K, V>(n: Tree<K, V> | undefined, key: K, value: V, less: (a: K, b: K) => boolean): Tree<K, V> {
  if (!n) return { key, value };
  return less(key, n.key) ? { ...n, left: insert(n.left, key, value, less) } : { ...n, right: insert(n.right, key, value, less) };
}
let root: Tree<string, number> | undefined;
for (const k of ['b', 'a', 'c']) root = insert(root, k, k.length, (a, b) => a < b);
console.log(ts, root);
const pick = <K, V>(a: Tree<K, V>, k: K, v: V) => [a, { key: k, value: v, left: a }];
console.log(pick(t, 'n', 5));`,
  'with functions and links to the first': `
interface Node<T> { value: T; kids: Node<T>[]; meta?: { depth: number } }
const leaf = <T>(value: T): Node<T> => ({ value, kids: [] });
const a = [leaf(1), { value: 2, kids: [leaf(3), { value: 4, kids: [] }] }];
a[0].value = 10; a[1].kids.push(a[0]);
const total = (n: Node<number>): number => n.value + n.kids.reduce((s, k) => s + total(k), 0);
console.log(a.map(total), a, a[1].kids[2] === a[0]);
interface L<T> { head: T; tail?: L<T>; map: (f: (x: T) => T) => T }
const l: L<number> = { head: 1, map: f => f(1) };
const ls = [l, { head: 2, tail: l, map: (f: (x: number) => number) => f(2) }];
console.log(ls.map(x => x.map(y => y + 1)), ls[1].tail === l);`,
  'alone, or of no such type': `
interface N<T> { v: T; next: N<T> | null }
interface Tree<K, V> { key: K; value: V; kids: Tree<K, V>[] }
type L<T> = { head: T; tail?: L<T> };
const lone = { v: 1, next: null };
const pair = { v: 'a', next: { v: 'b', next: null } };
const mixed = { v: 1, next: { v: 'b', next: null } };
const nothing = { v: null, next: null };
const tree = { key: 'k', value: 1, kids: [] };
const deep = { key: 'k', value: [1], kids: [{ key: 'l', value: [2, 3], kids: [] }] };
const l = { head: true, tail: undefined };
console.log(lone, pair, mixed, nothing, tree, deep, l, mixed.next.v, pair.next.v.length, deep.kids[0].value.length);
const other = { v: 1, next: 2 };
const step = { v: 1, next: (n: number) => n + 1 };
console.log(other, step.next(step.v));
function len<T>(n: N<T> | null): number { return n ? 1 + len(n.next) : 0; }
console.log(len(pair), len({ v: 1, next: lone }), len(lone));
function g<T>(x: T): number { const a = { v: x, next: null }; const b = { v: x, next: a }; return len(b) + len([a, b][1]); }
console.log(g(1), g('x'), JSON.stringify(deep), Object.keys(lone));`,
  'in a class, and a union told by its kind': `
interface Node<T> { value: T; next?: Node<T> }
class Stack<T> {
  private top?: Node<T>;
  size = 0;
  push(value: T): this { const n = { value, next: this.top }; this.top = n; this.size++; return this; }
  pop(): T | undefined { const t = this.top; if (!t) return undefined; this.top = t.next; this.size--; return t.value; }
  *all(): Generator<T> { for (let n = this.top; n; n = n.next) yield n.value; }
  nodes(): Node<T>[] { return this.top ? [this.top, { value: this.top.value, next: this.top }] : []; }
}
const s = new Stack<string>().push('a').push('b');
console.log(s.size, [...s.all()], s.nodes().length, s.pop(), s.pop(), s.pop());
type Json = { kind: 'leaf'; v: number } | { kind: 'list'; items: Json[] };
const j: Json = { kind: 'list', items: [{ kind: 'leaf', v: 1 }] };
const js = [j, { kind: 'leaf' as const, v: 2 }];
console.log(js);`,
  'in maps, records and async functions': `
interface N<T> { v: T; next: N<T> | null; on?: (x: T) => void }
interface Pair<T> { a: T; b: T; more: Pair<T>[] }
const p = { a: 1, b: 'x', more: [] };
const q = { a: 1, b: 2, more: [] };
const r = { v: 1, next: null, on: (x: number) => console.log('on', x) };
const w = { v: 1, next: null, on: (x: string) => console.log('on', x) };
r.on(r.v); w.on('s');
console.log(p, q, w.v);
class A { n = 1; } class B extends A { m = 2; }
const base: N<A> = { v: new A(), next: null };
const mix = [base, { v: new B(), next: null }, { v: new B(), next: base }];
console.log(mix.map(x => x.v.n), mix[1].v instanceof B);
const byKey: Record<string, N<number>> = { a: { v: 1, next: null } };
const got = byKey['a'] ?? { v: 0, next: null };
const async1 = async (k: number) => { if (k > 0) return got; return { v: -1, next: got }; };
console.log(got, await async1(0), await async1(1));
const made = Array.from({ length: 2 }, (_, i) => ({ v: i, next: null }));
const mapped = [1, 2].map(v => ({ v, next: got }));
mapped.push(got);
console.log(made, mapped);
const { v, next } = { v: 3, next: got };
console.log(v, next === got, new Set([got, { v: 8, next: null }]).size);
let cur = { v: 1, next: got }; cur = { v: 2, next: cur }; cur.v++;
console.log(cur);`,
  'given by callbacks': `
interface N { v: number; next: N | null }
const got: N = { v: 0, next: null };
const mapped = [1, 2].map(v => ({ v, next: got }));
mapped.push(got);
const made = Array.from({ length: 2 }, (_, i) => ({ v: i, next: null }));
const p = await Promise.all([1, 2].map(async v => ({ v, next: got })));
const red = [1, 2, 3].reduce<N | null>((acc, v) => ({ v, next: acc }), null);
const flat = [1, 2].flatMap(v => [{ v, next: got }, got]);
console.log(made, mapped, p, red, flat);
const plain = [1, 2].map(n => ({ n, sq: n * n }));
console.log(plain, mapped.filter(m => m.next).length, mapped[2] === got);`,
  'given by callbacks, of a generic type': `
interface N<T> { v: T; next: N<T> | null }
const got: N<number> = { v: 0, next: null };
const mapped = [1, 2].map(v => ({ v, next: got }));
mapped.push(got);
const made = Array.from({ length: 2 }, (_, i) => ({ v: i, next: null }));
const p = await Promise.all([1, 2].map(async v => ({ v, next: got })));
const red = [1, 2, 3].reduce<N<number> | null>((acc, v) => ({ v, next: acc }), null);
const flat = [1, 2].flatMap(v => [{ v, next: got }, got]);
console.log(made, mapped, p, red, flat);
const plain = [1, 2].map(n => ({ n, sq: n * n }));
console.log(plain, mapped.filter(m => m.next).length, mapped[2] === got);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Literals beside objects that hold their own kind', () => {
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
