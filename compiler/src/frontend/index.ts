/**
 * Frontend: TypeScript → IR
 * 
 * - Parsing
 * - Validation (Phase 1)
 * - Null safety (Phase 2)
 * - Lowering to IR
 */

export * from './parser.js';
export * from './validator.js';
export * from './null-checker.js';
export * from './lowering.js';
