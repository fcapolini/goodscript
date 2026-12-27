# JavaScript incompatibilities

Where a program that compiles behaves differently from the same program under Node. Add to this file
whenever a change introduces or uncovers a difference, and remove an entry once it is gone.

Not listed here: what the compiler refuses (see [planning/REMAINING-LANGUAGE-WORK.md](planning/REMAINING-LANGUAGE-WORK.md))
and what the language leaves out on purpose (`var`, `==`, `any`, implicit truthiness checks and the
other GS1xx rules of the validator).

## `null` and `undefined` are one value

This is by design.

- `null === undefined` of two variables is true.
- In a `switch`, `case null:` and `case undefined:` match the same values, so of the two the first is taken
  (an `unknown` does tell them apart).
- Passing `null` for a parameter with a default takes the default.
- An optional field given `undefined` outright is taken as left out, so it is not among the object's keys.
- What nothing is printed as is taken from its type: `null` for a `T | null`, `undefined` for a
  `T | undefined`. So it can be the other one than in Node where the type does not say:
  - a type that allows both (`T | null | undefined`), also in an array: `const xs = [null, undefined]`
    prints the same for each. `console.log([f(), g()])` goes by the type of each element. Of a function
    of the program's own the `return` statements are read, through an interface those of every class that
    implements it: one that only ever gives `null` prints as that, but one that may give either prints
    `undefined` for both;
  - one shape of object used in a program both with a `T | null` and with a `T | undefined` field;
  - values TypeScript calls `any`, such as those `Object.values` lists of some objects;
  - a value typed `T | null` that in fact holds `undefined`, such as an element past the end that was
    returned or kept as one: it is written as `null`.
- `JSON.stringify` leaves out a field typed `T | undefined` that holds nothing, as JavaScript does, but
  writes a value of a record typed so as `null`.

## Missing elements

- An element that is not there reads as the default of its type (`0`, `""`, `false`). `console.log`,
  templates, `String(x)`, string `+`, `=== undefined`, `??` and conditions (`if (xs[9])`, `xs[9] || d`) see
  that it was missing, and so does any place typed as one that may hold nothing: a variable, a field, an
  element, a parameter or a result of `T | undefined`. Arithmetic (`xs[9] + 1` is `NaN` in JavaScript), and
  a place of a plain `T`, get the default. So does one side of a condition, as in `console.log(c ? xs[9] : 0)`,
  and `console.log(xs[9] ?? null)` writes `undefined`.
- The same goes for a function that lists its parameters where one of a rest parameter is wanted, and is
  given fewer: after `const f: (...n: number[]) => string = (a, b) => ...`, `f(1)` has `0` for `b`.
- `xs.pop() as T` and `m.get(k) as T` say that there is a value, as `!` does: where there is none they give the
  default of the type, or end the program with an error.
- `Array(n)`, `Array.from({ length: n })` and an array made longer by `xs.length = n` hold the default
  value of their type where JavaScript leaves `undefined`.
- Where nothing says what `Array(n)` holds, it is worked out from what the program puts there. It then holds
  `undefined` at first if the program asks for that somewhere (`xs[i] === undefined`, `xs[i] ?? 0`, `!xs[i]`),
  and the default of its type if it never does. An array that nothing is put into is refused, as is a
  `number[]` filled with `undefined`.
- `let x;`, `let x = null` and `const xs = []` get the type of all that the program gives them, or puts there. An
  empty array that nothing says more of is one of numbers.
- What `Array(n)` was not given yet is an element like any other: `map`, `forEach` and `filter` call their
  function for it too, where JavaScript passes over it, and it prints as what it holds, not as `<1 empty item>`.
- A group of a regular expression that did not take part in a match reads as `""`, not `undefined`.
- After `if (x !== null)`, TypeScript takes `x` to be there even past a call that sets it to `null`
  again. `x?.n` then reads as `0` (or `""`), where Node gives `undefined`. (`x?.n ?? other` does
  give `other`.)
- In the same way it takes a variable or field to hold what it was last seen to be given, or found to
  be, past a call that changes it. `typeof`, `console.log`, templates and `String(x)` go by what it
  holds. Where one type is needed, as in `s.length` or `const t: string = s`, a value of another type
  (or none) is a `TypeError`, where Node goes on with what it finds.
- In `a.b.n = f()`, `f` is called before `a.b` is read. If `f` gives `a.b` another object, that one
  is written to, where JavaScript writes to the one that was there before.

## Objects

- A plain object given where one of fewer properties is wanted is copied with only those, so the
  others are not there to `console.log` or `Object.keys`. Where objects with those properties are changed
  or compared anywhere in the program, it does not compile: the change would be made to the copy.
- A plain object (not of a class) whose fields nothing in the program changes, and that is not compared
  with `===`, `indexOf`, `includes`, or as what a `Set` holds or a key of a `Map`, is held as a value. That
  only shows when it is kept twice as an `object` or `unknown`: the two are not `===`.
- A property that is given to a plain object after it is made is printed where its type declares it, not
  last.
- Plain objects with the same properties in another order are of one type, and are all printed in the order
  of the first. One given where a declared type is wanted is printed in the order of that type.
- `{ size: 10, ...o }` keeps the 10 where `o.size` may be left out and was given as `undefined` or `null`,
  which are held as not being there. A property that is always there replaces what was before it.
- `console.log` of objects that form a cycle writes them nested down to the usual depth, without
  Node's `<ref *1>` and `[Circular *1]`.
- In ownership mode, objects that refer to each other in a cycle are never freed. Nor is what an
  async function holds while it waits for a promise that nothing can settle any more.
- `k in record` finds only its entries: `'toString' in record` is `false`, where JavaScript also finds
  what every object has.
- A `Record` over literal or enum keys is a record like any other: it cannot be given where an object
  type with those properties is expected.
- An object literal made to implement an interface lists its functions under other names when printed.
- `super(...)` has to be the first statement of a constructor: a program that runs something before it
  does not compile.
- A class declared in a function or a loop is one class, however often the program comes by: its static
  properties get their first values again each time. In JavaScript every time makes a class of its own, with
  statics of its own, and an object of one is not an `instanceof` the next.
- A class held as a value (`{ P }`, `new () => Shape`) has its name and its static members, and no
  `prototype`. `console.log` writes it as `[class P]`, without the static properties Node lists after that,
  and as text it is `class P { }`, not its source.

## `unknown`

- `x as T` of an `unknown`, an `object` or one of several types (`string | number`) that holds something else
  ends the program with an error, where JavaScript carries on. A plain object has to have just the properties
  of T, and an array just its elements: check with `typeof`, `in` and `Array.isArray` where that is not known.
- An array or a record of another type given where an `unknown[]` or a `Record<string, unknown>` is wanted is
  copied, as is one that `Array.isArray(x)` or `x as Record<string, unknown>` makes known: what is then added
  to it is not added to the first. The elements are the same ones.
- `x instanceof Map` (or `Set`) answers, but does not let `x` be read as one: write `x as Map<string, number>`.

## Modules

- A module cannot be used as a value (`console.log(ns)`, `Object.keys(ns)`): name what is needed
  of it. There is no `import()`.

## Standard library (`@goodscript/json`, `io` and `http`)

- `JSON.parse` and `tryParse` refuse text nested more than 3000 deep, and `stringify` such a value.
- `io` has no `readBytes`, `writeBytes` or their variants: a program that names them does not compile.
- `Path` follows POSIX paths only: backslashes separate nothing.
- An encoding is `utf-8`, `ascii`, `latin1` or `utf16le`; `ascii` refuses a byte above 127, and Node's
  other names (`ucs2`, `base64`, `hex`) fail.
- The async methods of `File` and `Directory` do their work when called, on the program's one thread.
- `Http` has no `fetchJson` methods: parse the body with `@goodscript/json`. `syncFetch` works, where
  Node's throws as not written yet.
- A request sends `User-Agent: goodscript`, asks for no compression, and uses no proxy. An HTTPS
  certificate is judged by the machine's OpenSSL, not Node's list of authorities.
- A URL is taken apart simply: a host that is not ASCII is not converted to punycode.

## Text and printing

- `console.log` of an object literal with methods that use `this` lists its fields only, not its
  methods (`{ n: 0 }` where Node writes `{ n: 0, inc: [Function: inc] }`).
- A tuple's optional element that was left out still has its comma (`1,` where JavaScript writes `1`).
- `console.log(42n)` prints `42n` as Node does, but `console.log([1n, 2n])` prints `[ 1, 2 ]` where
  Node prints `[ 1n, 2n ]`.
- `console.log` writes an `Error` inside an array or object as `[message]`.
- `toLocaleString()` of a number writes it as `en-US` does, and takes no other locale or options.
- The `groups` of a regular expression match print as a plain object, without
  `[Object: null prototype]`.
- `toString()` of a `Date` gives the ISO text, where JavaScript gives a local one.
- `toUpperCase` and `toLowerCase` map one letter to one letter, so `'ß'.toUpperCase()` stays `ß`.
- `localeCompare` orders letters before their case but puts accented letters after `z`.

## Async and errors

- An `Error` is a value: a `MyError` given where an `Error` is wanted is copied, and keeps the one it was
  made from, which `instanceof`, `as MyError` and `throw` go by. A `message` changed in one of the two
  does not change in the other, and two of them cannot be compared with `===`.
- An async function that returns a promise settles one microtask sooner than in JavaScript, so the
  order of two chains running side by side can differ by a step.
- What `reject` is given, or `throw`, arrives as an `Error`: a string becomes its message.
- What `setTimeout` and `setInterval` give is a number, as in a browser: `typeof` says so, where Node's is
  an object (with `unref` and others, which there are not).
- A rejection nothing handles prints `Uncaught (in promise)` and the error on one line, without Node's
  stack.

## Variables used too early

- A function that is called before a `const` or `let` it uses has been given its value reads an empty
  one (`0`, `''`, `null`), where JavaScript throws a `ReferenceError`. A function it uses may
  already work.

## Approximations

Behaviour that matches JavaScript because of something the generated code relies on rather than says.

- Arguments and operands are evaluated left to right only because the C++ compiler does so. Clang,
  which `gsc` uses through Zig, does on every target but the MSVC ABI, which `gsc` refuses
  (use `x86_64-windows-gnu`). C++ does not promise any order: the generated code built by hand with
  another compiler, GCC for one, may evaluate `f(next(), next())` the other way round.

## `ArrayLike` and `Iterable`

- Only an array or a string can be given as an `ArrayLike`: an object made by hand, such as
  `{ length: 1, 0: 'a' }`, is refused.
- Only an array, a set, a map, a string, a generator or an instance of a class with
  `*[Symbol.iterator]()` can be given as an `Iterable`.
- An `Iterable` can only be walked (`for`-`of`, `...`, `Array.from`, `new Set`). Calling its
  `[Symbol.iterator]()` or printing it does not compile.

## Generators

- `next()` works on what a `function*` gives, and on an iterator written by hand. An async generator is
  read with `for await`, and what `map.keys()`, `set.values()` and the like give with `for`-`of`.
- What a generator returns, and what `next(v)` sends it, has to be in its type:
  `Generator<T, TReturn, TNext>`. A generator given where a `Generator<T>` is wanted returns `undefined`.
- Where nothing was sent, `const x = yield v` is the default of a type that does not allow `undefined`.
- `yield`, `await` and `return` in a `finally` block of an async generator do not compile, and an error thrown
  out of such a block ends the program. In any other function a `finally` block may do all of these.

## Bytes (`Uint8Array`)

- A `Uint8Array` is what `FileSystem.readBytes` gives, and can be read and passed to `writeBytes`.
  Creating one, writing into it and the methods that change it or give a new one of bytes (`set`,
  `subarray`, `map`, `filter`) are refused.
- It is held as an array of numbers, and prints as one: `[ 1, 2 ]`, where Node prints
  `Uint8Array(2) [ 1, 2 ]`.

## `process`

- Only `argv`, `exit`, `exitCode` and `cwd()` are there: there is no `env`, `stdout` or `on`.
- `process.argv[0]` and `[1]` are both the program's own name, so that `slice(2)` gives the arguments as
  under Node.

## Tooling

- `watch` mode of `gsc` is a stub.
