/**
 * The examples open without complaint in an editor: a copy of one, with the goodscript
 * package installed, passes TypeScript's strict check, and gsc finds nothing in it, which
 * is what the VS Code extension shows.
 */

import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterAll, describe, expect, it } from 'vitest';

const COMPILER = path.join(import.meta.dirname, '..');
const EXAMPLES = path.join(COMPILER, '../examples');
const TSC = path.join(COMPILER, 'node_modules/typescript/bin/tsc');

const examples = fs.readdirSync(EXAMPLES).filter(name => /^\d\d-/.test(name)).sort();
const copies: string[] = [];
afterAll(() => copies.forEach(copy => fs.rmSync(copy, { recursive: true, force: true })));

/** The example on its own, as someone who copied it has it */
function copyOf(name: string): string {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-example-'));
  copies.push(copy);
  fs.cpSync(path.join(EXAMPLES, name), copy, {
    recursive: true,
    filter: file => !['dist', 'node_modules'].includes(path.basename(file)),
  });
  fs.mkdirSync(path.join(copy, 'node_modules'));
  fs.symlinkSync(COMPILER, path.join(copy, 'node_modules/goodscript'), 'junction');
  // (one that is a single file has no tsconfig.json: an editor then has its own strict defaults)
  if (!fs.existsSync(path.join(copy, 'tsconfig.json'))) {
    fs.writeFileSync(path.join(copy, 'tsconfig.json'), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, target: 'es2022', module: 'es2022', moduleResolution: 'bundler' },
      goodscript: { target: 'cpp' },
    }));
  }
  return copy;
}

function run(script: string, args: string[], cwd: string): string {
  const result = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf-8' });
  return result.status === 0 ? '' : result.stdout + result.stderr;
}

describe.each(examples)('the %s example', name => {
  it('has nothing for an editor to underline', () => {
    const copy = copyOf(name);
    expect(run(TSC, ['-p', '.'], copy)).toBe('');
    const sources = (fs.readdirSync(copy, { recursive: true }) as string[])
      .filter(file => file.endsWith('-gs.ts') && !file.startsWith('node_modules'));
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) {
      expect(run(path.join(COMPILER, 'bin/gsc'), ['--noEmit', path.resolve(copy, source)], path.dirname(path.resolve(copy, source))))
        .toBe('');
    }
  }, 60000);
});
