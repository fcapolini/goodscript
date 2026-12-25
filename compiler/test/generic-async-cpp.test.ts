/**
 * T may be nothing, which C++ has no value of, and what is waited for may be a promise or not
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'the promise of a function that gives nothing': `
class Mutex { n = 0; async use<T>(f: () => Promise<T>): Promise<T> { this.n++; return f(); } async both<T>(b: boolean, f: () => Promise<T>, d: T): Promise<T> { if (b) return f(); return d; } async when<T>(b: boolean, f: () => Promise<T>): Promise<T | undefined> { if (b) return f(); return undefined; } }
async function pass<T>(f: () => Promise<T>): Promise<T> { return f(); } async function later<T>(f: () => Promise<T>): Promise<T> { await Promise.resolve(); return f(); } const arrow = async <T>(f: () => Promise<T>): Promise<T> => f(); async function awaited<T>(f: () => Promise<T>): Promise<T> { return await f(); } async function sync<T>(f: () => T): Promise<T> { await Promise.resolve(); return f(); }
async function kept<T>(f: () => Promise<T>): Promise<T> { const p = f(); return p; } async function tried<T>(f: () => Promise<T>): Promise<T> { try { return await f(); } catch (e) { console.log('tried', (e as Error).message); return f(); } }
const log = async (): Promise<void> => { await Promise.resolve(); console.log('nothing'); };
async function main(): Promise<void> {
  const m = new Mutex(); console.log(await m.use(async () => 4), await m.use(async () => 'four')); await m.use(log); console.log(m.n, await m.both(true, async () => 1, 2), await m.both(false, async () => 1, 2)); console.log(await m.when(true, async () => 'w'), await m.when(false, async () => 'w'));
  await pass(log); await later(log); await arrow(log); await awaited(log); await kept(log); await sync(() => { console.log('sync nothing'); }); console.log(await pass(async () => [1]), await later(async () => ({ a: 1 })), await arrow(async () => true), await sync(() => 3));
  let n = 0; await tried(async () => { n++; if (n === 1) throw new Error('first'); console.log('again', n); }); try { await pass<void>(async () => { throw new Error('through'); }); } catch (e) { console.log((e as Error).message); }
}
main();`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('What generic async functions give', () => {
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
