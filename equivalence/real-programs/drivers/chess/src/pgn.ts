import type { Node } from './node';
export function parse(pgn: string): { headers: Record<string, string>; root: Node; result?: string } { throw new Error('no parser: ' + pgn.length); }
