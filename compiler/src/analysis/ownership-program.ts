/**
 * Ownership analysis of a TypeScript program
 *
 * Describes every class and interface in the terms the ownership analyzer
 * needs (fields, their types, and supertypes), then runs the analyzer.
 *
 * This is separate from IR lowering, which serves code generation: the check
 * has to understand every way of declaring a field, including ones the backend
 * cannot compile yet. A type it cannot interpret is reported (GS306), never
 * silently skipped.
 */

import ts from 'typescript';
import { analyzeOwnership, OwnershipAnalysisResult, OwnershipDiagnostic } from './ownership.js';
import { IRClassDecl, IRInterfaceDecl, IRModule, IRType, Ownership } from '../ir/types.js';
import { types } from '../ir/builder.js';

type TypeDeclaration = ts.ClassDeclaration | ts.InterfaceDeclaration;

/** What the type parameters in scope stand for */
type Scope = ReadonlyMap<string, IRType>;

/** Stops generics such as Box<T> { next: Box<Box<T>> } from expanding forever */
const MAX_GENERIC_DEPTH = 8;

/** A type that holds no references */
const NOTHING: IRType = types.void();

export function analyzeProgramOwnership(
  program: ts.Program,
  memoryMode: 'gc' | 'ownership' = 'gc'
): OwnershipAnalysisResult {
  const { modules, unsupported } = new OwnershipModelBuilder(program).build();
  const result = analyzeOwnership(modules, memoryMode);
  (memoryMode === 'ownership' ? result.errors : result.warnings).push(...unsupported);
  return result;
}

class OwnershipModelBuilder {
  private checker: ts.TypeChecker;
  private names = new Map<TypeDeclaration, string>();
  private declarations: Array<IRClassDecl | IRInterfaceDecl> = [];
  private instantiated = new Set<string>();
  private expandingAliases = new Set<ts.TypeAliasDeclaration>();
  private unsupported = new Map<ts.Node, OwnershipDiagnostic>();
  private depth = 0;
  private shapes = new Map<string, ts.Type>();  // TypeScript's view of each node
  private literals = new Map<ts.TypeLiteralNode, ts.Type>();

  constructor(private program: ts.Program) {
    this.checker = program.getTypeChecker();
  }

  build(): { modules: IRModule[]; unsupported: OwnershipDiagnostic[] } {
    const found: TypeDeclaration[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) found.push(node);
      ts.forEachChild(node, visit);
    };
    for (const sourceFile of this.program.getSourceFiles()) {
      if (!sourceFile.isDeclarationFile) visit(sourceFile);
    }

    // Name every declaration before reading any, so references can resolve
    const taken = new Map<string, number>();
    for (const decl of found) {
      const name = decl.name?.text ?? 'default';
      const count = (taken.get(name) ?? 0) + 1;
      taken.set(name, count);
      this.names.set(decl, count === 1 ? name : `${name}#${count}`);
    }

    // Record every shape first: inline object types are matched as they are read
    for (const decl of found) {
      const symbol = decl.name && this.checker.getSymbolAtLocation(decl.name);
      if (symbol && !decl.typeParameters) {
        this.shapes.set(this.names.get(decl)!, this.checker.getDeclaredTypeOfSymbol(symbol));
      }
    }
    for (const decl of found) {
      this.addDeclaration(decl, this.names.get(decl)!, new Map());
    }

    // Typing is structural: a reference may hold anything compatible with it
    for (const decl of this.declarations) {
      const shape = this.shapes.get(decl.name);
      if (shape) decl.matchedBy = this.matching(shape).filter(name => name !== decl.name);
    }

    return {
      modules: [{ path: '', declarations: this.declarations, imports: [] }],
      unsupported: [...this.unsupported.values()],
    };
  }

  /** Describe a declaration, or one instantiation of a generic declaration */
  private addDeclaration(decl: TypeDeclaration, name: string, scope: Scope): void {
    const self = types.class(name, Ownership.Own);
    const fields: Array<{ name: string; type: IRType; isReadonly: boolean }> = [];
    const add = (fieldName: string, type: IRType) =>
      fields.push({ name: fieldName, type, isReadonly: false });
    const inner: Scope = new Map([...scope, ['this', self]]);

    // Type parameters that were given no argument hold nothing known
    for (const param of decl.typeParameters ?? []) {
      if (!scope.has(param.name.text)) (inner as Map<string, IRType>).set(param.name.text, NOTHING);
    }

    for (const member of decl.members) {
      if (ts.isPropertyDeclaration(member) || ts.isPropertySignature(member)) {
        add(member.name.getText(), this.fieldType(member, inner));
      } else if (ts.isIndexSignatureDeclaration(member)) {
        add('[index]', this.read(member.type, inner));
      } else if (ts.isConstructorDeclaration(member)) {
        for (const param of member.parameters) {
          if (ts.isParameterPropertyDeclaration(param, member)) {
            add(param.name.getText(), this.fieldType(param, inner));
          }
        }
      }
    }

    const supertypes: string[] = [];
    for (const clause of decl.heritageClauses ?? []) {
      for (const parent of clause.types) {
        const target = this.findDeclaration(parent.expression);
        if (target) {
          supertypes.push(this.instantiate(target, parent.typeArguments, inner, parent));
        }
      }
    }

    if (ts.isClassDeclaration(decl)) {
      this.declarations.push({
        kind: 'class', name, fields, methods: [], constructor: undefined, implements: supertypes,
      });
    } else {
      this.declarations.push({
        kind: 'interface', name, properties: fields, methods: [], extends: supertypes,
      });
    }
  }

  private fieldType(
    field: ts.PropertyDeclaration | ts.PropertySignature | ts.ParameterDeclaration,
    scope: Scope
  ): IRType {
    if (field.type) return this.read(field.type, scope);
    if (!ts.isPropertySignature(field) && field.initializer) {
      return this.inferred(field.initializer, scope);
    }
    return this.reject(field, 'a field without a type annotation');
  }

  /** The type of an unannotated field, where its initializer makes it certain */
  private inferred(value: ts.Expression, scope: Scope): IRType {
    if (ts.isParenthesizedExpression(value)) return this.inferred(value.expression, scope);
    if (ts.isAsExpression(value)) return this.read(value.type, scope);
    if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) return NOTHING;
    if (ts.isArrayLiteralExpression(value)) {
      return { kind: 'union', types: value.elements.map(e => this.inferred(e, scope)) };
    }
    if (ts.isNewExpression(value)) {
      const target = this.findDeclaration(value.expression);
      if (target) {
        return types.class(this.instantiate(target, value.typeArguments, scope, value), Ownership.Own);
      }
      // Built-in containers: their type arguments say what they hold
      if (value.typeArguments) {
        return this.builtIn(value.expression.getText(), value.typeArguments, scope, value);
      }
      return NOTHING;
    }

    const primitive = ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike |
      ts.TypeFlags.BooleanLike | ts.TypeFlags.Null | ts.TypeFlags.Undefined;
    const type = this.checker.getTypeAtLocation(value);
    const parts = type.isUnion() ? type.types : [type];
    const isKeyword = value.kind === ts.SyntaxKind.NullKeyword ||
      ts.isLiteralExpression(value) || ts.isPrefixUnaryExpression(value);
    if (isKeyword || parts.every(part => part.flags & primitive)) return NOTHING;

    return this.reject(value, 'a field without a type annotation');
  }

  /** Read a type annotation */
  private read(node: ts.TypeNode, scope: Scope): IRType {
    if (ts.isParenthesizedTypeNode(node) || ts.isOptionalTypeNode(node) || ts.isRestTypeNode(node)) {
      return this.read(node.type, scope);
    }
    if (ts.isNamedTupleMember(node)) return this.read(node.type, scope);
    if (ts.isArrayTypeNode(node)) {
      return types.array(this.read(node.elementType, scope));
    }
    if (ts.isTupleTypeNode(node)) {
      return { kind: 'union', types: node.elements.map(e => this.read(e, scope)) };
    }
    if (ts.isUnionTypeNode(node)) {
      return { kind: 'union', types: node.types.map(t => this.read(t, scope)) };
    }
    if (ts.isIntersectionTypeNode(node)) {
      return { kind: 'intersection', types: node.types.map(t => this.read(t, scope)) };
    }
    if (ts.isTypeLiteralNode(node)) {
      const fields: Array<{ name: string; type: IRType }> = [];
      for (const member of node.members) {
        if (ts.isPropertySignature(member)) {
          fields.push({ name: member.name.getText(), type: this.fieldType(member, scope) });
        } else if (ts.isIndexSignatureDeclaration(member)) {
          fields.push({ name: '[index]', type: this.read(member.type, scope) });
        }
      }
      // A class or interface of the same shape can be held here too
      const matches = this.matching(this.literalType(node))
        .map(name => types.class(name, Ownership.Own));
      return { kind: 'union', types: [types.struct(fields), ...matches] };
    }
    if (ts.isTypeOperatorNode(node)) {
      return node.operator === ts.SyntaxKind.ReadonlyKeyword ? this.read(node.type, scope) : NOTHING;
    }
    if (ts.isThisTypeNode(node)) return scope.get('this') ?? NOTHING;
    if (ts.isTypeReferenceNode(node)) return this.reference(node, scope);

    // Keywords, literals and functions hold no references (Rules 1.9, 1.10)
    const holdsNothing =
      (node.kind >= ts.SyntaxKind.FirstKeyword && node.kind <= ts.SyntaxKind.LastKeyword) ||
      ts.isLiteralTypeNode(node) || ts.isTemplateLiteralTypeNode(node) ||
      ts.isFunctionTypeNode(node) || ts.isConstructorTypeNode(node);
    return holdsNothing ? NOTHING : this.reject(node, `the type '${node.getText()}'`);
  }

  private reference(node: ts.TypeReferenceNode, scope: Scope): IRType {
    const name = node.typeName.getText();
    const args = node.typeArguments;

    const parameter = scope.get(name);
    if (parameter) return parameter;

    if ((name === 'own' || name === 'share' || name === 'use') && args?.length) {
      const ownership = name === 'own' ? Ownership.Own :
                        name === 'share' ? Ownership.Share :
                        Ownership.Use;
      return withOwnership(this.read(args[0], scope), ownership);
    }

    const target = this.findDeclaration(node.typeName);
    if (target) {
      return types.class(this.instantiate(target, args, scope, node), Ownership.Own);
    }

    const symbol = this.symbolOf(node.typeName);
    const alias = symbol?.declarations?.find(ts.isTypeAliasDeclaration);
    if (alias && !alias.getSourceFile().isDeclarationFile) {
      return this.expandAlias(alias, args, scope, node);
    }

    if (args) return this.builtIn(name, args, scope, node);

    // Library types hold nothing of ours; a name that resolves nowhere might
    const known = symbol?.declarations?.length || name in globalThis ||
      name === 'integer' || name === 'integer53';
    return known ? NOTHING : this.reject(node, `the unresolved type '${name}'`);
  }

  /** A generic type that the program does not declare itself */
  private builtIn(
    name: string,
    args: ts.NodeArray<ts.TypeNode>,
    scope: Scope,
    node: ts.Node
  ): IRType {
    const read = (i: number) => (args[i] ? this.read(args[i], scope) : NOTHING);

    switch (name) {
      case 'Array':
      case 'ReadonlyArray':
      case 'Set':
      case 'ReadonlySet':
        return types.array(read(0));
      case 'Map':
      case 'ReadonlyMap':
      case 'WeakMap':
      case 'Record':
        return types.map(read(0), read(1));
      case 'Promise':
      case 'Readonly':
      case 'Partial':
      case 'Required':
      case 'NonNullable':
        return read(0);
      case 'WeakRef':
      case 'WeakSet':
        return NOTHING;
      default:
        return this.reject(node, `the type '${node.getText()}'`);
    }
  }

  private expandAlias(
    alias: ts.TypeAliasDeclaration,
    args: ts.NodeArray<ts.TypeNode> | undefined,
    scope: Scope,
    node: ts.Node
  ): IRType {
    if (this.expandingAliases.has(alias)) {
      return this.reject(node, `the recursive type alias '${alias.name.text}'`);
    }
    const inner = this.bind(alias.typeParameters, args, scope);
    this.expandingAliases.add(alias);
    const expanded = this.read(alias.type, inner);
    this.expandingAliases.delete(alias);
    return expanded;
  }

  /** Map type parameters to arguments, read in the caller's scope */
  private bind(
    params: ts.NodeArray<ts.TypeParameterDeclaration> | undefined,
    args: ts.NodeArray<ts.TypeNode> | undefined,
    scope: Scope
  ): Map<string, IRType> {
    const bound = new Map<string, IRType>();
    params?.forEach((param, i) => {
      const arg = args?.[i] ?? param.default;
      bound.set(param.name.text, arg ? this.read(arg, scope) : NOTHING);
    });
    return bound;
  }

  /** The graph node for a reference to a class or interface (Rule 1.4) */
  private instantiate(
    decl: TypeDeclaration,
    args: ts.NodeArray<ts.TypeNode> | undefined,
    scope: Scope,
    node: ts.Node
  ): string {
    const base = this.names.get(decl)!;
    if (!decl.typeParameters) return base;

    const bound = this.bind(decl.typeParameters, args, scope);
    const values = [...bound.values()];
    // Without arguments, or only passing parameters along, there is nothing to expand
    const passedAlong = args?.every(a => scope.get(a.getText()) === NOTHING) ?? true;
    if (passedAlong && values.every(v => v === NOTHING)) return base;

    const labels = values.map((v, i) => (v === NOTHING ? args?.[i]?.getText() ?? '_' : describe(v)));
    const name = `${base}<${labels.join(', ')}>`;
    if (!this.instantiated.has(name)) {
      if (this.depth >= MAX_GENERIC_DEPTH) {
        this.reject(node, `the ever-expanding generic '${base}'`);
        return base;
      }
      this.instantiated.add(name);
      this.shapes.set(name, ts.isTypeNode(node)
        ? this.checker.getTypeFromTypeNode(node)
        : this.checker.getTypeAtLocation(node));
      this.depth++;
      this.addDeclaration(decl, name, bound);
      this.depth--;
    }
    return name;
  }

  /** The declarations that TypeScript would let stand in for a type */
  private matching(target: ts.Type): string[] {
    return [...this.shapes]
      .filter(([, shape]) => this.checker.isTypeAssignableTo(shape, target))
      .map(([name]) => name);
  }

  private literalType(node: ts.TypeLiteralNode): ts.Type {
    let type = this.literals.get(node);
    if (!type) {
      type = this.checker.getTypeFromTypeNode(node);
      this.literals.set(node, type);
    }
    return type;
  }

  private symbolOf(node: ts.Node): ts.Symbol | undefined {
    const symbol = this.checker.getSymbolAtLocation(node);
    return symbol && symbol.flags & ts.SymbolFlags.Alias
      ? this.checker.getAliasedSymbol(symbol) // follow imports
      : symbol;
  }

  private findDeclaration(node: ts.Node): TypeDeclaration | undefined {
    const declared = this.symbolOf(node)?.declarations?.find(
      (d): d is TypeDeclaration => this.names.has(d as TypeDeclaration)
    );
    if (declared) return declared;

    // A global class that clashes with a library type (such as the DOM's Node)
    // resolves to the library's symbol, so match it by name
    const name = node.getText();
    const matches = [...this.names.keys()].filter(
      d => d.name?.text === name &&
        (d.getSourceFile() === node.getSourceFile() || !ts.isExternalModule(d.getSourceFile()))
    );
    return matches.find(d => d.getSourceFile() === node.getSourceFile()) ?? matches[0];
  }

  private reject(node: ts.Node, what: string): IRType {
    const sourceFile = node.getSourceFile();
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart());
    this.unsupported.set(node, {
      code: 'GS306',
      message: `${sourceFile.fileName}:${line + 1}:${character + 1}: cannot check ownership of ${what}. Declare the field with an explicit, simpler type.`,
      file: sourceFile.fileName,
      line: line + 1,
      column: character + 1,
    });
    return NOTHING;
  }
}

/** Apply an own<T>, share<T> or use<T> wrapper to T */
function withOwnership(type: IRType, ownership: Ownership): IRType {
  switch (type.kind) {
    case 'class':
    case 'interface':
    case 'struct':
    case 'array':
    case 'map':
      return { ...type, ownership };
    case 'union':
    case 'intersection':
      return { ...type, types: type.types.map(t => withOwnership(t, ownership)) };
    case 'nullable':
      return { ...type, inner: withOwnership(type.inner, ownership) };
    default:
      return type;
  }
}

/** A short, distinct spelling of a type argument, for instantiation names */
function describe(type: IRType): string {
  const prefix = 'ownership' in type && (type.ownership === Ownership.Share || type.ownership === Ownership.Use)
    ? `${type.ownership} `
    : '';

  switch (type.kind) {
    case 'class':
    case 'interface':
      return prefix + type.name;
    case 'array':
      return `${prefix}${describe(type.element)}[]`;
    case 'map':
      return `${prefix}Map<${describe(type.key)}, ${describe(type.value)}>`;
    case 'struct':
      return `${prefix}{${type.fields.map(f => `${f.name}: ${describe(f.type)}`).join('; ')}}`;
    case 'union':
      return type.types.map(describe).join(' | ');
    case 'intersection':
      return type.types.map(describe).join(' & ');
    default:
      return '_';
  }
}
