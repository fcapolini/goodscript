# GoodScript 0.15.0

Native compilation (`gsc --gsTarget cpp`) now handles much more ordinary TypeScript: programs of
several files, the `@goodscript/*` libraries, promises, unions, regular expressions, generics and more.

## Security: upgrade if a program makes `https` requests

In 0.14.1, a program built in GC mode (the default) sent the requests of `HTTP.syncFetch`,
`HTTP.post`, `HTTPAsync.fetch` and `HTTPAsync.post` **unencrypted**, even for an `https` URL.
`HTTP.post` sent its body in the clear to port 80. Rebuild such programs with 0.15.0, and treat
anything they sent (passwords, tokens) as exposed.

## New in native programs

- **Several files.** Imports between your own files compile.
- **Libraries.** `@goodscript/core`, `io`, `json` and `http` compile natively.
- **Async.** An event loop with `then`, `catch`, `finally`, `new Promise`, `Promise.all`, `race`,
  `any`, `allSettled`, timers, async generators and `for await`.
- **Types.** Union types with narrowing, generic functions and classes, tuples, enums, records and
  index signatures, `object`, self-referencing types such as trees, `bigint`, `Date`, `RegExp`,
  `Error` subclasses.
- **Syntax.** Destructuring, spread, rest and default parameters, `??`, `?.`, generators,
  accessors, static members, namespaces, labels, `switch` on strings.
- **Behaviour closer to Node.** `console.log` lays out values as Node does, strings are UTF-16,
  truthiness follows JavaScript, and many missing values now read as `undefined`.
- **`process`.** `argv`, `exit`, `exitCode` and `cwd()`.
- **Cross-compiling** with `--gsTriple` now works.

## Changes that may affect existing programs

- A read through `use<T>` must be conditional (`x?.field`, or inside `if (x)`). This is the new
  error `GS307` in ownership mode, and a warning in GC mode.
- Targets using the MSVC ABI are refused. Use the matching `-gnu` target.
- WebAssembly targets are refused.
- Response header names from the runtime's `HTTP` calls are now lower case.
- Ownership mode no longer needs libcurl.
- HTTPS needs OpenSSL on the machine that builds the program. Without it the program still builds,
  `gsc` warns, and an `https` request fails.

## Platforms

| `--gsTriple` | GC mode | Ownership mode |
|---|---|---|
| Linux x86-64 and arm64, glibc and musl | yes | yes |
| macOS x86-64 and arm64 | yes, when building on a Mac | yes |
| Windows x86-64 (`x86_64-windows-gnu`) | no | experimental |

Windows binaries build but have not been run. On Windows, pass `--gsMemory ownership`.

## Where it differs from Node

The ones most likely to matter:

- A plain object (not of a class) is copied when assigned, not shared.
- `null` and `undefined` are one value.
- A missing array element can read as `0`, `""` or `false`.

The full list is in
[JS-INCOMPATIBILITIES.md](https://github.com/fcapolini/goodscript/blob/v0.15.0/notes/JS-INCOMPATIBILITIES.md).

## Known limits

- Ownership mode refuses some common code, such as `this.items.push(item)` where `item` is a
  parameter. Copy it (`{ ...item }`) or declare the parameter `own<T>`.
- `@goodscript/http` has no `fetchJson`, and `@goodscript/io` no `readBytes` or `writeBytes`, in
  native programs.
- `process.env` is not supported.
- `gsc` watch mode is not implemented.
