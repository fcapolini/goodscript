# Picking up GoodScript development

Written on 30 December 2026. The state and the list of gaps go out of date: check them against the
repository, and update this file after each merge.

## Where things stand

The last fix, `ab2477c`, is merged into `main` and pushed, and no other branch is open. It passed the full test
run on 27 December: 3,455 compiler tests and 414 equivalence tests.

The latest fixes:

| Commit | What it fixed |
|---|---|
| `ab2477c` | `a ?? b` where the two sides have different types and either may be absent, and `words[i] ?? 0` |
| `dc68226` | Generics given `null` (`show(null)`), and constants and fields that are only ever `null` |
| `f58c1c4` | Built-in methods on mixed types (`x.slice(1)` of a `string \| number[]`), a crash in `Set<string>.delete`, and assertion functions that threw when the check passed |
| `d250fc0` | `case undefined:` and `case null:` in a `switch` |
| `9f37c65` | `pet?.say()` on `Cat \| Dog \| undefined` |

## First steps

On a new branch, fix `const z = xs[9] ?? null` where `xs` is a `number[]`. It does not compile. TypeScript takes
elements to be always there, so it gives `z` the type `number`, but the value may be `null`. The same goes for
`[xs[9] ?? null]` and `{ v: xs[9] ?? null }`. `fallbackOfMissing` and `comesToNull` in `lowering.ts` already deal
with this inside an expression; the variable, array or field needs it too.

To start a new Claude Code session, paste this:

```text
Continue the GoodScript compiler work in this repository. Read NEXT.md first.
Check that main matches origin/main and that nothing is left uncommitted.
Then, on a new branch, fix const z = xs[9] ?? null where xs is a number[].
Compare with Node.js in both memory modes, through gsc as well.
Tell me when the full test run has passed, and ask before you commit.
```

## How the compiler is laid out

TypeScript → `compiler/src/frontend` (checks, then `lowering.ts` makes the IR) → `compiler/src/optimizer` →
`compiler/src/backend/cpp/codegen.ts` → C++ → Zig.

| Where | What |
|---|---|
| `compiler/src/frontend/lowering.ts` | TypeScript to IR. Most fixes are here |
| `compiler/src/backend/cpp/codegen.ts` | IR to C++. Most of the others |
| `compiler/src/ir/types.ts` | The IR |
| `compiler/runtime/cpp/shared/` | The runtime both memory modes use |
| `compiler/runtime/cpp/gc/`, `ownership/` | What each mode adds |
| `compiler/test/` | Compiler tests; `helpers/cpp.ts` builds and runs a program |
| `equivalence/` | Programs run in Node.js and in both modes |
| `equivalence/real-programs/` | 148 programs from real projects; `expected.json` has the results of the 137 that run in Node.js |

Worth knowing before changing something:

- **GC mode** uses the Boehm collector (bdwgc) with raw pointers. **Ownership mode** uses the runtime's own
  `gs::shared_ptr` and `gs::weak_ptr`. Their counts are not atomic, and must stay so.
- `null` and `undefined` are one value. Which of the two is printed is worked out from the types.
- Values that may be absent are a `std::optional`, or a null pointer for objects. In a template they are a
  `gs::Maybe<T>`, as the `T` may already have a null of its own. What is only ever `null` is a `gs::Absent`.
- A union of several types is a `gs::Union`, which is a `std::variant`.
- TypeScript says `xs[i]` is always there; the compiled program cannot count on that. Many bugs come from
  this difference.

## Working on a fix

1. Branch from `main`.
2. Write small programs that show the bug, and see them fail.
3. Fix it, and try harder variants: both memory modes, objects, elements that are missing, `await`, generics.
4. Add the programs as `compiler/test/<name>-cpp.test.ts`. `coalesce-mixed-cpp.test.ts` is one to copy: it
   compares each program with Node.js in both modes.
5. Check them through `gsc` too (below).
6. Do the full run. If it passes, commit, fast-forward `main`, push and delete the branch.

If a program gives a wrong result without any error, treat that as worse than one that does not compile.

### Trying one program

The tests build with the system's C++ compiler, without optimization. `gsc` builds with Zig and `-O3`, and
the two can disagree: the assertion-function bug showed only in Zig builds. `gsc` runs `compiler/dist`, so
build the compiler first with `npm run build` in `compiler/`.

In an empty folder, put the program in `main-gs.ts` with `export {};` as its last line, and run:

```zsh
GSC=/Users/bilbo/Devel/oss/goodscript/compiler/bin/gsc
cp main-gs.ts main.mts
node --experimental-transform-types --no-warnings main.mts > node.txt
for mode in gc ownership; do
  $GSC --gsTarget cpp --gsMemory $mode --gsSkipValidation -o out main-gs.ts &&
    ./dist/out > $mode.txt; diff node.txt $mode.txt && echo "$mode: same as Node.js"
done
```

The generated C++ is in `dist/build`. `--gsSkipValidation` leaves out the checks for forbidden features and
ownership rules; drop it to see what a user would see.

### The full run

About 17 minutes, with these three at the same time:

```bash
# in compiler/
npx vitest run --shard=1/2 --maxWorkers=4 --minWorkers=1
npx vitest run --shard=2/2 --maxWorkers=4 --minWorkers=1
# in the root
npx vitest run --config vitest.equiv.config.ts --poolOptions.threads.maxThreads=2 --poolOptions.threads.minThreads=1 --maxConcurrency=3
```

- Run `npm run build` in `compiler/` first.
- Don't edit the compiler or start other heavy builds until it ends: the tests read the source as they go.
- The real programs are skipped if they have not been downloaded. `npm run test:equiv:real` in the root downloads
  them if they are missing, and compares them with `expected.json`. Use `npm run test:equiv:real:update` when a fix
  changes their results on purpose.
- Watch the disk. Zig never empties its build cache, `~/.cache/zig`: it reached 48 GB in five days of heavy
  testing. It can be deleted whenever no build is running, and the next build is then slower, once (about 17
  seconds). Runs that are stopped or fail can also leave `gsc-*`, `gs-*` and `goodscript-*` folders in `$TMPDIR`.

## Known gaps

Each of these was tried again on 30 December and fails in both modes.

### Suggested next

| Gap | Example | What happens |
|---|---|---|
| An element or `null`, kept in a variable | `const z = xs[9] ?? null` | C++ error |
| A function that only returns `null` | `function f() { return null; }` | C++ error |
| An object literal given as a class with only fields | `const c: Conf = { size: 7 }` | C++ error |
| A generic function that returns `T \| U` | `return c ? a : b` | C++ error |
| Changing an element of a tuple in place | `pair[0]++` | Refused |
| An array of a subclass returned as one of the base class | `S[]` as `B[]` | C++ error |
| Taking the rest of an array | `const [first, ...rest] = xs` | Refused |
| Spreading a list into `push` | `a.push(...[2, 3])` | Refused |

### Others

- **Classes:** `class X extends Date`, class expressions, `static { }` blocks, and a constructor that takes a
  pattern with a default, as in `constructor({ n = 2 }: { n?: number })`.
- **Async and generators:** `next()` on an async generator, `yield*` as an expression, and `await` in the
  `finally` of an async generator.
- **Types:** template literal types, and `Map<string, null>`.
- **Library:** `structuredClone`, `new Uint8Array(n)`, `Symbol`, `Object.freeze`, `Object.is`,
  `RegExp.toString()`, `toLocaleString()` of an array, and a `Set` or `Map` keyed by tuples.
- **Variables:** a module variable that holds an `Error` and is used by a function.

[notes/planning/REMAINING-LANGUAGE-WORK.md](notes/planning/REMAINING-LANGUAGE-WORK.md) lists more, with
reasons and possible ways out. It was last changed on 25 December and some entries are now fixed (calling
`next()` on a generator, for one), so try an entry before starting on it.

Of the 148 real programs, 82 match Node.js, 37 are refused by the compiler, 17 fail in the C++ step, 11 don't
run in Node.js in this setup, and 1 prints something else (`linked_queue`: `undefined` for `null`). The 17
that fail in the C++ step are a good source of bugs worth fixing.

### Refused by design

`==`, the comma operator, `for (k of xs)` with an outer variable, `any`, and `delete`. Whether `delete` stays out is
still to be decided. Differences from Node.js that will stay are in
[notes/JS-INCOMPATIBILITIES.md](notes/JS-INCOMPATIBILITIES.md): add to it when a change brings or uncovers one.
