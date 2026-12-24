import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

/** Ordinary programs, and what they turned up; the lines expected are Node's */
describe.each(['gc', 'ownership'] as const)('everyday programs (%s)', mode => {
  const harness = new CppHarness();
  afterAll(() => harness.dispose());

  it('records built by reduce, findLast, toSorted and entries() of an array', () => {
    expect(harness.run(`type Todo = { id: number; title: string; done: boolean; tags: string[] };
let todos: Todo[] = [];
let nextId = 1;
function add(title: string, ...tags: string[]): Todo { const t = { id: nextId++, title, done: false, tags }; todos = [...todos, t]; return t; }
add('write', 'work'); add('sleep'); add('eat', 'home', 'fun');
todos = todos.map(t => t.id === 2 ? { ...t, done: true } : t);
console.log(todos);
const byTag = todos.flatMap(t => t.tags).reduce<Record<string, number>>((acc, tag) => ({ ...acc, [tag]: (acc[tag] ?? 0) + 1 }), {});
console.log(byTag);
const [first, ...rest] = todos; console.log(first.title, rest.length);
console.log(todos.findLast(t => !t.done)?.title, todos.at(-1)?.id, todos.some(t => t.done), todos.every(t => t.done));
console.log(todos.toSorted((a, b) => a.title.localeCompare(b.title)).map(({ title }) => title).join(', '));
for (const [i, { title, done }] of todos.entries()) console.log(\`\${i + 1}. [\${done ? 'x' : ' '}] \${title.padEnd(6)}|\`);
`, mode)).toEqual([
      `[`,
      `  { id: 1, title: 'write', done: false, tags: [ 'work' ] },`,
      `  { id: 2, title: 'sleep', done: true, tags: [] },`,
      `  { id: 3, title: 'eat', done: false, tags: [ 'home', 'fun' ] }`,
      `]`,
      `{ work: 1, home: 1, fun: 1 }`,
      `write 2`,
      `eat 3 true false`,
      `eat, sleep, write`,
      `1. [ ] write |`,
      `2. [x] sleep |`,
      `3. [ ] eat   |`,
    ]);
  }, 120000);

  it('class hierarchies, iterables and a generic Result union', () => {
    expect(harness.run(`class Node_<T> { next: Node_<T> | null = null; constructor(public value: T) {} }
class List<T> implements Iterable<T> { private head: Node_<T> | null = null; private tail: Node_<T> | null = null; size = 0;
  push(v: T): this { const n = new Node_(v); if (!this.tail) { this.head = this.tail = n; } else { this.tail.next = n; this.tail = n; } this.size++; return this; }
  *[Symbol.iterator](): Generator<T> { for (let n = this.head; n; n = n.next) yield n.value; } }
const l = new List<string>().push('a').push('b').push('c');
console.log([...l], Array.from(l, x => x.toUpperCase()), l.size);
abstract class Animal { constructor(protected readonly name: string) {} abstract sound(): string; speak() { return \`\${this.name} says \${this.sound()}\`; } }
class Dog extends Animal { sound() { return 'woof'; } }
class Cat extends Animal { sound() { return 'meow'; } override speak() { return super.speak() + '!'; } }
const zoo: Animal[] = [new Dog('Rex'), new Cat('Tom')]; zoo.forEach(a => console.log(a.speak()));
console.log(zoo.map(a => a.constructor.name), zoo[0] instanceof Dog, zoo);
type Result<T> = { ok: true; value: T } | { ok: false; error: string };
function parse(s: string): Result<number> { const n = Number(s); return Number.isNaN(n) ? { ok: false, error: \`bad: \${s}\` } : { ok: true, value: n }; }
for (const r of ['1', 'x'].map(parse)) { if (r.ok) console.log(r.value + 1); else console.log(r.error); }
console.log(['1', 'x'].map(parse));
`, mode)).toEqual([
      `[ 'a', 'b', 'c' ] [ 'A', 'B', 'C' ] 3`,
      `Rex says woof`,
      `Tom says meow!`,
      `[ 'Dog', 'Cat' ] true [ Dog { name: 'Rex' }, Cat { name: 'Tom' } ]`,
      `2`,
      `bad: x`,
      `[ { ok: true, value: 1 }, { ok: false, error: 'bad: x' } ]`,
    ]);
  }, 120000);

  it('async calls, allSettled and custom errors', () => {
    expect(harness.run(`const sleep = (ms: number) => new Promise<void>(res => setTimeout(res, ms));
async function fetchUser(id: number): Promise<{ id: number; name: string }> { await sleep(10 - id); if (id > 2) throw new RangeError(\`no user \${id}\`); return { id, name: 'u' + id }; }
async function main() {
  const users = await Promise.all([1, 2].map(fetchUser)); console.log(users);
  const settled = await Promise.allSettled([fetchUser(1), fetchUser(3)]);
  for (const r of settled) console.log(r.status === 'fulfilled' ? r.value.name : (r.reason as Error).message);
  try { await fetchUser(5); } catch (e) { if (e instanceof RangeError) console.log(e.name, e.message); } finally { console.log('done'); }
  class NotFound extends Error { constructor(public code: number) { super(\`code \${code}\`); this.name = 'NotFound'; } }
  try { throw new NotFound(404); } catch (e) { const err = e as NotFound; console.log(err.name, err.code, err.message, err instanceof Error); }
}
main().then(() => console.log('end'));
console.log('start');
`, mode)).toEqual([
      `start`,
      `[ { id: 1, name: 'u1' }, { id: 2, name: 'u2' } ]`,
      `u1`,
      `no user 3`,
      `RangeError no user 5`,
      `done`,
      `NotFound 404 code 404 true`,
      `end`,
    ]);
  }, 120000);

  it('counting words, matching and formatting numbers', () => {
    expect(harness.run(`const text = 'the quick brown fox jumps over the lazy dog the end';
const freq = new Map<string, number>(); for (const w of text.split(' ')) freq.set(w, (freq.get(w) ?? 0) + 1);
const top = [...freq].sort(([, a], [, b]) => b - a).slice(0, 3); console.log(top);
console.log(Object.fromEntries(top), new Set(text.replaceAll(' ', '')).size);
console.log(text.match(/o\\w/g), [...text.matchAll(/(\\w)o/g)].map(m => m[1]), /qu(?<rest>\\w+)/.exec(text)?.groups?.rest);
console.log(Number('0x1f') + parseInt('101', 2), (1234567.891).toLocaleString('en-US'), Math.hypot(3, 4), 0.1 + 0.2, 1e21, -0);
console.log([3, 1, 2].reduceRight((a, b) => a + b, ''), Array.from({ length: 3 }, (_, i) => i * i), new Array(3).fill(0).map((_, i) => i));
`, mode)).toEqual([
      `[ [ 'the', 3 ], [ 'quick', 1 ], [ 'brown', 1 ] ]`,
      `{ the: 3, quick: 1, brown: 1 } 26`,
      `[ 'ow', 'ox', 'ov', 'og' ] [ 'r', 'f', 'd' ] ick`,
      `36 1,234,567.891 5 0.30000000000000004 1e+21 -0`,
      `213 [ 0, 1, 4 ] [ 0, 1, 2 ]`,
    ]);
  }, 120000);

  it('a generic alias of object types keeps what its parameter was given', () => {
    expect(harness.run(`type Result<T> = { ok: true; value: T } | { ok: false; error: string };
function parse(s: string): Result<number> { const n = Number(s); return Number.isNaN(n) ? { ok: false, error: \`bad: \${s}\` } : { ok: true, value: n }; }
for (const r of ['1', 'x'].map(parse)) { if (r.ok) console.log(r.value + 1); else console.log(r.error); }
console.log(['1', 'x'].map(parse));
`, mode)).toEqual([
      `2`,
      `bad: x`,
      `[ { ok: true, value: 1 }, { ok: false, error: 'bad: x' } ]`,
    ]);
  }, 120000);

  it('toLocaleString of numbers', () => {
    expect(harness.run(`console.log((1234567.891).toLocaleString('en-US')); const n = 5000; console.log(n.toLocaleString('en-US'), n.toLocaleString());
for (const v of [0, -0, -1234.5, 0.0625, 1.0005, 999.9999, 1e21, 0.00001, -1e-7, 100, 1000000, 1/0, -1/0, 0/0, 12.3456]) console.log(v.toLocaleString());
`, mode)).toEqual([
      `1,234,567.891`,
      `5,000 5,000`,
      `0`,
      `-0`,
      `-1,234.5`,
      `0.063`,
      `1.001`,
      `1,000`,
      `1,000,000,000,000,000,000,000`,
      `0`,
      `-0`,
      `100`,
      `1,000,000`,
      `∞`,
      `-∞`,
      `NaN`,
      `12.346`,
    ]);
  }, 120000);

  it('named groups through ?.', () => {
    expect(harness.run(`console.log(/qu(?<rest>\\w+)/.exec('quick')?.groups?.rest, /zz(?<rest>\\w+)/.exec('quick')?.groups?.rest);
const m = /(?<y>\\d+)-(?<mo>\\d+)/.exec('on 2026-12'); console.log(m?.groups?.y, m?.groups?.['mo']);
const none = /(?<y>\\d+)z/.exec('1'); console.log(none?.groups?.y ?? 'no');
`, mode)).toEqual([
      `ick undefined`,
      `2026 12`,
      `no`,
    ]);
  }, 120000);

  it('findLast of an object, read through ?.', () => {
    expect(harness.run(`type T={a:string}; const xs: T[] = [{a:'q'}]; console.log(xs.findLast(t => true)?.a, xs.findLast(t => false)?.a, xs.findLast(t => true));
`, mode)).toEqual([
      `q undefined { a: 'q' }`,
    ]);
  }, 120000);

  it('computed keys of records, and a Set of the characters of a string', () => {
    expect(harness.run(`const k = 'x'; const r: Record<string, number> = { [k]: 1, [\`\${k}y\`]: 2, z: 3, [k]: 4 }; console.log(r);
const add = (m: Record<string, number>, t: string) => ({ ...m, [t]: (m[t] ?? 0) + 1 });
console.log(['a','b','a'].reduce<Record<string, number>>(add, {}), new Set('hello'), new Set('hello').size);
const inferred = { [k + '!']: true }; console.log(inferred, inferred['x!']);
`, mode)).toEqual([
      `{ x: 4, xy: 2, z: 3 }`,
      `{ a: 2, b: 1 } Set(4) { 'h', 'e', 'l', 'o' } 4`,
      `{ 'x!': true } true`,
    ]);
  }, 120000);

  it('array patterns with holes as the parameters of a comparator', () => {
    expect(harness.run(`const top: [string, number][] = [['a', 1], ['b', 2]]; console.log(top.sort(([, a], [, b]) => b - a));
`, mode)).toEqual([
      `[ [ 'b', 2 ], [ 'a', 1 ] ]`,
    ]);
  }, 120000);

  it('a name used by one function says nothing of the same name in another', () => {
    expect(harness.run(`const f = ([a, b]: number[]) => a + b; console.log(f([1, 2]));
const g = (a: string, b: number) => a + b; console.log(g('x', 1));
`, mode)).toEqual([
      `3`,
      `x1`,
    ]);
  }, 120000);

  it('entries(), keys() and values() of an array', () => {
    expect(harness.run(`const xs = ['a','b','c']; for (const [i, x] of xs.entries()) console.log(i, x); console.log([...xs.entries()], [...xs.keys()], [...xs.values()], Array.from(xs.keys()));
const n: number[] = []; for (const [i, x] of n.entries()) console.log(i, x);
`, mode)).toEqual([
      `0 a`,
      `1 b`,
      `2 c`,
      `[ [ 0, 'a' ], [ 1, 'b' ], [ 2, 'c' ] ] [ 0, 1, 2 ] [ 'a', 'b', 'c' ] [ 0, 1, 2 ]`,
    ]);
  }, 120000);
});
