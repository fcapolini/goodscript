/**
 * Arrays, maps and sets are shared, as in TypeScript: every name for one sees
 * every change
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

/** Declarations, the body of a function, and what it prints */
const programs: Array<[string, string, string, string[]]> = [
  ['see a push through another name', '', `
const a: number[] = [];
const b = a;
b.push(1);
console.log(a.length);
`, ['1']],
  ['let a function push to its argument', `
function add(xs: number[]): void { xs.push(1); }
`, `
const a: number[] = [];
add(a);
console.log(a.length);
`, ['1']],
  ['push to a local alias of a field', `
class H { items: number[] = []; }
`, `
const h = new H();
const xs = h.items;
xs.push(1);
console.log(h.items.length);
`, ['1']],
  ['push to an array a method returned', `
class H { items: number[] = []; all(): number[] { return this.items; } }
`, `
const h = new H();
h.all().push(1);
console.log(h.items.length);
`, ['1']],
  ['share an array given to a constructor', `
class H { constructor(public items: number[]) {} }
`, `
const a: number[] = [];
const h = new H(a);
a.push(1);
console.log(h.items.length);
`, ['1']],
  ['push to a row of a nested array', '', `
const grid: number[][] = [[1]];
const row = grid[0];
row.push(2);
console.log(grid[0].length);
`, ['2']],
  ['compare arrays by identity', '', `
const a: number[] = [1];
const b = a;
const c: number[] = [1];
console.log(a === b);
console.log(a === c);
console.log(a !== c);
`, ['true', 'false', 'true']],
  ['give each object its own array', `
class H { items: number[] = []; }
`, `
const first = new H();
const second = new H();
first.items.push(1);
console.log(second.items.length);
`, ['0']],
  ['copy with slice and concat', '', `
const a: number[] = [1, 2];
const b = a.slice();
const c = a.concat(b);
b.push(3);
c.push(4);
console.log(a.length);
console.log(b.length);
console.log(c.length);
console.log(a === b);
`, ['2', '3', '5', 'false']],
  ['sort and reverse in place and return the same array', '', `
const a: number[] = [2, 3, 1];
const sorted = a.sort((x, y) => x - y);
console.log(a[0]);
console.log(sorted === a);
const reversed = a.reverse();
console.log(a[0]);
console.log(reversed === a);
`, ['1', 'true', '3', 'true']],
  ['keep walking the same array when the field is replaced', `
class H { items: number[] = [1, 2, 3]; }
`, `
const h = new H();
let sum = 0;
for (const x of h.items) { h.items = []; sum += x; }
console.log(sum);
console.log(h.items.length);
`, ['6', '0']],
  ['finish forEach when the field is replaced', `
class H { items: number[] = [1, 2, 3]; sum: number = 0; }
`, `
const h = new H();
h.items.forEach(x => { h.items = []; h.sum += x; });
console.log(h.sum);
console.log(h.items.length);
`, ['6', '0']],
  ['let a function set into a map argument', `
function add(m: Map<string, number>): void { m.set("a", 1); }
`, `
const m: Map<string, number> = new Map();
add(m);
console.log(m.size);
`, ['1']],
  ['see a set and a delete through another name', '', `
const m: Map<string, number> = new Map();
const n = m;
n.set("a", 1);
console.log(m.get("a"));
console.log(m.has("a"));
m.delete("a");
console.log(n.size);
`, ['1', 'true', '0']],
  ['share a map held in a field', `
class H {
  table: Map<string, number> = new Map();
  all(): Map<string, number> { return this.table; }
}
`, `
const h = new H();
const alias = h.table;
alias.set("a", 1);
h.all().set("b", 2);
console.log(h.table.size);
`, ['2']],
  ['compare maps by identity', '', `
const m: Map<string, number> = new Map();
const n = m;
const other: Map<string, number> = new Map();
console.log(m === n);
console.log(m === other);
console.log(m !== other);
`, ['true', 'false', 'true']],
  ['change an array held in a map', '', `
const m: Map<string, number[]> = new Map();
const row: number[] = [1];
m.set("a", row);
row.push(2);
m.get("a").push(3);
console.log(m.get("a").length);
console.log(row.length);
`, ['3', '3']],
  ['change a map held in an array', '', `
const m: Map<string, number> = new Map();
const maps: Map<string, number>[] = [m];
const first = maps[0];
first.set("a", 1);
console.log(m.size);
`, ['1']],
  ['keep walking the same map when the field is replaced', `
class H { table: Map<string, number> = new Map(); }
`, `
const h = new H();
h.table.set("a", 1);
h.table.set("b", 2);
let sum = 0;
for (const [k, v] of h.table) { h.table = new Map(); sum += v; }
console.log(sum);
console.log(h.table.size);
`, ['3', '0']],
  ['finish a map forEach when the field is replaced', `
class H { table: Map<string, number> = new Map(); sum: number = 0; }
`, `
const h = new H();
h.table.set("a", 1);
h.table.set("b", 2);
h.table.forEach((v, k) => { h.table = new Map(); h.sum += v; });
console.log(h.sum);
console.log(h.table.size);
`, ['3', '0']],
  ['assign to an element', '', `
const a: number[] = [1, 2];
const b = a;
a[0] = 9;
console.log(b[0]);
console.log(b.length);
`, ['9', '2']],
  ['grow an array written past its end', '', `
const a: number[] = [];
a[2] = 3;
console.log(a.length);
console.log(a[0]);
console.log(a[2]);
`, ['3', '0', '3']],
  ['assign to elements of fields, rows and arguments', `
class H {
  names: string[] = ["a"];
  rename(i: number, name: string): void { this.names[i] = name; }
}
function clear(xs: boolean[]): void { xs[0] = false; }
`, `
const h = new H();
h.rename(0, "b");
h.names[1] = h.names[0];
console.log(h.names[1]);
const grid: number[][] = [[1], [2]];
grid[1][0] = 5;
grid[0] = grid[1];
grid[0][0] += 1;
console.log(grid[1][0]);
const flags: boolean[] = [true];
clear(flags);
console.log(flags[0]);
`, ['b', '6', 'false']],
  ['use an element assignment as a value', '', `
const a: number[] = [0, 0];
let x = 0;
x = a[0] = a[5] = 7;
console.log(x);
console.log(a[0] + a[5]);
`, ['7', '14']],
  ['assign an object to an element', `
class Item { constructor(public count: number) {} }
`, `
const items: Item[] = [new Item(1)];
items[0] = new Item(2);
items[1] = items[0];
items[1].count += 3;
console.log(items[0].count);
console.log(items.length);
`, ['5', '2']],
  ['compound assign to elements', '', `
const a: number[] = [1, 2, 3];
const at: number[] = [2];
let i = 0;
a[i] += 10;
a[i + 1] *= 4;
a[at[0]] -= 1;
a[a.length - 1] += 100;
console.log(a[0]);
console.log(a[1]);
console.log(a[2]);
const words: string[] = ["a"];
words[0] += "b";
console.log(words[0]);
`, ['11', '8', '102', 'ab']],
  ['fill an array by index', '', `
const a: number[] = [];
for (let i = 0; i < 100000; i++) { a[i] = i; }
console.log(a.length);
console.log(a[99999]);
`, ['100000', '99999']],
  ['write elements while iterating', '', `
const a: number[] = [1];
let seen = 0;
for (const x of a) { if (x < 4) { a[x] = x + 1; } seen += 1; }
console.log(seen);
`, ['4']],
  ['use a set', '', `
const s = new Set<number>();
s.add(1).add(2);
s.add(1);
console.log(s.size);
console.log(s.has(1));
console.log(s.delete(1));
console.log(s.delete(1));
console.log(s.has(1));
s.clear();
console.log(s.size);
`, ['2', 'true', 'true', 'false', 'false', '0']],
  ['share a set', `
function add(s: Set<string>): void { s.add("a"); }
class H {
  constructor(public seen: Set<string>) {}
  all(): Set<string> { return this.seen; }
}
`, `
const s: Set<string> = new Set();
const other = s;
add(other);
const h = new H(s);
h.all().add("b");
console.log(s.size);
console.log(h.seen === s);
console.log(s === new Set<string>());
`, ['2', 'true', 'false']],
  ['build a new set from an array or a set', '', `
const a: number[] = [1, 2, 2, 3];
const s = new Set<number>(a);
const copy = new Set(s);
copy.add(4);
const none = new Set<string>([]);
console.log(s.size);
console.log(copy.size);
console.log(s === copy);
console.log(new Set([5, 6]).size);
console.log(none.size);
`, ['3', '4', 'false', '2', '0']],
  ['visit values added to a set during a loop', '', `
const s = new Set<number>([1]);
let sum = 0;
for (const x of s) { if (x < 5) { s.add(x + 1); } sum += x; }
console.log(sum);
console.log(s.size);
`, ['15', '5']],
  ['keep walking the same set when the field is replaced', `
class H { seen: Set<number> = new Set(); sum: number = 0; }
`, `
const h = new H();
h.seen.add(1);
h.seen.add(2);
for (const x of h.seen) { h.seen = new Set(); h.sum += x; }
h.seen.add(4);
h.seen.forEach(x => { h.seen = new Set<number>(); h.sum += x; });
console.log(h.sum);
console.log(h.seen.size);
`, ['7', '0']],
  ['hold sets in other collections', '', `
const m: Map<string, Set<number>> = new Map();
m.set("a", new Set<number>());
m.get("a").add(1);
const list: Set<number>[] = [new Set<number>()];
list[0].add(1);
console.log(m.get("a").size);
console.log(list[0].size);
`, ['1', '1']],
  ['put objects in a set', `
class Item { count: number = 0; }
`, `
const item = new Item();
const s = new Set<Item>();
s.add(item);
s.add(item);
s.add(new Item());
console.log(s.size);
console.log(s.has(item));
for (const each of s) { each.count += 1; }
console.log(item.count);
`, ['2', 'true', '1']],
  ['walk the values of a set', '', `
const s = new Set<string>(["x", "y"]);
for (const word of s.values()) { console.log(word); }
`, ['x', 'y']],
  ['use the members of objects met in a loop', `
class Item { count: number = 0; hit(): void { this.count += 1; } }
`, `
const items: Item[] = [new Item()];
for (const item of items) { item.hit(); item.count += 1; }
console.log(items[0].count);
`, ['2']],
  ['read a missing key as undefined', `
class Item { id: number = 7; }
class H { table: Map<string, use<Item>> = new Map(); }
`, `
const numbers: Map<string, number> = new Map();
const words: Map<string, string> = new Map();
const items: Map<string, share<Item>> = new Map();
console.log(numbers.get("x"));
console.log(numbers.get("x")! + 1);
console.log(words.get("x")!.length);
console.log(items.get("x") === undefined);
const h = new H();
console.log(h.table.get("x") === undefined);
console.log(numbers.size);
`, ['undefined', '1', '0', 'true', 'true', '0']],
  ['say that a missing key is absent to an optional destination', `
function find(m: Map<string, number>): number | undefined { return m.get("x"); }
`, `
const m: Map<string, number> = new Map();
const direct: number | undefined = m.get("x");
console.log(direct === undefined);
m.set("x", 0);
const found: number | undefined = m.get("x");
console.log(found === undefined);
`, ['true', 'false']],
  ['take elements from an array and use them', `
function double(n: number): number { return n * 2; }
function last(xs: number[]): number { return xs.pop()!; }
`, `
const a: number[] = [1, 2, 3, 4];
const x = a.pop();
let total = 0;
total += a.shift()!;
const doubled = double(a.pop()!);
console.log(x);
console.log(total);
console.log(doubled);
console.log(last(a));
const words: string[] = ["ab"];
console.log(words.pop()!.length);
`, ['4', '1', '6', '2', '2']],
  ['take undefined from an empty array', `
class Item { id: number = 7; }
`, `
const numbers: number[] = [];
console.log(numbers.pop());
console.log(numbers.shift()! + 1);
const flags: boolean[] = [];
console.log(flags.pop());
const items: Item[] = [new Item()];
console.log(items.pop()!.id);
const none = items.pop();
console.log(none === undefined);
console.log(items.shift() === undefined);
console.log(items.length);
`, ['undefined', '1', 'undefined', '7', 'true', 'true', '0']],
  ['say that an empty array had nothing to an optional destination', `
class H { constructor(public xs: string[]) {} next(): string | undefined { return this.xs.shift(); } }
`, `
const a: number[] = [];
const none: number | undefined = a.pop();
console.log(none === undefined);
a.push(0);
const zero: number | undefined = a.shift();
console.log(zero === undefined);
const h = new H([]);
const word: string | undefined = h.xs.pop();
console.log(word === undefined);
`, ['true', 'false', 'true']],
  ['return the new length from push and unshift', '', `
const a: number[] = [];
const first = a.push(4);
const second = a.unshift(3);
console.log(first);
console.log(second);
const flags: boolean[] = [];
console.log(flags.push(true));
console.log(flags.unshift(false));
`, ['1', '2', '1', '2']],
  // Guards: these worked while collections were copied
  ['push to an array field', `
class H { items: number[] = []; }
`, `
const h = new H();
h.items.push(1);
console.log(h.items.length);
`, ['1']],
  ['fill a field in a loop and iterate it', `
class H { items: number[] = []; }
`, `
const h = new H();
for (let i = 0; i < 20; i++) { h.items.push(i); }
let sum = 0;
for (const x of h.items) { sum += x; }
console.log(sum);
`, ['190']],
  ['change an object taken from an array', `
class Item { count: number = 0; }
`, `
const items: Item[] = [new Item()];
const first = items[0];
first.count = 5;
console.log(items[0].count);
`, ['5']],
];

describe.skipIf(!hasCompiler())('Shared collections', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', (mode: Mode) => {
    const flags = mode === 'ownership' ? ['-g', '-fsanitize=address'] : [];

    it.each(programs)('should %s', (_, declarations, body, expected) => {
      const source = `${declarations}\nfunction run(): void {${body}}\nrun();\n`;
      const result = cpp.exec(cpp.build(source, mode, c => c, flags));
      expect(result.stderr).toBe('');
      expect(result.stdout.trim().split('\n')).toEqual(expected);
    }, 60000);
  });

  it.each(['gc', 'ownership'] as const)('should reject a negative index in %s mode', mode => {
    const result = cpp.exec(cpp.build(`
function run(): void { const a: number[] = [1]; a[a.length - 2] = 5; console.log("kept going"); }
run();
`, mode));
    expect(result.status).not.toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('Array index must not be negative');
  }, 60000);

  it.each([
    ['map', 'const m: Map<number, number> = new Map();', 'm.set(i, i)'],
    ['set', 'const m = new Set<number>();', 'm.add(i)'],
  ])('should free a local %s in GC mode', (_, declare, insert) => {
    // Two hundred of 20,000 entries, one at a time: far over the limit if kept
    const binary = cpp.build(`
function fill(): number {
  ${declare}
  for (let i = 0; i < 20000; i++) { ${insert}; }
  return m.size;
}
function run(): void {
  let total = 0;
  for (let i = 0; i < 200; i++) { total += fill(); }
  console.log(total);
}
run();
`, 'gc', c => c.replace('int main(', `#include <sys/resource.h>
#include <cstdio>
struct PeakMemory {
  ~PeakMemory() {
    rusage usage{};
    getrusage(RUSAGE_SELF, &usage);
    // Bytes on macOS, kilobytes elsewhere
#ifdef __APPLE__
    std::fprintf(stderr, "%ld", usage.ru_maxrss / 1024 / 1024);
#else
    std::fprintf(stderr, "%ld", usage.ru_maxrss / 1024);
#endif
  }
} peakMemory;
int main(`));
    const result = cpp.exec(binary);
    expect(result.stdout.trim()).toBe('4000000');
    expect(Number(result.stderr)).toBeLessThan(60);
  }, 60000);

  // What generated code cannot show: lifetimes, and comparators that push
  it.each([
    ['gc', 'runtime/cpp/gc/array.hpp', ''],
    ['ownership', 'runtime/cpp/ownership/gs_runtime.hpp', `
  std::weak_ptr<int> element;
  {
    gs::Array<std::shared_ptr<int>> first;
    gs::Array<std::shared_ptr<int>> second;
    {
      gs::Array<std::shared_ptr<int>> made{std::make_shared<int>(1)};
      element = made.get_or_default(0);
      first = made;
      second = std::move(made);
      // A moved-from array is still usable
      std::printf("%d\\n", static_cast<int>(made.length()));
    }
    std::printf("%d\\n", element.expired() ? 0 : 1);
  }
  std::printf("%d\\n", element.expired() ? 0 : 1);

  std::weak_ptr<int> value;
  {
    gs::Map<int, std::shared_ptr<int>> kept;
    {
      gs::Map<int, std::shared_ptr<int>> made;
      made.set(1, std::make_shared<int>(1));
      value = made.get(1);
      kept = std::move(made);
      std::printf("%d\\n", made.size());
    }
    std::printf("%d\\n", value.expired() ? 0 : 1);
  }
  std::printf("%d\\n", value.expired() ? 0 : 1);

  std::weak_ptr<int> member;
  {
    gs::Set<std::shared_ptr<int>> kept;
    {
      gs::Set<std::shared_ptr<int>> made;
      std::shared_ptr<int> one = std::make_shared<int>(1);
      member = one;
      made.add(one);
      kept = std::move(made);
      std::printf("%d\\n", made.size());
    }
    std::printf("%d\\n", member.expired() ? 0 : 1);
  }
  std::printf("%d\\n", member.expired() ? 0 : 1);
`],
  ])('should share storage safely in the %s runtime', (mode, header, lifetimes) => {
    const root = path.resolve(__dirname, '..');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-array-'));
    const file = path.join(dir, 'main.cpp');
    fs.writeFileSync(file, `
#include <cstdio>
#include <memory>
#include <unordered_map>
#include <vector>
#include "${header}"

int main() {
  gs::Array<int> numbers{3, 1, 2};
  numbers.sort([&](int a, int b) { numbers.push(0); return a - b; });
  std::printf("%d\\n", numbers.get_or_default(0));

  // Long enough to be on the heap, where a move empties the source
  const gs::String a("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  const gs::String b("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
  gs::Array<gs::String> words{b, a};
  words.sort([&](const gs::String& x, const gs::String& y) {
    words.push(words.set(1, a));
    return x == y ? 0 : x == a ? -1 : 1;
  });
  for (int i = 0; i < 30; ++i) words.push(words.set(0, a));
  int intact = 0;
  for (int i = 0; i < static_cast<int>(words.length()); ++i) {
    const gs::String word = words.get_or_default(i);
    if (word == a || word == b) ++intact;
  }
  std::printf("%d\\n", intact == static_cast<int>(words.length()) ? 1 : 0);

  const gs::Array<bool> flags{true, false};
  gs::Array<bool> alias = flags;
  alias.push(true);
  gs::Array<bool> joined = flags.concat(alias);
  joined.push(false);
  std::printf("%d %d %d\\n", static_cast<int>(flags.length()),
              static_cast<int>(joined.length()), flags == alias ? 1 : 0);
${lifetimes}
}
`);
    const binary = path.join(dir, 'main');
    const collector = path.join(dir, 'mps.o');
    if (mode === 'gc') {
      execFileSync('cc', ['-w', '-c', path.join(root, 'vendor/mps/src/mps.c'), '-o', collector]);
    }
    execFileSync('c++', [
      '-std=c++20', '-w', '-g', '-fsanitize=address',
      '-I', root, '-I', path.join(root, 'vendor/mps/src'),
      // runtime/cpp/gc/mps.h finds the vendored header relative to this one
      '-I', path.join(root, 'vendor/cpp-httplib'), file,
      ...(mode === 'gc' ? [collector] : []), '-o', binary,
    ], { stdio: 'pipe' });
    const expected = mode === 'gc'
      ? ['1', '1', '3 7 1']
      : ['1', '1', '3 7 1', '1', '1', '0', '1', '1', '0', '1', '1', '0'];
    const output = execFileSync(binary).toString().trim().split('\n');
    expect(output).toEqual(expected);
    fs.rmSync(dir, { recursive: true, force: true });
  }, 60000);
});
