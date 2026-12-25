# Remaining language work

What the compiler still rejects with `cannot compile …: not supported yet`, why, and how it could be done. Each case below stops with a message that names the construct; none of them miscompiles silently. General union types now compile (see below); how they work is in [PHASE-8-UNION-TYPES-PLAN.md](PHASE-8-UNION-TYPES-PLAN.md).

## Blocked by the runtime design

| Construct | Why | Way out |
|---|---|---|
| `const r = yield* g()`, `it.next()`, and `return value` in a generator | `cppcoro::generator` has no `next()` and cannot return a value | A generator type of our own that keeps a result, or lowering generators to a state machine |

## Lowering gaps (a plan exists, nobody has done the work)

| Construct | Notes |
|---|---|
| A class in a function that uses the function's variables | Such a class is moved to the module as it is, so what it captures has to be passed in. (A name clash is solved: `rename-locals.ts` renames the class in the text before lowering) |
| `o.a` after `'a' in o` | An `object` cannot be read by property name: assert its type with `as`, or use `Object.entries` |
| Arithmetic on a value from `Object.values(o)` | It is held as an object is: say what it is first, `(v as number) + 1` |
| `Array.isArray(o)` and `o instanceof Array` of an `object` | Only which class it is can be asked |
| `t[k]` with `T` and `K extends keyof T` | The result type depends on the field, so each struct and class would need a lookup by name that the template can call |
| A tuple whose rest element is not the last (`[...number[], string]`) | The runtime's tuple is a `std::tuple` with the gathered array at its end |
| A `[Symbol.iterator]` that is not a generator | A loop calls it as a generator; an iterator with `next()` needs an adapter |
| Destructuring with a computed property `{ [k]: v }` | A `Map` and a key TypeScript knows (`const k = 'x'`) compile; any other object has no lookup to translate it to |
| `let x = xs[9]; x = 3; x === undefined`, and `x ?? d` | A variable given an element keeps whether there was one, but not once it is given another value: the question is refused |
| `(a ?? b) ?? d` with `a` and `b` variables given elements | `a ?? b ?? d` compiles; in parentheses `b` cannot say it was missing, so it is refused |
| A generic arrow inside a function | Only one that is a module constant compiles |
| `this` in a method of an object literal with a declared type, or one needing a local of the enclosing function | Such a literal is made a class of the module, which cannot reach the local, and is not the declared shape |
| `xs[9]?.length` of an array of arrays | Does not compile; on a record of arrays (`r.nope?.length`) too |
| An `Error` subclass held as an `Error`: returned, stored, `const x = e as Error` | `gs::Error` is a value, so the copy forgets the subclass; errors would have to be references |
| A generic object type (`Box<T> = { item: T }`) inside a generic function | The struct is not made a C++ template |
| An array of closures returning different subclasses | The element type is taken from the first |
| `structuredClone`, `Object.groupBy` | Not in the runtime |
| `type Json = number \| string \| Json[]`, or a type that holds itself and `extends` or is extended | Refused. Other self-holding object types are held by reference; a union of arrays and values has no object to refer to |
| A literal of a self-holding type that nothing says the type of | `const leaf = { value: 1 }` compiles where `leaf` is used as that type; returned from a function with no declared type, or kept in an array of its own, it is a plain object and does not compile there |
| `x[key]` with `key: K extends keyof T` on a `T` | Refused, as `t[k]` above |
| `out[key(x)] ??= []` | Refused since the target is read twice: name the key first |
| `Intl` | Refused: `toFixed()` and `toLocaleString()` (en-US) are what writes numbers |
| An object literal where an interface that classes implement is expected, inside a generic function (`Observer<T>`), with optional or generic members, or with methods that use `this` | It is made an instance of a class of the module, which cannot name `T`; does not compile |
| `every` with a type guard | The array is not held as the narrowed type afterwards |

## Gaps that do not say "not supported yet"

These fail in the C++ compiler instead of naming the construct.

| Construct | Notes |
|---|---|
| Nested functions that call each other and also use the function around them | Those that use only each other are moved to the module; a C++ lambda cannot name one declared after it |
| Recursive functions of the same name inside two different functions | Both are moved to the module, where C++ sees the name defined twice. Renaming, as for classes in functions, would settle it |
| `.map` and other array methods on the tuple `await Promise.all([a, b])` gives | Read its elements by position: `all[0]` |
| A named function given where one with more parameters is wanted (`g(inc)`) | A lambda written there takes the extra ones; a reference would need wrapping in one |
| A member of what a runtime global gives, without a type said for it (`FileSystem.cwd().length`) | The code generator does not see `types/runtime.d.ts`: `const d: string = FileSystem.cwd()` compiles |

## Found by writing a whole program

`compiler/test/programs/site-checker` is built and run by the tests. Still in the way of such a program:

- Ownership mode refuses `this.items.push(item)` of a parameter. That is the rule, but it is what one
  writes first: the program copies (`{ ...item }`), or declares the parameter `own<T>`.
- `process.env` does not compile.

## Cross-compiling

`gsc --gsTriple` builds for Linux, macOS and Windows (see the README). What is left:

- GC mode on Windows: MPS is configured for Microsoft's compiler only, and `gsc` builds with zig's
  MinGW target. So on Windows `gsc` needs `--gsMemory ownership`, though GC is the default.
- The Windows binaries are built by the tests but have not been run.
- WebAssembly: the async runtime needs threads.
- HTTPS in a cross-compiled program needs an OpenSSL built for the target.

## The runtime's HTTP calls

- HTTPS needs OpenSSL where the program is built, so on Windows, or macOS without Homebrew's, a
  binary has plain HTTP only.
- `types/runtime.d.ts` lets `HTTP.syncFetch` and `HTTPAsync.fetch` take options, which type-checks
  and then fails in the C++ compiler. Use `request`, or `@goodscript/http`.

## The standard library

| Package | What is left |
|---|---|
| `@goodscript/http` | The `fetchJson` methods, which give a `T` of whatever the text holds: a native program would need to build a `T` from parsed JSON |
| `@goodscript/io` | `readBytes` and `writeBytes`, which need `Uint8Array` to compile |

## Differences from JavaScript

What compiles but behaves differently is listed in [../JS-INCOMPATIBILITIES.md](../JS-INCOMPATIBILITIES.md).

## Done in the last round (for the record)

`namespace` (flattened, nested, reopened, with statements), `bigint` (arbitrary size, bitwise operators, shifts, `**`), `yield*` as a statement, async generators, `for await` over async generators and arrays of values, generic interfaces, generic methods, generic classes with a base class, type-parameter defaults, `switch` on numbers and strings, static accessors, declaration lists, function expressions, methods in object literals, labeled blocks, `f?.()`, and spreading a `Set`, a `Map`, a string or a generator, declaration lists in a `for` head, `a[i]++` / `a[f()] += x` as statements and values, `{ ...f() }`, classes in functions that need nothing of them, and tuples with optional elements.
