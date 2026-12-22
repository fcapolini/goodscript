/**
 * An expression the compiler cannot translate is an error, never another value
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe('Expressions the compiler cannot translate', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());
  const generate = (source: string) => () => cpp.generate(source, 'gc');

  it.each([
    ['the index of a match', "const m = /b/.exec('abc'); const i = m!.index;", 'm!.index'],
    ['a spread of something that is not an array', 'const s = new Set<number>(); const b = [...s];', '...s'],
    ['a function expression', 'const f = function () { return 1; };', 'function'],
    ['a spread property of a call', 'function f() { return { x: 1 }; } const b = { ...f() };', '...f()'],
    ['a method in an object literal', 'const o = { f() { return 1; } };', 'f()'],
    ['yield* inside an expression', 'function* g(): Generator<number> { const r = yield* h(); } function* h(): Generator<number> { yield 1; }', 'yield* h()'],
    ['incrementing an array element', 'const a: number[] = [1]; const b = a[0]++;', 'a[0]++'],
  ])('should reject %s', (_, source, text) => {
    expect(generate(source)).toThrow(/main-gs\.ts:1:\d+: cannot compile/);
    expect(generate(source)).toThrow(text);
  });
});

describe.skipIf(!hasCompiler())('Increment and decrement in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should step a for loop', () => {
      expect(cpp.run(`
for (let i = 0; i < 3; i++) { console.log(i); }
for (let j = 2; j > 0; --j) { console.log(j); }
`, mode)).toEqual(['0', '1', '2', '2', '1']);
    });

    it('should give the old value after and the new value before', () => {
      expect(cpp.run(`
let k = 5;
const after = k++;
const before = ++k;
console.log(after);
console.log(before);
const down = k--;
console.log(down);
console.log(--k);
`, mode)).toEqual(['5', '7', '7', '5']);
    });

    it('should increment a field', () => {
      expect(cpp.run(`
class Counter {
  count: number = 0;
  add(): void { this.count++; ++this.count; }
}
const c = new Counter();
c.add();
console.log(c.count);
`, mode)).toEqual(['2']);
    });

    it('should accept shorthand properties', () => {
      expect(cpp.run(`
const x: number = 4;
const o = { x };
console.log(o.x);
`, mode)).toEqual(['4']);
    });
  });
});
