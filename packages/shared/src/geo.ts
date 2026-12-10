/**
 * Geographic <-> local scene coordinate conversion.
 *
 * Every environment has a geographic origin (lat/lon). Scene coordinates are
 * metres in a local tangent plane centred on that origin, using the three.js
 * convention: +X = east, +Y = up, -Z = north (so +Z = south).
 *
 * The projection is an equirectangular approximation on the WGS84 ellipsoid
 * using the meridional and prime-vertical radii of curvature at the origin.
 * Error is below ~0.1% within ~10 km of the origin, which is adequate for
 * campus/district scale twins. City-scale twins spanning > 20 km should be
 * split into multiple environments (documented limitation).
 */

export const WGS84_A = 6378137.0; // semi-major axis (m)
export const WGS84_F = 1 / 298.257223563;
export const WGS84_E2 = WGS84_F * (2 - WGS84_F);

const DEG = Math.PI / 180;

export interface LatLon {
  lat: number;
  lon: number;
}

export interface LocalXZ {
  x: number;
  z: number;
}

/** Radii of curvature (metres per radian) at a given latitude. */
export function radiiAt(latDeg: number): { meridional: number; primeVertical: number } {
  const s = Math.sin(latDeg * DEG);
  const w = Math.sqrt(1 - WGS84_E2 * s * s);
  return {
    meridional: (WGS84_A * (1 - WGS84_E2)) / (w * w * w),
    primeVertical: WGS84_A / w,
  };
}

export function createProjection(origin: LatLon) {
  if (!isValidLatLon(origin)) throw new RangeError('Invalid projection origin');
  const { meridional, primeVertical } = radiiAt(origin.lat);
  const mPerDegLat = meridional * DEG;
  const mPerDegLon = primeVertical * Math.cos(origin.lat * DEG) * DEG;

  return {
    origin,
    mPerDegLat,
    mPerDegLon,
    toLocal(p: LatLon): LocalXZ {
      let dLon = p.lon - origin.lon;
      if (dLon > 180) dLon -= 360;
      if (dLon < -180) dLon += 360;
      return {
        x: dLon * mPerDegLon,
        z: -(p.lat - origin.lat) * mPerDegLat,
      };
    },
    toGeo(p: LocalXZ): LatLon {
      let lon = origin.lon + p.x / mPerDegLon;
      if (lon > 180) lon -= 360;
      if (lon < -180) lon += 360;
      return { lat: origin.lat - p.z / mPerDegLat, lon };
    },
  };
}

export type Projection = ReturnType<typeof createProjection>;

export function isValidLatLon(p: LatLon): boolean {
  return (
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lon) &&
    p.lat >= -90 &&
    p.lat <= 90 &&
    p.lon >= -180 &&
    p.lon <= 180
  );
}

/** Great-circle distance in metres (haversine on mean Earth radius). */
export function haversineMeters(a: LatLon, b: LatLon): number {
  const R = 6371008.8;
  const dLat = (b.lat - a.lat) * DEG;
  const dLon = (b.lon - a.lon) * DEG;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Signed area of a simple polygon in the XZ plane (shoelace). */
export function polygonArea(points: LocalXZ[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    a += p.x * q.z - q.x * p.z;
  }
  return a / 2;
}

export function polygonCentroid(points: LocalXZ[]): LocalXZ {
  const area = polygonArea(points);
  if (Math.abs(area) < 1e-9) {
    const n = points.length || 1;
    return {
      x: points.reduce((s, p) => s + p.x, 0) / n,
      z: points.reduce((s, p) => s + p.z, 0) / n,
    };
  }
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    const f = p.x * q.z - q.x * p.z;
    cx += (p.x + q.x) * f;
    cz += (p.z + q.z) * f;
  }
  return { x: cx / (6 * area), z: cz / (6 * area) };
}

export function pointInPolygon(pt: LocalXZ, poly: LocalXZ[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.z > pt.z !== b.z > pt.z && pt.x < ((b.x - a.x) * (pt.z - a.z)) / (b.z - a.z) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

export interface BBox {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export function bboxOf(points: LocalXZ[]): BBox {
  const b = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
  for (const p of points) {
    if (p.x < b.minX) b.minX = p.x;
    if (p.z < b.minZ) b.minZ = p.z;
    if (p.x > b.maxX) b.maxX = p.x;
    if (p.z > b.maxZ) b.maxZ = p.z;
  }
  return b;
}
