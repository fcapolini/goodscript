/**
 * ArrayLike<T>: an array, or a string read a character at a time
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('ArrayLike in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should take arrays and strings', () => {
      expect(cpp.run(`
function total(xs: ArrayLike<number>): number { let t = xs.length * 100; for (let i = 0; i < xs.length; i++) t += xs[i]; return t; }
function text(s: ArrayLike<string>): string { return s.length + ':' + s[0] + ':' + s[s.length - 1]; }
function pick<T>(xs: ArrayLike<T>, i: number): T { return xs[i]; }
function outer(xs: ArrayLike<string>): string { return text(xs); }
class Holder { items: ArrayLike<string> = 'hey'; }
function make(): ArrayLike<string> { return 'ok'; }
console.log(total([1, 2]), text('abc'), text(['z']), outer('q'));
console.log(pick([5, 6], 1), pick('xy', 0), pick<string>(['k'], 0));
console.log(new Holder().items[1], make().length, text(new Holder().items));
const view: ArrayLike<number> = [3, 4];
console.log(view.length, view[1], Array.from(view).join(','));
console.log(text('a€😀').length, make()[0]);
`, mode)).toEqual(['203 3:a:c 1:z:z 1:q:q', '6 x k', 'e 2 3:h:y', '2 4 3,4', '5 o']);
    });

    it('should find nothing past the end, or where there is none', () => {
      expect(cpp.run(`
function missing(xs: ArrayLike<number>): void { const v = xs[9]; console.log(v === undefined, xs[9], \`\${xs[9]}\`, xs[9] ?? -1); }
function maybe(xs?: ArrayLike<number> | null): number { return xs ? xs.length : -1; }
missing([1]);
console.log(maybe(), maybe(null), maybe([1, 2, 3]));
`, mode)).toEqual(['true undefined undefined -1', '-1 -1 3']);
    });
  });

  it('should refuse an object that only looks like an array', () => {
    expect(() => cpp.run(`
function size(xs: ArrayLike<number>): number { return xs.length; }
console.log(size({ length: 1, 0: 5 }));
`, 'gc')).toThrow('only an array or a string can be given as an ArrayLike');
  });
});
