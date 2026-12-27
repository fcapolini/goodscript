/**
 * Generate C++ from GoodScript source, compile it with the system compiler and
 * run it. The TypeScript program is set up like the CLI's.
 */

import { packageHost } from '../../src/frontend/packages.js';
import ts from 'typescript';
import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { IRLowering } from '../../src/frontend/lowering.js';
import { NATIVE_TYPES, OWNERSHIP_TYPES } from '../../src/frontend/parser.js';
import { CppCodegen } from '../../src/backend/cpp/codegen.js';

const STDLIB = path.join(import.meta.dirname, '../../../stdlib');
const root = path.resolve(__dirname, '../..');

export type Mode = 'gc' | 'ownership';

export function hasCompiler(): boolean {
  try {
    execFileSync('c++', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export class CppHarness {
  private dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-cpp-'));
  private count = 0;
  private collector: string[] | undefined;
  private pcre: string | undefined;

  dispose(): void {
    fs.rmSync(this.dir, { recursive: true, force: true });
  }

  /** A program is one file's text, or the text of each file by name, the one run being main.ts */
  generate(source: string | Record<string, string>, mode: Mode): { out: string; files: Map<string, string> } {
    const out = path.join(this.dir, `case${this.count++}`);
    fs.mkdirSync(out);
    const sources = typeof source === 'string' ? { 'main-gs.ts': source } : source;
    // (the standard library's packages, installed where the program is)
    fs.mkdirSync(path.join(out, 'node_modules', '@goodscript'), { recursive: true });
    for (const name of fs.readdirSync(STDLIB).filter(n => fs.existsSync(path.join(STDLIB, n, 'package.json')))) {
      fs.symlinkSync(path.join(STDLIB, name), path.join(out, 'node_modules', '@goodscript', name));
    }
    for (const [name, text] of Object.entries(sources)) {
      const file = path.join(out, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    }
    const input = path.join(out, typeof source === 'string' ? 'main-gs.ts' : 'main.ts');
    const options: ts.CompilerOptions = {
      // (as gsc has them: console.log takes an `unknown` there, and an `any` in a browser)
      target: ts.ScriptTarget.ES2023,
      module: ts.ModuleKind.ES2022,
      moduleResolution: ts.ModuleResolutionKind.Node10,
      skipLibCheck: true,
      strictNullChecks: true, noImplicitAny: true,
      lib: ['lib.es2023.d.ts'],
      types: [],
    };
    const program = ts.createProgram([input, OWNERSHIP_TYPES, NATIVE_TYPES], options, packageHost(options));
    return { out, files: new CppCodegen().generate(new IRLowering().lower(program), mode) };
  }

  /** Build the program; `edit` may adjust a generated file first */
  build(
    source: string | Record<string, string>,
    mode: Mode,
    edit: (content: string) => string = c => c,
    flags: string[] = []
  ): string {
    const { out, files } = this.generate(source, mode);
    for (const [name, content] of files) {
      fs.writeFileSync(path.join(out, path.basename(name)), edit(content));
    }
    const binary = path.join(out, 'main');
    execFileSync('c++', [
      '-std=c++20', '-w', '-ffp-contract=off', ...flags, ...this.features(out), '-I', root, '-I', out,
      '-I', path.join(root, 'vendor/cppcoro/include'),
      '-I', path.join(root, 'vendor/cpp-httplib'),
      path.join(out, 'main.cpp'), ...this.cppcoroSources(out), ...(mode === 'gc' ? this.buildCollector() : []), ...this.pcre2(out), '-o', binary,
    ], { stdio: 'pipe' });
    return binary;
  }

  /** The lines the program prints */
  run(source: string | Record<string, string>, mode: Mode = 'gc'): string[] {
    return execFileSync(this.build(source, mode)).toString().trim().split('\n');
  }

  exec(binary: string): { status: number | null; stdout: string; stderr: string } {
    const result = spawnSync(binary);
    return {
      status: result.status,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    };
  }

  // Async programs link the few cppcoro sources that are not header-only
  private cppcoroSources(out: string): string[] {
    const generated = fs.readdirSync(out).filter(f => /\.[ch]pp$/.test(f))
      .map(f => fs.readFileSync(path.join(out, f), 'utf8'));
    if (!generated.some(code => code.includes('cppcoro/'))) return [];
    return ['lightweight_manual_reset_event.cpp', 'spin_wait.cpp', 'spin_mutex.cpp']
      .map(file => path.join(root, 'vendor/cppcoro/lib', file));
  }

  // The parts of the runtime a program asks for by using them
  private features(out: string): string[] {
    const code = fs.readdirSync(out).filter(f => /\.[ch]pp$/.test(f))
      .map(f => fs.readFileSync(path.join(out, f), 'utf8')).join('\n');
    return [
      ...(code.includes('gs::File') ? ['-DGS_ENABLE_FILESYSTEM'] : []),
      ...(code.includes('gs::http::') ? ['-DGS_ENABLE_HTTP'] : []),
    ];
  }

  // Programs with regular expressions link the vendored PCRE2
  private pcre2(out: string): string[] {
    const generated = fs.readdirSync(out).filter(f => /\.[ch]pp$/.test(f))
      .map(f => fs.readFileSync(path.join(out, f), 'utf8'));
    if (!generated.some(code => code.includes('gs::RegExp'))) return [];
    if (!this.pcre) {
      this.pcre = path.join(this.dir, 'pcre2.o');
      const source = path.join(root, 'vendor/pcre2/src');
      execFileSync('cc', ['-O2', '-w', '-I', source, '-c', path.join(source, 'pcre2_all.c'), '-o', this.pcre]);
    }
    return [this.pcre];
  }

  // The GC runtime links against the vendored collector
  private buildCollector(): string[] {
    this.collector ??= buildCollector(this.dir);
    return this.collector;
  }
}

/** The objects a program in GC mode is linked with, built into `dir` */
export function buildCollector(dir: string): string[] {
  const flags = ['-w', '-O2', '-DGC_THREADS', '-DGC_NOT_DLL', '-DGC_BUILTIN_ATOMIC', '-DALL_INTERIOR_POINTERS',
    '-DNO_EXECUTE_PERMISSION', '-DUSE_MMAP'];
  const gc = path.join(dir, 'bdwgc.o');
  const own = path.join(dir, 'collector.o');
  execFileSync('cc', [...flags, '-I', path.join(root, 'vendor/bdwgc/include'), '-c', path.join(root, 'vendor/bdwgc/extra/gc.c'), '-o', gc]);
  execFileSync('c++', [...flags, '-std=c++20', '-c', path.join(root, 'runtime/cpp/gc/collector.cpp'), '-o', own]);
  return [own, gc];
}
