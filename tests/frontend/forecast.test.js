import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { API_BASE } from "../../frontend/api.js";
import { resetState } from "../../frontend/app.js";
import { FORECAST_COLUMNS, loadForecast, updateForecast } from "../../frontend/forecast.js";
import { SENSORS, buildDashboard, jsonResponse } from "./fixtures.js";

const FORECAST_DATA = [
  {
    datetime: "2026-07-22T00:00:00+00:00",
    is_daytime: true,
    condition: "cloudy",
    temperature: 23.1,
    precipitation: 0.0,
    cloud_coverage: 75,
    wind_speed: 15.0,
  },
  {
    datetime: "2026-07-23T00:00:00+00:00",
    is_daytime: false,
    condition: "rainy",
    temperature: -0.4,
    precipitation: 0.1,
    cloud_coverage: 90,
    wind_speed: 27.36,
  },
  {
    datetime: "2026-07-23T00:00:00+00:00",
    is_daytime: true,
    condition: "partlycloudy",
    temperature: 20.2,
    precipitation: 1.6,
    cloud_coverage: 50,
    wind_speed: 17.28,
  },
  {
    datetime: "2026-07-24T00:00:00+00:00",
    is_daytime: false,
    condition: "partlycloudy",
    temperature: -3.9,
    precipitation: 0.6,
    cloud_coverage: 85,
    wind_speed: 24.84,
  },
  {
    datetime: "2026-07-24T00:00:00+00:00",
    is_daytime: true,
    condition: "rainy",
    temperature: 21.7,
    precipitation: 2.0,
    cloud_coverage: 60,
    wind_speed: 18.5,
  },
  {
    datetime: "2026-07-25T00:00:00+00:00",
    is_daytime: false,
    condition: "partlycloudy",
    temperature: 20.3,
    precipitation: 0.0,
    cloud_coverage: 30,
    wind_speed: 16.2,
  },
];

const PARTS = ["day", "part", "temp", "wind", "precip", "cloud"];
const columns = () => [...document.querySelectorAll("#forecast-grid .fc__col")];
const texts = (col) => PARTS.map((part) => col.querySelector(`.fc__${part}`).textContent);
const icon = (col) => col.querySelector(".fc__icon");

beforeEach(() => {
  resetState();
  buildDashboard();
});

describe("initForecast", () => {
  it("shows the section with the sensor's name and placeholder columns", () => {
    expect(document.getElementById("forecast").hidden).toBe(false);
    expect(document.getElementById("forecast-title").textContent).toBe("Prognoza");
    expect(columns()).toHaveLength(FORECAST_COLUMNS);
    for (const col of columns()) {
      expect(texts(col)).toEqual(["--", "--", "--", "--", "--", "--"]);
      expect(icon(col).hidden).toBe(true); // no src yet: a broken-image box otherwise
    }
  });

  it("keeps the section hidden without a forecast sensor", () => {
    resetState();
    document.getElementById("forecast").hidden = false;
    buildDashboard({ temperature: SENSORS.temperature });
    expect(document.getElementById("forecast").hidden).toBe(true);
  });
});

describe("updateForecast", () => {
  it("fills the first five periods, night ones on a darker ground", () => {
    updateForecast(FORECAST_DATA, "2026-07-22T12:00:00Z");

    expect(columns().map(texts)).toEqual([
      ["śro", "dzień", "23°", "wiatr 15 km/h", "opad 0 mm", "chmury 75%"],
      ["czw", "noc", "0°", "wiatr 27 km/h", "opad 0 mm", "chmury 90%"],
      ["czw", "dzień", "20°", "wiatr 17 km/h", "opad 2 mm", "chmury 50%"],
      ["pią", "noc", "−4°", "wiatr 25 km/h", "opad 1 mm", "chmury 85%"],
      ["pią", "dzień", "22°", "wiatr 19 km/h", "opad 2 mm", "chmury 60%"],
    ]);
    expect(columns().map((col) => col.classList.contains("fc__col--night"))).toEqual([
      false,
      true,
      false,
      true,
      false,
    ]);
    expect(columns().map((col) => icon(col).getAttribute("src"))).toEqual([
      "weather_icons/cloudy.svg",
      "weather_icons/rainy.svg",
      "weather_icons/partly-cloudy-day.svg",
      "weather_icons/partly-cloudy-night.svg",
      "weather_icons/rainy.svg",
    ]);
    expect(icon(columns()[0]).hidden).toBe(false);
    expect(icon(columns()[0]).alt).toBe("");
    expect(document.getElementById("forecast-updated").textContent).toBe(
      "Zaktualizowano: 12:00:00",
    );
  });

  it("resets the remaining columns when fewer periods arrive", () => {
    updateForecast(FORECAST_DATA, "2026-07-22T12:00:00Z");
    updateForecast(FORECAST_DATA.slice(0, 2), "2026-07-22T13:00:00Z");

    const [, second, third] = columns();
    expect(texts(second)[0]).toBe("czw");
    expect(texts(third)).toEqual(["--", "--", "--", "--", "--", "--"]);
    expect(third.classList.contains("fc__col--night")).toBe(false);
    expect(icon(third).hidden).toBe(true);
    expect(icon(third).alt).toBe("");
  });

  it("shows -- for missing values and hides an unknown condition's icon", () => {
    updateForecast(
      [{ ...FORECAST_DATA[0], condition: "nope", temperature: null, wind_speed: undefined }],
      "2026-07-22T12:00:00Z",
    );
    const [first] = columns();
    expect(texts(first)).toEqual(["śro", "dzień", "--", "--", "opad 0 mm", "chmury 75%"]);
    expect(icon(first).hidden).toBe(true);
  });

  it("ignores anything but a list", () => {
    updateForecast("not-an-array", "2026-07-22T12:00:00Z");
    expect(texts(columns()[0])[0]).toBe("--");
    expect(document.getElementById("forecast-updated").textContent).toBe("Oczekiwanie na dane...");
  });
});

describe("loadForecast", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("fetches the forecast and shows it with the server's timestamp", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse({ forecast: FORECAST_DATA, timestamp: "2026-07-22T14:00:00Z" }),
        ),
    );

    await loadForecast();

    expect(fetch).toHaveBeenCalledWith(`${API_BASE}/forecast`);
    expect(texts(columns()[0])[0]).toBe("śro");
    expect(document.getElementById("forecast-updated").textContent).toBe(
      "Zaktualizowano: 14:00:00",
    );
  });

  it("falls back to now without a server timestamp", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-22T15:30:00Z"));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ forecast: FORECAST_DATA })));

    await loadForecast();

    expect(document.getElementById("forecast-updated").textContent).toBe(
      "Zaktualizowano: 15:30:00",
    );
  });

  it.each([
    ["an empty forecast", SENSORS, { forecast: [], timestamp: null }],
    ["no forecast sensor", { temperature: SENSORS.temperature }, { forecast: FORECAST_DATA }],
  ])("changes nothing for %s", async (_case, sensors, body) => {
    resetState();
    buildDashboard(sensors);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(body)));

    await loadForecast();

    expect(document.getElementById("forecast-updated").textContent).toBe("Oczekiwanie na dane...");
    expect(console.error).not.toHaveBeenCalled();
  });

  it("logs an HTTP error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    await loadForecast();
    expect(console.error).toHaveBeenCalledWith(
      "[Forecast] Error loading forecast:",
      expect.any(Error),
    );
  });
});
