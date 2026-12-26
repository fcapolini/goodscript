/**
 * throw new E(message), where E was given as an argument or read from a table
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'given, listed and looked up': `
type Kind = new (m: string) => Error; class MyErr extends Error { constructor(m: string) { super('my ' + m); this.name = 'MyErr'; } } function fail(E: Kind): never { throw new E('x'); } for (const E of [MyErr, RangeError, Error] as Kind[]) { try { fail(E); } catch (e) { console.log(e instanceof MyErr, e instanceof RangeError, (e as Error).message, (e as Error).name, e instanceof E); } } const T = TypeError; const t = new T('tt'); console.log(t.message, t instanceof TypeError); const table: Record<string, Kind> = { a: MyErr, b: TypeError }; const made = Object.keys(table).map(k => new table[k](k)); console.log(made.map(e => e.message + (e instanceof MyErr)).join()); function assert(c: boolean, m: string, E: Kind = Error): void { if (!c) throw new E(m); } try { assert(false, 'z', MyErr); } catch (e) { console.log(String(e)); } try { assert(false, 'z'); } catch (e) { console.log(String(e)); }`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Errors made from a variable that holds their class', () => {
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
