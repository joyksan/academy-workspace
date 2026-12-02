import { randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

export const portalAccountEnv = fileURLToPath(new URL('../.env', import.meta.url));

function contents(file) {
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (e) {
    if (e.code === 'ENOENT') return '';
    throw e;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o077) !== 0)
      throw Error('가명 계정 파일은 소유자만 읽을 수 있어야 합니다.');
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}

export const readPortalAccountEnv = (file = portalAccountEnv) => parseEnv(contents(file));

export function mergePortalAccountEnv(values, file = portalAccountEnv) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const lock = file + '.lock';
  const fd = openSync(lock, 'wx', 0o600);
  try {
    const old = contents(file), existing = parseEnv(old);
    const additions = [];
    for (const [key, value] of Object.entries(values)) {
      if (!/^[A-Z][A-Z0-9_]*$/.test(key) || typeof value !== 'string' || !/^[\w.@-]+$/.test(value))
        throw Error('가명 계정 항목의 형식이 잘못됐습니다.');
      if (Object.hasOwn(existing, key)) {
        if (existing[key] !== value) throw Error('기존 계정 파일의 ' + key + ' 값을 덮어쓰지 않습니다.');
      } else additions.push(key + '=' + value);
    }
    if (!additions.length) return existing;
    const temp = file + '.account-tmp-' + randomBytes(12).toString('hex');
    const out = openSync(temp, 'wx', 0o600);
    try {
      writeFileSync(out, (old && !old.endsWith('\n') ? old + '\n' : old) + additions.join('\n') + '\n');
      fsyncSync(out);
      renameSync(temp, file);
    } finally {
      closeSync(out);
      try { unlinkSync(temp); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
    return { ...existing, ...values };
  } finally {
    closeSync(fd);
    unlinkSync(lock);
  }
}
