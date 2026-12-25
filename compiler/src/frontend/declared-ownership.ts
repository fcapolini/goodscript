/**
 * Ownership of an expression, taken from declarations
 *
 * own<T>, share<T> and use<T> are transparent aliases, so the type checker
 * erases them from the types of expressions. This follows an expression back to
 * the declaration it gets its value from, and copies the ownership written
 * there onto the type the checker inferred.
 */

import ts from 'typescript';
import { IRType, PrimitiveType, Ownership } from '../ir/types.js';

/** Container methods that hand back a stored element */
const ELEMENT_METHODS = new Set(['get', 'pop', 'shift', 'find', 'findLast', 'at']);

export class DeclaredOwnership {
  constructor(
    private checker: ts.TypeChecker,
    private lowerTypeNode: (node: ts.TypeNode, sourceFile: ts.SourceFile) => IRType
  ) {}

  /** The inferred type, with the ownership its value was declared with */
  apply(inferred: IRType, node: ts.Node): IRType {
    const declared = this.declaredType(node, new Set());
    return declared ? overlay(inferred, declared) : inferred;
  }

  private declaredType(node: ts.Node, seen: Set<ts.Node>): IRType | undefined {
    if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) ||
        ts.isSatisfiesExpression(node)) {
      return this.declaredType(node.expression, seen);
    }
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
      // An assertion that names no ownership keeps what the value has
      return /\b(own|share|use)</.test(node.type.getText())
        ? this.read(node.type)
        : this.declaredType(node.expression, seen) ??
          (ts.isConstTypeReference(node.type) ? undefined : this.read(node.type));
    }
    if (ts.isAwaitExpression(node)) {
      const type = this.declaredType(node.expression, seen);
      return type?.kind === 'promise' ? type.resultType : type;
    }
    if (ts.isConditionalExpression(node)) {
      return this.declaredType(node.whenTrue, seen) ?? this.declaredType(node.whenFalse, seen);
    }
    if (ts.isElementAccessExpression(node)) {
      return elementOf(this.declaredType(node.expression, seen));
    }
    if (ts.isCallExpression(node)) return this.resultOf(node, seen);
    if (ts.isNewExpression(node)) return this.containerOf(node);
    if (ts.isPropertyAccessExpression(node)) return this.ofSymbol(node.name, seen);
    if (ts.isIdentifier(node)) return this.ofSymbol(node, seen);
    return undefined;
  }

  private ofSymbol(name: ts.Node, seen: Set<ts.Node>): IRType | undefined {
    let symbol = this.checker.getSymbolAtLocation(name);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) {
      symbol = this.checker.getAliasedSymbol(symbol); // follow imports
    }
    const decl = symbol?.valueDeclaration;
    if (!decl || seen.has(decl) || decl.getSourceFile().isDeclarationFile) return undefined;
    seen.add(decl);

    if (ts.isVariableDeclaration(decl) || ts.isParameter(decl) ||
        ts.isPropertyDeclaration(decl) || ts.isPropertySignature(decl)) {
      if (decl.type) return this.read(decl.type);
      if (!ts.isPropertySignature(decl) && decl.initializer) {
        return this.declaredType(decl.initializer, seen);
      }
      // for (const x of xs)
      const loop = ts.isVariableDeclaration(decl) ? decl.parent.parent : undefined;
      if (loop && ts.isForOfStatement(loop)) {
        return elementOf(this.declaredType(loop.expression, seen));
      }
    }
    return undefined;
  }

  private resultOf(call: ts.CallExpression, seen: Set<ts.Node>): IRType | undefined {
    const callee = call.expression;
    if (ts.isPropertyAccessExpression(callee) && ELEMENT_METHODS.has(callee.name.text)) {
      const element = elementOf(this.declaredType(callee.expression, seen));
      if (element) return element;
    }
    const decl = this.checker.getResolvedSignature(call)?.declaration;
    if (!decl || ts.isJSDocSignature(decl) || !decl.type || decl.getSourceFile().isDeclarationFile) {
      return undefined;
    }
    return this.read(decl.type);
  }

  /** new Map<K, V>(), new Set<T>() and new Array<T>() say what they hold */
  private containerOf(node: ts.NewExpression): IRType | undefined {
    const name = node.expression.getText();
    const [first, second] = node.typeArguments ?? [];
    if (name === 'Map' && first && second) {
      return { kind: 'map', key: this.read(first), value: this.read(second), ownership: Ownership.Value };
    }
    if (name === 'Set' && first) {
      return { kind: 'set', element: this.read(first), ownership: Ownership.Value };
    }
    if (name === 'Array' && first) {
      return { kind: 'array', element: this.read(first), ownership: Ownership.Value };
    }
    return undefined;
  }

  private read(node: ts.TypeNode): IRType {
    return this.lowerTypeNode(node, node.getSourceFile());
  }
}

/** The types a declaration allows, leaving out null and undefined */
function alternatives(type: IRType): IRType[] {
  if (type.kind === 'union') return type.types.flatMap(alternatives);
  if (type.kind === 'nullable') return alternatives(type.inner);
  if (type.kind === 'primitive' && type.type === PrimitiveType.Void) return [];
  return [type];
}

function elementOf(type: IRType | undefined): IRType | undefined {
  for (const option of type ? alternatives(type) : []) {
    if (option.kind === 'array' || option.kind === 'set') return option.element;
    if (option.kind === 'map') return option.value;
  }
  return undefined;
}

/**
 * Copy ownership from the declared type onto the inferred one. Only ownership
 * changes: the shape stays as inferred, which may have been narrowed.
 */
function overlay(inferred: IRType, declared: IRType): IRType {
  const options = alternatives(declared);

  switch (inferred.kind) {
    case 'class':
    case 'interface': {
      const match = options.find(
        (o): o is typeof inferred =>
          (o.kind === 'class' || o.kind === 'interface') && o.name === inferred.name
      );
      return match ? { ...inferred, ownership: match.ownership } : inferred;
    }
    case 'array': {
      const match = options.find(o => o.kind === 'array');
      return match?.kind === 'array'
        ? { ...inferred, ownership: match.ownership, element: overlay(inferred.element, match.element) }
        : inferred;
    }
    case 'set': {
      const match = options.find(o => o.kind === 'set');
      return match?.kind === 'set'
        ? { ...inferred, ownership: match.ownership, element: overlay(inferred.element, match.element) }
        : inferred;
    }
    case 'map': {
      const match = options.find(o => o.kind === 'map');
      return match?.kind === 'map'
        ? {
            ...inferred,
            ownership: match.ownership,
            key: overlay(inferred.key, match.key),
            value: overlay(inferred.value, match.value),
          }
        : inferred;
    }
    case 'union':
      return { ...inferred, types: inferred.types.map(t => overlay(t, declared)) };
    case 'nullable':
      return { ...inferred, inner: overlay(inferred.inner, declared) };
    case 'promise': {
      const match = options.find(o => o.kind === 'promise');
      return match?.kind === 'promise'
        ? { ...inferred, resultType: overlay(inferred.resultType, match.resultType) }
        : inferred;
    }
    default:
      return inferred;
  }
}
