/**
 * Asset storage abstraction. The local driver stores files under
 * STORAGE_DIR with server-generated keys (never user-supplied paths).
 * An S3-compatible driver can implement the same interface (roadmap).
 */
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createReadStream, type ReadStream } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from '../config';

export interface StorageDriver {
  put(projectId: string, data: Buffer, ext: string): Promise<string>;
  get(key: string): Promise<Buffer>;
  stream(key: string): ReadStream;
  size(key: string): Promise<number>;
  remove(key: string): Promise<void>;
}

const KEY_RE = /^[a-zA-Z0-9_-]{1,64}\/[a-f0-9-]{36}\.[a-z0-9]{1,8}$/;

class LocalStorage implements StorageDriver {
  constructor(private root: string) {}

  private resolve(key: string): string {
    if (!KEY_RE.test(key)) throw new Error('Invalid storage key');
    const full = path.resolve(this.root, key);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new Error('Path traversal');
    return full;
  }

  async put(projectId: string, data: Buffer, ext: string) {
    const safeExt = ext.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'bin';
    const key = `${projectId}/${randomUUID()}.${safeExt}`;
    const full = this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true, mode: 0o750 });
    await writeFile(full, data, { mode: 0o640, flag: 'wx' });
    return key;
  }
  get(key: string) {
    return readFile(this.resolve(key));
  }
  stream(key: string) {
    return createReadStream(this.resolve(key));
  }
  async size(key: string) {
    return (await stat(this.resolve(key))).size;
  }
  async remove(key: string) {
    await rm(this.resolve(key), { force: true });
  }
}

export const storage: StorageDriver = new LocalStorage(path.resolve(config.STORAGE_DIR));
