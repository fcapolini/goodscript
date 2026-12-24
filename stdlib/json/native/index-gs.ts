/**
 * @goodscript/json as a native program has it. There is no `globalThis.JSON`
 * to hand the work to, so it parses and writes JSON itself.
 */

export { JSON } from './json-gs.js';
export { JsonTools } from '../src/tools-gs.js';
export type { JsonValue } from '../src/value-gs.js';
