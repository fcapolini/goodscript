/**
 * Runs a program of a project in Node and, compiled by gsc, in both memory modes
 */

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import ts from 'typescript';
import { inTheLanguage, seeded, testsWrittenOut } from './convert.js';
import { DRIVERS_DIR, projectDir, type Project } from './projects.js';

const GSC = join(import.meta.dirname || __dirname, '..', '..', 'compiler', 'bin', 'gsc');

export type Mode = 'gc' | 'ownership';
/**
 * same: prints what it does in Node; differs: prints something else; crash: does not end as it should;
 * refused: gsc says what it cannot compile; c++: what gsc generates is not valid C++
 */
export type Outcome = 'same' | 'differs' | 'crash' | 'refused' | 'c++';
export interface Result { outcome: Outcome; why?: string }

interface Ran { status: number | string; stdout: string; stderr: string }
const run = (command: string, args: string[], timeout: number): Promise<Ran> => new Promise(resolve => {
  execFile(command, args, { timeout, maxBuffer: 100 * 1024 * 1024 }, (error, stdout, stderr) => {
    resolve({ status: error ? error.code ?? error.signal ?? 'failed' : 0, stdout, stderr });
  });
});

/** The program and what it imports, by path, as they are run: the program itself is started by main.ts */
function filesOf(project: Project, program: string): Map<string, string> {
  const at = (path: string) => [join(DRIVERS_DIR, project.name, path), join(projectDir(project), path)].find(existsSync);
  const files = new Map<string, string>();
  const started = join(dirname(program), 'started-by-main.ts');
  const visit = (path: string): void => {
    const name = path === program ? started : path;
    if (files.has(name)) return;
    let text = readFileSync(at(path)!, 'utf8');
    if (/^\s*(describe|it|test)(\.each)?\(/m.test(text)) text = testsWrittenOut(text);
    text = inTheLanguage(seeded(text));
    files.set(name, text);
    for (const { fileName } of ts.preProcessFile(text).importedFiles) {
      if (!fileName.startsWith('.')) continue;
      const imported = normalize(join(dirname(path), fileName.replace(/\.(js|ts)$/, '')));
      const found = [`${imported}.ts`, join(imported, 'index.ts')].find(at);
      if (found) visit(found);
    }
  };
  visit(program);
  files.set('main.ts', `import './${started.replace(/\.ts$/, '')}';\n`);
  return files;
}

function write(dir: string, files: Iterable<[string, string]>): void {
  for (const [path, text] of files) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

async function inNode(dir: string, files: Map<string, string>): Promise<string> {
  const compilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true };
  write(dir, [...files].map(([path, text]) => [path.replace(/\.ts$/, '.js'), ts.transpileModule(text, { compilerOptions }).outputText]));
  writeFileSync(join(dir, 'package.json'), '{ "type": "commonjs" }');
  const ran = await run('node', [join(dir, 'main.js')], 30000);
  if (ran.status !== 0) throw new Error(`does not run in Node (${ran.status}): ${ran.stderr.slice(0, 1000)}`);
  return ran.stdout;
}

// (without the checks of how GoodScript is to be written, which these projects were not written to pass)
async function compiled(dir: string, files: Map<string, string>, mode: Mode, wanted: string): Promise<Result> {
  write(dir, files);
  const binary = join(dir, 'build', 'program');
  const built = await run(GSC, ['--gsTarget', 'cpp', '--gsMemory', mode, '--gsSkipValidation', '--outDir', join(dir, 'build'), '-o', binary, join(dir, 'main.ts')], 170000);
  if (built.status !== 0 || !existsSync(binary)) {
    const said = built.stdout + built.stderr;
    const wrong = said.match(/error: .*/g);
    if (said.includes('Binary compilation failed')) return { outcome: 'c++', why: wrong?.slice(0, 3).join('\n') ?? said.slice(-1000) };
    if (/cannot compile `/.test(said)) return { outcome: 'refused', why: said.slice(said.indexOf('cannot compile `')).trim() };
    throw new Error(`gsc failed (${built.status}): ${said.slice(-2000)}`);
  }
  const ran = await run(binary, [], 30000);
  if (ran.status !== 0) return { outcome: 'crash', why: `${ran.status}: ${ran.stderr.slice(0, 1000)}` };
  if (ran.stdout === wanted) return { outcome: 'same' };
  const [lines, nodeLines] = [ran.stdout.split('\n'), wanted.split('\n')];
  const line = lines.findIndex((text, i) => text !== nodeLines[i]);
  return { outcome: 'differs', why: `line ${line + 1} is ${JSON.stringify(lines[line])}, and in Node ${JSON.stringify(nodeLines[line])}` };
}

// The other equivalence tests may be running too: no more than a few programs are built at a time
let free = Math.max(1, Math.floor(cpus().length / 3));
const waiting: Array<() => void> = [];

export async function runProgram(project: Project, program: string): Promise<Record<Mode, Result>> {
  if (free > 0) free--;
  else await new Promise<void>(resolve => waiting.push(resolve));
  const dir = mkdtempSync(join(tmpdir(), 'goodscript-real-'));
  try {
    const files = filesOf(project, program);
    const wanted = await inNode(join(dir, 'node'), files);
    const [gc, ownership] = await Promise.all([compiled(join(dir, 'gc'), files, 'gc', wanted), compiled(join(dir, 'ownership'), files, 'ownership', wanted)]);
    return { gc, ownership };
  } finally {
    rmSync(dir, { recursive: true, force: true });
    const next = waiting.shift();
    if (next) next();
    else free++;
  }
}
