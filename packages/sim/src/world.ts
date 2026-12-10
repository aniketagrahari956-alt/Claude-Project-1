import type { LocalXZ } from '@dt/shared';

/** Static description of the environment that simulations run in (scene coordinates, metres). */
export interface SimRoad {
  id: string;
  points: LocalXZ[];
  lanes: number;
  speedLimitKmh: number;
  oneWay: boolean;
}

export interface SimObstacle {
  id: string;
  /** closed polygon in world XZ coordinates */
  polygon: LocalXZ[];
}

export interface SimZone {
  id: string;
  polygon: LocalXZ[];
}

export interface SimMover {
  id: string;
  path: LocalXZ[];
  speed: number;
  mode: 'loop' | 'pingpong';
}

export interface SimWorld {
  roads: SimRoad[];
  obstacles: SimObstacle[];
  /** pedestrian walkable zones; if empty a square area around the origin is used */
  zones: SimZone[];
  movers: SimMover[];
  originLat: number;
}
