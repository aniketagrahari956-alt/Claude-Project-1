'use client';
import 'maplibre-gl/dist/maplibre-gl.css';
import { GeoJSONSource, Map as MapLibreMap, NavigationControl, ScaleControl, setWorkerUrl, type MapLayerMouseEvent, type StyleSpecification } from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import { get } from '@/lib/api';
import { localBBox, sceneToGeoJson } from '@/lib/geoScene';
import type { EnvironmentSummary, GeoLayer, SceneObject, Sensor } from '@/lib/types';

export interface PickedFeature {
  source: 'scene' | 'layer' | 'sensor';
  layerName?: string;
  id: string;
  properties: Record<string, unknown>;
  lngLat: { lng: number; lat: number };
}

const TILES = process.env.NEXT_PUBLIC_MAP_TILES || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = process.env.NEXT_PUBLIC_MAP_ATTRIBUTION || '© OpenStreetMap contributors';

const style: StyleSpecification = {
  version: 8,
  sources: {
    basemap: { type: 'raster', tiles: [TILES], tileSize: 256, attribution: ATTRIBUTION, maxzoom: 19 },
  },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#0b1218' } },
    { id: 'basemap', type: 'raster', source: 'basemap', paint: { 'raster-saturation': -0.85, 'raster-brightness-max': 0.55, 'raster-contrast': 0.1, 'raster-opacity': 0.9 } },
  ],
};

setWorkerUrl('/vendor/maplibre-gl-worker.mjs');

const EMPTY = { type: 'FeatureCollection' as const, features: [] };

/**
 * MapLibre map showing (a) the environment's scene objects projected to
 * WGS84, (b) imported GIS vector layers streamed by viewport bbox from
 * PostGIS, and (c) sensors. Vector data is refetched on `moveend` only.
 */
export default function MapView({
  env,
  layers,
  sensors,
  extrude,
  showScene,
  onPick,
  onMapClick,
  reloadKey,
}: {
  env: EnvironmentSummary;
  layers: GeoLayer[];
  sensors: Sensor[];
  extrude: boolean;
  showScene: boolean;
  onPick: (f: PickedFeature | null) => void;
  onMapClick: (lngLat: { lng: number; lat: number }) => void;
  reloadKey: number;
}) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const ready = useRef(false);
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const cb = useRef({ onPick, onMapClick });
  cb.current = { onPick, onMapClick };
  const envRef = useRef(env);
  envRef.current = env;

  // create the map once per environment
  useEffect(() => {
    if (!el.current) return;
    const map = new MapLibreMap({
      container: el.current,
      style,
      center: [env.originLon, env.originLat],
      zoom: 16,
      pitch: 45,
      maxPitch: 70,
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    map.addControl(new NavigationControl({ visualizePitch: true }), 'top-right');
    map.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-left');
    map.on('load', () => {
      map.addSource('scene', { type: 'geojson', data: EMPTY });
      map.addSource('sensors', { type: 'geojson', data: EMPTY });
      map.addSource('origin', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [env.originLon, env.originLat] } } });
      map.addLayer({ id: 'scene-zones', type: 'fill', source: 'scene', filter: ['==', ['get', 'type'], 'ZONE'], paint: { 'fill-color': '#2ee6d6', 'fill-opacity': 0.12 } });
      map.addLayer({ id: 'scene-roads', type: 'line', source: 'scene', filter: ['==', ['get', 'type'], 'ROAD'], paint: { 'line-color': '#c7b46a', 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 14, 1, 20, ['*', ['get', 'width'], 4]], 'line-opacity': 0.85 } });
      map.addLayer({ id: 'scene-buildings-flat', type: 'fill', source: 'scene', filter: ['==', ['get', 'type'], 'BUILDING'], paint: { 'fill-color': '#7aa2c4', 'fill-opacity': 0.55, 'fill-outline-color': '#cfe4f5' } });
      map.addLayer({
        id: 'scene-buildings-3d',
        type: 'fill-extrusion',
        source: 'scene',
        filter: ['==', ['get', 'type'], 'BUILDING'],
        paint: { 'fill-extrusion-color': ['case', ['!=', ['get', 'color'], ''], ['get', 'color'], '#7aa2c4'], 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-opacity': 0.85 },
      });
      map.addLayer({ id: 'scene-points', type: 'circle', source: 'scene', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 1.5, 19, 5], 'circle-color': ['match', ['get', 'type'], 'TREE', '#4ade80', 'MARKER', '#fbbf24', 'MODEL', '#a78bfa', '#94a3b8'], 'circle-stroke-width': 0.5, 'circle-stroke-color': '#0b1218' } });
      map.addLayer({ id: 'sensors', type: 'circle', source: 'sensors', paint: { 'circle-radius': 7, 'circle-color': ['match', ['get', 'status'], 'ONLINE', '#2ee6d6', 'DEGRADED', '#fbbf24', 'MAINTENANCE', '#94a3b8', '#fb7185'], 'circle-stroke-width': 2, 'circle-stroke-color': '#05080e' } });
      map.addLayer({ id: 'origin', type: 'circle', source: 'origin', paint: { 'circle-radius': 5, 'circle-color': 'transparent', 'circle-stroke-color': '#f472b6', 'circle-stroke-width': 2 } });
      ready.current = true;
      void refresh();
    });
    map.on('moveend', () => void refresh());

    const interactive = () => ['scene-buildings-3d', 'scene-buildings-flat', 'scene-roads', 'scene-zones', 'scene-points', 'sensors', ...layersRef.current.flatMap((l) => layerIds(l.id))].filter((id) => map.getLayer(id));
    map.on('click', (e: MapLayerMouseEvent) => {
      const hits = map.queryRenderedFeatures(e.point, { layers: interactive() });
      const f = hits[0];
      if (!f) {
        cb.current.onPick(null);
        cb.current.onMapClick(e.lngLat);
        return;
      }
      const src = f.source;
      const lyr = layersRef.current.find((l) => `gis-${l.id}` === src);
      cb.current.onPick({
        source: src === 'scene' ? 'scene' : src === 'sensors' ? 'sensor' : 'layer',
        layerName: lyr?.name,
        id: String(f.id ?? f.properties?.id ?? ''),
        properties: (f.properties ?? {}) as Record<string, unknown>,
        lngLat: e.lngLat,
      });
    });
    map.on('mousemove', (e) => {
      const hits = map.queryRenderedFeatures(e.point, { layers: interactive() });
      map.getCanvas().style.cursor = hits.length ? 'pointer' : '';
    });

    async function refresh() {
      if (!ready.current) return;
      const b = map.getBounds();
      const west = Math.max(-180, b.getWest());
      const east = Math.min(180, b.getEast());
      const south = Math.max(-90, b.getSouth());
      const north = Math.min(90, b.getNorth());
      const e = envRef.current;
      // scene objects in view (only when zoomed in enough to matter)
      const sceneSrc = map.getSource('scene') as GeoJSONSource | undefined;
      if (map.getZoom() >= 13) {
        const bb = localBBox({ lat: e.originLat, lon: e.originLon }, west, south, east, north);
        const pad = 100;
        try {
          const r = await get<{ objects: SceneObject[] }>(`/environments/${e.id}/objects?minX=${bb.minX - pad}&maxX=${bb.maxX + pad}&minZ=${bb.minZ - pad}&maxZ=${bb.maxZ + pad}&limit=5000`);
          sceneSrc?.setData(sceneToGeoJson(r.objects, { lat: e.originLat, lon: e.originLon }) as never);
        } catch {
          /* keep previous data */
        }
      } else sceneSrc?.setData(EMPTY);
      // GIS vector layers
      for (const l of layersRef.current) {
        if (l.kind !== 'VECTOR' || !l.visible) continue;
        const src = map.getSource(`gis-${l.id}`) as GeoJSONSource | undefined;
        if (!src) continue;
        try {
          const fc = await get<{ type: 'FeatureCollection'; features: unknown[] }>(`/layers/${l.id}/features?west=${west}&south=${south}&east=${east}&north=${north}&limit=5000`);
          src.setData(fc as never);
        } catch {
          /* ignore */
        }
      }
    }
    (map as unknown as { __refresh: () => Promise<void> }).__refresh = refresh;

    return () => {
      ready.current = false;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [env.id]);

  // sync GIS layers (add/remove/style)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = () => {
      const wanted = new Set(layers.filter((l) => l.kind === 'VECTOR').map((l) => l.id));
      // remove deleted layers
      for (const s of Object.keys(map.getStyle().sources)) {
        if (!s.startsWith('gis-')) continue;
        const id = s.slice(4);
        if (!wanted.has(id)) {
          for (const lid of layerIds(id)) if (map.getLayer(lid)) map.removeLayer(lid);
          map.removeSource(s);
        }
      }
      for (const l of layers) {
        if (l.kind !== 'VECTOR') continue;
        const sid = `gis-${l.id}`;
        const color = l.style.color ?? '#38bdf8';
        const opacity = l.style.opacity ?? 0.6;
        if (!map.getSource(sid)) {
          map.addSource(sid, { type: 'geojson', data: EMPTY });
          const before = map.getLayer('scene-zones') ? 'scene-zones' : undefined;
          map.addLayer({ id: `${sid}-fill`, type: 'fill', source: sid, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': color, 'fill-opacity': opacity * 0.6 } }, before);
          map.addLayer({ id: `${sid}-line`, type: 'line', source: sid, filter: ['in', ['geometry-type'], ['literal', ['LineString', 'Polygon']]], paint: { 'line-color': color, 'line-width': 1.5, 'line-opacity': Math.min(1, opacity + 0.2) } }, before);
          map.addLayer({ id: `${sid}-point`, type: 'circle', source: sid, filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 4, 'circle-color': color, 'circle-opacity': Math.min(1, opacity + 0.2), 'circle-stroke-width': 1, 'circle-stroke-color': '#05080e' } }, before);
        } else {
          map.setPaintProperty(`${sid}-fill`, 'fill-color', color);
          map.setPaintProperty(`${sid}-fill`, 'fill-opacity', opacity * 0.6);
          map.setPaintProperty(`${sid}-line`, 'line-color', color);
          map.setPaintProperty(`${sid}-point`, 'circle-color', color);
        }
        for (const lid of layerIds(l.id)) map.setLayoutProperty(lid, 'visibility', l.visible ? 'visible' : 'none');
      }
      void (map as unknown as { __refresh?: () => Promise<void> }).__refresh?.();
    };
    if (ready.current) apply();
    else map.once('load', apply);
  }, [layers, reloadKey]);

  // sensors
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = async () => {
      const { createProjection } = await import('@dt/shared');
      const proj = createProjection({ lat: env.originLat, lon: env.originLon });
      const fc = {
        type: 'FeatureCollection',
        features: sensors.map((s) => {
          const g = proj.toGeo({ x: s.position[0], z: s.position[2] });
          return {
            type: 'Feature',
            id: s.id,
            properties: { id: s.id, name: s.name, type: s.type, status: s.status, source: s.source, label: `${s.lastValue == null ? '—' : s.lastValue.toFixed(1)} ${s.unit}` },
            geometry: { type: 'Point', coordinates: [g.lon, g.lat] },
          };
        }),
      };
      (map.getSource('sensors') as GeoJSONSource | undefined)?.setData(fc as never);
    };
    if (ready.current) void apply();
    else map.once('load', () => void apply());
  }, [sensors, env.originLat, env.originLon]);

  // view toggles
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = () => {
      const vis = (on: boolean) => (on ? 'visible' : 'none');
      map.setLayoutProperty('scene-buildings-3d', 'visibility', vis(showScene && extrude));
      map.setLayoutProperty('scene-buildings-flat', 'visibility', vis(showScene && !extrude));
      for (const id of ['scene-roads', 'scene-zones', 'scene-points']) map.setLayoutProperty(id, 'visibility', vis(showScene));
      map.easeTo({ pitch: extrude ? 45 : 0, duration: 400 });
    };
    if (ready.current) apply();
    else map.once('load', apply);
  }, [extrude, showScene]);

  // external refresh (after import / delete)
  useEffect(() => {
    if (reloadKey && mapRef.current) void (mapRef.current as unknown as { __refresh?: () => Promise<void> }).__refresh?.();
  }, [reloadKey]);

  // fly to a layer's bbox on request
  useEffect(() => {
    const h = (e: Event) => {
      const b = (e as CustomEvent<[number, number, number, number]>).detail;
      mapRef.current?.fitBounds([b[0], b[1], b[2], b[3]], { padding: 60, maxZoom: 18 });
    };
    window.addEventListener('dt:fit', h);
    return () => window.removeEventListener('dt:fit', h);
  }, []);

  // maplibre sets position:relative on its container, so size it inside an absolutely positioned wrapper
  return (
    <div className="absolute inset-0">
      <div ref={el} className="h-full w-full" data-testid="map" />
    </div>
  );
}

function layerIds(id: string) {
  return [`gis-${id}-fill`, `gis-${id}-line`, `gis-${id}-point`];
}
