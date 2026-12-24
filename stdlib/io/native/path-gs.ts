/**
 * Path as a native program has it: what `node:path` does with POSIX paths.
 * A path with backslashes, as Windows writes them, is not taken apart at them.
 */

/** The parts of a path, with `.` and `..` worked out */
function resolved(path: string, aboveRoot: boolean): string {
  const parts: Array<string> = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') {
      continue;
    }
    if (part !== '..') {
      parts.push(part);
    } else if (parts.length > 0 && parts[parts.length - 1] !== '..') {
      parts.pop();
    } else if (aboveRoot) {
      parts.push(part);
    }
  }
  return parts.join('/');
}

export class Path {
  static normalize(filePath: string): string {
    if (filePath === '') {
      return '.';
    }
    const absolute = filePath.startsWith('/');
    const trailing = filePath.endsWith('/');
    let path = resolved(filePath, !absolute);
    if (path === '') {
      if (absolute) {
        return '/';
      }
      return trailing ? './' : '.';
    }
    if (trailing) {
      path += '/';
    }
    return absolute ? '/' + path : path;
  }

  static join(...parts: Array<string>): string {
    const joined = parts.filter(part => part !== '').join('/');
    return joined === '' ? '.' : Path.normalize(joined);
  }

  static isAbsolute(filePath: string): boolean {
    return filePath.startsWith('/');
  }

  static resolve(...paths: Array<string>): string {
    let path = '';
    let absolute = false;
    for (let i = paths.length - 1; i >= -1 && !absolute; i--) {
      let part = '';
      if (i >= 0) {
        part = paths[i];
      } else {
        part = FileSystem.cwd();
      }
      if (part !== '') {
        path = part + '/' + path;
        absolute = part.startsWith('/');
      }
    }
    const result = resolved(path, !absolute);
    if (absolute) {
      return '/' + result;
    }
    return result === '' ? '.' : result;
  }

  static relative(from: string, to: string): string {
    const start = Path.resolve(from).split('/').filter(part => part !== '');
    const end = Path.resolve(to).split('/').filter(part => part !== '');
    let common = 0;
    while (common < start.length && common < end.length && start[common] === end[common]) {
      common++;
    }
    const parts: Array<string> = [];
    for (let i = common; i < start.length; i++) {
      parts.push('..');
    }
    return parts.concat(end.slice(common)).join('/');
  }

  static dirname(filePath: string): string {
    if (filePath === '') {
      return '.';
    }
    const rooted = filePath.startsWith('/');
    let end = -1;
    let trailing = true;
    for (let i = filePath.length - 1; i >= 1; i--) {
      if (filePath.charAt(i) === '/') {
        if (!trailing) {
          end = i;
          break;
        }
      } else {
        trailing = false;
      }
    }
    if (end === -1) {
      return rooted ? '/' : '.';
    }
    if (rooted && end === 1) {
      return '//';
    }
    return filePath.slice(0, end);
  }

  static basename(filePath: string): string {
    let start = 0;
    let end = -1;
    for (let i = filePath.length - 1; i >= 0; i--) {
      if (filePath.charAt(i) === '/') {
        if (end !== -1) {
          start = i + 1;
          break;
        }
      } else if (end === -1) {
        end = i + 1;
      }
    }
    return end === -1 ? '' : filePath.slice(start, end);
  }

  static extension(filePath: string): string {
    const base = Path.basename(filePath);
    const dot = base.lastIndexOf('.');
    // (a name that starts with its only dot has no extension, and nor does `..`)
    if (dot <= 0 || base === '..') {
      return '';
    }
    return base.slice(dot);
  }

  static stem(filePath: string): string {
    const base = Path.basename(filePath);
    return base.slice(0, base.length - Path.extension(filePath).length);
  }

  static withExtension(filePath: string, newExt: string): string {
    const extension = newExt.startsWith('.') ? newExt : `.${newExt}`;
    return Path.join(Path.dirname(filePath), Path.stem(filePath) + extension);
  }

  static segments(filePath: string): Array<string> {
    return Path.normalize(filePath).split('/').filter(part => part !== '');
  }

  static get separator(): string {
    return '/';
  }

  static get delimiter(): string {
    return ':';
  }
}
