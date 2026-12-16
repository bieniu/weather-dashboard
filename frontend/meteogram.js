// The meteogram: every numeric sensor as a row (label | line | value) on one
// shared time axis, with a crosshair that reads all rows at the same moment.
// Sensors with a different `history_hours` get a block with its own axis.
import { historyHours, isNumeric, sensorsConfig } from "./api.js";
import {
  PLOT_PADDING,
  chartPoints,
  charts,
  createRowChart,
  dataListeners,
  lineStyle,
  nearestPoint,
  setChartWindow,
} from "./charts.js";
import {
  HOUR_MS,
  PLACEHOLDER,
  formatMoment,
  formatTimestamp,
  getPolishDayAbbr,
  lastHoursHeading,
  num,
} from "./format.js";
import { el } from "./dom.js";
import { nightSpans } from "./icons.js";

const REFRESH_MS = 60 * 1000; // the window slides even when no reading arrives
const KEY_STEPS = 96; // arrow keys move the crosshair by 1/96 of the window
export const HOVER_TOLERANCE = 1 / 12; // of the window: further from a reading shows no value
const TICK_EDGE = 0.04; // ticks closer to an edge would stick out of the plot

// Rows in page order: { key, members, hours, el: { ... } }.
export const rows = [];
// Blocks of rows sharing a window: { hours, rows, el: { root, at, ticks, note } }.
const blocks = [];
// Latest reading per parameter: { value, unit, timestamp }.
const latest = {};
// The moment under the crosshair (epoch ms), or null when nothing is hovered.
export const hover = { time: null };
// Called after every redraw (hero.js keeps the cloth and its pin in step).
export const renderListeners = new Set();

let windowEnd = 0;
let refreshTimer = null;

/** Rows of the meteogram: each ungrouped numeric sensor plus the sensors grouped into it. */
export function meteogramRows(sensors) {
  const numeric = Object.entries(sensors).filter(([, sensor]) => isNumeric(sensor));
  return numeric
    .filter(([, sensor]) => !sensor.group)
    .map(([key, sensor]) => ({
      key,
      hours: historyHours(sensor),
      members: [key, ...numeric.filter(([, s]) => s.group === key).map(([k]) => k)],
    }));
}

/** The window a row is drawn over: `hours` back from the last redraw. */
export function rowWindow(row) {
  return { start: windowEnd - row.hours * HOUR_MS, end: windowEnd };
}

// --- markup -----------------------------------------------------------------

function buildRow(row) {
  const sensor = sensorsConfig[row.key];
  const root = el("div", "row");
  root.id = `row-${row.key}`;
  if (sensor.color) root.style.setProperty("--c", sensor.color);

  const label = el("div", "row__label");
  const range = el("div", "row__range");
  label.append(el("div", "row__name", sensor.name), range);

  const plot = el("div", "row__plot");
  const nights = el("div", "row__nights");
  const canvas = el("canvas");
  canvas.id = `chart-${row.key}`;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", `${sensor.name}, wykres: ${lastHoursHeading(row.hours)}`);
  const cross = el("div", "row__cross");
  const dot = el("div", "row__dot");
  cross.hidden = dot.hidden = true;
  plot.append(nights, canvas, cross, dot);

  const val = el("div", "row__val");
  const value = el("span", "row__num", PLACEHOLDER);
  value.id = `${row.key}-value`;
  const unit = el("span", "row__unit");
  unit.id = `${row.key}-unit`;
  const sub = el("div", "row__sub");
  sub.id = `${row.key}-sub`;
  // One entry per extra line; the key next to it shows how that line is drawn.
  const subValues = row.members.slice(1).map((member, i) => {
    const item = el("span", "row__sub-item");
    const style = lineStyle(i + 1, row.members.length);
    const text = el("span", "", PLACEHOLDER);
    text.id = `${member}-value`;
    item.append(
      el("span", `row__key row__key--${style}${i > 0 ? " row__key--fainter" : ""}`),
      `${sensorsConfig[member].name} `,
      text,
    );
    sub.append(item);
    return text;
  });
  val.append(value, unit, sub);

  root.append(label, plot, val);
  row.el = { root, range, plot, nights, canvas, cross, dot, value, unit, subValues };
  return root;
}

function buildBlock(hours, blockRows) {
  const root = el("section", "section meteo-block");
  const head = el("div", "section__head");
  const at = el("span", "section__at");
  at.setAttribute("aria-live", "polite");
  head.append(el("h2", "", lastHoursHeading(hours)), at);

  const meteo = el("div", "meteo");
  meteo.tabIndex = 0;
  meteo.setAttribute("role", "group"); // aria-label is not allowed on a plain div
  meteo.setAttribute(
    "aria-label",
    "Meteogram. Strzałki w lewo i w prawo przesuwają odczyt w czasie.",
  );
  meteo.append(...blockRows.map(buildRow));
  const axis = el("div", "axis");
  const ticks = el("div", "axis__ticks");
  axis.append(ticks);
  meteo.append(axis);

  const note = el("p", "meteo__note");
  note.append(el("span", "meteo__swatch"), "Słońce pod horyzontem");
  note.hidden = true;
  root.append(head, meteo, note);

  const block = { hours, rows: blockRows, el: { root, at, ticks, note } };
  const span = hours * HOUR_MS;
  const onPointer = (event) => {
    // The block also spans the label and value columns: only the plot has a time.
    const rect = blockRows[0].el.plot.getBoundingClientRect();
    const fraction = (event.clientX - rect.left) / (rect.width || 1);
    setHover(fraction >= 0 && fraction <= 1 ? windowEnd - span + fraction * span : null);
  };
  // pointerdown too: a finger that only touches sends no pointermove.
  meteo.addEventListener("pointermove", onPointer);
  meteo.addEventListener("pointerdown", onPointer);
  meteo.addEventListener("pointerleave", () => setHover(null));
  meteo.addEventListener("blur", () => setHover(null));
  meteo.addEventListener("keydown", (event) => {
    if (event.key === "Escape") return setHover(null);
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    const from = hover.time ?? windowEnd;
    setHover(
      Math.min(windowEnd, Math.max(windowEnd - span, from + (direction * span) / KEY_STEPS)),
    );
  });
  return block;
}

/** Builds the meteogram blocks (and their charts) for the configured sensors. */
export function buildMeteograms(container, sensors) {
  const byHours = new Map();
  for (const row of meteogramRows(sensors)) {
    rows.push(row);
    if (!byHours.has(row.hours)) byHours.set(row.hours, []);
    byHours.get(row.hours).push(row);
  }
  for (const [hours, blockRows] of byHours) {
    const block = buildBlock(hours, blockRows);
    blocks.push(block);
    container.append(block.el.root);
    // After the canvases are in the document: Chart.js measures their parent.
    for (const row of blockRows) createRowChart(row.el.canvas, row.members);
  }
  dataListeners.add(refreshMeteograms);
  refreshTimer = setInterval(refreshMeteograms, REFRESH_MS);
  refreshMeteograms();
}

// --- drawing ----------------------------------------------------------------

const percent = (fraction) => `${fraction * 100}%`;

function tickStepHours(hours) {
  if (hours <= 6) return 1;
  if (hours <= 24) return 3;
  if (hours <= 72) return 12;
  return 24 * Math.ceil(hours / 24 / 7);
}

/** Axis labels for a window: [{ fraction, label }], on round local hours. */
export function axisTicks(start, end, hours) {
  const step = tickStepHours(hours);
  const ticks = [];
  const date = new Date(start);
  date.setMinutes(0, 0, 0);
  for (; date.getTime() <= end; date.setTime(date.getTime() + HOUR_MS)) {
    const fraction = (date.getTime() - start) / (end - start);
    if (fraction < TICK_EDGE || fraction > 1 - TICK_EDGE) continue;
    const hour = date.getHours();
    if (step < 24 ? hour % step !== 0 : hour !== 0) continue;
    // Whole days: every (step / 24)-th local midnight.
    const day = Math.round((date.getTime() - date.getTimezoneOffset() * 60000) / (24 * HOUR_MS));
    if (step > 24 && day % (step / 24) !== 0) continue;
    let label = formatTimestamp(date);
    if (step >= 24) label = `${date.getDate()}.${String(date.getMonth() + 1).padStart(2, "0")}`;
    else if (hours > 24) label = `${getPolishDayAbbr(date)} ${label}`;
    ticks.push({ fraction, label });
  }
  return ticks;
}

function drawNights(row, start, end) {
  const spans = nightSpans(start, end).map(([from, to]) => {
    const span = el("div", "row__night");
    span.style.left = percent((from - start) / (end - start));
    span.style.width = percent((to - from) / (end - start));
    return span;
  });
  row.el.nights.replaceChildren(...spans);
  return spans.length > 0;
}

// The window and the sun state, not the hover, decide the axis and the night shading.
function drawScale(block) {
  const end = windowEnd;
  const start = end - block.hours * HOUR_MS;
  const nights = block.rows.map((row) => drawNights(row, start, end)).some(Boolean);
  block.el.note.hidden = !nights;

  const ticks = axisTicks(start, end, block.hours).map(({ fraction, label }) => {
    const tick = el("span", "axis__tick", label);
    tick.style.left = percent(fraction);
    return tick;
  });
  block.el.ticks.replaceChildren(...ticks);
}

function valueText(parameter, value) {
  return value == null ? PLACEHOLDER : num(value, sensorsConfig[parameter].round ?? 1);
}

function drawRow(row) {
  const { start, end } = rowWindow(row);
  const span = end - start;
  const hovered = hover.time != null && hover.time >= start && hover.time <= end;
  const read = (parameter) =>
    hovered
      ? nearestPoint(parameter, hover.time, span * HOVER_TOLERANCE)?.y
      : (latest[parameter]?.value ?? chartPoints[parameter]?.at(-1)?.y);

  row.el.value.textContent = valueText(row.key, read(row.key));
  row.el.unit.textContent = latest[row.key]?.unit ?? sensorsConfig[row.key].unit ?? "";
  row.members.slice(1).forEach((member, i) => {
    row.el.subValues[i].textContent = valueText(member, read(member));
  });

  // Only what the plot shows: a sensor gone quiet keeps points older than the window.
  const points = chartPoints[row.key].filter((p) => p.x >= start && p.x <= end);
  let low = Infinity;
  let high = -Infinity;
  for (const point of points) {
    if (point.y < low) low = point.y;
    if (point.y > high) high = point.y;
  }
  row.el.range.textContent = points.length
    ? `od ${valueText(row.key, low)} do ${valueText(row.key, high)}`
    : "";

  // The dot marks the reading shown on the right: under the crosshair, or the newest one.
  const point = hovered
    ? nearestPoint(row.key, hover.time, span * HOVER_TOLERANCE)
    : (points.at(-1) ?? null);
  const chart = charts[row.key];
  const y = point && chart.scales?.y ? chart.scales.y.getPixelForValue(point.y) : NaN;
  const visible = point != null && Number.isFinite(y);
  row.el.dot.hidden = !visible;
  if (visible) {
    row.el.dot.style.left = percent((point.x - start) / span);
    row.el.dot.style.top = percent(y / (chart.height || 2 * PLOT_PADDING));
  }
  row.el.cross.hidden = !hovered;
  if (hovered) row.el.cross.style.left = percent((hover.time - start) / span);
}

function drawBlock(block) {
  const end = windowEnd;
  const start = end - block.hours * HOUR_MS;
  block.rows.forEach(drawRow);

  let at = "";
  if (hover.time != null && hover.time >= start && hover.time <= end) {
    at = formatMoment(hover.time, end);
  } else {
    const newest = Math.max(
      ...block.rows.map((row) => chartPoints[row.key]?.at(-1)?.x ?? -Infinity),
    );
    if (Number.isFinite(newest)) at = `Ostatni odczyt: ${formatMoment(newest, end)}`;
  }
  // A live region: writing the same text again would be announced again.
  if (block.el.at.textContent !== at) block.el.at.textContent = at;
}

function render() {
  blocks.forEach(drawBlock);
  for (const listener of renderListeners) listener();
}

/** Slides every window to now and redraws (new data, sun times, or the minute timer). */
export function refreshMeteograms() {
  windowEnd = Date.now();
  setChartWindow(windowEnd);
  blocks.forEach(drawScale);
  render();
}

/** Moves the crosshair to `time` (epoch ms), or removes it with null. */
export function setHover(time) {
  hover.time = time;
  render();
}

/** Stores the newest reading of a numeric sensor and shows it. */
export function updateNumeric(parameter, value, unit, timestamp) {
  if (value == null) return;
  latest[parameter] = { value: Number(value), unit, timestamp };
  render();
}

/** The latest reading of `parameter` ({ value, unit, timestamp }), if any. */
export function latestReading(parameter) {
  return latest[parameter];
}

export function resetMeteograms() {
  clearInterval(refreshTimer);
  refreshTimer = null;
  rows.length = 0;
  blocks.length = 0;
  for (const key of Object.keys(latest)) delete latest[key];
  hover.time = null;
  windowEnd = 0;
  renderListeners.clear();
}
