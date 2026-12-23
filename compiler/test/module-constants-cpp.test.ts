/**
 * Module constants. The expected lines are those Node prints for the same program.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const programs: Array<[string, string, string[]]> = [
  ['compute a constant as an expression anywhere else is computed', `
const c0 = 0 / 0;
const c1 = 1 / 2;
const c2 = 2 * 3 / 4;
const c3 = -1 / 0;
const c4 = 7 % 0;
const c5 = 7 % 3;
const c6 = 2 ** 10;
const c7 = 100000 * 100000;
const c8 = 1 << 31;
const c9 = 5 >>> 1;
const c10 = -7 >>> 0;
const c11 = 5.5 | 0;
const c12 = ~5;
const c13 = '' || 'x';
const c14 = 0 && 1;
const c15 = !'';
const c16 = !0;
const c17 = 'a' + 1 + 2;
const c18 = 1 + 2 + 'a';
const c19 = 'abc'[1];
const c20 = [1 / 2, 3 / 4];
const c21 = true ? 1 / 4 : 0;
const c22 = 'b' < 'a';
const c23 = 1 === 1;
const c24 = -0;
const c25 = 0.1 + 0.2;
const c26 = [[1], [2, 3]];
const c27 = \`v\${1 / 2}\`;
const c28 = typeof 1;
const c29 = '' ? 'y' : 'n';
const c30 = (1 + 2) * 3;
const c31 = 9007199254740991;
const c32 = 10n ** 20n;
const c33 = 1n / 3n;
console.log(c0);
console.log(c1);
console.log(c2);
console.log(c3);
console.log(c4);
console.log(c5);
console.log(c6);
console.log(c7);
console.log(c8);
console.log(c9);
console.log(c10);
console.log(c11);
console.log(c12);
console.log(c13);
console.log(c14);
console.log(c15);
console.log(c16);
console.log(c17);
console.log(c18);
console.log(c19);
console.log(c20);
console.log(c21);
console.log(c22);
console.log(c23);
console.log(c24);
console.log(c25);
console.log(c26);
console.log(c27);
console.log(c28);
console.log(c29);
console.log(c30);
console.log(c31);
console.log(c32);
console.log(c33);
`, ['NaN', '0.5', '1.5', '-Infinity', 'NaN', '1', '1024', '10000000000', '-2147483648', '2', '4294967289', '5', '-6', 'x', '0', 'true', 'true', 'a12', '3a', 'b', '[ 0.5, 0.75 ]', '0.25', 'false', 'true', '-0', '0.30000000000000004', '[ [ 1 ], [ 2, 3 ] ]', 'v0.5', 'number', 'n', '9', '9007199254740991', '100000000000000000000n', '0n']],

  ['hold arrays, objects and arrows in constants', `
const half = 1 / 2;
const table = [1 / 4, half + 1, 2 ** 3];
const fs = [(n: number) => n || 2, (n: number) => n / 2];
const cfg = { ratio: 3 / 4, name: '' || 'none', flags: [!0, !''] };
const nested = [{ a: 'x' + 1 + 2 }];
const word = 'abc'[0] + 'abc'.length;
const both = 1 && 'yes';
const neg = -half;
function show(): void { console.log(half, table, fs[0](0), fs[1](3), cfg.ratio, cfg.name, cfg.flags, nested[0].a, word, both, neg); }
show();
console.log(half * 4, table[0]);
const rows = [{ id: 1 }, { id: 2 }];
console.log(rows.length, rows[1].id);
`, ['0.5 [ 0.25, 1.5, 8 ] 2 1.5 0.75 none [ true, true ] x12 a3 yes -0.5', '2 0.25', '2 2']],

];

describe.skipIf(!hasCompiler()).each<Mode>(['gc', 'ownership'])('Module constants (%s)', mode => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  it.each(programs)('should %s', (_, source, expected) => {
    expect(cpp.run(source, mode)).toEqual(expected);
  }, 120000);
});
