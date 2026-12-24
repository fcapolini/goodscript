/**
 * The VS Code extension reads what `gsc --noEmit` prints: what it makes of each kind
 * of diagnostic.
 */

import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseDiagnostics } from '../../vscode-extension/src/diagnostics.js';

const GSC = path.join(import.meta.dirname, '../bin/gsc');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-vscode-'));
afterAll(() => fs.rmSync(directory, { recursive: true, force: true }));

function check(source: string, ...args: string[]) {
  const file = path.join(directory, 'a-gs.ts');
  fs.writeFileSync(file, source);
  const result = spawnSync(process.execPath, [GSC, ...args, '--noEmit', file], { cwd: directory, encoding: 'utf-8' });
  return parseDiagnostics(result.stdout + result.stderr)
    .map(d => ({ ...d, ...(d.file ? { file: path.basename(d.file) } : {}) }));
}

describe('what the VS Code extension reads from gsc', () => {
  it('finds nothing in a good file', () => {
    expect(check('console.log(1);')).toEqual([]);
  });

  it('reads a language restriction', () => {
    expect(check('var x = 1;\nconsole.log(x);')).toEqual([
      { file: 'a-gs.ts', line: 1, column: 1, code: 'GS105', severity: 'error', message: expect.any(String) },
    ]);
  });

  it.each([[[]], [['--gsTarget', 'cpp']]])('reads a type error %s', args => {
    expect(check('const x: number = "a";\nconsole.log(x);', ...args)).toEqual([
      { file: 'a-gs.ts', line: 1, column: 7, code: 'TS2322', severity: 'error', message: expect.any(String) },
    ]);
  });

  it('keeps a message of several lines together', () => {
    const found = check('const x: { a: { b: number } } = { a: { b: 1 } };\nconst y: { a: { b: string } } = x;\nconsole.log(y);');
    expect(found).toHaveLength(1);
    expect(found[0].message.split('\n').length).toBeGreaterThan(1);
  });

  it('reads an ownership error', () => {
    const source = `import { own, share, use } from 'goodscript';
class Node { value: number = 1; }
const a: share<Node> = new Node();
class Box { item: own<Node> = a; }
console.log(new Box().item.value);`;
    expect(check(source, '--gsTarget', 'cpp', '--gsMemory', 'ownership')).toEqual([
      { file: 'a-gs.ts', line: 4, column: expect.any(Number), code: 'GS304', severity: 'error', message: expect.any(String) },
    ]);
  });

  it('reads what a native build cannot compile', () => {
    expect(check('console.log(String.raw({ raw: ["a", "b"] }, ...new Set([1])));', '--gsTarget', 'cpp')).toEqual([
      { file: 'a-gs.ts', line: 1, column: expect.any(Number), severity: 'error', message: expect.stringContaining('cannot compile') },
    ]);
  });
});
