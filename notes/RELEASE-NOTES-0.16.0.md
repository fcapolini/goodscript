# GoodScript 0.16.0

Native programs built in GC mode now free memory. They did not before, so rebuild any that run for
long or allocate much.

## GC mode now collects garbage

Up to 0.15.2, a program built in GC mode (`gsc --gsTarget cpp`, the default memory mode) never gave
memory back. Strings and arrays ran out at 512 MB, ending the program with `std::bad_alloc`, and
instances of classes were never freed.

The collector is now the [Boehm collector](https://github.com/bdwgc/bdwgc), in place of MPS. It is
bundled with `gsc` as before, so there is nothing to install, and nothing to change in your code.

| Test program, peak memory | 0.15.2 | 0.16.0 |
|---|---|---|
| Building and discarding binary trees | 137 MB | 13 MB |
| Splitting and joining text | 239 MB | 10 MB |

There is no longer a fixed limit on memory in GC mode. The collector is conservative: now and then
it may keep an object that is no longer used, because some number looks like its address.

Ownership mode is not affected.

## New in native programs

- **`ArrayLike<T>`**, taking an array or a string.
- **`Iterable<T>`**, taking an array, set, map, string, generator or an instance of a class with
  `*[Symbol.iterator]()`.
- **`FileSystem.readBytes`** now gives bytes a program can read and pass to `writeBytes`. Creating or
  changing a `Uint8Array` is not supported yet, and is refused.
- **Options of `HTTP.syncFetch` and `HTTPAsync.fetch`**: `method`, `headers`, `body` and `timeout`.

## Fixed

- `if (e instanceof Error)`, and conditions using `in`, were refused as truthiness checks (`GS110`).
- `FileSystem.mkdir(path, true)` left a directory that could not be used. The second argument now
  says whether to create the parent directories, as its type does.
- In a native build, reading what `FileSystem` or `HTTP` returned could fail in the C++ compiler.
- In a native build, `?.` failed in the C++ compiler on a value already checked for `null`, and on
  an array or string that cannot be `null`.

## VS Code extension

[GoodScript for VS Code](https://marketplace.visualstudio.com/items?itemName=goodscript.goodscript)
0.16.0 shows what `gsc --noEmit` reports, so it agrees with the compiler, and no longer has rules of
its own. It needs `gsc` installed (`npm install -g goodscript`): update both.

## Where it differs from Node

`ArrayLike` and `Iterable` take fewer kinds of value than in TypeScript. For example, an object
made by hand, such as `{ length: 1, 0: 'a' }`, is not an `ArrayLike`. The full list is in
[JS-INCOMPATIBILITIES.md](https://github.com/fcapolini/goodscript/blob/v0.16.0/notes/JS-INCOMPATIBILITIES.md).

## Platforms

The same as in 0.15.x: GC mode is available for Linux and, when building on a Mac, for macOS. On
Windows, pass `--gsMemory ownership`.
