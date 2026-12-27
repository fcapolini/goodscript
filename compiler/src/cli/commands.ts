/**
 * CLI Command Handlers
 */

import { packageHost } from '../frontend/packages.js';
import * as fs from 'fs/promises';
import * as fsSync from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import ts from 'typescript';
import { CliOptions } from './options.js';
import { Validator } from '../frontend/validator.js';
import { checkTypes, checkedProgram } from '../frontend/type-check.js';
import { IRLowering } from '../frontend/lowering.js';
import { NATIVE_TYPES, OWNERSHIP_TYPES } from '../frontend/parser.js';
import { analyzeProgramOwnership } from '../analysis/ownership-program.js';
import { CppCodegen } from '../backend/cpp/codegen.js';
import { ZigCompiler } from '../backend/cpp/zig-compiler.js';
import type { CompileOptions as ZigCompileOptions } from '../backend/cpp/zig-compiler.js';

// Get the package root directory (where vendor/ and runtime/ are located)
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = path.resolve(__dirname, '../..');

export interface CommandResult {
  success: boolean;
  errors: string[];
  warnings: string[];
  /** Native binary built by a cpp compile */
  binaryPath?: string;
  /** JavaScript files emitted by a js compile */
  jsFiles?: string[];
}

/**
 * Main compilation command
 */
export async function compileCommand(options: CliOptions): Promise<CommandResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  
  try {
    // Resolve input files (from CLI args or tsconfig.json)
    const files = await resolveFiles(options);
    if (files.length === 0) {
      errors.push('No input files found');
      return { success: false, errors, warnings };
    }
    
    console.log(`📦 Compiling ${files.length} file(s)...`);
    
    // Create TypeScript program
    const program = createProgram(files, options);
    
    // The C++ backend relies on the types, and nothing else reports these: the
    // js and ts targets get them from tsc's own emit
    const checked = options.gsTarget === 'cpp' && !options.gsSkipValidation
      ? checkedProgram(program) : undefined;
    const typeErrors = checked
      ? checkTypes(checked).map(formatTsDiagnostic)
      : [];
    errors.push(...typeErrors);
    
    // Process each file
    const generatedFiles = new Map<string, string>();
    
    // (the files named, and whatever they import)
    const imported = program.getSourceFiles()
      .filter(f => !f.isDeclarationFile && !program.isSourceFileFromExternalLibrary(f))
      .map(f => path.relative(process.cwd(), f.fileName))
      .filter(f => !files.some(named => path.resolve(named) === path.resolve(f)));
    let invalid = false;
    for (const file of [...files, ...imported]) {
      const sourceFile = program.getSourceFile(file) ?? program.getSourceFile(path.resolve(file));
      if (!sourceFile) {
        errors.push(`Could not load source file: ${file}`);
        continue;
      }
      
      // Phase 1: Validate
      if (!options.gsSkipValidation) {
        const validator = new Validator();
        // (where there is one, the checked program: it knows the runtime's globals)
        const known = checked?.getSourceFile(sourceFile.fileName);
        const diagnostics = known
          ? validator.validate(known, checked!.getTypeChecker())
          : validator.validate(sourceFile, program.getTypeChecker());
        
        for (const diag of diagnostics) {
          if (diag.severity === 'error') {
            errors.push(formatDiagnostic(diag, file));
          } else if (diag.severity === 'warning') {
            warnings.push(formatDiagnostic(diag, file));
          }
        }
        
        if (options.gsValidateOnly) {
          continue;
        }
        
        if (diagnostics.some(d => d.severity === 'error')) {
          invalid = true;
          continue; // Skip this file
        }
      }
    }
    
    // Phase 2-3: Lower to IR, the whole program at once. One that does not type-check may not lower
    if (!invalid && !options.gsValidateOnly && typeErrors.length === 0 && (options.gsShowIR || options.gsTarget === 'cpp')) {
      const lowering = new IRLowering();
      let irProgram = lowering.lower(program);
      
      // Phase 4: Optimize (if not disabled)
      const optimizeLevel = options.gsOptimize || '3';
      if (optimizeLevel !== '0') {
        const { Optimizer } = await import('../optimizer/optimizer.js');
        const optimizer = new Optimizer();
        const level = parseInt(optimizeLevel, 10);
        irProgram = optimizer.optimize(irProgram, level);
      }
      
      if (options.gsShowIR) {
        console.log('\n--- IR ---');
        console.log(JSON.stringify(irProgram, null, 2));
      }
      
      // Phase 5: Generate C++
      if (options.gsTarget === 'cpp') {
        const codegen = new CppCodegen();
        const cppFiles = codegen.generate(
          irProgram,
          options.gsMemory || 'gc',
          options.sourceMap || options.gsDebug || false
        );
        
        // Add all generated files
        for (const [fileName, content] of cppFiles) {
          generatedFiles.set(fileName, content);
        }
      }
    }
    
    // Ownership analysis: share<T> cycles can span files, so this runs once over
    // the whole program
    if (!options.gsSkipValidation && (options.gsTarget === 'cpp' || options.gsMemory === 'ownership')) {
      const ownership = analyzeProgramOwnership(program, options.gsMemory || 'gc');
      
      warnings.push(...ownership.warnings.map(d => `${d.code}: ${d.message}`));
      errors.push(...ownership.errors.map(d => `${d.code}: ${d.message}`));
      
      // Don't write or build any output for a rejected program
      if (ownership.errors.length > 0) {
        return { success: false, errors, warnings };
      }
    }
    
    // Don't write or build any output for a program with type errors
    if (typeErrors.length > 0) {
      return { success: false, errors, warnings };
    }
    
    // Validation-only mode
    if (options.gsValidateOnly) {
      if (errors.length === 0) {
        console.log('✅ All files passed validation');
      }
      return { success: errors.length === 0, errors, warnings };
    }
    
    // Use TypeScript's own compiler for js/ts targets
    const jsFiles: string[] = [];
    if ((options.gsTarget === 'js' || options.gsTarget === 'ts') && generatedFiles.size === 0) {
      await compileWithTypeScript(program, options, errors, warnings, jsFiles);
    }
    
    // Write generated C++ files to dist/build/ (or dist/ if only generating code)
    if (generatedFiles.size > 0 && options.outDir && !options.noEmit) {
      const cppOutDir = options.gsCodegen || options.gsTarget !== 'cpp'
        ? options.outDir
        : path.join(options.outDir, 'build');
      await fs.mkdir(cppOutDir, { recursive: true });
      
      for (const [fileName, content] of generatedFiles) {
        // Extract just the basename (codegen returns full paths)
        const basename = path.basename(fileName);
        const outputPath = path.join(cppOutDir, basename);
        await fs.writeFile(outputPath, content, 'utf-8');
        console.log(`  ✓ ${basename}`);
      }
    }
    
    // Phase 6: Compile to binary (default for C++ target unless --gsCodegen)
    let binaryPath: string | undefined;
    // (with nothing generated there is nothing to build: the errors say why)
    if (options.gsTarget === 'cpp' && !options.gsCodegen && !options.noEmit && generatedFiles.size > 0) {
      binaryPath = await compileToBinary(generatedFiles, files, options, errors, warnings);
    }
    
    if (errors.length === 0) {
      console.log('✅ Compilation successful');
    }
    
    return { success: errors.length === 0, errors, warnings, binaryPath, jsFiles };
    
  } catch (err) {
    errors.push(`Fatal error: ${err instanceof Error ? err.message : String(err)}`);
    return { success: false, errors, warnings };
  }
}

/**
 * Compile with TypeScript's own compiler (for js/ts targets)
 */
async function compileWithTypeScript(
  program: ts.Program,
  options: CliOptions,
  errors: string[],
  _warnings: string[],
  jsFiles: string[]
): Promise<void> {
  if (!options.noEmit) {
    await fs.mkdir(options.outDir || 'dist', { recursive: true });
  }
  
  // With noEmit the program writes nothing, but still reports its diagnostics
  const emitResult = program.emit(
    undefined, // emit all files
    (fileName, data) => {
      // Write file callback (synchronous)
      const relativePath = path.relative(process.cwd(), fileName);
      fsSync.writeFileSync(fileName, data, 'utf-8');
      if (fileName.endsWith('.js')) jsFiles.push(path.resolve(fileName));
      console.log(`  ✓ ${relativePath}`);
    },
    undefined, // cancellation token
    false, // emit only .d.ts files
    {
      before: [],
      after: [],
    }
  );
  
  // Collect diagnostics
  const allDiagnostics = ts.getPreEmitDiagnostics(program).concat(emitResult.diagnostics);
  
  errors.push(...allDiagnostics.map(formatTsDiagnostic));
}

/** One of TypeScript's own diagnostics, as file:line:column - message */
function formatTsDiagnostic(diagnostic: ts.Diagnostic): string {
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
  if (!diagnostic.file || diagnostic.start === undefined) return message;
  
  const { line, character } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
  const fileName = path.relative(process.cwd(), diagnostic.file.fileName);
  return `${fileName}:${line + 1}:${character + 1} - TS${diagnostic.code}: ${message}`;
}

/**
 * Compile C++ to native binary using Zig
 */
async function compileToBinary(
  sources: Map<string, string>,
  sourceFiles: string[],
  options: CliOptions,
  errors: string[],
  _warnings: string[]
): Promise<string | undefined> {
  console.log('\n🔨 Compiling to native binary...');
  
  const buildDir = path.join(options.outDir || 'dist', 'build');
  const vendorDir = path.join(PACKAGE_ROOT, 'vendor');
  const runtimeDir = path.join(PACKAGE_ROOT, 'runtime/cpp');
  const cppcoroDir = path.join(PACKAGE_ROOT, 'vendor/cppcoro/include');
  
  const outputPath = binaryOutputPath(sourceFiles, options);
  
  const compiler = new ZigCompiler(buildDir, vendorDir);
  
  // Detect which features are used in the generated code
  const cppCode = Array.from(sources.values()).join('\n');
  // (HTTP, HTTPAsync and HttpResponse)
  const usesHTTP = cppCode.includes('gs::http::H');
  const usesRegExp = cppCode.includes('gs::RegExp');
  // (FileSystem, FileSystemAsync, FileType and FileStat, which is gs::FileInfo)
  const usesFileSystem = cppCode.includes('gs::File');
  
  const compileOptions: ZigCompileOptions = {
    sources,
    output: outputPath,
    mode: options.gsMemory || 'gc',
    target: options.gsTriple,
    optimize: options.gsOptimize || (options.sourceMap ? '0' : '3'),
    buildDir,
    vendorDir,
    includePaths: [PACKAGE_ROOT, runtimeDir, cppcoroDir], // Add all necessary include paths
    debug: options.gsDebug || options.sourceMap || false,
    sourceMap: options.sourceMap || options.gsDebug || false,
    enableHTTP: usesHTTP,
    enableRegExp: usesRegExp,
    enableFileSystem: usesFileSystem,
  };
  
  const result = await compiler.compile(compileOptions);
  
  if (result.success) {
    console.log(`✅ Binary compiled: ${result.outputPath}`);
    console.log(`   Build time: ${result.buildTime}ms`);
    for (const warning of result.warnings ?? []) {
      console.warn(`⚠️  ${warning}`);
    }
    return outputPath;
  }
  
  errors.push('Binary compilation failed');
  for (const diag of result.diagnostics) {
    errors.push(`  ${diag}`);
  }
  return undefined;
}

/** Windows runs only what is called .exe: a name given with -o is kept as it is */
const executableSuffix = (triple: string | undefined): string =>
  (triple ? /-windows\b/.test(triple) : process.platform === 'win32') ? '.exe' : '';

/**
 * Where the native binary goes (in dist/, not dist/build/)
 */
function binaryOutputPath(sourceFiles: string[], options: CliOptions): string {
  const distDir = options.outDir || 'dist';
  
  if (options.output) {
    // User specified output (via -o or tsconfig.json goodscript.outFile)
    // If relative path, make it relative to distDir; if absolute, use as-is
    return path.isAbsolute(options.output)
      ? options.output
      : path.join(distDir, options.output);
  }
  
  if (sourceFiles.length > 0) {
    // Default: use first TypeScript source file for binary name
    // Example: src/main-gs.ts -> main, src/app-gs.ts -> app
    const basename = path.basename(sourceFiles[0])
      .replace(/-gs\.(tsx?)$/, '')  // Remove -gs.ts or -gs.tsx
      .replace(/\.(ts|tsx|js|jsx)$/, '');  // Remove .ts, .tsx, .js, .jsx
    return path.join(distDir, basename + executableSuffix(options.gsTriple));
  }
  
  return path.join(distDir, 'a' + (executableSuffix(options.gsTriple) || '.out'));
}

/**
 * Run what a successful compile produced, passing the program's arguments
 * through, and resolve to its exit code
 */
export async function runCommand(
  options: CliOptions,
  compiled: CommandResult
): Promise<number> {
  let command: string;
  let args: string[];
  
  if (options.gsTarget === 'cpp') {
    if (!compiled.binaryPath) {
      console.error('❌ No binary was built, so there is nothing to run');
      return 1;
    }
    command = path.resolve(compiled.binaryPath);
    args = options.runArgs ?? [];
  } else {
    // js: run the emitted file for the first input, or the only one emitted
    const jsFiles = compiled.jsFiles ?? [];
    const first = options.files[0] && path.parse(options.files[0]).name;
    const entry = (first && jsFiles.find(f => path.parse(f).name === first))
      ?? (jsFiles.length === 1 ? jsFiles[0] : undefined);
    if (!entry) {
      console.error('❌ Could not tell which file to run: name the entry file on the command line');
      return 1;
    }
    command = process.execPath;
    args = [entry, ...(options.runArgs ?? [])];
  }
  
  return new Promise<number>((resolve) => {
    const proc = spawn(command, args, { stdio: 'inherit' });
    proc.on('error', (err) => {
      console.error(`❌ Failed to run ${command}: ${err.message}`);
      resolve(1);
    });
    proc.on('close', (code, signal) => {
      resolve(code ?? (signal ? 128 + (signalNumber(signal) ?? 0) : 1));
    });
  });
}

function signalNumber(signal: NodeJS.Signals): number | undefined {
  return os.constants.signals[signal];
}

/**
 * Watch mode (future implementation)
 */
export async function watchCommand(_options: CliOptions): Promise<CommandResult> {
  console.log('👀 Watch mode not implemented yet');
  return { success: false, errors: ['Watch mode not implemented'], warnings: [] };
}

/**
 * Create TypeScript program
 */
function createProgram(files: string[], options: CliOptions): ts.Program {
  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2023,
    module: ts.ModuleKind.ES2022,
    // Find the 'goodscript' package, which supplies the ownership types
    moduleResolution: ts.ModuleResolutionKind.Node10,
    outDir: options.outDir || 'dist',
    sourceMap: options.sourceMap,
    noEmit: options.noEmit,
    skipLibCheck: true, // Skip type checking of declaration files
    // For both targets, so that one program is judged the same by each: without it a union
    // is not narrowed by `if (!r.success)`, and C++ reads from the types what can be absent
    strictNullChecks: true,
  };
  
  // Only a native build takes a package's native source: JavaScript runs what was built
  if (options.gsTarget !== 'cpp') return ts.createProgram([...files, OWNERSHIP_TYPES], compilerOptions);
  // No browser globals: a native program has none, and one (FileSystem) would hide its own
  // (noImplicitAny is for the types alone, and not reported: without it, what a callback of
  // `string[] | number[]` is given is an `any`)
  const native: ts.CompilerOptions = { ...compilerOptions, noImplicitAny: true, lib: ['lib.es2023.d.ts'], types: [] };
  return ts.createProgram([...files, OWNERSHIP_TYPES, NATIVE_TYPES], native, packageHost(native));
}

/**
 * Resolve files from CLI args or tsconfig.json
 */
async function resolveFiles(options: CliOptions): Promise<string[]> {
  // If explicit files provided, use those
  if (options.files.length > 0) {
    const files: string[] = [];
    for (const file of options.files) {
      try {
        const stat = await fs.stat(file);
        if (stat.isFile()) {
          files.push(path.resolve(file));
        }
      } catch {
        // File doesn't exist, skip
      }
    }
    return files;
  }
  
  // Otherwise, use tsconfig.json
  if (options.configPath) {
    const configFile = ts.readConfigFile(options.configPath, ts.sys.readFile);
    if (configFile.error) {
      return [];
    }
    
    const configDir = path.dirname(options.configPath);
    const parsedConfig = ts.parseJsonConfigFileContent(
      configFile.config,
      ts.sys,
      configDir,
      undefined,
      options.configPath
    );
    
    return parsedConfig.fileNames;
  }
  
  return [];
}

/**
 * Format diagnostic message
 */
function formatDiagnostic(diag: any, file: string): string {
  const location = diag.location 
    ? `${file}:${diag.location.line}:${diag.location.column}`
    : file;
  
  return `${location} - ${diag.code}: ${diag.message}`;
}
