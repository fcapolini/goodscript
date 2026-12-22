/**
 * BigInt in generated C++: integers of any size
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('BigInt in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should add, subtract and multiply beyond 64 bits', () => {
      expect(cpp.run(`
const a: bigint = 123456789012345678901234567890n;
const b: bigint = 987654321098765432109876543210n;
console.log((a + b).toString());
console.log((b - a).toString());
console.log((a * b).toString());
console.log((a - b).toString());
`, mode)).toEqual([
        '1111111110111111111011111111100',
        '864197532086419753208641975320',
        '121932631137021795226185032733622923332237463801111263526900',
        '-864197532086419753208641975320',
      ]);
    });

    it('should divide toward zero and keep the sign of the dividend in the remainder', () => {
      expect(cpp.run(`
const a = 1000000000000000000000n;
console.log((a / 7n).toString());
console.log((a % 7n).toString());
console.log((-7n / 2n).toString());
console.log((-7n % 2n).toString());
console.log((7n / -2n).toString());
`, mode)).toEqual(['142857142857142857142', '6', '-3', '-1', '-3']);
    });

    it('should raise to a power and compute a factorial', () => {
      expect(cpp.run(`
console.log((2n ** 100n).toString());
function factorial(n: bigint): bigint { return n <= 1n ? 1n : n * factorial(n - 1n); }
console.log(factorial(30n).toString());
`, mode)).toEqual(['1267650600228229401496703205376', '265252859812191058636308480000000']);
    });

    it('should compare, negate and test equality', () => {
      expect(cpp.run(`
const a = 5n; const b = -5n;
console.log(a > b); console.log(a < b); console.log(a === 5n); console.log(a !== b); console.log((-b).toString());
console.log(a >= 5n); console.log(b <= -6n);
`, mode)).toEqual(['true', 'false', 'true', 'true', '5', 'true', 'false']);
    });

    it('should convert from and to numbers and text', () => {
      expect(cpp.run(`
const n = BigInt(12345);
console.log(n.toString());
console.log(Number(n * 2n));
console.log(BigInt('98765432109876543210').toString());
console.log('value ' + n);
console.log(\`got \${n}\`);
`, mode)).toEqual(['12345', '24690', '98765432109876543210', 'value 12345', 'got 12345']);
    });

    it('should print like Node, with an n, and report its type', () => {
      expect(cpp.run(`
console.log(42n);
console.log(typeof 42n);
`, mode)).toEqual(['42n', 'bigint']);
    });

    it('should work with loops, compound assignment and increments', () => {
      expect(cpp.run(`
let total = 0n;
for (let i = 1n; i <= 5n; i++) { total += i * i; }
console.log(total.toString());
total *= 1000000000000n;
console.log(total.toString());
`, mode)).toEqual(['55', '55000000000000']);
    });

    it('should combine bits like JavaScript, negative numbers included', () => {
      expect(cpp.run(`
console.log((12n & 10n).toString());
console.log((12n | 10n).toString());
console.log((12n ^ 10n).toString());
console.log((-12n & 10n).toString());
console.log((-12n | 10n).toString());
console.log((-12n ^ -10n).toString());
console.log(((1n << 100n) | 5n).toString());
console.log((((1n << 100n) | 5n) & 7n).toString());
`, mode)).toEqual(['8', '14', '6', '0', '-2', '2', '1267650600228229401496703205381', '5']);
    });

    it('should shift', () => {
      expect(cpp.run(`
console.log((1n << 70n).toString());
console.log(((1n << 70n) >> 68n).toString());
console.log((-5n >> 1n).toString());
`, mode)).toEqual(['1180591620717411303424', '4', '-3']);
    });
  });
});
