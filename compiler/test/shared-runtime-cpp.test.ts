/**
 * Array, Map, Set and JSON run on one shared implementation in both memory modes
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('Shared collections runtime', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should give new Array(n) a length of n', () => {
      expect(cpp.run(`
const a: number[] = new Array(3);
console.log(a.length);
a.push(7);
console.log(a.length);
`, mode)).toEqual(['3', '4']);
    });

    it('should hold booleans', () => {
      expect(cpp.run(`
const flags: boolean[] = [];
flags.push(true);
flags.push(false);
flags.push(true);
console.log(flags.length);
console.log(flags[1]);
console.log(flags.indexOf(true));
`, mode)).toEqual(['3', 'false', '0']);
    });

    it('should search and join arrays', () => {
      expect(cpp.run(`
const xs = [5, 6, 7];
console.log(xs.indexOf(7));
console.log(xs.indexOf(9));
console.log(xs.join('-'));
`, mode)).toEqual(['2', '-1', '5-6-7']);
    });

    it('should stringify array literals passed straight to JSON.stringify', () => {
      expect(cpp.run(`
console.log(JSON.stringify([1.5, 2]));
console.log(JSON.stringify(['a', 'b']));
console.log(JSON.stringify([true, false]));
`, mode)).toEqual(['[1.5,2]', '["a","b"]', '[true,false]']);
    });

    it('should write numbers in JSON the way JavaScript does', () => {
      expect(cpp.run(`
console.log(JSON.stringify(0.1 + 0.2));
console.log(JSON.stringify(1));
const nums: number[] = [1.5, 2];
const names: string[] = ['a', 'b'];
console.log(JSON.stringify(nums));
console.log(JSON.stringify(names));
`, mode)).toEqual(['0.30000000000000004', '1', '[1.5,2]', '["a","b"]']);
    });
  });
});
