/**
 * The command line with the standard library's packages: unlike the test
 * harness, it type-checks and validates the native source they name.
 */

import { afterAll, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { compileCommand } from '../src/cli/commands.js';

const STDLIB = path.join(import.meta.dirname, '../../stdlib');

const PROGRAM = `
import { ArrayTools } from '@goodscript/core';
import { Http } from '@goodscript/http';
import { File, Path } from '@goodscript/io';
import { JSON } from '@goodscript/json';
const text = File.trySyncReadText(Path.join('a', 'b'));
if (text === null) console.log(ArrayTools.last([1, 2]));
else console.log(JSON.tryStringify(JSON.parse(text)));
if (FileSystem.exists('a')) console.log('there');
console.log(Http.trySyncFetch('nowhere').success);
`;

describe('compiling a program that imports the standard library', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-stdlib-'));
  fs.mkdirSync(path.join(directory, 'node_modules', '@goodscript'), { recursive: true });
  for (const name of ['core', 'http', 'io', 'json']) {
    fs.symlinkSync(path.join(STDLIB, name), path.join(directory, 'node_modules', '@goodscript', name));
  }
  const file = path.join(directory, 'main-gs.ts');
  fs.writeFileSync(file, PROGRAM);
  afterAll(() => fs.rmSync(directory, { recursive: true, force: true }));

  it('passes the type check and the validator', async () => {
    const result = await compileCommand({
      files: [file], gsTarget: 'cpp', gsCodegen: true, outDir: path.join(directory, 'out'),
    });
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
  }, 60000);
});
