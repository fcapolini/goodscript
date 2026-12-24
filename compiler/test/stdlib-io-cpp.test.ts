/**
 * @goodscript/io compiled natively, on the runtime's FileSystem and with paths
 * worked out in GoodScript. The expected lines are what Node prints.
 */

import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterAll, describe, expect, it } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

const PATHS = `
import { Path } from '@goodscript/io';
const paths = ['', '.', '..', '/', '//', 'a', 'a/b', 'a/b/', '/a/b.txt', 'a//b/./c/../d', '../../x', '/..', './', 'a/..', '.hidden', '..x', 'x.', 'a.tar.gz', '...', '/a/.b/', 'dir.x/file', '//a'];
for (const p of paths) {
  console.log(JSON.stringify([Path.normalize(p), Path.dirname(p), Path.basename(p), Path.extension(p), Path.stem(p), Path.withExtension(p, 'md'), Path.segments(p), Path.isAbsolute(p), Path.join(p, 'z'), Path.join('r', p)]));
}
console.log(Path.join(), Path.join('', ''), Path.join('a', 'b', '../c'), Path.resolve('/x', 'y', '..', 'z'), Path.resolve('/x', '/q'), Path.relative('/a/b/c', '/a/d'), Path.relative('/a', '/a'), Path.relative('a', 'b'), Path.separator, Path.delimiter);
console.log(Path.resolve('k') === Path.join(Path.resolve(), 'k'));
`;

const FILES = `
import { File, Directory, Path } from '@goodscript/io';
const root = 'work';
Directory.trySyncRemove(root, true);
console.log(Directory.exists(root), Directory.trySyncList(root) === null, Directory.trySyncRemove(root), File.exists(root));
Directory.syncCreate(Path.join(root, 'sub/deep'));
Directory.syncCreate(root);
const f = Path.join(root, 'b.txt');
console.log(File.trySyncReadText(f) === null, File.trySyncRemove(f), File.trySyncSize(f) === null);
File.syncWriteText(f, 'héllo\\n');
File.syncAppendText(f, 'world 😀\\n');
File.syncWriteText(Path.join(root, 'a.txt'), '');
console.log(File.syncReadText(f).length, File.syncReadText(f), File.syncSize(f), File.exists(f), Directory.exists(f));
console.log(Directory.syncList(root), Directory.syncListPaths(root), Directory.syncListFiles(root), Directory.syncListDirectories(root));
console.log(File.trySyncReadText(root) === null, File.trySyncWriteText(root, 'x'), File.trySyncRemove(root), Directory.trySyncCreate(f), Directory.trySyncList(f) === null);
console.log(File.trySyncWriteText('no/such/dir', 'x'), Directory.trySyncRemove(root), File.trySyncReadText(f, 'nonsense') === null, File.syncReadText(f, 'latin1').length);
try { File.syncReadText('nope'); } catch (e) { console.log((e as Error).message); }
try { Directory.syncList('nope'); } catch (e) { console.log((e as Error).message); }
async function main(): Promise<void> {
  const g = Path.join(root, 'c.txt');
  await File.writeText(g, 'one');
  await File.appendText(g, ' two');
  console.log(await File.readText(g), await File.size(g), await File.tryReadText('nope') === null);
  await File.remove(g);
  console.log(await File.tryRemove(g), await File.tryWriteText('no/x', 'y'));
  try { await File.readText(g); } catch (e) { console.log((e as Error).message); }
  await Directory.create(Path.join(root, 'n'));
  console.log(await Directory.list(root), await Directory.listFiles(root), await Directory.listDirectories(root), await Directory.listPaths(root), await Directory.tryList('nope') === null);
  await Directory.remove(root, true);
  console.log(Directory.exists(root), await Directory.tryRemove(root));
}
main();
`;

describe.each(['gc', 'ownership'] as const)('standard library: io (%s)', mode => {
  const harness = new CppHarness();
  const directory = mkdtempSync(path.join(tmpdir(), 'gs-io-'));
  afterAll(() => {
    harness.dispose();
    rmSync(directory, { recursive: true, force: true });
  });

  // in a directory of its own, as the program writes where it is run
  const run = (source: string): string[] => execFileSync(harness.build({ 'main.ts': source }, mode), { cwd: directory })
    .toString().trim().split('\n');

  it('works out paths as node:path does', () => {
    expect(run(PATHS)).toEqual([
      "[\".\",\".\",\"\",\"\",\"\",\".md\",[\".\"],false,\"z\",\"r\"]",
      "[\".\",\".\",\".\",\"\",\".\",\"..md\",[\".\"],false,\"z\",\"r\"]",
      "[\"..\",\".\",\"..\",\"\",\"..\",\"...md\",[\"..\"],false,\"../z\",\".\"]",
      "[\"/\",\"/\",\"\",\"\",\"\",\"/.md\",[],true,\"/z\",\"r/\"]",
      "[\"/\",\"/\",\"\",\"\",\"\",\"/.md\",[],true,\"/z\",\"r/\"]",
      "[\"a\",\".\",\"a\",\"\",\"a\",\"a.md\",[\"a\"],false,\"a/z\",\"r/a\"]",
      "[\"a/b\",\"a\",\"b\",\"\",\"b\",\"a/b.md\",[\"a\",\"b\"],false,\"a/b/z\",\"r/a/b\"]",
      "[\"a/b/\",\"a\",\"b\",\"\",\"b\",\"a/b.md\",[\"a\",\"b\"],false,\"a/b/z\",\"r/a/b/\"]",
      "[\"/a/b.txt\",\"/a\",\"b.txt\",\".txt\",\"b\",\"/a/b.md\",[\"a\",\"b.txt\"],true,\"/a/b.txt/z\",\"r/a/b.txt\"]",
      "[\"a/b/d\",\"a//b/./c/..\",\"d\",\"\",\"d\",\"a/b/d.md\",[\"a\",\"b\",\"d\"],false,\"a/b/d/z\",\"r/a/b/d\"]",
      "[\"../../x\",\"../..\",\"x\",\"\",\"x\",\"../../x.md\",[\"..\",\"..\",\"x\"],false,\"../../x/z\",\"../x\"]",
      "[\"/\",\"/\",\"..\",\"\",\"..\",\"/...md\",[],true,\"/z\",\".\"]",
      "[\"./\",\".\",\".\",\"\",\".\",\"..md\",[\".\"],false,\"z\",\"r/\"]",
      "[\".\",\"a\",\"..\",\"\",\"..\",\"a/...md\",[\".\"],false,\"z\",\"r\"]",
      "[\".hidden\",\".\",\".hidden\",\"\",\".hidden\",\".hidden.md\",[\".hidden\"],false,\".hidden/z\",\"r/.hidden\"]",
      "[\"..x\",\".\",\"..x\",\".x\",\".\",\"..md\",[\"..x\"],false,\"..x/z\",\"r/..x\"]",
      "[\"x.\",\".\",\"x.\",\".\",\"x\",\"x.md\",[\"x.\"],false,\"x./z\",\"r/x.\"]",
      "[\"a.tar.gz\",\".\",\"a.tar.gz\",\".gz\",\"a.tar\",\"a.tar.md\",[\"a.tar.gz\"],false,\"a.tar.gz/z\",\"r/a.tar.gz\"]",
      "[\"...\",\".\",\"...\",\".\",\"..\",\"...md\",[\"...\"],false,\".../z\",\"r/...\"]",
      "[\"/a/.b/\",\"/a\",\".b\",\"\",\".b\",\"/a/.b.md\",[\"a\",\".b\"],true,\"/a/.b/z\",\"r/a/.b/\"]",
      "[\"dir.x/file\",\"dir.x\",\"file\",\"\",\"file\",\"dir.x/file.md\",[\"dir.x\",\"file\"],false,\"dir.x/file/z\",\"r/dir.x/file\"]",
      "[\"/a\",\"//\",\"a\",\"\",\"a\",\"/a.md\",[\"a\"],true,\"/a/z\",\"r/a\"]",
      ". . a/c /x/z /q ../../d  ../b / :",
      "true",
    ]);
  }, 120000);

  it('reads and writes files and directories', () => {
    expect(run(FILES)).toEqual([
      "false true false false",
      "true false true",
      "15 héllo",
      "world 😀",
      " 18 true false",
      "[ 'a.txt', 'b.txt', 'sub' ] [ 'work/a.txt', 'work/b.txt', 'work/sub' ] [ 'work/a.txt', 'work/b.txt' ] [ 'work/sub' ]",
      "true false false false true",
      "false false true 18",
      "Failed to read file: nope",
      "Failed to list directory: nope",
      "one two 7 true",
      "false false",
      "Failed to read file: work/c.txt",
      "[ 'a.txt', 'b.txt', 'n', 'sub' ] [ 'work/a.txt', 'work/b.txt' ] [ 'work/n', 'work/sub' ] [ 'work/a.txt', 'work/b.txt', 'work/n', 'work/sub' ] true",
      "false false",
    ]);
  }, 120000);
});
