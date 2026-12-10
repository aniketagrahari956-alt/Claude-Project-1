/**
 * Environmental conditions model.
 *
 * - Air temperature: sinusoidal diurnal cycle (min ~05:00, max ~15:00) around a
 *   configured daily mean — a standard parametric approximation, NOT a
 *   numerical weather model.
 * - Humidity: absolute moisture held constant over the day (dew point derived
 *   from the configured mean T and RH); RH follows from the Magnus formula, so
 *   it falls as temperature rises, as observed in real diurnal cycles.
 * - Solar irradiance: NOAA solar position + Haurwitz clear-sky model.
 * - PM2.5 dispersion: 2D advection–diffusion–decay on a regular grid with
 *   vehicle emissions as sources, uniform wind field and a well-mixed layer
 *   of fixed height. Explicit upwind scheme with CFL-limited sub-steps.
 *
 * Outputs are indicative only; no calibration against measured data has
 * been performed.
 */
import { clearSkyGhi, solarPosition, type BBox, type SimulationParams } from '@dt/shared';

type EnvParams = SimulationParams['environment'];

const MIXING_HEIGHT = 50; // m
const DIFFUSIVITY = 8; // m²/s (horizontal eddy diffusivity, urban canopy order of magnitude)
const DECAY = 1 / 1800; // 1/s (deposition + ventilation)
export const PM25_BACKGROUND = 8; // µg/m³

export function magnusSaturation(tC: number): number {
  return 6.112 * Math.exp((17.62 * tC) / (243.12 + tC));
}

export function dewPoint(tC: number, rh: number): number {
  const g = Math.log(Math.max(1e-3, rh) / 100) + (17.62 * tC) / (243.12 + tC);
  return (243.12 * g) / (17.62 - g);
}

export function relativeHumidity(tC: number, dewC: number): number {
  return Math.max(1, Math.min(100, (100 * magnusSaturation(dewC)) / magnusSaturation(tC)));
}

export function diurnalTemperature(mean: number, range: number, hour: number): number {
  // peak at 15:00 local solar time
  return mean + (range / 2) * Math.cos(((hour - 15) / 24) * 2 * Math.PI);
}

export class AtmosphereModel {
  readonly bounds: BBox;
  readonly cols: number;
  readonly rows: number;
  readonly cell: number;
  conc: Float64Array; // µg/m³ above background
  private tmp: Float64Array;
  private source: Float64Array;
  private dewPointC: number;
  private accum = 0;
  temperature = 0;
  humidity = 0;
  irradiance = 0;
  sunElevation = 0;

  constructor(
    private p: EnvParams,
    private latitude: number,
    bounds: BBox,
  ) {
    this.cell = p.pollutionCellSize;
    const margin = 4 * this.cell;
    this.bounds = { minX: bounds.minX - margin, minZ: bounds.minZ - margin, maxX: bounds.maxX + margin, maxZ: bounds.maxZ + margin };
    this.cols = Math.max(3, Math.min(250, Math.ceil((this.bounds.maxX - this.bounds.minX) / this.cell)));
    this.rows = Math.max(3, Math.min(250, Math.ceil((this.bounds.maxZ - this.bounds.minZ) / this.cell)));
    this.conc = new Float64Array(this.cols * this.rows);
    this.tmp = new Float64Array(this.cols * this.rows);
    this.source = new Float64Array(this.cols * this.rows);
    this.dewPointC = dewPoint(p.meanTemperature, p.meanRelativeHumidity);
  }

  /** Register emissions for this tick from vehicle positions (flattened x,z,heading). */
  addVehicleEmissions(coords: number[], dt: number) {
    if (!this.p.enabled) return;
    const cellVolume = this.cell * this.cell * MIXING_HEIGHT;
    for (let i = 0; i < coords.length; i += 3) {
      const cx = Math.floor((coords[i]! - this.bounds.minX) / this.cell);
      const cz = Math.floor((coords[i + 1]! - this.bounds.minZ) / this.cell);
      if (cx < 0 || cz < 0 || cx >= this.cols || cz >= this.rows) continue;
      this.source[cz * this.cols + cx]! += (this.p.emissionPerVehicle * dt) / cellVolume;
    }
  }

  step(simTime: number, hour: number, dt: number) {
    if (!this.p.enabled) return;
    this.temperature = diurnalTemperature(this.p.meanTemperature, this.p.diurnalRange, hour);
    this.humidity = relativeHumidity(this.temperature, Math.min(this.dewPointC, this.temperature));
    const sp = solarPosition(this.latitude, this.p.dayOfYear, hour);
    this.sunElevation = sp.elevation;
    this.irradiance = clearSkyGhi(sp.elevation);

    this.accum += dt;
    // dispersion integrated at 1 Hz for performance
    if (this.accum < 1) return;
    const T = this.accum;
    this.accum = 0;
    void simTime;
    // wind blowing FROM direction deg (meteorological); velocity points opposite
    const dir = (this.p.windDirectionDeg * Math.PI) / 180;
    const u = -this.p.windSpeed * Math.sin(dir); // +X east
    const w = this.p.windSpeed * Math.cos(dir); // +Z south (from north wind => moving south)
    const h = this.cell;
    const maxDt = Math.min(
      (0.8 * h) / (Math.abs(u) + Math.abs(w) + 1e-9),
      (0.2 * h * h) / DIFFUSIVITY,
    );
    const n = Math.max(1, Math.ceil(T / maxDt));
    const sdt = T / n;
    const C = this.cols;
    const R = this.rows;
    for (let it = 0; it < n; it++) {
      const c = this.conc;
      const o = this.tmp;
      for (let z = 0; z < R; z++) {
        for (let x = 0; x < C; x++) {
          const i = z * C + x;
          if (x === 0 || z === 0 || x === C - 1 || z === R - 1) {
            o[i] = 0; // clean inflow / outflow boundary
            continue;
          }
          const ci = c[i]!;
          const dcdx = u > 0 ? ci - c[i - 1]! : c[i + 1]! - ci;
          const dcdz = w > 0 ? ci - c[i - C]! : c[i + C]! - ci;
          const lap = c[i - 1]! + c[i + 1]! + c[i - C]! + c[i + C]! - 4 * ci;
          o[i] = Math.max(
            0,
            ci + sdt * (-(u * dcdx + w * dcdz) / h + (DIFFUSIVITY * lap) / (h * h) - DECAY * ci) + this.source[i]! / n,
          );
        }
      }
      this.conc = o;
      this.tmp = c;
    }
    this.source.fill(0);
  }

  pm25Grid(): number[] {
    return Array.from(this.conc, (v) => Math.round((v + PM25_BACKGROUND) * 10) / 10);
  }

  metrics(): Record<string, number> {
    let sum = 0;
    let max = 0;
    for (const v of this.conc) {
      sum += v;
      if (v > max) max = v;
    }
    return {
      'env.temperatureC': this.temperature,
      'env.relativeHumidity': this.humidity,
      'env.irradianceWm2': this.irradiance,
      'env.sunElevationDeg': this.sunElevation,
      'env.meanPm25': PM25_BACKGROUND + sum / this.conc.length,
      'env.maxPm25': PM25_BACKGROUND + max,
    };
  }
}
