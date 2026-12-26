/**
 * Which plain objects are held by reference
 *
 * In JavaScript every object is: a change to one is seen through all the names it has. A copy of an
 * object that never changes cannot be told from it though, unless the two are compared. So an object
 * is a value, which costs nothing to make, as long as nowhere in the program
 *
 * - a field is written of an object with those fields
 * - such objects are compared by which one they are (`a === b`, `indexOf`, the keys of a Set or a Map)
 */

import { BinaryOp, UnaryOp, type IRProgram, type IRType } from './types.js';

/** The names of the fields of an object, which `{ x: T }` has in common with the `{ x: string }` it comes to be */
export const shapeKey = (fields: ReadonlyArray<{ name: string }>): string => fields.map(f => f.name).sort().join(';');

const COMPARED = new Set<BinaryOp>([BinaryOp.Eq, BinaryOp.Ne]);
const STEPS = new Set<UnaryOp>([UnaryOp.PreIncrement, UnaryOp.PreDecrement, UnaryOp.PostIncrement, UnaryOp.PostDecrement]);
const SEARCHES = new Set(['indexOf', 'lastIndexOf', 'includes']);

export class ChangedObjects {
  private shapes = new Set<string>();
  /** Fields that are written of something that may be any object with them (an `x: T extends { n: number }`) */
  private names = new Set<string>();

  constructor(program: IRProgram) {
    const seen = new Set<object>();
    const visit = (node: unknown): void => {
      if (!node || typeof node !== 'object' || seen.has(node)) return;
      seen.add(node);
      this.look(node as Record<string, any>);
      for (const child of Object.values(node)) visit(child);
    };
    visit(program.modules);
  }

  has(fields: ReadonlyArray<{ name: string }>): boolean {
    return this.shapes.has(shapeKey(fields)) || this.names.size > 0 && fields.some(f => this.names.has(f.name));
  }

  private look(node: Record<string, any>): void {
    switch (node.kind) {
      case 'binary': {
        const op = node.operator ?? node.op;
        if (op === BinaryOp.Assign) this.write(node.left);
        // (`p === null` asks nothing of which object it is)
        else if (COMPARED.has(op) && structsOf(node.left?.type).length > 0 && structsOf(node.right?.type).length > 0) {
          this.add(node.left.type);
          this.add(node.right.type);
        }
        break;
      }
      case 'unary':
        if (STEPS.has(node.operator ?? node.op)) this.write(node.operand);
        break;
      case 'assignment':
        if (node.left) this.write(node.left);
        break;
      case 'call':
      case 'callExpr':
        if (node.callee && SEARCHES.has(node.callee.member) && node.callee.object?.type?.kind === 'array') this.add(node.callee.object.type.element);
        break;
      case 'methodCall':
        if (SEARCHES.has(node.method) && node.object?.type?.kind === 'array') this.add(node.object.type.element);
        break;
      case 'set':
        this.add(node.element);
        break;
      case 'map':
        this.add(node.key);
        break;
    }
  }

  private write(target: Record<string, any> | undefined): void {
    if (target?.kind !== 'memberAccess' && target?.kind !== 'member') return;
    const { type } = target.object;
    this.add(type);
    if (holdsTypeParam(type)) this.names.add(target.member);
  }

  private add(type: IRType | undefined): void {
    for (const { fields } of structsOf(type)) this.shapes.add(shapeKey(fields));
  }
}

function structsOf(type: IRType | undefined): Array<Extract<IRType, { kind: 'struct' }>> {
  if (type?.kind === 'struct') return type.runtime || type.settled || type.step ? [] : [type];
  if (type?.kind === 'union') return type.types.flatMap(structsOf);
  return type?.kind === 'nullable' ? structsOf(type.inner) : [];
}

function holdsTypeParam(type: IRType | undefined): boolean {
  return type?.kind === 'typeParam' || type?.kind === 'union' && type.types.some(holdsTypeParam);
}
