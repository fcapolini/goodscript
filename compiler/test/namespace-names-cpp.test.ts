import { describe, it, expect } from 'vitest';
import { CppHarness } from './helpers/cpp.js';
const cpp = new CppHarness();
const t: Record<string,[string,string[]]> = {
  vars: [`namespace A { export const x = 1; export function f(): number { return x + 1; } }\nnamespace B { export const x = 10; export function f(): number { return x + 2; } }\nconsole.log(A.x + B.x);\nconsole.log(A.f());\nconsole.log(B.f());`, ['11','2','12']],
  classes: [`namespace A { export class P { n: number = 1; } }\nnamespace B { export class P { n: number = 2; } }\nconst a = new A.P();\nconst b: B.P = new B.P();\nconsole.log(a.n + b.n);`, ['3']],
  reopened: [`namespace M { export function g(): number { return 2; } }
namespace M { export function h(): number { return g() + 1; } }
console.log(M.g() + M.h());`, ['5']],
  module: [`class Item { v: number = 5; }\nnamespace N { export class Item { v: number = 6; } }\nconsole.log(new Item().v);\nconsole.log(new N.Item().v);`, ['5','6']],
};
describe.each(['gc','ownership'] as const)('Namespaces that declare the same name, %s', (mode) => {
  for (const [name,[src,out]] of Object.entries(t)) it(name, () => { expect(cpp.run(src, mode)).toEqual(out); });
});
