/**
 * IR Type System
 * 
 * Explicitly typed, ownership-aware intermediate representation
 */

// ============================================================================
// Type System
// ============================================================================

export enum Ownership {
  /** Unique ownership - exclusive access */
  Own = 'own',
  /** Shared ownership - reference counted */
  Share = 'share',
  /** Borrowed reference - non-owning pointer */
  Use = 'use',
  /** Stack value - no ownership semantics */
  Value = 'value',
}

export type IRType = 
  | { kind: 'primitive'; type: PrimitiveType }
  | { kind: 'class'; name: string; ownership: Ownership; typeArgs?: IRType[] }
  | { kind: 'interface'; name: string; ownership: Ownership; typeArgs?: IRType[] }
  // (settled marks what Promise.allSettled gives, and step what next() of a generator does, which the runtime has a type for)
  // (an optional field that was left out is not a property of the object; any other is, if it holds null;
  // runtime names a struct the runtime declares, such as what FileSystem.stat gives)
  | { kind: 'struct'; fields: Array<{ name: string; type: IRType; optional?: boolean; nothing?: Nothing }>; ownership: Ownership; settled?: IRType; step?: boolean; runtime?: string }
  | { kind: 'array'; element: IRType; ownership: Ownership }
  // (record marks `{ [key: string]: V }`, held as a Map and written as the object it is)
  | { kind: 'map'; key: IRType; value: IRType; ownership: Ownership; record?: boolean }
  | { kind: 'set'; element: IRType; ownership: Ownership }
  | { kind: 'promise'; resultType: IRType }
  // (required: how many a call has to give, where the rest may be left out)
  // (makes: a class held as a value, which is called to make an instance)
  | { kind: 'function'; params: IRType[]; returnType: IRType; required?: number; makes?: true }
  | { kind: 'union'; types: IRType[] }
  | { kind: 'intersection'; types: IRType[] }
  | { kind: 'typeAlias'; name: string; aliasedType: IRType }
  | { kind: 'nullable'; inner: IRType }
  | { kind: 'tuple'; elements: IRType[]; rest?: boolean }  // rest: the last element is an array of all the values from there on
  | { kind: 'bigint' }  // an integer of any size
  | { kind: 'regexp' }  // a regular expression, a handle like in JavaScript
  | { kind: 'generator'; element: IRType; async?: boolean; iterable?: boolean; returns?: IRType; sends?: IRType }  // what a function* gives: a sequence made as it is read. Or, with iterable, an Iterable<T>: anything that can be walked
  | { kind: 'typeParam'; name: string; constraint?: IRType }  // T inside a generic function
  | { kind: 'object' };  // any object, whatever it is: the type `object`

export enum PrimitiveType {
  Number = 'number',
  Integer = 'integer',
  Integer53 = 'integer53',
  String = 'string',
  Boolean = 'boolean',
  Void = 'void',
  Never = 'never',
}

// ============================================================================
// Source Location Tracking
// ============================================================================

/**
 * Source location for debugging and error reporting
 */
export interface SourceLocation {
  file: string;     // Absolute path to source file
  line: number;     // 1-based line number
  column: number;   // 1-based column number
}

// ============================================================================
// Program Structure
// ============================================================================

export interface IRProgram {
  modules: IRModule[];
}

export interface IRModule {
  path: string;
  declarations: IRDeclaration[];
  imports: IRImport[];
  initStatements?: IRStatement[];  // Top-level statements (executed in main())
  /** Module variables that functions use: declared outside main(), assigned in it */
  globals?: Array<{ name: string; type: IRType }>;
}

export interface IRImport {
  from: string;
  names: Array<{ name: string; alias?: string }>;
}

export interface IRExport {
  name: string;
  declaration?: IRDeclaration;
}

// ============================================================================
// Declarations
// ============================================================================

export type IRDeclaration =
  | IRFunctionDecl
  | IRClassDecl
  | IRInterfaceDecl
  | IRTypeAliasDecl
  | IRConstDecl;

export interface IRConstDecl {
  kind: 'const';
  name: string;
  type: IRType;
  value: IRExpr;
  // the same value as a function's statements hold one, which is what code is generated from
  expression?: IRExpression;
  source?: SourceLocation;
}

export interface IRFunctionDecl {
  kind: 'function';
  name: string;
  params: IRParam[];
  returnType: IRType;
  body: IRFunctionBody | IRBlock;  // AST-level (new) or SSA-level (old, for tests)
  async?: boolean;  // true for async functions
  generator?: boolean;  // is it a function*, rather than one that gives a generator it has?
  typeParams?: IRTypeParam[];
  source?: SourceLocation;
}

/**
 * Function body containing AST-level statements
 * This is an intermediate form before SSA conversion
 */
export interface IRFunctionBody {
  statements: IRStatement[];
}

export interface IRClassDecl {
  kind: 'class';
  name: string;
  fields: IRField[];
  methods: IRMethod[];
  constructor?: IRConstructor;
  extends?: string;
  extendsArgs?: IRType[];  // the types given to a generic base: `extends Base<T>`
  implements?: string[];
  implementsArgs?: IRType[][];  // as extendsArgs, one list for each of implements
  typeParams?: IRTypeParam[];
  source?: SourceLocation;
  errorName?: IRExpression;  // `name = 'X'` of an Error class: the Error's own name, not a field
  plain?: boolean;  // an object type that holds itself, held by reference: it shows as a plain object
}

export interface IRInterfaceDecl {
  kind: 'interface';
  name: string;
  properties: Array<{ name: string; type: IRType; optional?: boolean; location?: SourceLocation }>;
  methods: IRMethodSignature[];
  extends?: string[];
  extendsArgs?: IRType[][];  // one list of types for each of extends
  isNominal?: boolean;  // Part of a hierarchy some class implements: used by reference
  typeParams?: IRTypeParam[];
}

export interface IRTypeAliasDecl {
  kind: 'typeAlias';
  name: string;
  type: IRType;
  typeParams?: IRTypeParam[];
}

// ============================================================================
// Class Members
// ============================================================================

/**
 * What nothing is written as. null and undefined are held as one, so which it was is taken from the
 * TypeScript type: of the value itself, and of what a container holds (its element, its key and its
 * value, or the elements of a tuple). Left out where the type does not say, or says nothing of it
 */
export interface Nothing {
  own?: 'null' | 'undefined';
  of?: Array<Nothing | undefined>;
}

export interface IRField {
  name: string;
  type: IRType;
  initializer?: IRExpression;  // AST-level expression for default value
  isReadonly: boolean;
  isOptional?: boolean;  // Declared with '?': starts out empty
  nothing?: Nothing;
}

export interface IRMethod {
  name: string;
  accessor?: string;  // The property this gets or sets
  params: IRParam[];
  returnType: IRType;
  body: IRFunctionBody;  // AST-level statements (before SSA conversion)
  async?: boolean;  // true for async methods
  generator?: boolean;
  isStatic: boolean;
  typeParams?: IRTypeParam[];  // a generic method
}

export interface IRMethodSignature {
  name: string;
  params: IRParam[];
  returnType: IRType;
}

export interface IRConstructor {
  params: IRParam[];
  superArgs?: IRExpression[];  // Arguments of a leading super(...) call
  /** Parameters given their default before the base class and the fields are made, in this order */
  settled?: Array<{ name: string; value: IRExpression }>;
  body: IRFunctionBody;  // AST-level statements (before SSA conversion)
}

export interface IRParam {
  name: string;
  type: IRType;
  cell?: boolean; // Shared with a closure that may escape
  optional?: boolean; // The caller may leave it out (`p?: T`, or `p = value`)
  caught?: boolean; // The reason a promise was rejected: an Error, which may be of any class derived from it
  settled?: boolean; // It is written to, so that it cannot be a reference to what the caller has
}

/** A variable a closure takes from around it */
export interface IRCapture {
  name: string;
  type: IRType;
  cell?: boolean;
  nestedFunction?: boolean; // The optimizer may move it out of reach
}

export interface IRTypeParam {
  name: string;
  constraint?: IRType;
  default?: IRType;  // `B = number`: what a use may leave out
}

// ============================================================================
// Statements (SSA Form)
// ============================================================================

export interface IRBlock {
  id: number;
  instructions: IRInstruction[];
  terminator: IRTerminator;
}

export type IRInstruction =
  | IRAssign
  | IRCall
  | IRFieldAssign
  | IRIndexAssign
  | IRMemberAssign
  | IRExprStmt;

export interface IRExprStmt {
  kind: 'expr';
  value: IRExpr;
}

export interface IRAssign {
  kind: 'assign';
  target: IRVariable;
  value: IRExpr;
  type: IRType;
  isDeclaration?: boolean;  // True for initial declaration, false/undefined for reassignment
}

export interface IRCall {
  kind: 'call';
  target?: IRVariable; // undefined for void calls
  callee: IRExpr;
  args: IRExpr[];
  type: IRType;
}

export interface IRFieldAssign {
  kind: 'fieldAssign';
  object: IRExpr;
  field: string;
  value: IRExpr;
}

export interface IRIndexAssign {
  kind: 'indexAssign';
  object: IRExpr;
  index: IRExpr;
  value: IRExpr;
}

export interface IRMemberAssign {
  kind: 'memberAssign';
  object: IRExpr;
  member: string;
  value: IRExpr;
}

// ============================================================================
// Control Flow
// ============================================================================

export type IRTerminator =
  | { kind: 'return'; value?: IRExpr }
  | { kind: 'branch'; condition: IRExpr; trueBranch: number; falseBranch: number }
  | { kind: 'jump'; target: number }
  | { kind: 'unreachable' };

// ============================================================================
// Expressions
// ============================================================================

export type IRExpr =
  | IRLiteral
  | IRVariable
  | IRBinary
  | IRUnary
  | IRConditional
  | IRMemberAccess
  | IRIndexAccess
  | IRCallExpr
  | IRMethodCall
  | IRNew
  | IRArrayLiteral
  | IRObjectLiteral
  | IRLambda
  | IRMove
  | IRBorrow
  | IRCast;

export interface IRLiteral {
  kind: 'literal';
  value: number | string | boolean | null;
  type: IRType;
  source?: SourceLocation;
}

export interface IRVariable {
  kind: 'variable';
  name: string;
  ofModule?: boolean; // Declared at the top of a module: a variable or a function
  version: number; // SSA version
  type: IRType;
  typeArgs?: IRType[]; // for a generic function being called
  tagged?: boolean; // that is declared inside another: it is told them by an argument for each
  optional?: boolean; // Reads or calls a member of its first argument, and is skipped where that is absent
  nothing?: Nothing; // for gs::shown
  source?: SourceLocation;
}

export interface IRBinary {
  kind: 'binary';
  op: BinaryOp;
  left: IRExpr;
  right: IRExpr;
  ownWrites?: boolean; // Of an assignment: to a variable no function but its own writes
  inDouble?: boolean; // Of integers, but worked out as doubles
  type: IRType;
  source?: SourceLocation;
}

export interface IRUnary {
  kind: 'unary';
  op: UnaryOp;
  operand: IRExpr;
  inDouble?: boolean; // Of an integer, but worked out as a double
  type: IRType;
  source?: SourceLocation;
}

export interface IRConditional {
  kind: 'conditional';
  condition: IRExpr;
  whenTrue: IRExpr;
  whenFalse: IRExpr;
  type: IRType;
  source?: SourceLocation;
}

export interface IRMemberAccess {
  kind: 'member';
  field?: boolean; // Data, even if its type is a function
  object: IRExpr;
  member: string;
  optional?: boolean;  // true for optional chaining (obj?.field)
  typeArgs?: IRType[];  // the types a generic method is called with
  type: IRType;
  source?: SourceLocation;
}

export interface IRIndexAccess {
  kind: 'index';
  object: IRExpr;
  index: IRExpr;
  type: IRType;
  source?: SourceLocation;
}

export interface IRCallExpr {
  kind: 'callExpr';
  callee: IRExpr;
  args: IRExpr[];
  type: IRType;
  source?: SourceLocation;
}

export interface IRMethodCall {
  kind: 'methodCall';
  object: IRExpr;
  method: string;
  args: IRExpr[];
  type: IRType;
  source?: SourceLocation;
}

export interface IRNew {
  kind: 'new';
  className: string;
  args: IRExpr[];
  type: IRType;
}

export interface IRArrayLiteral {
  kind: 'array';
  elements: IRExpr[];
  type: IRType;
}

export interface IRObjectLiteral {
  kind: 'object';
  properties: Array<{ key: string; value: IRExpr }>;
  type: IRType;
}

export interface IRLambda {
  kind: 'lambda';
  params: IRParam[];
  body: IRFunctionBody;
  captures: IRCapture[]; // Captured variables
  type: IRType; // Function type
  returnType?: IRType; // Only if the arrow function declares one
  async?: boolean;
  generator?: boolean;
  byReference?: boolean; // Stays local, so captures by reference
  capturesThis?: boolean; // May escape and uses `this`
  selfName?: string; // Set if it calls itself
}

/** `value as T` where the value has to be converted to a different class */
export interface IRCast {
  kind: 'cast';
  value: IRExpr;
  type: IRType; // The asserted type
  source?: SourceLocation;
}

export interface IRMove {
  kind: 'move';
  source: IRExpr;
  type: IRType;
}

export interface IRBorrow {
  kind: 'borrow';
  source: IRExpr;
  type: IRType;
}

// ============================================================================
// Operators
// ============================================================================

export enum BinaryOp {
  Add = '+',
  Sub = '-',
  Mul = '*',
  Div = '/',
  Mod = '%',
  Eq = '==',
  Ne = '!=',
  Lt = '<',
  Le = '<=',
  Gt = '>',
  Ge = '>=',
  And = '&&',
  Or = '||',
  Coalesce = '??',
  Pow = '**',
  InstanceOf = 'instanceof',
  BitAnd = '&',
  BitOr = '|',
  BitXor = '^',
  Shl = '<<',
  Shr = '>>',
  UShr = '>>>',
  Assign = '=',
}

export enum UnaryOp {
  Not = '!',
  Neg = '-',
  Plus = '+',
  BitNot = '~',
  Typeof = 'typeof',
  Await = 'await',
  Yield = 'yield',
  PreIncrement = 'pre++',
  PreDecrement = 'pre--',
  PostIncrement = 'post++',
  PostDecrement = 'post--',
}

// ============================================================================
// AST-Level IR (for Phase 2 Analysis)
// ============================================================================

/**
 * AST-level expressions (before lowering to SSA)
 */
export type IRExpression =
  | { kind: 'literal'; value: number | string | boolean | null; type: IRType; location?: { line: number; column: number } }
  // (tagged: a generic function declared inside another, which is told its types by an argument for each)
  | { kind: 'identifier'; name: string; ofModule?: boolean; typeArgs?: IRType[]; tagged?: boolean; optional?: boolean; nothing?: Nothing; type: IRType; location?: { line: number; column: number } }
  | { kind: 'binary'; operator: BinaryOp; left: IRExpression; right: IRExpression; ownWrites?: boolean; inDouble?: boolean; type: IRType; location?: { line: number; column: number } }
  | { kind: 'unary'; operator: UnaryOp; operand: IRExpression; inDouble?: boolean; type: IRType; location?: { line: number; column: number } }
  | { kind: 'call'; callee: IRExpression; arguments: IRExpression[]; type: IRType; location?: { line: number; column: number } }
  | { kind: 'memberAccess'; field?: boolean; object: IRExpression; member: string; optional?: boolean; typeArgs?: IRType[]; type: IRType; location?: { line: number; column: number } }
  | { kind: 'indexAccess'; object: IRExpression; index: IRExpression; type: IRType; location?: { line: number; column: number } }
  | { kind: 'assignment'; left: IRExpression; right: IRExpression; type: IRType; location?: { line: number; column: number } }
  | { kind: 'arrayLiteral'; elements: IRExpression[]; integers?: ReadonlySet<number>; type: IRType; location?: { line: number; column: number } }
  | { kind: 'objectLiteral'; properties: Array<{ key: string; value: IRExpression }>; type: IRType; location?: { line: number; column: number } }
  | { kind: 'newExpression'; className: string; arguments: IRExpression[]; type: IRType; location?: { line: number; column: number } }
  | { kind: 'conditional'; condition: IRExpression; thenExpr: IRExpression; elseExpr: IRExpression; type: IRType; location?: { line: number; column: number } }
  | { kind: 'lambda'; typeParams?: IRTypeParam[]; params: IRParam[]; body: IRFunctionBody; captures: IRCapture[]; byReference?: boolean; capturesThis?: boolean; selfName?: string; returnType?: IRType; async?: boolean; generator?: boolean; type: IRType; location?: { line: number; column: number } }
  | { kind: 'cast'; value: IRExpression; type: IRType; location?: { line: number; column: number } }
  | { kind: 'await'; expression: IRExpression; type: IRType; location?: { line: number; column: number } };

/**
 * AST-level statements (before lowering to SSA)
 */
export type IRStatement =
  | { kind: 'variableDeclaration'; name: string; variableType: IRType; mutable?: boolean; cell?: boolean; holdsItself?: boolean; isWhole?: boolean; atLimit?: boolean; initializer?: IRExpression; location?: { line: number; column: number } }
  | { kind: 'assignment'; target: string; ofModule?: boolean; value: IRExpression; ownWrites?: boolean; location?: { line: number; column: number } }
  | { kind: 'expressionStatement'; expression: IRExpression; location?: { line: number; column: number } }
  | { kind: 'return'; value?: IRExpression; location?: { line: number; column: number } }
  | { kind: 'if'; condition: IRExpression; thenBranch: IRStatement[]; elseBranch?: IRStatement[]; location?: { line: number; column: number } }
  | { kind: 'while'; condition: IRExpression; body: IRStatement[]; location?: { line: number; column: number } }
  // (absent: what a case of an `unknown` asks it, which tells null from undefined)
  | { kind: 'switch'; expression: IRExpression; cases: Array<{ values: IRExpression[] | 'default'; body: IRStatement[]; absent?: 'isNull' | 'isUndefined' }>; location?: { line: number; column: number } }
  | { kind: 'for'; init: IRStatement | null; condition?: IRExpression; increment?: IRExpression; body: IRStatement[]; location?: { line: number; column: number } }
  | { kind: 'for-of'; variable: string; variableType: IRType; iterable: IRExpression; body: IRStatement[]; cell?: boolean; await?: boolean; location?: { line: number; column: number } }
  | { kind: 'break'; label?: string; location?: { line: number; column: number } }
  | { kind: 'continue'; label?: string; location?: { line: number; column: number } }
  | { kind: 'label'; name: string }  // where a labeled break or continue goes to
  | { kind: 'try'; tryBlock: IRStatement[]; catchClause?: { variable: string; variableType: IRType; body: IRStatement[] }; finallyBlock?: IRStatement[]; location?: { line: number; column: number } }
  | { kind: 'throw'; expression: IRExpression; location?: { line: number; column: number } }
  | { kind: 'block'; statements: IRStatement[]; location?: { line: number; column: number } }
  | { kind: 'functionDecl'; name: string; typeParams?: IRTypeParam[]; params: IRParam[]; returnType: IRType; body: IRFunctionBody; async?: boolean; generator?: boolean; byReference?: boolean; captures?: IRCapture[]; recursive?: boolean; usesOuter?: boolean; location?: { line: number; column: number } };

