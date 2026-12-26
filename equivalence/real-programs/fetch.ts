/**
 * Downloads the projects at their commits: npm run test:equiv:real:fetch
 * Nothing of theirs is installed or run here.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { missingProjects, projectDir, PROJECTS, PROJECTS_DIR } from './projects.js';

const missing = missingProjects();
mkdirSync(PROJECTS_DIR, { recursive: true });
for (const project of missing) {
  console.log(`${project.name}: ${project.url} at ${project.commit.slice(0, 7)}`);
  // (moved to its place once it is whole, so that one cut short is not taken for downloaded)
  const partial = `${projectDir(project)}.partial`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial);
  const git = (...args: string[]) => execFileSync('git', ['-C', partial, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
  git('init', '-q');
  git('fetch', '-q', '--depth', '1', project.url, project.commit);
  git('checkout', '-q', 'FETCH_HEAD');
  renameSync(partial, projectDir(project));
}
console.log(`${PROJECTS.length} projects, ${missing.length} of them downloaded now`);
