/**
 * switch on numbers, strings and enums in generated C++
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('switch in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should switch on a number', () => {
      expect(cpp.run(`
function name(n: number): string {
  switch (n) { case 1: return 'one'; case 2: return 'two'; default: return 'many'; }
}
console.log(name(1)); console.log(name(2)); console.log(name(3)); console.log(name(1.5));
`, mode)).toEqual(['one', 'two', 'many', 'many']);
    });

    it('should switch on a string', () => {
      expect(cpp.run(`
function code(s: string): number {
  switch (s) { case 'a': return 1; case 'b': return 2; default: return 0; }
}
console.log(code('a')); console.log(code('b')); console.log(code('zz'));
`, mode)).toEqual(['1', '2', '0']);
    });

    it('should fall through from a case without break and leave at break', () => {
      expect(cpp.run(`
function run(n: number): void {
  switch (n) {
    case 1: console.log('one');
    case 2: console.log('two'); break;
    case 3: console.log('three');
    default: console.log('rest');
  }
}
run(1); console.log('-'); run(2); console.log('-'); run(3); console.log('-'); run(9);
`, mode)).toEqual(['one', 'two', '-', 'two', '-', 'three', 'rest', '-', 'rest']);
    });

    it('should share a body between cases and run a default that is not last', () => {
      expect(cpp.run(`
function run(n: number): string {
  let r = '';
  switch (n) {
    case 1: case 2: r = 'low'; break;
    default: r = 'other'; break;
    case 3: r = 'three'; break;
  }
  return r;
}
console.log(run(1)); console.log(run(2)); console.log(run(3)); console.log(run(7));
`, mode)).toEqual(['low', 'low', 'three', 'other']);
    });

    it('should declare variables in a case and switch on an enum', () => {
      expect(cpp.run(`
enum Color { Red, Green, Blue }
function f(c: Color): number {
  switch (c) {
    case Color.Red: { const x = 10; return x; }
    case Color.Green: { const x = 20; return x + 1; }
    default: return 0;
  }
}
console.log(f(Color.Red)); console.log(f(Color.Green)); console.log(f(Color.Blue));
`, mode)).toEqual(['10', '21', '0']);
    });

    it('should continue a loop from inside a switch', () => {
      expect(cpp.run(`
let total = 0;
for (let i = 0; i < 5; i++) {
  switch (i) { case 1: continue; case 3: break; default: total += i; }
  total += 100;
}
console.log(total);
`, mode)).toEqual(['406']);
    });
  });
});
