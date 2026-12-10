/**
 * Simulated IoT sensor signal models.
 *
 * These generate SYNTHETIC readings so the monitoring pipeline can be
 * exercised without hardware. Each sensor type has a physically-motivated
 * daily profile + AR(1) correlated noise + occasional fault spikes. Real
 * devices bypass this entirely by pushing to the ingestion API.
 */
import type { SensorType } from '@dt/shared';
import { diurnalTemperature, dewPoint, relativeHumidity } from './atmosphere';
import { Rng } from './rng';

export interface SensorModelConfig {
  baseline?: number;
  amplitude?: number;
  noise?: number;
  faultProbability?: number;
}

export interface SensorSignalState {
  ar: number; // AR(1) noise state
  rngState: number;
}

interface Profile {
  baseline: number;
  amplitude: number;
  noise: number;
  min: number;
  max: number;
  /** shape of the daily cycle in [−1, 1] given the hour */
  shape: (hour: number, weekday: boolean) => number;
}

const commute = (h: number) =>
  Math.exp(-((h - 8.5) ** 2) / 2) + 0.9 * Math.exp(-((h - 17.5) ** 2) / 2.5) + 0.35 * (h > 7 && h < 20 ? 1 : 0);
const office = (h: number, wd: boolean) => (wd ? (h > 8 && h < 18 ? 1 : h > 7 && h < 19 ? 0.4 : 0.05) : 0.08);

const PROFILES: Record<SensorType, Profile> = {
  TEMPERATURE: {
    baseline: 18,
    amplitude: 9,
    noise: 0.15,
    min: -40,
    max: 60,
    shape: (h) => Math.cos(((h - 15) / 24) * 2 * Math.PI) / 2,
  },
  HUMIDITY: { baseline: 60, amplitude: 0, noise: 0.6, min: 1, max: 100, shape: () => 0 },
  AIR_QUALITY: { baseline: 9, amplitude: 14, noise: 1.2, min: 0, max: 500, shape: (h) => commute(h) / 1.6 },
  NOISE: { baseline: 48, amplitude: 22, noise: 1.5, min: 25, max: 120, shape: (h) => commute(h) / 1.6 },
  TRAFFIC_COUNTER: { baseline: 2, amplitude: 40, noise: 2, min: 0, max: 400, shape: (h) => commute(h) / 1.6 },
  OCCUPANCY: { baseline: 2, amplitude: 120, noise: 3, min: 0, max: 100000, shape: (h, wd) => office(h, wd) },
  ENERGY: { baseline: 40, amplitude: 160, noise: 4, min: 0, max: 100000, shape: (h, wd) => office(h, wd) },
  VIBRATION: { baseline: 0.4, amplitude: 1.2, noise: 0.08, min: 0, max: 100, shape: (h) => commute(h) / 1.6 },
};

export function defaultSensorProfile(type: SensorType) {
  const p = PROFILES[type];
  return { baseline: p.baseline, amplitude: p.amplitude, noise: p.noise };
}

export function initialSignalState(seed: number): SensorSignalState {
  return { ar: 0, rngState: seed >>> 0 };
}

/**
 * Produces the next reading and the updated state. `date` is interpreted in
 * the environment's local solar time using the supplied longitude.
 */
export function nextSensorValue(
  type: SensorType,
  cfg: SensorModelConfig,
  state: SensorSignalState,
  date: Date,
  longitude: number,
): { value: number; fault: boolean; state: SensorSignalState } {
  const prof = PROFILES[type];
  const rng = new Rng(state.rngState);
  const solarHour = (((date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600 + longitude / 15) % 24) + 24) % 24;
  const weekday = ((date.getUTCDay() + 6) % 7) < 5;
  const baseline = cfg.baseline ?? prof.baseline;
  const amplitude = cfg.amplitude ?? prof.amplitude;
  const sigma = cfg.noise ?? prof.noise;

  let value: number;
  if (type === 'TEMPERATURE') {
    value = diurnalTemperature(baseline, amplitude, solarHour);
  } else if (type === 'HUMIDITY') {
    // humidity anti-correlates with a default diurnal temperature cycle
    const t = diurnalTemperature(18, 9, solarHour);
    value = relativeHumidity(t, Math.min(dewPoint(18, baseline), t));
  } else {
    value = baseline + amplitude * prof.shape(solarHour, weekday);
  }
  const ar = 0.85 * state.ar + Math.sqrt(1 - 0.85 * 0.85) * rng.gauss() * sigma;
  value += ar;
  let fault = false;
  if (rng.next() < (cfg.faultProbability ?? 0.002)) {
    fault = true;
    value += (rng.next() < 0.5 ? -1 : 1) * (Math.abs(amplitude) + Math.abs(baseline) * 0.5 + 5 * sigma);
  }
  value = Math.max(prof.min, Math.min(prof.max, value));
  // advance rng state deterministically
  const nextSeed = Math.floor(rng.next() * 4294967296) >>> 0;
  return { value: Math.round(value * 100) / 100, fault, state: { ar, rngState: nextSeed } };
}
