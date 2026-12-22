/**
 * Namespaces in generated C++: their members are declarations of the module
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('Namespaces in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should call a function of a namespace', () => {
      expect(cpp.run(`
namespace Geometry {
  export function square(x: number): number { return x * x; }
  export const SIDES = 4;
}
console.log(Geometry.square(7));
console.log(Geometry.SIDES);
`, mode)).toEqual(['49', '4']);
    });

    it('should use classes, interfaces and enums of a namespace', () => {
      expect(cpp.run(`
namespace Shapes {
  export interface Named { name: string; }
  export enum Kind { Round, Flat }
  export class Circle {
    r: number;
    constructor(r: number) { this.r = r; }
    area(): number { return 3 * this.r * this.r; }
  }
}
const c: Shapes.Circle = new Shapes.Circle(2);
console.log(c.area());
console.log(Shapes.Kind.Flat);
const n: Shapes.Named = { name: 'x' };
console.log(n.name);
`, mode)).toEqual(['12', '1', 'x']);
    });

    it('should nest namespaces and let members call each other', () => {
      expect(cpp.run(`
namespace Outer {
  export function twice(x: number): number { return Inner.add(x, x); }
  export namespace Inner {
    export function add(a: number, b: number): number { return a + b; }
  }
}
console.log(Outer.twice(5));
console.log(Outer.Inner.add(1, 2));
`, mode)).toEqual(['10', '3']);
    });

    it('should reopen a namespace', () => {
      expect(cpp.run(`
namespace Util { export function a(): number { return 1; } }
namespace Util { export function b(): number { return Util.a() + 1; } }
console.log(Util.b());
`, mode)).toEqual(['2']);
    });
  });
});
