import { rectFootprint } from '@/lib/geometry';
import type { Template } from '@/stores/editor';

const building = (key: string, label: string, w: number, d: number, floors: number, usage: string, extra: Record<string, unknown> = {}): Template => ({
  key,
  label,
  type: 'BUILDING',
  defaults: {
    layer: 'buildings',
    building: { floors, height: floors * 3.5, footprint: rectFootprint(w, d), usage, yearBuilt: null, occupancyCapacity: Math.round((w * d * floors) / 12) },
    properties: extra,
  },
});

export const TEMPLATE_GROUPS: { group: string; items: Template[] }[] = [
  {
    group: 'Buildings',
    items: [
      building('house', 'House', 10, 12, 2, 'residential'),
      building('apartments', 'Apartment block', 24, 16, 8, 'apartments'),
      building('office', 'Office tower', 30, 30, 22, 'office'),
      building('retail', 'Retail unit', 36, 22, 2, 'retail'),
      building('warehouse', 'Warehouse', 60, 40, 2, 'industrial'),
      building('lecture', 'Lecture hall', 40, 28, 4, 'education'),
      building('hospital', 'Hospital', 50, 35, 6, 'hospital'),
    ],
  },
  {
    group: 'Nature',
    items: [
      { key: 'tree', label: 'Tree', type: 'TREE', defaults: { layer: 'vegetation', properties: { species: 'broadleaf', height: 8 } } },
      { key: 'conifer', label: 'Conifer', type: 'TREE', defaults: { layer: 'vegetation', properties: { species: 'conifer', height: 12 } } },
    ],
  },
  {
    group: 'Infrastructure',
    items: [
      { key: 'streetlight', label: 'Street light', type: 'PROP', defaults: { layer: 'infrastructure', properties: { kind: 'streetlight', height: 8 } } },
      { key: 'substation', label: 'Substation', type: 'PROP', defaults: { layer: 'infrastructure', properties: { kind: 'substation', height: 4 }, scale: [8, 1, 6] } },
      { key: 'tank', label: 'Water tank', type: 'PROP', defaults: { layer: 'infrastructure', properties: { kind: 'tank', height: 12 }, scale: [6, 1, 6] } },
      { key: 'busstop', label: 'Bus stop', type: 'PROP', defaults: { layer: 'infrastructure', properties: { kind: 'busstop' } } },
    ],
  },
  {
    group: 'Props & markers',
    items: [
      { key: 'bench', label: 'Bench', type: 'PROP', defaults: { properties: { kind: 'bench' } } },
      { key: 'vehicle', label: 'Service vehicle (moves along path)', type: 'PROP', defaults: { properties: { kind: 'vehicle', speed: 6, pathMode: 'pingpong' } } },
      { key: 'marker', label: 'Marker', type: 'MARKER', defaults: { layer: 'annotations', color: '#fbbf24', properties: { note: '' } } },
    ],
  },
];

export const ALL_TEMPLATES = TEMPLATE_GROUPS.flatMap((g) => g.items);
