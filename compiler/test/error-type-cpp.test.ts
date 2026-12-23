import { describe, it, expect } from 'vitest';
import { CppHarness } from './helpers/cpp.js';
const cpp = new CppHarness();
const t: Record<string,[string,string[]]> = {
  err: [`function f(v: Error): string { return 'e' + v.message; }\nconsole.log(f(new Error('x')));`, ['ex']],
  union: [`function f(v: Error | string): string { if (typeof v === 'string') return 's' + v; return 'e' + v.message; }\nconsole.log(f('a')); console.log(f(new Error('x')));`, ['sa','ex']],
  instance: [`function f(v: Error | string): string { if (v instanceof Error) return 'e' + v.message; return 's' + v; }\nconsole.log(f('a')); console.log(f(new TypeError('x')));`, ['sa','ex']],
  field: [`class Box { err: Error | null = null; }\nconst b = new Box();\nb.err = new Error('q');\nconsole.log(b.err!.message);`, ['q']],
};
describe.each(['gc','ownership'] as const)('Error as a type, %s', (mode) => {
  for (const [name,[src,out]] of Object.entries(t)) it(name, () => { expect(cpp.run(src, mode)).toEqual(out); });
});
