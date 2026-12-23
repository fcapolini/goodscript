/**
 * Parameters with defaults, null among them. The expected lines are those Node
 * prints for the same program.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const programs: Array<[string, string, string[]]> = [
  ['take null as the default of a parameter of any type', `

function numberTest(x: number | null = null): void { console.log(x === null); if (x !== null) console.log('has', x); }
numberTest(); numberTest(null); numberTest(undefined); numberTest(0);

function stringTest(x: string | null = null): void { console.log(x === null); if (x !== null) console.log('has', x); }
stringTest(); stringTest(null); stringTest(undefined); stringTest('');

function boolTest(x: boolean | null = null): void { console.log(x === null); if (x !== null) console.log('has', x); }
boolTest(); boolTest(null); boolTest(undefined); boolTest(false);

function bigintTest(x: bigint | null = null): void { console.log(x === null); if (x !== null) console.log('has', x); }
bigintTest(); bigintTest(null); bigintTest(undefined); bigintTest(2n);

function arrayTest(x: number[] | null = null): void { console.log(x === null); if (x !== null) console.log('has', x.length); }
arrayTest(); arrayTest(null); arrayTest(undefined); arrayTest([1]);

function mapTest(x: Map<string, number> | null = null): void { console.log(x === null); if (x !== null) console.log('has', x.size); }
mapTest(); mapTest(null); mapTest(undefined); mapTest(new Map<string, number>());

function setTest(x: Set<number> | null = null): void { console.log(x === null); if (x !== null) console.log('has', x.size); }
setTest(); setTest(null); setTest(undefined); setTest(new Set<number>([1]));

function tupleTest(x: [number, string] | null = null): void { console.log(x === null); if (x !== null) console.log('has', x[0]); }
tupleTest(); tupleTest(null); tupleTest(undefined); tupleTest([1, 'a']);

function structTest(x: { a: number } | null = null): void { console.log(x === null); if (x !== null) console.log('has', x.a); }
structTest(); structTest(null); structTest(undefined); structTest({ a: 1 });
interface P { n: number }
function ifaceTest(x: P | null = null): void { console.log(x === null); if (x !== null) console.log('has', x.n); }
ifaceTest(); ifaceTest(null); ifaceTest(undefined); ifaceTest({ n: 3 });
class C { n = 1; }
function clsTest(x: C | null = null): void { console.log(x === null); if (x !== null) console.log('has', x.n); }
clsTest(); clsTest(null); clsTest(undefined); clsTest(new C());

function funcTest(x: () => number | null = null): void { console.log(x === null); if (x !== null) console.log('has', x()); }
funcTest(); funcTest(null); funcTest(undefined); funcTest(() => 4);

function unionTest(x: number | string | null = null): void { console.log(x === null); if (x !== null) console.log('has', x); }
unionTest(); unionTest(null); unionTest(undefined); unionTest('u');

function errorTest(x: Error | null = null): void { console.log(x === null); if (x !== null) console.log('has', x.message); }
errorTest(); errorTest(null); errorTest(undefined); errorTest(new Error('e'));

function promiseTest(x: Promise<number> | null = null): void { console.log(x === null); if (x !== null) console.log('has', 'p'); }
promiseTest(); promiseTest(null); promiseTest(undefined); promiseTest(Promise.resolve(1));
`, ['true', 'true', 'true', 'false', 'has 0', 'true', 'true', 'true', 'false', 'has ', 'true', 'true', 'true', 'false', 'has false', 'true', 'true', 'true', 'false', 'has 2n', 'true', 'true', 'true', 'false', 'has 1', 'true', 'true', 'true', 'false', 'has 0', 'true', 'true', 'true', 'false', 'has 1', 'true', 'true', 'true', 'false', 'has 1', 'true', 'true', 'true', 'false', 'has 1', 'true', 'true', 'true', 'false', 'has 3', 'true', 'true', 'true', 'false', 'has 1', 'true', 'true', 'true', 'false', 'has 4', 'true', 'true', 'true', 'false', 'has u', 'true', 'true', 'true', 'false', 'has e', 'true', 'true', 'true', 'false', 'has p']],

  ['take it in constructors, methods and arrows', `
class C {
  name: string;
  constructor(name: string | null = null) { this.name = name ?? 'anon'; }
  greet(greeting: string | null = null): string { return (greeting || 'hi') + ' ' + this.name; }
  static make(n: number | undefined = undefined): number { return n ?? 7; }
}
console.log(new C().greet(), new C('bo').greet('yo'), C.make(), C.make(1));
const arrow = (v: number | null = null): number => v ?? -1;
console.log(arrow(), arrow(2));
function g(a: number, b: string | null = null, c: number[] | undefined = undefined): void { console.log(a, b ?? '-', c?.length ?? 0); }
g(1); g(2, 'b'); g(3, null, [1, 2]);
function h(x: string | null = 'dflt'): void { console.log(x ?? 'null'); }
h(); h(undefined); h('v');
`, ['hi anon yo bo 7 1', '-1 2', '1 - 0', '2 b 0', '3 - 2', 'dflt', 'dflt', 'v']],

  ['take it in generic and async functions', `
function f<T>(x: T | null = null): boolean { return x === null; }
console.log(f<number>(), f(1));
async function g(x: number | null = null): Promise<number> { return x ?? 9; }
async function main(): Promise<void> { console.log(await g(), await g(1)); }
main();
const k = (cb: (() => void) | null = null): void => { if (cb) cb(); else console.log('none'); };
k(); k(() => console.log('called'));
function r(x: string | null = null): string { x ??= 'filled'; return x; }
console.log(r(), r('given'));
`, ['true false', 'none', 'called', 'filled given', '9 1']],

  ['give a parameter property its default, once', `
let made = 0;
function next(): number { made++; return made; }
class P {
  greeting: string = '';
  constructor(public label: string = 'd', readonly id: number = next(), private note: string | null = null, public tags: string[] = []) {
    this.greeting = label + ':' + id;
    this.tags.push(label);
  }
  show(): string { return this.greeting + ' ' + (this.note ?? '-') + ' ' + this.tags.join(); }
}
console.log(new P().show(), new P('a', 7, 'n', ['t']).show(), made);
console.log(new P().label, new P('b').id, made);
`, ['d:1 - d a:7 n t,a 1', 'd 3 3']],

];

describe.skipIf(!hasCompiler()).each<Mode>(['gc', 'ownership'])('Parameter defaults (%s)', mode => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  it.each(programs)('should %s', (_, source, expected) => {
    expect(cpp.run(source, mode)).toEqual(expected);
  }, 120000);
});
