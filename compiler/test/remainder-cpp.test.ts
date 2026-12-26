/**
 * The remainder, which whole numbers are divided as integers for
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'of numbers of every kind': `
const show = (x: number): string => x === 0 && 1 / x < 0 ? '-0' : String(x);
for (const a of [7, -7, 0, -0, 5.5, -5.5, 2147483647, -2147483648, 4294967296, 9007199254740991, 1e300, Infinity, NaN]) console.log(a, [3, -3, 1, -1, 0, 0.5, 2147483648, 4294967295, 1e17, Infinity, NaN].map(b => show(a % b)).join(' '));
let h = 7; for (let i = 0; i < 20; i++) h = (h * 31 + i) % 1000003; console.log(h); let m = 17; m %= 5; console.log(m, (m ** 3) % 3, 10 % 4 === 2, -10 % 5 === 0); const xs = [1, 2, 3, 4]; console.log(xs.filter(x => x % 2 === 0), xs[7 % 4]); const o = { n: 9 }; o.n %= 4; console.log(o); xs[0] %= 1; console.log(xs, 10n % 3n, -10n % 3n);
const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b); console.log(gcd(1071, 462), gcd(2 ** 40, 6 ** 12));`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('a % b', () => {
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
