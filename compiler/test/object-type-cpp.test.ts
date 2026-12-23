/**
 * The type `object`: any object of the program's, kept and asked about at run time.
 * The expected lines are those Node prints for the same program.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const programs: Array<[string, string, string[]]> = [
  ['write what an object holds', `
class P { constructor(public n: number) {} toString(): string { return 'P' + this.n; } }
interface I { a: number }
function f(o: object): string { return String(o); }
const i: I = { a: 1 };
console.log(f(i), f(new P(2)), f([1, 2]), f({ z: 's' }), f(new Map<string, number>()));
function g(o: object): void { console.log(o); console.log(JSON.stringify(o)); }
g(i); g(new P(3)); g([1, 2]);
`, ['[object Object] P2 1,2 [object Object] [object Map]', '{ a: 1 }', '{"a":1}', 'P { n: 3 }', '{"n":3}', '[ 1, 2 ]', '[1,2]']],
  ['ask an object which class it is of, and compare it', `
class P { constructor(public n: number) {} }
class Q {}
function f(o: object): number { if (o instanceof P) return o.n; return -1; }
console.log(f(new P(7)), f(new Q()), f([1]));
const p = new P(1); const list: object[] = [p, { a: 1 }, [2]]; list.push(new Q());
console.log(list.length, list[0] === p, list[0] === list[1], list.indexOf(p), list.includes(p));
const seen = new Set<object>(); seen.add(p); seen.add(p); console.log(seen.size, seen.has(p));
function opt(o?: object): boolean { return o === undefined; }
console.log(opt(), opt(p));
let v: object | null = null; console.log(v === null); v = p; console.log(v !== null, typeof v);
function id(o: object): object { return o; }
console.log(id(p) === p);
`, ['7 -1 -1', '4 true false 0 true', '1 true', 'true false', 'true', 'true object', 'true']],
  ['keep an object in a field', `
function f(o: object): string { return String(o); }
console.log(f({}), f({ n: 1 }));
class C { last: object; constructor(o: object) { this.last = o; } set(o: object): void { this.last = o; } }
const c = new C({ a: 1 }); c.set([1]); console.log(c.last);
`, ['[object Object] [object Object]', '[ 1 ]']],
  ['narrow and assert an object, by class and base class', `
class Shape { area(): number { return 0; } }
class Square extends Shape { constructor(public s: number) { super(); } area(): number { return this.s * this.s; } }
class Circle extends Shape {}
const things: object[] = [new Square(3), new Circle(), { x: 1 }];
for (const t of things) {
  if (t instanceof Shape) console.log('shape', t.area()); else console.log('other', t);
  console.log(t instanceof Square, t instanceof Circle);
}
const first = things[0] as Square; console.log(first.s);
const m = new Map<string, object>(); m.set('a', new Square(2)); const got = m.get('a');
console.log(got instanceof Square ? got.s : 'no', things);
const data: object[] = [[1, 2], { x: 5 }];
const nums = data[0] as number[]; const point = data[1] as { x: number }; console.log(nums.length, point.x);
`, ['shape 9', 'true false', 'shape 0', 'false true', 'other { x: 1 }', 'false false', '3', '2 [ Square { s: 3 }, Circle {}, { x: 1 } ]', '2 5']],
  ['pass objects through generics, arrays and interfaces', `
function count<T extends object>(xs: T[]): number { return xs.length; }
console.log(count([{ a: 1 }]));
class Box { items: object[] = []; add(o: object): object { this.items.push(o); return o; } }
const b = new Box(); const k = { k: 1 }; console.log(b.add(k) !== null, b.items.length, b.items, JSON.stringify(b.items), \`\${b.items}\`);
interface H { owner: object; spare?: object }
const h: H = { owner: [1] }; console.log(h.owner, h.spare === undefined);
function pick(o: object | null): string { if (o === null) return 'none'; if (!o) return 'never'; return String(o); }
console.log(pick(null), pick(k));
const xs = [1]; const held: object = xs; console.log(held === xs, held);
function maybe(i: number): object { const all: object[] = [k]; return all[i]; }
console.log(maybe(0));
`, ['1', 'true 1 [ { k: 1 } ] [{"k":1}] [object Object]', '[ 1 ] true', 'none [object Object]', 'true [ 1 ]', '{ k: 1 }']],
];

describe.skipIf(!hasCompiler()).each<Mode>(['gc', 'ownership'])('The type object (%s)', mode => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  it.each(programs)('should %s', (_, source, expected) => {
    expect(cpp.run(source, mode)).toEqual(expected);
  }, 120000);

  it.each([
    ['in', "console.log('a' in o);", /in cannot ask an object/],
    ['Array.isArray', 'console.log(Array.isArray(o));', /Array.isArray cannot ask an object/],
  ])('should refuse %s of an object', (_, use, message) => {
    expect(() => cpp.generate(`const o: object = [1]; ${use}`, mode)).toThrow(message);
  });
});
