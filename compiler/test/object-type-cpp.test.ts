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
  ['list the keys of an object, and find what is in it', `
class P { x = 1; y: number | null = null; hi(): void {} }
class Q extends P { z = 'q'; #h = 1; more(): void {} }
interface I { a: number; b?: string }
function show(o: object): void { console.log(Object.keys(o), 'x' in o, 'a' in o, 'hi' in o, 'b' in o); }
const i: I = { a: 1 }; const j: I = { a: 1, b: '' };
show(new P()); show(new Q()); show(i); show(j); show({ x: 1, a: 2 }); show({});
show([7, 8]); show(new Map<string, number>()); show(new Set<number>());
const rec: { [k: string]: number } = { a: 1, x: 2 }; show(rec);
const held: object = rec; console.log(String(held), Object.keys(held).length);
const t: [number, string] = [1, 'a']; show(t);
`, ['[ \'x\', \'y\' ] true false true false', '[ \'x\', \'y\', \'z\' ] true false true false', '[ \'a\' ] false true false false', '[ \'a\', \'b\' ] false true false true', '[ \'x\', \'a\' ] true true false false', '[] false false false false', '[ \'0\', \'1\' ] false false false false', '[] false false false false', '[] false false false false', '[ \'a\', \'x\' ] true true false false', '[object Object] 2', '[ \'0\', \'1\' ] false false false false']],
  ['ask by a name that is only known when it runs', `
class P { toString(): string { return 'P'; } }
const o: object = { a: 1, f: 2 };
for (const k of ['a', 'f', 'z', 'toString']) console.log(k, k in o);
console.log('a' in o && 'f' in o, !('z' in o));
interface Named { name(): string }
class N implements Named { id = 3; name(): string { return 'n'; } }
const n: Named = new N(); const held: object = n;
console.log(Object.keys(held), 'name' in held, 'id' in held, held instanceof N);
const list: object[] = [new N(), { q: 1 }];
console.log(list.map(x => Object.keys(x).join('+')));
function maybe(o?: object): number { return o ? Object.keys(o).length : -1; }
console.log(maybe(), maybe({ a: 1, b: 2 }));
`, ['a true', 'f true', 'z false', 'toString true', 'true true', '[ \'id\' ] true true true', '[ \'id\', \'q\' ]', '-1 2']],
  ['call toString of an object', `
class P { toString(): string { return 'P!'; } }
const o: object = new P(); const q: object = { a: 1 };
console.log(o.toString(), q.toString(), 'a' in q ? String((q as { a: number }).a) : '-');
`, ['P! [object Object] 1']],
  ['list and write a field that holds null, and not one left out', `
interface I { a: number | null; b?: string; c: string | null }
const i: I = { a: null, c: 'x' }; const j: I = { a: 1, b: 'y', c: null };
console.log(i, j); console.log(JSON.stringify(i), JSON.stringify(j));
function show(o: object): void { console.log(Object.keys(o), 'a' in o, 'b' in o); }
show(i); show(j);
`, ['{ a: null, c: \'x\' } { a: 1, b: \'y\', c: null }', '{"a":null,"c":"x"} {"a":1,"b":"y","c":null}', '[ \'a\', \'c\' ] true false', '[ \'a\', \'b\', \'c\' ] true true']],
  ['give the values and entries of an object', `
class P { x = 1; s = 'p'; }
function show(o: object): void {
  const vs = Object.values(o); console.log(vs, vs.length, JSON.stringify(vs));
  for (const [k, v] of Object.entries(o)) console.log(k, v, \`\${v}\`);
  console.log(Object.entries(o), String(vs));
}
show({ a: 1, t: 'two', f: true, n: [1], o: { z: 1 } }); show(new P()); show([5, 'q']);
const o: object = { n: 41, s: 'hi' };
const [n, s] = Object.values(o); console.log((n as number) + 1, (s as string).toUpperCase());
`, ['[ 1, \'two\', true, [ 1 ], { z: 1 } ] 5 [1,"two",true,[1],{"z":1}]', 'a 1 1', 't two two', 'f true true', 'n [ 1 ] 1', 'o { z: 1 } [object Object]', '[', '  [ \'a\', 1 ],', '  [ \'t\', \'two\' ],', '  [ \'f\', true ],', '  [ \'n\', [ 1 ] ],', '  [ \'o\', { z: 1 } ]', '] 1,two,true,1,[object Object]', '[ 1, \'p\' ] 2 [1,"p"]', 'x 1 1', 's p p', '[ [ \'x\', 1 ], [ \'s\', \'p\' ] ] 1,p', '[ 5, \'q\' ] 2 [5,"q"]', '0 5 5', '1 q q', '[ [ \'0\', 5 ], [ \'1\', \'q\' ] ] 5,q', '42 HI']],
  ['write the fields of a class that hold nothing', `
class P { a?: number; b: string | null = null; next: P | null = null; }
console.log(new P()); console.log(JSON.stringify(new P()), Object.keys(new P()));
`, ['P { a: undefined, b: null, next: null }', '{"b":null,"next":null} [ \'a\', \'b\', \'next\' ]']],
  ['say what a value read from an object is', `
const o: object = { n: 0, s: '', t: true, z: 'y' };
for (const v of Object.values(o)) console.log(typeof v, v ? 'yes' : 'no', v === 0, v === 'y');
`, ['number no true false', 'string no false false', 'boolean yes false false', 'string yes false true']],
  ['build an object with a null field of a class', `
class P { n = 1; }
interface Q { p?: P; q: P | null }
const q: Q = { q: null }; console.log(q.q === null, q);
const r: Q = { p: new P(), q: new P() }; console.log(r, r.q?.n);
function f(x: Q): void { console.log(x.q === null, JSON.stringify(x)); }
f({ q: null }); f({ q: new P() });
`, ['true { q: null }', '{ p: P { n: 1 }, q: P { n: 1 } } 1', 'true {"q":null}', 'false {"q":{"n":1}}']],
  ['give an object literal the shape of where it goes', `
class P { n = 2; }
interface Q { q: P | null }
function mk(): Q { return { q: null }; }
const list: Q[] = [{ q: null }, { q: new P() }]; list.push({ q: null }); list[0] = { q: null };
console.log(list, mk());
type R = { a: null; b: number }; const x: R = { a: null, b: 1 }; console.log(x);
const y = { z: null, w: 1 }; console.log(y, y.z === null);
let m: Q = mk(); m = { q: null }; m.q = new P(); m.q = null; console.log(m);
class H { q: Q = { q: null }; } console.log(new H());
console.log({ e: null }, [{ e: null }]);
`, ['[ { q: null }, { q: P { n: 2 } }, { q: null } ] { q: null }', '{ a: null, b: 1 }', '{ z: null, w: 1 } true', '{ q: null }', 'H { q: { q: null } }', '{ e: null } [ { e: null } ]']],
  ['say what is an array, and read what in found', `
function f(o: object): string { if ('a' in o) return typeof o.a + ' ' + o.a; return 'none'; }
console.log(f({ a: 1 }), f({ a: 'x' }), f({ b: 1 }), f([1]));
const list: object[] = [[1, 2], { a: 1 }, new Map<string, number>()]; console.log(list.map(o => Array.isArray(o)));
function len(o: object): number { return Array.isArray(o) ? o.length : -1; } console.log(len([1, 2, 3]), len({}), len(new Set([1])));
let n: object | null = null; console.log(n); n = { q: 1 }; console.log(n); let u: object | undefined; console.log(u, u === undefined);
`, ['number 1 string x none none', '[ true, false, false ]', '3 -1 -1', 'null', '{ q: 1 }', 'undefined true']],
];

describe.skipIf(!hasCompiler()).each<Mode>(['gc', 'ownership'])('The type object (%s)', mode => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  it.each(programs)('should %s', (_, source, expected) => {
    expect(cpp.run(source, mode)).toEqual(expected);
  }, 120000);
});
