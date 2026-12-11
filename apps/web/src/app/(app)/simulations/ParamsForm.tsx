'use client';
import type { SimulationParams } from '@dt/shared';
import type { ReactNode } from 'react';
import { NumberInput } from '@/components/ui';

function F({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-[11px] text-fog-400">{label}</span>
      <div className="mt-0.5">{children}</div>
      {hint && <span className="text-[10px] text-fog-500">{hint}</span>}
    </label>
  );
}

/** Structured editor for simulation parameters (ranges mirror the server-side zod schema). */
export function ParamsForm({ value, onChange, kind, disabled }: { value: SimulationParams; onChange: (p: SimulationParams) => void; kind: string; disabled?: boolean }) {
  const set = <K extends keyof SimulationParams>(k: K, v: SimulationParams[K]) => onChange({ ...value, [k]: v });
  const T = value.traffic;
  const P = value.pedestrian;
  const E = value.environment;
  const showT = kind === 'TRAFFIC' || kind === 'COMBINED';
  const showP = kind === 'PEDESTRIAN' || kind === 'COMBINED';
  const showE = kind === 'ENVIRONMENT' || kind === 'COMBINED';
  return (
    <div className="space-y-4">
      <fieldset disabled={disabled}>
        <legend className="label mb-2">Run</legend>
        <div className="grid grid-cols-3 gap-3">
          <F label="Seed" hint="same seed + scene ⇒ same result">
            <NumberInput value={value.seed} min={0} max={2 ** 31} onCommit={(v) => set('seed', Math.round(v))} />
          </F>
          <F label="Start hour (0–24)">
            <NumberInput value={value.startHour} min={0} max={24} step={0.5} onCommit={(v) => set('startHour', v)} />
          </F>
          <F label="Duration (sim s, 0 = ∞)">
            <NumberInput value={value.durationSeconds} min={0} max={30 * 86400} step={600} onCommit={(v) => set('durationSeconds', v)} />
          </F>
          <F label="Time scale (sim s / real s)">
            <NumberInput value={value.timeScale} min={0.1} max={600} onCommit={(v) => set('timeScale', v)} />
          </F>
          <F label="Step dt (s)">
            <NumberInput value={value.dt} min={0.02} max={1} step={0.02} onCommit={(v) => set('dt', v)} />
          </F>
        </div>
      </fieldset>
      {showT && (
        <fieldset disabled={disabled}>
          <legend className="label mb-2 flex items-center gap-2">
            <input type="checkbox" checked={T.enabled} onChange={(e) => set('traffic', { ...T, enabled: e.target.checked })} /> Traffic (IDM car-following)
          </legend>
          <div className="grid grid-cols-3 gap-3">
            <F label="Spawn rate (veh/min)">
              <NumberInput value={T.spawnRatePerMin} min={0} max={2000} onCommit={(v) => set('traffic', { ...T, spawnRatePerMin: v })} />
            </F>
            <F label="Max vehicles">
              <NumberInput value={T.maxVehicles} min={0} max={5000} step={50} onCommit={(v) => set('traffic', { ...T, maxVehicles: Math.round(v) })} />
            </F>
            <F label="Default limit (km/h)">
              <NumberInput value={T.defaultSpeedLimitKmh} min={5} max={140} step={5} onCommit={(v) => set('traffic', { ...T, defaultSpeedLimitKmh: v })} />
            </F>
            <F label="Time headway T (s)">
              <NumberInput value={T.desiredTimeHeadway} min={0.5} max={4} step={0.1} onCommit={(v) => set('traffic', { ...T, desiredTimeHeadway: v })} />
            </F>
            <F label="Max accel a (m/s²)">
              <NumberInput value={T.maxAcceleration} min={0.3} max={5} step={0.1} onCommit={(v) => set('traffic', { ...T, maxAcceleration: v })} />
            </F>
            <F label="Comfort decel b (m/s²)">
              <NumberInput value={T.comfortableDecel} min={0.5} max={6} step={0.1} onCommit={(v) => set('traffic', { ...T, comfortableDecel: v })} />
            </F>
            <F label="Min gap s₀ (m)">
              <NumberInput value={T.minGap} min={0.5} max={10} step={0.5} onCommit={(v) => set('traffic', { ...T, minGap: v })} />
            </F>
          </div>
        </fieldset>
      )}
      {showP && (
        <fieldset disabled={disabled}>
          <legend className="label mb-2 flex items-center gap-2">
            <input type="checkbox" checked={P.enabled} onChange={(e) => set('pedestrian', { ...P, enabled: e.target.checked })} /> Pedestrians (social force)
          </legend>
          <div className="grid grid-cols-3 gap-3">
            <F label="Agents">
              <NumberInput value={P.count} min={0} max={5000} step={50} onCommit={(v) => set('pedestrian', { ...P, count: Math.round(v) })} />
            </F>
            <F label="Desired speed (m/s)">
              <NumberInput value={P.desiredSpeed} min={0.3} max={3} step={0.05} onCommit={(v) => set('pedestrian', { ...P, desiredSpeed: v })} />
            </F>
            <F label="Density cell (m)">
              <NumberInput value={P.densityCellSize} min={1} max={50} onCommit={(v) => set('pedestrian', { ...P, densityCellSize: v })} />
            </F>
            <F label="Area half-size (m)" hint="used only when no walkable zones exist">
              <NumberInput value={P.areaHalfSize} min={10} max={5000} step={10} onCommit={(v) => set('pedestrian', { ...P, areaHalfSize: v })} />
            </F>
          </div>
        </fieldset>
      )}
      {showE && (
        <fieldset disabled={disabled}>
          <legend className="label mb-2 flex items-center gap-2">
            <input type="checkbox" checked={E.enabled} onChange={(e) => set('environment', { ...E, enabled: e.target.checked })} /> Environment (temperature, humidity, solar, PM2.5)
          </legend>
          <div className="grid grid-cols-3 gap-3">
            <F label="Mean temperature (°C)">
              <NumberInput value={E.meanTemperature} min={-50} max={50} onCommit={(v) => set('environment', { ...E, meanTemperature: v })} />
            </F>
            <F label="Diurnal range (°C)">
              <NumberInput value={E.diurnalRange} min={0} max={30} onCommit={(v) => set('environment', { ...E, diurnalRange: v })} />
            </F>
            <F label="Mean RH (%)">
              <NumberInput value={E.meanRelativeHumidity} min={1} max={100} onCommit={(v) => set('environment', { ...E, meanRelativeHumidity: v })} />
            </F>
            <F label="Wind speed (m/s)">
              <NumberInput value={E.windSpeed} min={0} max={40} step={0.5} onCommit={(v) => set('environment', { ...E, windSpeed: v })} />
            </F>
            <F label="Wind from (°)">
              <NumberInput value={E.windDirectionDeg} min={0} max={360} step={15} onCommit={(v) => set('environment', { ...E, windDirectionDeg: v })} />
            </F>
            <F label="Day of year">
              <NumberInput value={E.dayOfYear} min={1} max={366} onCommit={(v) => set('environment', { ...E, dayOfYear: Math.round(v) })} />
            </F>
            <F label="PM2.5 / vehicle (µg/s)" hint="simplified emission factor">
              <NumberInput value={E.emissionPerVehicle} min={0} max={1e6} step={100} onCommit={(v) => set('environment', { ...E, emissionPerVehicle: v })} />
            </F>
            <F label="Dispersion cell (m)">
              <NumberInput value={E.pollutionCellSize} min={5} max={200} step={5} onCommit={(v) => set('environment', { ...E, pollutionCellSize: v })} />
            </F>
          </div>
        </fieldset>
      )}
    </div>
  );
}
