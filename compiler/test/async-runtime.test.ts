/**
 * Async Runtime Tests - Phase 7b.1 Step 4
 * Tests Promise runtime library (gs::Promise<T> on an event loop)
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { ZigCompiler } from '../src/backend/cpp/zig-compiler.js';
import { CppCodegen } from '../src/backend/cpp/codegen.js';
import { types, exprs, stmts } from '../src/ir/builder.js';
import type {
  IRProgram,
  IRModule,
  IRFunctionDecl,
  IRBlock,
  IRStatement,
} from '../src/ir/types.js';
import * as fs from 'fs/promises';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

function createProgram(module: IRModule): IRProgram {
  return { modules: [module] };
}

function createBlock(id: number, instructions: any[], terminator: any): IRBlock {
  return { id, instructions, terminator };
}

describe('Async Runtime', () => {
  describe('gs::Promise<T> generation', () => {
    it('should generate gs::Promise for async functions', () => {
      // async function test(): Promise<number> {
      //   return 42;
      // }
      
      const returnType = types.promise(types.number());
      
      const func: IRFunctionDecl = {
        kind: 'function',
        name: 'test',
        params: [],
        returnType,
        async: true,
        body: createBlock(0, [], {
          kind: 'return',
          value: exprs.literal(42, types.number()),
        }),
      };
      
      const module: IRModule = {
        path: 'test-gs.ts',
        declarations: [func],
        imports: [],
        exports: [],
      };
      
      const codegen = new CppCodegen('ownership');
      const files = codegen.generate(createProgram(module));
      const code = Array.from(files.values()).join('\n');
      
      // Should generate gs::Promise<double> for Promise<number>
      expect(code).toContain('gs::Promise<double>');
      expect(code).toContain('co_return');
    });
  });

  describe('Runtime library verification', () => {
    it('should have what Promise.resolve, reject and new Promise become', async () => {
      const runtime = await fs.readFile('runtime/cpp/shared/promise.hpp', 'utf-8');
      expect(runtime).toContain('Promise<T> resolved(V&& value)');
      expect(runtime).toContain('Promise<T> rejected(const X& reason)');
      expect(runtime).toContain('Promise<T> makePromise(F executor)');
    });

    it('should have coroutines that settle on an event loop', async () => {
      const runtime = await fs.readFile('runtime/cpp/shared/promise.hpp', 'utf-8');
      expect(runtime).toContain('#include "event_loop.hpp"');
      expect(runtime).toContain('using promise_type');
      expect(runtime).toContain('Awaiter operator co_await() const');
      expect(runtime).not.toContain('#include <cppcoro');
    });
  });
});
