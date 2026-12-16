// Backend access and the sensor configuration it serves.
export const API_BASE = "/api/weather";
export const HISTORY_HOURS = 24; // mirrors DEFAULT_HISTORY_HOURS in backend/app/config.py

const NON_NUMERIC_TYPES = new Set(["condition", "text", "alerts", "forecast"]);

// Filled once by loadSensors(); every other module reads it by parameter key.
export const sensorsConfig = {};

export async function getJson(path) {
  const res = await fetch(`${API_BASE}${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export function historyHours(sensor) {
  return sensor?.history_hours ?? HISTORY_HOURS;
}

/** Numeric sensors have a history and a meteogram line; unknown types count as numeric. */
export function isNumeric(sensor) {
  return !NON_NUMERIC_TYPES.has(sensor.type);
}

/** Key of the first sensor of `type`, or undefined. */
export function keyForType(type) {
  return Object.keys(sensorsConfig).find((key) => sensorsConfig[key].type === type);
}

export async function loadSensors() {
  const sensors = await getJson("/sensors");
  resetSensors();
  return Object.assign(sensorsConfig, sensors);
}

export function resetSensors() {
  for (const key of Object.keys(sensorsConfig)) delete sensorsConfig[key];
}
