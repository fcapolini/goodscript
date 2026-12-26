import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

/** A program of several files is compiled as one module; the lines expected are Node's */
describe.each(['gc', 'ownership'] as const)('programs of several files (%s)', mode => {
  const harness = new CppHarness();
  afterAll(() => harness.dispose());

  it('every form of import and export, and the order files run in', () => {
    expect(harness.run({
      'a/other.ts': `import { hit } from './shapes.js';
const secret = 'other';
export interface Named { title: string }
export class Square { side = 2; who(): string { return secret; } }
export function describe(n: Named): string { hit(); return \`\${n.title} from \${secret}\`; }
export default { answer: 42, label: secret };
console.log('load other');
`,
      'a/shapes.ts': `export interface Named { name: string }
export abstract class Shape { abstract area(): number; toString(): string { return \`\${this.constructor.name} \${this.area().toFixed(1)}\`; } }
export class Square extends Shape { constructor(private s: number) { super(); } area() { return this.s * this.s; } }
export default class extends Shape { constructor(private r: number) { super(); } area() { return 3 * this.r * this.r; } }
export const { PI, E } = Math;
export let hits = 0;
export function hit(): void { hits++; }
const secret = 'shapes';
export { secret as origin };
console.log('load shapes');
`,
      'b/cycle.ts': `import { pong } from '../main.js';
export function ping(n: number): string { return n <= 0 ? 'done' : pong(n - 1); }
`,
      'b/index.ts': `export * as shapes from '../a/shapes.js';
export { describe as tell, Square as Box } from '../a/other.js';
export { default as Circle } from '../a/shapes.js';
export { default as settings } from '../a/other.js';
export function* count(n: number): Generator<number> { for (let i = 0; i < n; i++) yield i; }
`,
      'main.ts': `import './a/shapes.js';
import Circle, { Square, hits, hit, origin, PI, type Named, Shape } from './a/shapes.js';
import * as other from './a/other.js';
import { shapes, tell, Box, settings, count, Circle as Ring } from './b/index.js';
import { ping } from './b/cycle.js';
export function pong(n: number): string { return ping(n - 1); }
class Cube extends Square { area() { return super.area() * 6; } }
const all: Shape[] = [new Square(2), new Circle(1), new Cube(3), new Ring(2), new shapes.Square(1)];
for (const s of all) console.log(s.toString());
const n: Named = { name: 'n' };
const t: other.Named = { title: 't' };
console.log(tell(t), other.describe(t), n.name, hits, shapes.hits);
hit(); console.log(hits, origin, PI.toFixed(3), shapes.origin);
console.log(new Box().who(), new other.Square().side, settings.answer, other.default.label);
console.log([...count(3)], ping(5), all[0] instanceof shapes.Square, all[1] instanceof Circle);
const hit2 = { hit, origin }; hit2.hit(); console.log(hits, hit2.origin);
`,
    }, mode)).toEqual([
      `load shapes`,
      `load other`,
      `Square 4.0`,
      `default 3.0`,
      `Cube 54.0`,
      `default 12.0`,
      `Square 1.0`,
      `t from other t from other n 2 2`,
      `3 shapes 3.142 shapes`,
      `other 2 42 other`,
      `[ 0, 1, 2 ] done true true`,
      `4 shapes`,
    ]);
  }, 120000);

  it('names two files share, generics, enums, errors and state across files', () => {
    expect(harness.run({
      'lib/a.ts': `import type { own } from 'goodscript';
export let total: number = 10;
export function bump(by: number): number { total += by; return total; }
export function add(a: number, b: number): number { return a + b; }
export class Box<T> { constructor(public value: T) {} map<U>(f: (v: T) => U): Box<U> { return new Box(f(this.value)); } }
export interface Point { x: number; y: number }
export const origin: Point = { x: 0, y: 0 };
export enum Mode { Fast = 'fast', Slow = 'slow' }
export type Op = (a: number, b: number) => number;
export async function later<T>(v: T): Promise<T> { return v; }
export class Missing extends Error { constructor(k: string) { super(\`no \${k}\`); this.name = 'Missing'; } }
export const registry: Map<string, Op> = new Map<string, Op>();
export function register(name: string, op: Op): void { registry.set(name, op); }
export default function main(): string { return 'a-main'; }
`,
      'lib/b.ts': `import type { own } from 'goodscript';
import { bump, type Point, Missing } from './a';
export interface Sized { w: number }
export function shift(p: Point, d: number): Point { bump(d); return { x: p.x + d, y: p.y + d }; }
export function fail(k: string): never { throw new Missing(k); }
export default class { hello(): string { return 'hi'; } }
`,
      'main.ts': `import main, { total as t, add as sum, bump, Box, type Point, origin, Mode, type Op, later, Missing, registry, register } from './lib/a';
import Greeter, * as b from './lib/b';
function run(total: number, add: string): string { return \`\${total + t} \${add} \${sum(total, 1)}\`; }
console.log(main(), run(1, 'x'), t);
bump(5);
console.log(t);
const moved: Point = b.shift(origin, 2);
console.log(moved, origin, t, new Box(moved).map(p => p.x + p.y).value, Mode.Fast, Object.values(Mode));
register('mul', (x, y) => x * y); register('sum', sum);
for (const [name, op] of registry) console.log(name, op(3, 4));
try { b.fail('key'); } catch (e) { if (e instanceof Missing) console.log(e.name, e.message); }
console.log(new Greeter().hello(), await later(moved), await later('s'));
const sized: b.Sized = { w: 1 }; console.log(sized);
`,
    }, mode)).toEqual([
      `a-main 11 x 2 10`,
      `15`,
      `{ x: 2, y: 2 } { x: 0, y: 0 } 17 4 fast [ 'fast', 'slow' ]`,
      `mul 12`,
      `sum 7`,
      `Missing no key`,
      `hi { x: 2, y: 2 } s`,
      `{ w: 1 }`,
    ]);
  }, 120000);
});

describe('programs of several files', () => {
  const harness = new CppHarness();
  afterAll(() => harness.dispose());

  it('say where in which file something cannot be compiled', () => {
    expect(() => harness.generate({
      'lib/bad.ts': 'export function ok(): number { return 1; }\n\nexport const t: [...string[], number] = [1];\n',
      'main.ts': "import { ok } from './lib/bad';\nconsole.log(ok());\n",
    }, 'gc')).toThrow(/lib\/bad\.ts:3:\d+: cannot compile/);
  });

  it('refuse a module used as a value', () => {
    expect(() => harness.generate({
      'util.ts': 'export const one = 1;\n',
      'main.ts': "import * as util from './util';\nconsole.log(util);\n",
    }, 'gc')).toThrow(/main\.ts:2:\d+: cannot compile `util`: a module is not a value/);
  });

  it.each(['gc', 'ownership'] as const)('a generic class given to a function of another file (%s)', mode => {
    expect(harness.run({
      'lib.ts': `export interface Bag<T> { add(x: T): Bag<T>; all(): T[] }
export type BagMaker = new <T>() => Bag<T>;
let runs = 0;
function note(s: string): void { runs++; console.log(runs + ': ' + s); }
export function check(Bag: BagMaker, name = 'bag'): number { const b = new Bag<number>(); b.add(1).add(2); note(name + b.all().join()); const s = new Bag<string>().add('q'); note(s.all()[0]); return runs; }`,
      'main.ts': `import { Bag, check } from './lib';
class ListBag<T> implements Bag<T> { private xs: T[] = []; add(x: T): Bag<T> { this.xs.push(x); return this; } all(): T[] { return this.xs; } }
class SetBag<U> implements Bag<U> { private xs = new Set<U>(); add(x: U): Bag<U> { this.xs.add(x); this.xs.add(x); return this; } all(): U[] { return [...this.xs]; } }
console.log(check(ListBag)); console.log(check(SetBag, 'set'));`,
    }, mode)).toEqual(['1: bag1,2', '2: q', '2', '3: set1,2', '4: q', '4']);
  }, 60000);
});
