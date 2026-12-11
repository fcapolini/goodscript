/**
 * Arrays are shared, as in TypeScript: every name for one sees every change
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
  // Guards: these worked while arrays were copied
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

describe.skipIf(!hasCompiler())('Shared arrays', () => {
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
    const expected = mode === 'gc' ? ['1', '3 7 1'] : ['1', '3 7 1', '1', '1', '0'];
    const output = execFileSync(binary).toString().trim().split('\n');
    expect(output).toEqual(expected);
    fs.rmSync(dir, { recursive: true, force: true });
  }, 60000);
});
