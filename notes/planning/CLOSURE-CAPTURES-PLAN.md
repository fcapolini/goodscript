# Closure Captures: Plan

**Status**: all four recommendations accepted; all five steps done. The collection work (decision 4) is done: see `SHARED-COLLECTIONS-PLAN.md`.
**Written**: December 11, 2026

## Where we are

A generated closure holds a **copy** of each variable it uses. TypeScript closures share the variable itself. Fourteen small programs were compiled and run, with the same results in GC and ownership mode: 3 worked, 2 printed the wrong value, 9 did not compile. Sharing collections has since fixed programs 4 and 5, step 1 programs 8 and 9, step 2 programs 2, 3, 7 and 11, step 3 program 10, and step 4 programs 12 and 13.

| # | Program does | Result |
|---|---|---|
| 1 | reads a local `const` | works |
| 2 | changes a `let` after creating the arrow that reads it | works (was: printed the old value) |
| 3 | assigns a local inside an arrow | works (was: did not compile) |
| 4 | pushes to a local array inside an arrow | works (was: did not compile) |
| 5 | pushes to an array after creating the arrow that reads it | works (was: saw the old array) |
| 6 | changes a field of a captured object | works |
| 7 | uses `this` in an arrow | works (was: did not compile) |
| 8 | uses a module-level `const` in an arrow | works (was: did not compile) |
| 9 | uses a module-level `let` in a function | works (was: did not compile) |
| 10 | returns a counter (`() => ++n`) | works (was: did not compile) |
| 11 | uses a local in a nested `function` | works (was: did not compile) |
| 12 | calls itself from an arrow | works (was: did not compile) |
| 13 | stores an arrow in a field and calls it | works (was: did not compile) |
| 14 | captures a `for` loop variable | works (each arrow keeps its own value, as in TypeScript) |

Two related findings shape the plan:

- **Arrays were copied everywhere, not only into closures.** Fixed: arrays, maps and sets are now shared, so a captured collection needs no cell. A captured variable that is *reassigned* to another collection is still one of the reassigned variables below.
- **GC mode never frees memory.** Objects are made with plain `new`, and arrays come from a manually managed MPS pool (MVFF) that nothing releases. A loop creating 8 million short-lived objects peaks at 260 MB; ownership mode stays at 2 MB.

## The idea

Most closures never outlive the function that creates them, and those need no special storage.

- A closure **stays local** if it is written directly as the argument of a built-in method (`forEach`, `map`, `filter`, ...), or is held in a `const` or nested `function` that is only ever called. It can capture by reference (`[&]`): it sees every change, costs nothing and cannot dangle.
- Any other closure **may escape**. It captures by copy, except that a variable which is reassigned is moved into a heap **cell** (`shared_ptr<T>` in ownership mode, `T*` in GC mode) that the function and its closures all read and write through.

When in doubt, a closure counts as escaping: a wrong "stays local" would leave a dangling reference.

## Decisions (recommendations accepted)

### 1. Should closures share variables, as in TypeScript?

| Option | Result |
|---|---|
| **A (recommended)** | Reference capture for local closures, cells for escaping ones. TypeScript behavior. |
| B | `[&]` everywhere. Small, but a returned or stored closure dangles. Not memory safe. |
| C | Keep copies; reject programs that reassign a captured variable. Small and safe, but counters and accumulators cannot be written. |

### 2. How does an escaping closure hold `this` in ownership mode?

**Recommended**: as a counted reference (`self = shared_from_this()`), so the object lives as long as the closure. This matches how other captured references behave. As today for storing `this`, a constructor cannot create an escaping closure that uses it.

The alternative is a weak reference: no leaks through `this`, but a returned callback fails once its object is gone.

### 3. What about closures that keep their holder alive?

`h.callback = () => h.id` makes `h` own itself, so it is never freed. This is a known gap in `DAG-ANALYSIS.md`.

| Option | Result |
|---|---|
| A | Leave it documented. |
| **B (recommended)** | Report the direct case: a closure assigned to a field of `x` that captures `x` (including `this`). Cheap and catches the common mistake; longer chains are still missed. |
| C | A stored closure may capture only plain values and `use<T>`. No leaks from closures, but strict, and function types would need ownership so the rule can follow them through parameters. |

### 4. Fix arrays first?

**Recommended: yes**, in its own plan (now done). Once arrays, maps and sets are shared by reference, only reassigned variables need cells. Doing closures first means giving captured collections cells too, then removing that, while `add(a)` stays wrong.

## Steps

Each step ends with its programs running in both modes, and can be committed on its own.

1. **Done. Module-level variables.** A variable used by a function or arrow is declared at namespace scope, assigned in `main()` in source order, and not captured. Programs 8 and 9.
   A function called before the assignment sees the type's default value, where JavaScript throws. A variable holding a built-in object such as an `Error` or a `Date` cannot be used by a function yet, and says so. Found on the way: the compiler loads the browser's type declarations, so a module variable called `status`, `name` or the like is given the browser's *type* where one is inferred (`const g = () => status` is taken to return a string).
2. **Done. Local closures capture by reference.** Add the "stays local" analysis, including `this`, and use it for arrows and nested functions. Programs 2, 3, 7 and 11; 4 and 5 must keep working.
   Also counted as local: a `const` or nested `function` passed to one of those built-in methods, and an arrow called where it is written. A closure used from an escaping one escapes too, as does an `async` one.
3. **Done. Escaping closures.** Cells for reassigned variables, and `this` as settled in decision 2. A `for` loop variable keeps one value per iteration, so program 14 must not start sharing a cell. Program 10.
   The code keeps using the variable's name: it is a reference to what the cell holds, so only declarations and capture lists differ. Refused for now, with an error, when a closure that may escape uses one of these: a `for` loop variable changed outside the loop's own step, or a reassigned constructor parameter, destructured variable or caught value. Functions returning a function are now declared `std::function`, not `auto`, which failed when one was called before its definition or returned two different closures.
4. **Done. Recursion and stored closures.** Pass a recursive closure to itself as a parameter, which avoids a cell that owns itself. Make function-typed fields callable. Programs 12 and 13.
   The wrapper is `gs::Recursive`, in `runtime/cpp/gs_recursive.hpp`; it covers `const` arrows and nested functions that call themselves. A function that may be absent (`Fn | null`) is now a plain `std::function`, which can be empty, not an `optional` of one. `?.()` is refused with an error.
   Still not working: two nested functions that call each other, and passing a function with fewer parameters than its type takes (`items.forEach(() => count++)`), which TypeScript allows.
5. **Done. Leak rule and documents.** Implement decision 3, including the same mistake through a collection (`fns.push(() => fns.length)` makes `fns` hold itself), and rewrite Rule 1.10 of `DAG-ANALYSIS.md` to say what is captured and how.
   The report is GS303, an error in ownership mode and a warning in GC mode. Rule 1.10 lists the longer chains it does not follow.

## How to verify

- Turn the 14 programs into end-to-end tests in both modes.
- For each escaping case, run it after the creating function has returned, so a dangling reference shows up. Build these with `-fsanitize=address`.
- In ownership mode, check that captured objects are destroyed once their closures are.

## Not covered here

- A collector for GC mode. When one is added, closures stored in `std::function` live on the C++ heap, which it will not scan: that needs designing then.
- `async` arrow functions. `async` does not currently build with the system compiler, for ordinary functions either.
