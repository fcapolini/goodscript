/**
 * A handler of a rejected promise is given the error itself, and a variable keeps what it was
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'in the handler of a rejected promise': `
class MyErr extends Error { code = 5; } async function fails(): Promise<void> { throw new MyErr('a'); } await fails().catch((e) => { console.log(e instanceof MyErr, e instanceof Error, e.message); }); try { await fails(); } catch (e) { console.log(e instanceof MyErr); } fails().then(() => { }, (e) => { console.log(e instanceof MyErr); });
class Deep extends MyErr { extra = 'x'; } async function deep(): Promise<number> { throw new Deep('d'); } console.log(await deep().catch((e) => e instanceof Deep ? e.extra.length + e.code : 0)); await deep().then((n) => { console.log(n); }, (e: unknown) => { if (e instanceof MyErr) console.log(e.code, e.name); }); await deep().catch(async (e) => { await Promise.resolve(); console.log((e as Error).message); });
await deep().catch((e) => { const later = () => (e as Error).message; console.log(later()); });`,
  'in a variable': `
class My extends Error { code = 2; } let outer: unknown; try { throw new My('a'); } catch (e) { const k = e; outer = k; if (k instanceof My) console.log(k.code, k.message); console.log(k instanceof TypeError); try { throw k; } catch (f) { console.log(f instanceof My); } } console.log(outer instanceof My);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('The class of an error that was caught', () => {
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
