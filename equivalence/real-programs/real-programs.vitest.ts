/**
 * Programs of open-source projects, which have to print the same in Node and compiled in both modes.
 *
 * expected.json says how each fares today. A program that did as Node does and no longer does fails, and so
 * does one that now does and was not expected to: npm run test:equiv:real:update then writes the list again.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { missingProjects, PROJECTS, programsOf } from './projects.js';
import { runProgram, type Outcome } from './run.js';

const LIST = join(import.meta.dirname || __dirname, 'expected.json');
const updates = process.env.REAL_PROGRAMS === 'update';
const required = updates || process.env.REAL_PROGRAMS === 'required';

type Outcomes = { gc: Outcome; ownership: Outcome };
const expected: Record<string, Outcomes> = JSON.parse(readFileSync(LIST, 'utf8'));

const missing = missingProjects();
if (missing.length > 0) {
  const what = `real programs: ${missing.map(p => p.name).join(', ')} not downloaded, run npm run test:equiv:real:fetch`;
  if (required) it(what, () => { throw new Error(what); });
  else {
    console.warn(`NOT RUN, ${what}`);
    it.skip(what, () => {});
  }
} else {
  const programs = PROJECTS.flatMap(project => programsOf(project).map(program => ({ project, program, name: `${project.name}/${program}` })));
  const found: Record<string, Outcomes> = {};

  describe('real programs', () => {
    for (const { project, program, name } of programs) {
      it.concurrent(name, async ({ expect }) => {
        const { gc, ownership } = await runProgram(project, program);
        found[name] = { gc: gc.outcome, ownership: ownership.outcome };
        if (updates) return;
        const why = [gc.why && `gc: ${gc.why}`, ownership.why && `ownership: ${ownership.why}`].filter(Boolean).join('\n');
        expect(found[name], `${why || 'it now does as Node does'}\n(expected.json, which test:equiv:real:update writes, says otherwise)`).toEqual(expected[name]);
      }, 400000);
    }

    it('the list has no program that is not there', () => {
      if (!updates) expect(Object.keys(expected).filter(name => !programs.some(p => p.name === name))).toEqual([]);
    });
  });

  afterAll(() => {
    // (of a run that was cut short, or of some of the programs, nothing is written)
    if (!updates || Object.keys(found).length !== programs.length) return;
    const lines = Object.keys(found).sort().map(name => `  ${JSON.stringify(name)}: ${JSON.stringify(found[name])}`);
    writeFileSync(LIST, `{\n${lines.join(',\n')}\n}\n`);
  });
}
