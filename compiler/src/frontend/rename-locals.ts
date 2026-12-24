/**
 * A class declared inside a function is moved to the module by the compiler, which
 * has one name for each class. Where two of them share a name, or one has the name of
 * something the module declares, every one but the first is given a name of its own
 * in the text, before the program is compiled.
 */

import ts from 'typescript';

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
  const wanted = checker.getNonNullableType(contextual);
  if (!wanted.symbol?.declarations?.some(d => nominal.has(d))) return undefined;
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
    if (!property) return undefined;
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
