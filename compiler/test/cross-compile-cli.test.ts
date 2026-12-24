/**
 * `gsc --gsTriple` builds for another machine: every object linked has to be that
 * machine's. The header of what is written says which one that is.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { refusedTarget } from '../src/backend/cpp/zig-compiler.js';
import { compileCommand } from '../src/cli/commands.js';

const PROGRAM = `
async function main(): Promise<void> {
  const seen = new Map<string, Date>([['a', new Date(0)]]);
  console.log(seen, /a+/.test('aa'), seen.get('a')?.getHours());
  await new Promise<void>(resolve => setTimeout(resolve, 1));
}
main();
`;

/** What a binary's first bytes say it runs on */
function machine(binary: string): string {
  const bytes = fs.readFileSync(binary);
  if (bytes.subarray(0, 4).toString('latin1') === '\x7fELF') {
    return `linux ${bytes.readUInt16LE(18) === 62 ? 'x86_64' : bytes.readUInt16LE(18) === 183 ? 'aarch64' : '?'}`;
  }
  if (bytes.readUInt32LE(0) === 0xfeedfacf) {
    return `macos ${bytes.readUInt32LE(4) === 0x01000007 ? 'x86_64' : bytes.readUInt32LE(4) === 0x0100000c ? 'aarch64' : '?'}`;
  }
  if (bytes.subarray(0, 2).toString('latin1') === 'MZ') return 'windows';
  return '?';
}

async function build(target: string, mode: 'gc' | 'ownership', check: (result: { binary: string }) => void) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-cross-'));
  try {
    const file = path.join(directory, 'main-gs.ts');
    fs.writeFileSync(file, PROGRAM);
    const out = path.join(directory, 'out');
    const result = await compileCommand({ files: [file], gsTarget: 'cpp', gsMemory: mode, gsTriple: target, outDir: out });
    expect(result.errors).toEqual([]);
    check({ binary: path.join(out, target.includes('windows') ? 'main.exe' : 'main') });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

describe('cross-compiling', () => {
  it.each([
    ['x86_64-linux-gnu', 'gc', 'linux x86_64'],
    ['aarch64-linux-musl', 'gc', 'linux aarch64'],
    ['x86_64-windows-gnu', 'ownership', 'windows'],
    ...(process.platform === 'darwin' ? [['x86_64-macos', 'gc', 'macos x86_64']] : []),
  ] as Array<[string, 'gc' | 'ownership', string]>)('builds for %s (%s)', async (target, mode, expected) => {
    await build(target, mode, ({ binary }) => expect(machine(binary)).toBe(expected));
  }, 600000);

  it('says what cannot be built for', () => {
    expect(refusedTarget('wasm32-wasi', 'ownership')).toContain('WebAssembly');
    expect(refusedTarget('x86_64-windows-gnu', 'gc')).toContain('--gsMemory ownership');
    expect(refusedTarget(undefined, 'gc', 'win32')).toContain('--gsMemory ownership');
    expect(refusedTarget('aarch64-macos', 'gc', 'linux')).toContain('only be built on macOS');
    expect(refusedTarget('aarch64-macos', 'ownership', 'linux')).toBeUndefined();
    expect(refusedTarget('x86_64-linux-gnu', 'gc', 'win32')).toBeUndefined();
  });
});
