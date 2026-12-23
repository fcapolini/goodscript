import { describe, it, expect } from 'vitest';
import { CppHarness } from './helpers/cpp.js';
const cpp = new CppHarness();
const t: Record<string,[string,string[]]> = {
  twice: [`function a(): number {\n  class Helper { n: number = 1; }\n  return new Helper().n;\n}\nfunction b(): string {\n  class Helper { s: string = 'x'; }\n  const h: Helper = new Helper();\n  return h.s;\n}\nconsole.log(a());\nconsole.log(b());`, ['1','x']],
  module: [`class Item { v: number = 5; }\nfunction f(): number {\n  class Item { v: number = 7; static make(): Item { return new Item(); } }\n  return Item.make().v;\n}\nconsole.log(new Item().v);\nconsole.log(f());`, ['5','7']],
};
describe.each(['gc','ownership'] as const)('Classes in functions that share a name, %s', (mode) => {
  for (const [name,[src,out]] of Object.entries(t)) it(name, () => { expect(cpp.run(src, mode)).toEqual(out); });
});
