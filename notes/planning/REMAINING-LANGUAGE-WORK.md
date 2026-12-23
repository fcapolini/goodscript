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
| `t[k]` with `T` and `K extends keyof T` | The result type depends on the field, so each struct and class would need a lookup by name that the template can call |
| A tuple whose rest element is not the last (`[...number[], string]`) | The runtime's tuple is a `std::tuple` with the gathered array at its end |
| A `[Symbol.iterator]` that is not a generator | A loop calls it as a generator; an iterator with `next()` needs an adapter |
| `then`, `catch`, `Promise.allSettled`, `Promise.race`, `new Promise` | A promise is a lazy task with no event loop behind it: these need one that starts and settles promises |
| Destructuring with a computed property `{ [k]: v }` | A `Map` and a key TypeScript knows (`const k = 'x'`) compile; any other object has no lookup to translate it to |
| `{ f() { return this.n; } }` | A method that uses `this` needs the object it belongs to; a closure over the object variable would do |

## Known approximations (they compile, but differ from JavaScript)

- `Array(n)` and `Array.from({ length: n })` hold the default value of their type where JavaScript leaves `undefined`.
- `Object.keys`, `values` and `entries` of an instance list the fields of the class it is declared as, not those a subclass adds.
- `localeCompare` orders letters before their case but puts accented letters after `z`.
- `console.log` writes `null` for some values that are `undefined`, and an `Error` inside an array or object as `[message]`.
- `toString()` of a `Date` gives the ISO text, where JavaScript gives a local one.
- A group of a regular expression that did not take part in a match reads as `""`, not `undefined`.
- `toUpperCase` and `toLowerCase` map one letter to one letter, so `'ß'.toUpperCase()` stays `ß`.
- A structural interface (no `extends`) is a plain struct: assigning one copies it, where JavaScript shares the reference.
- `console.log(42n)` prints `42n` as Node does, but `console.log([1n, 2n])` prints `[ 1, 2 ]` where Node prints `[ 1n, 2n ]`.
- `watch` mode of `gsc` is a stub.

## Done in the last round (for the record)

`namespace` (flattened, nested, reopened, with statements), `bigint` (arbitrary size, bitwise operators, shifts, `**`), `yield*` as a statement, async generators, `for await` over async generators and arrays of values, generic interfaces, generic methods, generic classes with a base class, type-parameter defaults, `switch` on numbers and strings, static accessors, declaration lists, function expressions, methods in object literals, labeled blocks, `f?.()`, and spreading a `Set`, a `Map`, a string or a generator, declaration lists in a `for` head, `a[i]++` / `a[f()] += x` as statements and values, `{ ...f() }`, classes in functions that need nothing of them, and tuples with optional elements.
