/**
 * What functions and closures see of the variables around them. See
 * notes/planning/CLOSURE-CAPTURES-PLAN.md, which numbers the programs
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

/** A whole module, and what it prints */
const programs: Array<[string, string, string[]]> = [
  ['use a module constant in an arrow (8)', `
const limit = 3;
function run(): void {
  const next = () => limit + 1;
  console.log(next());
}
run();
`, ['4']],
  ['use a module variable in a function (9)', `
let count = 0;
function bump(): void { count += 1; count++; }
bump();
bump();
console.log(count);
`, ['4']],
  ['assign module variables in source order', `
let a = 1;
function read(): number { return a; }
console.log(read());
a = 2;
console.log(read());
const b = read() + 1;
const twice = () => b * 2;
console.log(twice());
`, ['1', '2', '6']],
  ['change a module variable from arrows and callbacks', `
const scale = 10;
let total = 0;
const add = (x: number): void => { total += x; };
add(2);
[3, 4].forEach(v => { total += v * scale; });
console.log(total);
`, ['72']],
  ['share module collections and objects with functions', `
class Item { count: number = 0; }
const items: number[] = [];
const table: Map<string, number> = new Map();
const seen = new Set<number>();
const item = new Item();
let other: Item | null = null;
function fill(): void {
  items.push(1);
  table.set("a", 1);
  seen.add(1);
  item.count += 1;
  other = item;
}
fill();
console.log(items.length + table.size + seen.size + item.count);
console.log(other === null);
`, ['4', 'false']],
  ['use module variables in a class', `
let made = 0;
class C {
  id: number = made + 1;
  count(): number { made += 1; return made; }
}
const c = new C();
console.log(c.count());
console.log(c.id);
`, ['1', '1']],
  ['hold an absent value in a module variable', `
let last: number | undefined;
function show(): void { console.log(last); }
function put(n: number): void { last = n; }
show();
put(4);
show();
`, ['undefined', '4']],
  ['use names that C and browsers also declare', `
let index = 0;
let y1 = 5;
let name = "a";
function step(): number {
  index += 1;
  name = name + "b";
  return index + y1;
}
console.log(step());
console.log(name);
`, ['6', 'ab']],
  ['prefer a parameter over a module variable of the same name', `
let size = 1;
function double(size: number): number {
  const twice = () => size * 2;
  return twice();
}
function read(): number { return size; }
console.log(double(5) + read());
`, ['11']],
  // Closures that stay local capture by reference
  ['see a change made after the arrow was created (2)', `
function run(): void { let x = 1; const f = () => x; x = 2; console.log(f()); }
run();
`, ['2']],
  ['assign a local inside an arrow (3)', `
function run(): void { let n = 0; const inc = () => { n += 1; n++; }; inc(); inc(); console.log(n); }
run();
`, ['4']],
  ['use `this` in an arrow (7)', `
class Sum {
  total: number = 0;
  by: number = 10;
  add(items: number[]): void { items.forEach(v => { this.total += v * this.by; }); }
  scaled(items: number[]): number[] {
    const scale = (v: number) => v * this.by;
    return items.map(scale);
  }
  size(): number { const read = () => this.total; this.total += 1; return read(); }
}
function run(): void {
  const s = new Sum();
  s.add([1, 2]);
  console.log(s.total);
  console.log(s.scaled([3])[0]);
  console.log(s.size());
}
run();
`, ['30', '30', '31']],
  ['use a local in a nested function (11)', `
function run(): void {
  let base = 1;
  function plus(n: number): number { return n + base; }
  base = 10;
  console.log(plus(1));
  function bump(): void { base += 1; }
  bump();
  console.log(base);
}
run();
`, ['11', '11']],
  ['assign locals from callbacks of built-in methods', `
function run(): void {
  const items = [3, 1, 2];
  let sum = 0;
  let calls = 0;
  items.forEach(v => { sum += v; });
  const doubled = items.map(v => { calls += 1; return v * 2; });
  const big = items.filter(v => { calls += 1; return v > 1; });
  items.sort((a, b) => { calls += 1; return a - b; });
  const names = new Set<string>();
  names.add("a");
  names.forEach(v => { sum += 1; });
  console.log(sum);
  console.log(doubled.length + big.length);
  console.log(calls > 6);
}
run();
`, ['7', '5', 'true']],
  ['call local closures from other local closures', `
function run(items: number[]): void {
  let count = 0;
  const tick = () => { count += 1; };
  function twice(): void { tick(); tick(); }
  items.forEach(v => twice());
  const weigh = (v: number) => { count += v * 10; };
  items.forEach(weigh);
  const outer = () => { const inner = () => { count += 100; }; inner(); };
  outer();
  console.log(count);
}
run([1, 2]);
`, ['134']],
  ['call a nested function from an arrow', `
function run(): void {
  let n = 1;
  function next(): number { n += 1; return n; }
  const f = () => next() + n;
  console.log(f());
}
run();
`, ['4']],
  // A closure that may outlive its creator keeps copies
  ['keep copies in a returned arrow', `
function make(): () => number { const x = 5; const f = () => x; return f; }
function wrap(): () => number { const y = 6; const g = () => y; return () => g(); }
console.log(make()() + wrap()());
`, ['11']],
  ['keep copies in a stored arrow', `
function build(): Array<() => number> {
  const fns: Array<() => number> = [];
  [1, 2].forEach(v => { const w = v * 10; fns.push(() => w); });
  return fns;
}
let total = 0;
for (const f of build()) { total += f(); }
console.log(total);
`, ['30']],
  ['return a nested function that uses no locals', `
function make(): (n: number) => number {
  function double(n: number): number { return n * 2; }
  return double;
}
console.log(make()(4));
`, ['8']],
  // A closure that may escape shares the variables that are reassigned
  ['return a counter (10)', `
function counter(): () => number { let n = 0; return () => { n += 1; return n; }; }
const a = counter();
const b = counter();
console.log(a());
console.log(a());
console.log(b());
`, ['1', '2', '1']],
  ['see later changes in a returned arrow', `
function make(): () => string {
  let name = "a";
  const read = () => name;
  name = name + "b";
  return read;
}
console.log(make()());
`, ['ab']],
  ['share a variable between two closures and their creator', `
function make(): Array<() => number> {
  let n = 10;
  const fns: Array<() => number> = [];
  fns.push(() => ++n);
  fns.push(() => n * 2);
  n += 1;
  return fns;
}
const made = make();
console.log(made[0]());
console.log(made[1]());
`, ['12', '24']],
  ['share a reassigned parameter', `
function from(start: number): () => number { start += 1; return () => start++; }
const next = from(5);
next();
console.log(next());
`, ['7']],
  ['share a reassigned arrow parameter', `
function run(): void {
  const make = (n: number): (() => number) => { const read = () => n; n += 1; return read; };
  console.log(make(1)());
}
run();
`, ['2']],
  ['share an object and a list that are replaced', `
class Box { v: number = 1; }
function make(): () => number {
  let box = new Box();
  let items: number[] = [];
  const read = () => box.v + items.length;
  box = new Box();
  box.v = 5;
  items = [1, 2];
  return read;
}
console.log(make()());
`, ['7']],
  ['share an absent value', `
function make(): () => void {
  let last: number | undefined;
  const show = () => { console.log(last); last = 3; };
  return show;
}
const show = make();
show();
show();
`, ['undefined', '3']],
  ['give each turn of a loop its own variable', `
function make(): Array<() => number> {
  const fns: Array<() => number> = [];
  for (let v of [1, 2]) { v *= 10; fns.push(() => v++); }
  let k = 0;
  while (k < 2) { let w = k; w += 100; fns.push(() => w); k++; }
  return fns;
}
let out = "";
for (const f of make()) { out = out + f() + " "; }
console.log(out);
`, ['10 20 100 101']],
  ['return a nested function that uses locals', `
function make(step: number): () => number {
  let total = 0;
  function add(): number { total += step; return total; }
  return add;
}
const add = make(5);
add();
console.log(add());
`, ['10']],
  ['keep `this` alive in a returned arrow (7)', `
class Tally {
  n: number = 0;
  bump(): void { this.n += 1; }
  ticker(): () => number { return () => { this.bump(); return this.n; }; }
  nested(): () => () => number { return () => () => this.n; }
}
function make(): () => number { const t = new Tally(); t.bump(); return t.ticker(); }
function deep(): () => () => number { const t = new Tally(); t.bump(); return t.nested(); }
const tick = make();
console.log(tick());
console.log(tick());
console.log(deep()()());
`, ['2', '3', '1']],
  ['store an arrow that uses `this`', `
class Names {
  prefix: string = "n";
  all(items: number[]): Array<() => string> {
    const fns: Array<() => string> = [];
    items.forEach(v => { fns.push(() => this.prefix + v); });
    return fns;
  }
}
function make(): Array<() => string> { const names = new Names(); return names.all([1, 2]); }
for (const f of make()) { console.log(f()); }
`, ['n1', 'n2']],
  ['call a function that returns closures before it is written', `
function use(): number { const c = pick(true); c(); return c(); }
function pick(up: boolean): () => number {
  let n = 0;
  if (up) { return () => ++n; }
  return () => --n;
}
console.log(use());
`, ['2']],
  // A closure that calls itself is handed itself
  ['call itself from an arrow (12)', `
function run(): void {
  let calls = 0;
  const fact = (n: number): number => { calls += 1; return n <= 1 ? 1 : n * fact(n - 1); };
  const walk = (n: number): void => { if (n > 0) { walk(n - 1); } else { calls += 100; } };
  walk(2);
  console.log(fact(4));
  console.log(calls);
}
run();
const half = (n: number): number => n < 2 ? n : half(n / 2);
console.log(half(8));
`, ['24', '104', '1']],
  ['walk a tree with recursive closures and callbacks', `
class Item { value: number = 1; kids: Item[] = []; }
function run(): void {
  const root = new Item();
  root.kids.push(new Item());
  let total = 0;
  const visit = (n: Item): void => { total += n.value; n.kids.forEach(visit); };
  function walk(n: Item): void { total += n.value; n.kids.forEach(k => walk(k)); }
  visit(root);
  walk(root);
  console.log(total);
}
run();
`, ['4']],
  ['return closures that call themselves', `
function factorial(): (n: number) => number {
  const base = 1;
  function fact(n: number): number { if (n <= 1) { return base; } return n * fact(n - 1); }
  return fact;
}
function adder(step: number): (n: number) => number {
  let hits = 0;
  const sum = (n: number): number => { hits += 1; return n <= 0 ? hits : step + sum(n - 1); };
  return sum;
}
function power(): () => number {
  const base = 2;
  function pow(n: number): number { if (n === 0) { return 1; } return base * pow(n - 1); }
  return () => pow(5);
}
class C {
  step: number = 3;
  total(): () => number {
    const sum = (n: number): number => n <= 0 ? 0 : this.step + sum(n - 1);
    return () => sum(2);
  }
}
function fromC(): () => number { const c = new C(); return c.total(); }
function run(): void {
  const f = factorial();
  const g = adder(10);
  console.log(f(4));
  console.log(g(2));
  console.log(power()());
  console.log(fromC()());
}
run();
`, ['24', '23', '32', '6']],
  // A field can hold a function
  ['call an arrow stored in a field (13)', `
class H {
  f: () => number = () => 7;
  g: (a: number) => number;
  constructor(g: (a: number) => number) { this.g = g; }
  both(): number { return this.f() + this.g(1); }
}
const h = new H((a) => a + 1);
console.log(h.f());
console.log(h.g(2));
console.log(h.both());
const f = h.f;
console.log(f());
`, ['7', '3', '9', '7']],
  ['take parameter types from the field an arrow goes into', `
interface Op { apply: (x: number) => number; }
class Triple implements Op { apply: (x: number) => number = (x) => x * 3; }
class Shout { run: (s: string) => string = (s) => s + "!"; }
class Held { constructor(public f: (x: number) => number) {} }
function use(o: Op): number { return o.apply(2); }
const t = new Triple();
const shout = new Shout();
const held = new Held((x) => x * 2);
console.log(use(t));
console.log(shout.run("a"));
console.log(held.f(4));
`, ['6', 'a!', '8']],
  ['call a function that may be absent', `
class H {
  cb: ((n: number) => number) | null = null;
  note?: (n: number) => void;
  use(): number { if (this.cb === null) { return 0; } return this.cb(2); }
  fire(): void { if (this.note) { this.note(5); } }
}
function pick(yes: boolean): (() => number) | null { if (yes) { return () => 1; } return null; }
function run(): void {
  const h = new H();
  console.log(h.use());
  h.fire();
  h.cb = (n) => n + 1;
  h.note = (n) => { console.log(n); };
  console.log(h.use());
  h.fire();
  let f = pick(false);
  console.log(f === null);
  f = pick(true);
  if (f !== null) { console.log(f()); }
}
run();
`, ['0', '3', '5', 'true', '1']],
  // Guards: these worked before, or since collections became shared
  ['read a local constant (1)', `
function run(): void { const x = 1; const f = () => x; console.log(f()); }
run();
`, ['1']],
  ['push to a local array inside an arrow (4)', `
function run(): void { const a: number[] = []; const f = () => { a.push(1); }; f(); console.log(a.length); }
run();
`, ['1']],
  ['see a push made after the arrow was created (5)', `
function run(): void { const a: number[] = []; const f = () => a.length; a.push(1); console.log(f()); }
run();
`, ['1']],
  ['change a field of a captured object (6)', `
class H { n: number = 0; }
function run(): void { const h = new H(); const f = () => { h.n += 1; }; f(); console.log(h.n); }
run();
`, ['1']],
  ['give each arrow its own loop value (14)', `
function run(): void {
  const all: Array<() => number> = [];
  for (let i = 0; i < 3; i++) { all.push(() => i); }
  for (const f of all) { console.log(f()); }
}
run();
`, ['0', '1', '2']],
];

// A dangling reference to a returned function's locals is only caught with the
// second flag
const ASAN = ['-g', '-fsanitize=address', '-fsanitize-address-use-after-return=always'];

describe.skipIf(!hasCompiler())('Closure captures', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', (mode: Mode) => {
    const flags = mode === 'ownership' ? ASAN : [];

    it.each(programs)('should %s', (_, source, expected) => {
      const result = cpp.exec(cpp.build(source, mode, c => c, flags));
      expect(result.stderr).toBe('');
      expect(result.stdout.trim().split('\n')).toEqual(expected);
    }, 60000);
  });

  it('should free what an escaping closure holds, once the closure is gone', () => {
    const source = `
class N { id: number = 1; use(): () => number { return () => this.id; } }
class P { id: number = 2; }
function self(): () => number { return new N().use(); }
function cell(): () => number { let p = new P(); const read = () => p.id; p = new P(); return read; }
function run(): void {
  const f = self();
  const g = cell();
  console.log(f() + g());
}
run();
console.log("done");
`;
    // Make the classes announce their destruction
    const announce = (code: string) => code.replace(
      /^(\s*)class (N|P)( : [^{]*)? \{\n\s*public:\n/gm,
      (match, indent, name) => `${match}${indent}  ~${name}() { std::puts("destroyed ${name}"); }\n`);
    const binary = cpp.build(source, 'ownership', announce, ASAN);

    // The first P goes when it is replaced, the rest when the closures do
    expect(cpp.exec(binary).stdout.trim().split('\n'))
      .toEqual(['destroyed P', '3', 'destroyed P', 'destroyed N', 'done']);
  }, 60000);

  it.each([
    ['a loop variable changed in the loop body', `
function run(): void {
  const fns: Array<() => number> = [];
  for (let i = 0; i < 3; i++) { fns.push(() => i); i += 1; }
}`, "a `for` loop variable changed outside the loop's own step"],
    ['a reassigned constructor parameter', `
class C {
  read: number = 0;
  constructor(n: number) { const fns: Array<() => number> = []; fns.push(() => n); n += 1; }
}`, 'a constructor parameter that is reassigned'],
    ['an optional call', `
class H { cb: (() => void) | null = null; fire(): void { this.cb?.(); } }`, '?.() is not supported yet'],
  ])('should refuse %s', (_, source, message) => {
    expect(() => cpp.generate(source, 'gc')).toThrow(message);
  });

  it('should not let a constructor hand out `this` before it can be shared', () => {
    expect(() => cpp.generate(`
class C {
  id: number = 1;
  constructor(fns: Array<() => number>) { fns.push(() => this.id); }
}`, 'ownership')).toThrow('before the object can be shared');
  });

  it('should say why a built-in object cannot be a module variable', () => {
    expect(() => cpp.generate(`
const failure = new Error("boom");
function show(): void { console.log(failure.message); }
`, 'gc')).toThrow('a module variable holding a built-in object cannot be used by a function yet');
  });
});
