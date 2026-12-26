/**
 * What is read past the end of an array, or at a key that a record has not got, where the
 * default of its type would be taken for a value: a condition, and any place that may hold nothing.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'a pair as a condition': `
{ const ps: [number, number][] = [[1, 2]]; console.log(ps[0] ? 'y' : 'n', ps[5] ? 'y' : 'n', !ps[5], !!ps[0], !!ps[7]); if (ps[1]) console.log('wrong'); let i = 0; while (ps[i]) i++; console.log(i); }
{ const ps: [number, number][] = [[1, 2]]; const p = ps[5]; if (p) console.log('wrong'); else console.log('none'); const q = ps[0]; console.log(q ? q[1] : 0, !p, !q); }`,
  'an object or an array as a condition': `
{ const os: { a: number }[] = [{ a: 1 }]; console.log(os[0] ? 'y' : 'n', os[5] ? 'y' : 'n', !os[5]); const as: number[][] = [[]]; console.log(as[0] ? 'y' : 'n', as[5] ? 'y' : 'n'); if (os[2] || as[3]) console.log('wrong'); if (os[0] && as[0]) console.log('right'); }
{ const os = [{ a: 1 }]; for (let i = 0; i < 2; i++) { const o = os[i]; if (!o) { console.log('stop'); break; } console.log(o.a); } let j = 0; let c = os[j]; while (c) { console.log(c.a); c = os[++j]; } }`,
  'of a T': `
class H<T> { constructor(private h: T[]) {} n(): number { let i = 0; while (this.h[i] || this.h[i + 1]) i++; return i; } has(i: number): boolean { return !!this.h[i]; } } console.log(new H([[1, 2], [3, 4]]).n(), new H(['a', 'b']).n(), new H([1, 0, 2]).n(), new H([{ q: 1 }]).has(3), new H([{ q: 1 }]).has(0));`,
  'of every other kind, and records': `
const r: Record<string, number[]> = { a: [1] }; console.log(r["a"] ? "y" : "n", r["b"] ? "y" : "n", !r["b"]); const m = new Map<string, number[]>(); console.log(m.get("x") ? "y" : "n"); const ms = [new Map<string, number>()]; console.log(ms[0] ? "y" : "n", ms[1] ? "y" : "n"); const fs = [(): number => 1]; console.log(fs[0] ? "y" : "n", fs[1] ? "y" : "n"); const bs = [1n]; console.log(bs[4] ? "y" : "n");
const x = [[1]]; const y = x[4] || [9]; console.log(y); const z = x[0] && x[0].length; console.log(z); const e = [new Error('a')]; console.log(e[3] ? 'y' : 'n', e[0] ? 'y' : 'n'); const ds = [new Date(0)]; console.log(ds[1] ? 'y' : 'n'); const ss = [new Set<number>()]; console.log(!ss[1], !ss[0]);`,
  'as a value, by && and ||': `
let calls = 0; const at = (): number => { calls++; return 5; }; const ps: [number, number][] = [[1, 2]]; const get = (): [number, number][] => { calls++; return ps; };
const a = get()[at()] || [9, 9]; console.log(a, calls); const b = get()[0] || [9, 9]; console.log(b, calls); console.log((ps[3] && ps[3][0]) ? 'y' : 'n'); const n = ps[0] && ps[0][1]; console.log(n);
const g: Record<string, { n: number }> = { a: { n: 1 } }; const c = g['z'] || { n: 7 }; console.log(c, g['a'] || { n: 7 }); if (g['a'] && !g['b']) console.log('ok'); const key = 'q'; if (!g[key]) g[key] = { n: 3 }; console.log(g);
const adj: Record<string, string[]> = {}; for (const [x, y] of [['a', 'b'], ['a', 'c'], ['b', 'c']]) { if (!adj[x]) adj[x] = []; adj[x].push(y); } console.log(adj); for (const k of ['a', 'z']) for (const t of adj[k] || []) console.log(k, t);
const cols: number[][] = []; for (let i = 0; i < 4; i++) { const c = i % 2; if (!cols[c]) cols[c] = []; cols[c].push(i); } console.log(cols); (cols[2] = cols[2] || []).push(8); console.log(cols); (cols[3] ||= []).push(1); console.log(cols.length);
class C<T> { private m: T[] = []; private at = 0; constructor(xs: T[]) { this.m = xs; } next(): T | undefined { const x = this.m[this.at++]; if (!x) return undefined; return x; } } const it = new C([{ q: 1 }]); console.log(it.next(), it.next()); const zs = new C([0, 1]); console.log(zs.next(), zs.next(), zs.next());`,
  'read until there is none': `
const os = [{ a: 1 }, { a: 2 }]; let j = 0; let c: { a: number } | undefined = os[j]; while (c) { console.log(c.a); c = os[++j]; } console.log(c, j);
const ps: [number, number][] = [[1, 2]]; let p: [number, number] | undefined; p = ps[3]; console.log(p ? 'y' : 'n', p); p = ps[0]; console.log(p ? p[1] : 'n'); function g(i: number): [number, number] | undefined { return ps[i]; } console.log(g(4) ? 'y' : 'n', g(0));`,
  'given to what may hold nothing': `
const xs = [1, 2]; const ss = ['a']; const ps: [number, number][] = [[1, 2]]; let n: number | undefined; n = xs[9]; console.log(n, n === undefined); n = xs[0]; console.log(n);
function f(x: number | undefined): string { return x === undefined ? 'none' : 'n' + x; } console.log(f(xs[5]), f(xs[1])); function g(x?: string): string { return x ?? 'none'; } console.log(g(ss[3]), g(ss[0])); function h(x = 7): number { return x; } console.log(h(xs[8]), h(xs[0]));
interface O { v?: number; w: string | undefined; p: [number, number] | null } const o: O = { v: xs[4], w: ss[2], p: ps[1] }; console.log(o.w, o.v ?? 'q', o.p ? 'y' : 'n'); o.w = ss[0]; console.log(o.w); o.w = ss[9]; console.log(o.w === undefined);
class K { cur: number | null = null; last: string | undefined; set(i: number): void { this.cur = xs[i] ?? null; this.last = ss[i]; } } const k = new K(); k.set(0); console.log(k.cur, k.last); k.set(5); console.log(k.cur, k.last);
const list: (number | undefined)[] = [xs[0], xs[7]]; console.log(list); list.push(xs[8]); console.log(list.length, list[2]); const c = xs.length > 5 ? xs[5] : xs[9]; const d: number | undefined = xs.length > 1 ? xs[9] : 1; console.log(d);
const m = new Map<string, number | undefined>(); m.set('a', xs[9]); console.log(m.get('a')); const fn = (i: number): number | undefined => xs[i]; console.log(fn(9), fn(0)); const q = (i: number): string | null => i > 3 ? null : ss[0]; console.log(q(9));
const { a, b }: { a: number | undefined; b: number } = { a: xs[6], b: 1 }; console.log(a, b);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Elements that are not there', () => {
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
