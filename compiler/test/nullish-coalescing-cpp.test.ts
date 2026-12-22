/**
 * `a ?? b`: a, or b when a is empty. b is only evaluated when it is needed.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const classes = `class N { id: number = 1; name: string = "a"; }
class V { m: share<N> | null = null; k: number | null = null; s: string | null = null; }
`;
const inFunction = (body: string) => `${classes}
const v = new V();
const a: share<N> = new N();
function g(w: V): void { ${body} }
g(v);`;

const programs: Array<[string, string, string[]]> = [
  ['replace an empty number', inFunction('console.log(w.k ?? 5); w.k = 2; console.log(w.k ?? 5);'), ['5', '2']],
  ['replace an empty string', inFunction('console.log(w.s ?? "x");'), ['x']],
  ['replace a number read through ?.', inFunction('console.log(w.m?.id ?? 7);'), ['7']],
  ['keep a number read through ?.', inFunction('w.m = new N(); console.log(w.m?.id ?? 7);'), ['1']],
  ['replace a string read through ?.', inFunction('console.log(w.m?.name ?? "none");'), ['none']],
  ['use a local that may be empty', inFunction('const x = w.m?.id; console.log((x ?? 0) + 1);'), ['1']],
  ['replace an empty object', inFunction('const r: share<N> = w.m ?? a; console.log(r.id);'), ['1']],
  ['chain', inFunction('console.log(w.k ?? w.m?.id ?? 3);'), ['3']],
  ['skip the right side when the left is there', inFunction(
    'function f(): number { console.log("called"); return 9; } w.k = 1; console.log(w.k ?? f());'), ['1']],
  ['evaluate the right side when the left is empty', inFunction(
    'function f(): number { console.log("called"); return 9; } console.log(w.k ?? f());'), ['called', '9']],
];

describe.skipIf(!hasCompiler())('Nullish coalescing', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', (mode: Mode) => {
    it.each(programs)('should %s', (_, source, expected) => {
      expect(cpp.run(source, mode)).toEqual(expected);
    }, 60000);
  });
});
