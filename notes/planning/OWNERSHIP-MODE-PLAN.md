# Ownership Mode: Plan to Make It Compile

**Status**: all three recommendations accepted; all five steps done. Gaps left in the rules are listed in `DAG-ANALYSIS.md`.
**Written**: December 11, 2026

## Where we are

Sixteen small programs (one class, a few lines each) were compiled with `gsc --gsTarget cpp --gsCodegen`, then built with the system `clang++` and run.

| Setup | GC mode | Ownership mode |
|---|---|---|
| As the CLI works today | 10 of 16 | 3 of 16 |
| With `type own<T> = T` (and `share`, `use`) added to each source file | 16 of 16 | 7 of 16 |

The nine ownership-mode failures that remain:

| Program does | Cause |
|---|---|
| `const b = a` | copies a `unique_ptr` |
| passes an object to `f(n: N)` | copies a `unique_ptr` |
| `const a: share<N> = new N(); const b = a` | `new` always makes a `unique_ptr`; the local's annotation is dropped (`auto`) |
| reads `xs[0].id` from `own<N>[]` | array read returns a copy |
| `const first: use<N> = p.all[0]` | array read returns a copy |
| assigns an `own<N>` value to a `use<N>` field | `use` is a `weak_ptr`, which cannot point into a `unique_ptr` |
| assigns a `share<N>` value to a `use<N>` field | the value was built as a `unique_ptr` |
| `this.last = this` with `last?: use<R>` | `this` is a raw pointer |
| reads a member through `f(n: use<N>)` | a `weak_ptr` is dereferenced without `lock()` |

## Root causes

1. **The CLI does not load the `own` / `share` / `use` declarations.** They exist in `compiler/types/globals.d.ts`, but annotated values type-check as unknown. This affects both modes.
2. **Expression types lose ownership.** The wrappers are transparent aliases, so the type checker erases them, and lowering marks every class-typed expression `own`. The generator cannot tell that `h.n` is shared or borrowed.
3. **The generator has one construction and no borrowing.** `new` is always `make_unique`, and nothing emits a borrow, a move or a `lock()`.
4. **The language rules disagree with each other** (below). The generator cannot be right until they are settled.

## Decisions needed first

### 1. May `use<T>` be stored in a field?

- `DAG-ANALYSIS.md` says yes: `parent: use<Parent>` and the Pool Pattern are how cycles are broken, and the cycle error tells users to do this.
- `src/analysis/null-checker.ts` says no (GS401), and also forbids returning it (GS402). It has tests but neither the CLI nor `compile()` runs it.

| Option | Runtime form | Result |
|---|---|---|
| **A (recommended)** | `own` and `share` are both `shared_ptr`; `use` is `weak_ptr` | `use` can be stored safely: a dead target is detected. `own` being unique becomes a compile-time rule only. Costs a control block and counting per object. |
| B | `own` is `unique_ptr`; `use` is `T*`, temporary only | Fast, but no back-references and no Pool Pattern. The spec and error messages must change. |
| C | `own` is `unique_ptr`; `use` is a storable `T*` | Fast, but a stored `use` can dangle. Not safe without lifetime analysis that does not exist. |

A is recommended because it keeps the documented patterns working and removes most of the work in step 3: copies become legal, and `new` is always `make_shared`. `unique_ptr` can return later as an optimization.

### 2. Can ownership move?

`LANGUAGE.md` says `own<T>` transfers with move semantics. `DAG-ANALYSIS.md` says `own<T>` may only become `use<T>`, and that `new T()` is `own<T>`, which would leave no way to create a `share<T>`.

**Recommended**: `new T()` and function results take the ownership of wherever they go. An existing `own<T>` variable can be borrowed, not transferred. Add real moves later, with a use-after-move check, if programs need them.

The catch: `const n = new N(); list.push(n);` into `own<N>[]` becomes an error, and has to be written `list.push(new N())`. If that is too strict, moves belong in this plan, not later.

### 3. What does an unannotated class type mean?

**Recommended**: `own` for fields (as today, and as the cycle check assumes); a borrow for parameters and locals. Otherwise `f(n: N)` takes ownership of every argument.

## Steps

Each step ends with its programs running, and can be committed on its own.

1. **Done. Load the wrapper declarations** in the CLI and in `compile()`'s parser. They are now in `types/wrappers.d.ts`, which `globals.d.ts` references (`globals.d.ts` also had a syntax error that kept it from loading). Result: 16 of 16 in GC mode, 7 of 16 in ownership mode.
   `integer` and `integer53` are still not declared to the compiler: lowering recognizes them by name, and declaring them as aliases of `number` turns inferred values into `double`.
2. **Done. Keep ownership on expression types.** `src/frontend/declared-ownership.ts` takes it from the declaration of the variable, field, parameter or return type. `share` and `use` locals now get a declared type instead of `auto`. Result: 9 of 16 in ownership mode.
   Still `own` regardless of the source: unannotated callback parameters (`xs.map(n => ...)`). In a `strict` program, such as the one `compile()` builds, `T | null` expressions still have no type at all.
3. **Done.** All 16 programs run in both modes.
   Storing `this` from a constructor is refused.
   **Generate for the chosen runtime form** (assuming A): `make_shared` for `new`; `weak_ptr` for `use`, with a checked `lock()` on access and a clear runtime error if the target is gone; `enable_shared_from_this` so `this` can be stored; the same through arrays, maps and nullable fields.
   *Done when*: all 16 run in ownership mode.
4. **Done. Report violations as GoodScript errors.** Implement the derivation rules (GS304, GS305) as settled in decision 2, and either wire in the lifetime checker or delete the rules that decision 1 rejects. A program that breaks a rule should fail in `gsc`, not in `clang++`.
   The rules are in `src/analysis/ownership-rules.ts` (errors in ownership mode, warnings in GC mode), and `DAG-ANALYSIS.md` lists them with their known gaps. The unused lifetime checker (`src/analysis/null-checker.ts`, GS401-GS403) is deleted.
5. **Done. Update `LANGUAGE.md` and `DAG-ANALYSIS.md`** so they state one set of rules. Also `types/index.d.ts` and `.github/copilot-instructions.md`, which still say `own<T>` is a `unique_ptr`.

## How to verify

- Turn the 16 programs into end-to-end tests that compile and run, in both modes, next to `test/class-cpp.test.ts`.
- Compiling is not enough for this mode: add tests that objects are actually destroyed (count destructor calls, or run macOS `leaks --atExit`), including a parent and child linked by `use`.
- Add a test that reading a dead `use<T>` fails cleanly.

## Not covered here

- Imports between files are never recorded by lowering, in either mode.
- The Zig build fails on the development machine; these checks used the system `clang++`.
- Default parameter values are not generated.
