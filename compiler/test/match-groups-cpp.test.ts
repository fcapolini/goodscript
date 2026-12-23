import { describe, it, expect } from 'vitest';
import { CppHarness } from './helpers/cpp.js';
const cpp = new CppHarness();
const t: Record<string,[string,string[]]> = {
  none: [`const m = /(\\d+)/.exec('a 7')!;\nconsole.log(m.groups === undefined);\nconsole.log(m.groups !== undefined);`, ['true','false']],
  some: [`const m = /(?<n>\\d+)/.exec('a 7')!;\nif (m.groups !== undefined) console.log(m.groups['n']);\nconsole.log(m.groups === undefined);`, ['7','false']],
};
describe.each(['gc','ownership'] as const)('Match groups compared with undefined, %s', (mode) => {
  for (const [name,[src,out]] of Object.entries(t)) it(name, () => { expect(cpp.run(src, mode)).toEqual(out); });
});
