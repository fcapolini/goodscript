import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

/** Whole numbers are written by a path of their own; the lines expected are Node's */
describe.each(['gc', 'ownership'] as const)('the text of a number (%s)', mode => {
  const harness = new CppHarness();
  afterAll(() => harness.dispose());

  it('is as JavaScript writes it, whole or not', () => {
    expect(harness.run(`const values: number[] = [0, -0, 1, -1, 42, 1000000, -2147483648, 4294967296, 9007199254740991,
  9007199254740992, -9007199254740992, 9007199254740994, 1e20, 1e21, -1e21, 1.5, -0.5, 0.1 + 0.2,
  1e-6, 1e-7, 123456789.125, 1 / 0, -1 / 0, 0 / 0];
for (const v of values) { console.log(\`\${v}|\` + v.toString() + '|' + String(v)); }
for (let i: integer = -3; i < 3; i = i + 1) { console.log(\`i=\${i}\`); }
const big: integer53 = 9007199254740991;
console.log(\`\${big}\`);
`, mode)).toEqual([
      "0|0|0",
      "0|0|0",
      "1|1|1",
      "-1|-1|-1",
      "42|42|42",
      "1000000|1000000|1000000",
      "-2147483648|-2147483648|-2147483648",
      "4294967296|4294967296|4294967296",
      "9007199254740991|9007199254740991|9007199254740991",
      "9007199254740992|9007199254740992|9007199254740992",
      "-9007199254740992|-9007199254740992|-9007199254740992",
      "9007199254740994|9007199254740994|9007199254740994",
      "100000000000000000000|100000000000000000000|100000000000000000000",
      "1e+21|1e+21|1e+21",
      "-1e+21|-1e+21|-1e+21",
      "1.5|1.5|1.5",
      "-0.5|-0.5|-0.5",
      "0.30000000000000004|0.30000000000000004|0.30000000000000004",
      "0.000001|0.000001|0.000001",
      "1e-7|1e-7|1e-7",
      "123456789.125|123456789.125|123456789.125",
      "Infinity|Infinity|Infinity",
      "-Infinity|-Infinity|-Infinity",
      "NaN|NaN|NaN",
      "i=-3",
      "i=-2",
      "i=-1",
      "i=0",
      "i=1",
      "i=2",
      "9007199254740991",
    ]);
  }, 120000);
});
