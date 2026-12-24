/**
 * `x?.y` where TypeScript already knows x is there, after a null check or by its type:
 * redundant, and ordinary TypeScript
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('?. on what is known to be there, in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should read an object after a null check', () => {
      expect(cpp.run(`
interface P { s: string; xs: number[]; inner?: { v: number } }
function f(k: number): P | null { if (k > 0) return { s: 'a', xs: [k] }; return null; }
const o = f(7);
if (o !== null) console.log(o?.s.length, o?.xs[0], o?.xs?.length, o.inner?.v);
`, mode)).toEqual(['1 7 1 undefined']);
    });

    it('should read a string, an array, a map and a function after a null check', () => {
      expect(cpp.run(`
const s: string | null = 'hi';
if (s !== null) console.log(s?.length, s?.toUpperCase());
const a: number[] | null = [1, 2];
if (a !== null) console.log(a?.length, a?.[1], a?.join(','));
const m: Map<string, number> | null = new Map<string, number>();
if (m !== null) { m?.set('a', 1); console.log(m?.get('a'), m?.size); }
const g: ((x: number) => number) | null = x => x + 1;
if (g !== null) console.log(g?.(1));
`, mode)).toEqual(['2 HI', '2 2 1,2', '1 1', '2']);
    });

    it('should read a string and an array that cannot be null', () => {
      expect(cpp.run(`
const a: number[] = [1];
const s: string = 'xy';
console.log(a?.length, a?.[0], s?.length);
`, mode)).toEqual(['1 1 2']);
    });

    it('should still test what a function has set to null since the check', () => {
      expect(cpp.run(`
interface Q { n: number }
let q: Q | null = { n: 1 };
function drop(): void { q = null; }
if (q !== null) { drop(); console.log(q?.n); }
console.log('still here');
`, mode)).toEqual(['0', 'still here']);
    });
  });
});
