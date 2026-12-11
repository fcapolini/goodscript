# GoodScript Language Specification

**Version:** 0.12.0  
**Status:** Draft

## Overview

GoodScript is a statically analyzable subset of TypeScript designed for efficient compilation to native code (C++) while maintaining full transpilability to JavaScript. It enforces "good parts" restrictions to ensure code is predictable, type-safe, and optimizable.

## Design Goals

1. **Static Analyzability**: All code paths and types must be determinable at compile time
2. **Native Compilation**: Generate efficient C++ code with proper memory management
3. **JavaScript Compatibility**: Transpile to clean, idiomatic JavaScript/TypeScript
4. **Type Safety**: Leverage TypeScript's type system with additional ownership semantics
5. **Developer Experience**: Maintain familiar TypeScript syntax and tooling

## Module System

GoodScript uses **ES modules** for code organization, following TypeScript/JavaScript conventions.

### Imports and Exports

```typescript
// math-gs.ts - Named exports
export function add(a: number, b: number): number {
  return a + b;
}

export const PI = 3.14159;

export class Calculator {
  compute(): number { return 0; }
}

// main-gs.ts - Import specific names
import { add, PI } from './math.js';

// Import with alias
import { Calculator as Calc } from './math.js';

// Import everything
import * as math from './math.js';

// Default export (one per module)
export default class App {
  run(): void { }
}

// Default import
import App from './app.js';

// Dynamic import (lazy loading)
// ✅ String literal only (GS127)
await import('./heavy-module.js');

// ❌ Dynamic path forbidden
const path = './module.js';
await import(path);  // Error GS127
```

### Module Resolution

- **Relative imports**: `./math.js`, `../utils/helper.js`
- **Package imports**: `@goodscript/stdlib/array`, `mylib`
- **File extensions**: Use `.js` in import paths (TypeScript convention)
- **Index files**: `./utils` resolves to `./utils/index-gs.ts`

### Cross-Module Types

Types flow across module boundaries:

```typescript
// types.gs
export interface Point {
  x: number;
  y: number;
}

// graphics.gs
import { Point } from './types.js';

export function distance(p1: Point, p2: Point): number {
  return Math.sqrt((p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2);
}
```

### Ownership Across Modules

The [ownership rules](#ownership-system) are the same between modules as within one. Importing a class or a function does not change who owns what its fields, parameters and results refer to.

## Type System

### Primitive Types

GoodScript supports the following primitive types:

- `number` - IEEE 754 double-precision floating point (64-bit)
- `integer` - 32-bit signed integer
- `integer53` - 53-bit signed integer (JavaScript safe integer range: ±9,007,199,254,740,991)
- `string` - Immutable UTF-8 string
- `boolean` - true or false
- `void` - Absence of value
- `never` - Unreachable code marker

**Note**: For arbitrary precision integers beyond `integer53` range, use `BigInt` explicitly.

### Absent Values

`T | undefined`, `T | null` and optional parameters and properties (`x?: T`) work as in TypeScript. Test a value before using it, or assert it with `!`.

C++ builds (`gsc --gsTarget cpp`) report TypeScript's type errors, checked with `strictNullChecks`, and build nothing if there are any. The check knows the standard ECMAScript library and GoodScript's own APIs, not those of browsers or Node:

```typescript
function describe(count?: number): string {
  if (count === undefined) { return "unknown"; }
  return `${count + 1} items`;
}
```

Differences from TypeScript:

- `null` and `undefined` are the same value. A number, string or boolean that is absent prints as `undefined`, whichever was written.
- Using a value that TypeScript took to be present but is not, because something reset it after the test, stops the program.
- `integer | undefined` and `integer53 | undefined` are not narrowed by a test: write `x!` after it.

### Ownership System

Three annotations say how a reference holds an object:

| Annotation | Meaning | C++ in ownership mode | C++ in GC mode |
|---|---|---|---|
| `own<T>` | The one owner of the object | `gs::shared_ptr<T>` | `T*` |
| `share<T>` | One of several owners | `gs::shared_ptr<T>` | `T*` |
| `use<T>` | A reference that does not keep the object alive | `gs::weak_ptr<T>` | `T*` |

They apply to classes and interfaces. For a collection, annotate the elements (`own<Item>[]`, `Map<string, share<Item>>`).

A class type without an annotation is `own<T>` on a field or a function result, and a **borrow** on a parameter or a local: temporary access that takes no ownership.

```typescript
class Customer { name: string = "Ada"; }
class Item { id: number = 7; }

class Order {
  items: own<Item>[] = [];            // the order is the only owner
  customer: share<Customer>;          // alive while anyone holds it
  selected?: use<Item>;               // does not keep the item alive

  constructor(customer: share<Customer>) {
    this.customer = customer;
  }
}

function customerName(order: Order): string {  // borrows the order
  return order.customer.name;
}

const ada: share<Customer> = new Customer();
const order: own<Order> = new Order(ada);
order.items.push(new Item());
order.selected = order.items[0];
console.log(customerName(order));

order.items.pop();              // destroys the item in ownership mode
if (order.selected !== undefined) {  // false there; true in GC mode
  console.log(order.selected.id);
}
```

#### What may be assigned to what

These rules cover assignments, initializers, arguments, returns and container inserts.

| Value | May become |
|---|---|
| `new T()`, or a function result that is not `share<T>` or `use<T>` | `own<T>`, `share<T>`, or a temporary borrow. Not `use<T>` |
| `own<T>` | `use<T>` or a borrow |
| `share<T>` | `share<T>`, `use<T>` or a borrow |
| `use<T>` or a borrow | `use<T>` or a borrow |

An unannotated local that is given a `share<T>` or `use<T>` value keeps that annotation.

Ownership does not move from one variable to another:

```typescript
const item = new Item();
order.items.push(item);        // ❌ GS304: `item` is a borrow here
order.items.push(new Item());  // ✅
```

Two transfers are allowed, because one owner remains afterwards: returning a `const` the function created (or one of its `own<T>` parameters), and passing a new object to an `own<T>` constructor parameter property.

#### Borrowed references

A `use<T>` may be stored in a field and returned. In ownership mode, once the object is destroyed, a stored reference tests as absent, and reading through it fails with `use<T> accessed after its target was destroyed`. In GC mode a `use<T>` is an ordinary reference.

#### Cycles

No cycle of owning fields may include a `share<T>` (GS301, GS302). A cycle made only of `own<T>` fields, such as a linked list, is allowed. Use `use<T>` for back-references.

#### Closures

A closure that is returned or stored keeps what it captures alive, including `this`. Storing it in the very object or collection it captures means neither is ever freed (GS303):

```typescript
h.callback = () => h.id;      // ❌ GS303

const weak: use<H> = h;
h.callback = () => weak.id;   // ✅
```

Only this direct case is reported.

#### Enforcement

A violation is an error in ownership mode and a warning in GC mode. Ownership mode does not yet catch every second owner, and does not support storing `this` from a constructor. The full rules and the known gaps are in [DAG-ANALYSIS.md](./DAG-ANALYSIS.md).

### Type Assertions

`x as T`, `<T>x` and `x satisfies T` do not change the value. One difference from TypeScript: in C++, asserting a class or interface to another one in its `extends`/`implements` hierarchy is checked when the program runs. A value that is not a `T` fails with `type assertion failed: the value is not a T` (`null` stays `null`). Assertions do not convert between unrelated types.

### Structural Typing

GoodScript uses structural typing (duck typing) rather than nominal typing. Two types with identical structure are compatible:

```typescript
interface Point { x: number; y: number; }
interface Vector2D { x: number; y: number; }

const p: Point = { x: 1, y: 2 };
const v: Vector2D = p;  // ✅ Compatible - same structure
```

Type signatures are canonicalized at compile time for efficient compatibility checking.

### Arrays and Collections

- `Array<T>` - Dynamic array
- `Map<K, V>` - Key-value storage, iterated in insertion order
- `Set<T>` - Unique values, iterated in insertion order

```typescript
const numbers: integer[] = [1, 2, 3];
const cache: Map<string, own<Data>> = new Map();
const seen: Set<string> = new Set();
```

#### Collections are shared

As in TypeScript, a variable, field or parameter refers to a collection; it does not contain one. Assigning, passing, returning or capturing a collection never copies it, and `===` asks whether two names refer to the same one.

```typescript
function add(list: number[]): void { list.push(1); }

const a: number[] = [];
const b = a;
add(b);
console.log(a.length);    // 1
console.log(a === b);     // true

const copy = a.slice();   // a copy has to be asked for
console.log(a === copy);  // false
```

`slice()` and `concat()` make new arrays, and `new Set(values)` makes a new set from an array or a set. A map is copied by setting its entries into a new one. Copies are shallow: objects and collections inside are shared with the original.

Ownership annotations go on the elements (`own<Item>[]`). The collection itself needs none, and the [assignment rules](#what-may-be-assigned-to-what) apply to what is put into it.

#### Changing a collection during iteration

A collection may be changed while it is iterated, with the same result as in TypeScript:

| Iteration | Added during it | Removed before being reached |
|---|---|---|
| `for ... of` | visited | not visited |
| `forEach` on a `Map` or `Set` | visited | not visited |
| `forEach`, `map`, `filter` on an array | not visited | not visited |

A loop keeps hold of the collection it started with, even if the variable or field it came from is given another one.

#### Array Semantics and JavaScript Compatibility

GoodScript arrays follow JavaScript/TypeScript semantics with some important differences:

**✅ Supported JavaScript Behaviors:**

```typescript
// Array literals
const arr: number[] = [1, 2, 3];

// Element access
const x = arr[0];           // ✅ Returns 1

// Out-of-bounds read (safe)
const y = arr[999];         // ✅ Returns 0 (default value), no crash
const z = arr[-1];          // ✅ Returns 0, no crash

// Out-of-bounds write (auto-resize)
arr[5] = 99;                // ✅ Auto-resizes: [1, 2, 3, 0, 0, 99]
console.log(arr.length);    // 6

// Compound assignment on elements
arr[0] += 5;                // ✅ Works: arr[0] = arr[0] + 5

// Array methods
arr.push(4);                // ✅ Adds an element
arr.pop();                  // ✅ Removes last element
arr[0] = arr[1] * 2;        // ✅ Assignment with expression
```

**⚠️ Sparse Arrays Not Supported:**

JavaScript's sparse arrays (with "holes") are **not** implemented in GoodScript. 
Out-of-bounds writes auto-fill gaps with **default values** (`0` for numbers, 
`false` for booleans, `""` for strings, `null` for objects), not `undefined`.

```typescript
// JavaScript behavior (with holes):
const jsArr = [];
jsArr[5] = 99;
console.log(jsArr);         // [<5 empty items>, 99]
console.log(jsArr[2]);      // undefined
console.log(jsArr.length);  // 6

// GoodScript behavior (dense array):
const gsArr: number[] = [];
gsArr[5] = 99;
console.log(gsArr);         // [0, 0, 0, 0, 0, 99]
console.log(gsArr[2]);      // 0 (default value)
console.log(gsArr.length);  // 6
```

**Rationale:** Sparse arrays complicate memory layout and iterator semantics. 
Dense arrays with default values provide:
- Predictable memory usage (no holes)
- Faster iteration (no hole checking)
- Simpler C++ implementation (contiguous storage)
- Type-safe default values

**Alternative for Sparse Data:** Use `Map<number, T>` for sparse numeric indices:

```typescript
// ❌ Don't use sparse arrays
const sparse: number[] = [];
sparse[1000000] = 1;  // Wastes 4MB+ memory!

// ✅ Use Map for sparse data
const table = new Map<number, number>();
table.set(1000000, 1);  // O(1) space, O(1) lookup
```

**Out-of-Bounds Behavior Summary:**

| Operation | JavaScript | GoodScript | Notes |
|-----------|-----------|------------|-------|
| `arr[999]` read | `undefined` | `0` (default) | Safe, no crash |
| `arr[-1]` read | `undefined` | `0` (default) | Safe, no crash |
| `arr[5] = x` write | Sparse array | Dense array | Auto-fills gaps |
| `arr[-1] = x` write | Adds a property | Stops the program | `Array index must not be negative` |
| Iteration | Skips holes | Iterates all | Includes defaults |

#### When there is nothing to return

As in TypeScript, `m.get(key)` for a missing key and `pop()` or `shift()` on an empty array give `undefined`. Written with `!`, they give the type's default value instead (`0`, `false`, `""`, `null` for objects). Reading past the end of an array also gives the default, and is not `undefined`.

#### Not yet working

These differ from the behavior above or from TypeScript:

- `arr.length = n` and `arr[i]++` do not compile. To shorten an array use `pop`, and write `arr[i] += 1`.
- A compound assignment such as `arr[next()] += 1` is rejected: the index may not contain a call, `++` or `--`.
- Writing into a missing row (`grid[9][0] = 1`) is silently dropped, where TypeScript throws.
- In ownership mode, a `Set<use<T>>` and a map keyed by `use<T>` do not compile.
- `values()` on a set returns a copy, so a loop over it does not see later additions.

### Immutability

GoodScript supports TypeScript's `readonly` modifier for shallow immutability:

```typescript
class Config {
  readonly version: string = "1.0.0";  // Cannot reassign field
  readonly items: string[] = [];       // Cannot reassign array
}

const config = new Config();
config.version = "2.0.0";  // ❌ Error: Cannot assign to readonly property
config.items = [];         // ❌ Error: Cannot assign to readonly property
config.items.push("new");  // ✅ OK: Shallow immutability (array contents mutable)
```

**Deep Immutability**: For truly immutable collections, use TypeScript's readonly utility types:

- `ReadonlyArray<T>` - Immutable array (no push, pop, etc.)
- `ReadonlyMap<K, V>` - Immutable map (no set, delete, etc.)
- `ReadonlySet<T>` - Immutable set (no add, delete, etc.)
- `Readonly<T>` - Makes all properties of T readonly

```typescript
class DeepImmutable {
  readonly items: ReadonlyArray<string>;  // Deep immutability
  readonly config: Readonly<{ port: number }>;
}

const obj = new DeepImmutable();
obj.items.push("new");  // ❌ Error: Property 'push' does not exist on ReadonlyArray
```

These types, and `readonly T[]`, are checked by TypeScript but do not yet compile to C++.

**C++ Mapping**:
- `readonly field: T` → `const T field_` (shallow const)
- `ReadonlyArray<T>` → Custom immutable array wrapper (future)
- `ReadonlyMap<K,V>` → Custom immutable map wrapper (future)

## Language Restrictions ("Good Parts")

GoodScript enforces the following restrictions to maintain static analyzability and compilation safety:

### GS101: No `with` Statement

**Rationale**: The `with` statement creates dynamic scope that cannot be statically analyzed.

```typescript
// ❌ Forbidden
with (obj) {
  x = 1;
}

// ✅ Use explicit property access
obj.x = 1;
```

### GS102: No `eval` or `Function` Constructor

**Rationale**: Dynamic code execution prevents static analysis and poses security risks.

```typescript
// ❌ Forbidden
eval('x + y');
new Function('x', 'y', 'return x + y');

// ✅ Use regular functions
function add(x: number, y: number): number {
  return x + y;
}
```

### GS103: No `arguments` Object

**Rationale**: The `arguments` object is array-like but not a true array, causing confusion.

```typescript
// ❌ Forbidden
function sum() {
  return Array.from(arguments).reduce((a, b) => a + b);
}

// ✅ Use rest parameters
function sum(...numbers: number[]): number {
  return numbers.reduce((a, b) => a + b);
}
```

### GS104: No `for-in` Loops

**Rationale**: `for-in` iterates over prototype chain and is error-prone with arrays.

```typescript
// ❌ Forbidden
for (const key in obj) {
  console.log(obj[key]);
}

// ✅ Use for-of, Object.keys, or Object.entries
for (const [key, value] of Object.entries(obj)) {
  console.log(value);
}
```

### GS105: No `var` Keyword

**Rationale**: `var` has function scope and hoisting behavior that causes bugs.

```typescript
// ❌ Forbidden
var x = 1;

// ✅ Use const or let
const x = 1;
let y = 2;
```

### GS106/GS107: Only `===` and `!==` Equality

**Rationale**: `==` and `!=` perform type coercion, causing unexpected behavior.

```typescript
// ❌ Forbidden
if (x == y) { }
if (x != y) { }

// ✅ Use strict equality
if (x === y) { }
if (x !== y) { }
```

### GS108: No `this` in Function Declarations/Expressions

**Rationale**: `this` binding in functions is confusing and error-prone.

```typescript
// ❌ Forbidden
function getX() {
  return this.x;
}

// ✅ Use methods or arrow functions
class Point {
  getX(): number {
    return this.x;  // ✅ OK in methods
  }
}

const handler = {
  onClick: () => {
    // ✅ OK in arrow functions (lexical this)
  }
};
```

### GS109: No `any` Type

**Rationale**: `any` defeats static type checking.

```typescript
// ❌ Forbidden
let x: any = 42;

// ✅ Use specific types or generics
let x: number = 42;
function identity<T>(value: T): T { return value; }
```

### GS110: No Implicit Truthy/Falsy Coercion

**Rationale**: Implicit boolean conversion is a common source of bugs.

```typescript
// ❌ Forbidden
if (value) { }
if (!value) { }
const result = value || defaultValue;

// ✅ Use explicit boolean checks
if (value !== null && value !== undefined) { }
if (value === null || value === undefined) { }
const result = value ?? defaultValue;  // Nullish coalescing OK
```

**Exceptions**: Explicit boolean expressions are allowed:
```typescript
if (x > 0) { }              // ✅ Comparison
if (flag === true) { }      // ✅ Explicit
if (!!value) { }            // ✅ Explicit conversion
```

### GS111: No `delete` Operator

**Rationale**: Object structure must be static; use `Map` for dynamic data.

```typescript
// ❌ Forbidden
delete obj.property;

// ✅ Use Map for dynamic data
const map = new Map<string, Value>();
map.set('key', value);
map.delete('key');

// ✅ Or use optional fields with undefined
interface Config {
  debug?: boolean;
}
const config: Config = { debug: true };
config.debug = undefined;  // Clear the value
```

### GS112: No Comma Operator

**Rationale**: The comma operator can obscure intent and cause bugs.

```typescript
// ❌ Forbidden
let x = (1, 2, 3);  // x = 3

// ✅ Use separate statements
let a = 1;
let b = 2;
let x = 3;
```

### GS113: No Switch Fallthrough

**Rationale**: Fallthrough is a common source of bugs.

```typescript
// ❌ Forbidden
switch (x) {
  case 1:
    doA();
  case 2:  // Falls through!
    doB();
    break;
}

// ✅ Each case must break, return, or throw
switch (x) {
  case 1:
    doA();
    break;
  case 2:
    doB();
    break;
}
```

### GS115: No `void` Operator

**Rationale**: The `void` operator is obscure; use `undefined` directly.

```typescript
// ❌ Forbidden
const x = void 0;

// ✅ Use undefined directly
const x = undefined;
```

### GS116: No Primitive Wrapper Constructors with `new`

**Rationale**: Wrapper objects (`new String()`, etc.) create confusing object types.

```typescript
// ❌ Forbidden
const s = new String("hello");  // typeof s === "object"
const n = new Number(42);
const b = new Boolean(true);

// ✅ Use primitive values or type conversion
const s = "hello";              // typeof s === "string"
const n = 42;
const str = String(42);         // Type conversion: OK
const num = Number("42");       // Type conversion: OK
```

### GS126: No Prototype Manipulation

**Rationale**: Prototype manipulation breaks static analysis and class structure.

```typescript
// ❌ Forbidden
Array.prototype.myMethod = function() { };
obj.__proto__ = other;

// ✅ Use classes with static structure
class MyArray extends Array<number> {
  myMethod(): void { }
}
```

## Best Practices

### Use `const` by Default

Prefer immutability:
```typescript
const x = 42;           // ✅ Immutable
let y = 0;              // ✅ Only when mutation needed
```

### Explicit Types for Public APIs

```typescript
// ✅ Explicit parameter and return types
export function calculate(input: number): Result {
  const temp = process(input);  // ✅ Type inference OK for locals
  return { value: temp };
}
```

### Prefer `Map` for Dynamic Data

```typescript
// ✅ Use Map for dynamic key-value storage
const cache = new Map<string, Data>();
cache.set(key, value);
cache.delete(key);

// ✅ Use objects for static structure
interface Point { x: number; y: number; }
const p: Point = { x: 1, y: 2 };
```

### Explicit Boolean Checks

```typescript
// ✅ Be explicit about what you're checking
if (value !== null && value !== undefined) { }
if (array.length > 0) { }
if (count === 0) { }
```

### Use Nullish Coalescing

```typescript
// ✅ Prefer ?? over || for default values
const x = value ?? defaultValue;

// ✅ Use optional chaining
const name = user?.profile?.name;
```

## Future Considerations

The following features are under consideration for future versions:

- **Integer arithmetic operations**: Explicit `imul()`, `idiv()` for integer math
- **Operator overloading**: Custom operators for value types
- **Pattern matching**: More expressive switch/case alternatives
- **Effect system**: Track side effects and purity at type level

## Migration from TypeScript

Most TypeScript code requires minimal changes:

1. Replace `var` with `const`/`let`
2. Replace `==`/`!=` with `===`/`!==`
3. Replace `for-in` with `for-of` or `Object.entries()`
4. Add explicit boolean checks instead of truthy/falsy
5. Use `Map` for dynamic object properties
6. Remove `any` types with proper type annotations

## Tooling

- **Compiler**: `gsc` - Compile to C++ or transpile to JavaScript
- **Type Checker**: Built on TypeScript compiler API
- **LSP Support**: Full IDE integration through TypeScript language server
- **Testing**: Standard TypeScript/JavaScript testing frameworks

---

**Last Updated**: December 8, 2025
