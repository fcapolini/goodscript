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

describe.skipIf(!hasCompiler())('Closure captures', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', (mode: Mode) => {
    const flags = mode === 'ownership' ? ['-g', '-fsanitize=address'] : [];

    it.each(programs)('should %s', (_, source, expected) => {
      const result = cpp.exec(cpp.build(source, mode, c => c, flags));
      expect(result.stderr).toBe('');
      expect(result.stdout.trim().split('\n')).toEqual(expected);
    }, 60000);
  });

  it('should say why a built-in object cannot be a module variable', () => {
    expect(() => cpp.generate(`
const failure = new Error("boom");
function show(): void { console.log(failure.message); }
`, 'gc')).toThrow('a module variable holding a built-in object cannot be used by a function yet');
  });
});
