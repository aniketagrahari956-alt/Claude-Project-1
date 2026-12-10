import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  createProjection,
  csvPointsToGeoJson,
  featureQuerySchema,
  geoImportOptionsSchema,
  geoJsonBBox,
  geoJsonToSceneObjects,
  parseAsciiGrid,
  sampleGrid,
  terrainSchema,
  updateLayerSchema,
  validateGeoJson,
  GisValidationError,
  type ElevationGrid,
} from '@dt/shared';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { badRequest } from '../lib/errors';
import { sha256 as sha } from '../lib/crypto';
import { storage } from '../lib/storage';
import { inspectUpload, uploader } from '../lib/upload';
import { param } from '../lib/util';
import { uploadLimiter } from '../middleware/security';
import { authorizeEnvironment, authorizeLayer } from './access';
import { createObjects, newId } from './scene';

export const gisRouter = Router();

/**
 * Import a GIS file into an environment.
 *  .geojson/.json  → VECTOR layer (+ optional scene objects)
 *  .csv            → VECTOR point layer (lat/lon columns)
 *  .asc            → ELEVATION layer (ESRI ASCII grid, WGS84) → terrain
 */
gisRouter.post('/environments/:envId/gis/import', uploadLimiter, uploader.single('file'), async (req, res) => {
  const { env, access } = await authorizeEnvironment(req, param(req.params.envId), 'gis:write');
  const meta = inspectUpload(req.file, ['GIS']);
  const opts = geoImportOptionsSchema.parse({
    ...req.body,
    createSceneObjects: req.body?.createSceneObjects === undefined ? undefined : req.body.createSceneObjects === 'true',
    defaultBuildingHeight: req.body?.defaultBuildingHeight ? Number(req.body.defaultBuildingHeight) : undefined,
    metersPerFloor: req.body?.metersPerFloor ? Number(req.body.metersPerFloor) : undefined,
  });
  const text = req.file!.buffer.toString('utf8');
  const layerName = opts.layerName ?? meta.filename.replace(/\.[^.]+$/, '');

  if (meta.ext === 'asc') {
    const grid = parseAsciiGrid(text);
    const key = await storage.put(access.projectId, req.file!.buffer, meta.ext);
    const result = await prisma.$transaction(async (tx) => {
      const asset = await tx.asset.create({
        data: { projectId: access.projectId, uploadedById: req.user!.id, kind: 'GIS', filename: meta.filename, mimeType: meta.mime, sizeBytes: req.file!.size, storageKey: key, sha256: sha(req.file!.buffer) },
      });
      const layer = await tx.geoLayer.create({
        data: {
          environmentId: env.id,
          name: layerName,
          kind: 'ELEVATION',
          sourceFormat: 'esri-ascii-grid',
          featureCount: grid.ncols * grid.nrows,
          bbox: [grid.xllcorner, grid.yllcorner, grid.xllcorner + grid.ncols * grid.cellsize, grid.yllcorner + grid.nrows * grid.cellsize],
          raster: grid as unknown as Prisma.InputJsonValue,
          assetId: asset.id,
          style: { colorRamp: 'terrain' },
        },
        omit: { raster: true },
      });
      // switch the environment terrain to this grid
      const terrain = terrainSchema.parse({ ...(env.terrain as object), mode: 'grid', gridLayerId: layer.id });
      await tx.environment.update({ where: { id: env.id }, data: { terrain } });
      return layer;
    });
    await audit(req, { action: 'gis.import', entityType: 'GeoLayer', entityId: result.id, projectId: access.projectId, metadata: { format: 'asc', cells: grid.ncols * grid.nrows } });
    res.status(201).json({ layer: result, createdObjects: 0, elevation: { min: grid.min, max: grid.max } });
    return;
  }

  let fc;
  if (meta.ext === 'csv') fc = csvPointsToGeoJson(text);
  else {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new GisValidationError('File is not valid JSON');
    }
    fc = validateGeoJson(json);
  }
  const bbox = geoJsonBBox(fc);
  const objects = opts.createSceneObjects
    ? geoJsonToSceneObjects(fc, { lat: env.originLat, lon: env.originLon }, opts, layerName.slice(0, 60))
    : [];
  // refuse to place objects absurdly far from the environment origin (likely wrong origin)
  const tooFar = objects.filter((o) => Math.abs(o.position?.[0] ?? 0) > 50_000 || Math.abs(o.position?.[2] ?? 0) > 50_000);
  if (tooFar.length) {
    throw badRequest(`${tooFar.length} feature(s) lie more than 50 km from the environment origin. Move the environment origin closer to the data or import without creating scene objects.`);
  }
  const key = await storage.put(access.projectId, req.file!.buffer, meta.ext);
  const result = await prisma.$transaction(
    async (tx) => {
      const asset = await tx.asset.create({
        data: { projectId: access.projectId, uploadedById: req.user!.id, kind: 'GIS', filename: meta.filename, mimeType: meta.mime, sizeBytes: req.file!.size, storageKey: key, sha256: sha(req.file!.buffer) },
      });
      const layer = await tx.geoLayer.create({
        data: {
          environmentId: env.id,
          name: layerName,
          kind: 'VECTOR',
          sourceFormat: meta.ext === 'csv' ? 'csv' : 'geojson',
          featureCount: fc.features.length,
          bbox,
          assetId: asset.id,
          style: { color: '#38bdf8', opacity: 0.6, extrude: true },
        },
        omit: { raster: true },
      });
      const CHUNK = 500;
      for (let i = 0; i < fc.features.length; i += CHUNK) {
        const rows = fc.features.slice(i, i + CHUNK).map((f) => ({
          id: newId(),
          props: f.properties ?? {},
          gt: f.geometry!.type,
          geom: JSON.stringify(f.geometry),
        }));
        await tx.$executeRaw`
          INSERT INTO "GeoFeature" ("id", "layerId", "properties", "geomType", "geom")
          SELECT x.id, ${layer.id}, x.props, x.gt, ST_SetSRID(ST_GeomFromGeoJSON(x.geom), 4326)
          FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS x(id text, props jsonb, gt text, geom text)`;
      }
      const created = objects.length ? await createObjects(tx, env.id, access.projectId, objects) : [];
      return { layer, created: created.length };
    },
    { timeout: 120_000 },
  );
  await audit(req, {
    action: 'gis.import',
    entityType: 'GeoLayer',
    entityId: result.layer.id,
    projectId: access.projectId,
    metadata: { format: meta.ext, features: fc.features.length, objects: result.created },
  });
  res.status(201).json({ layer: result.layer, createdObjects: result.created });
});

gisRouter.get('/environments/:envId/layers', async (req, res) => {
  const { env } = await authorizeEnvironment(req, param(req.params.envId), 'project:read');
  const layers = await prisma.geoLayer.findMany({ where: { environmentId: env.id }, omit: { raster: true }, orderBy: { createdAt: 'asc' } });
  res.json({ layers });
});

/** Features intersecting a WGS84 bbox, as a GeoJSON FeatureCollection (GiST-indexed). */
gisRouter.get('/layers/:id/features', async (req, res) => {
  const { entity: layer } = await authorizeLayer(req, param(req.params.id), 'project:read');
  const q = featureQuerySchema.parse(req.query);
  if (q.west > q.east || q.south > q.north) throw badRequest('Invalid bbox');
  const rows = await prisma.$queryRaw<{ id: string; properties: unknown; geometry: string }[]>`
    SELECT f.id, f.properties, ST_AsGeoJSON(f.geom, 7) AS geometry
    FROM "GeoFeature" f
    WHERE f."layerId" = ${layer.id}
      AND ST_Intersects(f.geom, ST_MakeEnvelope(${q.west}, ${q.south}, ${q.east}, ${q.north}, 4326))
    LIMIT ${q.limit}`;
  res.json({
    type: 'FeatureCollection',
    features: rows.map((r) => ({ type: 'Feature', id: r.id, properties: r.properties, geometry: JSON.parse(r.geometry) })),
    truncated: rows.length === q.limit,
  });
});

/** Features of all visible vector layers within `radius` metres of a point (geodesic). */
gisRouter.get('/environments/:envId/gis/nearby', async (req, res) => {
  const { env } = await authorizeEnvironment(req, param(req.params.envId), 'project:read');
  const q = z
    .object({ lat: z.coerce.number().min(-90).max(90), lon: z.coerce.number().min(-180).max(180), radius: z.coerce.number().min(1).max(5000).default(50) })
    .parse(req.query);
  const rows = await prisma.$queryRaw<{ id: string; layerId: string; layerName: string; properties: unknown; geomType: string; distance: number }[]>`
    SELECT f.id, f."layerId", l.name AS "layerName", f.properties, f."geomType",
           ST_Distance(f.geom::geography, ST_SetSRID(ST_MakePoint(${q.lon}, ${q.lat}), 4326)::geography) AS distance
    FROM "GeoFeature" f JOIN "GeoLayer" l ON l.id = f."layerId"
    WHERE l."environmentId" = ${env.id}
      AND ST_DWithin(f.geom::geography, ST_SetSRID(ST_MakePoint(${q.lon}, ${q.lat}), 4326)::geography, ${q.radius})
    ORDER BY distance
    LIMIT 50`;
  res.json({ features: rows });
});

gisRouter.patch('/layers/:id', async (req, res) => {
  const { entity: layer, access } = await authorizeLayer(req, param(req.params.id), 'gis:write');
  const input = updateLayerSchema.parse(req.body);
  const updated = await prisma.geoLayer.update({
    where: { id: layer.id },
    data: {
      name: input.name,
      visible: input.visible,
      style: input.style ? { ...(layer.style as object), ...input.style } : undefined,
    },
    omit: { raster: true },
  });
  await audit(req, { action: 'gis.layer_update', entityType: 'GeoLayer', entityId: layer.id, projectId: access.projectId });
  res.json({ layer: updated });
});

gisRouter.delete('/layers/:id', async (req, res) => {
  const { entity: layer, env, access } = await authorizeLayer(req, param(req.params.id), 'gis:write');
  await prisma.$transaction(async (tx) => {
    await tx.geoLayer.delete({ where: { id: layer.id } });
    const t = terrainSchema.parse(env.terrain);
    if (t.mode === 'grid' && t.gridLayerId === layer.id) {
      await tx.environment.update({ where: { id: env.id }, data: { terrain: { ...t, mode: 'flat', gridLayerId: undefined } } });
    }
    // optionally remove scene objects created from this layer
    if (req.query.removeObjects === 'true') {
      await tx.sceneObject.deleteMany({ where: { environmentId: env.id, layer: layer.name.slice(0, 60) } });
    }
  });
  await audit(req, { action: 'gis.layer_delete', entityType: 'GeoLayer', entityId: layer.id, projectId: access.projectId });
  res.status(204).end();
});

/**
 * Terrain heightfield resampled to a regular local grid around the
 * environment origin, for 3D rendering and simulation.
 */
gisRouter.get('/environments/:envId/terrain', async (req, res) => {
  const { env } = await authorizeEnvironment(req, param(req.params.envId), 'project:read');
  const { res: resolution } = z.object({ res: z.coerce.number().int().min(9).max(257).default(129) }).parse(req.query);
  const t = terrainSchema.parse(env.terrain);
  const n = resolution;
  const heights = new Array<number>(n * n).fill(0);
  let source = t.mode;
  if (t.mode === 'grid' && t.gridLayerId) {
    const layer = await prisma.geoLayer.findFirst({ where: { id: t.gridLayerId, environmentId: env.id } });
    const grid = layer?.raster as ElevationGrid | null;
    if (!grid) source = 'flat';
    else {
      const proj = createProjection({ lat: env.originLat, lon: env.originLon });
      // heights relative to the elevation at the origin (or grid min when outside)
      const base = sampleGrid(grid, { lat: env.originLat, lon: env.originLon }) ?? grid.min;
      for (let r = 0; r < n; r++)
        for (let c = 0; c < n; c++) {
          const x = -t.size / 2 + (c / (n - 1)) * t.size;
          const z = -t.size / 2 + (r / (n - 1)) * t.size;
          const h = sampleGrid(grid, proj.toGeo({ x, z }));
          heights[r * n + c] = h === null ? 0 : Math.round((h - base) * 100) / 100;
        }
    }
  } else if (t.mode === 'procedural' && t.amplitude > 0) {
    for (let r = 0; r < n; r++)
      for (let c = 0; c < n; c++) {
        const x = c / (n - 1);
        const z = r / (n - 1);
        // flatten the centre (where content usually is) and raise the surroundings
        const edge = Math.min(1, Math.max(0, (Math.hypot(x - 0.5, z - 0.5) - 0.2) / 0.3));
        heights[r * n + c] = Math.round(fbm(x * 4, z * 4, t.seed) * t.amplitude * edge * 100) / 100;
      }
  }
  res.set('Cache-Control', 'private, max-age=60');
  res.json({ mode: source, size: t.size, resolution: n, heights, color: t.color });
});

/** Deterministic fractal value noise in [0,1]. */
function fbm(x: number, z: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  for (let o = 0; o < 5; o++) {
    sum += amp * valueNoise(x * f, z * f, seed + o * 101);
    f *= 2;
    amp *= 0.5;
  }
  return sum;
}
function hash2(x: number, z: number, seed: number) {
  let h = (x * 374761393 + z * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function valueNoise(x: number, z: number, seed: number) {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const tx = x - xi;
  const tz = z - zi;
  const s = (t: number) => t * t * (3 - 2 * t);
  const a = hash2(xi, zi, seed);
  const b = hash2(xi + 1, zi, seed);
  const c = hash2(xi, zi + 1, seed);
  const d = hash2(xi + 1, zi + 1, seed);
  return a + (b - a) * s(tx) + (c - a) * s(tz) + (a - b - c + d) * s(tx) * s(tz);
}

