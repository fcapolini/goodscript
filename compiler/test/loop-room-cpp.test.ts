/**
 * xs.push() in a loop that counts up to n makes room for n before it starts, where that can be known
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'only in arrays': `
class Stack { items: number[] = []; push(n: number): void { this.items.push(n); } } const s = new Stack(); for (let i = 0; i < 3; i++) { s.push(i); } console.log(s.items);`,
  'up to no end': `
{ const xs: number[] = []; for (let i = 0; i < Infinity; i++) { xs.push(i); if (i > 3) break; } console.log(xs); }
{ const xs: number[] = []; for (let i = 0; i < 1e12; i++) { xs.push(i); if (i > 3) break; } console.log(xs); }`,
  'up to what is not a count': `
function f(int: number, xs: number[] | null): number { let n = 0; if (xs) for (let i = 0; i < int; i++) { xs.push(i); n++; } return n; } console.log(f(3, []), f(-2, [1]), f(NaN, [1]));`,
  'in arrays that the loop makes': `
const f = (): number[][] => { const out: number[][] = []; for (let i = 0; i < 2; i++) { const scc: number[] = []; scc.push(i); out.push(scc); } return out; }; console.log(f());
const xs: string[] = []; for (let s = 'a'; s < 'aaaa'; s += 'a') { xs.push(s); } console.log(xs);`,
  'up to what the loop declares': `
const xs: number[] = []; for (let i = 0, n = 5; i < n; i++) { xs.push(i); } console.log(xs); const ys: string[] = []; const n = 3; for (let i = 0; i < n; i++) { const n = 'q'; ys.push(n + i); } console.log(ys);
let big = 0; for (let k = 0; k < 3; k++) { const zs: number[] = []; for (let i = 0; i <= 100000; i++) { zs.push(i); } big += zs.length; } console.log(big);
class W { list: number[] = []; fill(count: number): void { const { list } = this; for (let i = 0; i < count; i++) { list.push(i); } } } const w = new W(); w.fill(4); console.log(w.list);
let maybe: number[] | undefined = [1]; if (maybe) for (let i = 0; i < 2; i++) { maybe.push(i); } console.log(maybe);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Room made for a loop', () => {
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
