/**
 * The globals a native program has without importing them. The type check reads this, and
 * so does code generation, which would otherwise know nothing of what `FileSystem.readText`
 * or `process.argv` give. Neither has the browser's globals.
 *
 * A program that declares one of these names itself gets its own declaration.
 */

declare const console: typeof import('./runtime.js').console;
// (what a native program has of Node's)
declare const process: {
  /** As Node lays it out: the program's arguments start at 2 */
  argv: string[];
  exit(code?: number): never;
  exitCode: number;
  cwd(): string;
};

declare const FileSystem: typeof import('./runtime.js').FileSystem;
declare const FileSystemAsync: typeof import('./runtime.js').FileSystemAsync;
declare const HTTP: typeof import('./runtime.js').HTTP;
declare const HTTPAsync: typeof import('./runtime.js').HTTPAsync;
declare const FileType: typeof import('./runtime.js').FileType;
type FileType = import('./runtime.js').FileType;
type FileStat = import('./runtime.js').FileStat;
type HttpOptions = import('./runtime.js').HttpOptions;
type HttpResponse = import('./runtime.js').HttpResponse;

declare function setTimeout(callback: () => void, milliseconds: number): number;
declare function setInterval(callback: () => void, milliseconds: number): number;
declare function clearTimeout(id: number | undefined): void;
declare function clearInterval(id: number | undefined): void;
