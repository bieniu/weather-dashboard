import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { resetState } from "../../frontend/app.js";
import { appendChartPoint } from "../../frontend/charts.js";
import {
  rerenderConditionIcon,
  stripeValues,
  tempColor,
  updateCondition,
  updateText,
} from "../../frontend/hero.js";
import { setSunState } from "../../frontend/icons.js";
import { hover, setHover, updateNumeric } from "../../frontend/meteogram.js";
import { SENSORS, buildDashboard } from "./fixtures.js";

const HOUR = 3600 * 1000;
const NOW = Date.parse("2026-06-23T12:00:00Z");
const ago = (hours) => NOW - hours * HOUR;
const iso = (hours) => new Date(ago(hours)).toISOString();
const $ = (id) => document.getElementById(id);
const text = (id) => $(id).textContent;

beforeEach(() => {
  resetState();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  resetState(); // clears the meteogram refresh while it is still a fake timer
  vi.useRealTimers();
});

describe("temperature colours", () => {
  it.each([
    [-30, "rgb(42, 31, 122)"],
    [-20, "rgb(42, 31, 122)"],
    [0, "rgb(230, 233, 240)"],
    [4, "rgb(239, 224, 178)"],
    [38, "rgb(163, 18, 63)"],
    [50, "rgb(163, 18, 63)"],
  ])("tempColor(%i) is %s", (celsius, color) => {
    expect(tempColor(celsius)).toBe(color);
  });

  it("stripeValues averages the points of each stripe and ignores points outside the window", () => {
    const points = [
      { x: -1, y: 99 },
      { x: 0, y: 1 },
      { x: 5, y: 3 },
      { x: 30, y: 6 },
      { x: 50, y: 10 },
      { x: 100, y: 4 },
      { x: 101, y: 99 },
    ];
    expect(stripeValues(points, 0, 100, 4)).toEqual([2, 6, 10, 4]);
  });

  // 24 stripes: a reading may fill silent stripes up to 2 away (1/12 of the window).
  it.each([
    [
      "interpolates between its neighbours",
      [
        [5, 10],
        [8, 40],
      ],
      { 3: 10, 4: 10, 6: 20, 7: 30, 9: 40, 10: 40 },
    ],
    ["repeats the first reading before it", [[2, 7]], { 0: 7, 1: 7, 3: 7, 4: 7 }],
    ["repeats the last reading after it", [[21, 3]], { 19: 3, 20: 3, 22: 3, 23: 3 }],
    [
      "stays empty in the middle of a long silence",
      [
        [5, 10],
        [11, 40],
      ],
      { 3: 10, 4: 10, 6: 15, 7: 20, 9: 30, 10: 35, 12: 40, 13: 40 },
    ],
  ])("a stripe without a reading %s", (_, readings, expected) => {
    const points = readings.map(([stripe, y]) => ({ x: stripe * 10 + 5, y }));
    const measured = Object.fromEntries(readings);
    const values = stripeValues(points, 0, 240, 24);
    expect(values).toEqual(
      Array.from({ length: 24 }, (_, i) => measured[i] ?? expected[i] ?? null),
    );
  });
});

describe("initHero", () => {
  it("lists the headline's grouped sensors, then the text sensors, as facts", () => {
    buildDashboard();

    expect([...$("hero-meta").children].map((f) => f.textContent)).toEqual([
      "Odczuwalna --",
      "Jakość powietrza --",
    ]);
    expect(text("hero-apparent_temperature")).toBe("--");
    expect(text("hero-air_quality")).toBe("--");
    expect([$("hero-headline").hidden, $("hero-icon").hidden, $("hero-condition").hidden]).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("hides the headline and the condition when no sensor provides them", () => {
    buildDashboard({ air_quality: SENSORS.air_quality });

    expect([$("hero-headline").hidden, $("hero-icon").hidden, $("hero-condition").hidden]).toEqual([
      true,
      true,
      true,
    ]);
    expect(text("hero-meta")).toBe("Jakość powietrza --");
  });

  it("draws the colour scale of the stripes with its ends", () => {
    buildDashboard();

    expect(text("cloth-min")).toBe("−20°");
    expect(text("cloth-max")).toBe("38°");
    const ramp = $("cloth-ramp").style.backgroundImage;
    expect(ramp).toContain("rgb(42, 31, 122)");
    expect(ramp).toContain("rgb(163, 18, 63)");
  });
});

describe("headline", () => {
  beforeEach(() => {
    buildDashboard();
  });

  it("shows the first row's reading with its unit and time", () => {
    updateNumeric("temperature", 21.55, null, iso(0));

    expect(text("hero-value")).toBe("21,6");
    expect(text("hero-unit")).toBe("°C");
    expect(text("hero-updated")).toBe("Zaktualizowano: 12:00:00");
  });

  it("falls back to one decimal and no unit for a sensor configured with a name only", () => {
    resetState();
    buildDashboard({
      uv: { name: "UV", type: "numeric" },
      uv_max: { name: "UV max", type: "numeric", group: "uv" },
    });
    updateNumeric("uv", 3, null, iso(0));
    updateNumeric("uv_max", 5, null, iso(0));

    expect([text("hero-value"), text("hero-unit"), text("hero-uv_max")]).toEqual([
      "3,0",
      "",
      "5,0",
    ]);
    expect([text("uv-value"), text("uv-unit"), text("uv_max-value")]).toEqual(["3,0", "", "5,0"]);
    expect($("row-uv").style.getPropertyValue("--c")).toBe("");
  });

  it.each([
    ["°C", "19,0 °C"],
    [null, "19,0"],
  ])("shows a grouped sensor with unit %s as %s", (unit, expected) => {
    updateNumeric("apparent_temperature", 19, unit, iso(0));
    expect(text("hero-apparent_temperature")).toBe(expected);
  });

  it.each([
    ["Dobra", "Dobra"],
    [null, "—"],
  ])("updateText shows %s as %s", (value, expected) => {
    updateText("air_quality", value);
    expect(text("hero-air_quality")).toBe(expected);
    expect(() => updateText("unknown", value)).not.toThrow();
  });
});

describe("condition", () => {
  it.each([
    ["Słonecznie", "mdi:weather-sunny", "weather_icons/sunny.svg", "Słonecznie"],
    ["cloudy", undefined, "weather_icons/cloudy.svg", "cloudy"],
    ["Dziwnie", "mdi:nope", "weather_icons/not-available.svg", "Dziwnie"],
    [null, "mdi:weather-sunny", "weather_icons/not-available.svg", "—"],
  ])("shows %s (icon %s) with %s", (value, icon, src, label) => {
    buildDashboard();
    updateCondition("condition", value, iso(0), icon);

    expect(text("hero-condition")).toBe(label);
    expect($("hero-icon").getAttribute("src")).toBe(src);
    expect($("hero-icon").alt).toBe(value ?? "");
    expect(text("hero-updated")).toBe("Oczekiwanie na dane..."); // the headline's job
  });

  it("ignores readings of any other sensor", () => {
    buildDashboard();
    updateCondition("air_quality", "Słonecznie", iso(0), "mdi:weather-sunny");
    expect(text("hero-condition")).toBe("");
  });

  it("shows its time when there is no headline value", () => {
    buildDashboard({ condition: SENSORS.condition });
    updateCondition("condition", "Słonecznie", iso(0), "mdi:weather-sunny");
    expect(text("hero-updated")).toBe("Zaktualizowano: 12:00:00");
  });

  it("rerenderConditionIcon switches partly cloudy to the night icon by the sun state", () => {
    buildDashboard();
    rerenderConditionIcon(); // no condition yet: nothing to redraw
    expect($("hero-icon").getAttribute("src")).toBe("weather_icons/not-available.svg");

    updateCondition("condition", "Częściowe zachmurzenie", iso(0), "mdi:weather-partly-cloudy");
    expect($("hero-icon").getAttribute("src")).toBe("weather_icons/partly-cloudy-day.svg");
    setSunState({ value: "below_horizon" });
    rerenderConditionIcon();
    expect($("hero-icon").getAttribute("src")).toBe("weather_icons/partly-cloudy-night.svg");

    updateCondition("condition", "Dziwnie", iso(0), "mdi:nope");
    rerenderConditionIcon();
    expect($("hero-icon").getAttribute("src")).toBe("weather_icons/not-available.svg");
  });
});

describe("temperature stripes", () => {
  const cloth = () => $("cloth");

  it("stay hidden without readings in the window", () => {
    buildDashboard();
    expect(cloth().hidden).toBe(true);
    appendChartPoint("temperature", 2, iso(30));
    expect(cloth().hidden).toBe(true);
  });

  it("stay hidden when the headline is not a temperature", () => {
    buildDashboard({ pressure: SENSORS.pressure });
    appendChartPoint("pressure", 1000, iso(1));
    expect(cloth().hidden).toBe(true);
  });

  it("colour each quarter hour by its temperature and name the extremes", () => {
    buildDashboard();
    appendChartPoint("temperature", -1.5, iso(9));
    appendChartPoint("temperature", 4, iso(3));
    appendChartPoint("temperature", 2, iso(1));

    expect(cloth().hidden).toBe(false);
    const band = $("cloth-band").style.backgroundImage;
    expect(band).toMatch(/^linear-gradient\(90deg, transparent 0% /);
    expect(band).toContain(`${tempColor(-1.5)} 62.5% `); // 03:00 is stripe 60 of 96
    expect(text("cloth-range")).toBe("Najzimniej −1,5° o 03:00, najcieplej 4,0° o 09:00");
    expect(text("cloth-title")).toBe("Temperatura: ostatnie 24 godziny");
    expect($("cloth-pin").hidden).toBe(true);
  });

  it("pin the reading under the crosshair, keeping the tip inside the band", () => {
    buildDashboard();
    appendChartPoint("temperature", 0, iso(23.5));
    appendChartPoint("temperature", 4, iso(3));

    setHover(ago(3) + 10 * 60 * 1000);
    expect($("cloth-pin").hidden).toBe(false);
    expect($("cloth-tip").hidden).toBe(false);
    expect(text("cloth-tip")).toBe("09:10  4,0°");
    expect($("cloth-tip").style.left).toBe($("cloth-pin").style.left);

    setHover(ago(23.5));
    expect($("cloth-pin").style.left).toBe(`${(0.5 / 24) * 100}%`);
    expect($("cloth-tip").style.left).toBe("8%");

    setHover(ago(12)); // no reading within 2 h
    expect($("cloth-pin").hidden).toBe(true);
    expect($("cloth-tip").hidden).toBe(true);
  });

  it.each([["pointermove"], ["pointerdown"]])("a %s moves the crosshair", (type) => {
    buildDashboard();
    const band = $("cloth-band");
    vi.spyOn(band, "getBoundingClientRect").mockReturnValue({ left: 0, width: 200 });

    band.dispatchEvent(new MouseEvent(type, { clientX: 50 }));
    expect(hover.time).toBe(ago(18));
    band.dispatchEvent(new Event("pointerleave"));
    expect(hover.time).toBeNull();
  });
});
