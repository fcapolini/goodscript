/**
 * Plain objects that hold a type parameter: { x: T } made, given and returned by generic functions and classes
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'next to the same object without a T': `
function wrap<T>(x: T, n: number): { x: T; n: number } { return { x, n }; }
console.log(wrap('s', 1), wrap([1], 2), wrap({ q: true }, 3));
const r = wrap('t', 4); r.n++; console.log(r.x.length, r.n, JSON.stringify(r));
let s: { x: string; n: number } = { x: 'a', n: 0 }; s = wrap('b', 5); console.log(s);
const list: { n: number; x: string }[] = [s]; list.push(wrap('c', 6)); console.log(list, list.map(e => e.x).join());
console.log(wrap(wrap(1, 2), 3).x.x);`,
  'typed by a generic interface': `
interface Tagged<T> { x: T; n: number }
interface Page<T> { items: T[]; next?: number; first: T | null }
function tag<T>(x: T): Tagged<T> { return { x, n: 1 }; }
function untag<T>(t: Tagged<T>): T { return t.x; }
function page<T>(items: T[], size: number): Page<T> { if (items.length > size) return { items: items.slice(0, size), next: size, first: items[0] }; return { items, first: items.length > 0 ? items[0] : null }; }
console.log(tag('q'), untag(tag(5)) + 1, untag({ x: 'lit', n: 2 }));
console.log(page([1, 2, 3], 2), page(['a'], 2), page<boolean>([], 1));
const p: Page<number> = page([4, 5], 1); console.log(p.next, p.first, p.items.length, JSON.stringify(p));
const all: Tagged<number>[] = [1, 2].map(n => tag(n)); console.log(all, all.reduce((a, t) => a + t.x, 0));
const m = new Map<string, Tagged<string>>(); m.set('k', tag('v')); console.log(m, m.get('k')?.x);`,
  'in a union, as a Result<T>': `
type Result<T> = { ok: true; value: T } | { ok: false; error: string };
type Res2<T> = { value: T } | { error: string };
function attempt<T>(f: () => T): Result<T> { try { return { ok: true, value: f() }; } catch (e) { return { ok: false, error: (e as Error).message }; } }
function show<T>(r: Result<T>): string { return r.ok ? 'ok ' + String(r.value) : 'bad ' + r.error; }
const good = attempt(() => 5); const bad = attempt((): number => { throw new Error('no'); });
console.log(good, bad, show(good), show(bad)); if (good.ok) console.log(good.value + 1);
function two<T>(v: T, fine: boolean): Res2<T> { return fine ? { value: v } : { error: 'e' }; }
const t = two('w', true); console.log('value' in t ? t.value.length : t.error, two(1, false));
function map<A, B>(r: Result<A>, f: (a: A) => B): Result<B> { return r.ok ? { ok: true, value: f(r.value) } : r; }
console.log(map(good, n => 'n' + n), map(bad, n => [n]));`,
  'in a generic class': `
class Store<K, V> { private items: { key: K; value: V }[] = [];
  put(key: K, value: V): this { const at = this.items.findIndex(i => i.key === key); if (at >= 0) this.items[at] = { key, value }; else this.items.push({ key, value }); return this; }
  entries(): { key: K; value: V }[] { return this.items; }
  first(): { key: K; value: V } | undefined { return this.items[0]; }
  pairUp<U>(f: (v: V) => U): { value: V; other: U }[] { return this.items.map(i => ({ value: i.value, other: f(i.value) })); } }
const st = new Store<string, number>().put('a', 1).put('b', 2).put('a', 3);
console.log(st.entries(), st.first(), st.first()?.key, st.pairUp(v => v > 2), new Store<number, string>().first());
for (const { key, value } of st.entries()) console.log(key, value);
class Node2<T> { constructor(public v: T) {} } function hold<T>(v: T): { node: Node2<T>; list: T[] } { return { node: new Node2(v), list: [v, v] }; }
const h = hold('z'); console.log(h, h.node.v, h.list.length); h.node.v = 'y'; console.log(h.node);`,
  'in lists, and with functions in them': `
class P { constructor(public id: number) {} } class Q extends P { side = 2; }
function count<T>(xs: T[]): { item: T; times: number }[] { const out: { item: T; times: number }[] = []; for (const x of xs) { const f = out.findIndex(o => o.item === x); if (f >= 0) out[f] = { item: x, times: out[f].times + 1 }; else out.push({ item: x, times: 1 }); } return out; }
console.log(count(['a', 'b', 'a']), count([1, 1]).length); const p = new P(1); console.log(count([p, p, new P(2)]));
function split<T>(xs: T[], f: (x: T) => boolean): { yes: T[]; no: T[] } { const r: { yes: T[]; no: T[] } = { yes: [], no: [] }; xs.forEach(x => (f(x) ? r.yes : r.no).push(x)); return r; }
const { yes, no } = split([1, 2, 3], n => n > 1); console.log(yes, no, split([new Q(3), p], x => x instanceof Q));
function state<T>(v: T): { get: () => T; set: (n: T) => void } { let cur = v; return { get: () => cur, set: n => { cur = n; } }; }
const s = state(1); s.set(4); console.log(s.get()); const t = state('x'); t.set(t.get() + 'y'); console.log(t.get());
{ const both = <T,>(a: T, b: T): { a: T; b: T } => ({ a, b }); console.log(both(1, 2), both('x', 'y').b); }`,
  'with fields that may be left out': `
interface Opt<T> { v?: T; w: T | undefined; z: T | null }
function opt<T>(v: T, some: boolean): Opt<T> { if (some) return { v, w: v, z: v }; return { w: undefined, z: null }; }
console.log(opt(1, true), opt(1, false), opt('s', false), opt([1], true), opt([1], false)); console.log(JSON.stringify(opt('s', false)), JSON.stringify(opt([1], false)));
const o: Opt<number> = opt(3, false); console.log(o.v ?? 'none', o.w, o.z === null); const o2: Opt<number[]> = opt([3], true); console.log(o2.v?.length);
async function later<T>(p: Promise<T>): Promise<{ done: boolean; value?: T }> { const value = await p; return { done: true, value }; }
later(Promise.resolve('p')).then(r => console.log(r, r.value));
function* numbered<T>(xs: T[]): Generator<{ i: number; x: T }> { let i = 0; for (const x of xs) yield { i: i++, x }; }
for (const { i, x } of numbered(['a', 'b'])) console.log(i, x); console.log([...numbered([true])]);
function merge<A, B>(a: A, b: B) { return { a, b, all: [a] }; } console.log(merge(1, 'x')); const mm = merge({ q: 1 }, [2]); console.log(mm.a.q, mm.b[0], mm);
function und<T>(x: T): { x: T } { return { x }; } console.log(und<number | undefined>(undefined), und<string | null>(null));`,
  'that hold themselves, and in the fields of a class': `
type Action<T> = { type: 'set'; v: T } | { type: 'reset' };
type Listener<T> = (now: T, before: T) => void;
class Cell<T> { private subs: { id: number; f: Listener<T> }[] = []; private n = 0; constructor(private v: T, private start: T) {}
  on(f: Listener<T>): number { this.subs.push({ id: ++this.n, f }); return this.n; } off(id: number): void { this.subs = this.subs.filter(s => s.id !== id); }
  send(a: Action<T>): void { const before = this.v; switch (a.type) { case 'set': this.v = a.v; break; case 'reset': this.v = this.start; } for (const s of this.subs) s.f(this.v, before); } }
const c = new Cell<number>(1, 0); const id = c.on((n, b) => console.log(n, b)); c.send({ type: 'set', v: 5 }); c.send({ type: 'reset' }); c.off(id); c.send({ type: 'reset' });
interface Tree<T> { value: T; kids: Tree<T>[] } function leaf<T>(value: T): Tree<T> { return { value, kids: [] }; }
function sum(t: Tree<number>): number { return t.value + t.kids.reduce((a, k) => a + sum(k), 0); }
const tree = leaf(1); tree.kids.push(leaf(2), { value: 3, kids: [leaf(4)] }); console.log(sum(tree), tree);
function group<T, K>(xs: T[], by: (x: T) => K): Map<K, { key: K; members: T[] }> { const m = new Map<K, { key: K; members: T[] }>(); for (const x of xs) { const k = by(x); const g = m.get(k); if (g) g.members.push(x); else m.set(k, { key: k, members: [x] }); } return m; }
console.log(group([1, 2, 3], n => n % 2 === 0 ? 'even' : 'odd'), [...group(['a', 'bb'], s => s.length).values()].map(g => g.key));`,
  'with two types, and null': `
type Pair<A, B = A> = { left: A; right: B };
function pair<A, B>(left: A, right: B): Pair<A, B> { return { left, right }; }
function swap<A, B>(p: Pair<A, B>): Pair<B, A> { return { left: p.right, right: p.left }; }
const p = swap(pair(1, 'a')); console.log(p, p.left.length, swap(p)); const q = { ...p, extra: 1 }; console.log(q.extra, q.left);
function upd<T extends { id: number }>(x: T, by: number): { was: T; id: number } { return { was: x, id: x.id + by }; } console.log(upd({ id: 1, name: 'n' }, 2).was.name);
function best<T>(xs: T[], score: (x: T) => number): { x: T; s: number } | null { let b: { x: T; s: number } | null = null; for (const x of xs) { const s = score(x); if (b === null || s > b.s) b = { x, s }; } return b; }
console.log(best(['a', 'ccc', 'bb'], s => s.length), best<number>([], n => n), best([3, 9], n => -n)?.x);
const sorted = ['b', 'a'].map((x, i) => pair(x, i)).sort((a, b) => a.left < b.left ? -1 : 1); console.log(sorted);
function order<T>(b: T, a: T): { b: T; a: T } { return { b, a }; } const back: { a: number; b: number } = order(1, 2); console.log(back.a, back.b);`,
  'with fields named as those of the runtime': `
const o = { depth: 7, out: 'x', first: 2, in2: 1 }; console.log(o, JSON.stringify(o));
function named<T>(first: T, out: T): { first: T; out: T; depth: number } { return { first, out, depth: 3 }; } console.log(named(1, 2), JSON.stringify(named('a', 'b')));
class A { v: { n: number }[] = [{ n: 1 }]; o = { k: 1 }; from: { at: number; to?: string } | null = null; go(): void { this.o.k++; this.v.push({ n: 2 }); this.from = { at: 1 }; } }
const a = new A(); a.go(); console.log(a, a.o.k, a.v[1].n);`,
  'awaited, nested and in unknown': `
interface Entry<K, V> { key: K; value: V }
class Cache<K, V> { private map = new Map<K, Entry<K, V>>(); latest: Entry<K, V> | null = null;
  set(key: K, value: V): Entry<K, V> { const e = { key, value }; this.map.set(key, e); this.latest = e; return e; }
  get(key: K): V | undefined { return this.map.get(key)?.value; }
  static of<A, B>(a: A, b: B): Entry<A, B> { return { key: a, value: b }; } }
const c = new Cache<string, number[]>(); console.log(c.set('a', [1]), c.get('a'), c.get('b'), c.latest?.key, Cache.of(1, 'z')); const e: Entry<string, number[]> = c.set('q', []); console.log(e.value.length, c.latest);
class Animal { constructor(public name: string) {} } function own<T extends Animal>(x: T): { pet: T; since: number } { return { pet: x, since: 2 }; }
const pet = own(new Animal('rex')); pet.pet.name = 'max'; console.log(pet, pet.pet.name); const pets: { pet: Animal; since: number }[] = [pet, own(new Animal('kit'))]; console.log(pets.map(p => p.pet.name).join());
function lift<T>(xs: T[]): Promise<{ all: T[]; n: number }> { return Promise.resolve({ all: xs, n: xs.length }); } const got = await lift(['p', 'q']); console.log(got.all, got.n, await lift([1]));
const u: unknown = own(new Animal('u')); console.log(typeof u, u); const nested = Cache.of(Cache.of(1, 2), { deep: Cache.of('s', true) }); console.log(nested.value.deep.value, nested);
function same<T>(p: { x: T }, q: { x: T }): boolean { return p.x === q.x; } console.log(same({ x: 1 }, { x: 1 }), same({ x: 'a' }, { x: 'b' }));
const mk = <T,>(x: T) => ({ x, y: [x] }); console.log(mk(1), mk('s').y[0]);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Plain objects that hold a T', () => {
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
