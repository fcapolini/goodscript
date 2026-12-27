/**
 * `case undefined:` and `case null:` of a value that may be absent did not compile: a case is now compared with it as
 * === does
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'be written on one line': `
const s = (i: number): string | undefined => i ? "a" : undefined;
for (const i of [0, 1]) switch (s(i)) { case "a": console.log("a"); break; case undefined: console.log("none"); break; }`,
  'match strings, numbers and booleans that may be absent': `
// strings, numbers, booleans that may be absent; null and undefined
function s(v: string | undefined): string {
  switch (v) { case 'a': return 'A'; case undefined: return 'none'; default: return 'other ' + v; }
}
console.log(s('a')); console.log(s(undefined)); console.log(s('z')); console.log(s(''));
function n(v: number | null): string {
  switch (v) { case 0: return 'zero'; case null: return 'null'; case 1: case 2: return 'few'; default: return \`many \${v + 1}\`; }
}
console.log(n(0)); console.log(n(null)); console.log(n(2)); console.log(n(7)); console.log(n(NaN));
function b(v: boolean | undefined): number {
  switch (v) { case true: return 1; case false: return 2; case undefined: return 3; }
}
console.log(b(true)); console.log(b(false)); console.log(b(undefined));
function o(v?: string): string {
  switch (v) { case undefined: return 'left out'; case '': return 'empty'; default: return v.toUpperCase(); }
}
console.log(o()); console.log(o('')); console.log(o('hey'));`,
  'match objects, arrays, maps and functions that may be absent': `
// objects that may be absent
class P { constructor(public x: number) {} }
const one = new P(1); const two = new P(2);
function f(p: P | null): string {
  switch (p) { case one: return 'one'; case null: return 'nothing'; case two: return 'two'; default: return 'another ' + p.x; }
}
console.log(f(one)); console.log(f(null)); console.log(f(two)); console.log(f(new P(1)));
function xs(a: number[] | undefined): string {
  switch (a) { case undefined: return 'no array'; default: return 'length ' + a.length; }
}
console.log(xs(undefined)); console.log(xs([])); console.log(xs([1, 2]));
function m(a?: Map<string, number>): number {
  switch (a) { case undefined: return -1; default: return a.size; }
}
console.log(m()); console.log(m(new Map([['k', 1]])));
function g(a?: () => number): number {
  switch (a) { case undefined: return -1; default: return a(); }
}
console.log(g()); console.log(g(() => 5));`,
  'match values of several types': `
// values of several types
function f(v: string | number | undefined): string {
  switch (v) { case 'a': return 'the letter'; case 1: return 'the number'; case undefined: return 'none'; default: return 'other ' + v; }
}
console.log(f('a')); console.log(f(1)); console.log(f(undefined)); console.log(f('1')); console.log(f(2));
function h(v: string | number): string {
  switch (v) { case '1': return 'text'; case 1: return 'number'; default: return typeof v; }
}
console.log(h('1')); console.log(h(1)); console.log(h(3)); console.log(h('q'));
function k(v: string | boolean | null): string {
  switch (v) { case null: return 'null'; case true: return 'yes'; case 'true': return 'text'; case false: return 'no'; default: return v; }
}
console.log(k(null)); console.log(k(true)); console.log(k('true')); console.log(k(false)); console.log(k('w'));`,
  'match literals and enums, through an optional chain and map.get': `
// literals and enums that may be absent, a field, an optional chain, map.get
type Dir = 'up' | 'down';
enum C { Red, Green }
enum T { A = 'a', B = 'b' }
interface Opt { dir?: Dir; colour?: C; t?: T }
function f(o: Opt | undefined): string {
  let r = '';
  switch (o?.dir) { case 'up': r += 'up'; break; case 'down': r += 'down'; break; case undefined: r += '-'; }
  switch (o?.colour) { case C.Red: r += ' red'; break; case C.Green: r += ' green'; break; case undefined: r += ' -'; }
  if (o) switch (o.t) { case undefined: r += ' -'; break; case T.A: r += ' a'; break; case T.B: r += ' b'; break; }
  return r;
}
console.log(f({ dir: 'up', colour: C.Red, t: T.A })); console.log(f({})); console.log(f(undefined));
console.log(f({ dir: 'down', colour: C.Green, t: T.B }));
const m = new Map([['k', 1], ['l', 2]]);
for (const key of ['k', 'l', 'z']) {
  switch (m.get(key)) { case 1: console.log('one'); break; case undefined: console.log('missing'); break; default: console.log('else'); }
}`,
  'fall through, and ask each case in its order once': `
// falling through, default first, the order of the tests, one evaluation
let asked = 0;
function next(): string | undefined { asked++; return asked % 2 ? undefined : 'b'; }
function t(name: string, v: string | undefined): string | undefined { console.log('test ' + name); return v; }
for (let i = 0; i < 2; i++) {
  switch (next()) {
    default: console.log('default');
    case undefined: console.log('absent');
    case 'c': console.log('c'); break;
    case 'd': console.log('d');
  }
}
console.log(asked);
function f(v: string | undefined): void {
  switch (v) { case t('1', 'x'): console.log('x'); break; case t('2', undefined): console.log('none'); break; case t('3', 'y'): console.log('y'); break; }
}
f('x'); f(undefined); f('y'); f('q');`,
  'tell the kinds of an object, and undefined from null of an unknown': `
// a union of plain objects by kind, one absent; unknown; what the switch gives narrows
type Shape = { kind: 'circle'; r: number } | { kind: 'square'; side: number };
function area(s: Shape | undefined): number {
  switch (s?.kind) { case 'circle': return 3 * s.r * s.r; case 'square': return s.side * s.side; case undefined: return 0; }
}
console.log(area({ kind: 'circle', r: 2 })); console.log(area({ kind: 'square', side: 3 })); console.log(area(undefined));
function u(v: unknown): string {
  switch (v) { case undefined: return 'undefined'; case null: return 'null'; case 1: return 'one'; case 'a': return 'a'; case true: return 'true'; default: return 'other'; }
}
console.log(u(undefined)); console.log(u(null)); console.log(u(1)); console.log(u('a')); console.log(u(true)); console.log(u([1]));`,
  'work in async functions and generators, and nested': `
// in async and generator functions, and nested
async function get(i: number): Promise<string | undefined> { return i === 0 ? undefined : 'v' + i; }
async function main(): Promise<void> {
  for (const i of [0, 1, 2]) {
    switch (await get(i)) { case undefined: console.log('none'); break; case 'v1': console.log(await get(5)); break; default: console.log('rest'); }
  }
}
function* g(v: number | undefined): Generator<number> {
  switch (v) { case undefined: yield 0; break; case 1: yield 1; default: yield 2; }
}
for (const v of [undefined, 1, 5]) console.log([...g(v)]);
function n(a: string | undefined, b: number | null): string {
  switch (a) { case undefined: switch (b) { case null: return 'both'; default: return 'a'; } default: switch (b) { case null: return 'b'; default: return 'neither'; } }
}
console.log(n(undefined, null)); console.log(n(undefined, 1)); console.log(n('x', null)); console.log(n('x', 1));
main();`,
  'match a variable that is itself absent': `
// case with something that is itself absent, or only null/undefined; void 0; a constant
let none: string | undefined;
function f(v: string | undefined): number { switch (v) { case none: return 1; default: return 2; } }
console.log(f(undefined)); console.log(f('a'));
function h(v: number): string { switch (v) { case Number.MAX_VALUE: return 'max'; case -1: return 'minus'; default: return 'n'; } }
console.log(h(-1)); console.log(h(Number.MAX_VALUE));
function k(x: string | undefined): string { switch (true) { case x === undefined: return 'none'; case x!.length > 3: return 'long'; default: return 'short'; } }
console.log(k(undefined)); console.log(k('abcd')); console.log(k('ab'));`,
  'match bigints, dates, tuples, matches and errors': `
// bigint, Date, tuple, Set, regex match, error; each may be absent
function f(v: bigint | undefined): string { switch (v) { case undefined: return 'none'; case 1n: return 'one'; default: return 'big ' + v; } }
console.log(f(undefined)); console.log(f(1n)); console.log(f(5n));
const day = new Date(0);
function d(v: Date | null): string { switch (v) { case null: return 'no date'; case day: return 'that day'; default: return 'day ' + v.getTime(); } }
console.log(d(null)); console.log(d(day)); console.log(d(new Date(0))); console.log(d(new Date(5)));
function t(v: [number, string] | undefined): string { switch (v) { case undefined: return 'no pair'; default: return v[1] + v[0]; } }
console.log(t(undefined)); console.log(t([1, 'x']));
function r(s: string): string { const m = /b(.)/.exec(s); switch (m) { case null: return 'no match'; default: return m[1]; } }
console.log(r('abc')); console.log(r('zz'));
function e(v?: Error): string { switch (v) { case undefined: return 'no error'; default: return v.message; } }
console.log(e()); console.log(e(new Error('bad')));`,
  'match fields, getters and this': `
// lists and trees: fields, getters, this
class Item { next: Item | null = null; name?: string; constructor(public value: number) {}
  get after(): number | undefined { return this.next?.value; }
  say(): string {
    let r = '';
    switch (this.next) { case null: r += 'last'; break; case this: r += 'itself'; break; default: r += 'then ' + this.next.value; }
    switch (this.name) { case undefined: r += ' unnamed'; break; case 'x': r += ' ex'; break; default: r += ' ' + this.name; }
    switch (this.after) { case undefined: r += ' none'; break; case 2: r += ' two'; break; default: r += ' more'; }
    return r;
  }
}
const a = new Item(1); const b = new Item(2); const c = new Item(3);
a.next = b; b.next = c; a.name = 'x'; b.name = 'bee';
console.log(a.say()); console.log(b.say()); console.log(c.say());`,
  'leave and continue a loop, and return from a try': `
// labelled loops, continue, return from try, closures made in the cases
const xs: Array<string | undefined> = ['a', undefined, 'stop', 'b'];
const fs: Array<() => string> = [];
outer: for (const x of xs) {
  switch (x) { case undefined: continue outer; case 'stop': fs.push(() => 'stopped at ' + x); break outer; default: { const y = x + x; fs.push(() => y); } }
}
for (const f of fs) console.log(f());
function t(v: number | undefined): string {
  try { switch (v) { case undefined: return 'u'; case 1: throw new Error('one'); default: return 'd'; } } catch (e) { return (e as Error).message; } finally { console.log('done'); }
}
console.log(t(undefined)); console.log(t(1)); console.log(t(2));
const pick = (v: string | null): number => { switch (v) { case null: return 0; case 'q': return 1; } return 2; };
console.log([null, 'q', 'r'].map(pick));`,
  'match what maps and records of unknown hold': `
// unknown: fields, Map<string, unknown>, object | null, after a typeof; generic
const m = new Map<string, unknown>([['n', null], ['one', 1], ['s', 'text']]);
for (const k of ['n', 'one', 's', 'zz']) {
  switch (m.get(k)) { case null: console.log('null'); break; case undefined: console.log('undefined'); break; case 1: console.log('1'); break; default: console.log('rest'); }
}
const r: Record<string, unknown> = { a: null, b: undefined, c: 'c' };
for (const k of Object.keys(r)) { switch (r[k]) { case undefined: console.log(k, 'undefined'); break; case null: console.log(k, 'null'); break; case 'c': console.log(k, 'c'); } }
function g<T>(v: T | undefined, d: T): T { switch (v) { case undefined: return d; default: return v as T; } }
console.log(g(undefined, 4)); console.log(g(5, 4)); console.log(g<string>(undefined, 'd')); console.log(g('v', 'd'));`,
  'match objects of several classes': `
// several classes, or nothing
class Cat { constructor(public n: string) {} mew(): string { return this.n + ' mews'; } }
class Dog { constructor(public n: string) {} bark(): string { return this.n + ' barks'; } }
type Pet = Cat | Dog;
const tom = new Cat('Tom');
function f(p: Pet | undefined): string {
  switch (p) { case undefined: return 'no pet'; case tom: return 'it is Tom'; default: return p instanceof Cat ? p.mew() : p.bark(); }
}
console.log(f(undefined)); console.log(f(tom)); console.log(f(new Cat('Kit'))); console.log(f(new Dog('Rex')));
function g(p?: Pet): string { switch (p?.n) { case undefined: return '-'; case 'Tom': return 'T'; default: return p!.n; } }
console.log(g()); console.log(g(tom)); console.log(g(new Dog('Rex')));`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Cases for nothing in a switch', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  for (const mode of ['gc', 'ownership'] as Mode[]) {
    it.each(Object.entries(CASES))(`%s (${mode})`, (_, code) => {
      const source = `${code}\nexport {};\n`;
      const js = ts.transpileModule(source, { compilerOptions: options }).outputText;
      const node = execFileSync('node', ['--input-type=module', '-e', js]).toString().trim().split('\n');
      expect(cpp.run(source, mode)).toEqual(node);
    }, 60000);
  }
});
