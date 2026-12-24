/**
 * CLI Tests
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as nodeFs from 'fs';
import * as nodeOs from 'os';
import * as nodePath from 'path';
import { compileCommand, runCommand } from '../src/cli/commands.js';
import { parseArguments, validateOptions, applyDefaults, loadTsConfig, mergeOptions } from '../src/cli/options.js';

describe('CLI Options Parser', () => {
  it('should parse basic file arguments', () => {
    const { options, errors } = parseArguments(['src/main-gs.ts', 'src/utils-gs.ts']);
    
    expect(errors).toEqual([]);
    expect(options.files).toEqual(['src/main-gs.ts', 'src/utils-gs.ts']);
  });
  
  it('should parse --help flag', () => {
    const { options } = parseArguments(['--help']);
    
    expect(options.help).toBe(true);
  });
  
  it('should parse --version flag', () => {
    const { options } = parseArguments(['-v']);
    
    expect(options.version).toBe(true);
  });
  
  it('should parse --project flag', () => {
    const { options, errors } = parseArguments(['--project', 'tsconfig.json']);
    
    expect(errors).toEqual([]);
    expect(options.project).toBe('tsconfig.json');
  });
  
  it('should parse --outDir flag', () => {
    const { options, errors } = parseArguments(['--outDir', 'dist', 'src/main-gs.ts']);
    
    expect(errors).toEqual([]);
    expect(options.outDir).toBe('dist');
  });
  
  it('should parse --watch flag', () => {
    const { options } = parseArguments(['--watch', 'src/main-gs.ts']);
    
    expect(options.watch).toBe(true);
  });
  
  it('should parse --noEmit flag', () => {
    const { options } = parseArguments(['--noEmit', 'src/main-gs.ts']);
    
    expect(options.noEmit).toBe(true);
  });
  
  it('should parse --sourceMap flag', () => {
    const { options } = parseArguments(['--sourceMap', 'src/main-gs.ts']);
    
    expect(options.sourceMap).toBe(true);
  });
  
  it('should parse --gsTarget flag', () => {
    const { options, errors } = parseArguments(['--gsTarget', 'cpp', 'src/main-gs.ts']);
    
    expect(errors).toEqual([]);
    expect(options.gsTarget).toBe('cpp');
  });
  
  it('should reject invalid --gsTarget', () => {
    const { errors } = parseArguments(['--gsTarget', 'invalid']);
    
    expect(errors).toContain('--gsTarget must be one of: cpp, js, ts, haxe');
  });
  
  it('should parse --gsMemory flag', () => {
    const { options, errors } = parseArguments(['--gsMemory', 'ownership', 'src/main-gs.ts']);
    
    expect(errors).toEqual([]);
    expect(options.gsMemory).toBe('ownership');
  });
  
  it('should parse --gsCodegen flag', () => {
    const { options } = parseArguments(['--gsCodegen', 'src/main-gs.ts']);
    
    expect(options.gsCodegen).toBe(true);
  });
  
  it('should parse --gsOptimize flag', () => {
    const { options, errors } = parseArguments(['--gsOptimize', '3', 'src/main-gs.ts']);
    
    expect(errors).toEqual([]);
    expect(options.gsOptimize).toBe('3');
  });
  
  it('should parse --gsTriple flag', () => {
    const { options, errors } = parseArguments(['--gsTriple', 'wasm32-wasi', 'src/main-gs.ts']);
    
    expect(errors).toEqual([]);
    expect(options.gsTriple).toBe('wasm32-wasi');
  });
  
  it('should parse -o flag for binary output', () => {
    const { options, errors } = parseArguments(['-o', 'myapp', 'src/main-gs.ts']);
    
    expect(errors).toEqual([]);
    expect(options.output).toBe('myapp');
  });
  
  it('should parse --gsDebug flag', () => {
    const { options } = parseArguments(['--gsDebug', 'src/main-gs.ts']);
    
    expect(options.gsDebug).toBe(true);
  });
  
  it('should parse --gsShowIR flag', () => {
    const { options } = parseArguments(['--gsShowIR', 'src/main-gs.ts']);
    
    expect(options.gsShowIR).toBe(true);
  });
  
  it('should parse --gsValidateOnly flag', () => {
    const { options } = parseArguments(['--gsValidateOnly', 'src/main-gs.ts']);
    
    expect(options.gsValidateOnly).toBe(true);
  });
  
  it('should parse --gsSkipValidation flag', () => {
    const { options } = parseArguments(['--gsSkipValidation', 'src/main-gs.ts']);
    
    expect(options.gsSkipValidation).toBe(true);
  });
  
  it('should parse multiple flags together', () => {
    const { options, errors } = parseArguments([
      '--gsTarget', 'cpp',
      '--gsMemory', 'ownership',
      '--gsOptimize', '3',
      '-o', 'myapp',
      'src/main-gs.ts'
    ]);
    
    expect(errors).toEqual([]);
    expect(options.gsTarget).toBe('cpp');
    expect(options.gsMemory).toBe('ownership');
    expect(options.gsOptimize).toBe('3');
    expect(options.output).toBe('myapp');
    expect(options.files).toEqual(['src/main-gs.ts']);
  });
  
  it('should report unknown flags', () => {
    const { errors } = parseArguments(['--unknownFlag', 'src/main-gs.ts']);
    
    expect(errors).toContain('Unknown option: --unknownFlag');
  });
});

describe('Option Validation', () => {
  it('should reject conflicting --gsValidateOnly and --gsSkipValidation', () => {
    const options = {
      files: ['test.ts'],
      gsValidateOnly: true,
      gsSkipValidation: true,
    };
    
    const errors = validateOptions(options);
    
    expect(errors).toContain('Cannot use --gsValidateOnly and --gsSkipValidation together');
  });
  
  it('should reject --gsCodegen without --gsTarget cpp', () => {
    const options = {
      files: ['test.ts'],
      gsTarget: 'js' as const,
      gsCodegen: true,
    };
    
    const errors = validateOptions(options);
    
    expect(errors).toContain('--gsCodegen only applies to --gsTarget cpp');
  });
  
  it('should reject --gsMemory without --gsTarget cpp', () => {
    const options = {
      files: ['test.ts'],
      gsTarget: 'js' as const,
      gsMemory: 'ownership' as const,
    };
    
    const errors = validateOptions(options);
    
    expect(errors).toContain('--gsMemory only applies to --gsTarget cpp');
  });
  
  it('should reject --gsTriple with --gsCodegen', () => {
    const options = {
      files: ['test.ts'],
      gsTarget: 'cpp' as const,
      gsCodegen: true,
      gsTriple: 'wasm32-wasi',
    };
    
    const errors = validateOptions(options);
    
    expect(errors).toContain('--gsTriple requires binary compilation (incompatible with --gsCodegen)');
  });
  
  it('should reject an MSVC target, which evaluates arguments right to left', () => {
    const errors = validateOptions({ files: ['test.ts'], gsTarget: 'cpp', gsTriple: 'aarch64-windows-msvc' });
    expect(errors).toEqual([expect.stringContaining('use aarch64-windows-gnu')]);
    expect(validateOptions({ files: ['test.ts'], gsTarget: 'cpp', gsMemory: 'ownership', gsTriple: 'x86_64-windows-gnu' })).toEqual([]);
  });
  
  it('should reject -o without --gsTarget cpp', () => {
    const options = {
      files: ['test.ts'],
      gsTarget: 'js' as const,
      output: 'myapp',
    };
    
    const errors = validateOptions(options);
    
    expect(errors).toContain('-o requires --gsTarget cpp');
  });
  
  it('should reject --watch with C++ binary compilation', () => {
    const options = {
      files: ['test.ts'],
      watch: true,
      gsTarget: 'cpp' as const,
    };
    
    const errors = validateOptions(options);
    
    expect(errors).toContain('--watch mode is not compatible with binary compilation (use --gsCodegen for C++ code generation only)');
  });
  
  it('should require input files or tsconfig.json', () => {
    const options = {
      files: [],
    };
    
    const errors = validateOptions(options);
    
    expect(errors).toContain('No input files specified and no tsconfig.json found');
  });
  
  it('should allow missing files with --help', () => {
    const options = {
      files: [],
      help: true,
    };
    
    const errors = validateOptions(options);
    
    expect(errors).toEqual([]);
  });
  
  it('should allow valid C++ compilation options', () => {
    const options = {
      files: ['test.ts'],
      gsTarget: 'cpp' as const,
      gsMemory: 'ownership' as const,
      gsOptimize: '3' as const,
      gsTriple: 'x86_64-linux-gnu',
      output: 'myapp',
    };
    
    const errors = validateOptions(options);
    
    expect(errors).toEqual([]);
  });
});

describe('Apply Defaults', () => {
  it('should set default gsTarget to js', () => {
    const options = applyDefaults({ files: ['test.ts'] });
    
    expect(options.gsTarget).toBe('js');
  });
  
  it('should set default gsMemory to gc for cpp target', () => {
    const options = applyDefaults({ 
      files: ['test.ts'],
      gsTarget: 'cpp',
    });
    
    expect(options.gsMemory).toBe('gc');
  });
  
  it('should not set gsMemory for non-cpp targets', () => {
    const options = applyDefaults({ files: ['test.ts'] });
    
    expect(options.gsMemory).toBeUndefined();
  });
  
  it('should set default outDir to dist', () => {
    const options = applyDefaults({ files: ['test.ts'] });
    
    expect(options.outDir).toBe('dist');
  });
  
  it('should set gsOptimize to 0 when sourceMap is true', () => {
    const options = applyDefaults({ 
      files: ['test.ts'],
      sourceMap: true,
    });
    
    expect(options.gsOptimize).toBe('0');
  });
  
  it('should set gsOptimize to 3 when sourceMap is false', () => {
    const options = applyDefaults({ 
      files: ['test.ts'],
      sourceMap: false,
    });
    
    expect(options.gsOptimize).toBe('3');
  });
  
  it('should not override explicit values', () => {
    const options = applyDefaults({ 
      files: ['test.ts'],
      gsTarget: 'cpp' as const,
      gsMemory: 'ownership' as const,
      outDir: 'build',
      gsOptimize: '2' as const,
    });
    
    expect(options.gsTarget).toBe('cpp');
    expect(options.gsMemory).toBe('ownership');
    expect(options.outDir).toBe('build');
    expect(options.gsOptimize).toBe('2');
  });
});

describe('tsconfig.json Integration', () => {
  it('should load include/exclude patterns from tsconfig.json', () => {
    // Note: This test uses the actual tsconfig.json in the compiler directory
    const config = loadTsConfig();
    
    // The compiler's tsconfig.json has include: ["src/**/*"]
    expect(config.include).toBeDefined();
    expect(config.configPath).toBeDefined();
  });
  
  it('should not require files when tsconfig.json exists with include', () => {
    const options = applyDefaults({
      files: [],
      configPath: './tsconfig.json',
      include: ['src/**/*'],
    });
    
    const errors = validateOptions(options);
    
    // Should not error because we have a config with include patterns
    expect(errors).toEqual([]);
  });
  
  it('should error when no files and no tsconfig.json', () => {
    const options = applyDefaults({
      files: [],
    });
    
    const errors = validateOptions(options);
    
    expect(errors).toContain('No input files specified and no tsconfig.json found');
  });
  
  it('should preserve tsconfig.json properties when merging with empty CLI options', () => {
    // Simulate what happens when user runs 'gsc' with no arguments
    const cliOptions = { files: [] };
    const merged = mergeOptions(cliOptions);
    
    // tsconfig.json properties should be preserved (not overridden with undefined)
    // Note: This uses the actual tsconfig.json in the compiler directory
    expect(merged.configPath).toBeDefined();
    expect(merged.include).toBeDefined();
  });
  
  it('should throw helpful error for invalid JSON in tsconfig.json', () => {
    const fs = require('fs');
    const path = require('path');
    const os = require('os');
    
    // Create a temporary directory with invalid tsconfig.json
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-test-'));
    const tsconfigPath = path.join(tmpDir, 'tsconfig.json');
    
    // Write invalid JSON (trailing comma)
    fs.writeFileSync(tsconfigPath, '{\n  "compilerOptions": {\n    "outDir": "dist",\n  }\n}');
    
    try {
      expect(() => {
        loadTsConfig(tsconfigPath);
      }).toThrow(/Failed to parse.*tsconfig\.json/);
      
      expect(() => {
        loadTsConfig(tsconfigPath);
      }).toThrow(/trailing commas|syntax errors/i);
    } finally {
      // Cleanup
      fs.unlinkSync(tsconfigPath);
      fs.rmdirSync(tmpDir);
    }
  });
});

describe('Ownership analysis in compile command', () => {
  const selfReference = `
class Node {
  next?: share<Node>;
}
`;
  let dir: string;

  beforeEach(() => {
    dir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'gsc-ownership-'));
  });

  afterEach(() => {
    nodeFs.rmSync(dir, { recursive: true, force: true });
  });

  async function compileSource(source: string, flags: string[]) {
    const file = nodePath.join(dir, 'node-gs.ts');
    nodeFs.writeFileSync(file, source);
    const { options } = parseArguments([...flags, '--outDir', nodePath.join(dir, 'out'), file]);
    return compileCommand(applyDefaults(options));
  }

  const cpp = ['--gsTarget', 'cpp', '--gsCodegen'];

  it.each([
    ['share<> around an array', 'share<Node[]>'],
    ['share<> around Array<T>', 'share<Array<Node>>'],
    ['share<> around a Map', 'share<Map<string, Node>>'],
    ['share<> around a nullable array', 'share<Node[] | null>'],
    ['a parenthesized element type', '(share<Node> | null)[]'],
  ])('should detect a cycle through %s', async (_, type) => {
    const source = `class Node {\n  next?: ${type};\n}\n`;
    const result = await compileSource(source, [...cpp, '--gsMemory', 'ownership']);

    expect(result.success).toBe(false);
    expect(result.errors).toEqual([expect.stringContaining('GS301')]);
  });

  it('should not treat use<> around an array as ownership', async () => {
    const source = 'class Node {\n  peers?: use<share<Node>[]>;\n}\n';
    const result = await compileSource(source, [...cpp, '--gsMemory', 'ownership']);

    expect(result.success).toBe(true);
  });

  it('should know own<T>, share<T> and use<T> without a declaration', async () => {
    const source = `
class N { id: number = 1; }
class H { n: share<N> = new N(); }
function read(h: H): number { return h.n.id; }
`;
    await compileSource(source, cpp);

    const output = nodeFs.readFileSync(nodePath.join(dir, 'out', 'node.cpp'), 'utf-8');
    expect(output).toContain('h->n_->id_');
  });

  it('should type the elements of an array of own<T>', async () => {
    await compileSource(
      'class N { id: number = 1; }\nfunction first(xs: own<N>[]): number { return xs[0].id; }\n',
      cpp
    );

    const output = nodeFs.readFileSync(nodePath.join(dir, 'out', 'node.cpp'), 'utf-8');
    expect(output).toContain('->id_');
  });

  it('should keep integer types on inferred values', async () => {
    await compileSource('class C { n: integer53 = 4; }\nconst c = new C();\nconst w = c.n;\n', cpp);

    const output = nodeFs.readFileSync(nodePath.join(dir, 'out', 'node.cpp'), 'utf-8');
    expect(output).toContain('int64_t w');
  });

  it('should reject self-referencing share<T> in ownership mode', async () => {
    const result = await compileSource(selfReference, [...cpp, '--gsMemory', 'ownership']);

    expect(result.success).toBe(false);
    expect(result.errors).toEqual([expect.stringContaining('GS301')]);
    expect(nodeFs.existsSync(nodePath.join(dir, 'out'))).toBe(false);
  });

  it('should only warn about self-referencing share<T> in GC mode', async () => {
    const result = await compileSource(selfReference, cpp);

    expect(result.success).toBe(true);
    expect(result.warnings).toEqual([expect.stringContaining('GS301')]);
  });

  it('should reject self-referencing share<T> with --gsValidateOnly', async () => {
    const result = await compileSource(selfReference, ['--gsMemory', 'ownership', '--gsValidateOnly']);

    expect(result.success).toBe(false);
    expect(result.errors).toEqual([expect.stringContaining('GS301')]);
  });

  it.each([
    ['a type alias', `type Ref = share<Node>; class Node { next?: Ref; }`],
    ['a chain of aliases', `type A = share<Node>; type B = A; class Node { next?: B; }`],
    ['a generic alias', `type Ref<T> = share<T>; class Node { next?: Ref<Node>; }`],
    ['an alias inside share<T>', `type Alias = Node; class Node { next?: share<Alias>; }`],
    ['an alias of an array', `type Kids = share<Node>[]; class Node { kids: Kids = []; }`],
  ])('should see through %s', async (_name, source) => {
    const result = await compileSource(source, [...cpp, '--gsMemory', 'ownership']);

    expect(result.errors).toEqual([expect.stringContaining('GS301')]);
  });

  it('should see through an imported type alias', async () => {
    nodeFs.writeFileSync(
      nodePath.join(dir, 'ref-gs.ts'),
      `import { Node } from './node-gs'; export type Ref = share<Node>;`
    );
    const result = await compileSource(
      `import { Ref } from './ref-gs'; export class Node { next?: Ref; }`,
      [...cpp, '--gsMemory', 'ownership']
    );

    expect(result.errors).toEqual([expect.stringContaining('GS301')]);
  });

  it('should accept use<T> links in ownership mode', async () => {
    const result = await compileSource(
      selfReference.replace('share<Node>', 'use<Node>'),
      [...cpp, '--gsMemory', 'ownership']
    );

    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});

describe('Type errors in C++ builds', () => {
  let dir: string;

  beforeEach(() => {
    dir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'gsc-types-'));
  });

  afterEach(() => {
    nodeFs.rmSync(dir, { recursive: true, force: true });
  });

  async function compileSource(source: string, flags: string[] = []) {
    const file = nodePath.join(dir, 'main-gs.ts');
    nodeFs.writeFileSync(file, source);
    const out = nodePath.join(dir, 'out');
    const { options } = parseArguments(
      ['--gsTarget', 'cpp', '--gsCodegen', ...flags, '--outDir', out, file]
    );
    const result = await compileCommand(applyDefaults(options));
    return { ...result, wrote: nodeFs.existsSync(out) };
  }

  const unchecked = `
function total(m: Map<string, number>): number {
  let sum = 0;
  sum += m.get("a");
  return sum;
}
`;

  it('should report a value used without testing that it is there', async () => {
    const result = await compileSource(unchecked);

    expect(result.success).toBe(false);
    expect(result.errors).toEqual([
      expect.stringMatching(/main-gs\.ts:4:\d+ - TS2532: Object is possibly 'undefined'/),
    ]);
    expect(result.wrote).toBe(false);
  });

  it.each([
    ['a wrong type', 'const x: number = "one";', 'TS2322'],
    ['an unknown name', 'console.log(missing);', 'TS2304'],
    ['a wrong argument count', 'function f(a: number): void {}\nf();', 'TS2554'],
    ['a syntax error', 'const x = ;', 'TS1109'],
  ])('should report %s', async (_, source, code) => {
    const result = await compileSource(source);

    expect(result.success).toBe(false);
    expect(result.errors[0]).toContain(code);
    expect(result.wrote).toBe(false);
  });

  it.each([['js'], ['cpp']])('should narrow a union by its flag for the %s target', async target => {
    const file = nodePath.join(dir, 'main-gs.ts');
    nodeFs.writeFileSync(file, `
type Reply = { success: true; body: string } | { success: false; error: string };
function show(r: Reply): string {
  if (!r.success) return r.error;
  return r.body;
}
`);
    const { options } = parseArguments(['--gsTarget', target, '--noEmit', file]);
    const result = await compileCommand(applyDefaults(options));

    expect(result.errors).toEqual([]);
  });

  it('should leave them out with --gsSkipValidation', async () => {
    const result = await compileSource('const x: number = "one";', ['--gsSkipValidation']);

    expect(result.errors).toEqual([]);
  });

  it.each([
    ['integer types', 'const n: integer = 1;\nconst big: integer53 | undefined = n;'],
    ['ownership types', 'class N {}\nclass H { n: own<N> = new N(); }'],
    ['an import from goodscript', "import type { integer, own } from 'goodscript';\nconst n: integer = 1;"],
    ['console and timers', 'console.error("a");\nconst id = setTimeout(() => {}, 1);\nclearTimeout(id);'],
    ['the filesystem', 'const info = FileSystem.stat("a");\nconst isFile = info.type === FileType.File;'],
    ['HTTP', 'const r: HttpResponse = HTTP.syncFetch("u", { timeout: 1 });'],
    ['a name the browser also has', 'class Node {}\nconst name: number = 1;'],
    ["the program's own runtime declarations", `
interface HttpResponse { code: number; }
declare const HTTP: { syncFetch(url: string): HttpResponse; };
const code: number = HTTP.syncFetch("u").code;
`],
  ])('should accept %s', async (_, source) => {
    const result = await compileSource(source);

    expect(result.errors.filter(e => e.includes(' TS'))).toEqual([]);
  });
});

describe('gsc run', () => {
  it('should parse the run subcommand and the arguments after --', () => {
    const { options, errors } = parseArguments(['run', 'main-gs.ts', '--', '--name', 'world']);

    expect(errors).toEqual([]);
    expect(options.run).toBe(true);
    expect(options.files).toEqual(['main-gs.ts']);
    expect(options.runArgs).toEqual(['--name', 'world']);
  });

  it('should only treat run as a subcommand when it comes first', () => {
    const { options } = parseArguments(['main-gs.ts', 'run']);

    expect(options.run).toBeUndefined();
    expect(options.files).toEqual(['main-gs.ts', 'run']);
  });

  it.each([
    [['--watch'], 'run cannot be used with --watch'],
    [['--noEmit'], '--noEmit'],
    [['--gsTarget', 'cpp', '--gsCodegen'], '--gsCodegen'],
    [['--gsValidateOnly'], '--gsValidateOnly'],
    [['--gsTarget', 'ts'], 'run needs --gsTarget cpp or js'],
    [['--gsTarget', 'cpp', '--gsTriple', 'wasm32-wasi'], '--gsTriple'],
  ])('should reject run with %j', (flags, message) => {
    const { options } = parseArguments(['run', 'main-gs.ts', ...flags]);
    const errors = validateOptions(applyDefaults(options));

    expect(errors.join('\n')).toContain(message);
  });

  describe('running a js program', () => {
    let dir: string;
    const cwd = process.cwd();

    beforeEach(() => {
      dir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'gsc-run-'));
      process.chdir(dir);
    });

    afterEach(() => {
      process.chdir(cwd);
      nodeFs.rmSync(dir, { recursive: true, force: true });
    });

    async function runSource(source: string, runArgs: string[] = []) {
      nodeFs.writeFileSync('main-gs.ts', source);
      const { options } = parseArguments(['run', 'main-gs.ts', '--', ...runArgs]);
      const merged = applyDefaults(options);
      const compiled = await compileCommand(merged);
      expect(compiled.errors).toEqual([]);
      return runCommand(merged, compiled);
    }

    it("should return the program's exit code", async () => {
      const code = await runSource(
        'interface Proc { exit(code: number): void; }\n' +
        'const proc = (globalThis as unknown as { process: Proc }).process;\nproc.exit(7);'
      );

      expect(code).toBe(7);
    });

    it('should pass the arguments after -- to the program', async () => {
      const code = await runSource(
        'interface Proc { argv: string[]; exit(code: number): void; }\n' +
        'const proc = (globalThis as unknown as { process: Proc }).process;\n' +
        'proc.exit(proc.argv[2] === "go" ? 0 : 9);',
        ['go']
      );

      expect(code).toBe(0);
    });

    it('should fail without a binary to run', async () => {
      const { options } = parseArguments(['run', '--gsTarget', 'cpp']);
      const code = await runCommand(applyDefaults(options), { success: true, errors: [], warnings: [] });

      expect(code).toBe(1);
    });
  });
});

describe('--noEmit', () => {
  let dir: string;
  const cwd = process.cwd();

  beforeEach(() => {
    dir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'gsc-noemit-'));
    process.chdir(dir);
  });

  afterEach(() => {
    process.chdir(cwd);
    nodeFs.rmSync(dir, { recursive: true, force: true });
  });

  async function check(source: string, flags: string[]) {
    nodeFs.writeFileSync('main-gs.ts', source);
    const { options } = parseArguments(['--noEmit', ...flags, 'main-gs.ts']);
    return compileCommand(applyDefaults(options));
  }

  it.each([
    ['js', []],
    ['cpp', ['--gsTarget', 'cpp']],
  ])('should write nothing for the %s target', async (_, flags) => {
    const result = await check('const x: number = 1;\nconsole.log(x);', flags);

    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    expect(nodeFs.existsSync('dist')).toBe(false);
  });

  it.each([
    ['js', []],
    ['cpp', ['--gsTarget', 'cpp']],
  ])('should still report type errors for the %s target', async (_, flags) => {
    const result = await check('const x: number = "text";', flags);

    expect(result.success).toBe(false);
    expect(result.errors.join('\n')).toContain('TS2322');
    expect(nodeFs.existsSync('dist')).toBe(false);
  });
});

describe('version text', () => {
  it("should come from the package's own version", async () => {
    const { VERSION_TEXT, HELP_TEXT } = await import('../src/cli/help.js');
    const pkg = JSON.parse(nodeFs.readFileSync(nodePath.join(__dirname, '../package.json'), 'utf-8'));

    expect(VERSION_TEXT).toBe(`GoodScript Compiler v${pkg.version}`);
    expect(HELP_TEXT).toContain(`GoodScript Compiler v${pkg.version}`);
  });
});

describe('importing the ownership types from the goodscript package', () => {
  let dir: string;
  beforeEach(() => {
    dir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'gsc-import-'));
    nodeFs.mkdirSync(nodePath.join(dir, 'node_modules'));
    nodeFs.symlinkSync(nodePath.resolve(__dirname, '..'), nodePath.join(dir, 'node_modules', 'goodscript'));
  });
  afterEach(() => nodeFs.rmSync(dir, { recursive: true, force: true }));

  it('should resolve the package when emitting JavaScript', async () => {
    const file = nodePath.join(dir, 'main-gs.ts');
    nodeFs.writeFileSync(file, [
      "import type { own, integer } from 'goodscript';",
      'class Item { n: number = 1; }',
      'const items: own<Item>[] = [new Item()];',
      'const k: integer = 2;',
      'console.log(items.length + k);',
      '',
    ].join('\n'));
    const out = nodePath.join(dir, 'out');
    const { options } = parseArguments(['--outDir', out, file]);
    const result = await compileCommand(applyDefaults(options));

    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    expect(nodeFs.existsSync(nodePath.join(out, 'main-gs.js'))).toBe(true);
  });
});
