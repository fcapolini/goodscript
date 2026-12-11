# Shared Arrays, Maps and Sets: Plan

**Status**: all four recommendations accepted; all six steps done. Comes before `CLOSURE-CAPTURES-PLAN.md`.
**Written**: December 11, 2026

## Where we are

In TypeScript an array, map or set is shared: every name for it sees every change. The generated C++ holds them **by value**, so assigning or passing one copies it. Seventeen small programs were compiled and run.

| # | Program does | GC mode | Ownership mode |
|---|---|---|---|
| 1 | `const b = a; b.push(1)` | wrong | wrong |
| 2 | passes an array to a function that pushes | wrong | wrong |
| 3 | pushes to a local alias of a field | wrong | wrong |
| 4 | `h.items.push(1)` | works | works |
| 5 | pushes to an array a method returned | wrong | wrong |
| 6 | changes an array after giving it to a constructor | wrong | wrong |
| 7 | pushes to a row of a `number[][]` | wrong | wrong |
| 8 | `a[0] = 9` | does not compile | does not compile |
| 9 | writes past the end (`a[2] = 3` on `[]`) | does not compile | does not compile |
| 10 | passes a map to a function that sets | wrong | wrong |
| 11 | `const n = m; n.set(...)` | wrong | wrong |
| 12 | compares arrays with `===` | does not compile | wrong: compares contents |
| 13 | reads `.length` of an array field | works | works |
| 14 | fills a field in a loop, then iterates | works | works |
| 15 | uses a `Set` | does not compile | does not compile |
| 16 | changes an object taken from an array | works | works |
| 17 | pushes to an array while iterating it | wrong | wrong |

"Wrong" means it compiles, runs and prints something TypeScript would not. No error is reported.

Program 17 is also a safety problem today: `for ... of` reads the array's start and end once, so a push that moves the storage leaves the loop reading freed memory. Sharing arrays makes this much easier to hit.

## Decisions (recommendations accepted)

### 1. How is a collection shared?

| Option | What changes | Result |
|---|---|---|
| **A (recommended)** | `gs::Array`, `gs::Map` and `gs::Set` become **handles**: the object holds a pointer to the storage, and copying it copies the pointer | Mostly the two runtimes change. Generated code still reads `a.push(x)`. |
| B | The generator uses pointers (`gs::Array<T>*`, `shared_ptr<gs::Array<T>>`), as for class objects | Consistent with objects, but every place the generator touches a collection changes, and so does every runtime signature. |
| C | Keep values, and reject programs where a copy could be noticed | Needs alias analysis, and ordinary TypeScript stops compiling. |

With A, the storage is `shared_ptr` in ownership mode and a plain pointer in GC mode (arrays only: see step 3), mutating methods become `const` (as with a pointer), and `===` compares which storage, not what is in it.

### 2. What does ownership mean for a collection?

**Recommended**: no change to the language. The storage is counted automatically; `own<T>`, `share<T>` and `use<T>` keep applying to the elements (`own<Item>[]`). The cycle check already follows element types, so a shared list adds no new kind of cycle, and the derivation rules already reject copying a list of owners.

### 3. What happens when a collection changes during iteration?

| Option | Result |
|---|---|
| **A (recommended)** | As in TypeScript: `for ... of` visits appended elements; `forEach`, `map` and `filter` stop at the length they started with. Loops go by position, never by a saved pointer. |
| B | Stop with a runtime error. Simpler to make safe, but rejects programs that work in TypeScript. |

### 4. Include plain objects?

Object literals and interfaces that no class implements are also C++ values: `const q = p; q.x = 2` leaves `p.x` at 1, and passing one to a function typed with an interface does not compile.

**Recommended: a separate plan.** The fix is the same idea, but it touches how interfaces and structural types are generated, not the runtimes.

## Steps

Each step ends with its programs running in both modes, and can be committed on its own.

1. **Done. Iterate by position.** `for ... of` and the runtime's callback methods must survive the collection growing. Do this first, so sharing never exposes the freed-memory case. Program 17.
   Loops go through `gs::iterate` (`runtime/cpp/gs_iterate.hpp`). Maps and sets keep deleted slots until no loop is walking them. A loop still refers to the variable or field it was given, so replacing or releasing that during the loop is unsafe until step 2, where the loop can hold the handle.
2. **Done. Arrays become handles.** Change both runtimes. Check each runtime function that copies an array and then changes the copy (`slice`, `concat`, `sort`, the file, JSON and HTTP helpers): a copy must now be asked for. Programs 1-3, 5-7 and 12.
   No runtime function relied on an implicit copy: `slice`, `concat`, `splice` and the helpers all build a new array. A loop or callback now holds its own handle, so replacing the field it came from is safe for arrays. Maps and sets get the same in step 3.
   One consequence for ownership mode: `fns.push(() => fns.length)` now makes the array hold itself, so it is never freed. The leak rule in the closure plan should report this too.
3. **Done. Maps become handles.** Programs 10 and 11.
   Map storage is a `shared_ptr` in GC mode too. It lives on the C++ heap, which GC mode never collects, so a plain pointer would keep every local map: 200 short-lived maps of 20,000 entries peaked at 249 MB, against 6 MB counted. Sets should do the same in step 5.
   `array-ops` and `map-ops` take no longer than before step 2.
4. **Done. Element assignment.** Generate `a[i] = v` as a runtime call that grows the array, and allow `a[i] += v` where `i` is safe to read twice. Programs 8 and 9.
   Writing past the end fills the gap with default values (0, `""`, a null object), where TypeScript leaves holes. A negative index stops the program. Not covered: `a[i]++`, `a.length = n`, and writing into a missing row (`grid[9][0] = 1` is silently dropped, where TypeScript throws).
5. **Done. Sets.** The compiler has no set type yet: add it to lowering and the generator, as a handle from the start. Program 15.
   `new Set(values)` copies from an array or another set. Storage is counted in both modes. Also fixed here: a `for ... of` variable without an annotation had no type, so using a member of an object taken from any collection did not compile.
   Not covered: `ReadonlySet` (nor `ReadonlyMap`) in annotations; a set of `use<T>`, or a map keyed by one, in ownership mode, since weak references cannot be hashed; and `values()` returns a copy, so a loop over it does not see values added during the loop.
6. **Done. Documents.** State the semantics in `LANGUAGE.md`. In the closure plan, captured collections then need no cells, and its programs 4 and 5 should already work.
   They do. Checking the document against both modes found older faults, among them: `get` on a missing key crashed in ownership mode, `pop` and `shift` on an empty array stopped a GC program (and their results could not be used in ownership mode), and `push` returned nothing in GC mode. All since fixed. `number | undefined` values can now be used once tested, so `get`, `pop` and `shift` give `undefined` as in TypeScript.

## How to verify

- Turn the 17 programs into end-to-end tests in both modes, with the four that work today as guards.
- Build the iteration and aliasing tests with `-fsanitize=address`.
- In ownership mode, check that a collection's elements are destroyed with its last holder.
- Run `performance/array-ops-gs.ts` and `map-ops-gs.ts` before step 2 and after step 3. A handle adds one pointer step to every access.

## Not covered here

- Plain objects (decision 4).
- GC mode never frees memory. Handles do not change that; they make fewer copies, so less is allocated.
- Spread (`[...a]`) is not supported, so there is no short way to copy an array. `slice()` is the way.
