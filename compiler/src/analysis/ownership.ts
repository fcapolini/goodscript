/**
 * Phase 2a: Ownership Analysis
 * 
 * Rejects ownership cycles that involve share<T>: both own<T> and share<T>
 * keep their target alive, so either can close such a cycle.
 * See docs/DAG-ANALYSIS.md for complete algorithm specification.
 */

import { IRModule, IRClassDecl, IRInterfaceDecl, IRTypeAliasDecl, IRType, Ownership } from '../ir/types.js';

/** Node in the ownership graph */
interface OwnershipNode {
  className: string;
  fields: Map<string, OwnershipEdge>;
}

/** Edge in the ownership graph (field with own<T> or share<T> ownership) */
interface OwnershipEdge {
  fieldName: string;
  targetClass: string;
  shared: boolean;  // true if the reference goes through share<T>
  subtype?: 'extends' | 'matches';  // not a field: the source may hold the target
}

/** Strongly Connected Component (cycle) */
interface SCC {
  nodes: string[];  // Class names in the cycle
}

/** Diagnostic error for ownership violations */
export interface OwnershipDiagnostic {
  code: string;
  message: string;
  file?: string;
  line?: number;
  column?: number;
}

/** Result of ownership analysis */
export interface OwnershipAnalysisResult {
  errors: OwnershipDiagnostic[];
  warnings: OwnershipDiagnostic[];
  graph: Map<string, OwnershipNode>;
  sccs: SCC[];
}

/**
 * Ownership Analyzer
 * 
 * Builds ownership graph and detects cycles using Tarjan's algorithm.
 */
export class OwnershipAnalyzer {
  private graph = new Map<string, OwnershipNode>();
  private typeAliases = new Map<string, IRType>();  // Type alias resolution cache
  private errors: OwnershipDiagnostic[] = [];
  private warnings: OwnershipDiagnostic[] = [];
  private memoryMode: 'gc' | 'ownership';

  // Tarjan's algorithm state
  private index = 0;
  private stack: string[] = [];
  private indices = new Map<string, number>();
  private lowlinks = new Map<string, number>();
  private onStack = new Set<string>();
  private sccs: SCC[] = [];
  
  // Recursion depth tracking (safety limit)
  private readonly MAX_RECURSION_DEPTH = 10000;
  private currentDepth = 0;

  constructor(memoryMode: 'gc' | 'ownership' = 'gc') {
    this.memoryMode = memoryMode;
  }

  /**
   * Analyze ownership semantics for all modules
   * 
   * In GC mode: Cycles produce warnings (informational)
   * In ownership mode: Cycles produce errors (DAG requirement enforced)
   */
  analyze(modules: IRModule[]): OwnershipAnalysisResult {
    // Step 1: Build ownership graph
    for (const module of modules) {
      this.buildGraphForModule(module);
    }

    this.linkSupertypes(modules);

    // Step 2: Detect cycles using Tarjan's algorithm
    for (const className of this.graph.keys()) {
      if (!this.indices.has(className)) {
        this.strongConnect(className);
      }
    }

    // Step 3: Report cycles as errors or warnings
    this.reportCycles();

    return {
      errors: this.errors,
      warnings: this.warnings,
      graph: this.graph,
      sccs: this.sccs,
    };
  }

  /**
   * Build ownership graph for a single module
   */
  private buildGraphForModule(module: IRModule): void {
    // First pass: collect type aliases for resolution
    for (const decl of module.declarations) {
      if (decl.kind === 'typeAlias') {
        const aliasDecl = decl as IRTypeAliasDecl;
        this.typeAliases.set(aliasDecl.name, aliasDecl.type);
      }
    }

    // Second pass: build ownership graph
    for (const decl of module.declarations) {
      if (decl.kind === 'class') {
        this.buildGraphForClass(decl as IRClassDecl, module.path);
      } else if (decl.kind === 'interface') {
        this.buildGraphForInterface(decl as IRInterfaceDecl, module.path);
      }
      // Note: Struct types are anonymous (no declarations)
      // They are analyzed when encountered as field types
    }
  }

  /**
   * Inheritance (Rule 1.11): a subtype has its supertypes' fields, and a
   * reference to a supertype may hold the subtype. A reference may also hold
   * any structurally compatible type (Rule 1.12), which inherits nothing.
   */
  private linkSupertypes(modules: IRModule[]): void {
    const parents = new Map<string, string[]>();
    for (const module of modules) {
      for (const decl of module.declarations) {
        if (decl.kind === 'class') {
          const names = [...(decl.extends ? [decl.extends] : []), ...(decl.implements ?? [])];
          parents.set(decl.name, names);
        } else if (decl.kind === 'interface') {
          parents.set(decl.name, decl.extends ?? []);
        }
      }
    }

    const ownFields = new Map(
      [...this.graph].map(([name, node]) => [name, [...node.fields.values()]])
    );

    for (const [child, direct] of parents) {
      const node = this.graph.get(child)!;

      const seen = new Set<string>([child]);
      const pending = [...direct];
      while (pending.length > 0) {
        const ancestor = pending.pop()!;
        if (seen.has(ancestor)) continue;
        seen.add(ancestor);
        pending.push(...(parents.get(ancestor) ?? []));
        for (const edge of ownFields.get(ancestor) ?? []) {
          node.fields.set(`${edge.fieldName}#${node.fields.size}`, edge);
        }
      }

      for (const parent of direct) {
        const parentNode = this.graph.get(parent);
        parentNode?.fields.set(`:${child}`, {
          fieldName: '',
          targetClass: child,
          shared: false,
          subtype: 'extends',
        });
      }
    }

    for (const module of modules) {
      for (const decl of module.declarations) {
        if (decl.kind !== 'class' && decl.kind !== 'interface') continue;
        const node = this.graph.get(decl.name)!;
        for (const match of decl.matchedBy ?? []) {
          if (node.fields.has(`:${match}`)) continue;  // already a declared subtype
          node.fields.set(`:${match}`, {
            fieldName: '',
            targetClass: match,
            shared: false,
            subtype: 'matches',
          });
        }
      }
    }
  }

  /**
   * Build ownership graph node for a class (Rules 1.1-1.7)
   */
  private buildGraphForClass(classDecl: IRClassDecl, modulePath: string): void {
    this.buildGraphForType(classDecl.name, classDecl.fields, modulePath);
  }

  /**
   * Build ownership graph node for an interface (Rules 1.1-1.7)
   */
  private buildGraphForInterface(interfaceDecl: IRInterfaceDecl, _modulePath: string): void {
    this.buildGraphForType(interfaceDecl.name, interfaceDecl.properties, _modulePath);
  }

  /**
   * Build ownership graph node for a type (class or interface)
   */
  private buildGraphForType(
    typeName: string,
    fields: Array<{ name: string; type: IRType }>,
    _modulePath: string
  ): void {
    const node: OwnershipNode = {
      className: typeName,
      fields: new Map(),
    };

    for (const field of fields) {
      this.collectEdges(field.type, field.name, false, node);
    }

    this.graph.set(typeName, node);
  }

  /**
   * Add an edge for every owning reference reachable through a field type
   * (Rules 1.1-1.7). use<T> borrows, so it adds nothing.
   */
  private collectEdges(
    type: IRType,
    fieldName: string,
    shared: boolean,
    node: OwnershipNode
  ): void {
    const resolved = this.resolveTypeAlias(type);
    if ('ownership' in resolved && resolved.ownership === Ownership.Use) return;

    const isShared = shared || ('ownership' in resolved && resolved.ownership === Ownership.Share);
    const visit = (inner: IRType) => this.collectEdges(inner, fieldName, isShared, node);

    switch (resolved.kind) {
      case 'class':
      case 'interface':
        if (isShared || resolved.ownership === Ownership.Own) {
          node.fields.set(`${fieldName}#${node.fields.size}`, {
            fieldName,
            targetClass: resolved.name,
            shared: isShared,
          });
        }
        break;
      case 'struct':
        for (const field of resolved.fields) {
          this.collectEdges(field.type, `${fieldName}.${field.name}`, isShared, node);
        }
        break;
      case 'array':
        visit(resolved.element);
        break;
      case 'map':
        visit(resolved.key);
        visit(resolved.value);
        break;
      case 'union':
      case 'intersection':
        resolved.types.forEach(visit);
        break;
      case 'nullable':
        visit(resolved.inner);
        break;
    }
  }

  /**
   * Tarjan's strongly connected components algorithm
   * Time complexity: O(V + E)
   * 
   * Protected against infinite recursion:
   * - Each node visited exactly once (indices map prevents re-visiting)
   * - Maximum depth = O(V) for graph with V nodes
   * - Explicit depth limit as safety net
   */
  private strongConnect(className: string): void {
    // Safety: Check recursion depth
    this.currentDepth++;
    if (this.currentDepth > this.MAX_RECURSION_DEPTH) {
      throw new Error(
        `Ownership analysis exceeded maximum recursion depth (${this.MAX_RECURSION_DEPTH}). ` +
        `This likely indicates an extremely deep class hierarchy or a compiler bug.`
      );
    }
    
    // Set the depth index for this node
    this.indices.set(className, this.index);
    this.lowlinks.set(className, this.index);
    this.index++;
    this.stack.push(className);
    this.onStack.add(className);

    // Consider successors of className
    const node = this.graph.get(className);
    if (node) {
      for (const edge of node.fields.values()) {
        const successor = edge.targetClass;

        if (!this.indices.has(successor)) {
          // Successor has not yet been visited; recurse on it
          this.strongConnect(successor);
          this.currentDepth--;  // Decrement on return from recursion
          
          const successorLowlink = this.lowlinks.get(successor)!;
          const currentLowlink = this.lowlinks.get(className)!;
          this.lowlinks.set(className, Math.min(currentLowlink, successorLowlink));
        } else if (this.onStack.has(successor)) {
          // Successor is in stack and hence in the current SCC
          const successorIndex = this.indices.get(successor)!;
          const currentLowlink = this.lowlinks.get(className)!;
          this.lowlinks.set(className, Math.min(currentLowlink, successorIndex));
        }
      }
    }

    // If className is a root node, pop the stack and create an SCC
    if (this.lowlinks.get(className) === this.indices.get(className)) {
      const scc: SCC = { nodes: [] };
      let w: string;
      do {
        w = this.stack.pop()!;
        this.onStack.delete(w);
        scc.nodes.push(w);
      } while (w !== className);

      // Only record cycles that involve share<T>
      if (this.hasSharedEdge(scc.nodes)) {
        this.sccs.push(scc);
      }
    }
    
    // Decrement depth as we return
    this.currentDepth--;
  }

  /**
   * Check if any share<T> edge connects two members of an SCC (or one to itself).
   * Such an edge always lies on a cycle.
   */
  private hasSharedEdge(nodes: string[]): boolean {
    return this.findCycleEdges(nodes).some((e) => e.shared);
  }
  
  /**
   * Get the current recursion depth (for testing/diagnostics)
   */
  getMaxDepthReached(): number {
    return this.indices.size; // Each visited node adds 1 to theoretical max depth
  }

  /**
   * Report detected cycles as errors (ownership mode) or warnings (GC mode)
   */
  private reportCycles(): void {
    for (const scc of this.sccs) {
      if (scc.nodes.length === 1) {
        // Self-loop
        const className = scc.nodes[0];
        const node = this.graph.get(className)!;
        const selfEdge = Array.from(node.fields.values()).find(
          (e) => e.targetClass === className && e.shared
        );

        if (selfEdge) {
          const diagnostic: OwnershipDiagnostic = {
            code: 'GS301',
            message: `Self-referencing share<T> detected: class '${className}' has field '${selfEdge.fieldName}' of type 'share<${className}>'. This creates a cycle.`,
          };

          if (this.memoryMode === 'ownership') {
            this.errors.push(diagnostic);
          } else {
            this.warnings.push(diagnostic);
          }
        }
      } else {
        // Multi-node cycle
        const cycle = this.findCycleEdges(scc.nodes);
        const cycleDescription = cycle
          .map((e) => (e.subtype ? `${e.to} ${e.subtype} ${e.from}` : `${e.from}.${e.fieldName}`))
          .join(' → ');

        const diagnostic: OwnershipDiagnostic = {
          code: 'GS302',
          message: `Cyclic share<T> ownership detected: ${cycleDescription}. DAG requirement violated.`,
        };

        if (this.memoryMode === 'ownership') {
          this.errors.push(diagnostic);
        } else {
          this.warnings.push(diagnostic);
        }
      }
    }
  }

  /**
   * Find the edges that form the cycle in an SCC
   */
  private findCycleEdges(nodes: string[]): Array<{
    from: string;
    fieldName: string;
    to: string;
    shared: boolean;
    subtype?: OwnershipEdge['subtype'];
  }> {
    const edges: Array<{ from: string; fieldName: string; to: string; shared: boolean; subtype?: OwnershipEdge['subtype'] }> = [];
    const nodeSet = new Set(nodes);

    for (const nodeName of nodes) {
      const node = this.graph.get(nodeName);
      for (const edge of node?.fields.values() ?? []) {
        if (nodeSet.has(edge.targetClass)) {
          edges.push({
            from: nodeName,
            fieldName: edge.fieldName,
            to: edge.targetClass,
            shared: edge.shared,
            subtype: edge.subtype,
          });
        }
      }
    }

    return edges;
  }

  /**
   * Resolve type alias to its underlying type
   * Returns the original type if not a type alias
   */
  private resolveTypeAlias(type: IRType): IRType {
    // Handle typeAlias kind (when used as a type reference)
    if (type.kind === 'typeAlias') {
      return this.resolveTypeAlias(type.aliasedType);
    }

    // Handle named type aliases (class/interface that might be aliases)
    if ((type.kind === 'class' || type.kind === 'interface') && this.typeAliases.has(type.name)) {
      return this.resolveTypeAlias(this.typeAliases.get(type.name)!);
    }

    return type;
  }
}

/**
 * Analyze ownership for a program
 */
export function analyzeOwnership(
  modules: IRModule[],
  memoryMode: 'gc' | 'ownership' = 'gc'
): OwnershipAnalysisResult {
  const analyzer = new OwnershipAnalyzer(memoryMode);
  return analyzer.analyze(modules);
}
