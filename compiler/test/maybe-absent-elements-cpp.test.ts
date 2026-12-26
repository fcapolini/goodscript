/**
 * What is read from and written to an element, a field or a variable that may hold nothing
 * where TypeScript knows that it does not.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'read after a test': `
const memo: (number | undefined)[] = [undefined, 2, undefined];
function get(k: number): number { if (memo[k] !== undefined) return memo[k]; memo[k] = k * 10; return memo[k]; }
console.log(get(0), get(1), memo);`,
  'an array in an array, after a test': `
const b: (number[] | undefined)[] = [undefined, undefined];
for (const x of [0, 1, 0]) { if (!b[x]) b[x] = []; b[x].push(x); } console.log(b);
const c: (number | null)[] = [1, null]; const i = 0; if (c[i] !== null) { const n: number = c[i]; console.log(n + 1); }`,
  'under a !, and written there': `
const c: (number | undefined)[] = [1, 5]; c[0]! += 2; c[1]!++; console.log(c, c[0]! * 2);
class T { w: number[] | null = [1]; f(): void { this.w![0]! *= 7; this.w![0]!--; } } const t = new T(); t.f(); console.log(t.w);`,
  'counted up, printed and passed on': `
const xs: (string | number)[] = ['a', 2]; const i = 0; const x0 = xs[i]; if (typeof x0 === 'string') console.log(x0.length);
const c: (number | undefined)[] = [1, undefined]; for (let j = 0; j < 2; j++) { const v = c[j]; if (v !== undefined) console.log(v + 1); if (c[j]) console.log(c[j]); }
const k = 0; if (c[k] !== undefined) { c[k]++; c[k] += 3; console.log(c[k], c[k] * 2, \`\${c[k]}\`, [c[k]]); }
class P { constructor(public n: number) {} } const ps: (P | null)[] = [new P(1), null]; if (ps[k] !== null) console.log(ps[k].n); if (ps[1] === null) console.log('none');
const rows: (number[] | null)[] = [[1, 2], null]; if (rows[k]) { rows[k].push(3); for (const n of rows[k]) console.log(n); console.log(rows[k].length, rows[k][1]); }
function sum(a: number[]): number { return a.reduce((s, n) => s + n, 0); } if (rows[k] !== null) console.log(sum(rows[k]));
const o: { a: number }[] = []; const os: ({ a: number } | undefined)[] = [{ a: 1 }, undefined]; if (os[k]) { o.push(os[k]); console.log(os[k].a, o); }`,
  'an assignment whose value is used': `
const cache: (number | undefined)[] = [undefined, undefined]; const sq = (n: number): number => cache[n] ?? (cache[n] = n + 4); console.log(sq(1), sq(1), cache);
let u: number | undefined; const w: number = (u = 5); console.log(w + 1, u);
class H { v: number | null = null; get(): number { return this.v ?? (this.v = 9); } } const h = new H(); console.log(h.get(), h.get(), h.v);
const m: Record<string, number> = {}; const g = (k: string): number => m[k] ?? (m[k] = k.length); console.log(g('abc'), g('abc'), m);
const later: Array<() => void> = []; later.push(() => (u = 7)); later.push(() => { u = 8; }); later.forEach(f => f()); console.log(u);
[1, 2].forEach(x => (u = x)); console.log(u); const setU = (n: number) => (u = n); console.log(setU(4), u); let a1: number | null, b1: number | null; a1 = b1 = 3; console.log(a1, b1);
const q: (string | null)[] = [null]; let line: string | null; const src = ['a', 'b']; let p = 0; const next = (): string | null => p < 2 ? src[p++] : null; while ((line = next()) !== null) console.log(line, (q[0] = line).length);
let mm: RegExpExecArray | null; const re = /\\d/g; while ((mm = re.exec('a1b2')) !== null) console.log(mm[0]);
if ((u = 0)) console.log('no'); else console.log('zero', u);`,
  'variables and fields counted up': `
let u: number | undefined = 3; if (u !== undefined) { u++; u += 2; } console.log(u);
class H { v: number | null = 1; up(): void { if (this.v !== null) { this.v++; this.v += 2; this.v *= 2; } } } const h = new H(); h.up(); console.log(h.v);`,
  'something ?? null': `
function f(n: number): string | undefined { return n > 0 ? 'x' : undefined; }
function n(k: number): number | null { return k > 0 ? k : null; }
class C { constructor(public v: number) {} } function c(k: number): C | undefined { return k > 0 ? new C(k) : undefined; }
const m = new Map<string, string>([['a', 'b']]);
console.log(f(0) ?? null, f(1) ?? null, n(0) ?? undefined, n(2) ?? undefined, m.get('z') ?? null, m.get('a') ?? null);
const r: string | null = m.get('z') ?? null; const r2 = m.get('z') ?? null; console.log(r, r2, c(0) ?? null, (c(1) ?? null)?.v);
function g(k: string): string | null { return m.get(k) ?? null; } console.log(g('a'), g('q'), \`\${f(0) ?? null}\`);`,
  'numbers among nothing, in columns': `
const a: (number | undefined)[] = [1, 2, 3, 40, 5, 6, 7, 8, 100]; console.log(a); a[2] = undefined; console.log(a);
const b: (number | null)[] = [1, 2, 3, 40, 5, 6, 7, 8, 100]; console.log(b); b[0] = null; console.log(b);
const c: (number | string)[] = [1, 2, 3, 40, 5, 6, 7, 8, 100]; console.log(c); c[1] = 'x'; console.log(c);
const d: unknown[] = [1, 2, 3, 40, 5, 6, 7, 8, 100]; console.log(d); console.log(new Set(b), { b, a });
const e: (bigint | undefined)[] = [1n, 2n, 3n, 40n, 5n, 6n, 7n, 8n, 100n]; console.log(e); const f: (boolean | null)[] = [true, null, true, false, true, true, true]; console.log(f);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Elements that may be nothing', () => {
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
