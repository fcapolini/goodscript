/**
 * GoodScript Type Definitions
 * 
 * Core type aliases for GoodScript's ownership system and integer types.
 * Import these types in your -gs.ts files for type-safe GoodScript code.
 * 
 * @example
 * ```typescript
 * import type { own, share, use, integer, integer53 } from 'goodscript';
 * 
 * function fibonacci(n: integer): integer {
 *   if (n <= 1) return n;
 *   return fibonacci(n - 1) + fibonacci(n - 2);
 * }
 * 
 * class Node {
 *   value: integer;
 *   next: share<Node> | null;
 * }
 * ```
 */

/**
 * Unique ownership type - the one owner of an object
 * 
 * In C++ mode: Compiles to gs::shared_ptr<T> (ownership mode) or T* (GC mode)
 * In JS/TS mode: Type alias for T
 * 
 * An own<T> can be borrowed or referred to with use<T>, but not copied into
 * another own<T> or share<T>.
 * 
 * @example
 * ```typescript
 * class Order {
 *   items: own<Item>[] = [];
 * }
 * order.items.push(new Item());
 * ```
 */
export type own<T> = T;

/**
 * Shared ownership type - reference counted
 * 
 * In C++ mode: Compiles to gs::shared_ptr<T> (ownership mode) or T* (GC mode)
 * In JS/TS mode: Type alias for T
 * 
 * Use `share<T>` when:
 * - Multiple references need to access the same data
 * - Lifetime is shared between multiple owners
 * 
 * Note: In ownership mode, no ownership cycle may include a `share<T>`.
 * 
 * @example
 * ```typescript
 * let config: share<Config> = getConfig();
 * // Multiple references can share ownership
 * ```
 */
export type share<T> = T;

/**
 * Borrowed reference type - does not keep its target alive
 * 
 * In C++ mode: Compiles to gs::weak_ptr<T> (ownership mode) or T* (GC mode)
 * In JS/TS mode: Type alias for T
 * 
 * Use `use<T>` when:
 * - A field refers back to a parent or sideways to an object owned elsewhere
 * - You need access without ownership
 * 
 * In ownership mode, reading a use<T> after its target was destroyed is an
 * error at runtime.
 * 
 * @example
 * ```typescript
 * class Child {
 *   parent: use<Parent> | null = null;
 * }
 * ```
 */
export type use<T> = T;

/**
 * 32-bit signed integer type
 * 
 * In C++ mode: Compiles to int32_t
 * In JS/TS mode: Type alias for number (semantics not enforced)
 * 
 * Range: -2,147,483,648 to 2,147,483,647
 * 
 * Use `integer` when:
 * - You need integer arithmetic (no fractional values)
 * - Values fit within 32-bit range
 * - Performance is important (smaller than number/double)
 * 
 * @example
 * ```typescript
 * let count: integer = 42;
 * let index: integer = 0;
 * ```
 */
export type integer = number;

/**
 * 53-bit signed integer type (JavaScript safe integer range)
 * 
 * In C++ mode: Compiles to int64_t
 * In JS/TS mode: Type alias for number (semantics not enforced)
 * 
 * Range: -9,007,199,254,740,991 to 9,007,199,254,740,991 (Number.MAX_SAFE_INTEGER)
 * 
 * Use `integer53` when:
 * - You need integers larger than 32-bit but within JS safe range
 * - Cross-platform compatibility with JavaScript is important
 * - Values exceed integer range but don't need BigInt
 * 
 * Note: For values beyond this range, use BigInt explicitly.
 * 
 * @example
 * ```typescript
 * let timestamp: integer53 = Date.now();
 * let id: integer53 = 9007199254740991;
 * ```
 */
export type integer53 = number;

// Re-export runtime type definitions
export * from './runtime.js';
