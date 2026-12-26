/**
 * `console.log` takes an `unknown` in a program for gsc, and prints null and undefined as they are
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'kept from an array or a record': `
{ class N { constructor(public v: number) {} find(v: number): N | null { return this.v === v ? this : null; } } console.log(new N(1).find(3), new N(1).find(1)?.v); const m: Record<string, number> = { a: 1 }; const z = m['a']; console.log(z, m['q']); }
{ const xs = [1]; const z = xs[3]; console.log(z); }`,
  'given by a method': `
class N { constructor(public v: number) {} find(v: number): N | null { return this.v === v ? this : null; } } console.log(new N(1).find(3), new N(1).find(1)?.v);`,
  'in variables and conditions': `
{ const u = undefined; console.log(u); let q: number | undefined = undefined; console.log(q); const b = true as boolean; const t = b ? 1 : undefined; console.log(t); }
{ class N { constructor(public v: number) {} } const xs = [1, 2]; const ns: N[] = [new N(1)]; const yes = xs.length > 1;
console.log((xs[8]), xs[9] ?? undefined, ns[3], yes ? null : 1, yes ? undefined : "a"); console.log(yes ? 5 : undefined);
function maybe(i: number): string | undefined { return i > 0 ? 'm' : undefined; } console.log(maybe(0), maybe(1), maybe(0) ?? null, yes ? maybe(0) : maybe(1)); console.log(null, undefined);
const last = xs[5]; const n = ns[5]; for (const i of [0, 9]) { const x = xs[i]; console.log(x, n, last); } console.log([xs[0], null], { a: maybe(0) });
function show(x: unknown): void { console.log(x); } show(null); show(undefined); show(yes ? undefined : 1); show(yes ? 1 : undefined); show(maybe(0)); show(yes ? 'q' : null); show(yes ? null : 'q'); }`,
  'with ??, where anything is taken': `
function show(x: unknown): void { console.log(x); } const n: number | null = null; const xs = [1]; function f(i: number): string | null { return i > 0 ? 's' : null; } show(n ?? 4); show(f(0) ?? 'd'); show(f(1) ?? 'd'); show(f(0) || 'e'); show(f(0)); show((f(0)) ?? (f(1)));`,
  'objects and lists where anything is taken': `
const c = [1].length === 1; console.log(c ? { x: 1 } : { x: 2, y: 3 }, [{ a: 1 }, { a: 2, b: 'q' }]); console.log([[], [1]], [], {}, { p: { q: [] as number[] } }, new Map([['k', { z: 1 }]]), c ? [1] : ['a']);
function show(x: unknown): void { console.log(x); } show({ a: 1 }); show([1, 'b']); show([{ a: 1 }, { a: 2, b: 'q' }]); show(c ? { x: 1 } : { x: 2, y: 3 });`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Nothing, printed', () => {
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
