/**
 * Rest parameters: the arguments from that position on arrive as one array
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('Rest parameters in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should collect the arguments into an array', () => {
      expect(cpp.run(`
function sum(...xs: number[]): number {
  let total = 0;
  for (const x of xs) { total += x; }
  return total;
}
console.log(sum(1, 2, 3));
console.log(sum());
console.log(sum(5));
`, mode)).toEqual(['6', '0', '5']);
    });

    it('should leave the arguments before the rest parameter alone', () => {
      expect(cpp.run(`
function join(sep: string, ...parts: string[]): string {
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    if (i > 0) { out += sep; }
    out += parts[i];
  }
  return out;
}
console.log(join('-', 'a', 'b', 'c'));
console.log(join('-').length);
`, mode)).toEqual(['a-b-c', '0']);
    });

    it('should work for methods and constructors', () => {
      expect(cpp.run(`
class Bag {
  count: number;
  constructor(...items: number[]) { this.count = items.length; }
  add(...more: number[]): number { return this.count + more.length; }
}
const b = new Bag(1, 2, 3);
console.log(b.count);
console.log(b.add(4, 5));
`, mode)).toEqual(['3', '5']);
    });

    it('should leave library calls as they are', () => {
      expect(cpp.run(`
const xs: number[] = [];
xs.push(1);
console.log(Math.max(3, 9));
console.log(xs.length);
`, mode)).toEqual(['9', '1']);
    });

    it('should take several arguments in the library functions that allow them', () => {
      expect(cpp.run(`
const xs: number[] = [];
console.log(xs.push(1, 2, 3));
console.log(xs.unshift(7, 8));
console.log(xs.join(','));
console.log(Math.max(3, 9, 4));
console.log(Math.min(3, 9, 4, 1, 8));
console.log(Math.max(2));
console.log(Math.max(1, 5));
`, mode)).toEqual(['3', '5', '7,8,1,2,3', '9', '1', '2', '5']);
    });

    it('should push several values onto arrays of other types', () => {
      expect(cpp.run(`
const names: string[] = [];
names.push('a', 'b');
const flags: boolean[] = [];
flags.push(true, false, true);
console.log(names.join('+'));
console.log(flags.length);
`, mode)).toEqual(['a+b', '3']);
    });
  });
});
