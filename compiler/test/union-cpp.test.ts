/**
 * Union types of several types (`string | number`, `Circle | Square`) in generated C++: a value that holds
 * one of them, and the checks that tell which (`typeof`, `instanceof`, `in`, a literal `kind`, `===`)
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('Union types in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  const cases: Record<string, [string, string[]]> = {
  discr: [`
  interface Circle { kind: 'circle'; r: number }
  interface Square { kind: 'square'; s: number }
  type Shape = Circle | Square;
  function area(sh: Shape): number {
    if (sh.kind === 'circle') { return 3 * sh.r * sh.r; }
    return sh.s * sh.s;
  }
  const a: Shape = { kind: 'circle', r: 2 };
  const b: Shape = { kind: 'square', s: 3 };
  console.log(area(a)); console.log(area(b));
  `, ['12','9']],
  classes: [`
  class Cat { name: string = 'c'; meow(): string { return 'meow ' + this.name; } }
  class Dog { name: string = 'd'; bark(): string { return 'woof ' + this.name; } }
  function speak(p: Cat | Dog): string {
    if (p instanceof Cat) { return p.meow(); }
    return p.bark();
  }
  console.log(speak(new Cat())); console.log(speak(new Dog()));
  `, ['meow c','woof d']],
  inop: [`
  interface A { x: number }
  interface B { y: string }
  function f(v: A | B): string {
    if ('x' in v) { return 'x' + v.x; }
    return 'y' + v.y;
  }
  console.log(f({ x: 1 })); console.log(f({ y: 'q' }));
  `, ['x1','yq']],
  arrays: [`
  const xs: (string | number)[] = [1, 'a', 2];
  let total = 0; let text = '';
  for (const x of xs) {
    if (typeof x === 'number') { total += x; } else { text += x; }
  }
  console.log(total); console.log(text);
  `, ['3','a']],
  fields: [`
  class Box { value: string | number = 0; }
  const b = new Box();
  b.value = 'zz';
  if (typeof b.value === 'string') { console.log(b.value.length); }
  b.value = 7;
  console.log(typeof b.value === 'number' ? b.value + 1 : -1);
  `, ['2','8']],
  ret: [`
  function pick(n: number): string | number | boolean {
    if (n === 0) return 'zero';
    if (n === 1) return 10;
    return true;
  }
  function d(v: string | number | boolean): string {
    if (typeof v === 'string') return 's' + v;
    else if (typeof v === 'number') return 'n' + v;
    return 'b' + v;
  }
  console.log(d(pick(0))); console.log(d(pick(1))); console.log(d(pick(2)));
  `, ['szero','n10','btrue']],
  eq: [`
  function f(v: string | number): string {
    if (v === 'a') return 'is a';
    if (v === 3) return 'is 3';
    return 'other';
  }
  console.log(f('a')); console.log(f(3)); console.log(f('b')); console.log(f(4));
  `, ['is a','is 3','other','other']],
  withnull: [`
  function f(v: string | number | null): string {
    if (v === null) return 'null';
    if (typeof v === 'string') return 'str ' + v;
    return 'num ' + v;
  }
  console.log(f(null)); console.log(f('x')); console.log(f(2));
  `, ['null','str x','num 2']],
  sw: [`
  interface Circle { kind: 'circle'; r: number }
  interface Square { kind: 'square'; s: number }
  function name(sh: Circle | Square): string {
    switch (sh.kind) {
      case 'circle': return 'c' + sh.r;
      case 'square': return 's' + sh.s;
    }
  }
  console.log(name({ kind: 'circle', r: 1 })); console.log(name({ kind: 'square', s: 2 }));
  `, ['c1','s2']],
  log: [`
  const v: string | number = 'hey';
  console.log(v);
  let w: string | number = 4;
  console.log(w);
  `, ['hey','4']],
  passthrough: [`
function id(v: string | number): string | number { return v; }
function show(v: string | number): string { return typeof v === 'string' ? 's' + v : 'n' + v; }
console.log(show(id('a'))); console.log(show(id(2)));
`, ['sa','n2']],
loglive: [`
function f(v: string | number): void { console.log(v); }
f('q'); f(5);
`, ['q','5']],
arrays2: [`
function size(v: string[] | number): number {
  if (typeof v === 'number') return v;
  return v.length;
}
console.log(size(['a','b'])); console.log(size(9));
`, ['2','9']],
mapval: [`
const m = new Map<string, string | number>();
m.set('a', 1); m.set('b', 'x');
const a = m.get('a');
let out = '';
for (const k of ['a','b']) {
  const v = m.get(k);
  if (v !== undefined) { out += typeof v === 'number' ? 'n' : 's'; }
}
console.log(out);
`, ['ns']],
objfield: [`
interface Item { label: string; value: string | number }
const items: Item[] = [{ label: 'a', value: 1 }, { label: 'b', value: 'two' }];
let t = '';
for (const it of items) {
  const v = it.value;
  if (typeof v === 'string') t += it.label + v; else t += it.label + (v * 2);
}
console.log(t);
`, ['a2btwo']],
assignloop: [`
function step(v: string | number): string | number {
  if (typeof v === 'number') return v + 1;
  return v + '!';
}
let v: string | number = 0;
for (let i = 0; i < 3; i++) { v = step(v); }
console.log(v);
v = 'z';
v = step(v);
console.log(v);
`, ['3','z!']],
nullable3: [`
class Holder { v: string | number | null = null; }
const h = new Holder();
console.log(h.v === null);
h.v = 'x';
if (h.v !== null) { console.log(typeof h.v === 'string' ? 'str' : 'num'); }
h.v = 4;
console.log(h.v === null);
`, ['true','str','false']],
undef: [`
function f(v?: string | number): string {
  if (v === undefined) return 'none';
  return typeof v === 'string' ? 's' : 'n';
}
console.log(f()); console.log(f('a')); console.log(f(1));
`, ['none','s','n']],
three: [`
class A { a: number = 1; }
class B { b: number = 2; }
class C { c: number = 3; }
function f(v: A | B | C): number {
  if (v instanceof A) return v.a;
  if (v instanceof B) return v.b;
  return v.c;
}
console.log(f(new A()) + f(new B()) * 10 + f(new C()) * 100);
`, ['321']],
common: [`
class A { n: number = 1; get(): number { return this.n; } }
class B { n: number = 2; get(): number { return this.n * 10; } }
function f(v: A | B): number { return v.n + v.get(); }
console.log(f(new A())); console.log(f(new B()));
`, ['2','22']],
closure: [`
function f(v: string | number): () => string {
  if (typeof v === 'string') { return () => 'c' + v; }
  return () => 'n';
}
console.log(f('x')()); console.log(f(1)());
`, ['cx','n']],
obj: [`
class A { n: number = 1; }
function f(v: A | string): string {
  if (typeof v === 'object') return 'obj' + v.n;
  return v;
}
console.log(f(new A())); console.log(f('s'));
`, ['obj1','s']],
ternary: [`
function f(v: string | number): number { return typeof v === 'string' ? v.length : v; }
console.log(f('abc')); console.log(f(7));
`, ['3','7']],
andand: [`
function f(v: string | number): boolean { return typeof v === 'string' && v.length > 2; }
console.log(f('abc')); console.log(f('a')); console.log(f(3));
`, ['true','false','false']],
generic: [`
function first<T>(xs: T[]): T | string { return xs.length > 0 ? xs[0] : 'none'; }
const r = first<number>([]);
console.log(typeof r === 'string' ? r : 'num');
`, ['none']],
  };

  describe.each(['gc', 'ownership'] as const)('%s', (mode) => {
    for (const [name, [source, expected]] of Object.entries(cases)) {
      it(`should run ${name}`, () => {
        expect(cpp.run(source, mode)).toEqual(expected);
      });
    }
  });
});
