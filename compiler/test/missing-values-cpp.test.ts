/**
 * What may not be there: a key a Map lacks, an empty array, a position past the
 * end. The expected lines are those Node prints for the same program.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const programs: Array<[string, string, string[]]> = [
  ['say that a map has no value of any type at a key', `
const arrayMap = new Map<string, number[]>();
arrayMap.set('k', [1]);
function arrayRead(k: string): void {
  const v = arrayMap.get(k);
  if (v) console.log('hit', v.length);
  else console.log('miss');
  console.log(v === undefined);
}
arrayRead('k');
arrayRead('z');
const mapMap = new Map<string, Map<string, number>>();
mapMap.set('k', new Map<string, number>([["a", 1]]));
function mapRead(k: string): void {
  const v = mapMap.get(k);
  if (v) console.log('hit', v.size);
  else console.log('miss');
  console.log(v === undefined);
}
mapRead('k');
mapRead('z');
const setMap = new Map<string, Set<number>>();
setMap.set('k', new Set<number>([1, 2]));
function setRead(k: string): void {
  const v = setMap.get(k);
  if (v) console.log('hit', v.size);
  else console.log('miss');
  console.log(v === undefined);
}
setRead('k');
setRead('z');
const tupleMap = new Map<string, [number, string]>();
tupleMap.set('k', [1, 'a']);
function tupleRead(k: string): void {
  const v = tupleMap.get(k);
  if (v) console.log('hit', v[1]);
  else console.log('miss');
  console.log(v === undefined);
}
tupleRead('k');
tupleRead('z');
const structMap = new Map<string, { a: number }>();
structMap.set('k', { a: 3 });
function structRead(k: string): void {
  const v = structMap.get(k);
  if (v) console.log('hit', v.a);
  else console.log('miss');
  console.log(v === undefined);
}
structRead('k');
structRead('z');
const promiseMap = new Map<string, Promise<number>>();
promiseMap.set('k', Promise.resolve(1));
function promiseRead(k: string): void {
  const v = promiseMap.get(k);
  if (v) console.log('hit', "p");
  else console.log('miss');
  console.log(v === undefined);
}
promiseRead('k');
promiseRead('z');
const unionMap = new Map<string, number | string>();
unionMap.set('k', "s");
function unionRead(k: string): void {
  const v = unionMap.get(k);
  if (v) console.log('hit', v);
  else console.log('miss');
  console.log(v === undefined);
}
unionRead('k');
unionRead('z');
const bigintMap = new Map<string, bigint>();
bigintMap.set('k', 5n);
function bigintRead(k: string): void {
  const v = bigintMap.get(k);
  if (v) console.log('hit', v);
  else console.log('miss');
  console.log(v === undefined);
}
bigintRead('k');
bigintRead('z');
const errorMap = new Map<string, Error>();
errorMap.set('k', new Error('e'));
function errorRead(k: string): void {
  const v = errorMap.get(k);
  if (v) console.log('hit', v.message);
  else console.log('miss');
  console.log(v === undefined);
}
errorRead('k');
errorRead('z');
const funcMap = new Map<string, () => number>();
funcMap.set('k', () => 5);
function funcRead(k: string): void {
  const v = funcMap.get(k);
  if (v) console.log('hit', v());
  else console.log('miss');
  console.log(v === undefined);
}
funcRead('k');
funcRead('z');
`, ['hit 1', 'false', 'miss', 'true', 'hit 1', 'false', 'miss', 'true', 'hit 2', 'false', 'miss', 'true', 'hit a', 'false', 'miss', 'true', 'hit 3', 'false', 'miss', 'true', 'hit p', 'false', 'miss', 'true', 'hit s', 'false', 'miss', 'true', 'hit 5n', 'false', 'miss', 'true', 'hit e', 'false', 'miss', 'true', 'hit 5', 'false', 'miss', 'true']],

  ['leave out an optional parameter of any type', `
function arrayRead(v?: number[]): void {
  if (v) console.log('hit', v.length);
  else console.log('miss');
  console.log(v === undefined);
}
arrayRead([1]);
arrayRead();
function mapRead(v?: Map<string, number>): void {
  if (v) console.log('hit', v.size);
  else console.log('miss');
  console.log(v === undefined);
}
mapRead(new Map<string, number>([["a", 1]]));
mapRead();
function setRead(v?: Set<number>): void {
  if (v) console.log('hit', v.size);
  else console.log('miss');
  console.log(v === undefined);
}
setRead(new Set<number>([1, 2]));
setRead();
function tupleRead(v?: [number, string]): void {
  if (v) console.log('hit', v[1]);
  else console.log('miss');
  console.log(v === undefined);
}
tupleRead([1, 'a']);
tupleRead();
function structRead(v?: { a: number }): void {
  if (v) console.log('hit', v.a);
  else console.log('miss');
  console.log(v === undefined);
}
structRead({ a: 3 });
structRead();
function promiseRead(v?: Promise<number>): void {
  if (v) console.log('hit', "p");
  else console.log('miss');
  console.log(v === undefined);
}
promiseRead(Promise.resolve(1));
promiseRead();
function unionRead(v?: number | string): void {
  if (v) console.log('hit', v);
  else console.log('miss');
  console.log(v === undefined);
}
unionRead("s");
unionRead();
`, ['hit 1', 'false', 'miss', 'true', 'hit 1', 'false', 'miss', 'true', 'hit 2', 'false', 'miss', 'true', 'hit a', 'false', 'miss', 'true', 'hit 3', 'false', 'miss', 'true', 'hit p', 'false', 'miss', 'true', 'hit s', 'false', 'miss', 'true']],

  ['group values in a map, filling in the missing lists', `
function group(words: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const w of words) {
    let list = out.get(w.charAt(0));
    if (!list) { list = []; out.set(w.charAt(0), list); }
    list.push(w);
  }
  return out;
}
const g = group(['ab', 'ac', 'bd']);
for (const [k, v] of g) console.log(k, v.join(','));
const a = g.get('a');
if (a !== undefined) { a.push('az'); console.log(a.length); }
console.log(g.get('a')!.length, g.get('q')?.length, (g.get('q') ?? []).length);
g.get('b')?.push('bz');
console.log(g.get('b')!.join());
const early = (k: string): number => { const x = g.get(k); if (!x) return -1; return x.length + x.length; };
console.log(early('a'), early('q'));
`, ['a ab,ac', 'b bd', '3', '3 undefined 0', 'bd,bz', '6 -1']],

  ['skip what follows ?. when there is nothing', `
const m = new Map<string, number[]>([['k', [4, 5]]]);
const s = new Map<string, string>([['k', 'hello']]);
const t = new Map<string, Set<number>>([['k', new Set<number>([1])]]);
const n = new Map<string, Map<string, number>>([['k', new Map<string, number>([['a', 1]])]]);
for (const k of ['k', 'z']) {
  console.log(m.get(k)?.[0], m.get(k)?.[9], s.get(k)?.[1], m.get(k)?.length, s.get(k)?.toUpperCase());
  console.log(t.get(k)?.has(1), n.get(k)?.get('a'), m.get(k)?.join('+') ?? 'none', m.get(k)?.map(x => x * 2).join());
  t.get(k)?.add(2);
  m.get(k)?.push(6);
}
console.log(m.get('k')!.length, t.get('k')!.size);
function f(a?: number[]): void { a?.push(1); console.log(a?.length, a?.[0]); }
f([2]);
f();
class Node_ { next?: Node_; tags: string[] = ['t']; }
for (const node of [new Node_(), undefined]) console.log(node?.tags.join(), node?.tags.length, node?.tags.map(t => t + '!').join().toUpperCase());
`, ['4 undefined e 2 HELLO', 'true 1 4+5 8,10', 'undefined undefined undefined undefined undefined', 'undefined undefined none undefined', '3 2', '2 2', 'undefined undefined', 't 1 T!', 'undefined undefined undefined']],

  ['read interfaces and classes that may be missing', `
interface P { name: string }
class C { n: number = 1; }
const m = new Map<string, P>([['k', { name: 'x' }]]);
const c = new Map<string, C>([['k', new C()]]);
for (const k of ['k', 'z']) {
  const v = m.get(k);
  console.log(v ? v.name : 'miss', c.get(k)?.n ?? -1, m.get(k)?.name);
}
`, ['x 1 x', 'miss -1 undefined']],

  ['pop and shift arrays until there is none', `
const stack: number[][] = [[1], [2, 3]];
let top = stack.pop();
while (top) { console.log(top.length); top = stack.pop(); }
const q = [[9]];
const first = q.shift();
console.log(first?.[0], q.shift() === undefined);
`, ['2', '1', '9 true']],

  ['give nothing for at() past the ends', `
const xs = [1, 2, 3];
const s = 'ab';
const v = xs.at(5);
console.log(v, xs.at(-1), xs.at(0)! + 1, s.at(9), s.at(-1), xs.at(7) ?? 100);
const nested: number[][] = [[1]];
console.log(nested.at(3) === undefined, nested.at(0)?.length);
const words = ['x'];
for (let i = 0; i < 2; i++) { const w = words.at(i); if (w !== undefined) console.log(w.toUpperCase()); else console.log('none'); }
`, ['undefined 3 2 undefined b 100', 'true 1', 'X', 'none']],

];

describe.skipIf(!hasCompiler()).each<Mode>(['gc', 'ownership'])('Missing values (%s)', mode => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  it.each(programs)('should %s', (_, source, expected) => {
    expect(cpp.run(source, mode)).toEqual(expected);
  }, 120000);
});
