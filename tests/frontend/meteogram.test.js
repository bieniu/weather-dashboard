import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { resetState } from "../../frontend/app.js";
import { appendChartPoint, charts } from "../../frontend/charts.js";
import { setSunState } from "../../frontend/icons.js";
import {
  axisTicks,
  buildMeteograms,
  hover,
  latestReading,
  meteogramRows,
  refreshMeteograms,
  renderListeners,
  setHover,
  updateNumeric,
} from "../../frontend/meteogram.js";
import { SENSORS, buildDashboard } from "./fixtures.js";

const HOUR = 3600 * 1000;
const NOW = Date.parse("2026-06-23T12:00:00Z");
const ago = (hours) => NOW - hours * HOUR;
const iso = (hours) => new Date(ago(hours)).toISOString();
const $ = (id) => document.getElementById(id);
const text = (id) => $(id).textContent;
const percent = (fraction) => `${fraction * 100}%`;

beforeEach(() => {
  resetState();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  resetState(); // clears the refresh interval while it is still a fake timer
  vi.useRealTimers();
});

describe("meteogramRows", () => {
  it("makes a row per ungrouped numeric sensor, with its grouped sensors as extra members", () => {
    expect(meteogramRows(SENSORS)).toEqual([
      { key: "temperature", hours: 24, members: ["temperature", "apparent_temperature"] },
      { key: "pressure", hours: 24, members: ["pressure"] },
      { key: "water_level", hours: 720, members: ["water_level"] },
    ]);
  });

  it("treats an unknown sensor type as numeric", () => {
    expect(meteogramRows({ uv: { name: "UV", type: "uv" } })).toEqual([
      { key: "uv", hours: 24, members: ["uv"] },
    ]);
  });
});

describe("buildMeteograms", () => {
  it("puts rows with a different history_hours into a block of their own", () => {
    buildDashboard();

    const blocks = [...$("meteograms").querySelectorAll(".meteo-block")];
    expect(blocks.map((b) => b.querySelector("h2").textContent)).toEqual([
      "Ostatnie 24 godziny",
      "Ostatnich 720 godzin",
    ]);
    expect(blocks.map((b) => [...b.querySelectorAll(".row")].map((r) => r.id))).toEqual([
      ["row-temperature", "row-pressure"],
      ["row-water_level"],
    ]);
    expect(Chart).toHaveBeenCalledTimes(3);
    expect(Object.keys(charts)).toEqual(["temperature", "pressure", "water_level"]);
  });

  it("builds a row with its colour, label, chart, value and one sub value per grouped sensor", () => {
    buildDashboard();

    const row = $("row-temperature");
    expect(row.style.getPropertyValue("--c")).toBe("#E85D0C");
    expect(row.querySelector(".row__name").textContent).toBe("Temperatura");
    expect($("chart-temperature").getAttribute("aria-label")).toBe(
      "Temperatura, wykres: Ostatnie 24 godziny",
    );
    expect(text("temperature-value")).toBe("--");
    expect(text("temperature-unit")).toBe("°C");
    expect(text("temperature-sub")).toBe("Odczuwalna --");
    expect(row.querySelector(".row__key").className).toBe("row__key row__key--dashed");
    expect($("pressure-sub").children).toHaveLength(0);
  });

  it("marks the extra lines of a three-line row as faint, the third one fainter", () => {
    buildDashboard({
      pm25: { name: "PM2.5", type: "numeric", color: "#B98900" },
      pm1: { name: "PM1", type: "numeric", group: "pm25" },
      pm10: { name: "PM10", type: "numeric", group: "pm25" },
    });

    expect([...$("pm25-sub").querySelectorAll(".row__key")].map((k) => k.className)).toEqual([
      "row__key row__key--faint",
      "row__key row__key--faint row__key--fainter",
    ]);
  });

  it("never interpolates config strings as HTML", () => {
    const name = '<img src=x onerror="alert(1)">';
    buildDashboard({ temperature: { name, type: "numeric", unit: "<b>°C</b>" } });

    expect($("meteograms").querySelector("img, b")).toBeNull();
    expect($("row-temperature").querySelector(".row__name").textContent).toBe(name);
    expect(text("temperature-unit")).toBe("<b>°C</b>");
  });
});

describe("meteogram values", () => {
  beforeEach(() => {
    buildDashboard();
  });

  it.each([
    ["temperature", -3.24, "temperature-value", "−3,2"],
    ["temperature", -0.04, "temperature-value", "0,0"],
    ["pressure", 1013.4, "pressure-value", "1013"],
    ["apparent_temperature", "19", "apparent_temperature-value", "19,0"],
  ])("shows %s = %s in #%s as %s", (parameter, value, id, expected) => {
    updateNumeric(parameter, value, "°C", iso(0));
    expect(text(id)).toBe(expected);
    expect(latestReading(parameter)).toEqual({
      value: Number(value),
      unit: "°C",
      timestamp: iso(0),
    });
  });

  it.each([
    ["mbar", "mbar"],
    [null, "hPa"],
  ])("shows the reading's unit %s, else the configured one (%s)", (unit, expected) => {
    updateNumeric("pressure", 1000, unit, iso(0));
    expect(text("pressure-unit")).toBe(expected);
  });

  it("shows the newest chart point, its range and its time until a reading arrives", () => {
    expect(text("temperature-value")).toBe("--");
    expect($("row-temperature").querySelector(".row__range").textContent).toBe("");
    expect($("meteograms").querySelector(".section__at").textContent).toBe("");

    appendChartPoint("temperature", 2, iso(3));
    appendChartPoint("temperature", -1.5, iso(2));
    appendChartPoint("temperature", 4, iso(1));

    expect(text("temperature-value")).toBe("4,0");
    expect($("row-temperature").querySelector(".row__range").textContent).toBe("od −1,5 do 4,0");
    expect($("meteograms").querySelector(".section__at").textContent).toBe(
      "Ostatni odczyt: Dziś, 11:00",
    );
  });

  it("marks the newest point with a dot at its place on the chart", () => {
    appendChartPoint("temperature", 2, iso(6));
    const dot = $("row-temperature").querySelector(".row__dot");
    expect(dot.hidden).toBe(true); // the chart has no scales before its first draw

    charts.temperature.scales = { y: { getPixelForValue: (value) => value * 25 } };
    charts.temperature.height = 200;
    refreshMeteograms();

    expect(dot.hidden).toBe(false);
    expect(dot.style.left).toBe("75%");
    expect(dot.style.top).toBe("25%");
  });

  it("hides the dot when the newest point is older than the window", () => {
    charts.temperature.scales = { y: { getPixelForValue: () => 10 } };
    appendChartPoint("temperature", 2, iso(30));
    expect($("row-temperature").querySelector(".row__dot").hidden).toBe(true);
    expect(text("temperature-value")).toBe("2,0");
  });

  it("shades the nights in every row and explains the shading", () => {
    const note = $("meteograms").querySelector(".meteo__note");
    expect(note.hidden).toBe(true);

    setSunState({ value: "above_horizon", sunset: iso(-7), sunrise: iso(-15) }); // 19:00, 03:00
    refreshMeteograms();

    const nights = [...$("row-temperature").querySelectorAll(".row__night")];
    expect(nights.map((n) => [n.style.left, n.style.width])).toEqual([
      [percent(7 / 24), percent(8 / 24)],
    ]);
    expect($("row-pressure").querySelectorAll(".row__night")).toHaveLength(1);
    expect($("row-water_level").querySelectorAll(".row__night")).toHaveLength(30);
    expect(note.hidden).toBe(false);
  });

  it("leaves the axis ticks and the night shading alone while the pointer moves", () => {
    setSunState({ value: "above_horizon", sunset: iso(-7), sunrise: iso(-15) });
    refreshMeteograms();
    const drawn = () => [
      ...$("meteograms").querySelectorAll(".axis__tick"),
      ...$("meteograms").querySelectorAll(".row__night"),
    ];
    const before = drawn();
    expect(before.length).toBeGreaterThan(0);

    setHover(ago(5));
    updateNumeric("temperature", 7, "°C", iso(0));
    setHover(null);

    expect(drawn()).toEqual(before);
    drawn().forEach((node, i) => expect(node).toBe(before[i]));
  });

  it("slides the window every minute even without new readings", () => {
    expect(charts.temperature.options.scales.x).toMatchObject({ min: ago(24), max: NOW });
    vi.advanceTimersByTime(60000);
    expect(charts.temperature.options.scales.x).toMatchObject({
      min: ago(24) + 60000,
      max: NOW + 60000,
    });
  });

  it("calls the render listeners after every redraw", () => {
    const listener = vi.fn();
    renderListeners.add(listener);
    updateNumeric("pressure", 1000, "hPa", iso(0));
    setHover(null);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe("meteogram hover", () => {
  beforeEach(() => {
    buildDashboard();
    appendChartPoint("temperature", 1, iso(3));
    appendChartPoint("temperature", 2, iso(2));
    appendChartPoint("temperature", 3, iso(1));
    appendChartPoint("apparent_temperature", 0, iso(2));
    appendChartPoint("water_level", 120, iso(100));
    appendChartPoint("water_level", 130, iso(1));
  });

  const block = (index) => $("meteograms").querySelectorAll(".meteo")[index];
  const cross = (key) => $(`row-${key}`).querySelector(".row__cross");

  it("reads every row of a block at the moment under the crosshair", () => {
    const time = ago(2) + 5 * 60 * 1000;
    setHover(time);

    expect(text("temperature-value")).toBe("2,0");
    expect(text("apparent_temperature-value")).toBe("0,0");
    expect(cross("temperature").hidden).toBe(false);
    expect(cross("temperature").style.left).toBe(percent((time - ago(24)) / (24 * HOUR)));
    expect($("meteograms").querySelector(".section__at").textContent).toBe("Dziś, 10:05");
  });

  it("shows -- where no reading is close enough to the crosshair", () => {
    setHover(ago(6)); // 3 h from the nearest reading, tolerance is 1/12 of 24 h
    expect(text("temperature-value")).toBe("--");
    expect(text("pressure-value")).toBe("--");
  });

  it("leaves a block alone while the crosshair is outside its window", () => {
    setHover(ago(100));
    expect(cross("temperature").hidden).toBe(true);
    expect(text("temperature-value")).toBe("3,0");
    expect(cross("water_level").hidden).toBe(false);
    expect(text("water_level-value")).toBe("120");
  });

  it("goes back to the newest values when the hover ends", () => {
    setHover(ago(2));
    setHover(null);
    expect(text("temperature-value")).toBe("3,0");
    expect(cross("temperature").hidden).toBe(true);
    expect($("meteograms").querySelector(".section__at").textContent).toBe(
      "Ostatni odczyt: Dziś, 11:00",
    );
  });

  it.each([
    ["pointermove", 300, 12],
    ["pointerdown", 300, 12],
    ["pointermove", 100, 24],
    ["pointermove", 500, 0],
  ])("a %s at x = %i hovers %i h ago", (type, clientX, hours) => {
    vi.spyOn(
      $("row-temperature").querySelector(".row__plot"),
      "getBoundingClientRect",
    ).mockReturnValue({ left: 100, width: 400 });
    block(0).dispatchEvent(new MouseEvent(type, { clientX }));
    expect(hover.time).toBe(ago(hours));
  });

  it.each([[0], [1000]])(
    "a pointer at x = %i, outside the plot, removes the crosshair",
    (clientX) => {
      setHover(ago(2));
      vi.spyOn(
        $("row-temperature").querySelector(".row__plot"),
        "getBoundingClientRect",
      ).mockReturnValue({ left: 100, width: 400 });
      block(0).dispatchEvent(new MouseEvent("pointermove", { clientX }));
      expect(hover.time).toBeNull();
    },
  );

  it.each([["pointerleave"], ["blur"]])("%s removes the crosshair", (type) => {
    setHover(ago(2));
    block(0).dispatchEvent(new Event(type));
    expect(hover.time).toBeNull();
  });

  it("moves the crosshair with the arrow keys within the window, Escape removes it", () => {
    const key = (name) => {
      const event = new KeyboardEvent("keydown", { key: name, cancelable: true });
      block(0).dispatchEvent(event);
      return event.defaultPrevented;
    };

    expect(key("ArrowLeft")).toBe(true);
    expect(hover.time).toBe(NOW - 15 * 60 * 1000); // 1/96 of 24 h
    key("ArrowRight");
    key("ArrowRight");
    expect(hover.time).toBe(NOW);
    setHover(ago(24));
    key("ArrowLeft");
    expect(hover.time).toBe(ago(24));
    expect(key("a")).toBe(false);
    expect(hover.time).toBe(ago(24));
    key("Escape");
    expect(hover.time).toBeNull();
  });
});

describe("updateNumeric", () => {
  it("ignores a reading without a value", () => {
    buildDashboard({ temperature: SENSORS.temperature });
    updateNumeric("temperature", null, "°C", iso(0));
    expect(latestReading("temperature")).toBeUndefined();
    expect(text("temperature-value")).toBe("--");
  });
});

describe("axisTicks", () => {
  it.each([
    [
      "2026-06-22T12:00:00Z",
      "2026-06-23T12:00:00Z",
      24,
      ["15:00", "18:00", "21:00", "00:00", "03:00", "06:00", "09:00"],
    ],
    ["2026-06-23T10:00:00Z", "2026-06-23T12:00:00Z", 2, ["11:00"]],
    ["2026-06-21T12:00:00Z", "2026-06-23T12:00:00Z", 48, ["pon 00:00", "pon 12:00", "wto 00:00"]],
    [
      "2026-05-24T12:00:00Z",
      "2026-06-23T12:00:00Z",
      720,
      ["27.05", "1.06", "6.06", "11.06", "16.06", "21.06"],
    ],
  ])("labels %s to %s (%i h)", (start, end, hours, labels) => {
    const ticks = axisTicks(Date.parse(start), Date.parse(end), hours);
    expect(ticks.map((t) => t.label)).toEqual(labels);
    expect(ticks.every((t) => t.fraction >= 0.04 && t.fraction <= 0.96)).toBe(true);
  });

  it("draws the ticks of each block on its axis", () => {
    buildMeteograms($("meteograms"), {}); // no rows: nothing to draw
    expect($("meteograms").children).toHaveLength(0);
    resetState();

    buildDashboard();
    const ticks = [...$("meteograms").querySelector(".axis__ticks").children];
    expect(ticks.map((t) => t.textContent)).toEqual(
      axisTicks(ago(24), NOW, 24).map((t) => t.label),
    );
    expect(ticks[0].style.left).toBe(percent(3 / 24));
  });
});
