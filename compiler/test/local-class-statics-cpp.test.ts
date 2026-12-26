import { describe, it, expect } from 'vitest';
import { CppHarness } from './helpers/cpp.js';
const cpp = new CppHarness();
// (every call makes the class anew, with statics of its own)
const t: Record<string,[string,string[]]> = {
  statics: [`function run(): number {\n  class Counter {\n    static count = 0;\n    static make(): Counter { Counter.count++; return new Counter(); }\n    id: number = 1;\n  }\n  Counter.make(); Counter.make();\n  return Counter.count;\n}\nconsole.log(run());\nconsole.log(run());`, ['2','2']],
};
describe.each(['gc','ownership'] as const)('Static members of a class in a function, %s', (mode) => {
  for (const [name,[src,out]] of Object.entries(t)) it(name, () => { expect(cpp.run(src, mode)).toEqual(out); });
});
