/**
 * A program of several files is compiled as one module. Its files are joined in the order
 * JavaScript runs them (what a file imports comes before it), every reference to an imported
 * name is written as the name of what is imported, and two declarations of one name in
 * different files are told apart. So all that compiles in one file compiles across files.
 *
 * Each file keeps its number of lines, so that a message can still say where something is.
 */

import ts from 'typescript';
import path from 'node:path';
import { renamedTo } from './rename-locals.js';

type Edit = [number, number, string];

/** Where each file of a joined module starts */
export interface Segment {
  line: number;     // the first line of the file in the joined text, from 0
  fileName: string;
}

export interface Bundle {
  program: ts.Program;
  segments: Segment[];  // empty when there was nothing to join
}

export function bundleModules(program: ts.Program): Bundle {
  const files = program.getSourceFiles().filter(f => !f.isDeclarationFile);
  if (files.length < 2) return { program, segments: [] };
  const checker = program.getTypeChecker();
  const own = new Set<ts.SourceFile>(files);

  /** The file of the program a module specifier names */
  const imported = (specifier: ts.Expression | undefined): ts.SourceFile | undefined => {
    const declaration = specifier && checker.getSymbolAtLocation(specifier)?.declarations?.[0];
    return declaration && ts.isSourceFile(declaration) && own.has(declaration) ? declaration : undefined;
  };

  // The order JavaScript runs them in: each after what it imports. An import of types runs nothing
  const order: ts.SourceFile[] = [];
  const seen = new Set<ts.SourceFile>();
  const dependencies = new Set<ts.SourceFile>();
  const walk = (file: ts.SourceFile): void => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const statement of file.statements) {
      if (ts.isImportDeclaration(statement) && !statement.importClause?.isTypeOnly ||
          ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
        const other = imported(statement.moduleSpecifier);
        if (other) {
          dependencies.add(other);
          walk(other);
        }
      }
    }
    order.push(file);
  };
  const roots = program.getRootFileNames().map(name => program.getSourceFile(name)!).filter(f => f && own.has(f));
  for (const file of [...roots, ...files]) walk(file);

  // What each file declares at its top, and the name each is to have in the one module
  const declared = new Map<ts.Declaration, string>();
  const tops: Array<{ declaration: ts.Declaration; name: string; file: ts.SourceFile }> = [];
  const everyName = new Set<string>();
  for (const file of order) {
    const visit = (node: ts.Node): void => {
      if (ts.isIdentifier(node)) everyName.add(node.text);
      ts.forEachChild(node, visit);
    };
    visit(file);
    const note = (declaration: ts.Declaration, name: string): void => {
      tops.push({ declaration, name, file });
    };
    const bindings = (declaration: ts.VariableDeclaration | ts.BindingElement): void => {
      const name = declaration.name;
      if (ts.isIdentifier(name)) return note(declaration, name.text);
      for (const element of name.elements) if (ts.isBindingElement(element)) bindings(element);
    };
    for (const statement of file.statements) {
      if (ts.isVariableStatement(statement)) statement.declarationList.declarations.forEach(bindings);
      else if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
        note(statement, statement.name?.text ?? '');
      } else if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement) ||
                 ts.isEnumDeclaration(statement) || ts.isModuleDeclaration(statement) && ts.isIdentifier(statement.name)) {
        note(statement, (statement.name as ts.Identifier).text);
      }
    }
  }
  const fresh = (name: string): string => {
    let n = 2;
    while (everyName.has(renamedTo(name, n))) n++;
    everyName.add(renamedTo(name, n));
    return renamedTo(name, n);
  };
  // Where an import is written as the name of what it imports, nothing local may have that
  // name: `import { total as t }` inside a function that has a `total` of its own
  const top = new Set<ts.Node>(tops.map(t => t.declaration));
  const local = new Set<string>();
  const exported = new Set<ts.Declaration>();
  for (const file of order) {
    const visit = (node: ts.Node): void => {
      if ((ts.isVariableDeclaration(node) || ts.isBindingElement(node) || ts.isParameter(node) ||
           ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) &&
          !top.has(node) && node.name && ts.isIdentifier(node.name)) local.add(node.name.text);
      ts.forEachChild(node, visit);
    };
    visit(file);
    const module = checker.getSymbolAtLocation(file);
    for (const symbol of module ? checker.getExportsOfModule(module) : []) {
      const meant = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
      for (const declaration of meant.declarations ?? []) exported.add(declaration);
    }
  }
  // (the merged declarations of one file, such as overloads, are one name)
  const holders = new Map<string, ts.SourceFile>();
  const given = new Map<string, string>();
  for (const { declaration, name, file } of tops) {
    if (!name) {
      declared.set(declaration, fresh('gs_default'));
      continue;
    }
    const key = `${file.fileName}\0${name}`;
    let final = given.get(key);
    if (!final) {
      final = holders.has(name) || exported.has(declaration) && local.has(name) ? fresh(name) : name;
      holders.set(name, file);
      given.set(key, final);
    }
    declared.set(declaration, final);
  }

  /** What a name stands for, through imports and exports */
  const meant = (symbol: ts.Symbol | undefined): ts.Symbol | undefined =>
    symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  const finalName = (symbol: ts.Symbol | undefined): string | undefined => {
    for (const declaration of meant(symbol)?.declarations ?? []) {
      const name = declared.get(declaration);
      if (name !== undefined) return name;
    }
    return undefined;
  };
  /** Is it a whole module, as `ns` of `import * as ns`? */
  const isModule = (node: ts.Node): boolean =>
    !!meant(checker.getSymbolAtLocation(node))?.declarations?.some(d => ts.isSourceFile(d) && own.has(d));

  const external = new Map<string, string>();
  const segments: Segment[] = [];
  let joined = '';
  let line = 0;

  for (const file of order) {
    const edits: Edit[] = [];
    const fail = (node: ts.Node, why: string): never => {
      const at = file.getLineAndCharacterOfPosition(node.getStart(file));
      throw new Error(`${file.fileName}:${at.line + 1}:${at.character + 1}: cannot compile \`${node.getText(file).split('\n')[0].slice(0, 60)}\`: ${why}`);
    };
    /** Take the text out, leaving its line breaks */
    const remove = (node: ts.Node) =>
      edits.push([node.getStart(file), node.getEnd(), node.getText(file).replace(/[^\n]/g, '')]);

    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        if (ts.isImportDeclaration(node) && !imported(node.moduleSpecifier)) {
          // from outside the program, such as 'goodscript': kept, once
          external.set(node.getText(file), node.getText(file).replace(/\s+/g, ' '));
        }
        return void remove(node);
      }
      if (ts.isExportAssignment(node)) {
        if (node.isExportEquals) fail(node, 'write `export default`');
        if (ts.isIdentifier(node.expression)) return void remove(node);
        const name = fresh('gs_default');
        declared.set(node, name);
        edits.push([node.getStart(file), node.expression.getStart(file), `const ${name} = `]);
        return void ts.forEachChild(node, visit);
      }
      if (ts.isModifier(node) && node.parent.parent === file &&
          (node.kind === ts.SyntaxKind.ExportKeyword || node.kind === ts.SyntaxKind.DefaultKeyword)) {
        edits.push([node.getStart(file), node.getEnd(), '']);
        return;
      }
      // export default function () {} and class {} are given their names
      if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && !node.name && node.parent === file) {
        const keyword = node.getChildren(file).find(c =>
          c.kind === ts.SyntaxKind.FunctionKeyword || c.kind === ts.SyntaxKind.ClassKeyword);
        if (keyword) edits.push([keyword.getEnd(), keyword.getEnd(), ` ${declared.get(node)}`]);
      }
      // ns.name and ns.Type are the declaration itself
      if (ts.isPropertyAccessExpression(node) && isModule(node.expression) ||
          ts.isQualifiedName(node) && isModule(node.left)) {
        const member = ts.isPropertyAccessExpression(node) ? node.name : node.right;
        // (ns.inner.name, of a module that exports another whole)
        if (!isModule(member)) {
          const name = finalName(checker.getSymbolAtLocation(member));
          if (name === undefined) fail(node, 'this is not a declaration of the module');
          edits.push([node.getStart(file), node.getEnd(), name!]);
          return;
        }
        if (!(ts.isPropertyAccessExpression(node.parent) || ts.isQualifiedName(node.parent))) {
          fail(node, 'a module is not a value: name what you need of it');
        }
        return;
      }
      if (ts.isIdentifier(node)) {
        const parent = node.parent;
        if (isModule(node)) fail(node, 'a module is not a value: name what you need of it');
        if (ts.isShorthandPropertyAssignment(parent) && parent.name === node) {
          const name = finalName(checker.getShorthandAssignmentValueSymbol(parent));
          if (name !== undefined && name !== node.text) edits.push([node.getStart(file), node.getEnd(), `${node.text}: ${name}`]);
          return;
        }
        const name = finalName(checker.getSymbolAtLocation(node));
        if (name === undefined || name === node.text) return;
        // const { a } = o, at the top, where a is another file's too
        const shorthand = ts.isBindingElement(parent) && parent.name === node && !parent.propertyName &&
          ts.isObjectBindingPattern(parent.parent);
        edits.push([node.getStart(file), node.getEnd(), shorthand ? `${node.text}: ${name}` : name]);
        return;
      }
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(file, visit);

    let text = file.text;
    for (const [start, end, replacement] of edits.sort((a, b) => b[0] - a[0] || b[1] - a[1])) {
      text = text.slice(0, start) + replacement + text.slice(end);
    }
    if (!text.endsWith('\n')) text += '\n';
    segments.push({ line, fileName: file.fileName });
    line += text.split('\n').length - 1;
    joined += text;
  }
  // (the imports from outside go last, where they move no line; `export {}` keeps it a module)
  joined += [...external.values()].join('\n') + '\nexport {};\n';

  // The module has the name of the file that is run: one that no other imports
  const entry = roots.find(f => !dependencies.has(f)) ?? roots[0] ?? order[order.length - 1];
  const fileName = path.join(path.dirname(entry.fileName), path.basename(entry.fileName));
  const options = program.getCompilerOptions();
  const host = ts.createCompilerHost(options);
  const original = host.getSourceFile.bind(host);
  host.getSourceFile = (name, languageVersion, ...rest) => {
    if (name === fileName) return ts.createSourceFile(name, joined, languageVersion, true);
    const file = program.getSourceFile(name);
    return file?.isDeclarationFile ? file : original(name, languageVersion, ...rest);
  };
  const declarations = program.getRootFileNames().filter(name => program.getSourceFile(name)?.isDeclarationFile);
  return { program: ts.createProgram([fileName, ...declarations], options, host), segments };
}
