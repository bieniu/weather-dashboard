// The forecast: five day/night periods, the night ones on a darker ground.
import { getJson, keyForType } from "./api.js";
import { PLACEHOLDER, formatUpdated, getPolishDayAbbr, num } from "./format.js";
import { getConditionSvgPath } from "./icons.js";

export const FORECAST_COLUMNS = 5;

const $ = (id) => document.getElementById(id);

function el(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function column() {
  const col = el("div", "fc__col");
  const icon = el("img", "fc__icon");
  icon.alt = "";
  icon.hidden = true; // no src yet: a broken-image box otherwise
  col.append(
    el("div", "fc__day", PLACEHOLDER),
    el("div", "fc__part", PLACEHOLDER),
    icon,
    el("div", "fc__temp", PLACEHOLDER),
    el("div", "fc__wind", PLACEHOLDER),
    el("div", "fc__precip", PLACEHOLDER),
    el("div", "fc__cloud", PLACEHOLDER),
  );
  return col;
}

const withUnit = (value, text) => (value != null ? text(num(Math.round(value))) : PLACEHOLDER);

/** Fills one forecast column, or resets it to placeholders when `item` is null. */
function fillColumn(col, item) {
  const set = (part, text) => {
    col.querySelector(`.fc__${part}`).textContent = text;
  };
  col.classList.toggle("fc__col--night", Boolean(item) && !item.is_daytime);
  set("day", item ? getPolishDayAbbr(new Date(item.datetime)) : PLACEHOLDER);
  set("part", item ? (item.is_daytime ? "dzień" : "noc") : PLACEHOLDER);
  const icon = col.querySelector(".fc__icon");
  const src = item && getConditionSvgPath(item.condition, item.datetime, item.is_daytime);
  icon.hidden = !src;
  if (src) icon.src = src;
  set(
    "temp",
    withUnit(item?.temperature, (v) => `${v}°`),
  );
  set(
    "wind",
    withUnit(item?.wind_speed, (v) => `wiatr ${v} km/h`),
  );
  set(
    "precip",
    withUnit(item?.precipitation, (v) => `opad ${v} mm`),
  );
  set(
    "cloud",
    withUnit(item?.cloud_coverage, (v) => `chmury ${v}%`),
  );
}

export function updateForecast(value, timestamp) {
  if (!Array.isArray(value)) return;
  const items = value.slice(0, FORECAST_COLUMNS);
  [...$("forecast-grid").children].forEach((col, i) => fillColumn(col, items[i] ?? null));
  $("forecast-updated").textContent = formatUpdated(timestamp);
}

/** Shows the forecast section when a forecast sensor is configured. */
export function initForecast(sensors) {
  const key = keyForType("forecast");
  $("forecast").hidden = !key;
  if (!key) return;
  $("forecast-title").textContent = sensors[key].name;
  $("forecast-grid").replaceChildren(...Array.from({ length: FORECAST_COLUMNS }, column));
}

export async function loadForecast() {
  try {
    const { forecast, timestamp } = await getJson("/forecast");
    if (keyForType("forecast") && Array.isArray(forecast) && forecast.length > 0) {
      updateForecast(forecast, timestamp ?? new Date().toISOString());
    }
  } catch (err) {
    console.error("[Forecast] Error loading forecast:", err);
  }
}
