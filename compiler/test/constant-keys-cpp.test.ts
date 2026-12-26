/**
 * `{ [KING]: 1 }`, where KING is the constant 'k', is `{ k: 1 }`
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'constants': `
const KING = 'k'; const QUEEN = 'q'; const SIDES = { [KING]: 1, [QUEEN]: 2 }; console.log(SIDES, SIDES.k, SIDES[KING], SIDES[QUEEN]); const f = (s: 'k' | 'q'): number => SIDES[s]; console.log(f('q'));`,
  'members of an enum': `
enum E { A = 'a', B = 'b' } const names = { [E.A]: 'first', [E.B]: 'second' }; console.log(names[E.A], names[E.B], names); const g = (e: E): string => names[e]; console.log(g(E.B));`,
  'names only known when the program runs': `
const key: string = 'dyn'; const r = { [key]: 5 }; console.log(r, r['dyn']); const mk = (k: string, v: number): Record<string, number> => ({ [k]: v }); console.log(mk('z', 3)); const all = { ...mk('a', 1), [key]: 2 }; console.log(all);`,
  'objects in objects, and in types': `
const PAWN = 'p'; const BISHOP = 'b'; const W = 'w'; const B = 'b'; type Color = 'w' | 'b'; const OFF = { b: [16, 32], w: [-16, -32] }; const FIRST = { [W]: { [PAWN]: [1, 2], [BISHOP]: [3] }, [B]: { [PAWN]: [4], [BISHOP]: [] } }; const c: Color = W; console.log(OFF[c][0], FIRST[c][PAWN][1], FIRST.b.p); const o2: { a: number } = { ['a']: 3 }; console.log(o2.a);`,
  'read out of a record and out of an object': `
const KEY = 'a'; const r: Record<string, number> = { a: 1, b: 2 }; const { [KEY]: v } = r; console.log(v); const o = { a: 5, b: 'x' }; const { [KEY]: w, ...rest } = o; console.log(w, rest);
const q: Record<string, number> = { [KEY]: 3 }; console.log(q, q[KEY]); let z = 0; ({ [KEY]: z } = o); console.log(z); function f({ [KEY]: n }: Record<string, number>): number { return n; } console.log(f(r));`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Property names that are constants', () => {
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
