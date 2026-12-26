/**
 * The functions about numbers that no object holds, called and as values
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'the global ones': `
const xs: number[] = [1, NaN, Infinity, -2.5, 0 / 0];
console.log(isNaN(1), isNaN(NaN), isFinite(1), isFinite(-Infinity), isFinite(NaN));
console.log(xs.filter(isFinite), xs.some(isNaN), xs.every(x => !isNaN(x)));
console.log(['1', '2.5', 'x', '0x1f'].map(parseFloat), ['10', '10', '10'].map(parseInt), parseInt('ff', 16), parseFloat('3.5kg'));
function check(n: number): string { if (isNaN(n)) throw new Error('not a number'); return isFinite(n) ? \`ok \${n}\` : 'big'; }
for (const x of xs) { try { console.log(check(x)); } catch (e) { console.log((e as Error).message); } }
class V { constructor(public v: number) {} get bad(): boolean { return isNaN(this.v) || !isFinite(this.v); } isNaN(): string { return isNaN(this.v) ? 'mine nan' : 'mine'; } }
console.log(new V(NaN).bad, new V(2).bad, new V(NaN).isNaN(), new V(1).isNaN());
const pick: (n: number) => boolean = xs.length > 2 ? isNaN : isFinite; console.log(pick(NaN), pick(1));
const o = { test: isNaN, n: 1 }; console.log(o.test(o.n));
let count = 0; for (let i = 0; i < 5; i++) if (isFinite(i / (i - 2))) count++; console.log(count);
console.log(isNaN(parseInt('zz')), isNaN(Number('12')), isNaN(new Date(NaN).getTime()), Number.isNaN(NaN));`,
  'the ones the program declares': `
export {};
function isNaN(x: number): string { return 'own ' + x; }
const isFinite = (x: number): number => x * 2;
console.log(isNaN(2), isFinite(4), [1, 2].map(isFinite), [1].map(isNaN));
{ const parseInt = (s: string): string => s + '!'; console.log(parseInt('a')); }`,
  'in functions that let go of nothing': `
class N { constructor(public v: number, public next: N | null) {} }
function sum(n: N | null): number { let s = 0; while (n) { if (!isNaN(n.v) && isFinite(n.v)) s += n.v; n = n.next; } return s; }
console.log(sum(new N(1, new N(NaN, new N(3, null))))); function p(n: N, t: string): number { return n.v + parseInt(t) + parseFloat(t); } console.log(p(new N(1, null), '2.5'));`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('isNaN, isFinite, parseInt and parseFloat', () => {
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
