/**
 * Everyday code that did not build: `find` on objects, fields named like something of C++'s
 * library, a generic object made in a field, and the length of an array being set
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
