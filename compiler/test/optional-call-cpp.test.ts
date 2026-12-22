/**
 * `x?.method()`: the whole call is skipped when `x` is empty, and gives
 * undefined (an empty std::optional for a number or string)
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const classes = `class N {
  id: number = 1;
  bump(): void { this.id = this.id + 1; console.log("bump"); }
  get(): number { return this.id; }
  name(): string { return "n"; }
}
class V { m: share<N> | null = null; u?: use<N>; }
`;
const inFunction = (body: string) => `${classes}
const v = new V();
const a: share<N> = new N();
v.u = a;
function g(w: V): void { ${body} }
g(v);`;

const programs: Array<[string, string, string[]]> = [
  ['skip a call that returns nothing when the object is empty', inFunction('w.m?.bump(); console.log("done");'), ['done']],
  ['make a call that returns nothing when the object is there', inFunction('w.m = new N(); w.m?.bump(); console.log("done");'), ['bump', 'done']],
  ['call through a use<T> field', inFunction('w.u?.bump(); console.log("done");'), ['bump', 'done']],
  ['give undefined for a number when the object is empty', inFunction('console.log(w.m?.get());'), ['undefined']],
  ['give a number when the object is there', inFunction('w.m = new N(); console.log(w.m?.get());'), ['1']],
  ['give a number through a use<T> field', inFunction('console.log(w.u?.get());'), ['1']],
  ['give undefined for a string when the object is empty', inFunction('console.log(w.m?.name());'), ['undefined']],
  ['replace an empty result with ??', inFunction('console.log(w.m?.get() ?? 5);'), ['5']],
  ['keep a present result with ??', inFunction('w.m = new N(); console.log(w.m?.get() ?? 5);'), ['1']],
  ['keep the result in a local and test it', inFunction(
    'const x = w.m?.get(); if (x !== undefined) { console.log(x + 1); } else { console.log("none"); }'), ['none']],
  ['call through a parameter', `class N { id: number = 1; get(): number { return this.id; } bump(): void { console.log("bump"); } }
function f(r: use<N> | null): void { r?.bump(); console.log(r?.get() ?? -1); }
const a: share<N> = new N();
f(a);
f(null);`, ['bump', '1', '-1']],
];

describe.skipIf(!hasCompiler())('Optional method calls', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', (mode: Mode) => {
    it.each(programs)('should %s', (_, source, expected) => {
      expect(cpp.run(source, mode)).toEqual(expected);
    }, 60000);
  });
});
