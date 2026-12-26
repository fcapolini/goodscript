/**
 * The open-source projects whose code is compiled and run, each at a fixed commit.
 * They are downloaded by fetch.ts, and not a part of this repository.
 */

import { existsSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const here = import.meta.dirname || __dirname;
export const PROJECTS_DIR = join(here, '.projects');
/** What is added to a project: programs that use it, and what its own build would generate */
export const DRIVERS_DIR = join(here, 'drivers');

export interface Project {
  name: string;
  url: string;
  commit: string;
  /** Is the file, by its path in the project, a program to run? */
  isProgram: (path: string) => boolean;
  /** Those of its programs that do not run in Node once converted, so there is nothing to compare with */
  leftOut?: string[];
}

const isDriver = (path: string) => /(^|\/)drive\.ts$/.test(path);

export const PROJECTS: Project[] = [
  {
    name: 'algorithms',
    url: 'https://github.com/TheAlgorithms/TypeScript.git',
    commit: '19b4ced86c99815f142d4a46a028f55487b8038a',
    isProgram: path => path.endsWith('.test.ts'),
    // (its cases are a table of functions, which the converter does not know)
    leftOut: ['maths/test/fibonacci.test.ts'],
  },
  {
    name: 'chess',
    url: 'https://github.com/jhlywa/chess.js.git',
    commit: 'd43e6683efeefbd07f8c53e8e7a47c62cf612439',
    isProgram: path => isDriver(path) || /^__tests__\/[^/]+\.test\.ts$/.test(path),
    // (they read PGN, with a parser that is generated when chess.js is built)
    leftOut: ['comments', 'glyphs', 'history', 'load-pgn', 'pgn', 'position-counts', 'regression', 'remove'].map(n => `__tests__/${n}.test.ts`),
  },
  {
    name: 'collections',
    url: 'https://github.com/basarat/typescript-collections.git',
    commit: '309bb1b6955b403b212309531607b8d17df152e5',
    isProgram: isDriver,
  },
  {
    name: 'jsonc',
    url: 'https://github.com/microsoft/node-jsonc-parser.git',
    commit: 'edc18ef86cf20f7190f41c15e92d57a7ff8acb4c',
    isProgram: isDriver,
  },
  {
    name: 'levenshtein',
    url: 'https://github.com/ka-weihe/fastest-levenshtein.git',
    commit: '29f25a1409e09d703caf6746fa9b3a3230607d91',
    isProgram: isDriver,
  },
  {
    name: 'ms',
    url: 'https://github.com/vercel/ms.git',
    commit: '4ff48cec099f0514c3e9bbca18706c9c21122bfb',
    isProgram: path => /^src\/(index|parse|format)\.test\.ts$/.test(path),
  },
  {
    name: 'simplex',
    url: 'https://github.com/jwagner/simplex-noise.js.git',
    commit: '6bfff874f5f0efed6375a9bf27fbd39b3cec6b4e',
    isProgram: isDriver,
  },
];

/** Where a project of this commit is, once downloaded */
export const projectDir = (project: Project): string => join(PROJECTS_DIR, `${project.name}-${project.commit.slice(0, 7)}`);

export const missingProjects = (): Project[] => PROJECTS.filter(p => !existsSync(projectDir(p)));

/** The programs of a project, by their paths in it */
export function programsOf(project: Project): string[] {
  const found: string[] = [];
  const visit = (root: string, dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(root, path);
      else if (project.isProgram(relative(root, path)) && !project.leftOut?.includes(relative(root, path))) found.push(relative(root, path));
    }
  };
  visit(projectDir(project), projectDir(project));
  const drivers = join(DRIVERS_DIR, project.name);
  if (existsSync(drivers)) visit(drivers, drivers);
  return found.sort();
}
