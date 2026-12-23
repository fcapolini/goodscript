/**
 * A class declared inside a function is moved to the module by the compiler, which
 * has one name for each class. Where two of them share a name, or one has the name of
 * something the module declares, every one but the first is given a name of its own
 * in the text, before the program is compiled.
 */

import ts from 'typescript';

/** The edits that give the classes in functions names that are free: file name -> [start, end, name] */
export function localClassRenames(program: ts.Program): Map<string, Array<[number, number, string]>> {
  const checker = program.getTypeChecker();
  const edits = new Map<string, Array<[number, number, string]>>();
  const symbolNames = new Map<ts.Symbol, string>();
  const files = program.getSourceFiles().filter(f => !f.isDeclarationFile);

  // What the modules declare at the top, and every name already in use
  const taken = new Set<string>();
  const renamed: Array<{ name: ts.Identifier; file: ts.SourceFile }> = [];
  const namedDeclaration = (statement: ts.Node): ts.Identifier[] => {
    if ((ts.isClassDeclaration(statement) || ts.isFunctionDeclaration(statement) ||
         ts.isInterfaceDeclaration(statement) || ts.isEnumDeclaration(statement) ||
         ts.isTypeAliasDeclaration(statement)) && statement.name) return [statement.name];
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.map(d => d.name).filter(ts.isIdentifier);
    }
    return [];
  };
  for (const file of files) {
    // The module's own, then those of its namespaces, which the module declares too
    const visitBlock = (statements: readonly ts.Node[], inNamespace: boolean): void => {
      for (const statement of statements) {
        if (ts.isModuleDeclaration(statement) && statement.body && ts.isModuleBlock(statement.body) &&
            !(ts.getCombinedModifierFlags(statement) & ts.ModifierFlags.Ambient)) {
          visitBlock(statement.body.statements, true);
          continue;
        }
        for (const name of namedDeclaration(statement)) {
          if (!inNamespace) taken.add(name.text);
          else renamed.push({ name, file });
        }
      }
    };
    visitBlock(file.statements, false);
    const visit = (node: ts.Node, inFunction: boolean): void => {
      if (ts.isClassDeclaration(node) && node.name && inFunction) renamed.push({ name: node.name, file });
      ts.forEachChild(node, child => visit(child, inFunction || ts.isFunctionLike(node)));
    };
    visit(file, false);
  }
  const everyName = new Set<string>(taken);
  for (const { name } of renamed) everyName.add(name.text);

  const used = new Set<string>(taken);
  for (const { name: identifier } of renamed) {
    const name = identifier.text;
    // (an overload or a merged declaration has the same name and the same symbol: one name)
    const symbol = checker.getSymbolAtLocation(identifier);
    if (symbol && symbolNames.has(symbol)) continue;
    if (!used.has(name)) {
      used.add(name);
      if (symbol) symbolNames.set(symbol, name);
      continue;
    }
    if (!symbol) continue;
    let n = 2;
    while (everyName.has(`${name}_${n}`)) n++;
    const fresh = `${name}_${n}`;
    everyName.add(fresh);
    used.add(fresh);
    symbolNames.set(symbol, fresh);

    for (const other of files) {
      const visit = (child: ts.Node): void => {
        if (ts.isIdentifier(child) && child.text === name && checker.getSymbolAtLocation(child) === symbol) {
          const list = edits.get(other.fileName) ?? [];
          list.push([child.getStart(other), child.getEnd(), fresh]);
          edits.set(other.fileName, list);
        }
        ts.forEachChild(child, visit);
      };
      visit(other);
    }
  }
  // const id = setInterval(() => clearInterval(id), 5): a function that uses the variable it is
  // the value of cannot be written in C++, which has no name yet. The variable is declared first,
  // and then given its value, which is what the function sees.
  for (const file of files) {
    const visit = (node: ts.Node): void => {
      if (ts.isVariableDeclarationList(node) && (node.flags & ts.NodeFlags.Const) && node.declarations.length === 1 &&
          ts.isVariableStatement(node.parent)) {
        const [declaration] = node.declarations;
        if (ts.isIdentifier(declaration.name) && declaration.initializer && !declaration.type) {
          const symbol = checker.getSymbolAtLocation(declaration.name);
          // (TypeScript gives such a variable the type any, as it cannot say it: a timer is a number)
          const initializer = declaration.initializer;
          const timer = ts.isCallExpression(initializer) && ts.isIdentifier(initializer.expression) &&
            ['setTimeout', 'setInterval'].includes(initializer.expression.text);
          const said = checker.typeToString(checker.getBaseTypeOfLiteralType(checker.getTypeAtLocation(declaration.name)));
          const text = timer ? 'number' : said;
          const start: Record<string, string> = { number: '0', string: '""', boolean: 'false' };
          let inside = false;
          const search = (child: ts.Node, nested: boolean): void => {
            if (ts.isIdentifier(child) && nested && child.text === declaration.name.getText(file) &&
                checker.getSymbolAtLocation(child) === symbol) inside = true;
            ts.forEachChild(child, c => search(c, nested || ts.isFunctionLike(c)));
          };
          search(declaration.initializer, false);
          if (inside && symbol && text in start) {
            const list = edits.get(file.fileName) ?? [];
            list.push([node.getStart(file), node.getStart(file) + 5, 'let']);
            list.push([declaration.name.getEnd(), declaration.initializer.getStart(file),
              `: ${text} = ${start[text]}; ${declaration.name.text} = `]);
            edits.set(file.fileName, list);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }

  // A private name (#x) is a name like any other once the # is gone
  for (const file of files) {
    const visit = (node: ts.Node): void => {
      if (ts.isPrivateIdentifier(node)) {
        const list = edits.get(file.fileName) ?? [];
        list.push([node.getStart(file), node.getEnd(), `private_${node.text.slice(1)}`]);
        edits.set(file.fileName, list);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return edits;
}

/** The text with the edits made, the last ones first so that the places stay right */
export function applyRenames(text: string, edits: Array<[number, number, string]>): string {
  let result = text;
  for (const [start, end, name] of [...edits].sort((a, b) => b[0] - a[0])) {
    result = result.slice(0, start) + name + result.slice(end);
  }
  return result;
}

/** Is an object literal written where a shape or a record is asked for? (`object` and `any` ask for neither) */
export function saysWhatItIs(checker: ts.TypeChecker, node: ts.ObjectLiteralExpression): boolean {
  const contextual = checker.getContextualType(node);
  if (!contextual) return false;
  const wanted = checker.getNonNullableType(contextual);
  return wanted.getProperties().length > 0 || !!wanted.getStringIndexType();
}

/**
 * { ...record, name: v } keeps the record's entries, so it is a record; TypeScript lists only
 * `name` and forgets the rest. Where nothing else says what it is, say so: `as Record<...>`
 */
export function recordSpreadEdits(program: ts.Program): Map<string, Array<[number, number, string]>> {
  const checker = program.getTypeChecker();
  const edits = new Map<string, Array<[number, number, string]>>();
  for (const file of program.getSourceFiles()) {
    if (file.isDeclarationFile) continue;
    const found: Array<[number, number, string]> = [];
    const visit = (node: ts.Node): void => {
      ts.forEachChild(node, visit);
      if (!ts.isObjectLiteralExpression(node) || saysWhatItIs(checker, node)) return;
      const spread = node.properties.filter(ts.isSpreadAssignment)
        .map(p => checker.getTypeAtLocation(p.expression))
        .find(t => t.getStringIndexType() && t.getProperties().length === 0);
      const made = checker.getTypeAtLocation(node);
      if (!spread || made.getStringIndexType()) return;
      const value = spread.getStringIndexType()!;
      if (!made.getProperties().every(p => checker.isTypeAssignableTo(checker.getTypeOfSymbolAtLocation(p, node), value))) return;
      const written = checker.typeToString(spread, node, ts.TypeFormatFlags.NoTruncation);
      found.push([node.getStart(), node.getStart(), '('], [node.getEnd(), node.getEnd(), ` as ${written})`]);
    };
    visit(file);
    if (found.length > 0) edits.set(file.fileName, found);
  }
  return edits;
}

/**
 * r.name of a record is r["name"]: the entry at that key, which is how it is read and written.
 * (A record is what has only an index signature, or what `{ ...record, name }` makes)
 */
export function recordReadEdits(program: ts.Program): Map<string, Array<[number, number, string]>> {
  const checker = program.getTypeChecker();
  const edits = new Map<string, Array<[number, number, string]>>();
  for (const file of program.getSourceFiles()) {
    if (file.isDeclarationFile) continue;
    const found: Array<[number, number, string]> = [];
    const visit = (node: ts.Node): void => {
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name)) {
        const type = checker.getNonNullableType(checker.getTypeAtLocation(node.expression));
        const record = !!type.getStringIndexType() && !checker.isArrayType(type) &&
          !(type.flags & ts.TypeFlags.StringLike) &&
          (type.getProperties().length === 0 || !!(type.symbol?.flags! & ts.SymbolFlags.ObjectLiteral));
        const called = ts.isCallExpression(node.parent) && node.parent.expression === node;
        if (record && !(called && ['toString', 'valueOf', 'hasOwnProperty'].includes(node.name.text))) {
          const open = node.questionDotToken ? '?.[' : '[';
          found.push([node.expression.getEnd(), node.getEnd(), `${open}${JSON.stringify(node.name.text)}]`]);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    if (found.length > 0) edits.set(file.fileName, found);
  }
  return edits;
}

/** The program, or another with the same files where the classes in functions have names that are free */
export function withLocalClassesRenamed(program: ts.Program): ts.Program {
  return withEdits(program, localClassRenames(program));
}

/** The program, or another with the edits made in its files */
export function withEdits(program: ts.Program, edits: Map<string, Array<[number, number, string]>>): ts.Program {
  if (edits.size === 0) return program;
  const options = program.getCompilerOptions();
  const host = ts.createCompilerHost(options);
  const original = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, languageVersion, ...rest) => {
    const file = program.getSourceFile(fileName);
    const changes = edits.get(fileName);
    if (file && changes) {
      return ts.createSourceFile(fileName, applyRenames(file.text, changes), languageVersion, true);
    }
    // A file that was given as text, not read from disk, is taken as it was
    return file && !file.isDeclarationFile ? file : original(fileName, languageVersion, ...rest);
  };
  return ts.createProgram(program.getRootFileNames(), options, host);
}
