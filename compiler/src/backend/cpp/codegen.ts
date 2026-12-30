/**
 * C++ Code Generator
 * 
 * IR → C++ code generation
 */

import { ChangedObjects, shapeKey } from '../../ir/changed-objects.js';
import { shownName } from '../../frontend/rename-locals.js';
import { UseGuards } from '../../analysis/use-guards.js';
import { Hierarchy, constructorOf } from './hierarchy.js';
import { Quiet, assignedNames, isCounted } from './quiet.js';
import { markWholeNumbers } from './whole-numbers.js';
import * as path from 'path';
import type {
  IRProgram,
  IRModule,
  IRDeclaration,
  IRFunctionDecl,
  IRClassDecl, IRConstDecl,
  IRInterfaceDecl, IRTypeParam, IRMethod,
  IRBlock,
  IRInstruction,
  IRTerminator,
  IRExpr,
  IRType,
  IRCapture, IRParam,
  IRField,
  SourceLocation,
  IRFunctionBody,
  IRStatement,
  IRExpression,
} from '../../ir/types.js';
import { Ownership, PrimitiveType, BinaryOp, UnaryOp, type IRLiteral, type Nothing } from '../../ir/types.js';
import { types } from '../../ir/builder.js';

type MemoryMode = 'ownership' | 'gc';

// C++ reserved keywords that need to be sanitized
// C++ language keywords (not safe as identifiers in any context)
/** Classes of the runtime that are held by value, not through a pointer */
const VALUE_CLASSES = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'Date']);

/** What a class of the program's that extends Error has from the runtime */
const ERROR_MEMBERS = ['message', 'name', 'setName', 'what', 'toString', 'stack', 'cause'];

const CPP_KEYWORDS = new Set([
  'alignas', 'alignof', 'and', 'and_eq', 'asm', 'auto', 'bitand', 'bitor',
  'bool', 'break', 'case', 'catch', 'char', 'char8_t', 'char16_t', 'char32_t',
  'class', 'compl', 'concept', 'const', 'consteval', 'constexpr', 'constinit',
  'const_cast', 'continue', 'co_await', 'co_return', 'co_yield', 'decltype',
  'default', 'delete', 'do', 'double', 'dynamic_cast', 'else', 'enum', 'explicit',
  'export', 'extern', 'false', 'float', 'for', 'friend', 'goto', 'if', 'inline',
  'int', 'long', 'mutable', 'namespace', 'new', 'noexcept', 'not', 'not_eq',
  'nullptr', 'operator', 'or', 'or_eq', 'private', 'protected', 'public',
  'register', 'reinterpret_cast', 'requires', 'return', 'short', 'signed',
  'sizeof', 'static', 'static_assert', 'static_cast', 'struct', 'switch',
  'template', 'this', 'thread_local', 'throw', 'true', 'try', 'typedef',
  'typeid', 'typename', 'union', 'unsigned', 'using', 'virtual', 'void',
  'volatile', 'wchar_t', 'while', 'xor', 'xor_eq',
]);

// Standard library names to avoid for top-level identifiers
const CPP_STDLIB_NAMES = new Set([
  'std', 'string', 'vector', 'map', 'set', 'list', 'array', 'pair', 'tuple',
  'unique_ptr', 'shared_ptr', 'weak_ptr', 'function', 'optional', 'variant',
  // (the namespaces the generated code itself names)
  'gs', 'goodscript', 'cppcoro',
]);

const CPP_RESERVED_KEYWORDS = new Set([...CPP_KEYWORDS, ...CPP_STDLIB_NAMES]);

/**
 * The macros of C's headers, on any platform, whose names are not all capitals. A macro takes the
 * place of a name wherever it is, in a namespace, a class or a function
 */
const C_MACROS = new Set([
  'alloca', 'assert', 'be16toh', 'be32toh', 'be64toh', 'complex', 'environ', 'errno', 'far', 'fropen', 'fwopen',
  'getc', 'getchar', 'getwc', 'getwchar', 'howmany', 'htobe16', 'htobe32', 'htobe64', 'htole16', 'htole32',
  'htole64', 'htonl', 'htonll', 'htons', 'hyper', 'imaginary', 'interface', 'isascii', 'issubnormal', 'le16toh',
  'le32toh', 'le64toh', 'linux', 'major', 'makedev', 'math_errhandling', 'matherr', 'max', 'min', 'minor', 'near',
  'ntohl', 'ntohll', 'ntohs', 'offsetof', 'pclose', 'popen', 'putc', 'putchar', 'putwc', 'putwchar', 'roundup',
  'sigmask', 'small', 'stderr', 'stdin', 'stdout', 'strdupa', 'strndupa', 'timeradd', 'timerclear', 'timercmp',
  'timerisset', 'timersub', 'toascii', 'unix', 'va_arg', 'va_copy', 'va_end', 'va_start',
]);

/** May C's headers define it as a macro? They have hundreds in capitals, not the same ones on every platform */
const mayBeMacro = (name: string): boolean => C_MACROS.has(name) || /^_?[A-Z][A-Z0-9_]+$/.test(name);

/**
 * A string as the C++ that makes a gs::String of it. The text is UTF-16, so it is
 * written as a char16_t literal with each code unit that is not plain ASCII
 * escaped as a hex number, which also keeps a lone surrogate as the program wrote it.
 */
const COMPARISONS = new Set<string>([BinaryOp.Eq, BinaryOp.Ne, BinaryOp.Lt, BinaryOp.Le, BinaryOp.Gt, BinaryOp.Ge, BinaryOp.InstanceOf]);

/** Is there a return, other than inside a function of its own? */
function returnsSomewhere(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(returnsSomewhere);
  if (!node || typeof node !== 'object') return false;
  const { kind } = node as { kind?: string };
  if (kind === 'lambda' || kind === 'functionDecl') return false;
  if (kind === 'return') return true;
  return Object.entries(node).some(([key, child]) => key !== 'type' && key !== 'source' && returnsSomewhere(child));
}

/** Is there a function* in it, inside of other functions? */
function makesAsyncGenerator(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(makesAsyncGenerator);
  if (!node || typeof node !== 'object') return false;
  if ((node as { generator?: boolean }).generator && (node as { async?: boolean }).async) return true;
  return Object.entries(node).some(([key, child]) => key !== 'type' && key !== 'source' && makesAsyncGenerator(child));
}

type ArrowDecl = Extract<IRDeclaration, { kind: 'const' }> & { value: Extract<IRExpr, { kind: 'lambda' }> };

/** Is it an arrow function of the module, which the header defines? */
function isArrow(decl: IRDeclaration): decl is ArrowDecl {
  return decl.kind === 'const' && decl.type.kind === 'function' && decl.value.kind === 'lambda';
}

/** Is there something of the kind in it? */
function mentions(node: unknown, kind: string): boolean {
  return !!node && typeof node === 'object' &&
    ((node as { kind?: string }).kind === kind || Object.values(node).some(child => mentions(child, kind)));
}

/** The names of variables that are read in it */
function namesIn(node: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(node)) node.forEach(n => namesIn(n, found));
  else if (node && typeof node === 'object') {
    const { kind, name } = node as { kind?: string; name?: string };
    if ((kind === 'identifier' || kind === 'variable') && name) found.add(name);
    Object.entries(node).forEach(([key, child]) => { if (key !== 'type' && key !== 'source') namesIn(child, found); });
  }
  return found;
}

/**
 * The arrow functions, each after those it uses: C++ knows only what is above. Those that use one
 * another in a circle come together (Tarjan's strongly connected components)
 */
function inOrderOfUse(arrows: ArrowDecl[]): ArrowDecl[][] {
  const byName = new Map(arrows.map(decl => [decl.name, decl]));
  const seen = new Map<ArrowDecl, number>();
  const waiting: ArrowDecl[] = [];
  const groups: ArrowDecl[][] = [];
  const visit = (decl: ArrowDecl): number => {
    const place = seen.size;
    seen.set(decl, place);
    waiting.push(decl);
    let lowest = place;
    for (const name of namesIn(decl.value)) {
      const used = byName.get(name);
      if (!used) continue;
      if (!seen.has(used)) lowest = Math.min(lowest, visit(used));
      else if (waiting.includes(used)) lowest = Math.min(lowest, seen.get(used)!);
    }
    if (lowest === place) groups.push(waiting.splice(waiting.indexOf(decl)));
    return lowest;
  };
  arrows.forEach(decl => { if (!seen.has(decl)) visit(decl); });
  return groups;
}

/** Do the statements await, other than inside a function of their own? */
function awaits(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(awaits);
  if (!node || typeof node !== 'object') return false;
  const { kind, await: forAwait } = node as { kind?: string; await?: boolean };
  if (kind === 'lambda') return false;
  if (kind === 'await' || forAwait === true) return true;
  if (kind === 'call' && awaits(stepsOf(node as IRExpression))) return true;
  return Object.entries(node).some(([key, child]) => key !== 'type' && key !== 'source' && awaits(child));
}

/** The statements of a function that is called on the spot, which is how an expression that takes steps is written */
function stepsOf(expr: IRExpression): IRStatement[] | undefined {
  if (expr.kind !== 'call' || expr.callee.kind !== 'lambda' || expr.callee.async || expr.callee.generator) return undefined;
  return 'statements' in expr.callee.body ? expr.callee.body.statements : undefined;
}

/** Do the statements await or yield, other than inside a function of their own? */
function suspends(node: unknown, inSteps = false): boolean {
  if (Array.isArray(node)) return node.some(n => suspends(n, inSteps));
  if (!node || typeof node !== 'object') return false;
  const { kind, operator, await: forAwait } = node as { kind?: string; operator?: string; await?: boolean };
  if (kind === 'lambda' || kind === 'functionDecl') return false;
  if (kind === 'await' || kind === 'unary' && (operator === UnaryOp.Await || operator === UnaryOp.Yield) || forAwait === true) return true;
  if (kind === 'call' && suspends(stepsOf(node as IRExpression), true)) return true;
  // (a promise that is returned may be waited for)
  const given = kind === 'return' && !inSteps ? (node as { value?: IRExpression }).value?.type : undefined;
  if (given?.kind === 'promise') return true;
  return Object.entries(node).some(([key, child]) => key !== 'type' && key !== 'source' && suspends(child, inSteps));
}

/** Is there something in a generator's body to be done when it is told to end: a finally block, or a loop over another? */
function finishes(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(finishes);
  if (!node || typeof node !== 'object') return false;
  const { kind, finallyBlock, iterable } = node as { kind?: string; finallyBlock?: IRStatement[]; iterable?: IRExpression };
  if (kind === 'lambda' || kind === 'functionDecl') return false;
  if (kind === 'try' && finallyBlock?.length || kind === 'for-of' && iterable?.type.kind !== 'array') return true;
  return Object.entries(node).some(([key, child]) => key !== 'type' && key !== 'source' && finishes(child));
}

/** The labels that are set in the statements, which a goto from among them does not leave by */
function labelsIn(node: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(node)) node.forEach(n => labelsIn(n, found));
  else if (node && typeof node === 'object') {
    const { kind, name } = node as { kind?: string; name?: string };
    if (kind === 'label' && name) found.add(name);
    else if (kind !== 'lambda' && kind !== 'functionDecl') Object.entries(node).forEach(([key, child]) => { if (key !== 'type' && key !== 'source') labelsIn(child, found); });
  }
  return found;
}

/** A try whose finally block is to run before it is left, by whichever way */
interface Leaving {
  id: number;
  /** How many loops, and loops and switches, of its own a statement in it is in */
  loops: number;
  breaks: number;
  labels: Set<string>;
  /** The breaks and continues that leave it, each numbered by its place from 1 */
  ways: IRStatement[];
  gives: boolean;
  promises: boolean;
}

/** A number as a C++ literal: one too large for an int is written as a double */
export function cppNumber(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) > 2147483647) return value.toExponential();
  // (a large one as a double too, so that 86400000 * 365 does not overflow an int)
  if (Number.isInteger(value) && Math.abs(value) > 32767) return `${value}.0`;
  return String(value);
}

export function cppStringLiteral(value: string): string {
  let out = '';
  let afterEscape = false;
  for (let i = 0; i < value.length; i++) {
    const unit = value.charCodeAt(i);
    const c = value[i];
    if (unit === 0x22) out += '\\"';
    else if (unit === 0x5c) out += '\\\\';
    else if (unit === 0x0a) out += '\\n';
    else if (unit === 0x0d) out += '\\r';
    else if (unit === 0x09) out += '\\t';
    else if (unit >= 0x20 && unit < 0x7f) {
      // a hex escape would swallow a hex digit after it
      out += afterEscape && /[0-9a-fA-F]/.test(c) ? `" u"${c}` : c;
    } else {
      out += `\\x${unit.toString(16)}`;
      afterEscape = true;
      continue;
    }
    afterEscape = false;
  }
  return `gs::String(u"${out}", ${value.length})`;
}

/** Could evaluating it change what a variable, a field or an element holds? */
function mayChange(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(mayChange);
  if (!node || typeof node !== 'object') return false;
  const n = node as Record<string, any>;
  if (n.kind === 'lambda') return false;  // made, not run
  if (['call', 'methodCall', 'new', 'newExpression', 'await', 'assignment'].includes(n.kind)) return true;
  if (n.kind === 'unary' && /\+\+|--|yield|await/.test(String(n.operator))) return true;
  if (n.kind === 'binary' && n.operator === BinaryOp.Assign) return true;
  return Object.entries(n).some(([key, child]) => key !== 'type' && mayChange(child));
}

/** Does it assign to anything, itself or in a part of it? */
function assigns(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(assigns);
  if (!node || typeof node !== 'object') return false;
  const n = node as Record<string, any>;
  if (n.kind === 'lambda') return false;  // made, not run
  if (n.kind === 'assignment') return true;
  if (n.kind === 'unary' && /\+\+|--/.test(String(n.operator))) return true;
  if (n.kind === 'binary' && n.operator === BinaryOp.Assign) return true;
  return Object.entries(n).some(([key, child]) => key !== 'type' && assigns(child));
}

/** Is it a union of two types or more, besides being absent? */
const isOneOfSeveral = (type: IRType): boolean => type.kind === 'union' &&
  type.types.filter(t => !(t.kind === 'primitive' && t.type === PrimitiveType.Void) && t.kind !== 'nullable').length >= 2;

/** What a template string writes of an instance, asked of whatever class it is of */
const TEXT_MEMBER = 'virtual gs::String gs_text() const { return gs::String::ofObject(this); }';

/** What two types both say of nothing */
function sharedNothing(a: Nothing | undefined, b: Nothing | undefined): Nothing | undefined {
  if (!a || !b) return undefined;
  const own = a.own === b.own ? a.own : undefined;
  const of = a.of && b.of && a.of.length === b.of.length ? a.of.map((n, i) => sharedNothing(n, b.of![i])) : undefined;
  return own || of?.some(n => n) ? { ...(own && { own }), ...(of && { of }) } : undefined;
}

type StructFields = Array<{ name: string; type: IRType; optional?: boolean; nothing?: Nothing }>;

/**
 * What `{ x: T }` and `{ x: string }` have in common: a struct template over the types of its fields, by name.
 * A generic function writes AnonymousShape0<T>, and where T is a string that has to be the struct that the rest of the
 * program has for `{ x: string }`: that one is written as a specialization of the template
 */
interface Shape { name: string; fields: StructFields }

export class CppCodegen {
  private mode: MemoryMode;
  private sourceMap = false;
  private indent = 0;
  private output: string[] = [];
  private currentNamespace: string[] = [];
  private structRegistry = new Map<string, { name: string; fields: Array<{ name: string; type: IRType; optional?: boolean; nothing?: Nothing }> }>();
  private structCounter = 0;
  /** The plain objects that are changed somewhere, and so held by reference */
  private changed!: ChangedObjects;
  /** The names of the fields of the objects that hold a T of a template, and the template of each */
  private shapes = new Map<string, Shape>();
  /** Have the structs been written out, so that no other can be? */
  private structsWritten = false;
  private isGeneratorContext = false; // in a function*, where return is co_return too
  private atModuleScope = false;
  private isAsyncContext = false;  // Track if we're in an async function (for co_return vs return)
  private variableTypes = new Map<string, IRType>();  // Track variable types for identifier resolution
  private currentFunctionReturnType: IRType | null = null;  // Track current function return type for nullopt returns
  private hierarchy = new Hierarchy([]);
  private userClassNames = new Set<string>();
  private classTypeParams = new Map<string, number>(); // how many a generic class has
  /** Variables given another value after their first (by name) */
  private assigned = new Set<string>();
  /** What lets go of no object, so that those it uses need no keeping (in ownership mode) */
  private quiet: Quiet | null = null;
  /** Is the code being generated quiet as a whole, up to the end of the C++ expression? */
  private calm = false;
  /** The object of the method being called, if the call has to keep it */
  private heldReceiver: IRExpression | null = null;
  private templateDefinitions: Array<() => void> = []; // generic definitions, for the end of the header
  private currentBaseClass: string | undefined;  // What 'super' refers to
  private currentClass: IRClassDecl | undefined;
  /** The names that mean a member of the class whose code is being generated */
  private memberNames = new Set<string>();
  private inConstructor = false;
  private sharedThisRoots = new Set<string>();  // Classes deriving enable_shared_from_this
  private moduleFunctions = new Set<string>();  // Including those the optimizer hoisted
  private macros = new Set<string>();  // The names of the module's that C may have as macros

  constructor(mode: MemoryMode = 'gc') {
    this.mode = mode;
  }

  /**
   * Sanitize identifier to avoid C++ reserved keywords
   */
  private sanitizeIdentifier(name: string): string {
    if (mayBeMacro(name)) this.macros.add(name);
    if (CPP_RESERVED_KEYWORDS.has(name)) {
      return `${name}_`;
    }
    return name;
  }

  /**
   * A variable or function by its name. In a class C++ looks among the members first: one the
   * module declares is written in full where the class has a member of that name
   */
  private spelled(name: string, ofModule?: boolean): string {
    const spelled = this.sanitizeIdentifier(name);
    return ofModule && this.memberNames.has(spelled) ? `${this.currentNamespace.join('::')}::${spelled}` : spelled;
  }

  /** What C++ finds in a class, or in one it extends, before anything of the module's */
  private namesInside(cls: IRClassDecl): Set<string> {
    return new Set([
      ...this.hierarchy.allMethods(cls).map(m => this.methodName(m)),
      ...this.hierarchy.allFields(cls).map(f => this.fieldName(f.name)),
      ...this.derivesFromError(cls.name) ? ERROR_MEMBERS : [],
    ]);
  }

  /**
   * A field: of a class or an interface it has an underscore after its name, which leaves it no
   * C++ name to clash with; of a struct it is named as a variable is
   */
  private fieldName(name: string, ofStruct = false): string {
    return ofStruct ? this.sanitizeIdentifier(name) : `${name}_`;
  }

  /** A method name: only C++'s own keywords clash with it, not the standard library's names */
  private methodName(name: string): string {
    if (mayBeMacro(name)) this.macros.add(name);
    return CPP_KEYWORDS.has(name) ? `${name}_` : name;
  }

  /**
   * Unwrap nullable, union, and type alias types to get the underlying type
   */
  private unwrapType(type: IRType): IRType {
    if (type.kind === 'nullable') {
      return this.unwrapType(type.inner);
    }
    if (type.kind === 'union') {
      // For unions, use the first non-void type
      const nonVoidType = type.types.find(t => 
        !(t.kind === 'primitive' && t.type === PrimitiveType.Void)
      );
      return nonVoidType ? this.unwrapType(nonVoidType) : type;
    }
    if (type.kind === 'typeAlias') {
      return this.unwrapType(type.aliasedType);
    }
    return type;
  }

  /**
   * Check if a type (after unwrapping) is a class type
   */
  private isClassType(type: IRType): boolean {
    const unwrapped = this.unwrapType(type);
    // T extends Named is called with a pointer to one
    if (unwrapped.kind === 'typeParam') return !!unwrapped.constraint && this.isClassType(unwrapped.constraint);
    return unwrapped.kind === 'class' && !VALUE_CLASSES.has(unwrapped.name);
  }

  /** Is it a plain object held by reference? */
  private isReference(type: IRType): boolean {
    return type.kind === 'struct' && !type.runtime && !type.settled && !type.step && this.changed.has(type.fields);
  }

  /** Is it held by a pointer, counted or not? */
  private isPointed(type: IRType): boolean {
    return this.isClassType(type) || this.isReference(this.unwrapType(type));
  }

  generate(program: IRProgram, mode: MemoryMode, sourceMap = false): Map<string, string> {
    this.mode = mode;
    this.sourceMap = sourceMap;
    this.hierarchy = new Hierarchy(program.modules);
    this.changed = new ChangedObjects(program);
    this.userClassNames = new Set(program.modules.flatMap(m => m.declarations)
      .filter((d): d is IRClassDecl => d.kind === 'class').map(d => d.name));
    this.classTypeParams = new Map(program.modules.flatMap(m => m.declarations)
      .filter((d): d is IRClassDecl => d.kind === 'class').map(d => [d.name, d.typeParams?.length ?? 0]));
    // `name = 'NotFound'` of an Error names the Error: the constructor sets it, and it is no field
    for (const cls of program.modules.flatMap(m => m.declarations)) {
      if (cls.kind !== 'class' || !this.derivesFromError(cls.name)) continue;
      const own = cls.fields.find(f => f.name === 'name' && f.initializer);
      if (!own) continue;
      cls.errorName = own.initializer;
      cls.fields = cls.fields.filter(f => f !== own);
    }
    // The topmost class of a hierarchy that shares 'this' enables it for all
    this.sharedThisRoots = new Set(
      program.modules.flatMap(m => m.declarations)
        .filter((d): d is IRClassDecl => d.kind === 'class')
        .filter(d => this.mode === 'ownership' &&
          this.usesThisAsValue([d.methods, constructorOf(d), d.fields]) || d.methods.some(m => this.holdsItself(m)))
        .map(d => this.hierarchy.rootClass(d).name)
    );
    this.assigned = assignedNames(program.modules.map(m => [m.declarations, m.initStatements]));
    markWholeNumbers(program);
    this.quiet = mode === 'ownership' ? new Quiet(program, this.hierarchy) : null;
    const files = new Map<string, string>();

    for (const module of program.modules) {
      this.moduleFunctions = new Set(
        module.declarations.filter(d => d.kind === 'function').map(d => d.name)
      );
      // Get relative or base filenames for output
      const baseName = path.basename(module.path);
      const relativeHeaderPath = baseName.replace(/-gs\.(tsx?)|\.(gs|js|tsx?)$/, '.hpp');
      const relativeSourcePath = baseName.replace(/-gs\.(tsx?)|\.(gs|js|tsx?)$/, '.cpp');
      
      // Generate header file
      this.output = [];
      this.indent = 0;
      this.macros.clear();
      this.generateHeader(module);
      const header = this.output;

      // Generate source file (use relative path in #include)
      this.output = [];
      this.indent = 0;
      this.generateSource(module, relativeHeaderPath);
      // (after the last #include, which is ahead of the namespace)
      if (this.macros.size > 0) {
        header.splice(header.findIndex(line => line.startsWith('namespace ')), 0,
          "// Names of the program's, which are not C's macros",
          ...[...this.macros].sort().map(name => `#undef ${name}`), '');
      }
      files.set(relativeHeaderPath, header.join('\n'));
      files.set(relativeSourcePath, this.output.join('\n'));
    }

    return files;
  }

  private getNamespaceName(modulePath: string): string[] {
    // Extract just the filename without directory path or extension
    // /Users/bilbo/.../main-gs.ts -> main
    // src/math/vector-gs.ts -> vector
    const basename = path.basename(modulePath)
      .replace(/-gs\.(tsx?)$/, '')  // Remove -gs.ts, -gs.tsx
      .replace(/\.(gs|js|tsx?)$/, '');  // Remove .ts, .js, .tsx, .jsx
    
    let name = basename.replace(/-/g, '_');  // Replace dashes with underscores
    
    // Prefix with underscore if starts with digit
    if (/^\d/.test(name)) {
      name = '_' + name;
    }
    
    // Sanitize to avoid C++ reserved keywords
    name = this.sanitizeIdentifier(name);
    
    return ['goodscript', name];
  }

  // ========================================================================
  // Header File Generation
  // ========================================================================

  private generateHeader(module: IRModule): void {
    // Reset struct registry for each module
    this.structRegistry.clear();
    this.structCounter = 0;
    this.shapes.clear();
    this.structsWritten = false;
    
    const guard = this.getIncludeGuard(module.path);
    this.emit(`#pragma once`);
    this.emit(`#ifndef ${guard}`);
    this.emit(`#define ${guard}`);
    this.emit('');

    // GoodScript runtime
    if (this.mode === 'gc') {
      this.emit('#include "runtime/cpp/gc/gs_gc_runtime.hpp"');
    } else {
      this.emit('#include "runtime/cpp/ownership/gs_runtime.hpp"');
    }
    
    if (this.usesAsyncGenerators(module)) {
      this.emit('#include <cppcoro/async_generator.hpp>');
    }
    
    this.emit('');

    // Module imports -> #includes
    for (const imp of module.imports) {
      // Use basename for imports too
      const baseName = path.basename(imp.from.replace(/^\.\//, ''));
      const headerPath = baseName.replace(/-gs\.(tsx?)|\.(gs|js|tsx?)$/, '.hpp');
      this.emit(`#include "${headerPath}"`);
    }

    if (module.imports.length > 0) {
      this.emit('');
    }

    // Namespace
    this.currentNamespace = this.getNamespaceName(module.path);
    for (const ns of this.currentNamespace) {
      this.emit(`namespace ${ns} {`);
    }
    this.emit('');

    // Forward declarations for classes
    for (const decl of module.declarations) {
      if (decl.kind === 'class') {
        this.emit(`${this.templatePrefix(decl)}class ${this.sanitizeIdentifier(decl.name)};`);
      }
    }
    if (module.declarations.some(d => d.kind === 'class')) {
      this.emit('');
    }

    // Type aliases and interfaces (as struct forward decls)
    for (const decl of module.declarations) {
      if (decl.kind === 'interface') {
        this.emit(`${this.templatePrefix(decl)}struct ${this.sanitizeIdentifier(decl.name)};`);
      }
    }

    // Anonymous struct definitions (from object literals)
    // Pre-scan declarations and init statements to populate the struct registry
    const scan = () => {
      this.preScanDeclarations(module.declarations);
      // (registers the structs a module variable's type is made of, such as the elements of an array)
      for (const { type } of module.globals ?? []) this.generateCppType(type);
      for (const stmt of module.initStatements ?? []) this.preScanStatement(stmt);
    };
    scan();
    // (now with what the calls give, which a generic function may be the only one to make)
    if (this.shapes.size > 0) scan();
    this.generateStructDefinitions();
    this.structsWritten = true;

    // Declarations, with base types ahead of the types deriving from them
    const declared = new Set<IRDeclaration>();
    const declare = (decl: IRDeclaration) => {
      if (declared.has(decl)) return;
      declared.add(decl);
      if (decl.kind === 'class' || decl.kind === 'interface') {
        for (const base of this.hierarchy.bases(decl)) {
          const local = module.declarations.find(
            d => (d.kind === 'class' || d.kind === 'interface') && d.name === base
          );
          if (local) declare(local);
        }
      }
      this.generateHeaderDeclaration(decl);
      this.emit('');
    };
    module.declarations.forEach(declare);

    for (const { name, type } of module.globals ?? []) {
      this.emit(`extern ${this.generateCppType(type)} ${this.sanitizeIdentifier(name)};`);
    }
    if (module.globals) {
      this.emit('');
    }

    // Lambda literal definitions (inline in header since they can't be forward-declared)
    // Only emit lambda literals, not function calls that return lambdas
    const arrows = inOrderOfUse(module.declarations.filter(isArrow));
    for (const group of arrows) this.generateArrows(group);
    if (arrows.length > 0) this.emit('');

    // What a template needs written out where it is declared: after every type, variable and arrow
    // function it uses, which C++ looks for where the template is and not where it is called
    for (const definition of this.templateDefinitions.splice(0)) definition();

    // Close namespace
    for (let i = this.currentNamespace.length - 1; i >= 0; i--) {
      this.emit(`}  // namespace ${this.currentNamespace[i]}`);
    }
    this.emit('');
    this.emit(`#endif  // ${guard}`);
  }

  /** An arrow function of the module, or several that call one another and so have to be declared first */
  private generateArrows(group: ArrowDecl[]): void {
    const isGeneric = group.some(decl => mentions(decl.type, 'typeParam'));
    if (group.length === 1 || isGeneric) {
      for (const decl of group) this.emit(`inline auto ${this.sanitizeIdentifier(decl.name)} = ${this.generateExpr(decl.value)};`);
      return;
    }
    const spelled = group.map(decl => {
      const name = this.sanitizeIdentifier(decl.name);
      const params = decl.value.params.map((p, i) => ({ ...p, name: `gs_given${i}` }));
      const gives = this.generateCppType(decl.value.returnType ?? (decl.type as Extract<IRType, { kind: 'function' }>).returnType);
      this.emit(`struct gs_${name} { ${gives} operator()(${this.generateDeclaredParams(params)}) const; };`);
      this.emit(`inline constexpr gs_${name} ${name}{};`);
      return { decl, name, params, gives };
    });
    for (const { decl, name, params, gives } of spelled) {
      this.emit(`inline ${gives} gs_${name}::operator()(${params.map(p => this.generateParam(p)).join(', ')}) const {`);
      this.indent++;
      this.emit(`static const auto gs_body = ${this.generateExpr(decl.value)};`);
      this.emit(`return gs_body(${params.map(p => `std::forward<decltype(${p.name})>(${p.name})`).join(', ')});`);
      this.indent--;
      this.emit('}');
    }
  }

  private getIncludeGuard(modulePath: string): string {
    // Extract just the filename: /path/to/vector-gs.ts -> GOODSCRIPT_VECTOR_HPP_
    const basename = path.basename(modulePath)
      .replace(/-gs\.(tsx?)$/, '')
      .replace(/\.(gs|js|tsx?)$/, '');
    
    return 'GOODSCRIPT_' + basename
      .replace(/[\/\.\-]/g, '_')  // Replace slashes, dots, and dashes with underscores
      .toUpperCase() + '_HPP_';
  }

  /** Is it a function*, whose body is run as its items are asked for? */
  private isGenerator(made: { returnType?: IRType; generator?: boolean }): boolean {
    return made.returnType?.kind === 'generator' && (made.generator ?? !made.returnType.iterable);
  }

  private usesAsyncGenerators(module: IRModule): boolean {
    const isAsync = (type: IRType) => type.kind === 'generator' && !!type.async;
    return module.declarations.some(decl =>
      (decl.kind === 'function' && isAsync(decl.returnType)) ||
      (decl.kind === 'class' && decl.methods.some(m => isAsync(m.returnType)))) ||
      [module.declarations, module.initStatements].some(makesAsyncGenerator);
  }

  private generateHeaderDeclaration(decl: IRDeclaration): void {
    switch (decl.kind) {
      case 'function':
        this.generateHeaderFunction(decl);
        break;
      case 'class':
        this.generateHeaderClass(decl);
        break;
      case 'interface':
        this.generateHeaderInterface(decl);
        break;
      case 'const':
        // Emit header declarations for non-lambda function constants
        // Lambda literals are emitted inline later, so skip them here
        if (decl.type.kind === 'function' && decl.value.kind !== 'lambda') {
          // Function-type const that's not a lambda literal (e.g., result of function call)
          // Use std::function wrapper for extern declaration
          const funcType = this.generateCppType(decl.type);
          this.emit(`extern ${funcType} ${this.sanitizeIdentifier(decl.name)};`);
        } else if (decl.type.kind !== 'function') {
          // Regular (non-function) constants
          this.generateHeaderConst(decl);
        }
        // Lambda literals are emitted inline after declarations
        break;
    }
  }

  /** `template <typename T> ` for a generic class, else nothing. A definition away from the declaration leaves out the defaults */
  private templatePrefix(cls: { typeParams?: IRTypeParam[] }, withDefaults = false): string {
    return cls.typeParams?.length ? `${this.templateHead(cls.typeParams, withDefaults)} ` : '';
  }

  private templateHead(params: IRTypeParam[], withDefaults = false): string {
    return `template <${params.map(p =>
      `typename ${p.name}${withDefaults && p.default ? ` = ${this.generateCppType(p.default)}` : ''}`).join(', ')}>`;
  }

  /** Is the class an Error of the program's own, one that extends Error or another one? */
  private derivesFromError(name: string, seen = new Set<string>()): boolean {
    if (VALUE_CLASSES.has(name) && name !== 'Date') return false;
    if (seen.has(name)) return false;
    seen.add(name);
    const decl = this.hierarchy.declaration(name);
    if (!decl || decl.kind !== 'class' || !decl.extends) return false;
    return (VALUE_CLASSES.has(decl.extends) && decl.extends !== 'Date') || this.derivesFromError(decl.extends, seen);
  }

  /**
   * Is it e.name of an Error of the program's own that declares no `name` field? That one is the
   * Error's, which every catch and console.log reads
   */
  private isErrorName(node: IRExpression): boolean {
    if (node.kind !== 'memberAccess' || node.member !== 'name' || node.object.type.kind !== 'class') return false;
    const owner = node.object.type.name;
    if (VALUE_CLASSES.has(owner) && owner !== 'Date') return true;
    if (!this.derivesFromError(owner)) return false;
    for (let name: string | undefined = node.object.type.name; name;) {
      const decl = this.hierarchy.declaration(name);
      if (!decl || decl.kind !== 'class') break;
      if (decl.fields.some(f => f.name === 'name')) return false;
      name = decl.extends;
    }
    return true;
  }

  /** The name of a base as it is written in C++, with the types it is given */
  private baseSpelling(decl: IRClassDecl | IRInterfaceDecl, base: string): string {
    let args: IRType[] | undefined;
    if (decl.kind === 'class') {
      if (base === decl.extends) args = decl.extendsArgs;
      else args = decl.implementsArgs?.[(decl.implements ?? []).indexOf(base)];
    } else {
      args = decl.extendsArgs?.[(decl.extends ?? []).indexOf(base)];
    }
    const name = this.sanitizeIdentifier(base);
    return args?.length ? `${name}<${args.map(a => this.generateCppType(a)).join(', ')}>` : name;
  }

  /** Box<T> out of line, as C++ wants it in the name of a member */
  private classScope(cls: IRClassDecl): string {
    const name = this.sanitizeIdentifier(cls.name);
    return cls.typeParams?.length ? `${name}<${cls.typeParams.map(p => p.name).join(', ')}>` : name;
  }

  private generateHeaderFunction(func: IRFunctionDecl): void {
    // A template is defined in the header, for every file that calls it, once
    // the types its body uses are declared
    if (func.typeParams?.length) {
      const prefix = `template <${func.typeParams.map(p => `typename ${p.name}`).join(', ')}>`;
      const returnType = this.generateCppType(func.returnType);
      this.emit(`${prefix} ${returnType} ${this.sanitizeIdentifier(func.name)}(${this.generateDeclaredParams(func.params)});`);
      this.templateDefinitions.push(() => { this.generateSourceFunction(func, true); this.emit(''); });
      return;
    }
    const returnType = this.generateCppType(func.returnType);
    const params = this.generateDeclaredParams(func.params);
    this.emit(`${returnType} ${this.sanitizeIdentifier(func.name)}(${params});`);
  }

  private generateHeaderClass(cls: IRClassDecl): void {
    const bases = this.hierarchy.bases(cls).map(base =>
      // Interfaces are virtual bases: a class may reach one by several paths
      `${base === cls.extends ? 'public' : 'public virtual'} ${this.baseSpelling(cls, base)}`
    );
    // (an Error of the program's own is a gs::Error with more to it)
    if (cls.extends && VALUE_CLASSES.has(cls.extends)) bases.unshift(`public gs::${cls.extends}`);
    if (this.sharedThisRoots.has(cls.name)) {
      bases.push(`public gs::enable_shared_from_this<${this.ownName(cls)}>`);
    }
    const inheritance = bases.length > 0 ? ` : ${bases.join(', ')}` : '';
    const related = this.hierarchy.isRelated(cls);
    const inherited = this.hierarchy.inheritedFields(cls);
    const className = this.sanitizeIdentifier(cls.name);
    this.emit(`${this.templatePrefix(cls, true)}class ${className}${inheritance} {`);
    this.emit('public:');
    this.indent++;

    // Constructor
    const ctorParams = this.constructorParams(cls);
    if (ctorParams) {
      this.emit(`${className}(${this.generateDeclaredParams(ctorParams)});`);
      if (constructorOf(cls)?.settled) {
        this.emit(`${className}(${['gs::WithDefaults', ...ctorParams.map(p => this.generateCppParam(p))].join(', ')});`);
      }
      this.emit('');
    }
    if (this.hierarchy.isExtended(cls)) {
      this.emit(`virtual ~${className}() = default;`);
    }

    // Methods
    for (const method of cls.methods) {
      if (this.holdsItself(method)) {
        this.emit(`${this.generateCppType(method.returnType)} ${this.generatorBody(method.name)}(${this.generateDeclaredParams(method.params)});`);
      }
      const modifier = method.isStatic ? 'static ' : related ? 'virtual ' : '';
      const returnType = this.generateCppType(method.returnType);
      const params = this.generateDeclaredParams(method.params);
      if (method.typeParams?.length) {
        // a generic method is a template: defined in the header, and never virtual
        this.emit(`${this.templateHead(method.typeParams)} ${method.isStatic ? 'static ' : ''}${returnType} ${this.methodName(method.name)}(${params});`);
        if (!cls.typeParams?.length) {
          this.templateDefinitions.push(() => { this.generateMethodDefinition(cls, method); this.emit(''); });
        }
        continue;
      }
      this.emit(`${modifier}${returnType} ${this.methodName(method.name)}(${params});`);
    }
    for (const { method, from } of this.hierarchy.forwardedMethods(cls)) {
      const returnType = this.generateCppType(method.returnType);
      const params = method.params.map(p => this.generateParam(p)).join(', ');
      const args = method.params.map(p => this.sanitizeIdentifier(p.name)).join(', ');
      const name = this.methodName(method.name);
      this.emit(`${returnType} ${name}(${params}) override { return ${this.sanitizeIdentifier(from)}::${name}(${args}); }`);
    }

    // Fields (public by default to match TypeScript/JavaScript semantics)
    if (cls.fields.length > 0) {
      this.emit('');
    }
    for (const field of cls.fields) {
      if (inherited.has(field.name)) continue;
      // A constructor body may assign a readonly field, which rules out const. And what a readonly field
      // refers to can change (`const Job* next` would be of a Job that cannot)
      const constMod = field.isReadonly && field.type.kind === 'primitive' && !related && !this.hasStatementBody(cls) ? 'const ' : '';
      // Without a value of its own, a field must still not start as garbage
      const init = related || field.isOptional || this.isNullableReference(field.type) ? '{}' : '';
      this.emit(`${constMod}${this.fieldCppType(field.type)} ${this.fieldName(field.name)}${init};`);
    }
    // (what JSON.stringify writes of an instance)
    this.emit('');
    for (const line of this.jsonMember(this.hierarchy.allFields(cls), false, related)) this.emit(line);
    for (const line of this.inspectMember(cls.plain ? '' : cls.name, this.hierarchy.allFields(cls), false, related)) this.emit(line);
    const listed = this.hierarchy.allFields(cls)
      // (a plain object has not the key it was never given)
      .map(f => `  out.field(${JSON.stringify(f.name)}, this->${this.fieldName(f.name)}, ${!!(f.optional || cls.plain && f.isOptional)});`);
    for (const line of this.membersMember(listed, this.hierarchy.sharedMembers(cls), related)) this.emit(line);
    if (related) this.emit(TEXT_MEMBER);
    if (related) this.emit(this.findMember(cls));
    this.emit(`${related ? 'virtual ' : ''}gs::String gs_class_name() const { return gs::String(${JSON.stringify(cls.plain ? 'Object' : shownName(cls.name))}); }`);
    if (this.derivesFromError(cls.name)) {
      this.emit('[[noreturn]] void gs_raise() const override { throw *this; }');
      this.emit('gs::ErrorHandle gs_clone() const override { return copyOf(*this); }');
      this.emit('std::size_t gs_size() const override { return sizeof(*this); }');
    }

    this.indent--;
    this.emit('};');

    // A generic class is defined in the header whole
    if (cls.typeParams?.length) {
      this.templateDefinitions.push(() => { this.generateSourceClass(cls, true); });
    }
  }

  /** What tells whether an instance held as something else is of this class, and where it then is */
  private findMember(cls: IRClassDecl | IRInterfaceDecl): string {
    const name = this.sanitizeIdentifier(cls.name) + (cls.typeParams?.length ? `<${cls.typeParams.map(p => p.name).join(', ')}>` : '');
    const inBases = this.hierarchy.bases(cls).map(base => `if (const void* found = ${this.baseSpelling(cls, base)}::gs_find(id)) return found; `);
    return `virtual const void* gs_find(const void* id) const { if (id == &gs::classId<${name}>) return this; ${inBases.join('')}return nullptr; }`;
  }

  private generateHeaderInterface(iface: IRInterfaceDecl): void {
    const ifaceName = this.sanitizeIdentifier(iface.name);
    const bases = this.hierarchy.bases(iface)
      .map(base => `public virtual ${this.baseSpelling(iface, base)}`);
    const inheritance = bases.length > 0 ? ` : ${bases.join(', ')}` : '';
    const inherited = this.hierarchy.inheritedFields(iface);
    this.emit(`${this.templatePrefix(iface, true)}struct ${ifaceName}${inheritance} {`);
    this.indent++;

    // Properties (public fields). Implemented interfaces are accessed like
    // classes, so their fields are named like class fields
    for (const prop of iface.properties) {
      if (inherited.has(prop.name)) continue;
      const init = iface.isNominal || this.isNullableReference(prop.type) ? '{}' : '';
      this.emit(`${this.fieldCppType(prop.type)} ${this.fieldName(prop.name, !iface.isNominal)}${init};`);
    }
    if (!iface.isNominal && !iface.typeParams?.length) {
      for (const line of this.jsonMember(iface.properties.filter(p => !inherited.has(p.name)), true, false)) this.emit(line);
      for (const line of this.membersMember(this.heldMembers(iface.properties), [], false)) this.emit(line);
    }
    // (what is known only as the interface is asked through it: the class that implements it answers)
    if (iface.isNominal) {
      const fields = iface.properties;
      for (const line of this.jsonMember(fields, false, true)) this.emit(line);
      for (const line of this.inspectMember('', fields, false, true)) this.emit(line);
      const listed = fields.map(f => `  out.field(${JSON.stringify(f.name)}, this->${this.fieldName(f.name)}, ${!!f.optional});`);
      for (const line of this.membersMember(listed, iface.methods.map(m => m.name), true)) this.emit(line);
      this.emit(TEXT_MEMBER);
      this.emit(this.findMember(iface));
    }

    // Methods (pure virtual)
    for (const method of iface.methods) {
      const returnType = this.generateCppType(method.returnType);
      const params = this.generateDeclaredParams(method.params);
      this.emit(`virtual ${returnType} ${this.methodName(method.name)}(${params}) = 0;`);
    }

    this.emit('');
    this.emit('virtual ~' + ifaceName + '() = default;');

    this.indent--;
    this.emit('};');
  }

  private generateHeaderConst(constDecl: any): void {
    // Track the const type for later use in expressions
    this.variableTypes.set(constDecl.name, constDecl.type);
    
    // For function types (lambdas), use auto since lambda types can't be expressed explicitly
    if (constDecl.type.kind === 'function') {
      this.emit(`extern auto ${this.sanitizeIdentifier(constDecl.name)};`);
      return;
    }
    
    // For mutable types (Map, Array, objects), don't use const in C++
    // TypeScript const means the binding is const, not the value
    const needsConst = constDecl.type.kind === 'primitive' || 
                       (constDecl.type.kind === 'own' && constDecl.type.inner.kind === 'primitive') ||
                       (constDecl.type.kind === 'share' && constDecl.type.inner.kind === 'primitive');
    
    const typeStr = needsConst 
      ? `const ${this.generateCppType(constDecl.type)}`
      : this.generateCppType(constDecl.type);
    this.emit(`extern ${typeStr} ${this.sanitizeIdentifier(constDecl.name)};`);
  }

  // ========================================================================
  // Source File Generation
  // ========================================================================

  private generateSource(module: IRModule, headerPath: string): void {
    // Include own header
    this.emit(`#include "${headerPath}"`);
    this.emit('');

    // Additional includes for implementation
    this.emit('#include <iostream>');
    this.emit('#include <stdexcept>');
    this.emit('');

    // Namespace
    this.currentNamespace = this.getNamespaceName(module.path);
    for (const ns of this.currentNamespace) {
      this.emit(`namespace ${ns} {`);
    }
    this.emit('');

    for (const { name, type } of module.globals ?? []) {
      this.variableTypes.set(name, type);
      this.emit(`${this.generateCppType(type)} ${this.sanitizeIdentifier(name)}{};`);
    }
    if (module.globals) {
      this.emit('');
    }

    // Implementations
    for (const decl of module.declarations) {
      this.generateSourceDeclaration(decl);
      this.emit('');
    }

    // The top-level statements are a function of the namespace: outside of it a name of the program's
    // could mean one of C's as well, such as log, index or div
    const statements = module.initStatements ?? [];
    if (statements.length > 0) {
      this.emit('// Top-level statements');
      this.emit('static void gs_main() {');
      this.indent++;
      if (awaits(statements)) {
        // statements that await are the body of an async function
        this.emit('gs::runAsync([&]() -> gs::Promise<void> {');
        this.indent++;
        this.isAsyncContext = true;
        this.generateStatements(statements);
        this.emit('co_return;');
        this.isAsyncContext = false;
        this.indent--;
        this.emit('});');
      } else {
        this.generateStatements(statements);
      }
      this.indent--;
      this.emit('}');
      this.emit('');
    }

    // Close namespace
    for (let i = this.currentNamespace.length - 1; i >= 0; i--) {
      this.emit(`}  // namespace ${this.currentNamespace[i]}`);
    }

    if (statements.length > 0) {
      this.emit('');
      this.emit('int main(int argc, char* argv[]) {');
      this.indent++;
      this.emit('// Initialize process.argv');
      this.emit('gs::process::init(argc, argv);');
      this.emit(`${this.currentNamespace.join('::')}::gs_main();`);
      // (the timers a program has set run after its last statement)
      this.emit('gs::runEventLoop();');
      this.emit('return static_cast<int>(gs::process::exitCode);');
      this.indent--;
      this.emit('}');
    }
  }

  private generateSourceDeclaration(decl: IRDeclaration): void {
    switch (decl.kind) {
      case 'function':
        this.generateSourceFunction(decl);
        break;
      case 'class':
        if (!decl.typeParams?.length) this.generateSourceClass(decl);
        break;
      case 'interface':
        // Interfaces are header-only (no source file implementation needed)
        break;
      case 'const':
        // Emit lambda literals in header (inline), but function-type const variables
        // that are initialized with function calls need to be in the source file
        if (decl.type.kind === 'function' && decl.value.kind === 'lambda') {
          // Skip - already emitted inline in header
        } else {
          this.generateSourceConst(decl);
        }
        break;
    }
  }

  private generateSourceFunction(func: IRFunctionDecl, inHeader = false): void {
    if (func.typeParams?.length && !inHeader) {
      // Defined in the header
      return;
    }
    const returnType = this.generateCppType(func.returnType);
    const params = func.params.map(p => this.generateCppParam(p)).join(', ');
    
    // Emit source location for function declaration
    this.emitSourceLocation(func.source);
    
    // Track function return type for std::nullopt generation
    const previousReturnType = this.currentFunctionReturnType;
    this.currentFunctionReturnType = func.returnType;
    
    if (func.typeParams?.length) {
      this.emit(`template <${func.typeParams.map(p => `typename ${p.name}`).join(', ')}>`);
    }
    this.emit(`${returnType} ${this.sanitizeIdentifier(func.name)}(${params}) {`);
    this.indent++;
    this.emitCellParams(func.params);
    this.generateFunctionBody(func.body, func.async, this.isGenerator(func));
    this.indent--;
    this.emit('}');
    
    this.currentFunctionReturnType = previousReturnType;
  }

  /** A class whose static method is called. That uses none of the class's type parameters, so any types will do */
  private staticOwner(name: string): string {
    const count = this.classTypeParams.get(name) ?? 0;
    return this.sanitizeIdentifier(name) + (count > 0 ? `<${Array(count).fill('double').join(', ')}>` : '');
  }

  /** A class as it names itself: with its type parameters, if it has them */
  private ownName(cls: IRClassDecl): string {
    const params = cls.typeParams?.length ? `<${cls.typeParams.map(p => p.name).join(', ')}>` : '';
    return this.sanitizeIdentifier(cls.name) + params;
  }

  private generateSharedThis(): string {
    const cls = this.currentClass;
    if (!cls) return 'this';
    if (this.inConstructor) {
      throw new Error(
        `Cannot compile '${cls.name}' in ownership mode: 'this' is stored or passed on in its constructor, before the object can be shared.`
      );
    }
    return `gs::static_pointer_cast<${this.ownName(cls)}>(this->shared_from_this())`;
  }

  /** Does a class, outside member access, use 'this' as a value? */
  private usesThisAsValue(node: unknown): boolean {
    if (Array.isArray(node)) return node.some(n => this.usesThisAsValue(n));
    if (!node || typeof node !== 'object') return false;
    const n = node as Record<string, any>;
    if (n.capturesThis) return true;
    if ((n.kind === 'identifier' || n.kind === 'variable') && n.name === 'this') return true;
    return Object.entries(n).some(([key, child]) => {
      const isThisObject = key === 'object' && n.kind === 'memberAccess' && child?.name === 'this';
      return key !== 'type' && !isThisObject && this.usesThisAsValue(child);
    });
  }

  private applyUnary(op: UnaryOp, operand: string): string {
    // (-0 is a number of its own, which the integer 0 cannot be)
    if (op === UnaryOp.Neg && operand === '0') return '(-0.0)';
    switch (op) {
      case UnaryOp.PostIncrement: return `${operand}++`;
      case UnaryOp.PostDecrement: return `${operand}--`;
      case UnaryOp.PreIncrement: return `++${operand}`;
      case UnaryOp.PreDecrement: return `--${operand}`;
      case UnaryOp.BitNot: return `static_cast<double>(~gs::toInt32(${operand}))`;
      default: return `${op}${operand}`;
    }
  }

  /**
   * A type assertion between two classes of a hierarchy is checked at runtime.
   * Any other assertion leaves the value as it is.
   */
  private generateAssertion(value: string, from: IRType, to: IRType): string {
    const source = this.objectName(from);
    const target = this.objectName(to);
    // An Error caught as a gs::Error that is one of the program's own
    if (source && target && VALUE_CLASSES.has(source) && this.derivesFromError(target)) {
      return `gs::errorAs<${this.sanitizeIdentifier(target)}>(${value})`;
    }
    if (!source || !target || source === target ||
        !this.hierarchy.isPolymorphic(source) || !this.hierarchy.isPolymorphic(target)) {
      return value;
    }
    const name = this.sanitizeIdentifier(target);
    return `gs::assert_type<${name}>(${value}, "${target}")`;
  }

  /** The class or interface of T or T | null */
  private objectName(type: IRType): string | undefined {
    const alternatives = type.kind === 'union' ? type.types : [type];
    const present = alternatives.filter(t => !this.isNullType(t));
    const only = present.length === 1 ? present[0] : undefined;
    return only && (only.kind === 'class' || only.kind === 'interface') ? only.name : undefined;
  }

  /** Is that how a value that may be absent is held: a std::optional, or whatever a T | null comes to be? */
  private isOptionalText(held: string): boolean {
    return held.startsWith('std::optional<') || held.startsWith('gs::Maybe<') || held === 'gs::Absent';
  }

  /** `return null`, `return undefined` or `return;` where there may be a value: an async function still has to say so */
  private returnsNothing(): string {
    const returns = this.currentFunctionReturnType;
    if (this.isGeneratorContext) return returns?.kind === 'generator' && returns.returns ? `co_return ${this.generateCppType(returns.returns)}{};` : 'co_return;';
    const given = !this.isAsyncContext ? returns : returns?.kind === 'promise' ? returns.resultType : null;
    const keyword = this.isAsyncContext ? 'co_return' : 'return';
    if (!given || this.isVoidType(given)) return `${keyword};`;
    const held = this.generateCppType(given);
    return `${keyword} ${held.endsWith('*') ? 'nullptr' : `${held}()`};`;
  }

  /** The absence of a value of the type */
  private absentOf(type: IRType): string {
    const held = this.generateCppType(type);
    return held.startsWith('gs::Maybe<') ? `${held}()` : 'std::nullopt';
  }

  /** Is this a read of a field that is stored as a std::optional? */
  private isOptionalField(expr: IRExpression): boolean {
    if (expr.kind !== 'memberAccess') return false;
    const owner = this.unwrapType(expr.object.type);
    if (owner.kind !== 'class') return false;
    const field = this.hierarchy.findField(owner.name, expr.member);
    return !!field && this.isOptionalText(this.generateCppType(field.type));
  }

  /** Does the constructor have a body written as statements, as source code does? */
  private hasStatementBody(cls: IRClassDecl): boolean {
    const body = constructorOf(cls)?.body;
    return !!body && 'statements' in body && body.statements.length > 0;
  }

  /** The constructor parameters of a class, or null if it needs no constructor */
  private constructorParams(cls: IRClassDecl): IRParam[] | null {
    const ctor = constructorOf(cls);
    if (ctor) return ctor.params;

    // Like TypeScript's implicit constructor, pass arguments up to the base
    const params = this.hierarchy.inheritedConstructorParams(cls);
    return params.length > 0 || cls.errorName || cls.fields.some(f => f.initializer) ? params : null;
  }

  /** A field's initial value */
  private generateFieldValue(field: IRField): string {
    const value = field.initializer!;
    // An empty std::optional, not one holding a null pointer
    if (value.kind === 'literal' && value.value === null &&
        this.isOptionalText(this.generateCppType(field.type))) {
      return this.absentOf(field.type);
    }
    // The object cannot be shared while it is still being built
    const wasInConstructor = this.inConstructor;
    this.inConstructor = true;
    const code = this.generateExpression(value);
    this.inConstructor = wasInConstructor;
    return code;
  }

  /**
   * The base class first, then this class's field initializers, then the body
   * (TypeScript's order)
   */
  private generateConstructor(cls: IRClassDecl, params: IRParam[]): void {
    const ctor = constructorOf(cls);
    const className = this.sanitizeIdentifier(cls.name);
    const inherited = this.hierarchy.inheritedFields(cls);
    const inits: string[] = [];

    const superArgs = ctor
      ? (ctor.superArgs ?? []).map(a => this.generateExpression(a))
      : this.hierarchy.inheritedConstructorParams(cls).map(p => this.sanitizeIdentifier(p.name));
    if (cls.extends && superArgs.length > 0) {
      inits.push(VALUE_CLASSES.has(cls.extends)
        ? `gs::${cls.extends}(${superArgs.join(', ')})`
        : `${this.baseSpelling(cls, cls.extends)}(${superArgs.join(', ')})`);
    }
    for (const field of cls.fields) {
      if (field.initializer && !inherited.has(field.name)) {
        inits.push(`${this.fieldName(field.name)}(${this.generateFieldValue(field)})`);
      }
    }

    const listed = params.map(p => this.generateCppParam(p));
    if (ctor?.settled) {
      // Defaults come before the base class and the fields, once: this one works them out, and the other goes on
      const given = ctor.settled.map(p => `(void)(${this.sanitizeIdentifier(p.name)} = ${this.generateExpression(p.value)}), `);
      if (cls.typeParams?.length) this.emit(this.templatePrefix(cls).trim());
      this.emit(`${this.classScope(cls)}::${className}(${listed.join(', ')})`);
      // (in braces, which are worked out from left to right)
      this.emit(`  : ${className}{(${given.join('')}gs::WithDefaults{}), ${params.map(p =>
        p.cell ? `gs_arg_${this.sanitizeIdentifier(p.name)}` : this.sanitizeIdentifier(p.name)).join(', ')}} {}`);
      this.emit('');
      listed.unshift('gs::WithDefaults');
    }
    if (cls.typeParams?.length) this.emit(this.templatePrefix(cls).trim());
    this.emit(`${this.classScope(cls)}::${className}(${listed.join(', ')})`);
    this.indent++;
    inits.forEach((init, i) => this.emit(`${i === 0 ? ': ' : ', '}${init}`));
    this.indent--;
    this.emit('{');
    this.indent++;
    if (cls.errorName) this.emit(`this->setName(${this.generateExpression(cls.errorName)});`);
    // Inherited fields given a new initial value here
    for (const field of cls.fields) {
      if (field.initializer && inherited.has(field.name)) {
        this.emit(`this->${this.fieldName(field.name)} = ${this.generateFieldValue(field)};`);
      }
    }
    if (ctor) {
      this.inConstructor = true;
      this.generateFunctionBody(ctor.body);
      this.inConstructor = false;
    }
    this.indent--;
    this.emit('}');
    this.emit('');
  }

  private generateSourceClass(cls: IRClassDecl, _inHeader = false): void {
    this.currentBaseClass = cls.extends ? this.baseSpelling(cls, cls.extends) : undefined;
    this.currentClass = cls;
    this.memberNames = this.namesInside(cls);
    this.inConstructor = false;

    // Constructors built as SSA blocks (hand-written IR) outside a hierarchy
    // keep the older form below
    const ctor = constructorOf(cls);
    const isBlockForm = !!ctor && !('statements' in ctor.body) && !this.hierarchy.isRelated(cls);
    const params = this.constructorParams(cls);
    if (params && !isBlockForm) {
      this.generateConstructor(cls, params);
    }

    // Constructor implementation (SSA block form)
    if (cls.constructor && isBlockForm) {
      const className = this.sanitizeIdentifier(cls.name);
      const params = cls.constructor.params.map(p => this.generateCppParam(p)).join(', ');
      
      // Generate initializer list from:
      // 1. Constructor parameters that match field names
      // 2. Field initializers (for fields with default values)
      const fieldInits: string[] = [];
      for (const field of cls.fields) {
        const param = cls.constructor.params.find(p => p.name === field.name);
        if (param) {
          // Field is initialized from constructor parameter
          fieldInits.push(`${this.fieldName(field.name)}(${this.sanitizeIdentifier(param.name)})`);
        } else if (field.initializer) {
          // Field has a default initializer
          const initValue = this.generateExpression(field.initializer);
          fieldInits.push(`${this.fieldName(field.name)}(${initValue})`);
        }
      }
      
      if (fieldInits.length > 0) {
        this.emit(`${className}::${className}(${params})`);
        this.indent++;
        for (let i = 0; i < fieldInits.length; i++) {
          const prefix = i === 0 ? ': ' : ', ';
          this.emit(`${prefix}${fieldInits[i]}`);
        }
        this.indent--;
        this.emit('{');
      } else {
        this.emit(`${className}::${className}(${params}) {`);
      }
      
      this.indent++;
      // Constructor body: skip if all fields were initialized via member initializer list
      // This handles the common pattern: constructor(a, b, c) { this.a = a; this.b = b; this.c = c; }
      // TODO: Properly filter out field assignments or transform constructor body
      if (fieldInits.length !== cls.fields.length) {
        this.generateFunctionBody(cls.constructor.body);
      }
      this.indent--;
      this.emit('}');
      this.emit('');
    }

    // Method implementations (a generic method of a plain class is defined in the header)
    const defined = cls.methods.filter(m => !(m.typeParams?.length && !cls.typeParams?.length));
    for (const method of defined) {
      this.generateMethodDefinition(cls, method);
      if (method !== defined[defined.length - 1]) {
        this.emit('');
      }
    }
    this.memberNames = new Set();
  }

  /** In ownership mode nothing else keeps an object alive while a generator or async method of its own runs */
  private holdsItself(method: IRMethod): boolean {
    return this.mode === 'ownership' && !method.isStatic && !method.typeParams?.length &&
      (method.returnType.kind === 'generator' ? this.isGenerator(method) && !method.returnType.async : !!method.async && method.returnType.kind === 'promise');
  }

  private generatorBody(method: string): string {
    return `gs_body_${this.methodName(method)}`;
  }

  private generateMethodDefinition(cls: IRClassDecl, method: IRMethod): void {
    const savedClass = this.currentClass;
    const savedNames = this.memberNames;
    this.memberNames = this.namesInside(cls);
    const savedBase = this.currentBaseClass;
    this.currentClass = cls;
    this.currentBaseClass = cls.extends ? this.baseSpelling(cls, cls.extends) : undefined;
    const staticMod = `${this.classScope(cls)}::`; // static ones too, which the class declares
    const returnType = this.generateCppType(method.returnType);
    const params = method.params.map(p => this.generateCppParam(p)).join(', ');

    // Track method return type for std::nullopt generation
    const previousReturnType = this.currentFunctionReturnType;
    this.currentFunctionReturnType = method.returnType;

    if (cls.typeParams?.length) this.emit(this.templatePrefix(cls).trim());
    if (method.typeParams?.length) this.emit(this.templateHead(method.typeParams));
    let name = this.methodName(method.name);
    if (this.holdsItself(method)) {
      // the method gives what runs its body, which keeps the object it reads
      const args = method.params.map(p => this.sanitizeIdentifier(p.name)).join(', ');
      this.emit(`${returnType} ${staticMod}${name}(${params}) {`);
      const keeping = method.async ? 'keeping' : 'holding';
      this.emit(`  return gs::${keeping}(this->weak_from_this().lock(), this->${this.generatorBody(method.name)}(${args}));`);
      this.emit('}');
      this.emit('');
      if (cls.typeParams?.length) this.emit(this.templatePrefix(cls).trim());
      name = this.generatorBody(method.name);
    }
    this.emit(`${returnType} ${staticMod}${name}(${params}) {`);
    this.indent++;
    this.emitCellParams(method.params);
    this.generateFunctionBody(method.body, method.async, this.isGenerator(method));
    this.indent--;
    this.emit('}');

    this.currentFunctionReturnType = previousReturnType;
    this.currentClass = savedClass;
    this.memberNames = savedNames;
    this.currentBaseClass = savedBase;
  }

  /** The value of a module constant, generated as any other expression is */
  private constantValue(constDecl: IRConstDecl): string {
    if (!constDecl.expression) return this.generateExpr(constDecl.value);
    this.atModuleScope = true;
    const code = this.generateExpression(constDecl.expression);
    this.atModuleScope = false;
    return code;
  }

  /** What a closure written in an expression captures: C++ forbids `[&]` outside any function */
  private get capture(): string {
    return this.atModuleScope ? '' : '&';
  }

  /**
   * An expression that takes steps: a closure called on the spot. A closure can't await or yield for the function it is
   * in, so if one of the `parts` does, the steps are a statement expression, which is part of the function itself
   */
  private inSteps(parts: unknown, steps: string, value: string, type?: string): string {
    if (suspends(parts)) return `({ ${steps} ${value}; })`;
    return `[${this.capture}]()${type ? ` -> ${type}` : ''} { ${steps} return ${value}; }()`;
  }

  /** A function called on the spot, some step of which awaits or yields for the function around it */
  private stepsInPlace(steps: IRStatement[], returnType: IRType): string {
    const last = steps[steps.length - 1];
    if (last?.kind !== 'return' || !last.value) throw new Error('What awaits here has to end with its value');
    const saved = { output: this.output, indent: this.indent };
    this.output = [];
    this.indent = 1;
    this.generateStatements(steps.slice(0, -1));
    const isNull = last.value.kind === 'literal' && last.value.value === null;
    const value = isNull && this.isUnionWithNull(returnType) ? this.absentOf(returnType) : this.generateExpression(last.value);
    const lines = this.output;
    Object.assign(this, saved);
    return `({\n${lines.map(line => line + '\n').join('')}  static_cast<std::type_identity_t<${this.generateCppType(returnType)}>>(${value});\n})`;
  }

  /** The texts joined by a StringBuilder */
  private joined(parts: unknown, texts: string[]): string {
    return `(${this.inSteps(parts, `auto sb = gs::StringBuilder(); ${texts.map(t => `sb.append(${t});`).join(' ')}`, 'sb.toString()')})`;
  }

  private generateSourceConst(constDecl: any): void {
    // Check if this is an optional type (T | null)
    const isOptionalType = constDecl.type.kind === 'union' && this.isUnionWithNull(constDecl.type);
    const isNullValue = constDecl.value.kind === 'literal' && (constDecl.value as IRLiteral).value === null;
    
    // For function types that aren't lambda literals, use std::function to match header
    // Lambda literals use auto and are emitted inline in header
    if (constDecl.type.kind === 'function') {
      const typeStr = constDecl.value.kind !== 'lambda'
        ? this.generateCppType(constDecl.type)
        : 'auto';
      this.emit(`${typeStr} ${this.sanitizeIdentifier(constDecl.name)} = ${this.constantValue(constDecl)};`);
      return;
    }
    
    // For mutable types (Map, Array, objects), don't use const in C++
    const needsConst = constDecl.type.kind === 'primitive' || 
                       (constDecl.type.kind === 'own' && constDecl.type.inner.kind === 'primitive') ||
                       (constDecl.type.kind === 'share' && constDecl.type.inner.kind === 'primitive');
    
    const typeStr = needsConst 
      ? `const ${this.generateCppType(constDecl.type)}`
      : this.generateCppType(constDecl.type);
    
    // Handle optional types with null values
    const valueExpr = (isOptionalType && isNullValue) 
      ? this.absentOf(constDecl.type)
      : this.constantValue(constDecl);
    
    this.emit(`${typeStr} ${this.sanitizeIdentifier(constDecl.name)} = ${valueExpr};`);
  }

  /**
   * Generate C++ code from AST-level function body
   */
  private isVoidType(type: IRType): boolean {
    return type.kind === 'primitive' && type.type === PrimitiveType.Void;
  }

  private generateFunctionBody(body: IRFunctionBody | IRBlock, isAsync?: boolean, isGenerator = false): void {
    // Track if we're in an async function for co_return vs return
    const wasAsync = this.isAsyncContext;
    this.isAsyncContext = isAsync ?? false;
    const wasGenerator = this.isGeneratorContext;
    this.isGeneratorContext = isGenerator;
    const wasLeaving = this.leaving;
    this.leaving = null;
    const endedBefore = this.generatorEnds;
    this.generatorEnds = false;
    
    // Support both old IRBlock format (from tests) and new IRFunctionBody format
    if ('statements' in body) {
      // New AST-level format
      if (isGenerator && !isAsync && finishes(body.statements)) {
        this.emit('auto& gs_generator = co_await gs::Finishes{};');
        this.generatorEnds = true;
      }
      this.generateStatements(body.statements);
      // An async function that ends without a co_return, and may have no co_await either,
      // would not be a coroutine at all
      const returns = this.currentFunctionReturnType;
      // (one with nothing to yield would be no coroutine, and one that ends says what it returns)
      if (isGenerator) this.emit(this.returnsNothing());
      if (isAsync && !isGenerator && returns?.kind === 'promise') {
        if (this.isVoidType(returns.resultType)) this.emit('co_return;');
        // (one that only throws has to be a coroutine too, or it throws at its caller)
        else if (!awaits(body.statements) && !returnsSomewhere(body.statements)) {
          this.emit(`co_return ${this.generateCppType(returns)}{};`);
        }
      }
    } else {
      // Old SSA-level format (IRBlock)
      for (const inst of body.instructions) {
        this.generateInstruction(inst);
      }
      this.generateTerminator(body.terminator);
    }
    
    this.isAsyncContext = wasAsync;
    this.isGeneratorContext = wasGenerator;
    this.leaving = wasLeaving;
    this.generatorEnds = endedBefore;
  }

  /**
   * Generate C++ code from AST-level statement
   */
  private generateStatement(stmt: IRStatement): void {
    // (a for has three expressions, each on its own, and statements in it see to themselves)
    const parts: unknown = stmt.kind === 'variableDeclaration' ? stmt.initializer
      : stmt.kind === 'expressionStatement' || stmt.kind === 'throw' ? stmt.expression
      : stmt.kind === 'assignment' ? stmt
      : stmt.kind === 'return' ? stmt.value
      : stmt.kind === 'while' ? stmt.condition
      : stmt.kind === 'for-of' ? stmt.iterable
      : stmt.kind === 'switch' ? [stmt.expression, stmt.cases.map(c => c.values)]
      : undefined;
    const leaving = this.leaving;
    const isLoop = stmt.kind === 'while' || stmt.kind === 'for' || stmt.kind === 'for-of';
    if (leaving && (isLoop || stmt.kind === 'switch')) {
      leaving.breaks++;
      if (isLoop) leaving.loops++;
    }
    const last = stmt.kind === 'expressionStatement' ? stmt.expression : stmt.kind === 'assignment' ? stmt.value
      : stmt.kind === 'variableDeclaration' ? stmt.initializer : undefined;
    const yields = this.generatorEnds && last?.kind === 'unary' && last.operator === UnaryOp.Yield;
    this.yieldOfStatement = yields ? last : null;
    this.calmly(parts, () => this.generateStatementCode(stmt));
    if (yields) this.generateEnding();
    if (leaving && (isLoop || stmt.kind === 'switch')) {
      leaving.breaks--;
      if (isLoop) leaving.loops--;
    }
  }

  private leaving: Leaving | null = null;
  private generatorEnds = false; // is it a generator that has something to do when it is told to end?
  private yieldOfStatement: IRExpression | null = null; // after which the statement asks whether to end

  /** After a yield: where the generator is told to end there, it returns, by way of the finally blocks around */
  private generateEnding(): void {
    this.emit(`if (gs_generator.ending()) ${this.leaving ? `{ gs_way${this.leaving.id} = -4; goto gs_finally${this.leaving.id}; }` : this.closedReturn()}`);
  }

  private closedReturn(): string {
    return this.givenType() ? 'co_return gs::Closed{};' : 'co_return;';
  }

  /** What the function being generated gives, once waited for */
  private givenType(): IRType | null {
    const returns = this.currentFunctionReturnType;
    if (this.isGeneratorContext) return returns?.kind === 'generator' && returns.returns ? returns.returns : null;
    return this.isAsyncContext && returns?.kind === 'promise' ? returns.resultType : returns;
  }

  /** `return v`, where the finally block is still to run: v is worked out now, and given after it */
  private leaveWith(leaving: Leaving, value: string, isPromise: boolean): void {
    if (value && isPromise) leaving.promises = true;
    else if (value) leaving.gives = true;
    const name = `gs_${isPromise ? 'promised' : 'given'}${leaving.id}`;
    const kept = !value ? '' : !isPromise && this.givenType()?.kind === 'typeParam' ? `void((${value}, ${name})); ` : `${name}.emplace(${value}); `;
    this.emit(`{ ${kept}gs_way${leaving.id} = ${!value ? -1 : isPromise ? -3 : -2}; goto gs_finally${leaving.id}; }`);
  }

  private generateReturn(stmt: Extract<IRStatement, { kind: 'return' }>): void {
    const leaving = this.leaving;
    if (!leaving) return this.generateReturnCode(stmt);
    const isPromise = this.isAsyncContext && stmt.value?.type.kind === 'promise';
    if (isPromise) return this.leaveWith(leaving, this.generateExpression(stmt.value!), true); // it is waited for after the block
    this.leaving = null;
    this.generateReturnCode(stmt);
    this.leaving = leaving;
    // (what comes before it, such as a call whose result is not wanted, stays as it is)
    const returned = /^\s*(?:co_)?return\b\s*([\s\S]*);$/.exec(this.output.pop()!)!;
    const given = this.givenType();
    if (!this.isAsyncContext && returned[1] && given && this.isVoidType(given)) this.emit(`${returned[1]};`);
    this.leaveWith(leaving, !this.isAsyncContext && given && this.isVoidType(given) ? '' : returned[1], false);
  }

  private generateReturnCode(stmt: Extract<IRStatement, { kind: 'return' }>): void {
    if (stmt.value) {
      const returnKeyword = this.isAsyncContext || this.isGeneratorContext ? 'co_return' : 'return';

      if (this.isGeneratorContext && !(this.currentFunctionReturnType?.kind === 'generator' && this.currentFunctionReturnType.returns)) {
        // (what it returns is nothing that next() could give)
        const done = this.generateExpression(stmt.value);
        if (done !== 'nullptr' && done !== 'undefined') this.emit(`${done};`);
        this.emit('co_return;');
        return;
      }
      if (this.isGeneratorContext && stmt.value.kind === 'literal' && (stmt.value as IRLiteral).value === null) {
        this.emit(this.returnsNothing());
        return;
      }
      
      // Check if we're returning null from a function with optional return type
      const isNullReturn = stmt.value.kind === 'literal' && (stmt.value as IRLiteral).value === null;
      const returnTypeIsOptional = this.currentFunctionReturnType && 
                                  this.currentFunctionReturnType.kind === 'union' && 
                                  this.isUnionWithNull(this.currentFunctionReturnType);
      
      const returns = this.currentFunctionReturnType;
      if (this.isAsyncContext && !this.isGeneratorContext && returns?.kind === 'promise' && this.isVoidType(returns.resultType)) {
        // there is nothing to give: what is returned is done, and waited for if it is a promise
        const done = this.generateExpression(stmt.value);
        if (done !== 'nullptr' && done !== 'undefined') {
          this.emit(`${stmt.value.type.kind === 'promise' ? `co_await ${done}` : done};`);
        }
        this.emit('co_return;');
        return;
      }

      let valueCode: string;
      if (isNullReturn && returnTypeIsOptional) {
        valueCode = this.absentOf(this.currentFunctionReturnType!);
      } else {
        valueCode = this.generateExpression(stmt.value);
        // (a promise of a T that may be void is waited for here)
        if (this.isAsyncContext && !this.isGeneratorContext && stmt.value.type.kind === 'promise' &&
            this.givenType()?.kind === 'typeParam') valueCode = `co_await ${valueCode}`;
      }
      
      // For void async functions, don't emit nullptr/undefined
      if (this.isAsyncContext && (valueCode === 'nullptr' || valueCode === 'undefined')) {
        this.emit(this.returnsNothing());
      } else {
        this.emit(`${returnKeyword} ${valueCode};`);
      }
    } else {
      this.emit(this.returnsNothing());
    }
  }

  /** `break` and `continue` that leave a try whose finally block is still to run */
  private leavesTry(stmt: Extract<IRStatement, { kind: 'break' | 'continue' }>): boolean {
    const leaving = this.leaving;
    if (!leaving) return false;
    const stays = stmt.label ? leaving.labels.has(`${stmt.label}_${stmt.kind}`)
      : (stmt.kind === 'break' ? leaving.breaks : leaving.loops) > 0;
    if (stays) return false;
    let way = leaving.ways.findIndex(w => w.kind === stmt.kind && (w as typeof stmt).label === stmt.label);
    if (way < 0) way = leaving.ways.push(stmt) - 1;
    this.emit(`{ gs_way${leaving.id} = ${way + 1}; goto gs_finally${leaving.id}; }`);
    return true;
  }

  /**
   * try with a finally block. However the try is left (at its end, by an error, return, break or
   * continue), that is kept, the block runs as any other code does, and then it is gone on with.
   * So the block may await, throw, or return something else
   */
  private generateFinally(stmt: Extract<IRStatement, { kind: 'try' }>): void {
    const id = this.lockCount++;
    const outer = this.leaving;
    const leaving: Leaving = { id, loops: 0, breaks: 0, labels: labelsIn([stmt.tryBlock, stmt.catchClause?.body]), ways: [], gives: false, promises: false };
    this.emit('{');
    this.indent++;
    this.emit(`int gs_way${id} = 0;`);
    this.emit(`std::optional<std::exception_ptr> gs_error${id};`);
    const at = this.output.length;
    this.emit('try {');
    this.indent++;
    this.leaving = leaving;
    if (stmt.catchClause) this.generateStatementCode({ ...stmt, finallyBlock: undefined });
    else this.generateStatements(stmt.tryBlock);
    this.leaving = outer;
    this.indent--;
    this.emit('}');
    this.emit(`catch (...) { gs_error${id} = std::current_exception(); }`);
    if (this.output.slice(at).some(line => line.includes(`goto gs_finally${id};`))) this.emit(`gs_finally${id}:;`);
    this.emit('{');
    this.indent++;
    this.generateStatements(stmt.finallyBlock!);
    this.indent--;
    this.emit('}');
    this.emit(`if (gs_error${id}) std::rethrow_exception(*gs_error${id});`);

    const returns = this.currentFunctionReturnType;
    const given = this.givenType();
    const kept: string[] = [];
    const goOn = (way: number, value: string, isPromise: boolean) => {
      this.emit(`if (gs_way${id} == ${way}) {`);
      this.indent++;
      if (outer) this.leaveWith(outer, value, isPromise);
      else this.emit(`${this.isAsyncContext || this.isGeneratorContext ? 'co_return' : 'return'}${value && ` ${value}`};`);
      this.indent--;
      this.emit('}');
    };
    const pad = '  '.repeat(this.indent);
    if (leaving.gives) kept.push(`${pad}${given!.kind === 'typeParam' ? 'gs::Kept' : 'std::optional'}<${this.generateCppType(given!)}> gs_given${id};`);
    if (leaving.promises) kept.push(`${pad}std::optional<${this.generateCppType(returns!)}> gs_promised${id};`);
    this.output.splice(at, 0, ...kept);
    if (this.output.slice(at).some(line => line.includes(`gs_way${id} = -1;`))) goOn(-1, '', false);
    if (this.output.slice(at).some(line => line.includes(`gs_way${id} = -4;`))) {
      this.emit(`if (gs_way${id} == -4) ${outer ? `{ gs_way${outer.id} = -4; goto gs_finally${outer.id}; }` : this.closedReturn()}`);
    }
    if (leaving.gives) goOn(-2, given!.kind === 'typeParam' ? `gs_given${id}.take()` : `std::move(*gs_given${id})`, false);
    if (leaving.promises) goOn(-3, outer ? `std::move(*gs_promised${id})` : `co_await std::move(*gs_promised${id})`, true);
    leaving.ways.forEach((way, i) => {
      this.emit(`if (gs_way${id} == ${i + 1}) {`);
      this.indent++;
      this.generateStatement(way);
      this.indent--;
      this.emit('}');
    });
    this.indent--;
    this.emit('}');
  }

  private generateStatementCode(stmt: IRStatement): void {
    switch (stmt.kind) {
      case 'variableDeclaration': {
        // Track the variable type for later use in expressions
        this.variableTypes.set(stmt.name, stmt.variableType);
        
        // For integer53 and number types, we need explicit type annotation
        // - integer53: auto with literal 0 will infer int instead of int64_t
        // - number: auto with integer division will infer int32_t instead of double
        const needsExplicitType = stmt.variableType.kind === 'primitive' && 
                                  (stmt.variableType.type === PrimitiveType.Integer53 ||
                                   stmt.variableType.type === PrimitiveType.Number) ||
                                  // an `object` takes whatever it is given, so it has to say that it does
                                  stmt.variableType.kind === 'object';
        
        // Check if this is an optional type (T | null) which became std::optional<T>
        const isOptionalType = stmt.variableType.kind === 'union' && this.isUnionWithNull(stmt.variableType);
        
        // For object types (Map, Array, classes), 'const' in TypeScript means the variable
        // can't be reassigned, but the object can still be mutated. In C++, we should not
        // apply 'const' to these types because it would make the object itself immutable.
        // Only apply 'const' to primitive types and simple values.
        const isObjectType = stmt.variableType.kind === 'map' || 
                            stmt.variableType.kind === 'set' || 
                            stmt.variableType.kind === 'array' ||
                            stmt.variableType.kind === 'class' ||
                            stmt.variableType.kind === 'struct' ||
                            // reading a generator moves it on
                            stmt.variableType.kind === 'generator';
        
        // Use const for immutable variables (const in source), but skip for object types
        const constQualifier = (stmt.mutable === false && !isObjectType) ? 'const ' : '';
        
        // Handle initializer value
        let initValue: string;
        if (stmt.initializer) {
          // Check if initializing optional type with null BEFORE generating the expression
          const isNullLiteral = stmt.initializer.kind === 'literal' && 
                               (stmt.initializer as IRLiteral).value === null;
          
          if (isOptionalType && isNullLiteral) {
            initValue = this.absentOf(stmt.variableType);
          } else {
            initValue = this.generateExpression(stmt.initializer);
          }
        } else {
          initValue = isOptionalType ? this.absentOf(stmt.variableType) : stmt.variableType.kind === 'object' ? 'gs::AnyObject()' : (needsExplicitType ? '0' : 'nullptr');
        }
        
        // A shared or borrowed local differs from what 'new' produces, so spell it out
        // (so does an Error from one of the program's own that it is made from)
        const given = stmt.initializer?.type;
        const isErrorOfOther = stmt.variableType.kind === 'class' && VALUE_CLASSES.has(stmt.variableType.name) &&
          given?.kind === 'class' && given.name !== stmt.variableType.name;
        const isSharedOrBorrowed = isErrorOfOther || stmt.variableType.kind === 'class' &&
          (stmt.variableType.ownership === Ownership.Share ||
           stmt.variableType.ownership === Ownership.Use);

        if (stmt.holdsItself && this.mode === 'ownership') {
          throw new Error(
            `Cannot compile '${stmt.name}' in ownership mode: it would hold a closure that holds '${stmt.name}', so neither would ever be freed. ` +
            `Hand the closure what it needs as a parameter, or make the functions that use each other methods of a class.`
          );
        }
        const isPlain = !stmt.cell && !stmt.initializer && !needsExplicitType && !isOptionalType;
        if (isPlain) {
          this.emit(`${this.generateCppType(stmt.variableType)} ${this.sanitizeIdentifier(stmt.name)}{};`);
        } else if (stmt.cell) {
          this.emitCell(stmt.name, stmt.variableType, stmt.initializer ? initValue : '');
        } else if (needsExplicitType || isOptionalType || stmt.variableType.kind === 'function' && (stmt.mutable !== false || !stmt.initializer) || isSharedOrBorrowed || stmt.variableType.kind === 'union' ||
            this.isNullableReference(stmt.variableType)) {
          const cppType = this.generateCppType(stmt.variableType);
          // (`const A* a` would be of an object that cannot change)
          this.emit(`${cppType.endsWith('*') ? '' : constQualifier}${cppType} ${this.sanitizeIdentifier(stmt.name)} = ${initValue};`);
        } else {
          this.emit(`${constQualifier}auto ${this.sanitizeIdentifier(stmt.name)} = ${initValue};`);
        }
        break;
      }
      
      case 'assignment': {
        const held = this.variableTypes.get(stmt.target);
        const empties = stmt.value.kind === 'literal' && stmt.value.value === null &&
          !!held && this.isUnionWithNull(held);
        const appended = held && this.appendInPlace(
          { kind: 'identifier', name: stmt.target, ofModule: stmt.ofModule, type: held }, stmt.value, stmt.ownWrites);
        if (appended) {
          this.emit(`${appended};`);
          break;
        }
        const value = empties ? this.absentOf(held!) : this.generateExpression(stmt.value);
        this.emit(`${this.spelled(stmt.target, stmt.ofModule)} = ${value};`);
        break;
      }
      
      case 'expressionStatement':
        // Skip void expressions (like console.log) which generate nullptr
        const assigned = stmt.expression;
        const exprCode =
          (assigned.kind === 'binary' && assigned.operator === BinaryOp.Assign
            ? this.appendInPlace(assigned.left, assigned.right, assigned.ownWrites)
            : null) ?? this.generateExpression(assigned);
        if (exprCode !== 'nullptr') {
          this.emit(`${exprCode};`);
        }
        break;
      
      case 'return':
        this.generateReturn(stmt);
        break;

      case 'throw': {
        this.emit(`gs::raise(${this.generateExpression(stmt.expression)});`);
        break;
      }
      
      case 'try': {
        if (stmt.finallyBlock?.length && !(this.isGeneratorContext && this.isAsyncContext)) {
          this.generateFinally(stmt);
          break;
        }
        // In an async generator, which may be done with while it waits in the try, the block runs when
        // what it is in goes
        // For try-finally or try-catch-finally, we need finally to run in all cases
        // C++ doesn't have native finally, so we use a scope guard pattern
        
        if (stmt.finallyBlock && stmt.finallyBlock.length > 0) {
          // Emit a lambda-based scope guard for finally
          this.emit('{');
          this.indent++;
          this.emit('// Scope guard to ensure finally block runs');
          this.emit('auto __finally_guard = [&]() {');
          this.indent++;
          for (const finallyStmt of stmt.finallyBlock) {
            this.generateStatement(finallyStmt);
          }
          this.indent--;
          this.emit('};');
          this.emit('struct __FinallyRunner {');
          this.indent++;
          this.emit('std::function<void()> func;');
          this.emit('~__FinallyRunner() { func(); }');
          this.indent--;
          this.emit('} __runner{__finally_guard};');
        }
        
        // (nothing can be awaited in a handler: what awaits runs after it, with the error it kept)
        const caught = stmt.catchClause && suspends(stmt.catchClause.body) ? `gs_caught${this.lockCount++}` : undefined;
        if (caught) {
          this.emit('{');
          this.indent++;
          this.emit(`std::exception_ptr ${caught};`);
        }
        this.emit('try {');
        this.indent++;
        this.generateStatements(stmt.tryBlock);
        this.indent--;
        this.emit('}');
        
        if (stmt.catchClause && caught) {
          this.emit(`catch (const gs::Error&) { ${caught} = std::current_exception(); }`);
          this.emit(`if (${caught}) {`);
          this.indent++;
          this.emit(`gs::Error ${this.sanitizeIdentifier(stmt.catchClause.variable)} = gs::errorIn(${caught}).gs_held();`);
          this.generateStatements(stmt.catchClause.body);
          this.indent--;
          this.emit('}');
          this.indent--;
          this.emit('}');
        } else if (stmt.catchClause) {
          const catchVar = this.sanitizeIdentifier(stmt.catchClause.variable);
          // Always caught as a gs::Error&, whichever class it is of, and kept as a value that knows which
          const thrown = `gs_thrown${this.lockCount++}`;
          this.emit(`catch (const gs::Error& ${thrown}) {`);
          this.indent++;
          this.emit(`gs::Error ${catchVar} = ${thrown}.gs_held();`);
          this.generateStatements(stmt.catchClause.body);
          this.indent--;
          this.emit('}');
        } else if (stmt.finallyBlock && stmt.finallyBlock.length > 0) {
          // C++ requires catch with try, so add a catch-all that re-throws when we have finally but no catch
          this.emit('catch (...) {');
          this.indent++;
          this.emit('throw; // re-throw after finally runs');
          this.indent--;
          this.emit('}');
        }
        
        if (stmt.finallyBlock && stmt.finallyBlock.length > 0) {
          // Close the scope guard block
          this.indent--;
          this.emit('}');
        }
        break;
      }
      
      case 'if':
        this.generateIf(stmt, null);
        break;
      
      case 'while':
        this.emit(`while (${this.condition(stmt.condition)}) {`);
        this.indent++;
        this.generateStatements(stmt.body);
        this.indent--;
        this.emit('}');
        break;
      
      case 'switch': {
        // C++ can switch on integers only. The clause that matches is found first, with the
        // equality JavaScript uses, and the switch then jumps to it, so a case still falls
        // through to the next one and break still leaves
        const id = this.lockCount++;
        const subject = `gs_switch${id}`;
        const index = `gs_case${id}`;
        const defaultAt = stmt.cases.findIndex(c => c.values === 'default');
        let chosen = String(defaultAt);
        for (let i = stmt.cases.length - 1; i >= 0; i--) {
          const { values, absent } = stmt.cases[i];
          if (values === 'default') continue;
          const tests = values.map(v => absent ? `${subject}.${absent}()` : this.generateExpression({
            kind: 'binary', operator: BinaryOp.Eq, left: { kind: 'identifier', name: subject, type: stmt.expression.type }, right: v, type: { kind: 'primitive', type: PrimitiveType.Boolean },
          })).join(' || ');
          chosen = `(${tests}) ? ${i} : ${chosen}`;
        }
        this.emit('{');
        this.indent++;
        this.emit(`auto ${subject} = ${this.generateExpression(stmt.expression)};`);
        this.emit(`int ${index} = ${chosen};`);
        this.emit(`switch (${index}) {`);
        this.indent++;
        stmt.cases.forEach((caseClause, i) => {
          this.emit(`case ${i}: {`);
          this.indent++;
          this.generateStatements(caseClause.body);
          this.indent--;
          this.emit('}');
        });
        this.indent--;
        this.emit('}');
        this.indent--;
        this.emit('}');
        break;
      }
      
      case 'for': {
        // Traditional for loop: for (init; condition; increment) { body }
        const initCode = stmt.init ? this.calmly(stmt.init, () => this.generateStatementInline(stmt.init!)) : '';
        const condCode = stmt.condition ? this.calmly(stmt.condition, () => this.condition(stmt.condition!)) : '';
        const incrCode = stmt.increment ? this.calmly(stmt.increment, () => this.generateExpression(stmt.increment!)) : '';
        
        // Check for array reserve optimization opportunity (works in both GC and ownership modes)
        const arrayReserve = this.detectArrayReserveOpportunity(stmt);
        
        if (arrayReserve) {
          // Emit reserve() before loop for better performance
          this.emit(`gs::expectUpTo(${this.generateExpression(arrayReserve.array)}, ${this.generateExpression(arrayReserve.bound)}${arrayReserve.mayEnd ? ', true' : ''});`);
        }
        
        this.emit(`for (${initCode}; ${condCode}; ${incrCode}) {`);
        this.indent++;
        this.generateStatements(stmt.body);
        this.indent--;
        this.emit('}');
        break;
      }
      
      case 'for-of': {
        // Range-based for loop in C++
        const varName = this.sanitizeIdentifier(stmt.variable);
        const eachName = stmt.cell ? `gs_each_${varName}` : varName;
        const iterableCode = this.generateExpression(stmt.iterable);

        if (stmt.await && stmt.iterable.type.kind === 'array') {
          // for await over an array: each element is awaited as it comes, when it is a promise
          const promised = stmt.iterable.type.element.kind === 'promise';
          const each = `gs_item_${varName}`;
          this.emit(`for (auto ${each} : gs::iterate(${iterableCode})) {`);
          this.indent++;
          this.emit(`auto ${eachName} = ${promised ? `co_await ${each}` : each};`);
          if (stmt.cell) this.emitCell(stmt.variable, stmt.variableType, eachName);
          this.generateStatements(stmt.body);
          this.indent--;
          this.emit('}');
          break;
        }

        if (stmt.await) {
          // for await: the next item is awaited, the loop ends at end()
          const it = `gs_it_${varName}`;
          const source = `gs_src_${varName}`;
          this.emit('{');
          this.indent++;
          this.emit(`auto ${source} = ${iterableCode};`);
          this.emit(`for (auto ${it} = co_await ${source}.begin(); ${it} != ${source}.end(); co_await ++${it}) {`);
          this.indent++;
          this.emit(`auto ${eachName} = *${it};`);
          if (stmt.cell) this.emitCell(stmt.variable, stmt.variableType, eachName);
          this.generateStatements(stmt.body);
          this.indent--;
          this.emit('}');
          this.indent--;
          this.emit('}');
          break;
        }
        
        this.emit(`for (auto ${eachName} : gs::iterate(${iterableCode})) {`);
        this.indent++;
        if (stmt.cell) this.emitCell(stmt.variable, stmt.variableType, eachName);
        this.generateStatements(stmt.body);
        this.indent--;
        this.emit('}');
        break;
      }
      
      case 'break':
        if (this.leavesTry(stmt)) break;
        this.emit(stmt.label ? `goto ${stmt.label}_break;` : 'break;');
        break;
      
      case 'continue':
        if (this.leavesTry(stmt)) break;
        this.emit(stmt.label ? `goto ${stmt.label}_continue;` : 'continue;');
        break;

      case 'label':
        this.emit(`${stmt.name}:;`);
        break;
      
      case 'block':
        this.emit('{');
        this.indent++;
        this.generateStatements(stmt.statements);
        this.indent--;
        this.emit('}');
        break;
      
      case 'functionDecl': {
        // Nested function declaration
        const funcName = this.sanitizeIdentifier(stmt.name);
        
        const params = this.generateDeclaredParams(stmt.params, stmt.typeParams);
        const types = this.closureTypes(stmt.typeParams);
        const captures = stmt.byReference ? [] : stmt.captures ?? [];
        const returnType = this.generateCppType(stmt.returnType);
        
        const capture = stmt.byReference ? '&' : this.captureList(captures);
        // One that calls itself is handed itself, under its own name
        // (and a coroutine reads its captures from the closure, which has to outlive the call)
        const isGenerator = this.isGenerator(stmt);
        const [open, close] = isGenerator ? ['gs::generatorClosure(', ')'] : stmt.async ? ['gs::asyncClosure(', ')'] : ['', ''];
        this.emit(stmt.recursive
          ? `auto ${funcName} = ${open}gs::Recursive([${capture}]${types}(const auto& ${funcName}` +
            `${params && ', '}${params}) -> ${returnType} {`
          : `auto ${funcName} = ${open}[${capture}]${types}(${params}) -> ${returnType} {`);
        
        this.indent++;
        const outerReturnType = this.currentFunctionReturnType;
        this.currentFunctionReturnType = stmt.returnType;
        this.emitCellAliases(captures);
        this.emitCellParams(stmt.params);
        
        // Generate function body statements. The function may outlive a lock
        const outerLocks = this.locks;
        this.locks = [];
        this.generateFunctionBody(stmt.body, stmt.async, isGenerator);
        this.locks = outerLocks;
        
        this.currentFunctionReturnType = outerReturnType;
        this.indent--;
        this.emit(stmt.recursive ? `})${close};` : `}${close};`);
        break;
      }
    }
  }

  /**
   * `s = s + more` as a statement, appending to `s` where it is: a copy of all of `s` each time
   * would make a loop of them quadratic. JavaScript reads `s` before it evaluates `more`, so this
   * is for when `more` cannot change `s`: it assigns nothing, and either calls nothing either or
   * `s` is written by no function but its own (`ownWrites`)
   */
  private appendInPlace(target: IRExpression, value: IRExpression, ownWrites?: boolean): string | null {
    const isString = (type: IRType) => type.kind === 'primitive' && type.type === 'string';
    if (target.kind !== 'identifier' || value.kind !== 'binary' || value.operator !== BinaryOp.Add) return null;
    const held = this.variableTypes.get(target.name);
    if (!isString(value.type) || !isString(target.type) || (held && !isString(held))) return null;
    const [first, ...rest] = this.collectStringConcatPartsAST(value);
    if (first.kind !== 'identifier' || first.name !== target.name || rest.length === 0) return null;
    if (rest.some(part => assigns(part) || (!ownWrites && mayChange(part)))) return null;
    const texts = rest.map(part => {
      const code = this.generateExpression(part);
      return isString(part.type) ? code : `gs::String::from(${code})`;
    });
    // (several are joined first, as one of them may read `s` too)
    const more = texts.length === 1 ? texts[0]
      : this.joined(rest, texts);
    return `${this.generateExpression(target)} += ${more}`;
  }

  /**
   * Collect all parts of a string concatenation chain (AST-level IRExpression)
   */
  private collectStringConcatPartsAST(expr: IRExpression): IRExpression[] {
    if (expr.kind !== 'binary' || expr.operator !== BinaryOp.Add) {
      return [expr];
    }
    
    const leftType = expr.left.type;
    const rightType = expr.right.type;
    const leftIsString = leftType.kind === 'primitive' && leftType.type === 'string';
    const rightIsString = rightType.kind === 'primitive' && rightType.type === 'string';
    
    // Only process string concatenations
    if (!leftIsString && !rightIsString) {
      return [expr];
    }
    
    // Recursively collect parts from left and right
    const leftParts = this.collectStringConcatPartsAST(expr.left);
    const rightParts = this.collectStringConcatPartsAST(expr.right);
    
    return [...leftParts, ...rightParts];
  }

  /**
   * Collect all parts of a string concatenation chain
   * Example: "a" + "b" + "c" -> ["a", "b", "c"]
   */
  private collectStringConcatParts(expr: IRExpr): IRExpr[] {
    if (expr.kind !== 'binary' || expr.op !== BinaryOp.Add) {
      return [expr];
    }
    
    const leftType = expr.left.type;
    const rightType = expr.right.type;
    const leftIsString = leftType.kind === 'primitive' && leftType.type === 'string';
    const rightIsString = rightType.kind === 'primitive' && rightType.type === 'string';
    
    // Only process string concatenations
    if (!leftIsString && !rightIsString) {
      return [expr];
    }
    
    // Recursively collect parts from left and right
    const leftParts = this.collectStringConcatParts(expr.left);
    const rightParts = this.collectStringConcatParts(expr.right);
    
    return [...leftParts, ...rightParts];
  }

  /**
   * Detect if a loop body has array.push() pattern that can benefit from reserve()
   * Pattern: for (let i = 0; i < size; i++) { arr.push(x); }
   * Returns: the array, and how many it may be given at most
   */
  private detectArrayReserveOpportunity({ init, condition, body }: Extract<IRStatement, { kind: 'for' }>): { array: IRExpression; bound: IRExpression; mayEnd: boolean } | null {
    if (condition?.kind !== 'binary' || condition.operator !== '<' && condition.operator !== '<=') return null;
    const bound = condition.right;
    const isNumber = bound.type.kind === 'primitive' && ([PrimitiveType.Number, PrimitiveType.Integer, PrimitiveType.Integer53] as string[]).includes(bound.type.type);
    if (!isNumber || bound.kind !== 'identifier' && !(bound.kind === 'literal' && typeof bound.value === 'number')) return null;
    // (what the loop declares is not there before it)
    const declared = [...init?.kind === 'block' ? init.statements : init ? [init] : [], ...body];
    const isOfLoop = (name: string): boolean => declared.some(s => 'name' in s && s.name === name);
    if (bound.kind === 'identifier' && isOfLoop(bound.name)) return null;
    // Look for arr.push(x) in loop body
    for (const stmt of body) {
      if (stmt.kind !== 'expressionStatement' || stmt.expression.kind !== 'call') continue;
      const { callee } = stmt.expression;
      if (callee.kind !== 'memberAccess' || callee.member !== 'push' || callee.object.kind !== 'identifier') continue;
      if (callee.object.type.kind === 'array' && !isOfLoop(callee.object.name)) {
        const code = JSON.stringify(body, (key, value) => /type$/i.test(key) ? undefined : value);
        return { array: callee.object, bound, mayEnd: /"kind":"(break|return|throw)"/.test(code) };
      }
    }
    return null;
  }

  /** What a for loop counts in: `auto i = 0` is an int */
  private counterType({ variableType, isWhole, initializer }: Extract<IRStatement, { kind: 'variableDeclaration' }>): string {
    if (variableType.kind !== 'primitive' || initializer?.type.kind !== 'primitive') return 'auto';
    if (variableType.type === PrimitiveType.Integer53) return 'int64_t';
    return variableType.type === PrimitiveType.Number && !isWhole ? 'double' : 'auto';
  }

  /**
   * Generate inline C++ code from a statement (for use in for loop init, etc.)
   * Returns code without trailing semicolon
   */
  private generateStatementInline(stmt: IRStatement): string {
    switch (stmt.kind) {
      case 'variableDeclaration':
        const start = stmt.initializer ? this.generateExpression(stmt.initializer) : 'nullptr';
        return `${this.counterType(stmt)} ${this.sanitizeIdentifier(stmt.name)} = ${stmt.atLimit ? `gs::unfolded(${start})` : start}`;
      
      case 'assignment':
        return `${this.spelled(stmt.target, stmt.ofModule)} = ${this.generateExpression(stmt.value)}`;
      
      case 'expressionStatement':
        return this.generateExpression(stmt.expression);
      
      default:
        return '';
    }
  }

  /**
   * Generate C++ code from AST-level expression
   */
  // ---------------------------------------------------------------------------
  // Locks on use<T> (ownership mode)
  // ---------------------------------------------------------------------------

  /** use<T> targets that a test holds, under the name of the strong reference */
  private locks: Array<{ key: string; name: string; dead: boolean }> = [];
  private lockCount = 0;
  /** The locks an if has taken, while its condition is generated */
  private conditionLocks: Map<string, { key: string; name: string; dead: boolean }> | null = null;

  private newLock(key: string): { key: string; name: string; dead: boolean } {
    return { key, name: `gs_lock${this.lockCount++}`, dead: false };
  }

  private isLocked(key: string): boolean {
    return this.locks.some(l => !l.dead && l.key === key);
  }

  private referenceKey(expr: IRExpression): string | null {
    return UseGuards.irKey(expr);
  }

  /**
   * `object?.rest`: `rest` is skipped, and gives an empty result, when the
   * object is empty. A variable or a chain of fields is simply tested twice;
   * anything else, such as a call, is evaluated once into a temporary.
   */
  private optionalExpression(
    object: IRExpression,
    rebuild: (object: IRExpression) => IRExpression,
    type: IRType
  ): string {
    if (this.isStdOptional(object.type)) return this.optionalOfValue(object, rebuild, type);
    const pure = this.referenceKey(object) !== null;
    const name = `gs_o${this.lockCount++}`;
    const subject: IRExpression = pure ? object : { kind: 'identifier', name, type: object.type };
    const tested = pure ? this.generateExpression(object) : name;
    const rebuilt = rebuild(subject);
    const access = this.generateExpression(rebuilt);
    const held = this.generateCppType(type);

    let result: string;
    if (this.isVoidResult(type)) {
      result = `(${tested} != nullptr ? (void)(${access}) : (void)0)`;
    } else if (type.kind === 'union' && this.isUnionWithNull(type)) {
      result = `(${tested} != nullptr ? ${held}(${access}) : ${held}())`;
    } else if (type.kind === 'primitive') {
      result = `(${tested} != nullptr ? ${access} : ${held}())`;
    } else {
      result = `(${tested} != nullptr ? ${access} : nullptr)`;
    }
    return pure ? result
      : this.inSteps([object, rebuilt], `auto ${name} = ${this.generateExpression(object)};`, result);
  }

  /**
   * What is called, in ownership mode kept until the call is over: running it may let go of
   * the object whose method it is, or of the function itself
   */
  private generateHeldCallee(callee: IRExpression, args: IRExpression[]): string {
    if (this.mode !== 'ownership') return this.generateExpression(callee);
    const isFunction = callee.kind === 'identifier' ? callee.type.kind === 'function' && this.assigned.has(callee.name)
      : callee.kind === 'memberAccess' && !!callee.field;
    if (isFunction) return `gs::held(${this.generateExpression(callee)})`;

    const saved = this.heldReceiver;
    this.heldReceiver = callee.kind === 'memberAccess' && this.mayBeLetGo(callee.object) &&
      !(this.quiet?.method(callee.member) && this.quiet.code(args)) ? callee.object : null;
    try {
      return this.generateExpression(callee);
    } finally {
      this.heldReceiver = saved;
    }
  }

  /** Is it an object of the program's, read from a place that may be given another while it is used? */
  private mayBeLetGo(object: IRExpression): boolean {
    const type = object.type.kind === 'union' && object.type.types.filter(t => !this.isNullType(t)).length === 1
      ? object.type.types.find(t => !this.isNullType(t))! : object.type;
    if (type.kind !== 'class' && type.kind !== 'interface') return false;
    // (reading through a use<T> holds the object as it is)
    if (type.ownership === Ownership.Use || type.ownership === Ownership.Value) return false;
    if (object.kind === 'identifier') {
      return !['this', 'super'].includes(object.name) && !this.userClassNames.has(object.name) && this.assigned.has(object.name);
    }
    return object.kind === 'memberAccess';
  }

  /** Generate code that makes one C++ expression of `parts`, knowing whether it is quiet */
  private calmly<T>(parts: unknown, generate: () => T): T {
    const outer = this.calm;
    this.calm = !!parts && !!this.quiet?.code(parts);
    try {
      return generate();
    } finally {
      this.calm = outer;
    }
  }

  /** Is a value of this type held in a std::optional, rather than as a pointer that may be null? */
  private isStdOptional(type: IRType): boolean {
    return type.kind === 'union' && this.isOptionalText(this.generateCppType(type));
  }

  /** obj?.x on a std::optional: the access is made on the value, when there is one */
  private optionalOfValue(
    object: IRExpression,
    rebuild: (object: IRExpression) => IRExpression,
    type: IRType
  ): string {
    const id = this.lockCount++;
    const present = (object.type as Extract<IRType, { kind: 'union' }>).types.filter(t => !this.isNullType(t));
    const value: IRExpression = {
      kind: 'identifier', name: `gs_p${id}`,
      type: present.length === 1 ? present[0] : { kind: 'union', types: present },
    };
    const rebuilt = rebuild(value);
    const access = this.generateExpression(rebuilt);
    const open = `auto gs_o${id} = ${this.generateExpression(object)};`;
    const maybe = this.generateCppType(object.type).startsWith('gs::Maybe<');
    const take = `auto gs_p${id} = ${maybe ? `gs::present(gs_o${id})` : `*gs_o${id}`};`;
    const there = maybe ? `!gs::isNothing(gs_o${id})` : `gs_o${id}`;
    if (suspends([object, rebuilt])) {
      if (this.isVoidResult(type)) return `({ ${open} if (${there}) { ${take} ${access}; } })`;
      const held = `std::type_identity_t<${this.generateCppType(type)}>`;
      return `({ ${open} ${there} ? ({ ${take} static_cast<${held}>(${access}); }) : ${held}(); })`;
    }
    return this.isVoidResult(type)
      ? `[${this.capture}]() { ${open} if (${there}) { ${take} ${access}; } }()`
      : `[${this.capture}]() -> ${this.generateCppType(type)} { ${open} if (!(${there})) return {}; ${take} return ${access}; }()`;
  }

  private isBoolean(type: IRType): boolean {
    return type.kind === 'primitive' && type.type === PrimitiveType.Boolean;
  }

  /** Is it an element, or the value of a key, that reads as something true where there is none: a pair, an array or a plain object? */
  private readsPlace(expr: IRExpression): expr is Extract<IRExpression, { kind: 'indexAccess' }> {
    if (expr.kind !== 'indexAccess') return false;
    const { type } = expr.object;
    const held = type.kind === 'array' ? type.element : type.kind === 'map' ? type.value : undefined;
    return !!held && (held.kind === 'class' ? VALUE_CLASSES.has(held.name) : !['primitive', 'bigint', 'function'].includes(held.kind));
  }

  /** An expression as a test: whether its value is true, as JavaScript has it */
  private condition(expr: IRExpression): string {
    if (expr.kind === 'binary' && (expr.operator === BinaryOp.And || expr.operator === BinaryOp.Or)) {
      return this.logical(expr);
    }
    if (this.readsPlace(expr)) return `gs::truthyIn(${this.generateExpression(expr.object)}, ${this.generateExpression(expr.index)})`;
    const code = this.generateExpression(expr);
    const boolean = expr.kind === 'binary' && COMPARISONS.has(expr.operator) ||
      expr.kind === 'unary' && expr.operator === UnaryOp.Not ||
      expr.kind === 'literal' && typeof expr.value === 'boolean';
    return boolean ? code : `gs::truthy(${code})`;
  }

  /**
   * In an if's condition, the right side of && or || reads what the left side
   * says is there through the locks the if has taken
   */
  private lockedRight<T>(expr: Extract<IRExpression, { kind: 'binary' }>, generate: () => T): T {
    if (!this.conditionLocks) return generate();
    const held = this.heldReferences(expr.left, expr.operator === BinaryOp.And)
      .map(ref => this.conditionLocks?.get(ref.key))
      .filter(lock => lock !== undefined && !this.isLocked(lock.key));
    const before = this.locks.length;
    this.locks.push(...held as Array<{ key: string; name: string; dead: boolean }>);
    const result = generate();
    this.locks.length = before;
    return result;
  }

  /** && and || of booleans, and of anything in a test */
  private logical(expr: Extract<IRExpression, { kind: 'binary' }>): string {
    const left = this.condition(expr.left);
    const right = this.lockedRight(expr, () => this.condition(expr.right));
    return `(${left} ${expr.operator} ${right})`;
  }

  /** `a || b` as a value: a if it is true, else b, and the other way round for && */
  private eitherOperand(expr: Extract<IRExpression, { kind: 'binary' }>): string {
    const left = this.generateExpression(expr.left);
    const right = this.lockedRight(expr, () => this.generateExpression(expr.right));
    const given = this.generateCppType(expr.type);
    const waits = suspends(expr);
    const [name, not] = [`gs_l${this.lockCount++}`, expr.operator === BinaryOp.Or ? '' : '!'];
    // (what gives nothing is awaited for its own sake)
    if (waits && (given === 'void' || this.isVoidResult(expr.right.type))) return `(${this.condition(expr.left)} ? ${not ? `(void)(${right}) : (void)0` : `(void)0 : (void)(${right})`})`;
    const type = given === 'void' ? `std::decay_t<decltype(${right})>` : given;
    const either = (test: string, value: string) => waits
      ? `${not}${test} ? gs::operand<${type}>(${value}) : gs::operand<${type}>(${right}); })`
      : `if (${not}${test}) return gs::operand<${type}>(${value}); return gs::operand<${type}>(${right}); }()`;
    const start = waits ? '({' : `[${this.capture}]() -> ${type} {`;
    if (this.readsPlace(expr.left)) {
      // (what holds it and where are worked out once, and then asked and read)
      const { object, index } = expr.left;
      const read = { ...expr.left, object: { kind: 'identifier', name: `${name}_in`, type: object.type }, index: { kind: 'identifier', name: `${name}_at`, type: index.type } } as IRExpression;
      return `${start} auto ${name}_in = ${this.generateExpression(object)}; auto ${name}_at = ${this.generateExpression(index)}; ` +
        either(`gs::truthyIn(${name}_in, ${name}_at)`, this.generateExpression(read));
    }
    return `${start} auto ${name} = ${left}; ${either(`gs::truthy(${name})`, name)}`;
  }

  /** A call that gives nothing back, or nothing but a possible absence */
  private isVoidResult(type: IRType): boolean {
    if (type.kind === 'union') return type.types.every(t => this.isVoidResult(t) || this.isNullType(t));
    return type.kind === 'primitive' && type.type === PrimitiveType.Void;
  }

  private isUseReference(type: IRType): boolean {
    if (type.kind === 'union') {
      const present = type.types.filter(t => !this.isNullType(t));
      return present.length === 1 && this.isUseReference(present[0]);
    }
    return (type.kind === 'class' || type.kind === 'interface') && type.ownership === Ownership.Use;
  }

  /** The use<T> references that a condition says are there when it is `when` */
  private heldReferences(
    cond: IRExpression,
    when: boolean
  ): Array<{ key: string; target: IRExpression }> {
    if (this.mode !== 'ownership') return [];
    return UseGuards.heldRefs(UseGuards.fromIr(cond), when)
      .map(ref => ({ key: ref.key, target: ref.node as IRExpression }))
      .filter(ref => ref.target && this.isUseReference(ref.target.type));
  }

  private assignsTo(code: unknown, key: string): boolean {
    return UseGuards.irAssigns(code, key);
  }

  private exitsBlock(statements: IRStatement[]): boolean {
    return UseGuards.irExits(statements);
  }

  /**
   * An if. A use<T> that its condition says is there is held in the branch
   * where it is: `if (x)` and `if (x && y)` in the then branch, `if (!x) ... else`
   * in the else branch. Nothing the branch calls can destroy it. `rest` is what
   * follows in the same list: after `if (!x) return;` it holds x too, and the
   * locks it returns are for the caller to keep for that long.
   */
  private generateIf(stmt: Extract<IRStatement, { kind: 'if' }>, rest: IRStatement[] | null) {
    const exits = !stmt.elseBranch && rest !== null && this.exitsBlock(stmt.thenBranch);
    const usable = (refs: Array<{ key: string; target: IRExpression }>, code: unknown) =>
      refs.filter(ref => !this.isLocked(ref.key) && !this.assignsTo(code, ref.key));
    const whenTrue = usable(this.heldReferences(stmt.condition, true), stmt.thenBranch);
    const falseRefs = this.heldReferences(stmt.condition, false);
    const whenFalse = stmt.elseBranch ? usable(falseRefs, stmt.elseBranch) : [];
    const afterwards = exits && rest ? usable(falseRefs, rest) : [];

    // One lock for each reference, taken before the condition is tested
    const locks = new Map<string, { key: string; name: string; dead: boolean }>();
    const taken: string[] = [];
    for (const ref of [...whenTrue, ...whenFalse, ...afterwards]) {
      if (locks.has(ref.key)) continue;
      const lock = this.newLock(ref.key);
      locks.set(ref.key, lock);
      taken.push(`auto ${lock.name} = ${this.generateExpression(ref.target)}.lock();`);
    }
    const scoped = locks.size > 0 && afterwards.length === 0;
    if (scoped) { this.emit('{'); this.indent++; }
    taken.forEach(line => this.emit(line));

    const locksBefore = this.locks.length;
    const outerConditionLocks = this.conditionLocks;
    this.conditionLocks = locks;
    const condition = this.calmly(stmt.condition, () => this.condition(stmt.condition));
    this.conditionLocks = outerConditionLocks;
    this.emit(`if (${condition}) {`);
    this.indent++;
    whenTrue.forEach(ref => this.locks.push(locks.get(ref.key)!));
    this.generateStatements(stmt.thenBranch);
    this.locks.length = locksBefore;
    this.indent--;
    if (stmt.elseBranch) {
      this.emit('} else {');
      this.indent++;
      whenFalse.forEach(ref => this.locks.push(locks.get(ref.key)!));
      this.generateStatements(stmt.elseBranch);
      this.locks.length = locksBefore;
      this.indent--;
    }
    this.emit('}');
    if (scoped) { this.indent--; this.emit('}'); }
    return afterwards.map(ref => locks.get(ref.key)!);
  }

  /** A list of statements, which can hold a use<T> for the rest of the list */
  private generateStatements(statements: IRStatement[]): void {
    const locksBefore = this.locks.length;
    statements.forEach((stmt, i) => {
      if (stmt.kind === 'if') {
        this.locks.push(...this.generateIf(stmt, statements.slice(i + 1)));
      } else {
        this.generateStatement(stmt);
      }
    });
    this.locks.length = locksBefore;
  }

  /** Reads whose value is to be taken before what follows them is evaluated */
  private takenNow = new WeakSet<IRExpression>();

  /**
   * In `f(n, n++)` and `s + reset()`, the first is what it was before the second: mark each
   * variable, field or element read that something evaluated after it might change
   */
  private keepOrder(expr: IRExpression): void {
    const node = expr as any;
    const unordered = [BinaryOp.Assign, BinaryOp.And, BinaryOp.Or, BinaryOp.Coalesce] as unknown[];
    const operands: IRExpression[] =
      node.kind === 'call' || node.kind === 'new' || node.kind === 'newExpression' ? node.arguments ?? []
      : node.kind === 'binary' && !unordered.includes(node.operator) ? [node.left, node.right]
      : [];
    let changes = false;
    for (let i = operands.length - 1; i >= 0; i--) {
      if (changes && (this.isHeldRead(operands[i]) || this.isObjectRead(operands[i]))) this.takenNow.add(operands[i]);
      changes ||= mayChange(operands[i]);
    }
    // s.concat(grow()) is of what s was: the object comes before the arguments
    const object = node.kind === 'call' && node.callee.kind === 'memberAccess' ? node.callee.object : undefined;
    if (object && changes && this.isHeldRead(object) &&
        (['array', 'map', 'set'].includes(object.type.kind) || object.type.type === PrimitiveType.String)) {
      this.takenNow.add(object);
    }
  }

  /** Is it a read of something stored, of a kind a copy of which is the same value? */
  private isHeldRead(expr: IRExpression): boolean {
    const node = expr as any;
    if (!['identifier', 'variable', 'memberAccess', 'indexAccess'].includes(node.kind)) return false;
    if (node.name === 'this') return false;
    // (a plain object and a tuple are values here, and one changed later is read changed)
    return ['primitive', 'bigint', 'array', 'map', 'set', 'class', 'union', 'nullable'].includes(node.type?.kind);
  }

  /** Is it a read of an object, which a parameter may refer to where it is? */
  private isObjectRead(expr: IRExpression): boolean {
    return this.mode === 'ownership' && isCounted(expr.type) &&
      ['identifier', 'memberAccess', 'indexAccess', 'conditional', 'cast'].includes(expr.kind) &&
      !(expr.kind === 'identifier' && expr.name === 'this');
  }

  private generateExpression(expr: IRExpression): string {
    if (this.takenNow.has(expr)) {
      this.takenNow.delete(expr);
      const read = this.generateExpression(expr);
      this.takenNow.add(expr);
      return `gs::valueNow(${read})`;
    }
    this.keepOrder(expr);
    if (this.locks.length > 0 && (expr.kind === 'identifier' || expr.kind === 'memberAccess')) {
      const lock = this.locks.find(l => !l.dead && l.key === this.referenceKey(expr));
      if (lock) return lock.name;
    }
    switch (expr.kind) {
      case 'literal':
        if (expr.value === null) {
          return this.isUnionWithNull(expr.type) ? this.absentOf(expr.type) : 'nullptr';
        } else if (typeof expr.value === 'string') {
          return expr.type.kind === 'bigint' ? `gs::BigInt("${expr.value}")` : cppStringLiteral(expr.value);
        } else if (typeof expr.value === 'boolean') {
          return expr.value ? 'true' : 'false';
        } else {
          return cppNumber(expr.value);
        }
      
      case 'identifier':
        // The C++ 'this' keyword, not a variable that needs renaming
        if (expr.name !== 'this') {
          const typeArgs = expr.typeArgs?.map(t => this.generateCppType(t)).join(', ');
          if (expr.name === 'NaN' && !this.variableTypes.has(expr.name)) return 'std::numeric_limits<double>::quiet_NaN()';
          if (expr.name === 'Infinity' && !this.variableTypes.has(expr.name)) return 'std::numeric_limits<double>::infinity()';
          // Boolean handed to filter and the like, rather than called
          if (expr.name === 'Boolean' && !this.variableTypes.has(expr.name)) return '[](const auto& gs_v) { return gs::truthy(gs_v); }';
          // (the timers are the runtime's, which a call with a lambda cannot find by its arguments)
          if (['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'].includes(expr.name) && !this.variableTypes.has(expr.name)) {
            return `gs::${expr.name}`;
          }
          return this.spelled(expr.name, expr.ofModule) + (typeArgs ? `<${typeArgs}>` : '');
        }
        // 'this' used as a value (member access handles its own case): in
        // ownership mode it has to be a counted reference
        return this.mode === 'ownership' ? this.generateSharedThis() : 'this';
      
      case 'binary': {
        // Reading an element gives a copy, so writing one is a call that also
        // grows the array
        if (expr.operator === BinaryOp.Assign && expr.left.kind === 'memberAccess' && this.isErrorName(expr.left)) {
          const read = this.generateExpression(expr.left);
          return `${read.slice(0, -'name()'.length)}setName(${this.generateExpression(expr.right)})`;
        }
        if (expr.operator === BinaryOp.Assign && expr.left.kind === 'memberAccess' &&
            expr.left.member === 'length' && expr.left.object.type.kind === 'array') {
          return `${this.generateExpression(expr.left.object)}.setLength(${this.generateExpression(expr.right)})`;
        }
        if (expr.operator === BinaryOp.Assign && expr.left.kind === 'indexAccess' &&
            expr.left.object.type.kind === 'map') {
          const map = this.generateExpression(expr.left.object);
          const key = this.generateExpression(expr.left.index);
          const value = this.generateExpression(expr.right);
          return `gs::putIn(${map}, ${key}, ${value})`;
        }
        if (expr.operator === BinaryOp.Assign && expr.left.kind === 'indexAccess' && isOneOfSeveral(expr.left.object.type)) {
          return `gs::writeIn(${[expr.left.object, expr.left.index, expr.right].map(e => this.generateExpression(e)).join(', ')})`;
        }
        if (expr.operator === BinaryOp.Assign && expr.left.kind === 'indexAccess' &&
            expr.left.object.type.kind === 'array') {
          const array = this.generateExpression(expr.left.object);
          const index = this.generateExpression(expr.left.index);
          return `${array}.set(static_cast<int>(${index}), ${this.generateExpression(expr.right)})`;
        }

        // && and || give one of their operands, which is a boolean only if they are
        if (expr.operator === BinaryOp.And || expr.operator === BinaryOp.Or) {
          return this.isBoolean(expr.type) ? this.logical(expr) : this.eitherOperand(expr);
        }

        // a ?? b: the value of a, or b when a is empty
        if (expr.operator === BinaryOp.Coalesce) {
          const left = this.generateExpression(expr.left);
          const isHeldMaybe = this.isOptionalField(expr.left) || !!expr.left.type && this.isUnionWithNull(expr.left.type);
          const right = !isHeldMaybe && this.isRuledOut(expr.right.type, expr.type)
            ? `gs::ruledOut<${this.generateCppType(expr.type)}>(${this.generateExpression(expr.right)})` : this.generateExpression(expr.right);
          // (number | null ?? '-' comes to a number or a string, which neither side is by itself, and
          // string | null ?? number | null to either or nothing)
          const whole = expr.type.kind === 'union' ? this.generateCppType(expr.type) : '';
          if (/^(std::optional<)?gs::Union</.test(whole) &&
              [expr.left, expr.right].some(side => this.isOptionalField(side) || side.type && this.generateCppType(side.type) !== whole)) {
            const [a, b] = ['gs_l', right].map(side => `gs::eitherAs<${whole}>(${side})`);
            if (suspends(expr)) return `({ auto gs_l = ${left}; !gs::isNothing(gs_l) ? ${a} : ${b}; })`;
            return `[${this.capture}]() -> ${whole} { auto gs_l = ${left}; if (!gs::isNothing(gs_l)) return ${a}; return ${b}; }()`;
          }
          if (this.isOptionalField(expr.left) || this.isUnionWithNull(expr.left.type)) {
            // A std::optional. b is only evaluated when it is needed
            // where b may be absent too, a is kept as it is held, and is all there is to it if b always is
            if (expr.right.kind === 'literal' && expr.right.value === null) return left;
            const optional = this.isOptionalField(expr.right) || this.isUnionWithNull(expr.right.type);
            const maybe = !!expr.left.type && this.generateCppType(expr.left.type).startsWith('gs::Maybe<');
            const simple = !optional && !maybe && (expr.right.kind === 'literal' || expr.right.kind === 'identifier');
            return simple
              ? `(${left}).value_or(${right})`
              : this.inSteps(expr, `auto gs_l = ${left};`,
                `${maybe ? '!gs::isNothing(gs_l)' : 'gs_l.has_value()'} ? ${optional ? 'gs_l' : maybe ? 'gs::present(gs_l)' : '*gs_l'} : ${right}`);
          }
          // A pointer, a counted or weak reference, or a value TypeScript takes to be there
          // (narrowed to a value, a ?? b may still come to the absent b)
          const absent = this.isOptionalField(expr.right) || this.isUnionWithNull(expr.right.type);
          // (two classes, of which one extends the other: it comes to that one)
          const [ofLeft, ofRight, ofBoth] = [expr.left.type, expr.right.type, expr.type].map(t => this.isPointed(this.unwrapType(t)) ? this.generateCppType(t) : '');
          const related = ofLeft && ofRight && ofBoth && ofLeft !== ofRight ? ofBoth : undefined;
          if (suspends(expr)) {
            const type = `std::type_identity_t<${related ? related : absent ? this.generateCppType(expr.right.type) : 'std::decay_t<decltype(gs_l)>'}>`;
            return `({ auto gs_l = ${left}; !gs::isNothing(gs_l) ? static_cast<${type}>(gs_l) : static_cast<${type}>(${right}); })`;
          }
          const result = absent ? right : left;
          return `[${this.capture}]() -> ${related ?? `std::decay_t<decltype(${result})>`} { auto gs_l = ${left}; if (!gs::isNothing(gs_l)) return gs_l; return ${right}; }()`;
        }

        // Assigning null empties what is stored as a std::optional
        if (expr.operator === BinaryOp.Assign && expr.right.kind === 'literal' &&
            expr.right.value === null &&
            (this.isOptionalField(expr.left) || this.isUnionWithNull(expr.left.type))) {
          return `(${this.generateExpression(expr.left)} = ${this.isUnionWithNull(expr.left.type) ? this.absentOf(expr.left.type) : 'std::nullopt'})`;
        }

        // v === null and v === undefined ask the value itself, as not every type has a null to compare with
        if (expr.operator === BinaryOp.Eq || expr.operator === BinaryOp.Ne) {
          const isNull = (side: IRExpression) => side.kind === 'literal' && side.value === null;
          const asked = isNull(expr.right) ? expr.left : isNull(expr.left) ? expr.right : undefined;
          if (asked) return `${expr.operator === BinaryOp.Eq ? '' : '!'}gs::isNothing(${this.generateExpression(asked)})`;
        }

        const left = this.generateExpression(expr.left);
        const right = this.generateExpression(expr.right);
        
        // Special handling for + operator with strings (string concatenation)
        if (expr.operator === BinaryOp.Add) {
          const leftType = expr.left.type;
          const rightType = expr.right.type;
          const leftIsString = leftType.kind === 'primitive' && leftType.type === 'string';
          const rightIsString = rightType.kind === 'primitive' && rightType.type === 'string';
          
          // If either operand is a string, convert both to strings and concatenate
          if (leftIsString || rightIsString) {
            // Check if this is a string concatenation chain (e.g., "a" + "b" + "c")
            // Use StringBuilder for chains of 3+ concatenations (avoid lambda overhead for simple cases)
            const parts = this.collectStringConcatPartsAST(expr);
            if (parts.length >= 3) {
              // Generate StringBuilder code
              const builderParts = parts.map(part => {
                const partType = part.type;
                const partIsString = partType.kind === 'primitive' && partType.type === 'string';
                const partExpr = this.generateExpression(part);
                return partIsString ? partExpr : `gs::String::from(${partExpr})`;
              });
              
              return this.joined(parts, builderParts);
            }
            
            // For short chains, use simple concatenation
            const leftStr = leftIsString ? left : `gs::String::from(${left})`;
            const rightStr = rightIsString ? right : `gs::String::from(${right})`;
            return `(${leftStr} + ${rightStr})`;
          }
        }
        
        // BigInt has operators of its own, except ** and the bitwise ones
        if (expr.left.type.kind === 'bigint' && expr.right.type.kind === 'bigint') {
          if (expr.operator === BinaryOp.Pow) return `gs::BigInt::pow(${left}, ${right})`;
          if (expr.operator !== BinaryOp.UShr) return `(${left} ${expr.operator} ${right})`;
          throw new Error('>>> is not defined on a bigint');
        }

        // Special handling for modulo operator on floating-point types
        if (expr.operator === BinaryOp.Mod) {
          // Check if we're dealing with floating-point types (number in TypeScript)
          const leftType = expr.left.type;
          const rightType = expr.right.type;
          const isFloatingPoint = 
            (leftType.kind === 'primitive' && leftType.type === 'number') ||
            (rightType.kind === 'primitive' && rightType.type === 'number');
          
          if (isFloatingPoint) {
            return `gs::remainder(${left}, ${right})`;
          }
        }
        
        // ** and the bitwise operators, which work on 32-bit integers as in JavaScript
        switch (expr.operator) {
          case BinaryOp.InstanceOf: {
            const target = expr.right.kind === 'identifier' ? expr.right.name : undefined;
            const source = this.objectName(expr.left.type);
            if (!target || !source) return `false`;
            // a caught Error asked which of the built-in ones it is
            const builtIn = (name: string) => VALUE_CLASSES.has(name) && name !== 'Date';
            if (builtIn(target) && (builtIn(source) || this.derivesFromError(source))) {
              const mayBeAbsent = expr.left.type.kind === 'union';
              if ((target === 'Error' || source === target) && !mayBeAbsent) return 'true';
              return builtIn(source) ? `gs::isError<gs::${target}>(${left})` : `(dynamic_cast<const gs::${target}*>(${left}) != nullptr)`;
            }
            if (VALUE_CLASSES.has(source) && this.derivesFromError(target)) {
              return `gs::isError<${this.sanitizeIdentifier(target)}>(${left})`;
            }
            if (VALUE_CLASSES.has(source)) return source === target ? 'true' : 'false';
            if (source === target) return `(${left} != nullptr)`;
            if (!this.hierarchy.isPolymorphic(source) || !this.hierarchy.isPolymorphic(target)) return `false`;
            return `gs::is_type<${this.sanitizeIdentifier(target)}>(${left})`;
          }
          case BinaryOp.Pow:
            return `std::pow(static_cast<double>(${left}), static_cast<double>(${right}))`;
          case BinaryOp.BitAnd:
          case BinaryOp.BitOr:
          case BinaryOp.BitXor:
            return `static_cast<double>(gs::toInt32(${left}) ${expr.operator} gs::toInt32(${right}))`;
          case BinaryOp.Shl:
            return `static_cast<double>(static_cast<int32_t>(static_cast<uint32_t>(gs::toInt32(${left})) << (gs::toUint32(${right}) & 31)))`;
          case BinaryOp.Shr:
            return `static_cast<double>(gs::toInt32(${left}) >> (gs::toUint32(${right}) & 31))`;
          case BinaryOp.UShr:
            return `static_cast<double>(gs::toUint32(${left}) >> (gs::toUint32(${right}) & 31))`;
        }

        // Special handling for division: always use floating-point division
        // This matches JavaScript semantics where / always produces a number
        if (expr.operator === BinaryOp.Div) {
          // Always cast to double to ensure floating-point division
          return `(static_cast<double>(${left}) / static_cast<double>(${right}))`;
        }
        
        return `(${expr.inDouble ? `static_cast<double>(${left})` : left} ${expr.operator} ${right})`;
      }
      
      case 'unary': {
        const operand = this.generateExpression(expr.operand);
        if (expr.operator === 'typeof') {
          // typeof in GoodScript returns a string
          return `gs::typeOf(${operand})`;
        }
        if (expr.operator === 'yield') return this.isVoidType(expr.type) ? `(co_yield ${operand})`
          : `(co_yield ${operand}).${this.generatorEnds && this.yieldOfStatement !== expr ? 'within' : 'get'}()`;
        if (expr.operator === UnaryOp.Not) return `!${this.condition(expr.operand)}`;
        return `(${this.applyUnary(expr.operator, expr.inDouble ? `static_cast<double>(${operand})` : operand)})`;
      }
      
      case 'await': {
        const expression = this.generateExpression(expr.expression);
        // A test holds until the next await: after it the target is tested again
        this.locks.forEach(lock => { lock.dead = true; });
        return `(co_await ${expression})`;
      }
      
      case 'call': {
        const steps = stepsOf(expr);
        if (steps && suspends(steps, true)) return this.stepsInPlace(steps, expr.type);

        // obj?.method(args): the whole call is skipped when obj is empty
        if (expr.callee.kind === 'memberAccess' && expr.callee.optional) {
          const callee = expr.callee;
          return this.optionalExpression(callee.object,
            object => ({ ...expr, callee: { ...callee, optional: false, object } }), expr.type);
        }

        // the same of a value of one of several types
        if (expr.callee.kind === 'identifier' && expr.callee.optional) {
          const { callee, arguments: [object, ...others] } = expr;
          return this.optionalExpression(object,
            object => ({ ...expr, callee: { ...callee, optional: false }, arguments: [object, ...others] }), expr.type);
        }

        // a generic function declared inside another is told its types by an argument for each
        if (expr.callee.kind === 'identifier' && expr.callee.tagged && expr.callee.typeArgs) {
          const { typeArgs, tagged: _, ...callee } = expr.callee;
          this.toldCallees.add(callee);
          const code = this.generateExpression({ ...expr, callee });
          const open = `${this.generateExpression(callee)}(`;
          if (!code.startsWith(open)) throw new Error(`Cannot compile the call of '${callee.name}': it is a generic function declared inside another`);
          const tags = typeArgs.map(t => `gs::Type<${this.generateCppType(t)}>{}`).join(', ');
          return `${open}${tags}${code[open.length] === ')' ? '' : ', '}${code.slice(open.length)}`;
        }

        // BigInt(x) makes a bigint, and Number(x) of a bigint a number
        if (expr.callee.kind === 'identifier' && (expr.callee.name === 'gs_is' || expr.callee.name === 'gs_as' || expr.callee.name === 'gs_narrow' || expr.callee.name === 'gs_cast' || expr.callee.name === 'gs_refine' || expr.callee.name === 'gs_refineAll') && expr.arguments.length === 1) {
          const alternative = this.generateCppType(expr.callee.typeArgs![0]);
          return `gs::${expr.callee.name.slice(3)}<${alternative}>(${this.generateExpression(expr.arguments[0])})`;
        }
        if (expr.callee.kind === 'identifier' && expr.callee.name === 'gs::shown') {
          return `gs::shown<${this.nothingText(expr.callee.nothing)}>(${expr.arguments.map(a => this.generateExpression(a)).join(', ')})`;
        }
        if (expr.callee.kind === 'identifier' && ['gs::valuesOf', 'gs::entriesOf'].includes(expr.callee.name)) {
          return `${expr.callee.name}<${this.generateCppType(expr.callee.typeArgs![0])}>(${this.generateExpression(expr.arguments[0])})`;
        }
        if (expr.callee.kind === 'identifier' && ['gs_readIn', 'gs_findIn', 'gs_throwing', 'gs_givingNothing'].includes(expr.callee.name)) {
          const element = this.generateCppType(expr.callee.typeArgs![0]);
          return `gs::${expr.callee.name.slice(3)}<${element}>(${expr.arguments.map(a => this.generateExpression(a)).join(', ')})`;
        }
        if (expr.callee.kind === 'identifier' && expr.callee.name === 'gs_isTypeof') {
          const [held, word] = expr.arguments;
          return `${this.generateExpression(held)}.isTypeof(${JSON.stringify((word as IRLiteral).value)})`;
        }
        if (expr.callee.kind === 'identifier' && expr.callee.name === 'gs_class') {
          const [signature, instance] = expr.callee.typeArgs!;
          const [name, base, make] = expr.arguments;
          const said = [name, base].map(a => JSON.stringify((a as IRLiteral).value).replace(/^null$/, 'nullptr')).join(', ');
          return `${this.generateCppType(signature)}(gs::classInfo<${this.generateCppType(instance)}>(${said})${make ? `, ${this.generateExpression(make)}` : ''})`;
        }
        if (expr.callee.kind === 'identifier' && expr.callee.name === 'gs_asClass') {
          return `${this.generateCppType(expr.callee.typeArgs![0])}(${this.generateExpression(expr.arguments[0])})`;
        }
        if (expr.callee.kind === 'identifier' && expr.callee.name === 'gs_none') {
          return `(void(${this.generateExpression(expr.arguments[0])}), std::type_identity_t<${this.generateCppType(expr.callee.typeArgs![0])}>{})`;
        }
        if (expr.callee.kind === 'identifier' && expr.callee.name === 'gs_never') {
          return `(${this.generateExpression(expr.arguments[0])}, gs::never<${this.generateCppType(expr.callee.typeArgs![0])}>())`;
        }
        if (expr.callee.kind === 'identifier' && expr.callee.name === 'gs_field' && expr.arguments.length === 2) {
          const written = String((expr.arguments[1] as IRLiteral).value);
          const [field, member] = [this.fieldName(written), this.fieldName(written, true)];
          return `gs::visitAs<${this.generateCppType(expr.type)}>(${this.generateExpression(expr.arguments[0])}, [${this.capture}](auto& gs_a) { ` +
            `if constexpr (requires { gs::deref(gs_a).${field}; }) return gs::deref(gs_a).${field}; ` +
            // (the size of a Map or a Set is a function)
            `else if constexpr (requires { gs::deref(gs_a).${member}(); }) return gs::deref(gs_a).${member}(); ` +
            `else return gs::deref(gs_a).${member}; })`;
        }
        if (expr.callee.kind === 'identifier' && expr.callee.name === 'gs_promiseAllOf') {
          const tuple = this.generateCppType(expr.callee.typeArgs![0]);
          return `gs::promiseAllOf<${tuple}>(${expr.arguments.map(a => this.generateExpression(a)).join(', ')})`;
        }
        if (expr.callee.kind === 'identifier' && expr.callee.name === 'gs_promiseAll' && expr.arguments.length === 1) {
          return `gs::promiseAll(${this.generateExpression(expr.arguments[0])})`;
        }
        if (expr.callee.kind === 'identifier' && expr.callee.name === 'gs_restOf' && expr.arguments.length === 1) {
          const tuple = expr.arguments[0].type;
          return `std::get<${tuple.kind === 'tuple' ? tuple.elements.length - 1 : 0}>(${this.generateExpression(expr.arguments[0])})`;
        }
        if (expr.callee.kind === 'identifier' && expr.callee.name === 'gs_call' && expr.arguments.length >= 2) {
          const written = String((expr.arguments[1] as IRLiteral).value);
          const name = this.methodName(written.replace(/^try_/, ''));
          const builtIn = expr.callee.typeArgs ?? [];
          const { type } = expr.arguments[0];
          const others = type.kind === 'union' && type.types.some(t => ['class', 'interface', 'struct'].includes(t.kind));
          const given = expr.arguments.slice(2);
          const call = (object: string, args: IRExpression[]) => {
            // (a number has functions for methods, an array takes its elements: each type is called in its own way)
            const own = builtIn.map(t => {
              const held: IRExpression = { kind: 'identifier', name: 'gs_a', type: t };
              return `if constexpr (std::is_same_v<std::remove_cvref_t<decltype(gs_a)>, ${this.generateCppType(t)}>) return ${this.generateExpression({
                ...expr, callee: { kind: 'memberAccess', object: held, member: written, type: (expr.callee as { type: IRType }).type }, arguments: args })}; else `;
            }).join('');
            const all = (name === 'toString' && args.length === 0 ? 'if constexpr (requires { gs::String::from(gs_a); }) return gs::String::from(gs_a); else ' : '') +
              `return gs::deref(gs_a).${name}(${args.map(a => this.generateExpression(a)).join(', ')});`;
            return `gs::visitAs<${this.generateCppType(expr.type)}>(${object}, [${this.capture}](auto& gs_a) { ${own}${others || own === '' ? all : 'return gs::never<void>();'} })`;
          };
          const object = this.generateExpression(expr.arguments[0]);
          if (!suspends(given)) return call(object, given);
          // (the closure can't await: the arguments are worked out before it, each in its turn)
          const id = this.lockCount++;
          const early = given.map(a => a.kind !== 'literal' && a.kind !== 'lambda');
          return `({ auto gs_on${id} = ${object}; ${given.map((a, i) => early[i] ? `auto gs_x${id}_${i} = ${this.generateExpression(a)}; ` : '').join('')}` +
            `${call(`gs_on${id}`, given.map((a, i) => early[i] ? { kind: 'identifier', name: `gs_x${id}_${i}`, type: a.type } : a))}; })`;
        }
        if (expr.callee.kind === 'identifier' && expr.callee.name === 'gs_newArray' && expr.arguments.length === 1) {
          const element = this.elementCppType(expr.callee.typeArgs![0]);
          return `gs::Array<${element}>(static_cast<int>(${this.generateExpression(expr.arguments[0])}))`;
        }
        if (expr.callee.kind === 'identifier' && expr.callee.name === 'gs_units') {
          return `gs::units(${this.generateExpression(expr.arguments[0])})`;
        }
        if (expr.callee.kind === 'identifier' && expr.callee.name === 'gs_rawText') {
          return `gs::rawText(${expr.arguments.map(a => this.generateExpression(a)).join(', ')})`;
        }
        if (expr.callee.kind === 'identifier' && expr.callee.name === 'gs_iterable') {
          const element = this.generateCppType(expr.callee.typeArgs![0]);
          return `gs::iterable<${element}>(${this.generateExpression(expr.arguments[0])})`;
        }
        if (expr.callee.kind === 'identifier' && expr.callee.name === 'gs_iterableFrom') {
          // the object is evaluated once, and asked for its items by each loop
          const element = this.generateCppType(expr.callee.typeArgs![0]);
          const items = expr.arguments[0] as Extract<IRExpression, { kind: 'call' }>;
          const method = items.callee as Extract<IRExpression, { kind: 'memberAccess' }>;
          const held: IRExpression = { kind: 'identifier', name: 'gs_source', type: method.object.type };
          const call = this.generateExpression({ ...items, callee: { ...method, object: held } });
          return this.inSteps(method.object, `auto gs_source = ${this.generateExpression(method.object)};`,
            `gs::iterableFrom<${element}>([gs_source] { return ${call}; })`);
        }
        if (expr.callee.kind === 'identifier' && expr.callee.name === 'gs_toArray' && expr.arguments.length === 1) {
          const element = this.generateCppType(expr.callee.typeArgs![0]);
          return `gs::toArray<${element}>(${this.generateExpression(expr.arguments[0])})`;
        }
        if (expr.callee.kind === 'identifier' && expr.arguments.length === 1) {
          const argument = this.generateExpression(expr.arguments[0]);
          if (expr.callee.name === 'BigInt') return `gs::BigInt(${argument})`;
          if (expr.callee.name === 'Number' && expr.arguments[0].type.kind === 'bigint') return `${argument}.toDouble()`;
        }

        // Special handling for console methods
        if (expr.callee.kind === 'memberAccess' && 
            expr.callee.object.kind === 'identifier' && 
            expr.callee.object.name === 'console') {
          const method = expr.callee.member;
          const args = expr.arguments.map((arg: IRExpression) => this.generateExpression(arg)).join(', ');
          return `gs::console::${method}(${args})`;
        }
        
        // Special handling for Math static methods
        if (expr.callee.kind === 'memberAccess' && 
            expr.callee.object.kind === 'identifier' && 
            expr.callee.object.name === 'Math') {
          const method = expr.callee.member;
          const args = expr.arguments.map((arg: IRExpression) => this.generateExpression(arg)).join(', ');
          return `gs::Math::${method}(${args})`;
        }
        
        // Number.isInteger and the other statics of Number
        if (expr.callee.kind === 'memberAccess' &&
            expr.callee.object.kind === 'identifier' &&
            expr.callee.object.name === 'Number') {
          const args = expr.arguments.map((arg: IRExpression) => this.generateExpression(arg)).join(', ');
          return `gs::Number::${expr.callee.member}(${args})`;
        }

        // Special handling for Date static methods
        if (expr.callee.kind === 'memberAccess' && 
            expr.callee.object.kind === 'identifier' && 
            expr.callee.object.name === 'Date') {
          const method = expr.callee.member;
          const args = expr.arguments.map((arg: IRExpression) => this.generateExpression(arg)).join(', ');
          return `gs::Date::${method}(${args})`;
        }
        
        // Special handling for JSON static methods
        if (expr.callee.kind === 'memberAccess' && 
            expr.callee.object.kind === 'identifier' && 
            expr.callee.object.name === 'JSON') {
          const method = expr.callee.member;
          const args = expr.arguments.map((arg: IRExpression) => this.generateExpression(arg)).join(', ');
          return `gs::JSON::${method}(${args})`;
        }
        
        // Special handling for Promise static methods
        if (expr.callee.kind === 'memberAccess' && 
            expr.callee.object.kind === 'identifier' && 
            expr.callee.object.name === 'Promise') {
          const method = expr.callee.member;
          const args = expr.arguments.map((arg: IRExpression) => this.generateExpression(arg)).join(', ');
          return `gs::Promise::${method}(${args})`;
        }
        
        // Special handling for FileSystem static methods
        if (expr.callee.kind === 'memberAccess' && 
            expr.callee.object.kind === 'identifier' && 
            expr.callee.object.name === 'FileSystem') {
          const method = expr.callee.member;
          const args = expr.arguments.map((arg: IRExpression) => this.generateExpression(arg)).join(', ');
          return `gs::FileSystem::${method}(${args})`;
        }
        
        // Special handling for FileSystemAsync static methods
        if (expr.callee.kind === 'memberAccess' && 
            expr.callee.object.kind === 'identifier' && 
            expr.callee.object.name === 'FileSystemAsync') {
          const method = expr.callee.member;
          const args = expr.arguments.map((arg: IRExpression) => this.generateExpression(arg)).join(', ');
          return `gs::FileSystemAsync::${method}(${args})`;
        }
        
        // Special handling for String static methods (e.g., String::from() for template literals)
        if (expr.callee.kind === 'memberAccess' && 
            expr.callee.object.kind === 'identifier' && 
            expr.callee.object.name === 'String') {
          const method = expr.callee.member;
          const args = expr.arguments.map((arg: IRExpression) => this.generateExpression(arg)).join(', ');
          return `gs::String::${method}(${args})`;
        }
        
        // Special handling for FileSystem static methods
        if (expr.callee.kind === 'memberAccess' && 
            expr.callee.object.kind === 'identifier' && 
            (expr.callee.object.name === 'FileSystem' || expr.callee.object.name === 'FileSystemAsync')) {
          const className = expr.callee.object.name;
          const method = expr.callee.member;
          const args = expr.arguments.map((arg: IRExpression) => this.generateExpression(arg)).join(', ');
          return `gs::${className}::${method}(${args})`;
        }
        
        // Special handling for HTTP static methods
        if (expr.callee.kind === 'memberAccess' && 
            expr.callee.object.kind === 'identifier' && 
            (expr.callee.object.name === 'HTTP' || expr.callee.object.name === 'HTTPAsync')) {
          const className = expr.callee.object.name;
          const method = expr.callee.member;
          const args = expr.arguments.map((arg: IRExpression) => this.generateExpression(arg)).join(', ');
          return `gs::http::${className}::${method}(${args})`;
        }
        
        // Special handling for number instance methods (e.g., num.toFixed(2))
        // Convert to static method calls: gs::Number::toFixed(num, 2)
        if (expr.callee.kind === 'memberAccess') {
          const objectType = expr.callee.object.type;
          const isNumber = objectType.kind === 'primitive' && ([PrimitiveType.Number,
            PrimitiveType.Integer, PrimitiveType.Integer53] as string[]).includes(objectType.type);
          
          // Check if this is a Number method
          const numberMethods = new Set(['toFixed', 'toExponential', 'toPrecision', 'toString', 'toLocaleString']);
          const isBoolean = objectType.kind === 'primitive' && objectType.type === PrimitiveType.Boolean;
          const isString = objectType.kind === 'primitive' && objectType.type === PrimitiveType.String;
          if (expr.arguments.length === 0 && (expr.callee.member === 'toString' &&
                (isBoolean || isString || ['array', 'tuple', 'map', 'set'].includes(objectType.kind)) ||
              expr.callee.member === 'toLocaleString' && (isBoolean || isString))) {
            return `gs::String::from(${this.generateExpression(expr.callee.object)})`;
          }
          if (expr.callee.member === 'valueOf' && expr.arguments.length === 0 &&
              (isNumber || isBoolean || isString || objectType.kind === 'bigint')) {
            return `(${this.generateExpression(expr.callee.object)})`;
          }
          if (isNumber && numberMethods.has(expr.callee.member)) {
            const obj = this.generateExpression(expr.callee.object);
            const method = expr.callee.member;
            const args = expr.arguments.map((arg: IRExpression) => this.generateExpression(arg));
            const allArgs = [obj, ...args].join(', ');
            return `gs::Number::${method}(${allArgs})`;
          }
        }
        
        // Special case: if callee is memberAccess for .length() or .size(),
        // it already has () so don't add another for zero-arg calls
        if (expr.callee.kind === 'memberAccess') {
          const member = expr.callee.member;
          const objType = expr.callee.object.type;
          
          // Check if this is a known zero-arg method (length, size)
          if ((member === 'length' && (objType.kind === 'array' || (objType.kind === 'primitive' && objType.type === PrimitiveType.String))) ||
              (member === 'size' && (objType.kind === 'map' || objType.kind === 'set'))) {
            // memberAccess already generates .length() or .size(), so just use it directly
            // For zero-argument calls, don't add ()
            if (expr.arguments.length === 0) {
              return this.generateExpression(expr.callee);
            }
          }
        }
        
        // (an object held by reference is there as it is)
        if (expr.callee.kind === 'memberAccess' && expr.callee.member === 'value' && !expr.callee.field && expr.arguments.length === 0 &&
            expr.callee.object.type.kind === 'union' && this.isNullableReference(expr.callee.object.type) && this.isReference(this.unwrapType(expr.callee.object.type))) {
          return this.generateExpression(expr.callee.object);
        }

        // What TypeScript has found to be there, unless a function took it away since
        if (expr.callee.kind === 'memberAccess' && expr.callee.member === 'value' && !expr.callee.field &&
            expr.arguments.length === 0 && this.isStdOptional(expr.callee.object.type)) {
          return `gs::present(${this.generateExpression(expr.callee.object)})`;
        }

        const callee = this.generateHeldCallee(expr.callee, expr.arguments);
        const args = expr.arguments.map((arg: IRExpression) => this.generateExpression(arg)).concat(this.leftOut(expr)).join(', ');
        // C++ also looks for a function where the types of its arguments are, in the runtime. One of the
        // program's that is generic could be taken for a template of that name there, unless in parentheses
        const isGeneric = expr.callee.kind === 'identifier' && !!expr.callee.typeArgs?.length && !/^gs(_|::)/.test(expr.callee.name);
        const looksThere = isGeneric && expr.arguments.some(a => a.type.kind !== 'primitive' ||
          a.type.type === PrimitiveType.String);
        
        return looksThere ? `(${callee})(${args})` : `${callee}(${args})`;
      }
      
      case 'memberAccess': {
        // The object of ?. is a call or another ?.: it is evaluated once
        if (expr.optional && (this.referenceKey(expr.object) === null || this.isStdOptional(expr.object.type))) {
          return this.optionalExpression(expr.object,
            object => ({ ...expr, object, optional: false }), expr.type);
        }
        const isThis = expr.object.kind === 'identifier' && expr.object.name === 'this';
        const code = isThis ? 'this' : this.generateExpression(expr.object);
        const obj = this.heldReceiver === expr.object ? `gs::held(${code})` : code;
        const member = this.methodName(expr.member);
        const isMethod = expr.type.kind === 'function' && !expr.field;
        
        // super.member names the base class's version
        if (expr.object.kind === 'identifier' && expr.object.name === 'super' && this.currentBaseClass) {
          return `${this.currentBaseClass}::${isMethod ? member : this.fieldName(expr.member)}`;
        }

        // A.make(): a static method of one of the program's classes
        if (expr.object.kind === 'identifier' && this.userClassNames.has(expr.object.name)) {
          const types = expr.typeArgs?.map((t: IRType) => this.generateCppType(t)).join(', ');
          return `${this.staticOwner(expr.object.name)}::${member}${types ? `<${types}>` : ''}`;
        }

        // Special handling for Math static methods
        if (expr.object.kind === 'identifier' && expr.object.name === 'Math') {
          return `gs::Math::${member}`;
        }
        
        if (expr.object.kind === 'identifier' && expr.object.name === 'Number') {
          return `gs::Number::${member}`;
        }

        // Special handling for Date static methods
        if (expr.object.kind === 'identifier' && expr.object.name === 'Date') {
          return `gs::Date::${member}`;
        }
        
        // Special handling for JSON static methods
        if (expr.object.kind === 'identifier' && expr.object.name === 'JSON') {
          return `gs::JSON::${member}`;
        }
        
        // Special handling for Promise static methods
        if (expr.object.kind === 'identifier' && expr.object.name === 'Promise') {
          return `gs::Promise::${member}`;
        }
        
        // Special handling for FileSystem static methods
        if (expr.object.kind === 'identifier' && expr.object.name === 'FileSystem') {
          return `gs::FileSystem::${member}`;
        }
        
        // Special handling for FileSystemAsync static methods
        if (expr.object.kind === 'identifier' && expr.object.name === 'FileSystemAsync') {
          return `gs::FileSystemAsync::${member}`;
        }

        // Special handling for String static methods
        if (expr.object.kind === 'identifier' && expr.object.name === 'String') {
          return `gs::String::${member}`;
        }
        
        // Special handling for FileSystem and FileSystemAsync static methods
        if (expr.object.kind === 'identifier' && 
            (expr.object.name === 'FileSystem' || expr.object.name === 'FileSystemAsync')) {
          return `gs::${expr.object.name}::${member}`;
        }
        
        // Special handling for HTTP and HTTPAsync static methods
        if (expr.object.kind === 'identifier' && 
            (expr.object.name === 'HTTP' || expr.object.name === 'HTTPAsync')) {
          return `gs::http::${expr.object.name}::${member}`;
        }
        
        if (expr.object.kind === 'identifier' && expr.object.name === 'gs_process') {
          return `gs::process::${member}`;
        }

        // Special handling for console static methods
        if (expr.object.kind === 'identifier' && expr.object.name === 'console') {
          return `gs::console::${member}`;
        }
        
        // x.name of a T: whatever T turns out to be, a class (name_), a struct (name) or a built-in (name())
        if (expr.object.type.kind === 'typeParam' && !isMethod) {
          const [field, ofStruct] = [this.fieldName(expr.member), this.fieldName(expr.member, true)];
          const call = member === 'length' || member === 'size'
            ? `if constexpr (requires { gs::deref(gs_o).${member}(); }) return gs::deref(gs_o).${member}(); else ` : '';
          return `[](auto&& gs_o) -> decltype(auto) { ${call}` +
            `if constexpr (requires { gs::deref(gs_o).${field}; }) return (gs::deref(gs_o).${field}); ` +
            `else return (gs::deref(gs_o).${ofStruct}); }(${obj})`;
        }

        // In C++, Map.size and Array.length are methods that need ()
        // String.length is also a method in our C++ String class
        // Check the type to determine if this is a Map/Array/String or a struct field
        const objectType = expr.object.type;
        let accessExpr = expr.typeArgs?.length
          ? `${['catch', 'thenEither'].includes(expr.member) ? 'template ' : ''}${member}<${expr.typeArgs.map((t: IRType) => this.generateCppType(t)).join(', ')}>`
          : member;
        if (member === 'size' || member === 'length') {
          // Check if the object type is a collection
          const isCollection = objectType.kind === 'map' || objectType.kind === 'set' || objectType.kind === 'array';
          // Also check for String.length - be more permissive to catch all string types
          const isString = member === 'length' && (
            (objectType.kind === 'primitive' && objectType.type === 'string') ||
            (objectType.kind === 'primitive' && objectType.type === PrimitiveType.String)
          );
          const isMethodProperty = isCollection || isString;
          accessExpr = isMethodProperty ? `${member}()` : member;
        }
        
        if (this.isErrorName(expr)) {
          // (a built-in Error is held by value, one of the program's own by pointer)
          const held = objectType.kind === 'class' && VALUE_CLASSES.has(objectType.name);
          return `${obj}${held ? '.' : '->'}name()`;
        }

        // For class fields, add underscore suffix (C++ convention to avoid keyword conflicts)
        // But don't add underscore for methods (function types)
        const ownsMessage = member === 'message' && objectType.kind === 'class' && this.derivesFromError(objectType.name);
        if (this.isClassType(objectType) && accessExpr === member && !ownsMessage) {
          if (!isMethod) accessExpr = this.fieldName(expr.member);
        } else if (!this.isClassType(objectType) && accessExpr === member && (objectType.kind === 'struct' || !isMethod)) {
          accessExpr = this.fieldName(expr.member, true);
        }
        
        // Optional chaining: obj?.field becomes (obj != nullptr ? obj->field : nullptr)
        // For now, we'll use a simpler approach: obj != nullptr && obj.field
        // This requires the type to be nullable (T | null)
        if (expr.optional) {
          // Generate ternary expression: (obj != nullptr ? obj->field : defaultValue)
          // For pointers, use -> operator; for nullable types, need std::optional
          // Simplified: assume non-pointer types for now
          // A number, string or boolean has no null of its own: absent is an empty std::optional
          const held = this.generateCppType(expr.type);
          if (expr.type.kind === 'union' && this.isUnionWithNull(expr.type)) {
            return `(${obj} != nullptr ? ${held}(${obj}->${accessExpr}) : ${held}())`;
          }
          // TypeScript has established that the object is there
          if (!this.isPointed(expr.type) && held !== 'void') {
            return `(${obj} != nullptr ? ${obj}->${accessExpr} : ${held}())`;
          }
          return `(${obj} != nullptr ? ${obj}->${accessExpr} : nullptr)`;
        }
        
        // For class types in GC mode, use -> since they're pointers
        // In ownership mode with smart pointers, also use ->
        // Check the unwrapped type to handle nullable class types
        // (a value of several types, or none, is a std::optional of a gs::Union, not a pointer)
        const several = objectType.kind === 'union' &&
          objectType.types.filter(t => !(t.kind === 'primitive' && t.type === PrimitiveType.Void)).length >= 2;
        const accessor = !several && this.isPointed(objectType) ? '->' : '.';
        return `${obj}${accessor}${accessExpr}`;
      }
      
      case 'indexAccess': {
        const obj = this.generateExpression(expr.object);
        const index = this.generateExpression(expr.index);
        // A tuple is read by a constant position
        if (expr.object.type.kind === 'tuple') {
          if (expr.index.kind !== 'literal' || typeof expr.index.value !== 'number') {
            throw new Error('a tuple can only be read at a position written as a number');
          }
          // (a position from the rest element on is an element of the array that ends the tuple)
          const fixed = expr.object.type.elements.length - 1;
          if (expr.object.type.rest && expr.index.value >= fixed) {
            return `std::get<${fixed}>(${obj}).get_or_default(${expr.index.value - fixed})`;
          }
          return `std::get<${expr.index.value}>(${obj})`;
        }
        if (isOneOfSeveral(expr.object.type)) return `gs::readIn<${this.generateCppType(expr.type)}>(${obj}, ${index})`;
        // A map read at a key ({ [key: string]: T }): the value, or an empty one
        if (expr.object.type.kind === 'map') {
          return `${obj}.get_or_default(${index}, ${this.emptyValue(expr.object.type.value)})`;
        }
        // Use safe get_or_default() method instead of operator[] to match JavaScript semantics
        // Cast index to int if it's a number type to avoid ambiguous overload
        const finalIndex = `static_cast<int>(${index})`;
        // An object is read where it is, uncounted, if nothing can let go of it meanwhile
        const read = this.calm && expr.object.type.kind === 'array' && isCounted(expr.object.type.element) ? 'borrow' : 'get_or_default';
        return `${obj}.${read}(${finalIndex})`;
      }
      
      case 'assignment': {
        const left = this.generateExpression(expr.left);
        const right = this.generateExpression(expr.right);
        return `(${left} = ${right})`;
      }
      
      case 'arrayLiteral': {
        const arrayType = expr.type;
        // (an element of a tuple that is left out is an empty optional)
        const elements = expr.elements.map((el: IRExpression, i: number) =>
          arrayType.kind === 'tuple' && el.kind === 'literal' && el.value === null &&
            arrayType.elements[i]?.kind === 'union'
            ? this.absentOf(arrayType.elements[i])
            : arrayType.kind === 'tuple' && el.kind === 'literal' && el.value === null &&
              arrayType.elements[i] && this.isVoidType(arrayType.elements[i])
            ? 'std::monostate{}'
            : arrayType.kind === 'tuple' && arrayType.elements[i]?.kind === 'union'
              ? `${this.generateCppType(arrayType.elements[i])}(${this.generateExpression(el)})`
              : expr.integers?.has(i) ? `static_cast<double>(${this.generateExpression(el)})`
              : this.generateExpression(el)).join(', ');
        // Infer element type from the array type
        if (arrayType.kind === 'tuple') {
          return `${this.generateCppType(arrayType)}{ ${elements} }`;
        }
        if (arrayType.kind === 'array') {
          const elementType = this.elementCppType(arrayType.element);
          const absent = arrayType.element.kind === 'union' && arrayType.element.types.some(t => this.isNullType(t)) &&
            !this.isNullableReference(arrayType.element);
          const items = absent
            ? expr.elements.map((el: IRExpression) => el.kind === 'literal' && el.value === null ? this.absentOf(arrayType.element) : this.generateExpression(el)).join(', ')
            : elements;
          return `gs::Array<${elementType}>{ ${items} }`;
        }
        return `gs::Array<double>{ ${elements} }`;
      }
      
      case 'objectLiteral': {
        // Generate struct type and initialization
        if (expr.type.kind === 'struct') {
          const fields = expr.type.fields;
          const initializers = expr.properties.map((p: { key: string; value: IRExpression }) => {
            const field = fields.find(f => f.name === p.key)?.type;
            const isNothing = expr.type.kind === 'struct' && expr.type.step && p.value.kind === 'literal' && p.value.value === null;
            const code = isNothing ? `${this.generateCppType(field!)}{}` : this.generateExpression(p.value);
            // (C++ will not narrow an integer to a double in braces)
            const widened = field?.kind === 'primitive' && field.type === PrimitiveType.Number &&
              p.value.kind !== 'literal' && p.value.type.kind === 'primitive';
            return `.${this.sanitizeIdentifier(p.key)} = ${widened ? `static_cast<double>(${code})` : code}`;
          }).join(', ');
          return this.makeStruct(expr.type, `{ ${initializers} }`);
        }
        return `/* object literal (non-struct type) */`;
      }
      
      case 'newExpression': {
        const className = this.sanitizeIdentifier(expr.className);
        const args = expr.arguments.map((arg: IRExpression) => this.generateExpression(arg)).join(', ');
        
        // For built-in generic classes like Map, use the type to generate template params
        if (className === 'Map') {
          if (expr.type.kind === 'map') {
            const keyType = this.generateCppType(expr.type.key);
            const valueType = this.generateCppType(expr.type.value);
            return `gs::${expr.type.record ? 'Record' : 'Map'}<${keyType}, ${valueType}>(${args})`;
          }
          // Fallback: Map without type info (shouldn't happen but let's handle it)
          return `gs::Map<gs::String, double>(${args})`;
        }
        
        if (className === 'Set' && expr.type.kind === 'set') {
          return this.generateSet(expr.type.element, args);
        }
        
        // For Array, use direct construction
        if (className === 'Array' && expr.type.kind === 'array') {
          const elementType = this.elementCppType(expr.type.element);
          return `gs::Array<${elementType}>(${args})`;
        }
        
        // A regular expression is a handle, held by value in both memory modes
        if (className === 'RegExp') return `gs::RegExp(${args})`;

        // For Error and other built-in classes that are value types, use direct construction
        if (VALUE_CLASSES.has(className)) {
          return `gs::${className}(${args})`;
        }
        
        // For user-defined classes in GC mode, use new to allocate on heap
        const made = expr.type.kind === 'class' && expr.type.typeArgs?.length
          ? this.templateName({ ...expr.type, name: className })
          : className;
        if (this.mode === 'gc') {
          // Parenthesized, so that `new A().n` reads as (new A())->n
          return `(new ${made}(${args}))`;
        } else {
          return `gs::make_shared<${made}>(${args})`;
        }
      }
      
      case 'cast':
        return this.generateAssertion(this.generateExpression(expr.value), expr.value.type, expr.type);
      
      case 'conditional': {
        const cond = this.condition(expr.condition);
        const thenExpr = this.generateExpression(expr.thenExpr);
        const elseExpr = this.generateExpression(expr.elseExpr);
        return this.conditional(cond, thenExpr, elseExpr, expr.type);
      }
      
      case 'lambda':
        return this.generateLambda(expr);

      default:
        return '/* unknown expression */';
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  /**
   * Generate block statements (SSA-level IR)
   */
  // @ts-expect-error - Temporarily unused during AST-level IR transition
  private generateBlockStatements(_block: IRBlock): void {
    // Generate instructions
    for (const inst of _block.instructions) {
      this.generateInstruction(inst);
    }

    // Generate terminator
    this.generateTerminator(_block.terminator);
  }

  private generateInstruction(inst: IRInstruction): void {
    // Skip source location for now - type narrowing is complex
    // TODO: Add proper source location emission
    
    switch (inst.kind) {
      case 'assign':
        // If isDeclaration is not set (undefined), treat as declaration for backwards compatibility
        if (inst.isDeclaration !== false) {
          this.emit(`auto ${this.sanitizeIdentifier(inst.target.name)} = ${this.generateExpr(inst.value)};`);
        } else {
          this.emit(`${this.sanitizeIdentifier(inst.target.name)} = ${this.generateExpr(inst.value)};`);
        }
        break;
      case 'call':
        if (inst.target) {
          this.emit(`auto ${this.sanitizeIdentifier(inst.target.name)} = ${this.generateExpr(inst.callee)}(${inst.args.map(a => this.generateExpr(a)).join(', ')});`);
        } else {
          this.emit(`${this.generateExpr(inst.callee)}(${inst.args.map(a => this.generateExpr(a)).join(', ')});`);
        }
        break;
      case 'fieldAssign':
        this.emit(`${this.generateExpr(inst.object)}.${inst.field} = ${this.generateExpr(inst.value)};`);
        break;
      case 'indexAssign': {
        // Array index assignment: arr[index] = value
        // Use .set() method for bounds checking and auto-resize (JavaScript semantics)
        const obj = this.generateExpr(inst.object);
        const index = this.generateExpr(inst.index);
        const value = this.generateExpr(inst.value);
        if (inst.object.type.kind === 'map') {
          this.emit(`${obj}.set(${index}, ${value});`);
          break;
        }
        this.emit(`${obj}.set(static_cast<int>(${index}), ${value});`);
        break;
      }
      case 'memberAssign': {
        // Property assignment: obj.prop = value
        // Special handling for arr.length which needs setLength() method
        const objType = inst.object.type;
        if (objType.kind === 'array' && inst.member === 'length') {
          this.emit(`${this.generateExpr(inst.object)}.setLength(${this.generateExpr(inst.value)});`);
        } else {
          this.emit(`${this.generateExpr(inst.object)}.${this.sanitizeIdentifier(inst.member)} = ${this.generateExpr(inst.value)};`);
        }
        break;
      }
      case 'expr':
        this.emit(`${this.generateExpr(inst.value)};`);
        break;
    }
  }

  private generateTerminator(term: IRTerminator): void {
    switch (term.kind) {
      case 'return':
        const returnKeyword = this.isAsyncContext || this.isGeneratorContext ? 'co_return' : 'return';
        if (term.value) {
          this.emit(`${returnKeyword} ${this.generateExpr(term.value)};`);
        } else {
          this.emit(`${returnKeyword};`);
        }
        break;
      case 'branch':
        this.emit(`// TODO: Branch terminator not yet supported in C++ backend`);
        break;
      case 'jump':
        this.emit(`// TODO: Jump terminator not yet supported in C++ backend`);
        break;
      case 'unreachable':
        this.emit(`throw std::runtime_error("Unreachable code");`);
        break;
    }
  }

  private generateExpr(expr: IRExpr): string {
    switch (expr.kind) {
      case 'literal':
        return this.generateLiteral(expr.value);
      case 'variable':
        return this.sanitizeIdentifier(expr.name);
      case 'binary': {
        const left = this.generateExpr(expr.left);
        const right = this.generateExpr(expr.right);
        
        // Special handling for modulo operator on floating-point types
        if (expr.op === BinaryOp.Mod) {
          const leftType = expr.left.type;
          const rightType = expr.right.type;
          const isFloatingPoint = 
            (leftType.kind === 'primitive' && leftType.type === PrimitiveType.Number) ||
            (rightType.kind === 'primitive' && rightType.type === PrimitiveType.Number);
          
          if (isFloatingPoint) {
            return `gs::remainder(${left}, ${right})`;
          }
        }
        
        // Special handling for division: integer / integer always uses floating-point
        // This matches JavaScript semantics where all division is floating-point
        if (expr.op === BinaryOp.Div) {
          const leftType = expr.left.type;
          const rightType = expr.right.type;
          
          // Check if both operands are integers
          const leftIsInteger = leftType.kind === 'primitive' && 
            (leftType.type === PrimitiveType.Integer || leftType.type === PrimitiveType.Integer53);
          const rightIsInteger = rightType.kind === 'primitive' && 
            (rightType.type === PrimitiveType.Integer || rightType.type === PrimitiveType.Integer53);
          
          if (leftIsInteger && rightIsInteger) {
            // Cast to double for floating-point division (JavaScript semantics)
            return `(static_cast<double>(${left}) / static_cast<double>(${right}))`;
          }
        }
        
        // Special handling for + operator with string concatenation
        if (expr.op === BinaryOp.Add) {
          const leftType = expr.left.type;
          const rightType = expr.right.type;
          const leftIsString = leftType.kind === 'primitive' && leftType.type === 'string';
          const rightIsString = rightType.kind === 'primitive' && rightType.type === 'string';
          
          if (leftIsString || rightIsString) {
            // Check if this is a string concatenation chain (e.g., "a" + "b" + "c")
            // Use StringBuilder for chains of 3+ concatenations (avoid lambda overhead for simple cases)
            const parts = this.collectStringConcatParts(expr);
            if (parts.length >= 3) {
              // Generate StringBuilder code
              const builderParts = parts.map(part => {
                const partType = part.type;
                const partIsString = partType.kind === 'primitive' && partType.type === 'string';
                const partExpr = this.generateExpr(part);
                return partIsString ? partExpr : `gs::String::from(${partExpr})`;
              });
              
              return this.joined(parts, builderParts);
            }
            
            // For short chains (< 3 parts), use simple concatenation
            const leftStr = leftIsString ? left : `gs::String::from(${left})`;
            const rightStr = rightIsString ? right : `gs::String::from(${right})`;
            return `(${leftStr} + ${rightStr})`;
          }
        }
        
        return `(${expr.inDouble ? `static_cast<double>(${left})` : left} ${expr.op} ${right})`;
      }
      case 'unary':
        if (expr.op === 'typeof') {
          return this.generateTypeof(expr.operand);
        }
        const operand = this.generateExpr(expr.operand);
        return this.applyUnary(expr.op, expr.inDouble ? `static_cast<double>(${operand})` : operand);
      case 'cast':
        return this.generateAssertion(this.generateExpr(expr.value), expr.value.type, expr.type);
      case 'conditional':
        return this.conditional(this.generateExpr(expr.condition), this.generateExpr(expr.whenTrue), this.generateExpr(expr.whenFalse), expr.type);
      case 'member': {
        const obj = this.generateExpr(expr.object);
        // Special case: console.log/error/warn -> gs::console::
        if (obj === 'console') {
          return `gs::console::${expr.member}`;
        }
        // Special case: Math static methods
        if (obj === 'Math') {
          return `gs::Math::${expr.member}`;
        }
        // Special case: JSON static methods
        if (obj === 'JSON') {
          return `gs::JSON::${expr.member}`;
        }
        // Special case: Promise static methods
        if (obj === 'Promise') {
          return `gs::Promise::${expr.member}`;
        }
        // Special case: FileSystem static methods
        if (obj === 'FileSystem') {
          return `gs::FileSystem::${expr.member}`;
        }
        // Special case: FileSystemAsync static methods
        if (obj === 'FileSystemAsync') {
          return `gs::FileSystemAsync::${expr.member}`;
        }
        // Special case: String static methods (e.g., String.from)
        if (obj === 'String') {
          return `gs::String::${expr.member}`;
        }
        // Special case: FileSystem and FileSystemAsync static methods
        if (obj === 'FileSystem' || obj === 'FileSystemAsync') {
          return `gs::${obj}::${expr.member}`;
        }
        // Special case: HTTP and HTTPAsync static methods
        if (obj === 'HTTP' || obj === 'HTTPAsync') {
          return `gs::http::${obj}::${expr.member}`;
        }
        // Special case: Map.size and Array.length are methods in C++
        // Only apply this for actual Map/Array types, not for struct fields
        const objType = expr.object.type;
        if (expr.member === 'size' && (objType.kind === 'map' || objType.kind === 'set')) {
          return `${obj}.size()`;
        }
        if (expr.member === 'length') {
          if (objType.kind === 'array' || (objType.kind === 'primitive' && objType.type === PrimitiveType.String)) {
            return `${obj}.length()`;
          }
        }
        
        // For class types in GC mode, use -> since they're pointers
        // In ownership mode with smart pointers, also use ->
        const accessor = this.isPointed(objType) ? '->' : '.';
        return `${obj}${accessor}${expr.member}`;
      }
      case 'index': {
        const obj = this.generateExpr(expr.object);
        const indexExpr = this.generateExpr(expr.index);
        if (expr.object.type.kind === 'map') {
          return `${obj}.get_or_default(${indexExpr}, ${this.emptyValue(expr.object.type.value)})`;
        }
        // If index is a number (double), cast to int to avoid ambiguous overload
        const indexType = expr.index.type;
        const finalIndex = (indexType.kind === 'primitive' && indexType.type === PrimitiveType.Number) 
          ? `static_cast<int>(${indexExpr})`
          : indexExpr;
        
        // Use safe get_or_default() method instead of operator[] to match JavaScript semantics
        // This returns the default value for out-of-bounds access instead of crashing
        // JavaScript: arr[100] returns undefined (we use default-initialized value)
        return `${obj}.get_or_default(${finalIndex})`;
      }
      case 'callExpr': {
        // Special case: if callee is a member access for .length() or .size(), 
        // it already has () so don't add another
        if (expr.callee.kind === 'member') {
          const member = expr.callee.member;
          const objType = expr.callee.object.type;
          
          // Check if this is a known zero-arg method (length, size)
          if ((member === 'length' && (objType.kind === 'array' || (objType.kind === 'primitive' && objType.type === PrimitiveType.String))) ||
              (member === 'size' && (objType.kind === 'map' || objType.kind === 'set'))) {
            // member access already generates .length() or .size(), so just use it directly
            // For zero-argument calls, don't add ()
            if (expr.args.length === 0) {
              return this.generateExpr(expr.callee);
            }
          }
        }
        
        // Regular function call
        return `${this.generateExpr(expr.callee)}(${expr.args.map(a => this.generateExpr(a)).join(', ')})`;
      }      case 'methodCall': {
        const obj = this.generateExpr(expr.object);
        const args = expr.args.map(a => this.generateExpr(a)).join(', ');
        // Special case: console.log/error/warn -> gs::console::
        if (obj === 'console') {
          return `gs::console::${expr.method}(${args})`;
        }
        // Special case: FileSystem and FileSystemAsync static methods
        if (obj === 'FileSystem' || obj === 'FileSystemAsync') {
          return `gs::${obj}::${expr.method}(${args})`;
        }
        // Special case: HTTP and HTTPAsync static methods
        if (obj === 'HTTP' || obj === 'HTTPAsync') {
          return `gs::http::${obj}::${expr.method}(${args})`;
        }
        return `${obj}.${expr.method}(${args})`;
      }
      case 'new':
        return this.generateNew(expr.className, expr.args, expr.type);
      case 'array': {
        if (expr.type.kind === 'tuple') {
          const tuple = expr.type;
          // (an element of a tuple that may be left out is an empty optional, or an optional holding the value)
          const parts = expr.elements.map((e, i) => {
            const optional = tuple.elements[i]?.kind === 'union';
            if (e.kind === 'literal' && e.value === null) {
              if (optional) return 'std::nullopt';
              if (tuple.elements[i] && this.isVoidType(tuple.elements[i])) return 'std::monostate{}';
            }
            return optional ? `${this.generateCppType(tuple.elements[i])}(${this.generateExpr(e)})` : this.generateExpr(e);
          });
          return `${this.generateCppType(expr.type)}{ ${parts.join(', ')} }`;
        }
        // Extract element type from array type
        const elementType = expr.type.kind === 'array' ? expr.type.element : types.void();
        // (a null among the elements is an empty optional, where the elements may be absent)
        const absent = elementType.kind === 'union' && elementType.types.some(t => this.isNullType(t));
        const items = expr.elements.map(e => absent && e.kind === 'literal' && e.value === null ? 'std::nullopt' : this.generateExpr(e));
        return `gs::Array<${this.elementCppType(elementType)}>{ ${items.join(', ')} }`;
      }
      case 'object': {
        // Generate struct type and initialization
        if (expr.type.kind === 'struct') {
          const initializers = expr.properties.map(p => 
            `.${this.sanitizeIdentifier(p.key)} = ${this.generateExpr(p.value)}`
          ).join(', ');
          return this.makeStruct(expr.type, `{ ${initializers} }`);
        }
        return `/* object literal (non-struct type) */`;
      }
      case 'lambda':
        return this.generateLambda(expr);
      case 'move':
        return this.mode === 'ownership'
          ? `std::move(${this.generateExpr(expr.source)})`
          : this.generateExpr(expr.source);
      case 'borrow':
        // In C++, borrow is typically a reference or raw pointer
        return this.generateExpr(expr.source);
    }
  }

  /** `c ? a : b`; where one side may be empty, both are made the optional the whole is */
  private conditional(condition: string, whenTrue: string, whenFalse: string, type: IRType): string {
    const held = this.generateCppType(type);
    // (f?.(x) of a function that gives nothing: the else is the absent call)
    if (held === 'void' && whenTrue === 'nullptr' && whenFalse === 'nullptr') return `(void(${condition}), nullptr)`;
    if (held === 'void' && whenFalse === 'nullptr') return `(${condition} ? (void)(${whenTrue}) : (void)0)`;
    // (two closures are of two types, whatever they take and give)
    // (nor are errors of two classes, where an Error is wanted)
    if (this.isOptionalText(held) || held === 'gs::Error' || held.startsWith('gs::Union<') || held.startsWith('std::function<')) {
      // (not every std::optional can be made from nullptr: the absent one is made from nothing)
      const made = (value: string) => value === 'nullptr' && this.isOptionalText(held) ? `${held}()` : `${held}(${value})`;
      return `(${condition} ? ${made(whenTrue)} : ${made(whenFalse)})`;
    }
    return `(${condition} ? ${whenTrue} : ${whenFalse})`;
  }

  private generateSet(element: IRType, source: string): string {
    const type = `gs::Set<${this.generateCppType(element)}>`;
    // new Set(other) copies what is in other; the C++ copy constructor would share it
    return source ? `${type}::from(${source})` : `${type}()`;
  }

  private generateNew(className: string, args: IRExpr[], type?: IRType): string {
    const argsList = args.map(a => this.generateExpr(a)).join(', ');
    
    // Special handling for Map - use direct construction with template params
    if (className === 'Map' && type && type.kind === 'map') {
      const keyType = this.generateCppType(type.key);
      const valueType = this.generateCppType(type.value);
      return `gs::${type.record ? 'Record' : 'Map'}<${keyType}, ${valueType}>(${argsList})`;
    }
    
    if (className === 'Set' && type && type.kind === 'set') {
      return this.generateSet(type.element, argsList);
    }

    // A regular expression is a handle, held by value in both memory modes
    if (className === 'RegExp') return `gs::RegExp(${argsList})`;
    
    // Special handling for Array - use direct construction
    if (className === 'Array' && type && type.kind === 'array') {
      const elementType = this.elementCppType(type.element);
      return `gs::Array<${elementType}>(${argsList})`;
    }
    
    if (this.mode === 'gc') {
      // GC mode: For Error and other heap-allocated classes, use new
      // For built-in value types, use direct construction with gs:: namespace
      if (VALUE_CLASSES.has(className)) {
        return `gs::${className}(${argsList})`;
      }
      return `new ${className}(${argsList})`;
    } else {
      if (VALUE_CLASSES.has(className)) return `gs::${className}(${argsList})`;
      return `gs::make_shared<${className}>(${argsList})`;
    }
  }

  private generateLambda(
    lambda: Extract<IRExpr, { kind: 'lambda' }> | Extract<IRExpression, { kind: 'lambda' }>
  ): string {
    // The closure may outlive the block that holds a lock
    const outerLocks = this.locks;
    const outerConditionLocks = this.conditionLocks;
    this.locks = [];
    this.conditionLocks = null;
    try {
      return this.generateLambdaCode(lambda);
    } finally {
      this.locks = outerLocks;
      this.conditionLocks = outerConditionLocks;
    }
  }

  private generateLambdaCode(
    lambda: Extract<IRExpr, { kind: 'lambda' }> | Extract<IRExpression, { kind: 'lambda' }>
  ): string {
    const typeParams = (lambda as { typeParams?: IRTypeParam[] }).typeParams;
    const params = this.generateDeclaredParams(lambda.params, typeParams);
    const copied = lambda.byReference ? [] : lambda.captures;
    // Counting a reference to the object keeps `this` valid for as long as
    // the closure is
    const held = !lambda.capturesThis ? []
      : this.mode === 'ownership' ? [`gs_self = ${this.generateSharedThis()}`, 'this']
      : ['this'];
    const captures = lambda.byReference
      ? '&'
      : [this.captureList(copied), ...held].filter(Boolean).join(', ');
    // Without one, C++ deduces the type from what is returned
    const result = lambda.returnType ? ` -> ${this.generateCppType(lambda.returnType)}` : '';

    const saved = {
      output: this.output,
      indent: this.indent,
      returnType: this.currentFunctionReturnType,
    };
    this.output = [];
    this.indent = 0;
    this.currentFunctionReturnType = lambda.returnType ?? null;
    const moduleScope = this.atModuleScope;
    this.atModuleScope = false;
    this.emitCellAliases(copied);
    this.emitCellParams(lambda.params);
    const isGenerator = this.isGenerator(lambda);
    this.generateFunctionBody(lambda.body, lambda.async, isGenerator);
    const lines = this.output;
    this.output = saved.output;
    this.indent = saved.indent;
    this.currentFunctionReturnType = saved.returnType;
    this.atModuleScope = moduleScope;

    // One that calls itself is handed itself, under its own name
    const self = lambda.selfName
      ? [`const auto& ${this.sanitizeIdentifier(lambda.selfName)}`] : [];
    const head = `[${captures}]${this.closureTypes(typeParams)}(${[...self, params].filter(Boolean).join(', ')})${result}`;
    const code = lines.length === 1
      ? `${head} { ${lines[0]} }`
      : `${head} {\n${lines.map(line => '  ' + line).join('\n')}\n}`;
    const closure = lambda.selfName ? `gs::Recursive(${code})` : code;
    // (a coroutine reads its captures from the closure, which has to outlive the call)
    if (isGenerator) return `gs::generatorClosure(${closure})`;
    return lambda.async ? `gs::asyncClosure(${closure})` : closure;
  }

  private generateTypeof(operand: IRExpr): string {
    // Generate runtime type checking based on static type information
    const typeStr = this.getTypeString(operand.type);
    return `gs::String("${typeStr}")`;
  }

  private getTypeString(type: IRType): string {
    if (type.kind === 'primitive') {
      switch (type.type) {
        case PrimitiveType.Number:
        case PrimitiveType.Integer:
        case PrimitiveType.Integer53:
          return 'number';
        case PrimitiveType.String:
          return 'string';
        case PrimitiveType.Boolean:
          return 'boolean';
        case PrimitiveType.Void:
          return 'undefined';
        default:
          return 'object';
      }
    }
    return 'object';
  }

  private generateLiteral(value: number | string | boolean | null): string {
    if (value === null) {
      // Return nullptr by default - will be converted to std::nullopt in context
      return 'nullptr';
    }
    if (typeof value === 'string') {
      // GoodScript string literal
      return cppStringLiteral(value);
    }
    if (typeof value === 'boolean') {
      return value ? 'true' : 'false';
    }
    return cppNumber(value);
  }

  /** A plain object, given its fields */
  private makeStruct(type: Extract<IRType, { kind: 'struct' }>, fields: string): string {
    if (!this.isReference(type)) return `${this.generateCppType(type)}${fields}`;
    const made = this.getOrCreateStructType(type.fields);
    return this.mode === 'gc' ? `(new ${made}${fields})` : `gs::make_shared<${made}>(${made}${fields})`;
  }

  /** What a read of nothing gives: the default of the type, which of a pointer is null */
  private emptyValue(type: IRType): string {
    const held = this.generateCppType(type);
    return held.endsWith('*') ? `static_cast<${held}>(nullptr)` : `${held}()`;
  }

  private generateCppType(type: IRType): string {
    switch (type.kind) {
      case 'primitive':
        return this.generatePrimitiveType(type.type);
      case 'class':
      case 'interface':
        // (Error is a value of the runtime's, held as it is)
        if (type.kind === 'class' && VALUE_CLASSES.has(type.name)) return `gs::${type.name}`;
        return this.generatePointerType(this.templateName(type), type.ownership);
      case 'typeParam':
        return type.name;
      case 'tuple':
        // (C++ has no tuple of nothing: a void element, as of Promise.all, is an empty value)
        return `std::tuple<${type.elements.map(e => this.isVoidType(e) ? 'std::monostate' : this.generateCppType(e)).join(', ')}>`;
      case 'struct':
        if (type.runtime) return type.runtime;
        if (type.settled) return `gs::Settled<${this.generateCppType(type.settled)}>`;
        if (type.step) return `gs::Step<${this.generateCppType(type.fields[0].type)}>`;
        return this.isReference(type) ? this.generatePointerType(this.getOrCreateStructType(type.fields), Ownership.Share)
          : this.getOrCreateStructType(type.fields);
      case 'array':
        return `gs::Array<${this.elementCppType(type.element)}>`;
      case 'map':
        return `gs::${type.record ? 'Record' : 'Map'}<${this.generateCppType(type.key)}, ${this.generateCppType(type.value)}>`;
      case 'set':
        return `gs::Set<${this.generateCppType(type.element)}>`;
      case 'regexp':
        return 'gs::RegExp';
      case 'object':
        return 'gs::AnyObject';
      case 'bigint':
        return 'gs::BigInt';
      case 'generator':
        if (type.async) return `cppcoro::async_generator<${this.generateCppType(type.element)}>`;
        if (type.iterable) return `gs::Iterable<${this.generateCppType(type.element)}>`;
        return `gs::Generator<${[type.element, ...(type.returns || type.sends ? [type.returns] : []), ...(type.sends ? [type.sends] : [])]
          .map(t => t ? this.generateCppType(t) : 'void').join(', ')}>`;
      case 'promise':
        return `gs::Promise<${this.generateCppType(type.resultType)}>`;
      case 'function': {
        const params = type.params.map(p => this.generateCppType(p)).join(', ');
        return `${type.makes ? 'gs::Class' : 'std::function'}<${this.generateCppType(type.returnType)}(${params})>`;
      }
      case 'union': {
        // Special case: T | null → std::optional<T>
        // This avoids std::variant<T, void> which is illegal in C++
        const nonNullTypes = type.types.filter(t => !this.isNullType(t));
        const hasNull = nonNullTypes.length < type.types.length;
        
        if (this.isNullableReference(type)) {
          return this.generateCppType(nonNullTypes[0]);
        }

        // T | Promise<T> of a template, whose T may be void
        const awaited = nonNullTypes.length === 2 && nonNullTypes.find(t => t.kind === 'promise');
        const alone = nonNullTypes.find(t => t.kind === 'typeParam');
        if (awaited && awaited.kind === 'promise' && alone?.kind === 'typeParam' &&
            awaited.resultType.kind === 'typeParam' && awaited.resultType.name === alone.name) {
          return hasNull ? `std::optional<gs::Awaitable<${alone.name}>>` : `gs::Awaitable<${alone.name}>`;
        }

        if (hasNull && nonNullTypes.length === 1) {
          // (what a T of a template is, and so whether it has a null of its own, is known only when it is used)
          if (nonNullTypes[0].kind === 'typeParam') return `gs::Maybe<${nonNullTypes[0].name}>`;
          // (nothing but null and undefined)
          if (nonNullTypes[0].kind === 'primitive' && nonNullTypes[0].type === PrimitiveType.Never) return 'gs::Absent';
          // T | null pattern → std::optional<T>
          return `std::optional<${this.generateCppType(nonNullTypes[0])}>`;
        }
        
        // string | number | null is an optional variant
        if (hasNull && nonNullTypes.length > 1) {
          return `std::optional<gs::Union<${this.alternatives(nonNullTypes)}>>`;
        }

        // General unions require std::variant
        return `gs::Union<${this.alternatives(type.types)}>`;
      }
      case 'nullable':
        if (this.isNullType(type)) return 'std::nullptr_t';
        // Nullable in C++ is std::optional or raw pointer
        return `std::optional<${this.generateCppType(type.inner)}>`;
      case 'intersection':
      case 'typeAlias':
        // These should be resolved during type checking, but provide fallback
        throw new Error(`Unexpected unresolved type: ${type.kind}`);
    }
  }

  /** What a field holds: one that is only ever null has nothing else to be */
  private fieldCppType(type: IRType): string {
    const held = this.generateCppType(type);
    return held === 'void' || held === 'std::nullptr_t' ? 'gs::Absent' : held;
  }

  /** What an array holds */
  private elementCppType(element: IRType): string {
    // ([] with nothing said of it, which TypeScript calls never[])
    return element.kind === 'primitive' && element.type === PrimitiveType.Void ? 'double' : this.generateCppType(element);
  }

  private generatePrimitiveType(type: string): string {
    switch (type) {
      case 'number':
        return 'double';
      case 'integer':
        return 'int32_t';
      case 'integer53':
        return 'int64_t';
      case 'string':
        return 'gs::String';
      case 'boolean':
        return 'bool';
      case 'void':
        return 'void';
      case 'never':
        return 'void';  // C++ doesn't have never, use void
      default:
        return 'void';
    }
  }

  /**
   * Check if a type represents null (nullable void or void primitive)
   */
  private isNullType(type: IRType): boolean {
    if (type.kind === 'nullable' && type.inner.kind === 'primitive' && type.inner.type === PrimitiveType.Void) {
      return true;
    }
    // Also check for plain void primitive (from null keyword)
    if (type.kind === 'primitive' && type.type === PrimitiveType.Void) {
      return true;
    }
    return false;
  }

  /**
   * Check if a union type contains null (T | null pattern)
   */
  private isUnionWithNull(type: IRType): boolean {
    if (type.kind !== 'union' || this.isNullableReference(type)) {
      return false;
    }
    return type.types.some(t => this.isNullType(t));
  }

  /**
   * T | null for an object T: it is held by a pointer, raw or counted, which can
   * be null itself and so needs no std::optional around it
   */
  private isNullableReference(type: IRType): boolean {
    if (type.kind !== 'union') return false;
    const present = type.types.filter(t => !this.isNullType(t));
    // (and `object | null` is an object that may be empty)
    if (present.length === 1 && (present[0].kind === 'object' || this.isReference(present[0]))) return true;
    return present.length === 1 && present.length < type.types.length &&
      (present[0].kind === 'class' || present[0].kind === 'interface') &&
      !(present[0].kind === 'class' && VALUE_CLASSES.has(present[0].name));
  }

  /** Box<double> for a generic class given its types, else just the name */
  private templateName(type: Extract<IRType, { kind: 'class' | 'interface' }>): string {
    const name = this.sanitizeIdentifier(type.name);
    return type.typeArgs?.length ? `${name}<${type.typeArgs.map(a => this.generateCppType(a)).join(', ')}>` : name;
  }

  private generatePointerType(typeName: string, ownership?: Ownership): string {
    if (this.mode === 'gc') {
      // GC mode: all pointers are raw pointers (GC-managed)
      return `${typeName}*`;
    } else {
      // Ownership mode: use smart pointers
      switch (ownership) {
        // own<T> is unique by the language's rules, not by its C++ type: it has
        // to be a shared_ptr so that use<T> can tell whether it still exists
        case Ownership.Own:
        case Ownership.Share:
          return `gs::shared_ptr<${typeName}>`;
        case Ownership.Use:
          return `gs::weak_ptr<${typeName}>`;
        default:
          return `${typeName}`;  // Value type
      }
    }
  }

  /** Does a type of a generic closure's parameter mention one of the types it is told? */
  private toldTypes: ((type: IRType) => boolean) | undefined;

  /** <typename T> of a generic closure */
  private closureTypes(typeParams?: IRTypeParam[]): string {
    return typeParams?.length ? `<${typeParams.map(p => `typename ${p.name}`).join(', ')}>` : '';
  }

  private generateParam(param: IRParam): string {
    const name = this.sanitizeIdentifier(param.name);
    // A shared parameter is copied into its cell under its own name
    // (a lambda's parameter nothing is known of, such as `_` in Array.from({ length }, (_, i) => i))
    const written = this.generateCppType(param.type);
    const type = this.toldTypes?.(param.type) ? `std::type_identity_t<${written}>` : written;
    if (param.caught && !param.cell || !param.settled && this.quiet?.isBorrowed(param)) return `const ${type}& ${name}`;
    return `${type === 'void' ? 'auto' : type} ${param.cell ? `gs_arg_${name}` : name}`;
  }

  /** Has TypeScript found that the b of `a ?? b` is never needed: it is no string, number or boolean, as the whole is said to be? */
  private isRuledOut(right: IRType, whole: IRType): boolean {
    const key = (type: IRType) => type.kind !== 'primitive' ? type.kind
      : ([PrimitiveType.Integer, PrimitiveType.Integer53] as string[]).includes(type.type) ? PrimitiveType.Number : type.type;
    const plain = [PrimitiveType.String, PrimitiveType.Number, PrimitiveType.Boolean] as string[];
    const given = (right.kind === 'union' ? right.types : [right]).filter(t => !this.isNullType(t));
    return plain.includes(key(whole)) && given.length > 0 && given.every(t => plain.includes(key(t)) && key(t) !== key(whole));
  }

  /** Generic functions declared inside others, where they are called */
  private toldCallees = new WeakSet<IRExpression>();

  /** The arguments left out of a call of a function that is held as a value, which has no defaults to say so */
  private leftOut(call: Extract<IRExpression, { kind: 'call' }>): string[] {
    const { callee } = call;
    // (a generic one says its own, and what its T is means nothing where it is called)
    if (this.toldCallees.has(callee)) return [];
    // (with its type, for a closure that takes whatever it is given)
    const nothing = (type: IRType) => {
      const held = this.generateCppType(type);
      return held.endsWith('*') ? 'nullptr' : `${held}{}`;
    };
    // (of a function or method the program declares, the declaration says what those are)
    const isHeld = callee.kind === 'identifier' ? !this.moduleFunctions.has(callee.name) : callee.kind !== 'memberAccess' || !!callee.field;
    if (isHeld && callee.type.kind === 'function' && callee.type.required !== undefined && callee.type.required <= call.arguments.length) {
      return callee.type.params.slice(call.arguments.length).map(nothing);
    }
    const held = callee.kind === 'identifier' && !callee.ofModule ? this.variableTypes.get(callee.name) : undefined;
    if (held?.kind !== 'function' || callee.type.kind !== 'function' || held.params.length !== callee.type.params.length) return [];
    const missing = held.params.slice(call.arguments.length);
    return missing.every(p => this.isUnionWithNull(p)) ? missing.map(nothing) : [];
  }

  /** A variable that closures share, and the name the code uses for it */
  private emitCell(name: string, type: IRType, value: string): void {
    const variable = this.sanitizeIdentifier(name);
    const held = this.generateCppType(type);
    this.emit(this.mode === 'ownership'
      ? `auto gs_cell_${variable} = gs::make_shared<${held}>(${value});`
      : `auto* gs_cell_${variable} = new ${held}(${value});`);
    this.emit(`auto& ${variable} = *gs_cell_${variable};`);
  }

  private emitCellParams(params: IRParam[]): void {
    for (const p of params) {
      if (p.cell) this.emitCell(p.name, p.type, `gs_arg_${this.sanitizeIdentifier(p.name)}`);
    }
  }

  /** What a closure that may escape copies: values, and cells for shared ones */
  private captureList(captures: IRCapture[]): string {
    return captures
      .filter(c => !(c.nestedFunction && this.moduleFunctions.has(c.name)))
      .map(c => `${c.cell ? 'gs_cell_' : ''}${this.sanitizeIdentifier(c.name)}`)
      .join(', ');
  }

  private emitCellAliases(captures: IRCapture[]): void {
    for (const c of captures.filter(c => c.cell)) {
      const name = this.sanitizeIdentifier(c.name);
      this.emit(`auto& ${name} = *gs_cell_${name};`);
    }
  }

  /**
   * Parameters as a declaration lists them: trailing optional ones can be left
   * out of a call
   */
  private generateDeclaredParams(params: IRParam[], typeParams?: IRTypeParam[]): string {
    if (typeParams?.length) {
      // (its types are those it is told, whatever the arguments may look like)
      const names = typeParams.map(p => p.name);
      const mentions = (n: unknown): boolean => !!n && typeof n === 'object' &&
        ((n as IRType).kind === 'typeParam' && names.includes((n as { name: string }).name) || Object.values(n).some(mentions));
      const tags = names.map(name => `gs::Type<${name}>`);
      this.toldTypes = mentions;
      try {
        return [...tags, this.generateDeclaredParams(params)].filter(Boolean).join(', ');
      } finally {
        this.toldTypes = undefined;
      }
    }
    const required = params.reduce(
      (count, p, i) => this.isUnionWithNull(p.type) || p.optional ? count : i + 1, 0
    );
    return params
      .map((p, i) => this.generateParam(p) + (i < required ? '' : ' = {}'))
      .join(', ');
  }

  // Alias for consistency
  private generateCppParam(param: IRParam): string {
    return this.generateParam(param);
  }

  private emit(line: string): void {
    const indentation = '  '.repeat(this.indent);
    this.output.push(indentation + line);
  }

  private emitSourceLocation(location?: SourceLocation): void {
    if (this.sourceMap && location) {
      // Emit #line directive for source mapping
      // Format: #line <line> "<filename>"
      this.output.push(`#line ${location.line} "${location.file}"`);
    }
  }

  /**
   * Pre-scan declarations to discover all struct types that need to be generated.
   * This populates the struct registry before we generate the actual code.
   */
  private preScanDeclarations(declarations: IRDeclaration[]): void {
    for (const decl of declarations) {
      this.preScanDeclaration(decl);
    }
  }

  private preScanDeclaration(decl: IRDeclaration): void {
    switch (decl.kind) {
      case 'function':
        this.preScanSignature(decl);
        // Pre-scan function body (AST-level statements)
        if (decl.body && 'statements' in decl.body) {
          for (const stmt of decl.body.statements) {
            this.preScanStatement(stmt);
          }
        }
        break;
      case 'class':
        for (const field of decl.fields) this.preScanType(field.type);
        // Pre-scan class methods (AST-level)
        for (const method of decl.methods || []) {
          this.preScanSignature(method);
          if (method.body && 'statements' in method.body) {
            for (const stmt of method.body.statements) {
              this.preScanStatement(stmt);
            }
          }
        }
        break;
      case 'const':
        if (decl.expression) this.preScanExpression(decl.expression);
        else this.preScanExpr(decl.value);
        // (registers the structs its type is made of, such as the elements of an array)
        this.generateCppType(decl.type);
        break;
    }
  }

  /**
   * Registers the structs a signature is made of: one that nothing builds, as
   * the type of an options parameter nobody passes, is declared too
   */
  private preScanSignature(of: { params: Array<{ type: IRType }>; returnType: IRType }): void {
    for (const type of [...of.params.map(p => p.type), of.returnType]) this.preScanType(type);
  }

  /**
   * The types of a union, in one order however it was written: number | string and string | number
   * are one type, and an array of either is an array of the other. (Those TypeScript lists first come first)
   */
  private alternatives(types: IRType[]): string {
    const first = ['gs::String', 'double', 'gs::BigInt', 'bool'];
    const rank = (text: string) => first.includes(text) ? first.indexOf(text) : first.length;
    // (a use<T> and a T are the same where nothing is counted)
    const texts = new Map(types.map(t => [this.generateCppType(t),
      // ({ x: T } takes the place of the { x: string } it may turn out to be)
      t.kind === 'struct' && !t.runtime && !t.settled && !t.step ? `Anonymous ${shapeKey(t.fields)}` : '']));
    const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
    return [...texts.keys()]
      .sort((a, b) => rank(a) - rank(b) || order(texts.get(a) || a, texts.get(b) || b) || order(a, b)).join(', ');
  }

  private preScanType(type: IRType): void {
    // (nor what has members named by symbols, as the library's own objects may: it is never written out)
    if (!/"__@/.test(JSON.stringify(type))) this.generateCppType(type);
  }

  private preScanExpr(expr: IRExpr): void {
    switch (expr.kind) {
      case 'binary':
        this.preScanExpr(expr.left);
        this.preScanExpr(expr.right);
        break;
      case 'unary':
        this.preScanExpr(expr.operand);
        break;
      case 'cast':
        this.preScanExpr(expr.value);
        break;
      case 'conditional':
        this.preScanExpr(expr.condition);
        this.preScanExpr(expr.whenTrue);
        this.preScanExpr(expr.whenFalse);
        break;
      case 'member':
      case 'index':
        this.preScanExpr(expr.object);
        if (expr.kind === 'index') {
          this.preScanExpr(expr.index);
        }
        break;
      case 'callExpr':
        this.preScanExpr(expr.callee);
        for (const arg of expr.args) {
          this.preScanExpr(arg);
        }
        break;
      case 'methodCall':
        this.preScanExpr(expr.object);
        for (const arg of expr.args) {
          this.preScanExpr(arg);
        }
        break;
      case 'array':
        for (const elem of expr.elements) {
          this.preScanExpr(elem);
        }
        break;
      case 'object':
        // Register the struct type
        if (expr.type.kind === 'struct' && !expr.type.step) {
          this.getOrCreateStructType(expr.type.fields);
        }
        for (const prop of expr.properties) {
          this.preScanExpr(prop.value);
        }
        break;
      case 'lambda':
        expr.body.statements.forEach(s => this.preScanStatement(s));
        break;
      case 'move':
      case 'borrow':
        this.preScanExpr(expr.source);
        break;
    }
  }

  /**
   * Pre-scan AST-level statements to find struct types
   */
  private preScanStatement(stmt: IRStatement): void {
    switch (stmt.kind) {
      case 'return':
        if (stmt.value) {
          this.preScanExpression(stmt.value);
        }
        break;
      case 'variableDeclaration':
        // (a variable of several types is declared with them, and may be given one that is not among them as it is)
        if (stmt.variableType.kind === 'union' || !stmt.initializer) this.preScanType(stmt.variableType);
        if (stmt.initializer) {
          this.preScanExpression(stmt.initializer);
        }
        break;
      case 'assignment':
        this.preScanExpression(stmt.value);
        break;
      case 'expressionStatement':
      case 'throw':
        this.preScanExpression(stmt.expression);
        break;
      case 'block':
        stmt.statements.forEach(s => this.preScanStatement(s));
        break;
      case 'functionDecl':
        this.preScanSignature(stmt);
        stmt.body.statements.forEach(s => this.preScanStatement(s));
        break;
      case 'if':
        this.preScanExpression(stmt.condition);
        for (const s of stmt.thenBranch || []) {
          this.preScanStatement(s);
        }
        for (const s of stmt.elseBranch || []) {
          this.preScanStatement(s);
        }
        break;
      case 'while':
      case 'for-of':
        if (stmt.kind === 'while' && stmt.condition) {
          this.preScanExpression(stmt.condition);
        }
        if (stmt.kind === 'for-of' && stmt.iterable) {
          this.preScanExpression(stmt.iterable);
        }
        for (const s of stmt.body || []) {
          this.preScanStatement(s);
        }
        break;
      case 'switch':
        this.preScanExpression(stmt.expression);
        for (const caseClause of stmt.cases) {
          if (caseClause.values !== 'default') {
            for (const value of caseClause.values) {
              this.preScanExpression(value);
            }
          }
          for (const s of caseClause.body) {
            this.preScanStatement(s);
          }
        }
        break;
      case 'for':
        if (stmt.init) {
          if ('kind' in stmt.init) {
            this.preScanStatement(stmt.init);
          } else {
            this.preScanExpression(stmt.init as IRExpression);
          }
        }
        if (stmt.condition) {
          this.preScanExpression(stmt.condition);
        }
        if (stmt.increment) {
          this.preScanExpression(stmt.increment);
        }
        for (const s of stmt.body || []) {
          this.preScanStatement(s);
        }
        break;
      case 'try':
        for (const s of stmt.tryBlock || []) {
          this.preScanStatement(s);
        }
        if (stmt.catchClause) {
          for (const s of stmt.catchClause.body || []) {
            this.preScanStatement(s);
          }
        }
        for (const s of stmt.finallyBlock || []) {
          this.preScanStatement(s);
        }
        break;
    }
  }

  /**
   * Pre-scan AST-level expressions to find struct types
   */
  private preScanExpression(expr: IRExpression): void {
    switch (expr.kind) {
      case 'binary':
        this.preScanExpression(expr.left);
        this.preScanExpression(expr.right);
        break;
      case 'unary':
        this.preScanExpression(expr.operand);
        break;
      case 'cast':
        this.preScanExpression(expr.value);
        break;
      case 'conditional':
        this.preScanExpression(expr.condition);
        this.preScanExpression(expr.thenExpr);
        this.preScanExpression(expr.elseExpr);
        break;
      case 'memberAccess':
      case 'indexAccess':
        this.preScanExpression(expr.object);
        if (expr.kind === 'indexAccess') {
          this.preScanExpression(expr.index);
        }
        break;
      case 'assignment':
        this.preScanExpression(expr.left);
        this.preScanExpression(expr.right);
        break;
      case 'call':
        if (this.shapes.size > 0 && mentions(expr.type, 'struct')) this.preScanType(expr.type);
        this.preScanExpression(expr.callee);
        for (const arg of expr.arguments || []) {
          this.preScanExpression(arg);
        }
        break;
      case 'arrayLiteral':
        // (its elements may each be of a type that is not the one it is an array of)
        this.preScanType(expr.type);
        for (const elem of expr.elements || []) {
          this.preScanExpression(elem);
        }
        break;
      case 'objectLiteral':
        // Register the struct type
        if (expr.type.kind === 'struct' && !expr.type.step) {
          this.getOrCreateStructType(expr.type.fields);
        }
        for (const prop of expr.properties || []) {
          this.preScanExpression(prop.value);
        }
        break;
      case 'newExpression':
        for (const arg of expr.arguments || []) {
          this.preScanExpression(arg);
        }
        break;
      case 'lambda':
        expr.body.statements.forEach(s => this.preScanStatement(s));
        break;
      case 'await':
        this.preScanExpression(expr.expression);
        break;
    }
  }

  /**
   * Get or create a struct type name for a set of fields.
   * Returns the C++ type name.
   */
  private getOrCreateStructType(fields: StructFields): string {
    if (fields.some(f => mentions(f.type, 'typeParam'))) return this.shapeOf(fields);
    // Create a canonical key from sorted field names and types
    const key = fields
      // (b?: T and b: T | null are held alike, and are written differently)
      .map(f => `${f.name}${f.optional && this.isOptionalText(this.generateCppType(f.type)) ? '?' : ''}:${this.generateCppType(f.type)}`)
      .sort()
      .join(';');
    
    // Check if we already have this struct
    let structInfo = this.structRegistry.get(key);
    if (!structInfo) {
      const shape = this.structsWritten && this.shapes.get(shapeKey(fields));
      if (shape) return this.shapeWith(shape, fields);
      // Generate new struct name
      const structName = `AnonymousStruct${this.structCounter++}`;
      structInfo = { name: structName, fields: fields.map(f => ({ ...f })) };
      this.structRegistry.set(key, structInfo);
    } else {
      // ({ y: T | undefined } and { y: T | null } are one struct, as either may be given where both are
      // allowed: it says of a field only what is so in each)
      for (const held of structInfo.fields) {
        held.nothing = sharedNothing(held.nothing, fields.find(f => f.name === held.name)?.nothing);
      }
    }

    return structInfo.name;
  }

  /** The struct of an object that holds a T of a template */
  private shapeOf(fields: StructFields): string {
    const key = shapeKey(fields);
    let shape = this.shapes.get(key);
    if (!shape) {
      shape = { name: `AnonymousShape${this.shapes.size}`, fields: fields.map(f => ({ ...f })) };
      this.shapes.set(key, shape);
    } else if (!this.structsWritten) {
      for (const held of shape.fields) {
        const other = fields.find(f => f.name === held.name)!;
        held.nothing = sharedNothing(held.nothing, other.nothing);
        held.optional &&= other.optional;
      }
    }
    return this.shapeWith(shape, fields);
  }

  /** AnonymousShape0<T, double, 0u>: the types of the fields, by name, and which of them may be left out */
  private shapeWith(shape: Shape, fields: StructFields): string {
    const byName = [...fields].sort((a, b) => a.name < b.name ? -1 : 1);
    const held = byName.map(f => this.fieldCppType(f.type));
    let known = 0n;
    const asked: string[] = [];
    byName.forEach((f, i) => {
      if (!f.optional || !this.isOptionalText(held[i])) return;
      if (held[i].startsWith('gs::Maybe<')) asked.push(`(gs::isOptional<${held[i]}> ? ${1n << BigInt(i)}ull : 0ull)`);
      else known |= 1n << BigInt(i);
    });
    return `${shape.name}<${held.join(', ')}, ${asked.length > 0 ? `(${[`${known}ull`, ...asked].join(' | ')})` : `${known}ull`}>`;
  }

  /** What nothing is written as, as the type the runtime takes it by */
  private nothingText(nothing: Nothing | undefined): string {
    if (!nothing) return 'gs::Unsaid';
    const own = { null: 'Null', undefined: 'Undefined', unsaid: 'Unsaid' }[nothing.own ?? 'unsaid'];
    return `gs::Says<${[`gs::Nothing::${own}`, ...(nothing.of ?? []).map(n => this.nothingText(n))].join(', ')}>`;
  }

  private heldMembers(fields: Array<{ name: string; optional?: boolean; left?: string }>): string[] {
    return fields.map(f => `  out.field(${JSON.stringify(f.name)}, this->${this.sanitizeIdentifier(f.name)}, ${f.left ?? !!f.optional});`);
  }

  /** What an `object` can say of itself: the names of its fields, and of its methods */
  private membersMember(fields: string[], methods: string[], virtual: boolean): string[] {
    // (a #name is nobody else's to see)
    const seen = (line: string) => !line.includes('"private_');
    return [`${virtual ? 'virtual ' : ''}void gs_members(gs::Members& out) const {`, ...fields.filter(seen),
      ...methods.map(m => `  out.methods.push_back(gs::String(${JSON.stringify(m)}));`).filter(seen), '}'];
  }

  /** `JSON.stringify` of an object: its fields by name, written by a member the object has */
  private jsonMember(fields: Array<{ name: string; type: IRType; optional?: boolean; isOptional?: boolean; nothing?: Nothing; left?: string }>, ofStruct: boolean, virtual: boolean): string[] {
    const lines = [`${virtual ? 'virtual ' : ''}gs::String gs_json() const {`, '  std::string out = "{";', '  bool first = true;'];
    for (const field of fields) {
      if (field.type.kind === 'function') continue;
      const omitted = field.optional || field.isOptional || field.nothing?.own === 'undefined';
      lines.push(`  gs::JSON::field(out, first, ${JSON.stringify(field.name)}, this->${this.fieldName(field.name, ofStruct)}, ${!omitted && field.left || !!omitted});`);
    }
    lines.push('  out += "}";', '  return gs::String(out);', '}');
    return lines;
  }

  /** What `console.log` writes of an object: its fields, after the name of its class */
  private inspectMember(name: string, fields: Array<{ name: string; type: IRType; optional?: boolean; isOptional?: boolean; nothing?: Nothing; left?: string }>, ofStruct: boolean, virtual: boolean): string[] {
    const lines = [`${virtual ? 'virtual ' : ''}std::string gs_inspect(gs::Inspector& in, int depth) const {`,
      `  return in.object(${JSON.stringify(shownName(name))}, depth, [&](gs::Inspector::Entries& out) {`];
    for (const field of fields) {
      // (a class has all its fields, and one never given a value is undefined; a plain object has not)
      const nothing = !(field.optional || field.isOptional) ? (field.nothing?.own === 'undefined' ? 'Undefined' : 'Null') : name && field.isOptional ? 'Undefined' : 'Omit';
      const says = field.nothing?.of ? `.template field<${this.nothingText(field.nothing)}>` : '.field';
      lines.push(`    in${says}(out, ${JSON.stringify(field.name)}, this->${this.fieldName(field.name, ofStruct)}, depth, ${field.left ? `${field.left} ? gs::Nothing::Omit : ` : ''}gs::Nothing::${nothing});`);
    }
    lines.push('  });', '}');
    return lines;
  }

  /**
   * Generate struct definitions in header
   */
  private generateStructDefinitions(): void {
    const structs = [...this.structRegistry.values()].map(info => ({ info, shape: this.shapes.get(shapeKey(info.fields)) }));
    // (all are named before any is written: C++ does not take a specialization of what it has used already)
    for (const { name, fields } of this.shapes.values()) {
      this.emit(`template <${fields.map(() => 'typename').join(', ')}, unsigned long long gs_left> struct ${name};`);
    }
    const heads = structs.map(({ info, shape }) => {
      if (!shape) {
        if (this.shapes.size > 0) this.emit(`struct ${info.name};`);
        return `struct ${info.name}`;
      }
      const made = this.shapeWith(shape, info.fields);
      this.emit(`template <> struct ${made};`);
      this.emit(`using ${info.name} = ${made};`);
      return `template <> struct ${made}`;
    });
    if (this.shapes.size > 0) this.emit('');

    structs.forEach(({ info, shape }, i) => {
      // (C++ wants the fields of an object in the order of the struct, so all of a shape have one order)
      const fields = shape ? shape.fields.map(of => info.fields.find(f => f.name === of.name)!) : info.fields;
      this.generateStruct(heads[i], fields, fields.map(f => this.fieldCppType(f.type)));
    });
    for (const { name, fields } of this.shapes.values()) {
      const places = fields.map(f => fields.filter(other => other.name < f.name).length);
      this.generateStruct(`template <${fields.map((_, i) => `typename gs_F${i}`).join(', ')}, unsigned long long gs_left> struct ${name}`,
        // (what they are is known only when the template is used)
        fields.map((f, i) => ({ ...f, type: { kind: 'typeParam', name: `gs_F${places[i]}` }, left: f.optional ? undefined : `(gs_left >> ${places[i]} & 1)` })),
        places.map(i => `gs_F${i}`));
    }
  }

  private generateStruct(head: string, fields: Array<StructFields[number] & { left?: string }>, held: string[]): void {
    this.emit(`${head} {`);
    this.indent++;
    fields.forEach((field, i) => this.emit(`${held[i]} ${this.sanitizeIdentifier(field.name)};`));
    for (const line of this.jsonMember(fields, true, false)) this.emit(line);
    for (const line of this.inspectMember('', fields, true, false)) this.emit(line);
    for (const line of this.membersMember(this.heldMembers(fields), [], false)) this.emit(line);
    this.indent--;
    this.emit(`};`);
    this.emit('');
  }
}
