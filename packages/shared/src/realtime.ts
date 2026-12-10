/**
 * WebSocket protocol shared by API and web client.
 * Client -> server messages are JSON; server -> client messages are JSON.
 */
export type ClientMessage =
  | { type: 'subscribe'; channel: string }
  | { type: 'unsubscribe'; channel: string }
  | { type: 'ping' };

/** Channels: `env:<environmentId>:sensors`, `env:<environmentId>:alerts`, `sim:<runId>` */
export type ServerMessage =
  | { type: 'hello'; userId: string }
  | { type: 'subscribed'; channel: string }
  | { type: 'error'; message: string; channel?: string }
  | { type: 'pong' }
  | {
      type: 'sensor.reading';
      channel: string;
      readings: { sensorId: string; value: number; ts: string; status: string }[];
    }
  | { type: 'alert'; channel: string; alert: AlertDTO }
  | { type: 'sim.frame'; channel: string; frame: SimFrameDTO }
  | { type: 'sim.status'; channel: string; status: string; runId: string; summary?: unknown };

export interface AlertDTO {
  id: string;
  environmentId: string;
  sensorId: string | null;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  message: string;
  value: number | null;
  createdAt: string;
  acknowledgedAt: string | null;
}

/**
 * Compact simulation frame. Vehicle/pedestrian positions are flattened
 * arrays [x0, z0, heading0, x1, z1, heading1, ...] to minimize payload size.
 */
export interface SimFrameDTO {
  runId: string;
  simTime: number;
  clockHour: number;
  vehicles: number[];
  vehicleIds: number[];
  pedestrians: number[];
  movers: { id: string; x: number; z: number }[];
  density?: { cellSize: number; originX: number; originZ: number; cols: number; rows: number; values: number[] };
  pollution?: { cellSize: number; originX: number; originZ: number; cols: number; rows: number; values: number[] };
  metrics: Record<string, number>;
}
