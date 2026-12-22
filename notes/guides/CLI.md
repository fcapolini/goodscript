# GoodScript CLI (`gsc`)

The `gsc` command is a drop-in replacement for TypeScript's `tsc` compiler, with added support for GoodScript-specific features like native C++ compilation.

## Installation

```bash
# Install globally
npm install -g goodscript

# Or use via pnpm
pnpm add -g goodscript
```

## Quick Start

```bash
# Transpile to JavaScript (default, tsc-compatible)
gsc src/main-gs.ts

# Generate C++ code only
gsc --gsTarget cpp --gsCodegen src/main-gs.ts

# Compile to native binary (the default for the C++ target)
gsc --gsTarget cpp -o myapp src/main-gs.ts

# Compile and run
gsc run src/main-gs.ts

# Use tsconfig.json
gsc --project tsconfig.json
```

## Commands

```
gsc [options] [files...]
gsc run [options] [files...] [-- program args...]
```

`gsc` compiles. `gsc run` compiles and then runs the result.

### `gsc run`

```bash
# Compile to JavaScript (the default target) and run it with node
gsc run src/main-gs.ts

# Compile to a native binary and run it
gsc run --gsTarget cpp src/main-gs.ts

# Pass arguments to the program after --
gsc run --gsTarget cpp src/main-gs.ts -- --name world
```

- `run` must be the first argument. It takes the same options as a normal compile.
- With `--gsTarget cpp` it runs the binary that was built. With `--gsTarget js` it runs the emitted `.js` file for the first input file (or the only file emitted).
- `gsc run` exits with the program's own exit code. If compilation fails it exits 1 and the program is not run.
- The compiler's progress messages go to **stderr**, so the program's stdout is its own and can be piped.
- It cannot be combined with `--watch`, `--noEmit`, `--gsCodegen`, `--gsValidateOnly` or `--gsTriple`, and it only supports `--gsTarget cpp` and `js`.
- Note that a `goodscript.outFile` in `tsconfig.json` is only valid for the C++ target, so pass `--gsTarget cpp` (or remove `outFile`) when running a project that sets it.

## Command-Line Options

### TypeScript-Compatible Options

These work exactly like `tsc`:

| Option | Alias | Description |
|--------|-------|-------------|
| `--help` | `-h` | Show help message |
| `--version` | `-v` | Show version |
| `--project FILE` | `-p` | Path to tsconfig.json |
| `--watch` | `-w` | Watch mode (not implemented yet) |
| `--outDir DIR` | | Output directory |
| `--outFile FILE` | | Single output file |
| `--noEmit` | | Type-check only: report errors, write no files |
| `--sourceMap` | | Generate source maps |

### GoodScript-Specific Options (`--gs*`)

All GoodScript options use the `--gs` prefix (camelCase). With `--gsTarget cpp` a native binary is built unless you pass `--gsCodegen`:

| Option | Values | Default | Description |
|--------|--------|---------|-------------|
| `--gsTarget` | cpp, js, ts, haxe | js | Compilation target |
| `--gsMemory` | gc, ownership | gc | Memory mode (C++ only) |
| `--gsCodegen` | - | false | Generate C++ only, don't build a binary (C++ only) |
| `--gsOptimize` | 0-3, s, z | 3 | Optimization level |
| `--gsTriple` | string | host | Target triple (e.g., x86_64-linux-gnu) |
| `--gsDebug` | - | false | Debug symbols |
| `--gsShowIR` | - | false | Print IR |
| `--gsValidateOnly` | - | false | Validate only |
| `--gsSkipValidation` | - | false | Skip validation |
| `-o FILE` | - | - | Binary output path (C++ only; relative paths are inside `--outDir`) |

## Common Workflows

### Development

```bash
# Fast iteration with debug symbols
gsc --sourceMap --gsTarget cpp --gsDebug src/main-gs.ts

# Type-check only (nothing is written)
gsc --noEmit src/main-gs.ts

# Compile and run in one step
gsc run src/main-gs.ts

# Validate GoodScript restrictions
gsc --gsValidateOnly src/main-gs.ts
```

### Production

```bash
# Optimized native binary (GC mode)
gsc --gsTarget cpp --gsOptimize 3 -o myapp src/main-gs.ts

# Optimized binary with ownership mode (zero-cost abstractions)
gsc --gsTarget cpp --gsMemory ownership --gsOptimize 3 -o myapp src/main-gs.ts
```

### Cross-Compilation

Zig enables zero-configuration cross-compilation to any supported platform:

```bash
# Linux x86_64 (from macOS/Windows)
gsc --gsTarget cpp --gsTriple x86_64-linux-gnu -o myapp-linux src/main-gs.ts

# macOS ARM64 (Apple Silicon) (from Linux/Windows)
gsc --gsTarget cpp --gsTriple aarch64-apple-darwin -o myapp-macos src/main-gs.ts

# macOS x86_64 (Intel) (from Linux/Windows)
gsc --gsTarget cpp --gsTriple x86_64-apple-darwin -o myapp-macos-intel src/main-gs.ts

# Windows x86_64 (from macOS/Linux)
gsc --gsTarget cpp --gsTriple x86_64-windows-gnu -o myapp.exe src/main-gs.ts

# Linux ARM64 (from any platform)
gsc --gsTarget cpp --gsTriple aarch64-linux-gnu -o myapp-arm64 src/main-gs.ts

# WebAssembly
gsc --gsTarget cpp --gsTriple wasm32-wasi -o app.wasm src/main-gs.ts
```

**Common Target Triples**:
- `x86_64-linux-gnu` - Linux x86_64
- `aarch64-linux-gnu` - Linux ARM64
- `x86_64-apple-darwin` - macOS Intel
- `aarch64-apple-darwin` - macOS Apple Silicon
- `x86_64-windows-gnu` - Windows x86_64
- `wasm32-wasi` - WebAssembly

**No toolchain setup required!** Zig includes cross-compilation support for all targets out of the box.

## Configuration File (`tsconfig.json`)

GoodScript reads standard `tsconfig.json` with an optional `goodscript` section:

```json
{
  "compilerOptions": {
    "outDir": "./dist",
    "sourceMap": true,
    "strict": true
  },
  "include": ["src/**/*-gs.ts"],
  "goodscript": {
    "target": "cpp",
    "memory": "gc",
    "codegen": false,
    "optimize": 3,
    "outFile": "./bin/myapp"
  }
}
```

Under `goodscript`, `target`, `memory`, `codegen`, `optimize`, `triple` and `outFile` map to `--gsTarget`, `--gsMemory`, `--gsCodegen`, `--gsOptimize`, `--gsTriple` and `-o`. CLI flags override `tsconfig.json` settings:

```bash
# Override memory mode from config
gsc --gsMemory ownership --project tsconfig.json
```

## Memory Management Modes

### GC Mode (Default)

```bash
gsc --gsTarget cpp --gsMemory gc src/main-gs.ts
```

- Uses garbage collection (Boehm GC)
- Allows cyclic references
- TypeScript/JavaScript-like behavior
- Easier migration path

### Ownership Mode

```bash
gsc --gsTarget cpp --gsMemory ownership src/main-gs.ts
```

- Smart pointers (`std::shared_ptr`, `std::weak_ptr`)
- Enforces DAG (no cycles in `share<T>`)
- Deterministic destruction

## Optimization Levels

| Level | Description | Use Case |
|-------|-------------|----------|
| `0` | No optimization | Development, debugging |
| `1` | Basic optimization | - |
| `2` | Moderate optimization | - |
| `3` | Full optimization | Production (default) |
| `s` | Size optimization | Embedded systems |
| `z` | Aggressive size | Minimal binaries |

**Auto-selection**: Debug mode (`--sourceMap`) defaults to `-O0`, production defaults to `-O3`.

## Examples

### Simple Compilation

```bash
# Input: src/main-gs.ts
export function main(): void {
  console.log("Hello, GoodScript!");
}

# Compile (the binary is written to dist/hello)
gsc --gsTarget cpp -o hello src/main-gs.ts

# Run
./dist/hello

# Or do both at once
gsc run --gsTarget cpp -o hello src/main-gs.ts
```

### Multi-File Project

```bash
# Directory structure:
# src/
#   main-gs.ts
#   math-gs.ts
#   utils-gs.ts

# Compile all files
gsc --gsTarget cpp -o myapp src/main-gs.ts src/math-gs.ts src/utils-gs.ts

# Or let your shell expand a glob
gsc --gsTarget cpp -o myapp src/*-gs.ts
```

### Debug Build

```bash
# With source maps and debug symbols
gsc --sourceMap --gsTarget cpp -o myapp-debug src/main-gs.ts

# Stack traces show original TypeScript line numbers!
```

## Troubleshooting

### Error: "No input files specified"

The full message is "No input files specified and no tsconfig.json found". Provide at least one `.ts` or `-gs.ts` file, or run from a directory with a `tsconfig.json`:

```bash
gsc src/main-gs.ts
```

### Error: "-o requires --gsTarget cpp"

Binary output only applies to the C++ target (this includes `goodscript.outFile` in `tsconfig.json`):

```bash
gsc --gsTarget cpp -o myapp src/main-gs.ts
```

`--gsCodegen`, `--gsMemory` and `--gsTriple` likewise only apply to the C++ target.

### Error: "Failed to spawn zig: spawn zig ENOENT"

Building a binary needs `zig` on your `PATH` (and in the environment of whatever launches `gsc`, such as an IDE task or CI job).

Install Zig for binary compilation and cross-compilation:

```bash
# macOS
brew install zig

# Linux
# Download from https://ziglang.org/download/
# Or use package manager (version may be outdated):
sudo apt install zig  # Ubuntu/Debian
sudo dnf install zig  # Fedora

# Windows
# Download from https://ziglang.org/download/
# Or use winget:
winget install -e --id Zig.Zig
```

**Note**: Zig includes cross-compilation for all platforms out of the box - no additional toolchains needed!

## Advanced Usage

### Show IR (Intermediate Representation)

```bash
gsc --gsShowIR src/main-gs.ts
```

Useful for debugging compiler issues.

### Skip Validation (Dangerous!)

```bash
gsc --gsSkipValidation src/main-gs.ts
```

Bypasses GoodScript restriction checks. Only use if you know what you're doing.

### Custom Build Directory

```bash
gsc --gsTarget cpp --outDir build -o myapp src/main-gs.ts
```

Generated C++ files go to `build/build/`, and the binary is at `build/myapp`.

## Next Steps

- [Language Guide](../docs/LANGUAGE.md) - Learn GoodScript syntax
- [Restrictions](../docs/RESTRICTIONS.md) - Understand GoodScript rules
- [Architecture](../docs/ARCHITECTURE.md) - Compiler internals

---

**Last Updated**: December 22, 2026
