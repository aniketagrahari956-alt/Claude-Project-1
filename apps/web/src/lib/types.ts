import type { ObjectType, ProjectKind, ProjectRole, SensorType } from '@dt/shared';

export interface User {
  id: string;
  email: string;
  name: string;
  role: 'USER' | 'ADMIN';
  createdAt: string;
}

export interface OrgSummary {
  id: string;
  name: string;
  slug: string;
  role: 'OWNER' | 'ADMIN' | 'MEMBER' | null;
  memberCount?: number;
  projectCount?: number;
}

export interface EnvironmentSummary {
  id: string;
  projectId: string;
  name: string;
  description: string;
  originLat: number;
  originLon: number;
  terrain: { mode: 'flat' | 'procedural' | 'grid'; size: number; seed: number; amplitude: number; gridLayerId?: string; color: string };
  lighting: { timeOfDay: number; dayOfYear: number; fogDensity: number; shadows: boolean };
  createdAt: string;
  updatedAt: string;
  _count?: { objects: number; sensors: number; layers: number; simConfigs: number };
}

export interface Project {
  id: string;
  orgId: string;
  ownerId: string;
  name: string;
  description: string;
  kind: ProjectKind;
  latitude: number;
  longitude: number;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  myRole: ProjectRole | null;
  org?: { id: string; name: string };
  owner?: { id: string; name: string; email?: string };
  environments?: EnvironmentSummary[];
  _count?: { environments?: number; members: number; assets?: number };
}

export type Vec3 = [number, number, number];

export interface BuildingDetail {
  floors: number;
  height: number;
  footprint: { x: number; z: number }[] | null;
  usage: string;
  yearBuilt: number | null;
  occupancyCapacity: number | null;
}

export interface SceneObject {
  id: string;
  environmentId?: string;
  type: ObjectType;
  name: string;
  layer: string;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  color: string | null;
  geometry: { x: number; z: number }[] | null;
  properties: Record<string, unknown>;
  assetId: string | null;
  visible: boolean;
  locked: boolean;
  building: BuildingDetail | null;
}

export interface Sensor {
  id: string;
  environmentId: string;
  objectId: string | null;
  name: string;
  type: SensorType;
  unit: string;
  source: 'SIMULATED' | 'EXTERNAL';
  status: 'ONLINE' | 'OFFLINE' | 'DEGRADED' | 'MAINTENANCE';
  position: Vec3;
  intervalSeconds: number;
  thresholdLow: number | null;
  thresholdHigh: number | null;
  config: Record<string, unknown>;
  hasApiKey: boolean;
  lastValue: number | null;
  lastSeenAt: string | null;
  createdAt: string;
}

export interface Alert {
  id: string;
  environmentId: string;
  sensorId: string | null;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  message: string;
  value: number | null;
  createdAt: string;
  acknowledgedAt: string | null;
  sensor?: { name: string; type: string } | null;
  acknowledgedBy?: string | null;
}

export interface GeoLayer {
  id: string;
  environmentId: string;
  name: string;
  kind: 'VECTOR' | 'ELEVATION';
  sourceFormat: string;
  visible: boolean;
  style: { color?: string; opacity?: number; extrude?: boolean };
  featureCount: number;
  bbox: [number, number, number, number] | null;
  createdAt: string;
}

export interface SimulationConfig {
  id: string;
  environmentId: string;
  name: string;
  kind: 'TRAFFIC' | 'PEDESTRIAN' | 'ENVIRONMENT' | 'COMBINED';
  params: import('@dt/shared').SimulationParams;
  createdAt: string;
  latestRun?: SimulationRun | null;
  _count?: { runs: number };
}

export interface SimulationRun {
  id: string;
  configId: string;
  status: 'RUNNING' | 'PAUSED' | 'COMPLETED' | 'STOPPED' | 'FAILED';
  startedAt: string;
  endedAt: string | null;
  simTimeSeconds: number;
  stepCount: number;
  summary: Record<string, number> | null;
  error: string | null;
  startedBy?: { name: string } | null;
}

export interface Asset {
  id: string;
  projectId: string;
  kind: 'MODEL' | 'TEXTURE' | 'GIS' | 'OTHER';
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
  uploadedBy?: { name: string } | null;
  _count?: { objects: number; layers: number };
}
