import { openSync, closeSync, fstatSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = realpathSync(fileURLToPath(new URL('../..', import.meta.url)));
const inside = (base, target) => { const value = relative(base, target); return value === '' || (!value.startsWith('..'+sep) && value !== '..' && !isAbsolute(value)); };
export function readAlipayLocalText(file, max, secret = false) {
  if (typeof file !== 'string' || !isAbsolute(file) || file.startsWith('\\\\') || file.startsWith('//')) throw Error('LOCAL_FILE_REQUIRED');
  const resolved = realpathSync(file);
  if (resolved.startsWith('\\\\') || resolved.startsWith('//')) throw Error('LOCAL_FILE_REQUIRED');
  if (secret) {
    // Reject credentials in this checkout or any other enclosing Git checkout (including linked worktrees).
    if (inside(root, resolved)) throw Error('KEY_OUTSIDE_REPOSITORY_REQUIRED');
    let directory = dirname(resolved);
    while (true) {
      let gitCheckout = false;
      try { realpathSync(`${directory}${sep}.git`); gitCheckout = true; }
      catch (error) { if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw Error('KEY_LOCATION_REJECTED', { cause: error }); }
      if (gitCheckout) throw Error('KEY_OUTSIDE_REPOSITORY_REQUIRED');
      const parent = dirname(directory); if (parent === directory) break; directory = parent;
    }
  }
  const fd = openSync(resolved, 'r');
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size < 1 || stat.size > max) throw Error('LOCAL_FILE_SIZE_INVALID');
    const buffer = Buffer.alloc(max + 1); let size = 0;
    while (size < buffer.length) { const count = readSync(fd, buffer, size, buffer.length - size, null); if (count === 0) break; size += count; }
    if (size > max) throw Error('LOCAL_FILE_SIZE_INVALID');
    const bytes = buffer.subarray(0, size), text = bytes.toString('utf8');
    if (!Buffer.from(text, 'utf8').equals(bytes)) throw Error('LOCAL_FILE_ENCODING_INVALID');
    return text.replace(/^\uFEFF/u, '');
  } finally { closeSync(fd); }
}
