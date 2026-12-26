/**
 * A plain object that is changed somewhere is one object under all its names, as in JavaScript
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'in lists': `
const ps = [{ n: 1 }, { n: 2 }]; for (const p of ps) p.n *= 2; ps.forEach(p => { p.n += 1; }); console.log(ps);
const a = ps[0]; a.n = 100; console.log(ps[0].n); ps[1].n = 5; ps[1].n++; ps[1].n -= 2; console.log(ps, a === ps[0], a === ps[1], ps.indexOf(a), ps.includes({ n: 100 }));
const found = ps.find(p => p.n > 50); if (found) found.n = 1; console.log(ps[0], ps.filter(p => p.n < 3).map(p => p.n)); const copy = [...ps]; copy[0].n = 9; console.log(ps[0].n, copy.length);
const { n } = ps[0]; ps[0].n = 0; console.log(n, JSON.stringify(ps)); ps.sort((x, y) => y.n - x.n); console.log(ps, ps.pop()?.n, ps.shift()?.n, ps.pop()?.n);`,
  'given, returned, kept in maps and set to null': `
interface User { name: string; age: number; tags: string[]; boss?: { name: string }; note?: string }
function birthday(u: User): void { u.age++; } function rename(u: User, to: string): User { u.name = to; return u; }
const ann: User = { name: 'Ann', age: 1, tags: [] }; birthday(ann); birthday(ann); const same = rename(ann, 'Anna'); same.tags.push('x'); same.note = 'hi'; console.log(ann, same === ann, ann.boss?.name, ann.boss?.name ?? 'nobody');
ann.boss = { name: 'Bob' }; ann.boss.name = 'Rob'; console.log(ann.boss.name, ann.note); ann.boss = undefined; ann.note = undefined; console.log(ann.note, ann.boss, JSON.stringify(ann));
const byName = new Map<string, User>([['a', ann]]); byName.get('a')!.age = 50; const u = byName.get('a'); if (u) u.age += 1; console.log(ann.age, byName.get('z')?.age); for (const v of byName.values()) v.age = 7; console.log(ann.age);
const clone = { ...ann, age: 3 }; clone.age++; console.log(ann.age, clone.age, clone === ann); let cur: User | null = null; console.log(cur === null); cur = ann; cur.age = 8; console.log(ann.age); cur = null; console.log(cur);
const team = { lead: ann, all: [ann, clone] }; team.lead.age = 99; console.log(team.all[0].age, team.all.map(x => x.age));`,
  'in the fields of a class, grids and records': `
class Store { items: { id: number; done: boolean }[] = []; last: { id: number; done: boolean } | null = null; count = { made: 0, closed: 0 };
  add(id: number): { id: number; done: boolean } { const item = { id, done: false }; this.items.push(item); this.last = item; this.count.made++; return item; }
  close(id: number): boolean { const item = this.items.find(i => i.id === id); if (!item) return false; item.done = true; this.count.closed += 1; return true; }
  open(): number { return this.items.filter(i => !i.done).length; } }
const s = new Store(); const one = s.add(1); s.add(2); console.log(s.close(1), s.close(5), one.done, s.open(), s.last, s.count); one.done = false; console.log(s.items[0].done, s); if (s.last) s.last.id = 20; console.log(s.items[1].id);
const grid = [[{ v: 0 }, { v: 1 }], [{ v: 2 }]]; grid[0][1].v = 10; for (const row of grid) for (const cell of row) cell.v += 1; console.log(grid, grid.flat().reduce((t, c) => t + c.v, 0));
const state = { pos: { x: 0, y: 0 }, trail: [] as { x: number; y: number }[] }; for (let i = 0; i < 3; i++) { state.pos.x += i; state.trail.push({ ...state.pos }); } state.pos = { x: -1, y: -1 }; console.log(state);
const counters: Record<string, { hits: number }> = {}; for (const w of ['a', 'b', 'a']) { if (!counters[w]) counters[w] = { hits: 0 }; counters[w].hits++; } console.log(counters, counters['a'].hits);`,
  'in unions, and holding a T': `
type Shape = { kind: 'circle'; r: number } | { kind: 'square'; side: number };
function grow(s: Shape): void { if (s.kind === 'circle') s.r *= 2; else s.side += 1; } function area(s: Shape): number { switch (s.kind) { case 'circle': return s.r * s.r * 3; case 'square': return s.side ** 2; } }
const shapes: Shape[] = [{ kind: 'circle', r: 1 }, { kind: 'square', side: 2 }]; shapes.forEach(grow); const [first] = shapes; grow(first); console.log(shapes, shapes.map(area), first === shapes[0]);
type Msg = { ok: true; value: number } | { ok: false; error: string }; const m: Msg = { ok: true, value: 1 }; const box: { m: Msg } = { m }; if (box.m.ok) box.m.value = 2; console.log(m, 'value' in m);
interface Tagged<T> { x: T; n: number } function tag<T>(x: T): Tagged<T> { return { x, n: 0 }; } function bump<T>(t: Tagged<T>): Tagged<T> { t.n++; return t; }
const t = tag('q'); bump(bump(t)); t.x += '!'; console.log(t, bump(t) === t); const plain: Tagged<number> = { x: 1, n: 5 }; bump(plain).x = 7; console.log(plain);
function reset<T extends { n: number }>(o: T): T { o.n = 0; return o; } console.log(reset(t), reset(plain).x, t.n); const both = reset({ n: 4, other: 'o' }); both.other = 'p'; console.log(both);
class Q<K> { list: { k: K; left: number }[] = []; add(k: K): void { this.list.push({ k, left: 2 }); } use(k: K): number { const e = this.list.find(x => x.k === k); if (!e) return -1; return --e.left; } }
const q = new Q<string>(); q.add('a'); console.log(q.use('a'), q.use('a'), q.use('b'), q.list);`,
  'in closures, promises, generators, sets and unknown': `
const o = { n: 0, log: [] as string[] }; const inc = () => { o.n++; o.log.push('i' + o.n); }; inc(); inc(); console.log(o);
function counter() { const c = { n: 0 }; return { up: () => ++c.n, peek: () => c }; } const c = counter(); c.up(); c.up(); const p = c.peek(); p.n = 10; console.log(c.up(), p);
async function later(x: { n: number }): Promise<{ n: number }> { await Promise.resolve(); x.n += 1; return x; } const x = { n: 1 }; const y = await later(x); y.n *= 10; console.log(x, y === x); const all = await Promise.all([later(x), later({ n: 0 })]); all[0].n = -1; console.log(x.n, all);
function* walk(xs: { n: number }[]): Generator<{ n: number }> { for (const e of xs) yield e; } const xs = [{ n: 1 }, { n: 2 }]; for (const e of walk(xs)) e.n = 0; console.log(xs);
const seen = new Set<{ n: number }>(); seen.add(x); seen.add(x); seen.add({ n: -1 }); console.log(seen.size, seen.has(x), seen.has({ n: -1 })); const names = new Map<{ n: number }, string>([[x, 'x']]); console.log(names.get(x), names.get({ n: -1 }));
const u: unknown = x; const back = u as { n: number }; back.n = 77; console.log(x.n, u, typeof u); const obj: object = x; console.log(obj === x); let e1 = { n: 1 }, e2 = e1; e2 = { n: 2 }; e2.n = 3; console.log(e1, e2); [e1, e2] = [e2, e1]; e1.n = 4; console.log(e1, e2);
const pair: [{ n: number }, string] = [x, 'q']; pair[0].n = 5; console.log(x.n); const key: 'a' | 'b' = 'a' as 'a' | 'b'; const r = { a: 1, b: 2 }; const r2 = r; r[key] = 9; console.log(r2); ({ a: r.b } = { a: 40 }); console.log(r2.b);
try { throw new Error('q'); } catch { x.n = 6; } finally { x.n++; } console.log(x.n); const opt = (v?: { n: number }) => { if (v) v.n = 0; return v?.n; }; console.log(opt(x), opt(), x);`,
  'inside others, and as defaults': `
interface Link { name: string; parent: Link | null; size: { w: number; h: number } } const root: Link = { name: 'r', parent: null, size: { w: 1, h: 1 } }; const kid: Link = { name: 'k', parent: root, size: root.size }; kid.size.w = 5; if (kid.parent) kid.parent.name = 'R'; console.log(root, kid.parent?.size === kid.size);
class P { constructor(public at: { x: number; y: number }) {} move(dx: number): this { this.at.x += dx; return this; } } const spot = { x: 0, y: 0 }; const p1 = new P(spot), p2 = new P(spot); p1.move(2); p2.move(3); console.log(spot, p1.at === p2.at, p1);
function defaults(o: { n?: number; s: string } = { s: 'd' }): string { o.n ??= 3; return o.s + o.n; } console.log(defaults(), defaults({ s: 'x', n: 1 })); const cfg: { n?: number; s: string } = { s: 'c' }; defaults(cfg); console.log(cfg.s, cfg.n);
const swap = (v: { a: number; b: number }) => { const t = v.a; v.a = v.b; v.b = t; }; const ab = { a: 1, b: 2 }; swap(ab); console.log(ab); [ab.a, ab.b] = [ab.b, ab.a]; console.log(ab); const never = { deep: { list: [{ q: 1 }] } }; never.deep.list[0].q = 2; never.deep.list.push({ q: 3 }); console.log(never, never.deep.list[1].q);
const cache = new Map<number, { value: string; hits: number }>(); function get(k: number): { value: string; hits: number } { let e = cache.get(k); if (!e) { e = { value: 'v' + k, hits: 0 }; cache.set(k, e); } e.hits++; return e; } get(1); get(1); console.log(get(1), cache.size, cache);
const items = [{ n: 3 }, { n: 1 }]; const best = items.reduce((m, i) => i.n > m.n ? i : m); best.n = 0; console.log(items, items.some(i => i === best), Math.max(...items.map(i => i.n))); const byN = items.slice().sort((a, b) => a.n - b.n); byN[0].n = 8; console.log(items); const fresh = Array.from({ length: 2 }, (_, i) => ({ n: i })); fresh[1].n = 5; console.log(fresh);`,
  'as text': `
class A { n = 1; } const xs = [new A()]; const f = xs.find(a => a.n === 1); if (f) f.n = 5; console.log(xs[0].n); const o = { n: 1 }; o.n++; console.log(String(o), 'v: ' + o, \`\${o}\`, [o].join(), o ? 'y' : 'n', !o);`,
  'taken apart, optional and compared': `
interface Opts { deep?: { level: number }; tags: string[] } function norm(o: Opts): Opts { const d = o.deep ?? { level: 1 }; d.level++; return { ...o, deep: d }; }
const given: Opts = { deep: { level: 5 }, tags: [] }; const out = norm(given); console.log(given.deep?.level, out.deep === given.deep, norm({ tags: ['a'] }).deep);
const { deep, ...rest } = out; if (deep) deep.level = 0; console.log(given.deep!.level, rest); const vs = [{ v: 1 }, { v: 2 }, { v: 3 }], h = vs[0], more = vs.slice(1); h.v = 5; more[0].v = 6; console.log(h, more);
const table: { [k: string]: { v: number }[] } = { a: [{ v: 1 }] }; table['a'][0].v = 2; (table['b'] ??= []).push({ v: 3 }); console.log(table, Object.values(table).flat().map(x => x.v), Object.entries(table).map(([k, l]) => k + l.length));
const mixed: ({ v: number } | string | null)[] = [{ v: 1 }, 's', null]; for (const m of mixed) if (m !== null && typeof m !== 'string') m.v = 8; console.log(mixed); const un: { v: number } | number = { v: 1 } as { v: number } | number; if (typeof un === 'object') { un.v++; console.log(un.v, un); }
const it = { v: 1 }; const fns = [() => it.v++, () => (it.v *= 5)]; fns.forEach(f => f()); console.log(it); const arr2 = [it, it]; arr2[0].v = 1; console.log(arr2[1].v, arr2[0] === arr2[1], new Set(arr2).size, arr2.lastIndexOf(it));
let e: { v: number } | undefined; console.log(e?.v, e === undefined); e = it; e.v = 3; console.log(it.v, e?.v, e && e.v, e || 'none'); const wm = new Map([[it, 1]]); wm.set(it, 2); console.log(wm.size); const ts: [string, { v: number }][] = [['q', it]]; for (const [k, o] of ts) { o.v++; console.log(k, it.v); }
function maybe(b: boolean): { v: number } | null { return b ? it : null; } const mb = maybe(true); if (mb) mb.v = 0; console.log(it.v, maybe(false)?.v, maybe(true)?.v ?? 9); const deepCopy = [it].map(x => ({ ...x })); deepCopy[0].v = 44; console.log(it.v); console.log([{ v: 2 }, { v: 1 }].sort((a, b) => a.v - b.v)[0]);`,
  'in classes that extend others, statics and timers': `
class Acc { totals = new Map<string, { sum: number; by: { [k: string]: number } }>(); add(k: string, p: string, n: number): void { const t = this.totals.get(k) ?? { sum: 0, by: {} }; t.sum += n; t.by[p] = (t.by[p] ?? 0) + n; this.totals.set(k, t); } }
const acc = new Acc(); acc.add('a', 'x', 1); acc.add('a', 'x', 2); acc.add('b', 'y', 3); console.log(acc.totals);
abstract class Base { protected s = { hits: 0 }; hit(): void { this.s.hits++; } abstract show(): string; } class D extends Base { show(): string { return 'h' + this.s.hits; } } const d = new D(); d.hit(); d.hit(); console.log(d.show(), d);
class Conf { private static def = { port: 1, host: 'h' }; static get(): { port: number; host: string } { return Conf.def; } constructor(readonly c = Conf.get()) {} } new Conf().c.port = 2; console.log(Conf.get(), new Conf().c.port);
const queue: { t: number; run: () => void }[] = []; let log = ''; queue.push({ t: 2, run: () => { log += 'b'; } }, { t: 1, run: () => { log += 'a'; } }); queue[0].t = 0; queue.sort((a, b) => a.t - b.t).forEach(q => q.run()); console.log(log);
async function fill(o: { v?: string }): Promise<void> { await null; o.v = 'set'; } const o: { v?: string } = {}; const p = fill(o); console.log(o.v); await p; console.log(o.v, o); setTimeout(() => { o.v = 'late'; }, 0); await new Promise<void>(r => setTimeout(r, 5)); console.log(o);
interface Node3 { id: number; next?: Node3 } const n1: Node3 = { id: 1 }; n1.next = { id: 2 }; n1.next.id = 3; console.log(n1, { wrap: n1 }.wrap === n1); interface Sh { area(): number } class Sq implements Sh { constructor(public q: { s: number }) {} area(): number { return this.q.s ** 2; } } const qq = { s: 2 }; const sq = new Sq(qq); qq.s = 3; console.log(sq.area());
const recs: Record<'a' | 'b', { n: number }> = { a: { n: 1 }, b: { n: 2 } }; for (const k of ['a', 'b'] as const) recs[k].n *= 2; console.log(recs); const e = Object.entries({ x: { n: 1 } }); e[0][1].n = 6; console.log(e); console.log(JSON.stringify({ n: undefined as number | undefined, m: { n: 3 } }));`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Plain objects that are changed', () => {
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
