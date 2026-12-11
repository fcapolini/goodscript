/**
 * Lowering: TypeScript AST → IR
 * 
 * Converts TypeScript AST to our IR representation
 */

import ts from 'typescript';
import type { IRModule, IRProgram, IRDeclaration, IRExpr, IRType, IRBlock, IRInstruction, IRTerminator, IRStatement, IRFunctionBody, IRExpression, IRMethodSignature, IRField } from '../ir/types.js';
import { BinaryOp, UnaryOp, Ownership, PrimitiveType } from '../ir/types.js';
import { IRBuilder, types, expr, stmts } from '../ir/builder.js';
import { DeclaredOwnership } from './declared-ownership.js';

/** `declare ...` describes something that exists elsewhere */
function isAmbient(node: ts.Statement): boolean {
  return ts.canHaveModifiers(node) &&
    !!ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.DeclareKeyword);
}

/** A statement that only concerns types and names */
function isTypeOnly(node: ts.Statement): boolean {
  return ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) ||
    ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ||
    (ts.isExportAssignment(node) && ts.isIdentifier(node.expression)) ||
    (ts.isFunctionDeclaration(node) && !node.body) || isAmbient(node);
}

export class IRLowering {
  private builder = new IRBuilder();
  private typeChecker!: ts.TypeChecker;
  private declaredVariables = new Map<string, IRType>();
  private expandingAliases = new Set<ts.TypeAliasDeclaration>(); // stops recursive aliases
  private aliasTypeArguments = new Map<string, IRType>();
  private currentFunctionIsAsync = false;
  private ownershipLookup: DeclaredOwnership | undefined;
  private nominalInterfaces = new Set<ts.InterfaceDeclaration>();

  private get declaredOwnership(): DeclaredOwnership {
    return (this.ownershipLookup ??= new DeclaredOwnership(
      this.typeChecker,
      (node, sourceFile) => this.lowerTypeNode(node, sourceFile)
    ));
  }

  lower(program: ts.Program): IRProgram {
    this.typeChecker = program.getTypeChecker();
    this.ownershipLookup = undefined;
    this.findNominalInterfaces(program);
    const modules: IRModule[] = [];

    for (const sourceFile of program.getSourceFiles()) {
      if (!sourceFile.isDeclarationFile) {
        modules.push(this.lowerModule(sourceFile));
      }
    }

    return { modules };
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

  private baseNames(
    node: ts.ClassDeclaration | ts.InterfaceDeclaration,
    keyword: ts.SyntaxKind
  ): string[] {
    return this.baseDeclarations(node, keyword).map(d => d.name!.text);
  }

  private lowerModule(sourceFile: ts.SourceFile): IRModule {
    this.builder.resetVersions();
    this.declaredVariables.clear();
    const declarations: IRDeclaration[] = [];
    const initStatements: IRStatement[] = [];
    
    ts.forEachChild(sourceFile, (node) => {
      // Special handling for variable statements at top level
      if (ts.isVariableStatement(node)) {
        if (!isAmbient(node)) {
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
            if (stmt) initStatements.push(stmt);
          }
        }
      } else {
        const decl = this.lowerDeclaration(node, sourceFile);
        if (decl) {
          declarations.push(decl);
        } else if (ts.isStatement(node)) {
          // Handle all top-level statements (not just expression statements)
          const stmt = this.lowerStatementAST(node, sourceFile);
          if (stmt) {
            initStatements.push(stmt);
          }
        }
      }
    });

    return {
      path: sourceFile.fileName,
      declarations,
      imports: [],
      initStatements: initStatements.length > 0 ? initStatements : undefined,
    };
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
      const decl = node.declarationList.declarations[0];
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

  private lowerFunction(node: ts.FunctionDeclaration, sourceFile: ts.SourceFile): IRDeclaration | null {
    const name = node.name?.getText(sourceFile);
    if (!name) return null;

    const params = node.parameters.map(p => ({
      name: p.name.getText(sourceFile),
      type: this.lowerTypeNode(p.type, sourceFile),
    }));

    const returnType = this.lowerTypeNode(node.type, sourceFile);
    const async = node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
    
    // Set async context before lowering body
    const previousAsync = this.currentFunctionIsAsync;
    this.currentFunctionIsAsync = async;
    const body = node.body ? this.lowerFunctionBody(node.body, sourceFile) : this.builder.functionBody([]);
    this.currentFunctionIsAsync = previousAsync;

    return {
      kind: 'function',
      name,
      params,
      returnType,
      body,
      async,
    };
  }

  private lowerClass(node: ts.ClassDeclaration, sourceFile: ts.SourceFile): IRDeclaration | null {
    const name = node.name?.getText(sourceFile);
    if (!name) return null;

    const fields: IRField[] = [];
    const parameterFields: IRField[] = [];
    const methods: Array<{ name: string; params: { name: string; type: IRType }[]; returnType: IRType; body: IRFunctionBody; isStatic: boolean }> = [];
    let constructor: { params: { name: string; type: IRType }[]; body: IRFunctionBody; superArgs?: IRExpression[] } | undefined = undefined;

    for (const member of node.members) {
      if (ts.isPropertyDeclaration(member)) {
        if (member.modifiers?.some(m => m.kind === ts.SyntaxKind.StaticKeyword)) {
          this.unsupported(member, sourceFile, 'static properties are not supported yet');
        }
        const fieldName = member.name.getText(sourceFile);
        const fieldType = this.lowerTypeNode(member.type, sourceFile);
        const isReadonly = member.modifiers?.some(m => m.kind === ts.SyntaxKind.ReadonlyKeyword) ?? false;
        const initializer = member.initializer ? this.lowerExpression(member.initializer, sourceFile, fieldType) : undefined;
        const isOptional = !!member.questionToken;
        fields.push({ name: fieldName, type: fieldType, isReadonly, isOptional, initializer });
      } else if (ts.isConstructorDeclaration(member)) {
        const params = member.parameters.map(p => ({
          name: p.name.getText(sourceFile),
          type: this.lowerTypeNode(p.type, sourceFile),
        }));
        const body = member.body ? this.lowerFunctionBody(member.body, sourceFile) : this.builder.functionBody([]);

        // A leading super(...) becomes the base class initializer
        let superArgs: IRExpression[] | undefined;
        const first = member.body?.statements[0];
        if (first && ts.isExpressionStatement(first) && ts.isCallExpression(first.expression) &&
            first.expression.expression.kind === ts.SyntaxKind.SuperKeyword) {
          superArgs = first.expression.arguments.map(a => this.lowerExpression(a, sourceFile));
          body.statements.shift();
        }
        constructor = { params, body, superArgs };

        // constructor(public x: T) declares a field and assigns it
        member.parameters.forEach((p, i) => {
          if (!ts.isParameterPropertyDeclaration(p, member)) return;
          const { name, type } = params[i];
          parameterFields.push({
            name,
            type,
            isReadonly: p.modifiers?.some(m => m.kind === ts.SyntaxKind.ReadonlyKeyword) ?? false,
            isOptional: !!p.questionToken,
            initializer: { kind: 'identifier', name, type },
          });
        });
      } else if (ts.isMethodDeclaration(member)) {
        const method = this.lowerMethod(member, sourceFile);
        if (method) methods.push(method);
      } else if (!ts.isSemicolonClassElement(member) && !ts.isIndexSignatureDeclaration(member)) {
        // Getters, setters and static blocks
        this.unsupported(member, sourceFile, 'this class member is not supported yet');
      }
    }

    return {
      kind: 'class',
      name,
      // Parameter properties first: other initializers may read them
      fields: [...parameterFields, ...fields],
      methods,
      constructor,
      extends: this.baseNames(node, ts.SyntaxKind.ExtendsKeyword)[0],
      implements: this.baseNames(node, ts.SyntaxKind.ImplementsKeyword),
    };
  }

  private lowerInterface(node: ts.InterfaceDeclaration, sourceFile: ts.SourceFile): IRDeclaration | null {
    const name = node.name?.getText(sourceFile);
    if (!name) return null;

    const properties: Array<{ name: string; type: IRType }> = [];
    const methods: IRMethodSignature[] = [];

    for (const member of node.members) {
      if (ts.isPropertySignature(member)) {
        const propName = member.name.getText(sourceFile);
        const propType = this.lowerTypeNode(member.type, sourceFile);
        properties.push({ name: propName, type: propType });
      } else if (ts.isMethodSignature(member)) {
        const methodName = member.name.getText(sourceFile);
        const params = member.parameters.map(p => ({
          name: p.name.getText(sourceFile),
          type: this.lowerTypeNode(p.type, sourceFile),
        }));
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
      isNominal: this.nominalInterfaces.has(node),
    };
  }

  private lowerMethod(node: ts.MethodDeclaration, sourceFile: ts.SourceFile): { name: string; params: { name: string; type: IRType }[]; returnType: IRType; body: IRFunctionBody; async?: boolean; isStatic: boolean } | null {
    const name = node.name.getText(sourceFile);
    
    const params = node.parameters.map(p => ({
      name: p.name.getText(sourceFile),
      type: this.lowerTypeNode(p.type, sourceFile),
    }));

    const returnType = this.lowerTypeNode(node.type, sourceFile);
    const body = node.body ? this.lowerFunctionBody(node.body, sourceFile) : this.builder.functionBody([]);
    const isStatic = node.modifiers?.some(m => m.kind === ts.SyntaxKind.StaticKeyword) ?? false;
    const async = node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;

    return {
      name,
      params,
      returnType,
      body,
      async,
      isStatic,
    };
  }

  /**
   * Lower a function body to AST-level IR statements
   */
  private lowerFunctionBody(node: ts.Block, sourceFile: ts.SourceFile): IRFunctionBody {
    const statements: IRStatement[] = [];
    
    for (const stmt of node.statements) {
      const irStmt = this.lowerStatementAST(stmt, sourceFile);
      if (irStmt) {
        statements.push(irStmt);
      }
    }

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

      const name = decl.name.getText(sourceFile);
      const type = this.lowerType(decl, sourceFile);
      const initializer = decl.initializer ? this.lowerExpression(decl.initializer, sourceFile, type) : undefined;
      
      // Detect const vs let (var is forbidden by validator)
      const mutable = (node.declarationList.flags & ts.NodeFlags.Const) === 0;
      
      // Track variable type for identifier lookups
      this.declaredVariables.set(name, type);

      return stmts.variableDeclaration(name, type, initializer, mutable);
    }

    // Return statement
    if (ts.isReturnStatement(node)) {
      let value = node.expression ? this.lowerExpression(node.expression, sourceFile) : undefined;
      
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
      const tryBlock = node.tryBlock.statements.map(s => this.lowerStatementAST(s, sourceFile)).filter((s): s is IRStatement => s !== null);
      
      let catchClause: { variable: string; variableType: IRType; body: IRStatement[] } | undefined;
      if (node.catchClause) {
        const catchVar = node.catchClause.variableDeclaration?.name.getText(sourceFile) || 'error';
        const catchVarType = types.class('Error', Ownership.Own); // TODO: Get actual type
        const catchBody = node.catchClause.block.statements.map(s => this.lowerStatementAST(s, sourceFile)).filter((s): s is IRStatement => s !== null);
        catchClause = {
          variable: catchVar,
          variableType: catchVarType,
          body: catchBody,
        };
      }

      const finallyBlock = node.finallyBlock 
        ? node.finallyBlock.statements.map(s => this.lowerStatementAST(s, sourceFile)).filter((s): s is IRStatement => s !== null)
        : undefined;

      return stmts.try(tryBlock, catchClause, finallyBlock);
    }

    // Expression statement
    if (ts.isExpressionStatement(node)) {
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
            value: right,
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
      const thenBranch = [this.lowerStatementAST(node.thenStatement, sourceFile)].filter((s): s is IRStatement => s !== null);
      const elseBranch = node.elseStatement 
        ? [this.lowerStatementAST(node.elseStatement, sourceFile)].filter((s): s is IRStatement => s !== null)
        : undefined;
      return stmts.if(condition, thenBranch, elseBranch);
    }

    // While statement
    if (ts.isWhileStatement(node)) {
      const condition = this.lowerExpression(node.expression, sourceFile);
      const body = ts.isBlock(node.statement)
        ? node.statement.statements.map(s => this.lowerStatementAST(s, sourceFile)).filter((s): s is IRStatement => s !== null)
        : [this.lowerStatementAST(node.statement, sourceFile)].filter((s): s is IRStatement => s !== null);
      return stmts.while(condition, body);
    }

    // Switch statement
    if (ts.isSwitchStatement(node)) {
      const expression = this.lowerExpression(node.expression, sourceFile);
      const cases = node.caseBlock.clauses.map(clause => {
        if (ts.isDefaultClause(clause)) {
          // Default case
          const body = clause.statements.map(s => this.lowerStatementAST(s, sourceFile)).filter((s): s is IRStatement => s !== null);
          return { values: 'default' as const, body };
        } else {
          // Case clause
          const values = [this.lowerExpression(clause.expression, sourceFile)];
          const body = clause.statements.map(s => this.lowerStatementAST(s, sourceFile)).filter((s): s is IRStatement => s !== null);
          return { values, body };
        }
      });
      return stmts.switch(expression, cases);
    }

    // Block statement
    if (ts.isBlock(node)) {
      const blockStmts = node.statements.map(s => this.lowerStatementAST(s, sourceFile)).filter((s): s is IRStatement => s !== null);
      return stmts.block(blockStmts);
    }

    // Traditional for statement (for (init; condition; increment) { body })
    if (ts.isForStatement(node)) {
      // Get initializer (variable declaration or expression)
      let init: IRStatement | null = null;
      if (node.initializer) {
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
        ? node.statement.statements.map(s => this.lowerStatementAST(s, sourceFile)).filter((s): s is IRStatement => s !== null)
        : [this.lowerStatementAST(node.statement, sourceFile)].filter((s): s is IRStatement => s !== null);
      
      return stmts.for(init, condition, increment, body);
    }
    
    // For-of statement
    if (ts.isForOfStatement(node)) {
      if (node.awaitModifier) this.unsupported(node, sourceFile, 'for await is not supported yet');
      // Get the loop variable
      const varDecl = node.initializer;
      let varName: string;
      let varType: IRType;
      
      if (ts.isVariableDeclarationList(varDecl)) {
        const decl = varDecl.declarations[0];
        varName = decl.name.getText(sourceFile);
        varType = this.lowerType(decl, sourceFile);
        
        // Track variable type for identifier lookups
        this.declaredVariables.set(varName, varType);
      } else {
        this.unsupported(node, sourceFile, 'declare the loop variable in the for statement');
      }
      
      // Get the iterable expression
      const iterable = this.lowerExpression(node.expression, sourceFile);
      
      // Get the body
      const body = ts.isBlock(node.statement)
        ? node.statement.statements.map(s => this.lowerStatementAST(s, sourceFile)).filter((s): s is IRStatement => s !== null)
        : [this.lowerStatementAST(node.statement, sourceFile)].filter((s): s is IRStatement => s !== null);
      
      return stmts.forOf(varName, varType, iterable, body);
    }

    if ((ts.isBreakStatement(node) || ts.isContinueStatement(node)) && node.label) {
      this.unsupported(node, sourceFile, 'labels are not supported yet');
    }

    // Break statement
    if (ts.isBreakStatement(node)) {
      return stmts.break();
    }

    // Continue statement
    if (ts.isContinueStatement(node)) {
      return stmts.continue();
    }

    // Nested function declaration
    if (ts.isFunctionDeclaration(node)) {
      const name = node.name?.getText(sourceFile);
      if (!name) return null;

      const params = node.parameters.map(p => ({
        name: p.name.getText(sourceFile),
        type: this.lowerTypeNode(p.type, sourceFile),
      }));

      const returnType = this.lowerTypeNode(node.type, sourceFile);
      const async = node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
      
      // Set async context before lowering body
      const previousAsync = this.currentFunctionIsAsync;
      this.currentFunctionIsAsync = async;
      const body = node.body ? this.lowerFunctionBody(node.body, sourceFile) : this.builder.functionBody([]);
      this.currentFunctionIsAsync = previousAsync;

      return stmts.functionDecl(name, params, returnType, body, async);
    }

    // Anything left would otherwise disappear from the program
    return this.unsupported(node, sourceFile);
  }

  /** The declaration of `const a = 1`; lists and patterns are not translated */
  private singleDeclaration(
    list: ts.VariableDeclarationList,
    sourceFile: ts.SourceFile
  ): ts.VariableDeclaration {
    const [first, second] = list.declarations;
    if (second) this.unsupported(list, sourceFile, 'declare one variable per statement');
    if (!ts.isIdentifier(first.name)) {
      this.unsupported(list, sourceFile, 'destructuring is not supported yet');
    }
    return first;
  }

  /**
   * Lower a TypeScript expression to AST-level IR expression
   */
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
          type: ssaExpr.type,
        };
      
      case 'binary':
        return {
          kind: 'binary',
          operator: ssaExpr.op,
          left: this.convertExprToExpression(ssaExpr.left),
          right: this.convertExprToExpression(ssaExpr.right),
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
          object: this.convertExprToExpression(ssaExpr.object),
          member: ssaExpr.member,
          optional: ssaExpr.optional,  // preserve optional chaining flag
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
        // Lambda keeps its IRBlock body (SSA-level) even in AST context
        // This is fine since lambdas are self-contained
        return {
          kind: 'lambda',
          params: ssaExpr.params,
          body: ssaExpr.body,
          captures: ssaExpr.captures,
          type: ssaExpr.type,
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
  private lowerBlock(node: ts.Block, sourceFile: ts.SourceFile): IRBlock {
    const instructions: IRInstruction[] = [];
    let terminator: IRTerminator = { kind: 'return', value: undefined };
    
    for (const stmt of node.statements) {
      // Check if this is a return statement
      if (ts.isReturnStatement(stmt)) {
        const returnValue = stmt.expression ? this.lowerExpr(stmt.expression, sourceFile) : undefined;
        terminator = { kind: 'return', value: returnValue };
        break; // No more statements after return
      }
      
      if (ts.isThrowStatement(stmt)) {
        this.unsupportedInArrow(stmt, sourceFile);
      }
      
      const instr = this.lowerStatement(stmt, sourceFile);
      if (instr) instructions.push(instr);
    }

    return this.builder.block(instructions, terminator);
  }

  private unsupportedInArrow(node: ts.Statement, sourceFile: ts.SourceFile): never {
    return this.unsupported(
      node, sourceFile, 'not supported in an arrow function yet; use a function declaration'
    );
  }

  private lowerStatement(node: ts.Statement, sourceFile: ts.SourceFile): IRInstruction | null {
    if (ts.isEmptyStatement(node) || isTypeOnly(node)) return null;

    if (ts.isVariableStatement(node)) {
      const decl = this.singleDeclaration(node.declarationList, sourceFile);
      if (!decl.initializer) this.unsupportedInArrow(node, sourceFile);

      const name = decl.name.getText(sourceFile);
      const type = this.lowerType(decl, sourceFile);
      const value = this.lowerExpr(decl.initializer, sourceFile);
      const variable = this.builder.variable(name, type);
      
      // Track variable type for identifier lookups
      this.declaredVariables.set(name, type);

      return {
        kind: 'assign',
        target: variable,
        value,
        type,
        isDeclaration: true,
      };
    }

    if (ts.isExpressionStatement(node)) {
      // Check for assignment expressions (=, +=, -=, etc.)
      if (ts.isBinaryExpression(node.expression)) {
        const op = node.expression.operatorToken.kind;
        
        // Simple assignment: y = value
        if (op === ts.SyntaxKind.EqualsToken) {
          const target = this.lowerExpr(node.expression.left, sourceFile);
          const value = this.lowerExpr(node.expression.right, sourceFile);
          
          // Handle different assignment targets
          if (target.kind === 'variable') {
            const isReassignment = this.declaredVariables.has(target.name);
            
            return {
              kind: 'assign',
              target,
              value,
              type: value.type,
              isDeclaration: !isReassignment,
            };
          } else if (target.kind === 'index') {
            // Array index assignment: arr[index] = value
            return {
              kind: 'indexAssign',
              object: target.object,
              index: target.index,
              value,
            };
          } else if (target.kind === 'member') {
            // Property assignment: obj.prop = value or arr.length = value
            return {
              kind: 'memberAssign',
              object: target.object,
              member: target.member,
              value,
            };
          } else {
            throw new Error('Assignment target must be a variable, property, or array element');
          }
        }
        
        // Compound assignments: +=, -=, *=, /=, %=
        const compoundOp = this.getCompoundAssignmentOp(op);
        if (compoundOp) {
          const target = this.lowerExpr(node.expression.left, sourceFile);
          const right = this.lowerExpr(node.expression.right, sourceFile);
          
          // Handle different assignment targets
          if (target.kind === 'variable') {
            // Convert y += x to y = y + x
            const value = expr.binary(compoundOp, target, right, target.type);
            
            return {
              kind: 'assign',
              target,
              value,
              type: target.type,
              isDeclaration: false,
            };
          } else if (target.kind === 'index') {
            // Convert arr[i] += x to arr[i] = arr[i] + x
            const value = expr.binary(compoundOp, target, right, target.type);
            return {
              kind: 'indexAssign',
              object: target.object,
              index: target.index,
              value,
            };
          } else if (target.kind === 'member') {
            // Convert obj.prop += x to obj.prop = obj.prop + x
            const value = expr.binary(compoundOp, target, right, target.type);
            return {
              kind: 'memberAssign',
              object: target.object,
              member: target.member,
              value,
            };
          } else {
            throw new Error('Compound assignment target must be a variable, property, or array element');
          }
        }
      }
      
      // Check for postfix increment/decrement: y++, y--
      if (ts.isPostfixUnaryExpression(node.expression)) {
        const target = this.lowerExpr(node.expression.operand, sourceFile);
        
        if (target.kind !== 'variable') {
          throw new Error('Increment/decrement target must be a variable');
        }
        
        const op = node.expression.operator === ts.SyntaxKind.PlusPlusToken 
          ? BinaryOp.Add 
          : BinaryOp.Sub;
        const one = expr.literal(1, types.number());
        const value = expr.binary(op, target, one, target.type);
        
        return {
          kind: 'assign',
          target,
          value,
          type: target.type,
          isDeclaration: false,
        };
      }
      
      // Check for prefix increment/decrement in statement position: ++y, --y
      if (ts.isPrefixUnaryExpression(node.expression)) {
        const op = node.expression.operator;
        if (op === ts.SyntaxKind.PlusPlusToken || op === ts.SyntaxKind.MinusMinusToken) {
          const target = this.lowerExpr(node.expression.operand, sourceFile);
          
          if (target.kind !== 'variable') {
            throw new Error('Increment/decrement target must be a variable');
          }
          
          const binaryOp = op === ts.SyntaxKind.PlusPlusToken ? BinaryOp.Add : BinaryOp.Sub;
          const one = expr.literal(1, types.number());
          const value = expr.binary(binaryOp, target, one, target.type);
          
          return {
            kind: 'assign',
            target,
            value,
            type: target.type,
            isDeclaration: false,
          };
        }
      }
      
      const value = this.lowerExpr(node.expression, sourceFile);
      return {
        kind: 'expr',
        value,
      };
    }

    // if, loops, try and the rest have no translation here
    return this.unsupportedInArrow(node, sourceFile);
  }

  private lowerExpr(node: ts.Expression, sourceFile: ts.SourceFile, expectedType?: IRType): IRExpr {
    // Literals
    if (ts.isNumericLiteral(node)) {
      return expr.literal(parseFloat(node.text), types.number());
    }

    if (ts.isStringLiteral(node)) {
      return expr.literal(node.text, types.string());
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
      return expr.literal(null, types.nullable(types.void()));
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
      return this.lowerBinaryExpr(node, sourceFile);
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
      const operand = this.lowerExpr(node.expression, sourceFile);
      return expr.unary(UnaryOp.Typeof, operand, types.string());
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
    if (ts.isIdentifier(node)) {
      const name = node.text;
      
      // Handle undefined as a special literal (it's an identifier in TypeScript, not a keyword)
      if (name === 'undefined') {
        return expr.literal(null, types.void());
      }
      
      // Handle 'this' keyword - keep it as-is, it's valid in C++ class methods
      // Don't add underscore suffix like other reserved words
      if (name === 'this') {
        const type = this.inferType(node);
        return expr.variable('this', 0, type);
      }
      
      // Look up type from declared variables first (handles custom types like integer)
      // Fall back to TypeScript type checker if not found
      // That table is keyed by name alone, so ownership comes from the symbol
      const declared = this.declaredVariables.get(name);
      const type = declared ? this.declaredOwnership.apply(declared, node) : this.inferType(node);
      return expr.variable(name, 0, type);
    }

    // Call expression
    if (ts.isCallExpression(node)) {
      return this.lowerCallExpr(node, sourceFile);
    }

    // Property access (including optional chaining)
    if (ts.isPropertyAccessExpression(node)) {
      const object = this.lowerExpr(node.expression, sourceFile);
      const property = node.name.text;
      const type = this.inferType(node);
      const optional = !!node.questionDotToken;  // true for optional chaining (obj?.field)
      return expr.fieldAccess(object, property, type, optional);
    }

    // Array literal
    if (ts.isArrayLiteralExpression(node)) {
      const elements = node.elements.map(el => this.lowerExpr(el, sourceFile));
      
      // Determine element type:
      // 1. Use expectedType if provided (from variable declaration, parameter, etc.)
      // 2. Fall back to contextual type (from return type, assignment, etc.)
      // 3. Fall back to type inference
      let fullType: IRType;
      if (expectedType && expectedType.kind === 'array') {
        fullType = expectedType;
      } else {
        const contextualType = this.typeChecker.getContextualType(node);
        fullType = contextualType ? this.convertTsTypeToIRType(contextualType) : this.inferType(node);
      }
      
      const elementType = fullType.kind === 'array' ? fullType.element : types.void();
      const arrayType = types.array(elementType);
      return expr.array(elements, arrayType);
    }

    // Element access (array[index])
    if (ts.isElementAccessExpression(node)) {
      const object = this.lowerExpr(node.expression, sourceFile);
      const index = this.lowerExpr(node.argumentExpression, sourceFile);
      const type = this.inferType(node);
      return expr.index(object, index, type);
    }

    // Arrow function (lambda)
    if (ts.isArrowFunction(node)) {
      return this.lowerArrowFunction(node, sourceFile);
    }

    // Conditional expression (ternary: a ? b : c)
    if (ts.isConditionalExpression(node)) {
      const condition = this.lowerExpr(node.condition, sourceFile);
      const whenTrue = this.lowerExpr(node.whenTrue, sourceFile);
      const whenFalse = this.lowerExpr(node.whenFalse, sourceFile);
      const type = this.inferType(node);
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

    // `x!` only informs the type checker: the value is x
    if (ts.isNonNullExpression(node)) {
      return this.lowerExpr(node.expression, sourceFile, expectedType);
    }

    // New expression
    if (ts.isNewExpression(node)) {
      const className = node.expression.getText(sourceFile);
      const args = node.arguments ? Array.from(node.arguments).map(arg => this.lowerExpr(arg, sourceFile)) : [];
      
      // For Map/Array/etc., use expectedType from variable declaration if available
      // This handles `const x: Map<K,V> = new Map()` correctly
      let type: IRType;
      if (expectedType) {
        type = expectedType;
      } else if (node.typeArguments && node.typeArguments.length > 0) {
        // Handle explicit type arguments: new Map<K, V>()
        if (className === 'Map' && node.typeArguments.length === 2) {
          const keyType = this.lowerTypeNode(node.typeArguments[0], sourceFile);
          const valueType = this.lowerTypeNode(node.typeArguments[1], sourceFile);
          type = types.map(keyType, valueType);
        } else if (className === 'Array' && node.typeArguments.length === 1) {
          const elementType = this.lowerTypeNode(node.typeArguments[0], sourceFile);
          type = types.array(elementType);
        } else {
          // For other types, try to infer
          const contextualType = this.typeChecker.getContextualType(node);
          type = contextualType ? this.convertTsTypeToIRType(contextualType) : this.inferType(node);
        }
      } else {
        const contextualType = this.typeChecker.getContextualType(node);
        type = contextualType ? this.convertTsTypeToIRType(contextualType) : this.inferType(node);
      }
      
      return expr.new(className, args, type);
    }

    // Object literal
    if (ts.isObjectLiteralExpression(node)) {
      const properties: Array<{ key: string; value: IRExpr }> = [];
      for (const prop of node.properties) {
        if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop)) {
          this.unsupported(prop, sourceFile, 'write each property as "name: value"');
        }
        const key = prop.name.getText(sourceFile);
        const initializer = ts.isPropertyAssignment(prop) ? prop.initializer : prop.name;
        const value = this.lowerExpr(initializer, sourceFile);
        properties.push({ key, value });
      }
      const type = this.inferType(node);
      return expr.object(properties, type);
    }

    // Anything left would otherwise turn into some other value
    return this.unsupported(node, sourceFile);
  }

  private unsupported(
    node: ts.Node,
    sourceFile: ts.SourceFile,
    hint = 'this is not supported yet'
  ): never {
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    const text = node.getText(sourceFile).split('\n')[0].slice(0, 60);
    throw new Error(
      `${sourceFile.fileName}:${line + 1}:${character + 1}: cannot compile \`${text}\`: ${hint}`
    );
  }

  private lowerIncrement(
    node: ts.PrefixUnaryExpression | ts.PostfixUnaryExpression,
    sourceFile: ts.SourceFile
  ): IRExpr {
    const target = node.operand;
    if (!ts.isIdentifier(target) && !ts.isPropertyAccessExpression(target)) {
      this.unsupported(node, sourceFile, '++ and -- need a variable or a property');
    }
    const increment = node.operator === ts.SyntaxKind.PlusPlusToken;
    const op = ts.isPrefixUnaryExpression(node)
      ? (increment ? UnaryOp.PreIncrement : UnaryOp.PreDecrement)
      : (increment ? UnaryOp.PostIncrement : UnaryOp.PostDecrement);
    const operand = this.lowerExpr(target, sourceFile);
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
    const alternatives = type.kind === 'union' ? type.types : [type];
    return alternatives.some(t => t.kind === 'class' || t.kind === 'interface')
      ? { kind: 'cast', value, type }
      : value;
  }

  /**
   * Analyze lambda body to find variables that need to be captured
   */
  private analyzeLambdaCaptures(
    node: ts.ArrowFunction,
    sourceFile: ts.SourceFile,
    params: Array<{ name: string; type: IRType }>
  ): Array<{ name: string; type: IRType }> {
    const captures: Array<{ name: string; type: IRType }> = [];
    const captureSet = new Set<string>();
    const paramNames = new Set(params.map(p => p.name));
    
    // Built-in globals that should never be captured
    const builtins = new Set([
      'console', 'Math', 'JSON', 'String', 'Number', 'Boolean',
      'Array', 'Map', 'Set', 'Object', 'Error',
      'FileSystem', 'FileSystemAsync', 'HTTP', 'HTTPAsync',
      'Promise', 'undefined', 'null', 'NaN', 'Infinity'
    ]);

    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node)) {
        const name = node.getText(sourceFile);
        // Capture if:
        // 1. Not a parameter
        // 2. Not already captured
        // 3. Not a built-in global
        // 4. Has a binding in the type checker (is a local variable)
        if (!paramNames.has(name) && !captureSet.has(name) && !builtins.has(name)) {
          const symbol = this.typeChecker.getSymbolAtLocation(node);
          if (symbol) {
            const declarations = symbol.getDeclarations();
            // Only capture if it's a local variable (not a global or built-in)
            if (declarations && declarations.length > 0) {
              const decl = declarations[0];
              // Check if it's a parameter or variable declaration in an outer scope
              if (ts.isParameter(decl) || ts.isVariableDeclaration(decl)) {
                // Get the type and convert to IR type
                const type = this.typeChecker.getTypeAtLocation(node);
                const irType = this.convertTsTypeToIRType(type);
                captures.push({ name, type: irType });
                captureSet.add(name);
              }
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };

    visit(node.body);
    return captures;
  }

  private lowerArrowFunction(node: ts.ArrowFunction, sourceFile: ts.SourceFile, contextualType?: ts.Type): IRExpr {
    // Extract parameters with type inference
    const params = node.parameters.map((p, paramIndex) => {
      let paramType = this.lowerTypeNode(p.type, sourceFile);
      
      // If no explicit type annotation, try to infer from contextual type
      if (!p.type && paramType.kind === 'primitive' && paramType.type === PrimitiveType.Void) {
        // If we have a contextual type from the parent call expression
        if (contextualType) {
          const callSignatures = contextualType.getCallSignatures();
          if (callSignatures.length > 0) {
            const sig = callSignatures[0];
            if (sig.parameters.length > paramIndex) {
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
      
      return {
        name: p.name.getText(sourceFile),
        type: paramType,
      };
    });

    // Check if this is an async arrow function
    const isAsync = node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
    
    // Set async context before lowering body
    const previousAsync = this.currentFunctionIsAsync;
    this.currentFunctionIsAsync = isAsync;

    // Analyze captures (free variables in the lambda body)
    const captures = this.analyzeLambdaCaptures(node, sourceFile, params);

    // Lower the body
    let body: IRBlock;
    if (ts.isBlock(node.body)) {
      body = this.lowerBlock(node.body, sourceFile);
    } else {
      // Expression body: x => x * 2
      const returnValue = this.lowerExpr(node.body, sourceFile);
      body = this.builder.block([], { kind: 'return', value: returnValue });
    }
    
    // Restore previous async context
    this.currentFunctionIsAsync = previousAsync;

    // Infer function type
    const paramTypes = params.map(p => p.type);
    const returnType = this.lowerTypeNode(node.type, sourceFile);
    const functionType = types.function(paramTypes, returnType);

    return expr.lambda(params, body, captures, functionType);
  }

  private lowerBinaryExpr(node: ts.BinaryExpression, sourceFile: ts.SourceFile): IRExpr {
    const left = this.lowerExpr(node.left, sourceFile);
    const right = this.lowerExpr(node.right, sourceFile);
    const op = this.getBinaryOp(node, sourceFile);
    const type = this.inferType(node);

    return expr.binary(op, left, right, type);
  }

  private lowerUnaryExpr(node: ts.PrefixUnaryExpression, sourceFile: ts.SourceFile): IRExpr {
    const operand = this.lowerExpr(node.operand, sourceFile);
    const op = this.getUnaryOp(node, sourceFile);
    const type = this.inferType(node);

    return expr.unary(op, operand, type);
  }

  private getCompoundAssignmentOp(kind: ts.SyntaxKind): BinaryOp | null {
    switch (kind) {
      case ts.SyntaxKind.PlusEqualsToken: return BinaryOp.Add;
      case ts.SyntaxKind.MinusEqualsToken: return BinaryOp.Sub;
      case ts.SyntaxKind.AsteriskEqualsToken: return BinaryOp.Mul;
      case ts.SyntaxKind.SlashEqualsToken: return BinaryOp.Div;
      case ts.SyntaxKind.PercentEqualsToken: return BinaryOp.Mod;
      default: return null;
    }
  }

  private lowerCallExpr(node: ts.CallExpression, sourceFile: ts.SourceFile): IRExpr {
    // Check if this is a method call (obj.method(args) or obj?.method(args))
    if (ts.isPropertyAccessExpression(node.expression)) {
      const object = this.lowerExpr(node.expression.expression, sourceFile);
      const method = node.expression.name.text;
      const optional = !!node.expression.questionDotToken;  // preserve optional chaining
      
      // Get signature to extract contextual types for callback arguments
      const signature = this.typeChecker.getResolvedSignature(node);
      const args = node.arguments.map((arg, i) => {
        // For arrow functions, pass contextual type from signature parameter
        if (ts.isArrowFunction(arg) && signature && signature.parameters[i]) {
          const paramType = this.typeChecker.getTypeOfSymbolAtLocation(
            signature.parameters[i], 
            node.expression
          );
          return this.lowerArrowFunction(arg, sourceFile, paramType);
        }
        return this.lowerExpr(arg, sourceFile);
      });
      
      const type = this.inferType(node);
      
      // Convert to regular call with fieldAccess callee (preserves optional flag)
      const memberType = this.inferType(node.expression);
      const callee = expr.fieldAccess(object, method, memberType, optional);
      return expr.call(callee, args, type);
    }
    
    // Regular function call
    const callee = this.lowerExpr(node.expression, sourceFile);
    
    // Get signature to extract contextual types for callback arguments
    const signature = this.typeChecker.getResolvedSignature(node);
    const args = node.arguments.map((arg, i) => {
      // For arrow functions, pass contextual type from signature parameter
      if (ts.isArrowFunction(arg) && signature && signature.parameters[i]) {
        const paramType = this.typeChecker.getTypeOfSymbolAtLocation(
          signature.parameters[i], 
          node.expression
        );
        return this.lowerArrowFunction(arg, sourceFile, paramType);
      }
      return this.lowerExpr(arg, sourceFile);
    });
    
    const type = this.inferType(node);

    return expr.call(callee, args, type);
  }

  private getBinaryOp(node: ts.BinaryExpression, sourceFile: ts.SourceFile): BinaryOp {
    switch (node.operatorToken.kind) {
      case ts.SyntaxKind.PlusToken: return BinaryOp.Add;
      case ts.SyntaxKind.MinusToken: return BinaryOp.Sub;
      case ts.SyntaxKind.AsteriskToken: return BinaryOp.Mul;
      case ts.SyntaxKind.SlashToken: return BinaryOp.Div;
      case ts.SyntaxKind.PercentToken: return BinaryOp.Mod;
      case ts.SyntaxKind.EqualsEqualsEqualsToken: return BinaryOp.Eq;
      case ts.SyntaxKind.ExclamationEqualsEqualsToken: return BinaryOp.Ne;
      case ts.SyntaxKind.LessThanToken: return BinaryOp.Lt;
      case ts.SyntaxKind.LessThanEqualsToken: return BinaryOp.Le;
      case ts.SyntaxKind.GreaterThanToken: return BinaryOp.Gt;
      case ts.SyntaxKind.GreaterThanEqualsToken: return BinaryOp.Ge;
      case ts.SyntaxKind.AmpersandAmpersandToken: return BinaryOp.And;
      case ts.SyntaxKind.BarBarToken: return BinaryOp.Or;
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
      default: return this.unsupported(node, sourceFile);
    }
  }

  private lowerTypeNode(typeNode: ts.TypeNode | undefined, sourceFile: ts.SourceFile): IRType {
    if (!typeNode) return types.void();

    // Handle keyword types (number, string, boolean, void)
    switch (typeNode.kind) {
      case ts.SyntaxKind.NumberKeyword:
        return types.number();
      case ts.SyntaxKind.StringKeyword:
        return types.string();
      case ts.SyntaxKind.BooleanKeyword:
        return types.boolean();
      case ts.SyntaxKind.VoidKeyword:
        return types.void();
      case ts.SyntaxKind.NullKeyword:
        return types.nullable(types.void());
      case ts.SyntaxKind.UndefinedKeyword:
        return types.void();
    }

    if (ts.isParenthesizedTypeNode(typeNode)) {
      return this.lowerTypeNode(typeNode.type, sourceFile);
    }

    // Handle union types (A | B)
    if (ts.isUnionTypeNode(typeNode)) {
      const types_arr = typeNode.types.map(t => this.lowerTypeNode(t, sourceFile));
      return this.normalizeUnion(types_arr);
    }

    if (ts.isTypeReferenceNode(typeNode)) {
      const name = typeNode.typeName.getText(sourceFile);
      
      if (name === 'number') return types.number();
      if (name === 'integer') return types.integer();
      if (name === 'integer53') return types.integer53();
      if (name === 'string') return types.string();
      if (name === 'boolean') return types.boolean();
      if (name === 'void') return types.void();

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
        const element = this.lowerTypeNode(typeNode.typeArguments[0], sourceFile);
        return types.array(element, Ownership.Value);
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

      return this.expandTypeAlias(typeNode, sourceFile) ?? types.class(name, Ownership.Own);
    }

    if (ts.isArrayTypeNode(typeNode)) {
      const element = this.lowerTypeNode(typeNode.elementType, sourceFile);
      return types.array(element, Ownership.Value);
    }

    // Function type: (x: number) => number
    if (ts.isFunctionTypeNode(typeNode)) {
      const params = typeNode.parameters.map(p => this.lowerTypeNode(p.type, sourceFile));
      const returnType = this.lowerTypeNode(typeNode.type, sourceFile);
      return types.function(params, returnType);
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
  private normalizeUnion(unionTypes: IRType[]): IRType {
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
        } else if (className === 'Array' && decl.initializer.typeArguments.length === 1) {
          const elementType = this.lowerTypeNode(decl.initializer.typeArguments[0], sourceFile);
          return types.array(elementType);
        }
      }
      
      // Use type checker for complex expressions
      return this.inferType(decl.initializer);
    }

    return types.void();
  }

  private inferType(node: ts.Node): IRType {
    const tsType = this.typeChecker.getTypeAtLocation(node);
    // Create a fresh visited set for each top-level type conversion
    const inferred = this.convertTsTypeToIRType(tsType, new Set());
    // The checker erases own<>, share<> and use<>: take them from declarations
    return this.declaredOwnership.apply(inferred, node);
  }

  
  private convertTsTypeToIRType(tsType: ts.Type, visited: Set<ts.Type> = new Set()): IRType {
    // Check for custom GoodScript types by name FIRST
    const typeName = this.typeChecker.typeToString(tsType);
    if (typeName === 'integer') {
      return types.integer();
    }
    if (typeName === 'integer53') {
      return types.integer53();
    }
    
    // Check primitive types AFTER custom types
    if (tsType.flags & ts.TypeFlags.Number) {
      return types.number();
    }
    if (tsType.flags & ts.TypeFlags.String) {
      return types.string();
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
    
    // Cycle detection for STRUCTURAL types only (functions, objects, etc.)
    if (visited.has(tsType)) {
      return types.void(); // Break cycles
    }
    visited.add(tsType);
    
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
      return types.function(params, returnType);
    }
    
    // Check for Promise types (BEFORE general Object check!)
    // This prevents TypeScript from trying to expand Promise's internal types
    if (tsType.symbol && tsType.symbol.name === 'Promise') {
      const typeArgs = (tsType as ts.TypeReference).typeArguments;
      if (typeArgs && typeArgs.length >= 1) {
        const resultType = this.convertTsTypeToIRType(typeArgs[0], visited);
        return types.promise(resultType);
      }
      return types.promise(types.void());
    }
    
    // Check for array types (BEFORE general Object check!)
    if (this.typeChecker.isArrayType(tsType)) {
      const typeArgs = this.typeChecker.getTypeArguments(tsType as ts.TypeReference);
      if (typeArgs && typeArgs.length > 0) {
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
    
    // Check for class types (BEFORE general Object check!)
    // TypeScript treats class instances as object types, but we need to preserve class semantics
    if (tsType.symbol) {
      const declarations = tsType.symbol.getDeclarations();
      if (declarations && declarations.length > 0) {
        const decl = declarations[0];
        if (ts.isClassDeclaration(decl) ||
            (ts.isInterfaceDeclaration(decl) && this.nominalInterfaces.has(decl))) {
          const className = tsType.symbol.name;
          // Default to 'own' ownership for class instances created with 'new'
          return types.class(className, Ownership.Own);
        }
      }
    }
    
    // Check for object types (struct) - after arrays, maps, and classes!
    if (tsType.flags & ts.TypeFlags.Object) {
      try {
        // getProperties() can cause stack overflow on complex library types
        const properties = tsType.getProperties();
        
        // If there are too many properties, it's likely a complex library type we can't handle
        // Skip it and return void to avoid stack overflow in TypeScript's type checker
        if (properties.length > 50) {
          return types.void();
        }
        
        if (properties.length > 0) {
          const fields = properties.map(prop => {
            const propType = this.typeChecker.getTypeOfSymbolAtLocation(prop, prop.valueDeclaration!);
            return {
              name: prop.getName(),
              type: this.convertTsTypeToIRType(propType, visited)
            };
          });
          return types.struct(fields);
        }
      } catch (e) {
        // If we hit a stack overflow or other error during type analysis,
        // just return void rather than crashing
        return types.void();
      }
    }
    
    return types.void();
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

  private convertToString(expr: IRExpr): IRExpr {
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
        member: 'from',
        type: types.function([expr.type], types.string()),
      },
      args: [expr],
      type: types.string(),
    };
  }
}
