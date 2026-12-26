/**
 * A function declared as T | null | undefined that only ever gives one of the two
 * Its return statements say which: see frontend/which-nothing.ts.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'what the returns say': `
class Q<T> { private q: (T | null)[] = []; size = 0;
  add(x: T): void { this.q.push(x); this.size++; }
  peek(): T | null | undefined { if (this.size === 0) return null; return this.q[0]; }
  under(): T | null | undefined { if (this.size === 0) return undefined; return this.q[0]!; } }
const q = new Q<number>(); console.log(q.peek(), q.under(), \`\${q.peek()}\`, String(q.under()), typeof q.peek(), typeof q.under()); q.add(1); console.log(q.peek(), q.under());
function f(n: number): string | null | undefined { if (n > 0) return 'x'; return null; }
function g(n: number): string | null | undefined { if (n > 0) return 'x'; return undefined; }
function h(n: number): string | null | undefined { if (n > 0) return 'x'; }
const a = f(0), b = g(0), c = h(0); console.log(a, b, c, 'v ' + a, [a, b], [f(0), h(0)]);
console.log(f(1), f(0) ?? null, f(0) ?? undefined);
const arrow = (n: number): number | null | undefined => n > 0 ? n : null; console.log(arrow(0), arrow(2), typeof arrow(0));
function rec(n: number): number | null | undefined { if (n === 0) return null; return n > 5 ? 5 : rec(n - 1); } console.log(rec(3), rec(7));
async function later(n: number): Promise<number | null | undefined> { if (n > 1) return n; return null; }
async function main(): Promise<void> { console.log(await later(0), await later(2)); const r = await later(1); console.log(r); } main();
class A { v(): number | null | undefined { return null; } } class B extends A { v(): number | null | undefined { return 3; } }
console.log(new A().v(), new B().v());
function obj(n: number): { a: number } | null | undefined { switch (n) { case 0: return null; default: return { a: n }; } } console.log(obj(0), obj(1));`,
  'through other functions, methods and constants': `
interface Source { read(): string | null | undefined } class S1 implements Source { read(): string | null | undefined { return null; } }
const src: Source = new S1(); const own = new S1(); console.log(own.read());
function both(n: number): number | null | undefined { if (n === 0) return null; if (n === 1) return undefined; return n; } console.log(both(1), both(2));
function sw(n: number): number | null | undefined { switch (n) { case 1: return 1; default: return null; } } console.log(sw(0), sw(1));
function tr(n: number): number | null | undefined { try { if (n > 0) throw new Error('x'); return null; } catch { return null; } } console.log(tr(0), tr(1));
function loop(xs: number[]): number | null | undefined { for (const x of xs) if (x > 2) return x; return null; } console.log(loop([1]), loop([3]));
const via = (n: number): number | null | undefined => loop([n]); console.log(via(0), JSON.stringify({ v: via(9) }), \`<\${via(0)}>\`, '' + via(0));
class L { private head: { v: number } | null = null; first(): { v: number } | null | undefined { return this.head; } set(v: number): void { this.head = { v }; } } const l = new L(); console.log(l.first()); l.set(3); console.log(l.first(), l.first()?.v);
const r = own.read(); const r2 = r; console.log(r, r2, typeof r, r === null); console.log(both(0) === null, both(1) === undefined);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('null where the type allows undefined too', () => {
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
