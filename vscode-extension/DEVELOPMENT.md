# Developing the extension

This folder is not part of the pnpm workspace; it uses npm.

```bash
cd vscode-extension
npm install
npm run compile
```

Open the folder in VS Code and press F5 to try it in an Extension Development Host.

`npm run package` makes a `.vsix`, installed with `code --install-extension <file>`.

- `src/extension.ts` runs `gsc` and shows the results
- `src/diagnostics.ts` reads `gsc`'s output. `compiler/test/vscode-diagnostics-cli.test.ts`
  checks it against the compiler's, so a change of format fails there
