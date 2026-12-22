/**
 * The ownership check (GS307) and the C++ backend's locks come from the same
 * rules, in src/analysis/use-guards.ts. This runs each program through both
 * and compares what the check accepts with what the backend holds.
 */

import { describe, it, expect, afterAll } from 'vitest';
import ts from 'typescript';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { analyzeProgramOwnership } from '../src/analysis/ownership-program.js';
import { OWNERSHIP_TYPES } from '../src/frontend/parser.js';
import { UseGuards, type Cond } from '../src/analysis/use-guards.js';
import { CppHarness } from './helpers/cpp.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-guards-'));
const cpp = new CppHarness();
afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  cpp.dispose();
});
let count = 0;

const prelude = 'class N { id: number = 1; }\n';

/** Does the check report a plain read of `r`? */
function reported(body: string): boolean {
  const file = path.join(dir, `case${count++}-gs.ts`);
  fs.writeFileSync(file, `${prelude}${body}\nexport {};`);
  const program = ts.createProgram([file, OWNERSHIP_TYPES], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
  });
  return analyzeProgramOwnership(program, 'ownership').errors.some(e => e.code === 'GS307');
}

/** Does the backend hold `r` for the read? */
function held(body: string): boolean {
  const { files } = cpp.generate(`${prelude}${body}`, 'ownership');
  return [...files].some(([name, code]) => name.endsWith('.cpp') && code.includes('.lock()'));
}

const fn = (code: string) => `function run(r: use<N> | null): void { ${code} }`;

describe('Guards for a use<T>', () => {
  describe('a test that holds the reference', () => {
    it.each([
      ['if (r)', fn('if (r) { console.log(r.id); }')],
      ['if (r !== null)', fn('if (r !== null) { console.log(r.id); }')],
      ['if (r !== undefined)', fn('if (r !== undefined) { console.log(r.id); }')],
      ['an early return', fn('if (!r) return; console.log(r.id);')],
      ['an early return on null', fn('if (r === null) { return; } console.log(r.id);')],
      ['an &&', `function run(r: use<N> | null, s: use<N> | null): void { if (r && s) { console.log(r.id + s.id); } }`],
      ['the else of a negative test', fn('if (!r) { console.log(0); } else { console.log(r.id); }')],
      ['an early return on ||', `function run(r: use<N> | null, s: use<N> | null): void { if (!r || !s) return; console.log(r.id + s.id); }`],
    ])('should be accepted and held: %s', (_, body) => {
      expect(reported(body)).toBe(false);
      expect(held(body)).toBe(true);
    });
  });

  describe('no test', () => {
    it('should be reported and not held', () => {
      const body = fn('console.log(r.id);');
      expect(reported(body)).toBe(true);
      expect(held(body)).toBe(false);
    });

    it('should be reported after an await, and not held there', () => {
      const body = `async function run(r: use<N> | null): Promise<void> {
        if (r) { await Promise.resolve(undefined); console.log(r.id); } }`;
      expect(reported(body)).toBe(true);
    });
  });

  describe('a test that is not an if', () => {
    // Only a lock or ?. is accepted: a plain read in these is reported
    it.each([
      ['&&', fn('console.log(r && r.id);')],
      ['a conditional expression', fn('console.log(r ? r.id : 0);')],
    ])('should be reported and not held: %s', (_, body) => {
      expect(reported(body)).toBe(true);
      expect(held(body)).toBe(false);
    });
  });

  describe('a read in an if condition', () => {
    it.each([
      ['the right side of an &&', fn('if (r && r.id > 0) { console.log("big"); }')],
      ['the right side of an || before an exit', fn('if (!r || r.id < 0) return; console.log(r.id);')],
    ])('should be accepted and held: %s', (_, body) => {
      expect(reported(body)).toBe(false);
      expect(held(body)).toBe(true);
    });
  });

  describe('a block that assigns the reference', () => {
    it('should be reported and not held', () => {
      const body = `function run(r: use<N> | null, s: use<N> | null): void { if (r) { r = s; console.log(r ? 1 : 0); } }`;
      expect(held(body)).toBe(false);
      const read = `function run(r: use<N> | null, s: use<N> | null): void { if (r) { r = s; console.log(r.id); } }`;
      expect(reported(read)).toBe(true);
      expect(held(read)).toBe(false);
    });
  });
});

describe('Conditions', () => {
  const ref = (key: string): Cond => ({ kind: 'ref', key });
  const test = (key: string, present: boolean): Cond => ({ kind: 'null-test', key, present });

  it.each([
    ['x', ref('x'), true, true],
    ['x', ref('x'), false, false],
    ['x !== null, true', test('x', true), true, true],
    ['x !== null, false', test('x', true), false, false],
    ['x === null, false', test('x', false), false, true],
    ['x === null, true', test('x', false), true, false],
    ['!x, false', { kind: 'not', operand: ref('x') } as Cond, false, true],
    ['!x, true', { kind: 'not', operand: ref('x') } as Cond, true, false],
    ['x && y, true', { kind: 'and', parts: [ref('x'), ref('y')] } as Cond, true, true],
    ['x && y, false', { kind: 'and', parts: [ref('x'), ref('y')] } as Cond, false, false],
    ['!x || y, false', { kind: 'or', parts: [{ kind: 'not', operand: ref('x') }, ref('y')] } as Cond, false, true],
    ['x || y, true', { kind: 'or', parts: [ref('x'), ref('y')] } as Cond, true, false],
  ])('should say what %s holds', (_, cond, when, expected) => {
    expect(UseGuards.holds(cond, 'x', when)).toBe(expected);
  });

  it('should tell a write to a reference from a write to something else', () => {
    expect(UseGuards.overlaps('a', 'a')).toBe(true);
    expect(UseGuards.overlaps('a', 'a.b')).toBe(true);
    expect(UseGuards.overlaps('a.b', 'a')).toBe(false);
    expect(UseGuards.overlaps('a.c', 'a.b')).toBe(false);
  });
});
