import { describe, it, expect } from 'vitest';
import { CppHarness } from './helpers/cpp.js';
const cpp = new CppHarness();
const t: Record<string,[string,string[]]> = {
  literal: [`const o = { a: 'q', b: [1, 2], c: true };\nconsole.log(JSON.stringify(o));\nconsole.log(JSON.stringify({ x: 1 }));`, ['{"a":"q","b":[1,2],"c":true}','{"x":1}']],
  nested: [`interface P { x: number; y: number }\nconst l: P[] = [{ x: 1, y: 2 }, { x: 3, y: 4 }];\nconsole.log(JSON.stringify(l));\nconst n = { p: l[0], tags: ['a'] };\nconsole.log(JSON.stringify(n));`, ['[{"x":1,"y":2},{"x":3,"y":4}]','{"p":{"x":1,"y":2},"tags":["a"]}']],
  klass: [`class U { name: string = 'bo'; age: number = 3; friend: U | null = null; }\nconst u = new U();\nconsole.log(JSON.stringify(u));\nu.friend = new U();\nconsole.log(JSON.stringify(u));`, ['{"name":"bo","age":3,"friend":null}','{"name":"bo","age":3,"friend":{"name":"bo","age":3,"friend":null}}']],
  map: [`const m = new Map<string, number>();\nm.set('a', 1);\nconsole.log(JSON.stringify(m));\nconsole.log(JSON.stringify([1, 2]));`, ['{"a":1}','[1,2]']],
  optional: [`interface Q { a: number; b?: string }\nconst q: Q = { a: 1 };\nconsole.log(JSON.stringify(q));`, ['{"a":1}']],
  inherit: [`class A { x: number = 1; }\nclass B extends A { y: number = 2; }\nconst a: A = new B();\nconsole.log(JSON.stringify(a));`, ['{"x":1,"y":2}']],
  union: [`const v: number | string = 'z';\nconsole.log(JSON.stringify(v));\nconst d = new Date(0);\nconsole.log(JSON.stringify(d));`, ['"z"','"1970-01-01T00:00:00.000Z"']],
};
describe.each(['gc','ownership'] as const)('JSON.stringify of objects, %s', (mode) => {
  for (const [name,[src,out]] of Object.entries(t)) it(name, () => { expect(cpp.run(src, mode)).toEqual(out); });
});
