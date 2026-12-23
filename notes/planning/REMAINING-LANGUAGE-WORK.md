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
| `const q: Q = { q: null }` where `q` is `P \| null`, a class | The field comes out as `void` in C++: does not compile |
| Arithmetic on a value from `Object.values(o)` | It is held as an object is: say what it is first, `(v as number) + 1` |
| `Array.isArray(o)` and `o instanceof Array` of an `object` | Only which class it is can be asked |
| `t[k]` with `T` and `K extends keyof T` | The result type depends on the field, so each struct and class would need a lookup by name that the template can call |
| A tuple whose rest element is not the last (`[...number[], string]`) | The runtime's tuple is a `std::tuple` with the gathered array at its end |
| A `[Symbol.iterator]` that is not a generator | A loop calls it as a generator; an iterator with `next()` needs an adapter |
| Destructuring with a computed property `{ [k]: v }` | A `Map` and a key TypeScript knows (`const k = 'x'`) compile; any other object has no lookup to translate it to |
| `let x = xs[9]; x = 3; x === undefined`, and `x ?? d` | A variable given an element keeps whether there was one, but not once it is given another value: the question is refused |
| `(a ?? b) ?? d` with `a` and `b` variables given elements | `a ?? b ?? d` compiles; in parentheses `b` cannot say it was missing, so it is refused |
| A generic arrow inside a function | Only one that is a module constant compiles |
| `{ f() { return this.n; } }` | A method that uses `this` needs the object it belongs to; a closure over the object variable would do |

## Known approximations (they compile, but differ from JavaScript)

- An element that is not there reads as the default of its type (`0`, `""`, `false`). `console.log`, templates, `String(x)`, string `+`, `=== undefined` and `??` see that it was missing; arithmetic (`xs[9] + 1` is `NaN` in JavaScript), an array or object built from it and the parameter of another function get the default.
- `null` and `undefined` are one value: `null === undefined` of two variables is true, and passing `null` for a parameter with a default takes the default.
- A tuple's optional element that was left out still has its comma in the tuple's text (`1,` where JavaScript writes `1`).
- A record (`{ [key: string]: V }`) inside an array reads as `[object Map]` in the array's text, not `[object Object]`.
- A plain object (not of a class) is a value, so kept twice as an `object` the two are not `===`.
- An optional field given `undefined` outright is taken as left out; a field typed `T | undefined` that holds nothing is written as `null`.
- `Array(n)` and `Array.from({ length: n })` hold the default value of their type where JavaScript leaves `undefined`.
- `Object.keys`, `values` and `entries` of an instance list the fields of the class it is declared as, not those a subclass adds.
- `localeCompare` orders letters before their case but puts accented letters after `z`.
- `console.log` writes `null` for some values that are `undefined`, and an `Error` inside an array or object as `[message]`.
- `toString()` of a `Date` gives the ISO text, where JavaScript gives a local one.
- A group of a regular expression that did not take part in a match reads as `""`, not `undefined`.
- `toUpperCase` and `toLowerCase` map one letter to one letter, so `'ß'.toUpperCase()` stays `ß`.
- A structural interface (no `extends`) is a plain struct: assigning one copies it, where JavaScript shares the reference.
- `console.log(42n)` prints `42n` as Node does, but `console.log([1n, 2n])` prints `[ 1, 2 ]` where Node prints `[ 1n, 2n ]`.
- An async function that returns a promise settles one microtask sooner than in JavaScript, so the order of two chains running side by side can differ by a step.
- What `reject` is given, or `throw`, arrives as an `Error`: a string becomes its message.
- A rejection nothing handles prints `Uncaught (in promise)` and the error on one line, without Node's stack.
- `watch` mode of `gsc` is a stub.

## Done in the last round (for the record)

`namespace` (flattened, nested, reopened, with statements), `bigint` (arbitrary size, bitwise operators, shifts, `**`), `yield*` as a statement, async generators, `for await` over async generators and arrays of values, generic interfaces, generic methods, generic classes with a base class, type-parameter defaults, `switch` on numbers and strings, static accessors, declaration lists, function expressions, methods in object literals, labeled blocks, `f?.()`, and spreading a `Set`, a `Map`, a string or a generator, declaration lists in a `for` head, `a[i]++` / `a[f()] += x` as statements and values, `{ ...f() }`, classes in functions that need nothing of them, and tuples with optional elements.
