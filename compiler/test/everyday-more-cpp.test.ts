import { describe, it, expect } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

const cpp = new CppHarness();

const cases: Record<string, [string, string[]]> = {
  'an as const array': [`const k = ['a', 'b'] as const;\nconsole.log(k.length, k[1]);\nconst n = [1, 2, 3] as const;\nconsole.log(n.reduce((a, b) => a + b, 0));`, ['2 b','6']],
  'flatMap': [`console.log([1, 2].flatMap(x => [x, x * 10]).join(','));`, ['1,10,2,20']],
  'at of an array and of a string': [`console.log([1, 2, 3].at(-1), [1, 2, 3].at(0));\nconsole.log('abc'.at(-1));`, ['3 1','c']],
  'an interface with a call signature': [`interface Op { (a: number): number }\nconst d: Op = (a) => a * 2;\nconsole.log(d(4));\nfunction ap(f: Op, x: number): number { return f(x) + 1; }\nconsole.log(ap(d, 5));`, ['8','11']],
  'a type literal with a call signature': [`type Pred = { (s: string): boolean };\nconst p: Pred = s => s.length > 1;\nconsole.log(p('ab'));`, ['true']],
  'an array of mixed types and null': [`const a = [1, 'x', null];\nconsole.log(a.length);\nconst b: (number | null)[] = [1, null, 3];\nconsole.log(b.length);`, ['3','3']],
};

describe.each(['gc', 'ownership'] as const)('More everyday programs, %s', (mode) => {
  for (const [name, [source, output]] of Object.entries(cases)) {
    it(`should run ${name}`, () => { expect(cpp.run(source, mode)).toEqual(output); });
  }
});
