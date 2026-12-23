/**
 * Default values for parameters, `typeof` as a value (also of a union), type predicates, the truth of a
 * union, and `index` and `input` of a regular expression match, in generated C++
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('Defaults, typeof and matches in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  const groups: Record<string, Record<string, [string, string[]]>> = {
    'default values': {
num: [`function f(n: number = 5): number { return n * 2; }\nconsole.log(f()); console.log(f(2));`, ['10','4']],
inferred: [`function f(n = 5, s = 'x'): string { return s + n; }\nconsole.log(f()); console.log(f(1)); console.log(f(1,'y'));`, ['x5','x1','y1']],
after: [`function f(a: number, b: number = a + 1): number { return a * 100 + b; }\nconsole.log(f(1)); console.log(f(1, 7));`, ['102','107']],
method: [`class C { k: number = 3; m(n: number = 4): number { return n + this.k; } }\nconst c = new C(); console.log(c.m()); console.log(c.m(1));`, ['7','4']],
ctor: [`class C { v: number; constructor(v: number = 9) { this.v = v; } }\nconsole.log(new C().v); console.log(new C(2).v);`, ['9','2']],
reassign: [`function f(n: number = 1): number { n = n + 1; return n; }\nconsole.log(f()); console.log(f(5));`, ['2','6']],
obj: [`class P { x: number = 1; }\nfunction f(p: P = new P()): number { return p.x; }\nconsole.log(f());`, ['1']],
arrow: [`const g = (n: number = 2): number => { return n * 3; };\nconsole.log(g()); console.log(g(1));`, ['6','3']],
bool: [`function f(b: boolean = true): string { return b ? 'y' : 'n'; }\nconsole.log(f()); console.log(f(false));`, ['y','n']],
    },
    'typeof': {
    prim: [`console.log(typeof 5); console.log(typeof 'a'); console.log(typeof true);\nconst f = (): number => 1;\nconsole.log(typeof f);`, ['number','string','boolean','function']],
    sw: [`function f(v: string | number | boolean): string {\n switch (typeof v) {\n case 'string': return 's' + v;\n case 'number': return 'n' + v;\n default: return 'other';\n }\n}\nconsole.log(f('a')); console.log(f(2)); console.log(f(true));`, ['sa','n2','other']],
    uni: [`function f(v: string | number): string { return typeof v; }\nconsole.log(f('a')); console.log(f(1));`, ['string','number']],
    },
    'guards and truth': {
    guard: [`function isStr(v: string | number): v is string { return typeof v === 'string'; }\nfunction f(v: string | number): string { if (isStr(v)) { return 's' + v.length; } return 'n' + v; }\nconsole.log(f('abc')); console.log(f(4));`, ['s3','n4']],
    truthy: [`function f(v: string | number | null): string { if (v) { return typeof v === 'string' ? 's' : 'n'; } return 'none'; }\nconsole.log(f('a')); console.log(f(3)); console.log(f(null));`, ['s','n','none']],
    truthy2: [`function f(v: string | number): string { if (!v) { return 'falsy'; } return 'truthy'; }\nconsole.log(f('')); console.log(f(0)); console.log(f('a')); console.log(f(2));`, ['falsy','falsy','truthy','truthy']],
    base: [`class A { n: number = 1; }\nclass B extends A { m: number = 2; }\nfunction f(v: A | string): string { if (v instanceof A) { return 'a' + v.n; } return v; }\nconsole.log(f(new B())); console.log(f('s'));`, ['a1','s']],
    narrowfn: [`function f(v: string | number | null): number { if (v === null) return -1; if (typeof v === 'string') return v.length; return v; }\nconsole.log(f(null)); console.log(f('ab')); console.log(f(7));`, ['-1','2','7']],
    },
    'arrows and subunions': {
      arrowdef: [`const g = (n: number = 2): number => n * 3;\nconsole.log(g()); console.log(g(1));`, ['6','3']],
      subs: [`class Animal { n: number = 0; }\nclass Cat extends Animal { c: number = 1; }\nclass Dog extends Animal { d: number = 2; }\nclass Rock { r: number = 9; }\nfunction f(v: Cat | Dog | Rock): number { if (v instanceof Animal) { return v.n + 10; } return v.r; }\nconsole.log(f(new Cat())); console.log(f(new Dog())); console.log(f(new Rock()));`, ['10','10','9']],
      subset: [`function show(v: string | number): string { return typeof v === 'string' ? 's' + v : 'n' + v; }\nfunction f(v: string | number | boolean): string { if (typeof v !== 'boolean') { return show(v); } return 'b'; }\nconsole.log(f('a')); console.log(f(2)); console.log(f(true));`, ['sa','n2','b']],
      subsetnull: [`function show(v: string | number): string { return typeof v === 'string' ? 's' + v : 'n' + v; }\nfunction f(v: string | number | null): string { if (v !== null) { return show(v); } return 'null'; }\nconsole.log(f('a')); console.log(f(2)); console.log(f(null));`, ['sa','n2','null']],
    },
    'tuple rest elements': {
      rest: [`const t: [number, ...string[]] = [1, 'a', 'b'];\nconsole.log(t[0]); console.log(t[1]); console.log(t[2]);`, ['1','a','b']],
      none: [`const t: [string, ...number[]] = ['x'];\nconsole.log(t[0]);`, ['x']],
      destr: [`const t: [number, ...string[]] = [5, 'p', 'q'];\nconst [a, ...rest] = t;\nconsole.log(a); console.log(rest.join('-'));`, ['5','p-q']],
      destr2: [`const t: [number, ...string[]] = [5, 'p', 'q'];\nconst [a, b, c] = t;\nconsole.log(a + b + c);`, ['5pq']],
      param: [`function f(t: [string, ...number[]]): number { return t[1] + t[2]; }\nconsole.log(f(['a', 1, 2]));`, ['3']],
    },
    'match groups by name': {
      groups: [`const m = /(?<y>\\d+)-(?<mo>\\d+)/.exec('on 2024-05 ok');\nconsole.log(m!.groups!.y); console.log(m!.groups!.mo); console.log(m!.groups!['y']);`, ['2024','05','2024']],
      opt: [`const m = /(?<w>\\w+)@/.exec('bob@x');\nif (m !== null) { console.log(m.groups?.w); }`, ['bob']],
      all: [`let out = '';\nfor (const m of 'a1 b2'.matchAll(/(?<l>[a-z])(?<d>\\d)/g)) { out += m.groups!.l + m.groups!.d + ';'; }\nconsole.log(out);`, ['a1;b2;']],
    },
    'match index and input': {
    idx: [`const m = /(\\d+)-(\\w+)/.exec('ab 12-cd 7-e');\nif (m !== null) { console.log(m.index); console.log(m.input); console.log(m[0]); }`, ['3','ab 12-cd 7-e','12-cd']],
    loop: [`const re = /\\d/g;\nconst s = 'a1b22';\nlet m = re.exec(s);\nlet out = '';\nwhile (m !== null) { out += m.index + ','; m = re.exec(s); }\nconsole.log(out);`, ['1,3,4,']],
    nonnull: [`const m = 'xyz'.match(/y/)!;\nconsole.log(m.index);`, ['1']],
    },
  };

  describe.each(['gc', 'ownership'] as const)('%s', (mode) => {
    for (const [group, cases] of Object.entries(groups)) {
      for (const [name, [source, expected]] of Object.entries(cases)) {
        it(`should run ${group}: ${name}`, () => {
          expect(cpp.run(source, mode)).toEqual(expected);
        });
      }
    }
  });
});
