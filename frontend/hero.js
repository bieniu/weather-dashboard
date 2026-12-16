// The top of the page: current conditions, the headline value (the first
// meteogram row, i.e. temperature) and the "pasiak": the headline's history
// as a band of stripes coloured by temperature.
import { keyForType, sensorsConfig } from "./api.js";
import { chartPoints, nearestPoint } from "./charts.js";
import { $ } from "./dom.js";
import { PLACEHOLDER, formatTimestamp, formatUpdated, lastHoursHeading, num } from "./format.js";
import { getConditionSvgPath } from "./icons.js";
import {
  HOVER_TOLERANCE,
  hover,
  latestReading,
  renderListeners,
  rowWindow,
  rows,
  setHover,
} from "./meteogram.js";

const STRIPES = 96; // 15 minutes each over the default 24 h window
const FALLBACK_ICON = "weather_icons/not-available.svg";
const CLOTH_UNIT = "°C"; // the colour ramp below is a temperature scale

// Diverging around the freezing point: blues below, a neutral at 0 °C, yellow
// through orange to amaranth above. [°C, [r, g, b]]
const RAMP = [
  [-20, [42, 31, 122]],
  [-10, [43, 95, 208]],
  [-3, [127, 178, 234]],
  [0, [230, 233, 240]],
  [8, [247, 215, 116]],
  [16, [245, 179, 1]],
  [24, [255, 122, 26]],
  [32, [229, 48, 79]],
  [38, [163, 18, 63]],
];
const RAMP_MIN = RAMP[0][0];
const RAMP_MAX = RAMP[RAMP.length - 1][0];

// headline: the first meteogram row; icon: last condition icon code, kept for
// redrawing when the sun state changes; drawn: what the stripes currently show.
const state = { headline: null, condition: null, icon: null, timestamp: null, drawn: "" };

/** Colour of a temperature on the ramp, clamped to its ends. */
export function tempColor(celsius) {
  const value = Math.min(RAMP_MAX, Math.max(RAMP_MIN, celsius));
  let i = 0;
  while (i < RAMP.length - 2 && value > RAMP[i + 1][0]) i++;
  const [t0, c0] = RAMP[i];
  const [t1, c1] = RAMP[i + 1];
  const f = (value - t0) / (t1 - t0);
  return `rgb(${c0.map((c, j) => Math.round(c + (c1[j] - c) * f)).join(", ")})`;
}

/**
 * Mean value per stripe over [start, end]. A sensor that only reports changes
 * is silent while the value holds, so a stripe without a reading takes the
 * value the meteogram line has there (interpolated between its neighbours, or
 * the nearest one at either end), as long as a reading lies within the hover
 * tolerance; further away it stays null (drawn empty), like a hover shows "--".
 */
export function stripeValues(points, start, end, count = STRIPES) {
  const sums = new Array(count).fill(0);
  const counts = new Array(count).fill(0);
  for (const { x, y } of points) {
    if (x < start || x > end) continue;
    const i = Math.min(count - 1, Math.floor(((x - start) / (end - start)) * count));
    sums[i] += y;
    counts[i] += 1;
  }
  const means = sums.map((sum, i) => (counts[i] ? sum / counts[i] : null));
  const filled = means.flatMap((value, i) => (value == null ? [] : [i]));
  const reach = count * HOVER_TOLERANCE;
  let next = 0; // index into `filled` of the first measured stripe after i
  return means.map((value, i) => {
    if (value != null) return value;
    while (next < filled.length && filled[next] < i) next++;
    const before = filled[next - 1];
    const after = filled[next];
    const nearest = Math.min(i - (before ?? -Infinity), (after ?? Infinity) - i);
    if (nearest > reach) return null;
    if (before === undefined) return means[after];
    if (after === undefined) return means[before];
    return means[before] + ((means[after] - means[before]) * (i - before)) / (after - before);
  });
}

function stripesGradient(values) {
  const stops = values.map((value, i) => {
    const color = value == null ? "transparent" : tempColor(value);
    return `${color} ${(i / values.length) * 100}% ${((i + 1) / values.length) * 100}%`;
  });
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

function fact(id, label) {
  const item = document.createElement("span");
  item.className = "hero__fact";
  const value = document.createElement("span");
  value.id = id;
  value.textContent = PLACEHOLDER;
  item.append(`${label} `, value);
  return item;
}

function drawCloth(row) {
  const cloth = $("cloth");
  const points = chartPoints[row.key] ?? [];
  const { start, end } = rowWindow(row);
  const inWindow = points.filter((p) => p.x >= start && p.x <= end);
  cloth.hidden = sensorsConfig[row.key].unit !== CLOTH_UNIT || inWindow.length === 0;
  if (cloth.hidden) return;

  const decimals = sensorsConfig[row.key].round ?? 1;
  // Rebuilding 96 gradient stops on every pointer move would be wasted work.
  const drawn = `${end}:${points.length}:${points.at(-1).x}`;
  if (drawn !== state.drawn) {
    state.drawn = drawn;
    $("cloth-band").style.backgroundImage = stripesGradient(stripeValues(points, start, end));
    const low = inWindow.reduce((a, b) => (b.y < a.y ? b : a));
    const high = inWindow.reduce((a, b) => (b.y > a.y ? b : a));
    $("cloth-range").textContent =
      `Najzimniej ${num(low.y, decimals)}° o ${formatTimestamp(low.x)}, ` +
      `najcieplej ${num(high.y, decimals)}° o ${formatTimestamp(high.x)}`;
  }

  const point =
    hover.time == null ? null : nearestPoint(row.key, hover.time, (end - start) * HOVER_TOLERANCE);
  const pinned = point != null && hover.time >= start && hover.time <= end;
  $("cloth-pin").hidden = $("cloth-tip").hidden = !pinned;
  if (pinned) {
    const position = ((hover.time - start) / (end - start)) * 100;
    $("cloth-pin").style.left = `${position}%`;
    $("cloth-tip").style.left = `${Math.min(92, Math.max(8, position))}%`;
    $("cloth-tip").textContent = `${formatTimestamp(hover.time)}  ${num(point.y, decimals)}°`;
  }
}

/** Redraws everything that follows the meteogram: headline value, its extras, the cloth. */
function renderHero() {
  const row = state.headline;
  if (!row) return;
  const reading = latestReading(row.key);
  if (reading) {
    $("hero-value").textContent = num(reading.value, sensorsConfig[row.key].round ?? 1);
    $("hero-unit").textContent = reading.unit ?? sensorsConfig[row.key].unit ?? "";
    $("hero-updated").textContent = formatUpdated(reading.timestamp);
  }
  for (const member of row.members.slice(1)) {
    const extra = latestReading(member);
    if (!extra) continue;
    const text = num(extra.value, sensorsConfig[member].round ?? 1);
    $(`hero-${member}`).textContent = `${text} ${extra.unit ?? ""}`.trim();
  }
  drawCloth(row);
}

function conditionIcon() {
  return (state.icon && getConditionSvgPath(state.icon, state.timestamp)) || FALLBACK_ICON;
}

export function updateCondition(parameter, value, timestamp, icon) {
  if (parameter !== state.condition) return;
  state.icon = value ? icon || value : null;
  state.timestamp = timestamp;
  $("hero-condition").textContent = value ?? "—";
  $("hero-icon").src = conditionIcon();
  $("hero-icon").alt = value ?? "";
  if (!state.headline) $("hero-updated").textContent = formatUpdated(timestamp);
}

export function updateText(parameter, value) {
  const valueEl = $(`hero-${parameter}`);
  if (valueEl) valueEl.textContent = value ?? "—";
}

/** The sun state decides between the day and night icon of "partly cloudy". */
export function rerenderConditionIcon() {
  if (state.icon) $("hero-icon").src = getConditionSvgPath(state.icon) || FALLBACK_ICON;
}

/** Wires the hero to the configured sensors; call after buildMeteograms(). */
export function initHero(sensors) {
  state.headline = rows[0] ?? null;
  state.condition = keyForType("condition") ?? null;
  $("hero-headline").hidden = !state.headline;
  $("hero-icon").hidden = $("hero-condition").hidden = !state.condition;

  // Under the headline: the sensors grouped with it, then every text sensor.
  const facts = (state.headline?.members.slice(1) ?? []).map((key) =>
    fact(`hero-${key}`, sensors[key].name),
  );
  for (const [key, sensor] of Object.entries(sensors)) {
    if (sensor.type === "text") facts.push(fact(`hero-${key}`, sensor.name));
  }
  $("hero-meta").replaceChildren(...facts);
  if (state.headline) {
    const heading = lastHoursHeading(state.headline.hours).toLowerCase();
    $("cloth-title").textContent = `${sensors[state.headline.key].name}: ${heading}`;
  }

  const scale = Array.from({ length: 12 }, (_, i) =>
    tempColor(RAMP_MIN + (i * (RAMP_MAX - RAMP_MIN)) / 11),
  );
  $("cloth-ramp").style.backgroundImage = `linear-gradient(90deg, ${scale.join(", ")})`;
  $("cloth-min").textContent = `${num(RAMP_MIN)}°`;
  $("cloth-max").textContent = `${num(RAMP_MAX)}°`;

  const band = $("cloth-band");
  const onPointer = (event) => {
    const rect = band.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / (rect.width || 1)));
    const { start, end } = rowWindow(state.headline);
    setHover(start + fraction * (end - start));
  };
  // pointerdown too: a finger that only touches sends no pointermove.
  band.addEventListener("pointermove", onPointer);
  band.addEventListener("pointerdown", onPointer);
  band.addEventListener("pointerleave", () => setHover(null));

  renderListeners.add(renderHero);
  renderHero();
}

export function resetHero() {
  Object.assign(state, { headline: null, condition: null, icon: null, timestamp: null, drawn: "" });
}
