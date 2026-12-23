import { describe, it, expect } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

const cpp = new CppHarness();

const cases: Record<string, [string, string[]]> = {
  'an optional object read with ?.': [`const o: { a?: { b: number } } = {};\nconsole.log(o.a?.b ?? -1);\nconst p: { a?: { b: number } } = { a: { b: 5 } };\nconsole.log(p.a?.b ?? -1);\nif (p.a !== undefined) console.log(p.a.b);`, ['-1','5','5']],
  'an object that may be null': [`interface P { x: number }\nfunction f(p: P | null): number { return p === null ? 0 : p.x; }\nconsole.log(f(null), f({ x: 3 }));`, ['0 3']],
  'an object that may be undefined, returned': [`function find(xs: { n: number }[], n: number): { n: number } | undefined { for (const x of xs) if (x.n === n) return x; return undefined; }\nconst r = find([{ n: 1 }], 1);\nconsole.log(r !== undefined ? r.n : -1);\nconsole.log(find([], 2) === undefined);`, ['1','true']],
  'String(x)': [`console.log(String(5) + String(true) + String('a'));`, ['5truea']],
  'Number(x) and +text': [`console.log(Number('12') + 1, +'3.5', Number(' 7 '), Number('x') !== Number('x'), Number(true));`, ['13 3.5 7 true 1']],
  'Boolean(x)': [`console.log(Boolean(0), Boolean('a'), Boolean(''), Boolean(2));`, ['false true false true']],
  'timers and a self-clearing interval': [`setTimeout(() => console.log('b'), 90);\nsetTimeout(() => console.log('a'), 10);\nfunction go(): void { let n = 0; const id = setInterval(() => { n++; console.log('i' + n); if (n === 2) clearInterval(id); }, 30); }\ngo();\nconst gone = setTimeout(() => console.log('never'), 10);\nclearTimeout(gone);\nconsole.log('start');`, ['start','a','i1','i2','b']],
  'Array.from, Array.of, Array.isArray and the keys of a map': [`console.log(Array.from([1, 2], x => x * 2).join());\nconsole.log(Array.from(new Set([1, 1, 2])).length);\nconsole.log(Array.of(1, 2).length, Array.isArray([1]), Array.isArray('x'));\nconst m = new Map([['a', 1]]);\nconsole.log([...m.keys()].join(), Array.from(m.values()).join());`, ['2,4','2','2 true false','a 1']],
  'a tuple spread into the arguments': [`function add(a: number, b: number): number { return a + b; }\nconst args: [number, number] = [1, 2];\nconsole.log(add(...args));`, ['3']],
  'codePointAt': [`console.log('A'.codePointAt(0), '😀'.codePointAt(0));`, ['65 128512']],
  'an interface that extends another': [
    `interface A { a: number }\ninterface B extends A { b: number }\nconst x: B = { a: 1, b: 2 };\nconsole.log(x.a + x.b);\nfunction f(v: B): number { return v.a * v.b; }\nconsole.log(f(x));`,
    ['3', '2'],
  ],
  'a Map made from its entries': [
    `const m = new Map([['a', 1], ['b', 2]]);\nconsole.log(m.size, m.get('b'));`,
    ['2 2'],
  ],
};

describe.each(['gc', 'ownership'] as const)('Third round of everyday programs, %s', (mode) => {
  for (const [name, [source, output]] of Object.entries(cases)) {
    it(`should run ${name}`, () => { expect(cpp.run(source, mode)).toEqual(output); });
  }
});
