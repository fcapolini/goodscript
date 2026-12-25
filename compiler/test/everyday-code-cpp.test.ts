/**
 * Everyday code that did not build: `find` on objects, fields named like something of C++'s
 * library, a generic object made in a field, the length of an array being set, a `T | undefined`
 * where T is a class, and a variable given a function later, records keyed by numbers. And some
 * that built and gave the wrong answer: a Map as JSON, which is `{}`, `in`, and the order of
 * a record's keys
 */

import { describe, it, expect, afterAll } from 'vitest';
import ts from 'typescript';
import { execFileSync } from 'node:child_process';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'find on objects': `
class P { n: number; constructor(n: number) { this.n = n; } dbl(): number { return this.n * 2; } }
class Q extends P { q = 'q'; }
interface Named { id: number; name: string }
interface Shape { area(): number }
class Square implements Shape { constructor(private side: number) {} area(): number { return this.side ** 2; } }
class Tree { kids: Tree[] = []; constructor(public id: number) {} at(n: number): Tree | undefined { return this.kids.find(k => k.id === n); } }
const ps: P[] = [new P(1), new Q(2), new P(3)];
const a = ps.find(p => p.n === 2); console.log(a === undefined ? 'none' : a.n);
let b: P | undefined = ps.find(p => p.n === 9); console.log(b === undefined); b = ps.find(p => p.n === 1); console.log(b?.dbl());
console.log(ps.find(p => p.n > 1)?.n, ps.find(p => p.n > 5)?.n, ps.find(p => p.n === 1)!.dbl(), (ps.find(p => p.n === 7) ?? ps[0]).n);
const last = ps.findLast(p => p.n < 3); if (last !== undefined) { last.n = 20; console.log(ps[1].n); } console.log(ps.findLast(p => p.n < 0) === undefined);
if (ps.find(p => p.n === 1)) console.log('yes'); if (!ps.find(p => p.n === 4)) console.log('no');
const g = ps.find((p): p is Q => p instanceof Q); console.log(g?.q);
const t = new Tree(0); t.kids.push(new Tree(1), new Tree(2)); t.kids[1].kids.push(new Tree(8));
console.log(t.at(2)?.id, t.at(5)?.id, t.kids.find(k => k.id === 2)?.kids.find(k => k.id === 8)?.id);
const qs: Named[] = [{ id: 1, name: 'x' }, { id: 2, name: 'y' }]; const q = qs.find(o => o.id === 2); console.log(q === undefined ? 'none' : q.name, qs.find(o => o.id === 3)?.name);
const shapes: Shape[] = [new Square(2), new Square(3)]; console.log(shapes.find(s => s.area() > 5)?.area(), shapes.find(s => s.area() > 50) === undefined);
const fs = [(): number => 1, (): number => 2]; const f = fs.find(f => f() === 2); if (f !== undefined) console.log(f());
const pn: (P | null)[] = [null, new P(6)]; console.log(pn.find(p => p !== null)?.n);
const nn: (number | null)[] = [1, null, 3]; console.log(nn.find(x => x === 3), nn.find(x => x === 9) === undefined);
console.log([[1], [2, 3]].find(x => x.length === 2), [1, 2].find(x => x > 1), ['a'].find(s => s === 'b'), [new Date(5), new Date(9)].find(d => d.getTime() > 6)?.getTime());`,

  'references that keep nothing': `
type use<T> = T;
class P { n: number; constructor(n: number) { this.n = n; } }
class H { all: P[] = [new P(1), new P(2)]; seen: use<P>[] = []; fill(): void { for (const p of this.all) this.seen.push(p); } }
const h = new H(); h.fill(); const w = h.seen.find(p => p.n === 2); console.log(w === undefined ? 'none' : w.n);
console.log(h.seen.find(p => p.n === 5) === undefined, h.seen.findLast(p => p.n < 5)?.n);`,

  'fields named like the library': `
class C { list: number[] = []; map = 1; set: string = 's'; vector?: number; string: string | null = null; pair: C | null = null; delete = 3; constructor(public array: string) {}
  grow(): void { this.list.push(this.map); this.map++; this.set += '!'; } }
class D extends C { tuple = true; function: () => number = () => 5; grow(): void { super.grow(); this.list.push(9); } get optional(): number { return this.list.length; } }
const c = new C('arr'); c.grow(); c.vector = 2; c.string = 'z'; c.pair = new C('in'); c.delete += 1;
console.log(c.list, c.map, c.set, c.vector, c.string, c.pair?.list.length, c.pair.array, c.array, c.delete, c);
const d = new D('q'); d.grow(); console.log(d.list.length, d.tuple, d.function(), d.optional, JSON.stringify(d));
interface I { list: number[]; map: number; set: string; pair: { list: string } | null; std: number }
const i: I = { list: [1], map: 2, set: 'x', pair: { list: 'deep' }, std: 0 }; i.list.push(3); i.map += 1; i.std++;
console.log(i, JSON.stringify(i), i.pair?.list, i.pair === null ? '' : i.pair.list);
const o = { list: 1, array: 'a', set: 2 }; const { list, array, set: other } = o; console.log(o.list + list, array + o.array, o, { ...o, list: 5 }.list, other, Object.keys(o));
const { list: l, map: m } = c; console.log(l, m);
class A { kind = 'a'; list = 1; set(): string { return 'As'; } } class B { kind = 'b'; list = 2; set(): string { return 'Bs'; } }
const ab: (A | B)[] = [new A(), new B()]; for (const x of ab) console.log(x.list, x.kind, x.set());
class G<T extends { list: number }> { constructor(public list: T) {} get(): number { return this.list.list; } } console.log(new G(new A()).get(), new G({ list: 6 }).get());
class S { static list: number[] = [1]; static map(): number { return S.list.length; } #set = 4; get(): number { return this.#set; } } S.list.push(2); console.log(S.map(), S.list, new S().get());
interface Shape { list: number; pair(): number } class Sq implements Shape { list = 3; pair(): number { return this.list * 2; } } const sh: Shape = new Sq(); sh.list = 5; console.log(sh.list, sh.pair());`,

  'generic objects made in fields': `
class N { v = 3; } class Box<T> { item: T; constructor(i: T) { this.item = i; } }
class S {
  a: Box<number> = new Box<number>(7); b: Box<N> = new Box<N>(new N()); l: Box<number>[] = [new Box<number>(1), new Box(2)]; bb: Box<Box<number>> = new Box<Box<number>>(new Box<number>(8));
  o: Box<number> | null = new Box<number>(5); p: Box<string> | undefined = new Box('s'); q?: Box<number> = new Box(3); u: Box<number> | string = new Box<number>(1);
  m: Map<string, number> | null = new Map(); s: Set<number> | null = new Set(); e: Error | null = new Error('x'); n: number[] | null = new Array<number>(); static z: Box<number> | null = new Box<number>(9);
}
const s = new S(); console.log(s.a.item, s.b.item.v, s.l[1].item, s.bb.item.item, s.o?.item, s.p?.item, s.q?.item, typeof s.u, s.m?.size, s.s?.size, s.e?.message, s.n?.length, S.z?.item);
let l: Box<number> | null = new Box<number>(4); console.log(l.item); l = new Box(6); console.log(l.item); s.o = new Box(10); console.log(s.o.item);
function mk(b: boolean): Box<number> | null { return b ? new Box(8) : null; } console.log(mk(true)?.item, mk(false)?.item);
function take(b: Box<number> | null): number { return b === null ? 0 : b.item; } console.log(take(new Box(2)), take(null));
const some: (Box<number> | null)[] = [new Box(1), null]; console.log(some[0]?.item, some[1] === null);
class T<K, V> { m: Map<K, Box<V>> = new Map<K, Box<V>>(); root: Box<V> | null = null; put(k: K, v: V): void { this.m.set(k, new Box<V>(v)); this.root = new Box(v); } }
const t = new T<string, number>(); t.put('a', 5); console.log(t.m.get('a')?.item, t.root?.item);`,

  'the length of an array, set': `
class P { n: number; constructor(n: number) { this.n = n; } }
class H { ps: P[] = [new P(1), new P(2), new P(3), new P(4)]; grid: number[][] = [[1, 2], [3]]; }
const a = [1, 2, 3, 4]; const b = a; a.length = 2; console.log(b, a.length = 1, b); console.log(a.length--, a);
const h = new H(); h.ps.length = h.ps.length - 1; console.log(h.ps.length); h.ps.length--; console.log(h.ps.map(p => p.n)); const old = h.ps.length--; console.log(old, --h.ps.length, h.ps.length);
h.grid[0].length = 1; h.grid[1].length -= 1; console.log(h.grid);
const x = [1, 2], y = ['a', 'b']; x.length = y.length = 1; console.log(x, y); console.log(x.length++, x.length);
const m = new Map<string, number[]>(); m.set('k', [1, 2]); m.get('k')!.length = 1; console.log(m.get('k'));
const loop = [1, 2, 3, 4, 5]; for (const v of loop) { console.log(v); if (v === 2) loop.length = 3; } for (let k = 0; k < loop.length; k++) { if (k === 1) loop.length = 2; } console.log(loop.length);
function clear(xs: string[]): void { xs.length = 0; } clear(y); console.log(y, y.length === 0);
const e: number[] = []; for (const n of [-1, 1.5, NaN, 2 ** 32, Infinity]) { try { e.length = n; console.log('no'); } catch (err) { console.log(err instanceof RangeError, (err as Error).message); } }
try { e.length--; } catch (err) { console.log((err as Error).name, e.length); }
const q = [3, 1, 2]; q.length = 5; console.log(q.length, q[0]); q.length >>= 1; console.log(q);`,

  'a generic class that may have nothing to give': `
class P { n: number; constructor(n: number) { this.n = n; } hi(): string { return 'hi' + this.n; } }
interface Q { id: number }
class Box<T> {
  value: T | undefined = undefined; items: T[] = []; byKey: Map<string, T> = new Map<string, T>(); spare?: T; nul: T | null = null;
  constructor(v?: T) { if (v !== undefined) this.value = v; }
  get(): T | undefined { return this.value; } put(v: T): void { this.value = v; this.items.push(v); this.byKey.set('k' + this.items.length, v); }
  clear(): void { this.value = undefined; this.nul = null; } at(i: number): T | undefined { return this.items[i]; } of(k: string): T | undefined { return this.byKey.get(k); }
  pop(): T | undefined { return this.items.pop(); } first(): T | null { return this.items.length > 0 ? this.items[0] : null; } or(d: T): T { return this.value ?? d; }
  find(f: (t: T) => boolean): T | undefined { for (const x of this.items) if (f(x)) return x; return undefined; } has(): boolean { return this.value !== undefined && this.value !== null; }
  need(): T { if (this.value === undefined) throw new Error('empty'); return this.value; } local(): T | null { let r: T | null = null; for (const x of this.items) r = x; return r; }
}
const b = new Box<P>(); console.log(b.get() === undefined, b.has(), b.value === undefined, b.nul === null); b.put(new P(1)); b.put(new P(2));
console.log(b.get()?.n, b.has(), b.value?.n, b.at(0)?.n, b.at(7)?.n, b.of('k1')?.hi(), b.of('z')?.hi(), b.first()?.n, b.or(new P(9)).n, b.find(p => p.n === 2)?.n, b.find(p => p.n === 5) === undefined, b.need().n, b.local()?.n);
b.nul = b.at(0) ?? null; const v = b.get(); if (v !== undefined) console.log(v.hi(), b.nul?.n); console.log(b.pop()?.n, b.pop()?.n, b.pop() === undefined); b.clear(); console.log(b.has(), b.or(new P(9)).n); try { b.need(); } catch (e) { console.log((e as Error).message); }
const c = new Box<number>(); console.log(c.get(), c.has()); c.put(4); console.log(c.get(), c.at(0), c.at(3), c.of('k1'), c.of('q'), c.first(), c.or(1), c.need(), c.local(), c.find(x => x === 0), c.pop(), c.pop()); c.clear(); console.log(c.or(1), c.value);
const s = new Box<string>('x'); console.log(s.get(), s.or('y'), s.value?.length); const q = new Box<Q>({ id: 3 }); console.log(q.get()?.id, q.value?.id); q.clear(); console.log(q.get() === undefined, q.or({ id: 8 }).id);
const a = new Box<number[]>([1]); console.log(a.get()?.length, a.value?.length); a.clear(); console.log(a.get() === undefined); const f = new Box<() => number>(() => 6); const g = f.get(); if (g !== undefined) console.log(g()); f.clear(); console.log(f.get() === undefined);
const n = new Box<number | null>(null); console.log(n.has()); n.put(5); console.log(n.value, n.at(0)); const u = new Box<P | string>('s'); console.log(u.get(), typeof u.value); const e = new Box<Error>(new Error('m')); console.log(e.get()?.message); const d = new Box<Date>(new Date(4)); console.log(d.get()?.getTime(), new Box<Box<P>>(new Box<P>(new P(3))).get()?.get()?.n);`,

  'generic functions that may have nothing to give': `
class P { n: number; constructor(n: number) { this.n = n; } }
function last<T>(xs: T[]): T | undefined { return xs[xs.length - 1]; } function pop<T>(xs: T[]): T | undefined { return xs.pop(); } function first<T>(xs: T[], f: (x: T) => boolean): T | undefined { return xs.find(f); }
function orElse<T>(x: T | undefined, d: T): T { return x === undefined ? d : x; } function or2<T>(x: T | null, d: T): T { return x ?? d; } function same<T>(x: T | null): T | null { return x; } function opt<T>(d: T, x?: T): T { return x ?? d; }
function pick<T>(xs: T[], i: number): T | null { return i < xs.length ? xs[i] : null; } function apply<T, R>(x: T | undefined, f: (t: T) => R): R | undefined { if (x === undefined) return undefined; return f(x); } function look<K, V>(m: Map<K, V>, k: K): V | undefined { return m.get(k); } function fst<T>(xs: T[]): T | undefined { const x = xs.shift(); return x; }
const ps = [new P(1), new P(2)]; const l = last(ps); console.log(l === undefined ? 0 : l.n, last([] as P[]) === undefined, first(ps, p => p.n === 1)?.n, first(ps, p => p.n === 4)?.n, orElse(last(ps), new P(0)).n, orElse<P>(undefined, new P(0)).n, or2(null, new P(5)).n, or2(ps[0], new P(5)).n, same(ps[1])?.n, opt(new P(6)).n, opt(new P(6), ps[0]).n);
console.log(pick(ps, 1)?.n, pick(ps, 5) === null, apply(l, p => p.n + 1), apply(l, p => new P(p.n * 7))?.n, apply<P, number>(undefined, p => p.n), look(new Map<string, P>([['a', new P(3)]]), 'a')?.n, look(new Map<string, P>(), 'b') === undefined);
console.log(last([1, 2]), last<number>([]), pick(['a'], 0), pick(['a'], 3), orElse<number>(undefined, 3), or2<string>(null, 'd'), same<number>(null), opt(1), opt(1, 2), apply(3, x => 'r' + x), look(new Map([[1, 2]]), 1), fst([7]), fst(ps)?.n, ps.length); const z = pop(ps); if (z) console.log(z.n); if (!pop(ps)) console.log('empty'); let w: P | undefined = last(ps); w = new P(3); console.log(w.n);
interface Named { name: string } class A implements Named { name = 'a'; } function named<T extends Named>(xs: T[], n: string): T | undefined { for (const x of xs) if (x.name === n) return x; return undefined; } console.log(named([new A()], 'a')?.name, named([new A()], 'b')?.name, named([{ name: 'o' }], 'o')?.name); class Cache<K, V> { private m: Map<K, V> = new Map<K, V>(); get(k: K, make: () => V): V { let v = this.m.get(k); if (v === undefined) { v = make(); this.m.set(k, v); } return v; } } const ca = new Cache<string, P>(); console.log(ca.get('x', () => new P(1)).n, ca.get('x', () => new P(2)).n); const cn = new Cache<string, number>(); console.log(cn.get('x', () => 1), cn.get('x', () => 2));
class Node2<T> { next: Node2<T> | null = null; constructor(public v: T) {} } class List<T> { head: Node2<T> | null = null; tail: Node2<T> | null = null; push(v: T): void { const n = new Node2<T>(v); if (this.tail === null) { this.head = n; } else { this.tail.next = n; } this.tail = n; } peek(): T | undefined { return this.head?.v; } get(i: number): T | undefined { let n = this.head; while (n !== null && i > 0) { n = n.next; i--; } return n === null ? undefined : n.v; } } const li = new List<P>(); console.log(li.peek() === undefined); li.push(new P(4)); li.push(new P(5)); console.log(li.peek()?.n, li.get(1)?.n, li.get(2)?.n); const ln = new List<number>(); console.log(ln.peek()); ln.push(1); console.log(ln.peek(), ln.get(0), ln.get(1));
async function later<T>(xs: T[]): Promise<T | undefined> { await Promise.resolve(); return xs[0]; } later([new P(8)]).then(p => console.log(p?.n)); later<number>([]).then(p => console.log(p));`,

  'variables that hold one function after another, or none': `
let g: (() => number) | undefined = undefined; console.log(g === undefined); g = () => 4; if (g !== undefined) console.log(g()); function f(h: (() => number) | undefined): number { if (h !== undefined) return h(); return -1; } console.log(f(g), f(undefined)); g = undefined; console.log(f(g));
function run(): void { let cb: ((s: string) => string) | null = null; console.log(cb === null); cb = s => s + '!'; console.log(cb('a')); let k = (x: number): number => x + 1; console.log(k(1)); k = x => x * 5; console.log(k(2)); let later: (() => void) | undefined; later = () => console.log('later'); later(); const fixed = (): number => 3; let c = 0; let inc = (): void => { c++; }; inc(); inc = () => { c += 10; }; inc(); console.log(c, fixed()); let fact: (n: number) => number = n => n; fact = n => n <= 1 ? 1 : n * fact(n - 1); console.log(fact(5)); } run();
class E { on: (() => void) | null = null; fire(): void { let h = this.on; if (h !== null) h(); h = null; console.log(h === null); } } const e = new E(); e.fire(); e.on = () => console.log('fired'); e.fire(); let un: () => string; un = () => 'un'; console.log(un());`,

  'maps, sets and records as JSON': `
const m = new Map<string, number>([['a', 1]]); const r: Record<string, number> = { a: 1 }; const r2: { [k: string]: number[] } = { x: [1] }; class C { m = new Map<string, number>([['b', 2]]); r: Record<string, number> = { q: 2 }; s = new Set<number>([1]); } console.log(JSON.stringify(m), JSON.stringify(r), JSON.stringify(r2), JSON.stringify(new C()), JSON.stringify([m]), JSON.stringify({ m, r }), JSON.stringify(new Set([1])));
const o: Map<string, number> | null = m; console.log(JSON.stringify(o), JSON.stringify(Object.fromEntries(m)), JSON.stringify([...m]), JSON.stringify([...m.entries()])); console.log(JSON.stringify({ ...r, z: 3 })); const u: Map<string, number> | string = m; console.log(JSON.stringify(u), JSON.stringify(new Map<number, string>()), JSON.stringify(m, null, 2), JSON.stringify(r, null, 2)); let ob: object = m; console.log(JSON.stringify(ob)); ob = r; console.log(JSON.stringify(ob));`,

  'records keyed by numbers': `
{ const nn: Record<number, string> = { 1: 'a', 2: 'b' }; console.log(nn[1], nn[2], JSON.stringify(nn), nn); nn[3] = 'c'; console.log(nn[3], nn[9] === undefined); }
{ const nn: { [n: number]: number } = { 10: 1 }; let i = 5; nn[i] = 2; nn[i] += 3; nn[i]++; console.log(nn[5], nn[10], 5 in nn, 7 in nn); console.log(Object.values(nn).length, "10" in nn); }
{ const nn: Record<number, string> = { 1: 'a', 2: 'b' }; console.log(Object.keys(nn), Object.entries(nn), Object.keys(nn).length); }
{ const nn: Record<number, string> = { 1: 'a', 2: 'b' }; for (const k of Object.keys(nn)) console.log(k, typeof k, nn[Number(k)]); }
{ const nn: Record<number, string> = { [1 + 1]: 'x', '7': 's', 1.5: 'h', 0x10: 'hex' }; const k = 4; const o: Record<number, string> = { ...nn, [k]: 'k', 7: 'over' }; console.log(o[2], o[7], o[1.5], o[16], o[4], nn[7]); }
class C { names: Record<number, string> = { 1: 'one' }; empty: Record<number, number[]> = {}; get(n: number): string { return this.names[n] ?? 'none'; } } const c = new C(); console.log(c.get(1), c.get(2)); c.empty[3] = [1]; c.empty[3].push(2); console.log(c.empty[3], c.empty, JSON.stringify(c)); function f(r: Record<number, string>): number { return Object.keys(r).length; } console.log(f({ 5: 'z' }), f({}));`,

  'records keyed by numbers, listed, copied and nested': `
{ const codes: Record<number, string> = { 200: 'OK', 404: 'Not Found' }; for (const [k, v] of Object.entries(codes)) console.log(k.length, v); console.log(Object.fromEntries(Object.entries(codes))); const neg: Record<number, string> = {}; neg[-1] = 'n'; console.log(neg[-1], JSON.stringify(neg)); console.log(Object.values(codes).length); }
{ const r: Record<string, number> = { 5: 2, x: 1 }; let n = 5; r[n] += 1; r[7] = 4; r[n]++; r[n + 2]--; console.log(r[5], r['5'], r[n], r[7], r[8] === undefined, r[8] ?? -1, Object.keys(r).length); const nn: Record<number, string> = { 1: 'a' }; console.log(nn['1'], nn['2'] ?? 'none', '1' in nn, n in nn);
const big: Record<number, string> = {}; for (let i = 0; i < 3; i++) big[i * 100] = 'v' + i; console.log(big, Object.keys(big).map(k => k + '!'), { ...big, 5: 'five' }[5], Object.entries(big).length); const lit = { [n]: 'q' }; console.log(lit[5], Object.keys(lit)); function add(m: Record<number, number>, k: number): void { m[k] = (m[k] ?? 0) + 1; } const cnt: Record<number, number> = {}; for (const v of [3, 1, 3, 3]) add(cnt, v); console.log(cnt[3], cnt[1], cnt[2] ?? 0); const maybe: Record<number, string> | null = { 2: 'two' }; console.log(maybe?.[2]); const opt: Record<number, string | undefined> = { 1: undefined }; console.log(opt[1] === undefined, opt[2] === undefined);
let ob: object = nn; console.log(Object.keys(ob), JSON.stringify(ob)); const copy = { ...nn }; copy[9] = 'z'; console.log(nn[9] === undefined, copy); const pairs: Array<[string, string]> = Object.entries(nn); console.log(pairs[0][0].length); type Codes = { [code: number]: { text: string } }; const cs: Codes = { 1: { text: 'one' } }; console.log(cs[1].text, Object.values(cs).map(c => c.text)); }
enum E { A, B } const n: Record<E, string> = { [E.A]: 'a', [E.B]: 'b' }; console.log(n[E.A], n[E.B], n); const m: Record<1 | 2, string> = { 1: 'x', 2: 'y' }; const w: 1 | 2 = 2; console.log(m[1], m[w], Object.keys(m)); const nest: Record<number, Record<number, string>> = { 1: { 2: 'deep' } }; console.log(nest[1][2], nest); class P { n = 1; } const ps: Record<number, P> = { 4: new P() }; console.log(ps[4].n, ps[5] === undefined);`,

  'in, asked of a record': `
const r: Record<string, number> = { a: 1, 5: 2 }; const k: string = 'a'; const n: number = 5; console.log('a' in r, 'b' in r, k in r, k + 'x' in r, n in r, 5 in r, r[5]); function has(o: { [k: string]: number }, k: string): boolean { return k in o; } console.log(has(r, 'a'), has(r, 'z')); class C { r: Record<number, number> = { 3: 1 }; has(n: number): boolean { return n in this.r; } } console.log(new C().has(3), new C().has(4)); interface I { a?: number } const i: I = {}; console.log('a' in i);`,

  'object types named only inside a block or an inner function': `
{ const cs: Record<string, { text: string }> = { a: { text: 'one' } }; console.log(cs['a'].text); { const deep = { x: 1, y: [{ z: 'q' }] }; console.log(deep.y[0].z, deep); } }
function outer(n: number): number { let calls = 0; function inner(k: number): number { calls++; const at = { left: k, right: k * 2 }; return k > 0 ? at.right + inner(k - 1) : at.left; } return inner(n) + calls; } console.log(outer(3));`,

  'the keys of a record, whole numbers first': `
{ const n: Record<number, string> = { 404: 'Not Found', 200: 'OK', 30: 'x' }; console.log(n, JSON.stringify(n), Object.keys(n), Object.values(n), Object.entries(n)); n[7] = 'seven'; n[-1] = 'neg'; n[1.5] = 'half'; n[4294967295] = 'big'; n[4294967294] = 'last'; n[1e21] = 'huge'; n[0] = 'zero'; console.log(Object.keys(n), n); for (const [k, v] of Object.entries(n)) console.log(k, v); const o: object = n; console.log(Object.keys(o), JSON.stringify(o), o); }
{ const s: Record<string, number> = { b: 1, '10': 2, a: 3, '9': 4, '01': 5, '-1': 6, '1.5': 7, '4294967295': 8, '4294967294': 9, '': 10, '0': 11, ' 1': 12, '1e3': 13, '+1': 14, '00': 15 }; console.log(Object.keys(s), Object.values(s), s, JSON.stringify(s)); const t = { ...s, '3': 1, c: 2 }; console.log(Object.keys(t)); const plain: Record<string, number> = { z: 1, y: 2, x: 3 }; plain['w'] = 4; console.log(plain, Object.keys(plain), JSON.stringify(plain)); }`,

  'the keys of records, inside others and counted': `
const f = Object.fromEntries([['2', 'b'], ['x', 'c'], ['1', 'a']]); console.log(f, Object.keys(f)); const m = new Map<number, string>([[3, 'c'], [1, 'a']]); console.log(m, [...m.keys()]); const nest: Record<number, Record<string, number>> = { 2: { b: 1, 1: 2 }, 1: {} }; console.log(nest, JSON.stringify(nest)); class C { r: Record<number, number> = { 5: 1, 4: 2 }; } console.log(new C(), JSON.stringify(new C())); const st = new Set<number>([3, 1]); console.log(st);
let total = 0; const cnt: Record<number, number> = {}; for (let i = 50; i > 0; i--) cnt[i] = i; for (const v of Object.values(cnt).slice(0, 3)) total = total * 100 + v; console.log(total, Object.keys(cnt).length, Object.keys(cnt)[0]);
{ const r: Record<string, number> = {}; for (const k of ['b', '3', 'a', '1', '2']) r[k] = 1; r['1'] = 5; console.log(r, Object.entries(r).map(([k, v]) => k + v).join(' ')); let s = ''; for (const [k, v] of Object.entries(r)) s += k + v; for (const k of Object.keys(r)) s += k; for (const v of Object.values(r)) s += v; console.log(s); const big: Record<number, string> = { 10: 'a', 9: 'b' }; big[1] = 'c'; console.log(JSON.stringify([big]), JSON.stringify({ big }), String(Object.values(big))); class P { n = 1; } const ps: Record<number, P> = { 2: new P(), 1: new P() }; ps[1].n = 7; console.log(ps, Object.values(ps).map(p => p.n)); const e: Record<string, number> = {}; console.log(e, Object.keys(e), JSON.stringify(e)); enum L { Lo, Hi } const names: Record<L, string> = { [L.Hi]: 'hi', [L.Lo]: 'lo' }; console.log(names, Object.values(names)); const fin: Record<'b' | 'a', number> = { b: 1, a: 2 }; console.log(fin); }`,

  'hasOwn, asked of a record': `
const r: Record<string, number> = { a: 1, 5: 2 }; const n: Record<number, string> = { 1: 'x' }; const k = 'a'; let i = 1;
console.log(Object.hasOwn(r, 'a'), Object.hasOwn(r, 'b'), Object.hasOwn(r, k), Object.hasOwn(r, k + 'z'), Object.hasOwn(r, 5), Object.hasOwn(r, '5'), Object.hasOwn(n, 1), Object.hasOwn(n, '1'), Object.hasOwn(n, i), Object.hasOwn(n, i + 1), Object.hasOwn(r, 'toString'));
console.log(r.hasOwnProperty('a'), r.hasOwnProperty('zz'), Object.prototype.hasOwnProperty.call(r, 'a'), Object.prototype.hasOwnProperty.call(n, 3)); r['b'] = 0; console.log(Object.hasOwn(r, 'b'), Object.hasOwn({ ...r, q: 1 }, 'q'));
class C { m: Record<string, number> = {}; add(k: string): void { if (!Object.hasOwn(this.m, k)) this.m[k] = 0; this.m[k]++; } } const c = new C(); for (const w of ['x', 'y', 'x']) c.add(w); console.log(c.m); function count(o: { [w: string]: number }, ks: string[]): number { return ks.filter(k => Object.hasOwn(o, k)).length; } console.log(count(c.m, ['x', 'q', 'y'])); let calls = 0; function mk(): Record<string, number> { calls++; return { z: 1 }; } console.log(Object.hasOwn(mk(), 'z'), calls);`,

  'hasOwn and in, asked of an object': `
class A { n: number | null = null; o?: number; constructor(public p: string) {} m(): void {} get g(): number { return 1; } } class B extends A { y = 2; z(): number { return 1; } } const c = new A('p'); const b: A = new B('q');
console.log(Object.hasOwn(c, 'n'), Object.hasOwn(c, 'm'), Object.hasOwn(c, 'o'), Object.hasOwn(c, 'g'), Object.hasOwn(c, 'zz'), Object.hasOwn(b, 'y'), Object.hasOwn(b, 'z'), 'z' in b, 'y' in b, Object.hasOwn(c, 'p'), c.hasOwnProperty('n'), Object.hasOwn(c, 'toString'), 'toString' in c, 'q' in b);
interface I { a: number | null; b?: string; u: string | undefined } const i: I = { a: null, u: undefined }; console.log(Object.hasOwn(i, 'a'), Object.hasOwn(i, 'b'), Object.hasOwn(i, 'u'), Object.hasOwn(i, 'nope')); i.b = 'now'; console.log(Object.hasOwn(i, 'b'), 'b' in i); const ob: object = i; console.log(Object.hasOwn(ob, 'a'), Object.hasOwn(ob, 'z')); const oc: object = c; console.log(Object.hasOwn(oc, 'n'), Object.hasOwn(oc, 'm'), 'm' in oc);
console.log(Object.hasOwn([1], 'length'), Object.hasOwn([1], 'push'), 'push' in [1], Object.hasOwn(new Map<string, number>(), 'size')); let made = 0; function mk(): I { made++; return { a: 1, u: 'x' }; } console.log('a' in mk(), Object.hasOwn(mk(), 'a'), 'b' in mk(), made); class Own { hasOwnProperty(k: string): boolean { return k === 'mine'; } } console.log(new Own().hasOwnProperty('mine'), new Own().hasOwnProperty('x')); if ('y' in b) console.log('narrowed');`,

  'in and hasOwn, asked of one of several object types': `
interface X { kind: 'x'; a: number; o?: string } interface Y { kind: 'y'; b: string }
const xs: (X | Y)[] = [{ kind: 'x', a: 1 }, { kind: 'x', a: 1, o: 'o' }, { kind: 'y', b: 'b' }];
for (const v of xs) { console.log(Object.hasOwn(v, 'a'), v.hasOwnProperty('b'), Object.hasOwn(v, 'o'), Object.prototype.hasOwnProperty.call(v, 'kind'), Object.hasOwn(v, 'none')); if ('o' in v) console.log(v.a, v.o); else console.log(v.kind); }`,

  'in, asked of an optional field of one of several object types': `
interface X { kind: 'x'; a: number; o?: string } interface Y { kind: 'y'; b: string } class P { n = 1; m(): void {} } class Q { z = 'z'; } class QQ extends Q { w = 2; }
const xs: (X | Y)[] = [{ kind: 'x', a: 1 }, { kind: 'x', a: 1, o: 'o' }, { kind: 'y', b: 'b' }]; for (const v of xs) console.log('a' in v, 'b' in v, 'o' in v, 'kind' in v);`,

  'in and hasOwn, asked of one of several classes, or of one that extends it': `
class P { n = 1; m(): void {} get g(): number { return 1; } } class Q { z = 'z'; o?: number; } class QQ extends Q { w = 2; k(): void {} }
const ps: (P | Q)[] = [new P(), new Q(), new QQ()];
for (const v of ps) console.log(Object.hasOwn(v, 'n'), Object.hasOwn(v, 'z'), Object.hasOwn(v, 'w'), Object.hasOwn(v, 'm'), Object.hasOwn(v, 'g'), Object.hasOwn(v, 'o'), Object.hasOwn(v, 'k'), 'k' in v, 'g' in v, 'toString' in v);`,

  'in and hasOwn, asked of an object, an array or a record': `
interface X { a: number }
const vs: (X | number[] | Record<string, number>)[] = [{ a: 1 }, [1, 2], { q: 1 }];
for (const v of vs) console.log(Object.hasOwn(v, 'a'), Object.hasOwn(v, 'length'), Object.hasOwn(v, 'q'), Object.hasOwn(v, '1'), '0' in v);`,

  'in and hasOwn, asked of one of two records': `
type R = Record<string, number> | Record<string, string>; const f = (r: R, k: string): string => \`\${k in r} \${Object.hasOwn(r, k)}\`; const n: Record<string, number> = { a: 1 }; const s: Record<string, string> = { b: 'b' }; console.log(f(n, 'a'), f(n, 'b'), f(s, 'a'), f(s, 'b'));`,

  'in and hasOwn, asked of one of several types that is made or awaited there': `
class A { a = 1; } class B { b = 2; c?: string; } let made = 0; const make = (i: number): A | B => { made++; return i ? new A() : new B(); };
console.log(Object.hasOwn(make(0), 'a'), Object.hasOwn(make(1), 'a'), 'b' in make(0), 'zz' in make(1), made);
async function later(i: number): Promise<A | B> { return make(i); } async function run(): Promise<void> { console.log(Object.hasOwn(await later(1), 'a'), 'b' in (await later(1)), made); } run();`,

  'in and hasOwn, asked of one of two generic classes': `
class Box<T> { constructor(public item: T) {} } class SBox extends Box<string> { extra = 1; } const bs: (Box<number> | Box<string>)[] = [new Box(1), new Box('x'), new SBox('y')]; for (const b of bs) console.log(Object.hasOwn(b, 'item'), Object.hasOwn(b, 'extra'), 'item' in b);`,

  'hasOwn, asked of a class or one of the library': `
class A { a = 1; } class B { b = 2; } function f(v: A | Map<string, number> | Set<number> | Date | RegExp | Error | null): string { if (v === null) return 'null'; return [Object.hasOwn(v, 'a'), Object.hasOwn(v, 'size'), 'size' in v, Object.hasOwn(v, 'message'), Object.hasOwn(v, 'lastIndex'), 'getTime' in v].join(); }
console.log(f(new A()), f(new Map()), f(new Set()), f(new Date(0)), f(/a/), f(new Error('m')), f(null)); class H { v: A | B = new A(); w: A | B | undefined; } const h = new H(); h.w = new B(); console.log(Object.hasOwn(h.v, 'a'), Object.hasOwn(h.v, 'b'), Object.hasOwn(h.w, 'b'), h.w !== undefined && 'a' in h.w);`,

  'in, asked of one of two interfaces that classes implement': `
interface I { a: number } class C implements I { a = 1; w = 2; m(): void {} } interface J { b: number } class D implements J { b = 1; w = 2; } function f(v: I | J): string { return ['a' in v, 'b' in v, 'w' in v, Object.hasOwn(v, 'w'), Object.hasOwn(v, 'm'), 'm' in v].join(); } console.log(f(new C()), f(new D()), f({ a: 1 }));`,

  'in, which tells which of two interfaces an object is': `
interface S { area(): number; name: string } interface T { tag: string; run(): string } class Sq implements S { name = 'sq'; constructor(private s: number) {} area(): number { return this.s * this.s; } } class Tt implements T { tag = 't'; run(): string { return 'r'; } }
function f(v: S | T): string { return 'area' in v ? \`\${v.name} \${v.area()}\` : v.run(); } console.log(f(new Sq(2)), f(new Tt()), f({ name: 'lit', area: () => 7 }), f({ tag: 'x', run() { return 'lit run'; } }));`,

  'in, asked of a class, for what only some that extend it have': `
class Base { a = 1; } class Mid extends Base { m = 1; } class Low extends Mid { constructor(public low: number) { super(); } get g(): number { return 1; } } class Other { a2 = 1; low = 0; }
const vs: (Base | Other)[] = [new Base(), new Mid(), new Low(3), new Other()]; for (const v of vs) console.log('low' in v, Object.hasOwn(v, 'low'), 'm' in v, 'g' in v, Object.hasOwn(v, 'g'), 'nobody' in v);`,

  'in and hasOwn, asked of an interface, for what it says an object may have': `
interface A { x: number; o?: string } class C implements A { x = 1; static s(): number { return 1; } } class D implements A { x = 2; o?: string; } function f(a: A): string { return ['o' in a, Object.hasOwn(a, 'o'), 's' in a].join(); } const d = new D(); console.log(f(new C()), f(d), f({ x: 1 }), f({ x: 1, o: 'o' })); d.o = 'set'; console.log(f(d), d, JSON.stringify(d)); const z: object = new C(); console.log('s' in z, C.s());`,

  'hasOwn, asked of a type parameter': `
function f<T extends object>(o: T): boolean { return Object.hasOwn(o, 'a'); } console.log(f({ a: 1 }), f({ b: 1 }));`,

  'in and hasOwn, asked of a place in an array': `
const xs = [1, 2]; console.log('0' in xs, '5' in xs, Object.hasOwn(xs, '1'), Object.hasOwn(xs, '2'));`,

  'hasOwn, asked of an error and a RegExp': `
const e = new Error('x'); console.log(Object.hasOwn(e, 'message'), Object.hasOwn(e, 'stack'), 'name' in e); const r = /a/g; console.log(Object.hasOwn(r, 'lastIndex'), Object.hasOwn(r, 'source'));`,

  'in and hasOwn, asked of what is awaited': `
async function f(): Promise<number[]> { return [1]; } async function g(): Promise<void> { console.log(Object.hasOwn(await f(), 'length'), 'length' in (await f())); } g();`,

  'object literals that are one of several types, with fields left out': `
type Msg = { type: 'text'; body: string; reply?: number } | { type: 'join'; who: string } | { type: 'pos'; at: { x: number; y?: number } };
const q: Msg[] = []; q.push({ type: 'text', body: 'hi' }); q.push({ type: 'text', body: 'yo', reply: 0 }); q.push({ type: 'join', who: 'me' }, { type: 'pos', at: { x: 1 } }); const send = (m: Msg): string => 'reply' in m ? \`re \${m.reply}\` : m.type; const one: Msg = { type: 'pos', at: { x: 1, y: 2 } };
console.log(q.map(send).join(), send(one), JSON.stringify(q)); class Hold { m: Msg = { type: 'join', who: 'a' }; last?: Msg; } const h = new Hold(); h.last = { type: 'text', body: 'b' }; console.log(Object.hasOwn(h.m, 'who'), Object.hasOwn(h.last, 'reply')); const { who } = { who: 1 }; console.log(who); function opt(m?: Msg): string { return m && 'body' in m ? m.body : '-'; } console.log(opt(), opt(h.last), opt(h.m));`,

  'object literals that are a record among several types': `
type V = { a: number } | Record<string, number> | Record<string, string[]>; function mk(i: number): V { if (i === 0) return { a: 1 }; if (i === 1) return { q: 1, r: 2 }; return { l: ['x'] }; }
let v: V = mk(0); console.log(JSON.stringify(v)); v = { z: 9 }; console.log(JSON.stringify(v), 'z' in v); for (const i of [0, 1, 2]) console.log(JSON.stringify(mk(i)), 'q' in mk(i), Object.hasOwn(mk(i), 'l'));`,

  'in and hasOwn, asked of what a call gives, and a key that a call gives': `
interface Opt { x?: number; y?: number } type OptOr = Opt | Record<string, string>; const e: OptOr = {}; console.log('x' in e, JSON.stringify(e)); let log = ''; const key = (): string => { log += 'k'; return 'b'; }; const get = (): Record<string, number> | Record<string, string> => { log += 'g'; return { b: 'x' }; }; console.log(key() in get(), log.length, Object.hasOwn(get(), key()), log.length);`,

  'one of several maps, sets or tuples': `
const m: Map<string, number> | Map<number, string> = new Map([[1, 'a']]); console.log(m.size); class K { v: Set<string> | Set<number>; constructor(n: boolean) { if (n) this.v = new Set([1]); else this.v = new Set(['a']); } } console.log(new K(true).v.size, 'size' in new K(false).v);
const tuple: [number, string] | { a: number } = [1, 'x']; console.log(JSON.stringify(tuple)); function t(v: [number, string] | { a: number }): string { return [Object.hasOwn(v, '0'), Object.hasOwn(v, '2'), 'a' in v, Object.hasOwn(v, 'length')].join(); } console.log(t([1, 'x']), t({ a: 1 }));`,

  'the size or length of one of several types': `
function f(m: Map<string, number> | Set<string>): string { return \`\${m.size}\`; } console.log(f(new Map([['a', 1]])), f(new Set(['b']))); function h(m: string | number[]): number { return m.length; } console.log(h('abc'), h([1]));`,

  'an object known by its interface, written out': `
interface A { x: number; o?: string } interface B extends A { y: number } interface G<T> { item: T } class C implements B { x = 1; y = 2; z = 3; } class D implements A, G<string> { x = 5; item = 'i'; }
function show(a: A): void { console.log(a, JSON.stringify(a), 'y' in a, 'item' in a, 'z' in a); } function g(b: G<string>): void { console.log(b); console.log(JSON.stringify([b])); } show(new C()); show(new D()); g(new D()); const list: A[] = [new C(), new D()]; console.log(list); console.log(JSON.stringify({ list }));`,

  'optional fields of an interface, of a class that does or does not declare them': `
interface A { x: number; o?: string } class C implements A { x = 1; } class D implements A { x = 2; o?: string; } const c = new C(); console.log(c, new D(), JSON.stringify(c), JSON.stringify(new D())); const o: object = c; console.log(Object.keys(o).join(), 'o' in c, 'o' in new D());`,

  'an object known by its interface, as text': `
interface A { x: number } class C implements A { x = 1; toString(): string { return 'I am C'; } } class D implements A { x = 2; } function f(a: A): string { return \`\${a}\`; } console.log(f(new C()), f(new D()));`,

  'an object known by its base class, as text': `
class B { x = 1; } class C extends B { toString(): string { return 'I am C'; } } function f(a: B): string { return \`\${a}\`; } console.log(f(new C()), f(new B())); const bs: B[] = [new C(), new B()]; console.log(bs.join());`,

  'errors and classes with a toString, as text': `
class MyErr extends Error { code = 1; } class Sub extends MyErr { constructor(m: string) { super(m); this.name = 'Sub'; } } function f(e: MyErr): string { return \`\${e}\`; } console.log(f(new MyErr('m')), f(new Sub('s')), \`\${new Sub('t')}\`, String(new MyErr('u'))); class T { toString(): string { return 'T'; } } class U extends T { } class W extends U { toString(): string { return 'W' + super.toString(); } } const ts: T[] = [new T(), new U(), new W()]; console.log(ts.join(), \`\${ts[2]}\`); const n: T | null = ts.length > 5 ? ts[0] : null; console.log(\`\${n}\`); const o: object = ts[2]; console.log(\`\${o}\`);`,

  'a key read of one of several records': `
type R = Record<string, number> | Record<string, string>; function f(r: R, k: string): string { return String(r[k]); } const n: Record<string, number> = { a: 1 }; const s: Record<string, string> = { b: 'b' }; console.log(f(n, 'a'), f(s, 'b'));`,

  'a key read of one of several records, tested and with ??': `
type R = Record<string, number> | Record<string, string>; const n: Record<string, number> = { a: 1 }; const s: Record<string, string> = { b: 'b' }; const rs: R[] = [n, s]; for (const r of rs) { const v = r['a']; if (typeof v === 'number') console.log('num', v + 1); else console.log('other'); console.log(r['a'] === undefined, r['b'] !== undefined, r['b'] ?? 'none', r['zz'] ?? 0); }`,

  'a key read of one of several records, printed and compared': `
type R = Record<string, number> | Record<string, string>; function f(r: R, k: string): void { console.log(r[k]); console.log(\`\${r[k]}\`, JSON.stringify([r[k]]), r[k] === 'b', r[k] === 1); const v = r[k]; console.log(v, typeof v); } f({ a: 1 }, 'a'); f({ b: 'b' }, 'b');`,

  'a key read of one of several records of objects': `
class P { n = 1; } class Q { z = 'z'; } type R = Record<string, P> | Record<string, Q>; function f(r: R, k: string): string { const v = r[k]; if (v instanceof P) return \`P\${v.n}\`; return \`Q\${v.z}\`; } const p: Record<string, P> = { a: new P() }; const q: Record<string, Q> = { a: new Q() }; console.log(f(p, 'a'), f(q, 'a')); function g(r: R, k: string): boolean { return r[k] === undefined; } console.log(g(p, 'a'), g(q, 'b')); function same(r: Record<string, P> | Record<string, P | Q>, k: string): string { const v = r[k]; return v instanceof Q ? v.z : 'P'; } console.log(same({ 1: new P() }, '1'), same({ x: new Q() }, 'x')); const kept = p['a']; const u: R = p; const again = u['a']; kept.n = 7; console.log(again instanceof P ? again.n : 0);`,

  'an element read of one of several arrays, strings or numbered records': `
function f(v: number[] | string[], i: number): string { return \`\${v[i]} \${v[i] ?? 'none'} \${v[i] === undefined}\`; } console.log(f([1, 2], 1), f(['a'], 0), f(['a'], 3), f([1], -1), f([1], 0.5)); function g(v: number[] | string, i: number): string { return String(v[i]); } console.log(g([5], 0), g('hey', 1), g('hey', 9)); const five: Record<number, number> | Record<number, string> = { 5: 'v' }; console.log(five[5], five['5'], five[6] ?? 'no'); const ns: number[][] | string[][] = [['p']]; console.log(ns[0][0], ns.length);`,

  'a key read of one of several records that a call or a field gives': `
type R = Record<string, number> | Record<string, string[]>; function f(r: R, k: string): number { const v = r[k]; return typeof v === 'number' ? v : v.length; } console.log(f({ a: 4 }, 'a'), f({ a: ['x', 'y'] }, 'a')); let calls = 0; const mk = (): R => { calls++; return { q: 3 }; }; console.log(mk()['q'], calls); class H { r: R = { h: 1 }; get(k: string): number | string[] { return this.r[k]; } } console.log(new H().get('h')); type O = Record<string, number | null> | Record<string, string>; const o: O = { x: 4 }; const po = (o: O, k: string): string => String(o[k] ?? 'nil'); console.log(po(o, 'x'), po({ x: 'y' }, 'x'), po({ x: null }, 'x')); const { r } = new H(); console.log(r.h, Object.hasOwn(r, 'h') ? r['h'] : 0);`,

  'a key read of one of several records whose values are of several types too': `
type S = Record<string, number> | Record<string, number | string>; function g(s: S, k: string): string { let out = ''; const v = s[k]; if (typeof v === 'string') out = v; else out = String(v * 2); return out; } const a: Record<string, number> = { k: 2 }; const b: Record<string, number | string> = { k: 'w' }; console.log(g(a, 'k'), g(b, 'k'), a['k'] + 1); type T = { [k: string]: number } | { [k: string]: boolean }; function t(x: T, k: string, n: number): string { return x[k] ? 'yes' : 'no'; } console.log(t({ a: 0 }, 'a', 1), t({ a: true }, 'a', 1), t({ 5: 3 }, '5', 5)); function num(x: T, n: number): string { return String(x[n]); } console.log(num({ 5: 3 }, 5), num({ 5: true }, 5));`,

  'a key read of one of several records that may be absent': `
type R = Record<string, number> | Record<string, string>; function f(r: R | undefined, k: string): string { return \`\${r?.[k]} \${r?.[k] ?? 'none'}\`; } console.log(f(undefined, 'a'), f({ a: 1 }, 'a'), f({ a: 'x' }, 'b'));`,

  'a key read of one of several records, kept, returned or missing': `
type R = Record<string, number> | Record<string, string>; function f(r: R, k: string): string { const v = r[k]; if (v === undefined) return 'none'; const w = r[k] ?? 'dflt'; return \`\${v} \${w}\`; } console.log(f({ a: 0 }, 'a'), f({ a: 'x' }, 'zz')); function find(r: R, k: string): number | string | undefined { return r[k]; } console.log(find({ a: 1 }, 'b'), find({ a: '' }, 'a')); for (const k of ['a', 'q']) { const r: R = k === 'a' ? { a: 5 } : { q: 'qq' }; console.log(r[k], [r[k]], { v: r[k] }); if (r[k]) console.log('yes'); }`,

  'an element of several types, compared with a value': `
const a: (string | number)[] = ['b', 1]; const r: Record<string, string | number> = { x: 'b', y: 1 }; let i = 0; const next = (): number => i++; console.log(a[0] === 'b', a[1] === 1, a[1] !== 'b', r['x'] === 'b', r['y'] === 2, a[next()] === 'b', i);`,

  'object literals of several types, given by a condition': `
type Sh = { kind: 'c'; r: number; n?: string } | { kind: 's'; side: number }; const pick = (c: boolean): Sh => c ? { kind: 'c', r: 1 } : { kind: 's', side: 2 }; console.log(pick(true).kind, pick(false).kind); const q: Sh = i() ? { kind: 'c', r: 1 } : { kind: 's', side: 2 }; function i(): boolean { return true; } console.log(JSON.stringify(q));`,

  'a value written to a record, worked out once': `
let c = 0; function g(): number { c++; return c; } const s: Record<string, number> = {}; s['z'] = g(); s['y'] = g(); console.log(c, s); const n: Record<number, number[]> = {}; n[1] = [g()]; console.log(c, n[1]); if (true) s['w'] = g(); console.log(c); const xs: number[] = []; xs[0] = g(); console.log(c, xs);`,

  'a value written to a record, used and written by key': `
let c = 0; function g(): number { c++; return c; } const s: Record<string, number> = {}; const v = s['a'] = g(); let w = 0; w = s['b'] = g(); console.log(v, w, c, s); s['c'] = s['d'] = g(); console.log(c, s); const f = (k: string): number => s[k] = g(); console.log(f('e'), c); class K { m: Record<string, string[]> = {}; key(): string { c++; return 'k'; } go(): void { this.m[this.key()] = ['a']; this.m[this.key()].push('b'); } } const k = new K(); k.go(); console.log(k.m, c); for (const w2 of ['x', 'y']) s[w2] = g(); console.log(c, Object.keys(s).length); s['a'] += g(); s['a']++; console.log(s['a'], c);`,

  'what is asked with ?. and what is kept in a record, worked out once': `
class N { n = 1; next: N | null = null; s = 'x'; } let c = 0; function mk(some: boolean): N | null { c++; return some ? new N() : null; } console.log(mk(true)?.n, c, mk(false)?.n ?? 'none', c, mk(true)?.next?.n ?? 'no', c, mk(true)?.s.length, c); interface V { a: number; t?: string } function v(some: boolean): V | undefined { c++; return some ? { a: 1 } : undefined; } console.log(v(true)?.a, c, v(false)?.a ?? 0, c, v(true)?.t ?? 'nt', c); const r: Record<string, N> = {}; const kept = r['a'] = new N(); kept.n = 9; console.log(r['a'].n, r['a'] === kept); const fs: Record<string, (n: number) => number> = {}; fs['d'] = n => n * 2; console.log(fs['d'](4)); const o: Record<string, number | null> = {}; o['x'] = null; o['y'] = 3; console.log(Object.keys(o).length, o['y']); const u: Record<string, string | number> = {}; u['a'] = 'q'; u['b'] = 2; const e: Record<string, string[]> = {}; e['l'] = []; e['l'].push('z'); const d: Record<string, Record<string, number>> = {}; d['i'] = {}; d['i']['j'] = c++; console.log(u, e, d, c);`,

  'an object literal or nothing, by a condition': `
interface V { a: number; t?: string } function v(some: boolean): V | undefined { return some ? { a: 1 } : undefined; } console.log(v(true) !== undefined, v(false) === undefined);`,

  'a timer kept as ReturnType<typeof setTimeout> or null': `
class K { h: ReturnType<typeof setTimeout> | null = null; go(): void { this.h = setTimeout(() => { console.log('k'); this.h = null; }, 2); } } const k = new K(); console.log(k.h === null); k.go(); console.log(k.h !== null); const u: ReturnType<typeof setTimeout> | undefined = setTimeout(() => console.log('never'), 50); if (u) clearTimeout(u);`,

  'timers in an array': `
const hs = [setTimeout(() => console.log('a'), 1), setTimeout(() => console.log('b'), 2)]; clearTimeout(hs[0]); for (const h of hs) if (h === hs[0]) clearTimeout(h); console.log(hs.length);`,

  'a timer in an optional field': `
class Debounce { private timer?: ReturnType<typeof setTimeout>; calls = 0; call(): void { if (this.timer !== undefined) clearTimeout(this.timer); this.timer = setTimeout(() => { this.calls++; this.timer = undefined; console.log('called', this.calls); }, 5); } cancel(): void { clearTimeout(this.timer); } } const d = new Debounce(); d.call(); d.call(); d.call(); const e = new Debounce(); e.call(); e.cancel();`,

  'an interval that stops itself, and one a function gives': `
let iv: ReturnType<typeof setInterval>; let n = 0; iv = setInterval(() => { n++; if (n === 3) { clearInterval(iv); console.log('stopped', n); } }, 1); let maybe: ReturnType<typeof setInterval> | null = null; function start(): ReturnType<typeof setInterval> { return setInterval(() => { console.log('tick'); if (maybe) clearInterval(maybe); maybe = null; }, 250); } maybe = start();`,

  'timers in a map, a record and an object': `
const m = new Map<string, ReturnType<typeof setTimeout>>(); m.set('x', setTimeout(() => console.log('x'), 1)); m.set('y', setTimeout(() => console.log('y'), 1)); const y = m.get('y'); if (y) clearTimeout(y); m.delete('y'); console.log(m.size, m.has('x')); type Timer = ReturnType<typeof setTimeout>; interface S { t: Timer | null; name: string } const s: S = { t: null, name: 's' }; s.t = setTimeout(() => console.log('s'), 3); const r: Record<string, Timer> = {}; r['q'] = setTimeout(() => console.log('q'), 4); clearTimeout(r['q']); function stop(t: Timer | undefined): void { if (t !== undefined) clearTimeout(t); } stop(undefined); stop(setTimeout(() => console.log('no'), 5));`,

  'ReturnType of the functions of the program': `
const add = (a: number, b: number): number => a + b; type Sum = ReturnType<typeof add>; const x: Sum = add(1, 2); function mk(): { id: number; name: string } { return { id: 1, name: 'n' }; } type Made = ReturnType<typeof mk>; const list: Made[] = [mk()]; const one: ReturnType<typeof mk> = list[0]; function show(m: ReturnType<typeof mk>): string { return m.name + m.id; } console.log(x, show(mk()), one.name); class P { n = 1; } const mp = (): P => new P(); class H { p: ReturnType<typeof mp> | null = null; ps: Array<ReturnType<typeof mp>> = []; } const h = new H(); h.p = mp(); h.ps.push(mp()); console.log(h.p.n, h.ps.length);`,

  'a timer inside a promise': `
async function wait(ms: number): Promise<string> { return new Promise(resolve => { const t: ReturnType<typeof setTimeout> = setTimeout(() => { clearTimeout(t); resolve('ok'); }, ms); }); } async function limit(p: Promise<string>, ms: number): Promise<string> { let t: ReturnType<typeof setTimeout> | undefined; const late = new Promise<string>(r => { t = setTimeout(() => r('late'), ms); }); const got = await Promise.race([p, late]); clearTimeout(t); return got; } async function main(): Promise<void> { console.log(await wait(1), await limit(wait(1), 400)); } main();`,

  'a timer kept as NodeJS.Timeout': `
const t: NodeJS.Timeout = setTimeout(() => console.log('t'), 1); let q: NodeJS.Timeout | null = null; q = setTimeout(() => console.log('q'), 1); clearTimeout(q); const w: number | undefined = undefined; console.log(w);`,

  'the utility types of the library': `
class Q { a = 1; b?: string; } interface C { x: number; y?: string } function f(c: Partial<C>, r: Required<C>, p: Pick<C, 'x'>, o: Omit<C, 'x'>): string { return \`\${c.x ?? 'none'} \${r.y} \${p.x} \${o.y ?? '-'}\`; } console.log(f({}, { x: 1, y: 'y' }, { x: 3 }, {})); let nn: NonNullable<string | null> = 'v'; nn += '!'; const pr: Parameters<typeof f>[1] = { x: 5, y: 'p' }; console.log(nn, pr.y); type E = Exclude<'a' | 'b', 'a'>; const e: E = 'b'; const ins: InstanceType<typeof Q> = new Q(); const ro: Readonly<C> = { x: 9 }; console.log(e, ins.a, ro.x); async function g(): Promise<number> { return 4; } type G = Awaited<ReturnType<typeof g>>; let got: G = 0; async function m(): Promise<void> { got = await g(); console.log(got); } m(); class Holds { opts: Partial<C> = {}; q: ReturnType<typeof f> = ''; list: Array<Readonly<C>> = []; } const h = new Holds(); h.opts = { y: 'z' }; h.list.push(ro); console.log(h.opts.y, h.q === '', h.list.length);`,

  'a key written of one of several records': `
type R = Record<string, number> | Record<string, number | string>; function put(r: R, k: string, n: number): void { r[k] = n; } const a: Record<string, number> = { x: 1 }; const b: Record<string, number | string> = { y: 'q' }; put(a, 'z', 5); put(b, 'z', 6); put(b, 'y', 7); console.log(a, b, Object.keys(a).join()); let c = 0; const next = (): number => ++c; const f = (r: R): number => r['n'] = next(); console.log(f(a), f(b), c, a, b);`,

  'an element of one of several types, added to': `
type C = number[] | Record<number, number>; const s: number[] = [0, 10]; const n: Record<number, number> = { 1: 20 }; function bump(r: C, i: number): number { r[i] += 5; r[i]++; ++r[i]; const old = r[i]--; r[i] *= 2; return old; } console.log(bump(s, 1), bump(n, 1), s, n); let i = 0; function step(r: C): number { r[i++] = 3; r[i++] += 2; const got = (r[i] = 4); return got + i; } console.log(step(s), s, i);`,

  'an object or null written to one of several records': `
class P { n = 1; } class Q { z = 'z'; } type R = Record<string, P> | Record<string, P | Q>; function put(r: R, k: string): void { const p = new P(); r[k] = p; p.n = 9; } const a: Record<string, P> = {}; const b: Record<string, P | Q> = { q: new Q() }; put(a, 'a'); put(b, 'b'); console.log(a['a'].n, Object.keys(b).join(), b); type O = Record<string, number | null> | Record<string, string | null>; function clear(o: O, k: string): void { o[k] = null; } const o: Record<string, number | null> = { v: 1 }; clear(o, 'v'); clear(o, 'w'); console.log(Object.keys(o).length, o['v'] === null);`,

  'an element written of one of several arrays or of a field': `
function fill(v: number[] | (number | string)[], i: number): void { v[i] = 7; } const a = [1, 2]; const b: (number | string)[] = ['x', 'y', 'z']; fill(a, 0); fill(b, 1); fill(a, 2); console.log(a, b); class H { r: Record<string, number> | Record<string, number | string> = { h: 1 }; set(k: string): void { this.r[k] = 3; this.r.h = 4; } } const h = new H(); h.set('g'); console.log(JSON.stringify(h.r)); const same: Record<string, number> = {}; const u: Record<string, number> | Record<string, number | string> = same; u['late'] = 1; console.log(same);`,

  'a key written of one of several records that a call gives, or as a list': `
let made = 0; type N = Record<string, number> | Record<string, number | string>; const box: Record<string, number> = {}; const mk = (): N => { made++; return box; }; mk()['k'] = 1; mk()['k'] = 2; console.log(made, box); class Holder { v: N; constructor(v: N) { this.v = v; } set(k: string, n: number): number { return this.v[k] = n; } } console.log(new Holder(box).set('h', 4), new Holder({ s: 'x' }).set('i', 5), box); type L = Record<string, string[]> | Record<string, string[] | number>; function lists(l: L, k: string): void { const v: string[] = ['a']; l[k] = v; v.push('b'); } const ls: Record<string, string[]> = {}; const lm: Record<string, string[] | number> = { n: 1 }; lists(ls, 'x'); lists(lm, 'x'); console.log(ls, lm); function ks(r: N, keys: string[]): void { for (const k of keys) r[k] = k.length; } ks(box, ['pp', 'qqq']); console.log(box);`,

  'a key written of one of several records with ??= or taken apart': `
type N = Record<string, number> | Record<string, number | string>; function f(t: N, k: string): void { t[k] ??= 8; } const b: Record<string, number> = { a: 1 }; f(b, 'a'); f(b, 'c'); const m: Record<string, number | string> = { s: 'x' }; f(m, 's'); f(m, 't'); console.log(b, m); function sw(v: (number | string)[] | number[]): void { v[0] = 1; [v[1], v[2]] = [5, 6]; } const a = [9]; sw(a); console.log(a);`,

  'the keys, values and entries of one of several records': `
type R = Record<string, number> | Record<string, string>;
function f(r: R): void {
  console.log(Object.entries(r).sort(([a], [b]) => a < b ? 1 : -1).map(([k]) => k).join());
  let n = 0;
  for (const [k, v] of Object.entries(r)) { if (typeof v === 'number') n += v; if (typeof v === 'string') console.log(k, v.length); }
  for (const e of Object.entries(r)) console.log(e[0], e[1]);
  console.log(n, Object.values(r).filter(v => typeof v === 'string').length, Object.values(r).map(v => String(v)).join('|'));
  Object.entries(r).forEach(([k, v]) => { console.log(k + ':' + v); });
  const all = Object.values(r); console.log(all.length, all[0], all.includes('x'), JSON.stringify(Object.entries(r)));
  console.log(Object.values(r).reduce((s: string, v) => s + v, ''));
}
f({ b: 2, a: 1 }); f({ x: 'x', y: 'yy' });`,

  'the keys of one of several records that a call or a promise gives': `
class P { n = 1; m(): void {} } class Q { z = 'z'; o?: number; } class QQ extends Q { w = 2; } const ps: (P | Q)[] = [new P(), new Q(), new QQ()]; for (const v of ps) console.log(Object.keys(v).join()); function g(v: number[] | Record<string, number> | P): string { return Object.keys(v).join(); } console.log(g([5, 6]), g({ q: 1 }), g(new P()));`,

  'what one of several classes holds, and what a subclass adds': `
class Dog { name = 'd'; age = 3; bark(): string { return 'w'; } } class Puppy extends Dog { tiny = true; } class Cat { lives = 9; #secret = 1; peek(): number { return this.#secret; } }
interface Shape { kind: string; tag?: string } class Sq implements Shape { kind = 'sq'; side = 2; }
const pets: (Dog | Cat)[] = [new Dog(), new Puppy(), new Cat()];
for (const p of pets) { console.log(Object.keys(p).join(), Object.values(p).join(), JSON.stringify(Object.entries(p))); for (const [k, v] of Object.entries(p)) console.log(k, typeof v, v); }
const d: Dog = new Puppy(); console.log(Object.keys(d), Object.values(d), Object.entries(d));
const s: Shape = new Sq(); console.log(Object.keys(s), Object.values(s)); const s2: Shape = { kind: 'k' }; console.log(Object.keys(s2), Object.values(s2));`,

  'the keys of arrays, tuples, texts and maps among several types': `
type M = number[] | Record<string, number> | string[]; const f = (m: M): string => Object.keys(m).join() + '/' + Object.values(m).join() + '/' + Object.entries(m).map(([k, v]) => k + v).join();
console.log(f([5, 6]), f({ z: 1, 0: 2 }), f(['p', 'q']), f([]));
const g = (m: Map<string, number> | Record<string, number> | string): number => Object.keys(m).length; console.log(g(new Map([['a', 1]])), g({ a: 1, b: 2 }), g('abc'));
type O = Record<string, number> | Record<string, string> | null; const h = (o: O): number => o ? Object.keys(o).length : -1; console.log(h(null), h({ a: 1 })); const tp: [number, string] = [1, 'a']; console.log(Object.keys(tp), Object.values(tp), Object.entries(tp));
function gen<T extends object>(o: T): string { return Object.keys(o).join(); } console.log(gen({ a: 1, b: 2 }), gen([1]), Object.keys(new Map([[1, 2]])).length);`,

  'a listed value TypeScript calls any, tested by typeof': `
class N { id = 1; next: N | null = null; tags: string[] = ['t']; } class NN extends N { extra = 'e'; }
const a: N = new NN(); a.next = new N(); console.log(Object.keys(a), Object.values(a).length, Object.entries(a).length);
class B<T> { v: T; constructor(v: T) { this.v = v; } } console.log(Object.entries(new B(true)), Object.values(new B([1])));
type R = Record<string, number> | Record<string, string>; const f = (r: R): void => { for (const [k, v] of Object.entries(r)) { console.log(typeof v !== 'string' ? String(v + 1) : v.length + k); let w = v; w = v; console.log(w); } }; f({ a: 'xy' }); f({ a: 1 });
const o: { a?: number; b: string } = { b: 'b' }; for (const [k, v] of Object.entries(o)) console.log(k, v); let made = 0; const mk = (): N => { made++; return new NN(); }; console.log(Object.values(mk()).length, made);
type T3 = Record<string, number | null> | Record<string, boolean>; const g = (t: T3): void => { for (const v of Object.values(t)) if (v === null) console.log('nil'); else console.log(v); }; g({ a: null, b: 3 }); g({ c: false });`,

  'the keys of objects with fields left out, of linked ones and of this': `
interface T { v: number; left?: T; right?: T; tag: string | undefined } const leaf: T = { v: 1, tag: undefined }; const root: T = { v: 2, left: leaf, tag: 'r' };
for (const t of [leaf, root]) { console.log(Object.keys(t), Object.values(t).length, Object.entries(t).map(([k]) => k).join()); for (const [k, x] of Object.entries(t)) if (x !== undefined) console.log(k, typeof x); }
abstract class Sh { abstract area(): number; label = 'l'; } class Ci extends Sh { r = 2; area(): number { return this.r; } } class Re extends Sh { w = '3'; h: number | null = 7; area(): number { return 1; } }
const all: Sh[] = [new Ci(), new Re()]; for (const x of all) console.log(Object.keys(x), Object.entries(x).map(([k, v]) => \`\${k}:\${v}\`).join(' '));
class Base { a = 1; list(): string { return Object.keys(this).join() + Object.values(this).join(); } } class Der extends Base { constructor(public p: string, private q: number) { super(); } get g(): number { return this.q; } } console.log(new Base().list(), new Der('x', 5).list());`,

  'what an object holds, listed with fields that are used and not owned': `
type own<T> = T; type use<T> = T;
class Leaf { n = 1; } class Tree { leaves: own<Leaf>[] = [new Leaf(), new Leaf()]; some: use<Leaf>[] = []; first: use<Leaf> | null = null; }
const t = new Tree(); t.some.push(t.leaves[1]); t.first = t.leaves[0]; console.log(Object.keys(t), Object.values(t).length); for (const [k, v] of Object.entries(t)) console.log(k, typeof v);
type S = { a: use<Leaf>; n?: number }; const s: S = { a: t.leaves[0] }; console.log(Object.keys(s), Object.values(s).length);
type V = Tree | Leaf; const f = (v: V): number => Object.values(v).length; console.log(f(t), f(t.leaves[0]));
class One { x: use<Leaf> | null = null; } const o = new One(); o.x = t.leaves[0]; for (const l of Object.values(o)) if (l) console.log(l.n);`,

  'super after a parameter with a default value': `
class Base { a = 1; } class Der extends Base { constructor(public p: string, private q = 5) { super(); } get g(): number { return this.q; } } console.log(new Der('x').g);`,

  'super after a parameter with a default value (2)': `
interface Log { say(s: string): void } class Con implements Log { n = 0; say(s: string): void { this.n++; console.log(s, this.n); } } class Svc { constructor(protected log: Log) {} } class Api extends Svc { constructor(log: Log = new Con(), public url: string | null = null) { super(log); log.say('made'); } go(): void { this.log.say('go'); } } const a = new Api(); a.go(); new Api(new Con(), 'u').go(); console.log(a.url === null);
class P { v = 1; } class Q extends P { constructor(w = 2) { super(); this.v = w; } } class R extends Q { constructor() { super(); } } class R2 extends Q { constructor() { super(5); } } console.log(new Q().v, new R().v, new R2().v); const mk = (o?: number): Q => new Q(o); console.log(mk().v, mk(8).v);`,

  'super given a parameter that has a default or is taken apart': `
class B { a: number; constructor(a: number) { this.a = a; } } class D extends B { constructor(q = 5) { super(q * 2); console.log(q); } } console.log(new D().a, new D(1).a);`,

  'super given a parameter that has a default or is taken apart (2)': `
class B { a: number; constructor(a: number) { this.a = a; } } class D extends B { s: number; constructor({ x, y }: { x: number; y: number }) { super(x); this.s = y; } } const d = new D({ x: 1, y: 2 }); console.log(d.a, d.s);`,

  'defaults of a constructor that call something, in order and once': `
let n = 0; const next = (s: string): number => { n++; console.log(s, n); return n; };
class B { b = next('b'); constructor(public x: number, public y = next('y')) { console.log('B', x, y); } }
class D extends B { f = next('f'); constructor(public p = next('p'), private q: number = p + next('q'), r?: string) { super(q, next('arg')); console.log('D', p, q, r ?? 'none', this.f); } sum(): number { return this.q + this.p; } }
console.log(new D().sum(), new D(10, undefined, 'r').sum()); class DD extends D { z = 1; } console.log(new DD(3).sum());
class L { items: string[]; constructor(items: string[] = []) { this.items = items; } } class M extends L { same: boolean; constructor(list: string[] = ['a']) { super(list); list.push('b'); this.same = this.items === list; } } const m = new M(); console.log(m.items, m.same);`,

  'super given closures, errors and values of generic classes': `
class S { constructor(public name: string, public size: number) {} } class T extends S { extra: string; constructor({ name, size }: { name: string; size: number }, k = 2) { super(name + k, size); this.extra = name; } } const t = new T({ name: 'n', size: 4 }); console.log(t.name, t.size, t.extra);
class F { constructor(public f: () => number) {} } class G extends F { constructor(k = 4) { super(() => k * 2); } } console.log(new G().f(), new G(1).f());
class NotFound extends Error { constructor(what = 'thing', public code = 404) { super(\`\${what} not found\`); this.name = 'NotFound'; } } try { throw new NotFound(); } catch (e) { if (e instanceof NotFound) console.log(e.message, e.code, e.name); }
class Box<V> { constructor(public v: V) {} } class NBox extends Box<number> { constructor(v = 7) { super(v); } } console.log(new NBox().v); class Two<V> extends Box<V> { constructor(v: V, public tags: string[] = []) { super(v); } } console.log(new Two('q').tags.length, new Two(1, ['t']).tags);`,

  'the defaults of a constructor and the values of the fields': `
let n = 0; const next = (): number => ++n; class B { b = next(); } class D extends B { f = next(); q: number; constructor(q = next()) { super(); this.q = q; } } const d = new D(); console.log(d.q, d.b, d.f); class E { f = next(); constructor(public q = next()) {} } const e = new E(); console.log(e.q, e.f);`,

  'the defaults of a constructor and the values of the fields (2)': `
class A { constructor(public a = 1, public b = a + 1, readonly c = b * 2) { console.log(a, b, c); } } console.log(new A().c, new A(5).b, new A(1, 1).c); let n = 0; const id = (): number => ++n; class U { constructor(public id1 = id(), public id2 = id1 * 10 + id()) {} } const u = new U(); console.log(u.id1, u.id2, n); class W { list: number[] = []; readonly at = id(); constructor(public w = id(), w2 = w + id()) { this.list.push(w, w2); } } const w = new W(); console.log(w.at, w.w, w.list, Object.keys(w)); class K { constructor(private readonly opts: { x: number } = { x: 1 }) {} get x(): number { return this.opts.x; } } console.log(new K().x, new K({ x: 3 }).x);`,

  'null and undefined, printed alone and in arrays': `
class P { n = 1; } const p: P | null = null as P | null; const q: P | undefined = undefined as P | undefined; console.log(p, q, \`\${p} \${q}\`);
const xs: (number | null)[] = [1, null]; const ys: (number | undefined)[] = [1, undefined]; console.log(xs, ys, JSON.stringify(xs), JSON.stringify(ys), xs.join(), xs[1], ys[1]);`,

  'null and undefined in objects that hold objects': `
type A = { x?: number; y: number | undefined }; type B = { x?: number; y: number | null | undefined }; const a: A = { y: undefined }; const b: B = a; console.log(a, b.y === undefined); const o = { y: undefined as number | undefined, z: null as string | null }; const f = (p: { y: number | null | undefined }): boolean => p.y === undefined; console.log(f(o), f(a), o); const as: A[] = [a]; console.log(as.length, as[0]);
interface Tree { v: number | null; kids: (Tree | null)[]; up: Tree | undefined } const t: Tree = { v: null, kids: [null], up: undefined }; const r: Tree = { v: 1, kids: [t, null], up: t }; console.log(r); console.log(JSON.stringify(r)); console.log(t.up, t.kids[0], t.kids[5]);`,

  'null and undefined in arrays, maps, sets and tuples': `
const n: (string | null)[][] = [['a', null], [null]]; console.log(n, n[1], n[0][1], n[7]); const m = new Map<string | null, (number | undefined)[]>([[null, [undefined, 1]]]); console.log(m); const s = new Set<number | null>([1, null]); console.log(s); const tp: [string | null, number | undefined] = [null, undefined]; console.log(tp); const mm: Map<string, { a: string | null }> = new Map(); mm.set('k', { a: null }); console.log(mm, mm.get('k')); for (const [k, v] of m) console.log(k, v); for (const e of n[0]) console.log(e); n[0].forEach((e, i) => console.log(i, e)); console.log(n[0].map(e => e), n[0].filter(e => e === null), [...n[0]], n[0].indexOf(null)); const fd = [1, 2].find(x => x > 5); console.log(fd, [fd]); let x: number[] | null = null as number[] | null; console.log(x, \`\${x}\`, [x]); class G<T> { constructor(public v: T) {} } const gg: G<string | null> = new G<string | null>(null); console.log(gg, gg.v); const none = (): string | null => null; async function p(): Promise<string | null> { return none(); } p().then(v => console.log(v, [v]));`,

  'null and undefined in the fields of classes': `
class N { next: N | null = null; prev: N | undefined; tag?: string; m = new Map<string, number | null>([['z', null]]); list: (N | null)[] = [null]; constructor(public p: string | undefined, public q: number | null) {} } const k = new N(undefined, null); k.next = new N('p', 2); console.log(k); console.log(k.next.next, k.prev, k.tag, k.p, k.q, \`\${k.prev} \${k.next.next} \${k.p}\`, JSON.stringify(k)); const u: (N | number | null)[] = [null, 3]; console.log(u, u[0]); interface I { a: number | null } class Im implements I { a: number | null = null; b: string | undefined = undefined; } const i: I = new Im(); console.log(i, [i]); const g = (v: string | null | undefined): void => console.log(v ?? 'none', v === undefined || v === null); g(null); g(undefined); console.log(null, undefined, { a: null });`,

  'objects that say undefined, given where null may be too': `
type U = { y: number | undefined }; type N = { y: number | null }; type B = { y: number | null | undefined };
const u: U = { y: undefined }; const n: N = { y: null }; const b: B = u; const c: B = n; console.log(b.y === undefined, c.y === null);
const f = (p: B): boolean => p.y === null; console.log(f(n), f(u) || true); function g(): B { return u; } console.log(g().y === undefined);`,

  'lists of objects that say undefined, given where null may be too': `
type U = { y: number | undefined }; type B = { y: number | null | undefined }; const us: U[] = [{ y: 1 }]; const bs: B[] = us; console.log(bs.length); const h = (q: B[]): number => q.length; console.log(h(us)); let v: B | null = null; const u: U = { y: 7 }; v = u; console.log(v.y); class K { b: B = { y: 1 }; } const k = new K(); k.b = u; console.log(k.b.y);`,

  'null and undefined in an object written as JSON': `
type U = { y: number | undefined; tags: (string | null)[] }; const u: U = { y: undefined, tags: [null] }; console.log(u, JSON.stringify(u), [u]); const f = (p: { y: number | undefined; tags: (string | null)[] }): void => console.log(p); f(u); f({ y: 1, tags: ['a', null] });`,

  'null and undefined returned by async functions': `
class P { n = 1; } async function p(b: boolean): Promise<P | null> { if (b) return new P(); return null; } p(false).then(v => console.log(v)); p(true).then(v => console.log(v ? v.n : 0));`,

  'null and undefined returned by async functions (2)': `
async function p(): Promise<number | undefined> { return undefined; } p().then(v => console.log(v)); const q = async (): Promise<number[] | null> => null; q().then(v => console.log(v)); const r = async (): Promise<string | number | null> => { return null; }; r().then(v => console.log(v));`,

  'null and undefined returned by async functions (3)': `
const tick = (): Promise<void> => new Promise(r => setTimeout(r, 1)); async function a(n: number): Promise<number | undefined> { if (n > 0) return n; } async function b(n: number): Promise<string | undefined> { await tick(); if (n > 0) return 's' + n; return; } class K { v: number | null = null; async get(k: boolean): Promise<number | null> { await tick(); if (!k) return null; return this.v ?? 3; } async none(): Promise<void> { return; } }
async function main(): Promise<void> { console.log(await a(1), await a(0), await b(2), await b(0)); const k = new K(); console.log(await k.get(true), await k.get(false)); await k.none(); try { const x = await (async (): Promise<string | null> => { try { return null; } finally { console.log('f'); } })(); console.log(x === null); } catch { console.log('no'); } const all = await Promise.all([a(0), a(5)]); console.log(all); function s(n: number): number | undefined { if (n > 0) return n; } console.log(s(1), s(0)); } main();`,

  'functions that end without a return': `
class P { n = 1; } function s(n: number): number | undefined { if (n > 0) return n; } function p(b: boolean): P | undefined { if (b) return new P(); } class K { m(n: number): string | undefined { if (n) return 'x'; } } const a = (n: number): number | undefined => { if (n) return n; }; console.log(s(1), s(0), p(false) === undefined, new K().m(0), a(0));`,

  'functions that end without a return (2)': `
class P { n = 1; } function bare(n: number): number | undefined { if (n > 5) return; return n; } const inf = (n: number) => { if (n > 1) return 'big'; }; function inf2(n: number) { if (n > 1) return n; } type Sh = 'a' | 'b'; function ex(s: Sh): number { switch (s) { case 'a': return 1; case 'b': return 2; } } function w(xs: number[]): P | undefined { for (const x of xs) { if (x > 2) return new P(); } } function u(n: number): string | number | undefined { if (n === 1) return 's'; if (n === 2) return 2; } const found = [1, 2, 3].map(n => { if (n > 2) return n; }); function th(n: number): number | undefined { try { if (n) return n; } catch { return 0; } }
console.log(bare(9), bare(1), inf(0), inf(2), inf2(0), inf2(3), ex('b'), w([1]), w([3])?.n, u(0), u(1), u(2), found, th(0), th(4));`,

  'functions that end without a return (3)': `
type S = { a: number } | undefined; function st(n: number): S { if (n) return { a: n }; } function arr(n: number): number[] | undefined { if (n) return [n]; } function nul(n: number): string | null | undefined { if (n) return null; } function v(n: number): void { if (n) return; console.log('v'); } const cb = (f: (n: number) => number | undefined): void => console.log(f(0), f(1)); cb(n => { if (n) return n; }); cb(function (n) { if (n) return n; }); console.log(st(0), st(1)?.a, arr(0), arr(2), nul(0) === undefined); v(1); v(0); class G<T> { items: T[] = []; first(): T | undefined { for (const i of this.items) return i; } get last(): T | undefined { if (this.items.length > 0) return this.items[this.items.length - 1]; } } const g = new G<string>(); console.log(g.first(), g.last); g.items.push('q'); console.log(g.first(), g.last);`,

  'functions that end without a return (4)': `
const f = (n: number) => { if (n > 1) return; return n; }; console.log(f(2), f(1)); const g = [1, 2].map(n => { if (n > 1) return; return 'x'; }); console.log(g); [1].forEach(n => { if (n) return; console.log(n); });`,

  'functions declared inside async ones': `
const tick = (n: number): Promise<number> => new Promise(r => setTimeout(() => r(n), 1));
async function main(): Promise<void> { const names = ['a', 'b']; function label(i: number): string { for (const n of names) if (n === names[i]) return n; return '?'; } function fact(n: number): number { return n < 2 ? 1 : n * fact(n - 1); } async function twice(n: number): Promise<number> { return (await tick(n)) * 2; } function log(s: string): void { if (!s) return; console.log(s); } console.log(label(1), label(5), fact(5), await twice(4)); log('x'); log(''); const g = (n: number): number | null => { if (n) return n; return null; }; console.log(g(1), g(0)); } main();
function sync(): number { async function later(): Promise<void> { await tick(1); console.log('later'); } later(); return 1; } console.log(sync());`,

  'async functions that outlive the one they are in': `
const tick = (n: number): Promise<number> => new Promise(r => setTimeout(() => r(n), 1));
function outer(k: string): void { let count = 0; const parts = [k]; async function inner(n: number): Promise<string | null> { count++; const got = await tick(n); parts.push(String(got)); if (n > 2) return null; return parts.join('+') + k + count; } inner(1).then(v => console.log(v)); inner(3).then(v => console.log(v)); } outer('zz');
function rec(): void { const base = 'b'; async function down(n: number): Promise<string> { if (n === 0) return base; await tick(n); return (await down(n - 1)) + n; } down(3).then(v => console.log(v)); } rec();`,

  'function* expressions, and functions that give a generator they have': `
const g = function* (n: number): Generator<number> { for (let i = 0; i < n; i++) yield i; }; console.log([...g(3)]);`,

  'function* expressions, and functions that give a generator they have (2)': `
function* a(): Generator<number> { yield 1; yield 2; } function b(): Generator<number> { return a(); } for (const x of b()) console.log(x); class K { *it(): Generator<string> { yield 'k'; } same(): Generator<string> { return this.it(); } } for (const s of new K().same()) console.log(s);`,

  'a function* inside another function': `
function outer(xs: number[]): Generator<number> { let seen = 0; const label = 'L'; function* inner(from: number): Generator<number> { for (const x of xs) { if (x < from) continue; seen++; yield x * 10; } console.log(label, seen); } return inner(2); } for (const v of outer([1, 2, 3])) console.log(v);
function main(): void { let n = 0; function* count(to: number): Generator<number> { while (n < to) yield n++; } console.log([...count(3)], n, [...count(5)]); const pairs = function* (): Generator<[string, number]> { yield ['a', 1]; yield ['b', 2]; }; for (const [k, v] of pairs()) console.log(k, v); function* both(): Generator<number> { yield* count(7); yield 100; return; } console.log(Array.from(both())); } main();`,

  'a function* inside another function (2)': `
class Tree { constructor(public v: number, public kids: Tree[] = []) {} walk(): Generator<number> { const self = this; function* go(t: Tree): Generator<number> { yield t.v; for (const k of t.kids) yield* go(k); } return go(self); } *names(): Generator<string> { yield 'n' + this.v; } same(): Generator<string> { return this.names(); } } console.log([...new Tree(1, [new Tree(2, [new Tree(3)]), new Tree(4)]).walk()], [...new Tree(5).same()]);
async function main(): Promise<void> { function* g(): Generator<string> { yield 'in async'; } for (const s of g()) console.log(s); const base = 5; async function* ag(n: number): AsyncGenerator<number> { for (let i = 0; i < n; i++) { await Promise.resolve(); yield base + i; } } for await (const x of ag(2)) console.log(x); } main();`,

  'a nested function that reads a field a constructor declares': `
class T { constructor(public v: number, public kids: T[] = []) {} } function run(): void { const by = 2; function sum(t: T): number { let n = t.v * by; for (const k of t.kids) n += sum(k); return n; } const twice = (t: T): number => t.v * 2 + by; const keep: Array<() => number> = []; const one = new T(5); keep.push(() => one.v + by); console.log(sum(new T(1, [new T(2)])), twice(one), keep[0]()); } run();`,

  'arrays of nothing but null and undefined': `
const xs = [null, undefined];
console.log(xs.length);
console.log([null, undefined]);
console.log([null], [undefined], [null, null]);
const ys: null[] = [null, null];
console.log(ys, ys.length);
const zs: undefined[] = [undefined];
zs.push(undefined);
console.log(zs);
const ws: (null | undefined)[] = [];
ws.push(null); ws.push(undefined);
console.log(ws.length);
for (const w of ws) console.log(w === null ? 'nothing' : w === undefined ? 'nothing' : 'something');
xs.forEach((x, i) => console.log(i, x === null || x === undefined));
console.log(xs.map(x => x ? 1 : 2));
console.log(xs.filter(x => x).length);
console.log(ys[0], ys.includes(null), ys.indexOf(null));
console.log(ys.map(y => y === null));`,

  'null and undefined among the elements printed': `
function f(n: number): string | null { return n > 1 ? 'f' : null; }
function g(n: number): string | undefined { return n > 1 ? 'g' : undefined; }
console.log([f(1), g(1)]);
console.log([f(2), g(2), f(1), g(1)]);
console.log([null, 1, undefined]);
console.log(['a', undefined, null]);
console.log([{ a: 1 }, null, undefined]);
console.log([[1], null, undefined]);
console.log([true, null, undefined, false]);
console.log([null, undefined, null, undefined, null, undefined]);
console.log([null, undefined].length, [null, undefined].map(x => 1));`,

  'arrays of nothing but null and undefined (2)': `
class P { list = [null, undefined]; only: null[] = [null]; }
const p = new P();
console.log(p.list.length, p.only);
const o = { a: [null], b: [undefined] };
console.log(o);
function take(xs: (null | undefined)[]): number { return xs.length; }
console.log(take([null, undefined]), take([]));
function give(): null[] { return [null, null]; }
console.log(give());
const nested = [[null], [null, null]];
console.log(nested);
const m = new Map<string, null[]>([['k', [null]]]);
console.log(m);
console.log(JSON.stringify([null, undefined]), JSON.stringify(give()));
const mixed: Array<null | undefined> = [null, undefined];
console.log(mixed.length);
async function u(): Promise<undefined> { return undefined; }
async function main() { const r = await Promise.all([u(), u()]); console.log(r[0], r[1]); }
main();
const [first, second] = [null, undefined];
console.log(first, second);
console.log([...give(), null].length);`,

  'arrays of nothing but null and undefined (3)': `
const a = new Array<null>(); a.push(null); console.log(a);
const xs = [null, undefined];
const [p, q] = xs; console.log(p === null || p === undefined, q === null || q === undefined);
for (const x of xs) { const y = x; console.log(y === null || y === undefined); }
console.log(xs.concat([null]).length, xs.slice(1).length, xs.some(x => x === null), xs.every(x => !x));
let z: null[] | undefined; z = [null]; console.log(z);
const big = [null, null, null, null, null, null, null, null]; console.log(big.length);
function h(...rest: null[]): number { return rest.length; } console.log(h(null, null));
console.log([undefined, undefined], [null, null].length);
console.log([null].reduce((n, x) => n + (x === null ? 1 : 0), 0));`,

  'types of several kinds, written in any order': `
class H { v: Record<string, number | string>; constructor(v: Record<string, number | string>) { this.v = v; } } console.log(new H({ s: 'x' }).v); const a: (boolean | string | number)[] = ['q', 1, true]; function f(xs: (number | boolean | string)[]): number { xs.push(2); return xs.length; } console.log(f(a), a); class P { n = 1; } class Q { z = 'z'; } const m = new Map<string, Q | P>(); m.set('p', new P()); function g(x: Map<string, P | Q>): string { const v = x.get('p'); return v instanceof P ? 'P' : 'Q'; } console.log(g(m)); const u: (null | string[] | number)[] = [1, ['s'], null]; function h(x: (number | null | string[])[]): string { return JSON.stringify(x); } console.log(h(u)); let w: string | number | undefined; console.log(w); w = 5; console.log(w);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Everyday code', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  for (const mode of ['gc', 'ownership'] as Mode[]) {
    it.each(Object.entries(CASES))(`%s, as in Node (${mode})`, (_, code) => {
      const source = `${code}\nexport {};\n`;
      const js = ts.transpileModule(source, { compilerOptions: options }).outputText;
      const node = execFileSync('node', ['--input-type=module', '-e', js]).toString().trim().split('\n');
      expect(cpp.run(source, mode)).toEqual(node);
    }, 60000);
  }
});
