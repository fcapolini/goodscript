# Remaining language work

What the compiler still rejects with `cannot compile …: not supported yet`, why, and how it could be done. Each case below stops with a message that names the construct; none of them miscompiles silently. General union types now compile (see below); how they work is in [PHASE-8-UNION-TYPES-PLAN.md](PHASE-8-UNION-TYPES-PLAN.md).

## Blocked by the runtime design

| Construct | Why | Way out |
|---|---|---|
| `const r = yield* g()` (the value of a delegation) | `cppcoro::generator` cannot return a value | A generator type of our own that keeps a result, or lowering generators to a state machine |

## Lowering gaps (a plan exists, nobody has done the work)

| Construct | Notes |
|---|---|
| A class in a function that uses the function's variables, has static members, or whose name is taken | Such a class is moved to the module as it is, so what it captures has to be passed in; a name clash needs the class to be renamed along with every use |
| Destructuring with a computed property `{ [k]: v }` | A `Map` and a key TypeScript knows (`const k = 'x'`) compile; any other object has no lookup to translate it to |
| `{ f() { return this.n; } }` | A method that uses `this` needs the object it belongs to; a closure over the object variable would do |
| Two namespaces declaring the same name | Namespaces are flattened into the module, so the names collide; mangle with the namespace path on a clash |
| `m.groups` as a value (`console.log(m.groups)`, passing it on) | Only `m.groups.name`, `m.groups!.name`, `m.groups?.name` and `m.groups['name']` are read; the object itself would need an index signature type |

## Known approximations (they compile, but differ from JavaScript)

- A group of a regular expression that did not take part in a match reads as `""`, not `undefined`.
- `toUpperCase` and `toLowerCase` map one letter to one letter, so `'ß'.toUpperCase()` stays `ß`.
- A structural interface (no `extends`) is a plain struct: assigning one copies it, where JavaScript shares the reference.
- `console.log(42n)` prints `42n` as Node does, but `console.log([1n, 2n])` prints `[ 1, 2 ]` where Node prints `[ 1n, 2n ]`.
- `watch` mode of `gsc` is a stub.

## Done in the last round (for the record)

`namespace` (flattened, nested, reopened, with statements), `bigint` (arbitrary size, bitwise operators, shifts, `**`), `yield*` as a statement, async generators, `for await` over async generators and arrays of values, generic interfaces, generic methods, generic classes with a base class, type-parameter defaults, `switch` on numbers and strings, static accessors, declaration lists, function expressions, methods in object literals, labeled blocks, `f?.()`, and spreading a `Set`, a `Map`, a string or a generator, declaration lists in a `for` head, `a[i]++` / `a[f()] += x` as statements and values, `{ ...f() }`, classes in functions that need nothing of them, and tuples with optional elements.
