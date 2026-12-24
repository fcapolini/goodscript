/**
 * A package written in GoodScript says where its source is, in package.json:
 *
 *   "goodscript": { "native": "./native/index-gs.ts" }
 *
 * A native build compiles that source along with the program that imports the package.
 * (Node runs the same import from the package's JavaScript, as it always does.)
 */

import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';

/** The source a bare import is compiled from, if the package it names gives one */
export function nativeSource(specifier: string, from: string): string | undefined {
  if (!/^(@[^/]+\/)?[^./@][^/:]*$/.test(specifier)) return undefined;
  for (let dir = path.dirname(path.resolve(from)); ; dir = path.dirname(dir)) {
    const root = path.join(dir, 'node_modules', specifier);
    const manifest = path.join(root, 'package.json');
    if (fs.existsSync(manifest)) {
      const native = JSON.parse(fs.readFileSync(manifest, 'utf8')).goodscript?.native;
      // (the real path, so that one file reached by two links is one module)
      return typeof native === 'string' ? fs.realpathSync(path.join(root, native)) : undefined;
    }
    if (dir === path.dirname(dir)) return undefined;
  }
}

/** A compiler host that reads an import of such a package as an import of its source */
export function packageHost(options: ts.CompilerOptions, setParentNodes?: boolean): ts.CompilerHost {
  const host = ts.createCompilerHost(options, setParentNodes);
  host.resolveModuleNameLiterals = (literals, containingFile) => literals.map(literal => {
    const source = nativeSource(literal.text, containingFile);
    return source
      ? { resolvedModule: { resolvedFileName: source, extension: ts.Extension.Ts, isExternalLibraryImport: false } }
      : ts.resolveModuleName(literal.text, containingFile, options, host);
  });
  return host;
}
