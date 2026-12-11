/**
 * Ownership wrappers, declared globally.
 *
 * The compiler adds this file to every program, so that annotated values keep
 * their type. It is also part of globals.d.ts.
 */

/**
 * Unique ownership type - exclusive access
 * @see {import('./index.js').own}
 */
type own<T> = T;

/**
 * Shared ownership type - reference counted
 * @see {import('./index.js').share}
 */
type share<T> = T;

/**
 * Borrowed reference type - non-owning pointer
 * @see {import('./index.js').use}
 */
type use<T> = T;
