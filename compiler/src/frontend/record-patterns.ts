/**
 * Patterns that take entries out of a record
 *
 * `const { a, b: c = 5 } = record` is written as `const a = record['a']; const c = record['b'] ?? 5;` before
 * the program is compiled, as the entries of a record are looked up.
 */

import ts from 'typescript';

type Edit = [number, number, string];

export function isRecordType(type: ts.Type, checker: ts.TypeChecker): boolean {
  return !type.isUnion() && !!type.getStringIndexType() && type.getProperties().length === 0 && !checker.isArrayType(type);
}

/** The outermost patterns in a name that a record is given to */
export function recordPatterns(name: ts.BindingName, checker: ts.TypeChecker): ts.ObjectBindingPattern[] {
  if (ts.isIdentifier(name)) return [];
  if (ts.isObjectBindingPattern(name) && isRecordType(checker.getTypeAtLocation(name), checker)) return [name];
  return name.elements.flatMap(e => ts.isOmittedExpression(e) ? [] : recordPatterns(e.name, checker));
}

export function recordPatternEdits(program: ts.Program): Map<string, Edit[]> {
  const checker = program.getTypeChecker();
  const edits = new Map<string, Edit[]>();
  for (const file of program.getSourceFiles()) {
    if (file.isDeclarationFile) continue;
    const found: Edit[] = [];
    let count = 0;
    const freshName = (): string => {
      for (;;) {
        const name = `record${count++}`;
        if (!file.text.includes(name)) return name;
      }
    };
    const keyOf = (name: ts.PropertyName): string => ts.isComputedPropertyName(name) ? name.expression.getText(file)
      : ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name) ? JSON.stringify(name.text) : name.getText(file);
    /** All but the entries that are taken by name */
    const others = (source: string, keys: string[]): string =>
      `Object.fromEntries(Object.entries(${source}).filter(entry => ${keys.map(k => `entry[0] !== ${k}`).join(' && ') || 'true'}))`;
    // (read once for each entry, it has to be the same each time)
    const isPlain = (node: ts.Expression, around: ts.Node): boolean => {
      const calls = (n: ts.Node): boolean => ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isAwaitExpression(n) || !!ts.forEachChild(n, c => calls(c) || undefined);
      return ts.isIdentifier(node) && !calls(around);
    };

    /** const { a, ...rest } = r, as a declaration for each */
    const declared = (declaration: ts.VariableDeclaration, start: string): string => {
      const { name, initializer, type } = declaration;
      if (!ts.isObjectBindingPattern(name) || !initializer || recordPatterns(name, checker)[0] !== name) return `${start}${declaration.getText(file)};`;
      const lines: string[] = [];
      let source = initializer.getText(file);
      if (!isPlain(initializer, name)) {
        source = freshName();
        lines.push(`const ${source}${type ? `: ${type.getText(file)}` : ''} = ${initializer.getText(file)};`);
      }
      const keys: string[] = [];
      for (const element of name.elements) {
        const to = element.name.getText(file);
        if (element.dotDotDotToken) {
          lines.push(`${start}${to}: ${checker.typeToString(checker.getTypeAtLocation(name), declaration, ts.TypeFormatFlags.NoTruncation)} = ${others(source, keys)};`);
          continue;
        }
        const key = keyOf(element.propertyName ?? element.name as ts.Identifier);
        keys.push(key);
        lines.push(`${start}${to} = ${source}[${key}]${element.initializer ? ` ?? (${element.initializer.getText(file)})` : ''};`);
      }
      return lines.join(' ');
    };

    /** ({ a, b: o.x } = r) */
    const assigned = (statement: ts.ExpressionStatement): string | undefined => {
      let node = statement.expression;
      while (ts.isParenthesizedExpression(node)) node = node.expression;
      if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.EqualsToken || !ts.isObjectLiteralExpression(node.left) ||
          !isRecordType(checker.getTypeAtLocation(node.right), checker)) return undefined;
      const source = freshName();
      const lines = [`const ${source} = ${node.right.getText(file)};`];
      for (const property of node.left.properties) {
        if (ts.isShorthandPropertyAssignment(property)) {
          const other = property.objectAssignmentInitializer;
          lines.push(`${property.name.text} = ${source}[${keyOf(property.name)}]${other ? ` ?? (${other.getText(file)})` : ''};`);
        } else if (ts.isPropertyAssignment(property) && !ts.isObjectLiteralExpression(property.initializer) && !ts.isArrayLiteralExpression(property.initializer)) {
          const to = property.initializer;
          const other = ts.isBinaryExpression(to) && to.operatorToken.kind === ts.SyntaxKind.EqualsToken ? to : undefined;
          lines.push(`${(other?.left ?? to).getText(file)} = ${source}[${keyOf(property.name)}]${other ? ` ?? (${other.right.getText(file)})` : ''};`);
        } else return undefined;
      }
      return `{ ${lines.join(' ')} }`;
    };

    const visit = (node: ts.Node): void => {
      if (ts.isVariableStatement(node) && node.declarationList.declarations.some(d => recordPatterns(d.name, checker).length > 0)) {
        const { declarations, flags } = node.declarationList;
        const kind = flags & ts.NodeFlags.Const ? 'const' : 'let';
        const start = `${(node.modifiers ?? []).map(m => `${m.getText(file)} `).join('')}${kind} `;
        const own = declarations.some(d => recordPatterns(d.name, checker)[0] === d.name);
        if (own) {
          found.push([node.getStart(file), node.getEnd(), declarations.map(d => declared(d, start)).join(' ')]);
          return;
        }
        // const { x: { a } } = o, where o.x is the record
        const after = namedApart(declarations.flatMap(d => recordPatterns(d.name, checker)), start);
        found.push([node.getEnd(), node.getEnd(), ` ${after}`]);
        return;
      }
      if (ts.isForOfStatement(node) && ts.isVariableDeclarationList(node.initializer)) {
        const patterns = recordPatterns(node.initializer.declarations[0].name, checker);
        if (patterns.length > 0) {
          const start = node.initializer.flags & ts.NodeFlags.Const ? 'const ' : 'let ';
          const { statement } = node;
          const first = namedApart(patterns, start);
          if (ts.isBlock(statement)) found.push([statement.getStart(file) + 1, statement.getStart(file) + 1, ` ${first}`]);
          else found.push([statement.getStart(file), statement.getStart(file), `{ ${first} `], [statement.getEnd(), statement.getEnd(), ' }']);
          visit(node.expression);
          // (what is in the body has its turn when the edits are looked for again)
          return;
        }
      }
      const written = ts.isExpressionStatement(node) ? assigned(node) : undefined;
      if (written) return void found.push([node.getStart(file), node.getEnd(), written]);
      ts.forEachChild(node, visit);
    };
    const namedApart = (patterns: ts.ObjectBindingPattern[], start: string): string => patterns.map(pattern => {
      const name = freshName();
      found.push([pattern.getStart(file), pattern.getEnd(), name]);
      return `${start}${pattern.getText(file)} = ${name};`;
    }).join(' ');
    visit(file);
    if (found.length > 0) edits.set(file.fileName, found);
  }
  return edits;
}
