/**
 * Methods that always give a value where the method they stand for may give none
 *
 * `class A<T> implements Queue<T> { take(): T { ... } }`, where Queue says `take(): T | undefined`: in C++
 * both have to give the same. The method is written as giving `T | undefined` too, and a call that is known
 * to be of it as `a.take()!`, before the program is compiled.
 */

import ts from 'typescript';

type Edit = [number, number, string];

const NOTHING = ts.TypeFlags.Undefined | ts.TypeFlags.Null;

/** Where the parameters of a method end */
function closing(method: ts.MethodDeclaration): number {
  return method.getChildren().find(c => c.kind === ts.SyntaxKind.CloseParenToken)!.getEnd();
}

export function narrowerResultEdits(program: ts.Program): Map<string, Edit[]> {
  const checker = program.getTypeChecker();
  const files = program.getSourceFiles().filter(f => !f.isDeclarationFile);
  const edits = new Map<string, Edit[]>();
  const edit = (node: ts.Node, change: Edit): void => {
    const file = node.getSourceFile();
    edits.set(file.fileName, [...edits.get(file.fileName) ?? [], change]);
  };

  const nothingIn = (type: ts.Type): string | undefined => {
    const found = (type.isUnion() ? type.types : [type]).find(t => t.flags & NOTHING);
    return found && (found.flags & ts.TypeFlags.Null ? 'null' : 'undefined');
  };
  const isNothing = (type: ts.Type): boolean => (type.isUnion() ? type.types : [type]).every(t => t.flags & NOTHING);
  const resultOf = (method: ts.Symbol, at: ts.Node): ts.Type | undefined => {
    const [signature, another] = checker.getTypeOfSymbolAtLocation(method, at).getCallSignatures();
    return signature && !another ? checker.getReturnTypeOfSignature(signature) : undefined;
  };

  /** What the method of that name gives in a class or an interface that a declaration builds on, if that may be nothing */
  const maybeAbove = (declaration: ts.ClassDeclaration | ts.InterfaceDeclaration, name: string): ts.Type | undefined => {
    for (const above of declaration.heritageClauses?.flatMap(c => [...c.types]) ?? []) {
      const type = checker.getTypeAtLocation(above);
      const method = type.getProperty(name);
      const result = method && method.flags & ts.SymbolFlags.Method ? resultOf(method, above) : undefined;
      if (result && nothingIn(result) && !isNothing(result)) return result;
      for (const next of type.symbol?.declarations ?? []) {
        if ((ts.isClassDeclaration(next) || ts.isInterfaceDeclaration(next)) && !next.getSourceFile().isDeclarationFile) {
          const further = maybeAbove(next, name);
          if (further) return further;
        }
      }
    }
    return undefined;
  };

  const widened = new Set<ts.Declaration>();
  const widen = (method: ts.MethodDeclaration): void => {
    const owner = method.parent;
    if (!ts.isClassDeclaration(owner) || method.asteriskToken || !ts.isIdentifier(method.name) ||
        method.modifiers?.some(m => m.kind === ts.SyntaxKind.StaticKeyword || m.kind === ts.SyntaxKind.AsyncKeyword)) return;
    const symbol = checker.getSymbolAtLocation(method.name);
    const result = symbol && resultOf(symbol, method);
    if (!result || nothingIn(result) && !isNothing(result) || result.flags & (ts.TypeFlags.Void | ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) return;
    const above = maybeAbove(owner, method.name.text);
    if (!above) return;
    if (isNothing(result)) {
      // area(): undefined, where another may give a number
      const text = `: ${checker.typeToString(above, method, ts.TypeFormatFlags.NoTruncation)}`;
      const at = method.type ? [method.type.getStart(), method.type.getEnd()] : [closing(method), closing(method)];
      edit(method, [at[0], at[1], method.type ? text.slice(2) : text]);
      return;
    }
    const nothing = nothingIn(above);
    widened.add(method);
    if (method.type) {
      edit(method, [method.type.getStart(), method.type.getStart(), '(']);
      edit(method, [method.type.getEnd(), method.type.getEnd(), `) | ${nothing}`]);
    } else {
      const text = checker.typeToString(checker.getBaseTypeOfLiteralType(result), method, ts.TypeFormatFlags.NoTruncation);
      edit(method, [closing(method), closing(method), `: (${text}) | ${nothing}`]);
    }
  };
  const visitMethods = (node: ts.Node): void => {
    if (ts.isMethodDeclaration(node)) widen(node);
    ts.forEachChild(node, visitMethods);
  };
  files.forEach(visitMethods);
  if (widened.size === 0) return edits;

  const visitCalls = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && !ts.isExpressionStatement(node.parent) && !ts.isOptionalChain(node)) {
      const declaration = checker.getResolvedSignature(node)?.declaration;
      if (declaration && widened.has(declaration as ts.Declaration)) edit(node, [node.getEnd(), node.getEnd(), '!']);
    }
    ts.forEachChild(node, visitCalls);
  };
  files.forEach(visitCalls);
  return edits;
}
