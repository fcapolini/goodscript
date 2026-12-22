/**
 * Operators and statements that were once not supported: **, bitwise, ??=, do-while and labels
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('More operators in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should raise to a power', () => {
      expect(cpp.run(`
const a: number = 2;
let b: number = 3;
b **= 2;
console.log(a ** 10);
console.log(b);
console.log(2 ** 0.5 > 1.41);
`, mode)).toEqual(['1024', '9', 'true']);
    });

    it('should apply the bitwise operators to 32-bit integers', () => {
      expect(cpp.run(`
const a: number = 12;
const b: number = 10;
console.log(a & b);
console.log(a | b);
console.log(a ^ b);
console.log(~a);
console.log(a << 2);
console.log(-16 >> 2);
console.log(-1 >>> 0);
console.log(1 << 31);
console.log(4294967297 | 0);
let c: number = 5;
c |= 2; c &= 6; c ^= 1; c <<= 3; c >>= 1; c >>>= 1;
console.log(c);
`, mode)).toEqual(['8', '14', '6', '-13', '48', '-4', '4294967295', '-2147483648', '1', '14']);
    });

    it('should assign when a value is missing or false', () => {
      expect(cpp.run(`
let a: number | null = null;
a ??= 5;
a ??= 9;
let ok: boolean = false;
ok ||= true;
let both: boolean = true;
both &&= false;
console.log(a);
console.log(ok);
console.log(both);
`, mode)).toEqual(['5', 'true', 'false']);
    });

    it('should run a do-while loop at least once, and continue to its test', () => {
      expect(cpp.run(`
let n: number = 10;
do { console.log(n); n++; } while (n < 3);
let i: number = 0;
let sum: number = 0;
do {
  i++;
  if (i === 2) { continue; }
  sum += i;
} while (i < 4);
console.log(sum);
`, mode)).toEqual(['10', '8']);
    });

    it('should break and continue to a label', () => {
      expect(cpp.run(`
let found: string = '';
outer: for (let i = 0; i < 3; i++) {
  for (let j = 0; j < 3; j++) {
    if (j === 1) { continue outer; }
    if (i === 2) { break outer; }
    found += i + ':' + j + ' ';
  }
}
console.log(found);
let k: number = 0;
loop: while (true) {
  k++;
  const doubled = k * 2;
  for (const x of [1, 2, 3]) { if (x === 2 && k === 3) { break loop; } }
  if (doubled > 100) { break; }
}
console.log(k);
`, mode)).toEqual(['0:0 1:0 ', '3']);
    });
  });
});
