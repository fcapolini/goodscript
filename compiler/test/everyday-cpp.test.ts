import { describe, it, expect } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

const cpp = new CppHarness();

const cases: Record<string, [string, string[]]> = {
  'Object.keys and values of a map': [
    `const m: Record<string, number> = { a: 1, b: 2 };\nconsole.log(Object.keys(m).join(','));\nconsole.log(Object.values(m).length);`,
    ['a,b', '2'],
  ],
  'Object.entries of a Map': [
    // (a Map has no properties of its own: what it holds is given by m.entries())
    `const m = new Map<string, number>();\nm.set('a', 1);\nfor (const [k, v] of Object.entries(m)) console.log(k, v);\nconsole.log(Object.entries(m).length, m.size);`,
    ['0 1'],
  ],
  'Object.keys and values of an object': [
    `const o = { a: 1, b: 2 };\nconsole.log(Object.keys(o).join(','));\nconsole.log(Object.values(o).join(','));`,
    ['a,b', '1,2'],
  ],
  'Object.entries of an object': [
    `const o = { a: 1, b: 2 };\nfor (const [k, v] of Object.entries(o)) console.log(k + v);`,
    ['a1', 'b2'],
  ],
  'Math.max of a spread array': [
    `const xs = [1, 5, 3];\nconsole.log(Math.max(...xs));\nconsole.log(Math.min(...xs));`,
    ['5', '1'],
  ],
  'a readonly array': [
    `function s(xs: readonly number[]): number { return xs.reduce((a, b) => a + b, 0); }\nconsole.log(s([1, 2]));`,
    ['3'],
  ],
  'private names': [
    `class C { #n: number = 1; static #total: number = 0;\n  inc(): number { this.#n++; C.#total += 2; return this.#n + C.#total; }\n  #secret(): number { return 7; }\n  reveal(): number { return this.#secret(); } }\nconst c = new C();\nconsole.log(c.inc());\nconsole.log(c.reveal());`,
    ['4', '7'],
  ],
  'a union of literals': [
    `type Dir = 'up' | 'down';\nfunction f(d: Dir): number { return d === 'up' ? 1 : -1; }\nconsole.log(f('down'));\nlet x: 'a' | 'b' | null = null;\nconsole.log(x === null);`,
    ['-1', 'true'],
  ],
  'a union of literals of two types': [
    `function f(d: 1 | 2 | 'x'): string { return typeof d === 'string' ? 's' : 'n'; }\nconsole.log(f('x') + f(2));`,
    ['sn'],
  ],
  'an error of the program\'s own': [
    `class MyErr extends Error { code: number = 3; constructor(m: string) { super(m); } }\nfunction f(): void { throw new MyErr('boom'); }\ntry { f(); } catch (e) { console.log('caught'); }`,
    ['caught'],
  ],
  'the message of an error of the program\'s own': [
    `class MyErr extends Error { constructor(m: string) { super(m); } describe(): string { return 'E:' + this.message; } }\ntry { throw new MyErr('boom'); } catch (e) { console.log((e as Error).message); }\nconst m = new MyErr('x');\nconsole.log(m.describe());\nconsole.log(m.message);`,
    ['boom', 'E:x', 'x'],
  ],
  'instanceof of an error of the program\'s own': [
    `class NotFound extends Error { id: number = 7; constructor(m: string) { super(m); } }\nfunction f(): void { throw new NotFound('nf'); }\ntry { f(); } catch (e) { if (e instanceof NotFound) { console.log('nf', e.id, e.message); } else { console.log('other'); } }`,
    ['nf 7 nf'],
  ],
  'the statics of Number': [
    `console.log(Number.isInteger(3), Number.isNaN(0 / 0), Number.MAX_SAFE_INTEGER > 1, Number.isFinite(2));\nconst x = 255;\nconsole.log(x.toString(16));`,
    ['true true true true', 'ff'],
  ],
};

describe.each(['gc', 'ownership'] as const)('Everyday programs, %s', (mode) => {
  for (const [name, [source, output]] of Object.entries(cases)) {
    it(`should run ${name}`, () => { expect(cpp.run(source, mode)).toEqual(output); });
  }
});
