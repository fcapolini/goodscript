/**
 * Functions and methods with several signatures
 *
 * `get(k: 'n'): number; get(k: 's'): string; get(k: string): number | string { ... }` is one function, the
 * last. The signatures before it are taken out, and a call that one of them says more of is written as
 * `(get('n') as number)`, before the program is compiled. Those of an interface become one that allows for all.
 */

import ts from 'typescript';

type Edit = [number, number, string];
type Overloaded = ts.FunctionDeclaration | ts.MethodDeclaration | ts.ConstructorDeclaration;

const isOverloaded = (node: ts.Node): node is Overloaded =>
  ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node);

/** The one with a body, of the signature of a function that has several */
function implementation(signature: ts.Node | undefined, checker: ts.TypeChecker): Overloaded | undefined {
  if (!signature || !isOverloaded(signature) || signature.body) return undefined;
  if (ts.isConstructorDeclaration(signature)) return signature.parent.members.find((m): m is ts.ConstructorDeclaration => ts.isConstructorDeclaration(m) && !!m.body);
  const symbol = signature.name && checker.getSymbolAtLocation(signature.name);
  return symbol?.declarations?.find((d): d is Overloaded => isOverloaded(d) && !!d.body);
}

type Asked = ts.MethodSignature | ts.MethodDeclaration;

/** The signatures of a method of an interface, or of an abstract one, that has several and nothing that does it */
function asked(method: Asked, checker: ts.TypeChecker): Asked[] | undefined {
  const all = checker.getSymbolAtLocation(method.name)?.declarations ?? [];
  const group = all.filter((d): d is Asked => (ts.isMethodSignature(d) || ts.isMethodDeclaration(d)) && d.parent === method.parent);
  const isPlain = (m: Asked) => !(m as ts.MethodDeclaration).body && !m.typeParameters && !m.questionToken &&
    m.parameters.every(p => ts.isIdentifier(p.name) && !p.dotDotDotToken) && !m.getSourceFile().isDeclarationFile;
  return group.length > 1 && group.length === all.length && group.every(isPlain) ? group : undefined;
}

export function overloadEdits(program: ts.Program): Map<string, Edit[]> {
  const checker = program.getTypeChecker();
  const edits = new Map<string, Edit[]>();
  const print = (type: ts.Type, at: ts.Node): string =>
    checker.typeToString(checker.getBaseTypeOfLiteralType(type), at, ts.TypeFormatFlags.NoTruncation);

  const either = (types: ts.Type[], at: ts.Node): string => {
    const texts = [...new Set(types.map(t => print(t, at)))];
    return texts.length === 1 ? texts[0] : texts.map(t => /=>/.test(t) ? `(${t})` : t).join(' | ');
  };
  const results = (group: Asked[]): string =>
    either(group.map(m => checker.getReturnTypeOfSignature(checker.getSignatureFromDeclaration(m)!)), group[0]);

  /** get(k: 'n'): number; get(k: 's'): string of an interface, as the one that a class has for both */
  const merged = (group: Asked[]): string => {
    const [first] = group;
    const count = Math.max(...group.map(m => m.parameters.length));
    const required = Math.min(...group.map(m => m.parameters.filter(p => !p.questionToken && !p.initializer).length));
    const params = Array.from({ length: count }, (_, i) => {
      const at = group.flatMap(m => m.parameters[i] ? [m.parameters[i]] : []);
      return `${at[0].name.getText()}${i < required ? '' : '?'}: ${either(at.map(p => checker.getTypeAtLocation(p)), first)}`;
    });
    const modifiers = ts.isMethodDeclaration(first) ? (first.modifiers ?? []).map(m => `${m.getText()} `).join('') : '';
    return `${modifiers}${first.name.getText()}(${params.join(', ')}): ${results(group)};`;
  };

  for (const file of program.getSourceFiles()) {
    if (file.isDeclarationFile) continue;
    const found: Edit[] = [];
    const visit = (node: ts.Node): void => {
      if (implementation(node, checker)) {
        found.push([node.getStart(file), node.getEnd(), '']);
        return;
      }
      const group = ts.isMethodSignature(node) || ts.isMethodDeclaration(node) ? asked(node, checker) : undefined;
      if (group) {
        found.push([node.getStart(file), node.getEnd(), node === group[0] ? merged(group) : '']);
        return;
      }
      if (ts.isCallExpression(node)) {
        const whole = implementation(checker.getResolvedSignature(node)?.declaration, checker);
        const signature = whole && checker.getSignatureFromDeclaration(whole);
        if (signature) retype(node, print(checker.getReturnTypeOfSignature(signature), node));
        const declaration = checker.getResolvedSignature(node)?.declaration;
        const group = declaration && (ts.isMethodSignature(declaration) || ts.isMethodDeclaration(declaration)) ? asked(declaration, checker) : undefined;
        if (group) retype(node, results(group));
      }
      ts.forEachChild(node, visit);
    };
    /** A call of a function that gives more types than are known to come of this one */
    const retype = (call: ts.CallExpression, given: string): void => {
      let place: ts.Expression = call;
      while (ts.isParenthesizedExpression(place.parent)) place = place.parent;
      const isAwaited = ts.isAwaitExpression(place.parent);
      if (isAwaited) place = place.parent as ts.AwaitExpression;
      if (ts.isExpressionStatement(place.parent) || ts.isVoidExpression(place.parent)) return;
      const known = checker.getTypeAtLocation(place);
      if (known.flags & (ts.TypeFlags.Void | ts.TypeFlags.Never)) return;
      if (print(known, place) === (isAwaited ? given.replace(/^Promise<(.*)>$/, '$1') : given)) return;
      // (after a line with no semicolon, a parenthesis would call what is there)
      const statement = ts.findAncestor(place, ts.isStatement);
      const isFirst = !!statement && ts.isExpressionStatement(statement) && statement.getStart(file) === place.getStart(file) &&
        (ts.isBlock(statement.parent) || ts.isSourceFile(statement.parent) || ts.isCaseOrDefaultClause(statement.parent));
      found.push([place.getStart(file), place.getStart(file), isFirst ? ';(' : '('], [place.getEnd(), place.getEnd(), ` as ${print(known, place)})`]);
    };
    visit(file);
    if (found.length > 0) edits.set(file.fileName, found);
  }
  return edits;
}
