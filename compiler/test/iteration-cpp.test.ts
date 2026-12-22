/**
 * Loops and callbacks stay valid while the collection they walk changes
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const holder = `
class H {
  items: number[] = [1, 2, 3];
  table: Map<string, number> = new Map();
}
`;

const programs: Array<[string, string, string[]]> = [
  ['visit elements added during for-of', `
const h = new H();
let sum = 0;
for (const x of h.items) { if (x < 20) { h.items.push(x + 10); } sum += x; }
console.log(h.items.length);
console.log(sum);
`, ['9', '108']],
  ['stop forEach at the length it started with', `
const h = new H();
h.items.forEach(x => { h.items.push(x); });
console.log(h.items.length);
`, ['6']],
  ['stop map and filter at the length they started with', `
const h = new H();
const doubled = h.items.map(x => { h.items.push(x); return x * 2; });
console.log(doubled.length);
const kept = h.items.filter(x => { h.items.push(x); return x > 1; });
console.log(kept.length);
console.log(h.items.length);
`, ['3', '4', '12']],
  ['end a loop early when elements are removed', `
const h = new H();
let seen = 0;
for (const x of h.items) { h.items.pop(); seen += 1; }
console.log(seen);
`, ['2']],
  ['visit entries added to a map during for-of', `
const h = new H();
h.table.set("a", 1);
for (const [k, v] of h.table) { if (v < 40) { h.table.set(k + "x", v + 1); } }
console.log(h.table.size);
`, ['40']],
  ['skip entries deleted during for-of', `
const h = new H();
h.table.set("a", 1);
h.table.set("b", 2);
h.table.set("c", 3);
let sum = 0;
for (const [k, v] of h.table) { h.table.delete("b"); sum += v; }
console.log(sum);
`, ['4']],
  ['visit what a cleared map gains', `
const h = new H();
h.table.set("a", 1);
let seen = 0;
for (const [k, v] of h.table) {
  seen += 1;
  if (v === 1) { h.table.clear(); h.table.set("b", 2); }
}
console.log(seen);
console.log(h.table.size);
`, ['2', '1']],
  ['not revisit a deleted entry when the blank key exists', `
const h = new H();
h.table.set("a", 1);
h.table.set("", 2);
h.table.delete("a");
let seen = 0;
for (const [k, v] of h.table) { seen += 1; }
console.log(seen);
`, ['1']],
  ['walk a temporary', `
function make(): number[] { return [4, 5]; }
let sum = 0;
for (const x of make()) { for (const y of make()) { sum += x * y; } }
console.log(sum);
`, ['81']],
];

describe.skipIf(!hasCompiler())('Iteration while a collection changes', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', (mode: Mode) => {
    // AddressSanitizer turns a read of freed storage into a failure
    const flags = mode === 'ownership' ? ['-g', '-fsanitize=address'] : [];

    it.each(programs)('should %s', (_, source, expected) => {
      const result = cpp.exec(cpp.build(holder + source, mode, c => c, flags));
      expect(result.stderr).toBe('');
      expect(result.stdout.trim().split('\n')).toEqual(expected);
    }, 60000);
  });

  // GoodScript has no set type yet, so this drives the runtimes directly
  it.each([
    ['gc', '#include "runtime/cpp/gc/array.hpp"\n#include "runtime/cpp/shared/map.hpp"'],
    ['ownership', '#include "runtime/cpp/ownership/gs_runtime.hpp"'],
  ])('should keep set positions steady in the %s runtime', (_, header) => {
    const root = path.resolve(__dirname, '..');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-set-'));
    const file = path.join(dir, 'main.cpp');
    fs.writeFileSync(file, `
#include <cstdio>
#include <unordered_map>
#include <vector>
${header}

int main() {
  gs::Set<int> set;
  for (int i = 0; i < 8; ++i) set.add(i);
  int visited = 0;
  for (int value : gs::iterate(set)) {
    ++visited;
    if (value < 8) { set.delete_(value); set.add(value + 100); }
  }
  std::printf("%d %d\\n", visited, static_cast<int>(set.size()));
}
`);
    const binary = path.join(dir, 'main');
    execFileSync('c++', [
      '-std=c++20', '-w', '-g', '-fsanitize=address',
      '-I', root, '-I', path.join(root, 'vendor/mps/src'),
      // runtime/cpp/gc/mps.h finds the vendored header relative to this one
      '-I', path.join(root, 'vendor/cpp-httplib'), file, '-o', binary,
    ], { stdio: 'pipe' });
    expect(execFileSync(binary).toString().trim()).toBe('16 8');
    fs.rmSync(dir, { recursive: true, force: true });
  }, 60000);
});
