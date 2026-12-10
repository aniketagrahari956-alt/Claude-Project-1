/**
 * GIS import: validation and conversion of GeoJSON and ESRI ASCII Grid data
 * into the platform's representations (stored layers + scene objects).
 */
import type { CreateSceneObjectInput, GeoImportOptions } from './schemas';
import { createProjection, polygonArea, polygonCentroid, type LatLon, type LocalXZ } from './geo';

export type Position = [number, number] | [number, number, number];

export interface GeoJsonGeometry {
  type: 'Point' | 'MultiPoint' | 'LineString' | 'MultiLineString' | 'Polygon' | 'MultiPolygon';
  coordinates: unknown;
}

export interface GeoJsonFeature {
  type: 'Feature';
  id?: string | number;
  geometry: GeoJsonGeometry | null;
  properties: Record<string, unknown> | null;
}

export interface GeoJsonFeatureCollection {
  type: 'FeatureCollection';
  features: GeoJsonFeature[];
}

export class GisValidationError extends Error {
  constructor(
    message: string,
    public readonly details: string[] = [],
  ) {
    super(message);
    this.name = 'GisValidationError';
  }
}

export const GEOJSON_LIMITS = {
  maxFeatures: 20_000,
  maxVerticesPerFeature: 20_000,
  maxTotalVertices: 1_000_000,
};

function isPosition(p: unknown): p is Position {
  return (
    Array.isArray(p) &&
    (p.length === 2 || p.length === 3) &&
    p.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    (p[0] as number) >= -180 &&
    (p[0] as number) <= 180 &&
    (p[1] as number) >= -90 &&
    (p[1] as number) <= 90
  );
}

function countAndValidate(geom: GeoJsonGeometry, path: string, errors: string[]): number {
  const c = geom.coordinates;
  const posArray = (arr: unknown, min: number, label: string): number => {
    if (!Array.isArray(arr) || arr.length < min) {
      errors.push(`${path}: ${label} needs at least ${min} positions`);
      return 0;
    }
    for (const p of arr) {
      if (!isPosition(p)) {
        errors.push(`${path}: invalid position ${JSON.stringify(p)?.slice(0, 60)} (expected [lon, lat] in WGS84)`);
        return 0;
      }
    }
    return arr.length;
  };
  const ring = (arr: unknown): number => {
    const n = posArray(arr, 4, 'linear ring');
    if (n) {
      const a = (arr as Position[])[0]!;
      const b = (arr as Position[])[n - 1]!;
      if (a[0] !== b[0] || a[1] !== b[1]) errors.push(`${path}: polygon ring is not closed`);
    }
    return n;
  };
  const nested = (arr: unknown, fn: (x: unknown) => number, label: string): number => {
    if (!Array.isArray(arr) || arr.length === 0) {
      errors.push(`${path}: ${label} must be a non-empty array`);
      return 0;
    }
    return arr.reduce((s: number, x) => s + fn(x), 0);
  };
  switch (geom.type) {
    case 'Point':
      if (!isPosition(c)) {
        errors.push(`${path}: invalid Point coordinates`);
        return 0;
      }
      return 1;
    case 'MultiPoint':
      return posArray(c, 1, 'MultiPoint');
    case 'LineString':
      return posArray(c, 2, 'LineString');
    case 'MultiLineString':
      return nested(c, (l) => posArray(l, 2, 'LineString'), 'MultiLineString');
    case 'Polygon':
      return nested(c, ring, 'Polygon');
    case 'MultiPolygon':
      return nested(c, (p) => nested(p, ring, 'Polygon'), 'MultiPolygon');
    default:
      errors.push(`${path}: unsupported geometry type ${(geom as { type: string }).type}`);
      return 0;
  }
}

/**
 * Validates arbitrary parsed JSON as a GeoJSON FeatureCollection / Feature /
 * Geometry (RFC 7946, WGS84 lon/lat). Returns a normalized FeatureCollection.
 * Throws GisValidationError with up to 20 detailed messages.
 */
export function validateGeoJson(input: unknown): GeoJsonFeatureCollection {
  if (!input || typeof input !== 'object') throw new GisValidationError('GeoJSON must be a JSON object');
  const obj = input as Record<string, unknown>;
  let features: unknown[];
  if (obj.type === 'FeatureCollection') {
    if (!Array.isArray(obj.features)) throw new GisValidationError('FeatureCollection.features must be an array');
    features = obj.features;
  } else if (obj.type === 'Feature') {
    features = [obj];
  } else if (typeof obj.type === 'string' && 'coordinates' in obj) {
    features = [{ type: 'Feature', geometry: obj, properties: {} }];
  } else {
    throw new GisValidationError('Not a GeoJSON object: expected FeatureCollection, Feature or Geometry');
  }
  if (features.length === 0) throw new GisValidationError('GeoJSON contains no features');
  if (features.length > GEOJSON_LIMITS.maxFeatures) {
    throw new GisValidationError(`Too many features (${features.length} > ${GEOJSON_LIMITS.maxFeatures})`);
  }
  const errors: string[] = [];
  const out: GeoJsonFeature[] = [];
  let total = 0;
  features.forEach((f, i) => {
    const path = `features[${i}]`;
    if (!f || typeof f !== 'object' || (f as { type?: unknown }).type !== 'Feature') {
      errors.push(`${path}: not a Feature`);
      return;
    }
    const feat = f as GeoJsonFeature;
    const props = feat.properties && typeof feat.properties === 'object' ? feat.properties : {};
    if (feat.geometry === null) return; // valid GeoJSON, nothing to import
    if (!feat.geometry || typeof feat.geometry !== 'object') {
      errors.push(`${path}: missing geometry`);
      return;
    }
    const n = countAndValidate(feat.geometry, path, errors);
    if (n > GEOJSON_LIMITS.maxVerticesPerFeature) errors.push(`${path}: too many vertices (${n})`);
    total += n;
    out.push({ type: 'Feature', id: feat.id, geometry: feat.geometry, properties: props });
  });
  if (total > GEOJSON_LIMITS.maxTotalVertices) errors.push(`Too many vertices in total (${total})`);
  if (errors.length) throw new GisValidationError(`Invalid GeoJSON (${errors.length} problem(s))`, errors.slice(0, 20));
  if (out.length === 0) throw new GisValidationError('GeoJSON contains no features with geometry');
  return { type: 'FeatureCollection', features: out };
}

export function geoJsonBBox(fc: GeoJsonFeatureCollection): [number, number, number, number] {
  let w = Infinity,
    s = Infinity,
    e = -Infinity,
    n = -Infinity;
  const visit = (c: unknown): void => {
    if (isPosition(c)) {
      if (c[0] < w) w = c[0];
      if (c[0] > e) e = c[0];
      if (c[1] < s) s = c[1];
      if (c[1] > n) n = c[1];
    } else if (Array.isArray(c)) c.forEach(visit);
  };
  fc.features.forEach((f) => f.geometry && visit(f.geometry.coordinates));
  return [w, s, e, n];
}

function num(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

function str(v: unknown, max = 120): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
}

const ROAD_TAGS = new Set([
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'residential',
  'unclassified',
  'service',
  'living_street',
  'road',
]);
const DEFAULT_SPEED_KMH: Record<string, number> = {
  motorway: 110,
  trunk: 90,
  primary: 60,
  secondary: 50,
  tertiary: 50,
  residential: 30,
  living_street: 15,
  service: 20,
};

/**
 * Classifies a feature by OSM-style properties:
 *  - building=* / height / building:levels  -> BUILDING (polygons)
 *  - highway=<road class>                    -> ROAD (lines)
 *  - natural=tree                            -> TREE (points)
 *  - other polygons                          -> ZONE
 *  - other points                            -> MARKER
 */
export function classifyFeature(f: GeoJsonFeature): 'BUILDING' | 'ROAD' | 'TREE' | 'ZONE' | 'MARKER' | 'SKIP' {
  const p = f.properties ?? {};
  const t = f.geometry?.type;
  if (!t) return 'SKIP';
  if (t === 'Polygon' || t === 'MultiPolygon') {
    if (p.building !== undefined || p['building:levels'] !== undefined || p.height !== undefined) return 'BUILDING';
    return 'ZONE';
  }
  if (t === 'LineString' || t === 'MultiLineString') {
    const hw = str(p.highway);
    if ((hw && ROAD_TAGS.has(hw)) || p.road !== undefined || p.type === 'road') return 'ROAD';
    return 'SKIP';
  }
  if (p.natural === 'tree' || p.type === 'tree') return 'TREE';
  return 'MARKER';
}

/**
 * Converts a validated FeatureCollection into scene object definitions in the
 * environment's local coordinate frame. Multi-geometries are split.
 */
export function geoJsonToSceneObjects(
  fc: GeoJsonFeatureCollection,
  origin: LatLon,
  opts: Pick<GeoImportOptions, 'defaultBuildingHeight' | 'metersPerFloor'>,
  layer = 'gis-import',
): CreateSceneObjectInput[] {
  const proj = createProjection(origin);
  const toLocal = (p: Position): LocalXZ => {
    const l = proj.toLocal({ lon: p[0], lat: p[1] });
    return { x: round(l.x), z: round(l.z) };
  };
  const out: CreateSceneObjectInput[] = [];
  fc.features.forEach((f, idx) => {
    const kind = classifyFeature(f);
    if (kind === 'SKIP' || !f.geometry) return;
    const p = f.properties ?? {};
    const baseName = str(p.name) ?? str(p['addr:street']) ?? `${kind.toLowerCase()}-${idx + 1}`;
    const g = f.geometry;
    const sourceProps = { sourceFeatureId: f.id ?? idx };

    if (kind === 'BUILDING' || kind === 'ZONE') {
      const polys = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates) as Position[][][];
      polys.forEach((poly, pi) => {
        const outer = poly[0]!;
        // drop closing vertex
        let ring = outer.slice(0, -1).map(toLocal);
        if (ring.length < 3) return;
        // normalise winding to counter-clockwise in XZ (positive shoelace area)
        if (polygonArea(ring) < 0) ring = ring.reverse();
        const c = polygonCentroid(ring);
        const nm = polys.length > 1 ? `${baseName} (${pi + 1})` : baseName;
        if (kind === 'BUILDING') {
          const levels = num(p['building:levels']);
          const height =
            num(p.height) ??
            (levels !== undefined ? levels * opts.metersPerFloor : undefined) ??
            opts.defaultBuildingHeight;
          const floors = Math.max(1, Math.round(levels ?? height / opts.metersPerFloor));
          out.push({
            type: 'BUILDING',
            name: nm,
            layer,
            position: [round(c.x), 0, round(c.z)],
            properties: { ...sourceProps, area: round(Math.abs(polygonArea(ring))) },
            building: {
              floors: Math.min(200, floors),
              height: Math.min(1000, Math.max(1, height)),
              // footprint stored relative to the object position
              footprint: ring.map((q) => ({ x: round(q.x - c.x), z: round(q.z - c.z) })),
              usage: str(p.building, 40) && p.building !== 'yes' ? str(p.building, 40)! : 'mixed',
              yearBuilt: num(p.start_date) ? Math.round(num(p.start_date)!) : undefined,
            },
          });
        } else {
          out.push({
            type: 'ZONE',
            name: nm,
            layer,
            position: [round(c.x), 0, round(c.z)],
            geometry: ring,
            properties: { ...sourceProps, landuse: str(p.landuse) ?? str(p.leisure) ?? null },
          });
        }
      });
    } else if (kind === 'ROAD') {
      const lines = (g.type === 'LineString' ? [g.coordinates] : g.coordinates) as Position[][];
      const hw = str(p.highway) ?? 'road';
      lines.forEach((line, li) => {
        const pts = line.map(toLocal);
        const c = pts[Math.floor(pts.length / 2)]!;
        const lanes = num(p.lanes);
        const maxspeed = num(typeof p.maxspeed === 'string' ? p.maxspeed.replace(/[^0-9.]/g, '') : p.maxspeed);
        out.push({
          type: 'ROAD',
          name: lines.length > 1 ? `${baseName} (${li + 1})` : baseName,
          layer,
          position: [c.x, 0, c.z],
          geometry: pts,
          properties: {
            ...sourceProps,
            roadClass: hw,
            lanes: Math.max(1, Math.min(8, Math.round(lanes ?? (hw === 'motorway' || hw === 'trunk' ? 4 : 2)))),
            speedLimitKmh: maxspeed ?? DEFAULT_SPEED_KMH[hw] ?? 50,
            oneWay: p.oneway === 'yes' || p.oneway === true,
            width: num(p.width) ?? undefined,
          },
        });
      });
    } else {
      const pts = (g.type === 'Point' ? [g.coordinates] : g.coordinates) as Position[];
      pts.forEach((pt, pi) => {
        const l = toLocal(pt);
        out.push({
          type: kind,
          name: pts.length > 1 ? `${baseName} (${pi + 1})` : baseName,
          layer,
          position: [l.x, 0, l.z],
          properties: { ...sourceProps, ...(kind === 'TREE' ? { species: str(p.species) ?? null } : {}) },
        });
      });
    }
  });
  return out;
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/* ----------------------------------------------------------------------------
 * ESRI ASCII Grid (.asc) — common, open raster DEM exchange format.
 * ------------------------------------------------------------------------- */

export interface ElevationGrid {
  ncols: number;
  nrows: number;
  /** lower-left corner in WGS84 degrees */
  xllcorner: number;
  yllcorner: number;
  cellsize: number;
  nodata: number;
  /** row-major from the NORTH-most row (as stored in the file) */
  values: number[];
  min: number;
  max: number;
}

export const ASCII_GRID_LIMITS = { maxCells: 1_048_576 };

export function parseAsciiGrid(text: string): ElevationGrid {
  const lines = text.split(/\r?\n/);
  const header: Record<string, number> = {};
  let i = 0;
  for (; i < lines.length && i < 10; i++) {
    const m = /^\s*([a-zA-Z_]+)\s+(-?[0-9.eE+-]+)\s*$/.exec(lines[i]!);
    if (!m) break;
    header[m[1]!.toLowerCase()] = Number(m[2]);
  }
  const ncols = header.ncols;
  const nrows = header.nrows;
  const cellsize = header.cellsize;
  const xll = header.xllcorner ?? header.xllcenter;
  const yll = header.yllcorner ?? header.yllcenter;
  if (!ncols || !nrows || !cellsize || xll === undefined || yll === undefined) {
    throw new GisValidationError('Invalid ASCII grid header: requires ncols, nrows, xllcorner, yllcorner, cellsize');
  }
  if (!Number.isInteger(ncols) || !Number.isInteger(nrows) || ncols < 2 || nrows < 2) {
    throw new GisValidationError('ncols and nrows must be integers >= 2');
  }
  if (ncols * nrows > ASCII_GRID_LIMITS.maxCells) {
    throw new GisValidationError(`Grid too large (${ncols * nrows} cells > ${ASCII_GRID_LIMITS.maxCells})`);
  }
  if (cellsize <= 0 || cellsize > 1) {
    throw new GisValidationError('cellsize must be in decimal degrees (0 < cellsize <= 1); projected grids are not supported');
  }
  if (xll < -180 || xll > 180 || yll < -90 || yll > 90) throw new GisValidationError('Corner outside WGS84 range');
  const nodata = header.nodata_value ?? -9999;
  const values: number[] = [];
  for (; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    for (const tok of line.split(/\s+/)) {
      const v = Number(tok);
      if (!Number.isFinite(v)) throw new GisValidationError(`Non-numeric value "${tok.slice(0, 20)}" in grid`);
      values.push(v);
    }
  }
  if (values.length !== ncols * nrows) {
    throw new GisValidationError(`Expected ${ncols * nrows} values, found ${values.length}`);
  }
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v === nodata) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min)) throw new GisValidationError('Grid contains only NODATA values');
  // replace nodata with the minimum so it renders as flat ground
  for (let k = 0; k < values.length; k++) if (values[k] === nodata) values[k] = min;
  return { ncols, nrows, xllcorner: xll, yllcorner: yll, cellsize, nodata, values, min, max };
}

/** Bilinear sample of an elevation grid at a geographic location; null when outside. */
export function sampleGrid(grid: ElevationGrid, p: LatLon): number | null {
  const gx = (p.lon - grid.xllcorner) / grid.cellsize;
  const gyFromBottom = (p.lat - grid.yllcorner) / grid.cellsize;
  // the grid covers [0, ncols] x [0, nrows] cells; values sit at cell centres
  const eps = 1e-9;
  if (gx < -eps || gyFromBottom < -eps || gx > grid.ncols + eps || gyFromBottom > grid.nrows + eps) return null;
  const fx = Math.min(grid.ncols - 1, Math.max(0, gx - 0.5));
  const fy = Math.min(grid.nrows - 1, Math.max(0, grid.nrows - 1 - (gyFromBottom - 0.5))); // row index from top
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(x0 + 1, grid.ncols - 1);
  const y1 = Math.min(y0 + 1, grid.nrows - 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const v = (x: number, y: number) => grid.values[y * grid.ncols + x]!;
  return (
    v(x0, y0) * (1 - tx) * (1 - ty) + v(x1, y0) * tx * (1 - ty) + v(x0, y1) * (1 - tx) * ty + v(x1, y1) * tx * ty
  );
}

/** Parses simple CSV point data with lat/lon columns into GeoJSON points. */
export function csvPointsToGeoJson(text: string): GeoJsonFeatureCollection {
  const rows = text.split(/\r?\n/).filter((l) => l.trim());
  if (rows.length < 2) throw new GisValidationError('CSV needs a header row and at least one data row');
  const header = splitCsvLine(rows[0]!).map((h) => h.trim().toLowerCase());
  const latIdx = header.findIndex((h) => h === 'lat' || h === 'latitude' || h === 'y');
  const lonIdx = header.findIndex((h) => h === 'lon' || h === 'lng' || h === 'longitude' || h === 'x');
  if (latIdx < 0 || lonIdx < 0) throw new GisValidationError('CSV must have latitude and longitude columns');
  const features: GeoJsonFeature[] = rows.slice(1).map((r) => {
    const cells = splitCsvLine(r);
    const props: Record<string, unknown> = {};
    header.forEach((h, k) => {
      if (k !== latIdx && k !== lonIdx) props[h] = cells[k]?.trim() ?? null;
    });
    return {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [Number(cells[lonIdx]), Number(cells[latIdx])] },
      properties: props,
    };
  });
  return validateGeoJson({ type: 'FeatureCollection', features });
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}
