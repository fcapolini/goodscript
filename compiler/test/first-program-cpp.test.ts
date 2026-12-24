/**
 * What writing a whole program turned up: `process`, and places where the type of
 * one name or place was taken for that of another.
 */

import { spawnSync } from 'node:child_process';
import { afterAll, describe, expect, it } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

const harness = new CppHarness();
afterAll(() => harness.dispose());

describe.skipIf(!hasCompiler()).each(['gc', 'ownership'] as const)('a first program (%s)', mode => {
  const run = (source: string) => harness.run(source, mode);

  it('keeps a parameter its own type where another function has a variable of that name', () => {
    expect(run(`
      interface Row { name: string }
      function find(): string | number { const result: string | number = 'x'; return result; }
      function name(result: Row): string { return result.name; }
      console.log(find(), name({ name: 'a' }));
    `)).toEqual(['x a']);
  });

  it('reads { url } as the string it has been found to be', () => {
    expect(run(`
      interface Site { url: string }
      function get(x: number): string | undefined { return x > 0 ? 'u' : undefined; }
      function make(): Site {
        const url = get(1);
        if (url === undefined) throw new Error('none');
        return { url };
      }
      console.log(make().url);
    `)).toEqual(['u']);
  });

  it('makes what an async function returns in the shape it is declared to give', () => {
    expect(run(`
      interface Reply { name: string; status: number | null }
      async function check(x: number): Promise<Reply> {
        if (x > 0) return { name: 'a', status: null };
        return { name: 'b', status: x };
      }
      async function main(): Promise<void> {
        console.log(await check(1));
        console.log(await check(0));
      }
      main();
    `)).toEqual(["{ name: 'a', status: null }", "{ name: 'b', status: 0 }"]);
  });

  it("gives a number or a string for number | null ?? '-'", () => {
    expect(run(`
      function code(x: number): number | null { return x > 0 ? x : null; }
      console.log(String(code(200) ?? '-'), String(code(0) ?? '-'));
    `)).toEqual(['200 -']);
  });

  it('has the arguments, and ends with the exit code asked for', () => {
    const binary = harness.build(`
      const args = process.argv.slice(2);
      console.log(args.length, args, process.argv.length);
      if (args[0] === 'stop') { console.log('stopping'); process.exit(3); }
      process.exitCode = args.length;
    `, mode);
    const end = (args: string[]) => {
      const { status, stdout } = spawnSync(binary, args, { encoding: 'utf-8' });
      return [status, ...stdout.trimEnd().split('\n')];
    };
    expect(end([])).toEqual([0, '0 [] 2']);
    expect(end(['a', 'b'])).toEqual([2, "2 [ 'a', 'b' ] 4"]);
    expect(end(['stop'])).toEqual([3, "1 [ 'stop' ] 3", 'stopping']);
  });
});
