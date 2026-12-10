/**
 * Converts editor scene objects (local metres) into WGS84 GeoJSON so the 2D
 * map shows exactly what the 3D editor shows, and converts map bounds back
 * into a local bbox for streaming queries.
 */
import { createProjection, type LatLon } from '@dt/shared';
import { DEFAULT_FOOTPRINT } from './geometry';
import type { SceneObject } from './types';

type Pos = [number, number];
export interface GeoFeature {
  type: 'Feature';
  id?: string;
  properties: Record<string, unknown>;
  geometry: { type: 'Point'; coordinates: Pos } | { type: 'LineString'; coordinates: Pos[] } | { type: 'Polygon'; coordinates: Pos[][] };
}

/** three.js Y rotation applied to a local footprint point, then scale and translation. */
export function transformPoint(p: { x: number; z: number }, o: Pick<SceneObject, 'position' | 'rotation' | 'scale'>) {
  const c = Math.cos(o.rotation[1]);
  const s = Math.sin(o.rotation[1]);
  const x = p.x * o.scale[0];
  const z = p.z * o.scale[2];
  return { x: o.position[0] + x * c + z * s, z: o.position[2] - x * s + z * c };
}

export function sceneToGeoJson(objs: SceneObject[], origin: LatLon) {
  const proj = createProjection(origin);
  const ll = (p: { x: number; z: number }): Pos => {
    const g = proj.toGeo(p);
    return [round7(g.lon), round7(g.lat)];
  };
  const features: GeoFeature[] = [];
  for (const o of objs) {
    if (!o.visible) continue;
    const props = { id: o.id, name: o.name, type: o.type, layer: o.layer, color: o.color ?? '' };
    if (o.type === 'BUILDING') {
      const fp = o.building?.footprint && o.building.footprint.length >= 3 ? o.building.footprint : DEFAULT_FOOTPRINT;
      const ring = fp.map((p) => ll(transformPoint(p, o)));
      ring.push(ring[0]!);
      features.push({
        type: 'Feature',
        id: o.id,
        properties: { ...props, height: (o.building?.height ?? 12) * o.scale[1], usage: o.building?.usage ?? 'mixed', floors: o.building?.floors ?? 1 },
        geometry: { type: 'Polygon', coordinates: [ring] },
      });
    } else if (o.type === 'ROAD' && o.geometry && o.geometry.length >= 2) {
      features.push({ type: 'Feature', id: o.id, properties: { ...props, lanes: o.properties.lanes ?? 2, width: (Number(o.properties.lanes ?? 2) || 2) * 3.5 }, geometry: { type: 'LineString', coordinates: o.geometry.map(ll) } });
    } else if (o.type === 'ZONE' && o.geometry && o.geometry.length >= 3) {
      const ring = o.geometry.map(ll);
      ring.push(ring[0]!);
      features.push({ type: 'Feature', id: o.id, properties: { ...props, landuse: o.properties.landuse ?? '' }, geometry: { type: 'Polygon', coordinates: [ring] } });
    } else {
      features.push({ type: 'Feature', id: o.id, properties: props, geometry: { type: 'Point', coordinates: ll({ x: o.position[0], z: o.position[2] }) } });
    }
  }
  return { type: 'FeatureCollection' as const, features };
}

/** Local-metre bbox covering a WGS84 bbox (corners projected; conservative). */
export function localBBox(origin: LatLon, west: number, south: number, east: number, north: number) {
  const proj = createProjection(origin);
  const pts = [
    proj.toLocal({ lat: south, lon: west }),
    proj.toLocal({ lat: south, lon: east }),
    proj.toLocal({ lat: north, lon: west }),
    proj.toLocal({ lat: north, lon: east }),
  ];
  return {
    minX: Math.min(...pts.map((p) => p.x)),
    maxX: Math.max(...pts.map((p) => p.x)),
    minZ: Math.min(...pts.map((p) => p.z)),
    maxZ: Math.max(...pts.map((p) => p.z)),
  };
}

const round7 = (v: number) => Math.round(v * 1e7) / 1e7;
