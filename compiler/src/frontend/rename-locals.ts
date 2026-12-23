/**
 * A class declared inside a function is moved to the module by the compiler, which
 * has one name for each class. Where two of them share a name, or one has the name of
 * something the module declares, every one but the first is given a name of its own
 * in the text, before the program is compiled.
 */

import ts from 'typescript';

/** The edits that give the classes in functions names that are free: file name -> [start, end, name] */
export function localClassRenames(program: ts.Program): Map<string, Array<[number, number, string]>> {
  const checker = program.getTypeChecker();
  const edits = new Map<string, Array<[number, number, string]>>();
  const files = program.getSourceFiles().filter(f => !f.isDeclarationFile);

  // What the modules declare at the top, and every name already in use
  const taken = new Set<string>();
  const locals: Array<{ node: ts.ClassDeclaration; file: ts.SourceFile }> = [];
  for (const file of files) {
    for (const statement of file.statements) {
      if ((ts.isClassDeclaration(statement) || ts.isFunctionDeclaration(statement) ||
           ts.isInterfaceDeclaration(statement) || ts.isEnumDeclaration(statement) ||
           ts.isTypeAliasDeclaration(statement)) && statement.name) taken.add(statement.name.text);
    }
    const visit = (node: ts.Node, inFunction: boolean): void => {
      if (ts.isClassDeclaration(node) && node.name && inFunction) locals.push({ node, file });
      ts.forEachChild(node, child => visit(child, inFunction || ts.isFunctionLike(node)));
    };
    visit(file, false);
  }
  const everyName = new Set<string>(taken);
  for (const { node } of locals) everyName.add(node.name!.text);

  const used = new Set<string>();
  for (const { node, file } of locals) {
    const name = node.name!.text;
    if (!taken.has(name) && !used.has(name)) { used.add(name); continue; }
    let n = 2;
    while (everyName.has(`${name}_${n}`)) n++;
    const fresh = `${name}_${n}`;
    everyName.add(fresh);
    used.add(fresh);

    const symbol = checker.getSymbolAtLocation(node.name!);
    if (!symbol) continue;
    for (const other of files) {
      const visit = (child: ts.Node): void => {
        if (ts.isIdentifier(child) && child.text === name && checker.getSymbolAtLocation(child) === symbol) {
          const list = edits.get(other.fileName) ?? [];
          list.push([child.getStart(other), child.getEnd(), fresh]);
          edits.set(other.fileName, list);
        }
        ts.forEachChild(child, visit);
      };
      visit(other);
    }
    void file;
  }
  return edits;
}

/** The text with the edits made, the last ones first so that the places stay right */
export function applyRenames(text: string, edits: Array<[number, number, string]>): string {
  let result = text;
  for (const [start, end, name] of [...edits].sort((a, b) => b[0] - a[0])) {
    result = result.slice(0, start) + name + result.slice(end);
  }
  return result;
}

/** The program, or another with the same files where the classes in functions have names that are free */
export function withLocalClassesRenamed(program: ts.Program): ts.Program {
  const renames = localClassRenames(program);
  if (renames.size === 0) return program;
  const options = program.getCompilerOptions();
  const host = ts.createCompilerHost(options);
  const original = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, languageVersion, ...rest) => {
    const file = program.getSourceFile(fileName);
    const edits = renames.get(fileName);
    if (file && edits) {
      return ts.createSourceFile(fileName, applyRenames(file.text, edits), languageVersion, true);
    }
    return original(fileName, languageVersion, ...rest);
  };
  return ts.createProgram(program.getRootFileNames(), options, host);
}
