/**
 * `=== null` and `=== undefined`, also of types that include neither. The expected
 * lines are those Node prints for the same program.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const programs: Array<[string, string, string[]]> = [
  ['compare a value of any type with null and undefined', `

function numberTest(v: number): void { console.log(v === null, v !== null, v === undefined, v !== undefined, null === v); }
numberTest(0);

function stringTest(v: string): void { console.log(v === null, v !== null, v === undefined, v !== undefined, null === v); }
stringTest('');

function boolTest(v: boolean): void { console.log(v === null, v !== null, v === undefined, v !== undefined, null === v); }
boolTest(false);

function bigintTest(v: bigint): void { console.log(v === null, v !== null, v === undefined, v !== undefined, null === v); }
bigintTest(0n);

function arrayTest(v: number[]): void { console.log(v === null, v !== null, v === undefined, v !== undefined, null === v); }
arrayTest([]);

function mapTest(v: Map<string, number>): void { console.log(v === null, v !== null, v === undefined, v !== undefined, null === v); }
mapTest(new Map<string, number>());

function setTest(v: Set<number>): void { console.log(v === null, v !== null, v === undefined, v !== undefined, null === v); }
setTest(new Set<number>());

function tupleTest(v: [number, string]): void { console.log(v === null, v !== null, v === undefined, v !== undefined, null === v); }
tupleTest([1, 'a']);

function structTest(v: { a: number }): void { console.log(v === null, v !== null, v === undefined, v !== undefined, null === v); }
structTest({ a: 1 });
interface P { n: number }
function ifaceTest(v: P): void { console.log(v === null, v !== null, v === undefined, v !== undefined, null === v); }
ifaceTest({ n: 1 });
class C { n = 1; }
function clsTest(v: C): void { console.log(v === null, v !== null, v === undefined, v !== undefined, null === v); }
clsTest(new C());

function funcTest(v: () => number): void { console.log(v === null, v !== null, v === undefined, v !== undefined, null === v); }
funcTest(() => 1);

function unionTest(v: number | string): void { console.log(v === null, v !== null, v === undefined, v !== undefined, null === v); }
unionTest(0);

function promiseTest(v: Promise<number>): void { console.log(v === null, v !== null, v === undefined, v !== undefined, null === v); }
promiseTest(Promise.resolve(1));

function errorTest(v: Error): void { console.log(v === null, v !== null, v === undefined, v !== undefined, null === v); }
errorTest(new Error('e'));

function regexpTest(v: RegExp): void { console.log(v === null, v !== null, v === undefined, v !== undefined, null === v); }
regexpTest(/a/);
`, ['false true false true false', 'false true false true false', 'false true false true false', 'false true false true false', 'false true false true false', 'false true false true false', 'false true false true false', 'false true false true false', 'false true false true false', 'false true false true false', 'false true false true false', 'false true false true false', 'false true false true false', 'false true false true false', 'false true false true false', 'false true false true false']],

  ['compare the value of a type parameter', `
function f<T>(v: T): boolean { return v === null || v === undefined; }
console.log(f(1), f(''), f([1]));
`, ['false false false']],

  ['compare what may be absent', `
function f(v: number | null, w?: string, x?: string | null): void {
  console.log(v === null, v !== null, w === undefined, x === null);
}
f(null, undefined, null); f(0, '', ''); f(1, 'a', 'b');
`, ['true false true true', 'false true false false', 'false true false false']],

  ['evaluate what is compared, once', `
let calls = 0;
function next(): number { calls++; return 5; }
console.log(next() === null, next() !== undefined, calls);
const c = 1 === null;
console.log(c);
const xs = [1, 2];
console.log(xs.length === null, xs[0] !== null);
const s = 'a';
if (s !== null && s !== undefined) console.log(s.length);
const o = { n: 1 };
console.log(o.n === null ? 'y' : 'n');
`, ['false true 2', 'false', 'false true', '1', 'n']],

  ['say whether there is an element, a character or a key', `
const xs = [1, 2];
console.log(xs[0] === undefined, xs[9] === undefined, xs[-1] === undefined, xs[1] !== undefined);
const s = 'ab';
console.log(s[1] === undefined, s[2] === undefined);
const rec: { [k: string]: number } = { a: 0 };
console.log(rec['a'] === undefined, rec['b'] === undefined, rec['b'] !== undefined);
let i = 0;
while (xs[i] !== undefined) i++;
console.log(i);
const holes: (number | null)[] = [1, null];
console.log(holes[0] === null, holes[1] === null);
class C { n = 1; }
const cs: C[] = [new C()];
console.log(cs[0] === undefined, cs[3] === undefined);
const annotated: number | undefined = undefined;
console.log(annotated === undefined);
`, ['false true true true', 'false true', 'false true false', '2', 'false true', 'false true', 'true']],

];

// an element kept in a variable is the default there, so asking it would answer wrongly
const kept = `
const xs = [1];
let item = xs[5];
item = 2;
console.log(item === undefined);
`;

describe.skipIf(!hasCompiler()).each<Mode>(['gc', 'ownership'])('Comparing with null (%s)', mode => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  it.each(programs)('should %s', (_, source, expected) => {
    expect(cpp.run(source, mode)).toEqual(expected);
  }, 120000);

  it('should refuse to ask a variable given an element and then another value', () => {
    expect(() => cpp.generate(kept, mode)).toThrow(/test the element itself/);
  });
});
