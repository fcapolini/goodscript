/**
 * Functions and variables of a module that have the name of a method: C++ would take them, in the
 * class, to be the method
 */

import { describe, it, expect, afterAll } from 'vitest';
import ts from 'typescript';
import { execFileSync } from 'node:child_process';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const SOURCE = `
function show(n: number): string { return 'f' + n; }
function area(n: number): number { return n * n; }
function first<T>(xs: T[]): T { return xs[0]; }
const twice = (n: number): number => n * 2;
const limit = 10;
let count = 0;
let last: string | null = null;
let texts = '';

class V {
  size: number = area(3);
  show(n: number): string { return show(n + 1); }
  area(): number { return area(this.size); }
  first(xs: number[]): number { return first(xs); }
  twice(): number { return twice(4) + [1, 2].map(twice).length; }
  limit(): number { return limit; }
  count(): number { count = count + 1; count++; count += 2; return count; }
  last(): string { last = 'set'; return last + (last === null ? '' : '!'); }
  texts(): string { texts = texts + 'a'; texts += 'b'; return texts; }
  static make(n: number): string { return make(n); }
  own(): string { const show = (n: number): string => 'local' + n; return show(1) + this.show(1); }
  given(area: number, show: (n: number) => string): string { return show(area); }
  later(): () => string { return () => show(area(2)); }
  recurse(n: number): number { return n === 0 ? 0 : 1 + this.recurse(n - 1); }
}
function make(n: number): string { return 'made ' + n; }
class W extends V {
  k: number;
  constructor() { super(); this.k = area(5) + twice(1); }
  run(): string { return show(9) + area(2) + limit + super.show(3); }
}
class Box<T> { v: T; constructor(v: T) { this.v = v; } show(): string { return show(1); } first(xs: T[]): T { return first(xs); } }
interface Shown { area(): number; }
class I implements Shown { area(): number { return area(7); } }
const message = 'of the module'; const name = 'its name';
class Oops extends Error { constructor(m: string) { super(m); } told(): string { return message + ', ' + name + ', ' + this.message; } }

const v = new V();
console.log(v.size, v.show(1), v.area(), v.first([5, 6]), v.twice(), v.limit());
console.log(v.count(), v.count(), count, v.last(), last, v.texts(), v.texts(), texts);
console.log(V.make(4), v.own(), v.given(3, n => 'g' + n), v.later()(), v.recurse(4));
console.log(new W().run(), new W().k, new W().show(2), new Box<number>(1).show(), new Box<number>(1).first([8]), new I().area());
console.log(new Oops('mine').told(), show(1), area(3));
export {};
`;

describe.skipIf(!hasCompiler())('A function or variable with the name of a method', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  it.each(['gc', 'ownership'] as Mode[])('is the one of the module (%s)', mode => {
    const js = ts.transpileModule(SOURCE, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
    expect(cpp.run(SOURCE, mode)).toEqual(execFileSync('node', ['--input-type=module', '-e', js]).toString().trim().split('\n'));
  }, 60000);
});
