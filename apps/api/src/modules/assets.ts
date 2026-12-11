import { Router } from 'express';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { sha256 } from '../lib/crypto';
import { conflict } from '../lib/errors';
import { storage } from '../lib/storage';
import { inspectUpload, uploader } from '../lib/upload';
import { param } from '../lib/util';
import { uploadLimiter } from '../middleware/security';
import { authorizeAsset, authorizeProject } from './access';

export const assetsRouter = Router();

assetsRouter.get('/projects/:projectId/assets', async (req, res) => {
  const projectId = param(req.params.projectId);
  await authorizeProject(req, projectId, 'project:read');
  const assets = await prisma.asset.findMany({
    where: { projectId },
    omit: { storageKey: true },
    include: { uploadedBy: { select: { name: true } }, _count: { select: { objects: true, layers: true } } },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ assets });
});

/** Upload a 3D model (.glb / .gltf) or texture (.png / .jpg / .webp). */
assetsRouter.post('/projects/:projectId/assets', uploadLimiter, uploader.single('file'), async (req, res) => {
  const projectId = param(req.params.projectId);
  const access = await authorizeProject(req, projectId, 'asset:upload');
  const meta = inspectUpload(req.file, ['MODEL', 'TEXTURE']);
  const hash = sha256(req.file!.buffer);
  const dup = await prisma.asset.findFirst({ where: { projectId, sha256: hash }, omit: { storageKey: true } });
  if (dup) {
    res.status(200).json({ asset: dup, deduplicated: true });
    return;
  }
  const key = await storage.put(projectId, req.file!.buffer, meta.ext);
  try {
    const asset = await prisma.asset.create({
      data: { projectId, uploadedById: req.user!.id, kind: meta.kind, filename: meta.filename, mimeType: meta.mime, sizeBytes: req.file!.size, storageKey: key, sha256: hash },
      omit: { storageKey: true },
    });
    await audit(req, { action: 'asset.upload', entityType: 'Asset', entityId: asset.id, projectId, orgId: access.orgId, metadata: { filename: meta.filename, size: req.file!.size } });
    res.status(201).json({ asset });
  } catch (e) {
    await storage.remove(key);
    throw e;
  }
});

/**
 * Authorized download. Served as an attachment-safe binary with nosniff and
 * a sandboxing CSP so user uploads can never execute in the app origin.
 */
assetsRouter.get('/assets/:id/file', async (req, res) => {
  const { asset } = await authorizeAsset(req, param(req.params.id), 'project:read');
  res.setHeader('Content-Type', asset.mimeType);
  res.setHeader('Content-Length', String(asset.sizeBytes));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
  res.setHeader('ETag', `"${asset.sha256}"`);
  if (req.headers['if-none-match'] === `"${asset.sha256}"`) {
    res.status(304).end();
    return;
  }
  const disposition = asset.kind === 'TEXTURE' || asset.kind === 'MODEL' ? 'inline' : 'attachment';
  res.setHeader('Content-Disposition', `${disposition}; filename="${encodeURIComponent(asset.filename)}"`);
  storage.stream(asset.storageKey).on('error', () => res.destroy()).pipe(res);
});

assetsRouter.delete('/assets/:id', async (req, res) => {
  const { asset, access } = await authorizeAsset(req, param(req.params.id), 'asset:upload');
  const used = await prisma.sceneObject.count({ where: { assetId: asset.id, type: 'MODEL' } });
  if (used && req.query.force !== 'true') throw conflict(`Asset is used by ${used} model object(s)`);
  await prisma.$transaction([
    prisma.sceneObject.deleteMany({ where: { assetId: asset.id, type: 'MODEL' } }),
    prisma.asset.delete({ where: { id: asset.id } }),
  ]);
  await storage.remove(asset.storageKey);
  await audit(req, { action: 'asset.delete', entityType: 'Asset', entityId: asset.id, projectId: access.projectId });
  res.status(204).end();
});
