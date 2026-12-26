/**
 * c ? { a: 1 } : { a: 2, b: 3 }: object literals of different fields where one of them is taken
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'where a declared type is wanted': `
interface Page { items: number[]; next?: number; first: number | null }
function f(c: boolean): Page { return c ? { items: [1], next: 2, first: 1 } : { items: [], first: null }; } console.log(f(true), f(false));
const g = (c: boolean): Page => c ? { items: [1], first: 1 } : { items: [], next: 3, first: null }; const v: Page = g(true).first === 1 ? { items: [2], first: 2 } : { items: [], next: 1, first: 0 }; console.log(g(false), v);
function h(n: number): Page | null { return n > 2 ? { items: [n], first: n } : n > 1 ? { items: [], next: n, first: null } : null; } console.log(h(3), h(2), h(1));
const use = (p: Page) => p.next ?? 0; console.log(use(f(false).items.length ? { items: [], first: 1 } : { items: [], next: 7, first: null })); function or(p: Page | null, c: boolean): Page { return c && p ? p : { items: [9], first: 9 }; } console.log(or(f(true), true).next, or(null, true));
async function later(c: boolean): Promise<Page> { await null; return c ? { items: [], first: 5 } : { items: [], next: 6, first: null }; } console.log(await later(true), await later(false)); const map = new Map<string, Page>(); map.set('k', f(true).next ? { items: [], first: 4 } : { items: [], next: 1, first: 1 }); console.log(map); const o: { p: Page } = { p: f(true).next === 2 ? { items: [3], first: 3 } : { items: [], next: 0, first: 0 } }; o.p.first = 8; console.log(o);`,
  'with no declared type': `
function f(c: boolean) { return c ? { a: 1 } : { a: 2, b: 'x' }; } const r = f(false); console.log(r, r.b, f(true).b, f(true));
if (r.b !== undefined) console.log(r.b.length, r); if (r.b) console.log(r.b.toUpperCase(), r.a); if ('b' in r) console.log('has', r.a); const { a, b } = f(true); console.log(a, b, b ?? 'none', JSON.stringify([r, f(true)]));
function many(n: number) { if (n === 0) return { kind: 'zero' }; if (n < 0) return { kind: 'neg', by: -n }; return { kind: 'pos', half: n / 2, by: n }; } for (const n of [0, -2, 6]) { const m = many(n); console.log(m, m.by, m.half ?? '-', m.by === undefined ? 'no' : m.by + 1); }
const xs = [{ a: 1 }, { a: 2, b: 'x' }]; console.log(xs, xs[0].b, xs.map(x => x.b ?? '-'), xs.filter(x => x.b).length); for (const x of xs) x.a++; xs[0].b = 'new'; xs.push({ a: 9 }); console.log(xs);
const deep = [{ p: { x: 1 } }, { p: { x: 2, y: 3 } }]; console.log(deep, deep[1].p.y, deep[0].p.y); const list = [1, 2, 3].map(n => n % 2 ? { n } : { n, even: true }); console.log(list, list.filter(l => l.even).map(l => l.n));
const mixed = r.a > 5 ? { v: 1, w: null } : { v: 'one', w: 2 }; console.log(mixed, typeof mixed.v, mixed.w); let cur = r.a > 1 ? { n: 1, m: 2 } : { n: 3 }; cur = { n: 5 }; cur.m = 7; console.log(cur, cur.m);`,
  'told apart, holding a T, spread and null': `
type R = { ok: true; v: number } | { ok: false; e: string }; const f = (n: number): R => n > 0 ? { ok: true, v: n } : { ok: false, e: 'neg' }; const a = f(1), b = f(-1); console.log(a, b, a.ok ? a.v : a.e, b.ok ? b.v : b.e);
const g = (n: number) => n > 0 ? { t: 'num' as const, n } : { t: 'txt' as const, s: 'neg' }; for (const x of [g(1), g(-1)]) console.log(x.t === 'num' ? x.n + 1 : x.s.length, x); const acts = [{ type: 'add' as const, by: 2 }, { type: 'reset' as const }]; let total = 1; for (const act of acts) { switch (act.type) { case 'add': total += act.by; break; case 'reset': total = -total; break; } } console.log(total);
interface T<X> { v?: X; n: number } function h<X>(x: X, c: boolean): T<X> { return c ? { v: x, n: 1 } : { n: 0 }; } console.log(h('a', true), h(1, false)); function same<X>(x: X): X { return x; } console.log(same(a.ok ? { q: 1 } : { q: 2, z: 'z' }).z);
const s = { cfg: { a: 1 } as { a: number; b?: number } }; s.cfg = s.cfg.a ? { a: 2, b: 3 } : { a: 0 }; s.cfg.b = 5; console.log(s); const list: { a: number; b?: number }[] = [1, 2].map(i => i > 1 ? { a: i, b: i } : { a: i }); console.log(list);
const base = { a: 1, b: 2 }; const w = base.a ? { ...base, c: 3 } : { ...base }; console.log(w.b, w.c, w.a); const maybe = base.b > 2 ? { q: 1 } : undefined; console.log(maybe, maybe?.q); const m2 = base.b > 1 ? { q: 1 } : base.a > 1 ? null : { q: 2, r: 1 }; console.log(m2, m2?.r, m2 === null);
class Cfg { opts = [{ name: 'x' }, { name: 'y', on: true }]; pick(i: number) { const o = this.opts[i]; return o.on ? { label: o.name, on: o.on } : { label: o.name }; } } const cf = new Cfg(); console.log(cf.pick(0), cf.pick(1), cf.opts.some(o => o.on), cf);`,
  'awaited, in lists, yielded and reduced': `
async function load(ok: boolean) { await null; if (!ok) return { error: 'bad' }; return { data: [1, 2] }; } for (const ok of [true, false]) { const r = await load(ok); if (r.error) console.log('E', r.error); else console.log('D', r.data?.length, r.data?.map(n => n * 2)); }
const handlers = [{ on: 'a', run: (n: number) => n + 1 }, { on: 'b', run: (n: number) => n * 2, once: true }]; for (const h of handlers) console.log(h.on, h.run(5), h.once ?? false); const byKey = new Map([['a', { n: 1 }], ['b', { n: 2 }]]); console.log(byKey.get('a') ?? { n: 0 }, (byKey.get('z') ?? { n: 0 }).n);
const cfg = { env: 'dev', srv: 1 > 0 ? { port: 1, tls: { cert: 'c' } } : { port: 2 } }; console.log(cfg, cfg.srv.tls?.cert, cfg.srv.port); const tree = { v: 1, kids: [{ v: 2, kids: [] as number[] }, { v: 3, kids: [4], tag: 't' }] }; console.log(tree, tree.kids[1].tag);
const nums = [3, 1].map(n => { if (n > 2) { return { n, big: true }; } return { n }; }).sort((x, y) => x.n - y.n); console.log(nums); const red = [1, 2].reduce((acc, n) => n > 1 ? { sum: acc.sum + n, last: n } : { sum: acc.sum + n, last: 0 }, { sum: 0, last: 0 }); console.log(red);
function* gen() { yield { a: 1 }; yield { a: 2, b: 'q' }; } for (const y of gen()) console.log(y.a); const pair = [{ x: 1, y: 2 }, { y: 3, x: 4 }]; console.log(pair.map(p => p.x)); const u: unknown = 1 > 0 ? { a: 1 } : { b: 1 }; console.log(u); console.log(1 > 0 ? { a: 1 } : { b: 'z' }); const wide = [{ a: 1 }, { b: 'x' }, { c: true, a: 5 }]; console.log(wide, wide[1].b, wide[2].c);`,
  'told apart by a const field, in a list': `
const g = (n: number) => n > 0 ? { t: 'num' as const, n } : { t: 'txt' as const, s: 'neg' }; for (const x of [g(1), g(-1)]) console.log(x.t === 'num' ? x.n + 1 : x.s.length, x); const acts = [{ type: 'add' as const, by: 2 }, { type: 'reset' as const }]; let total = 1; for (const act of acts) { switch (act.type) { case 'add': total += act.by; break; case 'reset': total = -total; break; } } console.log(total);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Object literals that meet', () => {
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
