/**
 * Zig C++ Compiler Integration
 * 
 * Compiles generated C++ code to native binaries using Zig
 */

import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';

export interface CompileOptions {
  /** Input C++ files (generated code) */
  sources: Map<string, string>;
  
  /** Output binary path */
  output: string;
  
  /** Memory mode: 'gc' or 'ownership' */
  mode: 'gc' | 'ownership';
  
  /** Target triple (e.g., 'x86_64-linux-gnu', 'aarch64-macos') */
  target?: string;
  
  /** Optimization level: 0-3 or 's' (size) or 'z' (size aggressive) */
  optimize?: '0' | '1' | '2' | '3' | 's' | 'z';
  
  /** Build directory */
  buildDir?: string;
  
  /** Vendor directory (for dependencies) */
  vendorDir?: string;
  
  /** Enable debug symbols */
  debug?: boolean;
  
  /** Enable source maps (embeds #line directives in C++) */
  sourceMap?: boolean;
  
  /** Additional include paths */
  includePaths?: string[];
  
  /** Additional compiler flags */
  cxxFlags?: string[];
  
  /** Additional linker flags */
  ldFlags?: string[];
  
  /** Enable HTTP API (cpp-httplib) */
  enableHTTP?: boolean;
  /** The program uses regular expressions, which need the vendored PCRE2 */
  enableRegExp?: boolean;
  
  /** Enable FileSystem API (std::filesystem) */
  enableFileSystem?: boolean;
}

export interface CompileResult {
  success: boolean;
  outputPath?: string;
  diagnostics: string[];
  /** What the program was built without, which whoever asked should know */
  warnings?: string[];
  buildTime?: number;
}

/** How the collector and the runtime's part of it are built */
const collectorFlags = (target: string | undefined): string[] => [
  // musl has no getcontext to read the registers with
  ...(target && /-musl/.test(target) ? ['-DNO_GETCONTEXT'] : []),
  '-DGC_THREADS', '-DGC_NOT_DLL', '-DGC_BUILTIN_ATOMIC',
  // references into the middle of an object keep it, as an iterator of a vector is
  '-DALL_INTERIOR_POINTERS',
  // what it allocates is data, and macOS on ARM refuses memory that is also code
  '-DNO_EXECUTE_PERMISSION', '-DUSE_MMAP',
];

/** What tells zig which machine to build for: nothing, for the one it runs on */
const targetFlags = (target: string | undefined): string[] => target ? ['-target', target] : [];

/**
 * Why a target is not built for, if it is not. With no triple the machine is the one
 * `gsc` runs on
 */
export function refusedTarget(
  triple: string | undefined,
  mode: 'gc' | 'ownership' = 'gc',
  host: NodeJS.Platform = process.platform
): string | undefined {
  // The MSVC ABI has a call's arguments evaluated right to left, where JavaScript,
  // and the generated code with it, goes left to right
  if (triple && /-msvc\b/.test(triple)) {
    return `the MSVC target ${triple} is not supported, as it evaluates arguments right to left: ` +
      `use ${triple.replace('-msvc', '-gnu')}`;
  }
  // The async runtime needs threads
  if (triple?.startsWith('wasm')) return `WebAssembly (${triple}) is not supported`;
  if (mode !== 'gc') return undefined;
  // GC mode has not been tried on Windows, and building the collector for macOS
  // needs headers that only Apple's SDK has
  if (triple ? /-windows\b/.test(triple) : host === 'win32') {
    return 'GC mode is not available for Windows: build with --gsMemory ownership';
  }
  if (triple && /-macos\b/.test(triple) && host !== 'darwin') {
    return `GC mode for ${triple} can only be built on macOS: build with --gsMemory ownership`;
  }
  return undefined;
}

export class ZigCompiler {
  private buildDir: string;
  private vendorDir: string;
  private cacheDir: string;
  /** The machine of the build in progress, if it is another */
  private target: string | undefined;

  constructor(buildDir = 'build', vendorDir = 'vendor') {
    this.buildDir = buildDir;
    this.vendorDir = vendorDir;
    this.cacheDir = path.join(buildDir, '.cache');
  }

  async compile(options: CompileOptions): Promise<CompileResult> {
    const startTime = Date.now();
    const diagnostics: string[] = [];
    const refused = refusedTarget(options.target, options.mode);
    if (refused) return { success: false, diagnostics: [refused], buildTime: 0 };

    this.target = options.target;

    try {
      // Use vendorDir from options if provided, otherwise use constructor value
      const vendorDir = options.vendorDir || this.vendorDir;
      
      // Ensure directories exist
      await this.ensureDirectories(options);

      // HTTPS needs OpenSSL. Without it the program is still built, and an https
      // request in it fails
      const warnings: string[] = [];
      let hasHTTPS = false;
      if (options.enableHTTP) {
        hasHTTPS = await this.detectOpenSSL();
        if (hasHTTPS) {
          diagnostics.push('HTTPS support: enabled (system OpenSSL detected)');
        } else {
          warnings.push(options.target
            ? `No OpenSSL built for ${options.target} was found, so this binary has no HTTPS: an https request fails.`
            : 'OpenSSL was not found, so this binary has no HTTPS: an https request fails. ' +
              'Install the OpenSSL development files and build again (macOS: brew install openssl; Debian: apt install libssl-dev).');
        }
      }

      // Write source files to disk
      await this.writeSources(options.sources);

      // Compile vendored dependencies (cached)
      if (options.mode === 'gc') {
        await this.compileVendoredDep('bdwgc', vendorDir, options, diagnostics);
        await this.compileCollector(vendorDir);
      }
      
      // Always compile cppcoro when using async/await
      await this.compileVendoredDep('cppcoro', vendorDir, options, diagnostics);
      
      // PCRE2 is only needed by programs with regular expressions
      if (options.enableRegExp) {
        await this.compileVendoredDep('pcre2', vendorDir, options, diagnostics);
      }

      // Compile GoodScript-generated C++ files
      const objectFiles = await this.compileGeneratedCode(options, hasHTTPS, diagnostics);

      // Link everything into final binary
      await this.link(objectFiles, options, hasHTTPS, diagnostics);

      const buildTime = Date.now() - startTime;

      return {
        success: true,
        outputPath: options.output,
        diagnostics,
        warnings,
        buildTime,
      };
    } catch (error) {
      diagnostics.push(error instanceof Error ? error.message : String(error));
      return {
        success: false,
        diagnostics,
        buildTime: Date.now() - startTime,
      };
    }
  }

  private async ensureDirectories(options: CompileOptions): Promise<void> {
    const dirs = [
      this.buildDir,
      this.cacheDir,
      this.vendorCache(),
      path.dirname(options.output),
    ];

    for (const dir of dirs) {
      await fs.mkdir(dir, { recursive: true });
    }
  }

  /** What is kept from one build to the next, apart for each machine it is built for */
  private vendorCache(): string {
    return path.join(this.cacheDir, 'vendor', this.target ?? '');
  }

  private async writeSources(sources: Map<string, string>): Promise<void> {
    for (const [filepath, content] of sources) {
      const fullPath = path.join(this.buildDir, filepath);
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, content, 'utf-8');
    }
  }

  private async compileVendoredDep(
    name: string,
    vendorDir: string,
    _options: CompileOptions,
    diagnostics: string[]
  ): Promise<string> {
    const outputPath = path.join(this.vendorCache(), `${name}.o`);

    // Check if already compiled and cached
    if (await this.isCached(name, outputPath)) {
      diagnostics.push(`Using cached ${name}.o`);
      return outputPath;
    }

    diagnostics.push(`Compiling ${name}...`);

    let sourceFile: string;
    let flags: string[] = ['-O2', '-c'];

    switch (name) {
      case 'bdwgc':
        // All of the collector in one file
        sourceFile = path.join(vendorDir, 'bdwgc/extra/gc.c');
        flags.push(`-I${path.join(vendorDir, 'bdwgc/include')}`, '-Wno-everything', ...collectorFlags(this.target));
        // Told a macOS target, zig leaves out the Mach headers its own do not include
        if (this.target && /-macos\b/.test(this.target)) {
          flags.push('-isystem', path.join(await this.macSDK(), 'usr/include'));
        }
        break;
      case 'cppcoro': {
        // cppcoro has multiple .cpp files - compile each separately
        const cppcoroDir = path.join(vendorDir, 'cppcoro/lib');
        const sourceFiles = [
          'lightweight_manual_reset_event.cpp',
          'spin_wait.cpp',
          'spin_mutex.cpp',
        ];
        
        flags.push(`-I${path.join(vendorDir, 'cppcoro/include')}`);
        flags.push('-std=c++20');
        flags.push('-Wno-everything'); // Suppress warnings for vendored code
        
        // Compile each file separately and collect object files
        const objectFiles: string[] = [];
        for (const file of sourceFiles) {
          const sourceFile = path.join(cppcoroDir, file);
          const objFile = path.join(path.dirname(outputPath), file.replace('.cpp', '.o'));
          
          await this.runZigCXX([
            ...targetFlags(this.target),
            ...flags,
            '-c',
            sourceFile,
            '-o', objFile,
          ]);
          
          objectFiles.push(objFile);
        }
        
        // For linking, we'll return the output path as a marker
        // Don't call saveCacheInfo with a directory - just touch the output file
        await fs.writeFile(outputPath, ''); // Create empty marker file
        
        // Store the list of object files so the linker can find them
        await fs.writeFile(outputPath + '.files', objectFiles.join('\n'));
        
        return outputPath;
      }
      case 'pcre2':
        sourceFile = path.join(vendorDir, 'pcre2/src/pcre2_all.c');
        flags.push('-DPCRE2_CODE_UNIT_WIDTH=16', `-I${path.join(vendorDir, 'pcre2/src')}`, '-Wno-everything');
        break;
      default:
        throw new Error(`Unknown vendored dependency: ${name}`);
    }

    await this.runZigCC([
      ...targetFlags(this.target),
      ...flags,
      sourceFile,
      '-o', outputPath,
    ]);

    // Save cache info
    await this.saveCacheInfo(name, sourceFile);

    return outputPath;
  }

  /** The part of the runtime that goes with the collector, built once like it */
  private async compileCollector(vendorDir: string): Promise<void> {
    // (the runtime is where the vendored code is: next to it)
    const source = path.join(vendorDir, '..', 'runtime/cpp/gc/collector.cpp');
    const object = path.join(this.vendorCache(), 'collector.o');
    const header = path.join(path.dirname(source), 'collector.hpp');
    if (await this.isCached('collector', object) && await this.isCached('collector-header', object)) return;
    await this.runZigCXX([
      ...targetFlags(this.target), '-std=c++20', '-O2', '-w', ...collectorFlags(this.target),
      // (and for macOS what the collector's own header wants)
      ...(this.target && /-macos\b/.test(this.target) ? ['-isystem', path.join(await this.macSDK(), 'usr/include')] : []),
      '-c', source, '-o', object,
    ]);
    await this.saveCacheInfo('collector', source);
    await this.saveCacheInfo('collector-header', header);
  }

  private async compileGeneratedCode(
    options: CompileOptions,
    hasHTTPS: boolean,
    diagnostics: string[]
  ): Promise<string[]> {
    const objectFiles: string[] = [];
    const optimize = options.optimize ?? '3';

    // Find all .cpp files in build directory
    const cppFiles = Array.from(options.sources.keys())
      .filter(f => f.endsWith('.cpp'))
      .map(f => path.join(this.buildDir, f));

    for (const cppFile of cppFiles) {
      const basename = path.basename(cppFile, '.cpp');
      const objFile = path.join(this.buildDir, `${basename}.o`);

      diagnostics.push(`Compiling ${path.basename(cppFile)}...`);

      const flags = [
        ...targetFlags(options.target),
        '-std=c++20',
        `-O${optimize}`,
        '-c',
        // a * b + c is rounded twice in JavaScript: not to be made one instruction, which rounds once
        '-ffp-contract=off',
      ];
      
      // Conditionally enable features
      if (options.enableFileSystem) {
        flags.push('-DGS_ENABLE_FILESYSTEM');  // Enable FileSystem API
      }
      if (options.enableHTTP) {
        flags.push('-DGS_ENABLE_HTTP');  // Enable HTTP API (cpp-httplib, header-only)
        if (hasHTTPS) {
          flags.push('-DGS_ENABLE_HTTPS');  // Enable HTTPS support
        }
      }

      if (options.debug) {
        flags.push('-g');
      }

      // Add include paths
      flags.push('-I', this.buildDir); // For generated headers
      flags.push('-I', path.join(this.vendorDir, 'cpp-httplib')); // For httplib.h
      
      for (const includePath of options.includePaths ?? []) {
        flags.push('-I', includePath);
      }

      // Add custom flags
      if (options.cxxFlags) {
        flags.push(...options.cxxFlags);
      }

      await this.runZigCXX([
        ...flags,
        cppFile,
        '-o', objFile,
      ]);

      objectFiles.push(objFile);
    }

    return objectFiles;
  }

  private async link(
    objectFiles: string[],
    options: CompileOptions,
    hasHTTPS: boolean,
    diagnostics: string[]
  ): Promise<void> {
    diagnostics.push('Linking...');

    const flags: string[] = targetFlags(options.target);

    if (options.debug) {
      flags.push('-g');
    }

    // Add vendored dependencies
    if (options.mode === 'gc') {
      objectFiles.push(path.join(this.vendorCache(), 'collector.o'), path.join(this.vendorCache(), 'bdwgc.o'));
    }
    
    // Always link cppcoro when using async/await
    // Read the list of cppcoro object files
    const cppcoroFilesPath = path.join(this.vendorCache(), 'cppcoro.o.files');
    try {
      const cppcoroFiles = (await fs.readFile(cppcoroFilesPath, 'utf-8')).trim().split('\n');
      objectFiles.push(...cppcoroFiles);
    } catch {
      // Fallback if .files doesn't exist
      objectFiles.push(path.join(this.vendorCache(), 'cppcoro.o'));
    }

    if (options.enableRegExp) {
      objectFiles.push(path.join(this.vendorCache(), 'pcre2.o'));
    }

    // What Windows keeps apart: waiting on an address (cppcoro) and sockets
    if (options.target ? /-windows\b/.test(options.target) : process.platform === 'win32') {
      flags.push('-lapi-ms-win-core-synch-l1-2-0');
      if (options.enableHTTP) flags.push('-lws2_32');
    }

    // Link OpenSSL libraries if HTTPS is enabled
    if (hasHTTPS && options.enableHTTP) {
      flags.push('-lssl', '-lcrypto');
    }

    // Custom linker flags
    if (options.ldFlags) {
      flags.push(...options.ldFlags);
    }

    await this.runZigCXX([
      ...flags,
      ...objectFiles,
      '-o', options.output,
    ]);
  }

  private async isCached(depName: string, outputPath: string): Promise<boolean> {
    try {
      // Check if object file exists
      await fs.access(outputPath);

      // Check if cache info matches
      const cacheInfoPath = path.join(this.vendorCache(), `${depName}.cache.json`);
      const cacheInfo = JSON.parse(await fs.readFile(cacheInfoPath, 'utf-8'));
      
      // Verify source file hasn't changed
      const sourceHash = await this.hashFile(cacheInfo.sourcePath);
      return sourceHash === cacheInfo.sourceHash;
    } catch {
      return false;
    }
  }

  private async saveCacheInfo(depName: string, sourcePath: string): Promise<void> {
    const cacheInfoPath = path.join(this.vendorCache(), `${depName}.cache.json`);
    const sourceHash = await this.hashFile(sourcePath);
    
    await fs.writeFile(
      cacheInfoPath,
      JSON.stringify({ sourcePath, sourceHash }, null, 2),
      'utf-8'
    );
  }

  private async hashFile(filepath: string): Promise<string> {
    const content = await fs.readFile(filepath);
    return crypto.createHash('sha256').update(content).digest('hex');
  }

  private async macSDK(): Promise<string> {
    const { stdout } = await promisify(execFile)('xcrun', ['--show-sdk-path']);
    return stdout.trim();
  }

  private async runZigCC(args: string[]): Promise<void> {
    return this.runCommand('zig', ['cc', ...args]);
  }

  private async runZigCXX(args: string[]): Promise<void> {
    return this.runCommand('zig', ['c++', ...args]);
  }

  private async runCommand(command: string, args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const proc = spawn(command, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stdout = '';
      let stderr = '';

      proc.stdout?.on('data', (data) => {
        stdout += data.toString();
      });

      proc.stderr?.on('data', (data) => {
        stderr += data.toString();
      });

      proc.on('close', (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(
            `Command failed: ${command} ${args.join(' ')}\n` +
            `Exit code: ${code}\n` +
            `stderr: ${stderr}\n` +
            `stdout: ${stdout}`
          ));
        }
      });

      proc.on('error', (err) => {
        reject(new Error(`Failed to spawn ${command}: ${err.message}`));
      });
    });
  }

  /**
   * Detect if OpenSSL is available on the system
   */
  private async detectOpenSSL(): Promise<boolean> {
    const cacheFile = path.join(this.vendorCache(), 'openssl-detect.json');
    
    // Only that it was found is remembered: it may be installed by the next build
    try {
      const cached = JSON.parse(await fs.readFile(cacheFile, 'utf-8'));
      if (cached.detected === true) {
        return true;
      }
    } catch {
      // Cache miss, proceed with detection
    }

    try {
      const testFile = path.join(this.cacheDir, 'ssl-test.cpp');
      const testCode = `
#include <openssl/ssl.h>
#include <openssl/err.h>
int main() {
  SSL_library_init();
  return 0;
}
`;
      await fs.writeFile(testFile, testCode, 'utf-8');

      // Try to compile and link with OpenSSL
      await this.runZigCXX([
        ...targetFlags(this.target),
        '-std=c++20',
        testFile,
        '-lssl',
        '-lcrypto',
        '-o', path.join(this.vendorCache(), 'ssl-test'),
      ]);

      // Success - OpenSSL found
      await fs.writeFile(cacheFile, JSON.stringify({ detected: true }), 'utf-8');
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Check if Zig is available on the system
   */
  static async checkZigAvailable(): Promise<boolean> {
    try {
      await new Promise<void>((resolve, reject) => {
        const proc = spawn('zig', ['version'], {
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        
        proc.on('close', (code) => {
          code === 0 ? resolve() : reject(new Error('Zig not found'));
        });
        
        proc.on('error', reject);
      });
      
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get Zig version
   */
  static async getZigVersion(): Promise<string> {
    return new Promise((resolve, reject) => {
      const proc = spawn('zig', ['version'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      
      let stdout = '';
      
      proc.stdout?.on('data', (data) => {
        stdout += data.toString();
      });
      
      proc.on('close', (code) => {
        if (code === 0) {
          resolve(stdout.trim());
        } else {
          reject(new Error('Failed to get Zig version'));
        }
      });
      
      proc.on('error', reject);
    });
  }
}
