/**
 * Lowering: TypeScript AST → IR
 * 
 * Converts TypeScript AST to our IR representation
 */

import ts from 'typescript';
import { bundleModules, type Segment } from './bundle.js';
import { shownName, finiteRecordEdits, referenceObjectEdits, objectClassEdits, recordReadEdits, recordSpreadEdits, recordValue, saysWhatItIs, withEdits, withLocalClassesRenamed } from './rename-locals.js';
import { isCondition, keptElementEdits, shownAs } from './kept-elements.js';
import { liftFunctionsCallingEachOther } from './lift-functions.js';
import { declareAhead } from './declare-ahead.js';
import { isSpread, joinedLiterals, type Joined } from './joined-literals.js';
import { ChangedObjects } from '../ir/changed-objects.js';
import { nameTypeParamsApart } from './own-type-params.js';
import { givenTypes, withGiven } from './given-types.js';
import { untoldTypeEdits } from './untold-types.js';
import { narrowerResultEdits } from './narrower-results.js';
import { languageFunctionEdits } from './language-functions.js';
import { overloadEdits } from './overloads.js';
import { recordPatternEdits } from './record-patterns.js';
import { patternParameterEdits } from './pattern-parameters.js';
import { NothingFinder } from './which-nothing.js';
import type { IRModule, IRProgram, IRDeclaration, IRExpr, IRType, IRStatement, IRParam, IRCapture, IRTypeParam, IRFunctionBody, IRExpression, IRMethodSignature, IRField, IRConstructor, Nothing } from '../ir/types.js';
import { BinaryOp, UnaryOp, Ownership, PrimitiveType } from '../ir/types.js';
import { IRBuilder, types, expr, stmts, exprs } from '../ir/builder.js';
import {
  findCells, isInCircle, isModuleVariable, isUsedAhead, loopOf, selfReference, staysLocal, usesThis, type Closure,
} from './closures.js';
import { DeclaredOwnership } from './declared-ownership.js';

/** `declare ...` describes something that exists elsewhere */
function isAmbient(node: ts.Statement): boolean {
  return ts.canHaveModifiers(node) &&
    !!ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.DeclareKeyword);
}

/** { a: 1 } next to { a: 2, b: 3 }: TypeScript gives it a `b?: undefined`, which the literal has not */
function isOnlyOfOthers(type: ts.Type, property: ts.Symbol): boolean {
  if (!(type.symbol?.flags & ts.SymbolFlags.ObjectLiteral) || !(property.flags & ts.SymbolFlags.Optional)) return false;
  const made = type.symbol.declarations ?? [];
  return made.length === 1 && ts.isObjectLiteralExpression(made[0]) && !made[0].properties.some(ts.isSpreadAssignment) &&
    !!property.declarations?.length && !property.declarations.some(d => d.parent === made[0]);
}

/** The types a std::optional holds: references can be null by themselves */
function isValueType(type: IRType): boolean {
  // Arrays, maps and the like are handles with no null of their own
  if (['array', 'map', 'set', 'tuple', 'promise', 'regexp', 'bigint', 'struct'].includes(type.kind)) return true;
  if (type.kind === 'generator' && !type.async) return true;
  // A T may turn out to be anything, so room has to be made for nothing
  if (type.kind === 'typeParam' && !type.constraint) return true;
  // Error is held as a value of the runtime's
  if (type.kind === 'class' && ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'Date'].includes(type.name)) return true;
  return type.kind === 'primitive' &&
    type.type !== PrimitiveType.Void && type.type !== PrimitiveType.Never;
}

/** A short text that is the same for two types that are the same, ownership aside */
function typeKey(type: IRType, depth = 0): string {
  if (depth > 3) return type.kind;
  switch (type.kind) {
    case 'primitive': return type.type;
    case 'class':
    case 'interface':
      return `${type.kind}:${type.name}<${(type.typeArgs ?? []).map(a => typeKey(a, depth + 1)).join(',')}>`;
    case 'array': return `array<${typeKey(type.element, depth + 1)}>`;
    case 'struct': return `{${type.fields.map(f => `${f.name}:${typeKey(f.type, depth + 1)}`).join(',')}}`;
    case 'union': return `(${type.types.map(t => typeKey(t, depth + 1)).join('|')})`;
    case 'map': return `${(type as { record?: boolean }).record ? 'record' : 'map'}<${typeKey(type.key, depth + 1)},${typeKey(type.value, depth + 1)}>`;
    case 'set': return `set<${typeKey(type.element, depth + 1)}>`;
    case 'function':
      return type.makes ? `new(${type.params.map(p => typeKey(p, depth + 1)).join(',')})=>${typeKey(type.returnType, depth + 1)}` : type.kind;
    case 'generator':
      return `generator<${[type.element, type.returns, type.sends].map(t => t ? typeKey(t, depth + 1) : '').join(',')}>${type.async ? 'async' : ''}${type.iterable ? 'iterable' : ''}`;
    default: return type.kind;
  }
}

/** Is it a use<T>, or a container of them? Those are held otherwise than the same of a T */
function isWeak(type: IRType): boolean {
  switch (type.kind) {
    case 'class':
    case 'interface': return type.ownership === Ownership.Use;
    case 'array':
    case 'set': return isWeak(type.element);
    case 'map': return isWeak(type.value);
    case 'union': return type.types.some(isWeak);
    default: return false;
  }
}

/** `{ [key: string]: V }` and Record<K, V> */
function recordOf(key: IRType, value: IRType): IRType {
  return { ...types.map(key, value), record: true } as IRType;
}

function isAbsentType(type: IRType): boolean {
  return (type.kind === 'primitive' && type.type === PrimitiveType.Void) ||
    (type.kind === 'nullable' && isAbsentType(type.inner));
}

/** T | undefined (or null) for a primitive T */
function isNumeric(type: IRType): boolean {
  return type.kind === 'primitive' &&
    ([PrimitiveType.Number, PrimitiveType.Integer, PrimitiveType.Integer53] as string[]).includes(type.type);
}

function isOptionalType(type: IRType): boolean {
  if (type.kind !== 'union') return false;
  const present = type.types.filter(t => !isAbsentType(t));
  return present.length === 1 && present.length < type.types.length && (isValueType(present[0]) || isNever(present[0]));
}

function isNever(type: IRType): boolean {
  return type.kind === 'primitive' && type.type === PrimitiveType.Never;
}

function presentType(type: IRType): IRType {
  return type.kind === 'union' ? type.types.find(t => !isAbsentType(t)) ?? type : type;
}

function optionalOf(type: IRType): IRType {
  if (type.kind === 'union' && type.types.filter(t => !isAbsentType(t)).length >= 2) {
    return type.types.some(isAbsentType) ? type : types.union([...type.types, types.void()]);
  }
  return isValueType(type) ? types.union([type, types.void()]) : type;
}

/** The name a parameter with a default value comes in under: the body then declares the real one */
function defaultedName(name: string): string {
  return `${name}_given`;
}

/** Functions of the runtime that C++ finds only by their full name, given a number or as a value */
const GLOBAL_FUNCTIONS = new Set(['isNaN', 'isFinite', 'parseInt', 'parseFloat']);

/** A type the checker could not work out, which says nothing about absence */
/** The types of which `typeof` gives each word */
const OF_TYPEOF: Record<string, (t: IRType) => boolean> = {
  string: t => t.kind === 'primitive' && t.type === PrimitiveType.String,
  number: t => t.kind === 'primitive' && ([PrimitiveType.Number, PrimitiveType.Integer, PrimitiveType.Integer53] as string[]).includes(t.type),
  boolean: t => t.kind === 'primitive' && t.type === PrimitiveType.Boolean,
  bigint: t => t.kind === 'bigint',
  object: t => ['class', 'interface', 'struct', 'array', 'map', 'set', 'tuple', 'regexp'].includes(t.kind),
  function: t => t.kind === 'function',
};

/** Does an expression come to the same whenever it is worked out, and do nothing else? A call may not, nor a new object */
function isPlain(node: ts.Node): boolean {
  const isWrite = ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
    node.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
  return !(isWrite || ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isTaggedTemplateExpression(node) ||
    ts.isArrayLiteralExpression(node) || ts.isObjectLiteralExpression(node) || ts.isFunctionLike(node) || ts.isPostfixUnaryExpression(node) ||
    ts.isPrefixUnaryExpression(node) && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator)) &&
    !ts.forEachChild(node, child => !isPlain(child));
}

/** Is there a finally block in it, past which what it returns is kept? */
function hasFinally(node: ts.Node | undefined): boolean {
  return !!node && !ts.isFunctionLike(node) && !ts.isClassLike(node) &&
    (ts.isTryStatement(node) && !!node.finallyBlock || !!ts.forEachChild(node, hasFinally));
}

/** Is it null, undefined or either, and nothing else? */
function isNothing(type: ts.Type): boolean {
  return (type.isUnion() ? type.types : [type]).every(t => t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined));
}

/** What an array of nothing but null and undefined holds, and what a T given only those is: something optional, whose type never matters */
function neverThere(): IRType {
  return types.union([{ kind: 'primitive', type: PrimitiveType.Never }, types.void()]);
}

function isUnknown(type: ts.Type): boolean {
  return !!(type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown));
}

/** Is it the `a` of `a ?? b`? */
function isBeforeCoalesce(node: ts.Expression): boolean {
  let value: ts.Node = node;
  while (ts.isParenthesizedExpression(value.parent)) value = value.parent;
  return ts.isBinaryExpression(value.parent) && value.parent.left === value &&
    value.parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken;
}

/** Is this the target of `=`, or being compared with null or undefined? */
function isAssignedOrTested(node: ts.Expression): boolean {
  let child: ts.Node = node;
  while (ts.isParenthesizedExpression(child.parent)) child = child.parent;
  const parent = child.parent;
  if (!ts.isBinaryExpression(parent)) return false;
  const operator = parent.operatorToken.kind;
  if (operator === ts.SyntaxKind.EqualsToken) return parent.left === child;
  if (operator !== ts.SyntaxKind.EqualsEqualsEqualsToken &&
      operator !== ts.SyntaxKind.ExclamationEqualsEqualsToken) return false;
  const other = parent.left === child ? parent.right : parent.left;
  return other.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(other) && other.text === 'undefined');
}

/** Is the expression under a `!`? */
function isAsserted(node: ts.Expression): boolean {
  let parent = node.parent;
  while (ts.isParenthesizedExpression(parent)) parent = parent.parent;
  return ts.isNonNullExpression(parent);
}

/**
 * Is a member or an element read straight off it, with no `?.`? TypeScript only
 * allows that of what is there, so it reads as under a `!`.
 */
function isDereferenced(node: ts.Expression): boolean {
  let child: ts.Node = node;
  while (ts.isParenthesizedExpression(child.parent)) child = child.parent;
  const parent = child.parent;
  return (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) &&
    parent.expression === child && !ts.isOptionalChain(parent);
}

const REGEXP_PROPERTIES = ['source', 'flags', 'global', 'ignoreCase', 'multiline', 'sticky', 'dotAll', 'unicode', 'lastIndex'];

const ARITHMETIC = new Set([
  ts.SyntaxKind.PlusToken, ts.SyntaxKind.MinusToken, ts.SyntaxKind.AsteriskToken,
  ts.SyntaxKind.SlashToken, ts.SyntaxKind.PercentToken,
  ts.SyntaxKind.AsteriskAsteriskToken, ts.SyntaxKind.AmpersandToken, ts.SyntaxKind.BarToken,
  ts.SyntaxKind.CaretToken, ts.SyntaxKind.LessThanLessThanToken, ts.SyntaxKind.GreaterThanGreaterThanToken,
  ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
]);

/** The object Node's typings say setTimeout and setInterval give */
function isTimer(type: ts.Type): boolean {
  return ['Timeout', 'Timer'].includes(type.symbol?.name ?? '') &&
    !!type.symbol.declarations?.every(d => d.getSourceFile().isDeclarationFile);
}

/** What `in` finds in any object at all */
/** The classes of errors the language has */
const ERROR_CLASSES: ReadonlySet<string | undefined> = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'EvalError', 'URIError']);

const OF_EVERY_OBJECT = new Set(['constructor', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable',
  'toLocaleString', 'toString', 'valueOf']);

/** Variables, properties, elements and arithmetic on them: reading twice has no effect */
function isRepeatable(node: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) {
    return isRepeatable(node.expression);
  }
  if (ts.isPropertyAccessExpression(node)) return isRepeatable(node.expression);
  if (ts.isElementAccessExpression(node)) {
    return isRepeatable(node.expression) && isRepeatable(node.argumentExpression);
  }
  if (ts.isBinaryExpression(node)) {
    return ARITHMETIC.has(node.operatorToken.kind) &&
      isRepeatable(node.left) && isRepeatable(node.right);
  }
  if (ts.isPrefixUnaryExpression(node)) {
    return node.operator === ts.SyntaxKind.MinusToken && isRepeatable(node.operand);
  }
  return ts.isIdentifier(node) || ts.isLiteralExpression(node) ||
    node.kind === ts.SyntaxKind.ThisKeyword;
}

/** The method that reads or writes a property declared with get or set */
/** What *[Symbol.iterator]() is called in the program built */
const ITERATOR = 'gs_iterator';

/** `...(c && x)`: whatever is false spreads to nothing */
function spreadIf(node: ts.Expression): ts.BinaryExpression | undefined {
  if (ts.isParenthesizedExpression(node)) return spreadIf(node.expression);
  return ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ? node : undefined;
}

/** Is it a value that can be worked out later, or not at all, without a difference? */
function isSettled(value: IRExpr): boolean {
  switch (value.kind) {
    case 'literal': case 'variable': case 'lambda': return true;
    case 'member': return isSettled(value.object);
    case 'unary': return ![UnaryOp.PreIncrement, UnaryOp.PreDecrement, UnaryOp.PostIncrement, UnaryOp.PostDecrement].includes(value.op) && isSettled(value.operand);
    case 'binary': return value.op !== BinaryOp.Assign && isSettled(value.left) && isSettled(value.right);
    case 'conditional': return isSettled(value.condition) && isSettled(value.whenTrue) && isSettled(value.whenFalse);
    default: return false;
  }
}

function accessorName(isGet: boolean, property: string): string {
  return `${isGet ? 'get' : 'set'}_${property}`;
}

/** The module variable that holds a class's static property */
function staticName(className: string, property: string): string {
  return `${className}__${property}`;
}

/** What can be asked of a Uint8Array: what an array answers the same way, changing nothing */
const READS_OF_BYTES = new Set([
  'length', 'slice', 'indexOf', 'lastIndexOf', 'includes', 'join', 'every', 'some', 'find', 'findIndex',
  'forEach', 'reduce',
]);

/** Is it the x of `x?.y`, `x?.[i]` or `x?.()`? */
function isAskedWithQuestionDot(node: ts.Node): boolean {
  const parent = node.parent;
  return (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent) || ts.isCallExpression(parent)) &&
    parent.expression === node && !!parent.questionDotToken;
}

/** Is the expression assigned to: `x = 1`, `x += 1`, `x++`, `[x] = pair`? */
function isWritten(node: ts.Node): boolean {
  const parent = node.parent;
  if (ts.isBinaryExpression(parent)) {
    return parent.left === node && parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
  }
  if (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) {
    return parent.operator === ts.SyntaxKind.PlusPlusToken || parent.operator === ts.SyntaxKind.MinusMinusToken;
  }
  return ts.isArrayLiteralExpression(parent) && isWritten(parent);
}

/** A statement that only concerns types and names */
function isTypeOnly(node: ts.Statement): boolean {
  return ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) ||
    ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ||
    (ts.isExportAssignment(node) && ts.isIdentifier(node.expression)) ||
    (ts.isFunctionDeclaration(node) && !node.body) || isAmbient(node);
}

const MAKER_ELSEWHERE = 'only a function declared at the top of a module, function f(Box: ...) { }, can be given a generic class, in a parameter that is always there';

/** The C++ type of a generic class that a function is given, which is a type parameter of the function's */
function makerType(parameter: string): IRType {
  return { kind: 'typeParam', name: `gs_${parameter}` };
}

function outside(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node.parent)) node = node.parent;
  return node;
}

export class IRLowering {
  private convertingUnions = new Set<ts.Type>();
  private builder = new IRBuilder();
  private typeChecker!: ts.TypeChecker;
  private declaredVariables = new Map<string, IRType>();
  /** Object literals made as one type, each with the others */
  private joined = new Map<ts.Node, Joined>();
  /** The objects that are copied as ones of fewer properties */
  private copiedAsLess: Array<{ node: ts.Node; fields: Array<{ name: string }> }> = [];
  private localGenerics = new Map<IRTypeParam[], ts.Node>();
  private pendingStatics: Array<{ name: string; type: IRType; initializer?: IRExpression }> = [];
  private temporaries = 0; // numbers the variables destructuring makes up
  private expandingAliases = new Set<ts.TypeAliasDeclaration>(); // stops recursive aliases
  private moduleVariables = new Map<string, ts.Declaration>(); // of the file being lowered
  private cells = new Set<ts.Declaration>();
  private strictNulls = false; // without it the checker leaves out null and undefined
  private aliasTypeArguments = new Map<string, IRType>();
  private currentFunctionIsAsync = false;
  private ownershipLookup: DeclaredOwnership | undefined;
  private nominalInterfaces = new Set<ts.InterfaceDeclaration>();
  private nothingFinder!: NothingFinder;
  /** Names of the program's classes (a browser type may share one) */
  private programClassNames = new Set<string>();

  private get declaredOwnership(): DeclaredOwnership {
    return (this.ownershipLookup ??= new DeclaredOwnership(
      this.typeChecker,
      (node, sourceFile) => this.lowerTypeNode(node, sourceFile)
    ));
  }

  lower(original: ts.Program): IRProgram {
    // Several files are joined into one module, which the passes below then take as they find it
    const bundle = bundleModules(original);
    this.segments = bundle.segments;
    let named = withLocalClassesRenamed(bundle.program);
    named = withEdits(named, overloadEdits(named));
    named = withEdits(named, languageFunctionEdits(named));
    for (const find of [patternParameterEdits, recordPatternEdits]) {
      for (let edits = find(named); edits.size > 0; edits = find(named)) named = withEdits(named, edits);
    }
    named = withEdits(named, narrowerResultEdits(named));
    const unclashed = withEdits(named, untoldTypeEdits(named));
    // (in this order: what is found to be a record is then read as one)
    const keyed = withEdits(unclashed, finiteRecordEdits(unclashed));
    const references = referenceObjectEdits(keyed);
    this.referenceObjects = references.names;
    const referred = withEdits(keyed, references.edits);
    const objects = withEdits(referred, objectClassEdits(referred));
    const spread = withEdits(objects, recordSpreadEdits(objects));
    const renamed = withEdits(spread, recordReadEdits(spread));
    const program = withEdits(renamed, keptElementEdits(renamed));
    this.typeChecker = program.getTypeChecker();
    const options = program.getCompilerOptions();
    this.strictNulls = options.strictNullChecks ?? options.strict ?? false;
    this.ownershipLookup = undefined;
    this.nothingFinder = new NothingFinder(this.typeChecker, declared => this.classesBelow(declared));
    this.programClassNames = new Set();
    this.findNominalInterfaces(program);
    this.joined = joinedLiterals(program);
    this.refuseSelfHolding(program);
    const modules: IRModule[] = [];

    for (const sourceFile of program.getSourceFiles()) {
      if (!sourceFile.isDeclarationFile) {
        this.refuseChangedBytes(sourceFile, sourceFile);
        modules.push(this.lowerModule(sourceFile));
      }
    }

    const changed = this.copiedAsLess.length > 0 && new ChangedObjects({ modules });
    for (const { node, fields } of this.copiedAsLess) {
      if (changed && changed.has(fields)) {
        this.unsupported(node, node.getSourceFile(), `an object of more properties is copied where { ${fields.map(f => f.name).join(', ')} } is wanted, ` +
          'and objects of that type are changed or compared: declare the type with all the properties, or make an object of just these');
      }
    }
    return nameTypeParamsApart(declareAhead(liftFunctionsCallingEachOther({ modules }), typeParams => {
      const node = this.localGenerics.get(typeParams)!;
      this.unsupported(node, node.getSourceFile(), 'generic functions declared inside another cannot call each other: declare them at the top of the module');
    }));
  }

  /** A Uint8Array of the language's, not a class of the program that has the name */
  private isBytes(type: ts.Type): boolean {
    const symbol = this.typeChecker.getNonNullableType(type).symbol;
    return symbol?.name === 'Uint8Array' &&
      !!symbol.declarations?.every(d => d.getSourceFile().isDeclarationFile);
  }

  /** The language's ArrayLike<T> itself (not one of several types, as Array.from takes) */
  private arrayLikeElement(type: ts.Type): ts.Type | undefined {
    const present = this.typeChecker.getNonNullableType(type);
    const symbol = present.symbol;
    if (symbol?.name !== 'ArrayLike' || !symbol.declarations?.every(d => d.getSourceFile().isDeclarationFile)) return undefined;
    return this.typeChecker.getIndexTypeOfType(present, ts.IndexKind.Number);
  }

  /**
   * An ArrayLike<T> is held as an array. What is given for one has to be an array already,
   * or a string, whose characters are put in one
   */
  private asArrayLike(node: ts.Expression, value: IRExpr, sourceFile: ts.SourceFile): IRExpr {
    const wanted = this.typeChecker.getContextualType(node);
    if (!wanted || !this.arrayLikeElement(wanted)) return value;
    const given = presentType(value.type);
    if (given.kind === 'array' || this.arrayLikeElement(this.typeChecker.getTypeAtLocation(node))) return value;
    if (this.isCharacters(this.typeChecker.getTypeAtLocation(node)) && !isOptionalType(value.type)) {
      const list = types.array(types.string());
      const callee = expr.variable('gs_units', 0, types.function([value.type], list));
      return expr.call(callee, [value], list);
    }
    if (value.kind === 'literal' && value.value === null) return value;
    this.unsupported(node, sourceFile, 'only an array or a string can be given as an ArrayLike');
  }

  /** The element of the library's Iterable<T>, if that is what the type is */
  private iterableElement(type: ts.Type): ts.Type | undefined {
    const present = this.typeChecker.getNonNullableType(type);
    const symbol = present.symbol;
    if (symbol?.name !== 'Iterable' || !symbol.declarations?.every(d => d.getSourceFile().isDeclarationFile)) return undefined;
    return this.typeChecker.getTypeArguments(present as ts.TypeReference)[0];
  }

  /**
   * A parameter of a library function written as Iterable or ArrayLike takes what that
   * function takes, which is lowered for the function itself
   */
  private isForLibrary(node: ts.Expression): boolean {
    const call = node.parent;
    if (!(ts.isCallExpression(call) || ts.isNewExpression(call))) return false;
    const at = call.arguments?.indexOf(node) ?? -1;
    const declaration = at < 0 ? undefined : this.typeChecker.getResolvedSignature(call)?.declaration;
    if (!declaration || !declaration.getSourceFile().isDeclarationFile) return false;
    const parameter = (declaration as ts.SignatureDeclaration).parameters[at];
    return /Iterable|ArrayLike/.test(parameter?.type?.getText() ?? '');
  }

  /** What is given for an Iterable<T> is wrapped, so that a loop need not know what it was */
  private asIterable(node: ts.Expression, value: IRExpr, sourceFile: ts.SourceFile): IRExpr {
    const wanted = this.typeChecker.getContextualType(node);
    const element = wanted && this.iterableElement(wanted);
    if (!element || this.isForLibrary(node)) return value;
    if (value.kind === 'literal' && (value.value === null || value.value === undefined)) return value;
    const item = this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(element));
    const result: IRType = { kind: 'generator', element: item, iterable: true };
    const wrap = (name: string, given: IRExpr) => {
      const callee = { ...expr.variable(name, 0, types.function([given.type], result)), typeArgs: [item] };
      return expr.call(callee as IRExpr, [given], result);
    };
    const own = this.walked(node, value);
    if (own !== value) return wrap('gs_iterableFrom', own);
    // Something that may be missing is wrapped when it is there
    const given = presentType(value.type);
    const optional = isOptionalType(value.type);
    if (given.kind === 'generator' && given.iterable && optional) return value;
    if (given.kind === 'array' || given.kind === 'set' || given.kind === 'map' || given.kind === 'generator' ||
        this.isCharacters(this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(node)))) {
      const wrapped = wrap('gs_iterable', value);
      return optional ? { ...wrapped, type: optionalOf(result) } : wrapped;
    }
    this.unsupported(node, sourceFile, 'only an array, a set, a map, a string or a generator can be given as an Iterable');
  }

  private isCharacters(type: ts.Type): boolean {
    return type.isUnion() ? type.types.every(t => this.isCharacters(t)) : !!(type.flags & ts.TypeFlags.StringLike);
  }

  /**
   * A Uint8Array is held as an array of numbers, which reads as one does. Writing into it
   * would have to keep each number to a byte, so bytes can only be read and passed on
   */
  private refuseChangedBytes(node: ts.Node, sourceFile: ts.SourceFile): void {
    const bytes = (e: ts.Expression) => this.isBytes(this.typeChecker.getTypeAtLocation(e));
    const refuse = (what: string) => this.unsupported(node, sourceFile, `${what}: the bytes of a Uint8Array can only be read`);
    // (a type written out names it too, and is not an expression)
    if (ts.isNewExpression(node) && bytes(node)) refuse('new Uint8Array is not supported yet');
    if (ts.isElementAccessExpression(node) && bytes(node.expression) && isWritten(node)) {
      refuse('changing a byte is not supported yet');
    }
    if (ts.isPropertyAccessExpression(node) && bytes(node.expression) && !READS_OF_BYTES.has(node.name.text)) {
      refuse(`Uint8Array.${node.name.text} is not supported yet`);
    }
    ts.forEachChild(node, child => this.refuseChangedBytes(child, sourceFile));
  }

  /**
   * A plain object is a value, so one of a type that holds itself (a tree, a list of links) has
   * no size C++ can give it. A class is held by reference, and can
   */
  private refuseSelfHolding(program: ts.Program): void {
    const own = (type: ts.Type) => !!type.symbol?.declarations?.some(d => !d.getSourceFile().isDeclarationFile &&
      (ts.isInterfaceDeclaration(d) && !this.nominalInterfaces.has(d) || ts.isTypeLiteralNode(d)));
    /** The types that a value of this one has inside it */
    const held = (type: ts.Type): readonly ts.Type[] => {
      if (type.isUnion()) return type.types;
      if (!(type.flags & ts.TypeFlags.Object)) return [];
      if (this.typeChecker.isArrayType(type) || this.typeChecker.isTupleType(type) ||
          ['Map', 'Set'].includes(type.symbol?.name ?? '')) {
        return this.typeChecker.getTypeArguments(type as ts.TypeReference);
      }
      const indexed = recordValue(type);
      if (!own(type)) return indexed ? [indexed] : [];
      const fields = type.getProperties().filter(p => !(p.flags & ts.SymbolFlags.Method))
        .map(p => this.typeChecker.getTypeOfSymbol(p))
        .filter(t => this.typeChecker.getNonNullableType(t).getCallSignatures().length === 0);
      return indexed ? [...fields, indexed] : fields;
    };
    const visit = (node: ts.Node, sourceFile: ts.SourceFile): void => {
      if ((ts.isInterfaceDeclaration(node) && !this.nominalInterfaces.has(node) || ts.isTypeAliasDeclaration(node)) &&
          !node.typeParameters?.length) {
        const declared = this.typeChecker.getTypeAtLocation(node.name);
        const seen = new Set<ts.Type>();
        const reaches = (type: ts.Type): boolean => held(type).some(inner => {
          if (inner === declared) return true;
          if (seen.has(inner)) return false;
          seen.add(inner);
          return reaches(inner);
        });
        if (reaches(declared)) {
          this.unsupported(node, sourceFile, 'a type that holds itself is not supported for plain objects, ' +
            'which are values: write it as a class');
        }
      }
      ts.forEachChild(node, child => visit(child, sourceFile));
    };
    for (const sourceFile of program.getSourceFiles()) {
      if (!sourceFile.isDeclarationFile) visit(sourceFile, sourceFile);
    }
  }

  /**
   * An interface that a class implements is used by reference, like a class,
   * and so is every interface connected to it by 'extends'.
   */
  private findNominalInterfaces(program: ts.Program): void {
    const interfaces: ts.InterfaceDeclaration[] = [];
    const implemented: ts.InterfaceDeclaration[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isInterfaceDeclaration(node)) {
        interfaces.push(node);
      } else if (ts.isClassDeclaration(node)) {
        if (node.name) this.programClassNames.add(node.name.text);
        for (const property of this.typeChecker.getTypeAtLocation(node).getProperties()) {
          this.classesWith.set(property.name, [...(this.classesWith.get(property.name) ?? []), node]);
        }
        implemented.push(...this.baseDeclarations(node, ts.SyntaxKind.ImplementsKeyword)
          .filter(ts.isInterfaceDeclaration));
      }
      ts.forEachChild(node, visit);
    };
    for (const sourceFile of program.getSourceFiles()) {
      if (!sourceFile.isDeclarationFile) visit(sourceFile);
    }

    const linked = new Map<ts.InterfaceDeclaration, ts.InterfaceDeclaration[]>();
    const link = (a: ts.InterfaceDeclaration, b: ts.InterfaceDeclaration) =>
      linked.set(a, [...(linked.get(a) ?? []), b]);
    for (const child of interfaces) {
      for (const parent of this.baseDeclarations(child, ts.SyntaxKind.ExtendsKeyword)) {
        if (ts.isInterfaceDeclaration(parent)) {
          link(child, parent);
          link(parent, child);
        }
      }
    }

    this.nominalInterfaces = new Set();
    while (implemented.length > 0) {
      const next = implemented.pop()!;
      if (this.nominalInterfaces.has(next)) continue;
      this.nominalInterfaces.add(next);
      implemented.push(...(linked.get(next) ?? []));
    }
  }

  /** The classes that have a member of each name */
  private classesWith = new Map<string, ts.ClassDeclaration[]>();

  /** Does a class that extends or implements the declared one have a member of this name? */
  private isAddedTo(declared: ts.Declaration, name: string): boolean {
    return !!this.classesWith.get(name)?.some(c => this.derivesFrom(c, declared));
  }

  private derivesFrom(from: ts.ClassDeclaration | ts.InterfaceDeclaration, declared: ts.Declaration): boolean {
    return [ts.SyntaxKind.ExtendsKeyword, ts.SyntaxKind.ImplementsKeyword].some(keyword =>
      this.baseDeclarations(from, keyword).some(base => base === declared || this.derivesFrom(base, declared)));
  }

  /** The program's own declarations named in an extends or implements clause */
  private baseDeclarations(
    node: ts.ClassDeclaration | ts.InterfaceDeclaration,
    keyword: ts.SyntaxKind
  ): Array<ts.ClassDeclaration | ts.InterfaceDeclaration> {
    const clause = node.heritageClauses?.find(c => c.token === keyword);

    return (clause?.types ?? []).flatMap(({ expression }) => {
      let symbol = this.typeChecker.getSymbolAtLocation(expression);
      if (symbol && symbol.flags & ts.SymbolFlags.Alias) {
        symbol = this.typeChecker.getAliasedSymbol(symbol); // follow imports
      }
      const base = symbol?.declarations?.find(
        (d): d is ts.ClassDeclaration | ts.InterfaceDeclaration =>
          (ts.isClassDeclaration(d) || ts.isInterfaceDeclaration(d)) &&
          !d.getSourceFile().isDeclarationFile
      );
      return base ? [base] : [];
    });
  }

  /** `extends Error` (or TypeError, RangeError): the runtime's own class, which the program does not declare */
  private errorBase(node: ts.ClassDeclaration): string | undefined {
    const clause = node.heritageClauses?.find(c => c.token === ts.SyntaxKind.ExtendsKeyword);
    const name = clause?.types[0]?.expression;
    if (!name || !ts.isIdentifier(name) || !['Error', 'TypeError', 'RangeError', 'SyntaxError'].includes(name.text)) return undefined;
    const symbol = this.typeChecker.getSymbolAtLocation(name);
    return symbol?.declarations?.every(d => d.getSourceFile().isDeclarationFile) ? name.text : undefined;
  }

  /** The types a class or interface gives to each of its bases, in the order of baseNames */
  private baseTypeArguments(
    node: ts.ClassDeclaration | ts.InterfaceDeclaration,
    keyword: ts.SyntaxKind,
    sourceFile: ts.SourceFile
  ): IRType[][] {
    const clause = node.heritageClauses?.find(c => c.token === keyword);
    return (clause?.types ?? []).flatMap(base => {
      let symbol = this.typeChecker.getSymbolAtLocation(base.expression);
      if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = this.typeChecker.getAliasedSymbol(symbol);
      const own = symbol?.declarations?.some(d =>
        (ts.isClassDeclaration(d) || ts.isInterfaceDeclaration(d)) && !d.getSourceFile().isDeclarationFile);
      return own ? [(base.typeArguments ?? []).map(a => this.lowerTypeNode(a, sourceFile))] : [];
    });
  }

  /** `{ key: value }` when there is something to say, otherwise nothing */
  private withArgs<T>(key: string, value: T | undefined, worth: (value: T) => boolean = v => (v as any)?.length > 0): Record<string, T> {
    return value !== undefined && worth(value) ? { [key]: value } : {};
  }

  private lowerTypeParams(params: ts.NodeArray<ts.TypeParameterDeclaration> | undefined, sourceFile: ts.SourceFile) {
    return params?.map(p => ({
      name: p.name.text,
      ...(p.default ? { default: this.lowerTypeNode(p.default, sourceFile) } : {}),
    }));
  }

  private baseNames(
    node: ts.ClassDeclaration | ts.InterfaceDeclaration,
    keyword: ts.SyntaxKind
  ): string[] {
    return this.baseDeclarations(node, keyword).map(d => d.name!.text);
  }

  /**
   * The statements of a module, with those of its namespaces in their place: a
   * namespace is only a name for a group of declarations, so its members become
   * declarations of the module, which refer to each other by their own names
   */
  private flattenNamespaces(sourceFile: ts.SourceFile): ts.Node[] {
    const result: ts.Node[] = [];
    const declared = new Map<string, string>();
    const note = (name: string, owner: string, node: ts.Node) => {
      const before = declared.get(name);
      if (before !== undefined && before !== owner) {
        this.unsupported(node, sourceFile,
          `the name ${name} is declared in ${before || 'the module'} and in ${owner || 'the module'}: give them different names`);
      }
      declared.set(name, owner);
    };
    const visit = (statements: readonly ts.Node[], owner: string) => {
      for (const statement of statements) {
        if (ts.isModuleDeclaration(statement) && !isAmbient(statement)) {
          if (!ts.isIdentifier(statement.name) || !statement.body || !ts.isModuleBlock(statement.body)) {
            this.unsupported(statement, sourceFile, 'only `namespace Name { ... }` is supported');
          }
          const inner = owner ? `${owner}.${statement.name.text}` : statement.name.text;
          visit(statement.body.statements, inner);
          continue;
        }
        if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) ||
            ts.isInterfaceDeclaration(statement) || ts.isEnumDeclaration(statement) ||
            ts.isTypeAliasDeclaration(statement)) {
          if (statement.name) note(statement.name.text, owner, statement);
        } else if (ts.isVariableStatement(statement)) {
          for (const d of statement.declarationList.declarations) {
            if (ts.isIdentifier(d.name)) note(d.name.text, owner, statement);
          }
        }
        result.push(statement);
      }
    };
    visit(sourceFile.statements, '');
    return result;
  }

  /** Is the expression the name of a namespace, as `A` in `A.f`? */
  private isNamespaceName(node: ts.Node): boolean {
    const symbol = this.typeChecker.getSymbolAtLocation(node);
    return !!symbol && (symbol.flags & (ts.SymbolFlags.ValueModule | ts.SymbolFlags.NamespaceModule)) !== 0 &&
      !!symbol.declarations?.some(d => ts.isModuleDeclaration(d) && !isAmbient(d) && !d.getSourceFile().isDeclarationFile);
  }

  /** `A.f` and `A.B.f` name what is declared in the namespace: that is `f` */
  private namespaceMember(node: ts.Node): ts.Identifier | undefined {
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name) && this.isNamespaceName(node.expression)) {
      return node.name;
    }
    if (ts.isQualifiedName(node) && this.isNamespaceName(node.left)) return node.right;
    return undefined;
  }

  /**
   * `process.argv`, `process.exit()` and the rest of what a program has of Node's
   * `process`. Nothing declares it for the code generator, so its types are said
   * here. A `process` of the program's own is left as it is.
   */
  private processMember(node: ts.Expression): IRExpr | undefined {
    if (!ts.isPropertyAccessExpression(node) || !ts.isIdentifier(node.expression) || node.expression.text !== 'process') {
      return undefined;
    }
    const symbol = this.typeChecker.getSymbolAtLocation(node.expression);
    if (symbol?.declarations?.some(d => !d.getSourceFile().isDeclarationFile)) return undefined;
    const known: Record<string, IRType> = {
      argv: types.array(types.string()),
      exitCode: types.number(),
      exit: types.function([types.number()], types.void()),
      cwd: types.function([], types.string()),
    };
    const name = node.name.text;
    if (!known[name]) {
      this.unsupported(node, node.getSourceFile(), 'of `process`, only argv, exit, exitCode and cwd are there');
    }
    return expr.fieldAccess(expr.variable('gs_process', 0, { kind: 'object' }), name, known[name]);
  }

  private lowerModule(sourceFile: ts.SourceFile): IRModule {
    this.builder.resetVersions();
    this.declaredVariables.clear();
    const declarations: IRDeclaration[] = [];
    const initStatements: IRStatement[] = [];
    const globals: Array<{ name: string; type: IRType }> = [];
    const usedInside = this.usedByFunctions(sourceFile);
    this.cells = findCells(sourceFile, this.typeChecker);
    this.checkCells(sourceFile);
    
    this.flattenNamespaces(sourceFile).forEach((node) => {
      // Taking a value apart runs in main(), as the rest of the module's statements do
      if (this.isDestructuring(node)) {
        if (ts.isVariableStatement(node)) this.checkNotUsedByFunctions(node, sourceFile);
        initStatements.push(...this.lowerStatementsOf(node as ts.Statement, sourceFile));
        return;
      }
      // const f = <T>(x: T) => ... is a generic function by another spelling
      const generic = this.genericArrow(node);
      if (generic) {
        declarations.push(this.lowerGenericArrow(generic.name, generic.arrow, sourceFile));
        return;
      }
      // Special handling for variable statements at top level
      if (ts.isVariableStatement(node)) {
        if (!isAmbient(node)) this.lowerEach(node, () => {
          const varDecl = this.singleDeclaration(node.declarationList, sourceFile);
          // Check if variable is immutable (const) AND initializer is compile-time constant
          const isConst = (node.declarationList.flags & ts.NodeFlags.Const) !== 0;
          if (isConst && varDecl.initializer && this.isCompileTimeConstant(varDecl.initializer)) {
            // Treat as const declaration
            const decl = this.lowerDeclaration(node, sourceFile);
            if (decl) declarations.push(decl);
          } else {
            // Treat as initialization statement in main() (either mutable or non-constant)
            const stmt = this.lowerStatementAST(node, sourceFile);
            if (stmt?.kind === 'variableDeclaration' && usedInside.has(varDecl)) {
              // main() cannot lend a function its locals: declare it outside,
              // which means writing out its type
              if (isAbsentType(stmt.variableType) && isNothing(this.typeChecker.getTypeAtLocation(varDecl))) {
                stmt.variableType = types.nullable(types.void());
              } else if (stmt.variableType.kind === 'primitive' &&
                  stmt.variableType.type === PrimitiveType.Void) {
                this.unsupported(
                  varDecl, sourceFile,
                  'a module variable used by a function needs a type annotation'
                );
              }
              if (this.isBuiltInObject(varDecl, stmt.variableType)) {
                this.unsupported(
                  varDecl, sourceFile,
                  'a module variable holding a built-in object cannot be used by a function yet'
                );
              }
              globals.push({ name: stmt.name, type: stmt.variableType });
              if (stmt.initializer) {
                initStatements.push({ kind: 'assignment', target: stmt.name, value: stmt.initializer });
              }
            } else if (stmt) {
              initStatements.push(stmt);
            }
          }
          return [];
        });
      } else {
        const decl = this.lowerDeclaration(node, sourceFile);
        for (const { name, type, initializer } of this.pendingStatics.splice(0)) {
          globals.push({ name, type });
          if (initializer) initStatements.push({ kind: 'assignment', target: name, value: initializer });
        }
        if (decl) {
          declarations.push(decl);
        } else if (ts.isStatement(node)) {
          // Handle all top-level statements (not just expression statements)
          initStatements.push(...this.lowerStatementsOf(node, sourceFile));
        }
      }
    });

    declarations.push(...this.hoistedClasses.splice(0));
    globals.push(...this.hoistedStatics.splice(0));

    return {
      path: sourceFile.fileName,
      declarations,
      imports: [],
      initStatements: initStatements.length > 0 ? initStatements : undefined,
      globals: globals.length > 0 ? globals : undefined,
    };
  }

  /** The class `this` is in a static method: the one it is called on, which may be one derived from the method's */
  private classOfThis(node: ts.Expression, sourceFile: ts.SourceFile): string {
    const cls = this.typeChecker.getTypeAtLocation(node).symbol;
    const derives = (n: ts.Node): boolean => ts.isHeritageClause(n) && n.token === ts.SyntaxKind.ExtendsKeyword &&
      n.types.some(t => this.typeChecker.getSymbolAtLocation(t.expression) === cls) || !!ts.forEachChild(n, derives);
    if (derives(sourceFile)) this.unsupported(node, sourceFile, 'which class `this` is in a static method is not known where others extend it: write the name of the class');
    return cls.name;
  }

  /** The class whose name `A.name` is, unless that is a static property of its own */
  private classNamed(node: ts.PropertyAccessExpression, sourceFile: ts.SourceFile): string | undefined {
    const property = this.typeChecker.getSymbolAtLocation(node.name);
    if (!property?.declarations?.every(d => d.getSourceFile().isDeclarationFile)) return undefined;
    if (node.expression.kind === ts.SyntaxKind.ThisKeyword) {
      const isStatic = this.typeChecker.getTypeAtLocation(node.expression).getConstructSignatures().length > 0;
      return isStatic ? this.classOfThis(node.expression, sourceFile) : undefined;
    }
    const written = this.namespaceMember(node.expression) ?? node.expression;
    if (!ts.isIdentifier(written)) return undefined;
    const symbol = this.symbolOf(written);
    const isClass = symbol?.declarations?.some(d => ts.isClassDeclaration(d) ||
      d.getSourceFile().isDeclarationFile && this.typeChecker.getTypeAtLocation(written).getConstructSignatures().length > 0);
    return isClass ? written.text : undefined;
  }

  /** The class a name in an expression is that of: one of the program's, or an error of the language's */
  private classOf(node: ts.Expression): ts.Symbol | undefined {
    const written = this.namespaceMember(node) ?? node;
    if (!ts.isIdentifier(written)) return undefined;
    let symbol = this.symbolOf(written);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = this.typeChecker.getAliasedSymbol(symbol);
    if (symbol?.declarations?.some(d => ts.isClassDeclaration(d) && !d.getSourceFile().isDeclarationFile)) return symbol;
    return symbol && ERROR_CLASSES.has(symbol.name) && symbol.declarations?.every(d => d.getSourceFile().isDeclarationFile) ? symbol : undefined;
  }

  /** The type of a class held as a value: `typeof A`, `new (n: number) => A`, or one of several of those */
  private makesType(tsType: ts.Type, visited: Set<ts.Type> = new Set()): (IRType & { kind: 'function' }) | undefined {
    const [signature] = tsType.getConstructSignatures();
    if (!signature || tsType.getCallSignatures().length > 0 && !ERROR_CLASSES.has(tsType.symbol?.name.replace(/Constructor$/, ''))) return undefined;
    const members = tsType.isUnion() ? tsType.types : [tsType];
    if (!members.every(m => ERROR_CLASSES.has(m.symbol?.name.replace(/Constructor$/, '')) ||
        m.symbol?.declarations?.some(d => !d.getSourceFile().isDeclarationFile))) return undefined;
    // (an error of the language's takes its message, and what caused it, which is not held)
    const params = this.makerParameters(signature);
    const type = this.functionType(
      params.map(p => this.convertTsTypeToIRType(this.typeChecker.getTypeOfSymbolAtLocation(p, p.valueDeclaration!), visited)),
      this.convertTsTypeToIRType(signature.getReturnType(), visited), params.map(p => p.valueDeclaration)
    );
    return type.kind === 'function' ? { ...type, makes: true } : undefined;
  }

  private makerParameters(signature: ts.Signature): ts.Symbol[] {
    return signature.declaration?.getSourceFile().isDeclarationFile ? signature.getParameters().slice(0, 1) : signature.getParameters();
  }

  /** A parameter for a generic class: `new <T>() => Queue<T>`, of which new Queue<number>() makes one and new Queue<string>() another */
  private isMaker(node: ts.Node | undefined): boolean {
    if (!node || !ts.isParameter(node) || !ts.isIdentifier(node.name)) return false;
    const [signature] = this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(node)).getConstructSignatures();
    return !!signature?.typeParameters?.length && !signature.declaration?.getSourceFile().isDeclarationFile;
  }

  /** Is a class given to a function of the program's in such a parameter? */
  private isGivenToMaker(node: ts.Expression): boolean {
    const { parent } = node;
    if (!ts.isCallExpression(parent) || parent.arguments.some(ts.isSpreadElement)) return false;
    const at = parent.arguments.indexOf(node);
    return at >= 0 && this.isMaker(this.typeChecker.getResolvedSignature(parent)?.declaration?.parameters[at]);
  }

  /** A generic class given to a function that makes instances of it of any type: `<T>() => new ArrayQueue<T>()` */
  private genericMaker(node: ts.Expression, symbol: ts.Symbol, own: ts.Signature, wanted: ts.Signature, sourceFile: ts.SourceFile): IRExpr {
    const declaration = symbol.declarations?.find(ts.isClassDeclaration);
    const asked = this.typeChecker.getNonNullableType(wanted.getReturnType());
    // class Pair<A, B> implements Two<B, A> is given its types in another order
    const inOrder = (type: ts.Type, signature: ts.Signature): boolean => {
      const given = this.typeChecker.getTypeArguments(type as ts.TypeReference);
      return given.length === signature.typeParameters!.length && given.every((t, i) => t === signature.typeParameters![i]);
    };
    const implemented = declaration?.heritageClauses?.flatMap(c => [...c.types]).map(t => this.typeChecker.getTypeAtLocation(t)).find(t => t.symbol === asked.symbol);
    const given = [...own.parameters, ...wanted.parameters].map(p => p.valueDeclaration as ts.ParameterDeclaration);
    if (own.typeParameters!.length !== wanted.typeParameters!.length || !declaration ||
        own.typeParameters!.length > 1 && !(inOrder(asked, wanted) && (asked.symbol === symbol || implemented && inOrder(implemented, own))) ||
        given.some(p => p.dotDotDotToken) || declaration.modifiers?.some(m => m.kind === ts.SyntaxKind.AbstractKeyword)) {
      this.unsupported(node, sourceFile, `${symbol.name} cannot be given as a generic class here yet: it takes other type parameters than are wanted, or a rest parameter`);
    }
    const names = own.typeParameters!.map((_, i) => ({ name: `gs_T${i}` }));
    const of = (type: ts.Type, signature: ts.Signature) => withGiven(this.convertTsTypeToIRType(type),
      new Map(signature.typeParameters!.map((p, i) => [p.symbol.name, { kind: 'typeParam', ...names[i] } as IRType])));
    const typeOf = (p: ts.Symbol, signature: ts.Signature): IRType => {
      const type = of(this.typeChecker.getTypeOfSymbolAtLocation(p, node), signature);
      const written = p.valueDeclaration as ts.ParameterDeclaration;
      return written.questionToken || written.initializer ? optionalOf(type) : type;
    };
    const params = wanted.parameters.map((p, i): IRParam =>
      ({ name: `gs_p${i}`, type: own.parameters[i] ? typeOf(own.parameters[i], own) : typeOf(p, wanted) }));
    const args = params.slice(0, own.parameters.length).map(p => expr.variable(p.name, 0, p.type));
    const returned = of(asked, wanted);
    const made = expr.new(symbol.name, args, of(own.getReturnType(), own));
    const maker = expr.lambda(params, this.builder.functionBody([stmts.return(this.convertExprToExpression(made))]), [],
      types.function(params.map(p => p.type), returned), returned);
    return Object.assign(maker, { typeParams: names });
  }

  /** A class of the program's where a value is wanted: `{ P }`, `make(Square)` */
  private classValue(node: ts.Expression, symbol: ts.Symbol, sourceFile: ts.SourceFile): IRExpr {
    const own = this.typeChecker.getTypeOfSymbolAtLocation(symbol, node);
    // (in a list or a condition with no type written, it is one of all that are there)
    const around = ts.isArrayLiteralExpression(node.parent)
      ? this.typeChecker.getIndexTypeOfType(this.typeChecker.getTypeAtLocation(node.parent), ts.IndexKind.Number)
      : ts.isConditionalExpression(node.parent) ? this.typeChecker.getTypeAtLocation(node.parent) : undefined;
    const context = this.typeChecker.getContextualType(node) ?? around;
    const place = context && this.typeChecker.getNonNullableType(context);
    const wanted = place?.getConstructSignatures()[0];
    const [signature, another] = own.getConstructSignatures();
    if (!signature || another && !signature.declaration?.getSourceFile().isDeclarationFile) {
      this.unsupported(node, sourceFile, 'a class with several constructors cannot be used as a value yet');
    }
    const isGeneric = !!signature.typeParameters?.length && this.isGivenToMaker(node);
    const type = place && wanted && this.makesType(place) || this.makesType(own);
    if (!type) this.unsupported(node, sourceFile, 'a class can be a value where its type is typeof the class, or new (...) => what it makes');
    let instance = this.convertTsTypeToIRType(signature.getReturnType());
    if (signature.typeParameters?.length && !isGeneric) {
      const made = type.returnType;
      if (!wanted || made.kind !== 'class' || made.name !== symbol.name || !made.typeArgs?.length || wanted.typeParameters?.length) {
        this.unsupported(node, sourceFile, 'a generic class can only be a value where it is said what it holds: new () => Box<number>');
      }
      instance = made;
    }
    const declaration = symbol.declarations?.find(ts.isClassDeclaration);
    // (TypeScript takes any class that makes something of the same shape)
    const kin = (made: ts.Type, asked: ts.Type): boolean => {
      if (asked.isUnion()) return asked.types.some(t => kin(made, t));
      const target = asked.symbol?.declarations?.find((d): d is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(d) && this.nominalInterfaces.has(d));
      return !!(asked.flags & ts.TypeFlags.TypeParameter) || made.symbol === asked.symbol ||
        !!target && !!declaration && this.derivesFrom(declaration, target) ||
        !!made.isClassOrInterface() && this.typeChecker.getBaseTypes(made).some(t => kin(t, asked)) ||
        !!(made as ts.TypeReference).target && (made as ts.TypeReference).target !== made && kin((made as ts.TypeReference).target, asked);
    };
    if (wanted && !kin(signature.getReturnType(), this.typeChecker.getNonNullableType(wanted.getReturnType()))) {
      this.unsupported(node, sourceFile, `${symbol.name} does not extend or implement what the class wanted here makes`);
    }
    if (isGeneric) return this.genericMaker(node, symbol, signature, wanted!, sourceFile);
    const base = declaration?.heritageClauses?.find(c => c.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression.getText();
    const named = [
      expr.literal(shownName(symbol.name), types.string()),
      declaration ? expr.literal(shownName(base ?? ''), types.string()) : expr.literal(null, types.void()),
    ];
    const callee = { ...expr.variable('gs_class', 0, types.function([], type)), typeArgs: [type, instance] } as IRExpr;
    if (declaration?.modifiers?.some(m => m.kind === ts.SyntaxKind.AbstractKeyword)) return expr.call(callee, named, type);

    // (a) => new A(a), with the parameters that are given
    const given = this.makerParameters(signature);
    const written = given.map(p => p.valueDeclaration as ts.ParameterDeclaration);
    const restAt = written.findIndex(p => !!p.dotDotDotToken);
    const fixed = restAt >= 0 ? restAt : given.length;
    const spread = this.restIndex(wanted);
    const count = wanted ? type.params.length : given.length;
    const taken = (i: number): IRType => {
      const said = this.convertTsTypeToIRType(this.typeChecker.getTypeOfSymbolAtLocation(given[i], node));
      if (signature.typeParameters?.length) return type.params[i];
      if (!declaration) return wanted && spread === undefined ? type.params[i] : optionalOf(types.string());
      return written[i].questionToken || written[i].initializer ? optionalOf(said) : said;
    };
    const params: IRParam[] = [];
    const args: IRExpr[] = [];
    const take = (type: IRType): IRExpr => {
      const name = `gs_p${params.length}`;
      params.push({ name, type });
      return expr.variable(name, 0, type);
    };
    for (let i = 0; i < fixed; i++) {
      if (spread !== undefined || i < count) {
        const arg = take(taken(i));
        // (the message of an error of the language's is '' where there is none)
        args.push(declaration || !isOptionalType(arg.type) ? arg
          : expr.call(expr.fieldAccess(arg, 'value_or', types.function([types.string()], types.string()), false), [expr.literal('', types.string())], types.string()));
      }
      else if (restAt >= 0) args.push(expr.variable('{}', 0, types.void()));
    }
    if (restAt >= 0) {
      const list = taken(restAt);
      if (spread !== undefined || !wanted) args.push(take(list));
      else {
        const element = list.kind === 'array' ? list.element : types.void();
        args.push(expr.array(Array.from({ length: Math.max(0, count - fixed) }, () => take(element)), list));
      }
    }
    const make = expr.lambda(params, this.builder.functionBody([stmts.return(this.convertExprToExpression(expr.new(symbol.name, args, instance)))]),
      [], types.function(params.map(p => p.type), instance));
    return expr.call(callee, [...named, this.fromRest(node, make, wanted, written)], type);
  }

  /** What is read of a class held as a value: its name, or a static member of the class it is said to be */
  private ofClassValue(node: ts.PropertyAccessExpression, sourceFile: ts.SourceFile): IRExpr | undefined {
    if (node.expression.kind === ts.SyntaxKind.ThisKeyword || this.classOf(node.expression) || this.namespaceMember(node)) return undefined;
    const holder = this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(node.expression));
    if (holder.getConstructSignatures().length === 0 || !this.makesType(holder)) return undefined;
    const member = this.typeChecker.getSymbolAtLocation(node.name)?.declarations?.find((d): d is ts.PropertyDeclaration | ts.MethodDeclaration =>
      (ts.isPropertyDeclaration(d) || ts.isMethodDeclaration(d)) && ts.isClassDeclaration(d.parent) && !d.getSourceFile().isDeclarationFile);
    if (!member) {
      if (node.name.text !== 'name') this.unsupported(node, sourceFile, 'only the name and the static members of a class can be read from a value that holds it');
      const held = this.lowerExpr(node.expression, sourceFile);
      return expr.call(expr.fieldAccess(held, 'name', types.function([], types.string()), false), [], types.string());
    }
    // (it may hold a class derived from the one it is said to be)
    const cls = member.parent as ts.ClassDeclaration;
    const replaced = (n: ts.Node): boolean => ts.isClassDeclaration(n) && n !== cls && this.derivesFrom(n, cls) &&
      n.members.some(m => m.name && ts.isIdentifier(m.name) && m.name.text === node.name.text &&
        ts.canHaveModifiers(m) && ts.getModifiers(m)?.some(x => x.kind === ts.SyntaxKind.StaticKeyword)) || !!ts.forEachChild(n, replaced);
    if (replaced(cls.getSourceFile())) {
      this.unsupported(node, sourceFile, `which ${node.name.text} is meant is not known where a class that extends ${cls.name?.text} has one of its own: write the name of the class`);
    }
    return expr.variable(cls.name!.text, 0, types.class(cls.name!.text, Ownership.Own));
  }

  /** Classes declared inside functions, which the module declares */
  private hoistedClasses: IRDeclaration[] = [];
  private hoistedStatics: Array<{ name: string; type: IRType }> = [];

  /** A class in a function can move to the module when it uses nothing of the function's and its name is free */
  private checkLocalClass(node: ts.ClassDeclaration, sourceFile: ts.SourceFile): void {
    const name = node.name!.text;
    const taken = this.hoistedClasses.some(d => 'name' in d && d.name === name) ||
      sourceFile.statements.some(st => (ts.isClassDeclaration(st) || ts.isFunctionDeclaration(st) ||
        ts.isInterfaceDeclaration(st) || ts.isEnumDeclaration(st)) && st.name?.text === name);
    if (taken) {
      this.unsupported(node, sourceFile, `a class in a function takes its name from the module: ${name} is already declared there or in another function`);
    }
    const visit = (child: ts.Node): void => {
      if (ts.isIdentifier(child)) {
        const declaration = this.typeChecker.getSymbolAtLocation(child)?.valueDeclaration;
        if (declaration && !(declaration.pos >= node.pos && declaration.end <= node.end) &&
            (ts.isVariableDeclaration(declaration) || ts.isParameter(declaration) || ts.isFunctionDeclaration(declaration)) &&
            !declaration.getSourceFile().isDeclarationFile) {
          const around = ts.findAncestor(declaration.parent, n => ts.isFunctionLike(n) || ts.isModuleBlock(n) || ts.isSourceFile(n) ||
            ts.isBlock(n) || ts.isIterationStatement(n, false) || ts.isCaseBlock(n) || ts.isCatchClause(n))!;
          if (ts.findAncestor(around, ts.isFunctionLike)) {
            this.unsupported(child, sourceFile, 'a class in a function cannot use the variables or functions of that function: declare it outside');
          } else if (!ts.isModuleBlock(around) && !ts.isSourceFile(around)) {
            this.unsupported(child, sourceFile, 'a class in a block cannot use the variables or functions of that block: declare it outside');
          }
        }
      }
      ts.forEachChild(child, visit);
    };
    visit(node);
  }

  /** Refuse the shared variables that cannot be given a cell yet */
  private checkCells(sourceFile: ts.SourceFile): void {
    for (const declaration of this.cells) {
      const what = loopOf(declaration)
        ? 'a `for` loop variable changed outside the loop\'s own step'
        : ts.isBindingElement(declaration) ? 'a destructured variable that is reassigned'
        : ts.isCatchClause(declaration.parent) ? 'a caught value that is reassigned'
        : ts.isParameter(declaration) && ts.isConstructorDeclaration(declaration.parent)
          ? 'a constructor parameter that is reassigned'
          : undefined;
      if (what) {
        this.unsupported(
          declaration, sourceFile,
          `${what} cannot be used by a closure that may outlive it yet`
        );
      }
    }
  }

  private lowerParams(
    node: ts.SignatureDeclaration, sourceFile: ts.SourceFile
  ): IRParam[] {
    return node.parameters.map((p, i) => {
      // `n = 5`: the caller may leave it out, so it comes in as an optional, and the body
      // starts by giving `n` its value (see lowerFunctionBody)
      if (p.initializer && ts.isIdentifier(p.name)) {
        if (this.cells.has(p)) this.unsupported(p, sourceFile, 'a parameter with a default value that a closure keeps and changes is not supported yet');
        return { name: defaultedName(p.name.text), type: optionalOf(this.declaredParamType(p, sourceFile)), optional: true };
      }
      if (this.isMaker(p) && ts.isIdentifier(p.name)) {
        const isTop = ts.isFunctionDeclaration(node) && (ts.isSourceFile(node.parent) || ts.isModuleBlock(node.parent));
        if (!isTop || p.questionToken || this.cells.has(p)) this.unsupported(p, sourceFile, MAKER_ELSEWHERE);
        return { name: p.name.text, type: makerType(p.name.text) };
      }
      return {
        name: ts.isIdentifier(p.name) ? p.name.text : this.patternParameter(node, p, i, sourceFile),
        type: ts.isIdentifier(p.name) || p.type
          ? this.lowerDeclared(p, sourceFile)
          : this.convertTsTypeToIRType(this.typeChecker.getTypeAtLocation(p)),
        ...(p.questionToken && { optional: true }),
        ...(this.cells.has(p) && { cell: true }),
      };
    });
  }

  /** The type of a parameter that has a default value: written, or the one of the value */
  private declaredParamType(p: ts.ParameterDeclaration, sourceFile: ts.SourceFile): IRType {
    return p.type
      ? this.lowerTypeNode(p.type, sourceFile)
      : this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(this.typeChecker.getTypeAtLocation(p)));
  }

  /** The module's variables that a function, method or arrow refers to */
  private usedByFunctions(sourceFile: ts.SourceFile): Set<ts.Declaration> {
    this.moduleVariables = new Map(sourceFile.statements
      .filter(ts.isVariableStatement)
      .flatMap(s => s.declarationList.declarations.map(d => [d.name.getText(sourceFile), d])));
    const used = new Set<ts.Declaration>();
    const visit = (node: ts.Node, inside: boolean) => {
      if (inside && ts.isIdentifier(node)) {
        const declaration = this.moduleVariableOf(node);
        if (declaration) used.add(declaration);
      }
      // Property initializers run in the constructor
      const enters = ts.isFunctionLike(node) || ts.isClassLike(node);
      ts.forEachChild(node, child => visit(child, inside || enters));
    };
    visit(sourceFile, false);
    return used;
  }

  /** An Error, Date and the like, for which no C++ type can be written yet */
  private isBuiltInObject(node: ts.VariableDeclaration, type: IRType): boolean {
    if (type.kind !== 'struct' && type.kind !== 'class' && type.kind !== 'interface') return false;
    if (type.kind === 'struct' && type.runtime || type.kind === 'class' && type.name === 'Date') return false;  // (which has a name)
    const symbol = this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(node)).symbol;
    return !!symbol?.declarations?.some(d => d.getSourceFile().isDeclarationFile);
  }

  /** The module variable an identifier refers to, if it refers to one */
  private moduleVariableOf(node: ts.Identifier): ts.Declaration | undefined {
    const declarations = this.symbolOf(node)?.declarations;
    // The checker takes a name the browser also has, such as `status`, to be the
    // browser's. Nothing nearer binds it, or the checker would have found that
    if (declarations?.every(d => d.getSourceFile().isDeclarationFile)) {
      return this.moduleVariables.get(node.text);
    }
    return declarations?.find(isModuleVariable);
  }

  /** Is it a variable or a function that a module declares, this one or another? */
  private isOfModule(node: ts.Identifier): boolean {
    if (this.moduleVariableOf(node)) return true;
    let symbol = this.symbolOf(node);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = this.typeChecker.getAliasedSymbol(symbol);
    return !!symbol?.declarations?.some(d => !d.getSourceFile().isDeclarationFile &&
      (isModuleVariable(d) || ts.isFunctionDeclaration(d) && ts.isSourceFile(d.parent)));
  }

  /** The variable an identifier refers to. In `{ x }` it also names a property */
  private symbolOf(node: ts.Identifier): ts.Symbol | undefined {
    return ts.isShorthandPropertyAssignment(node.parent)
      ? this.typeChecker.getShorthandAssignmentValueSymbol(node.parent)
      : this.typeChecker.getSymbolAtLocation(node);
  }

  /**
   * Check if an expression is a compile-time constant that can be a const declaration
   */
  private isCompileTimeConstant(node: ts.Expression): boolean {
    // Literals are always compile-time constants
    if (ts.isStringLiteral(node) || ts.isNumericLiteral(node) || 
        node.kind === ts.SyntaxKind.TrueKeyword || 
        node.kind === ts.SyntaxKind.FalseKeyword ||
        node.kind === ts.SyntaxKind.NullKeyword ||
        node.kind === ts.SyntaxKind.UndefinedKeyword) {
      return true;
    }
    
    // Template literals without expressions are compile-time
    if (ts.isTemplateExpression(node)) {
      // Only constant if it has no template spans with expressions
      return node.templateSpans.length === 0;
    }
    if (ts.isNoSubstitutionTemplateLiteral(node)) {
      return true;
    }
    
    // Array literals are compile-time if all elements are
    if (ts.isArrayLiteralExpression(node)) {
      return node.elements.every(e => this.isCompileTimeConstant(e));
    }
    
    // Binary expressions are compile-time if both operands are
    if (ts.isBinaryExpression(node)) {
      return this.isCompileTimeConstant(node.left) && this.isCompileTimeConstant(node.right);
    }
    
    // Unary expressions
    if (ts.isPrefixUnaryExpression(node)) {
      return this.isCompileTimeConstant(node.operand);
    }
    
    // Lambda/arrow functions are compile-time (function objects)
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      return true;
    }
    
    // Everything else (function calls, property access, etc.) is runtime
    return false;
  }

  private lowerDeclaration(node: ts.Node, sourceFile: ts.SourceFile): IRDeclaration | null {
    if (ts.isVariableStatement(node)) {
      const decl = this.chosenDeclaration ?? node.declarationList.declarations[0];
      if (!decl) return null;

      const name = decl.name.getText(sourceFile);
      
      // Get the expected type first (from explicit annotation if present)
      const expectedType = decl.type ? this.lowerTypeNode(decl.type, sourceFile) : undefined;
      
      // Pass expectedType to lowerExpr so it can infer array element types correctly
      const init = decl.initializer ? this.lowerExpr(decl.initializer, sourceFile, expectedType) : null;

      if (!init) return null;

      // Prefer explicit type annotation, fall back to initializer's type
      const type = expectedType || init.type;

      return {
        kind: 'const',
        name,
        type,
        value: init,
        ...(init.kind !== 'lambda' && { expression: this.convertExprToExpression(init) }),
      };
    }

    if (ts.isFunctionDeclaration(node)) {
      return this.lowerFunction(node, sourceFile);
    }

    if (ts.isClassDeclaration(node)) {
      return this.lowerClass(node, sourceFile);
    }

    if (ts.isInterfaceDeclaration(node)) {
      return this.lowerInterface(node, sourceFile);
    }

    return null;
  }

  /** The declared return type, or else the one the type checker infers */
  private lowerReturnType(node: ts.SignatureDeclaration, sourceFile: ts.SourceFile): IRType {
    // An override of a method that returns `this` returns what the first one does, as C++ has it
    // (a std::shared_ptr of the subclass is no covariant return type)
    const root = ts.isMethodDeclaration(node) ? this.thisRoot(node) : undefined;
    if (root && root !== node.parent) return types.class(root.name!.text, Ownership.Own);
    const signature = !node.type && this.typeChecker.getSignatureFromDeclaration(node);
    if (!signature) {
      const written = this.lowerTypeNode(node.type, sourceFile);
      // A function* declared Iterable<T> gives a generator, which is wrapped where one is wanted
      const gives = written.kind === 'generator' && written.iterable && 'asteriskToken' in node && node.asteriskToken;
      return gives ? { kind: 'generator', element: written.element } : written;
    }
    const inferred = this.typeChecker.getReturnTypeOfSignature(signature);
    // `return x ? 1 : 2` is inferred as 1 | 2, which is just a number here
    return this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(inferred));
  }

  private lowerFunction(node: ts.FunctionDeclaration, sourceFile: ts.SourceFile): IRDeclaration | null {
    const name = node.name?.getText(sourceFile);
    if (!name) return null;

    const params = this.lowerParams(node, sourceFile);

    const returnType = this.lowerReturnType(node, sourceFile);
    const async = node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
    
    // Set async context before lowering body
    const previousAsync = this.currentFunctionIsAsync;
    this.currentFunctionIsAsync = async;
    const body = node.body ? this.lowerFunctionBody(node.body, sourceFile) : this.builder.functionBody([]);
    this.currentFunctionIsAsync = previousAsync;

    // (a generic class it is given has a type of its own in C++, which the call tells)
    const typeParams = [...(node.typeParameters ?? []).map(p => ({ name: p.name.text })),
      ...node.parameters.filter(p => this.isMaker(p)).map(p => ({ name: `gs_${p.name.getText(sourceFile)}` }))];
    return {
      kind: 'function',
      name,
      params,
      returnType,
      body,
      async,
      generator: !!node.asteriskToken,
      ...(typeParams.length > 0 ? { typeParams } : {}),
    };
  }

  /** The type parameters of a function declared inside another, by which it is found again if it has to be refused */
  private localTypeParams(node: ts.Node, declared: ts.NodeArray<ts.TypeParameterDeclaration>): IRTypeParam[] {
    const typeParams = declared.map(p => ({ name: p.name.text }));
    this.localGenerics.set(typeParams, node);
    return typeParams;
  }

  private genericArrow(node: ts.Node | undefined) {
    if (!node || !ts.isVariableStatement(node) || !(node.declarationList.flags & ts.NodeFlags.Const) ||
        node.declarationList.declarations.length !== 1) return undefined;
    const [{ name, initializer, type }] = node.declarationList.declarations;
    return ts.isIdentifier(name) && !type && initializer && initializer.kind === ts.SyntaxKind.ArrowFunction &&
      (initializer as ts.ArrowFunction).typeParameters?.length
      ? { name: name.text, arrow: initializer as ts.ArrowFunction } : undefined;
  }

  private lowerGenericArrow(name: string, arrow: ts.ArrowFunction, sourceFile: ts.SourceFile): IRDeclaration {
    const params = this.lowerParams(arrow, sourceFile);
    const returnType = this.lowerReturnType(arrow, sourceFile);
    const async = arrow.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
    const previousAsync = this.currentFunctionIsAsync;
    this.currentFunctionIsAsync = async;
    let body: IRFunctionBody;
    if (ts.isBlock(arrow.body)) {
      body = this.lowerFunctionBody(arrow.body, sourceFile);
    } else {
      const value = this.lowerExpression(arrow.body, sourceFile);
      body = this.builder.functionBody([
        ...this.parameterPrologue(arrow, sourceFile),
        returnType.kind === 'primitive' && returnType.type === PrimitiveType.Void
          ? stmts.expressionStatement(value) : stmts.return(value),
      ]);
    }
    this.currentFunctionIsAsync = previousAsync;
    return {
      kind: 'function', name, params, returnType, body, async,
      typeParams: arrow.typeParameters!.map(p => ({ name: p.name.text })),
    };
  }

  private lowerClass(node: ts.ClassDeclaration, sourceFile: ts.SourceFile): IRDeclaration | null {
    const name = node.name?.getText(sourceFile);
    if (!name) return null;


    const fields: IRField[] = [];
    const parameterFields: IRField[] = [];
    const methods: Array<{ name: string; params: { name: string; type: IRType }[]; returnType: IRType; body: IRFunctionBody; isStatic: boolean; accessor?: string }> = [];
    let constructor: IRConstructor | undefined = undefined;

    for (const member of node.members) {
      if (ts.isPropertyDeclaration(member)) {
        // A static property is a module variable of its own, named for its class
        if (member.modifiers?.some(m => m.kind === ts.SyntaxKind.StaticKeyword)) {
          const staticType = member.type
            ? this.lowerDeclared(member, sourceFile)
            : this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(this.typeChecker.getTypeAtLocation(member)));
          this.pendingStatics.push({
            name: staticName(name, member.name.getText(sourceFile)),
            type: staticType,
            initializer: member.initializer
              ? this.lowerExpression(member.initializer, sourceFile, staticType)
              : undefined,
          });
          continue;
        }
        const fieldName = member.name.getText(sourceFile);
        const fieldType = this.lowerDeclared(member, sourceFile);
        const isReadonly = member.modifiers?.some(m => m.kind === ts.SyntaxKind.ReadonlyKeyword) ?? false;
        const initializer = member.initializer ? this.lowerExpression(member.initializer, sourceFile, fieldType) : undefined;
        const isOptional = !!member.questionToken;
        fields.push({ name: fieldName, type: fieldType, isReadonly, isOptional, initializer,
          ...this.nothingField(this.typeChecker.getTypeAtLocation(member), isOptional) });
      } else if (ts.isConstructorDeclaration(member)) {
        const params = this.lowerParams(member, sourceFile);
        // A leading super(...) becomes the base class initializer
        const first = member.body?.statements[0];
        const made = first && ts.isExpressionStatement(first) && ts.isCallExpression(first.expression) &&
          first.expression.expression.kind === ts.SyntaxKind.SuperKeyword ? first.expression : undefined;
        const body = member.body ? this.lowerFunctionBody(member.body, sourceFile, made && first) : this.builder.functionBody([]);
        const outer = new Map(this.declaredVariables);
        const superArgs = made && this.withParameters(member, member.parameters.length, made.arguments, sourceFile,
          () => this.lowerCallArguments(made, sourceFile));
        const settled = this.settledParameters(member, sourceFile);
        this.declaredVariables = outer;
        for (const { name } of settled) params.find(p => p.name === name)!.settled = true;
        constructor = { params, body, superArgs, ...(settled.length > 0 && { settled }) };

        // constructor(public x: T) declares a field and assigns it
        member.parameters.forEach((p, i) => {
          if (!ts.isParameterPropertyDeclaration(p, member)) return;
          let { name, type } = params[i];
          let initializer: IRExpression | undefined;
          if (p.initializer && ts.isIdentifier(p.name)) {
            name = p.name.text;
            type = this.declaredParamType(p, sourceFile);
            // (one that comes after the fields is given its value by the body)
            if (!this.defaultsAfterFields(member)) {
              const declared = new Map(this.declaredVariables);
              [initializer] = this.withParameters(member, i, [p.initializer], sourceFile,
                () => [this.defaultedValue(p, type, sourceFile)]);
              this.declaredVariables = declared;
            }
          }
          parameterFields.push({
            name,
            type,
            isReadonly: p.modifiers?.some(m => m.kind === ts.SyntaxKind.ReadonlyKeyword) ?? false,
            isOptional: !!p.questionToken,
            ...this.nothingField(this.typeChecker.getTypeAtLocation(p), !!p.questionToken),
            initializer: initializer ?? (p.initializer ? undefined : { kind: 'identifier', name, type }),
          });
        });
      } else if (ts.isMethodDeclaration(member)) {
        const method = this.lowerMethod(member, sourceFile);
        if (method) methods.push(method);
      } else if (ts.isGetAccessor(member) || ts.isSetAccessor(member)) {
        // An accessor is a pair of methods, and reading or writing the property calls them
        const isStaticAccessor = !!member.modifiers?.some(m => m.kind === ts.SyntaxKind.StaticKeyword);
        const isGet = ts.isGetAccessor(member);
        this.currentFunctionIsAsync = false;
        methods.push({
          name: accessorName(isGet, member.name.getText(sourceFile)),
          accessor: member.name.getText(sourceFile),
          params: isGet ? [] : this.lowerParams(member, sourceFile),
          returnType: isGet ? this.lowerReturnType(member, sourceFile) : types.void(),
          body: member.body ? this.lowerFunctionBody(member.body, sourceFile) : this.builder.functionBody([]),
          isStatic: isStaticAccessor,
        });
      } else if (!ts.isSemicolonClassElement(member) && !ts.isIndexSignatureDeclaration(member)) {
        // Getters, setters and static blocks
        this.unsupported(member, sourceFile, 'this class member is not supported yet');
      }
    }

    // An Error with no constructor of its own takes the message Error takes
    const based = node.heritageClauses?.find(c => c.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
    const base = based && this.typeChecker.getSymbolAtLocation(based.expression);
    if (!constructor && base?.name.endsWith('Error') && base.declarations?.every(d => d.getSourceFile().isDeclarationFile)) {
      constructor = {
        params: [{ name: 'message', type: types.string(), optional: true } as { name: string; type: IRType }],
        body: this.builder.functionBody([]),
        superArgs: [this.convertExprToExpression(expr.variable('message', 0, types.string()))],
      };
    }

    return {
      kind: 'class',
      ...(this.referenceObjects.has(name) && { plain: true }),
      name,
      // Parameter properties first: other initializers may read them
      fields: [...parameterFields, ...fields],
      methods,
      constructor,
      extends: this.baseNames(node, ts.SyntaxKind.ExtendsKeyword)[0] ?? this.errorBase(node),
      ...this.withArgs('extendsArgs', this.baseTypeArguments(node, ts.SyntaxKind.ExtendsKeyword, sourceFile)[0]),
      implements: this.baseNames(node, ts.SyntaxKind.ImplementsKeyword),
      ...this.withArgs('implementsArgs', this.baseTypeArguments(node, ts.SyntaxKind.ImplementsKeyword, sourceFile),
        lists => lists.some(l => l.length > 0)),
      ...(node.typeParameters?.length ? { typeParams: this.lowerTypeParams(node.typeParameters, sourceFile) } : {}),
    };
  }

  private lowerInterface(node: ts.InterfaceDeclaration, sourceFile: ts.SourceFile): IRDeclaration | null {
    const name = node.name?.getText(sourceFile);
    if (!name) return null;

    const properties: Array<{ name: string; type: IRType; optional?: boolean }> = [];
    const methods: IRMethodSignature[] = [];

    for (const member of node.members) {
      if (ts.isPropertySignature(member)) {
        const propName = member.name.getText(sourceFile);
        const propType = this.lowerDeclared(member, sourceFile);
        properties.push({ name: propName, type: propType, ...(member.questionToken ? { optional: true } : {}),
          ...this.nothingField(this.typeChecker.getTypeAtLocation(member), !!member.questionToken) });
      } else if (ts.isMethodSignature(member)) {
        const methodName = member.name.getText(sourceFile);
        const params = this.lowerParams(member, sourceFile);
        const returnType = this.lowerTypeNode(member.type, sourceFile);
        methods.push({ name: methodName, params, returnType });
      }
    }

    return {
      kind: 'interface',
      name,
      properties,
      methods,
      extends: this.baseNames(node, ts.SyntaxKind.ExtendsKeyword),
      ...this.withArgs('extendsArgs', this.baseTypeArguments(node, ts.SyntaxKind.ExtendsKeyword, sourceFile),
        lists => lists.some(l => l.length > 0)),
      isNominal: this.nominalInterfaces.has(node),
      ...(node.typeParameters?.length ? { typeParams: this.lowerTypeParams(node.typeParameters, sourceFile) } : {}),
    };
  }

  private lowerMethod(node: ts.MethodDeclaration, sourceFile: ts.SourceFile): { name: string; params: { name: string; type: IRType }[]; returnType: IRType; body: IRFunctionBody; async?: boolean; generator?: boolean; isStatic: boolean } | null {
    // *[Symbol.iterator]() is what a loop over an instance calls
    const symbolic = ts.isComputedPropertyName(node.name) && node.name.expression.getText(sourceFile) === 'Symbol.iterator';
    if (symbolic && !node.asteriskToken) {
      this.unsupported(node, sourceFile, 'write [Symbol.iterator] as a generator: *[Symbol.iterator](): Generator<T>');
    }
    const name = symbolic ? ITERATOR : node.name.getText(sourceFile);
    
    const params = this.lowerParams(node, sourceFile);

    const returnType = this.lowerReturnType(node, sourceFile);
    const body = node.body ? this.lowerFunctionBody(node.body, sourceFile) : this.builder.functionBody([]);
    const isStatic = node.modifiers?.some(m => m.kind === ts.SyntaxKind.StaticKeyword) ?? false;
    const async = node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;

    return {
      name,
      params,
      returnType,
      body,
      async,
      generator: !!node.asteriskToken,
      ...(node.typeParameters?.length ? { typeParams: this.lowerTypeParams(node.typeParameters, sourceFile) } : {}),
      isStatic,
    };
  }

  /** What a function does first: gives a parameter with a default its value, and takes a pattern apart */
  /** The value of a parameter that has a default: what was passed, or else the default */
  private defaultedValue(p: ts.ParameterDeclaration, type: IRType, sourceFile: ts.SourceFile): IRExpr {
    const given = expr.variable(defaultedName(p.name.getText(sourceFile)), 0, optionalOf(type));
    // (a default of null or undefined is what leaving the argument out already gives)
    const empty = p.initializer!.kind === ts.SyntaxKind.NullKeyword ||
      ts.isIdentifier(p.initializer!) && p.initializer.text === 'undefined';
    return empty ? given : expr.binary(BinaryOp.Coalesce, given, this.lowerExpr(p.initializer!, sourceFile, type), type);
  }

  private classType(node: ts.ClassLikeDeclaration): IRType {
    return types.class(node.name!.text, Ownership.Own);
  }

  /**
   * What is worked out before the body of a constructor runs, such as the arguments of super(...):
   * a parameter that has a default, or is a pattern, is not a variable there yet
   */
  private withParameters(owner: ts.ConstructorDeclaration, count: number, nodes: readonly ts.Node[], sourceFile: ts.SourceFile,
                         lower: () => IRExpr[]): IRExpression[] {
    const taken = (declaration: ts.Node | undefined): boolean => !!declaration && declaration !== owner &&
      (ts.isParameter(declaration) && declaration.parent === owner ? !!declaration.initializer || !ts.isIdentifier(declaration.name)
        : ts.isBindingElement(declaration) || ts.isObjectBindingPattern(declaration) || ts.isArrayBindingPattern(declaration)
          ? taken(declaration.parent) : false);
    const mentions = (node: ts.Node): boolean =>
      ts.isIdentifier(node) && taken(this.symbolOf(node)?.valueDeclaration) || !!ts.forEachChild(node, mentions);
    const prologue = nodes.map(mentions).some(m => m) ? this.parameterPrologue(owner, sourceFile, count) : [];
    return lower().map((value, i) => {
      if (prologue.length === 0 || nodes[i] && !mentions(nodes[i])) return this.convertExprToExpression(value);
      // (what an arrow function gives is not in its own type)
      const type = value.type.kind === 'function' && nodes[i] ? this.inferType(nodes[i]) : value.type;
      return this.convertExprToExpression(this.immediately([...prologue, stmts.return(this.convertExprToExpression(value))], type));
    });
  }

  /**
   * The parameters of a constructor whose default may be told apart when it is worked out twice, or
   * later than it should be: a call, or a new object. The others are written wherever they are read
   */
  private settledParameters(owner: ts.ConstructorDeclaration, sourceFile: ts.SourceFile): Array<{ name: string; value: IRExpression }> {
    const defaulted = owner.parameters.filter(p => p.initializer && ts.isIdentifier(p.name));
    if (defaulted.every(p => isPlain(p.initializer!)) || this.defaultsAfterFields(owner)) return [];
    return defaulted.map(p => ({
      name: defaultedName((p.name as ts.Identifier).text),
      value: this.withParameters(owner, owner.parameters.indexOf(p), [p.initializer!], sourceFile,
        () => [this.defaultedValue(p, this.declaredParamType(p, sourceFile), sourceFile)])[0],
    }));
  }

  /**
   * A class that extends nothing makes its fields before it works out the defaults of its constructor,
   * which matters when both do something. (One that extends another has its defaults first)
   */
  private defaultsAfterFields(owner: ts.SignatureDeclaration): boolean {
    return ts.isConstructorDeclaration(owner) &&
      !owner.parent.heritageClauses?.some(c => c.token === ts.SyntaxKind.ExtendsKeyword) &&
      owner.parameters.some(p => p.initializer && !isPlain(p.initializer)) &&
      owner.parent.members.some(m => ts.isPropertyDeclaration(m) && !!m.initializer && !isPlain(m.initializer) &&
        !m.modifiers?.some(x => x.kind === ts.SyntaxKind.StaticKeyword));
  }

  /** With `before`, that of the parameters before it, where the object has no fields yet */
  private parameterPrologue(owner: ts.SignatureDeclaration, sourceFile: ts.SourceFile, before?: number): IRStatement[] {
    const statements: IRStatement[] = [];
    {
      owner.parameters.slice(0, before).forEach((p, i) => {
        if (p.initializer && ts.isIdentifier(p.name)) {
          const type = this.declaredParamType(p, sourceFile);
          // (a parameter property's default is evaluated once, for the field, which is read here)
          const isField = before === undefined && ts.isParameterPropertyDeclaration(p, owner);
          const field = isField
            ? { ...expr.fieldAccess(expr.variable('this', 0, this.classType(owner.parent as ts.ClassLikeDeclaration)), p.name.text, type), field: true } as IRExpr : undefined;
          const late = !!field && this.defaultsAfterFields(owner);
          const value = field && !late ? field : this.defaultedValue(p, type, sourceFile);
          this.declaredVariables.set(p.name.text, type);
          statements.push(stmts.variableDeclaration(p.name.text, type, this.convertExprToExpression(value), true));
          if (late) {
            statements.push(stmts.expressionStatement(this.convertExprToExpression(
              expr.binary(BinaryOp.Assign, field, expr.variable(p.name.text, 0, type), type))));
          }
          return;
        }
        if (ts.isIdentifier(p.name)) return;
        const type = this.convertTsTypeToIRType(this.typeChecker.getTypeAtLocation(p));
        statements.push(...this.destructure(p.name, exprs.identifier(`_param${i}`, type), false, sourceFile));
      });
    }
    return statements;
  }

  /** Can a function that gives a value come to its end without a return, which gives undefined? */
  private endsUndefined(node: ts.Node): boolean {
    return !!(node.flags & ts.NodeFlags.HasImplicitReturn) && this.mayGiveUndefined(node);
  }

  /** Does it have a `return;` where others give a value? */
  private returnsBare(node: ts.FunctionLikeDeclaration): boolean {
    const bare = (n: ts.Node): boolean => ts.isReturnStatement(n) ? !n.expression
      : !ts.isFunctionLike(n) && !ts.isClassLike(n) && !!ts.forEachChild(n, bare);
    return !!node.body && ts.isBlock(node.body) && bare(node.body) && this.mayGiveUndefined(node);
  }

  private mayGiveUndefined(node: ts.Node): boolean {
    if (!ts.isFunctionLike(node) || ts.isConstructorDeclaration(node) || (node as ts.FunctionLikeDeclaration).asteriskToken) return false;
    const signature = this.typeChecker.getSignatureFromDeclaration(node);
    const given = signature && this.typeChecker.getReturnTypeOfSignature(signature);
    const held = given && (this.typeChecker.getAwaitedType(given) ?? given);
    return !!held?.isUnion() && held.types.some(t => t.flags & ts.TypeFlags.Undefined);
  }

  /**
   * Lower a function body to AST-level IR statements
   */
  private lowerFunctionBody(node: ts.Block, sourceFile: ts.SourceFile, without?: ts.Statement): IRFunctionBody {
    const statements: IRStatement[] = [];
    
    const owner = node.parent;
    // What is declared here is this function's own: another may use the same name for another
    // type (an arrow or function expression is seen to where it is lowered)
    const outer = new Map(this.declaredVariables);
    if (owner && ts.isFunctionLike(owner) && !ts.isArrowFunction(owner) && !ts.isFunctionExpression(owner)) {
      for (const p of owner.parameters) {
        if (ts.isIdentifier(p.name)) this.declaredVariables.delete(p.name.text);
      }
    }
    if (owner && ts.isFunctionLike(owner)) statements.push(...this.parameterPrologue(owner, sourceFile));

    statements.push(...this.lowerStatements(without ? node.statements.filter(s => s !== without) : node.statements));
    if (this.endsUndefined(owner)) statements.push(stmts.return(undefined));
    this.declaredVariables = outer;

    return this.builder.functionBody(statements);
  }

  /**
   * Lower a TypeScript statement to AST-level IR statement
   */
  private lowerStatementAST(node: ts.Statement, sourceFile: ts.SourceFile): IRStatement | null {
    // Nothing to run
    if (ts.isEmptyStatement(node) || isTypeOnly(node)) return null;

    // Variable declaration
    if (ts.isVariableStatement(node)) {
      const decl = this.singleDeclaration(node.declarationList, sourceFile);
      // const never: never = x; only asks the checker whether anything is left
      if (decl.type?.kind === ts.SyntaxKind.NeverKeyword) return null;

      const name = decl.name.getText(sourceFile);
      const type = this.lowerType(decl, sourceFile);
      const initializer = decl.initializer ? this.lowerExpression(decl.initializer, sourceFile, type) : undefined;
      
      // Detect const vs let (var is forbidden by validator)
      const mutable = (node.declarationList.flags & ts.NodeFlags.Const) === 0;
      
      // Track variable type for identifier lookups
      this.declaredVariables.set(name, type);

      const declaration = stmts.variableDeclaration(name, type, initializer, mutable);
      return this.cells.has(decl) ? { ...declaration, cell: true } as IRStatement : declaration;
    }

    // Return statement
    if (ts.isReturnStatement(node)) {
      // return never; where no value is left that could arrive
      if (node.expression && ts.isIdentifier(node.expression) &&
          this.typeChecker.getTypeAtLocation(node.expression).flags & ts.TypeFlags.Never) {
        return stmts.throw(this.convertExprToExpression(expr.new('Error',
          [expr.literal('unreachable', types.string())], types.class('Error', Ownership.Own))));
      }
      let value = node.expression ? this.awaitedIfPromise(node.expression, this.lowerExpression(node.expression, sourceFile)) : undefined;
      const maker = value && ts.findAncestor(node, ts.isFunctionLike);
      if (maker && (maker as ts.FunctionDeclaration).asteriskToken && !isNothing(this.typeChecker.getTypeAtLocation(node.expression!)) &&
          !(this.typeChecker.getTypeAtLocation(node.expression!).flags & ts.TypeFlags.Void)) {
        const made = this.lowerReturnType(maker as ts.SignatureDeclaration, sourceFile);
        if (made.kind === 'generator' && !made.returns) {
          this.unsupported(node, sourceFile, made.async ? 'an async generator cannot return a value yet'
            : 'say what the generator returns: Generator<T, TReturn>');
        }
      }
      
      // In async functions, unwrap Promise.resolve(x) to just x
      // and convert Promise.reject(x) to throw x
      if (this.currentFunctionIsAsync && value && node.expression && ts.isCallExpression(node.expression)) {
        const call = node.expression;
        if (ts.isPropertyAccessExpression(call.expression) &&
            ts.isIdentifier(call.expression.expression) &&
            call.expression.expression.text === 'Promise') {
          const method = call.expression.name.text;
          
          if (method === 'resolve') {
            // Promise.resolve(x) -> return x
            if (call.arguments.length > 0) {
              value = this.lowerExpression(call.arguments[0], sourceFile);
            } else {
              value = undefined; // Promise.resolve() with no args
            }
          } else if (method === 'reject') {
            // Promise.reject(x) -> throw x
            if (call.arguments.length > 0) {
              const error = this.lowerExpression(call.arguments[0], sourceFile);
              return stmts.throw(error);
            }
          }
        }
      }
      
      return stmts.return(value);
    }

    // Throw statement
    if (ts.isThrowStatement(node)) {
      const expression = node.expression 
        ? this.lowerExpression(node.expression, sourceFile) 
        : { kind: 'literal' as const, value: null, type: types.void() };
      return stmts.throw(expression);
    }

    // Try statement
    if (ts.isTryStatement(node)) {
      const tryBlock = this.lowerStatements(node.tryBlock.statements);
      
      let catchClause: { variable: string; variableType: IRType; body: IRStatement[] } | undefined;
      if (node.catchClause) {
        const catchVar = node.catchClause.variableDeclaration?.name.getText(sourceFile) || 'error';
        const catchVarType = types.class('Error', Ownership.Own); // TODO: Get actual type
        const catchBody = this.lowerStatements(node.catchClause.block.statements);
        catchClause = {
          variable: catchVar,
          variableType: catchVarType,
          body: catchBody,
        };
      }

      const waits = (n: ts.Node): ts.Node | undefined => ts.isAwaitExpression(n) || ts.isReturnStatement(n) || ts.isYieldExpression(n) ||
        ts.isForOfStatement(n) && n.awaitModifier ? n : ts.isFunctionLike(n) || ts.isClassLike(n) ? undefined : ts.forEachChild(n, waits);
      const maker = ts.findAncestor(node, ts.isFunctionLike);
      const waiting = node.finallyBlock && maker && (maker as ts.FunctionDeclaration).asteriskToken &&
        (maker as ts.FunctionDeclaration).modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) && waits(node.finallyBlock);
      if (waiting) {
        this.unsupported(waiting, sourceFile, `${ts.isYieldExpression(waiting) ? 'yield' : ts.isReturnStatement(waiting) ? 'return' : 'await'} in a finally block of an async generator is not supported yet`);
      }
      const finallyBlock = node.finallyBlock 
        ? this.lowerStatements(node.finallyBlock.statements)
        : undefined;

      return stmts.try(tryBlock, catchClause, finallyBlock);
    }

    // Expression statement
    if (ts.isExpressionStatement(node)) {
      // yield* xs: each item of xs is yielded in turn
      if (ts.isYieldExpression(node.expression) && node.expression.asteriskToken && node.expression.expression) {
        const source = this.convertExprToExpression(this.walked(node.expression.expression,
          this.lowerExpr(node.expression.expression, sourceFile)));
        const element = source.type.kind === 'array' || source.type.kind === 'generator'
          ? source.type.element : types.void();
        const item = this.freshName();
        this.declaredVariables.set(item, element);
        return stmts.forOf(item, element, source, [{
          kind: 'expressionStatement',
          expression: exprs.unary(UnaryOp.Yield, exprs.identifier(item, element), types.void()),
        } as IRStatement]);
      }
      const keyed = this.lowerKeyedWrite(node.expression, sourceFile);
      if (keyed) return keyed;
      // Handle assignments specially (result = "value")
      if (ts.isBinaryExpression(node.expression) && 
          node.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const left = this.lowerExpr(node.expression.left, sourceFile);
        const right = this.lowerExpression(node.expression.right, sourceFile);
        
        if (left.kind === 'variable') {
          // Simple variable assignment
          return {
            kind: 'assignment',
            target: left.name,
            ...(left.ofModule && { ofModule: true }),
            value: right,
            ...(this.hasOwnWrites(node.expression.left) && { ownWrites: true }),
          };
        }
        // Fall through for complex assignments (property, index)
      }
      
      const expression = this.lowerExpression(node.expression, sourceFile);
      return stmts.expressionStatement(expression);
    }

    // If statement
    if (ts.isIfStatement(node)) {
      const condition = this.lowerExpression(node.expression, sourceFile);
      const thenBranch = this.lowerStatements([node.thenStatement]);
      const elseBranch = node.elseStatement 
        ? this.lowerStatements([node.elseStatement])
        : undefined;
      return stmts.if(condition, thenBranch, elseBranch);
    }

    // While statement
    if (ts.isWhileStatement(node)) {
      const condition = this.lowerExpression(node.expression, sourceFile);
      const body = ts.isBlock(node.statement)
        ? this.lowerStatements(node.statement.statements)
        : this.lowerStatements([node.statement]);
      return stmts.while(condition, body);
    }

    // Switch statement
    if (ts.isSwitchStatement(node)) {
      const expression = this.lowerExpression(node.expression, sourceFile);
      const ofUnknown = this.isOfUnknown(node.expression) && (expression.type.kind === 'object' || this.isHeldAsObject(node.expression));
      const cases = node.caseBlock.clauses.map(clause => {
        if (ts.isDefaultClause(clause)) {
          // Default case
          const body = this.lowerStatements(clause.statements);
          return { values: 'default' as const, body };
        } else {
          // Case clause
          const values = [this.lowerExpression(clause.expression, sourceFile)];
          const body = this.lowerStatements(clause.statements);
          const absent = ofUnknown ? this.absentAsked(clause.expression) : undefined;
          return { values, body, ...(absent && { absent }) };
        }
      });
      return stmts.switch(expression, cases);
    }

    // Block statement
    if (ts.isBlock(node)) {
      const blockStmts = this.lowerStatements(node.statements);
      return stmts.block(blockStmts);
    }

    // Traditional for statement (for (init; condition; increment) { body })
    if (ts.isForStatement(node)) {
      // Get initializer (variable declaration or expression)
      let init: IRStatement | null = null;
      // for (let i = 0, j = 1; …): the variables are declared in a block around the loop
      let more: IRStatement[] = [];
      if (node.initializer && ts.isVariableDeclarationList(node.initializer) &&
          node.initializer.declarations.length > 1 &&
          node.initializer.declarations.every(d => ts.isIdentifier(d.name))) {
        const mutable = (node.initializer.flags & ts.NodeFlags.Const) === 0;
        const declared = node.initializer.declarations.map(decl => {
          const name = decl.name.getText(sourceFile);
          const type = this.lowerType(decl, sourceFile);
          const initializer = decl.initializer ? this.lowerExpression(decl.initializer, sourceFile, type) : undefined;
          this.declaredVariables.set(name, type);
          return stmts.variableDeclaration(name, type, initializer, mutable);
        });
        more = declared;
      } else if (node.initializer) {
        if (ts.isVariableDeclarationList(node.initializer)) {
          const decl = this.singleDeclaration(node.initializer, sourceFile);
          {
            const name = decl.name.getText(sourceFile);
            const type = this.lowerType(decl, sourceFile);
            const initializer = decl.initializer ? this.lowerExpression(decl.initializer, sourceFile, type) : undefined;
            // Detect const vs let
            const mutable = (node.initializer.flags & ts.NodeFlags.Const) === 0;
            this.declaredVariables.set(name, type);
            init = stmts.variableDeclaration(name, type, initializer, mutable);
          }
        } else {
          // Expression initializer
          const expr = this.lowerExpression(node.initializer, sourceFile);
          init = stmts.expressionStatement(expr);
        }
      }
      
      // Get condition
      const condition = node.condition ? this.lowerExpression(node.condition, sourceFile) : undefined;
      
      // Get increment
      const increment = node.incrementor ? this.lowerExpression(node.incrementor, sourceFile) : undefined;
      
      // Get body
      const body = ts.isBlock(node.statement)
        ? this.lowerStatements(node.statement.statements)
        : this.lowerStatements([node.statement]);
      
      const loop = stmts.for(init, condition, increment, body);
      return more.length > 0 ? stmts.block([...more, loop]) : loop;
    }
    
    // For-of statement
    if (ts.isForOfStatement(node)) {
      // Get the loop variable
      const varDecl = node.initializer;
      let varName: string;
      let varType: IRType;
      
      let loopPattern: ts.BindingPattern | undefined;
      if (ts.isVariableDeclarationList(varDecl) && !ts.isIdentifier(varDecl.declarations[0].name)) {
        // for (const [k, v] of xs): each round names the element, then takes it apart
        const decl = varDecl.declarations[0];
        loopPattern = decl.name as ts.BindingPattern;
        varName = this.freshName();
        const elementType = this.typeChecker.getTypeAtLocation(decl);
        varType = decl.type
          ? this.lowerTypeNode(decl.type, sourceFile)
          : this.convertTsTypeToIRType(elementType);
        this.declaredVariables.set(varName, varType);
      } else if (ts.isVariableDeclarationList(varDecl)) {
        const decl = varDecl.declarations[0];
        varName = decl.name.getText(sourceFile);
        // Without an annotation, the type is that of what is iterated
        varType = !decl.type && ts.isIdentifier(decl.name)
          ? this.inferType(decl.name)
          : this.lowerType(decl, sourceFile);
        
        // Track variable type for identifier lookups
        this.declaredVariables.set(varName, varType);
      } else {
        this.unsupported(node, sourceFile, 'declare the loop variable in the for statement');
      }
      
      // Get the iterable expression. Looping over map.entries() is looping over the map
      const entriesOf = ts.isCallExpression(node.expression) && node.expression.arguments.length === 0 &&
        ts.isPropertyAccessExpression(node.expression.expression) &&
        node.expression.expression.name.text === 'entries' &&
        this.typeChecker.getTypeAtLocation(node.expression.expression.expression).symbol?.name === 'Map'
        ? node.expression.expression.expression
        : undefined;
      const walked = entriesOf ?? node.expression;
      const iterable = this.convertExprToExpression(this.characters(this.walked(walked, this.lowerExpr(walked, sourceFile))));
      // (a pattern says nothing of what is taken apart: that is the element of what is iterated)
      if (loopPattern && !(varDecl as ts.VariableDeclarationList).declarations[0].type &&
          (iterable.type.kind === 'array' || iterable.type.kind === 'set' || iterable.type.kind === 'generator') &&
          // (as is what is held by reference: the pattern's own type would be a copy's shape)
          (ts.isArrayBindingPattern(loopPattern) ? iterable.type.element.kind === 'tuple' : iterable.type.element.kind === 'class')) {
        varType = iterable.type.element;
        this.declaredVariables.set(varName, varType);
      }
      
      // Get the body
      const body = ts.isBlock(node.statement)
        ? this.lowerStatements(node.statement.statements)
        : this.lowerStatements([node.statement]);
      
      if (loopPattern) {
        const mutable = (varDecl as ts.VariableDeclarationList).flags & ts.NodeFlags.Const ? false : true;
        const pair = iterable.type.kind === 'map' && ts.isArrayBindingPattern(loopPattern)
          ? { key: iterable.type.key, value: iterable.type.value }
          : undefined;
        body.unshift(...this.destructure(loopPattern, exprs.identifier(varName, varType), mutable, sourceFile, pair));
      }
      if (node.awaitModifier && !(iterable.type.kind === 'array' || (iterable.type.kind === 'generator' && iterable.type.async))) {
        this.unsupported(node, sourceFile, 'for await works on async generators and arrays only');
      }
      const loop = { ...stmts.forOf(varName, varType, iterable, body), ...(node.awaitModifier ? { await: true } : {}) } as IRStatement;
      const shared = ts.isVariableDeclarationList(varDecl) && this.cells.has(varDecl.declarations[0]);
      return shared ? { ...loop, cell: true } as IRStatement : loop;
    }

    // Break statement
    if (ts.isBreakStatement(node)) {
      return node.label ? { kind: 'break', label: node.label.text } : stmts.break();
    }

    // Continue statement
    if (ts.isContinueStatement(node)) {
      return node.label ? { kind: 'continue', label: node.label.text } : stmts.continue();
    }

    // do { ... } while (cond) is a loop whose first round skips the test. A
    // continue still reaches the test, because it runs the increment first
    if (ts.isDoStatement(node)) {
      const first = this.freshName();
      const yes = exprs.literal(true, types.boolean());
      const no = exprs.literal(false, types.boolean());
      return stmts.for(
        stmts.variableDeclaration(first, types.boolean(), yes, true),
        exprs.binary(BinaryOp.Or, exprs.identifier(first, types.boolean()),
          this.lowerExpression(node.expression, sourceFile), types.boolean()),
        exprs.binary(BinaryOp.Assign, exprs.identifier(first, types.boolean()), no, types.boolean()),
        this.lowerStatements([node.statement])
      );
    }

    // A class declared inside a function is a class of the module, once it is known to need nothing from the function
    if (ts.isClassDeclaration(node) && node.name) {
      this.checkLocalClass(node, sourceFile);
      const before = this.pendingStatics.splice(0);
      const declaration = this.lowerClass(node, sourceFile);
      if (declaration) this.hoistedClasses.push(declaration);
      // (its static properties get their values here, each time the program comes by)
      const statics = this.pendingStatics.splice(0);
      this.pendingStatics.push(...before);
      this.hoistedStatics.push(...statics.map(({ name, type }) => ({ name, type })));
      const given = statics.flatMap(({ name, type, initializer }): IRStatement[] => {
        const mayBeNothing = type.kind === 'union' ? type.types.some(isAbsentType) : !isValueType(type);
        return initializer || mayBeNothing ? [{ kind: 'assignment', target: name, value: initializer ?? exprs.literal(null, type) }] : [];
      });
      return given.length > 0 ? stmts.block(given) : null;
    }

    // Nested function declaration
    if (ts.isFunctionDeclaration(node)) {
      const name = node.name?.getText(sourceFile);
      if (!name) return null;

      const params = this.lowerParams(node, sourceFile);

      const returnType = this.lowerReturnType(node, sourceFile);
      const async = node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
      
      // Set async context before lowering body
      const previousAsync = this.currentFunctionIsAsync;
      this.currentFunctionIsAsync = async;
      const body = node.body ? this.lowerFunctionBody(node.body, sourceFile) : this.builder.functionBody([]);
      this.currentFunctionIsAsync = previousAsync;

      const { captures, outer } = this.analyzeCaptures(node, sourceFile, params);
      const declaration = stmts.functionDecl(
        name, params, returnType, body, async, undefined,
        outer && staysLocal(node, this.typeChecker)
      );
      return {
        ...declaration, captures, usesOuter: outer, generator: !!node.asteriskToken,
        ...(node.typeParameters?.length && { typeParams: this.localTypeParams(node, node.typeParameters) }),
        recursive: !!selfReference(node, this.typeChecker),
      } as IRStatement;
    }

    // Anything left would otherwise disappear from the program
    return this.unsupported(node, sourceFile);
  }

  // ==========================================================================
  // Destructuring
  // ==========================================================================

  /** A statement that takes a value apart: `const [a, b] = x`, `[a, b] = [b, a]` */
  private isDestructuring(node: ts.Node): boolean {
    if (ts.isVariableStatement(node)) {
      return node.declarationList.declarations.length === 1 &&
        !ts.isIdentifier(node.declarationList.declarations[0].name);
    }
    if (ts.isExpressionStatement(node)) {
      const e = ts.isParenthesizedExpression(node.expression) ? node.expression.expression : node.expression;
      return ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        (ts.isArrayLiteralExpression(e.left) || ts.isObjectLiteralExpression(e.left));
    }
    return false;
  }

  /** The names a module-level pattern declares are not available to functions */
  private checkNotUsedByFunctions(node: ts.VariableStatement, sourceFile: ts.SourceFile): void {
    const elements = new Set<ts.Declaration>();
    const collect = (name: ts.BindingName) => {
      if (ts.isIdentifier(name)) return;
      for (const element of name.elements) {
        if (ts.isOmittedExpression(element)) continue;
        elements.add(element);
        collect(element.name);
      }
    };
    collect(node.declarationList.declarations[0].name);
    const visit = (n: ts.Node, inside: boolean) => {
      if (inside && ts.isIdentifier(n) &&
          this.symbolOf(n)?.declarations?.some(d => elements.has(d))) {
        this.unsupported(n, sourceFile, 'a module variable made by destructuring cannot be used by a function yet');
      }
      const enters = ts.isFunctionLike(n) || ts.isClassLike(n);
      ts.forEachChild(n, child => visit(child, inside || enters));
    };
    visit(sourceFile, false);
  }

  /** Several statements for one: patterns, and what a function parameter written as one needs */
  private lowerStatements(nodes: readonly ts.Statement[]): IRStatement[] {
    return nodes.flatMap(n => this.lowerStatementsOf(n, this.sourceFileOf(n)));
  }

  private sourceFileOf(node: ts.Node): ts.SourceFile {
    return node.getSourceFile();
  }

  private lowerStatementsOf(node: ts.Statement, sourceFile: ts.SourceFile): IRStatement[] {
    if (ts.isVariableStatement(node) && this.isDestructuring(node)) {
      const decl = node.declarationList.declarations[0];
      if (!decl.initializer) this.unsupported(decl, sourceFile, 'a pattern needs a value to take apart');
      const mutable = (node.declarationList.flags & ts.NodeFlags.Const) === 0;
      const type = decl.type
        ? this.lowerTypeNode(decl.type, sourceFile)
        : this.convertTsTypeToIRType(this.typeChecker.getTypeAtLocation(decl.initializer));
      const value = this.lowerExpression(decl.initializer, sourceFile, type);
      return this.destructureValue(decl.name, value, type, mutable, sourceFile);
    }
    if (ts.isExpressionStatement(node) && this.isDestructuring(node)) {
      const e = (ts.isParenthesizedExpression(node.expression) ? node.expression.expression : node.expression) as ts.BinaryExpression;
      return this.destructuringAssignment(e.left as ts.ArrayLiteralExpression | ts.ObjectLiteralExpression, e.right, sourceFile);
    }
    if (ts.isLabeledStatement(node)) return this.lowerLabeled(node, sourceFile);
    if (ts.isExpressionStatement(node)) {
      const element = this.lowerElementUpdate(node.expression, sourceFile);
      if (element) return element;
    }
    if (ts.isVariableStatement(node)) {
      return this.lowerEach(node, () => {
        const lowered = this.lowerStatementAST(node, sourceFile);
        return lowered ? [lowered] : [];
      });
    }
    const lowered = this.lowerStatementAST(node, sourceFile);
    return lowered ? [lowered] : [];
  }

  /**
   * `outer: for (...)`: a break or continue naming the label is a goto, to just after the
   * loop or to the end of its body
   */
  private lowerLabeled(node: ts.LabeledStatement, sourceFile: ts.SourceFile): IRStatement[] {
    const inner = node.statement;
    const name = node.label.text;
    // a labeled block: break name leaves it
    if (ts.isBlock(inner)) {
      return [
        { kind: 'block', statements: this.lowerStatements(inner.statements) },
        { kind: 'label', name: `${name}_break` },
      ];
    }
    if (!ts.isIterationStatement(inner, false) || ts.isForInStatement(inner)) {
      this.unsupported(node, sourceFile, 'only a loop or a block can be labeled');
    }
    const [loop, ...more] = this.lowerStatementsOf(inner, sourceFile);
    if (!loop || more.length > 0 || !('body' in loop) || !Array.isArray(loop.body)) {
      this.unsupported(node, sourceFile, 'only a loop or a block can be labeled');
    }
    // The body is closed in a block, so that the label does not skip a declaration
    loop.body = [
      { kind: 'block', statements: loop.body },
      { kind: 'label', name: `${name}_continue` },
    ];
    return [loop, { kind: 'label', name: `${name}_break` }];
  }

  private freshName(): string {
    return `_d${this.temporaries++}`;
  }

  /** `const [a, b] = value`: value is named, unless it already is a name, and read piece by piece */
  private destructureValue(
    pattern: ts.BindingName, value: IRExpression, type: IRType, mutable: boolean, sourceFile: ts.SourceFile
  ): IRStatement[] {
    if (value.kind === 'identifier') {
      return this.destructure(pattern, value, mutable, sourceFile);
    }
    const name = this.freshName();
    this.declaredVariables.set(name, type);
    return [
      stmts.variableDeclaration(name, type, value, false),
      ...this.destructure(pattern, exprs.identifier(name, type), mutable, sourceFile),
    ];
  }

  private destructure(
    pattern: ts.BindingName, source: IRExpression, mutable: boolean, sourceFile: ts.SourceFile,
    pair?: { key: IRType; value: IRType } // each round of a loop over a Map gives a std::pair
  ): IRStatement[] {
    if (ts.isIdentifier(pattern)) return [];
    const out: IRStatement[] = [];
    const take = (element: ts.BindingElement, value: IRExpression, type: IRType) => {
      if (ts.isIdentifier(element.name)) {
        const name = element.name.text;
        this.declaredVariables.set(name, type);
        out.push(stmts.variableDeclaration(name, type, value, mutable));
      } else {
        const name = this.freshName();
        this.declaredVariables.set(name, type);
        out.push(stmts.variableDeclaration(name, type, value, false));
        out.push(...this.destructure(element.name, exprs.identifier(name, type), mutable, sourceFile));
      }
    };
    const typeOf = (element: ts.BindingElement) => {
      const type = this.typeChecker.getTypeAtLocation(element.name);
      return (this.involvesAny(type) ? this.madeType(element) : undefined) ?? this.convertTsTypeToIRType(type);
    };

    if (ts.isArrayBindingPattern(pattern) && source.type.kind === 'primitive' && source.type.type === PrimitiveType.String) {
      // [a, b] of a string takes its characters
      const listType = types.array(types.string(), Ownership.Value);
      const callee = { ...exprs.identifier('gs_toArray', types.function([source.type], listType)), typeArgs: [types.string()] };
      const name = this.freshName();
      this.declaredVariables.set(name, listType);
      return [
        stmts.variableDeclaration(name, listType, exprs.call(callee as IRExpression, [source], listType), false),
        ...this.destructure(pattern, exprs.identifier(name, listType), mutable, sourceFile),
      ];
    }

    if (ts.isArrayBindingPattern(pattern)) {
      pattern.elements.forEach((element, i) => {
        if (ts.isOmittedExpression(element)) return;
        const index = exprs.literal(i, types.number());
        if (element.dotDotDotToken && source.type.kind === 'tuple') {
          // [a, ...r] of [number, ...string[]]: r is the array that ends the tuple
          if (!source.type.rest || i !== source.type.elements.length - 1) {
            this.unsupported(element, sourceFile, 'a rest element can only take what a rest element of a tuple holds');
          }
          const restType = source.type.elements[i];
          take(element, exprs.call(exprs.identifier('gs_restOf', types.function([source.type], restType)), [source], restType), restType);
          return;
        }
        if (element.dotDotDotToken) {
          const type = typeOf(element);
          take(element, exprs.call(exprs.memberAccess(source, 'slice', types.function([types.number()], type)),
            [index], type), type);
          return;
        }
        const type = typeOf(element);
        if (pair) {
          if (i > 1) this.unsupported(element, sourceFile, 'a Map entry has a key and a value only');
          take(element, exprs.memberAccess(source, i === 0 ? 'first' : 'second', i === 0 ? pair.key : pair.value),
            i === 0 ? pair.key : pair.value);
        } else if (element.initializer && source.type.kind === 'tuple' && !source.type.rest) {
          // How long a tuple is, is known: the default is for what it has not got, or may not have
          const held = source.type.elements[i];
          if (held === undefined) {
            take(element, this.lowerExpression(element.initializer, sourceFile, type), type);
          } else if (isOptionalType(held)) {
            take(element, exprs.binary(BinaryOp.Coalesce, exprs.indexAccess(source, index, held),
              this.lowerExpression(element.initializer, sourceFile, type), type), type);
          } else {
            take(element, exprs.indexAccess(source, index, type), type);
          }
        } else if (element.initializer) {
          // The default is for an element past the end
          const present = exprs.binary(BinaryOp.Lt, index,
            exprs.memberAccess(source, 'length', types.number()), types.boolean());
          const fallback = this.lowerExpression(element.initializer, sourceFile, type);
          take(element, {
            kind: 'conditional', condition: present,
            thenExpr: exprs.indexAccess(source, index, type), elseExpr: fallback, type,
          } as IRExpression, type);
        } else {
          take(element, exprs.indexAccess(source, index, type), type);
        }
      });
    } else {
      const named = new Set<string>();
      for (const element of pattern.elements) {
        if (element.dotDotDotToken) {
          // { a, ...rest }: an object of the other properties
          const type = typeOf(element);
          if (type.kind !== 'struct') this.unsupported(element, sourceFile, 'a rest element needs an object type');
          take(element, exprs.objectLiteral(type.fields.map(f => ({
            key: f.name, value: { ...exprs.memberAccess(source, f.name, f.type), field: true } as IRExpression,
          })), type), type);
          continue;
        }
        let key = element.propertyName ?? element.name;
        if (ts.isComputedPropertyName(key)) {
          // { [k]: v }: a map is read at the key, and a name TypeScript knows is read as that property
          const known = this.typeChecker.getTypeAtLocation(key.expression);
          if (source.type.kind === 'map') {
            const type = typeOf(element);
            const at = this.lowerExpression(key.expression, sourceFile, source.type.key);
            take(element, exprs.indexAccess(source, at, type), type);
            continue;
          }
          if (known.isStringLiteral()) {
            key = ts.factory.createStringLiteral(known.value);
          } else {
            this.unsupported(element, sourceFile, 'a computed property in a pattern needs a map, or a name that is known');
          }
        }
        if (!ts.isIdentifier(key) && !ts.isStringLiteral(key)) {
          this.unsupported(element, sourceFile, 'a computed property in a pattern is not supported yet');
        }
        named.add(key.text);
        const type = typeOf(element);
        if (element.initializer) {
          // The default is for a property that may be missing: otherwise it never applies
          const owner = this.typeChecker.getTypeAtLocation(pattern);
          const property = this.typeChecker.getPropertyOfType(owner, key.text);
          const declaredType = property && this.typeChecker.getTypeOfSymbolAtLocation(property, element);
          if (declaredType && this.mayBeAbsent(declaredType)) {
            const read = exprs.memberAccess(source, key.text, this.convertTsTypeToIRType(declaredType));
            // ({ b } = { b: [] } says nothing of what b holds, which the property does)
            const made = ts.isIdentifier(element.name) ? type
              : this.convertTsTypeToIRType(this.typeChecker.getNonNullableType(declaredType));
            const fallback = this.lowerExpression(element.initializer, sourceFile, made);
            take(element, exprs.binary(BinaryOp.Coalesce, read, fallback, made), made);
            continue;
          }
        }
        // const { raw } = strings, of a template tag
        if (key.text === 'raw' && this.typeChecker.getTypeAtLocation(pattern).symbol?.name === 'TemplateStringsArray') {
          const list = types.array(types.string());
          take(element, exprs.call(exprs.memberAccess(source, 'rawStrings', types.function([], list)), [], list), list);
          continue;
        }
        take(element, exprs.memberAccess(source, key.text, type), type);
      }
    }
    return out;
  }

  /** `[a, b] = [b, a]` and `({ a, b } = value)`: the value is read first, then the targets are written */
  private destructuringAssignment(
    target: ts.ArrayLiteralExpression | ts.ObjectLiteralExpression,
    valueNode: ts.Expression,
    sourceFile: ts.SourceFile
  ): IRStatement[] {
    // `[b, a]` has a tuple type; the values are read from an array of what the targets hold
    const type = ts.isArrayLiteralExpression(valueNode) && valueNode.elements.length > 0
      ? types.array(this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(
          this.typeChecker.getTypeAtLocation(valueNode.elements[0]))), Ownership.Value)
      : this.convertTsTypeToIRType(this.typeChecker.getTypeAtLocation(valueNode));
    const value = this.lowerExpression(valueNode, sourceFile, type);
    const name = this.freshName();
    this.declaredVariables.set(name, type);
    const source = exprs.identifier(name, type);
    const out: IRStatement[] = [stmts.variableDeclaration(name, type, value, false)];
    const assign = (to: ts.Expression, from: IRExpression) => {
      const left = this.lowerExpression(to, sourceFile);
      out.push(left.kind === 'identifier'
        ? { kind: 'assignment', target: left.name, ...(left.ofModule && { ofModule: true }), value: from }
        : stmts.expressionStatement(exprs.binary(BinaryOp.Assign, left, from, from.type)));
    };
    const typeOfTarget = (to: ts.Expression) => this.convertTsTypeToIRType(this.typeChecker.getTypeAtLocation(to));

    if (ts.isArrayLiteralExpression(target)) {
      target.elements.forEach((to, i) => {
        if (ts.isOmittedExpression(to)) return;
        if (ts.isSpreadElement(to) || ts.isBinaryExpression(to)) {
          this.unsupported(to, sourceFile, 'only plain targets are supported in a destructuring assignment');
        }
        assign(to, exprs.indexAccess(source, exprs.literal(i, types.number()), typeOfTarget(to)));
      });
    } else {
      for (const property of target.properties) {
        if (ts.isShorthandPropertyAssignment(property) && !property.objectAssignmentInitializer) {
          assign(property.name, exprs.memberAccess(source, property.name.text, typeOfTarget(property.name)));
        } else if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) &&
                   !ts.isObjectLiteralExpression(property.initializer) &&
                   !ts.isArrayLiteralExpression(property.initializer) &&
                   !ts.isBinaryExpression(property.initializer)) {
          assign(property.initializer,
            exprs.memberAccess(source, property.name.text, typeOfTarget(property.initializer)));
        } else {
          this.unsupported(property, sourceFile, 'only plain targets are supported in a destructuring assignment');
        }
      }
    }
    return out;
  }

  /** A parameter written as a pattern arrives under a made-up name, and is taken apart in the body */
  private patternParameter(
    owner: ts.SignatureDeclaration, p: ts.ParameterDeclaration, index: number, sourceFile: ts.SourceFile
  ): string {
    const body = (owner as ts.FunctionLikeDeclaration).body;
    if (!body) {
      this.unsupported(p, sourceFile, 'a pattern as a parameter needs a function body');
    }
    if (p.initializer || p.dotDotDotToken) {
      this.unsupported(p, sourceFile, 'a pattern with a default value or as a rest parameter is not supported yet');
    }
    return `_param${index}`;
  }

  /** The declaration of `const a = 1`; lists and patterns are not translated */
  /** The declaration of a list, such as `const a = 1, b = 2`, that is being lowered */
  private chosenDeclaration: ts.VariableDeclaration | undefined;

  /** What a statement of a list of declarations is, declaration by declaration */
  private lowerEach<T>(node: ts.VariableStatement, lower: () => T[]): T[] {
    const list = node.declarationList.declarations;
    if (list.length < 2 || !list.every(d => ts.isIdentifier(d.name))) return lower();
    return list.flatMap(declaration => {
      this.chosenDeclaration = declaration;
      try { return lower(); } finally { this.chosenDeclaration = undefined; }
    });
  }

  private singleDeclaration(
    list: ts.VariableDeclarationList,
    sourceFile: ts.SourceFile
  ): ts.VariableDeclaration {
    const [first, second] = list.declarations;
    if (this.chosenDeclaration && list.declarations.includes(this.chosenDeclaration)) return this.chosenDeclaration;
    if (second) this.unsupported(list, sourceFile, 'declare one variable per statement');
    if (!ts.isIdentifier(first.name)) {
      this.unsupported(list, sourceFile, 'destructuring is not supported yet');
    }
    return first;
  }

  /**
   * Lower a TypeScript expression to AST-level IR expression
   */
  private ownWrites = new Map<ts.Symbol, boolean>();

  /**
   * Is it a variable that only the function declaring it writes (or, declared outside of any,
   * only code outside of any)? Then nothing that code calls can change it
   */
  private hasOwnWrites(target: ts.Expression): boolean {
    if (!ts.isIdentifier(target)) return false;
    const symbol = this.typeChecker.getSymbolAtLocation(target);
    const declaration = symbol?.valueDeclaration;
    if (!symbol || !declaration) return false;
    const known = this.ownWrites.get(symbol);
    if (known !== undefined) return known;

    const functionOf = (node: ts.Node): ts.Node =>
      ts.findAncestor(node.parent, ts.isFunctionLike) ?? node.getSourceFile();
    const owner = functionOf(declaration);
    const writtenElsewhere = (node: ts.Node): boolean => {
      if (ts.isIdentifier(node) && this.typeChecker.getSymbolAtLocation(node) === symbol &&
          isWritten(node) && functionOf(node) !== owner) return true;
      // ({ s } = value) writes s too
      if (ts.isShorthandPropertyAssignment(node) && functionOf(node) !== owner &&
          this.typeChecker.getShorthandAssignmentValueSymbol(node) === symbol) return true;
      return ts.forEachChild(node, writtenElsewhere) ?? false;
    };
    const own = !writtenElsewhere(owner);
    this.ownWrites.set(symbol, own);
    return own;
  }

  private lowerExpression(node: ts.Expression, sourceFile: ts.SourceFile, expectedType?: IRType): IRExpression {
    // For now, delegate to lowerExpr and convert SSA IRExpr to AST IRExpression
    // This is a temporary bridge - we'll eventually have separate implementations
    const ssaExpr = this.lowerExpr(node, sourceFile, expectedType);
    return this.convertExprToExpression(ssaExpr);
  }

  /**
   * Convert SSA-level IRExpr to AST-level IRExpression
   * Temporary helper during transition period
   */
  private convertExprToExpression(ssaExpr: IRExpr): IRExpression {
    switch (ssaExpr.kind) {
      case 'literal':
        return {
          kind: 'literal',
          value: ssaExpr.value,
          type: ssaExpr.type,
        };
      
      case 'variable':
        return {
          kind: 'identifier',
          name: ssaExpr.name,
          ...(ssaExpr.ofModule ? { ofModule: true } : {}),
          ...(ssaExpr.typeArgs ? { typeArgs: ssaExpr.typeArgs } : {}),
          ...(ssaExpr.tagged ? { tagged: true } : {}),
          ...(ssaExpr.optional ? { optional: true } : {}),
          ...(ssaExpr.nothing ? { nothing: ssaExpr.nothing } : {}),
          type: ssaExpr.type,
        };
      
      case 'binary':
        return {
          kind: 'binary',
          operator: ssaExpr.op,
          left: this.convertExprToExpression(ssaExpr.left),
          right: this.convertExprToExpression(ssaExpr.right),
          ...(ssaExpr.ownWrites && { ownWrites: true }),
          type: ssaExpr.type,
        };
      
      case 'unary':
        // Check if this is an await expression
        if (ssaExpr.op === UnaryOp.Await) {
          return {
            kind: 'await',
            expression: this.convertExprToExpression(ssaExpr.operand),
            type: ssaExpr.type,
          };
        }
        return {
          kind: 'unary',
          operator: ssaExpr.op,
          operand: this.convertExprToExpression(ssaExpr.operand),
          type: ssaExpr.type,
        };
      
      case 'callExpr':
        return {
          kind: 'call',
          callee: this.convertExprToExpression(ssaExpr.callee),
          arguments: ssaExpr.args.map((arg: IRExpr) => this.convertExprToExpression(arg)),
          type: ssaExpr.type,
        };
      
      case 'member':
        return {
          kind: 'memberAccess',
          field: ssaExpr.field,
          object: this.convertExprToExpression(ssaExpr.object),
          member: ssaExpr.member,
          optional: ssaExpr.optional,  // preserve optional chaining flag
          ...(ssaExpr.typeArgs ? { typeArgs: ssaExpr.typeArgs } : {}),
          type: ssaExpr.type,
        };
      
      case 'index':
        return {
          kind: 'indexAccess',
          object: this.convertExprToExpression(ssaExpr.object),
          index: this.convertExprToExpression(ssaExpr.index),
          type: ssaExpr.type,
        };
      
      case 'array':
        return {
          kind: 'arrayLiteral',
          elements: ssaExpr.elements.map((el: IRExpr) => this.convertExprToExpression(el)),
          type: ssaExpr.type,
        };
      
      case 'object':
        return {
          kind: 'objectLiteral',
          properties: ssaExpr.properties.map((prop: { key: string; value: IRExpr }) => ({
            key: prop.key,
            value: this.convertExprToExpression(prop.value),
          })),
          type: ssaExpr.type,
        };
      
      case 'new':
        return {
          kind: 'newExpression',
          className: ssaExpr.className,
          arguments: ssaExpr.args.map((arg: IRExpr) => this.convertExprToExpression(arg)),
          type: ssaExpr.type,
        };
      
      case 'cast':
        return {
          kind: 'cast',
          value: this.convertExprToExpression(ssaExpr.value),
          type: ssaExpr.type,
        };
      
      case 'conditional':
        return {
          kind: 'conditional',
          condition: this.convertExprToExpression(ssaExpr.condition),
          thenExpr: this.convertExprToExpression(ssaExpr.whenTrue),
          elseExpr: this.convertExprToExpression(ssaExpr.whenFalse),
          type: ssaExpr.type,
        };
      
      case 'lambda':
        return {
          kind: 'lambda',
          params: ssaExpr.params,
          body: ssaExpr.body,
          captures: ssaExpr.captures,
          byReference: ssaExpr.byReference,
          capturesThis: ssaExpr.capturesThis,
          selfName: ssaExpr.selfName,
          returnType: ssaExpr.returnType,
          async: ssaExpr.async,
          generator: ssaExpr.generator,
          type: ssaExpr.type,
          ...((ssaExpr as { typeParams?: IRTypeParam[] }).typeParams && { typeParams: (ssaExpr as { typeParams?: IRTypeParam[] }).typeParams }),
        };
      
      case 'methodCall':
        // Convert method call to regular call with memberAccess callee
        return {
          kind: 'call',
          callee: {
            kind: 'memberAccess',
            object: this.convertExprToExpression(ssaExpr.object),
            member: ssaExpr.method,
            type: types.void(), // TODO: proper type for method reference
          },
          arguments: ssaExpr.args.map((arg: IRExpr) => this.convertExprToExpression(arg)),
          type: ssaExpr.type,
        };
      
      default:
        throw new Error(`Cannot compile a '${ssaExpr.kind}' expression`);
    }
  }

  /**
   * Lower SSA block (for backward compatibility)
   * TODO: Phase out once we convert AST-level statements to SSA blocks
   */
  private lowerExpr(node: ts.Expression, sourceFile: ts.SourceFile, expectedType?: IRType): IRExpr {
    const value = this.readStep(node, sourceFile) ?? this.narrowed(node, this.asNever(node, this.asNone(node, this.lowerValue(node, sourceFile, expectedType))));
    const guarded = this.asIterable(node,
      this.asArrayLike(node, this.asCallback(node, this.asShape(node, this.asGuarded(node, value))), sourceFile), sourceFile);
    // (an element past the end, returned where nothing may be, is nothing)
    return this.asUnknown(node, this.asErrorOrNothing(node, this.asShown(node, this.returnedMissing(node) ? this.orMissing(node, guarded, sourceFile) : guarded, sourceFile)));
  }

  /**
   * A plain object given where one of fewer properties is wanted: a struct of that shape, with
   * those properties. (A plain object is a value, so it was going to be copied in any case)
   */
  private asShape(node: ts.Expression, value: IRExpr): IRExpr {
    if (value.type.kind !== 'struct' || !isRepeatable(node) || ts.isObjectLiteralExpression(node)) return value;
    // where a shape is said: an argument, or a variable or a result of a declared type
    const parent = node.parent;
    const said = (ts.isCallExpression(parent) || ts.isNewExpression(parent)) && !!parent.arguments?.includes(node) ||
      ts.isVariableDeclaration(parent) && parent.initializer === node && !!parent.type && ts.isIdentifier(parent.name) ||
      ts.isReturnStatement(parent) && !!ts.findAncestor(parent, ts.isFunctionLike)?.type;
    if (!said) return value;
    const context = this.typeChecker.getContextualType(node);
    if (!context) return value;
    const wanted = this.convertTsTypeToIRType(context);
    if (wanted.kind !== 'struct') return value;
    const given = value.type.fields;
    if (wanted.fields.length >= given.length ||
        !wanted.fields.every(field => given.some(g => g.name === field.name && g.type.kind === field.type.kind))) return value;
    this.copiedAsLess.push({ node, fields: wanted.fields });
    return expr.object(wanted.fields.map(({ name, type }) =>
      ({ key: name, value: expr.fieldAccess(value, name, type, false) })), wanted);
  }

  /** `return f()` of a T | Promise<T> in an async function, which gives a T: it is waited for */
  private awaitedIfPromise(node: ts.Expression, value: IRExpression): IRExpression {
    const type = this.typeChecker.getTypeAtLocation(node);
    if (!this.currentFunctionIsAsync || !type.isUnion() || !type.types.some(t => t.symbol?.name === 'Promise')) return value;
    return { kind: 'await', expression: value, type: this.convertTsTypeToIRType(this.typeChecker.getAwaitedType(type) ?? type) };
  }

  /** `take(NONE)`, with `const NONE = null`, or `take(id(null))`: nothing, of the type that is wanted there */
  private asNone(node: ts.Expression, value: IRExpr): IRExpr {
    const isCall = ts.isCallExpression(node);
    if (!this.strictNulls || !isCall && (!ts.isIdentifier(node) || node.text === 'undefined') && !ts.isPropertyAccessExpression(node)) return value;
    // (a variable that TypeScript has only found to be null here is held as what it is declared)
    const symbol = isCall ? undefined : this.typeChecker.getSymbolAtLocation(ts.isPropertyAccessExpression(node) ? node.name : node);
    if (!isCall && !symbol) return value;
    if (!isNothing(isCall ? this.typeChecker.getTypeAtLocation(node) : this.typeChecker.getTypeOfSymbol(symbol!))) return value;
    // (v === NONE asks what v === null does)
    if (ts.isIdentifier(node) && ts.isBinaryExpression(node.parent) &&
        [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(node.parent.operatorToken.kind)) {
      return expr.literal(null, value.type);
    }
    if (!isCall && isAssignedOrTested(node)) return value;
    // (what is written in an array, with no type said for that, is what the others in it are, or nothing)
    const wanted = this.typeChecker.getContextualType(node) ?? (ts.isArrayLiteralExpression(node.parent)
      ? this.typeChecker.getIndexTypeOfType(this.typeChecker.getTypeAtLocation(node.parent), ts.IndexKind.Number) : undefined);
    if (!wanted || isUnknown(wanted) || isNothing(wanted) || !this.mayBeAbsent(wanted)) return value;
    const type = this.convertTsTypeToIRType(wanted);
    if (isAbsentType(type) || type.kind === 'object') return value;
    return expr.call({ ...expr.variable('gs_none', 0, types.function([value.type], type)), typeArgs: [type] } as IRExpr, [value], type);
  }

  /** `found ?? fail('none')`: a call that never returns, where C++ still asks for a value of a type */
  private asNever(node: ts.Expression, value: IRExpr): IRExpr {
    if (!ts.isCallExpression(node) || !(this.typeChecker.getTypeAtLocation(node).flags & ts.TypeFlags.Never)) return value;
    let place: ts.Expression = node;
    while (ts.isParenthesizedExpression(place.parent)) place = place.parent;
    const parent = place.parent;
    const maker = ts.isReturnStatement(parent) ? ts.findAncestor(parent, ts.isFunctionLike)
      : ts.isArrowFunction(parent) && parent.body === place ? parent : undefined;
    const wanted = maker ? this.givenBy(maker)
      : ts.isConditionalExpression(parent) && parent.condition !== place || ts.isBinaryExpression(parent) && parent.right === place &&
          [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(parent.operatorToken.kind)
        ? this.typeChecker.getTypeAtLocation(parent) : undefined;
    if (!wanted || wanted.flags & (ts.TypeFlags.Never | ts.TypeFlags.Void | ts.TypeFlags.Undefined)) return value;
    const type = this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(wanted));
    return expr.call({ ...expr.variable('gs_never', 0, types.function([value.type], type)), typeArgs: [type] } as IRExpr, [value], type);
  }

  /** What a function gives (once waited for): where it only ever throws, what it is to give where it is used */
  private givenBy(maker: ts.SignatureDeclaration): ts.Type | undefined {
    const awaited = (type: ts.Type | undefined) => type &&
      ((maker as ts.FunctionDeclaration).modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ? this.typeChecker.getAwaitedType(type) ?? type : type);
    const signature = this.typeChecker.getSignatureFromDeclaration(maker);
    const given = awaited(signature && this.typeChecker.getReturnTypeOfSignature(signature));
    if (!given || !(given.flags & ts.TypeFlags.Never) || maker.type || !ts.isArrowFunction(maker) && !ts.isFunctionExpression(maker)) return given;
    const context = this.typeChecker.getContextualType(maker);
    const wanted = context && this.typeChecker.getNonNullableType(context).getCallSignatures()[0];
    const type = awaited(wanted && this.typeChecker.getReturnTypeOfSignature(wanted));
    // (`then` and `catch` take a value or a promise of one, and wait for it: PromiseLike<never> is nothing)
    const waitedFor = type && (type.isUnion() ? type.types : [type]).some(t => t.symbol?.name === 'PromiseLike');
    if (!waitedFor) return type ?? given;
    let settled = this.typeChecker.getAwaitedType(type) ?? given;
    // (what the call itself gives, as `load().catch(() => { throw ... })` gives what load() does)
    if (settled.flags & ts.TypeFlags.Never && ts.isCallExpression(maker.parent)) {
      settled = this.typeChecker.getAwaitedType(this.typeChecker.getTypeAtLocation(maker.parent)) ?? given;
    }
    // (what a `catch` after it gives instead: the promise it is called on has to be of the same type)
    for (let call: ts.Node = maker.parent; settled.flags & ts.TypeFlags.Never && ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.parent) &&
        ['catch', 'finally'].includes(call.parent.name.text) && ts.isCallExpression(call.parent.parent);) {
      call = call.parent.parent;
      settled = this.typeChecker.getAwaitedType(this.typeChecker.getTypeAtLocation(call)) ?? given;
    }
    return settled;
  }

  /** The return type of a closure that only throws: what it is given for, as C++ has it return nothing */
  private onlyThrows(node: Closure): IRType | undefined {
    if (node.type || !ts.isArrowFunction(node) && !ts.isFunctionExpression(node) || node.asteriskToken) return undefined;
    const signature = this.typeChecker.getSignatureFromDeclaration(node);
    const own = signature && this.typeChecker.getReturnTypeOfSignature(signature);
    const isAsync = node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword);
    if (!own || !((isAsync ? this.typeChecker.getAwaitedType(own) ?? own : own).flags & ts.TypeFlags.Never)) return undefined;
    const given = this.givenBy(node);
    const nothing = ts.TypeFlags.Never | ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter;
    // (xs.map(() => { throw ... }) makes an array all the same, which cannot be of nothing)
    if (ts.isCallExpression(node.parent) && ts.isPropertyAccessExpression(node.parent.expression) &&
        node.parent.expression.name.text === 'map') return types.number();
    if (!given || given.flags & nothing) return undefined;
    const type = this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(given));
    return isAsync ? { kind: 'promise', resultType: type } : type;
  }

  /** The return type of a closure that gives nothing, where one that gives nothing or a promise is wanted */
  private mayBeAwaited(node: Closure): IRType | undefined {
    if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return undefined;
    const signature = this.typeChecker.getSignatureFromDeclaration(node);
    if (!signature || !(this.typeChecker.getReturnTypeOfSignature(signature).flags & ts.TypeFlags.Void)) return undefined;
    const context = this.typeChecker.getContextualType(node);
    const wanted = context && this.typeChecker.getNonNullableType(context).getCallSignatures()[0];
    return wanted && this.nothingOrPromise(this.typeChecker.getReturnTypeOfSignature(wanted));
  }

  /** `void | Promise<void>`, which has a value in C++ */
  private nothingOrPromise(type: ts.Type): IRType | undefined {
    // (an unknown may be nothing too, and has a value)
    if (type.flags & ts.TypeFlags.Unknown) return { kind: 'object' };
    if (!type.isUnion() || !type.types.some(t => t.flags & ts.TypeFlags.Void) ||
        !type.types.some(t => t.symbol?.name === 'Promise')) return undefined;
    return types.union([types.void(), types.promise(types.void())]);
  }

  /**
   * A function that lists its parameters, given where one of a rest parameter is wanted, which C++ calls with an
   * array: `(x, y) => ...` for a `(...args: number[]) => void`
   */
  private fromRest(node: ts.Node, value: IRExpr, wanted: ts.Signature | undefined, given: readonly ts.ParameterDeclaration[]): IRExpr {
    const fixed = this.restIndex(wanted);
    if (fixed === undefined || value.type.kind !== 'function') return value;
    const own = given.findIndex(p => !!p.dotDotDotToken);
    if (own === fixed) return value;
    if (own >= 0 && own < fixed) this.unsupported(node, node.getSourceFile(), 'a function whose rest parameter starts before that of the function wanted is not supported yet');
    const params = wanted!.parameters.map(p => this.convertTsTypeToIRType(this.typeChecker.getTypeOfSymbolAtLocation(p, node)));
    const type = types.function(params, value.type.returnType);
    // (one with a default, or that may be undefined, is told that it was given nothing)
    const maybe = value.type.params.reduce((bits, p, i) => p.kind === 'union' && p.types.some(isAbsentType) ? bits + 2 ** i : bits, 0);
    const adapter = `gs::fromRest<${fixed}, ${own >= 0 ? own : given.length}, ${own >= 0}, ${maybe}>`;
    return expr.call(expr.variable(adapter, 0, types.function([value.type], type)), [value], type);
  }

  /** Which parameter of a function of the program's is a rest parameter, of an array */
  private restIndex(signature: ts.Signature | undefined): number | undefined {
    const declaration = signature?.declaration;
    const last = declaration?.parameters[declaration.parameters.length - 1];
    if (!last || !ts.isParameter(last) || !last.dotDotDotToken || last.getSourceFile().isDeclarationFile) return undefined;
    const symbol = signature!.parameters[declaration!.parameters.length - 1];
    return symbol && this.typeChecker.isArrayType(this.typeChecker.getTypeOfSymbolAtLocation(symbol, last)) ? declaration!.parameters.length - 1 : undefined;
  }

  /** A function that is kept somewhere, given where one of more parameters is wanted: it is called with those it has */
  private asCallback(node: ts.Expression, value: IRExpr): IRExpr {
    if (value.type.kind !== 'function' || !ts.isIdentifier(node) && !ts.isCallExpression(node) && !ts.isPropertyAccessExpression(node) && !ts.isExpressionWithTypeArguments(node)) return value;
    if (ts.isPropertyAccessExpression(node) && !((this.symbolOf(node.name as ts.Identifier)?.flags ?? 0) & ts.SymbolFlags.Property)) return value;
    const context = this.typeChecker.getContextualType(node);
    const wanted = context && this.typeChecker.getNonNullableType(context).getCallSignatures()[0];
    const [given] = this.typeChecker.getTypeAtLocation(node).getCallSignatures();
    // (what the runtime calls, it calls with as many as the function takes)
    if (!wanted?.declaration || wanted.declaration.getSourceFile().isDeclarationFile || !given) return value;
    const params = given.declaration?.parameters.filter(ts.isParameter) ?? [];
    const spread = params.length === given.parameters.length && this.restIndex(wanted) !== undefined;
    if (spread) value = this.fromRest(node, value, wanted, params);
    else if (params.some(p => !!p.dotDotDotToken)) return value;
    const type = this.convertTsTypeToIRType(this.typeChecker.getNonNullableType(context!));
    // (one that only ever throws says that it gives nothing)
    const result = this.typeChecker.getReturnTypeOfSignature(wanted);
    if (this.typeChecker.getReturnTypeOfSignature(given).flags & ts.TypeFlags.Never && type.kind === 'function' &&
        !(result.flags & (ts.TypeFlags.Void | ts.TypeFlags.Never | ts.TypeFlags.TypeParameter))) {
      return expr.call({ ...expr.variable('gs_throwing', 0, types.function([value.type], type)), typeArgs: [type.returnType] } as IRExpr, [value], type);
    }
    const awaitable = this.typeChecker.getReturnTypeOfSignature(given).flags & ts.TypeFlags.Void ? this.nothingOrPromise(result) : undefined;
    if (awaitable) {
      return expr.call({ ...expr.variable('gs_givingNothing', 0, types.function([value.type], type)), typeArgs: [awaitable] } as IRExpr, [value], type);
    }
    if (spread || given.parameters.length >= wanted.parameters.length) return value;
    return expr.call(expr.variable('gs::fewer', 0, types.function([value.type], type)), [value], type);
  }

  /**
   * What `filter` and `find` with a type guard give is of the guard's type, where the array
   * holds the wider one (as with `x => x !== undefined`, which TypeScript takes for a guard)
   */
  private asGuarded(node: ts.Expression, value: IRExpr): IRExpr {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return value;
    if (this.givesBaseThis(node)) return this.variantCall('gs_refine', value, value.type, value.type);
    const method = node.expression.name.text;
    if (method !== 'filter' && method !== 'find' && method !== 'findLast') return value;
    const receiver = this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(node.expression.expression));
    if (!this.typeChecker.isArrayType(receiver)) return value;
    const held = this.typeChecker.getIndexTypeOfType(receiver, ts.IndexKind.Number);
    const result = this.typeChecker.getTypeAtLocation(node);
    const found = method === 'filter'
      ? this.typeChecker.getIndexTypeOfType(result, ts.IndexKind.Number)
      : this.typeChecker.getNonNullableType(result);
    if (!held || !found || found === held) return value;
    const from = this.convertTsTypeToIRType(method === 'filter' ? held : this.typeChecker.getNonNullableType(held));
    const to = this.convertTsTypeToIRType(found);
    // (x => x === null finds nothing that is of a type)
    if (typeKey(from) === typeKey(to) || isAbsentType(to)) return value;
    if (method === 'filter') return this.variantCall('gs_refineAll', value, to, types.array(to));
    return this.variantCall('gs_refine', value, value.type, value.type);
  }

  /**
   * A variable or field as the union it holds, without what TypeScript has found out about it:
   * that is of when it was last seen to be given a value, and a function may have changed it since
   */
  private asHeld(value: IRExpr): IRExpr {
    if (value.kind !== 'callExpr') return value;
    const { callee, args } = value;
    if (callee.kind === 'member' && callee.member === 'value' && args.length === 0 && this.isOptionalValue(callee.object.type) &&
        ['variable', 'member'].includes(callee.object.kind)) return callee.object;
    return callee.kind === 'variable' && args.length === 1 &&
      ['gs_as', 'gs_narrow'].includes(callee.name) && this.isVariantUnion(args[0].type) ? args[0] : value;
  }

  /** Is it held in a std::optional: one type or several, or nothing? */
  private isOptionalValue(type: IRType): boolean {
    return isOptionalType(type) || type.kind === 'union' && this.isVariantUnion(type) && type.types.some(isAbsentType);
  }

  /** What nothing is written as in a value of the type, and in what it holds */
  private nothingOf(type: ts.Type, depth = 0): Nothing | undefined {
    if (depth > 4 || type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return undefined;
    const parts = type.isUnion() ? type.types : [type];
    const has = (flag: ts.TypeFlags) => parts.some(t => t.flags & flag);
    const [isNull, isUndefined] = [has(ts.TypeFlags.Null), has(ts.TypeFlags.Undefined | ts.TypeFlags.Void)];
    const own = isNull === isUndefined ? undefined : isNull ? 'null' as const : 'undefined' as const;
    const held = parts.map((t): Array<Nothing | undefined> | undefined => {
      const inside = (types: readonly ts.Type[]) => types.map(e => this.nothingOf(e, depth + 1));
      if (this.typeChecker.isArrayType(t) || this.typeChecker.isTupleType(t) ||
          ['Map', 'Set'].includes(t.symbol?.name ?? '') && !!t.symbol.declarations?.every(d => d.getSourceFile().isDeclarationFile)) {
        return inside(this.typeChecker.getTypeArguments(t as ts.TypeReference));
      }
      const entry = recordValue(t);
      return entry && inside([entry]);
    }).filter((of): of is Array<Nothing | undefined> => !!of);
    // (of several containers, only what is so in each)
    const of = held.length > 0 && held.every(h => JSON.stringify(h) === JSON.stringify(held[0])) && held[0].some(n => n) ? held[0] : undefined;
    return own || of ? { ...(own && { own }), ...(of && { of }) } : undefined;
  }

  /** The same of an expression, whose function may say what a type that allows both does not */
  private nothingAt(node: ts.Expression, type: ts.Type): Nothing | undefined {
    // (first(null) of a `T | null`, where nothing says what T is: TypeScript calls it unknown, and the function says null)
    if (type.flags & ts.TypeFlags.Unknown && ts.isCallExpression(node)) {
      const written = this.typeChecker.getResolvedSignature(node)?.getDeclaration()?.type;
      if (written) type = this.typeChecker.getTypeFromTypeNode(written);
    }
    const nothing = this.nothingOf(type);
    // (words[i] ?? null comes to a string, says TypeScript, as if each element were there)
    if (!nothing?.own && !this.mayBeAbsent(type) && this.comesToNull(node)) return { ...nothing, own: 'null' };
    if (nothing?.own || !type.isUnion()) return nothing;
    const has = (flag: ts.TypeFlags) => type.types.some(t => t.flags & flag);
    const own = has(ts.TypeFlags.Null) && has(ts.TypeFlags.Undefined) ? this.nothingFinder.find(node) : undefined;
    return own ? { ...nothing, own } : nothing;
  }

  /** Is it `a ?? null`, or a constant that was made so? */
  private comesToNull(node: ts.Expression): boolean {
    while (ts.isParenthesizedExpression(node)) node = node.expression;
    if (ts.isIdentifier(node)) {
      const declaration = this.symbolOf(node)?.valueDeclaration;
      return !!declaration && ts.isVariableDeclaration(declaration) && !declaration.type && !!declaration.initializer &&
        !ts.isIdentifier(declaration.initializer) && !!(ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) && this.comesToNull(declaration.initializer);
    }
    return ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken && node.right.kind === ts.SyntaxKind.NullKeyword;
  }

  /** The same for a field: only where it is not what a field says anyway */
  private nothingField(type: ts.Type, optional: boolean): { nothing?: Nothing } {
    const nothing = this.nothingOf(type);
    const own = optional || nothing?.own === 'null' ? undefined : nothing?.own;
    return own || nothing?.of ? { nothing: { ...(own && { own }), ...(nothing?.of && { of: nothing.of }) } } : {};
  }

  /** What console.log is given, told what nothing in it is written as */
  private toldNothing(node: ts.Expression, value: IRExpr, type: ts.Type, sourceFile: ts.SourceFile): IRExpr {
    const listed = this.toldEach(node, value);
    if (listed) value = listed.value;
    // (r.value, where next() gave r, is undefined at the end. Whether it is done is always there)
    const step = this.stepHeld(node);
    const nothing = listed?.nothing ?? this.nothingAt(node, type) ??
      (step && step.kind !== 'primitive' ? { own: 'undefined' as const } : undefined);
    // (a null written out says so by itself)
    if (!nothing || value.kind === 'literal' && (value.value !== null || nothing.own === 'null')) return value;
    const result = types.void();
    const told = (args: IRExpr[], says = nothing) => expr.call(
      { ...expr.variable('gs::shown', 0, types.function(args.map(a => a.type), result)), nothing: says } as IRExpr, args, result);
    // (an element may not be there at all, which its type does not say)
    if (!ts.isElementAccessExpression(node) || nothing.own !== 'null') return told([value]);
    const held = node.questionDotToken ? undefined : this.elementsHeld(node);
    if (!held || !isRepeatable(node)) return nothing.of ? told([value], { of: nothing.of }) : value;
    const object = this.lowerExpr(node.expression, sourceFile);
    const index = this.lowerIndex(node, object, sourceFile);
    const missing = expr.variable('gs::absentIn', 0, types.function([object.type, index.type], types.boolean()));
    return told([value, expr.call(missing, [object, index], types.boolean())]);
  }

  /**
   * console.log([f(), g()]), where an element is null and another undefined: its type says that each may be
   * either, but each expression says which. Told as a tuple, as a few elements are written the same way
   */
  private toldEach(node: ts.Expression, value: IRExpr): { value: IRExpr; nothing: Nothing } | undefined {
    if (!ts.isArrayLiteralExpression(node) || value.kind !== 'array' || value.type.kind !== 'array') return undefined;
    if (node.elements.length === 0 || node.elements.length > 6 || value.elements.length !== node.elements.length) return undefined;
    const { element } = value.type;
    if (!isOptionalType(element) || node.elements.some(e => ts.isSpreadElement(e) || ts.isOmittedExpression(e))) return undefined;
    const of = node.elements.map(e => {
      const nothing = this.nothingAt(e, this.typeChecker.getTypeAtLocation(e));
      // (an element that is read may not be there at all)
      return ts.isElementAccessExpression(e) && nothing?.own === 'null' ? undefined : nothing;
    });
    const own = new Set(of.map(n => n?.own).filter(o => o));
    if (own.size < 2) return undefined;
    return { value: { ...value, type: { kind: 'tuple', elements: of.map(() => element) } }, nothing: { of } };
  }

  /** The type a variable or field is declared with, and of anything else the one it has */
  private declaredTypeOf(node: ts.Expression): ts.Type {
    while (ts.isParenthesizedExpression(node)) node = node.expression;
    const symbol = ts.isPropertyAccessExpression(node) && !node.questionDotToken ? this.typeChecker.getSymbolAtLocation(node.name)
      : ts.isIdentifier(node) ? this.symbolOf(node) : undefined;
    return symbol ? this.typeChecker.getTypeOfSymbol(symbol) : this.typeChecker.getTypeAtLocation(node);
  }

  /** Can the runtime write a value of the type as text, whichever of several it is? */
  private hasText(type: IRType): boolean {
    if (type.kind === 'union') return type.types.every(t => isAbsentType(t) || this.hasText(t));
    return ['primitive', 'bigint', 'array', 'map', 'set', 'tuple', 'interface'].includes(type.kind) ||
      type.kind === 'class' && type.name !== 'Date';
  }

  /** Is what is shown a text whatever it holds? `s + 1` is a sum, if `s` is no longer a string */
  private isJoinedAsText(node: ts.Expression): boolean {
    while (ts.isParenthesizedExpression(node.parent)) node = node.parent;
    const { parent } = node;
    if (!ts.isBinaryExpression(parent)) return true;
    let other = parent.left === node ? parent.right : parent.left;
    while (ts.isParenthesizedExpression(other)) other = other.expression;
    const declared = ts.isIdentifier(other) || ts.isPropertyAccessExpression(other)
      ? this.typeChecker.getSymbolAtLocation(ts.isPropertyAccessExpression(other) ? other.name : other) : undefined;
    const type = declared ? this.typeChecker.getTypeOfSymbol(declared) : this.typeChecker.getTypeAtLocation(other);
    return !!(type.flags & ts.TypeFlags.StringLike);
  }

  /** What is turned into text says when there was nothing, such as an element past the end */
  private asShown(node: ts.Expression, value: IRExpr, sourceFile: ts.SourceFile): IRExpr {
    const shown = shownAs(node, this.typeChecker);
    if (!shown) return value;
    const known = this.isJoinedAsText(node) ? this.asHeld(value) : value;
    const held = shown === 'printed' || this.hasText(known.type) ? known : value;
    const type = held === value ? this.typeChecker.getTypeAtLocation(node) : this.declaredTypeOf(node);
    const said = this.printed(this.orMissing(node, held, sourceFile, true));
    const found = this.saysNull(node, said, type, sourceFile, shown === 'string');
    if (shown !== 'string') {
      while (ts.isParenthesizedExpression(node)) node = node.expression;
      return found === said ? this.toldNothing(node, said, type, sourceFile) : found;
    }
    // (made a string here, so that + knows it is joining strings, and how a tuple with a rest is to be read)
    const absent = found.type.kind === 'union' && found.type.types.some(isAbsentType);
    return absent || found.type.kind === 'tuple' && found.type.rest ? this.convertToString(found) : found;
  }

  /**
   * The text of a string, number or boolean that may be null and not undefined: an empty one
   * is written as "null"
   */
  private saysNull(node: ts.Expression, value: IRExpr, type: ts.Type, sourceFile: ts.SourceFile, asText: boolean): IRExpr {
    while (ts.isParenthesizedExpression(node)) node = node.expression;
    // (an element may not be there at all, which its type does not say)
    if (value.kind === 'literal' || ts.isElementAccessExpression(node)) return value;
    const has = (type: ts.Type, flag: ts.TypeFlags) => (type.isUnion() ? type.types : [type]).some(t => t.flags & flag);
    const text = types.string();
    const call = (name: string, args: IRExpr[]) =>
      expr.call(expr.variable(name, 0, types.function(args.map(a => a.type), text)), args, text);
    const isSimple = (type: IRType): boolean => type.kind === 'primitive' && type.type !== PrimitiveType.Void ||
      type.kind === 'union' && type.types.every(t => isAbsentType(t) || isSimple(t));

    // (get gives undefined besides what the map holds)
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'get' && node.arguments.length === 1) {
      const map = node.expression.expression;
      const type = this.typeChecker.getTypeAtLocation(map);
      const held = type.symbol?.name === 'Map' ? this.typeChecker.getTypeArguments(type as ts.TypeReference)[1] : undefined;
      if (held && has(held, ts.TypeFlags.Null) && !has(held, ts.TypeFlags.Undefined) &&
          isSimple(presentType(this.convertTsTypeToIRType(held)))) {
        return call('gs::getOrNull', [this.lowerExpr(map, sourceFile), this.lowerExpr(node.arguments[0], sourceFile)]);
      }
    }

    const own = this.nothingAt(node, type)?.own;
    if (own === 'null' && this.isOptionalValue(value.type) && isSimple(value.type)) return call('gs::orNull', [value]);
    // (const n = null: the text is known)
    if (asText && ts.isIdentifier(node) && isAbsentType(value.type) && (own === 'null' || own === 'undefined')) return expr.literal(own, text);
    // An object or a container made into text
    if (asText && own && !isSimple(value.type) && this.hasText(value.type) && !isAbsentType(value.type)) {
      return call(own === 'null' ? 'gs::textOrNull' : 'gs::textOrUndefined', [value]);
    }
    return value;
  }

  /**
   * A variable or property held as std::optional gives its value where
   * TypeScript has established that there is one
   */
  /** Is it what a catch clause holds, or what a handler of a rejected promise is given? */
  private isCaught(declaration: ts.Declaration | undefined): boolean {
    if (!declaration) return false;
    if (ts.isVariableDeclaration(declaration)) return ts.isCatchClause(declaration.parent);
    return ts.isParameter(declaration) && this.isRejectionReason(declaration);
  }

  /** The `e` of `promise.catch(e => ...)` or `promise.then(..., e => ...)`, with nothing said of its type */
  private isRejectionReason(param: ts.ParameterDeclaration): boolean {
    const handler = param.parent;
    if (!ts.isArrowFunction(handler) && !ts.isFunctionExpression(handler)) return false;
    const call = handler.parent;
    if (handler.parameters[0] !== param || !ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) return false;
    const method = call.expression.name.text;
    if (!(method === 'catch' && call.arguments[0] === handler || method === 'then' && call.arguments[1] === handler)) return false;
    if (param.type && param.type.kind !== ts.SyntaxKind.AnyKeyword && param.type.kind !== ts.SyntaxKind.UnknownKeyword) return false;
    return this.typeChecker.getTypeAtLocation(call.expression.expression).symbol?.name === 'Promise';
  }

  private narrowed(node: ts.Expression, value: IRExpr): IRExpr {
    const isRead = (ts.isIdentifier(node) && node.text !== 'undefined') ||
      ts.isPropertyAccessExpression(node);
    // `if (x instanceof B)` makes x a B where it was an A: the variable still holds an A
    if (isRead && ts.isIdentifier(node) && value.type.kind === 'class') {
      const symbol = this.typeChecker.getSymbolAtLocation(node);
      const declared = symbol && this.typeChecker.getTypeOfSymbol(symbol);
      const caught = this.isCaught(symbol?.valueDeclaration);
      // (what a catch clause holds is an Error, which may be one of the program's own)
      const held: IRType | undefined = caught ? types.class('Error', Ownership.Own)
        : declared && this.convertTsTypeToIRType(this.typeChecker.getNonNullableType(declared));
      // (the parameter of a handler has the type of that Error, whatever is known of it here)
      const known = caught && value.type.name === 'Error' ? this.convertTsTypeToIRType(this.typeChecker.getTypeAtLocation(node)) : value.type;
      if (known.kind === 'class' && held?.kind === 'class' && held.name !== known.name && !isAssignedOrTested(node)) {
        if (known !== value.type) return { kind: 'cast', value, type: known } as IRExpr;
        return { kind: 'cast', value: { ...value, type: held }, type: value.type } as IRExpr;
      }
    }
    // An Error, or nothing, where TypeScript knows it is one of the program's own
    if (isRead && !isAssignedOrTested(node) && !this.isHeldAsObject(node)) {
      const symbol = ts.isPropertyAccessExpression(node) ? this.typeChecker.getSymbolAtLocation(node.name) : this.symbolOf(node as ts.Identifier);
      const said = symbol && this.typeChecker.getNonNullableType(this.typeChecker.getTypeOfSymbol(symbol));
      const here = this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(node));
      if (said && ERROR_CLASSES.has(said.symbol?.name) && !this.programClassNames.has(said.symbol.name) && here.symbol !== said.symbol &&
          here.symbol?.declarations?.some(d => ts.isClassDeclaration(d) && !d.getSourceFile().isDeclarationFile)) {
        const held = types.class(said.symbol.name, Ownership.Own);
        return { kind: 'cast', value: { ...value, type: isOptionalType(value.type) ? optionalOf(held) : held }, type: this.convertTsTypeToIRType(here) } as IRExpr;
      }
    }
    // An `object` where TypeScript knows it is an instance of a class
    if (isRead && !isAssignedOrTested(node) && this.isHeldAsObject(node)) {
      const known = this.knownOf(node);
      if (known) return this.variantCall('gs_as', { ...value, type: { kind: 'object' } } as IRExpr, known, known);
    }
    // A value of a union of several types, where TypeScript knows which one it is
    if (isRead && !isAssignedOrTested(node)) {
      const symbol = ts.isPropertyAccessExpression(node) ? this.typeChecker.getSymbolAtLocation(node.name)
        : ts.isIdentifier(node) ? this.symbolOf(node) : undefined;
      const declaredTs = symbol && this.typeChecker.getTypeOfSymbol(symbol);
      const made = this.madeUnion(node);
      if (made) {
        const here = this.typeChecker.getTypeAtLocation(node);
        const left = isUnknown(here) ? this.leftByTypeof(node as ts.Identifier, made) : [];
        const alternative = left.length === 1 ? left[0] : isUnknown(here) || here.isUnion() && !(here.flags & ts.TypeFlags.BooleanLike) ? undefined
          : this.alternativeOf(made, this.convertTsTypeToIRType(here));
        if (alternative) return this.variantCall('gs_as', { ...value, type: made } as IRExpr, alternative, alternative);
      }
      if (declaredTs?.isUnion() && !(declaredTs.flags & (ts.TypeFlags.BooleanLike | ts.TypeFlags.EnumLike))) {
        const declared = this.convertTsTypeToIRType(declaredTs);
        const here = this.typeChecker.getTypeAtLocation(node);
        const hereIsUnion = here.isUnion() && !(here.flags & ts.TypeFlags.BooleanLike);
        if (this.isVariantUnion(declared) && !isUnknown(here) && !hereIsUnion && !(here.flags & ts.TypeFlags.Never)) {
          const alternative = this.alternativeOf(declared, this.convertTsTypeToIRType(here));
          if (alternative) return this.variantCall('gs_as', { ...value, type: declared } as IRExpr, alternative, alternative);
        }
        // Some of the members only: the value as a union of those
        if (this.isVariantUnion(declared) && hereIsUnion && !this.mayBeAbsent(here)) {
          const present = declared.types.filter(t => !isAbsentType(t));
          const known = this.convertTsTypeToIRType(here);
          const kept = (known.kind === 'union' ? known.types : [known])
            .map(t => this.alternativeOf(declared, t)).filter((t): t is IRType => !!t);
          const unique = present.filter(t => kept.includes(t));
          if (unique.length >= 2 && unique.length < present.length) {
            const subset = types.union(unique);
            return this.variantCall('gs_narrow', { ...value, type: declared } as IRExpr, subset, subset);
          }
        }
        // string | number | null where TypeScript knows it is not null
        if (this.isVariantUnion(declared) && declared.types.some(isAbsentType) && hereIsUnion && !this.mayBeAbsent(here) &&
            !isAskedWithQuestionDot(node)) {
          const present = types.union(declared.types.filter(t => !isAbsentType(t)));
          const method = expr.fieldAccess({ ...value, type: declared } as IRExpr, 'value', types.function([], present), false);
          return expr.call(method, [], present);
        }
      }
    }
    // x?.y tests x itself, even where TypeScript knows it is there: that knowledge does not
    // outlast a function that sets x to null
    if (isAskedWithQuestionDot(node)) return value;
    // (and so x?.y ?? z may come to z)
    if (ts.isPropertyAccessExpression(node) && node.questionDotToken && isBeforeCoalesce(node)) return value;
    // A variable written as T | undefined is an optional, which the type of a T cannot tell
    if (this.strictNulls && isRead && ts.isIdentifier(node) && !isAssignedOrTested(node) && !isCondition(node) && this.isGenericOptional(node) &&
        !this.mayBeAbsent(this.typeChecker.getTypeAtLocation(node))) {
      // (where a member of it is asked for, TypeScript says what T extends, but it is held as a T is)
      const known = presentType(value.type);
      const held = { ...value, type: types.union([{ kind: 'typeParam', name: 'T' }, types.void()]) } as IRExpr;
      return expr.call(expr.fieldAccess(held, 'value', types.function([], known), false), [], known);
    }
    if (!this.strictNulls || !isRead || !isOptionalType(value.type)) return value;
    const here = this.typeChecker.getTypeAtLocation(node);
    // (a condition asks whether there is one, whatever TypeScript has found out: it may have been given xs[9])
    if (isAssignedOrTested(node) || isCondition(node) || isUnknown(here) || this.mayBeAbsent(here)) return value;
    return this.unwrap(value);
  }

  /** Is it a variable or parameter written as `T | undefined`, with T a type parameter? */
  private isGenericOptional(node: ts.Identifier): boolean {
    const declaration = this.typeChecker.getSymbolAtLocation(node)?.valueDeclaration;
    if (!declaration || !ts.isVariableDeclaration(declaration) && !ts.isParameter(declaration) || !declaration.type) return false;
    const written = this.typeChecker.getTypeFromTypeNode(declaration.type);
    const optional = ts.isParameter(declaration) && !!declaration.questionToken;
    const parts = written.isUnion() ? written.types : [written];
    const present = parts.filter(t => !(t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)));
    return (optional || present.length < parts.length) && present.length === 1 &&
      !!(present[0].flags & ts.TypeFlags.TypeParameter);
  }

  /** The record an object literal is to be where it goes, as `{}` in `{ tags: {} }` may be */
  private recordWanted(node: ts.ObjectLiteralExpression): IRType | undefined {
    const wanted = this.contextWanted(node);
    if (!wanted) return undefined;
    if (wanted.isUnion() || !recordValue(wanted) || wanted.getProperties().length > 0) return undefined;
    const type = this.convertTsTypeToIRType(wanted);
    return type.kind === 'map' ? type : undefined;
  }

  /** What the place an object literal goes to takes, leaving out null and, of an async return, the promise */
  private contextWanted(node: ts.ObjectLiteralExpression): ts.Type | undefined {
    const contextual = isSpread(node) ? undefined : this.typeChecker.getContextualType(node);
    if (!contextual) return undefined;
    const wanted = this.typeChecker.getNonNullableType(contextual);
    if (!wanted.isUnion()) return wanted;
    const others = wanted.types.filter(t => t.symbol?.name !== 'PromiseLike');
    // Of several types it is the one whose fields these are, and a record when it has not the fields of any
    const made = this.typeChecker.getTypeAtLocation(node);
    const isRecord = (t: ts.Type) => !!recordValue(t) && t.getProperties().length === 0;
    const takes = (t: ts.Type) => !!(t.flags & ts.TypeFlags.Object) && !this.typeChecker.isArrayType(t) &&
      this.typeChecker.isTypeAssignableTo(made, t) &&
      (isRecord(t) || made.getProperties().every(p => !!this.typeChecker.getPropertyOfType(t, p.name)));
    const taking = others.filter(takes);
    const one = taking.find(t => !isRecord(t)) ?? taking[0];
    if (one) return one;
    return others.length === 1 && others.length < wanted.types.length ? others[0] : wanted;
  }

  /**
   * The shape an object literal is to have where it goes (returned, assigned, passed on): its
   * own type says only what it was given, and `{ q: null }` says nothing of what q holds
   */
  private shapeWanted(node: ts.ObjectLiteralExpression): IRType | undefined {
    // { value: 1, done: false } where an IteratorResult<number> is wanted
    const step = this.stepWanted(node);
    if (step) return step;
    const wanted = this.contextWanted(node);
    if (!wanted) return undefined;
    if (wanted.isUnion() || !(wanted.flags & ts.TypeFlags.Object)) return undefined;
    const type = this.convertTsTypeToIRType(wanted);
    if (type.kind !== 'struct' || type.settled) return undefined;
    const fields = new Set(type.fields.map(f => f.name));
    const given = node.properties.some(ts.isSpreadAssignment) ? this.typeChecker.getTypeAtLocation(node).getProperties().map(p => p.name)
      : node.properties.map(p => p.name?.getText() ?? '');
    return given.every(name => fields.has(name)) ? type : undefined;
  }

  /** A MyError | null given where an Error | null is wanted, which is held by value: nothing is still nothing */
  private asErrorOrNothing(node: ts.Expression, value: IRExpr): IRExpr {
    const own = presentType(value.type);
    if (own.kind !== 'class' || !this.programClassNames.has(own.name) || !this.mayBeAbsent(this.typeChecker.getTypeAtLocation(node))) return value;
    const context = this.typeChecker.getContextualType(node);
    const wanted = context && this.typeChecker.getNonNullableType(context);
    if (!wanted || !ERROR_CLASSES.has(wanted.symbol?.name) || this.programClassNames.has(wanted.symbol.name)) return value;
    const type = optionalOf(types.class(wanted.symbol.name, Ownership.Own));
    return expr.call(expr.variable('gs::errorOrNothing', 0, types.function([value.type], type)), [value], type);
  }

  /** What console.log is given goes by its type (see asShown), and so does either side of a condition there */
  private isPrinted(node: ts.Expression): boolean {
    for (let place = node; ; place = place.parent as ts.Expression) {
      if (shownAs(place, this.typeChecker) === 'printed') return true;
      const { parent } = place;
      if (!(ts.isParenthesizedExpression(parent) || ts.isConditionalExpression(parent) && parent.condition !== place ||
          ts.isBinaryExpression(parent) && parent.right === place && parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)) return false;
    }
  }

  /** Where anything is taken, null and undefined are told apart */
  private asUnknown(node: ts.Expression, value: IRExpr): IRExpr {
    if (value.type.kind === 'object') return value;
    const wanted = this.typeChecker.getContextualType(node);
    if (!wanted || !(wanted.flags & ts.TypeFlags.Unknown) || this.isPrinted(node)) return value;
    const object: IRType = { kind: 'object' };
    // (what is on the left of ?? is looked at first, as what it is, and of ...x only what is in it is taken)
    const { parent } = outside(node);
    if (ts.isBinaryExpression(parent) && outside(node) === parent.left || ts.isSpreadAssignment(parent) || ts.isSpreadElement(parent)) return value;
    // (c ? undefined : 1 is an optional number, which says so itself)
    if (ts.isIdentifier(node) && node.text === 'undefined' && ts.isConditionalExpression(outside(node).parent)) return value;
    if (ts.isIdentifier(node) && node.text === 'undefined') return expr.call(expr.variable('gs::AnyObject', 0, types.function([], object)), [], object);
    const type = this.typeChecker.getTypeAtLocation(node);
    const parts = type.isUnion() ? type.types : [type];
    if (node.kind === ts.SyntaxKind.NullKeyword || !parts.some(t => t.flags & ts.TypeFlags.Null) || parts.some(t => t.flags & ts.TypeFlags.Undefined)) return value;
    return expr.call(expr.variable('gs::AnyObject::orNull', 0, types.function([value.type], object)), [value], object);
  }

  /** What TypeScript knows an `object` or an `unknown` to be, after the checks that are around it */
  private knownOf(node: ts.Expression): IRType | undefined {
    const known = this.typeChecker.getTypeAtLocation(node);
    // (Array.isArray says nothing of what the array holds)
    if (this.typeChecker.isArrayType(known) && this.involvesAny(known)) return types.array({ kind: 'object' });
    const here = this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(known));
    if (here.kind === 'class') return here;
    const anything = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive | ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Never;
    if (known.flags & anything || this.involvesAny(known) || isAbsentType(here) || here.kind === 'struct' && here.fields.length === 0) return undefined;
    return ['primitive', 'array', 'struct', 'map', 'set', 'bigint'].includes(here.kind) ? here : undefined;
  }

  /** Is it an `object` of which nothing more is known here, so that only itself can say what it has? */
  private isUnknownObject(node: ts.Expression): boolean {
    const here = this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(node));
    return !!(here.flags & ts.TypeFlags.NonPrimitive) ||
      this.isHeldAsObject(node) && !this.knownOf(node);
  }

  private askObject(node: ts.Expression, method: 'has' | 'hasOwn' | 'keys' | 'values' | 'entries', args: IRExpr[], result: IRType,
                    sourceFile: ts.SourceFile): IRExpr {
    const object = { ...this.lowerValue(node, sourceFile), type: { kind: 'object' } } as IRExpr;
    const callee = expr.fieldAccess(object, method, types.function(args.map(a => a.type), result), false);
    return expr.call(callee, args, result);
  }

  /** `const kept = e`, of what a catch clause holds: a variable that may be of any class of errors */
  private keepsCaught(declaration: ts.Declaration | undefined): boolean {
    if (!declaration || !ts.isVariableDeclaration(declaration) || declaration.type || !declaration.initializer || !ts.isIdentifier(declaration.initializer)) return false;
    return isUnknown(this.typeChecker.getTypeAtLocation(declaration.initializer)) &&
      this.isCaught(this.typeChecker.getSymbolAtLocation(declaration.initializer)?.valueDeclaration);
  }

  /** Is it an `unknown`, or was it before the checks that are around it? */
  private isOfUnknown(node: ts.Expression): boolean {
    if (this.typeChecker.getTypeAtLocation(node).flags & ts.TypeFlags.Unknown) {
      return !ts.isIdentifier(node) || !this.isCaught(this.symbolOf(node)?.valueDeclaration);
    }
    if (!this.isHeldAsObject(node)) return false;
    const symbol = this.typeChecker.getSymbolAtLocation(ts.isPropertyAccessExpression(node) ? node.name : node)!;
    return !!(this.typeChecker.getTypeOfSymbol(symbol).flags & ts.TypeFlags.Unknown);
  }

  /** Is it a variable or property declared as `object` or `unknown`, which holds any of them? */
  private isHeldAsObject(node: ts.Expression): boolean {
    if (!ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node)) return false;
    const symbol = this.typeChecker.getSymbolAtLocation(ts.isPropertyAccessExpression(node) ? node.name : node);
    if (!symbol) return false;
    const written = this.typeChecker.getTypeOfSymbol(symbol);
    if (this.keepsCaught(symbol.valueDeclaration)) return true;
    const declared = written.flags & ts.TypeFlags.Unknown ? written : this.typeChecker.getNonNullableType(written);
    return !!(declared.flags & (ts.TypeFlags.NonPrimitive | ts.TypeFlags.Unknown)) && !this.isCaught(symbol.valueDeclaration);
  }

  /**
   * A union of what a program declares and of the basic types (and arrays and maps of them), as
   * opposed to the unions inside the library's own typings, which are not worth following
   */
  private isPlainUnion(type: ts.Type): boolean {
    const simple = (t: ts.Type, depth: number): boolean => {
      if (t.flags & (ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike |
        ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.BigIntLike)) return true;
      if (t.isUnion()) return t.types.length <= 16 && t.types.every(m => simple(m, depth));
      if (depth > 2) return false;
      if (this.typeChecker.isArrayType(t) || this.typeChecker.isTupleType(t) ||
          ['Map', 'Set'].includes(t.symbol?.name ?? '')) {
        return this.typeChecker.getTypeArguments(t as ts.TypeReference).every(m => simple(m, depth + 1));
      }
      if (['Error', 'TypeError', 'RangeError', 'SyntaxError', 'Date', 'RegExp'].includes(t.symbol?.name ?? '')) return true;
      // Record<string, V>, whose symbol is the library's
      const entry = t.getProperties().length === 0 ? recordValue(t) : undefined;
      if (entry) return simple(entry, depth + 1);
      const declarations = t.symbol?.declarations ?? [];
      return declarations.length > 0 && declarations.every(d => !d.getSourceFile().isDeclarationFile);
    };
    return simple(type, 0);
  }

  /** A union of two or more types besides null and undefined: a std::variant */
  private isVariantUnion(type: IRType): type is Extract<IRType, { kind: 'union' }> {
    return type.kind === 'union' && type.types.filter(t => !isAbsentType(t)).length >= 2;
  }

  /** The member of a union that is the type, if there is one */
  private alternativeOf(union: Extract<IRType, { kind: 'union' }>, type: IRType): IRType | undefined {
    const same = (a: IRType, b: IRType): boolean => {
      if (a.kind !== b.kind) return false;
      if (a.kind === 'primitive') return a.type === (b as typeof a).type ||
        ([PrimitiveType.Number, PrimitiveType.Integer, PrimitiveType.Integer53] as string[]).includes(a.type) &&
        ([PrimitiveType.Number, PrimitiveType.Integer, PrimitiveType.Integer53] as string[]).includes((b as typeof a).type);
      if (a.kind === 'class' || a.kind === 'interface') return a.name === (b as typeof a).name;
      if (a.kind === 'array' || a.kind === 'set') return same(a.element, (b as typeof a).element);
      if (a.kind === 'map') return same(a.key, (b as typeof a).key) && same(a.value, (b as typeof a).value);
      return typeKey(a) === typeKey(b);
    };
    const present = union.types.filter(t => !isAbsentType(t));
    // (Box<number> and Box<string> are both a Box)
    return present.find(t => typeKey(t) === typeKey(type)) ?? present.find(t => same(t, type));
  }

  /**
   * A variable or property as the union it is declared to be, whatever TypeScript has found out
   * about it at this place: a check has to ask what the value is, not what TypeScript knows
   */
  private asUnion(node: ts.Expression, sourceFile: ts.SourceFile): IRExpr | undefined {
    if (!ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node)) {
      const value = this.lowerExpr(node, sourceFile);
      return this.isVariantUnion(value.type) ? value : undefined;
    }
    const symbol = this.typeChecker.getSymbolAtLocation(ts.isPropertyAccessExpression(node) ? node.name : node);
    const declaredTs = symbol && this.typeChecker.getTypeOfSymbol(symbol);
    if (declaredTs?.isUnion() && !(declaredTs.flags & (ts.TypeFlags.BooleanLike | ts.TypeFlags.EnumLike))) {
      const declared = this.convertTsTypeToIRType(declaredTs);
      if (this.isVariantUnion(declared)) return { ...this.lowerValue(node, sourceFile), type: declared } as IRExpr;
    }
    const made = this.madeUnion(node);
    if (made) return { ...this.lowerValue(node, sourceFile), type: made } as IRExpr;
    const value = this.lowerExpr(node, sourceFile);
    return this.isVariantUnion(value.type) ? value : undefined;
  }

  /** The union that a variable TypeScript calls `any` holds, such as v of Object.entries(o) */
  private madeUnion(node: ts.Expression): Extract<IRType, { kind: 'union' }> | undefined {
    const symbol = ts.isIdentifier(node) ? this.symbolOf(node) : undefined;
    if (!symbol?.valueDeclaration || !(this.typeChecker.getTypeOfSymbol(symbol).flags & ts.TypeFlags.Any)) return undefined;
    const made = this.madeType(node);
    return made && this.isVariantUnion(made) ? made : undefined;
  }

  /**
   * What a constant can still be in the else of `if (typeof v === "string")`: TypeScript, which calls
   * it `any`, rules nothing out there
   */
  private leftByTypeof(node: ts.Identifier, made: Extract<IRType, { kind: 'union' }>): IRType[] {
    const symbol = this.symbolOf(node);
    let left = made.types.filter(t => !isAbsentType(t));
    const declaration = symbol?.valueDeclaration;
    if (!declaration || !(ts.getCombinedNodeFlags(declaration as ts.Declaration) & ts.NodeFlags.Const)) return [];
    for (let at: ts.Node = node; at.parent && !ts.isSourceFile(at.parent) && at !== declaration; at = at.parent) {
      const branch = at.parent;
      const [test, then, otherwise] = ts.isIfStatement(branch) ? [branch.expression, branch.thenStatement, branch.elseStatement]
        : ts.isConditionalExpression(branch) ? [branch.condition, branch.whenTrue, branch.whenFalse] : [];
      if (!test || !ts.isBinaryExpression(test) || at !== then && at !== otherwise) continue;
      const asked = ts.isTypeOfExpression(test.left) ? test.left.expression : undefined;
      const { kind } = test.operatorToken;
      const equal = kind === ts.SyntaxKind.EqualsEqualsEqualsToken || kind === ts.SyntaxKind.EqualsEqualsToken;
      const unequal = kind === ts.SyntaxKind.ExclamationEqualsEqualsToken || kind === ts.SyntaxKind.ExclamationEqualsToken;
      if (!asked || !ts.isIdentifier(asked) || this.symbolOf(asked) !== symbol || !ts.isStringLiteralLike(test.right)) continue;
      const is = OF_TYPEOF[test.right.text];
      if (is && (equal && at === otherwise || unequal && at === then)) left = left.filter(t => !is(t));
    }
    // (null is an object too, which a value that may be absent can still be)
    return made.types.some(isAbsentType) ? [] : left;
  }

  /** What `null` or `undefined`, written in a comparison, asks a value that tells them apart */
  private absentAsked(node: ts.Expression): 'isNull' | 'isUndefined' | undefined {
    return node.kind === ts.SyntaxKind.NullKeyword ? 'isNull' : ts.isIdentifier(node) && node.text === 'undefined' ? 'isUndefined' : undefined;
  }

  /** Is what an `object` or an `unknown` holds an array, a map, ...? */
  private isA(value: IRExpr, name: string): IRExpr {
    const callee = expr.fieldAccess(value, 'isA', types.function([], types.boolean()), false);
    return expr.call(callee, [expr.literal(name, types.string())], types.boolean());
  }

  /** gs_is<T>(v) tells whether the union holds a T, and gs_as<T>(v) is that T */
  private variantCall(name: 'gs_is' | 'gs_as' | 'gs_narrow' | 'gs_cast' | 'gs_refine' | 'gs_refineAll', value: IRExpr, alternative: IRType, result: IRType): IRExpr {
    const callee = { ...expr.variable(name, 0, types.function([value.type], result)), typeArgs: [alternative] };
    return expr.call(callee as IRExpr, [value], result);
  }

  /**
   * The test that a union holds the type a check names: `typeof v === "string"`, `v.kind === "a"`,
   * `v instanceof C` and `"k" in v`. It is the alternatives together that the check lets through.
   */
  private variantTest(node: ts.BinaryExpression, sourceFile: ts.SourceFile): IRExpr | undefined {
    const kind = node.operatorToken.kind;
    const equal = kind === ts.SyntaxKind.EqualsEqualsEqualsToken || kind === ts.SyntaxKind.EqualsEqualsToken;
    const unequal = kind === ts.SyntaxKind.ExclamationEqualsEqualsToken || kind === ts.SyntaxKind.ExclamationEqualsToken;
    const negate = (test: IRExpr) => expr.unary(UnaryOp.Not, test, types.boolean());
    const anyOf = (value: IRExpr, union: Extract<IRType, { kind: 'union' }>, alternatives: IRType[]): IRExpr | undefined => {
      const tests = alternatives.map(a => this.alternativeOf(union, a)).filter((a): a is IRType => !!a)
        .map(a => this.variantCall('gs_is', value, a, types.boolean()));
      if (tests.length === 0) return expr.literal(false, types.boolean());
      return tests.reduce((all, one) => expr.binary(BinaryOp.Or, all, one, types.boolean()));
    };
    const parts = (type: ts.Type) => type.isUnion() ? type.types : [type];
    const toIR = (type: ts.Type) => this.convertTsTypeToIRType(type);

    if (equal || unequal) {
      // u === null and u === undefined, of an unknown, which tells one from the other
      for (const [side, other] of [[node.left, node.right], [node.right, node.left]]) {
        const asked = this.absentAsked(other);
        if (!asked || !this.isOfUnknown(side)) continue;
        const value = this.lowerValue(side, sourceFile);
        if (value.type.kind !== 'object' && !this.isHeldAsObject(side)) continue;
        const callee = expr.fieldAccess({ ...value, type: { kind: 'object' } } as IRExpr, asked, types.function([], types.boolean()), false);
        const test = expr.call(callee, [], types.boolean());
        return unequal ? negate(test) : test;
      }
      // m.groups === undefined: a match has groups when the pattern names any
      const isGroups = (n: ts.Expression): n is ts.PropertyAccessExpression => {
        while (ts.isNonNullExpression(n) || ts.isParenthesizedExpression(n)) n = n.expression;
        return ts.isPropertyAccessExpression(n) && n.name.text === 'groups' &&
          ['RegExpExecArray', 'RegExpMatchArray'].includes(this.typeChecker.getTypeAtLocation(n.expression).symbol?.name ?? '');
      };
      const isAbsent = (n: ts.Expression) => n.kind === ts.SyntaxKind.NullKeyword ||
        (ts.isIdentifier(n) && n.text === 'undefined');
      const groups = isGroups(node.left) && isAbsent(node.right) ? node.left
        : isGroups(node.right) && isAbsent(node.left) ? node.right : undefined;
      if (groups) {
        let owner: ts.Expression = groups;
        while (ts.isNonNullExpression(owner) || ts.isParenthesizedExpression(owner)) owner = owner.expression;
        const match = this.lowerExpr((owner as ts.PropertyAccessExpression).expression, sourceFile);
        const has = expr.call(expr.fieldAccess(match, 'matchHasGroups', types.function([], types.boolean()), false), [], types.boolean());
        return equal ? negate(has) : has;
      }
      // typeof v === "string"
      const [first, second] = [node.left, node.right];
      const typeofSide = ts.isTypeOfExpression(first) ? first : ts.isTypeOfExpression(second) ? second : undefined;
      const wordSide = typeofSide === first ? second : first;
      if (typeofSide && ts.isStringLiteralLike(wordSide)) {
        if (this.isHeldAsObject(typeofSide.expression)) {
          const held = { ...this.lowerValue(typeofSide.expression, sourceFile), type: { kind: 'object' } } as IRExpr;
          const word = expr.literal(wordSide.text, types.string());
          const test = expr.call(expr.variable('gs_isTypeof', 0, types.function([held.type, word.type], types.boolean())), [held, word], types.boolean());
          return unequal ? negate(test) : test;
        }
        const value = this.asUnion(typeofSide.expression, sourceFile);
        if (!value || !this.isVariantUnion(value.type)) return undefined;
        const test = OF_TYPEOF[wordSide.text];
        if (!test) return undefined;
        const found = anyOf(value, value.type, value.type.types.filter(t => !isAbsentType(t) && test(t)));
        return found && (unequal ? negate(found) : found);
      }
      // v.kind === "a": the members whose `kind` can be "a"
      for (const [access, word] of [[node.left, node.right], [node.right, node.left]]) {
        if (!ts.isPropertyAccessExpression(access) || !ts.isStringLiteralLike(word) && !ts.isNumericLiteral(word)) continue;
        const owner = this.typeChecker.getTypeAtLocation(access.expression);
        if (!owner.isUnion()) continue;
        const value = this.asUnion(access.expression, sourceFile);
        if (!value || !this.isVariantUnion(value.type)) continue;
        const held = (member: ts.Type) => {
          const property = this.typeChecker.getPropertyOfType(member, access.name.text);
          return property ? parts(this.typeChecker.getTypeOfSymbolAtLocation(property, access)) : [];
        };
        const members = owner.types.filter(member =>
          held(member).some(t => t.isLiteral() ? String(t.value) === word.text : !(t.flags & ts.TypeFlags.Literal)));
        // (one that may hold something else as well, such as any number, has to be asked for its value)
        if (members.some(member => held(member).length !== 1 || !held(member)[0].isLiteral())) continue;
        const found = anyOf(value, value.type, members.map(toIR));
        return found && (unequal ? negate(found) : found);
      }
      // v === "a", where v holds a string among others
      for (const [side, other] of [[node.left, node.right], [node.right, node.left]]) {
        if (!ts.isIdentifier(side) && !ts.isPropertyAccessExpression(side)) continue;
        const value = this.asUnion(side, sourceFile);
        if (!value || !this.isVariantUnion(value.type)) continue;
        const otherType = this.typeChecker.getTypeAtLocation(other);
        if (otherType.isUnion() || (otherType.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined))) continue;
        const alternative = this.alternativeOf(value.type, toIR(this.typeChecker.getBaseTypeOfLiteralType(otherType)));
        if (!alternative) return expr.literal(unequal, types.boolean());
        const same = expr.binary(BinaryOp.And, this.variantCall('gs_is', value, alternative, types.boolean()),
          expr.binary(BinaryOp.Eq, this.variantCall('gs_as', value, alternative, alternative), this.lowerExpr(other, sourceFile), types.boolean()),
          types.boolean());
        return unequal ? negate(same) : same;
      }
    }
    // x instanceof C, where C is a variable that holds a class: ask that
    if (kind === ts.SyntaxKind.InstanceOfKeyword && !this.classOf(node.right) &&
        this.makesType(this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(node.right)))) {
      const asked = expr.fieldAccess(this.lowerExpr(node.right, sourceFile), 'holds', types.function([{ kind: 'object' }], types.boolean()), false);
      return expr.call(asked, [this.lowerValue(node.left, sourceFile)], types.boolean());
    }
    // o instanceof C, where o is an `object`: ask what it holds
    if (kind === ts.SyntaxKind.InstanceOfKeyword && ts.isIdentifier(node.right) && this.isHeldAsObject(node.left)) {
      const instance = this.typeChecker.getTypeAtLocation(node.right).getConstructSignatures()[0]?.getReturnType();
      const builtIns = ['Array', 'Map', 'Set', 'RegExp', 'Promise'];
      if (builtIns.includes(node.right.text) && this.symbolOf(node.right)?.declarations?.every(d => d.getSourceFile().isDeclarationFile)) {
        const held = { ...this.lowerValue(node.left, sourceFile), type: { kind: 'object' } } as IRExpr;
        return this.isA(held, node.right.text);
      }
      const target = instance && this.convertTsTypeToIRType(instance);
      if (target?.kind !== 'class') this.unsupported(node, sourceFile, 'instanceof on an object asks about a class of the program');
      const value = { ...this.lowerValue(node.left, sourceFile), type: { kind: 'object' } } as IRExpr;
      return this.variantCall('gs_is', value, target!, types.boolean());
    }
    if (kind === ts.SyntaxKind.InstanceOfKeyword && ts.isIdentifier(node.right)) {
      const value = this.asUnion(node.left, sourceFile);
      if (!value || !this.isVariantUnion(value.type)) return undefined;
      // the members that are the class asked for, or have it as a base
      const wanted = (node.right as ts.Identifier).text;
      const derives = (type: ts.Type, depth = 0): boolean => {
        if (type.symbol?.name === wanted) return true;
        if (depth > 8 || !type.isClassOrInterface()) return false;
        return this.typeChecker.getBaseTypes(type).some(base => derives(base, depth + 1));
      };
      const owner = this.typeChecker.getTypeAtLocation(node.left);
      const heldTs = (owner.isUnion() ? owner.types : [owner]).filter(t => derives(t));
      const builtIn: Record<string, IRType['kind']> = { Map: 'map', Set: 'set', Array: 'array', RegExp: 'regexp' };
      const target = value.type.types.filter(t => t.kind === builtIn[wanted] ||
        (t.kind === 'class' || t.kind === 'interface') &&
        (t.name === wanted || heldTs.some(h => h.symbol?.name === t.name)));
      return anyOf(value, value.type, target);
    }
    return undefined;
  }

  private unwrap(value: IRExpr): IRExpr {
    const present = presentType(value.type);
    const method = expr.fieldAccess(value, 'value', types.function([], present), false);
    return expr.call(method, [], present);
  }

  /** `xs.pop() as T` says that there is a value, as `xs.pop()!` does */
  private isSaidThere(node: ts.Expression): boolean {
    while (ts.isParenthesizedExpression(node.parent)) node = node.parent;
    const { parent } = node;
    if (!ts.isAsExpression(parent) && !ts.isTypeAssertionExpression(parent) || ts.isConstTypeReference(parent.type)) return false;
    const said = this.typeChecker.getTypeAtLocation(parent.type);
    return !(said.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) && !this.mayBeAbsent(said);
  }

  private mayBeAbsent(type: ts.Type): boolean {
    const parts = type.isUnion() ? type.types : [type];
    return parts.some(p => p.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null));
  }

  /**
   * How a variable or property is held, which narrowing does not change: the
   * inferred type, made optional or not as its declaration says
   */
  private asDeclared(name: ts.Node, inferred: IRType): IRType {
    // (r.b of an r that is one of several literals: TypeScript may know which, and r is held as all of them are)
    const field = this.joinedField(name);
    if (field) return isOptionalType(field) === isOptionalType(inferred) ? inferred : isOptionalType(field) ? field : presentType(inferred);
    // (in { url }, url is the variable read, not the property made of it)
    const symbol = !this.strictNulls ? undefined
      : ts.isIdentifier(name) ? this.symbolOf(name) : this.typeChecker.getSymbolAtLocation(name);
    if (!symbol?.valueDeclaration) return inferred;
    const declared = this.typeChecker.getTypeOfSymbolAtLocation(symbol, symbol.valueDeclaration);
    if (isUnknown(declared)) return inferred;
    if (!this.mayBeAbsent(declared)) {
      return isOptionalType(inferred) ? presentType(inferred) : inferred;
    }
    if (isOptionalType(inferred)) return inferred;
    const converted = this.convertTsTypeToIRType(declared);
    return isOptionalType(converted) ? converted : inferred;
  }

  private lowerValue(node: ts.Expression, sourceFile: ts.SourceFile, expectedType?: IRType): IRExpr {
    // Literals
    if (ts.isNumericLiteral(node)) {
      return expr.literal(parseFloat(node.text), types.number());
    }

    if (ts.isStringLiteral(node)) {
      return expr.literal(node.text, types.string());
    }

    // 12n: the digits are kept as text
    if (ts.isBigIntLiteral(node)) {
      return expr.literal(node.text.slice(0, -1).replace(/_/g, ''), { kind: 'bigint' });
    }

    // /ab+/gi: the pattern and the flags, compiled when the program first runs it
    if (ts.isRegularExpressionLiteral(node)) {
      const text = node.getText(sourceFile);
      const end = text.lastIndexOf('/');
      return expr.new('RegExp', [
        expr.literal(text.slice(1, end), types.string()),
        expr.literal(text.slice(end + 1), types.string()),
      ], { kind: 'regexp' });
    }

    if (ts.isTaggedTemplateExpression(node)) {
      return this.lowerTaggedTemplate(node, sourceFile);
    }

    // Template literals (e.g., `Hello, ${name}!`)
    if (ts.isTemplateExpression(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      return this.lowerTemplateExpression(node, sourceFile);
    }

    if (node.kind === ts.SyntaxKind.TrueKeyword) {
      return expr.literal(true, types.boolean());
    }

    if (node.kind === ts.SyntaxKind.FalseKeyword) {
      return expr.literal(false, types.boolean());
    }

    if (node.kind === ts.SyntaxKind.NullKeyword) {
      return expr.literal(null, this.emptyOptional(node) ?? types.nullable(types.void()));
    }

    if (node.kind === ts.SyntaxKind.UndefinedKeyword) {
      // In C++, undefined is represented as nullptr (same as null)
      return expr.literal(null, types.void());
    }

    if (node.kind === ts.SyntaxKind.SuperKeyword) {
      return expr.variable('super', 0, this.inferType(node));
    }

    if (node.kind === ts.SyntaxKind.ThisKeyword) {
      // In C++ class methods, 'this' is a valid keyword (pointer to current instance)
      const type = this.inferType(node);
      return expr.variable('this', 0, type);
    }

    // Binary expressions
    if (ts.isBinaryExpression(node)) {
      const lowered = this.lowerBinaryExpr(node, sourceFile);
      return lowered.kind === 'binary' && lowered.op === BinaryOp.Assign && this.hasOwnWrites(node.left)
        ? { ...lowered, ownWrites: true } : lowered;
    }

    // ++ and --, before or after their target
    if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
        (node.operator === ts.SyntaxKind.PlusPlusToken ||
         node.operator === ts.SyntaxKind.MinusMinusToken)) {
      return this.lowerIncrement(node, sourceFile);
    }

    // Unary expressions
    if (ts.isPrefixUnaryExpression(node)) {
      return this.lowerUnaryExpr(node, sourceFile);
    }

    // Typeof expression
    if (ts.isTypeOfExpression(node)) {
      if (ts.isIdentifier(node.expression) && this.genericNamed(node.expression)) return expr.literal('function', types.string());
      const known = this.lowerExpr(node.expression, sourceFile);
      const operand = this.asHeld(known);
      const type = operand === known ? this.typeChecker.getTypeAtLocation(node.expression) : this.declaredTypeOf(node.expression);
      // (what was read from an object may be anything, which it says itself)
      const said = this.typeChecker.getTypeAtLocation(node.expression).flags;
      if (said & (ts.TypeFlags.Any | ts.TypeFlags.NonPrimitive | ts.TypeFlags.Unknown) || this.isHeldAsObject(node.expression)) {
        const callee = expr.variable('gs::typeOfValue', 0, types.function([operand.type], types.string()));
        return expr.call(callee, [operand], types.string());
      }
      // (null is an object, which a value that is not there cannot tell from undefined)
      if (this.isOptionalValue(operand.type) && this.nothingAt(node.expression, type)?.own === 'null') {
        const callee = expr.variable('gs::typeOfOrNull', 0, types.function([operand.type], types.string()));
        return expr.call(callee, [operand], types.string());
      }
      return expr.unary(UnaryOp.Typeof, operand, types.string());
    }

    // yield value, in a function*
    if (ts.isYieldExpression(node)) {
      if (node.asteriskToken || !node.expression) {
        this.unsupported(node, sourceFile, 'write yield with a value; yield* is supported as a statement (`yield* items;`), not inside an expression');
      }
      const value = this.lowerExpr(node.expression, sourceFile);
      if (ts.isExpressionStatement(node.parent)) return expr.unary(UnaryOp.Yield, value, types.void());
      // const x = yield v: what next(x) is called with
      const maker = ts.findAncestor(node, ts.isFunctionLike);
      const made = maker && this.lowerReturnType(maker as ts.SignatureDeclaration, sourceFile);
      if (made?.kind !== 'generator' || !made.sends) {
        this.unsupported(node, sourceFile, made?.kind === 'generator' && made.async ? 'an async generator cannot be sent anything yet'
          : 'say what next() sends the generator: Generator<T, TReturn, TNext>');
      }
      return expr.unary(UnaryOp.Yield, value, made.sends);
    }

    // Await expression
    if (ts.isAwaitExpression(node)) {
      const expression = this.lowerExpr(node.expression, sourceFile);
      // Extract the result type from Promise<T>
      let resultType = types.void();
      if (expression.type.kind === 'promise') {
        resultType = expression.type.resultType;
      }
      // For SSA-level, we'll use unary operator for now
      // TODO: Add proper await IR expression kind
      return expr.unary(UnaryOp.Await, expression, resultType);
    }

    // Variable reference
    const named = ts.isNewExpression(node) ? node.expression : node;
    if (ts.isPropertyAccessExpression(named) && ts.isIdentifier(named.expression) && named.expression.text === 'Intl' &&
        this.typeChecker.getSymbolAtLocation(named.expression)?.declarations?.every(d => d.getSourceFile().isDeclarationFile)) {
      this.unsupported(node, sourceFile, 'there is no Intl here: toFixed() and toLocaleString() write numbers');
    }
    if (ts.isIdentifier(node)) {
      const name = node.text;
      
      // Handle undefined as a special literal (it's an identifier in TypeScript, not a keyword)
      if (name === 'undefined') {
        return expr.literal(null, this.emptyOptional(node) ?? types.void());
      }
      
      // Handle 'this' keyword - keep it as-is, it's valid in C++ class methods
      // Don't add underscore suffix like other reserved words
      if (name === 'this') {
        const type = this.inferType(node);
        return expr.variable('this', 0, type);
      }
      
      const maker = this.symbolOf(node)?.valueDeclaration;
      if (this.isMaker(maker)) {
        if (!this.isGivenToMaker(node)) {
          this.unsupported(node, sourceFile, 'a generic class that a function is given can only be made instances of, or given to another function');
        }
        return expr.variable(name, 0, makerType(name));
      }

      // A class where a value is wanted (A.of() and x instanceof A only name it)
      const isNamed = ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node ||
        ts.isBinaryExpression(node.parent) && node.parent.right === node && node.parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword;
      const cls = isNamed ? undefined : this.classOf(node);
      if (cls) return this.classValue(node, cls, sourceFile);
      if (!isNamed && !ts.isNewExpression(node.parent) && !ts.isCallExpression(node.parent) &&
          this.symbolOf(node)?.declarations?.every(d => d.getSourceFile().isDeclarationFile)) {
        const held = this.typeChecker.getTypeAtLocation(node);
        if (held.getConstructSignatures().length > 0 && held.getCallSignatures().length === 0) {
          this.unsupported(node, sourceFile, `${name} cannot be used as a value: only the classes of the program can`);
        }
      }

      const generic = this.genericValue(node, sourceFile);
      if (generic) return generic;

      if (GLOBAL_FUNCTIONS.has(name) && this.symbolOf(node)?.declarations?.every(d => d.getSourceFile().isDeclarationFile)) {
        return expr.variable(`gs::${name}`, 0, this.inferType(node));
      }

      // Look up type from declared variables first (handles custom types like integer)
      // Fall back to TypeScript type checker if not found
      // That table is keyed by name alone, so ownership comes from the symbol
      const declared = this.declaredVariables.get(name);
      const type = declared ? this.declaredOwnership.apply(declared, node) : this.inferType(node);
      return { ...expr.variable(name, 0, this.asDeclared(node, type)), ...(this.isOfModule(node) && { ofModule: true }) } as IRExpr;
    }

    // f<number>, where a value is wanted
    if (ts.isExpressionWithTypeArguments(node)) {
      const name = ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression;
      const generic = ts.isIdentifier(name) && this.genericValue(name, sourceFile, node);
      if (generic) return generic;
      this.unsupported(node, sourceFile, 'only a generic function can be given its types without being called');
    }

    // Call expression
    if (ts.isCallExpression(node)) {
      return this.lowerCallExpr(node, sourceFile);
    }

    // Property access (including optional chaining)
    const processValue = this.processMember(node);
    if (processValue) return processValue;
    if (ts.isPropertyAccessExpression(node)) {
      // (after `'a' in o` TypeScript lets o.a be read, but what an object holds under a name is not kept)
      if (this.isHeldAsObject(node.expression) && this.isUnknownObject(node.expression) &&
          !['toString', 'valueOf', 'constructor'].includes(node.name.text)) {
        if (this.typeChecker.getTypeAtLocation(node).flags & ts.TypeFlags.Unknown || this.typeChecker.getTypeOfSymbol(this.typeChecker.getSymbolAtLocation(node.name)!).flags & ts.TypeFlags.Unknown) {
          const read = expr.fieldAccess({ ...this.lowerValue(node.expression, sourceFile), type: { kind: 'object' } } as IRExpr,
            'property', types.function([types.string()], { kind: 'object' }), false);
          return expr.call(read, [expr.literal(node.name.text, types.string())], { kind: 'object' });
        }
        this.unsupported(node, sourceFile, 'an object cannot be read by property name yet: test it with instanceof, or assert its type with as');
      }
      // m.groups.year, m.groups!.year and m.groups?.year: a group by the name the pattern gave it
      const named = this.matchGroup(node, node.name.text, sourceFile);
      if (named) return named;
      // A.name: what the program calls the class (unless it has a static property of the name)
      const className = node.name.text === 'name' ? this.classNamed(node, sourceFile) : undefined;
      if (className) return expr.literal(shownName(className), types.string());
      // x.constructor.name: the name of the class x was made from
      if (node.name.text === 'name' && ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'constructor' &&
          this.typeChecker.getTypeAtLocation(node.expression.expression).symbol?.declarations?.some(d =>
            ts.isClassDeclaration(d) && !d.getSourceFile().isDeclarationFile)) {
        const object = this.lowerExpr(node.expression.expression, sourceFile);
        const callee = expr.fieldAccess(object, 'gs_class_name', types.function([], types.string()), false);
        return expr.call(callee, [], types.string());
      }
      // A.f, where A is a namespace: f is declared by the module
      const inNamespace = this.namespaceMember(node);
      if (inNamespace) return this.lowerValue(inNamespace, sourceFile, expectedType);
      // xs.map(Box.of): a generic static method where a value is wanted
      const generic = ts.isIdentifier(node.name) && this.genericNamed(node.name) ? this.genericValue(node.name, sourceFile) : undefined;
      if (generic) return generic;
      // Color.Red: an enum member is its value
      const member = this.typeChecker.getSymbolAtLocation(node.name)?.declarations?.find(ts.isEnumMember);
      if (member) {
        const value = this.typeChecker.getConstantValue(member);
        if (value === undefined) this.unsupported(node, sourceFile, 'an enum member needs a constant value');
        return expr.literal(value, typeof value === 'string' ? types.string() : types.number());
      }
      // C.name and C.count, where C is a variable that holds a class
      const ofClass = this.ofClassValue(node, sourceFile);
      if (ofClass?.kind === 'callExpr') return ofClass;
      // A.count: a static property is a variable of the module
      const declared = this.typeChecker.getSymbolAtLocation(node.name)?.declarations?.find(
        (d): d is ts.PropertyDeclaration => ts.isPropertyDeclaration(d) &&
          !!d.modifiers?.some(m => m.kind === ts.SyntaxKind.StaticKeyword) && ts.isClassDeclaration(d.parent));
      if (declared && declared.parent.name) {
        return expr.variable(staticName(declared.parent.name.text, node.name.text), 0, this.inferType(node));
      }
      // (of m?.groups, where m may be null)
      const owner = this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(node.expression)).symbol?.name;
      if (owner === 'TemplateStringsArray' && node.name.text === 'raw') {
        const strings = this.lowerExpr(node.expression, sourceFile);
        const type = types.array(types.string());
        return expr.call(expr.fieldAccess(strings, 'rawStrings', types.function([], type), false), [], type);
      }
      if ((owner === 'RegExpExecArray' || owner === 'RegExpMatchArray') && ['index', 'input'].includes(node.name.text)) {
        const read = node.name.text === 'index' ? 'matchIndex' : 'matchInput';
        const type = node.name.text === 'index' ? types.number() : types.string();
        const object = this.lowerExpr(node.expression, sourceFile);
        return expr.call(expr.fieldAccess(object, read, types.function([], type), false), [], type);
      }
      if ((owner === 'RegExpExecArray' || owner === 'RegExpMatchArray') && node.name.text === 'groups') {
        // m.groups as a whole: a map of the named groups
        const mapType = recordOf(types.string(), types.string());
        const match = this.lowerExpr(node.expression, sourceFile);
        const skipped = !!node.questionDotToken && isOptionalType(match.type);
        const type = skipped ? optionalOf(mapType) : mapType;
        return expr.call(expr.fieldAccess(match, 'matchGroups', types.function([], type), skipped), [], type);
      }
      const object = this.lowerExpr(node.expression, sourceFile);
      const property = node.name.text;
      // A property every member of a union has: read from whichever one it holds
      if (this.isVariantUnion(object.type)) {
        const skipped = this.isSkippedUnion(node, object);
        const type = skipped ? optionalOf(this.inferType(node)) : this.inferType(node);
        const owner = this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(node.expression));
        if (owner.isUnion() && owner.types.every(t => !!recordValue(t))) {
          const key = expr.literal(property, types.string());
          if (isWritten(node)) return expr.index(object, key, type);
          const read = this.lookup('gs_readIn', object, key, type) as Extract<IRExpr, { kind: 'callExpr' }>;
          return { ...read, callee: { ...read.callee, ...(skipped && { optional: true }) } as IRExpr };
        }
        const callee = { ...expr.variable('gs_field', 0, types.function([object.type], type)), ...(skipped && { optional: true }) } as IRExpr;
        return expr.call(callee, [object, expr.literal(property, types.string())], type);
      }
      const optional = this.isSkipped(node, object);  // true for optional chaining (obj?.field)
      if (this.accessorOf(node)) {
        const type = this.inferType(node);
        const getter = expr.fieldAccess(object, accessorName(true, property), types.function([], type), optional);
        return expr.call(getter, [], type);
      }
      let type = this.asDeclared(node.name, this.inferType(node));
      // (what TypeScript calls any is what the shape it is read from holds, such as a settled reason)
      if (type.kind === 'primitive' && type.type === PrimitiveType.Void && object.type.kind === 'struct') {
        type = object.type.fields.find(f => f.name === property)?.type ?? type;
      }
      // (of a reason that is any, held as an Error, these are still text)
      if (type.kind === 'primitive' && type.type === PrimitiveType.Void && ['message', 'name'].includes(property) &&
          presentType(object.type).kind === 'class' && (presentType(object.type) as { name?: string }).name === 'Error') {
        type = types.string();
      }
      // A number, string or boolean read through ?. is empty when the object is
      // (under a ?? it is asked, though TypeScript takes the object to be there: a use<T> may be
      // gone, and a call may have cleared the variable since it was tested)
      if (optional && this.strictNulls &&
          (this.mayBeAbsent(this.typeChecker.getTypeAtLocation(node)) || !!node.questionDotToken && isBeforeCoalesce(node))) {
        type = optionalOf(this.isVariantUnion(type) ? type : presentType(type));
      }
      const access = expr.fieldAccess(object, property, type, optional);
      return this.isField(node) ? { ...access, field: true } as IRExpr : access;
    }

    // Array literal
    if (ts.isArrayLiteralExpression(node)) {
      if (node.elements.some(ts.isSpreadElement)) {
        return this.lowerSpreadArray(node, sourceFile, expectedType);
      }
      // (an element is lowered for the type its array is declared to hold)
      const declaredArray = expectedType && isOptionalType(expectedType) ? presentType(expectedType) : expectedType;
      const elementWanted = declaredArray?.kind === 'array' && ['struct', 'tuple', 'array'].includes(declaredArray.element.kind) ? declaredArray.element : undefined;
      const elements = node.elements.map(el => this.lowerExpr(el, sourceFile, elementWanted));
      
      // Determine element type:
      // 1. Use expectedType if provided (from variable declaration, parameter, etc.)
      // 2. Fall back to contextual type (from return type, assignment, etc.)
      // 3. Fall back to type inference
      let fullType: IRType;
      const wanted = expectedType && isOptionalType(expectedType) ? presentType(expectedType) : expectedType;
      if (wanted && (wanted.kind === 'array' || wanted.kind === 'tuple')) {
        fullType = wanted;
      } else {
        const contextualType = this.typeChecker.getContextualType(node);
        fullType = contextualType ? this.convertTsTypeToIRType(contextualType) : this.inferType(node);
        // a context such as `any` says nothing about the elements: use the literal's own type
        if (!isOptionalType(fullType) && fullType.kind !== 'array' && fullType.kind !== 'tuple') {
          // (of a `string | string[]` it is the array, where the literal's own type isn't one of them: that of [])
          const arrays = fullType.kind === 'union' ? fullType.types.filter(t => t.kind === 'array') : [];
          const own = this.inferType(node);
          fullType = arrays.length > 0 && !arrays.some(t => typeKey(t) === typeKey(own)) &&
            (arrays.length === 1 || elements.length === 0) ? arrays[0] : own;
        }
      }
      
      if (isOptionalType(fullType)) fullType = presentType(fullType);
      if (fullType.kind === 'tuple' && fullType.rest) {
        // [1, 'a', 'b'] for [number, ...string[]]: what follows the fixed elements is an array
        const fixed = fullType.elements.length - 1;
        const restType = fullType.elements[fixed];
        const gathered = expr.array(elements.slice(fixed), restType);
        return expr.array([...elements.slice(0, fixed), gathered], fullType);
      }
      if (fullType.kind === 'tuple') {
        // the elements left out are empty
        const left = fullType.elements.slice(elements.length).map(t => expr.literal(null, t));
        return expr.array([...elements, ...left], fullType);
      }
      const elementType = fullType.kind === 'array' ? fullType.element : types.void();
      const arrayType = types.array(elementType);
      return expr.array(elements, arrayType);
    }

    // Element access (array[index])
    if (ts.isElementAccessExpression(node)) {
      const enumName = this.lowerEnumAccess(node, sourceFile);
      if (enumName) return enumName;
      const keyed = this.lowerKeyedRead(node, sourceFile);
      if (keyed) return keyed;
      if (ts.isStringLiteralLike(node.argumentExpression)) {
        const named = this.matchGroup(node, node.argumentExpression.text, sourceFile);
        if (named) return named;
      }
      let object = this.lowerExpr(node.expression, sourceFile);
      const index = this.lowerIndex(node, object, sourceFile);
      const type = this.inferType(node);
      if (this.isVariantUnion(object.type)) {
        // (what is written stays an element, which is read and written where it is)
        if (isWritten(node)) return expr.index(object, index, type);
        const skips = object.type.types.some(isAbsentType) && ts.isOptionalChain(node);
        return this.lookup(skips ? 'gs_findIn' : 'gs_readIn', object, index, type);
      }
      // a?.[i] where TypeScript knows a is there, after a test, is a[i]
      const known = !!node.questionDotToken && !ts.isElementAccessExpression(node.expression) &&
        !this.mayBeAbsent(this.typeChecker.getTypeAtLocation(node.expression)) &&
        ['array', 'map'].includes(presentType(object.type).kind);
      if (known && isOptionalType(object.type)) object = this.unwrap(object);
      // a?.[i] of what may be absent is a?.at(i), which gives nothing past the end as well
      // (as is what follows a ?. in the same chain, where there may be nothing to read)
      const skipped = !known && (!!node.questionDotToken ||
        ts.isOptionalChain(node) && object.type.kind === 'union' && object.type.types.some(isAbsentType));
      if (skipped && object.type.kind === 'union') {
        const held = presentType(object.type);
        if (held.kind !== 'array' && held.kind !== 'map' && !(held.kind === 'primitive' && held.type === PrimitiveType.String)) {
          this.unsupported(node, sourceFile, '?.[] reads an array, a record or a string');
        }
        // (a record's is m?.get(k))
        // (of objects held by reference, what is not there is null, which try_at would wrap)
        const pointers = held.kind === 'array' && held.element.kind === 'class' && !isValueType(held.element);
        const read = held.kind === 'map' ? 'get' : pointers ? 'get_or_default' : 'try_at';
        const at = expr.fieldAccess(object, read, types.function([index.type], type), true);
        return expr.call(at, [index], type);
      }
      // s[i] of a string is s.charAt(i): a string of its own, empty past the end
      if (this.isCharacterRead(node)) {
        const charAt = expr.fieldAccess(object, 'charAt', types.function([index.type], types.string()), false);
        return expr.call(charAt, [index], types.string());
      }
      // An element that may be nothing, where TypeScript knows that it is there: if (xs[i] !== undefined) f(xs[i])
      const held = object.type.kind === 'array' ? object.type.element : undefined;
      if (this.strictNulls && held && isOptionalType(held) && !isOptionalType(type) && !isWritten(node) && !isAssignedOrTested(node)) {
        const here = this.typeChecker.getTypeAtLocation(node);
        const element = expr.index(object, index, held);
        return isUnknown(here) || this.mayBeAbsent(here) || here.flags & ts.TypeFlags.Never ? element : this.unwrap(element);
      }
      return expr.index(object, index, type);
    }

    // Arrow function (lambda), and a function expression, which is one without a this of its own to use
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      return this.lowerArrowFunction(node, sourceFile);
    }

    // Conditional expression (ternary: a ? b : c)
    if (ts.isConditionalExpression(node)) {
      const condition = this.lowerExpr(node.condition, sourceFile);
      const whenTrue = this.lowerExpr(node.whenTrue, sourceFile, expectedType);
      const whenFalse = this.lowerExpr(node.whenFalse, sourceFile, expectedType);
      let type = this.inferType(node);
      // c ? s.value : s.reason.message, which TypeScript calls any: one or the other of the two
      const [first, second] = [presentType(whenTrue.type), presentType(whenFalse.type)];
      if (this.typeChecker.getTypeAtLocation(node).flags & ts.TypeFlags.Any &&
          first.kind === 'primitive' && second.kind === 'primitive' && first.type !== second.type) {
        type = types.union([first, second]);
      }
      // c ? { kind: 'a' } : { kind: 'b', n: 1 }: each is made as the one of the wanted types that it is
      // (or as that and nothing: c ? { n: 1 } : undefined)
      // (one class or nothing is a pointer, unless what is wanted is one of several)
      const mayBeNothing = [whenTrue, whenFalse].some(side => isAbsentType(side.type) || side.kind === 'literal' && side.value === null);
      const place = type.kind === 'union' || mayBeNothing || typeKey(whenTrue.type) !== typeKey(whenFalse.type) ? this.typeChecker.getContextualType(node) : undefined;
      const wanted = place?.isUnion() ? this.convertTsTypeToIRType(place) : undefined;
      const given = [whenTrue, whenFalse].flatMap(side => side.type.kind === 'union' ? side.type.types : [side.type]);
      if (wanted?.kind === 'union' && given.every(t =>
        isAbsentType(t) ? wanted.types.some(isAbsentType) : !!this.alternativeOf(wanted, t))) type = wanted;
      // (where both are made as the object that is wanted, so is what is chosen)
      const made = given.filter(t => !isAbsentType(t));
      if (type.kind === 'union' && made.length > 0 && made.every(t => t.kind === 'struct' && JSON.stringify(t) === JSON.stringify(made[0]))) {
        type = made.length === given.length ? made[0] : optionalOf(made[0]);
      }
      type = type.kind === 'union' && this.stepWanted(node) || type;
      // (functions made to take a rest parameter are of the type that is wanted)
      const context = this.typeChecker.getContextualType(node);
      const wantedFunction = context && this.typeChecker.getNonNullableType(context);
      if (type.kind === 'function' && type.makes) {
        type = wantedFunction && this.makesType(wantedFunction) || type;
        // (C++ wants both sides of a condition to be of one type)
        const asWanted = (side: IRExpr): IRExpr => side.type.kind !== 'function' || typeKey(side.type) === typeKey(type) ? side
          : expr.call({ ...expr.variable('gs_asClass', 0, types.function([side.type], type)), typeArgs: [type] } as IRExpr, [side], type);
        return expr.conditional(condition, asWanted(whenTrue), asWanted(whenFalse), type);
      } else if (type.kind === 'function' && this.restIndex(wantedFunction?.getCallSignatures()[0]) !== undefined) {
        type = this.convertTsTypeToIRType(wantedFunction!);
      }
      return expr.conditional(condition, whenTrue, whenFalse, type);
    }

    // Parenthesized expression
    if (ts.isParenthesizedExpression(node)) {
      return this.lowerExpr(node.expression, sourceFile);
    }

    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
        ts.isSatisfiesExpression(node)) {
      return this.lowerAssertion(node, sourceFile, expectedType);
    }

    // `x!` says there is a value: an optional gives it up
    if (ts.isNonNullExpression(node)) {
      const value = this.lowerExpr(node.expression, sourceFile, expectedType);
      return this.strictNulls && isOptionalType(value.type) ? this.unwrap(value) : value;
    }

    // New expression
    if (ts.isNewExpression(node)) {
      // new C(), where C is a variable that holds a class
      if (node.expression.kind !== ts.SyntaxKind.ThisKeyword && !this.classOf(node.expression)) {
        const holder = this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(node.expression));
        const makes = this.makesType(holder);
        if (makes) {
          const type = this.inferType(node);
          if (ts.isIdentifier(node.expression) && this.isMaker(this.symbolOf(node.expression)?.valueDeclaration)) {
            const given = this.typeArgumentsOf(this.typeChecker.getResolvedSignature(node)) ?? [];
            const callee = { ...expr.variable(node.expression.text, 0, makes), tagged: true,
              typeArgs: given.map(t => this.typeGiven(t)) } as IRExpr;
            const args = this.lowerCallArguments(node, sourceFile);
            return expr.call(callee, [...args, ...makes.params.slice(args.length).map(() => expr.variable('{}', 0, types.void()))], type);
          }
          const callee = this.lowerExpr(node.expression, sourceFile);
          const args = this.lowerCallArguments(node, sourceFile);
          // (a variable of typeof A | typeof B that TypeScript knows to hold a B still makes an A or a B)
          const symbol = ts.isIdentifier(node.expression) ? this.symbolOf(node.expression) : undefined;
          const said = symbol && this.makesType(this.typeChecker.getNonNullableType(this.typeChecker.getTypeOfSymbol(symbol)))?.returnType;
          return said?.kind === 'union' && type.kind !== 'union'
            ? this.variantCall('gs_as', expr.call(callee, args, said), type, type) : expr.call(callee, args, type);
        }
      }
      const className = node.expression.kind === ts.SyntaxKind.ThisKeyword ? this.classOfThis(node.expression, sourceFile)
        : (this.namespaceMember(node.expression) ?? node.expression).getText(sourceFile);
      if (this.isArraySized(node)) {
        return this.newArray(node.arguments![0], this.inferType(node), sourceFile, node);
      }
      if (className === 'Promise') {
        const type = this.inferType(node);
        if (type.kind !== 'promise' || node.arguments?.length !== 1) this.unsupported(node, sourceFile, 'new Promise takes one executor');
        // (nothing said of what it gives, which TypeScript calls unknown, is nothing)
        return this.runtimeCall('gs::makePromise', type.resultType, [this.lowerExpr(node.arguments[0], sourceFile)], type);
      }
      if (className === 'RegExp') {
        return expr.new('RegExp', Array.from(node.arguments ?? []).map(a => this.lowerExpr(a, sourceFile)), { kind: 'regexp' });
      }
      // For Map/Array/etc., use expectedType from variable declaration if available
      // This handles `const x: Map<K,V> = new Map()` correctly
      let type: IRType;
      // (a class made where its interface is expected is its own type, not the interface's)
      const expectsOther = expectedType && (expectedType.kind === 'class' || expectedType.kind === 'interface') &&
        expectedType.name !== className;
      if (expectedType && !expectsOther) {
        type = expectedType;
      } else if (node.typeArguments && node.typeArguments.length > 0) {
        // Handle explicit type arguments: new Map<K, V>()
        if (className === 'Map' && node.typeArguments.length === 2) {
          const keyType = this.lowerTypeNode(node.typeArguments[0], sourceFile);
          const valueType = this.lowerTypeNode(node.typeArguments[1], sourceFile);
          type = types.map(keyType, valueType);
        } else if (className === 'Set' && node.typeArguments.length === 1) {
          type = types.set(this.lowerTypeNode(node.typeArguments[0], sourceFile));
        } else if (className === 'Array' && node.typeArguments.length === 1) {
          const elementType = this.lowerElementType(node.typeArguments[0], sourceFile);
          type = types.array(elementType);
        } else {
          // For other types, try to infer
          const contextualType = this.typeChecker.getContextualType(node);
          type = contextualType ? this.convertTsTypeToIRType(contextualType) : this.inferType(node);
        }
      } else {
        const contextualType = this.typeChecker.getContextualType(node);
        // (where anything will do, as in console.log, it is what it is)
        type = contextualType && !(contextualType.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive))
          ? this.convertTsTypeToIRType(contextualType) : this.inferType(node);
      }
      
      if ((type.kind === 'class' || type.kind === 'interface') && type.name !== className) {
        type = this.inferType(node);
      }
      const builtIn: Record<string, string> = { Set: 'set', Map: 'map', Array: 'array' };
      // (made where it may be of other types, or null, it is what it is)
      if (type.kind === 'union') {
        const made = type.types.filter(t => t.kind === 'class' ? t.name === className : t.kind === builtIn[className]);
        if (made.length > 0) type = made.length === 1 ? made[0] : this.inferType(node);
      }
      // (a Set given where something iterable is wanted is still a Set)
      if (builtIn[className] && type.kind !== builtIn[className]) type = this.inferType(node);

      // new Set([]) needs to know what the empty literal holds
      const expected = type.kind === 'set' ? types.array(type.element)
        : type.kind === 'map' ? types.array({ kind: 'tuple', elements: [type.key, type.value] } as IRType)
        : undefined;
      const nodeArgs = Array.from(node.arguments ?? []);
      const args = this.hasRestParameter(node)
        ? this.lowerCallArguments(node, sourceFile)
        : nodeArgs.map(arg =>
            this.lowerExpr(arg, sourceFile, ts.isArrayLiteralExpression(arg) ? expected : undefined)
          );
      // new Set('abc') holds the characters
      if (className === 'Set' && args[0]?.type.kind === 'primitive' && args[0].type.type === PrimitiveType.String) {
        const characters = types.array(types.string());
        const callee = { ...expr.variable('gs_toArray', 0, types.function([args[0].type], characters)), typeArgs: [types.string()] };
        args[0] = expr.call(callee as IRExpr, [args[0]], characters);
      }
      
      // new Date(d) is another date, of the same time
      if (className === 'Date' && args.length === 1 && args[0].type.kind !== 'primitive') {
        return expr.call(expr.variable('gs::newDate', 0, types.function([args[0].type], type)), args, type);
      }

      return expr.new(className, args, type);
    }

    // Object literal
    if (ts.isObjectLiteralExpression(node)) {
      const properties: Array<{ key: string; value: IRExpr; computed?: IRExpr }> = [];
      const put = (key: string, value: IRExpr, computed?: IRExpr) => {
        // A later property of the same name replaces the earlier one
        const at = computed ? -1 : properties.findIndex(p => p.key === key && !p.computed);
        if (at >= 0) properties[at] = { key, value };
        else properties.push({ key, value, computed });
      };
      // what a spread has to name first, when it is not a variable or a field
      const named: IRStatement[] = [];
      const nameFirst = (value: IRExpr): IRExpr => {
        const temporary = this.freshName();
        this.declaredVariables.set(temporary, value.type);
        named.push(stmts.variableDeclaration(temporary, value.type, this.convertExprToExpression(value), false));
        return expr.variable(temporary, 0, value.type);
      };
      // (and with it what is written before the spread, which has to be worked out before)
      const nameEach = (): void => {
        for (const property of properties) if (!property.computed && !isSettled(property.value)) property.value = nameFirst(property.value);
      };
      const reference = this.referenceWanted(node, expectedType);
      // the entries of spread records, each before the properties written after it
      const records: Array<{ record: IRExpr; before: number }> = [];
      for (const prop of node.properties) {
        if (ts.isSpreadAssignment(prop)) {
          // { ...o, x: 1 } copies o's fields, which have to be read from something named
          let from: IRExpr;
          if (isRepeatable(prop.expression)) {
            from = this.lowerExpr(prop.expression, sourceFile);
          } else {
            const value = this.lowerSpread(prop.expression, sourceFile);
            nameEach();
            from = nameFirst(value);
          }
          const spreadType = this.spreadType(prop.expression);
          if (presentType(from.type).kind === 'map' && recordValue(spreadType)) {
            records.push({ record: from, before: properties.length });
            continue;
          }
          for (const { name, value } of this.spreadFields(node, prop.expression, spreadType, from)) {
            const before = properties.find(p => p.key === name && !p.computed);
            if (before && !isSettled(before.value)) nameEach();
            put(name, value(properties.find(p => p.key === name && !p.computed)?.value));
          }
          continue;
        }
        // f() { ... } is f: () => { ... }
        if (ts.isMethodDeclaration(prop)) {
          if (usesThis(prop)) this.unsupported(prop, sourceFile, 'a method of an object literal can use this only where the object has no declared type ' +
            'and needs no local of the function around it: write a class');
          put(prop.name.getText(sourceFile), this.lowerArrowFunction(prop, sourceFile));
          continue;
        }
        if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop)) {
          this.unsupported(prop, sourceFile, 'write each property as "name: value"');
        }
        // { [k]: v } is the entry under what k holds
        if (ts.isComputedPropertyName(prop.name) && ts.isPropertyAssignment(prop)) {
          const computed = this.lowerExpr(prop.name.expression, sourceFile);
          put('', this.lowerExpr(prop.initializer, sourceFile), computed);
          continue;
        }
        // ('a-b': 1 is the property a-b)
        const key = ts.isStringLiteral(prop.name) || ts.isNumericLiteral(prop.name) ? prop.name.text : prop.name.getText(sourceFile);
        const initializer = ts.isPropertyAssignment(prop) ? prop.initializer : prop.name;
        // ([] says nothing of what it holds: the field it goes to does)
        const empty = ts.isArrayLiteralExpression(initializer) && initializer.elements.length === 0;
        const declared = empty && reference?.shape.getProperty(key);
        const field = declared ? this.convertTsTypeToIRType(this.typeChecker.getTypeOfSymbol(declared))
          : empty && expectedType?.kind === 'struct' ? expectedType.fields.find(f => f.name === key)?.type
          : empty ? this.joinedValue(initializer) : undefined;
        const value = this.lowerExpr(initializer, sourceFile, field && presentType(field));
        put(key, value);
      }
      if (reference) {
        // an instance of the class, given its fields one by one
        const name = this.freshName();
        this.declaredVariables.set(name, reference.type);
        const made = expr.new((reference.type as { name: string }).name, [], reference.type);
        const object = exprs.identifier(name, reference.type);
        const body: IRStatement[] = [...named, stmts.variableDeclaration(name, reference.type, this.convertExprToExpression(made), false)];
        for (const { key, value, computed } of properties) {
          if (computed) this.unsupported(node, sourceFile, 'write each property by its name');
          const declared = reference.shape.getProperty(key);
          const type = declared ? this.convertTsTypeToIRType(this.typeChecker.getTypeOfSymbol(declared)) : value.type;
          // (a function it holds is a field, not a method)
          const target = { ...exprs.memberAccess(object, key, type), field: true } as IRExpression;
          body.push(stmts.expressionStatement(exprs.binary(BinaryOp.Assign, target, this.convertExprToExpression(value), type)));
        }
        body.push(stmts.return(object));
        return this.immediately(body, reference.type);
      }
      const expected = expectedType && isOptionalType(expectedType) ? presentType(expectedType) : expectedType;
      const own = records.length > 0 ? this.inferType(node) : undefined;
      const wantedObject = expected?.kind === 'map' ? expected
        : own?.kind === 'map' ? own
        : expected?.kind === 'struct' ? expected : this.recordWanted(node) ?? expected;
      if (records.length > 0 && wantedObject?.kind !== 'map' && !saysWhatItIs(this.typeChecker, node)) {
        this.unsupported(node, sourceFile, 'a record spread here keeps its entries, so what is added has to be of their type');
      }
      // An object where a map is wanted ({ [key: string]: T }): the map with those entries
      if (wantedObject?.kind === 'map') {
        const mapType = wantedObject;
        const name = this.freshName();
        this.declaredVariables.set(name, mapType);
        const made = expr.new('Map', [], mapType);
        const body: IRStatement[] = [...named, stmts.variableDeclaration(name, mapType, this.convertExprToExpression(made), false)];
        const target = expr.variable(name, 0, mapType);
        const method = (name: string, args: IRExpr[]) => stmts.expressionStatement(this.convertExprToExpression(
          expr.call(expr.fieldAccess(target, name, types.function(args.map(a => a.type), types.void()), false), args, types.void())));
        for (let i = 0; i <= properties.length; i++) {
          for (const spread of records.filter(r => r.before === i)) body.push(method('spread', [spread.record]));
          if (i < properties.length) body.push(method('set',
            [properties[i].computed ?? this.recordKey(properties[i].key, mapType), properties[i].value]));
        }
        body.push(stmts.return(this.convertExprToExpression(target)));
        return this.immediately(body, mapType);
      }
      const type = wantedObject?.kind === 'struct' ? wantedObject : this.shapeWanted(node) ?? this.inferType(node);
      if (properties.some(p => p.computed)) {
        this.unsupported(node, sourceFile, 'a [computed] key makes an entry of a record: declare one (Record<string, T>)');
      }
      const object = expr.object(properties, type);
      return named.length > 0
        ? this.immediately([...named, stmts.return(this.convertExprToExpression(object))], type)
        : object;
    }

    // Anything left would otherwise turn into some other value
    return this.unsupported(node, sourceFile);
  }

  /** What `...x` spreads: of `c && { a: 1 }` the object, or nothing */
  private lowerSpread(node: ts.Expression, sourceFile: ts.SourceFile): IRExpr {
    const chosen = spreadIf(node);
    if (!chosen) return this.lowerExpr(node, sourceFile);
    const value = this.lowerExpr(chosen.right, sourceFile);
    const type = optionalOf(value.type);
    return expr.conditional(this.lowerExpr(chosen.left, sourceFile), value, expr.literal(null, type), type);
  }

  private spreadType(node: ts.Expression): ts.Type {
    return this.typeChecker.getTypeAtLocation(spreadIf(node)?.right ?? node);
  }

  /**
   * The fields that a spread gives an object, each with its value by what the object had under that name:
   * a field that may be left out, or one of an object that may not be there, leaves that as it was
   */
  private spreadFields(node: ts.ObjectLiteralExpression, spread: ts.Expression, type: ts.Type, from: IRExpr): Array<{ name: string; value: (before?: IRExpr) => IRExpr }> {
    const nothing = expr.literal(null, types.void());
    const isThere = (value: IRExpr) => expr.binary(BinaryOp.Ne, value, nothing, types.boolean());
    const mayBeMissing = !!spreadIf(spread) || this.mayBeAbsent(type);
    const owner = this.typeChecker.getNonNullableType(type);
    if (owner.isUnion() && !this.joinedType(owner, new Set())) {
      const names = owner.types.map(t => t.getProperties().map(p => p.name).sort().join());
      if (new Set(names).size > 1) {
        this.unsupported(spread, node.getSourceFile(), 'what is spread is one of several types with different fields: find out which it is first');
      }
    }
    const joined = this.joinedType(owner, new Set());
    const held = !mayBeMissing ? from : isOptionalType(from.type) ? this.unwrap(from) : { ...from, type: presentType(from.type) } as IRExpr;
    const result = this.typeChecker.getTypeAtLocation(node);
    const properties = joined?.kind === 'struct'
      ? joined.fields.map(f => ({ name: f.name, type: f.type, optional: !!f.optional }))
      : this.typeChecker.getPropertiesOfType(owner)
        // (the methods and accessors of a class are not the object's own)
        .filter(p => !(p.flags & (ts.SymbolFlags.Method | ts.SymbolFlags.Accessor) && p.declarations?.some(d => ts.isClassLike(d.parent))))
        .filter(p => !(from.type.kind === 'class' && this.typeChecker.getTypeOfSymbol(p).getCallSignatures().length > 0))
        .map(p => ({ name: p.name, type: this.convertTsTypeToIRType(this.typeChecker.getTypeOfSymbolAtLocation(p, spread)), optional: !!(p.flags & ts.SymbolFlags.Optional) }));
    return properties.map(({ name, type, optional }) => ({
      name,
      value: before => {
        const read = expr.fieldAccess(held, name, type, false);
        if (!mayBeMissing && !(optional && before)) return read;
        if (!before) return expr.conditional(isThere(from), read, expr.literal(null, optionalOf(type)), optionalOf(type));
        const there = !optional ? isThere(from)
          : mayBeMissing ? expr.binary(BinaryOp.And, isThere(from), isThere(read), types.boolean()) : isThere(read);
        const declared = result.getProperty(name);
        const wanted = declared ? this.convertTsTypeToIRType(this.typeChecker.getTypeOfSymbol(declared)) : before.type;
        return expr.conditional(there, isOptionalType(type) && !isOptionalType(wanted) ? this.unwrap(read) : read, before, wanted);
      },
    }));
  }

  /** The classes made of object types that hold themselves */
  private referenceObjects = new Set<string>();

  /** The class an object literal is to be an instance of, if it goes where such an object type does */
  private referenceWanted(node: ts.ObjectLiteralExpression, expected?: IRType): { type: IRType; shape: ts.Type } | undefined {
    const contextual = !isSpread(node) && this.typeChecker.getContextualType(node) || this.typeChecker.getTypeAtLocation(node);
    const wanted = this.typeChecker.getNonNullableType(contextual);
    const written = new Map(node.properties.map(p => [p.name?.getText(), p]));
    const spread = node.properties.some(ts.isSpreadAssignment);
    const candidates = (wanted.isUnion() ? wanted.types : [wanted]).filter(t =>
      t.symbol && this.referenceObjects.has(t.symbol.name) && t.symbol.declarations?.some(ts.isClassDeclaration));
    // of a union, the one whose fields these are, and whose literal fields (the kind) agree
    const shape = candidates.length < 2 ? candidates[0] : candidates.find(candidate => {
      const properties = candidate.getProperties();
      return [...written].every(([name, property]) => !property || !name || properties.some(p => p.name === name)) &&
        properties.every(p => {
          const given = written.get(p.name);
          if (!given) return spread || !!(p.flags & ts.SymbolFlags.Optional);
          const type = this.typeChecker.getTypeOfSymbol(p);
          if (!type.isStringLiteral() || !ts.isPropertyAssignment(given) || !ts.isStringLiteralLike(given.initializer)) return true;
          return given.initializer.text === type.value;
        });
    });
    if (shape) return { type: this.convertTsTypeToIRType(shape), shape };
    // (where nothing says so here, but the place it goes to does)
    const named = expected && presentType(expected);
    return named?.kind === 'class' && this.referenceObjects.has(named.name)
      ? { type: named, shape: this.typeChecker.getTypeAtLocation(node) } : undefined;
  }

  /** Where each file starts, when the program's files were joined into one */
  private segments: Segment[] = [];

  private unsupported(
    node: ts.Node,
    sourceFile: ts.SourceFile,
    hint = 'this is not supported yet'
  ): never {
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    const text = node.getText(sourceFile).split('\n')[0].slice(0, 60);
    const segment = [...this.segments].reverse().find(s => s.line <= line);
    throw new Error(
      `${segment?.fileName ?? sourceFile.fileName}:${line + 1 - (segment?.line ?? 0)}:${character + 1}: cannot compile \`${text}\`: ${hint}`
    );
  }

  /**
   * `a[i]++` and `a[f()] += x`: the index is evaluated once, into a name of its own, and the
   * element is then read and written through it
   */
  private elementUpdate(node: ts.Expression, sourceFile: ts.SourceFile, forValue: boolean) {
    let target: ts.Expression;
    let op: BinaryOp | null = null;
    let value: IRExpr | undefined;
    let postfix = false;
    if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
        (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) {
      target = node.operand;
      op = node.operator === ts.SyntaxKind.PlusPlusToken ? BinaryOp.Add : BinaryOp.Sub;
      value = expr.literal(1, types.number());
      postfix = ts.isPostfixUnaryExpression(node);
    } else if (ts.isBinaryExpression(node)) {
      op = this.getCompoundAssignmentOp(node.operatorToken.kind);
      if (!op) return undefined;
      target = node.left;
    } else {
      return undefined;
    }
    while (ts.isParenthesizedExpression(target)) target = target.expression;
    if (!ts.isElementAccessExpression(target) || !isRepeatable(target.expression)) return undefined;
    // (a compound assignment of an element that can be read twice is the usual way, unless its value is wanted)
    if (isRepeatable(target) && !value && !forValue) return undefined;
    const object = this.lowerExpr(target.expression, sourceFile);
    const indexValue = this.lowerIndex(target, object, sourceFile);
    const name = this.freshName();
    this.declaredVariables.set(name, indexValue.type);
    const index = expr.variable(name, 0, indexValue.type);
    const elementType = presentType(this.inferType(target));
    const element = expr.index(object, index, elementType);
    const read = this.readWritten(element);
    const right = value ?? this.lowerExpr((node as ts.BinaryExpression).right, sourceFile);
    const updated = expr.binary(op!, read, right, elementType);
    return {
      pre: stmts.variableDeclaration(name, indexValue.type, this.convertExprToExpression(indexValue), false),
      element: read,
      elementType,
      postfix,
      assign: stmts.expressionStatement(this.convertExprToExpression(expr.binary(BinaryOp.Assign, element, updated, elementType))),
    };
  }

  /** What is read from the target of `+=`: there is a number, or a string, where the array may hold nothing as well */
  private readWritten(target: IRExpr): IRExpr {
    const held = target.kind === 'index' && target.object.type.kind === 'array' ? target.object.type.element : undefined;
    return this.strictNulls && held && isOptionalType(held) ? this.unwrap({ ...target, type: held } as IRExpr) : target;
  }

  /** As statements */
  private lowerElementUpdate(node: ts.Expression, sourceFile: ts.SourceFile): IRStatement[] | undefined {
    const update = this.elementUpdate(node, sourceFile, false);
    return update && [update.pre, update.assign];
  }

  /** As a value: the statements run in a function called on the spot */
  private lowerElementUpdateValue(node: ts.Expression, sourceFile: ts.SourceFile): IRExpr | undefined {
    const update = this.elementUpdate(node, sourceFile, true);
    if (!update) return undefined;
    const body: IRStatement[] = [update.pre];
    if (update.postfix) {
      const old = this.freshName();
      body.push(stmts.variableDeclaration(old, update.elementType, this.convertExprToExpression(update.element), false));
      body.push(update.assign);
      body.push(stmts.return(exprs.identifier(old, update.elementType)));
    } else {
      body.push(update.assign);
      body.push(stmts.return(this.convertExprToExpression(update.element)));
    }
    return this.immediately(body, update.elementType);
  }

  /** The members of an enum the program declares, if that is what an expression names */
  private enumMembers(node: ts.Expression): Array<{ name: string; value: string | number }> | undefined {
    if (!ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node)) return undefined;
    let symbol = this.typeChecker.getSymbolAtLocation(ts.isIdentifier(node) ? node : node.name);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = this.typeChecker.getAliasedSymbol(symbol);
    if (!symbol || !(symbol.flags & ts.SymbolFlags.Enum)) return undefined;
    return (symbol.declarations ?? []).filter(ts.isEnumDeclaration).flatMap(d => d.members.map(member => ({
      name: ts.isStringLiteralLike(member.name) ? member.name.text : member.name.getText(),
      value: this.typeChecker.getConstantValue(member)!,
    })));
  }

  /** `E["A"]` is the member, and `E[1]` the name of the member whose value is 1 */
  private lowerEnumAccess(node: ts.ElementAccessExpression, sourceFile: ts.SourceFile): IRExpr | undefined {
    const members = this.enumMembers(node.expression);
    if (!members) return undefined;
    const argument = node.argumentExpression;
    const literal = (value: string | number) =>
      expr.literal(value, typeof value === 'string' ? types.string() : types.number());
    if (ts.isStringLiteralLike(argument)) {
      const member = members.find(m => m.name === argument.text);
      if (member) return literal(member.value);
    }
    // (of two members with one value, the later one's name is the one found)
    const numbered = members.filter(m => typeof m.value === 'number').reverse();
    const lowered = this.lowerExpr(argument, sourceFile);
    const chain = (index: IRExpr) => numbered.reduceRight<IRExpr>((otherwise, m) => expr.conditional(
      expr.binary(BinaryOp.Eq, index, literal(m.value), types.boolean()), literal(m.name), otherwise, types.string()
    ), literal(''));
    if (isRepeatable(argument)) return chain(lowered);
    const name = this.freshName();
    this.declaredVariables.set(name, lowered.type);
    return this.immediately([
      stmts.variableDeclaration(name, lowered.type, this.convertExprToExpression(lowered), false),
      stmts.return(this.convertExprToExpression(chain(expr.variable(name, 0, lowered.type)))),
    ], types.string());
  }

  /**
   * `o[k]` where k is one of the names of o's fields: the fields k can name, and the access that
   * reads each. Undefined for an array, a map and anything else read by position or by key
   */
  private keyedAccess(node: ts.ElementAccessExpression) {
    const key = this.typeChecker.getTypeAtLocation(node.argumentExpression);
    const owner = this.typeChecker.getTypeAtLocation(node.expression);
    if (ts.isStringLiteralLike(node.argumentExpression) || ts.isNumericLiteral(node.argumentExpression)) return undefined;
    if (this.typeChecker.isArrayType(owner) || this.typeChecker.isTupleType(owner) ||
        ['Map', 'Set'].includes(owner.symbol?.name ?? '') || owner.flags & ts.TypeFlags.StringLike) return undefined;
    // (a record is read by key, whatever the keys may be)
    if (this.typeChecker.getNonNullableType(owner).getStringIndexType()) return undefined;
    const constraint = key.flags & ts.TypeFlags.TypeParameter || key.flags & ts.TypeFlags.Index
      ? this.typeChecker.getBaseConstraintOfType(key) ?? key : key;
    // t[k] of a T and a K extends keyof T: which fields those are is not known until it is used
    if (owner.flags & ts.TypeFlags.TypeParameter && key.flags & (ts.TypeFlags.TypeParameter | ts.TypeFlags.Index)) {
      this.unsupported(node, node.getSourceFile(), 'reading by a name needs an object whose fields are known here');
    }
    const parts = constraint.isUnion() ? constraint.types : [constraint];
    if (!parts.every(p => p.isStringLiteral())) return undefined;
    const names = parts.map(p => (p as ts.StringLiteralType).value);
    const fields = names.map(name => {
      const property = this.typeChecker.getPropertyOfType(owner, name);
      if (!property || property.flags & ts.SymbolFlags.Method) return undefined;
      return { name, type: this.convertTsTypeToIRType(this.typeChecker.getTypeOfSymbolAtLocation(property, node)) };
    });
    if (fields.some(f => !f) || key.flags & ts.TypeFlags.TypeParameter) {
      this.unsupported(node, node.getSourceFile(), 'reading by a name needs an object whose fields are known here');
    }
    return fields as Array<{ name: string; type: IRType }>;
  }

  private keyedField(object: IRExpr, field: { name: string; type: IRType }): IRExpr {
    return { ...expr.fieldAccess(object, field.name, field.type, false), field: true } as IRExpr;
  }

  private lowerKeyedRead(node: ts.ElementAccessExpression, sourceFile: ts.SourceFile): IRExpr | undefined {
    const fields = this.keyedAccess(node);
    if (!fields) return undefined;
    const object = this.lowerExpr(node.expression, sourceFile);
    // (a Record is held as a map, and read by key)
    if (object.type.kind === 'map') return undefined;
    const key = this.lowerExpr(node.argumentExpression, sourceFile);
    const type = fields.every(f => typeKey(f.type) === typeKey(fields[0].type)) ? fields[0].type : this.inferType(node);
    const chain = (o: IRExpr, k: IRExpr) => fields.slice(0, -1).reduceRight<IRExpr>(
      (otherwise, field) => expr.conditional(
        expr.binary(BinaryOp.Eq, k, expr.literal(field.name, types.string()), types.boolean()),
        this.keyedField(o, field), otherwise, type),
      this.keyedField(o, fields[fields.length - 1]));
    if (isRepeatable(node.expression) && isRepeatable(node.argumentExpression)) return chain(object, key);
    const [o, k] = [this.freshName(), this.freshName()];
    this.declaredVariables.set(o, object.type);
    this.declaredVariables.set(k, types.string());
    return this.immediately([
      stmts.variableDeclaration(o, object.type, this.convertExprToExpression(object), false),
      stmts.variableDeclaration(k, types.string(), this.convertExprToExpression(key), false),
      stmts.return(this.convertExprToExpression(
        chain(expr.variable(o, 0, object.type), expr.variable(k, 0, types.string())))),
    ], type);
  }

  /** `o[k] = v` and `o[k] += v`: the field k names is the one written */
  private lowerKeyedWrite(node: ts.Expression, sourceFile: ts.SourceFile): IRStatement | undefined {
    if (!ts.isBinaryExpression(node) || !ts.isElementAccessExpression(node.left)) return undefined;
    const kind = node.operatorToken.kind;
    const op = this.getCompoundAssignmentOp(kind);
    if (kind !== ts.SyntaxKind.EqualsToken && !op) return undefined;
    const target = node.left;
    const fields = this.keyedAccess(target);
    if (!fields) return undefined;
    if (!isRepeatable(target.expression) || !isRepeatable(target.argumentExpression) ||
        !fields.every(f => typeKey(f.type) === typeKey(fields[0].type))) {
      this.unsupported(node, sourceFile, 'writing by a name needs a variable or a field, and fields of one type');
    }
    const object = this.lowerExpr(target.expression, sourceFile);
    if (object.type.kind === 'map') return undefined;
    const key = this.lowerExpr(target.argumentExpression, sourceFile);
    const value = this.lowerExpr(node.right, sourceFile, fields[0].type);
    const write = (field: { name: string; type: IRType }) => {
      const access = this.keyedField(object, field);
      const written = op ? expr.binary(op, access, value, field.type) : value;
      return stmts.expressionStatement(this.convertExprToExpression(
        expr.binary(BinaryOp.Assign, access, written, field.type)));
    };
    return fields.slice(0, -1).reduceRight<IRStatement>((otherwise, field) => stmts.if(
      this.convertExprToExpression(expr.binary(BinaryOp.Eq, key, expr.literal(field.name, types.string()), types.boolean())),
      [write(field)], [otherwise]
    ), write(fields[fields.length - 1]));
  }

  /** Statements that give a value, as an expression: a function called on the spot */
  private immediately(body: IRStatement[], type: IRType): IRExpr {
    const lambda = expr.lambda([], this.builder.functionBody(body), [], types.function([], type), type, false, true);
    return expr.call(lambda, [], type);
  }

  private lowerIncrement(
    node: ts.PrefixUnaryExpression | ts.PostfixUnaryExpression,
    sourceFile: ts.SourceFile
  ): IRExpr {
    const target = node.operand;
    if (!ts.isIdentifier(target) && !ts.isPropertyAccessExpression(target)) {
      const asValue = this.lowerElementUpdateValue(node, sourceFile);
      if (asValue) return asValue;
      this.unsupported(node, sourceFile, '++ and -- need a variable or a property');
    }
    const increment = node.operator === ts.SyntaxKind.PlusPlusToken;
    const op = ts.isPrefixUnaryExpression(node)
      ? (increment ? UnaryOp.PreIncrement : UnaryOp.PreDecrement)
      : (increment ? UnaryOp.PostIncrement : UnaryOp.PostDecrement);
    const operand = this.lowerExpr(target, sourceFile);
    // xs.length++ is xs.length = xs.length + 1, less 1 again where the old length is wanted
    if (operand.kind === 'member' && operand.member === 'length' && operand.object.type.kind === 'array') {
      if (!isRepeatable(target)) {
        this.unsupported(node, sourceFile, '++ and -- of a length read it twice, which is only safe without calls, ++ or --');
      }
      const [there, back] = increment ? [BinaryOp.Add, BinaryOp.Sub] : [BinaryOp.Sub, BinaryOp.Add];
      const one = expr.literal(1, types.number());
      const written = expr.binary(BinaryOp.Assign, operand, expr.binary(there, operand, one, types.number()), types.number());
      return ts.isPrefixUnaryExpression(node) || ts.isExpressionStatement(node.parent) ? written
        : expr.binary(back, written, one, types.number());
    }
    return expr.unary(op, operand, operand.type);
  }

  /**
   * `x as T`, `<T>x` and `x satisfies T`. The value is x; only an assertion to a
   * class or interface may need it converted, which the code generator decides.
   */
  private lowerAssertion(
    node: ts.AsExpression | ts.TypeAssertion | ts.SatisfiesExpression,
    sourceFile: ts.SourceFile,
    expectedType?: IRType
  ): IRExpr {
    const asserted = ts.isConstTypeReference(node.type) ? undefined : node.type;
    const operand = node.expression;
    // An empty literal or collection takes its type from the assertion
    const takesType = ts.isArrayLiteralExpression(operand) ||
      ts.isObjectLiteralExpression(operand) ||
      (ts.isNewExpression(operand) && !operand.typeArguments &&
        ['Array', 'Map', 'Set'].includes(operand.expression.getText(sourceFile)));
    const value = this.lowerExpr(
      operand,
      sourceFile,
      asserted && takesType ? this.lowerTypeNode(asserted, sourceFile) : expectedType
    );
    if (!asserted || ts.isSatisfiesExpression(node)) return value;

    const type = this.inferType(node);
    // e as NotFound, of what a catch clause holds: an Error, which may be one of the program's own
    if (type.kind === 'class' && ts.isIdentifier(operand) &&
        this.isCaught(this.typeChecker.getSymbolAtLocation(operand)?.valueDeclaration)) {
      return { kind: 'cast', value: { ...value, type: types.class('Error', Ownership.Own) } as IRExpr, type };
    }
    // v as number, where v came from Object.values of an object and so may be held as one
    const from = this.typeChecker.getTypeAtLocation(node.expression);
    if (from.flags & ts.TypeFlags.Any && value.type.kind !== 'object' &&
        (type.kind === 'primitive' && type.type !== PrimitiveType.Void || ['array', 'struct', 'class'].includes(type.kind))) {
      return this.variantCall('gs_cast', value, type, type);
    }
    // `o as C`, where o is an `object`: what it holds, taken as that
    if (value.type.kind === 'object' && ['class', 'struct', 'array', 'map', 'set', 'tuple', 'primitive', 'bigint', 'typeParam', 'union'].includes(type.kind) && !isAbsentType(type)) {
      return this.variantCall('gs_as', value, type, type);
    }
    if (this.strictNulls && isOptionalType(value.type) && !isOptionalType(type) && this.isSaidThere(operand)) return this.unwrap(value);
    // load() as Promise<string>, of a Promise<string | number>
    if (value.type.kind === 'promise' && type.kind === 'promise' && typeKey(value.type.resultType) !== typeKey(type.resultType) &&
        value.type.resultType.kind === 'union') {
      return this.runtimeCall('gs::promiseAs', type.resultType, [value], type);
    }
    // v as string, of a string | number
    if (value.type.kind === 'union' && type.kind !== 'union' && value.type.types.some(t => typeKey(t) === typeKey(type)) &&
        value.type.types.filter(t => !isAbsentType(t)).length > 1) {
      return this.variantCall('gs_as', value, type, type);
    }
    const alternatives = type.kind === 'union' ? type.types : [type];
    return alternatives.some(t => t.kind === 'class' || t.kind === 'interface')
      ? { kind: 'cast', value, type }
      : value;
  }

  /**
   * Find the variables a closure's body needs to capture. `outer`
   * says whether it uses anything local from around it, listed or not
   */
  private analyzeCaptures(
    node: Closure,
    sourceFile: ts.SourceFile,
    params: Array<{ name: string; type: IRType }>
  ): { captures: IRCapture[]; outer: boolean } {
    const captures: IRCapture[] = [];
    // A nested `function` has a `this` of its own
    let outer = ts.isArrowFunction(node) && usesThis(node);
    const captureSet = new Set<string>();
    const paramNames = new Set(params.map(p => p.name));
    
    // Built-in globals that should never be captured
    const builtins = new Set([
      'console', 'Math', 'JSON', 'String', 'Number', 'Boolean',
      'Array', 'Map', 'Set', 'Object', 'Error',
      'FileSystem', 'FileSystemAsync', 'HTTP', 'HTTPAsync', 'process',
      'Promise', 'undefined', 'null', 'NaN', 'Infinity'
    ]);

    const closure = node;
    const self = selfReference(node, this.typeChecker);
    // (t.v names a field, also where a constructor's `public v` declares it)
    const isMember = (n: ts.Identifier) => ts.isPropertyAccessExpression(n.parent) && n.parent.name === n;
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node) && !isMember(node)) {
        const name = node.getText(sourceFile);
        // Capture if:
        // 1. Not a parameter
        // 2. Not already captured
        // 3. Not a built-in global
        // 4. Has a binding in the type checker (is a local variable)
        if (!paramNames.has(name) && !captureSet.has(name) && !builtins.has(name)) {
          const symbol = this.symbolOf(node);
          if (symbol) {
            const declarations = symbol.getDeclarations();
            // Only capture if it's a local variable (not a global or built-in)
            if (declarations && declarations.length > 0) {
              const decl = declarations[0];
              // Check if it's a parameter or variable declaration in an outer scope
              const outside = decl.pos < closure.pos || decl.end > closure.end;
              // A module variable is in scope everywhere, so it is not captured
              const nested = ts.isFunctionDeclaration(decl) && !ts.isSourceFile(decl.parent);
              const local = ts.isParameter(decl) || ts.isVariableDeclaration(decl) ||
                ts.isBindingElement(decl) || nested;
              // A closure reaches itself through a parameter, not a capture
              // (inside a recursive arrow its name is a parameter of C++'s, which one within it captures)
              const recursed = ts.isVariableDeclaration(decl) && decl.pos < closure.pos && decl.end >= closure.end &&
                !!decl.initializer && ts.isArrowFunction(decl.initializer) &&
                selfReference(decl.initializer, this.typeChecker) === decl;
              if (outside && local && decl !== self && (recursed || !this.moduleVariableOf(node))) {
                outer = true;
                // Get the type and convert to IR type
                const type = this.typeChecker.getTypeAtLocation(node);
                const irType = this.convertTsTypeToIRType(type);
                captures.push({
                  name, type: irType,
                  ...(this.cells.has(decl) && { cell: true }),
                  ...(nested && { nestedFunction: true }),
                });
                captureSet.add(name);
              }
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };

    if (node.body) visit(node.body);
    return { captures, outer };
  }

  private lowerArrowFunction(node: ts.ArrowFunction | ts.FunctionExpression | ts.MethodDeclaration, sourceFile: ts.SourceFile, contextualType?: ts.Type): IRExpr {
    // What the arrow is assigned to can give its parameters their types
    // (what xs.push takes is an array of those)
    if (contextualType && this.typeChecker.getNonNullableType(contextualType).getCallSignatures().length === 0) contextualType = undefined;
    contextualType ??= ts.isMethodDeclaration(node) ? undefined : this.typeChecker.getContextualType(node);
    // Extract parameters with type inference
    const unwritten = ts.isMethodDeclaration(node) ? [] : this.unwrittenParameters(node, contextualType);
    const params = node.parameters.map((p, paramIndex) => {
      let paramType = this.lowerTypeNode(p.type, sourceFile);
      
      // If no explicit type annotation, try to infer from contextual type
      // (resolve and reject are left to C++, as resolve takes a value or a promise of one)
      const executor = ts.isNewExpression(node.parent) && node.parent.expression.getText(sourceFile) === 'Promise';
      if (!executor && !p.type && paramType.kind === 'primitive' && paramType.type === PrimitiveType.Void) {
        // If we have a contextual type from the parent call expression
        if (contextualType) {
          // An optional callback, such as sort's, is a function or undefined
          const callSignatures = this.typeChecker.getNonNullableType(contextualType).getCallSignatures();
          if (callSignatures.length > 0) {
            const sig = callSignatures[0];
            // (a callback of a method that string[] and number[] both have takes the elements of either)
            const either = this.typeChecker.getTypeAtLocation(p);
            if (paramIndex >= (this.restIndex(sig) ?? Infinity) ||
                callSignatures.length > 1 && contextualType.flags & ts.TypeFlags.UnionOrIntersection && !(either.flags & ts.TypeFlags.Any)) {
              paramType = this.convertTsTypeToIRType(this.typeChecker.getTypeAtLocation(p));
            } else if (sig.parameters.length > paramIndex) {
              const lambdaParamSymbol = sig.parameters[paramIndex];
              const lambdaParamType = this.typeChecker.getTypeOfSymbolAtLocation(
                lambdaParamSymbol, 
                lambdaParamSymbol.valueDeclaration || node
              );
              paramType = this.convertTsTypeToIRType(lambdaParamType);
            }
          }
        }
      }
      
      // (p?: T may be left out, so it is a T or nothing, as in a function declaration)
      if (p.questionToken && ts.isIdentifier(p.name)) paramType = optionalOf(paramType);
      if (this.isMaker(p)) this.unsupported(p, sourceFile, MAKER_ELSEWHERE);
      if (this.isRejectionReason(p)) paramType = types.class('Error', Ownership.Own);

      if (!ts.isIdentifier(p.name)) {
        if (p.initializer || p.dotDotDotToken) {
          this.unsupported(p, sourceFile, 'a pattern with a default value or as a rest parameter is not supported yet');
        }
        const patternType = this.typeChecker.getTypeAtLocation(p);
        if (!p.type && paramType.kind === 'primitive' && paramType.type === PrimitiveType.Void) {
          paramType = this.convertTsTypeToIRType(patternType);
        }
        // xs.sort(([, a], [, b]) => ...): TypeScript makes [any, any] of the pattern, so what the
        // parameter is given is left for C++ to say
        if (!p.type && this.typeChecker.isTupleType(patternType) &&
            this.typeChecker.getTypeArguments(patternType as ts.TypeReference).every(t => t.flags & ts.TypeFlags.Any)) {
          paramType = types.void();
        }
      }
      if (!p.type && !p.questionToken) paramType = this.madeType(p) ?? paramType;

      if (p.initializer && ts.isIdentifier(p.name)) {
        if (this.cells.has(p)) this.unsupported(p, sourceFile, 'a parameter with a default value that a closure keeps and changes is not supported yet');
        return { name: defaultedName(p.name.text), type: optionalOf(this.declaredParamType(p, sourceFile)), optional: true };
      }
      return {
        name: ts.isIdentifier(p.name) ? p.name.text : `_param${paramIndex}`,
        type: paramType,
        // (an async handler keeps it for longer than the promise may)
        ...(this.isRejectionReason(p) && !node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) && { caught: true }),
        ...(p.questionToken && { optional: true }),
        ...(this.cells.has(p) && { cell: true }),
      };
    });

    if (node.typeParameters?.length && this.genericArrow(node.parent.parent?.parent)?.arrow !== node) {
      this.unsupported(node, sourceFile, 'a generic function can only be declared with `function`, or as an arrow that a const without a written type names');
    }

    // Check if this is an async arrow function
    const isAsync = node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
    
    // Set async context before lowering body
    const previousAsync = this.currentFunctionIsAsync;
    this.currentFunctionIsAsync = isAsync;

    // Analyze captures (free variables in the lambda body)
    const { captures, outer } = this.analyzeCaptures(node, sourceFile, params);
    // Outside any function there is nothing to capture, and C++ forbids `[&]`
    const byReference = outer && staysLocal(node, this.typeChecker);

    // C++ cannot work out the type of a closure that calls itself
    const self = selfReference(node, this.typeChecker);
    // (nor what one gives that sometimes returns nothing)
    const isGenerator = !ts.isArrowFunction(node) && !!node.asteriskToken;
    const saysType = !!self || isAsync || isGenerator || !node.type && (this.endsUndefined(node) || this.returnsBare(node) || hasFinally(node.body) || isInCircle(node, this.typeChecker) ||
      isUsedAhead(node, this.typeChecker) || this.givesFunctions(node));
    // x => x, where x is only ever null or undefined, still gives a value
    const given = ts.isArrowFunction(node) && !node.type && ts.isIdentifier(node.body) && node.body.text !== 'undefined' &&
      isNothing(this.typeChecker.getTypeAtLocation(node.body));
    const thrown = this.onlyThrows(node) ?? this.mayBeAwaited(node);
    const returnType = given ? neverThere() : thrown ? thrown : saysType
      ? this.lowerReturnType(node, sourceFile)
      : this.lowerTypeNode(node.type, sourceFile);

    // Its own names are its own: a variable of the same name elsewhere says nothing of them
    // (the table of declared types is by name)
    const outerDeclared = new Map(this.declaredVariables);
    node.parameters.forEach((p, i) => {
      if (!ts.isIdentifier(p.name)) return;
      if (params[i].type.kind === 'primitive' && params[i].type.type === PrimitiveType.Void || p.initializer) {
        this.declaredVariables.delete(p.name.text);
      } else {
        this.declaredVariables.set(p.name.text, params[i].type);
      }
    });

    // Lower the body, the same way as a function's
    const awaitable = this.mayBeAwaited(node);
    let body: IRFunctionBody;
    if (!node.body) {
      body = this.builder.functionBody([]);
    } else if (ts.isBlock(node.body)) {
      body = this.lowerFunctionBody(node.body, sourceFile);
    } else {
      // Expression body: x => x * 2. Nothing is returned from a void arrow.
      const value = this.awaitedIfPromise(node.body, this.lowerExpression(node.body, sourceFile));
      const isVoid = node.type?.kind === ts.SyntaxKind.VoidKeyword;
      // (an async one that gives nothing still waits for what it returns, which codegen sees to)
      body = this.builder.functionBody([
        ...this.parameterPrologue(node, sourceFile),
        isVoid || awaitable ? stmts.expressionStatement(value) : stmts.return(value),
      ]);
    }
    if (awaitable) body = this.builder.functionBody([...body.statements, stmts.return(undefined)]);
    
    // Restore previous async context
    this.currentFunctionIsAsync = previousAsync;
    this.declaredVariables = outerDeclared;

    // Infer function type
    const paramTypes = params.map(p => p.type);
    const functionType = types.function(paramTypes, returnType);

    const lambda = expr.lambda(
      params, body, captures, functionType, node.type || saysType || thrown ? returnType : undefined, isAsync,
      byReference
    );
    const made = {
      ...lambda,
      ...(isGenerator && { generator: true }),
      ...(node.typeParameters?.length && { typeParams: this.localTypeParams(node, node.typeParameters) }),
      ...(unwritten.length && {
        params: [...params, ...unwritten], type: types.function([...paramTypes, ...unwritten.map(p => p.type)], returnType),
      }),
      // One that may escape has to say that it needs `this`, and keep it alive
      ...(!byReference && usesThis(node) && { capturesThis: true }),
      ...(self && { selfName: self.name!.getText(sourceFile) }),
    } as IRExpr;
    const wanted = contextualType && this.typeChecker.getNonNullableType(contextualType).getCallSignatures()[0];
    return ts.isMethodDeclaration(node) || wanted?.declaration === node ? made : this.fromRest(node, made, wanted, [...node.parameters]);
  }

  /**
   * `v => v * 2` where a `(value, key) => ...` is wanted: C++ calls what it is given
   * with every argument, so the lambda takes the rest and ignores them. (What the
   * runtime's own methods are given, they call with as many as it takes.)
   */
  private unwrittenParameters(node: ts.ArrowFunction | ts.FunctionExpression, contextualType?: ts.Type) {
    const wanted = contextualType ?? this.typeChecker.getContextualType(node);
    const signature = wanted && this.typeChecker.getNonNullableType(wanted).getCallSignatures()[0];
    const declared = signature?.getDeclaration();
    if (!signature || !declared || declared === node || declared.getSourceFile().isDeclarationFile ||
        node.parameters.some(p => p.dotDotDotToken) || declared.parameters.some(p => p.dotDotDotToken)) {
      return [];
    }
    return signature.parameters.slice(node.parameters.length).map((symbol, i) => ({
      name: `gs_unused${i}`,
      type: this.convertTsTypeToIRType(this.typeChecker.getTypeOfSymbolAtLocation(symbol, symbol.valueDeclaration ?? node)),
    }));
  }

  /** `m.groups.name` of a regular expression match: the group of that name */
  private matchGroup(node: ts.Expression, name: string, sourceFile: ts.SourceFile): IRExpr | undefined {
    let owner: ts.Expression = (node as ts.PropertyAccessExpression | ts.ElementAccessExpression).expression;
    while (ts.isNonNullExpression(owner) || ts.isParenthesizedExpression(owner)) owner = owner.expression;
    if (!ts.isPropertyAccessExpression(owner) || owner.name.text !== 'groups') return undefined;
    const matchType = this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(owner.expression)).symbol?.name;
    if (matchType !== 'RegExpExecArray' && matchType !== 'RegExpMatchArray') return undefined;
    const match = this.lowerExpr(owner.expression, sourceFile);
    // (m?.groups is nothing where m is)
    const skipped = !!owner.questionDotToken && isOptionalType(match.type);
    const type = skipped ? optionalOf(types.string()) : types.string();
    const read = expr.fieldAccess(match, 'matchGroup', types.function([types.string()], type), skipped);
    return expr.call(read, [expr.literal(name, types.string())], type);
  }

  /** The property is declared with get or set, in the program */
  private accessorOf(node: ts.PropertyAccessExpression): boolean {
    // The properties of a regular expression are the getters and setters of the runtime's
    if (this.typeChecker.getTypeAtLocation(node.expression).symbol?.name === 'RegExp') {
      if (!REGEXP_PROPERTIES.includes(node.name.text)) {
        this.unsupported(node, node.getSourceFile(), 'this property of a regular expression is not supported yet');
      }
      return true;
    }
    return !!this.typeChecker.getSymbolAtLocation(node.name)?.declarations?.some(d =>
      (ts.isGetAccessor(d) || ts.isSetAccessor(d)) && !d.getSourceFile().isDeclarationFile);
  }

  /** What is walked when an expression is: the generator of its [Symbol.iterator], if it declares one */
  private walked(node: ts.Expression, value: IRExpr): IRExpr {
    const type = this.typeChecker.getTypeAtLocation(node);
    const method = type.getProperties().find(p => p.name.startsWith('__@iterator@') &&
      p.declarations?.some(d => !d.getSourceFile().isDeclarationFile));
    if (!method) return value;
    const signature = this.typeChecker.getTypeOfSymbolAtLocation(method, node).getCallSignatures()[0];
    const items = signature && this.convertTsTypeToIRType(signature.getReturnType());
    if (!items || items.kind !== 'generator') {
      this.unsupported(node, node.getSourceFile(), 'write [Symbol.iterator] as a generator: *[Symbol.iterator](): Generator<T>');
    }
    // (an argument is lowered for what is wanted of it, an Iterable: the method is the class's own)
    const held = { ...value, type: this.convertTsTypeToIRType(type) } as IRExpr;
    const callee = expr.fieldAccess(held, ITERATOR, types.function([], items), false);
    return expr.call(callee, [], items);
  }

  /** A string walked over is its characters, one for each code point */
  private characters(value: IRExpr): IRExpr {
    if (value.type.kind !== 'primitive' || value.type.type !== PrimitiveType.String) return value;
    const listType = types.array(types.string(), Ownership.Value);
    const callee = { ...expr.variable('gs_toArray', 0, types.function([value.type], listType)), typeArgs: [types.string()] };
    return expr.call(callee as IRExpr, [value], listType);
  }

  /** `o.x = v` and `o.x += v` for an accessor are calls of its setter */
  private lowerAccessorAssignment(node: ts.BinaryExpression, sourceFile: ts.SourceFile): IRExpr | undefined {
    if (!ts.isPropertyAccessExpression(node.left) || !this.accessorOf(node.left)) return undefined;
    const kind = node.operatorToken.kind;
    const compound = this.getCompoundAssignmentOp(kind);
    if (kind !== ts.SyntaxKind.EqualsToken && !compound) {
      const assigns = kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
      if (assigns) {
        this.unsupported(node, sourceFile, 'use = or an arithmetic assignment on a property with get and set');
      }
      return undefined;
    }
    if (compound && !isRepeatable(node.left)) {
      this.unsupported(node, sourceFile,
        `${node.operatorToken.getText(sourceFile)} reads its target twice, which is only safe without calls, ++ or --`);
    }
    const object = this.lowerExpr(node.left.expression, sourceFile);
    const type = this.inferType(node.left);
    const right = this.lowerExpr(node.right, sourceFile, type);
    const value = compound
      ? expr.binary(compound, this.lowerExpr(node.left, sourceFile), right, type)
      : right;
    const setter = expr.fieldAccess(object, accessorName(false, node.left.name.text), types.function([type], types.void()), false);
    return expr.call(setter, [value], types.void());
  }

  /** A key written out, as a record of these keys has it */
  private recordKey(key: string, record: Extract<IRType, { kind: 'map' }>): IRExpr {
    return expr.literal(isNumeric(record.key) ? Number(key) : key, record.key);
  }

  /** The same of any key: `r[5]` and `r['5']` are one entry, whichever of the two its keys are held as */
  private asRecordKey(node: ts.Expression, key: IRExpr, record: Extract<IRType, { kind: 'map' }>, sourceFile: ts.SourceFile): IRExpr {
    const isText = key.type.kind === 'primitive' && key.type.type === PrimitiveType.String;
    if (isNumeric(record.key) ? !isText : !isNumeric(key.type)) return key;
    if (key.kind === 'literal') return this.recordKey(String(key.value), record);
    if (isText) this.unsupported(node, sourceFile, 'the keys of this record are numbers: use a number');
    return this.convertToString(key);
  }

  /** The i of o[i] */
  private lowerIndex(node: ts.ElementAccessExpression, object: IRExpr, sourceFile: ts.SourceFile): IRExpr {
    const index = this.lowerExpr(node.argumentExpression, sourceFile);
    const held = presentType(object.type);
    if (this.isVariantUnion(object.type)) {
      if (this.elementsHeld(node) !== 'several') {
        this.unsupported(node, sourceFile, 'an element of one of several types needs each to be an array, a record or a string');
      }
      return index;
    }
    return held.kind === 'map' ? this.asRecordKey(node, index, held, sourceFile) : index;
  }

  /** `v[k]` of a v that is one of several containers: with gs_findIn, nothing if there is no such element */
  private lookup(name: 'gs_readIn' | 'gs_findIn', object: IRExpr, index: IRExpr, type: IRType): IRExpr {
    const result = name === 'gs_findIn' ? optionalOf(type) : type;
    const callee = { ...expr.variable(name, 0, types.function([object.type, index.type], result)), typeArgs: [type] };
    return expr.call(callee as IRExpr, [object, index], result);
  }

  /** Object.hasOwn(o, k), o.hasOwnProperty(k) and Object.prototype.hasOwnProperty.call(o, k): the o and the k */
  private ownPropertyAsked(node: ts.CallExpression): [object: ts.Expression, key: ts.Expression] | undefined {
    const called = node.expression;
    if (!ts.isPropertyAccessExpression(called) || node.questionDotToken || called.questionDotToken) return undefined;
    const [first, second] = node.arguments;
    const written = called.getText().replace(/\s+/g, '');
    if (node.arguments.length === 2 && (written === 'Object.prototype.hasOwnProperty.call' ||
        written === 'Object.hasOwn' && this.isLibraryCall(node))) return [first, second];
    return called.name.text === 'hasOwnProperty' && node.arguments.length === 1 && this.isLibraryCall(node)
      ? [called.expression, first] : undefined;
  }

  /** `k in o`, or with `own` Object.hasOwn(o, k), which leaves out what an object has from its class */
  private lowerHas(node: ts.Expression, asked: ts.Expression, holder: ts.Expression, own: boolean, sourceFile: ts.SourceFile): IRExpr {
    while (ts.isParenthesizedExpression(holder)) holder = holder.expression;
    const boolean = types.boolean();
    if (this.isUnknownObject(holder)) {
      return this.askObject(holder, own ? 'hasOwn' : 'has', [this.lowerExpr(asked, sourceFile)], boolean, sourceFile);
    }
    const owner = this.typeChecker.getTypeAtLocation(holder);
    const value = (owner.isUnion() ? this.asUnion(holder, sourceFile) : undefined) ?? this.lowerExpr(holder, sourceFile);
    if (isRepeatable(holder)) return this.hasIn(node, asked, value, owner, own, sourceFile);
    // (made once, whatever is asked of it, and before the function that asks: it may have to be awaited)
    const name = this.freshName();
    this.declaredVariables.set(name, value.type);
    const answer = this.hasIn(node, asked, expr.variable(name, 0, value.type), owner, own, sourceFile);
    const ask = expr.lambda([{ name, type: value.type }], this.builder.functionBody([stmts.return(this.convertExprToExpression(answer))]),
      [], types.function([value.type], boolean), boolean, false, true);
    return expr.call(ask, [value], boolean);
  }

  /** The same of a value that can be read again. One of several types is asked as the one it holds */
  private hasIn(node: ts.Expression, asked: ts.Expression, value: IRExpr, owner: ts.Type, own: boolean, sourceFile: ts.SourceFile): IRExpr {
    if (!owner.isUnion()) return this.hasInOne(node, asked, value, owner, own, sourceFile);
    const boolean = types.boolean();
    const union = this.isVariantUnion(value.type) ? value.type : undefined;
    const answers = new Map<IRType, IRExpr>();
    for (const member of owner.types) {
      if (member.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) continue;
      const held = union ? this.alternativeOf(union, this.convertTsTypeToIRType(member)) : value.type;
      if (!held) this.unsupported(node, sourceFile, `${own ? 'hasOwn' : 'in'} on this union is not supported yet`);
      const answer = this.hasInOne(node, asked, union ? this.variantCall('gs_as', value, held, held) : value, member, own, sourceFile);
      // (two that are held alike: what looks at the object knows more than what goes by the type)
      const other = answers.get(held);
      if (other?.kind === 'literal' && answer.kind === 'literal' && other.value !== answer.value) {
        this.unsupported(node, sourceFile, 'two types of this union are held alike, and only one has the property');
      }
      if (!other || other.kind === 'literal') answers.set(held, answer);
    }
    const all = [...answers.values()];
    if (!union) return all[0] ?? expr.literal(false, boolean);
    for (const answer of [true, false]) {
      if (all.every(a => a.kind === 'literal' && a.value === answer)) return expr.literal(answer, boolean);
    }
    return [...answers].filter(([, answer]) => answer.kind !== 'literal' || answer.value)
      .map(([held, answer]) => {
        const is = this.variantCall('gs_is', value, held, boolean);
        return answer.kind === 'literal' ? is : expr.binary(BinaryOp.And, is, answer, boolean);
      })
      .reduce((any, one) => expr.binary(BinaryOp.Or, any, one, boolean));
  }

  private hasInOne(node: ts.Expression, asked: ts.Expression, value: IRExpr, owner: ts.Type, own: boolean, sourceFile: ts.SourceFile): IRExpr {
    const boolean = types.boolean();
    const known = (answer: boolean) => expr.literal(answer, boolean);
    // (a record has the entries it was given, under whatever key)
    if (recordValue(owner) && value.type.kind === 'map') {
      const key = this.asRecordKey(asked, this.lowerExpr(asked, sourceFile), value.type, sourceFile);
      return expr.call(expr.fieldAccess(value, 'has', types.function([value.type.key], boolean), false), [key], boolean);
    }
    if (!ts.isStringLiteralLike(asked) && !ts.isNumericLiteral(asked)) {
      this.unsupported(node, sourceFile, `${own ? 'hasOwn' : 'in'} needs the property name written as a string`);
    }
    const key = asked.text;
    const isList = this.typeChecker.isArrayType(owner) || this.typeChecker.isTupleType(owner) || this.isCharacters(owner);
    if (this.typeChecker.isArrayType(owner) || this.isCharacters(owner)) {
      if (/^(0|[1-9]\d*)$/.test(key)) {
        const length = expr.fieldAccess(value, 'length', types.number(), false);
        return expr.binary(BinaryOp.Gt, length, expr.literal(Number(key), types.number()), boolean);
      }
    }
    const askItself = () => {
      const object: IRType = { kind: 'object' };
      const held = expr.call(expr.variable('gs::AnyObject::of', 0, types.function([value.type], object)), [value], object);
      return expr.call(expr.fieldAccess(held, own ? 'hasOwn' : 'has', types.function([types.string()], boolean), false),
        [expr.literal(key, types.string())], boolean);
    };
    const property = this.typeChecker.getPropertyOfType(owner, key);
    if (!property) {
      // what every object has
      if (!own && OF_EVERY_OBJECT.has(key)) return known(true);
      // An object of a class may be of one that extends it, and what an interface or a type
      // parameter stands for may be of any class: the object knows
      const mayHaveMore = !!(owner.flags & ts.TypeFlags.TypeParameter) ||
        !!owner.symbol?.declarations?.some(d => this.isAddedTo(d, key));
      return mayHaveMore ? askItself() : known(false);
    }
    const declared = property.declarations ?? [];
    if (own) {
      // (a method is of the class, and so are a getter and what the library's objects have, but for a few)
      const library = declared.find(d => d.getSourceFile().isDeclarationFile);
      if (library) {
        const of = ts.isInterfaceDeclaration(library.parent) ? library.parent.name.text : '';
        if (of !== 'Error') return known(isList && key === 'length' || of === 'RegExp' && key === 'lastIndex');
        if (key === 'stack') return known(true);
        if (key !== 'message') this.unsupported(node, sourceFile, `whether an error has a ${key} of its own is not known`);
        return expr.binary(BinaryOp.Ne, expr.fieldAccess(value, key, types.string(), false), expr.literal('', types.string()), boolean);
      }
      if (declared.some(d => ts.isClassElement(d) && !ts.isPropertyDeclaration(d))) return known(false);
      if (declared.some(ts.isMethodSignature)) {
        this.unsupported(node, sourceFile, 'whether a method is its own is only known of an object whose class is known');
      }
    }
    // An instance has every field of its class, given a value or not; an object may have been made without an optional one
    const ofClass = declared.some(d => ts.isClassElement(d) || ts.isParameter(d));
    if (ofClass || !(property.flags & ts.SymbolFlags.Optional)) return known(true);
    // (an instance of a class that implements the interface has it if the class declares it)
    if (declared.some(d => ts.isInterfaceDeclaration(d.parent) && this.nominalInterfaces.has(d.parent))) return askItself();
    const propertyType = this.typeChecker.getTypeOfSymbol(property);
    const read = expr.fieldAccess(value, key, this.convertTsTypeToIRType(propertyType), false);
    return expr.binary(BinaryOp.Ne, read, expr.literal(null, types.void()), boolean);
  }

  /**
   * `xs[i] === undefined`: TypeScript takes an element to be there, and reading one that
   * is not gives a default, so the test has to look at what the index is within.
   */
  private elementAbsenceTest(node: ts.BinaryExpression, sourceFile: ts.SourceFile): IRExpr | undefined {
    const kind = node.operatorToken.kind;
    const unequal = kind === ts.SyntaxKind.ExclamationEqualsEqualsToken;
    if (!unequal && kind !== ts.SyntaxKind.EqualsEqualsEqualsToken) return undefined;
    const isAbsent = (n: ts.Expression) => n.kind === ts.SyntaxKind.NullKeyword ||
      ts.isIdentifier(n) && n.text === 'undefined';
    let asked = isAbsent(node.right) ? node.left : isAbsent(node.left) ? node.right : undefined;
    while (asked && ts.isParenthesizedExpression(asked)) asked = asked.expression;
    if (!asked) return undefined;
    if (ts.isIdentifier(asked)) {
      this.checkKeptElement(asked, sourceFile);
      return undefined;
    }
    if (!ts.isElementAccessExpression(asked) || asked.questionDotToken) return undefined;
    const held = this.elementsHeld(asked);
    if (!held) return undefined;
    const object = this.lowerExpr(asked.expression, sourceFile);
    const index = this.lowerIndex(asked, object, sourceFile);
    const callee = expr.variable(held === 'several' ? 'gs::missingIn' : held === 'map' ? 'gs::missingKey' : 'gs::missingAt', 0,
      types.function([object.type, index.type], types.boolean()));
    const missing = expr.call(callee, [object, index], types.boolean());
    return unequal ? expr.unary(UnaryOp.Not, missing, types.boolean()) : missing;
  }

  /** What an element access reads from: something read at a position, a map read at a key, or one of several such */
  private elementsHeld(node: ts.ElementAccessExpression): 'positions' | 'map' | 'several' | undefined {
    if (this.isCharacterRead(node)) return 'positions';
    const owner = this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(node.expression));
    if (this.typeChecker.isArrayType(owner) || this.arrayLikeElement(owner)) return 'positions';
    if (owner.isUnion() && this.isVariantUnion(this.convertTsTypeToIRType(owner)) &&
        owner.types.every(t => this.typeChecker.isArrayType(t) || !!recordValue(t) || !!(t.flags & ts.TypeFlags.StringLike))) return 'several';
    return this.convertTsTypeToIRType(owner).kind === 'map' ? 'map' : undefined;
  }

  /** A variable given an element cannot be asked whether there was one: it holds the default */
  private checkKeptElement(name: ts.Identifier, sourceFile: ts.SourceFile): void {
    const declaration = this.typeChecker.getSymbolAtLocation(name)?.valueDeclaration;
    if (!declaration) return;
    let read: ts.Expression | undefined =
      ts.isVariableDeclaration(declaration) && !declaration.type ? declaration.initializer : undefined;
    while (read && ts.isParenthesizedExpression(read)) read = read.expression;
    const element = !!read && ts.isElementAccessExpression(read) && !read.questionDotToken && !!this.elementsHeld(read) ||
      ts.isBindingElement(declaration) && ts.isArrayBindingPattern(declaration.parent) &&
      !declaration.initializer && !declaration.dotDotDotToken &&
      this.typeChecker.isArrayType(this.typeChecker.getTypeAtLocation(declaration.parent));
    if (!element) return;
    const type = this.typeChecker.getTypeAtLocation(declaration);
    const mayBeAbsent = (type.isUnion() ? type.types : [type])
      .some(t => t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Any | ts.TypeFlags.Unknown));
    if (!mayBeAbsent) {
      this.unsupported(name, sourceFile, `'${name.text}' was read from an element, and holds a default rather than ` +
        'undefined when there was none: test the element itself (xs[i] === undefined, xs[i] ?? d), or the index');
    }
  }

  /** `??` asks that of a variable too, unless what it holds is a pointer, which says so itself */
  private checkKeptValue(node: ts.Expression, value: IRExpr, sourceFile: ts.SourceFile): void {
    while (ts.isParenthesizedExpression(node)) node = node.expression;
    if (ts.isIdentifier(node) && isValueType(value.type)) this.checkKeptElement(node, sourceFile);
  }

  /**
   * The left of `??`, when it reads an element or a key: TypeScript takes it to be
   * there, so what is read has to say when it was not.
   */
  /**
   * The class that first declares a method that returns `this`, of those the method overrides
   * or is: the one whose instance the C++ method gives. Not of generic classes
   */
  private thisRoot(method: ts.MethodDeclaration): ts.ClassDeclaration | undefined {
    const signature = this.typeChecker.getSignatureFromDeclaration(method);
    const returned = signature && this.typeChecker.getReturnTypeOfSignature(signature);
    if (!(returned as ts.TypeParameter & { isThisType?: boolean } | undefined)?.isThisType) return undefined;
    let found: ts.ClassDeclaration | undefined;
    for (let cls = ts.isClassDeclaration(method.parent) ? method.parent : undefined; cls && !cls.typeParameters;) {
      if (cls.name && cls.members.some(m => ts.isMethodDeclaration(m) && m.name.getText() === method.name.getText())) found = cls;
      const base: ts.ClassDeclaration | ts.InterfaceDeclaration | undefined =
        this.baseDeclarations(cls, ts.SyntaxKind.ExtendsKeyword)[0];
      cls = base && ts.isClassDeclaration(base) ? base : undefined;
    }
    return found;
  }

  /**
   * Is it a call of a method that returns `this`, which in C++ gives the class that first
   * declares it: of a subclass, as car.accelerate(1) or super.add()
   */
  private givesBaseThis(node: ts.CallExpression): boolean {
    const callee = node.expression as ts.PropertyAccessExpression;
    const declaration = this.typeChecker.getResolvedSignature(node)?.declaration;
    if (!declaration || !ts.isMethodDeclaration(declaration)) return false;
    const root = this.thisRoot(declaration);
    if (!root) return false;
    const around = ts.findAncestor(node, ts.isClassDeclaration);
    const owner = callee.expression.kind === ts.SyntaxKind.SuperKeyword
      ? around && this.typeChecker.getTypeAtLocation(around)
      : this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(callee.expression));
    const receiver = owner && (owner as ts.TypeParameter & { isThisType?: boolean }).isThisType ? owner.getConstraint() : owner;
    const declared = receiver?.symbol?.declarations?.find(ts.isClassDeclaration);
    return !!declared && declared !== root;
  }

  /**
   * The type of the place that a value goes to as it is, if that may hold nothing: what a function returns,
   * a variable, a field, an element or a parameter
   */
  private returnedMissing(node: ts.Expression): ts.Type | undefined {
    let at: ts.Node = node;
    while (ts.isParenthesizedExpression(at.parent) || ts.isConditionalExpression(at.parent) && at.parent.condition !== at) at = at.parent;
    const { parent } = at;
    const goes = ts.isReturnStatement(parent) || ts.isArrowFunction(parent) && parent.body === at ||
      ts.isBinaryExpression(parent) && parent.right === at && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken ||
      ts.isVariableDeclaration(parent) && !!parent.type || ts.isPropertyDeclaration(parent) && !!parent.type ||
      ts.isPropertyAssignment(parent) || ts.isArrayLiteralExpression(parent) ||
      (ts.isCallExpression(parent) || ts.isNewExpression(parent)) && this.takesNothing(parent, at as ts.Expression);
    const wanted = goes ? this.typeChecker.getContextualType(at as ts.Expression) : undefined;
    return wanted && this.mayBeAbsent(wanted) ? wanted : undefined;
  }

  /** May an argument be nothing for what is called? (What the runtime may be left without is another matter) */
  private takesNothing(call: ts.CallExpression | ts.NewExpression, argument: ts.Expression): boolean {
    const at = call.arguments?.indexOf(argument) ?? -1;
    const declaration = this.typeChecker.getResolvedSignature(call)?.declaration;
    if (at < 0 || !declaration || ts.isJSDocSignature(declaration)) return false;
    return !declaration.getSourceFile().isDeclarationFile || !declaration.parameters[Math.min(at, declaration.parameters.length - 1)]?.questionToken;
  }

  /** A T | undefined, where converting the type leaves only the T: what a T is, is not known here */
  private isReturnedMissing(node: ts.Expression): boolean {
    const wanted = this.returnedMissing(node);
    return !!wanted?.isUnion() && wanted.types.some(t => t.flags & ts.TypeFlags.TypeParameter);
  }

  private orMissing(node: ts.Expression, value: IRExpr, sourceFile: ts.SourceFile, anyType = false): IRExpr {
    while (ts.isParenthesizedExpression(node)) node = node.expression;
    // in a ?? b ?? c, what a ?? b comes to is missing when b is
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
        value.kind === 'binary' && value.op === BinaryOp.Coalesce) {
      this.checkKeptValue(node.right, value.right, sourceFile);
      const right = this.orMissing(node.right, value.right, sourceFile);
      // (words[i] ?? counts[i] is either or nothing, and not only what counts holds)
      const type = this.isVariantUnion(value.type) ? optionalOf(value.type) : right.type;
      return right === value.right ? value : { ...value, right, type };
    }
    if (!ts.isElementAccessExpression(node) || node.questionDotToken || !this.elementsHeld(node)) return value;
    // (what may be absent already, and a null pointer, say so as they are)
    const type = value.type;
    const variant = type.kind === 'union' && !type.types.some(isAbsentType);
    // (nor is an array, a map or a set ever null: one that was not there is not an empty one)
    const container = type.kind === 'array' || type.kind === 'map' || type.kind === 'set';
    if (!variant && !container && !isValueType(type) && !this.isReturnedMissing(node) && !(anyType && !(type.kind === 'union' && type.types.some(isAbsentType)))) return value;
    const object = this.lowerExpr(node.expression, sourceFile);
    const index = this.lowerIndex(node, object, sourceFile);
    if (this.isVariantUnion(object.type)) return this.lookup('gs_findIn', object, index, type);
    const found = optionalOf(type);
    const callee = this.elementsHeld(node) === 'map'
      ? expr.fieldAccess(object, 'try_get', types.function([index.type], found), false)
      : expr.variable(this.isReturnedMissing(node) && !anyType ? 'gs::maybeElementAt' : 'gs::elementAt', 0, types.function([object.type, index.type], found));
    return expr.call(callee, this.elementsHeld(node) === 'map' ? [index] : [object, index], found);
  }

  private lowerBinaryExpr(node: ts.BinaryExpression, sourceFile: ts.SourceFile): IRExpr {
    const accessor = this.lowerAccessorAssignment(node, sourceFile);
    if (accessor) return accessor;
    const test = this.variantTest(node, sourceFile) ?? this.elementAbsenceTest(node, sourceFile);
    if (test) return test;
    if (node.operatorToken.kind === ts.SyntaxKind.InKeyword) return this.lowerHas(node, node.left, node.right, false, sourceFile);
    const compound = this.getCompoundAssignmentOp(node.operatorToken.kind);
    if (compound) {
      // x += y is x = x + y, which needs a target that is safe to read twice
      if (!isRepeatable(node.left)) {
        const asValue = this.lowerElementUpdateValue(node, sourceFile);
        if (asValue) return asValue;
        this.unsupported(
          node, sourceFile,
          `${node.operatorToken.getText(sourceFile)} reads its target twice, ` +
            'which is only safe without calls, ++ or --'
        );
      }
      const target = this.lowerExpr(node.left, sourceFile);
      const value = expr.binary(
        compound, this.readWritten(target), this.lowerExpr(node.right, sourceFile), target.type
      );
      return expr.binary(BinaryOp.Assign, target, value, target.type);
    }

    // a ??= b is a = a ?? b, and the same for ||= and &&=
    const logical = node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionEqualsToken ? BinaryOp.Coalesce
      : node.operatorToken.kind === ts.SyntaxKind.BarBarEqualsToken ? BinaryOp.Or
      : node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken ? BinaryOp.And
      : null;
    if (logical) {
      if (!isRepeatable(node.left)) {
        this.unsupported(node, sourceFile,
          `${node.operatorToken.getText(sourceFile)} reads its target twice, which is only safe without calls, ++ or --`);
      }
      const target = this.lowerExpr(node.left, sourceFile);
      if (logical === BinaryOp.Coalesce) this.checkKeptValue(node.left, target, sourceFile);
      const read = logical === BinaryOp.Coalesce ? this.orMissing(node.left, target, sourceFile) : target;
      const value = expr.binary(logical, read, this.lowerExpr(node.right, sourceFile), target.type);
      return expr.binary(BinaryOp.Assign, target, value, target.type);
    }

    let left = this.lowerExpr(node.left, sourceFile);
    if (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
      this.checkKeptValue(node.left, left, sourceFile);
      left = this.orMissing(node.left, left, sourceFile);
    }
    const right = this.lowerExpr(node.right, sourceFile);
    // (what a catch clause holds is an Error: asking it which one is a check on that)
    if (node.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && ts.isIdentifier(node.left)) {
      const declaration = this.typeChecker.getSymbolAtLocation(node.left)?.valueDeclaration;
      if (this.isCaught(declaration)) {
        left = { ...left, type: types.class('Error', Ownership.Own) } as IRExpr;
      }
    }
    const op = this.getBinaryOp(node, sourceFile);
    const inferred = op === BinaryOp.Coalesce && this.fallbackOfMissing(node, left.type, right.type) || this.inferType(node);
    // (TypeScript leaves out the null of words[i] ?? null, as it takes the element to be there)
    const type = op === BinaryOp.Coalesce && (this.isVariantUnion(inferred) && (this.isOptionalValue(right.type) || isAbsentType(right.type)) ||
        isOptionalType(left.type) && right.kind === 'literal' && right.value === null) ? optionalOf(inferred) : inferred;
    // (null has the type of all that it could be there, and TypeScript has seen that each takes it)
    const isNull = right.kind === 'literal' && right.value === null;
    if (op === BinaryOp.Assign && left.kind === 'index' && this.isVariantUnion(left.object.type) && !isNull) {
      this.checkHeldAlike(node, left.object.type, right.type, sourceFile);
    }

    const result = expr.binary(op, left, right, type);
    if (op !== BinaryOp.Assign || !this.strictNulls || isNull || !this.isValueWanted(node)) return result;
    // (x = 5 is 5, also where x may hold nothing)
    const held = left.kind === 'index' && left.object.type.kind === 'array' ? left.object.type.element : left.type;
    return isOptionalType(held) && !isOptionalType(right.type) && !isAbsentType(right.type)
      ? this.unwrap({ ...result, type: held } as IRExpr) : result;
  }

  /**
   * What `words[i] ?? 0` comes to: a string or a number. TypeScript takes the element to be there, and so
   * the whole to be a string and the 0 never to be needed, but it is where there is none
   */
  private fallbackOfMissing(node: ts.BinaryExpression, left: IRType, right: IRType): IRType | undefined {
    // (an object that is not there is a null pointer)
    const mayBeMissing = this.isOptionalValue(left) || ts.isElementAccessExpression(node.left) && ['class', 'interface'].includes(left.kind);
    if (!mayBeMissing || this.mayBeAbsent(this.typeChecker.getTypeAtLocation(node.left))) return undefined;
    const partsOf = (type: IRType) => (type.kind === 'union' ? type.types : [type]).filter(t => !isAbsentType(t));
    // (objects are left to what TypeScript says: how they are written may differ where their type does not)
    const sort = (type: IRType) => isNumeric(type) ? 'number' : type.kind === 'primitive' ? type.type
      : ['bigint', 'array', 'function', 'typeParam', 'object'].includes(type.kind) ? type.kind : 'one of several';
    const [first, second] = [partsOf(left), partsOf(right)];
    if ([...first, ...second].some(t => t.kind === 'typeParam' || t.kind === 'object')) return undefined;
    const others = second.filter(t => !first.some(f => sort(f) === sort(t)));
    return others.length > 0 ? types.union([...first, ...others]) : undefined;
  }

  /**
   * An array, a record or a plain object put into one of several containers has to be held in each
   * as what it is: made into what another holds it would be a copy, and no longer the one written
   */
  private checkHeldAlike(node: ts.Expression, containers: Extract<IRType, { kind: 'union' }>, value: IRType, sourceFile: ts.SourceFile): void {
    if (!['array', 'map', 'set', 'tuple', 'struct', 'function', 'union'].includes(value.kind)) return;
    const given = value.kind === 'union' ? value.types : [value];
    const holds = (container: IRType): boolean => {
      const element = container.kind === 'array' ? container.element : container.kind === 'map' ? container.value : undefined;
      const held = element?.kind === 'union' ? element.types : element ? [element] : [];
      return given.every(g => isAbsentType(g) ? held.some(isAbsentType) || held.some(h => !isValueType(h))
        : held.some(h => typeKey(h) === typeKey(g)) || g.kind === 'class' || g.kind === 'interface');
    };
    if (!containers.types.every(c => isAbsentType(c) || holds(c))) {
      this.unsupported(node, sourceFile, 'the value written has to be of the same type in each of the types this may be: find out which it is first');
    }
  }

  /** Is something made of the value of an expression, rather than only what it does? */
  private isValueWanted(node: ts.Expression): boolean {
    while (ts.isParenthesizedExpression(node.parent)) node = node.parent;
    const { parent } = node;
    if (ts.isExpressionStatement(parent) || ts.isVoidExpression(parent)) return false;
    if (ts.isForStatement(parent)) return parent.condition === node;
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.CommaToken) return parent.right === node && this.isValueWanted(parent);
    // (() => (x = 5) may be given where nothing is wanted back)
    const wanted = ts.isArrowFunction(parent) && parent.body === node ? this.typeChecker.getContextualType(parent)?.getCallSignatures()[0] : undefined;
    return !wanted || !(wanted.getReturnType().flags & ts.TypeFlags.Void);
  }

  private lowerUnaryExpr(node: ts.PrefixUnaryExpression, sourceFile: ts.SourceFile): IRExpr {
    const operand = this.lowerExpr(node.operand, sourceFile);
    // +'3.5' is the number the text reads as
    if (node.operator === ts.SyntaxKind.PlusToken && operand.type.kind === 'primitive' && operand.type.type === PrimitiveType.String) {
      return expr.call(expr.variable('gs::toNumber', 0, types.function([operand.type], types.number())), [operand], types.number());
    }
    const op = this.getUnaryOp(node, sourceFile);
    const type = this.inferType(node);

    // +date and -date are of the milliseconds since 1970
    if ((node.operator === ts.SyntaxKind.PlusToken || node.operator === ts.SyntaxKind.MinusToken) &&
        operand.type.kind === 'class' && operand.type.name === 'Date') {
      const getTime = expr.fieldAccess(operand, 'getTime', types.function([], types.number()), false);
      return expr.unary(op, expr.call(getTime, [], types.number()), types.number());
    }
    return expr.unary(op, operand, type);
  }

  /** Is the member a field of the program's, whatever its type? */
  private isField(node: ts.PropertyAccessExpression): boolean {
    return !!this.typeChecker.getSymbolAtLocation(node.name)?.declarations?.some(d =>
      !d.getSourceFile().isDeclarationFile &&
      (ts.isPropertyDeclaration(d) || ts.isPropertySignature(d) || ts.isParameter(d)));
  }

  /** A call of one of the runtime's generic functions */
  private runtimeCall(name: string, typeArg: IRType, args: IRExpr[], type: IRType): IRExpr {
    const callee = { ...expr.variable(name, 0, types.function(args.map(a => a.type), type)), typeArgs: [typeArg] };
    return expr.call(callee as IRExpr, args, type);
  }

  private lowerPromiseStatic(node: ts.CallExpression, method: string, sourceFile: ts.SourceFile): IRExpr {
    const args = () => node.arguments.map(a => this.lowerExpr(a, sourceFile));
    const resultOf = (type: IRType) => type.kind === 'promise' ? type.resultType : types.void();
    if (method === 'resolve' || method === 'reject') {
      let type = this.inferType(node);
      // `bad ? Promise.reject(e) : load()`: a Promise<never>, of what the other side gives
      let whole: ts.Node = node;
      while (ts.isParenthesizedExpression(whole.parent) || ts.isConditionalExpression(whole.parent) && whole.parent.condition !== whole) whole = whole.parent;
      if (method === 'reject' && whole !== node && resultOf(type).kind === 'primitive') {
        const met = this.inferType(whole as ts.Expression);
        if (met.kind === 'promise') type = met;
      }
      return this.runtimeCall(method === 'resolve' ? 'gs::resolved' : 'gs::rejected',
        resultOf(type), args(), types.promise(resultOf(type)));
    }
    if (!['all', 'allSettled', 'race', 'any'].includes(method)) {
      this.unsupported(node, sourceFile, `Promise.${method} is not supported`);
    }
    const given = node.arguments.length === 1 ? this.typeChecker.getTypeAtLocation(node.arguments[0]) : undefined;
    if (!given || !(this.typeChecker.isArrayType(given) || this.typeChecker.isTupleType(given))) {
      this.unsupported(node, sourceFile, `Promise.${method} takes one array of promises`);
    }
    const list = node.arguments[0];
    // A list written in the call is a tuple to TypeScript, and the values of all come as one
    if (method === 'all' && ts.isArrayLiteralExpression(list) && this.typeChecker.isTupleType(given)) {
      if (list.elements.some(ts.isSpreadElement)) this.unsupported(node, sourceFile, 'Promise.all of a list with a spread');
      const items = list.elements.map(e => this.lowerExpr(e, sourceFile));
      const result = this.inferType(node);
      return this.runtimeCall('gs::promiseAllOf', resultOf(result), items, result);
    }
    // (a list written in the call is a tuple to TypeScript: its promises have to be of one type)
    const isTuple = this.typeChecker.isTupleType(given);
    // (one that can only be rejected, a Promise<never>, goes with any)
    const parts = this.typeChecker.getTypeArguments(given as ts.TypeReference)
      .filter(t => !isTuple || !this.typeChecker.getTypeArguments(t as ts.TypeReference)?.every(a => a.flags & ts.TypeFlags.Never))
      .map(t => this.convertTsTypeToIRType(t));
    // What the first of a race or any gives, TypeScript has worked out: it may be of several types
    const one = method === 'race' || method === 'any';
    const first = one ? types.promise(resultOf(this.inferType(node))) : parts[0];
    if (!first || first.kind !== 'promise' || (!one && parts.some(p => typeKey(p) !== typeKey(first)))) {
      this.unsupported(node, sourceFile, `Promise.${method} needs promises that all give the same type`);
    }
    const listType = types.array(first, Ownership.Value);
    const lowered = this.lowerExpr(list, sourceFile);
    const items = lowered.kind === 'array' ? { ...lowered, type: listType } as IRExpr : lowered;
    const element = first.resultType;
    const isVoid = element.kind === 'primitive' && element.type === PrimitiveType.Void;
    const result = method === 'all' ? (isVoid ? element : types.array(element, Ownership.Value))
      : method === 'allSettled' ? types.array(this.settledOf(element), Ownership.Value)
      : element;
    return this.runtimeCall(method === 'all' ? 'gs::promiseAll' : `gs::${method}`, element, [items], types.promise(result));
  }

  /** A generator, with what it returns and what next(v) sends it, where its type says so */
  private generatorOf(element: IRType, type: ts.Type): IRType {
    const [, returned, sent] = this.typeChecker.getTypeArguments(type as ts.TypeReference);
    const nothing = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void | ts.TypeFlags.Never;
    const said = (t: ts.Type | undefined) => t && !(t.flags & nothing)
      ? this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(t)) : undefined;
    const [returns, sends] = [said(returned), said(sent)];
    return { kind: 'generator', element, ...(returns && { returns }), ...(sends && { sends }) };
  }

  /**
   * What next() of a generator gives, { value, done }. TypeScript has it be one of two types, by `done`:
   * here it is one, whose value may be what the generator yields, what it returns, or nothing
   */
  private stepType(type: ts.Type): Extract<IRType, { kind: 'struct' }> | undefined {
    const parts = type.isUnion() ? type.types : [type];
    if (!parts.every(t => ['IteratorYieldResult', 'IteratorReturnResult'].includes(t.symbol?.name ?? '') &&
        t.symbol.declarations?.every(d => d.getSourceFile().isDeclarationFile))) return undefined;
    const nothing = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void | ts.TypeFlags.Never;
    const given = parts.map(t => this.typeChecker.getTypeArguments(t as ts.TypeReference)[0]).filter(t => t && !(t.flags & nothing));
    const held = given.map(t => this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(t)))
      .flatMap(t => t.kind === 'union' ? t.types : [t]).filter(t => !isAbsentType(t));
    const distinct = held.filter((t, i) => held.findIndex(o => typeKey(o) === typeKey(t)) === i);
    const value = distinct.length === 0 ? neverThere() : optionalOf(distinct.length === 1 ? distinct[0] : types.union(distinct));
    return {
      kind: 'struct',
      fields: [{ name: 'value', type: value }, { name: 'done', type: types.boolean() }],
      ownership: Ownership.Value,
      step: true,
    } as Extract<IRType, { kind: 'struct' }>;
  }

  private stepWanted(node: ts.Expression) {
    const wanted = this.typeChecker.getContextualType(node);
    return wanted && this.stepType(this.typeChecker.getNonNullableType(wanted));
  }

  /** The type of what next() gave, whatever has been found out of it since */
  private stepOf(node: ts.Expression): Extract<IRType, { kind: 'struct' }> | undefined {
    return this.stepType(this.typeChecker.getTypeAtLocation(node)) && this.stepType(this.declaredTypeOf(node));
  }

  /**
   * What `r.value` or `r.done` is held as, where r is what next() gave, or a constant made from it. TypeScript calls it
   * `any` where nothing says what the generator returns, though it is an item or nothing
   */
  private stepHeld(node: ts.Node, depth = 0): IRType | undefined {
    const read = (from: ts.Expression, name: string) => this.stepOf(from)?.fields.find(f => f.name === name)?.type;
    while (ts.isParenthesizedExpression(node)) node = node.expression;
    if (ts.isPropertyAccessExpression(node)) return node.questionDotToken ? undefined : read(node.expression, node.name.text);
    const declaration = ts.isIdentifier(node) ? this.symbolOf(node)?.valueDeclaration : undefined;
    if (!declaration || depth > 4) return undefined;
    if (ts.isBindingElement(declaration)) {
      // const { value, done } = items.next()
      const source = declaration.parent.parent;
      const name = declaration.propertyName ?? declaration.name;
      return ts.isObjectBindingPattern(declaration.parent) && ts.isVariableDeclaration(source) && source.initializer &&
        !declaration.initializer && ts.isIdentifier(name) ? read(source.initializer, name.text) : undefined;
    }
    if (!ts.isVariableDeclaration(declaration) || declaration.type || !declaration.initializer) return undefined;
    // const v = items.next().value
    const type = this.typeChecker.getTypeOfSymbol(this.symbolOf(node as ts.Identifier)!);
    return (type.isUnion() ? type.types : [type]).some(t => t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Void))
      ? this.stepHeld(declaration.initializer, depth + 1) : undefined;
  }

  /** Reads it: as an item where TypeScript knows that there is one, or one is needed */
  private readStep(node: ts.Expression, sourceFile: ts.SourceFile): IRExpr | undefined {
    if (!ts.isPropertyAccessExpression(node) && !ts.isIdentifier(node) || isWritten(node)) return undefined;
    const held = this.stepHeld(node);
    if (!held) return undefined;
    const value = ts.isPropertyAccessExpression(node)
      ? { ...expr.fieldAccess({ ...this.lowerValue(node.expression, sourceFile), type: this.stepOf(node.expression)! } as IRExpr, node.name.text, held, false), field: true } as IRExpr
      : { ...expr.variable(node.text, 0, held), ...(this.isOfModule(node) && { ofModule: true }) } as IRExpr;
    if (isAssignedOrTested(node) || isAskedWithQuestionDot(node) || held.kind !== 'union') return value;
    const found = this.typeChecker.getTypeAtLocation(node);
    let here: ts.Type | undefined = found;
    if (isUnknown(found)) {
      const { parent } = node;
      const isSum = ts.isBinaryExpression(parent) && (parent.operatorToken.kind === ts.SyntaxKind.PlusToken ||
        parent.operatorToken.kind === ts.SyntaxKind.LessThanToken || parent.operatorToken.kind === ts.SyntaxKind.GreaterThanToken ||
        parent.operatorToken.kind === ts.SyntaxKind.LessThanEqualsToken || parent.operatorToken.kind === ts.SyntaxKind.GreaterThanEqualsToken ||
        parent.operatorToken.kind === ts.SyntaxKind.MinusToken || parent.operatorToken.kind === ts.SyntaxKind.AsteriskToken ||
        parent.operatorToken.kind === ts.SyntaxKind.SlashToken || parent.operatorToken.kind === ts.SyntaxKind.PercentToken);
      const isOwner = (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && parent.expression === node;
      if ((isSum || isOwner) && isOptionalType(held)) return this.unwrap(value);
      here = isOwner ? undefined : this.typeChecker.getContextualType(node);
    }
    if (!here || isUnknown(here)) return value;
    const parts = here.isUnion() ? here.types : [here];
    if (parts.some(t => t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void | ts.TypeFlags.Never))) return value;
    if (isOptionalType(held)) return this.unwrap(value);
    if (!this.isVariantUnion(held)) return value;
    const wanted = this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(here));
    const alternative = this.isVariantUnion(wanted) ? undefined : this.alternativeOf(held, wanted);
    return alternative ? this.variantCall('gs_as', value, alternative, alternative) : value;
  }

  /** items.next(), items.next(v), items.return(v) and items.throw(e) of a generator */
  private lowerStep(node: ts.CallExpression, sourceFile: ts.SourceFile): IRExpr | undefined {
    const called = node.expression;
    // tree[Symbol.iterator](): the generator the class gives. A generator gives itself
    if (ts.isElementAccessExpression(called) && called.argumentExpression.getText(sourceFile) === 'Symbol.iterator') {
      const value = this.lowerExpr(called.expression, sourceFile);
      const items = this.walked(called.expression, value);
      if (items === value && (value.type.kind !== 'generator' || value.type.iterable)) {
        this.unsupported(node, sourceFile, 'only a generator, or an object with a *[Symbol.iterator]() of its own, can be asked for its iterator: read this with for...of');
      }
      return items;
    }
    if (!ts.isPropertyAccessExpression(called) || !['next', 'return', 'throw'].includes(called.name.text)) return undefined;
    const method = called.name.text;
    const owner = this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(called.expression));
    const { symbol } = owner;
    if (!symbol?.declarations?.every(d => d.getSourceFile().isDeclarationFile)) return undefined;
    if (/^Async(Generator|IterableIterator|IteratorObject)$/.test(symbol.name)) {
      this.unsupported(node, sourceFile, `${method}() of an async generator is not supported yet: read it with for await`);
    }
    if (/^(Map|Set|Array|String|RegExpString)Iterator$/.test(symbol.name) || symbol.name === 'IteratorObject') {
      this.unsupported(node, sourceFile, `${method}() works on what a function* gives only: read this with for...of`);
    }
    if (!['Generator', 'IterableIterator'].includes(symbol.name)) return undefined;
    const items = this.lowerExpr(called.expression, sourceFile);
    if (items.type.kind !== 'generator' || called.questionDotToken || node.questionDotToken) {
      this.unsupported(node, sourceFile, `${method}() of a generator that may not be there is not supported yet: test it first`);
    }
    const result = this.stepType(this.typeChecker.getTypeAtLocation(node))!;
    // (next(undefined) sends nothing, as next() does)
    const given = node.arguments.filter(a => !(ts.isIdentifier(a) && a.text === 'undefined'));
    if (method === 'next' && given.length > 0 && !items.type.sends) {
      this.unsupported(node, sourceFile, 'say what next() sends the generator: Generator<T, TReturn, TNext>');
    }
    const args = [items, ...given.map(a => this.lowerExpr(a, sourceFile))];
    const callee = { ...expr.variable(`gs::${method}Of`, 0, types.function(args.map(a => a.type), result)), typeArgs: [result] };
    return expr.call(callee as IRExpr, args, result);
  }

  private settledOf(value: IRType): IRType {
    return {
      kind: 'struct',
      fields: [{ name: 'status', type: types.string() }, { name: 'value', type: value },
        { name: 'reason', type: types.class('Error', Ownership.Value) }],
      ownership: Ownership.Value,
      settled: value,
    };
  }

  /**
   * Is the access skipped when its object is absent? So it is after `?.`, and in
   * what follows it: nothing of `a?.b.c()` happens when there is no a.
   */
  private isSkipped(node: ts.PropertyAccessExpression | ts.Expression, object: IRExpr): boolean {
    if (!ts.isPropertyAccessExpression(node)) return false;
    if (this.isNeedlessQuestionDot(node, object)) return false;
    return !!node.questionDotToken ||
      ts.isOptionalChain(node) && object.type.kind === 'union' && object.type.types.some(isAbsentType);
  }

  /** Is a member of a value of one of several types skipped, as there may be no value? */
  private isSkippedUnion(node: ts.PropertyAccessExpression, object: IRExpr): boolean {
    return this.isSkipped(node, object) && object.type.kind === 'union' && object.type.types.some(isAbsentType);
  }

  /**
   * a?.b of an array or a string that cannot be null: there is nothing to test, and C++ has
   * no test to make. (What is read out of an array may be past its end, so it is left be)
   */
  private isNeedlessQuestionDot(
    node: ts.PropertyAccessExpression | ts.ElementAccessExpression, object: IRExpr
  ): boolean {
    const held = object.type.kind === 'array' ||
      (object.type.kind === 'primitive' && object.type.type === PrimitiveType.String);
    return !!node.questionDotToken && held && !ts.isElementAccessExpression(node.expression) &&
      !this.mayBeAbsent(this.typeChecker.getTypeAtLocation(node.expression));
  }

  /** Is it a string read at a position? */
  private isCharacterRead(node: ts.ElementAccessExpression): boolean {
    const every = (type: ts.Type, flags: ts.TypeFlags): boolean =>
      type.isUnion() ? type.types.every(t => every(t, flags)) : !!(type.flags & flags);
    const held = this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(node.expression));
    return every(this.typeChecker.getBaseConstraintOfType(held) ?? held, ts.TypeFlags.StringLike) &&
      every(this.typeChecker.getTypeAtLocation(node.argumentExpression), ts.TypeFlags.NumberLike);
  }

  /** Is the method one of TypeScript's own, rather than the program's? */
  private isLibraryCall(node: ts.CallExpression): boolean {
    const declaration = this.typeChecker.getResolvedSignature(node)?.declaration;
    return !!declaration?.getSourceFile().isDeclarationFile;
  }

  /** The type of a null or undefined that stands for an empty optional */
  private emptyOptional(node: ts.Expression): IRType | undefined {
    if (!this.strictNulls) return undefined;
    const expected = this.typeChecker.getContextualType(node);
    const joined = this.joinedValue(node);
    if (joined) return isOptionalType(joined) || this.isVariantUnion(joined) ? joined : undefined;
    // xs.push(null), where xs holds nothing but null and undefined
    const called = ts.isCallExpression(node.parent) && node.parent.expression !== node ? node.parent.expression : undefined;
    if (called && ts.isPropertyAccessExpression(called) && expected && isNothing(expected) &&
        this.typeChecker.isArrayType(this.typeChecker.getTypeAtLocation(called.expression))) return neverThere();
    // (a class of the program is held by a pointer that can be null, even when a browser type has its name)
    const wanted = expected && this.typeChecker.getNonNullableType(expected);
    const declared = wanted?.symbol?.declarations;
    if (declared?.some(d => ts.isClassDeclaration(d) && !d.getSourceFile().isDeclarationFile)) return undefined;
    // (a type of the browser or Node is never an optional value here)
    const type = expected && this.convertTsTypeToIRType(expected);
    if (declared?.length && declared.every(d => d.getSourceFile().isDeclarationFile) &&
        type?.kind === 'union' && type.types.some(t => t.kind === 'struct')) return undefined;
    const variant = type?.kind === 'union' && type.types.some(isAbsentType) &&
      type.types.filter(t => !isAbsentType(t)).length >= 2;
    return type && (isOptionalType(type) || variant) ? type : undefined;
  }

  private getCompoundAssignmentOp(kind: ts.SyntaxKind): BinaryOp | null {
    switch (kind) {
      case ts.SyntaxKind.PlusEqualsToken: return BinaryOp.Add;
      case ts.SyntaxKind.MinusEqualsToken: return BinaryOp.Sub;
      case ts.SyntaxKind.AsteriskEqualsToken: return BinaryOp.Mul;
      case ts.SyntaxKind.SlashEqualsToken: return BinaryOp.Div;
      case ts.SyntaxKind.PercentEqualsToken: return BinaryOp.Mod;
      case ts.SyntaxKind.AsteriskAsteriskEqualsToken: return BinaryOp.Pow;
      case ts.SyntaxKind.AmpersandEqualsToken: return BinaryOp.BitAnd;
      case ts.SyntaxKind.BarEqualsToken: return BinaryOp.BitOr;
      case ts.SyntaxKind.CaretEqualsToken: return BinaryOp.BitXor;
      case ts.SyntaxKind.LessThanLessThanEqualsToken: return BinaryOp.Shl;
      case ts.SyntaxKind.GreaterThanGreaterThanEqualsToken: return BinaryOp.Shr;
      case ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken: return BinaryOp.UShr;
      default: return null;
    }
  }

  /**
   * The arguments of a call. A function declared in the program with a rest
   * parameter takes the arguments from that position on as one array. Library
   * functions keep their arguments, as their runtime takes them one by one.
   */
  /**
   * `c ? o : undefined` of an object is a null pointer when it is absent, which prints
   * as null: to be printed, it is handed over as something that may be empty
   */
  private printed(value: IRExpr): IRExpr {
    if (value.kind !== 'conditional') return value;
    const { condition, whenTrue, whenFalse } = value;
    // (only a variable is safe to read whichever way the condition goes)
    const absent = whenFalse.kind === 'literal' && whenFalse.value === null;
    if (!absent || !['variable', 'identifier'].includes(whenTrue.kind) || isValueType(presentType(value.type))) return value;
    const found = types.union([whenTrue.type, types.void()]);
    const callee = expr.variable('gs::presentIf', 0, types.function([condition.type, whenTrue.type], found));
    return expr.call(callee, [condition, whenTrue], found);
  }

  private lowerCallArguments(
    node: ts.CallExpression | ts.NewExpression,
    sourceFile: ts.SourceFile
  ): IRExpr[] {
    const nodeArgs = Array.from(node.arguments ?? []);
    const signature = this.typeChecker.getResolvedSignature(node);
    const lowerArg = (arg: ts.Expression, i: number): IRExpr => {
      // For arrow functions, pass contextual type from signature parameter
      if (ts.isArrowFunction(arg) && signature && signature.parameters[i]) {
        const paramType = this.typeChecker.getTypeOfSymbolAtLocation(
          signature.parameters[i],
          node.expression
        );
        return this.lowerArrowFunction(arg, sourceFile, paramType);
      }
      // An object given where a map is wanted ({ [key: string]: T })
      if (ts.isObjectLiteralExpression(arg) && signature && signature.parameters[i]) {
        const wanted = this.convertTsTypeToIRType(
          this.typeChecker.getTypeOfSymbolAtLocation(signature.parameters[i], node.expression));
        if (wanted.kind === 'map') return this.lowerExpr(arg, sourceFile, wanted);
      }
      return this.lowerExpr(arg, sourceFile);
    };

    const declaration = signature?.getDeclaration();
    const params = declaration?.parameters;
    const rest = params && params.length > 0 ? params[params.length - 1] : undefined;
    const spreads = nodeArgs.some(ts.isSpreadElement);
    if (!rest || !rest.dotDotDotToken || declaration!.getSourceFile().isDeclarationFile) {
      // f(...pair) of a tuple: its elements, one for each parameter
      if (spreads && nodeArgs.every((a, i) => !ts.isSpreadElement(a) || i === nodeArgs.length - 1) &&
          this.typeChecker.isTupleType(this.typeChecker.getTypeAtLocation((nodeArgs[nodeArgs.length - 1] as ts.SpreadElement).expression)) &&
          isRepeatable((nodeArgs[nodeArgs.length - 1] as ts.SpreadElement).expression)) {
        const spread = nodeArgs[nodeArgs.length - 1] as ts.SpreadElement;
        const tuple = this.lowerExpr(spread.expression, sourceFile);
        if (tuple.type.kind === 'tuple' && !tuple.type.rest) {
          const fixed = nodeArgs.slice(0, -1).map(lowerArg);
          const parts = tuple.type.elements.map((element, i) => expr.index(tuple, expr.literal(i, types.number()), element));
          return [...fixed, ...parts];
        }
      }
      if (spreads) {
        this.unsupported(nodeArgs.find(ts.isSpreadElement)!, sourceFile,
          'only the arguments of a rest parameter can be spread');
      }
      return [...nodeArgs.map(lowerArg), ...this.leftOut(node, declaration)];
    }
    if (spreads && nodeArgs.slice(0, params!.length - 1).some(ts.isSpreadElement)) {
      this.unsupported(nodeArgs.find(ts.isSpreadElement)!, sourceFile,
        'only the arguments of a rest parameter can be spread');
    }

    const fixed = params!.length - 1;
    // The resolved signature has the types a generic function was called with
    const restSymbol = signature!.parameters[signature!.parameters.length - 1];
    const restType = restSymbol
      ? this.typeChecker.getTypeOfSymbolAtLocation(restSymbol, node)
      : this.typeChecker.getTypeAtLocation(rest);
    // `pick(1, 2)` gives (1 | 2)[]: the array holds numbers
    const element = this.typeChecker.isArrayType(restType)
      ? this.typeChecker.getTypeArguments(restType as ts.TypeReference)[0]
      : undefined;
    const arrayType: IRType = element
      ? types.array(isNothing(element) ? neverThere()
          : this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(element)), Ownership.Value)
      : this.convertTsTypeToIRType(restType);
    if (spreads) {
      return [
        ...nodeArgs.slice(0, fixed).map(lowerArg),
        this.joinPieces(nodeArgs.slice(fixed), arrayType, sourceFile),
      ];
    }
    const packed = nodeArgs.slice(fixed).map(arg => this.lowerExpr(
      arg, sourceFile, arrayType.kind === 'array' ? arrayType.element : undefined
    ));
    // parameters before the rest that were left out are given nothing, each in its place
    const omitted = Array.from({ length: Math.max(0, fixed - nodeArgs.length) }, () => expr.variable('{}', 0, types.void()));
    return [
      ...nodeArgs.slice(0, fixed).map(lowerArg),
      ...omitted,
      { kind: 'array', elements: packed, type: arrayType } as IRExpr,
    ];
  }

  /** Nothing for each argument left out of a call of an object's method, which is a function held in a field */
  private leftOut(node: ts.CallExpression | ts.NewExpression, method: ts.SignatureDeclaration | ts.JSDocSignature | undefined): IRExpr[] {
    if (!method || method.getSourceFile().isDeclarationFile) return [];
    const { parent } = method;
    // ({ add: (by = 1) => ... }, where no type says that add is a field)
    const isWritten = ts.isPropertyAssignment(parent) && node.expression.kind === ts.SyntaxKind.PropertyAccessExpression &&
      this.symbolOf((node.expression as ts.PropertyAccessExpression).name as ts.Identifier)?.valueDeclaration === parent;
    if (!ts.isMethodSignature(method) && !ts.isMethodDeclaration(method) && !isWritten) return [];
    if (ts.isClassLike(parent) || ts.isInterfaceDeclaration(parent) && this.nominalInterfaces.has(parent)) return [];
    const missing = method.parameters.slice(node.arguments?.length ?? 0);
    return missing.map(() => expr.variable('{}', 0, types.void()));
  }

  /** Is it the name of a generic function that is declared inside another function, or in a block? */
  private localGeneric(node: ts.Expression): boolean {
    if (!ts.isIdentifier(node)) return false;
    const declaration = this.symbolOf(node)?.valueDeclaration;
    if (!declaration || declaration.getSourceFile().isDeclarationFile) return false;
    const statement = ts.isFunctionDeclaration(declaration) ? declaration
      : ts.isVariableDeclaration(declaration) && this.genericArrow(declaration.parent.parent) ? declaration.parent.parent : undefined;
    return !!statement && !ts.isSourceFile(statement.parent) && !ts.isModuleBlock(statement.parent) &&
      (!ts.isFunctionDeclaration(statement) || !!statement.typeParameters?.length);
  }

  /** The generic function of the program's that a name stands for, or the static method of a class */
  private genericNamed(node: ts.Identifier): ts.FunctionDeclaration | ts.ArrowFunction | ts.MethodDeclaration | undefined {
    let symbol = this.symbolOf(node);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = this.typeChecker.getAliasedSymbol(symbol);
    const declaration = symbol?.valueDeclaration;
    if (!declaration || declaration.getSourceFile().isDeclarationFile) return undefined;
    const isStatic = ts.isMethodDeclaration(declaration) && ts.isClassDeclaration(declaration.parent) &&
      !!declaration.modifiers?.some(m => m.kind === ts.SyntaxKind.StaticKeyword);
    if (ts.isFunctionDeclaration(declaration) || isStatic) {
      return (declaration as ts.FunctionDeclaration | ts.MethodDeclaration).typeParameters?.length ? declaration as ts.FunctionDeclaration : undefined;
    }
    return ts.isVariableDeclaration(declaration) ? this.genericArrow(declaration.parent.parent)?.arrow : undefined;
  }

  /**
   * A generic function where a value is wanted, as id in `xs.map(id)`: one that calls it with the types that
   * are wanted there, `(x: number) => id<number>(x)`
   */
  private genericValue(node: ts.Identifier, sourceFile: ts.SourceFile, told?: ts.ExpressionWithTypeArguments): IRExpr | undefined {
    // (A.f, of a namespace or a class A)
    let place: ts.Expression = told ?? (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : node);
    const whole = place;
    while (ts.isParenthesizedExpression(place.parent) || ts.isNonNullExpression(place.parent)) place = place.parent;
    const around = place.parent;
    if ((ts.isCallExpression(around) || ts.isTaggedTemplateExpression(around)) && (ts.isCallExpression(around) ? around.expression : around.tag) === place ||
        ts.isPropertyAccessExpression(around) || ts.isTypeOfExpression(around)) return undefined;
    const declaration = this.genericNamed(node);
    const signature = declaration && this.typeChecker.getSignatureFromDeclaration(declaration);
    if (!declaration || !signature?.typeParameters?.length) return undefined;

    const context = this.typeChecker.getContextualType(whole);
    const wanted = context && this.typeChecker.getNonNullableType(context).getCallSignatures()[0];
    const given = told ? told.typeArguments?.map(t => this.typeChecker.getTypeFromTypeNode(t))
      : wanted && !wanted.typeParameters?.length ? givenTypes(signature, wanted, node, this.typeChecker) : undefined;
    if (given?.length !== signature.typeParameters.length) {
      this.unsupported(node, sourceFile, `a generic function can only be a value where it is said what it is given: const f: (x: number) => number = ${node.text}, or ${whole === node || told ? node.text : whole.getText(sourceFile)}<number>`);
    }
    const typeArgs = given.map(t => this.typeGiven(t));
    const stands = new Map(declaration.typeParameters!.map((p, i) => [p.name.text, typeArgs[i]]));
    const params = declaration.parameters.map((p, i): IRParam => {
      const type = withGiven(this.declaredParamType(p, p.getSourceFile()), stands);
      const optional = !!p.questionToken || !!p.initializer;
      return { name: `gs_p${i}`, type: optional ? optionalOf(type) : type, ...(optional && { optional: true }) };
    });
    const returned = withGiven(this.convertTsTypeToIRType(signature.getReturnType()), stands);
    const inner = this.localGeneric(node);
    const type = types.function(params.map(p => p.type), returned);
    const owner = ts.isMethodDeclaration(declaration) && ts.isPropertyAccessExpression(node.parent) ? this.lowerExpr(node.parent.expression, sourceFile) : undefined;
    const callee = (owner ? { ...expr.fieldAccess(owner, node.text, type, false), typeArgs }
      : { ...expr.variable(node.text, 0, type), typeArgs, ...(inner && { tagged: true }), ...(this.isOfModule(node) && { ofModule: true }) }) as IRExpr;
    const call = this.convertExprToExpression(expr.call(callee, params.map(p => expr.variable(p.name, 0, p.type)), returned));
    const isVoid = returned.kind === 'primitive' && returned.type === PrimitiveType.Void;
    const captures = inner ? [{ name: node.text, type, nestedFunction: true }] : [];
    return expr.lambda(params, this.builder.functionBody([isVoid ? stmts.expressionStatement(call) : stmts.return(call)]), captures, type);
  }

  /** What a type parameter stands for: a T that is only ever null still needs a type that C++ can hold */
  private typeGiven(type: ts.Type, visited?: Set<ts.Type>): IRType {
    return isNothing(type) ? neverThere() : this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(type), visited);
  }

  private typeArgumentsOf(signature: ts.Signature | undefined): ts.Type[] | undefined {
    return signature && (this.typeChecker as any).getTypeArgumentsForResolvedSignature?.(signature);
  }

  /** The types a call to a generic function declared in the program was given */
  private genericCallTypeArguments(node: ts.CallExpression): IRType[] | undefined {
    const signature = this.typeChecker.getResolvedSignature(node);
    const declaration = signature?.getDeclaration();
    // (a generic arrow that a const of the module names is a generic function too)
    const named = declaration && ts.isArrowFunction(declaration) && ts.isVariableDeclaration(declaration.parent) &&
      this.genericArrow(declaration.parent.parent.parent);
    if (!signature || !declaration || !(ts.isFunctionDeclaration(declaration) || ts.isMethodDeclaration(declaration) || named) ||
        !declaration.typeParameters?.length || declaration.getSourceFile().isDeclarationFile) {
      return undefined;
    }
    // (const h = id<number>: h is of a number already)
    const name = this.namespaceMember(node.expression) ?? node.expression;
    if (ts.isIdentifier(name) && this.genericNamed(name) !== declaration) return undefined;
    const given = this.typeArgumentsOf(signature);
    // (a method of a generic class may be given the types of its class first)
    if (!given || given.length < declaration.typeParameters.length) return undefined;
    return given.slice(given.length - declaration.typeParameters.length).map(t => this.typeGiven(t));
  }

  /** `[...a, 1, ...b]`: the pieces are joined with concat, and a lone `[...a]` is a copy */
  private lowerSpreadArray(
    node: ts.ArrayLiteralExpression, sourceFile: ts.SourceFile, expectedType?: IRType
  ): IRExpr {
    let fullType: IRType;
    if (expectedType && expectedType.kind === 'array') {
      fullType = expectedType;
    } else {
      const contextualType = this.typeChecker.getContextualType(node);
      fullType = contextualType ? this.convertTsTypeToIRType(contextualType) : this.inferType(node);
      if (fullType.kind !== 'array') fullType = this.inferType(node);
    }
    const arrayType = types.array(fullType.kind === 'array' ? fullType.element : types.void());
    return this.joinPieces(node.elements, arrayType, sourceFile);
  }

  /** Spread arrays and runs of plain values, as one array of the given type */
  private joinPieces(
    elements: readonly ts.Expression[], arrayType: IRType, sourceFile: ts.SourceFile
  ): IRExpr {
    const parts: IRExpr[] = [];
    let run: IRExpr[] = [];
    const flush = () => {
      if (run.length > 0) parts.push(expr.array(run, arrayType));
      run = [];
    };
    for (const element of elements) {
      if (ts.isSpreadElement(element)) {
        const spread = this.walked(element.expression, this.lowerExpr(element.expression, sourceFile));
        flush();
        if (this.typeChecker.isArrayType(this.typeChecker.getTypeAtLocation(element.expression)) ||
            spread.type.kind === 'array') {
          parts.push(spread);
        } else if (spread.type.kind === 'set' || spread.type.kind === 'generator' || spread.type.kind === 'map' ||
                   (spread.type.kind === 'primitive' && spread.type.type === PrimitiveType.String)) {
          // a set, a map, a generator or a string is read to the end into an array
          const item: IRType = spread.type.kind === 'primitive' ? types.string()
            : spread.type.kind === 'map' ? { kind: 'tuple', elements: [spread.type.key, spread.type.value] }
            : spread.type.element;
          const callee = { ...expr.variable('gs_toArray', 0, types.function([spread.type], types.array(item))), typeArgs: [item] };
          parts.push(expr.call(callee as IRExpr, [spread], types.array(item)));
        } else {
          this.unsupported(element, sourceFile, 'only an array, a set, a map, a string or a generator can be spread');
        }
      } else {
        run.push(this.lowerExpr(element, sourceFile));
      }
    }
    flush();
    const method = (name: string) => expr.fieldAccess(parts[0], name, types.function([], arrayType), false);
    return parts.length === 1
      ? expr.call(method('slice'), [], arrayType)
      : expr.call(method('concat'), parts.slice(1), arrayType);
  }

  /** `xs.push(...ys)` and `Math.max(...xs)` take the array in one piece */
  private lowerSpreadLibraryCall(
    node: ts.CallExpression, object: IRExpr, method: string, sourceFile: ts.SourceFile
  ): IRExpr | undefined {
    const [only] = node.arguments;
    if (node.arguments.length !== 1 || !ts.isSpreadElement(only) ||
        !this.typeChecker.isArrayType(this.typeChecker.getTypeAtLocation(only.expression))) {
      return undefined;
    }
    const array = this.lowerExpr(only.expression, sourceFile);
    const callee = node.expression;
    const isMath = ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) &&
      callee.expression.text === 'Math';
    if (isMath && (method === 'max' || method === 'min')) {
      return expr.call(expr.fieldAccess(object, method, types.function([array.type], types.number()), false),
        [array], types.number());
    }
    if (method === 'push' && object.type.kind === 'array') {
      return expr.call(expr.fieldAccess(object, 'pushAll', types.function([array.type], types.number()), false),
        [array], types.number());
    }
    return undefined;
  }

  private hasRestParameter(node: ts.NewExpression): boolean {
    const declaration = this.typeChecker.getResolvedSignature(node)?.getDeclaration();
    const last = declaration?.parameters[declaration.parameters.length - 1];
    return !!last?.dotDotDotToken && !declaration!.getSourceFile().isDeclarationFile;
  }

  /** The fields an instance of a class of the program has, in the order JavaScript gives them */
  private instanceFields(instance: ts.Type): Array<{ name: string; type: IRType; absent: boolean }> | undefined {
    const fields: Array<{ name: string; type: IRType; absent: boolean }> = [];
    const visit = (type: ts.Type): boolean => {
      const declaration = type.symbol?.declarations?.find(ts.isClassDeclaration);
      if (!declaration || declaration.getSourceFile().isDeclarationFile) return false;
      for (const base of this.typeChecker.getBaseTypes(type as ts.InterfaceType)) {
        if (base.symbol?.declarations?.some(ts.isClassDeclaration) && !visit(base)) return false;
      }
      const constructor = declaration.members.find(ts.isConstructorDeclaration);
      const own = [
        ...(constructor?.parameters.filter(p => ts.isParameterPropertyDeclaration(p, constructor)) ?? []),
        ...declaration.members.filter(ts.isPropertyDeclaration)
          .filter(m => !m.modifiers?.some(x => x.kind === ts.SyntaxKind.StaticKeyword)),
      ];
      for (const member of own) {
        const name = member.name as ts.Node;
        if (ts.isPrivateIdentifier(name) || !ts.isIdentifier(name)) continue;
        if (fields.some(f => f.name === name.text)) continue;
        // (as the instance has it: T is number in a Box<number>)
        const property = this.typeChecker.getPropertyOfType(instance, name.text);
        const found = property ? this.typeChecker.getTypeOfSymbolAtLocation(property, member) : this.typeChecker.getTypeAtLocation(member);
        const type = this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(found));
        // (and as it is held: a use<T> is, which TypeScript does not tell from a T)
        fields.push({ name: name.text, type: this.declaredOwnership.apply(type, name), absent: this.mayBeAbsent(found) });
      }
      return true;
    };
    return visit(instance) ? fields : undefined;
  }

  /** The classes that extend or implement the declared one, those that add no member left out */
  private classesBelow(declared: ts.Declaration): ts.ClassDeclaration[] {
    return [...new Set([...this.classesWith.values()].flat())].filter(c => this.derivesFrom(c, declared));
  }

  /**
   * The types of the values that Object.values lists of whatever is held as the type: what an object
   * of a class that extends it has too, as only the object knows which it is. Undefined if not known
   */
  private listedTypes(held: ts.Type): IRType[] | undefined {
    const all = (types: readonly ts.Type[]): IRType[] | undefined => {
      const listed = types.map(t => this.listedTypes(t));
      return listed.every(l => !!l) ? listed.flat() as IRType[] : undefined;
    };
    // (a class that may be null converts to itself, as it can be nothing anyway)
    const as = (type: ts.Type): IRType[] => [this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(type)),
      ...(this.mayBeAbsent(type) ? [types.void()] : [])];
    if (held.isUnion()) return all(held.types);
    // (`this` is of the class it is written in, or of one below)
    if (held.flags & ts.TypeFlags.TypeParameter && held.symbol?.declarations?.some(ts.isClassDeclaration)) {
      const constraint = this.typeChecker.getBaseConstraintOfType(held);
      return constraint && constraint !== held ? this.listedTypes(constraint) : undefined;
    }
    if (held.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike |
      ts.TypeFlags.BigIntLike)) return [];
    if (this.isCharacters(held)) return [types.string()];
    if (this.typeChecker.isArrayType(held) || this.typeChecker.isTupleType(held)) {
      return this.typeChecker.getTypeArguments(held as ts.TypeReference).flatMap(as);
    }
    const entry = recordValue(held);
    if (entry) return as(entry);
    const declarations = held.symbol?.declarations ?? [];
    if (held.flags & (ts.TypeFlags.TypeParameter | ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive) ||
        declarations.length === 0) return undefined;
    // (a Map, a Date and the like have no fields of their own)
    if (declarations.some(d => d.getSourceFile().isDeclarationFile)) return [];
    const ofFields = (fields: Array<{ type: IRType; absent: boolean }>) =>
      fields.flatMap(f => [f.type, ...(f.absent ? [types.void()] : [])]);
    const instance = this.instanceFields(held);
    const own = instance ? ofFields(instance) : held.getProperties()
      .filter(p => !(p.flags & ts.SymbolFlags.Method))
      // (an optional field is listed only when it was given a value)
      .flatMap(p => {
        const type = this.typeChecker.getTypeOfSymbolAtLocation(p, p.valueDeclaration ?? declarations[0]);
        const [held, ...absent] = as(p.flags & ts.SymbolFlags.Optional && !this.typeChecker.typeToString(type).includes('null')
          ? this.typeChecker.getNonNullableType(type) : type);
        const name = p.valueDeclaration && ts.getNameOfDeclaration(p.valueDeclaration);
        return [name ? this.declaredOwnership.apply(held, name) : held, ...absent];
      });
    const below = declarations.flatMap(d => this.classesBelow(d))
      .map(c => this.instanceFields(this.typeChecker.getTypeAtLocation(c)));
    return below.every(f => !!f) ? [...own, ...below.flatMap(f => ofFields(f!))] : undefined;
  }

  /** The fields of a value that has them all whatever it was given, and no other, if that is known of it */
  private fieldsAlways(owner: ts.Type, held: IRType): Array<{ name: string; type: IRType }> | undefined {
    if (held.kind === 'struct') return held.fields.some(f => f.optional) ? undefined : held.fields;
    if (held.kind !== 'class' || this.referenceObjects.has(held.name) ||
        owner.symbol?.declarations?.some(d => this.classesBelow(d).length > 0)) return undefined;
    return this.instanceFields(owner);
  }

  /** What Object.values gives an array of, or undefined if that is not known */
  private listedValue(held: ts.Type): IRType | undefined {
    const listed = this.listedTypes(this.typeChecker.getNonNullableType(held));
    if (!listed) return undefined;
    const flat = listed.flatMap(t => t.kind === 'union' ? t.types : [t]);
    const present = flat.filter(t => !isAbsentType(t));
    const heldKey = (t: IRType) => typeKey(t) + (isWeak(t) ? ' use' : '');
    const distinct = present.filter((t, i) => present.findIndex(o => heldKey(o) === heldKey(t)) === i);
    // (nothing is listed, so that it does not matter)
    if (distinct.length === 0) return types.string();
    const value = distinct.length === 1 ? distinct[0] : types.union(distinct);
    return present.length === flat.length ? value : distinct.length === 1 ? optionalOf(value) : types.union([...distinct, types.void()]);
  }

  /** `Array(n)` and `new Array(n)`: an array of a length, rather than of the values given */
  private isArraySized(node: ts.CallExpression | ts.NewExpression): boolean {
    const [only] = node.arguments ?? [];
    return ts.isIdentifier(node.expression) && node.expression.text === 'Array' && node.arguments?.length === 1 &&
      !!(this.typeChecker.getTypeAtLocation(only).flags & ts.TypeFlags.NumberLike) &&
      !!this.symbolOf(node.expression)?.declarations?.every(d => d.getSourceFile().isDeclarationFile);
  }

  /** The n of `{ length: n }` */
  private lengthOnly(node: ts.Expression): ts.Expression | undefined {
    if (!ts.isObjectLiteralExpression(node) || node.properties.length !== 1) return undefined;
    const [only] = node.properties;
    if (only.name?.getText() !== 'length') return undefined;
    return ts.isPropertyAssignment(only) ? only.initializer
      : ts.isShorthandPropertyAssignment(only) ? only.name : undefined;
  }

  private newArray(
    length: ts.Expression, type: IRType, sourceFile: ts.SourceFile, made?: ts.Expression
  ): IRExpr {
    if (type.kind !== 'array' || (type.element.kind === 'primitive' && type.element.type === PrimitiveType.Void)) {
      const filled = made && ts.isPropertyAccessExpression(made.parent) && made.parent.name.text === 'fill' && ts.isCallExpression(made.parent.parent)
        ? made.parent.parent.arguments[0] : undefined;
      const nothing = filled && isAbsentType(this.inferType(filled)) ? filled.getText(sourceFile) : undefined;
      this.unsupported(made ?? length, sourceFile, nothing
        ? `an array filled with ${nothing} has to be declared as one that may hold it: (number | ${nothing})[]`
        : 'say what the array holds: new Array<number>(n), or fill() it');
    }
    const count = this.lowerExpr(length, sourceFile);
    const callee = { ...expr.variable('gs_newArray', 0, types.function([count.type], type)), typeArgs: [type.element] };
    return expr.call(callee as IRExpr, [count], type);
  }

  /**
   * What an array made by length holds. TypeScript calls `Array(3).fill(0)` an any[], as it does what
   * is made from it: the value given to fill() says what is in it
   */
  private madeType(node: ts.Node, seen = new Set<ts.Node>()): IRType | undefined {
    if (seen.has(node)) return undefined;
    seen.add(node);
    if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) return this.madeType(node.expression, seen);
    const step = this.stepHeld(ts.isBindingElement(node) || ts.isVariableDeclaration(node) ? node.name : node);
    if (step) return step;
    const elementOf = (made: IRType | undefined) => made?.kind === 'array' ? made.element : undefined;
    const valueType = (value: ts.Expression): IRType | undefined => {
      const made = this.madeType(value, seen);
      if (made) return made;
      const type = this.typeChecker.getTypeAtLocation(value);
      return isUnknown(type) ? undefined
        : this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(type));
    };
    if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && this.isArraySized(node)) {
      if (node.typeArguments?.length === 1) {
        return types.array(this.lowerTypeNode(node.typeArguments[0], node.getSourceFile()));
      }
      const access = node.parent;
      if (ts.isPropertyAccessExpression(access) && access.name.text === 'fill' && ts.isCallExpression(access.parent) &&
          access.parent.arguments.length > 0) {
        const element = valueType(access.parent.arguments[0]);
        return element && types.array(element);
      }
      const wanted = this.typeChecker.getContextualType(node);
      const converted = wanted && this.convertTsTypeToIRType(wanted);
      return converted?.kind === 'array' && !(converted.element.kind === 'primitive' &&
        converted.element.type === PrimitiveType.Void) ? converted : undefined;
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const { expression: owner, name } = node.expression;
      if (ts.isIdentifier(owner) && owner.text === 'Object' && ['values', 'entries'].includes(name.text) &&
          node.arguments.length === 1) {
        if (this.isUnknownObject(node.arguments[0])) return undefined;
        const value = this.listedValue(this.typeChecker.getTypeAtLocation(node.arguments[0]));
        return value && types.array(name.text === 'values' ? value : { kind: 'tuple', elements: [types.string(), value] } as IRType);
      }
      if (['fill', 'filter', 'slice', 'sort', 'toSorted', 'reverse', 'toReversed'].includes(name.text)) return this.madeType(owner, seen);
      if (name.text === 'map' && node.arguments.length === 1 && this.madeType(owner, new Set(seen))) {
        const mapper = node.arguments[0];
        const element = ts.isArrowFunction(mapper) && !ts.isBlock(mapper.body) ? valueType(mapper.body) : undefined;
        return element && types.array(element);
      }
      if (name.text === 'from' && ts.isIdentifier(owner) && owner.text === 'Array' && node.arguments.length === 2 &&
          this.lengthOnly(node.arguments[0])) {
        const mapper = node.arguments[1];
        if (ts.isArrowFunction(mapper) && !ts.isBlock(mapper.body)) {
          const element = valueType(mapper.body);
          return element && types.array(element);
        }
      }
      return undefined;
    }
    if (ts.isElementAccessExpression(node)) return elementOf(this.madeType(node.expression, seen));
    if (ts.isIdentifier(node)) {
      const declaration = this.typeChecker.getSymbolAtLocation(node)?.valueDeclaration;
      if (declaration && (ts.isBindingElement(declaration) || ts.isParameter(declaration))) return this.madeType(declaration, seen);
      if (!declaration || !ts.isVariableDeclaration(declaration) || declaration.type) return undefined;
      if (declaration.initializer) return this.madeType(declaration.initializer, seen);
      const loop = declaration.parent.parent;
      return ts.isForOfStatement(loop) ? elementOf(this.madeType(loop.expression, seen)) : undefined;
    }
    if (ts.isVariableDeclaration(node) && !node.type) {
      if (ts.isIdentifier(node.name)) return this.madeType(node.name, seen);
      if (node.initializer) return this.madeType(node.initializer, seen);
      const loop = node.parent.parent;
      return ts.isForOfStatement(loop) ? elementOf(this.madeType(loop.expression, seen)) : undefined;
    }
    // [k, v] of an entry
    if (ts.isBindingElement(node) && ts.isArrayBindingPattern(node.parent) && !node.dotDotDotToken) {
      const held = this.madeType(node.parent.parent, seen);
      return held?.kind === 'tuple' && !held.rest ? held.elements[node.parent.elements.indexOf(node)] : elementOf(held);
    }
    // What a function given to an array's method is called with
    if (ts.isParameter(node) && !node.type && (ts.isArrowFunction(node.parent) || ts.isFunctionExpression(node.parent))) {
      const call = node.parent.parent;
      if (!ts.isCallExpression(call) || call.arguments[0] !== node.parent || !ts.isPropertyAccessExpression(call.expression)) return undefined;
      const at = node.parent.parameters.indexOf(node);
      const method = call.expression.name.text;
      const takesElement = method === 'sort' || method === 'toSorted' ? at < 2 : method === 'reduce' ? at === 1
        : at === 0 && ['map', 'filter', 'forEach', 'some', 'every', 'find', 'findIndex', 'flatMap'].includes(method);
      return takesElement ? elementOf(this.madeType(call.expression.expression, seen)) : undefined;
    }
    return undefined;
  }

  private lowerCallExpr(node: ts.CallExpression, sourceFile: ts.SourceFile): IRExpr {
    const step = this.lowerStep(node, sourceFile);
    if (step) return step;
    if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'raw' &&
        ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'String' &&
        this.symbolOf(node.expression.expression)?.declarations?.every(d => d.getSourceFile().isDeclarationFile)) {
      return this.lowerStringRaw(node, sourceFile);
    }
    if (node.expression.kind === ts.SyntaxKind.SuperKeyword) {
      this.unsupported(node, sourceFile, 'super(...) has to be the first statement of a constructor');
    }
    const ownAsked = this.ownPropertyAsked(node);
    if (ownAsked) return this.lowerHas(node, ownAsked[1], ownAsked[0], true, sourceFile);
    // Object.keys(o), Object.values(o) and Object.entries(o)
    if (ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'Object' && node.arguments.length === 1 &&
        ['keys', 'values', 'entries'].includes(node.expression.name.text) &&
        this.symbolOf(node.expression.expression)?.declarations?.every(d => d.getSourceFile().isDeclarationFile)) {
      const which = node.expression.name.text;
      const result = this.inferType(node);
      const members = this.enumMembers(node.arguments[0]);
      if (members && result.kind === 'array') {
        // (a number member is there under its value too, those first and in order)
        const reverse = new Map(members.filter(m => typeof m.value === 'number').map(m => [m.value as number, m.name]));
        const all: Array<[string, string | number]> = [
          ...[...reverse].sort((a, b) => a[0] - b[0]).map(([value, name]): [string, string] => [String(value), name]),
          ...members.map((m): [string, string | number] => [m.name, m.value]),
        ];
        const literal = (v: string | number) => expr.literal(v, typeof v === 'string' ? types.string() : types.number());
        return expr.array(all.map(([key, value]) => which === 'keys' ? literal(key)
          : which === 'values' ? literal(value) : expr.array([literal(key), literal(value)], result.element)), result);
      }
      if (this.isUnknownObject(node.arguments[0])) {
        // (what an object holds under a name may be anything, which is held as an object is)
        const held: IRType = { kind: 'object' };
        const given = which === 'keys' ? result
          : types.array(which === 'values' ? held : { kind: 'tuple', elements: [types.string(), held] } as IRType);
        return this.askObject(node.arguments[0], which as 'keys' | 'values' | 'entries', [], given, sourceFile);
      }
      const given = this.lowerExpr(node.arguments[0], sourceFile);
      // (Object.entries takes a {}, which is how `new C()` written there is lowered)
      const subject = this.instanceFields(this.typeChecker.getTypeAtLocation(node.arguments[0]))
        ? { ...given, type: this.convertTsTypeToIRType(this.typeChecker.getTypeAtLocation(node.arguments[0])) } as IRExpr : given;
      if (subject.type.kind === 'map' && recordValue(this.typeChecker.getTypeAtLocation(node.arguments[0]))) {
        return expr.call(expr.fieldAccess(subject, which, types.function([], result), false), [], result);
      }
      const owner = this.typeChecker.getTypeAtLocation(node.arguments[0]);
      if (result.kind === 'array' && (which === 'keys' || !this.involvesAny(this.typeChecker.getTypeAtLocation(node)) ||
          this.madeType(node))) {
        // An object whose every field is there, and that is of no other class, has those its type says
        const fields = this.fieldsAlways(owner, subject.type);
        if (fields && isRepeatable(node.arguments[0])) {
          return expr.array(fields.map(f => which === 'keys' ? expr.literal(f.name, types.string())
            : which === 'values' ? this.keyedField(subject, f)
            : expr.array([expr.literal(f.name, types.string()), this.keyedField(subject, f)], result.element)), result);
        }
        // Anything else is asked
        const value = result.element.kind === 'tuple' ? result.element.elements[1] : result.element;
        const callee = { ...expr.variable(`gs::${which}Of`, 0, types.function([subject.type], result)),
          ...(which !== 'keys' && { typeArgs: [value] }) };
        return expr.call(callee as IRExpr, [subject], result);
      }
      this.unsupported(node, sourceFile, `Object.${which} needs a map or an object whose fields are known`);
    }
    // Object.fromEntries(pairs) is the map new Map(pairs) is
    if (ts.isPropertyAccessExpression(node.expression) && node.expression.getText(sourceFile) === 'Object.fromEntries' &&
        node.arguments.length === 1 && this.isLibraryCall(node)) {
      // (pairs written out are told what they are: TypeScript takes their keys to be any property name)
      const made = this.typeChecker.getTypeAtLocation(node).getStringIndexType();
      const pairsWanted = made && ts.isArrayLiteralExpression(node.arguments[0])
        ? types.array({ kind: 'tuple', elements: [types.string(), this.convertTsTypeToIRType(made)] } as IRType) : undefined;
      const pairs = this.lowerExpr(node.arguments[0], sourceFile, pairsWanted);
      const [key, value] = pairs.type.kind === 'map' ? [pairs.type.key, pairs.type.value]
        : pairs.type.kind === 'array' && pairs.type.element.kind === 'tuple' ? pairs.type.element.elements
        : [];
      if (!key || key.kind !== 'primitive' || key.type !== PrimitiveType.String) {
        this.unsupported(node, sourceFile, 'Object.fromEntries needs a map or an array of pairs, keyed by strings');
      }
      return expr.new('Map', [pairs], recordOf(key, value));
    }
    // String(x), Number(x) and Boolean(x), and Array.isArray, Array.of and Array.from
    const called = node.expression;
    if (ts.isIdentifier(called) && ['String', 'Number', 'Boolean'].includes(called.text) && node.arguments.length === 1 &&
        this.symbolOf(called)?.declarations?.every(d => d.getSourceFile().isDeclarationFile)) {
      const value = this.lowerExpr(node.arguments[0], sourceFile);
      if (called.text === 'String') return this.convertToString(value);
      const result = called.text === 'Number' ? types.number() : types.boolean();
      const given = this.typeChecker.getTypeAtLocation(node.arguments[0]);
      const isNull = given.isUnion() && given.types.some(t => t.flags & ts.TypeFlags.Null);
      const toNumber = isNull && isOptionalType(value.type) ? 'gs::toNumberOrZero' : 'gs::toNumber';
      const convert = expr.variable(called.text === 'Number' ? toNumber : 'gs::toBoolean', 0, types.function([value.type], result));
      return expr.call(convert, [value], result);
    }
    if (ts.isPropertyAccessExpression(called) && ts.isIdentifier(called.expression) && called.expression.text === 'Array' &&
        this.symbolOf(called.expression)?.declarations?.every(d => d.getSourceFile().isDeclarationFile)) {
      const method = called.name.text;
      if (method === 'isArray' && node.arguments.length === 1) {
        if (this.isHeldAsObject(node.arguments[0])) {
          return this.isA({ ...this.lowerValue(node.arguments[0], sourceFile), type: { kind: 'object' } } as IRExpr, 'Array');
        }
        const union = this.asUnion(node.arguments[0], sourceFile);
        if (union && this.isVariantUnion(union.type)) {
          const tests = union.type.types.filter(t => t.kind === 'array' || t.kind === 'tuple')
            .map(t => this.variantCall('gs_is', union, t, types.boolean()));
          return tests.length === 0 ? expr.literal(false, types.boolean())
            : tests.reduce((all, one) => expr.binary(BinaryOp.Or, all, one, types.boolean()));
        }
        const given = this.typeChecker.getTypeAtLocation(node.arguments[0]);
        return expr.literal(this.typeChecker.isArrayType(given) || this.typeChecker.isTupleType(given), types.boolean());
      }
      const arrayType = this.inferType(node);
      if (method === 'of' && arrayType.kind === 'array') {
        return expr.array(node.arguments.map(a => this.lowerExpr(a, sourceFile)), arrayType);
      }
      if (method === 'from' && arrayType.kind === 'array' && node.arguments.length >= 1) {
        const length = this.lengthOnly(node.arguments[0]);
        if (length) {
          const [, mapper] = node.arguments;
          if (!mapper) return this.newArray(length, types.array(types.number()), sourceFile);
          const places = this.newArray(length, types.array(types.number()), sourceFile);
          const lowered = this.lowerExpr(mapper, sourceFile);
          // (the element there is not yet is one of those places: `auto` for it makes a template of the
          // closure, and clang then loses a closure that it gives)
          if (lowered.kind === 'lambda' && lowered.params[0]) lowered.params[0].type = types.number();
          return expr.call(expr.fieldAccess(places, 'map', types.function([lowered.type], arrayType), false), [lowered], arrayType);
        }
        const source = this.walked(node.arguments[0], this.lowerExpr(node.arguments[0], sourceFile));
        const item = source.type.kind === 'array' ? source.type.element
          : source.type.kind === 'set' || source.type.kind === 'generator' ? source.type.element
          : source.type.kind === 'map' ? { kind: 'tuple', elements: [source.type.key, source.type.value] } as IRType
          : source.type.kind === 'primitive' ? types.string() : undefined;
        if (item) {
          const listType = types.array(item);
          let list: IRExpr = source;
          if (source.type.kind !== 'array') {
            const toArray = { ...expr.variable('gs_toArray', 0, types.function([source.type], listType)), typeArgs: [item] };
            list = expr.call(toArray as IRExpr, [source], listType);
          } else {
            list = expr.call(expr.fieldAccess(source, 'slice', types.function([], listType), false), [], listType);
          }
          if (node.arguments.length === 1) return list;
          const mapper = this.lowerExpr(node.arguments[1], sourceFile);
          return expr.call(expr.fieldAccess(list, 'map', types.function([mapper.type], arrayType), false), [mapper], arrayType);
        }
      }
    }
    // Array(n): n elements, which fill() usually gives their values
    if (ts.isIdentifier(called) && called.text === 'Array' && node.arguments.length === 1 && this.isArraySized(node)) {
      return this.newArray(node.arguments[0], this.inferType(node), sourceFile, node);
    }
    // m.keys(), m.values() and m.entries() of a Map, and s.values() of a Set, give the array of them
    if (ts.isPropertyAccessExpression(called) && node.arguments.length === 0 &&
        ['keys', 'values', 'entries'].includes(called.name.text) &&
        ['Map', 'Set'].includes(this.typeChecker.getTypeAtLocation(called.expression).symbol?.name ?? '')) {
      const owner = this.lowerExpr(called.expression, sourceFile);
      const which = called.name.text;
      const item: IRType | undefined = owner.type.kind === 'map'
        ? (which === 'keys' ? owner.type.key : which === 'values' ? owner.type.value
          : { kind: 'tuple', elements: [owner.type.key, owner.type.value] } as IRType)
        : owner.type.kind === 'set'
          ? (which === 'entries' ? { kind: 'tuple', elements: [owner.type.element, owner.type.element] } as IRType : owner.type.element)
          : undefined;
      if (item && !(ts.isForOfStatement(node.parent) && node.parent.expression === node)) {
        const listType = types.array(item);
        return expr.call(expr.fieldAccess(owner, which, types.function([], listType), false), [], listType);
      }
    }
    // xs.entries(), keys() and values() of an array give the array of them
    if (ts.isPropertyAccessExpression(called) && node.arguments.length === 0 &&
        ['keys', 'values', 'entries'].includes(called.name.text) &&
        this.typeChecker.isArrayType(this.typeChecker.getTypeAtLocation(called.expression))) {
      const owner = this.lowerExpr(called.expression, sourceFile);
      if (owner.type.kind === 'array') {
        const which = called.name.text;
        const item: IRType = which === 'keys' ? types.number() : which === 'values' ? owner.type.element
          : { kind: 'tuple', elements: [types.number(), owner.type.element] };
        const listType = types.array(item);
        return expr.call(expr.fieldAccess(owner, which, types.function([], listType), false), [], listType);
      }
    }
    // Math.max(...xs) and Math.min(...xs): the array is given as it is
    if (ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'Math' && ['max', 'min'].includes(node.expression.name.text) &&
        node.arguments.length === 1 && ts.isSpreadElement(node.arguments[0])) {
      const list = this.lowerExpr(node.arguments[0].expression, sourceFile);
      const callee = this.lowerExpr(node.expression, sourceFile);
      return expr.call(callee, [list], types.number());
    }
    // f?.(x): the call is skipped, and gives nothing, when f is empty
    if (node.questionDotToken) {
      if (!isRepeatable(node.expression)) {
        this.unsupported(node, sourceFile, '?.() needs a variable or a field of the object: name the function first');
      }
      const callee = this.lowerExpr(node.expression, sourceFile);
      const args = this.lowerCallArguments(node, sourceFile);
      const type = this.inferType(node);
      const result = isOptionalType(type) ? presentType(type) : type;
      const present = expr.binary(BinaryOp.Ne, callee, expr.literal(null, types.void()), types.boolean());
      const nothing = result.kind === 'primitive' && result.type === PrimitiveType.Void;
      const whole = nothing ? result : (isOptionalType(type) ? type : optionalOf(result));
      return expr.conditional(
        present, expr.call(callee, args, result),
        expr.literal(null, nothing ? types.void() : whole), whole
      );
    }
    // Promise.resolve, reject, all and the rest are functions of the runtime's
    if (ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'Promise' && this.isLibraryCall(node)) {
      return this.lowerPromiseStatic(node, node.expression.name.text, sourceFile);
    }
    const processCall = this.processMember(node.expression);
    if (processCall) {
      const args = node.arguments.map(a => this.lowerExpr(a, sourceFile));
      return expr.call(processCall, args, (node.expression as ts.PropertyAccessExpression).name.text === 'cwd'
        ? types.string() : types.void());
    }
    // n.toLocaleString() is written as en-US writes it, and there is no other way to ask
    if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'toLocaleString' &&
        this.typeChecker.getTypeAtLocation(node.expression.expression).flags & ts.TypeFlags.NumberLike &&
        (node.arguments.length > 1 ||
          node.arguments.some(a => !ts.isStringLiteralLike(a) || a.text !== 'en-US'))) {
      this.unsupported(node, sourceFile, "toLocaleString() of a number takes no argument, or 'en-US'");
    }
    // Check if this is a method call (obj.method(args) or obj?.method(args))
    if (ts.isPropertyAccessExpression(node.expression) && !this.namespaceMember(node.expression)) {
      const object = this.ofClassValue(node.expression, sourceFile) ?? this.lowerExpr(node.expression.expression, sourceFile);
      const method = node.expression.name.text;
      const optional = this.isSkipped(node.expression, object);  // preserve optional chaining
      if (node.arguments.some(ts.isSpreadElement)) {
        const call = this.lowerSpreadLibraryCall(node, object, method, sourceFile);
        if (call) return call;
      }
      
      // xs.flat(n) is flat() n times over, for as far as there are arrays in arrays
      if (method === 'flat' && object.type.kind === 'array' && node.arguments.length === 1) {
        const depth = node.arguments[0].getText(sourceFile) === 'Infinity' ? Infinity
          : ts.isNumericLiteral(node.arguments[0]) ? Number(node.arguments[0].text)
          : this.unsupported(node, sourceFile, 'write the depth of flat() as a number, or Infinity');
        let flat: IRExpr = object;
        for (let i = 0; i < depth && flat.type.kind === 'array' && flat.type.element.kind === 'array'; i++) {
          const type: IRType = flat.type.element;
          flat = expr.call(expr.fieldAccess(flat, 'flat', types.function([], type), false), [], type);
        }
        return flat === object
          ? expr.call(expr.fieldAccess(object, 'slice', types.function([], object.type), false), [], object.type)
          : flat;
      }
      // JSON.stringify(value, null, indent)
      if (method === 'stringify' && node.arguments.length > 1 && this.isLibraryCall(node) &&
          node.expression.expression.getText(sourceFile) === 'JSON') {
        const [value, replacer, indent] = node.arguments;
        if (replacer.kind !== ts.SyntaxKind.NullKeyword && replacer.getText(sourceFile) !== 'undefined') {
          this.unsupported(node, sourceFile, 'a replacer for JSON.stringify is not supported yet: pass null');
        }
        const lowered = [value, ...(indent ? [indent] : [])].map(a => this.lowerExpr(a, sourceFile));
        const callee = expr.variable(indent ? 'gs::JSON::indented' : 'gs::JSON::stringify', 0,
          types.function(lowered.map(a => a.type), types.string()));
        return expr.call(callee, lowered, types.string());
      }

      // Get signature to extract contextual types for callback arguments
      const args = this.lowerCallArguments(node, sourceFile);

      // A method every member of a union has: called on whichever one it holds
      const called = node.expression;
      const callOfUnion = (name: string, type: IRType): IRExpr => {
        const skipped = this.isSkippedUnion(called, object);
        const resultType = skipped ? optionalOf(type) : type;
        // (those of a built-in type are each called as one of that type is)
        const builtIn = object.type.kind === 'union' ? object.type.types.filter(t => !isAbsentType(t) && !['class', 'interface', 'struct'].includes(t.kind)) : [];
        const callee = { ...expr.variable('gs_call', 0, types.function([object.type], resultType)), ...(skipped && { optional: true }),
          ...(builtIn.length > 0 && { typeArgs: builtIn }) } as IRExpr;
        return expr.call(callee, [object, expr.literal(name, types.string()), ...args], resultType);
      };
      // An object of the program's that has no toString of its own
      if (method === 'toString' && args.length === 0 && !optional && ['class', 'interface', 'struct'].includes(object.type.kind) && this.isLibraryCall(node) &&
          this.typeChecker.getTypeAtLocation(node.expression.expression).symbol?.declarations?.every(d => !d.getSourceFile().isDeclarationFile)) {
        return this.convertToString(object);
      }
      const ofUnion = this.isVariantUnion(object.type);
      if (ofUnion && !this.isLibraryCall(node)) return callOfUnion(method, this.inferType(node));

      let type = this.inferType(node);
      if (method === 'fill' && object.type.kind === 'array') type = object.type;
      // the matches of matchAll are read one after another, which an array does as well
      if (method === 'matchAll' && object.type.kind === 'primitive') type = types.array(types.array(types.string()));
      let name = method;
      // (a value of one of several types may be absent too)
      const absentUnion = type.kind === 'union' && type.types.some(isAbsentType) &&
        type.types.filter(t => !isAbsentType(t)).length >= 2;
      if ((isOptionalType(type) || absentUnion || this.isReturnedMissing(node)) && this.isLibraryCall(node)) {
        // get(), pop() and shift() can say there was nothing. Under `!` they give
        // the type's default instead, as reading past the end of an array does
        const canSayNothing =
          (object.type.kind === 'map' && method === 'get') ||
          (object.type.kind === 'array' && (method === 'pop' || method === 'shift')) ||
          ofUnion && ['get', 'pop', 'shift'].includes(method) ||
          (method === 'at' && (object.type.kind === 'array' || object.type.kind === 'union' ||
            object.type.kind === 'primitive' && object.type.type === PrimitiveType.String));
        // (exec and match give the optional itself: the `!` takes the value out of it)
        if ((isAsserted(node) || isDereferenced(node) || this.isSaidThere(node)) && !['exec', 'match'].includes(method)) {
          type = type.kind === 'union' && absentUnion
            ? types.union(type.types.filter(t => !isAbsentType(t))) : presentType(type);
        } else if (canSayNothing) {
          name = `try_${method}`;
        }
      }
      if (ofUnion) return callOfUnion(name, type);
      
      // Convert to regular call with fieldAccess callee (preserves optional flag)
      const memberType = this.inferType(node.expression);
      // A function held in a field is read like any other field, so one that
      // may be absent is unwrapped where the checker knows it is there
      let callee = this.isField(node.expression)
        ? this.lowerExpr(node.expression, sourceFile)
        : expr.fieldAccess(object, name, memberType, optional);
      // a generic method is called with its types spelled out, as a generic function is
      const methodTypeArgs = this.genericCallTypeArguments(node);
      if (methodTypeArgs && ['member', 'memberAccess'].includes((callee as { kind: string }).kind)) callee = { ...callee, typeArgs: methodTypeArgs } as IRExpr;
      const promised = presentType(object.type);
      if (promised.kind === 'promise' && (method === 'catch' || method === 'then' && args.length === 2)) {
        const isNothing = (a: ts.Expression) => a.kind === ts.SyntaxKind.NullKeyword || ts.isIdentifier(a) && a.text === 'undefined';
        const [first, second] = node.arguments;
        // p.then(f, undefined) is p.then(f), and p.then(null, f) is p.catch(f)
        if (second && isNothing(second)) return expr.call(callee, [args[0]], type);
        const catches = method === 'catch' || isNothing(first);
        const given = catches ? args.slice(-1) : args;
        // p.catch(() => null) of a Promise<number> is one of number | null
        const gives = presentType(type);
        const either = gives.kind === 'promise' && gives.resultType.kind === 'union' &&
          typeKey(gives.resultType) !== typeKey(promised.resultType) ? { typeArgs: [gives.resultType] } : undefined;
        const name = catches ? 'catch' : either ? 'thenEither' : 'then';
        return expr.call({ ...expr.fieldAccess(object, name, memberType, optional), ...either } as IRExpr, given, type);
      }
      return expr.call(callee, args, type);
    }
    
    // Regular function call
    let callee = this.lowerExpr(node.expression, sourceFile);
    // A generic function is called with its types spelled out, as C++ would
    // otherwise deduce int where the program says number
    const typeArgs = this.genericCallTypeArguments(node);
    if (typeArgs && callee.kind === 'variable') callee = { ...callee, typeArgs, ...(this.localGeneric(node.expression) && { tagged: true }) } as IRExpr;
    
    // Get signature to extract contextual types for callback arguments
    const args = this.lowerCallArguments(node, sourceFile);
    
    // (id(null) gives the null it was given, and not nothing at all, as a void function does)
    const type = typeArgs && isNothing(this.typeChecker.getTypeAtLocation(node)) ? neverThere() : this.inferType(node);

    return expr.call(callee, args, type);
  }

  private getBinaryOp(node: ts.BinaryExpression, sourceFile: ts.SourceFile): BinaryOp {
    switch (node.operatorToken.kind) {
      case ts.SyntaxKind.PlusToken: return BinaryOp.Add;
      case ts.SyntaxKind.MinusToken: return BinaryOp.Sub;
      case ts.SyntaxKind.AsteriskToken: return BinaryOp.Mul;
      case ts.SyntaxKind.SlashToken: return BinaryOp.Div;
      case ts.SyntaxKind.PercentToken: return BinaryOp.Mod;
      case ts.SyntaxKind.AsteriskAsteriskToken: return BinaryOp.Pow;
      case ts.SyntaxKind.InstanceOfKeyword: return BinaryOp.InstanceOf;
      case ts.SyntaxKind.AmpersandToken: return BinaryOp.BitAnd;
      case ts.SyntaxKind.BarToken: return BinaryOp.BitOr;
      case ts.SyntaxKind.CaretToken: return BinaryOp.BitXor;
      case ts.SyntaxKind.LessThanLessThanToken: return BinaryOp.Shl;
      case ts.SyntaxKind.GreaterThanGreaterThanToken: return BinaryOp.Shr;
      case ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken: return BinaryOp.UShr;
      case ts.SyntaxKind.EqualsEqualsEqualsToken: return BinaryOp.Eq;
      case ts.SyntaxKind.ExclamationEqualsEqualsToken: return BinaryOp.Ne;
      case ts.SyntaxKind.LessThanToken: return BinaryOp.Lt;
      case ts.SyntaxKind.LessThanEqualsToken: return BinaryOp.Le;
      case ts.SyntaxKind.GreaterThanToken: return BinaryOp.Gt;
      case ts.SyntaxKind.GreaterThanEqualsToken: return BinaryOp.Ge;
      case ts.SyntaxKind.AmpersandAmpersandToken: return BinaryOp.And;
      case ts.SyntaxKind.BarBarToken: return BinaryOp.Or;
      case ts.SyntaxKind.QuestionQuestionToken: return BinaryOp.Coalesce;
      case ts.SyntaxKind.EqualsToken: return BinaryOp.Assign; // Assignment operator
      default:
        return this.unsupported(
          node, sourceFile, `the ${node.operatorToken.getText(sourceFile)} operator is not supported yet`
        );
    }
  }

  private getUnaryOp(node: ts.PrefixUnaryExpression, sourceFile: ts.SourceFile): UnaryOp {
    switch (node.operator) {
      case ts.SyntaxKind.MinusToken: return UnaryOp.Neg;
      case ts.SyntaxKind.ExclamationToken: return UnaryOp.Not;
      case ts.SyntaxKind.PlusToken: return UnaryOp.Plus;
      case ts.SyntaxKind.TildeToken: return UnaryOp.BitNot;
      default: return this.unsupported(node, sourceFile);
    }
  }

  /** The type an array is declared to hold */
  private lowerElementType(typeNode: ts.TypeNode, sourceFile: ts.SourceFile): IRType {
    return isNothing(this.typeChecker.getTypeFromTypeNode(typeNode)) ? neverThere() : this.lowerTypeNode(typeNode, sourceFile);
  }

  private lowerTypeNode(typeNode: ts.TypeNode | undefined, sourceFile: ts.SourceFile): IRType {
    if (!typeNode) return types.void();

    // `this` as a return type: the class the method is written in
    if (typeNode.kind === ts.SyntaxKind.ThisType) {
      const owner = ts.findAncestor(typeNode.parent, ts.isClassDeclaration);
      if (owner?.name) {
        const typeArgs = owner.typeParameters?.map(p => ({ kind: 'typeParam', name: p.name.text }) as IRType);
        return { ...types.class(owner.name.text, Ownership.Own), ...(typeArgs && { typeArgs }) } as IRType;
      }
    }

    // keyof T is one of the names of T's fields
    if (ts.isTypeOperatorNode(typeNode) && typeNode.operator === ts.SyntaxKind.KeyOfKeyword) {
      return types.string();
    }

    // readonly T[] is T[]
    if (ts.isTypeOperatorNode(typeNode) && typeNode.operator === ts.SyntaxKind.ReadonlyKeyword) {
      return this.lowerTypeNode(typeNode.type, sourceFile);
    }
    // {} is an object with nothing in it
    if (ts.isTypeLiteralNode(typeNode) && typeNode.members.length === 0) return types.struct([]);

    // { [key: string]: T } and Record<string, T> are maps
    if (ts.isTypeLiteralNode(typeNode) && typeNode.members.length === 1 && ts.isIndexSignatureDeclaration(typeNode.members[0])) {
      const signature = typeNode.members[0];
      const key = this.lowerTypeNode(signature.parameters[0]?.type, sourceFile);
      return recordOf(key, this.lowerTypeNode(signature.type, sourceFile));
    }
    if (ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName) && typeNode.typeName.text === 'Record' &&
        typeNode.typeArguments?.length === 2) {
      const key = this.lowerTypeNode(typeNode.typeArguments[0], sourceFile);
      if (key.kind === 'primitive' && (key.type === PrimitiveType.String || key.type === PrimitiveType.Number)) {
        return recordOf(key, this.lowerTypeNode(typeNode.typeArguments[1], sourceFile));
      }
    }

    // Handle keyword types (number, string, boolean, void)
    switch (typeNode.kind) {
      case ts.SyntaxKind.NumberKeyword:
        return types.number();
      case ts.SyntaxKind.StringKeyword:
        return types.string();
      case ts.SyntaxKind.BigIntKeyword:
        return { kind: 'bigint' };
      case ts.SyntaxKind.BooleanKeyword:
        return types.boolean();
      case ts.SyntaxKind.VoidKeyword:
        return types.void();
      case ts.SyntaxKind.NullKeyword:
        return types.nullable(types.void());
      case ts.SyntaxKind.UndefinedKeyword:
        return types.void();
      case ts.SyntaxKind.ObjectKeyword:
        return { kind: 'object' };
      case ts.SyntaxKind.UnknownKeyword:
        // (what a handler of a rejected promise is given is an Error)
        return ts.isParameter(typeNode.parent) && this.isRejectionReason(typeNode.parent) ? types.void() : { kind: 'object' };
    }

    if (ts.isParenthesizedTypeNode(typeNode)) {
      return this.lowerTypeNode(typeNode.type, sourceFile);
    }

    // `v is string` says a function gives a boolean
    // (`asserts x is T` returns nothing: said to give a boolean, C++ takes it that it always throws)
    if (ts.isTypePredicateNode(typeNode)) return typeNode.assertsModifier ? types.void() : types.boolean();

    // 'circle', 42 and true are a string, a number and a boolean that hold one value
    if (ts.isLiteralTypeNode(typeNode)) {
      const literal = typeNode.literal;
      if (ts.isStringLiteralLike(literal)) return types.string();
      if (ts.isNumericLiteral(literal) || ts.isPrefixUnaryExpression(literal)) return types.number();
      if (literal.kind === ts.SyntaxKind.TrueKeyword || literal.kind === ts.SyntaxKind.FalseKeyword) return types.boolean();
      return types.void();
    }

    // Handle union types (A | B)
    if (ts.isUnionTypeNode(typeNode)) {
      const types_arr = typeNode.types.map(t => this.lowerTypeNode(t, sourceFile));
      // A function that may be absent needs no optional: it can be empty itself
      const present = types_arr.filter(t => !isAbsentType(t));
      // (typeof A | typeof B is held as one class, that makes an A or a B)
      if (present.length > 1 && present.every(t => t.kind === 'function' && t.makes)) {
        const makes = this.makesType(this.typeChecker.getNonNullableType(this.typeChecker.getTypeFromTypeNode(typeNode)));
        if (makes) return makes;
      }
      if (present.length === 1 && (present[0].kind === 'function' || present[0].kind === 'object')) return present[0];
      return this.normalizeUnion(types_arr);
    }

    if (ts.isTypeReferenceNode(typeNode)) {
      const name = (this.namespaceMember(typeNode.typeName) ?? typeNode.typeName).getText(sourceFile);
      
      if (name === 'number') return types.number();
      if (name === 'integer') return types.integer();
      if (name === 'integer53') return types.integer53();
      if (name === 'string') return types.string();
      if (name === 'boolean') return types.boolean();
      if (name === 'void') return types.void();

      const runtime = this.typeChecker && this.runtimeType(this.typeChecker.getTypeFromTypeNode(typeNode));
      if (runtime) return runtime;
      if (name === 'Uint8Array' && this.isBytes(this.typeChecker.getTypeFromTypeNode(typeNode))) {
        return types.array(types.number(), Ownership.Value);
      }
      // An enum is the number or string its members stand for
      const named = this.typeChecker?.getSymbolAtLocation(typeNode.typeName);
      // An interface no class implements describes the shape of an object: it is that shape
      const shape = named?.declarations?.find(ts.isInterfaceDeclaration);
      // (an interface that extends others of the program's is the shape of all of them together)
      const extendsOthersOfTheProgram = !shape?.heritageClauses ||
        this.baseDeclarations(shape, ts.SyntaxKind.ExtendsKeyword).length ===
          shape.heritageClauses.reduce((n, c) => n + c.types.length, 0);
      if (shape && !this.nominalInterfaces.has(shape) &&
          !shape.getSourceFile().isDeclarationFile && extendsOthersOfTheProgram) {
        const structural = this.convertTsTypeToIRType(this.typeChecker.getTypeFromTypeNode(typeNode));
        if (structural.kind === 'struct' || structural.kind === 'function') return structural;
      }
      if (named && named.flags & (ts.SymbolFlags.Enum | ts.SymbolFlags.EnumMember)) {
        return this.convertTsTypeToIRType(this.typeChecker.getTypeFromTypeNode(typeNode));
      }

      // Type parameter of a generic function
      const referred = this.typeChecker?.getSymbolAtLocation(typeNode.typeName);
      if (referred && referred.flags & ts.SymbolFlags.TypeParameter && !this.aliasTypeArguments.has(name)) {
        const declared = referred.declarations?.find(ts.isTypeParameterDeclaration);
        const constraint = declared?.constraint ? this.lowerTypeNode(declared.constraint, sourceFile) : undefined;
        return { kind: 'typeParam', name, ...(constraint ? { constraint } : {}) };
      }

      // Type parameter of a generic alias being expanded
      const typeArgument = this.aliasTypeArguments.get(name);
      if (typeArgument) return typeArgument;

      // Ownership wrappers
      if (name === 'own' || name === 'share' || name === 'use') {
        const ownership = name === 'own' ? Ownership.Own :
                         name === 'share' ? Ownership.Share :
                         Ownership.Use;
        
        if (typeNode.typeArguments && typeNode.typeArguments.length > 0) {
          const inner = this.lowerTypeNode(typeNode.typeArguments[0], sourceFile);
          return this.withOwnership(inner, ownership);
        }
      }

      // Array type
      if (name === 'Array' && typeNode.typeArguments) {
        const element = this.lowerElementType(typeNode.typeArguments[0], sourceFile);
        return types.array(element, Ownership.Value);
      }

      if (name === 'TemplateStringsArray') return types.array(types.string(), Ownership.Value);
      if (name === 'RegExp') return { kind: 'regexp' };
      if (name === 'RegExpExecArray' || name === 'RegExpMatchArray') return types.array(types.string());

      if (name === 'ArrayLike' && typeNode.typeArguments?.length === 1 &&
          this.arrayLikeElement(this.typeChecker.getTypeFromTypeNode(typeNode))) {
        return types.array(this.lowerTypeNode(typeNode.typeArguments[0], sourceFile), Ownership.Value);
      }

      // A generator: the sequence a function* gives
      if (['Generator', 'IterableIterator', 'Iterable'].includes(name) && typeNode.typeArguments?.length) {
        const said = this.typeChecker.getTypeFromTypeNode(typeNode);
        const element = this.lowerTypeNode(typeNode.typeArguments[0], sourceFile);
        return this.iterableElement(said) ? { kind: 'generator', element, iterable: true } : this.generatorOf(element, said);
      }
      if (['AsyncGenerator', 'AsyncIterableIterator', 'AsyncIterable'].includes(name) && typeNode.typeArguments?.length) {
        return { kind: 'generator', element: this.lowerTypeNode(typeNode.typeArguments[0], sourceFile), async: true };
      }

      // Promise type
      if (name === 'Promise' && typeNode.typeArguments) {
        const resultType = this.lowerTypeNode(typeNode.typeArguments[0], sourceFile);
        return types.promise(resultType);
      }

      // Map type
      if (name === 'Map' && typeNode.typeArguments && typeNode.typeArguments.length === 2) {
        const key = this.lowerTypeNode(typeNode.typeArguments[0], sourceFile);
        const value = this.lowerTypeNode(typeNode.typeArguments[1], sourceFile);
        return types.map(key, value, Ownership.Value);
      }

      // Set type
      if (name === 'Set' && typeNode.typeArguments?.length === 1) {
        const element = this.lowerTypeNode(typeNode.typeArguments[0], sourceFile);
        return types.set(element, Ownership.Value);
      }

      const expanded = this.expandTypeAlias(typeNode, sourceFile);
      if (expanded) return expanded;
      // ReturnType<typeof f>, Partial<T> and the library's others: what TypeScript works out that they are
      if (name === 'NodeJS.Timeout' || name === 'NodeJS.Timer') return types.number();
      const alias = named?.declarations?.find(ts.isTypeAliasDeclaration);
      if (alias?.getSourceFile().isDeclarationFile && typeNode.typeArguments?.length) {
        const said = this.typeChecker.getTypeFromTypeNode(typeNode);
        if (!isUnknown(said)) return this.convertTsTypeToIRType(said);
      }
      // Box<number>: a generic class with the types it is given
      if (typeNode.typeArguments?.length && named?.declarations?.some(d =>
          ts.isClassDeclaration(d) || ts.isInterfaceDeclaration(d))) {
        return {
          ...types.class(name, Ownership.Own),
          typeArgs: typeNode.typeArguments.map(a => isNothing(this.typeChecker.getTypeFromTypeNode(a)) ? neverThere() : this.lowerTypeNode(a, sourceFile)),
        } as IRType;
      }
      // (class Box<T = string>, written as Box: what T then is)
      if (named?.declarations?.some(d => ts.isClassDeclaration(d) && !!d.typeParameters?.length && !d.getSourceFile().isDeclarationFile)) {
        return this.convertTsTypeToIRType(this.typeChecker.getTypeFromTypeNode(typeNode));
      }
      return types.class(name, Ownership.Own);
    }

    if (ts.isArrayTypeNode(typeNode)) {
      const element = this.lowerElementType(typeNode.elementType, sourceFile);
      return types.array(element, Ownership.Value);
    }

    if (ts.isTupleTypeNode(typeNode)) {
      const isRest = (e: ts.TypeNode) => ts.isRestTypeNode(e) || (ts.isNamedTupleMember(e) && !!e.dotDotDotToken);
      if (typeNode.elements.some((e, i) => isRest(e) && i !== typeNode.elements.length - 1)) {
        this.unsupported(typeNode, sourceFile, 'a rest element of a tuple has to be the last');
      }
      const hasRest = typeNode.elements.length > 0 && isRest(typeNode.elements[typeNode.elements.length - 1]);
      return {
        kind: 'tuple',
        ...(hasRest && { rest: true }),
        elements: typeNode.elements.map(e => {
          if (isRest(e)) return this.lowerTypeNode(ts.isRestTypeNode(e) ? e.type : (e as ts.NamedTupleMember).type, sourceFile);
          // [number, string?]: the last elements may be left out, and are then empty
          const optional = ts.isOptionalTypeNode(e) || (ts.isNamedTupleMember(e) && !!e.questionToken);
          const inner = ts.isOptionalTypeNode(e) ? e.type : ts.isNamedTupleMember(e) ? e.type : e;
          const lowered = this.lowerTypeNode(inner, sourceFile);
          return optional ? optionalOf(lowered) : lowered;
        }),
      };
    }

    // Function type: (x: number) => number
    if (ts.isFunctionTypeNode(typeNode)) {
      const params = typeNode.parameters.map(p => this.lowerTypeNode(p.type, sourceFile));
      const returnType = this.lowerTypeNode(typeNode.type, sourceFile);
      return this.functionType(params, returnType, typeNode.parameters);
    }

    // Class held as a value: new (x: number) => A, and typeof A
    if (ts.isConstructorTypeNode(typeNode)) {
      const params = typeNode.parameters.map(p => this.lowerTypeNode(p.type, sourceFile));
      return { ...this.functionType(params, this.lowerTypeNode(typeNode.type, sourceFile), typeNode.parameters), makes: true } as IRType;
    }
    if (ts.isTypeQueryNode(typeNode)) {
      const makes = this.makesType(this.typeChecker.getTypeFromTypeNode(typeNode));
      if (makes) return makes;
    }

    // { (x: number): number } and { x: number }: the type TypeScript makes of it
    // { value: T } of a generic alias: each field with what T was given, which TypeScript's
    // type of the literal alone does not say
    if (ts.isTypeLiteralNode(typeNode) && this.aliasTypeArguments.size > 0 &&
        typeNode.members.every(m => ts.isPropertySignature(m) && m.type)) {
      return types.struct((typeNode.members as ts.NodeArray<ts.PropertySignature>).map(member => {
        const type = this.lowerTypeNode(member.type, sourceFile);
        const name = ts.isStringLiteral(member.name) ? member.name.text : member.name.getText(sourceFile);
        const nothing = this.nothingField(this.typeChecker.getTypeAtLocation(member), !!member.questionToken);
        return member.questionToken ? { name, type: optionalOf(type), optional: true, ...nothing } : { name, type, ...nothing };
      }));
    }
    if (ts.isTypeLiteralNode(typeNode) && this.typeChecker) {
      const converted = this.convertTsTypeToIRType(this.typeChecker.getTypeFromTypeNode(typeNode));
      if (converted.kind === 'function' || converted.kind === 'struct') return converted;
    }

    return types.void();
  }

  /**
   * Apply an own<T>, share<T> or use<T> wrapper to the lowered T.
   * Types that hold no references (primitives, functions) are unchanged.
   */
  private withOwnership(type: IRType, ownership: Ownership): IRType {
    switch (type.kind) {
      case 'class':
      case 'interface':
      case 'struct':
      case 'array':
      case 'map':
      case 'set':
        return { ...type, ownership };
      case 'union':
        return { ...type, types: type.types.map(t => this.withOwnership(t, ownership)) };
      case 'nullable':
        return { ...type, inner: this.withOwnership(type.inner, ownership) };
      default:
        return type;
    }
  }

  /**
   * Type aliases are transparent: lower a reference to one as the type it names,
   * so that ownership wrappers behind an alias are not lost.
   * Returns null if the reference is not an alias that can be expanded.
   */
  private expandTypeAlias(typeNode: ts.TypeReferenceNode, sourceFile: ts.SourceFile): IRType | null {
    let symbol = this.typeChecker?.getSymbolAtLocation(typeNode.typeName);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) {
      symbol = this.typeChecker!.getAliasedSymbol(symbol); // follow imports
    }

    const decl = symbol?.declarations?.find(ts.isTypeAliasDeclaration);
    if (!decl || decl.getSourceFile().isDeclarationFile || this.expandingAliases.has(decl)) {
      return null;
    }

    // Lower the arguments in the caller's scope before entering the alias
    const args = (decl.typeParameters ?? []).map((param, i) => {
      const arg = typeNode.typeArguments?.[i];
      return [
        param.name.text,
        arg ? this.lowerTypeNode(arg, sourceFile) : this.lowerTypeNode(param.default, decl.getSourceFile()),
      ] as const;
    });

    const outerArguments = this.aliasTypeArguments;
    this.aliasTypeArguments = new Map(args);
    this.expandingAliases.add(decl);
    const expanded = this.lowerTypeNode(decl.type, decl.getSourceFile());
    this.expandingAliases.delete(decl);
    this.aliasTypeArguments = outerArguments;

    // 'void' means the aliased type has no lowering yet: keep the alias name
    return expanded.kind === 'primitive' && expanded.type === PrimitiveType.Void ? null : expanded;
  }

  /**
   * Normalize a union type to simplify common patterns
   */
  private normalizeUnion(members: IRType[]): IRType {
    // ('up' | 'down' is a string, and so is string | 'up': each alternative is there once)
    const unionTypes: IRType[] = [];
    // (type Pet = Cat | Dog: a Pet | undefined is one of three)
    for (const member of members.flatMap(m => this.isVariantUnion(m) ? m.types : [m])) {
      if (!unionTypes.some(t => typeKey(t) === typeKey(member))) unionTypes.push(member);
    }
    if (unionTypes.length === 1) return unionTypes[0];
    // For now, special handling for T | null and T | undefined
    // Full normalization (flattening, deduplication) can come later
    
    // Check if this is a T | null pattern
    const nonNullTypes = unionTypes.filter(t => 
      !(t.kind === 'nullable' && t.inner.kind === 'primitive' && t.inner.type === PrimitiveType.Void)
    );
    
    const hasNull = unionTypes.length > nonNullTypes.length;
    
    // If T | null, just return T (in GC mode, all objects are nullable by default)
    if (hasNull && nonNullTypes.length === 1) {
      return nonNullTypes[0];
    }
    
    // Otherwise return the full union
    return types.union(unionTypes);
  }

  /** The declared type of a parameter or property, where `?` adds undefined */
  private lowerDeclared(
    node: ts.ParameterDeclaration | ts.PropertyDeclaration | ts.PropertySignature,
    sourceFile: ts.SourceFile
  ): IRType {
    // (a property with no type written takes the one TypeScript gives its initializer)
    const type = !node.type && ts.isPropertyDeclaration(node) && node.initializer
      ? this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(this.typeChecker.getTypeAtLocation(node)))
      : this.lowerTypeNode(node.type, sourceFile);
    if (!node.questionToken) return type;
    // (x?: T is an optional whatever T turns out to be)
    return type.kind === 'typeParam' ? types.union([type, types.void()]) : optionalOf(type);
  }

  private lowerType(decl: ts.VariableDeclaration, sourceFile: ts.SourceFile): IRType {
    if (decl.type) {
      return this.lowerTypeNode(decl.type, sourceFile);
    }

    // Infer from initializer
    if (decl.initializer) {
      // Direct type inference from literal values
      if (ts.isNumericLiteral(decl.initializer)) {
        return types.number();
      }
      if (ts.isStringLiteral(decl.initializer)) {
        return types.string();
      }
      if (decl.initializer.kind === ts.SyntaxKind.TrueKeyword || 
          decl.initializer.kind === ts.SyntaxKind.FalseKeyword) {
        return types.boolean();
      }
      
      // Handle 'new' expressions with explicit type arguments: new Map<K, V>()
      if (ts.isNewExpression(decl.initializer) && decl.initializer.typeArguments) {
        const className = decl.initializer.expression.getText(sourceFile);
        if (className === 'Map' && decl.initializer.typeArguments.length === 2) {
          const keyType = this.lowerTypeNode(decl.initializer.typeArguments[0], sourceFile);
          const valueType = this.lowerTypeNode(decl.initializer.typeArguments[1], sourceFile);
          return types.map(keyType, valueType);
        } else if (className === 'Set' && decl.initializer.typeArguments.length === 1) {
          return types.set(this.lowerTypeNode(decl.initializer.typeArguments[0], sourceFile));
        } else if (className === 'Array' && decl.initializer.typeArguments.length === 1) {
          const elementType = this.lowerElementType(decl.initializer.typeArguments[0], sourceFile);
          return types.array(elementType);
        }
      }
      
      if (this.keepsCaught(decl)) return { kind: 'object' };

      // Use type checker for complex expressions
      const inferred = this.inferType(decl.initializer);
      // A number, string or boolean read through ?. may be absent
      if (this.strictNulls && ts.isOptionalChain(decl.initializer) &&
          this.mayBeAbsent(this.typeChecker.getTypeAtLocation(decl.initializer))) {
        return optionalOf(this.isVariantUnion(inferred) ? inferred : presentType(inferred));
      }
      return inferred;
    }

    return types.void();
  }

  private involvesAny(type: ts.Type): boolean {
    if (type.flags & ts.TypeFlags.Any) return true;
    if (this.typeChecker.isTupleType(type)) {
      return this.typeChecker.getTypeArguments(type as ts.TypeReference).some(t => this.involvesAny(t));
    }
    return this.typeChecker.isArrayType(type) &&
      this.involvesAny(this.typeChecker.getTypeArguments(type as ts.TypeReference)[0]);
  }

  private inferType(node: ts.Node): IRType {
    const tsType = this.typeChecker.getTypeAtLocation(node);
    if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
      const step = this.stepOf(node) ?? this.stepHeld(node);
      if (step) return step;
    }
    if (this.involvesAny(tsType)) {
      const made = this.madeType(node);
      if (made) return made;
    }
    // (what a catch clause holds is an Error, whatever its type says)
    if (tsType.flags & ts.TypeFlags.Unknown && ts.isIdentifier(node) && this.isCaught(this.symbolOf(node)?.valueDeclaration)) return types.void();
    // Create a fresh visited set for each top-level type conversion
    const inferred = this.convertTsTypeToIRType(tsType, new Set());
    // The checker erases own<>, share<> and use<>: take them from declarations
    return this.declaredOwnership.apply(inferred, node);
  }

  
  /** What Promise.allSettled gives: an entry of it, or all of them, which TypeScript may call a tuple */
  private settledResult(tsType: ts.Type, visited: Set<ts.Type>): IRType | undefined {
    const isEntry = (t: ts.Type) => ['PromiseFulfilledResult', 'PromiseRejectedResult'].includes(t.symbol?.name ?? '') &&
      !!t.symbol.declarations?.some(d => d.getSourceFile().isDeclarationFile);
    const members = tsType.isUnion() ? tsType.types : [tsType];
    if (members.every(isEntry)) {
      const fulfilled = members.find(m => m.symbol.name === 'PromiseFulfilledResult');
      const [given] = fulfilled ? this.typeChecker.getTypeArguments(fulfilled as ts.TypeReference) : [];
      const value = given ? this.convertTsTypeToIRType(given, visited) : types.void();
      return this.settledOf(value);
    }
    if (this.typeChecker.isTupleType(tsType)) {
      const parts = this.typeChecker.getTypeArguments(tsType as ts.TypeReference);
      if (parts.length && parts.every(p => (p.isUnion() ? p.types : [p]).every(isEntry))) {
        return types.array(this.settledResult(parts[0], visited)!, Ownership.Value);
      }
    }
    return undefined;
  }

  /**
   * FileStat, HttpResponse and HttpOptions as runtime.d.ts declares them are structs of the runtime's.
   * A program's own type of the same name is not.
   */
  private runtimeType(type: ts.Type, visited: Set<ts.Type> = new Set()): IRType | undefined {
    const symbol = type.symbol;
    const cpp = symbol && {
      FileStat: 'gs::FileInfo', HttpResponse: 'gs::http::HttpResponse', HttpOptions: 'gs::http::HttpOptions',
    }[symbol.name];
    const ofRuntime = cpp && symbol.declarations?.every(d =>
      d.getSourceFile().isDeclarationFile && d.getSourceFile().fileName.endsWith('/types/runtime.d.ts'));
    if (!ofRuntime) return undefined;
    const fields = type.getProperties().map(property => ({
      name: property.getName(),
      type: this.convertTsTypeToIRType(this.typeChecker.getTypeOfSymbol(property), visited),
      ...(property.flags & ts.SymbolFlags.Optional && { optional: true }),
    }));
    return { ...types.struct(fields), runtime: cpp } as IRType;
  }

  private convertTsTypeToIRType(tsType: ts.Type, visited: Set<ts.Type> = new Set()): IRType {
    // (what awaiting a T gives, in a generic function, is the T)
    if (tsType.aliasSymbol?.name === 'Awaited' && tsType.aliasTypeArguments?.length === 1) {
      return this.convertTsTypeToIRType(tsType.aliasTypeArguments[0], visited);
    }
    // (what setTimeout gives is an object to Node's typings, and a number to the runtime, as in a browser)
    if (isTimer(tsType)) return types.number();
    const step = this.stepType(tsType);
    if (step) return step;
    const settled = this.settledResult(tsType, visited);
    if (settled) return settled;
    const runtime = this.runtimeType(tsType, visited);
    if (runtime) return runtime;
    if (tsType.symbol?.name === 'Uint8Array' && this.isBytes(tsType)) return types.array(types.number());
    const listed = tsType.symbol?.name === 'ArrayLike' && this.arrayLikeElement(tsType);
    if (listed) return types.array(this.convertTsTypeToIRType(listed, visited));

    // Check for custom GoodScript types by name FIRST
    const typeName = this.typeChecker.typeToString(tsType);
    if (typeName === 'integer') {
      return types.integer();
    }
    if (typeName === 'integer53') {
      return types.integer53();
    }
    
    // `this`, as a method that returns it is inferred to give, is the class with its type parameters
    // (it is a type parameter too, but not one anyone declared)
    if (tsType.flags & ts.TypeFlags.TypeParameter && (tsType as ts.TypeParameter & { isThisType?: boolean }).isThisType) {
      const own = tsType.getConstraint();
      if (own) return this.convertTsTypeToIRType(own, visited);
    }
    // A class held as a value (or one of several classes)
    if (tsType.flags & (ts.TypeFlags.Object | ts.TypeFlags.Union) && !visited.has(tsType) && tsType.getConstructSignatures().length > 0) {
      const makes = this.makesType(tsType, new Set([...visited, tsType]));
      if (makes) return makes;
    }
    // An enum is the number or string its members stand for
    if (tsType.flags & ts.TypeFlags.EnumLike) {
      const members = tsType.isUnion() ? tsType.types : [tsType];
      if (members.every(m => m.flags & ts.TypeFlags.StringLike)) return types.string();
      return types.number();
    }
    // NonNullable<T>, which is T & {}, is held as a T is
    if (tsType.isIntersection()) {
      const said = tsType.types.filter(t => !(t.flags & ts.TypeFlags.Object && t.getProperties().length === 0));
      if (said.length === 1 && said[0].flags & ts.TypeFlags.TypeParameter) return this.convertTsTypeToIRType(said[0], visited);
    }
    if (tsType.flags & ts.TypeFlags.TypeParameter &&
        tsType.symbol?.declarations?.some(ts.isTypeParameterDeclaration)) {
      const bound = tsType.getConstraint();
      return {
        kind: 'typeParam',
        name: tsType.symbol.name,
        ...(bound ? { constraint: this.convertTsTypeToIRType(bound, visited) } : {}),
      };
    }

    if (tsType.flags & (ts.TypeFlags.NonPrimitive | ts.TypeFlags.Unknown)) return { kind: 'object' };

    // Check primitive types AFTER custom types
    if (tsType.flags & (ts.TypeFlags.Number | ts.TypeFlags.NumberLiteral)) {
      return types.number();
    }
    if (tsType.flags & (ts.TypeFlags.String | ts.TypeFlags.StringLiteral)) {
      return types.string();
    }
    if (tsType.flags & ts.TypeFlags.BooleanLiteral) {
      return types.boolean();
    }
    if (tsType.flags & ts.TypeFlags.BigIntLike) {
      return { kind: 'bigint' };
    }
    if (tsType.flags & ts.TypeFlags.Boolean) {
      return types.boolean();
    }
    if (tsType.flags & ts.TypeFlags.Void) {
      return types.void();
    }
    if (tsType.flags & ts.TypeFlags.Undefined) {
      return types.void(); // Treat undefined as void in IR
    }
    if (tsType.flags & ts.TypeFlags.Null) {
      return types.void(); // Treat null as void in IR (will be enhanced with ownership system)
    }
    
    // T | null and T | undefined: an optional for a primitive T, and for
    // anything else just T, whose references can be null
    if (tsType.isUnion() && this.mayBeAbsent(tsType)) {
      const present = this.typeChecker.getNonNullableType(tsType);
      if (present !== tsType) {
        return optionalOf(this.convertTsTypeToIRType(present, visited));
      }
    }
    
    // `load().catch(() => [])` is a number[] | never[]
    if (tsType.isUnion() && tsType.types.length === 2 && tsType.types.every(t => this.typeChecker.isArrayType(t))) {
      const holding = tsType.types.filter(t => !((this.typeChecker.getTypeArguments(t as ts.TypeReference)[0]?.flags ?? 0) & ts.TypeFlags.Never));
      if (holding.length === 1) return this.convertTsTypeToIRType(holding[0], visited);
    }

    const joined = this.joinedType(tsType, visited);
    if (joined) return joined;

    // A union of several types: each alternative once ('a' | 'b' is a string, and so is string)
    if (tsType.isUnion() && !(tsType.flags & ts.TypeFlags.BooleanLike) && this.isPlainUnion(tsType)) {
      // (a union that contains itself, through some object, is cut where it comes round)
      if (this.convertingUnions.has(tsType)) return types.void();
      this.convertingUnions.add(tsType);
      try {
        const alternatives: IRType[] = [];
        for (const member of tsType.types) {
          const converted = this.convertTsTypeToIRType(member, visited);
          if (!alternatives.some(t => typeKey(t) === typeKey(converted))) alternatives.push(converted);
        }
        return alternatives.length === 1 ? alternatives[0] : types.union(alternatives);
      } finally {
        this.convertingUnions.delete(tsType);
      }
    }

    // Cycle detection for STRUCTURAL types only (functions, objects, etc.)
    if (visited.has(tsType)) {
      return types.void(); // Break cycles
    }
    visited.add(tsType);
    // (only what contains it comes round to it: a second field of the same type is no cycle)
    try {
      return this.convertStructuralType(tsType, visited);
    } finally {
      visited.delete(tsType);
    }
  }

  /**
   * The properties of { ...p, x: 1 } in the order the object gets them, which is that of console.log and
   * Object.keys: those of p, each where it was first, and then x. (TypeScript lists x first)
   */
  private inWrittenOrder(type: ts.Type, properties: readonly ts.Symbol[]): readonly ts.Symbol[] {
    const made = type.symbol?.declarations?.[0];
    if (made && ts.isBindingElement(made) && made.dotDotDotToken && ts.isObjectBindingPattern(made.parent)) {
      // { a, ...rest }: what is left of an object is in the order of that object
      const whole = this.typeChecker.getTypeAtLocation(made.parent);
      const order = this.inWrittenOrder(whole, whole.getProperties()).map(p => p.name);
      return [...properties].sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
    }
    const literal = type.symbol?.flags & ts.SymbolFlags.ObjectLiteral ? made : undefined;
    if (!literal || !ts.isObjectLiteralExpression(literal) || !literal.properties.some(ts.isSpreadAssignment)) return properties;
    const names = new Set(literal.properties.flatMap(property => {
      if (!ts.isSpreadAssignment(property)) return property.name ? [this.typeChecker.getSymbolAtLocation(property.name)?.name ?? property.name.getText()] : [];
      const spread = this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(property.expression));
      return (spread.isUnion() ? spread.types : [spread]).flatMap(t => this.inWrittenOrder(t, t.getProperties()).map(p => p.name));
    }));
    const place = new Map([...names].map((name, i) => [name, i]));
    return [...properties].sort((a, b) => (place.get(a.name) ?? names.size) - (place.get(b.name) ?? names.size));
  }

  /** What a field of one of several literals that meet holds in all of them, where it is given its value */
  private joinedValue(value: ts.Expression): IRType | undefined {
    if (!ts.isPropertyAssignment(value.parent) || !this.joined.has(value.parent.parent)) return undefined;
    const owner = this.joinedType(this.typeChecker.getTypeAtLocation(value.parent.parent), new Set());
    const name = value.parent.name;
    const key = ts.isStringLiteral(name) || ts.isNumericLiteral(name) ? name.text : name.getText();
    return owner?.kind === 'struct' ? owner.fields.find(f => f.name === key)?.type : undefined;
  }

  /** How a field is held of an object that is one of several literals */
  private joinedField(name: ts.Node): IRType | undefined {
    const access = ts.isPropertyAccessExpression(name) ? name : ts.isPropertyAccessExpression(name.parent) && name.parent.name === name ? name.parent : undefined;
    if (!access || this.joined.size === 0) return undefined;
    const owner = this.joinedType(this.typeChecker.getNonNullableType(this.typeChecker.getTypeAtLocation(access.expression)), new Set());
    return owner?.kind === 'struct' ? owner.fields.find(f => f.name === access.name.text)?.type : undefined;
  }

  /** The one type of the object literals that meet where a value of this type is made, or of one of them */
  private joinedType(tsType: ts.Type, visited: Set<ts.Type>): IRType | undefined {
    if (this.joined.size === 0) return undefined;
    const literals = (tsType.isUnion() ? tsType.types : [tsType]).map(t => {
      const [made, ...others] = t.symbol?.declarations ?? [];
      return made && others.length === 0 && t.symbol.flags & ts.SymbolFlags.ObjectLiteral ? this.joined.get(made) : undefined;
    });
    const [group] = literals;
    if (!group || !literals.every(l => l === group)) return undefined;

    const shapes = group.map(l => {
      const type = this.typeChecker.getTypeAtLocation(l);
      return this.inWrittenOrder(type, type.getProperties());
    });
    // (in an order that is that of each, where there is one)
    const names: string[] = [];
    for (const shape of shapes) {
      shape.forEach((property, i) => {
        if (names.includes(property.name)) return;
        const next = shape.slice(i + 1).find(p => names.includes(p.name));
        names.splice(next ? names.indexOf(next.name) : names.length, 0, property.name);
      });
    }
    return types.struct(names.map(name => {
      const given = shapes.flatMap(shape => shape.filter(p => p.name === name));
      const held = given.map(p => this.typeChecker.getTypeOfSymbol(p));
      const optional = given.length < shapes.length || given.some(p => p.flags & ts.SymbolFlags.Optional);
      const alternatives: IRType[] = [];
      for (const type of held.flatMap(t => t.isUnion() && !(t.flags & ts.TypeFlags.Boolean) && !this.joinedType(t, visited) ? t.types : [t])) {
        const converted = this.convertTsTypeToIRType(type, visited);
        if (!alternatives.some(t => typeKey(t) === typeKey(converted))) alternatives.push(converted);
      }
      const present = alternatives.filter(t => !isAbsentType(t));
      const one = present.length === 0 ? types.void() : present.length === 1 ? present[0] : types.union(present);
      const absent = optional || present.length < alternatives.length;
      const told = held.map(t => this.nothingField(t, optional).nothing).find(n => n);
      return { name, type: absent && present.length > 0 ? optionalOf(one) : one, ...(optional && { optional: true }), ...(told && { nothing: told }) };
    }));
  }

  /**
   * Does a closure give others, which C++ has a type of its own for each of: to something that keeps
   * them, as `xs.map(x => () => x)` does, or one of several? (`a => b => a + b` can stay as it is)
   */
  private givesFunctions(node: Closure): boolean {
    if (!node.body || ts.isFunctionDeclaration(node)) return false;
    const signature = this.typeChecker.getSignatureFromDeclaration(node);
    const given = signature && this.typeChecker.getReturnTypeOfSignature(signature);
    if (!given || given.getCallSignatures().length === 0) return false;
    let place: ts.Node = node;
    while (ts.isParenthesizedExpression(place.parent)) place = place.parent;
    if (ts.isCallExpression(place.parent) && place.parent.expression !== place) return true;
    const returned: ts.Expression[] = [];
    const visit = (n: ts.Node): void => {
      if (ts.isReturnStatement(n) && n.expression) returned.push(n.expression);
      if (!ts.isFunctionLike(n) && !ts.isClassLike(n)) ts.forEachChild(n, visit);
    };
    if (ts.isBlock(node.body)) visit(node.body);
    else returned.push(node.body);
    const isOne = (e: ts.Expression): boolean => ts.isParenthesizedExpression(e) ? isOne(e.expression) : !ts.isConditionalExpression(e);
    return returned.length > 1 || !returned.every(isOne);
  }

  /** A function's type, with room for nothing in the parameters that a call may leave out */
  private functionType(params: IRType[], returnType: IRType, declared: ReadonlyArray<ts.Declaration | undefined>): IRType {
    const isOptional = (p: ts.Declaration | undefined) => !!p && ts.isParameter(p) && (!!p.questionToken || !!p.initializer) &&
      !p.getSourceFile().isDeclarationFile;
    const required = params.reduce((count, _, i) => isOptional(declared[i]) ? count : i + 1, 0);
    if (!this.strictNulls || required === params.length) return types.function(params, returnType);
    return { kind: 'function', params: params.map((p, i) => i < required ? p : optionalOf(p)), returnType, required };
  }

  private convertStructuralType(tsType: ts.Type, visited: Set<ts.Type>): IRType {
    // Check for function types (call signatures)
    const callSignatures = tsType.getCallSignatures();
    if (callSignatures && callSignatures.length > 0) {
      const signature = callSignatures[0];
      const params = signature.getParameters().map(param => {
        const paramType = this.typeChecker.getTypeOfSymbolAtLocation(param, param.valueDeclaration!);
        return this.convertTsTypeToIRType(paramType, visited);
      });
      const tsReturnType = signature.getReturnType();
      const returnType = this.convertTsTypeToIRType(tsReturnType, visited);
      return this.functionType(params, returnType, signature.getParameters().map(p => p.valueDeclaration));
    }
    
    // Check for Promise types (BEFORE general Object check!)
    // This prevents TypeScript from trying to expand Promise's internal types
    if (tsType.symbol?.name === 'TemplateStringsArray') return types.array(types.string());

    if (tsType.symbol && ['Generator', 'IterableIterator', 'AsyncGenerator', 'AsyncIterableIterator'].includes(tsType.symbol.name)) {
      const [element] = (tsType as ts.TypeReference).typeArguments ?? [];
      const held = element ? this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(element), visited) : types.void();
      return tsType.symbol.name.startsWith('Async') ? { kind: 'generator', async: true, element: held } : this.generatorOf(held, tsType);
    }

    const iterated = this.iterableElement(tsType);
    if (iterated) {
      return { kind: 'generator', element: this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(iterated), visited), iterable: true };
    }

    if (tsType.symbol?.name === 'RegExp') return { kind: 'regexp' };
    if (tsType.symbol && ['RegExpExecArray', 'RegExpMatchArray'].includes(tsType.symbol.name)) {
      return types.array(types.string());
    }

    if (tsType.symbol && tsType.symbol.name === 'Promise') {
      const typeArgs = (tsType as ts.TypeReference).typeArguments;
      if (typeArgs && typeArgs.length >= 1) {
        const resultType = this.convertTsTypeToIRType(typeArgs[0], visited);
        return types.promise(resultType);
      }
      return types.promise(types.void());
    }
    
    // A tuple: a fixed list of values of types of their own
    if (this.typeChecker.isTupleType(tsType)) {
      const parts = this.typeChecker.getTypeArguments(tsType as ts.TypeReference);
      const flags = (tsType as ts.TupleTypeReference).target.elementFlags;
      // ['a', 'b'] as const: a list of literals of one type is an array of that type
      if ((tsType as ts.TupleTypeReference).target.readonly && parts.length > 0 &&
          parts.every(t => t.isLiteral() || (t.flags & ts.TypeFlags.BooleanLiteral))) {
        const widened = parts.map(t => this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(t), visited));
        if (widened.every(t => typeKey(t) === typeKey(widened[0]))) return types.array(widened[0]);
      }
      return {
        kind: 'tuple',
        ...(flags.length > 0 && flags[flags.length - 1] & ts.ElementFlags.Rest && { rest: true }),
        elements: parts.map((t, i) => {
          const element = this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(t), visited);
          if (flags[i] & ts.ElementFlags.Rest) return types.array(element, Ownership.Value);
          return flags[i] & ts.ElementFlags.Optional ? optionalOf(presentType(element)) : element;
        }),
      };
    }

    // Check for array types (BEFORE general Object check!)
    if (this.typeChecker.isArrayType(tsType)) {
      const typeArgs = this.typeChecker.getTypeArguments(tsType as ts.TypeReference);
      if (typeArgs && typeArgs.length > 0) {
        if (isNothing(typeArgs[0])) return types.array(neverThere());
        const elementType = this.convertTsTypeToIRType(typeArgs[0], visited);
        return types.array(elementType);
      }
      return types.array(types.void());
    }
    
    // Check for Map types (BEFORE general Object check!)
    if (tsType.symbol && tsType.symbol.name === 'Map') {
      const typeArgs = (tsType as ts.TypeReference).typeArguments;
      if (typeArgs && typeArgs.length >= 2) {
        const keyType = this.convertTsTypeToIRType(typeArgs[0], visited);
        const valueType = this.convertTsTypeToIRType(typeArgs[1], visited);
        return types.map(keyType, valueType);
      }
      return types.map(types.void(), types.void());
    }
    
    if (tsType.symbol && tsType.symbol.name === 'Set') {
      const [element] = (tsType as ts.TypeReference).typeArguments ?? [];
      return types.set(element ? this.convertTsTypeToIRType(element, visited) : types.void());
    }
    
    // Check for class types (BEFORE general Object check!)
    // TypeScript treats class instances as object types, but we need to preserve class semantics
    if (tsType.symbol && ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'Date'].includes(tsType.symbol.name) &&
        (tsType.symbol.getDeclarations() ?? []).every(d => d.getSourceFile().isDeclarationFile)) {
      return types.class(tsType.symbol.name, Ownership.Own);
    }
    if (tsType.symbol) {
      const declarations = tsType.symbol.getDeclarations();
      if (declarations && declarations.length > 0) {
        // (a class of the program that has the name of one of the browser's, such as Node, is the program's)
        const decl = declarations.find(d => !d.getSourceFile().isDeclarationFile) ?? declarations[0];
        if (decl.getSourceFile().isDeclarationFile && this.programClassNames.has(tsType.symbol.name) &&
            declarations.every(d => d.getSourceFile().isDeclarationFile)) {
          return types.class(tsType.symbol.name, Ownership.Own);
        }
        if (ts.isClassDeclaration(decl) ||
            (ts.isInterfaceDeclaration(decl) && this.nominalInterfaces.has(decl))) {
          const className = tsType.symbol.name;
          // Default to 'own' ownership for class instances created with 'new'
          const given = this.typeChecker.isArrayType(tsType) ? [] : ((tsType as ts.TypeReference).typeArguments ?? []);
          const generic = decl.typeParameters?.length && given.length > 0;
          return generic
            ? { ...types.class(className, Ownership.Own), typeArgs: given.map(t => this.typeGiven(t, visited)) } as IRType
            : types.class(className, Ownership.Own);
        }
      }
    }
    
    // Check for object types (struct) - after arrays, maps, and classes!
    if (tsType.flags & ts.TypeFlags.Object) {
      try {
        // getProperties() can cause stack overflow on complex library types
        const properties = this.inWrittenOrder(tsType, tsType.getProperties().filter(p => !isOnlyOfOthers(tsType, p)));
        
        // If there are too many properties, it's likely a complex library type we can't handle
        // Skip it and return void to avoid stack overflow in TypeScript's type checker
        if (properties.length > 50) {
          return types.void();
        }
        
        // { [key: string]: T } is a map
        const indexed = this.typeChecker.getIndexInfoOfType(tsType, ts.IndexKind.String);
        // ({ ...record, c: 1 } lists c, and is a record all the same)
        if (indexed && (properties.length === 0 || !!(tsType.symbol?.flags! & ts.SymbolFlags.ObjectLiteral))) {
          return recordOf(types.string(), this.convertTsTypeToIRType(indexed.type, visited));
        }
        const numbered = recordValue(tsType);
        if (numbered && !indexed) return recordOf(types.number(), this.convertTsTypeToIRType(numbered, visited));
        if (properties.length > 0) {
          const fields = properties.map(prop => {
            // (a property made by a spread, of a readonly one, is declared nowhere)
            const propType = prop.valueDeclaration
              ? this.typeChecker.getTypeOfSymbolAtLocation(prop, prop.valueDeclaration)
              : this.typeChecker.getTypeOfSymbol(prop);
            return {
              name: prop.getName(),
              type: this.convertTsTypeToIRType(propType, visited),
              ...(prop.flags & ts.SymbolFlags.Optional && { optional: true }),
              ...this.nothingField(propType, !!(prop.flags & ts.SymbolFlags.Optional)),
            };
          });
          return types.struct(fields);
        }
        if (this.isEmptyObjectType(tsType)) return types.struct([]);
      } catch (e) {
        // If we hit a stack overflow or other error during type analysis,
        // just return void rather than crashing
        return types.void();
      }
    }
    
    return types.void();
  }

  /**
   * `{}` as the program writes it: an object with nothing in it. (What TypeScript
   * makes of a narrowed unknown is also `{}`, but nothing in the program declares that.)
   */
  private isEmptyObjectType(type: ts.Type): boolean {
    if (type.getCallSignatures().length > 0 || type.getConstructSignatures().length > 0 ||
        this.typeChecker.getIndexInfosOfType(type).length > 0) return false;
    return !!type.symbol?.declarations?.some(d => !d.getSourceFile().isDeclarationFile &&
      (ts.isObjectLiteralExpression(d) || ts.isTypeLiteralNode(d) || ts.isInterfaceDeclaration(d)));
  }

  private lowerTemplateExpression(node: ts.TemplateExpression | ts.NoSubstitutionTemplateLiteral, sourceFile: ts.SourceFile): IRExpr {
    // No substitution template literal: `plain text`
    if (ts.isNoSubstitutionTemplateLiteral(node)) {
      return expr.literal(node.text, types.string());
    }

    // Template expression with substitutions: `Hello, ${name}!`
    // Build it as a series of string concatenations
    let result: IRExpr = expr.literal(node.head.text, types.string());

    for (const span of node.templateSpans) {
      // Add the expression (convert to string if needed)
      const spanExpr = this.lowerExpr(span.expression, sourceFile);
      const stringExpr = this.convertToString(spanExpr);
      
      // Concatenate: result + expression
      result = expr.binary(BinaryOp.Add, result, stringExpr, types.string());

      // Add the literal text after the expression
      if (span.literal.text) {
        const literalExpr = expr.literal(span.literal.text, types.string());
        result = expr.binary(BinaryOp.Add, result, literalExpr, types.string());
      }
    }

    return result;
  }

  /**
   * tag`a${x}b`: String.raw joins the text as it was written, and a function of
   * the program's is called with the pieces of text as an array, then the values
   */
  private lowerTaggedTemplate(node: ts.TaggedTemplateExpression, sourceFile: ts.SourceFile): IRExpr {
    const template = node.template;
    const pieces = ts.isNoSubstitutionTemplateLiteral(template)
      ? [template]
      : [template.head, ...template.templateSpans.map(s => s.literal)];
    const values = ts.isNoSubstitutionTemplateLiteral(template)
      ? []
      : template.templateSpans.map(s => s.expression);

    const isRaw = ts.isPropertyAccessExpression(node.tag) && node.tag.name.text === 'raw' &&
      ts.isIdentifier(node.tag.expression) && node.tag.expression.text === 'String';
    if (isRaw) {
      let result: IRExpr = expr.literal(this.rawText(pieces[0], sourceFile), types.string());
      values.forEach((value, i) => {
        result = expr.binary(BinaryOp.Add, result, this.convertToString(this.lowerExpr(value, sourceFile)), types.string());
        const text = this.rawText(pieces[i + 1], sourceFile);
        if (text) result = expr.binary(BinaryOp.Add, result, expr.literal(text, types.string()), types.string());
      });
      return result;
    }

    const callee = this.lowerExpr(node.tag, sourceFile);
    const signature = this.typeChecker.getResolvedSignature(node);
    const declaration = signature?.getDeclaration();
    if (!declaration || declaration.getSourceFile().isDeclarationFile) {
      this.unsupported(node, sourceFile, 'only String.raw and functions of the program can tag a template');
    }
    const textType = types.array(types.string());
    const cooked = expr.array(pieces.map(p => expr.literal(p.text, types.string())), textType);
    const written = expr.array(pieces.map(p => expr.literal(this.rawText(p, sourceFile), types.string())), textType);
    const strings = expr.call(
      expr.fieldAccess(cooked, 'withRaw', types.function([textType], textType), false), [written], textType);
    const params = declaration.parameters;
    const rest = params[params.length - 1]?.dotDotDotToken ? params[params.length - 1] : undefined;
    const fixed = (rest ? params.length - 1 : params.length) - 1; // values before a rest parameter
    const lowered = values.map(v => this.lowerExpr(v, sourceFile));
    const args = [strings, ...lowered.slice(0, fixed)];
    if (rest) {
      const element = signature && signature.parameters.length > 0
        ? this.typeChecker.getTypeOfSymbolAtLocation(signature.parameters[signature.parameters.length - 1], node)
        : undefined;
      const restType = element && this.typeChecker.isArrayType(element)
        ? types.array(this.convertTsTypeToIRType(this.typeChecker.getBaseTypeOfLiteralType(
            this.typeChecker.getTypeArguments(element as ts.TypeReference)[0])))
        : types.array(types.number());
      args.push(expr.array(lowered.slice(fixed), restType));
    }
    return expr.call(callee, args, this.inferType(node));
  }

  /**
   * String.raw(strings, ...values): the pieces of strings.raw with the values between
   * them. An array that is spread is handed over whole, and gives a value each.
   */
  private lowerStringRaw(node: ts.CallExpression, sourceFile: ts.SourceFile): IRExpr {
    const [template, ...values] = node.arguments;
    if (!template || ts.isSpreadElement(template)) {
      this.unsupported(node, sourceFile, 'String.raw needs the strings, or an object with `raw`');
    }
    const list = types.array(types.string());
    let raw: IRExpr;
    const written = ts.isObjectLiteralExpression(template) && template.properties.length === 1
      ? template.properties[0] : undefined;
    const given = this.typeChecker.getTypeAtLocation(template);
    if (given.symbol?.name === 'TemplateStringsArray') {
      const strings = this.lowerExpr(template, sourceFile);
      raw = expr.call(expr.fieldAccess(strings, 'rawStrings', types.function([], list), false), [], list);
    } else if (written && ts.isPropertyAssignment(written) && written.name.getText(sourceFile) === 'raw') {
      raw = this.lowerExpr(written.initializer, sourceFile, list);
    } else if (written && ts.isShorthandPropertyAssignment(written) && written.name.text === 'raw') {
      raw = this.lowerExpr(written.name, sourceFile, list);
    } else {
      const property = this.typeChecker.getPropertyOfType(given, 'raw');
      const type = property && this.convertTsTypeToIRType(
        this.typeChecker.getTypeOfSymbolAtLocation(property, template));
      if (!type) this.unsupported(node, sourceFile, 'String.raw needs the strings, or an object with `raw`');
      raw = expr.fieldAccess(this.lowerExpr(template, sourceFile), 'raw', type, false);
    }
    if (raw.type.kind !== 'array' || raw.type.element.kind !== 'primitive' || raw.type.element.type !== PrimitiveType.String) {
      this.unsupported(node, sourceFile, 'String.raw needs `raw` to be an array of strings');
    }
    const lowered = values.map(value => {
      if (!ts.isSpreadElement(value)) return this.convertToString(this.lowerExpr(value, sourceFile));
      const spread = this.lowerExpr(value.expression, sourceFile);
      if (spread.type.kind !== 'array' && !(spread.type.kind === 'tuple' && !spread.type.rest)) {
        this.unsupported(value, sourceFile, 'only an array or a tuple of fixed length can be spread into String.raw');
      }
      return spread;
    });
    const args = [raw, ...lowered];
    const callee = expr.variable('gs_rawText', 0, types.function(args.map(a => a.type), types.string()));
    return expr.call(callee, args, types.string());
  }

  /** The text of a piece of a template as written: `a\n${` is a\n, with the backslash */
  private rawText(piece: ts.TemplateLiteralLikeNode, sourceFile: ts.SourceFile): string {
    const written = piece.getText(sourceFile);
    // (a line of a template ends in \n, however the file ends its lines)
    return written.slice(1, written.endsWith('${') ? -2 : -1).replace(/\r\n?/g, '\n');
  }

  private convertToString(expr: IRExpr): IRExpr {
    const conversion = expr.type.kind === 'tuple' && expr.type.rest ? 'fromRest' : 'from';
    // If already a string, return as-is
    if (expr.type.kind === 'primitive' && expr.type.type === PrimitiveType.String) {
      return expr;
    }

    // For other types, use String::from() to convert
    // This generates gs::String::from(expr) in C++ codegen
    return {
      kind: 'callExpr',
      callee: {
        kind: 'member',
        object: {
          kind: 'variable',
          name: 'String',
          version: 0,
          type: types.void(), // Type doesn't matter for static class reference
        },
        member: conversion,
        type: types.function([expr.type], types.string()),
      },
      args: [expr],
      type: types.string(),
    };
  }
}
