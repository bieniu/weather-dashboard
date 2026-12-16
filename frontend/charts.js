// Chart.js line charts behind the meteogram rows (Chart is the vendored UMD
// global): one chart per row, one dataset per sensor drawn in that row. The
// charts carry no axes, grid or tooltip; meteogram.js draws those in HTML so
// every row shares one time axis and one crosshair.
import { getJson, historyHours, sensorsConfig } from "./api.js";
import { HOUR_MS } from "./format.js";

const CHART_DECIMATION_SAMPLES = 200;
const FILL_ALPHA = "1f"; // hex alpha byte, ~12 % opacity
const EXTRA_LINE_ALPHA = ["b3", "73"]; // 2nd and 3rd line of a row with 3+ lines
const FALLBACK_COLOR = "#7b7693"; // sensors without a `color` in config.yaml
export const PLOT_PADDING = 9; // px above and below the lines

// Row key (the row's first sensor) -> Chart.
export const charts = {};
// Source arrays of chart points, keyed by parameter. Once the decimation
// plugin kicks in, Chart.js replaces `dataset.data` with an accessor to the
// decimated copy, so the real array must be owned here and re-assigned.
export const chartPoints = {};
// Parameter -> { row, index }: the chart and dataset that draw it.
const seriesOf = {};
// Called with the parameter whose points changed (meteogram.js redraws).
export const dataListeners = new Set();

/** `color` with an alpha byte: #rgb or #rrggbb only, anything else is transparent. */
export function withAlpha(color, alpha = FILL_ALPHA) {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color ?? "")?.[1];
  if (!hex) return "transparent";
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
  return `#${full}${alpha}`;
}

function buildChartOptions() {
  return {
    responsive: true,
    maintainAspectRatio: false,
    // The value dot and crosshair are HTML laid over the canvas: an animated
    // line would lag behind them.
    animation: false,
    // Points are stored as { x: epoch ms, y } already sorted by time, so
    // Chart.js can skip parsing and decimate long histories before drawing.
    parsing: false,
    normalized: true,
    events: [], // hover is handled by meteogram.js
    layout: { padding: { top: PLOT_PADDING, bottom: PLOT_PADDING } },
    plugins: {
      legend: { display: false },
      tooltip: { enabled: false },
      decimation: {
        enabled: true,
        algorithm: "lttb",
        samples: CHART_DECIMATION_SAMPLES,
        threshold: 2 * CHART_DECIMATION_SAMPLES, // default would be 4x canvas width
      },
    },
    // Hidden axes leave the whole canvas width to the plot, so a moment maps
    // to the same x in every row. min/max are set by setChartWindow().
    scales: {
      x: { type: "linear", display: false },
      y: { display: false, grace: "5%" },
    },
  };
}

function datasetStyle(color, index, count) {
  const base = { data: [], pointRadius: 0, tension: 0.3, borderColor: color, fill: false };
  if (index === 0) {
    // Only a row with a single line gets the area fill: under several lines it is noise.
    return { ...base, borderWidth: 2, fill: count === 1, backgroundColor: withAlpha(color) };
  }
  if (count === 2) return { ...base, borderWidth: 1.5, borderDash: [4, 4] };
  const alpha = EXTRA_LINE_ALPHA[Math.min(index - 1, EXTRA_LINE_ALPHA.length - 1)];
  return { ...base, borderWidth: 1.5, borderColor: withAlpha(color, alpha) };
}

/** How line `index` of a row with `count` lines is drawn ("solid", "dashed" or "faint"). */
export function lineStyle(index, count) {
  if (index === 0) return "solid";
  return count === 2 ? "dashed" : "faint";
}

/** One chart for a meteogram row; `members` are the sensor keys drawn in it, main one first. */
export function createRowChart(canvas, members) {
  const [row] = members;
  const color = sensorsConfig[row]?.color || FALLBACK_COLOR;
  const datasets = members.map((_, index) => datasetStyle(color, index, members.length));
  members.forEach((parameter, index) => {
    seriesOf[parameter] = { row, index };
    chartPoints[parameter] = datasets[index].data;
  });
  charts[row] = new Chart(canvas.getContext("2d"), {
    type: "line",
    data: { datasets },
    options: buildChartOptions(),
  });
  return charts[row];
}

/** Length of a row's time window in milliseconds. */
export function windowMs(parameter) {
  return historyHours(sensorsConfig[seriesOf[parameter]?.row ?? parameter]) * HOUR_MS;
}

/** Points every chart at the window that ends at `end` (epoch ms) and redraws it. */
export function setChartWindow(end) {
  for (const [row, chart] of Object.entries(charts)) {
    chart.options.scales.x.min = end - windowMs(row);
    chart.options.scales.x.max = end;
    chart.update("none");
  }
}

// Keeps the last `history_hours` of data, measured from the newest point so
// the window is exactly what the backend would return for the same sensor.
export function trimChartData(parameter, data) {
  if (data.length === 0) return;
  const cutoff = data[data.length - 1].x - windowMs(parameter);
  while (data.length && data[0].x < cutoff) data.shift();
}

function setChartData(parameter, data) {
  const { row, index } = seriesOf[parameter];
  chartPoints[parameter] = data;
  charts[row].data.datasets[index].data = data; // through the accessor if decimated
  for (const listener of dataListeners) listener(parameter);
}

/** The point of `parameter` closest in time to `time`, or null when there is none within `tolerance` ms. */
export function nearestPoint(parameter, time, tolerance = Infinity) {
  const data = chartPoints[parameter];
  if (!data?.length) return null;
  let lo = 0;
  let hi = data.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (data[mid].x < time) lo = mid + 1;
    else hi = mid;
  }
  const after = data[lo];
  const before = data[lo - 1] ?? after;
  const point = time - before.x <= after.x - time ? before : after;
  return Math.abs(point.x - time) <= tolerance ? point : null;
}

export function appendChartPoint(parameter, value, timestamp) {
  if (!seriesOf[parameter]) return;
  const data = chartPoints[parameter];
  data.push({ x: Date.parse(timestamp), y: value });
  trimChartData(parameter, data);
  setChartData(parameter, data);
}

export async function loadHistory(parameter) {
  if (!seriesOf[parameter]) return;
  try {
    const hours = windowMs(parameter) / HOUR_MS;
    const history = await getJson(`/history/${parameter}?hours=${hours}`);
    const points = history.map((r) => ({ x: Date.parse(r.timestamp), y: r.value }));
    const newest = points.length > 0 ? points[points.length - 1].x : -Infinity;
    // The WebSocket is open while this request is in flight: keep the live
    // points that are newer than the history instead of overwriting them.
    const live = chartPoints[parameter].filter((p) => p.x > newest);
    const data = points.concat(live);
    trimChartData(parameter, data);
    setChartData(parameter, data);
  } catch (err) {
    console.error(`[History] Error fetching ${parameter}:`, err);
  }
}

/** History for every sensor drawn in a chart (i.e. every numeric sensor). */
export function loadAllHistory() {
  return Promise.all(Object.keys(seriesOf).map(loadHistory));
}

export function resetCharts() {
  for (const store of [charts, chartPoints, seriesOf]) {
    for (const key of Object.keys(store)) delete store[key];
  }
  dataListeners.clear();
}
