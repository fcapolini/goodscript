/**
 * Parser
 * 
 * Wrapper around TypeScript compiler API
 */

import ts from 'typescript';
import { fileURLToPath } from 'node:url';

/**
 * Declares own<T>, share<T> and use<T>. Every program must include it, or
 * annotated values type-check as unknown.
 *
 * integer and integer53 are deliberately left out: lowering recognizes them by
 * name, and declaring them as aliases of number would erase them.
 */
export const OWNERSHIP_TYPES = fileURLToPath(new URL('../../types/wrappers.d.ts', import.meta.url));

/** Added to a program compiled to native code */
export const NATIVE_TYPES = fileURLToPath(new URL('../../types/native.d.ts', import.meta.url));

export class Parser {
  parse(fileName: string, content: string): ts.SourceFile {
    return ts.createSourceFile(
      fileName,
      content,
      ts.ScriptTarget.ES2023,
      true // setParentNodes
    );
  }

  createProgram(files: Map<string, string>): ts.Program {
    const sourceFiles = new Map<string, ts.SourceFile>();
    
    for (const [fileName, content] of files) {
      sourceFiles.set(fileName, this.parse(fileName, content));
    }
    sourceFiles.set(OWNERSHIP_TYPES, this.parse(OWNERSHIP_TYPES, ts.sys.readFile(OWNERSHIP_TYPES)!));

    const host: ts.CompilerHost = {
      getSourceFile: (fileName) => sourceFiles.get(fileName),
      writeFile: () => {},
      getCurrentDirectory: () => '',
      getDirectories: () => [],
      fileExists: () => true,
      readFile: () => '',
      getCanonicalFileName: (fileName) => fileName,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => '\n',
      getDefaultLibFileName: () => 'lib.d.ts',
    };

    return ts.createProgram(
      Array.from(sourceFiles.keys()),
      {
        target: ts.ScriptTarget.ES2023,
        module: ts.ModuleKind.ES2022,
        strict: true,
      },
      host
    );
  }
}
