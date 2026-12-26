/**
 * It holds anything, which the checks around it (typeof, instanceof, Array.isArray, in) then make known
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'variables and what typeof makes of them': `
let kept: unknown; class M { a = 1; } kept = new M(); console.log(kept instanceof M); kept = 'text'; console.log(typeof kept, kept); if (typeof kept === 'string') console.log(kept.length); kept = 5; console.log(kept);
const u: unknown = 7; console.log(typeof u, u); let cause: unknown = undefined; try { throw new Error('e'); } catch (e) { cause = e; } if (cause instanceof Error) console.log(cause.message);
function g(x: unknown): string { if (typeof x === 'number') return 'n' + (x + 1); if (x instanceof M) return 'M' + x.a; if (Array.isArray(x)) return 'arr' + x.length; if (x === null) return 'null'; return typeof x; } console.log(g(1), g(new M()), g('s'), g([1, 2]), g(null), g(true), g(undefined));`,
  'fields, maps and records': `
class H { data: unknown = null; set(v: unknown): void { this.data = v; } } const h = new H(); h.set(3); console.log(h.data); const m = new Map<string, unknown>(); m.set('a', 1); m.set('b', 'x'); console.log(m.get('a'), m.size); const r: Record<string, unknown> = { a: 1, b: 'two' }; console.log(r['a'], r);`,
  'null and undefined': `
function kind(x: unknown): string { if (x === null) return 'null'; if (x === undefined) return 'undef'; if (typeof x === 'boolean') return x ? 'yes' : 'no'; if (typeof x === 'bigint') return 'big ' + x; if (typeof x === 'object') return 'obj'; switch (typeof x) { case 'number': return 'num ' + x.toFixed(1); case 'string': return 'str ' + x.toUpperCase(); default: return 'other'; } }
console.log(kind(null), kind(undefined), kind(true), kind(false), kind(12n), kind([1]), kind({ a: 1 }), kind(1.26), kind('abc'), kind(() => 1));
let v: unknown; console.log(v, typeof v, v === undefined, v === null); v = null; console.log(v, typeof v, v === null, v === undefined); v = undefined; console.log(String(v), \`\${v}\`); v = 'x'; console.log(v === 'x', v !== 'y', 'x' === v, v === 1);`,
  'classes, casts and identity': `
class A { constructor(public n: number) {} hi(): string { return 'A' + this.n; } } class B extends A { extra = 'b'; hi(): string { return 'B' + super.hi(); } }
function d(x: unknown): string { if (x instanceof B) return x.extra + x.hi(); if (x instanceof A) return x.hi(); if (x instanceof Error) return 'E:' + x.message; if (x instanceof Map) return 'map'; if (x instanceof Date) return 'date'; return 'none'; }
console.log(d(new A(1)), d(new B(2)), d(new Error('bad')), d(new TypeError('t')), d(new Map([[1, 2]])), d(5), d(null), d(new Date(0)));
const held: unknown = new B(3); if (held instanceof A) console.log(held.n, held.hi()); const back = held as A; console.log(back.hi()); const n = (5 as unknown) as number; console.log(n + 1); const s: unknown = 'text'; const t = s as string; console.log(t.length);
let same: unknown = held; console.log(same === held, same === back); same = 1; console.log(same === held);`,
  'records and lists of it': `
type Json = Record<string, unknown>; const o: Json = { a: 1, b: 'two', c: [1, 2], d: { e: true }, n: null }; for (const [k, v] of Object.entries(o)) console.log(k, typeof v, v);
console.log(JSON.stringify(o), Object.keys(o).length, o['zz'], o['a'] === 1); o['f'] = 2.5; console.log(o); const list: unknown[] = [1, 'a', null, undefined, [2], { x: 1 }]; list.push(true); console.log(list, list.length, list.indexOf('a'), list.includes(1)); console.log(list.filter((x) => typeof x === 'number').length, list.map((x) => typeof x));
const strings = list.filter((x): x is string => typeof x === 'string'); console.log(strings[0].length, strings); const set = new Set<unknown>([1, 'a', 1]); console.log(set.size, set.has('a')); const m = new Map<unknown, string>(); m.set(1, 'one'); m.set('1', 'str'); console.log(m.get(1), m.get('1'), m.size);`,
  'handlers that take it': `
class Emitter { private hs = new Map<string, Array<(data: unknown) => void>>(); on(n: string, h: (data: unknown) => void): void { const l = this.hs.get(n) ?? []; l.push(h); this.hs.set(n, l); } emit(n: string, data: unknown): void { for (const h of this.hs.get(n) ?? []) h(data); } }
const e = new Emitter(); e.on('a', (x) => { console.log('a', x); }); e.on('a', (x) => { if (typeof x === 'number') console.log(x * 2); }); e.on('a', () => { console.log('no args'); }); e.emit('a', 4); e.emit('a', { deep: [1] }); e.emit('none', null);`,
  'results, guards and assertions': `
interface Res { ok: boolean; body: unknown } function parse(r: Res): number { if (typeof r.body === 'number') return r.body + 1; if (Array.isArray(r.body)) return r.body.length; return -1; } console.log(parse({ ok: true, body: 4 }), parse({ ok: true, body: [1, 2, 3] }), parse({ ok: false, body: 'x' }));
async function get(): Promise<unknown> { return 'later'; } const got = await get(); console.log(typeof got, got); function pick(flag: boolean): unknown { return flag ? 1 : 'one'; } console.log(pick(true), pick(false)); const u = pick(true); console.log(typeof u === 'number' ? u + 1 : 0, u ?? 'none'); function isNum(x: unknown): x is number { return typeof x === 'number'; } const w: unknown = 9; if (isNum(w)) console.log(w / 2); function assertStr(x: unknown): asserts x is string { if (typeof x !== 'string') throw new Error('not a string'); } const q: unknown = 'qq'; assertStr(q); console.log(q.length); try { assertStr(1); } catch (err) { console.log((err as Error).message); }`,
  'closures, truthiness and errors': `
let last: unknown; function remember(x: unknown): void { last = x; } remember(3); console.log(last); const c = (): unknown => last; console.log(c()); let count: unknown = 0; const inc = (): void => { if (typeof count === 'number') count = count + 1; }; inc(); inc(); console.log(count); if (last) console.log('truthy'); last = ''; if (!last) console.log('falsy'); console.log(last || 'dflt', !!last); try { JSON.stringify(1); throw new RangeError('r'); } catch (e: unknown) { last = e; if (e instanceof RangeError) console.log('range', e.message); } if (last instanceof Error) console.log(last.name, last.message); console.log(typeof last);
function both(x: unknown): number { if (typeof x === 'string' || typeof x === 'number') { return String(x).length; } if (typeof x !== 'boolean') return -1; return x ? 1 : 0; } console.log(both('abc'), both(12), both(true), both(null)); const tup: [unknown, number] = ['a', 1]; console.log(tup, tup[0]); function opt(x?: unknown): string { return x === undefined ? 'none' : typeof x; } console.log(opt(), opt(1)); function gen<T>(x: T): unknown { return x; } console.log(gen(1), gen('a'));`,
  'properties found with in': `
interface User { name: string; age: number } function isUser(x: unknown): x is User { return typeof x === 'object' && x !== null && 'name' in x && typeof x.name === 'string' && 'age' in x && typeof x.age === 'number'; }
const cands: unknown[] = [{ name: 'Ann', age: 3 }, { name: 'Bob' }, null, 'x', { name: 1, age: 2 }]; for (const c of cands) console.log(isUser(c)); const good: unknown = { name: 'Ann', age: 3 }; if (isUser(good)) console.log(good.name.length, good.age + 1);
function area(s: unknown): number { if (typeof s !== 'object' || s === null) return 0; const r = s as Record<string, unknown>; const w = r['w']; return typeof w === 'number' ? w * 2 : -1; } console.log(area({ w: 4 }), area({ h: 1 }), area(null), area(7));
function msg(e: unknown): string { return e instanceof Error ? e.message : String(e); } console.log(msg(new Error('m')), msg('plain'), msg(4)); try { throw new Error('t'); } catch (e) { console.log(msg(e)); }
class Point { constructor(public x: number) {} } function px(p: unknown): number { if (typeof p === 'object' && p !== null && 'x' in p && typeof p.x === 'number') return p.x; return -1; } console.log(px(new Point(5)), px({ x: 6 }), px([1]), px(undefined));`,
  'errors kept as the class they are of': `
class MyErr extends Error { code: number; constructor(m: string, code: number) { super(m); this.name = 'MyErr'; this.code = code; } }
let last: unknown = null; try { throw new MyErr('boom', 7); } catch (e) { last = e; } if (last instanceof MyErr) console.log(last.code, last.message, last.name); console.log(last instanceof Error, last instanceof TypeError, typeof last); const kept: unknown = new MyErr('held', 8); if (kept instanceof MyErr) { kept.code = 9; console.log(kept.code); } if (kept instanceof Error) console.log(kept.message); const errs: unknown[] = []; for (const n of [1, 2]) { try { throw new MyErr('e' + n, n); } catch (e) { errs.push(e); } } console.log(errs.length, errs.map((e) => e instanceof MyErr ? e.code : 0));
function rethrow(x: unknown): void { try { throw x; } catch (e) { console.log(e instanceof MyErr, (e as Error).message); } } rethrow(new MyErr('again', 1)); rethrow(new Error('other')); async function fails(): Promise<void> { throw new MyErr('async', 3); } await fails().catch((e: unknown) => { console.log(e instanceof MyErr ? e.code : 'no'); }); const rs = await Promise.allSettled([fails()]); for (const r of rs) if (r.status === 'rejected') console.log((r.reason as Error).message);`,
  'generic code, trees and comparisons': `
class Box<T = unknown> { constructor(public v: T) {} } const b: Box = new Box<unknown>('s'); console.log(typeof b.v, b.v); class Cached { private m = new Map<string, unknown>(); get<T>(k: string, make: () => T): T { if (!this.m.has(k)) this.m.set(k, make()); return this.m.get(k) as T; } } const c = new Cached(); console.log(c.get('n', () => 5) + 1, c.get('n', () => 6), c.get('s', () => 'str').length);
type Node2 = { value: unknown; kids: Node2[] }; const tree: Node2 = { value: 1, kids: [{ value: 'a', kids: [] }] }; console.log(tree.kids[0].value, tree.value); function walk(n: Node2): string { return String(n.value) + n.kids.map(walk).join(''); } console.log(walk(tree));
const q: Array<[string, unknown]> = [['a', 1], ['b', [1, 2]]]; for (const [k, v] of q) console.log(k, v); const copy: unknown[] = [...cat(1, 'x')]; function cat(...xs: unknown[]): unknown[] { return xs; } console.log(copy, copy.reverse(), copy.concat([3]), copy.slice(1)); console.log(JSON.stringify({ a: copy, b: tree.value }), copy.join('-'), [3 as unknown, 'b'].map((x) => \`\${x}\`).sort());
const eq = (a: unknown, b: unknown): boolean => a === b; console.log(eq(1, 1), eq('a', 'a'), eq(1, '1'), eq(null, undefined), eq(null, null), eq(copy, copy), eq([1], [1]), eq(NaN, NaN), eq(true, 1)); const either: unknown = Math.abs(1) > 0 ? 'l' : 2; console.log(either); let z: unknown = 1; z = z ?? 'd'; z ??= 3; console.log(z); const nn: string | null = null; const uu: string | undefined = undefined; const show = (x: unknown): string => \`\${x} \${typeof x}\`; console.log(show(nn), show(uu), show(nn ?? 'f')); const mm = new Map<string, number>(); console.log(show(mm.get('k')));`,
  'known lists, maps and functions given for it': `
function count(xs: unknown[]): number { return xs.length; } const ns = [1, 2]; console.log(count(ns), count(['a'])); function all(r: Record<string, unknown>): string[] { return Object.keys(r); } const rec: Record<string, number> = { a: 1 }; console.log(all(rec), all({ x: 1, y: 'b' })); function ro(xs: readonly unknown[]): unknown { return xs[0]; } console.log(ro(ns)); const objs: { data: unknown }[] = [{ data: 1 }, { data: 'x' }]; console.log(objs.map((o) => o.data)); const fs: Array<() => unknown> = [() => 1, () => 'b', () => { }]; console.log(fs.map((f) => f())); function take(m: Map<string, unknown>): number { return m.size; } console.log(take(new Map<string, unknown>([['a', 1]])), take(new Map([['a', 1]])));`,
  'parameters of it': `
function show(x: unknown): void { console.log(x); } show(1); show('a'); show([1]); show({ a: 1 }); show(null);
function fmt(...args: unknown[]): string { return args.map((a) => String(a)).join('-'); } console.log(fmt(1, 'b', true)); const log = (...args: unknown[]): void => { for (const a of args) console.log(a); }; log(1, 'a', [1], { b: 2 }, null);`,
  'and what a rest parameter and a handler hold': `
interface Ev { type: string; data?: unknown } const e: Ev = { type: 'x', data: 5 }; console.log(e.type, e.data); type Handler = (payload: unknown) => void; const hs: Handler[] = [(p) => { console.log('got', p); }]; hs[0](3); hs[0]('s');`,
  'many of them': `
class Big { data: number[] = []; constructor(n: number) { for (let i = 0; i < 100; i++) this.data.push(n); } } const keep: unknown[] = []; let bad = 0; for (let i = 0; i < 20000; i++) { const u: unknown = new Big(i); if (i % 100 === 0) keep.push(u); const s: unknown = 'str' + i; if (typeof s !== 'string' || s !== 'str' + i) bad++; } let i2 = 0; for (const k of keep) { if (!(k instanceof Big) || k.data[50] !== i2 * 100) bad++; i2++; } console.log(bad, keep.length);
let sum = 0; const f = (x: unknown): void => { if (typeof x === 'number') sum += x; }; for (let i = 0; i < 1000000; i++) f(i); console.log(sum);`,
  'given an object literal later': `
let u: unknown; u = { a: 1 }; console.log(u); function f(): unknown { let v: unknown = 1; v = { b: [1] }; return v; } console.log(f()); class K { d: unknown; set(): void { this.d = { c: 2 }; } } const k = new K(); k.set(); console.log(k.d); const l: unknown[] = []; l[0] = { z: 1 }; l.push({ y: 2 }); console.log(l);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Values of the type unknown', () => {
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
