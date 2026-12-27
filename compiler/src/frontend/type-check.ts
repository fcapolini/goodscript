/**
 * TypeScript's own type errors, for builds that do not emit through tsc
 */

import ts from 'typescript';
import { fileURLToPath } from 'node:url';
import { packageHost } from './packages.js';
import { NATIVE_TYPES } from './parser.js';

const CHECK_TYPES = fileURLToPath(new URL('../../types/check.d.ts', import.meta.url));
const GOODSCRIPT_TYPES = fileURLToPath(new URL('../../types/index.d.ts', import.meta.url));

/**
 * Check the program's own source files. The check has a program of its own: it
 * declares names that code generation must not see, and leaves out the browser's
 * globals, which a native program neither has nor should clash with.
 */
export function checkedProgram(program: ts.Program): ts.Program {
  const options: ts.CompilerOptions = {
    ...program.getCompilerOptions(),
    strictNullChecks: true,
    noImplicitAny: false,
    lib: ['lib.es2023.d.ts'],
    types: [],
    skipLibCheck: true,
    noEmit: true,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    paths: { goodscript: [GOODSCRIPT_TYPES] },
  };
  return ts.createProgram(
    [...program.getRootFileNames().filter(name => name !== NATIVE_TYPES), NATIVE_TYPES, CHECK_TYPES], options,
    hostWithout(declaredBy(program), options)
  );
}

export function checkTypes(checked: ts.Program): readonly ts.Diagnostic[] {
  return checked.getSourceFiles()
    .filter(file => !file.isDeclarationFile && !checked.isSourceFileFromExternalLibrary(file))
    .flatMap(file => [
      ...checked.getSyntacticDiagnostics(file),
      ...checked.getSemanticDiagnostics(file),
    ]);
}

/** The names a statement declares at the top level of its file */
function namesOf(statement: ts.Statement): string[] {
  const names = ts.isVariableStatement(statement)
    ? statement.declarationList.declarations.map(d => d.name)
    : [(statement as ts.DeclarationStatement).name];
  // The program's files have no parent pointers, which getText() needs
  return names.flatMap(name => name && ts.isIdentifier(name) ? [name.text] : []);
}

function declaredBy(program: ts.Program): Set<string> {
  // Its own files only: library typings it happens to load do not count
  return new Set(program.getRootFileNames()
    .filter(name => name !== NATIVE_TYPES)
    .flatMap(name => program.getSourceFile(name)?.statements.flatMap(namesOf) ?? []));
}

/** Reads CHECK_TYPES and NATIVE_TYPES leaving out what the program declares for itself */
function hostWithout(names: Set<string>, options: ts.CompilerOptions): ts.CompilerHost {
  const host = packageHost(options, true);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, version, ...rest) => {
    if (fileName !== CHECK_TYPES && fileName !== NATIVE_TYPES) return read(fileName, version, ...rest);
    const all = ts.createSourceFile(fileName, ts.sys.readFile(fileName)!, version, true);
    const kept = all.statements.filter(s => !namesOf(s).some(name => names.has(name)));
    return ts.createSourceFile(fileName, kept.map(s => s.getText()).join('\n'), version, true);
  };
  return host;
}
