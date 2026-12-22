/**
 * `x?.field` where the field is a number, string or boolean: the result is an
 * empty std::optional when `x` is absent
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const classes = 'class N { id: number = 1; name: string = "a"; ok: boolean = true; }\n';
const holder = 'class V { n?: use<N>; m: share<N> | null = null; }\n';

/** What `w` holds: a V whose `m` is empty, and whose `n` is set */
const inFunction = (body: string) => `${classes}${holder}
const a: share<N> = new N();
const v = new V();
v.n = a;
function g(w: V): void { ${body} }
g(v);`;

const programs: Array<[string, string, string[]]> = [
  ['read a number through an absent object', inFunction('console.log(w.m?.id);'), ['undefined']],
  ['read a string through an absent object', inFunction('console.log(w.m?.name);'), ['undefined']],
  ['read a boolean through an absent object', inFunction('console.log(w.m?.ok);'), ['undefined']],
  ['read a number through a present object', inFunction('w.m = new N(); console.log(w.m?.id);'), ['1']],
  ['read a number through a use<T> field', `${classes}class V { n?: use<N>; }
const a: share<N> = new N();
const v = new V();
v.n = a;
console.log(v.n?.id);`, ['1']],
  ['keep the result in a local and test it', inFunction(
    'const x = w.m?.id; if (x !== undefined) { console.log(x + 1); } else { console.log("none"); }'), ['none']],
  ['use a result in a local that is known to be there', inFunction(
    'w.m = new N(); const x = w.m?.id; console.log(x + 1);'), ['2']],
];

describe.skipIf(!hasCompiler())('Optional chaining on a value', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', (mode: Mode) => {
    it.each(programs)('should %s', (_, source, expected) => {
      expect(cpp.run(source, mode)).toEqual(expected);
    }, 60000);
  });
});
