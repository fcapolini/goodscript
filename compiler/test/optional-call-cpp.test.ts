/**
 * `x?.method()`: the whole call is skipped when `x` is empty, and gives
 * undefined (an empty std::optional for a number or string)
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const classes = `class N {
  id: number = 1;
  bump(): void { this.id = this.id + 1; console.log("bump"); }
  get(): number { return this.id; }
  name(): string { return "n"; }
}
class V { m: share<N> | null = null; u?: use<N>; }
`;
const inFunction = (body: string) => `${classes}
const v = new V();
const a: share<N> = new N();
v.u = a;
function g(w: V): void { ${body} }
g(v);`;

const programs: Array<[string, string, string[]]> = [
  ['skip a call that returns nothing when the object is empty', inFunction('w.m?.bump(); console.log("done");'), ['done']],
  ['make a call that returns nothing when the object is there', inFunction('w.m = new N(); w.m?.bump(); console.log("done");'), ['bump', 'done']],
  ['call through a use<T> field', inFunction('w.u?.bump(); console.log("done");'), ['bump', 'done']],
  ['give undefined for a number when the object is empty', inFunction('console.log(w.m?.get());'), ['undefined']],
  ['give a number when the object is there', inFunction('w.m = new N(); console.log(w.m?.get());'), ['1']],
  ['give a number through a use<T> field', inFunction('console.log(w.u?.get());'), ['1']],
  ['give undefined for a string when the object is empty', inFunction('console.log(w.m?.name());'), ['undefined']],
  ['replace an empty result with ??', inFunction('console.log(w.m?.get() ?? 5);'), ['5']],
  ['keep a present result with ??', inFunction('w.m = new N(); console.log(w.m?.get() ?? 5);'), ['1']],
  ['keep the result in a local and test it', inFunction(
    'const x = w.m?.get(); if (x !== undefined) { console.log(x + 1); } else { console.log("none"); }'), ['none']],
  ['call through a parameter', `class N { id: number = 1; get(): number { return this.id; } bump(): void { console.log("bump"); } }
function f(r: use<N> | null): void { r?.bump(); console.log(r?.get() ?? -1); }
const a: share<N> = new N();
f(a);
f(null);`, ['bump', '1', '-1']],
];

/** A chain: the object of one ?. is the result of another call */
const chainClasses = `class N {
  id: number = 1;
  next: share<N> | null = null;
  name: string = "n";
  bump(): void { console.log("bump"); }
  get(): number { return this.id; }
  self(): N { return this; }
  maybe(): N | null { return this.next; }
  make(): N | null { console.log("made"); return this.next; }
}
`;
const inChain = (body: string) => `${chainClasses}
function g(a: N | null, b: N | null): void { ${body} }
const x: share<N> = new N();
const y: share<N> = new N();
x.next = y;
g(x, null);`;

const chains: Array<[string, string, string[]]> = [
  ['call a method on the result of an optional call', inChain('console.log(a?.self()?.get());'), ['1']],
  ['give undefined when the first object is empty', inChain('console.log(b?.self()?.get());'), ['undefined']],
  ['give undefined when a link in the middle is empty', inChain('console.log(a?.maybe()?.maybe()?.get());'), ['undefined']],
  ['read a field of the result of an optional call', inChain('console.log(a?.self()?.id);'), ['1']],
  ['read a string field of the result', inChain('console.log(a?.self()?.name);'), ['n']],
  ['give undefined for a field when the first object is empty', inChain('console.log(b?.self()?.id);'), ['undefined']],
  ['skip a call at the end of a chain', inChain('a?.self()?.bump(); b?.self()?.bump(); console.log("done");'), ['bump', 'done']],
  ['give an empty object at the end of a chain', inChain('const r = a?.maybe()?.maybe(); console.log(r === null ? "null" : "obj");'), ['null']],
  ['replace an empty chain with ??', inChain('console.log(a?.maybe()?.maybe()?.get() ?? 42);'), ['42']],
  ['evaluate the object of ?. once', inChain('console.log(a?.make()?.get());'), ['made', '1']],
  ['not evaluate the rest when the object is empty', inChain('console.log(b?.make()?.get());'), ['undefined']],
];

describe.skipIf(!hasCompiler())('Optional chains of calls', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', (mode: Mode) => {
    it.each(chains)('should %s', (_, source, expected) => {
      expect(cpp.run(source, mode)).toEqual(expected);
    }, 60000);
  });
});

describe.skipIf(!hasCompiler())('Optional method calls', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', (mode: Mode) => {
    it.each(programs)('should %s', (_, source, expected) => {
      expect(cpp.run(source, mode)).toEqual(expected);
    }, 60000);
  });
});
