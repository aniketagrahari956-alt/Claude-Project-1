/**
 * Upload restrictions: extension allow-list, size limit, and content sniffing
 * (magic bytes / text structure) so that a renamed executable or HTML file is
 * rejected even if its extension is allowed.
 */
import multer from 'multer';
import { config } from '../config';
import { badRequest } from './errors';

export type UploadKind = 'MODEL' | 'TEXTURE' | 'GIS';

export const ALLOWED: Record<string, { kind: UploadKind; mime: string }> = {
  glb: { kind: 'MODEL', mime: 'model/gltf-binary' },
  gltf: { kind: 'MODEL', mime: 'model/gltf+json' },
  png: { kind: 'TEXTURE', mime: 'image/png' },
  jpg: { kind: 'TEXTURE', mime: 'image/jpeg' },
  jpeg: { kind: 'TEXTURE', mime: 'image/jpeg' },
  webp: { kind: 'TEXTURE', mime: 'image/webp' },
  geojson: { kind: 'GIS', mime: 'application/geo+json' },
  json: { kind: 'GIS', mime: 'application/geo+json' },
  csv: { kind: 'GIS', mime: 'text/csv' },
  asc: { kind: 'GIS', mime: 'text/plain' },
};

export const uploader = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 20, fieldSize: 64 * 1024 },
});

export function extOf(filename: string): string {
  const m = /\.([a-zA-Z0-9]{1,8})$/.exec(filename);
  return m ? m[1]!.toLowerCase() : '';
}

/** Returns sanitized metadata or throws 400/415. */
export function inspectUpload(file: Express.Multer.File | undefined, allowedKinds: UploadKind[]) {
  if (!file) throw badRequest('No file uploaded (field name "file")');
  if (file.size === 0) throw badRequest('Empty file');
  const ext = extOf(file.originalname);
  const rule = ALLOWED[ext];
  if (!rule || !allowedKinds.includes(rule.kind)) {
    throw badRequest(`Unsupported file type ".${ext}". Allowed: ${Object.entries(ALLOWED).filter(([, r]) => allowedKinds.includes(r.kind)).map(([e]) => '.' + e).join(', ')}`);
  }
  const b = file.buffer;
  const ok = (() => {
    switch (ext) {
      case 'glb':
        return b.subarray(0, 4).toString('latin1') === 'glTF';
      case 'png':
        return b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      case 'jpg':
      case 'jpeg':
        return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
      case 'webp':
        return b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';
      case 'gltf':
      case 'geojson':
      case 'json': {
        const head = b.subarray(0, 64).toString('utf8').trimStart();
        return head.startsWith('{') && isUtf8Text(b);
      }
      case 'csv':
      case 'asc':
        return isUtf8Text(b);
      default:
        return false;
    }
  })();
  if (!ok) throw badRequest(`File content does not match its .${ext} extension`);
  // strip any path components and control chars from the display name
  const filename = file.originalname.replace(/[/\\]/g, '_').replace(/[\x00-\x1f\x7f]/g, '').slice(0, 200);
  return { ext, kind: rule.kind, mime: rule.mime, filename };
}

function isUtf8Text(b: Buffer): boolean {
  const sample = b.subarray(0, 8192);
  if (sample.includes(0)) return false;
  try {
    // stream: true tolerates a multi-byte sequence cut at the sample boundary
    new TextDecoder('utf-8', { fatal: true }).decode(sample, { stream: true });
    return true;
  } catch {
    return false;
  }
}
