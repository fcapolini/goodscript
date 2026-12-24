/**
 * CLI Option Parser
 * 
 * Parses command-line arguments compatible with tsc, plus GoodScript-specific --gs* flags
 */

import { refusedTarget } from '../backend/cpp/zig-compiler.js';
import * as path from 'path';
import * as fs from 'fs';

export interface CliOptions {
  // tsc-compatible flags
  files: string[];
  run?: boolean;           // gsc run: compile, then execute
  runArgs?: string[];      // arguments after -- passed to the program
  project?: string;        // -p, --project
  outDir?: string;
  outFile?: string;
  watch?: boolean;         // -w, --watch
  noEmit?: boolean;
  sourceMap?: boolean;
  help?: boolean;          // -h, --help
  version?: boolean;       // -v, --version
  
  // tsconfig.json settings
  include?: string[];
  exclude?: string[];
  configPath?: string;     // Resolved path to tsconfig.json
  
  // GoodScript-specific flags (--gs* prefix)
  gsTarget?: 'cpp' | 'js' | 'ts' | 'haxe';
  gsMemory?: 'gc' | 'ownership';
  gsCodegen?: boolean;     // Only generate C++ code, don't compile to binary
  gsOptimize?: '0' | '1' | '2' | '3' | 's' | 'z';
  gsTriple?: string;
  gsShowIR?: boolean;
  gsValidateOnly?: boolean;
  gsSkipValidation?: boolean;
  gsDebug?: boolean;
  
  // Output path for binary (C++ target compiles by default)
  output?: string;         // -o
}

export interface ParsedOptions {
  options: CliOptions;
  errors: string[];
}

/**
 * Parse command-line arguments
 */
export function parseArguments(args: string[]): ParsedOptions {
  const options: CliOptions = {
    files: [],
  };
  const errors: string[] = [];
  
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    
    // `run` subcommand: compile, then execute
    if (i === 0 && arg === 'run') {
      options.run = true;
      options.runArgs = [];
      continue;
    }
    
    // Everything after -- belongs to the program being run
    if (arg === '--' && options.run) {
      options.runArgs = args.slice(i + 1);
      break;
    }
    
    // Help flags
    if (arg === '--help' || arg === '-h' || arg === '-?') {
      options.help = true;
      continue;
    }
    
    // Version flag
    if (arg === '--version' || arg === '-v') {
      options.version = true;
      continue;
    }
    
    // Project flag
    if (arg === '--project' || arg === '-p') {
      options.project = args[++i];
      if (!options.project) {
        errors.push('--project requires a path to tsconfig.json');
      }
      continue;
    }
    
    // Output directory
    if (arg === '--outDir') {
      options.outDir = args[++i];
      if (!options.outDir) {
        errors.push('--outDir requires a directory path');
      }
      continue;
    }
    
    // Output file
    if (arg === '--outFile') {
      options.outFile = args[++i];
      if (!options.outFile) {
        errors.push('--outFile requires a file path');
      }
      continue;
    }
    
    // Binary output path
    if (arg === '-o') {
      options.output = args[++i];
      if (!options.output) {
        errors.push('-o requires an output path');
      }
      continue;
    }
    
    // Watch mode
    if (arg === '--watch' || arg === '-w') {
      options.watch = true;
      continue;
    }
    
    // No emit (type-check only)
    if (arg === '--noEmit') {
      options.noEmit = true;
      continue;
    }
    
    // Source maps
    if (arg === '--sourceMap') {
      options.sourceMap = true;
      continue;
    }
    
    // GoodScript-specific flags
    if (arg === '--gsTarget') {
      const target = args[++i];
      if (!target || !['cpp', 'js', 'ts', 'haxe'].includes(target)) {
        errors.push('--gsTarget must be one of: cpp, js, ts, haxe');
      } else {
        options.gsTarget = target as 'cpp' | 'js' | 'ts' | 'haxe';
      }
      continue;
    }
    
    if (arg === '--gsMemory') {
      const mode = args[++i];
      if (!mode || !['gc', 'ownership'].includes(mode)) {
        errors.push('--gsMemory must be one of: gc, ownership');
      } else {
        options.gsMemory = mode as 'gc' | 'ownership';
      }
      continue;
    }
    
    if (arg === '--gsCodegen') {
      options.gsCodegen = true;
      continue;
    }
    
    if (arg === '--gsOptimize') {
      const level = args[++i];
      if (!level || !['0', '1', '2', '3', 's', 'z'].includes(level)) {
        errors.push('--gsOptimize must be one of: 0, 1, 2, 3, s, z');
      } else {
        options.gsOptimize = level as '0' | '1' | '2' | '3' | 's' | 'z';
      }
      continue;
    }
    
    if (arg === '--gsTriple') {
      options.gsTriple = args[++i];
      if (!options.gsTriple) {
        errors.push('--gsTriple requires a target triple (e.g., x86_64-linux-gnu)');
      }
      continue;
    }
    
    if (arg === '--gsShowIR') {
      options.gsShowIR = true;
      continue;
    }
    
    if (arg === '--gsValidateOnly') {
      options.gsValidateOnly = true;
      continue;
    }
    
    if (arg === '--gsSkipValidation') {
      options.gsSkipValidation = true;
      continue;
    }
    
    if (arg === '--gsDebug') {
      options.gsDebug = true;
      continue;
    }
    
    // Unknown flag
    if (arg.startsWith('-')) {
      errors.push(`Unknown option: ${arg}`);
      continue;
    }
    
    // Input file
    options.files.push(arg);
  }
  
  return { options, errors };
}

/**
 * Load and merge tsconfig.json settings
 */
export function loadTsConfig(projectPath?: string): Partial<CliOptions> {
  const configPath = projectPath || findTsConfig();
  if (!configPath) {
    return {};
  }
  
  try {
    const content = fs.readFileSync(configPath, 'utf-8');
    const config = JSON.parse(content);
    
    const result: Partial<CliOptions> = {
      configPath,
    };
    
    // Include/exclude patterns
    if (config.include) {
      result.include = config.include;
    }
    if (config.exclude) {
      result.exclude = config.exclude;
    }
    
    // Standard TypeScript options
    if (config.compilerOptions) {
      const opts = config.compilerOptions;
      if (opts.outDir) result.outDir = opts.outDir;
      if (opts.outFile) result.outFile = opts.outFile;
      if (opts.sourceMap !== undefined) result.sourceMap = opts.sourceMap;
    }
    
    // GoodScript-specific options
    if (config.goodscript) {
      const gs = config.goodscript;
      if (gs.target) result.gsTarget = gs.target;
      if (gs.memory) result.gsMemory = gs.memory;
      if (gs.codegen !== undefined) result.gsCodegen = gs.codegen;
      if (gs.optimize !== undefined) result.gsOptimize = String(gs.optimize) as any;
      if (gs.triple) result.gsTriple = gs.triple;
      if (gs.outFile) result.output = gs.outFile;
    }
    
    return result;
  } catch (err) {
    if (err instanceof SyntaxError) {
      // JSON parse error - provide helpful message
      const relativePath = path.relative(process.cwd(), configPath);
      throw new Error(
        `Failed to parse ${relativePath}: ${err.message}\n` +
        `Please check for syntax errors such as trailing commas, missing quotes, or invalid JSON.`
      );
    }
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      // File not found - this shouldn't happen since we check existence before
      throw new Error(`tsconfig.json not found at: ${configPath}`);
    }
    // Other errors (permission, etc.)
    throw err;
  }
}

/**
 * Find tsconfig.json in current or parent directories
 */
function findTsConfig(dir: string = process.cwd()): string | undefined {
  const configPath = path.join(dir, 'tsconfig.json');
  if (fs.existsSync(configPath)) {
    return configPath;
  }
  
  const parent = path.dirname(dir);
  if (parent === dir) {
    return undefined; // Reached root
  }
  
  return findTsConfig(parent);
}

/**
 * Merge CLI options with tsconfig.json (CLI takes precedence)
 */
export function mergeOptions(cliOptions: CliOptions, configPath?: string): CliOptions {
  const tsConfigOptions = loadTsConfig(configPath || cliOptions.project);
  
  return {
    ...tsConfigOptions,
    ...Object.fromEntries(
      Object.entries(cliOptions).filter(([_, v]) => v !== undefined)
    ),
    // Files are only from CLI, not tsconfig
    files: cliOptions.files,
  } as CliOptions;
}

/**
 * Validate and normalize options
 */
export function validateOptions(options: CliOptions): string[] {
  const errors: string[] = [];
  
  // Check for conflicting options
  if (options.gsValidateOnly && options.gsSkipValidation) {
    errors.push('Cannot use --gsValidateOnly and --gsSkipValidation together');
  }
  
  if (options.gsCodegen && options.gsTarget !== 'cpp') {
    errors.push('--gsCodegen only applies to --gsTarget cpp');
  }
  
  if (options.gsMemory && options.gsTarget !== 'cpp' && options.gsTarget !== undefined) {
    errors.push('--gsMemory only applies to --gsTarget cpp');
  }
  
  const builds = options.gsTarget === 'cpp' && !options.gsCodegen;
  const refused = options.gsTriple || builds ? refusedTarget(options.gsTriple, options.gsMemory) : undefined;
  if (refused) errors.push(refused);
  
  if (options.gsTriple && options.gsCodegen) {
    errors.push('--gsTriple requires binary compilation (incompatible with --gsCodegen)');
  }
  
  if (options.output && options.gsTarget !== 'cpp') {
    errors.push('-o requires --gsTarget cpp');
  }
  
  if (options.run) {
    if (options.watch) errors.push('run cannot be used with --watch');
    if (options.noEmit) errors.push('run cannot be used with --noEmit: there is nothing to run');
    if (options.gsCodegen) errors.push('run cannot be used with --gsCodegen: there is no binary to run');
    if (options.gsValidateOnly) errors.push('run cannot be used with --gsValidateOnly');
    if (options.gsTarget !== 'cpp' && options.gsTarget !== 'js') {
      errors.push('run needs --gsTarget cpp or js');
    }
    if (options.gsTriple) errors.push('run cannot be used with --gsTriple: the binary would be for another machine');
  }
  
  // Note: We don't error if output is set with gsCodegen, we just ignore it
  
  if (options.watch && options.gsTarget === 'cpp' && !options.gsCodegen) {
    errors.push('--watch mode is not compatible with binary compilation (use --gsCodegen for C++ code generation only)');
  }
  
  // Require input files or tsconfig.json with include patterns
  if (!options.help && !options.version) {
    const hasFiles = options.files.length > 0;
    const hasConfig = options.configPath !== undefined;
    const hasInclude = options.include && options.include.length > 0;
    
    if (!hasFiles && !hasConfig && !hasInclude) {
      errors.push('No input files specified and no tsconfig.json found');
    }
  }
  
  return errors;
}

/**
 * Get default values for unspecified options
 */
export function applyDefaults(options: CliOptions): CliOptions {
  const target = options.gsTarget || 'js';
  
  return {
    ...options,
    gsTarget: target,
    gsMemory: target === 'cpp' ? (options.gsMemory || 'gc') : options.gsMemory,
    gsOptimize: options.gsOptimize || (options.sourceMap ? '0' : '3'),
    outDir: options.outDir || 'dist',
  };
}
