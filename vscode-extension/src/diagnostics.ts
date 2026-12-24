/**
 * Reads what `gsc --noEmit` prints. Kept free of the VS Code API, so that the compiler's
 * own tests can check it against the compiler's output.
 */

export interface Diagnostic {
  /** As gsc wrote it: absolute, or relative to the folder it ran in. Absent for the program as a whole */
  file?: string;
  /** Both count from 1 */
  line?: number;
  column?: number;
  code?: string;
  severity: 'error' | 'warning';
  message: string;
}

/** A location, then the code: the type check and the language restrictions */
const LOCATED = /^(.+?):(\d+):(\d+) - (GS\d+|TS\d+): (.*)$/;
/** The code, then a location if there is one: ownership */
const CODED = /^(GS\d+): (?:(.+?):(\d+):(\d+): )?(.*)$/;
/** What the native build cannot compile */
const FATAL = /^Fatal error: (?:(.+?):(\d+):(\d+): )?(.*)$/;

export function parseDiagnostics(output: string): Diagnostic[] {
  const found: Diagnostic[] = [];
  let severity: Diagnostic['severity'] | undefined;
  let last: Diagnostic | undefined;
  const add = (file: string | undefined, line: string | undefined, column: string | undefined,
    code: string | undefined, message: string) => {
    last = {
      ...(file ? { file, line: Number(line), column: Number(column) } : {}),
      ...(code ? { code } : {}),
      severity: severity!,
      message,
    };
    found.push(last);
  };
  for (const text of output.split(/\r?\n/)) {
    // gsc lists under a heading, each entry indented by two spaces
    if (/Warnings:$/.test(text)) { severity = 'warning'; last = undefined; continue; }
    if (/Errors:$/.test(text)) { severity = 'error'; last = undefined; continue; }
    if (!severity || text.trim() === '') continue;
    const entry = text.replace(/^ {2}/, '');
    let match: RegExpMatchArray | null;
    if ((match = entry.match(LOCATED))) {
      add(match[1], match[2], match[3], match[4], match[5]);
    } else if ((match = entry.match(CODED))) {
      add(match[2], match[3], match[4], match[1], match[5]);
    } else if ((match = entry.match(FATAL))) {
      add(match[1], match[2], match[3], undefined, match[4]);
    } else if (last) {
      // the rest of a message of several lines
      last.message += '\n' + entry;
    } else {
      add(undefined, undefined, undefined, undefined, entry);
    }
  }
  return found;
}
