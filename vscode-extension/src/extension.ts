/**
 * Shows in the editor what `gsc` says about a GoodScript (`-gs.ts`) file. The extension
 * checks nothing itself: the rules are the compiler's.
 */

import { ChildProcess, spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Diagnostic, parseDiagnostics } from './diagnostics';

const TIMEOUT = 60000;

let collection: vscode.DiagnosticCollection;
/** For each file checked: the running gsc, and the files its diagnostics were shown on */
const running = new Map<string, ChildProcess>();
const shown = new Map<string, vscode.Uri[]>();
const results = new Map<string, Map<string, vscode.Diagnostic[]>>();
let reportedMissing = false;

export function activate(context: vscode.ExtensionContext): void {
  collection = vscode.languages.createDiagnosticCollection('goodscript');
  context.subscriptions.push(
    collection,
    vscode.workspace.onDidOpenTextDocument(check),
    vscode.workspace.onDidSaveTextDocument(document => {
      if (settings(document).get('validateOnSave', true)) check(document);
    }),
    vscode.workspace.onDidCloseTextDocument(document => forget(document.uri.fsPath)),
    vscode.commands.registerCommand('goodscript.validate', () => {
      const document = vscode.window.activeTextEditor?.document;
      if (document) check(document);
    }),
  );
  vscode.workspace.textDocuments.forEach(check);
}

export function deactivate(): void {
  running.forEach(process => process.kill());
}

function settings(document: vscode.TextDocument): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration('goodscript', document.uri);
}

function check(document: vscode.TextDocument): void {
  const file = document.uri.fsPath;
  if (document.uri.scheme !== 'file' || !file.endsWith('-gs.ts')) return;
  const config = settings(document);
  if (!config.get('enableValidation', true)) return;

  running.get(file)?.kill();
  const compiler = config.get('compilerPath', 'gsc');
  const args = [...config.get<string[]>('compilerArguments', []), '--noEmit', file];
  // In the file's folder, so that gsc finds the project's tsconfig.json
  const cwd = path.dirname(file);
  // (npm installs gsc on Windows as a .cmd file, which only a shell runs)
  const windows = process.platform === 'win32';
  const quoted = (text: string) => windows ? `"${text}"` : text;
  const gsc = spawn(quoted(compiler), args.map(quoted), { cwd, shell: windows, timeout: TIMEOUT });
  running.set(file, gsc);

  let output = '';
  gsc.stdout?.on('data', data => { output += data; });
  gsc.stderr?.on('data', data => { output += data; });
  let failed = false;
  gsc.on('error', error => {
    failed = true;
    if (reportedMissing) return;
    reportedMissing = true;
    vscode.window.showErrorMessage(
      `GoodScript: cannot run '${compiler}' (${error.message}). ` +
      'Install it with "npm install -g goodscript", or set goodscript.compilerPath.');
  });
  gsc.on('close', (code, signal) => {
    // A later check of the same file has taken over, or this one could not run
    if (running.get(file) !== gsc) return;
    running.delete(file);
    if (failed) return;
    const diagnostics = parseDiagnostics(output);
    // A failure that lists nothing (a tsconfig.json that does not parse, say) is still shown
    if (code !== 0 && diagnostics.length === 0) {
      diagnostics.push({ severity: 'error', message: output.replace(/^❌ /, '').trim() || `gsc ended with ${signal ?? code}` });
    }
    show(file, cwd, diagnostics);
  });
}

/** Puts each diagnostic on its own file: gsc also checks what the file imports */
function show(checked: string, cwd: string, diagnostics: Diagnostic[]): void {
  const byFile = new Map<string, vscode.Diagnostic[]>();
  for (const found of diagnostics) {
    const file = found.file ? asOpened(path.resolve(cwd, found.file), checked) : checked;
    const list = byFile.get(file) ?? [];
    list.push(convert(found, file));
    byFile.set(file, list);
  }
  const before = shown.get(checked) ?? [];
  results.set(checked, byFile);
  shown.set(checked, [...byFile.keys()].map(file => vscode.Uri.file(file)));
  refresh([...before, ...shown.get(checked)!]);
}

/** gsc may name a file by where a link leads: the editor knows it by the path it opened */
function asOpened(file: string, checked: string): string {
  const real = (name: string) => {
    try { return fs.realpathSync(name); } catch { return name; }
  };
  const target = real(file);
  const open = [checked, ...vscode.workspace.textDocuments.map(d => d.uri.fsPath)];
  return open.find(name => real(name) === target) ?? file;
}

function convert(found: Diagnostic, file: string): vscode.Diagnostic {
  const line = (found.line ?? 1) - 1;
  const column = (found.column ?? 1) - 1;
  // The word at the position, where the file is open; otherwise one character
  const document = vscode.workspace.textDocuments.find(d => d.uri.fsPath === file);
  const start = new vscode.Position(line, column);
  const range = (found.line && document?.getWordRangeAtPosition(start)) ||
    new vscode.Range(start, start.translate(0, 1));
  const diagnostic = new vscode.Diagnostic(range, found.message,
    found.severity === 'error' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning);
  diagnostic.code = found.code;
  diagnostic.source = 'gsc';
  return diagnostic;
}

/** A file may have diagnostics from several checks, of itself and of what imports it */
function refresh(files: vscode.Uri[]): void {
  for (const uri of files) {
    const all = new Map<string, vscode.Diagnostic>();
    for (const byFile of results.values()) {
      for (const d of byFile.get(uri.fsPath) ?? []) {
        all.set(`${d.range.start.line}:${d.range.start.character}:${d.code}:${d.message}`, d);
      }
    }
    collection.set(uri, [...all.values()]);
  }
}

function forget(file: string): void {
  running.get(file)?.kill();
  running.delete(file);
  const files = shown.get(file) ?? [];
  shown.delete(file);
  results.delete(file);
  refresh(files);
}
