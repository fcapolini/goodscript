# DAG Analysis & Ownership Derivation Rules

## Overview

Phase 2a (Ownership Analysis) enforces two complementary safety mechanisms:

1. **DAG (Directed Acyclic Graph) Check** — prevents reference cycles that cause memory leaks
2. **Ownership Derivation Rules** — prevents logic mistakes in ownership transfer

The DAG check reads field declarations from the TypeScript program (`src/analysis/ownership-program.ts`) and runs before code generation output is accepted.

### DAG Check

The DAG analysis rejects ownership cycles that involve `share<T>`. Both `own<T>` and `share<T>` keep their target alive, so either one can be a link in such a cycle. `use<T>` does not, so it breaks cycles.

### Ownership Derivation Rules

At runtime `own<T>` and `share<T>` are both counted references, so these rules are what keeps an owned object down to one owner. They are checked on the TypeScript program (`src/analysis/ownership-rules.ts`): GS305 for arguments, GS304 for everything else.

| Value | May become |
|---|---|
| `new T()`, or a function result that is not `share<T>` or `use<T>` | `own<T>`, `share<T>`, or a temporary borrow. Not `use<T>`: nothing would keep the object alive |
| `own<T>` | `use<T>` or a borrow |
| `share<T>` | `share<T>`, `use<T>` or a borrow |
| `use<T>` or a borrow | `use<T>` or a borrow |

### Reading through a `use<T>` (GS307)

A `use<T>` does not keep its target alive, so the target may be gone. In ownership mode a read or write through one is accepted in exactly two ways, and nothing else (a warning in GC mode):

1. **Optional access**: `x?.field`, `x?.method()`, with `?? default` where a value is needed. The check and the read are one step, so the target cannot go in between.
2. **An `if` that tests it, which holds the target for the branch**: the compiler takes a strong reference when the condition says the target is there, so nothing the branch calls can destroy it, and the object is freed when the block ends. The forms are:
   - `if (x) { ... }`, `if (x !== null) { ... }`, `if (x !== undefined) { ... }`
   - `if (x && y) { ... }`, which holds both
   - the `else` of `if (!x) { ... } else { ... }`
   - the rest of the block after `if (!x) return;`, `if (x === null) { return; }` or `if (!x || !y) return;` (`return`, `throw`, `break` or `continue`)
   - the right side of `&&` or `||` in such a condition: `if (x && x.id > 0)`

Other tests, such as `x && x.field` or `x ? x.field : 0` as a value, check the reference at each read and so are reported: write `x?.field` or `x?.field ?? 0`. The hold ends, and the reference has to be tested again, at an `await`, inside a closure (a closure that outlives the block gets its own `use<T>` and tests it), and where the code assigns to the reference. It applies to a variable, `this`, or a chain of fields; an element of an array (`xs[0]`) cannot be held, so read it with `?.`.

Writing through a `use<T>` is a read of the reference, so it needs the same test: `if (x) { x.field = 1; }`, because TypeScript does not allow assignment through `?.`.

The rules for both live in `src/analysis/use-guards.ts`. The check works on TypeScript syntax and the backend on the IR; `test/use-guards.test.ts` checks that what the check accepts is what the backend holds.

An unannotated class type is `own<T>` on a field or a function result, and a borrow on a parameter or a local. An unannotated local that is given a `share<T>` or `use<T>` value keeps that qualifier.

Ownership does not move between variables. Two transfers are allowed, because one owner remains afterwards:

- A function may return a `const` it created itself, or one of its `own<T>` parameters.
- An `own<T>` constructor parameter property is the field, so the argument goes straight into it.

`pop()` and `shift()` remove an element and hand it over.

Consequences:

- `const n = new N(); list.push(n)` is an error for `own<N>[]`. Write `list.push(new N())`.
- A method cannot store its `own<T>` parameter: `add(item: own<N>) { this.items.push(item); }` is an error.
- A method without a return type cannot `return this`. Declare the return type as `use<T>`.

Known gaps, where a second owner is not reported:

- A value passed through a generic parameter, such as `box.set(h.n)` on a `Box<own<N>>`.
- An object literal that copies an owned value into an inline object type: `c.p = { n: h.n }`.
- Moving an owner under its own descendant: `roots[0].next.next = roots.pop()`.
- A closure keeps what it captures alive. Only the direct case of an object holding a closure that holds it is reported (Rule 1.10).

---

## 🛑 Rule Set for the Static Ownership DAG Check

The compiler's ownership analyzer must build a graph where **Types are Nodes** and **`own<T>` and `share<T>` relationships are Edges**. No cycle may contain a `share<T>` edge.

### 1. Building the Ownership Graph (Edges)

An **Ownership Edge** exists from Type $A$ to Type $B$ if and only if Type $A$ contains a field that confers `own<T>` or `share<T>` ownership of Type $B$. A field with no qualifier (`b: B`) is `own<B>`. Rules 1.2-1.7 apply to `own<T>` the same way as to `share<T>`.

#### Rule 1.1: Direct `share<T>` Field

If a `class A` declares a field `b: share<B>`, an edge exists: $A \to B$.

```typescript
class A {
  b: share<B>;  // Edge: A → B
}
```

#### Rule 1.2: Container Transitivity (Shallow Ownership)

If a container (like `Array`, `Map`, `Set`) is defined to hold shared elements, ownership is conferred transitively.

- If `class A` declares a field `list: share<B>[]` (or `Array<share<B>>`), an edge exists: $A \to B$.
- If `class C` declares a field `map: Map<K, share<D>>`, an edge exists: $C \to D$. (The key $K$ is usually a value type like `string` or `number`, so it does not affect the cycle analysis.)

```typescript
class A {
  list: share<B>[];           // Edge: A → B
  map: Map<string, share<C>>; // Edge: A → C
}
```

#### Rule 1.3: Intermediate Wrapper Transitivity (Deep Ownership)

If Type $A$ owns Type $B$, and Type $B$ owns Type $C$, the ownership link extends.

- If `class A` declares `b: share<B>` and `class B` declares `c: share<C>`, an edge exists: $A \to B$ and $B \to C$. The ownership is transitively $A \to C$.

```typescript
class A {
  b: share<B>;  // Edge: A → B
}
class B {
  c: share<C>;  // Edge: B → C
}
// Transitive: A → B → C
```

#### Rule 1.4: Generic Type Parameters

Generic type parameters are instantiated during analysis to detect cycles through parameterized types.

- If `class Container<T>` declares `items: share<T>[]` and `class Node` declares `container: share<Container<Node>>`, edges exist: $\text{Node} \to \text{Container<Node>} \to \text{Node}$.

```typescript
class Container<T> {
  items: share<T>[];  // Edge: Container<T> → T
}

class Node {
  container: share<Container<Node>>;  // Edge: Node → Container<Node> → Node (CYCLE)
}
```

**Compiler Action**: Instantiate generics with concrete types during analysis. Each `Container<Node>` is treated as a distinct type node in the graph.

#### Rule 1.5: Type Aliases (Transparent)

Type aliases are resolved to their underlying types before cycle detection. They do not create additional nodes in the ownership graph.

```typescript
type NodeRef = share<Node>;

class Node {
  next: NodeRef;  // Resolved to: next: share<Node> → Edge: Node → Node (CYCLE)
}
```

**Compiler Action**: Maintain a type alias resolution cache. When encountering a type alias, recursively resolve it to the underlying type before checking for `share<T>` ownership.

#### Rule 1.6: Intersection Types (All Members Analyzed)

Intersection types (`A & B`) are analyzed by checking each member type for `share<T>` ownership.

```typescript
interface Named { name: string; }

class Node {
  next: Named & share<Node>;  // Edge: Node → Node (CYCLE from share<Node> member)
}
```

**Compiler Action**: For `type1 & type2 & ...`, check each member type independently. If any member has `share<T>` ownership, create an ownership edge for that member.

#### Rule 1.7: Union Types (All Variants Analyzed)

Union types (`A | B`) are analyzed by checking each variant for `share<T>` ownership.

```typescript
class Container {
  data: string | share<Container>;  // Edge: Container → Container (CYCLE from variant)
}
```

**Compiler Action**: For `type1 | type2 | ...`, check each variant independently. If any variant has `share<T>` ownership, create an ownership edge for that variant.

**Combined Example** (Union of Intersections):
```typescript
class Node {
  data: string | (Named & share<Node>);  // Edge through intersection in union (CYCLE)
}
```

#### Rule 1.8: Cross-Module Cycles

Ownership edges can span module boundaries. The analyzer must build the complete ownership graph across all imported modules.

```typescript
// a.gs
export class A {
  b: share<B>;  // Edge: A → B
}

// b.gs
import { A } from './a.js';
export class B {
  a: share<A>;  // Edge: B → A (CYCLE: A → B → A)
}
```

**Compiler Action**: Module resolution must happen before ownership analysis. The dependency graph ensures modules are analyzed in topological order, but the ownership graph is built across all modules simultaneously.

#### Rule 1.9: Function Return Types (Non-Edges)

Function return types **do not create ownership edges** because they do not store persistent references.

```typescript
class A {
  child: share<B>;

  getChild(): share<B> {  // NO EDGE from this signature
    return this.child;    // (the field that holds it is an edge)
  }
}
```

**Rationale**: Returning a `share<A>` increases the reference count temporarily but doesn't create a persistent ownership relationship stored in a field.

#### Rule 1.10: Closure Captures

Closures add no edges to the type graph: what one captures depends on the code, not on a type. What it captures does keep objects alive, so the direct mistake is checked separately.

**What is captured.** A closure **stays local** if it is written as the argument of a built-in method that does not keep it (`forEach`, `map`, `filter`, `sort` and the like), or is held in a `const` or nested function that is only ever called. It refers to the variables around it and keeps nothing alive.

Any other closure **may escape**. In ownership mode it holds, for as long as it exists:

| It uses | It holds |
|---|---|
| a variable that is never reassigned | a copy: a counted reference for an object or collection, a weak one for `use<T>` |
| a variable that is reassigned | the variable itself, which it shares with the function and its other closures |
| `this` | a counted reference to the object |
| a module-level variable | nothing |

A closure that calls itself is handed itself on each call, so it holds no reference to itself.

**What is reported (GS303).** Storing a closure that may escape where it keeps its holder alive: in a field of `x`, or in a collection that is `x` or a field of `x`, when the closure uses `x`. The same applies to `this`.

```typescript
h.callback = () => h.id;            // ❌ h holds the closure, the closure holds h
this.handlers.push(() => this.n);   // ❌
fns.push(() => fns.length);         // ❌ the list holds itself

const weak: use<H> = h;
h.callback = () => weak.id;         // ✅ does not keep h alive
const id = h.id;
h.callback = () => id;              // ✅ holds only the number
```

The closure may be written there, or be a local `const` or nested function. It is reported even if the program later removes it from the holder.

**Not reported**, though each can leave objects that are never freed, when the closure ends up held by what it captures:

- a closure stored by something it is passed to: `h.onChange(() => h.id)`
- a longer chain, through another object or closure: `const read = () => h.id; h.callback = () => read();`
- a field further down: `h.child.callback = () => h.id`
- a variable holding the closure that uses it: `let again: () => void; again = () => again();`
- a closure put into a new object or an object literal: `new Handler(() => h.id)`

#### Rule 1.11: Inheritance

A subclass has all the ownership edges of the classes it extends. A reference to a class or interface may also hold any type that declares `extends` or `implements` on it, so the graph links each supertype to its subtypes.

```typescript
class A { x: share<B>; }                  // Edge: A → B
class B {}
class D extends B { back: share<A>; }     // Edge: D → A, and B → D (CYCLE)
```

A link from supertype to subtype is not a `share<T>` edge: a tree of `own<Node>` subclasses is still accepted.

#### Rule 1.12: Types That Cannot Be Analyzed

The check never skips a field it does not understand. Conditional, mapped and indexed access types, recursive aliases, endlessly expanding generics, unresolved names, unfamiliar library generics, and unannotated fields whose type is not evident from the initializer are reported as **GS306** (an error in ownership mode, a warning in GC mode).

**Not covered**: a class that matches an interface only by structure (without `implements`), a generic subclass reached through a generic base reference, class expressions and `any` fields. Closures are covered by Rule 1.10.

---

### 2. The Cycle Detection Rule (The Prohibition)

The fundamental rule for rejecting code is based on graph theory:

#### Rule 2.1: The Self-Ownership Prohibition

A type $T$ must not transitively own an instance of type $T$ through a chain of ownership relationships that includes at least one `share<T>`.

- **Compiler Action**: Perform a Depth-First Search (DFS) or Tarjan's strongly connected components algorithm on the graph built from Rules 1.1-1.7.
- **Result**: If a strongly connected component contains a `share<T>` edge, that edge lies on a cycle, and the code MUST be rejected.

| **Cycle Type** | **Example** | **Graph** |
|----------------|-------------|-----------|
| Direct Cycle (Length 1) | `class A { child: share<A>; }` | $A \to A$ |
| Mutual Cycle (Length 2) | `class A { b: share<B>; }` + `class B { a: share<A>; }` | $A \to B \to A$ |
| Transitive Cycle (Length 3+) | `class A { b: share<B>; }` + `class B { c: share<C>; }` + `class C { a: share<A>; }` | $A \to B \to C \to A$ |
| Container Cycle | `class A { children: share<A>[]; }` | $A \to A$ (Rejected due to Rule 1.2) |
| Generic Cycle | `class Node { container: share<Container<Node>>; }` | $\text{Node} \to \text{Container<Node>} \to \text{Node}$ |
| Cross-Module Cycle | `A { b: share<B>; }` + `B { a: share<A>; }` (different files) | $A \to B \to A$ |
| Mixed Cycle | `class A { b: own<B>; }` + `class B { a: share<A>; }` | $A \to B \to A$ |

**Error Codes**:
- **GS301**: Direct self-reference cycle detected (`A → A`)
- **GS302**: Cycle through two or more types (`A → B → A`, `A → B → C → A`)
- **GS303**: A closure is stored where it keeps its own holder alive (Rule 1.10)
- **GS306**: A field type cannot be analyzed (Rule 1.12)

---

### 3. Rules for Non-Owning Types (The Escape Hatch)

These rules define how `use<T>` and `own<T>` references are permitted to exist without triggering a cycle failure:

#### Rule 3.1: `use<T>` is NOT an Edge

Fields declared using `use<T>` do not create an ownership edge in the DAG analysis. They are ignored during cycle detection.

- This is the mechanism used to implement the **Pool Pattern** and parent-child relationships safely (e.g., `Child` holds `parent: use<Parent>`).

```typescript
class Parent {
  children: share<Child>[];  // Edge: Parent → Child
}

class Child {
  parent: use<Parent>;  // NO EDGE: use<T> breaks the cycle
}
// Result: DAG is valid (Parent → Child, no back-edge)
```

#### Rule 3.2: A Cycle of Only `own<T>` is Allowed

`own<T>` fields are edges, but a cycle made up entirely of them (such as `class Node { next: own<Node>; }`) is accepted. This is how linked lists and similar recursive types are declared.

A cycle that mixes `own<T>` and `share<T>` is rejected:

```typescript
class A {
  child: own<B>;     // Edge: A → B
}
class B {
  parent: share<A>;  // Edge: B → A (CYCLE)
}
```

**Rationale**: After `a.child.parent = a`, `a` keeps `B` alive and `B` keeps `a` alive, so neither is ever freed. Declare the back-reference as `use<A>`.

---

### 4. Special Case: Handling Self-Contained Structures

#### Rule 4.1: The Pool Pattern Requirement (Enforcing the Conservative Rejection)

If a developer attempts to define a structure like a `TreeNode` that is naturally acyclic but potentially cyclic in the type system:

```typescript
class TreeNode {
  children: share<TreeNode>[];  // Edge: TreeNode → TreeNode (CYCLE)
  parent: use<TreeNode>;        // Ignored (use<T> doesn't create edges)
}
```

The compiler **must reject this definition** even though runtime construction might avoid actual cycles. This enforces the use of the **Pool Pattern**:

```typescript
class Tree {
  nodes: own<TreeNode>[];  // Tree owns all nodes (no share<T> on any cycle)
}

class TreeNode {
  children: use<TreeNode>[];  // All links are non-owning (no edges)
  parent: use<TreeNode>;      // Non-owning reference
}
```

This conservative rejection (the desired "false positive") guarantees the system remains sound, as the compiler cannot verify the runtime construction logic (i.e., that a child node will never be inserted into its own subtree).

**Rationale**: Static analysis cannot prove runtime acyclicity. The compiler must assume worst-case: if `TreeNode` can reference `TreeNode`, a cycle is possible.

---

## Implementation Algorithm

### Phase 2a: Ownership Analyzer

**Input**: The TypeScript program  
**Output**: Validated DAG or compilation error (GS301-GS306)

#### Step 1: Build Ownership Graph

For every field of every class and interface, walk the field type (through containers, structs, unions, intersections, nullables and aliases):

- `use<T>` adds nothing
- `own<T>` adds an edge to `T`
- `share<T>` adds an edge to `T` marked as shared, as does anything owned through a shared wrapper

#### Step 2: Detect Cycles (Tarjan's Algorithm)

Compute the strongly connected components of the graph. A component is a violation if at least one shared edge connects two of its members (or a member to itself). Components linked only by `own<T>` edges are accepted.

- **GS301**: the component is a single type
- **GS302**: the component has two or more types

#### Step 3: Validate Ownership Derivation

Visit every place a reference is put somewhere (initializers, assignments, returns, container inserts, call arguments) and compare what the value is with what the place accepts, using the table under [Ownership Derivation Rules](#ownership-derivation-rules). Both are read from declarations, because the TypeScript checker erases the wrapper aliases.

#### Step 4: Check Stored Closures

At each place a value is stored in a field or a collection, report a closure that keeps the holder alive (Rule 1.10).

### Complexity Analysis

- **Graph Construction**: $O(V + E)$ where $V$ = number of types, $E$ = number of owning fields
- **Cycle Detection (DFS)**: $O(V + E)$
- **Tarjan's SCC**: $O(V + E)$ (finds all cycles in one pass)
- **Total**: $O(V + E)$ - linear in the size of the type graph

### Cross-Module Analysis

For multi-module projects:

1. **Module Resolution**: Build dependency graph of imports/exports
2. **Topological Sort**: Determine module compilation order
3. **Global Graph Construction**: Merge ownership graphs from all modules
4. **Global Cycle Detection**: Run Tarjan's algorithm on the merged graph

**Note**: Cycles can span modules, so analysis must be global, not per-module.

---

## Error Messages

### GS301: Direct Self-Reference Cycle

```
Self-referencing share<T> detected: class 'Node' has field 'next' of type 'share<Node>'. This creates a cycle.
```

### GS302: Cycle Through Several Types

```
Cyclic share<T> ownership detected: Child.parent → Parent.children. DAG requirement violated.
```

### GS303: Closure Keeps Its Holder Alive

```
main.ts:12:16: 'h' holds this closure and the closure holds 'h', so neither is ever freed. Capture a use<T> reference instead: const weak: use<H> = h;
```

### GS304: Invalid Assignment Derivation

```
main.ts:7:12: cannot put an own<T> value into own<T>. An owned object has one owner: create it where it is stored, or refer to it with use<T>
```

### GS305: Invalid Argument Derivation

```
main.ts:9:9: cannot put a use<T> value into share<T>. Declare the original as share<T>, or refer to it with use<T>
```

---

## Memory Mode Behavior

### GC Mode (Default)

```bash
gsc --gsTarget cpp src/main-gs.ts
```

- **DAG and derivation violations**: Emit **warning** (not error)
- **Runtime behavior**: Cycles do no extra harm, as memory is not yet collected: nothing is freed until the program ends
- **Use case**: Rapid prototyping, TypeScript-like development

### Ownership Mode

```bash
gsc --gsTarget cpp --gsMemory ownership src/main-gs.ts
```

- **DAG and derivation violations**: Emit **error** (compilation fails)
- **Runtime behavior**: `own<T>` and `share<T>` are `std::shared_ptr`, `use<T>` is a checked weak reference; destruction is deterministic
- **Use case**: Deterministic destruction, no garbage collector

**Recommendation**: Start with GC mode, optimize to ownership mode when needed.

---

## Best Practices

### 1. Use the Pool Pattern for Self-Referential Data Structures

**Anti-pattern**:
```typescript
class TreeNode {
  children: share<TreeNode>[];  // ERROR GS301: cycle TreeNode → TreeNode
}
```

**Pattern**:
```typescript
class Tree {
  nodes: own<TreeNode>[];  // Tree owns all nodes
}

class TreeNode {
  children: use<TreeNode>[];  // Non-owning references
  parent: use<TreeNode>;
}
```

### 2. Use `use<T>` for Back-References

**Anti-pattern**:
```typescript
class Parent {
  children: share<Child>[];
}

class Child {
  parent: share<Parent>;  // ERROR GS302: Parent → Child → Parent
}
```

**Pattern**:
```typescript
class Parent {
  children: share<Child>[];
}

class Child {
  parent: use<Parent>;  // Breaks cycle
}
```

### 3. Prefer `own<T>` for Composition

```typescript
class Document {
  title: string;
  sections: own<Section>[];  // Document uniquely owns sections
}

class Section {
  content: string;
}
```

### 4. Use `share<T>` Only When Necessary

- Multiple owners need to keep object alive
- Cross-module shared state
- Observer/listener patterns

**Example**:
```typescript
class EventEmitter {
  listeners: share<Listener>[];  // Multiple emitters can share listeners
}
```

---

## Testing Strategy

### Unit Tests for Ownership Analyzer

1. **Direct cycles**: `class A { a: share<A>; }`
2. **Mutual cycles**: `A → B → A`
3. **Transitive cycles**: `A → B → C → A`
4. **Container cycles**: `class A { arr: share<A>[]; }`
5. **Generic cycles**: `Container<Node>` self-reference
6. **Cross-module cycles**: Import-based cycles
7. **Valid DAGs**: Complex graphs without cycles
8. **Pool Pattern**: Tree/graph structures with `use<T>`

### Integration Tests

1. Multi-module projects with cross-file ownership
2. Generic instantiation with deeply nested types
3. Mixed `own<T>`, `share<T>`, `use<T>` patterns

---

## References

- **Tarjan's Algorithm**: Strongly connected components detection in $O(V + E)$
- **Rust Ownership**: Similar borrow checker, but runtime-flexible
- **C++ Smart Pointers**: `std::shared_ptr` cycle issues (weak_ptr solution)
- **Graph Theory**: DAG verification, topological sorting

---

Last Updated: December 11, 2026
