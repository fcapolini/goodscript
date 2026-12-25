/**
 * Arithmetic is rounded as in JavaScript, after each operation. A processor that multiplies and
 * adds in one instruction rounds once, and a loop makes something else altogether of the
 * difference. Built by `gsc`, since it is how the program is compiled that decides.
 */

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import ts from 'typescript';
import { afterAll, describe, expect, it } from 'vitest';
import { compileCommand } from '../src/cli/commands.js';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-rounding-'));
afterAll(() => fs.rmSync(directory, { recursive: true, force: true }));

const SOURCE = `
function mix(a: number, b: number, c: number): number { return a * b + c; }
class V { x: number; y: number; constructor(x: number, y: number) { this.x = x; this.y = y; } dot(o: V): number { return this.x * o.x + this.y * o.y; } }
let x = 0.1; let differ = 0; let sum = 0;
for (let i = 0; i < 2000; i++) {
  x = (x * 1.1 + 0.37) % 9.7;
  const product = x * 1.7;
  if (mix(x, 1.7, -product) !== 0) differ++;
  sum = sum * 0.999 + x * x - 0.3 * x;
}
console.log(differ, sum, x);
console.log(mix(0.1, 10, -1), mix(1.1, 1.1, -1.21), 0.1 * 3 - 0.3, new V(0.1, 0.7).dot(new V(0.3, 1.3)));
console.log([0.1, 0.2, 0.7].reduce((total, n) => total + n * 1.1, 0), [1.1, 2.3].map(n => n * n - 1.21).join(' '));
export {};
`;

describe.each(['gc', 'ownership'] as const)('numbers (%s)', mode => {
  it.each(['0', '3'] as const)('are rounded as in Node, optimized at level %s', async level => {
    const at = fs.mkdtempSync(path.join(directory, 'case-'));
    const file = path.join(at, 'main-gs.ts');
    fs.writeFileSync(file, SOURCE);
    const binary = path.join(at, 'app');
    const result = await compileCommand({
      files: [file], gsTarget: 'cpp', gsMemory: mode, gsOptimize: level, outDir: path.join(at, 'out'), output: binary,
    });
    expect(result.errors).toEqual([]);
    const js = ts.transpileModule(SOURCE, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
    expect(execFileSync(binary, { encoding: 'utf-8' })).toBe(
      execFileSync(process.execPath, ['--input-type=module', '-e', js], { encoding: 'utf-8' }));
  }, 120000);
});
