/**
 * Programs in ownership mode whose use of memory is checked: AddressSanitizer stops them at a
 * read of what was freed, and every object of a class must be gone when they end. As it needs
 * blocks that are really freed, those that are to be used again are tested by programs built
 * as they are shipped (`pooled`).
 *
 * A program may call `alive()` for how many objects there are at that point.
 */

import { describe, it, expect, afterAll } from 'vitest';
import ts from 'typescript';
import { execFileSync } from 'node:child_process';
import { CppHarness, hasCompiler } from './cpp.js';
import { analyzeProgramOwnership } from '../../src/analysis/ownership-program.js';
import { OWNERSHIP_TYPES } from '../../src/frontend/parser.js';

export interface MemoryCase {
  name: string;
  source: string;
  prints: string[];
  /** Objects still there at the end: only for what is known to leak */
  left?: number;
  /** Node prints something else, as nothing is freed there while it is referred to */
  notNode?: boolean;
  /** Built without AddressSanitizer, so with the pool of blocks, and optimized */
  pooled?: boolean;
}

const ASAN = ['-g', '-fsanitize=address', '-fsanitize-address-use-after-return=always'];

const ALIVE = 'function alive(): number { return 424242; }\n';

/** Count the objects of the program's classes. (What is set up first is torn down last) */
const counted = (code: string): string => code
  .replace(/^#pragma once\n/, `#pragma once
#include <cstdio>
namespace gs_test {
inline int alive = 0;
struct Alive {
  Alive() { ++alive; }
  Alive(const Alive&) { ++alive; }
  Alive& operator=(const Alive&) { return *this; }
  ~Alive() { --alive; }
};
struct Report { ~Report() { std::fprintf(stderr, "alive at the end: %d\\n", alive); } };
inline Report report;
}
`)
  // (one of a subclass is counted by its base class)
  .replace(/^class \w+(?: : public (?:gs::|virtual )[^,{]*(?:, public (?:gs::|virtual )[^,{]*)*)? \{\n\s*public:\n/gm, match => `${match}  gs_test::Alive gs_alive_;\n`)
  .replace(/\b424242(\.0)?\b/g, 'gs_test::alive');

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

export function memoryTests(title: string, prelude: string, cases: MemoryCase[]): void {
  describe.skipIf(!hasCompiler() || process.platform === 'win32')(title, () => {
    const cpp = new CppHarness();
    afterAll(() => cpp.dispose());

    it.each(cases.map(c => [c.name, c] as const))('%s', (_, test) => {
      const source = `${test.source.includes('alive()') ? ALIVE : ''}${prelude}\n${test.source}\nexport {};\n`;

      const { out } = cpp.generate(source, 'ownership');
      const program = ts.createProgram([`${out}/main-gs.ts`, OWNERSHIP_TYPES], options);
      expect(analyzeProgramOwnership(program, 'ownership').errors).toEqual([]);

      if (!test.notNode && !test.source.includes('alive()')) {
        const js = ts.transpileModule(source, { compilerOptions: options }).outputText;
        expect(execFileSync('node', ['--input-type=module', '-e', js]).toString().trim().split('\n'), 'in Node')
          .toEqual(test.prints);
      }

      const { status, stdout, stderr } = cpp.exec(cpp.build(source, 'ownership', counted, test.pooled ? ['-O2'] : ASAN));
      expect(stderr.match(/ERROR: AddressSanitizer: \S+/)?.[0]).toBeUndefined();
      expect(stdout.trim().split('\n'), stderr).toEqual(test.prints);
      expect(stderr.trim()).toBe(`alive at the end: ${test.left ?? 0}`);
      expect(status).toBe(0);
    }, 60000);
  });
}
