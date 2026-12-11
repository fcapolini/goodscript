/**
 * number, string and boolean values that may be null or undefined: held as
 * std::optional, and used as plain values where TypeScript knows there is one
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

/** Declarations, the body of a function, and what it prints */
const programs: Array<[string, string, string, string[]]> = [
  ['use a value after testing it', '', `
const x: number | undefined = 3;
if (x !== undefined) { console.log(x + 1); }
const word: string | undefined = "ab";
if (word !== undefined) { console.log(word.length); console.log(word + "c"); }
const flag: boolean | undefined = false;
if (flag !== undefined) { if (flag) { console.log("yes"); } else { console.log("no"); } }
`, ['4', '2', 'abc', 'no']],
  ['use a value after an early return', `
function twice(x: number | undefined): number {
  if (x === undefined) { return -1; }
  return x * 2;
}
function or(x?: number): number { return x !== undefined ? x : 7; }
function big(x?: number): boolean { return x !== undefined && x > 1; }
`, `
console.log(twice(4));
console.log(twice(undefined));
console.log(or());
console.log(or(1));
console.log(big());
console.log(big(5));
`, ['8', '-1', '7', '1', 'false', 'true']],
  ['assign, empty and compare', '', `
let x: number | undefined;
console.log(x);
x = 3;
console.log(x === 3);
x = undefined;
console.log(x === 3);
console.log(x === undefined);
x = 5;
console.log(x + 1);
const kept: number = x;
x = undefined;
console.log(kept);
`, ['undefined', 'true', 'false', 'true', '6', '5']],
  ['treat null the same way', `
function positive(n: number): number | null { if (n > 0) { return n; } return null; }
class H { n: number | null = null; }
`, `
const found = positive(2);
if (found !== null) { console.log(found + 1); }
console.log(positive(-1) === null);
const h = new H();
console.log(h.n === null);
h.n = 5;
if (h.n !== null) { console.log(h.n + 1); }
h.n = null;
console.log(h.n === null);
`, ['3', 'true', 'true', '6', 'true']],
  ['change an optional field', `
class Counter {
  n?: number;
  bump(): void {
    if (this.n !== undefined) { this.n = this.n + 1; this.n += 1; this.n++; }
  }
}
`, `
const c = new Counter();
c.bump();
console.log(c.n);
c.n = 1;
c.bump();
console.log(c.n);
`, ['undefined', '4']],
  ['leave out optional arguments', `
class C {
  constructor(public v?: number) {}
  label(id: number, name?: string): string {
    if (name !== undefined) { return name; }
    return "none";
  }
}
`, `
const c = new C();
console.log(c.v);
console.log(c.label(1));
console.log(c.label(1, "one"));
const d = new C(4);
if (d.v !== undefined) { console.log(d.v + 1); }
`, ['undefined', 'none', 'one', '5']],
  ['use a value asserted with !', '', `
let x: number | undefined = 3;
console.log(x! + 1);
let small: integer | undefined = 3;
console.log(small! + 1);
small = undefined;
console.log(small);
`, ['4', '4', 'undefined']],
  ['hold optionals in an array', '', `
const a: (number | undefined)[] = [1, undefined];
for (const x of a) {
  if (x !== undefined) { console.log(x + 1); } else { console.log(x); }
}
`, ['2', 'undefined']],
  ['look up a map without testing the key first', '', `
const m: Map<number, number> = new Map();
m.set(1, 10);
m.set(2, 0);
let sum = 0;
let missing = 0;
for (let i = 0; i < 4; i++) {
  const v = m.get(i);
  if (v === undefined) { missing += 1; continue; }
  sum += v;
}
console.log(sum);
console.log(missing);
const words: Map<string, string> = new Map();
console.log(\`got \${words.get("x")}\`);
`, ['10', '2', 'got undefined']],
  ['empty an array until it gives undefined', '', `
const a: number[] = [1, 2, 3];
let digits = 0;
let next = a.pop();
while (next !== undefined) { digits = digits * 10 + next; next = a.pop(); }
console.log(digits);
`, ['321']],
  ['sort with a comparator, which is an optional parameter', '', `
const a: number[] = [2, 3, 1];
a.sort((x, y) => x - y);
console.log(a[0]);
`, ['1']],
  // Guard: objects are pointers, which can be null themselves
  ['test an object for null', `
class Item { id: number = 1; }
`, `
let item: Item | null = null;
console.log(item === null);
item = new Item();
if (item !== null) { console.log(item.id); }
`, ['true', '1']],
];

describe.skipIf(!hasCompiler())('Optional values', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', (mode: Mode) => {
    it.each(programs)('should %s', (_, declarations, body, expected) => {
      const source = `${declarations}\nfunction run(): void {${body}}\nrun();\n`;
      const result = cpp.exec(cpp.build(source, mode));
      expect(result.stderr).toBe('');
      expect(result.stdout.trim().split('\n')).toEqual(expected);
    }, 60000);
  });
});
