/**
 * What the code generator is told of the globals a native program has. Without a
 * declaration nothing made from `process.argv` would have a type. The type check
 * has its own, in check.d.ts, so this file is not part of it.
 */

declare var process: {
  /** As Node lays it out: the program's arguments start at 2 */
  argv: string[];
  exit(code?: number): never;
  exitCode: number;
  cwd(): string;
};
