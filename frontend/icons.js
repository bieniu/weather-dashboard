// Weather condition codes -> SVG icons, with day/night variants.
import { DAY_MS } from "./format.js";

const DAY_START_HOUR = 6;
const DAY_END_HOUR = 20;
const PARTLY_CLOUDY_DAY = "weather_icons/partly-cloudy-day.svg";
const PARTLY_CLOUDY_NIGHT = "weather_icons/partly-cloudy-night.svg";

const MDI_TO_KEY = {
  "weather-sunny": "sunny",
  "weather-cloudy": "cloudy",
  "weather-foggy": "fog",
  "weather-hail": "hail",
  "weather-partly-cloudy": "partlycloudy",
  "weather-pouring": "pouring",
  "weather-rainy": "rainy",
  "weather-snowy": "snowy",
  "weather-snowy-rainy": "snowy-rainy",
  "weather-windy": "windy",
  "weather-windy-variant": "windy-variant",
  "weather-lightning": "lightning",
  "weather-lightning-rainy": "lightning-rainy",
  "weather-clear-night": "clear-night",
  "clear-night": "clear-night",
  "weather-night": "clear-night",
  "weather-exceptional": "exceptional",
};

const SVG_FILE = {
  "clear-night": "clear-night.svg",
  cloudy: "cloudy.svg",
  exceptional: "exceptional.svg",
  fog: "fog.svg",
  hail: "hail.svg",
  lightning: "lightning.svg",
  "lightning-rainy": "lightning-rainy.svg",
  pouring: "pouring.svg",
  rainy: "rainy.svg",
  snowy: "snowy.svg",
  "snowy-rainy": "snowy-rainy.svg",
  sunny: "sunny.svg",
  windy: "windy.svg",
  "windy-variant": "windy-variant.svg",
};

// Last sun reading from the backend: position ("above_horizon" /
// "below_horizon") and the next sunrise and sunset as epoch milliseconds.
export const sunState = { value: null, sunrise: null, sunset: null };

function isSunValue(value) {
  return value === "above_horizon" || value === "below_horizon";
}

function parseTime(value) {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? null : time;
}

/** Stores a sun reading; returns false (and changes nothing) for an invalid position. */
export function setSunState({ value, sunrise, sunset } = {}) {
  if (!isSunValue(value)) return false;
  Object.assign(sunState, { value, sunrise: parseTime(sunrise), sunset: parseTime(sunset) });
  return true;
}

/**
 * The parts of [start, end] (epoch ms) with the sun below the horizon, as
 * [from, to] pairs. The backend only knows the next sunrise and sunset, so
 * earlier nights are taken to repeat every 24 hours. Over the default 24 h
 * window that is off by a minute or two (far below one pixel); over a 30-day
 * window, or across a clock change, the oldest nights drift by up to an hour.
 */
export function nightSpans(start, end) {
  const { sunrise, sunset } = sunState;
  if (sunrise == null || sunset == null) return [];
  const length = (((sunrise - sunset) % DAY_MS) + DAY_MS) % DAY_MS;
  const spans = [];
  let from = sunset - Math.ceil((sunset - start) / DAY_MS) * DAY_MS; // last sunset <= start
  for (; from < end; from += DAY_MS) {
    const a = Math.max(from, start);
    const b = Math.min(from + length, end);
    if (b > a) spans.push([a, b]);
  }
  return spans;
}

function isDaytimeNow(timestamp) {
  if (sunState.value) return sunState.value === "above_horizon";
  const hour = (timestamp ? new Date(timestamp) : new Date()).getHours();
  return hour >= DAY_START_HOUR && hour < DAY_END_HOUR;
}

/**
 * Icon path for a condition code (`mdi:` prefix optional). Partly cloudy uses
 * `isDaytime` when given (forecast periods), otherwise the sun state, and
 * without one the local hour of `timestamp` (or now).
 */
export function getConditionSvgPath(iconField, timestamp, isDaytime) {
  const raw = iconField.startsWith("mdi:") ? iconField.slice(4) : iconField;
  const key = MDI_TO_KEY[raw] || raw;

  if (key === "partlycloudy") {
    const day = isDaytime !== undefined ? isDaytime : isDaytimeNow(timestamp);
    return day ? PARTLY_CLOUDY_DAY : PARTLY_CLOUDY_NIGHT;
  }
  const file = SVG_FILE[key];
  return file ? `weather_icons/${file}` : null;
}

export function resetIcons() {
  Object.assign(sunState, { value: null, sunrise: null, sunset: null });
}
