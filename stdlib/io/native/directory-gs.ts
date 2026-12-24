import { Path } from './path-gs.js';

/** Directory as a native program has it, on the runtime's FileSystem */
export class Directory {
  static exists(dirPath: string): boolean {
    return FileSystem.isDirectory(dirPath);
  }

  static trySyncCreate(dirPath: string): boolean {
    try {
      FileSystem.mkdirRecursive(dirPath);
      return FileSystem.isDirectory(dirPath);
    } catch {
      return false;
    }
  }

  static syncCreate(dirPath: string): void {
    if (!Directory.trySyncCreate(dirPath)) {
      throw new Error(`Failed to create directory: ${dirPath}`);
    }
  }

  static async tryCreate(dirPath: string): Promise<boolean> {
    return Directory.trySyncCreate(dirPath);
  }

  static async create(dirPath: string): Promise<void> {
    Directory.syncCreate(dirPath);
  }

  static trySyncRemove(dirPath: string, recursive: boolean = false): boolean {
    try {
      if (!FileSystem.isDirectory(dirPath)) {
        return false;
      }
      if (recursive) {
        FileSystem.removeRecursive(dirPath);
      } else {
        FileSystem.remove(dirPath);
      }
      return true;
    } catch {
      return false;
    }
  }

  static syncRemove(dirPath: string, recursive: boolean = false): void {
    if (!Directory.trySyncRemove(dirPath, recursive)) {
      throw new Error(`Failed to remove directory: ${dirPath}`);
    }
  }

  static async tryRemove(dirPath: string, recursive: boolean = false): Promise<boolean> {
    return Directory.trySyncRemove(dirPath, recursive);
  }

  static async remove(dirPath: string, recursive: boolean = false): Promise<void> {
    Directory.syncRemove(dirPath, recursive);
  }

  static trySyncList(dirPath: string): Array<string> | null {
    try {
      // (the runtime lists a directory that is not there as an empty one)
      if (!FileSystem.isDirectory(dirPath)) {
        return null;
      }
      const names: Array<string> = FileSystem.readDir(dirPath);
      names.sort();
      return names;
    } catch {
      return null;
    }
  }

  static syncList(dirPath: string): Array<string> {
    const result = Directory.trySyncList(dirPath);
    if (result === null) {
      throw new Error(`Failed to list directory: ${dirPath}`);
    }
    return result;
  }

  static async tryList(dirPath: string): Promise<Array<string> | null> {
    return Directory.trySyncList(dirPath);
  }

  static async list(dirPath: string): Promise<Array<string>> {
    return Directory.syncList(dirPath);
  }

  static trySyncListPaths(dirPath: string): Array<string> | null {
    const entries = Directory.trySyncList(dirPath);
    if (entries === null) {
      return null;
    }
    return entries.map(entry => Path.join(dirPath, entry));
  }

  static syncListPaths(dirPath: string): Array<string> {
    return Directory.syncList(dirPath).map(entry => Path.join(dirPath, entry));
  }

  static async tryListPaths(dirPath: string): Promise<Array<string> | null> {
    return Directory.trySyncListPaths(dirPath);
  }

  static async listPaths(dirPath: string): Promise<Array<string>> {
    return Directory.syncListPaths(dirPath);
  }

  static syncListFiles(dirPath: string): Array<string> {
    return Directory.syncListPaths(dirPath).filter(entry => FileSystem.isFile(entry));
  }

  static async listFiles(dirPath: string): Promise<Array<string>> {
    return Directory.syncListFiles(dirPath);
  }

  static syncListDirectories(dirPath: string): Array<string> {
    return Directory.syncListPaths(dirPath).filter(entry => FileSystem.isDirectory(entry));
  }

  static async listDirectories(dirPath: string): Promise<Array<string>> {
    return Directory.syncListDirectories(dirPath);
  }
}
