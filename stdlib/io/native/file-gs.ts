/**
 * File as a native program has it, on the runtime's FileSystem. The async forms
 * do the work when they are called and give a promise of what came of it.
 * The methods that read and write bytes are not here: there is no Uint8Array yet.
 */

function encodingNamed(encoding?: string): string {
  if (encoding === undefined || encoding === '') {
    return 'utf-8';
  }
  return encoding;
}

export class File {
  static trySyncReadText(path: string, encoding?: string): string | null {
    try {
      if (FileSystem.isDirectory(path)) {
        return null;
      }
      const content: string = FileSystem.readText(path, encodingNamed(encoding));
      return content;
    } catch {
      return null;
    }
  }

  static syncReadText(path: string, encoding?: string): string {
    const result = File.trySyncReadText(path, encoding);
    if (result === null) {
      throw new Error(`Failed to read file: ${path}`);
    }
    return result;
  }

  static async tryReadText(path: string, encoding?: string): Promise<string | null> {
    return File.trySyncReadText(path, encoding);
  }

  static async readText(path: string, encoding?: string): Promise<string> {
    return File.syncReadText(path, encoding);
  }

  static trySyncWriteText(path: string, content: string, encoding?: string): boolean {
    try {
      FileSystem.writeText(path, content, encodingNamed(encoding));
      return true;
    } catch {
      return false;
    }
  }

  static syncWriteText(path: string, content: string, encoding?: string): void {
    if (!File.trySyncWriteText(path, content, encoding)) {
      throw new Error(`Failed to write file: ${path}`);
    }
  }

  static async tryWriteText(path: string, content: string, encoding?: string): Promise<boolean> {
    return File.trySyncWriteText(path, content, encoding);
  }

  static async writeText(path: string, content: string, encoding?: string): Promise<void> {
    File.syncWriteText(path, content, encoding);
  }

  static trySyncAppendText(path: string, content: string, encoding?: string): boolean {
    try {
      FileSystem.appendText(path, content, encodingNamed(encoding));
      return true;
    } catch {
      return false;
    }
  }

  static syncAppendText(path: string, content: string, encoding?: string): void {
    if (!File.trySyncAppendText(path, content, encoding)) {
      throw new Error(`Failed to append to file: ${path}`);
    }
  }

  static async tryAppendText(path: string, content: string, encoding?: string): Promise<boolean> {
    return File.trySyncAppendText(path, content, encoding);
  }

  static async appendText(path: string, content: string, encoding?: string): Promise<void> {
    File.syncAppendText(path, content, encoding);
  }

  static trySyncRemove(path: string): boolean {
    try {
      // (removing what is not there, or a directory, is a failure, as unlink has it)
      if (!FileSystem.exists(path) || FileSystem.isDirectory(path)) {
        return false;
      }
      FileSystem.remove(path);
      return true;
    } catch {
      return false;
    }
  }

  static syncRemove(path: string): void {
    if (!File.trySyncRemove(path)) {
      throw new Error(`Failed to remove file: ${path}`);
    }
  }

  static async tryRemove(path: string): Promise<boolean> {
    return File.trySyncRemove(path);
  }

  static async remove(path: string): Promise<void> {
    File.syncRemove(path);
  }

  static exists(path: string): boolean {
    return FileSystem.isFile(path);
  }

  static trySyncSize(path: string): number | null {
    try {
      const bytes: number = FileSystem.stat(path).size;
      return bytes;
    } catch {
      return null;
    }
  }

  static syncSize(path: string): number {
    const result = File.trySyncSize(path);
    if (result === null) {
      throw new Error(`Failed to get file size: ${path}`);
    }
    return result;
  }

  static async trySize(path: string): Promise<number | null> {
    return File.trySyncSize(path);
  }

  static async size(path: string): Promise<number> {
    return File.syncSize(path);
  }
}
