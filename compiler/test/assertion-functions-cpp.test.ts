/**
 * A function that `asserts x is T` was made to return a boolean and gave none: optimized, it threw whatever it was given
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'return when what they assert holds': `
function assertStr(x: unknown): asserts x is string { if (typeof x !== "string") throw new Error("not a string"); } function check(c: boolean, m: string): asserts c { if (!c) throw new Error(m); }
const q: unknown = "qq"; assertStr(q); console.log(q.length); check(q.length > 1, "short"); console.log("after"); class V { ok = 1; must(x: number | undefined): asserts x is number { if (x === undefined) throw new Error("none"); } } const v: V = new V(); const n = [1, 2].find(x => x > 1); v.must(n); console.log(n + 1); try { assertStr(5); } catch (e) { console.log((e as Error).message); }`,
  'be arrows, generic, and of several classes': `
// assertion functions: as arrows held in a const and an object, generic, with an early return, in a union; and type guards
const must: (c: unknown, m?: string) => asserts c = (c, m) => { if (!c) throw new Error(m ?? 'failed'); };
must(1 < 2); must('x', 'no'); try { must(0, 'zero'); } catch (e) { console.log((e as Error).message); } try { must(''); } catch (e) { console.log((e as Error).message); }
function there<T>(v: T | null | undefined): asserts v is T { if (v !== null && v !== undefined) return; throw new Error('absent'); }
const n: number | undefined = [3][0]; there(n); console.log(n + 1); const s: string | null = 'a' as string | null; there(s); console.log(s.length); try { there(null as string | null); } catch (e) { console.log((e as Error).message); }
class A { a = 1; } class B { b = 2; } function isA(v: A | B): asserts v is A { if (!(v instanceof A)) throw new Error('no A'); }
const x: A | B = new A() as A | B; isA(x); console.log(x.a); try { isA(new B()); } catch (e) { console.log((e as Error).message); }
interface Shape { kind: string } function isShape(v: Shape | undefined): v is Shape { return v !== undefined; } console.log(isShape({ kind: 'k' }), isShape(undefined));`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Assertion functions', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  for (const mode of ['gc', 'ownership'] as Mode[]) {
    it.each(Object.entries(CASES))(`%s (${mode})`, (_, code) => {
      const source = `${code}\nexport {};\n`;
      const js = ts.transpileModule(source, { compilerOptions: options }).outputText;
      const node = execFileSync('node', ['--input-type=module', '-e', js]).toString().trim().split('\n');
      // (what goes wrong where no value is returned depends on the compiler: this has it say so)
      const { status, stdout } = cpp.exec(cpp.build(source, mode, c => c, ['-fsanitize=return']));
      expect([status, stdout.trim().split('\n')]).toEqual([0, node]);
    }, 60000);
  }
});
