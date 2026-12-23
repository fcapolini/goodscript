import { describe, it, expect } from 'vitest';
import { CppHarness } from './helpers/cpp.js';
const cpp = new CppHarness();
const t: Record<string,[string,string[]]> = {
  param: [`function f(o: { [key: string]: number }): number { return o['a']; }\nconsole.log(f({ a: 4, b: 5 }));`, ['4']],
  record: [`const r: Record<string, number> = { x: 1 };\nr['y'] = 2;\nconsole.log(r['x'] + r['y']);`, ['3']],
  groups: [`const m = /(?<year>\\d+)-(?<month>\\d+)/.exec('on 2024-02')!;\nconst g = m.groups!;\nconsole.log(g['year']);\nconsole.log(g.month);`, ['2024','02']],
};
describe.each(['gc','ownership'] as const)('Index signatures and match groups, %s', (mode) => {
  for (const [name,[src,out]] of Object.entries(t)) it(name, () => { expect(cpp.run(src, mode)).toEqual(out); });
});
