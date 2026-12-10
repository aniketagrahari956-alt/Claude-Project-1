/**
 * Solar position (NOAA general solar position equations, accuracy ~0.5°).
 * Used for editor lighting and for the environmental simulation's
 * short-wave radiation term.
 */
const DEG = Math.PI / 180;

export interface SolarPosition {
  /** elevation above horizon, degrees */
  elevation: number;
  /** azimuth clockwise from north, degrees */
  azimuth: number;
}

/**
 * @param latDeg latitude
 * @param dayOfYear 1..366
 * @param solarHour local apparent solar time in hours (0..24)
 */
export function solarPosition(latDeg: number, dayOfYear: number, solarHour: number): SolarPosition {
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (solarHour - 12) / 24);
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);
  const ha = (solarHour - 12) * 15 * DEG;
  const lat = latDeg * DEG;
  const cosZen = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha);
  const zen = Math.acos(Math.max(-1, Math.min(1, cosZen)));
  const elevation = 90 - zen / DEG;
  const sinZen = Math.sin(zen);
  let azimuth = 180;
  if (sinZen > 1e-6) {
    const cosAz = (Math.sin(decl) - Math.sin(lat) * cosZen) / (Math.cos(lat) * sinZen);
    azimuth = Math.acos(Math.max(-1, Math.min(1, cosAz))) / DEG;
    if (ha > 0) azimuth = 360 - azimuth;
  }
  return { elevation, azimuth };
}

/** Unit direction vector towards the sun in scene coordinates (+X east, +Y up, -Z north). */
export function sunDirection(pos: SolarPosition): [number, number, number] {
  const el = pos.elevation * DEG;
  const az = pos.azimuth * DEG;
  return [Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)];
}

/** Clear-sky global horizontal irradiance (W/m²), Haurwitz model. */
export function clearSkyGhi(elevationDeg: number): number {
  if (elevationDeg <= 0) return 0;
  const cz = Math.sin(elevationDeg * DEG);
  return 1098 * cz * Math.exp(-0.057 / cz);
}
