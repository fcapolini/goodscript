/**
 * Arrays of promises, `Promise.all` (of a list written in the call, an array, or the result of `map`)
 * and `for await` over them, in generated C++
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('Promises in arrays in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  const cases: Record<string, [string, string[]]> = {
  arr: [`async function f(n: number): Promise<number> { return n * 2; }\nasync function main(): Promise<void> {\n const ps: Promise<number>[] = [f(1), f(2), f(3)];\n let s = 0;\n for (const p of ps) { s += await p; }\n console.log(s);\n}\nmain();`, ['12']],
  push: [`async function f(n: number): Promise<number> { return n + 1; }\nasync function main(): Promise<void> {\n const ps: Promise<number>[] = [];\n for (let i = 0; i < 3; i++) { ps.push(f(i)); }\n console.log(await ps[2]);\n}\nmain();`, ['3']],
  all: [`async function f(n: number): Promise<number> { return n * 2; }\nasync function main(): Promise<void> {\n const rs = await Promise.all([f(1), f(2)]);\n console.log(rs[0] + rs[1]);\n}\nmain();`, ['6']],
  forawait: [`async function f(n: number): Promise<number> { return n * 2; }\nasync function main(): Promise<void> {\n const ps = [f(1), f(2)];\n let s = 0;\n for await (const v of ps) { s += v; }\n console.log(s);\n}\nmain();`, ['6']],
  hetero: [`async function n(x: number): Promise<number> { return x; }\nasync function s(x: string): Promise<string> { return x + '!'; }\nasync function main(): Promise<void> {\n const [a, b] = await Promise.all([n(1), s('q')]);\n console.log(a); console.log(b);\n}\nmain();`, ['1','q!']],
  arrvar: [`async function f(x: number): Promise<number> { return x * 3; }\nasync function main(): Promise<void> {\n const ps: Promise<number>[] = [f(1), f(2)];\n const rs = await Promise.all(ps);\n console.log(rs.length); console.log(rs[1]);\n}\nmain();`, ['2','6']],
  map: [`async function f(x: number): Promise<number> { return x * 3; }\nasync function main(): Promise<void> {\n const ps = [1, 2, 3].map(x => f(x));\n const rs = await Promise.all(ps);\n console.log(rs.join(','));\n}\nmain();`, ['3,6,9']],
  voidall: [`async function f(x: number): Promise<void> { console.log('f' + x); }\nasync function main(): Promise<void> {\n const ps: Promise<void>[] = [f(1), f(2)];\n await Promise.all(ps);\n console.log('done');\n}\nmain();`, ['f1','f2','done']],
  throws: [`async function f(x: number): Promise<number> { if (x > 1) { throw new Error('bad'); } return x; }\nasync function main(): Promise<void> {\n try { await Promise.all([f(1), f(2)]); } catch (e) { console.log('caught'); }\n}\nmain();`, ['caught']],
  };

  describe.each(['gc', 'ownership'] as const)('%s', (mode) => {
    for (const [name, [source, expected]] of Object.entries(cases)) {
      it(`should run ${name}`, () => {
        expect(cpp.run(source, mode)).toEqual(expected);
      });
    }
  });
});
