# GoodScript for VS Code

Shows in the editor what the GoodScript compiler says about your `-gs.ts` files: type errors,
language restrictions, ownership errors and, for a native build, what cannot be compiled yet.

VS Code's own TypeScript support does the rest (completion, go to definition, rename). The
extension has no rules of its own, so what it underlines is what a build reports.

## Requirements

```bash
npm install -g goodscript
```

## How it works

A `-gs.ts` file is checked when it is opened and each time it is saved, with `gsc --noEmit` run
in the file's folder. Nothing is written. Files that it imports are checked with it.

`gsc` reads the nearest `tsconfig.json`, so a project that builds natively says so there:

```json
{
  "goodscript": { "target": "cpp", "memory": "ownership" }
}
```

Without that, a file is checked as a JavaScript build.

## Settings

| Setting | Default | |
|---|---|---|
| `goodscript.compilerPath` | `gsc` | The compiler to run |
| `goodscript.compilerArguments` | `[]` | More options for it, such as `["--gsTarget", "cpp"]` |
| `goodscript.enableValidation` | `true` | Check files with `gsc` |
| `goodscript.validateOnSave` | `true` | Check again on each save |

The command **GoodScript: Validate Current File** checks on demand.

## Limits

- What is checked is the file on disk: unsaved changes are not seen.
- VS Code's TypeScript server reports type errors too, so one can be listed twice.
- A native build stops at the first construct it cannot compile.
