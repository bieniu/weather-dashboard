import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { API_BASE, HISTORY_HOURS, sensorsConfig } from "../../frontend/api.js";
import { resetState } from "../../frontend/app.js";
import {
  appendChartPoint,
  chartPoints,
  charts,
  createRowChart,
  dataListeners,
  lineStyle,
  loadAllHistory,
  loadHistory,
  nearestPoint,
  setChartWindow,
  trimChartData,
  windowMs,
  withAlpha,
} from "../../frontend/charts.js";
import { SENSORS, jsonResponse } from "./fixtures.js";

const HOUR = 3600 * 1000;

beforeEach(() => {
  resetState();
  Object.assign(sensorsConfig, structuredClone(SENSORS));
});

const rowChart = (members) => createRowChart(document.createElement("canvas"), members);

describe("createRowChart", () => {
  it("draws a single sensor as one filled line in its colour, with no axes, tooltip or events", () => {
    const chart = rowChart(["pressure"]);

    const config = Chart.mock.calls.at(-1)[1];
    expect(charts.pressure).toBe(chart);
    expect(config.type).toBe("line");
    expect(config.data.datasets).toHaveLength(1);
    expect(config.data.datasets[0]).toMatchObject({
      borderColor: "#12946A",
      backgroundColor: "#12946A1f",
      borderWidth: 2,
      fill: true,
      pointRadius: 0,
    });
    const { options } = config;
    expect(options).toMatchObject({ parsing: false, normalized: true, animation: false });
    expect(options.events).toEqual([]);
    expect(options.plugins.tooltip.enabled).toBe(false);
    expect(options.plugins.legend.display).toBe(false);
    expect(options.plugins.decimation).toMatchObject({
      enabled: true,
      algorithm: "lttb",
      threshold: 400,
    });
    expect(options.scales.x).toEqual({ type: "linear", display: false });
    expect(options.scales.y.display).toBe(false);
  });

  it("draws a second member dashed and without the area fill", () => {
    rowChart(["temperature", "apparent_temperature"]);

    const [main, extra] = Chart.mock.calls.at(-1)[1].data.datasets;
    expect(main.fill).toBe(false);
    expect(extra).toMatchObject({ borderColor: "#E85D0C", borderDash: [4, 4], fill: false });
    expect(chartPoints.apparent_temperature).toBe(extra.data);
  });

  it("draws the extra lines of a three-line row fainter instead of dashed", () => {
    sensorsConfig.pm25 = { name: "PM2.5", type: "numeric", color: "#B98900" };
    rowChart(["pm25", "pm1", "pm10"]);

    const [, second, third] = Chart.mock.calls.at(-1)[1].data.datasets;
    expect(second.borderColor).toBe("#B98900b3");
    expect(third.borderColor).toBe("#B9890073");
    expect(second.borderDash).toBeUndefined();
  });

  it("falls back to a neutral colour for sensors without one", () => {
    sensorsConfig.uv = { name: "UV", type: "numeric" };
    rowChart(["uv"]);
    expect(Chart.mock.calls.at(-1)[1].data.datasets[0].borderColor).toBe("#7b7693");
  });

  it.each([
    [0, 1, "solid"],
    [0, 3, "solid"],
    [1, 2, "dashed"],
    [1, 3, "faint"],
    [2, 3, "faint"],
  ])("lineStyle(%i, %i) is %s", (index, count, style) => {
    expect(lineStyle(index, count)).toBe(style);
  });

  it.each([
    ["#E53935", undefined, "#E539351f"],
    ["#abc", "73", "#aabbcc73"],
    ["rgb(1, 2, 3)", undefined, "transparent"],
    ["#12345", undefined, "transparent"],
    [undefined, undefined, "transparent"],
  ])("withAlpha(%s, %s) is %s", (color, alpha, expected) => {
    expect(withAlpha(color, alpha)).toBe(expected);
  });
});

describe("chart window", () => {
  it("windowMs of a grouped sensor is its row's window", () => {
    sensorsConfig.apparent_temperature.history_hours = 1; // ignored: drawn in the temperature row
    rowChart(["temperature", "apparent_temperature"]);
    expect(windowMs("apparent_temperature")).toBe(HISTORY_HOURS * HOUR);
    expect(windowMs("water_level")).toBe(720 * HOUR);
  });

  it("setChartWindow points every chart at its own window ending at `end`", () => {
    const temperature = rowChart(["temperature"]);
    const water = rowChart(["water_level"]);
    const end = Date.parse("2026-06-23T12:00:00Z");

    setChartWindow(end);

    expect(temperature.options.scales.x).toMatchObject({ min: end - 24 * HOUR, max: end });
    expect(water.options.scales.x).toMatchObject({ min: end - 720 * HOUR, max: end });
    expect(temperature.update).toHaveBeenCalledExactlyOnceWith("none");
  });
});

describe("chart data", () => {
  it("appendChartPoint stores epoch milliseconds, drops points older than the window and notifies", () => {
    const chart = rowChart(["temperature"]);
    const listener = vi.fn();
    dataListeners.add(listener);
    const t0 = Date.parse("2025-06-24T00:00:00Z");
    chartPoints.temperature.push({ x: t0, y: 1 }, { x: t0 + 2 * HOUR, y: 2 });

    appendChartPoint("temperature", 3, new Date(t0 + (HISTORY_HOURS + 1) * HOUR).toISOString());

    expect(chartPoints.temperature).toEqual([
      { x: t0 + 2 * HOUR, y: 2 },
      { x: t0 + 25 * HOUR, y: 3 },
    ]);
    expect(chart.data.datasets[0].data).toBe(chartPoints.temperature);
    expect(listener).toHaveBeenCalledExactlyOnceWith("temperature");
  });

  it("appendChartPoint adds a grouped sensor to its own dataset of the row", () => {
    const chart = rowChart(["temperature", "apparent_temperature"]);
    appendChartPoint("apparent_temperature", 19, "2025-06-24T14:30:00Z");
    expect(chart.data.datasets[1].data).toEqual([{ x: Date.parse("2025-06-24T14:30:00Z"), y: 19 }]);
    expect(chart.data.datasets[0].data).toEqual([]);
  });

  it("appendChartPoint does nothing for a parameter without a chart", () => {
    const listener = vi.fn();
    dataListeners.add(listener);
    appendChartPoint("condition", 42, "2025-06-24T15:00:00Z");
    expect(chartPoints).toEqual({});
    expect(listener).not.toHaveBeenCalled();
  });

  it("keeps appending to the source array after the decimation plugin swaps dataset.data", () => {
    const chart = rowChart(["temperature"]);
    // Emulates Chart.js: once decimated, `data` reads the decimated view and writes go to `_data`.
    const source = chartPoints.temperature;
    source.push({ x: 1, y: 1 });
    const ds = {
      _data: source,
      _decimated: [{ x: 1, y: 1 }],
      get data() {
        return this._decimated;
      },
      set data(value) {
        this._data = value;
      },
    };
    chart.data.datasets[0] = ds;

    appendChartPoint("temperature", 2, new Date(2).toISOString());

    expect(source.map((p) => p.y)).toEqual([1, 2]);
    expect(ds._data).toBe(source);
    expect(ds._decimated).toHaveLength(1); // the view is left to the plugin
  });

  it("trimChartData honours the sensor's own history_hours", () => {
    sensorsConfig.water_level.history_hours = 1;
    const t0 = Date.parse("2025-06-24T00:00:00Z");
    const data = [
      { x: t0, y: 1 },
      { x: t0 + 30 * 60 * 1000, y: 2 },
      { x: t0 + 61 * 60 * 1000, y: 3 },
    ];

    trimChartData("water_level", data);
    trimChartData("water_level", []);

    expect(data.map((p) => p.y)).toEqual([2, 3]);
  });

  it.each([
    [0, Infinity, 0],
    [-50, Infinity, 0],
    [40, Infinity, 0],
    [50, Infinity, 0],
    [60, Infinity, 100],
    [140, Infinity, 100],
    [500, Infinity, 300],
    [170, 25, null],
    [190, 25, 200],
  ])("nearestPoint at %i (tolerance %s) is the point at %s", (time, tolerance, expected) => {
    rowChart(["temperature"]);
    chartPoints.temperature.push(
      { x: 0, y: 1 },
      { x: 100, y: 2 },
      { x: 200, y: 3 },
      { x: 300, y: 4 },
    );
    expect(nearestPoint("temperature", time, tolerance)?.x ?? null).toBe(expected);
  });

  it("nearestPoint is null without points", () => {
    rowChart(["temperature"]);
    expect(nearestPoint("temperature", 0)).toBeNull();
    expect(nearestPoint("condition", 0)).toBeNull();
  });
});

describe("loadHistory", () => {
  beforeEach(() => {
    rowChart(["temperature", "apparent_temperature"]);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const history = [
    { timestamp: "2025-06-24T13:00:00Z", value: 22.0, unit: "°C" },
    { timestamp: "2025-06-24T14:00:00Z", value: 23.0, unit: "°C" },
  ];

  it("fetches history and populates chart data on success", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(history)));

    await loadHistory("temperature");

    expect(fetch).toHaveBeenCalledWith(`${API_BASE}/history/temperature?hours=${HISTORY_HOURS}`);
    expect(charts.temperature.data.datasets[0].data).toEqual([
      { x: Date.parse("2025-06-24T13:00:00Z"), y: 22 },
      { x: Date.parse("2025-06-24T14:00:00Z"), y: 23 },
    ]);
  });

  it("keeps live points newer than the history that arrived while loading", async () => {
    chartPoints.temperature.push(
      { x: Date.parse("2025-06-24T13:30:00Z"), y: 99 }, // covered by history: dropped
      { x: Date.parse("2025-06-24T14:05:00Z"), y: 24.0 }, // newer than history: kept
    );
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(history)));

    await loadHistory("temperature");

    expect(chartPoints.temperature.map((p) => p.y)).toEqual([22.0, 23.0, 24.0]);
  });

  it("merges live points from the source array, not the decimated view", async () => {
    const source = [{ x: Date.parse("2025-06-24T14:05:00Z"), y: 24.0 }];
    const ds = {
      _data: source,
      _decimated: [],
      get data() {
        return this._decimated;
      },
      set data(value) {
        this._data = value;
      },
    };
    charts.temperature.data.datasets[0] = ds;
    chartPoints.temperature = source;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(history.slice(1))));

    await loadHistory("temperature");

    expect(ds._data.map((p) => p.y)).toEqual([23.0, 24.0]);
    expect(chartPoints.temperature).toBe(ds._data);
  });

  it("does nothing for sensors without a chart", async () => {
    vi.stubGlobal("fetch", vi.fn());
    await loadHistory("forecast");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("logs error on HTTP failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    await loadHistory("temperature");
    expect(console.error).toHaveBeenCalledWith(
      "[History] Error fetching temperature:",
      expect.any(Error),
    );
  });

  it("handles empty history gracefully", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse([])));
    await loadHistory("temperature");
    expect(chartPoints.temperature).toEqual([]);
  });

  it("loadAllHistory fetches every charted sensor over its row's window", async () => {
    rowChart(["water_level"]);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse([])));

    await loadAllHistory();

    expect(fetch.mock.calls.map((c) => c[0]).sort()).toEqual([
      `${API_BASE}/history/apparent_temperature?hours=24`,
      `${API_BASE}/history/temperature?hours=24`,
      `${API_BASE}/history/water_level?hours=720`,
    ]);
  });
});
