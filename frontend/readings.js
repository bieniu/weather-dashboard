// Routes a reading (from the WebSocket or /current) to the part of the page
// that shows its sensor type, and loads the current values and the sun state.
import { getJson, isNumeric, sensorsConfig } from "./api.js";
import { updateForecast } from "./forecast.js";
import { rerenderConditionIcon, updateCondition, updateText } from "./hero.js";
import { setSunState } from "./icons.js";
import { refreshMeteograms, updateNumeric } from "./meteogram.js";

export function updateReading(parameter, value, unit, timestamp, icon) {
  const sensor = sensorsConfig[parameter];
  if (!sensor) return;
  if (sensor.type === "forecast") updateForecast(value, timestamp);
  else if (sensor.type === "condition") updateCondition(parameter, value, timestamp, icon);
  else if (sensor.type === "text") updateText(parameter, value);
  else if (isNumeric(sensor)) updateNumeric(parameter, value, unit, timestamp);
  // Alerts have no reading to show here: alerts.js drives the ribbon.
}

/** Stores a valid sun reading (anything else is ignored), then redraws icons and night shading. */
export function applySunState(reading) {
  if (!setSunState(reading ?? {})) return;
  rerenderConditionIcon();
  refreshMeteograms();
}

// Current values for every sensor in one request; histories are only for charts.
export async function loadCurrent() {
  try {
    const current = await getJson("/current");
    for (const [parameter, reading] of Object.entries(current)) {
      const sensor = sensorsConfig[parameter];
      if (!reading || !sensor) continue;
      if (sensor.type === "condition" || sensor.type === "text") {
        updateReading(parameter, reading.value_str, null, reading.timestamp, reading.icon);
      } else if (isNumeric(sensor)) {
        updateReading(parameter, reading.value, reading.unit, reading.timestamp);
      }
    }
  } catch (err) {
    console.error("[Current] Error fetching current readings:", err);
  }
}

export async function loadSunState() {
  try {
    applySunState(await getJson("/sun"));
  } catch (err) {
    console.warn("[Sun] Error loading sun state:", err);
  }
}
