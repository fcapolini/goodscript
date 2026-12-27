# GoodScript: Clean TypeScript with Go-Like Deployment

Get everything you love about Go (single binaries, cross-compilation, fast performance) while writing TypeScript. **No new syntax to learn** - just avoid JavaScript's "bad parts" and compile to native.

> This repository is the **rewrite** of the GoodScript compiler. The first part of this document is about the language and why it exists; [The Rewrite](#the-rewrite) describes this implementation: its architecture, status and roadmap.

---

## 1. What is GoodScript?

**Considering Go?** GoodScript gives you the same benefits - single binaries, cross-compilation, great performance - but you **keep writing TypeScript**.

### Why Learn Go?

TypeScript developers typically consider Go for:
- ✅ Single binary deployment
- ✅ Cross-platform native compilation  
- ✅ Fast startup and performance
- ✅ Better than Node.js for CLIs and servers

**But then you have to:**
- ❌ Learn new syntax (structs, interfaces, defer, goroutines)
- ❌ Learn new standard library (different from Node.js)
- ❌ Learn new tooling (go mod, go test, go fmt)
- ❌ Adapt to different patterns (no classes, composition over inheritance)

### GoodScript Alternative

**Get Go's benefits, keep TypeScript:**

✅ **Single binary deployment** - Just like `go build`  
✅ **Cross-compilation** - Just like Go's `GOOS=linux GOARCH=amd64`  
✅ **Small binaries** - 2-10MB (comparable to Go)  
✅ **Fast startup & performance** - Compiled, not JIT  
✅ **TypeScript syntax** - Classes, interfaces, async/await you already know  
✅ **Familiar patterns** - Object-oriented + functional, your choice
✅ **Reuse JS knowledge** - Mostly Web APIs with a few Node.js additions

**An honest caveat:** native binaries don't run on Node.js, so you still have to learn new APIs (compared to Node.js) for things like the filesystem, HTTP and crypto. But they are written in a familiar language and follow familiar patterns (Web-style APIs, `async`/`await`, classes), so the learning curve is far gentler than moving to a new language.

### Two Compilation Modes

1. **GC Mode** (recommended - like Go's GC)
   - Write TypeScript, no annotations needed
   - Automatic garbage collection
   - Perfect for CLIs, APIs, data processing

2. **Ownership Mode** (advanced - like Rust, but simpler)
   - Optional: Add ownership types for zero-GC
   - Fully deterministic memory handling (no random GC latencies)
   - For embedded/real-time systems

> GoodScript's name is inspired by Douglas Crockford's "JavaScript: The Good Parts" - write better code by avoiding the dangerous features.

### 1.1. "The Good Parts" - All You Need for GC Mode

To use GoodScript in **GC mode**, you just need to avoid JavaScript's problematic features. These restrictions make your code more maintainable and enable native compilation:

**Prohibited features** (rejected by the validator, error codes in parentheses):
* No `var` keyword (only `const` and `let`) (GS105)
* No loose equality operators (`==`, `!=`) — only strict equality (`===`, `!==`) (GS106, GS107)
* No truthy/falsy conversions — conditions must be booleans (GS110)
* No `any` type — all types must be explicit (GS109)
* No dynamic features: `eval`, `with`, `delete`, `arguments`, `new Function()` (GS101, GS102, GS103, GS111)
* No `for-in` loops (use `for-of` or explicit iteration) (GS104)
* No prototype manipulation (GS126)
* No `void` operator (GS115)
* No comma operator (GS112)
* No `this` in standalone functions (only in class methods) (GS108)
* No `switch` fallthrough — end each non-empty case with `break`, `return` or `throw` (GS113)
* No `new Number(...)`, `new String(...)`, `new Boolean(...)` (GS116)
* Import paths must be string literals — no dynamic `import(expr)` (GS127)

**Not compiled yet** (the compiler stops with `cannot compile …: not supported yet`, but the validator allows them):
* `yield*` inside an expression (as a statement, `yield* items;`, it works), and `next()` of an async generator
* destructuring with a computed property of an object that is not a map (a map, and a name that is known such as a `const`, do compile), and a tuple whose rest element is not the last
* `t[k]` in a generic function (`T` and `K extends keyof T`): a field is read by a name only where the object's fields are known
* a `[Symbol.iterator]` that is not a generator
* a generic function declared inside another that is used as a value, or that calls another one which calls it back (at the top of the module they may call each other), and a generic arrow other than one a `const` names
* `yield`, `await` and `return` in a `finally` block of an async generator (they work in any other function)
* in ownership mode, two functions inside another that call each other and may outlive it (they are returned, stored, or `async`), or `const h = new H(() => h.id)`: each would keep the other for ever. GC mode compiles them
* a class declared inside a function or a block that uses the variables of that function or block (its name may be that of another class)
* a method of an object literal that uses `this`, where the object has a declared type or the method needs a local of the enclosing function (write a class)

**Strings are UTF-16**, as in JavaScript: `'é'.length` is 1, `'😀'.length` is 2, and every index and position (`indexOf`, `slice`, `charCodeAt`, regular expression matches) counts 16-bit code units. Text is converted to UTF-8 only at the edges: the console, files, HTTP and JSON text. Case conversion covers ASCII, Latin-1, Latin Extended-A, Greek and Cyrillic, one letter for one letter (`'ß'.toUpperCase()` stays `ß`, where JavaScript gives `SS`). Numbers are written as JavaScript writes them (`0.1 + 0.2` prints `0.30000000000000004`).

**Regular expressions** compile to the vendored PCRE2 (linked only into programs that use them): literals, `new RegExp`, `test`, `exec`, `lastIndex`, the flags `g i m s u y`, named groups, lookbehind, and `match`, `matchAll`, `replace`, `replaceAll` (with a string or a function), `search` and `split`. Positions are UTF-16 code units, as in JavaScript; a group that did not take part in a match reads as `""` instead of `undefined`; `index`, `input` and `groups` of a match work (`groups` is a map of the named groups, and `m.groups === undefined` tells whether the pattern names any).

Plain objects are shared as in JavaScript: a change to one is seen under all its names. Those whose fields nothing in the program changes, and that nothing compares, are compiled as plain values, which cost no allocation. A plain object given where a type with fewer properties is wanted is copied, so the compiler refuses that if objects of that type are changed.

**Important differences from JavaScript:**

* **Arrays are not sparse** — GoodScript arrays use contiguous memory (`std::vector<T>` in C++). Writing to `arr[1000]` allocates memory for all elements 0-1000, not just index 1000. Avoid large index gaps to prevent excessive memory usage, or use Map instead.

  ```ts
  // ⚠️ Inefficient in GoodScript - allocates 1,000,001 elements
  const arr: number[] = [];
  arr[1000000] = 42;  // Resizes to 1,000,001 elements
  
  // ✅ Better - use Map for sparse data
  const map = new Map<number, number>();
  map.set(1000000, 42);  // Only stores one key-value pair
  ```

**Temporary implementation restrictions (will be added in future releases):**

* **No getters/setters** — Property accessors (`get`/`set`) are not yet compiled. Use explicit getter/setter methods instead.
Destructuring (`const [a, b] = xs`, `const { x, y: why } = p`, nested patterns, `[a, b] = [b, a]`, loop variables such as `for (const [k, v] of map)`, and parameters) and spread (`[...a, 1]`, `f(...xs)` for a rest parameter, `xs.push(...ys)`, `Math.max(...xs)`, `{ ...p, y: 5 }`) are supported, with these limits: no default values or object rest elements in a pattern, no tuples, only arrays can be spread, and an object can be spread only from a variable or field.

Rest parameters in your own functions, methods and constructors (`function f(...args: number[])`) are supported, and the arguments arrive as one array. A function that lists its parameters can be given where one of a rest parameter is wanted (`const f: (...n: number[]) => number = (a, b) => a + b`). Library calls with several arguments, such as `Math.max(a, b, c)` and `arr.push(a, b)`, work too.

Template literals with embedded expressions and optional chaining (`a?.b`, `a?.f()`, `a?.f()?.g()`) are supported.

**Why these restrictions?**
* Enable complete static type inference
* Guarantee predictable runtime behavior
* Allow safe transpilation to C++ with deterministic semantics
* Eliminate entire classes of bugs common in JavaScript

These restrictions make GoodScript code more maintainable and ensure that TypeScript development behavior matches native compilation behavior exactly.

**That's it!** Follow these rules and you can compile TypeScript to native code with automatic GC. No ownership annotations needed.

### 1.2. Optional: Ownership Mode for Zero-GC Performance

> **Advanced Feature:** Most applications don't need this. Use GC mode unless you need deterministic memory management for systems programming.

For **maximum performance** and **zero runtime overhead**, GoodScript supports ownership annotations:

* `own<T>` — exclusive ownership (→ `gs::shared_ptr<T>`; the compiler, not the C++ type, guarantees a single owner)
* `share<T>` — reference-counted shared ownership (→ `gs::shared_ptr<T>`)
* `use<T>` — non-owning references (→ `gs::weak_ptr<T>`, which fails with a clear error if read after its target is gone)

The compiler enforces DAG (Directed Acyclic Graph) rules to prevent memory cycles, eliminating GC entirely. Complex data structures use the Arena/Pool pattern.

A `use<T>` does not keep its target alive, so the compiler requires you to read it conditionally: with `x?.field`, or inside an `if (x) { ... }` that tests it, which holds the target for the block.

**When to use ownership mode:**
- Embedded systems / IoT devices
- Real-time applications (no GC pauses)
- High-performance libraries
- Memory-constrained environments

See [compiler/docs/DAG-ANALYSIS.md](compiler/docs/DAG-ANALYSIS.md) for the ownership rules.

**Getting the types while you develop in Node:** `own<T>`, `share<T>`, `use<T>` and `integer` are plain aliases of `T`, so code that uses them runs unchanged on Node. They only have to be visible to the editor and `tsc`. Install the package as a dev dependency:

```bash
npm install --save-dev goodscript
```

Then pick one of two ways:

* **Globals (no imports in the source).** Add the globals file to `tsconfig.json` and use the types anywhere:

  ```json
  { "include": ["src/**/*", "node_modules/goodscript/types/globals.d.ts"] }
  ```

* **Explicit imports.** In each file: `import type { own, share, use, integer } from 'goodscript';`. The import is erased from the emitted JavaScript.

`gsc` itself adds the ownership types to every program it compiles natively, so neither step is needed to build a native binary; they are for your editor, `tsc` and Node.

---

## 2. Two Ways to Run

### 2.1. The `-gs.ts` Suffix

The `-gs.ts` file extension is **optional** and serves as a **hint for editors**: files with it are meant to be validated as GoodScript. Both `-gs.ts` and plain `.ts` files can compile to native; the extension does not control compilation behavior.

### 2.2. TypeScript Runtime Mode

* `-gs.ts` files are valid TypeScript.
* Run directly in Node.js, Deno, or Bun.
* Use standard TS tooling: type checking, linters, editors.
* Rapid development and testing without transpiling to native code.

Example:

```ts
async function example(sharedNode: share<Node>) {
    let weakNode: use<Node> = sharedNode;
    console.log(weakNode?.value); // Safe access in TS
}
```

### 2.3. Native Mode

GoodScript compiles to **C++20** and builds a native binary with the Zig toolchain. There are two memory strategies:

* **GC mode** (`--gsMemory gc`, the default) compiles code without ownership annotations and uses automatic garbage collection.
* **Ownership mode** (`--gsMemory ownership`) uses the ownership types above, mapped to smart pointers, with deterministic destruction and DAG-enforced ownership.

```bash
# GC mode (no ownership annotations required)
gsc --gsTarget cpp --gsMemory gc -o myapp src/main-gs.ts

# Ownership mode (requires ownership annotations where they are not inferred)
gsc --gsTarget cpp --gsMemory ownership -o myapp src/main-gs.ts
```

Async/await maps to C++20 coroutines, and the runtime library gives TypeScript-compatible `String`, `Array`, `Map`, `Set`, `RegExp`, `JSON` and `console`.

---

## 3. Go vs GoodScript: Side-by-Side

### Why TypeScript Devs Consider Go

You're productive in TypeScript but you see Go's advantages:
- Single binaries for easy deployment
- Fast compilation and execution  
- Great for CLIs, microservices, system tools
- Growing ecosystem and community

**The catch:** You need to learn Go.

### Learning Curve Comparison

**Go (new language + new ecosystem):**
```go
// Go - Everything is new
package main

import (
    "fmt"
    "os"
    "path/filepath"
)

type FileCounter struct {
    count int
}

func (fc *FileCounter) countFiles(dir string) error {
    return filepath.Walk(dir, func(path string, info os.FileInfo, err error) error {
        if err != nil {
            return err
        }
        if !info.IsDir() {
            fc.count++
        }
        return nil
    })
}

func main() {
    fc := &FileCounter{}
    fc.countFiles(".")
    fmt.Printf("Files: %d\n", fc.count)
}
```

**GoodScript (TypeScript you know):**
```typescript
// GoodScript - TypeScript you already know
import * as fs from 'fs';
import * as path from 'path';

class FileCounter {
    count: number = 0;
    
    countFiles(dir: string): void {
        const items = fs.readdirSync(dir);
        for (const item of items) {
            const fullPath = path.join(dir, item);
            if (fs.statSync(fullPath).isFile()) {
                this.count++;
            } else {
                this.countFiles(fullPath);
            }
        }
    }
}

const fc = new FileCounter();
fc.countFiles('.');
console.log(`Files: ${fc.count}`);
```


### Build & Deploy Comparison

**Both give you the same deployment story:**

```bash
# Go
GOOS=linux GOARCH=amd64 go build -o myapp

# GoodScript
gsc --gsTarget cpp --gsTriple x86_64-linux-gnu -o myapp src/main-gs.ts

# Both produce single binaries you can deploy anywhere
scp myapp user@server:/usr/local/bin/
```

### What's Different?

| Feature | Go | GoodScript |
|---------|----|-----------|
| **Single binaries** | ✅ Yes | ✅ Yes |
| **Cross-compilation** | ✅ Yes | ✅ Yes |
| **Fast compilation** | ✅ Yes | ✅ Yes |
| **Fast execution** | ✅ Yes | ✅ Yes (native code, not JIT) |
| **Memory management** | ✅ GC | ✅ GC (or optional ownership) |
| **Syntax** | ❌ Learn Go | ✅ TypeScript you know |
| **Standard library** | ❌ Learn new APIs | ❌ Learn new APIs (but familiar patterns) |
| **Ecosystem maturity** | ✅ Mature | 🚧 Growing |
| **Async model** | Goroutines | async/await (familiar) |
| **OOP support** | Composition only | ✅ Classes + composition |

**Bottom line:** Same deployment benefits, but you keep your TypeScript skills.

---

## 4. Tooling

### The compiler (`gsc`) and the Zig toolchain

GoodScript uses the **Zig C++ compiler** for native compilation, providing:

* **Cross-compilation** - Build for another machine with `--gsTriple`
* **No complex toolchain setup** - Just Zig (a self-contained binary)
* **Targets** - Linux (x86-64 and arm64, glibc or musl), macOS and Windows

| `--gsTriple` | GC mode | Ownership mode |
|---|---|---|
| `x86_64-linux-gnu`, `aarch64-linux-gnu`, `x86_64-linux-musl`, `aarch64-linux-musl` | ✅ | ✅ |
| `x86_64-macos`, `aarch64-macos` | on a Mac only | ✅ |
| `x86_64-windows-gnu` | ❌ | ✅ |

The MSVC ABI and WebAssembly are not supported. A cross-compiled program has HTTPS only if an OpenSSL
built for the target is found; otherwise `gsc` says so, and an `https` request fails.

**Prerequisites:**
```bash
# Zig compiler (required - the only external dependency)
# macOS
brew install zig

# Linux
# Download from https://ziglang.org/download/
# Or use your package manager (apt, dnf, pacman, etc.)

# Windows
# Download from https://ziglang.org/download/
# Or use: winget install -e --id zig.zig
```

> **Note:** All other dependencies (cppcoro, the Boehm garbage collector, PCRE2, cpp-httplib) are bundled with GoodScript and compile automatically. You only need to install Zig, and OpenSSL if programs are to make `https` requests.

**CLI Examples:**

```bash
# Compile to JavaScript (the default target)
gsc src/main-gs.ts

# Generate C++ source only
gsc --gsTarget cpp --gsCodegen src/main-gs.ts

# Compile to a native binary
gsc --gsTarget cpp -o myapp src/main-gs.ts

# Compile and run
gsc run --gsTarget cpp src/main-gs.ts

# Cross-compile: a static Linux binary
gsc --gsTarget cpp --gsTriple x86_64-linux-musl -o app src/main-gs.ts
```

### Editor support

The VS Code extension in [vscode-extension/](vscode-extension/) shows what `gsc` reports on a `-gs.ts` file each time it is opened or saved. It is not on the Marketplace: its [development notes](vscode-extension/DEVELOPMENT.md) say how to build and install it.

---

## 5. Why Choose GoodScript Over Go?

### Keep Your TypeScript Skills
1. **No new syntax to learn** - Classes, interfaces, generics you know
2. **No new async model** - async/await, not goroutines and channels  
3. **No paradigm shift** - OOP works, not just composition
4. **TypeScript tooling** - ESLint, Prettier, your existing setup
5. **Easier onboarding** - Your team already knows TypeScript
6. **Code reuse** - Share types and logic with frontend/Node.js code

### Same Deployment Benefits as Go
1. **Single binaries** - Just like `go build`
2. **Cross-compilation** - Just like Go's GOOS/GOARCH
3. **Small executables** - 2-10MB (comparable to Go)
4. **Fast startup** - Compiled, not JIT
5. **Great performance** - Native code, competitive with Go

### When to Choose Go Instead
- ✅ You need Go's mature ecosystem (databases, AWS SDKs, etc.)
- ✅ You want goroutines' concurrency model
- ✅ You're building in an existing Go codebase
- ✅ You have time to learn a new language

### When to Choose GoodScript
- ✅ You're a TypeScript developer (most web/Node.js devs)
- ✅ You want deployment benefits without learning Go
- ✅ You want to share code/types with frontend
- ✅ Your team knows TS but not Go
- ✅ You prefer classes and familiar OOP patterns

---

## 6. Example: GoodScript in Action

### GC Mode (No Annotations Needed)

```ts
// cli-tool-gs.ts - A simple file counter
import * as fs from 'fs';
import * as path from 'path';

function countFiles(dir: string): number {
    let count = 0;
    const items = fs.readdirSync(dir);
    
    for (const item of items) {
        const fullPath = path.join(dir, item);
        const stat = fs.statSync(fullPath);
        
        if (stat.isDirectory()) {
            count += countFiles(fullPath);
        } else {
            count++;
        }
    }
    
    return count;
}

const directory = process.argv[2] ?? '.';
console.log(`Total files: ${countFiles(directory)}`);
```

```bash
# Develop and run it directly
gsc run cli-tool-gs.ts /path/to/project

# Compile to a standalone native binary
gsc --gsTarget cpp -o dist/filecount cli-tool-gs.ts

# Distribute single file - runs anywhere, no Node.js needed!
./dist/filecount /path/to/project

# Cross-compile for Linux from your Mac
gsc --gsTarget cpp --gsTriple x86_64-linux-gnu -o dist/filecount-linux cli-tool-gs.ts
```

### Ownership Mode (Advanced)

```ts
// tree-gs.ts - zero-GC tree structure
class Tree {
    nodes: own<TreeNode>[];  // Tree owns all nodes
}

class TreeNode {
    value: number;
    children: use<TreeNode>[];  // Non-owning references
}
```

The `own`, `share` and `use` types come from the `goodscript` package (`npm install goodscript`).

* GC mode: Runs in Node.js, compiles to fast native code
* Ownership mode: Compiles to zero-GC C++20 with smart pointers

---

## 7. Conclusion

GoodScript allows developers to **write memory-safe systems code using familiar TypeScript syntax**, with a smooth transition from fast TS development to robust native deployment. The compiler's validation keeps your code inside "the good parts", while the **dual-mode workflow** enables both rapid iteration in a TypeScript runtime and high-performance native applications.

---

## The Rewrite

Clean TypeScript, compiled to native code.

### 🎉 Status: Core Pipeline Complete (2099 Compiler Tests Passing)

This is a **clean rewrite** of GoodScript with a proper IR-based compiler architecture.

**Phases 1-5 Complete** ✅:
- ✅ Language validation (17 "good parts" rules, GS101–GS127)  
- ✅ SSA-based IR with ownership semantics
- ✅ Ownership cycle detection (DAG enforcement)
- ✅ Ownership derivation rules (GS304, GS305)
- ✅ Checked borrows: a `use<T>` is read only through `?.` or an `if` that holds its target (GS307)
- ✅ Type signatures (structural typing)
- ✅ IR optimizer (constant folding, DCE, multi-pass)
- ✅ C++ code generator (GC and ownership modes)
- ✅ Zig compiler integration (native binaries)
- ✅ Source maps (#line directives for debugging)

**Test Suite:**
- 2099 compiler tests passing, 19 skipped (validator, lowering, ownership, borrow locks, closures, collections, optimizer, codegen, async, filesystem, HTTP/TLS, etc.)
- 184 standard library tests (@goodscript/core, @goodscript/json, @goodscript/io, @goodscript/http)

**Available on npm:**
```bash
npm install goodscript              # Main compiler with TypeScript type definitions
npm install @goodscript/core        # Core utilities (Array, String, Map methods)
npm install @goodscript/json        # JSON parsing and serialization
npm install @goodscript/io          # File system I/O (sync and async)
npm install @goodscript/http        # HTTP/HTTPS client with TLS support
```

See the original [GoodScript repository](https://github.com/fcapolini/goodscript0) for the v0.11 implementation.

### Why the Rewrite?

The v0.11 compiler (built in 3 weeks) proved the concept but had architectural limitations:

1. **No IR layer** - Direct TS AST → C++ AST made optimizations difficult
2. **Type tracking scattered** - Multiple systems tracking the same information
3. **GC mode was a hack** - String replacements on generated C++ code
4. **Hard to extend** - Adding features required touching many files

### v0.12 Architecture

```
TypeScript → [Frontend] → IR → [Optimizer] → [Backend] → Native/JS
```

**Key improvements:**

- ✅ Proper SSA-based IR with explicit types and ownership
- ✅ Single source of truth for type information
- ✅ Clean separation: frontend, IR, optimizer, backend
- ✅ Multiple backends (C++, TypeScript, future: WASM, LLVM)
- ✅ IR-level optimizations (constant folding, DCE, etc.)

### Project Structure

```
goodscript/
├── vscode-extension/  # VS Code extension: shows gsc's diagnostics
├── compiler/     # Main compiler (TS → IR → C++/TS), TypeScript type definitions,
│                 # and the C++ runtime (runtime/cpp: gc/, ownership/, shared/)
├── stdlib/       # Standard library packages (published to npm as @goodscript/*)
│   ├── core/     # Core utilities (89 tests) - @goodscript/core
│   ├── json/     # JSON support (30 tests) - @goodscript/json
│   ├── io/       # File I/O (48 tests) - @goodscript/io
│   └── http/     # HTTP client (17 tests) - @goodscript/http
└── examples/     # Example programs demonstrating GoodScript features
```

### Development

```bash
# Install dependencies
pnpm install

# Build all packages
pnpm build

# Run tests
pnpm test

# Watch mode
pnpm dev
```

### Roadmap

**Phase 1-2: Frontend & Analysis** ✅ (149 tests)
- [x] Project structure and IR design
- [x] Frontend: TS parsing and validation (45 tests)
- [x] IR lowering (AST → SSA) (13 tests)
- [x] Ownership analyzer (cycle detection) (16 tests)
- [x] Ownership derivation rules (53 tests)
- [x] Type signatures (structural typing) (11 tests)

**Phase 3-4: Optimization** ✅ (15 tests)
- [x] Constant folding and propagation
- [x] Dead code elimination
- [x] Multi-pass optimization
- [x] SSA transformations

**Phase 5: Code Generation** ✅ (17 tests)
- [x] C++ backend - GC mode (header + source files)
- [x] C++ backend - Ownership mode (smart pointers)
- [x] Module namespaces and imports
- [x] Source maps (#line directives)

**Phase 6: Binary Compilation** ✅ (15 tests)
- [x] Zig compiler integration
- [x] Native binary generation
- [x] Cross-compilation support
- [x] Vendored dependencies (Boehm GC, PCRE2)
- [x] Build caching
- [x] tsconfig.json integration

**Phase 7: Runtime & Standard Library** ✅
- [x] CLI tool (`gsc`: compile, build native binaries, `gsc run`)
- [x] Runtime library (`compiler/runtime/cpp`): one shared implementation of strings, arrays, maps, sets, JSON, regular expressions and the builtins, with each memory mode supplying only its storage
- [x] Async/await (C++20 coroutines on an event loop of the runtime's own); `await` and `yield` inside larger expressions, such as `(await f())?.x`, `a ?? await g()` and in a template string; object lifetimes across `await` are tested under AddressSanitizer
- [x] Shared arrays, maps and sets (reference semantics in both memory modes; `new Array(n)` has `n` elements, holding their type's default value rather than being empty)
- [x] UTF-16 strings as in JavaScript, with JavaScript number formatting
- [x] Closures (capture by reference, escaping closures, self-recursion, cycle detection GS303)
- [x] Function hoisting optimization
- [x] Checked borrows (GS307): a tested `use<T>` is held for the `if` branch or the rest of the block after an early exit, so a call that destroys its owner cannot make a later read fail; the hold ends at an `await`, in a closure, or where the reference is assigned
- [x] `?.` on numbers, strings, booleans, method calls and chains of calls (`x?.f`, `x?.m()`, `a?.f()?.g()`), and `??`
- [x] Standard library: `@goodscript/core`, `@goodscript/json`, `@goodscript/io` (sync and async), `@goodscript/http` (HTTP/HTTPS; native HTTPS needs OpenSSL)
- [x] `import type { own, share, use } from 'goodscript'` resolves when emitting JavaScript, and the ownership types are also available globally through `types/globals.d.ts`
- [x] Published to npm (`publish.sh` releases every package)

**Phase 8: Language Coverage & Tooling** 🚧
- [x] Rest parameters (functions, methods, constructors, `super(...)`), and several arguments in `push`, `unshift`, `concat`, `splice`, `Math.max`/`min`, `String.concat` and `fromCharCode`
- [x] Default values for parameters (`function f(n = 5)`, in functions, methods, constructors and arrows), `typeof` as a value (also of a union and in `switch (typeof v)`), type predicates (`v is string`), and the truth of a union (`if (v)`, `!v`)
- [x] Generic functions, compiled as C++ templates and called with the types TypeScript inferred, also those declared inside a function, a method or a block
- [x] Generic functions and static methods as values, where it is said what they are given: `xs.map(id)`, `const f: (n: number) => number = id`, `id<number>`
- [x] Plain objects that hold a `T` (`{ x: T }`, `Page<T>`, `type Result<T> = { value: T } | { error: string }`), made, given and returned by generic functions and classes
- [x] Object literals of different fields where one of them is taken: `c ? { a: 1 } : { a: 2, b: 'x' }`, `[{ a: 1 }, { a: 2, b: 'x' }]` and functions that return either, with or without a declared type
- [x] Object spreads of what may not be there (`{ size: 10, ...options }`, `...(c && { a: 1 })`), in the order they are written
- [x] Destructuring (declarations, assignments, loop variables, parameters) and spread (arrays, rest-parameter calls, `push`, `Math.max`/`min`, object literals)
- [x] Union types: `T | null` / `T | undefined` with `?.` and `??`
- [x] Unions of several types (`string | number`, `Circle | Square`, `A | B | null`), held as `gs::Union` (a `std::variant`) and narrowed by `typeof`, `instanceof`, `"k" in v`, a literal `kind` (also in a `switch`) and `v === 'a'`; a field or method every member has works on the union itself; literal types (`'circle'`, `42`) are the string and number they stand for
- [x] A union of subclasses asked with `instanceof` of their base class, and a union narrowed to some of its members (`typeof v !== 'boolean'`)
- [x] `Error`, `TypeError`, `RangeError` and `SyntaxError` as types, in unions (`Error | string`), fields (`Error | null`) and `instanceof`; errors of your own classes where an `Error` is wanted, which stay of their class
- [x] `Date`, shared like any object: `new Date(ms)`, `new Date(y, m, d, ...)`, `new Date('2024-02-29T12:30:00Z')`, the getters and setters (local time, in the zone of the machine or `TZ`, and the UTC ones), `toISOString()`, in unions and fields
- [x] Everyday gaps found by running ordinary programs: `Object.keys/values/entries` (of a record, and of an object whose fields are known), `Math.max(...xs)`, `readonly T[]`, private names (`#x`), unions of literals (`'up' | 'down'`), `Number.isInteger` and the other statics of `Number`, `(n).toString(16)`, and errors of the program's own (`class NotFound extends Error`, thrown, caught, with `instanceof` and `message`)
- [x] `JSON.stringify` of objects: object literals, interfaces, classes (with inherited fields), maps, tuples, optionals, unions and dates, nested to any depth; a field that holds nothing is left out, as `undefined` is. (`JSON.parse` is not implemented in the compiler's runtime: use `@goodscript/json`)
- [x] Index signatures (`{ [key: string]: T }`, `Record<string, T>`) as maps: `o['a']`, `o.a`, `o['a'] = v`, object literals given where one is wanted, and `m.groups` as a whole
- [x] Destructuring with a computed property of a map or by a known name (`const { [k]: v } = map`)
- [x] `as const` arrays, `flatMap`, `at` of an array and of a string, interfaces and type literals with a call signature, arrays that mix types and `null`
- [ ] Not compiled yet: `toLocaleString` formatting of a `Date`
- [x] Regular expressions on the vendored PCRE2 (16-bit), and `T[] | null` for arrays (a match has `index`, `input` and its groups by name, as in `m.groups!.year`; an unmatched group reads as `""`; `toUpperCase`/`toLowerCase` map one letter to one letter)
- [x] `**`, bitwise operators, `??=`/`||=`/`&&=`, `do … while`, labeled statements, `static` properties, `enum`, `instanceof`, `in`, getters/setters, generators (`cppcoro::generator`), tagged templates (with `strings.raw`) and `String.raw`
- [x] `namespace` (nested and reopened), `bigint` and `123n` literals (arithmetic of any size, `**`, shifts, comparisons, `BigInt(x)`), `yield*` as a statement, async generators and `for await`
- [x] Arrays of promises (`Promise<T>[]`, `push`, `map` to promises, `for await`) and `Promise.all` (a list written in the call, giving a tuple, or an array)
- [x] `switch` on numbers, strings and enums, with fallthrough, and borrow locks that follow an early exit inside a case
- [x] Classes as values: in variables, objects, lists and maps (`{ P }`, `typeof A`), given to functions (`new () => T`), made with `new C()`, compared, and asked with `instanceof C`
- [x] `unknown` in variables, fields, parameters, lists and maps, made known by `typeof`, `instanceof`, `Array.isArray`, `in`, type guards and `as`
- [x] Static accessors, lists of declarations (`const a = 1, b = 2`, also in a `for` head), function expressions, methods in object literals, labeled blocks, statements in a namespace, `for await` over an array, `f?.()`, and `&`, `|`, `^` and `~` on a `bigint`
- [x] `a[i]++` and `a[f()] += x` as statements and as values, spreading a call result, a `Set`, a `Map`, a string or a generator, classes declared inside functions (when they need nothing of the function), and tuples with optional elements (`[number, string?]`) and a rest element (`[number, ...string[]]`)
- [x] `filter`/`find` with a type guard (written or inferred), `Record` over literal or enum keys, and object literals where an interface that classes implement is expected
- [x] Methods that return `this` in class hierarchies, optional object and generic parameters, `reduce` without a first value, and `Record<K, V>` with a type parameter for its keys
- [x] Object types that hold themselves (trees, linked lists, syntax trees as discriminated unions), held by reference
- [x] Destructuring defaults and object rest, tuples, `Map.entries()` in `for … of`, and interface-typed object literals
- [x] Generics: functions, classes, interfaces and methods, classes with a base (`class D<T> extends B<T>`, `class N extends B<number>`, `implements I<T>`), and defaults for type parameters
- [x] Everyday built-ins: `String()`, `Number()`, `Boolean()` and unary `+text`, `Array.from/of/isArray`, `new Map([[k, v]])`, `.keys()/.values()/.entries()` as arrays, `f(...tuple)`, `codePointAt`, interfaces that extend others, optional struct fields with `?.`, and `setTimeout`/`setInterval` with a single-threaded event loop (also a self-clearing interval)
- [x] `Array(n).fill(v)`, `Array.from({ length: n }, f)`, the index in array callbacks, `*[Symbol.iterator]` on classes, `keyof` with reading and writing a field by a name, `Object.keys/values/entries` of an instance and of an enum, enum reverse mapping (`E[1]`), members of a value of a constrained type (`T extends { length: number }`), and unions holding a `Set`, `Map`, array or `RegExp`
- [x] Truthiness as in JavaScript (`0`, `NaN`, `0n`, `""` and nothing are false) in every test, `||` and `&&` giving one of their operands, and `filter(Boolean)`
- [x] What may be missing reads as `undefined` for every type: `map.get`, `pop`, `shift` and `at`, optional parameters of maps, sets, tuples and promises, and `?.` with what follows it (`a?.b.c()`, `a?.[i]`)
- [x] `console.log` of arrays, objects, maps, sets and instances laid out as Node does (`console.warn` and `error` write to stderr), more array, string and `Math` methods (`findLast`, `reduceRight`, `toSorted`, `flat(n)`, `trimStart`, `localeCompare`, ...), `parseInt`/`parseFloat` with `NaN`, `JSON.stringify` with an indent, `Object.fromEntries`, generic arrows named by a module `const`, patterns in the parameters of expression arrows, `never` in an exhaustive `switch`, `toString()` and `constructor.name`
- [x] Promises as in JavaScript: `new Promise`, `then`, `catch`, `finally`, `Promise.resolve/reject/all/allSettled/race/any` and top-level `await`. An async function starts when it is called, continuations run as microtasks before the next timer, and a rejection nothing handles ends the program with an error
- [x] `this` in the methods of an object literal, `xs.entries()`/`keys()`/`values()`, and errors of the program's own that keep their subclass and `name` when thrown and rethrown
- [x] Generators read by hand: `next()`, `next(v)`, `return()`, `throw()` and what they return
- [ ] Still rejected with "not supported yet": the cases listed under "Not compiled yet" above (with the reasons and ways out in [notes/planning/REMAINING-LANGUAGE-WORK.md](notes/planning/REMAINING-LANGUAGE-WORK.md); what compiles but behaves differently from Node is in [notes/JS-INCOMPATIBILITIES.md](notes/JS-INCOMPATIBILITIES.md))
- [x] The standard library compiles natively: each package names its native source in `package.json` (`goodscript.native`), which `gsc` compiles when a program imports it, while Node runs the built package. Not there yet: `io`'s byte methods (`readBytes`, `writeBytes`) and `http`'s `fetchJson` methods
- [ ] Watch mode (`gsc --watch` is a stub that reports "not implemented")
- [x] Programs of several files in native mode: imports and exports of every form (default, renamed, `* as`, re-exports), files run in import order, joined into one C++ module before compiling (`compiler/src/frontend/bundle.ts`). A whole module cannot be used as a value
- [x] VS Code extension that shows what `gsc` reports (not on the Marketplace yet)
- [ ] Additional backends (TypeScript, WASM, LLVM; planned in the architecture, not implemented)
- [ ] Performance work: on the benchmarks (`pnpm bench`), GC builds take 0.2-0.8x as long as Node.js where the work is mostly computation, and 1.0-1.5x as long where it is mostly allocation (many small objects or short-lived strings). Ownership builds are about as fast on computation; on allocation they take 0.9x as long as Node.js for small objects and 1.7x for short-lived strings

## License

Licensed under either of:

- Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE) or http://www.apache.org/licenses/LICENSE-2.0)
- MIT License ([LICENSE-MIT](LICENSE-MIT) or http://opensource.org/licenses/MIT)

at your option.
