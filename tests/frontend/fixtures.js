// Shared test data: a sensor config shaped like config.yaml and a way to build
// the page from it the way init() does once /sensors has answered.
import { sensorsConfig } from "../../frontend/api.js";
import { initForecast } from "../../frontend/forecast.js";
import { initHero } from "../../frontend/hero.js";
import { buildMeteograms } from "../../frontend/meteogram.js";

export const SENSORS = {
  condition: { name: "Obecne warunki", type: "condition" },
  air_quality: { name: "Jakość powietrza", type: "text" },
  alerts: { name: "Alerty", type: "alerts" },
  forecast: { name: "Prognoza", type: "forecast" },
  temperature: { name: "Temperatura", type: "numeric", color: "#E85D0C", round: 1, unit: "°C" },
  apparent_temperature: {
    name: "Odczuwalna",
    type: "numeric",
    group: "temperature",
    round: 1,
    unit: "°C",
  },
  pressure: { name: "Ciśnienie", type: "numeric", color: "#12946A", round: 0, unit: "hPa" },
  water_level: {
    name: "Poziom wody",
    type: "numeric",
    color: "#0091B3",
    round: 0,
    unit: "cm",
    history_hours: 720,
  },
};

/** Loads `sensors` into the config and builds meteograms, hero and forecast from it. */
export function buildDashboard(sensors = SENSORS) {
  Object.assign(sensorsConfig, structuredClone(sensors));
  buildMeteograms(document.getElementById("meteograms"), sensorsConfig);
  initHero(sensorsConfig);
  initForecast(sensorsConfig);
}

export function jsonResponse(body) {
  return { ok: true, json: () => Promise.resolve(body) };
}
