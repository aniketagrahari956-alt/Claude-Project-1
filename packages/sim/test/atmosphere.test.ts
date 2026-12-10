import { describe, expect, it } from 'vitest';
import { AtmosphereModel, PM25_BACKGROUND, dewPoint, diurnalTemperature, relativeHumidity } from '../src/atmosphere';
import { simulationParamsSchema } from '@dt/shared';
import { MoverModel } from '../src/movers';
import { nextSensorValue, initialSignalState } from '../src/sensors';

describe('atmosphere', () => {
  it('diurnal temperature peaks at 15:00 and bottoms at 03:00', () => {
    expect(diurnalTemperature(20, 10, 15)).toBeCloseTo(25);
    expect(diurnalTemperature(20, 10, 3)).toBeCloseTo(15);
  });

  it('humidity / dew point are consistent (Magnus)', () => {
    const td = dewPoint(20, 50);
    expect(td).toBeCloseTo(9.3, 0);
    expect(relativeHumidity(20, td)).toBeCloseTo(50, 3);
    expect(relativeHumidity(30, td)).toBeLessThan(50);
  });

  it('pollution is advected downwind and conserves non-negativity', () => {
    const p = simulationParamsSchema.parse({ environment: { windSpeed: 4, windDirectionDeg: 270, pollutionCellSize: 10 } }).environment;
    const atm = new AtmosphereModel(p, 45, { minX: -100, minZ: -50, maxX: 100, maxZ: 50 });
    for (let t = 0; t < 60; t++) {
      atm.addVehicleEmissions([-50, 0, 0, -50, 0, 0], 1);
      atm.step(t, 12, 1);
    }
    // westerly wind (from 270°) blows towards +X (east)
    const at = (x: number, z: number) => {
      const cx = Math.floor((x - atm.bounds.minX) / atm.cell);
      const cz = Math.floor((z - atm.bounds.minZ) / atm.cell);
      return atm.conc[cz * atm.cols + cx]!;
    };
    expect(at(0, 0)).toBeGreaterThan(at(-100, 0));
    expect(Math.min(...atm.conc)).toBeGreaterThanOrEqual(0);
    const m = atm.metrics();
    expect(m['env.maxPm25']).toBeGreaterThan(PM25_BACKGROUND);
  });
});

describe('movers', () => {
  it('ping-pong mover stays on its path and reverses', () => {
    const m = new MoverModel([{ id: 'a', path: [{ x: 0, z: 0 }, { x: 10, z: 0 }], speed: 2, mode: 'pingpong' }]);
    m.step(4);
    expect(m.positions()[0]!.x).toBeCloseTo(8);
    m.step(2);
    expect(m.positions()[0]!.x).toBeCloseTo(8); // went to 10 then back 2
  });
  it('loop mover wraps around', () => {
    const m = new MoverModel([{ id: 'a', path: [{ x: 0, z: 0 }, { x: 10, z: 0 }], speed: 5, mode: 'loop' }]);
    m.step(5); // total loop length 20 => s=25 mod 20 = 5
    expect(m.positions()[0]!.x).toBeCloseTo(5);
  });
});

describe('simulated sensor signals', () => {
  it('temperature follows the daily cycle and is deterministic', () => {
    let st = initialSignalState(1);
    const afternoon = nextSensorValue('TEMPERATURE', { noise: 0, faultProbability: 0 }, st, new Date('2026-06-01T15:00:00Z'), 0);
    const night = nextSensorValue('TEMPERATURE', { noise: 0, faultProbability: 0 }, st, new Date('2026-06-01T03:00:00Z'), 0);
    expect(afternoon.value).toBeGreaterThan(night.value);
    const again = nextSensorValue('TEMPERATURE', { noise: 0, faultProbability: 0 }, st, new Date('2026-06-01T15:00:00Z'), 0);
    expect(again.value).toBe(afternoon.value);
    st = afternoon.state;
    expect(st.rngState).not.toBe(1);
  });
  it('values are clamped to physical ranges', () => {
    let st = initialSignalState(9);
    for (let i = 0; i < 500; i++) {
      const r = nextSensorValue('HUMIDITY', { faultProbability: 0.5 }, st, new Date(Date.UTC(2026, 0, 1, i % 24)), 0);
      expect(r.value).toBeGreaterThanOrEqual(1);
      expect(r.value).toBeLessThanOrEqual(100);
      st = r.state;
    }
  });
});
