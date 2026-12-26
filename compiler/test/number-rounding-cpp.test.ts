/**
 * One just between two is rounded away from zero, as in JavaScript, and zeros at the end stay
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'toFixed, toPrecision and toExponential': `
console.log((1.25).toFixed(1), (0.5).toFixed(0), (2.5).toFixed(0), (1.005).toFixed(2), (-1.25).toFixed(1), (1.45).toFixed(1), (8.345).toFixed(2), (0.125).toFixed(2), (-2.5).toFixed(0), (1e21).toFixed(2), (123456789012345680000).toFixed(1), (-0).toFixed(2), (-0.0000001).toFixed(2), NaN.toFixed(2), Infinity.toFixed(1), (0.000001).toFixed(7), (10.235).toFixed(2), (1.5).toFixed(), (99.995).toFixed(2), (9.5).toFixed(0), (0).toFixed(1), (0.5).toFixed(20), (1.1).toFixed(30));
console.log((1.5).toPrecision(4), (1.25).toPrecision(2), (123.456).toPrecision(4), (0.00001234).toPrecision(2), (0.0000001234).toPrecision(2), (123456).toPrecision(2), (1e21).toPrecision(3), (0).toPrecision(3), (-1.5).toPrecision(1), (25).toPrecision(1), (35).toPrecision(1), (99.99).toPrecision(3), NaN.toPrecision(3), (1234.5).toPrecision(4), (1e-7).toPrecision(1), (5).toPrecision(1), (0.5).toPrecision(5), (2.5).toPrecision());
console.log((1.25).toExponential(1), (12345).toExponential(2), (0.00015).toExponential(0), (0).toExponential(2), (1e100).toExponential(3), (-1.5).toExponential(0), (12345).toExponential(), (0.1).toExponential(), (25).toExponential(0), (99.99).toExponential(1), Infinity.toExponential(2), (123456789).toExponential(20));
console.log((1.0005).toLocaleString(), (2.0005).toLocaleString(), (0.0625).toLocaleString(), (1234.5675).toLocaleString(), (1234567.891).toLocaleString(), (-0.0004).toLocaleString(), (1e21).toLocaleString(), (0.1235).toLocaleString(), (3.0625).toLocaleString());
for (const d of [101, -1]) { try { console.log((1).toFixed(d)); } catch (e) { console.log((e as Error).name, (e as Error).message); } } try { (1).toPrecision(0); } catch (e) { console.log((e as Error).name, (e as Error).message); } try { (1).toExponential(-1); } catch (e) { console.log((e as Error).name, (e as Error).message); }
let bad = 0; let h = 0; for (let i = 0; i < 4000; i++) { const x = (i * 7919 % 100003) / 32 * (i % 3 === 0 ? 0.001 : 1); for (let d = 0; d < 6; d++) { const s = x.toFixed(d) + x.toPrecision(d + 1) + x.toExponential(d); for (let k = 0; k < s.length; k++) h = (h * 31 + s.charCodeAt(k)) % 1000000007; } } console.log(h, bad);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Numbers written with so many digits', () => {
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
