/**
 * A class declared inside a function or a block is moved to the module by the compiler, which
 * has one name for each class. Where two of them share a name, or one has the name of
 * something the module declares, every one but the first is given a name of its own
 * in the text, before the program is compiled.
 */

import ts from 'typescript';
import { givenByFields } from './given-types.js';
import { isSpread } from './joined-literals.js';

/** A name made to tell two apart, which `shownName` takes back to the one written */
export const renamedTo = (name: string, n: number): string => `${name}__gs${n}`;

/** What console.log and constructor.name call a class: as the program writes it */
export function shownName(name: string): string {
  const written = name.replace(/__gs\d+$/, '');
  if (written === 'gs_default') return 'default';
  // (a class made of an object literal has no name of the program's)
  return /^GsObject\d+$/.test(written) ? '' : written;
}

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
    // Those in functions and in blocks, with the interfaces they may implement
    const visit = (node: ts.Node): void => {
      if ((ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) && node.name && !ts.isSourceFile(node.parent) && !ts.isModuleBlock(node.parent)) {
        renamed.push({ name: node.name, file });
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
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
    while (everyName.has(renamedTo(name, n))) n++;
    const fresh = renamedTo(name, n);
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
        if (ts.isIdentifier(declaration.name) && declaration.initializer) {
          const symbol = checker.getSymbolAtLocation(declaration.name);
          // (TypeScript gives such a variable the type any, as it cannot say it: a timer is a number)
          const initializer = declaration.initializer;
          const timer = ts.isCallExpression(initializer) && ts.isIdentifier(initializer.expression) &&
            ['setTimeout', 'setInterval'].includes(initializer.expression.text);
          // (a timer may be given its type, ReturnType<typeof setTimeout>, for want of a better one)
          const plain = timer || !declaration.type;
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
          if (plain && inside && symbol && text in start) {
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

  // count[k]! += 1 and count[k]!++ write where they would without the !, which is only for TypeScript
  for (const file of files) {
    const visit = (node: ts.Node): void => {
      const target = ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
          node.operatorToken.kind <= ts.SyntaxKind.LastAssignment ? node.left
        : (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
          (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken) ? node.operand : undefined;
      if (target && ts.isNonNullExpression(target) && ts.isElementAccessExpression(target.expression)) {
        edits.set(file.fileName, [...edits.get(file.fileName) ?? [], [target.expression.getEnd(), target.getEnd(), '']]);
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

/** The classes made of object literals are named with this, which console.log leaves out */
export const OBJECT_CLASS = 'GsObject';

/**
 * An object literal whose methods use `this` is an instance of a class made for it: its
 * properties are what the constructor is given, and its methods are the class's. So `this` is the
 * object, held by reference as in JavaScript. Left alone (and then refused) where something asks
 * for a shape, or a method needs a local of the function around it, which a class cannot reach
 */
export function objectClassEdits(program: ts.Program): Map<string, Array<[number, number, string]>> {
  const checker = program.getTypeChecker();
  const edits = new Map<string, Array<[number, number, string]>>();
  let made = 0;
  const nominal = implementedInterfaces(program);
  for (const file of program.getSourceFiles()) {
    if (file.isDeclarationFile) continue;
    const found: Array<[number, number, string]> = [];
    const visit = (node: ts.Node): void => {
      const written = !ts.isObjectLiteralExpression(node) ? undefined
        : asClass(checker, node, `${OBJECT_CLASS}${made}`) ?? asImplementation(checker, node, `${OBJECT_CLASS}${made}`, nominal);
      if (!written) return void ts.forEachChild(node, visit);
      made++;
      let statement: ts.Node = node;
      while (!ts.isSourceFile(statement.parent)) statement = statement.parent;
      found.push([statement.getStart(), statement.getStart(), `${written.declaration} `],
        [node.getStart(), node.getEnd(), written.value]);
    };
    visit(file);
    if (found.length > 0) edits.set(file.fileName, found);
  }
  return edits;
}

/** The interfaces that are used as classes are: those a class implements, and all that 'extends' connects to them */
function implementedInterfaces(program: ts.Program): Set<ts.Declaration> {
  const checker = program.getTypeChecker();
  const linked = new Map<ts.Declaration, ts.Declaration[]>();
  const implemented: ts.Declaration[] = [];
  const named = (node: ts.ExpressionWithTypeArguments): ts.Declaration | undefined => {
    let symbol = checker.getSymbolAtLocation(node.expression);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    return symbol?.declarations?.find(ts.isInterfaceDeclaration);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) {
      for (const clause of node.heritageClauses ?? []) {
        for (const type of clause.types) {
          const base = named(type);
          if (!base) continue;
          if (ts.isClassDeclaration(node)) {
            if (clause.token === ts.SyntaxKind.ImplementsKeyword) implemented.push(base);
          } else {
            linked.set(node, [...(linked.get(node) ?? []), base]);
            linked.set(base, [...(linked.get(base) ?? []), node]);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  for (const file of program.getSourceFiles()) {
    if (!file.isDeclarationFile) visit(file);
  }
  const found = new Set<ts.Declaration>();
  while (implemented.length > 0) {
    const next = implemented.pop()!;
    if (found.has(next)) continue;
    found.add(next);
    implemented.push(...(linked.get(next) ?? []));
  }
  return found;
}

/**
 * An object literal where an interface that classes implement is expected is an instance of
 * a class made for it, which holds each method as a function: those are written where the
 * literal was, and so reach what is around it
 */
function asImplementation(checker: ts.TypeChecker, node: ts.ObjectLiteralExpression, name: string,
                          nominal: Set<ts.Declaration>) {
  const contextual = checker.getContextualType(node);
  if (!contextual) return undefined;
  const isNominal = (type: ts.Type) => !!type.symbol?.declarations?.some(d => nominal.has(d));
  const place = checker.getNonNullableType(contextual);
  // (of several types, the interface whose members these are)
  const made = checker.getTypeAtLocation(node);
  const wanted = !place.isUnion() ? place : place.types.find(t => isNominal(t) && checker.isTypeAssignableTo(made, t) &&
    made.getProperties().every(p => !!checker.getPropertyOfType(t, p.name)));
  if (!wanted || !isNominal(wanted)) return undefined;
  // (a class of the module cannot name the type parameters of what is around the literal)
  if (checker.getTypeArguments(wanted as ts.TypeReference).some(t => t.flags & ts.TypeFlags.TypeParameter)) return undefined;
  const written = (type: ts.Type) => checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation);
  const given = new Map<string, ts.ObjectLiteralElementLike>();
  for (const property of node.properties) {
    if (!property.name || !ts.isIdentifier(property.name)) return undefined;
    given.set(property.name.text, property);
  }
  const parameters: string[] = [];
  const methods: string[] = [];
  const values: string[] = [];
  for (const member of checker.getPropertiesOfType(wanted)) {
    const property = given.get(member.name);
    if (!property) {
      // (what the interface says it may have, it has not)
      if (member.flags & ts.SymbolFlags.Optional && !(member.flags & ts.SymbolFlags.Method)) continue;
      return undefined;
    }
    given.delete(member.name);
    const held = checker.getTypeOfSymbolAtLocation(member, node);
    let value: string;
    if (ts.isPropertyAssignment(property)) value = property.initializer.getText();
    else if (ts.isShorthandPropertyAssignment(property)) value = property.name.text;
    else if (ts.isMethodDeclaration(property) && property.body && !mentionsThis(property) && !property.asteriskToken) {
      const async = property.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ? 'async ' : '';
      value = `${async}(${property.parameters.map(p => p.getText()).join(', ')}) => ${property.body.getText()}`;
    } else return undefined;
    values.push(value);
    if (!(member.flags & ts.SymbolFlags.Method)) {
      parameters.push(`public ${member.name}: ${written(held)}`);
      continue;
    }
    const signature = held.getCallSignatures()[0];
    if (!signature || signature.typeParameters?.length) return undefined;
    const taken = signature.parameters.map(p => ({ name: p.name, type: written(checker.getTypeOfSymbolAtLocation(p, node)) }));
    const list = taken.map(p => `${p.name}: ${p.type}`).join(', ');
    const result = written(signature.getReturnType());
    const field = `gsOwn_${member.name}`;
    parameters.push(`private ${field}: (${list}) => ${result}`);
    const call = `this.${field}(${taken.map(p => p.name).join(', ')})`;
    methods.push(`${member.name}(${list}): ${result} { ${result === 'void' ? '' : 'return '}${call}; }`);
  }
  if (given.size > 0) return undefined;
  return {
    declaration: `class ${name} implements ${written(wanted)} { constructor(${parameters.join(', ')}) {} ${methods.join(' ')} }`,
    value: `new ${name}(${values.join(', ')})`,
  };
}

function asClass(checker: ts.TypeChecker, node: ts.ObjectLiteralExpression, name: string) {
  const members = node.properties.filter(p => ts.isMethodDeclaration(p) || ts.isAccessor(p));
  if (!members.some(m => mentionsThis(m)) || saysWhatItIs(checker, node)) return undefined;
  const type = checker.getTypeAtLocation(node);
  const parameters: string[] = [];
  const values: string[] = [];
  for (const property of node.properties) {
    if (members.includes(property as ts.MethodDeclaration)) continue;
    if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property)) return undefined;
    if (!ts.isIdentifier(property.name)) return undefined;
    const symbol = checker.getPropertyOfType(type, property.name.text);
    if (!symbol) return undefined;
    const held = checker.typeToString(checker.getTypeOfSymbolAtLocation(symbol, node), node, ts.TypeFormatFlags.NoTruncation);
    if (/\bnever\b|\bany\b/.test(held)) return undefined;
    parameters.push(`public ${property.name.text}: ${held}`);
    values.push(ts.isPropertyAssignment(property) ? property.initializer.getText() : property.name.text);
  }
  // A class of the module reaches the module's names and no function's
  let reaches = true;
  const check = (inner: ts.Node): void => {
    if (ts.isIdentifier(inner)) {
      const symbol = ts.isShorthandPropertyAssignment(inner.parent)
        ? checker.getShorthandAssignmentValueSymbol(inner.parent) : checker.getSymbolAtLocation(inner);
      for (const declaration of symbol?.declarations ?? []) {
        if (declaration.getSourceFile() !== node.getSourceFile()) continue;
        const inside = declaration.pos >= node.pos && declaration.end <= node.end;
        let scope: ts.Node = declaration.parent;
        while (!ts.isSourceFile(scope) && !ts.isFunctionLike(scope)) scope = scope.parent;
        if (!inside && !ts.isSourceFile(scope)) reaches = false;
      }
    }
    ts.forEachChild(inner, check);
  };
  members.forEach(check);
  if (!reaches) return undefined;
  const constructor = parameters.length > 0 ? `constructor(${parameters.join(', ')}) {} ` : '';
  return {
    declaration: `class ${name} { ${constructor}${members.map(m => m.getText()).join(' ')} }`,
    value: `new ${name}(${values.join(', ')})`,
  };
}

/** Is there a `this` of the member's own: not one of a function or a class inside it? */
function mentionsThis(member: ts.Node): boolean {
  let found = false;
  const visit = (node: ts.Node): void => {
    if (node.kind === ts.SyntaxKind.ThisKeyword) found = true;
    if (!ts.isFunctionExpression(node) && !ts.isFunctionDeclaration(node) && !ts.isClassLike(node) &&
        !ts.isObjectLiteralExpression(node)) ts.forEachChild(node, visit);
  };
  ts.forEachChild(member, visit);
  return found;
}

/** What a literal could be instead of where it is: the other items of its list, the other side of `c ? a : b`, what else is returned */
function alternativesAround(node: ts.Expression, checker: ts.TypeChecker): ts.Type[] {
  const found: ts.Type[] = [];
  const add = (type: ts.Type | undefined): void => {
    if (type) found.push(...(type.isUnion() ? type.types : [type]));
  };
  // (what is held at the same place of a list is reached through the types of the lists around it)
  let depth = 0;
  const inside = (type: ts.Type | undefined): ts.Type[] => {
    let types = type ? [type] : [];
    for (let i = 0; i < depth; i++) {
      types = types.flatMap(t => (t.isUnion() ? t.types : [t]).filter(u => checker.isArrayType(u))
        .flatMap(u => [...checker.getTypeArguments(u as ts.TypeReference)]));
    }
    return types;
  };
  for (let at: ts.Node = node; ; at = at.parent) {
    const parent = at.parent;
    if (ts.isArrayLiteralExpression(parent)) {
      depth++;
      inside(checker.getTypeAtLocation(parent)).forEach(add);
    } else if (ts.isConditionalExpression(parent) && at !== parent.condition ||
        ts.isBinaryExpression(parent) && (parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || parent.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
      inside(checker.getTypeAtLocation(parent)).forEach(add);
    } else if (ts.isReturnStatement(parent) || ts.isArrowFunction(parent) && parent.body === at) {
      const around = ts.findAncestor(parent, ts.isFunctionLike);
      const signature = around && checker.getSignatureFromDeclaration(around);
      const given = signature?.getReturnType();
      inside(given && (checker.getAwaitedType(given) ?? given)).forEach(add);
      return found;
    } else if (!ts.isParenthesizedExpression(parent)) return found;
  }
}

/**
 * A plain object is a value, so one of a type that holds itself (a tree, a list of links) would
 * have no size. Such a type is held by reference instead, as JavaScript holds every object:
 * it is written as a class of the same fields, and lowering makes its literals instances.
 * `names` are the classes so made
 */
export function referenceObjectEdits(program: ts.Program): { edits: Map<string, Array<[number, number, string]>>; names: Set<string> } {
  const checker = program.getTypeChecker();
  const nominal = implementedInterfaces(program);
  const edits = new Map<string, Array<[number, number, string]>>();
  const names = new Set<string>();
  const files = program.getSourceFiles().filter(f => !f.isDeclarationFile);

  const extended = new Set<ts.Declaration>();
  const findExtended = (node: ts.Node): void => {
    if (ts.isInterfaceDeclaration(node)) {
      for (const type of node.heritageClauses?.flatMap(c => [...c.types]) ?? []) {
        checker.getTypeAtLocation(type).symbol?.declarations?.forEach(d => extended.add(d));
      }
    }
    ts.forEachChild(node, findExtended);
  };
  files.forEach(findExtended);

  const own = (type: ts.Type) => !!type.symbol?.declarations?.some(d => !d.getSourceFile().isDeclarationFile &&
    (ts.isInterfaceDeclaration(d) && !nominal.has(d) || ts.isTypeLiteralNode(d)));
  /** The types that a value of this one has inside it */
  const held = (type: ts.Type): readonly ts.Type[] => {
    if (type.isUnion()) return type.types;
    if (!(type.flags & ts.TypeFlags.Object)) return [];
    if (checker.isArrayType(type) || checker.isTupleType(type) || ['Map', 'Set'].includes(type.symbol?.name ?? '')) {
      return checker.getTypeArguments(type as ts.TypeReference);
    }
    const indexed = recordValue(type);
    if (!own(type)) return indexed ? [indexed] : [];
    const fields = type.getProperties().filter(p => !(p.flags & ts.SymbolFlags.Method))
      .map(p => checker.getTypeOfSymbol(p))
      .filter(t => checker.getNonNullableType(t).getCallSignatures().length === 0);
    return indexed ? [...fields, indexed] : fields;
  };
  const holdsItself = (declared: ts.Type): boolean => {
    const same = (type: ts.Type) => type === declared ||
      !!declared.aliasSymbol && type.aliasSymbol === declared.aliasSymbol ||
      !!declared.symbol && declared.symbol.name !== '__type' && type.symbol === declared.symbol;
    const seen = new Set<ts.Type>();
    // (a generic type may hold ever larger instances of others, which is no end)
    const reaches = (type: ts.Type, depth: number): boolean => depth < 12 && held(type).some(inner => {
      if (same(inner)) return true;
      if (seen.has(inner)) return false;
      seen.add(inner);
      return reaches(inner, depth + 1);
    });
    return reaches(declared, 0);
  };

  /** The fields of the class, or nothing if something in the shape cannot be a field */
  const fields = (members: ts.NodeArray<ts.TypeElement>): string | undefined => {
    const written: string[] = [];
    for (const member of members) {
      if (!member.name || !ts.isIdentifier(member.name)) return undefined;
      const name = `${member.name.text}${member.questionToken ? '?' : ''}`;
      if (ts.isPropertySignature(member) && member.type) {
        written.push(`${name}: ${member.type.getText()};`);
      } else if (ts.isMethodSignature(member) && member.type && !member.typeParameters) {
        written.push(`${name}: (${member.parameters.map(p => p.getText()).join(', ')}) => ${member.type.getText()};`);
      } else return undefined;
    }
    return `{ ${written.join(' ')} }`;
  };
  const parameters = (list: ts.NodeArray<ts.TypeParameterDeclaration> | undefined) =>
    list ? `<${list.map(p => p.getText()).join(', ')}>` : '';
  const exported = (node: ts.InterfaceDeclaration | ts.TypeAliasDeclaration) =>
    node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword) ? 'export ' : '';

  // the object types made classes of, for the literals that nothing names one for
  const shapes: ts.Type[] = [];
  const genericShapes: Array<{ name: string; type: ts.Type; params: ts.Type[] }> = [];
  const isShape = (node: ts.InterfaceDeclaration | ts.TypeAliasDeclaration): void => {
    const type = checker.getTypeAtLocation(node.name);
    if (!node.typeParameters) shapes.push(type);
    else genericShapes.push({ name: node.name.text, type, params: node.typeParameters.map(p => checker.getTypeAtLocation(p)) });
  };
  let made = 0;
  for (const file of files) {
    const found: Array<[number, number, string]> = [];
    const replace = (node: ts.Node, text: string) => found.push([node.getStart(), node.getEnd(), text]);
    const visit = (node: ts.Node): void => {
      if (ts.isInterfaceDeclaration(node)) {
        if (!node.heritageClauses && !nominal.has(node) && !extended.has(node) &&
            holdsItself(checker.getTypeAtLocation(node.name))) {
          const body = fields(node.members);
          if (body) {
            replace(node, `${exported(node)}class ${node.name.text}${parameters(node.typeParameters)} ${body}`);
            names.add(node.name.text);
            isShape(node);
          }
        }
      } else if (ts.isTypeAliasDeclaration(node) && holdsItself(checker.getTypeAtLocation(node.name))) {
        const written = node.type;
        if (ts.isTypeLiteralNode(written)) {
          const body = fields(written.members);
          if (body) {
            replace(node, `${exported(node)}class ${node.name.text}${parameters(node.typeParameters)} ${body}`);
            names.add(node.name.text);
            isShape(node);
          }
        } else if (ts.isUnionTypeNode(written) && !node.typeParameters) {
          // type Expr = { kind: 'num'; v: number } | { kind: 'add'; l: Expr; r: Expr }
          for (const member of written.types.filter(ts.isTypeLiteralNode)) {
            const body = fields(member.members);
            if (!body) continue;
            const name = `${node.name.text}__gs${made++}`;
            found.push([node.getStart(), node.getStart(), `class ${name} ${body} `]);
            replace(member, name);
            names.add(name);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    // { ...node, value: 1 } of nothing more than a node has is another node, and so is a
    // literal with all that a node has, links and all, or one kept in a variable that goes
    // where a node does. Nothing else may say so: `as Node` does
    const kept = new Map<ts.Node, ts.Type>();
    const uses = (node: ts.Node): void => {
      ts.forEachChild(node, uses);
      if (!ts.isIdentifier(node)) return;
      const contextual = checker.getContextualType(node);
      const wanted = contextual && checker.getNonNullableType(contextual);
      if (!wanted?.symbol || !names.has(wanted.aliasSymbol?.name ?? wanted.symbol.name)) return;
      const symbol = ts.isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
      const declaration = symbol?.valueDeclaration;
      if (declaration && ts.isVariableDeclaration(declaration) && !declaration.type && declaration.initializer &&
          ts.isObjectLiteralExpression(declaration.initializer)) {
        kept.set(declaration.initializer, wanted);
      }
    };
    files.forEach(uses);
    // [n, { v: 2, next: n }]: the one beside it says which it is, and which of a generic type
    const beside = (node: ts.ObjectLiteralExpression): ts.Type | undefined => {
      const literal = checker.getTypeAtLocation(node);
      const properties = literal.getProperties();
      return alternativesAround(node, checker).find(type =>
        !!type.symbol && names.has(type.aliasSymbol?.name ?? type.symbol.name) &&
        properties.every(p => !!type.getProperty(p.name)) && checker.isTypeAssignableTo(literal, type));
    };
    const copies = (node: ts.Node): void => {
      ts.forEachChild(node, copies);
      if (!ts.isObjectLiteralExpression(node)) return;
      const say = (type: string): void => {
        found.push([node.getStart(), node.getStart(), '('], [node.getEnd(), node.getEnd(), ` as ${type})`]);
      };
      const written = (type: ts.Type): string => checker.typeToString(type, node, ts.TypeFormatFlags.NoTruncation);
      const contextual = checker.getContextualType(node);
      // (the U of `map<U>` is what it will be given: this literal, or it has been found to be)
      const isFree = !contextual || !isSpread(node) && (contextual.symbol?.declarations?.[0] === node ||
        !!(contextual.flags & ts.TypeFlags.TypeParameter) && !contextual.getConstraint());
      if (!isFree) {
        // (the `unknown` of console.log says nothing)
        const alike = contextual.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown) && !isSpread(node) ? beside(node) : undefined;
        if (alike) say(written(alike));
        return;
      }
      const literal = checker.getTypeAtLocation(node);
      const made = literal.getProperties();
      const spread = node.properties.filter(ts.isSpreadAssignment)
        .map(p => checker.getNonNullableType(checker.getTypeAtLocation(p.expression)))
        .find(t => t.symbol?.declarations?.some(d => ts.isInterfaceDeclaration(d) || ts.isTypeLiteralNode(d)) &&
          names.has(t.aliasSymbol?.name ?? t.symbol.name) && made.every(p => !!t.getProperty(p.name)));
      const alike = (shape: ts.Type): boolean => made.every(p => !!shape.getProperty(p.name)) &&
        shape.getProperties().every(p => p.flags & ts.SymbolFlags.Optional || made.some(m => m.name === p.name)) &&
        made.some(p => held(checker.getTypeOfSymbol(shape.getProperty(p.name)!)).length > 0);
      const from = spread ?? kept.get(node) ?? beside(node) ??
        shapes.find(shape => alike(shape) && checker.isTypeAssignableTo(literal, shape));
      if (from) return say(written(from));
      // (`tail: undefined` is printed, which a tail that may be left out is not)
      if (made.some(p => checker.getTypeOfSymbol(p).flags & ts.TypeFlags.Undefined)) return;
      for (const { name, type, params } of genericShapes) {
        const given = alike(type) ? givenByFields(type, params, literal, node, checker) : undefined;
        if (given) return say(`${name}<${given.map(written).join(', ')}>`);
      }
    };
    copies(file);
    // (the classes of a union's members go before it, all at one place)
    const merged = new Map<string, [number, number, string]>();
    for (const [from, to, text] of found) {
      const key = `${from}:${to}`;
      merged.set(key, [from, to, (merged.get(key)?.[2] ?? '') + text]);
    }
    if (merged.size > 0) edits.set(file.fileName, [...merged.values()]);
  }
  return { edits, names };
}

/**
 * Record<'a' | 'b', V> and { [K in Color]: V } have the keys written out, and are records all
 * the same: entries read under a key that is worked out. So the keys are any string (or number)
 */
export function finiteRecordEdits(program: ts.Program): Map<string, Array<[number, number, string]>> {
  const checker = program.getTypeChecker();
  const edits = new Map<string, Array<[number, number, string]>>();
  /** What kind of key, if all there can be are literals */
  const keyed = (node: ts.TypeNode): 'string' | 'number' | undefined => {
    const type = checker.getTypeFromTypeNode(node);
    // (K extends string is some keys of a record's, whichever they are)
    const bound = type.flags & ts.TypeFlags.TypeParameter ? type.getConstraint() : undefined;
    if (bound) {
      const parts = bound.isUnion() ? bound.types : [bound];
      if (parts.every(m => m.flags & (ts.TypeFlags.String | ts.TypeFlags.StringLiteral))) return 'string';
      return parts.every(m => m.flags & (ts.TypeFlags.Number | ts.TypeFlags.NumberLiteral)) ? 'number' : undefined;
    }
    const members = type.isUnion() ? type.types : [type];
    if (members.every(m => m.flags & ts.TypeFlags.StringLiteral)) return 'string';
    return members.every(m => m.flags & ts.TypeFlags.NumberLiteral) ? 'number' : undefined;
  };
  for (const file of program.getSourceFiles()) {
    if (file.isDeclarationFile) continue;
    const found: Array<[number, number, string]> = [];
    const visit = (node: ts.Node): void => {
      ts.forEachChild(node, visit);
      if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && node.typeName.text === 'Record' &&
          node.typeArguments?.length === 2) {
        const key = node.typeArguments[0];
        const kind = keyed(key);
        if (kind) found.push([key.getStart(), key.getEnd(), kind]);
      }
      // { [K in Color]: V }, where V does not depend on the key
      if (ts.isMappedTypeNode(node) && node.type && node.typeParameter.constraint && !node.nameType &&
          !node.questionToken && !new RegExp(`\\b${node.typeParameter.name.text}\\b`).test(node.type.getText())) {
        const kind = keyed(node.typeParameter.constraint);
        if (kind) {
          found.push([node.typeParameter.name.getStart(), node.typeParameter.constraint.getEnd(), `key: ${kind}`]);
        }
      }
    };
    visit(file);
    // (edits are made from the end, and none may be inside another)
    const sorted = found.sort((a, b) => a[0] - b[0]);
    const outer = sorted.filter(e => !sorted.some(o => o !== e && o[0] <= e[0] && e[1] <= o[1]));
    if (outer.length > 0) edits.set(file.fileName, outer);
  }
  return edits;
}

/**
 * What a record holds under its keys: { [key: string]: V } and { [key: number]: V }. (An array and
 * a string have elements under numbers, and an enum has names, but they have properties as well)
 */
export function recordValue(type: ts.Type): ts.Type | undefined {
  return type.getStringIndexType() ??
    (type.flags & ts.TypeFlags.Object && type.getProperties().length === 0 ? type.getNumberIndexType() : undefined);
}

/** Is an object literal written where a shape or a record is asked for? (`object` and `any` ask for neither) */
export function saysWhatItIs(checker: ts.TypeChecker, node: ts.ObjectLiteralExpression): boolean {
  const contextual = checker.getContextualType(node);
  if (!contextual) return false;
  const wanted = checker.getNonNullableType(contextual);
  return wanted.getProperties().length > 0 || !!recordValue(wanted);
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
        .find(t => recordValue(t) && t.getProperties().length === 0);
      const made = checker.getTypeAtLocation(node);
      if (!spread || recordValue(made)) return;
      const value = recordValue(spread)!;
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

/**
 * A script's `interface Node` is one with the browser's Node, whose members it would have:
 * such a type of the program's is given a name of its own, wherever the program names it
 */
function browserNameRenames(program: ts.Program): Map<string, Array<[number, number, string]>> {
  const checker = program.getTypeChecker();
  const files = program.getSourceFiles().filter(f => !f.isDeclarationFile);
  const clashing = new Set<string>();
  for (const file of files) {
    for (const statement of file.statements) {
      if (!ts.isClassDeclaration(statement) && !ts.isInterfaceDeclaration(statement) &&
          !ts.isTypeAliasDeclaration(statement) || !statement.name) continue;
      const global = checker.resolveName(statement.name.text, undefined, ts.SymbolFlags.Type, false);
      // (and a class of its own named JSON, as the standard library's is, is not the built-in)
      if (global?.declarations?.some(d => /[\\/]lib\.dom[^\\/]*$/.test(d.getSourceFile().fileName)) ||
          global && statement.name.text === 'JSON') {
        clashing.add(statement.name.text);
      }
    }
  }
  const edits = new Map<string, Array<[number, number, string]>>();
  if (clashing.size === 0) return edits;
  for (const file of files) {
    const found: Array<[number, number, string]> = [];
    const visit = (node: ts.Node): void => {
      if (ts.isIdentifier(node) && clashing.has(node.text)) {
        const parent = node.parent;
        // where it names the type or the class, not a property or a variable of that name
        const names = ts.isTypeReferenceNode(parent) || ts.isExpressionWithTypeArguments(parent) ||
          (ts.isClassDeclaration(parent) || ts.isInterfaceDeclaration(parent) || ts.isTypeAliasDeclaration(parent)) &&
            parent.name === node ||
          ts.isNewExpression(parent) && parent.expression === node ||
          ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && parent.right === node ||
          ts.isPropertyAccessExpression(parent) && parent.expression === node ||
          ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent);
        // (a file that does not declare or import it may still mean the built-in one)
        const meant = names && node.text === 'JSON' ? checker.getSymbolAtLocation(node) : undefined;
        const builtIn = !!meant && !!meant.declarations?.every(d => d.getSourceFile().isDeclarationFile);
        if (names && !builtIn) found.push([node.getStart(file), node.getEnd(), renamedTo(node.text, 0)]);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    if (found.length > 0) edits.set(file.fileName, found);
  }
  return edits;
}

/**
 * `{ [KING]: 1 }`, where KING is the constant 'k', is `{ k: 1 }`, and so in the type of an object or a class.
 * (A key that is not known until the program runs makes an entry of a record.)
 */
function constantKeyEdits(program: ts.Program): Map<string, Array<[number, number, string]>> {
  const checker = program.getTypeChecker();
  const edits = new Map<string, Array<[number, number, string]>>();
  // const { [KING]: n } = record: an entry of a record is looked up
  const isReadFromRecord = (key: ts.ComputedPropertyName, name: string): boolean => {
    const { parent } = key.parent;
    const from = ts.isObjectBindingPattern(parent) ? parent
      : ts.isObjectLiteralExpression(parent) && ts.isBinaryExpression(parent.parent) && parent.parent.left === parent &&
        parent.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken ? parent.parent.right : undefined;
    return !!from && !checker.getTypeAtLocation(from).getProperty(name);
  };
  for (const file of program.getSourceFiles()) {
    if (file.isDeclarationFile) continue;
    const found: Array<[number, number, string]> = [];
    const visit = (node: ts.Node): void => {
      if (ts.isComputedPropertyName(node)) {
        let key = node.expression;
        while (ts.isParenthesizedExpression(key)) key = key.expression;
        const type = checker.getTypeAtLocation(key);
        const isPlain = ts.isStringLiteralLike(key) || ts.isIdentifier(key) || ts.isPropertyAccessExpression(key);
        if (isPlain && type.isStringLiteral() && /^[A-Za-z_$][\w$]*$/.test(type.value) && !isReadFromRecord(node, type.value)) {
          found.push([node.getStart(file), node.getEnd(), type.value]);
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
  const unmerged = withEdits(program, browserNameRenames(program));
  const renamed = withEdits(unmerged, localClassRenames(unmerged));
  return withEdits(renamed, constantKeyEdits(renamed));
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
