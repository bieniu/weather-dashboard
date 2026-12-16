import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  API_BASE,
  HISTORY_HOURS,
  getJson,
  isNumeric,
  keyForType,
  loadSensors,
  sensorsConfig,
} from "../../frontend/api.js";
import {
  ALERT_GREEN_ICON,
  ALERT_ICONS,
  alerts,
  handleAlertUpdate,
  hideAlertCard,
  loadAlerts,
  requestNotificationPermission,
  scheduleAlertCheck,
  sendAlertNotification,
  showAlertCard,
  toAlert,
  updateAlertVisibility,
} from "../../frontend/alerts.js";
import { init, initAnalytics, registerServiceWorker, resetState } from "../../frontend/app.js";
import { chartPoints, charts } from "../../frontend/charts.js";
import {
  formatMoment,
  formatTimestamp,
  formatUpdated,
  getPolishDayAbbr,
  lastHoursHeading,
  num,
} from "../../frontend/format.js";
import { getConditionSvgPath, nightSpans, setSunState, sunState } from "../../frontend/icons.js";
import { latestReading } from "../../frontend/meteogram.js";
import {
  applySunState,
  loadCurrent,
  loadSunState,
  updateReading,
} from "../../frontend/readings.js";
import { THEME_STORAGE_KEY, initThemeToggle } from "../../frontend/theme.js";
import { connectWebSocket, reconnectNow, wsState } from "../../frontend/ws.js";
import { SENSORS, buildDashboard, jsonResponse } from "./fixtures.js";

beforeEach(() => {
  resetState();
});

const $ = (id) => document.getElementById(id);
const HOUR = 3600 * 1000;

describe("format", () => {
  it("formatTimestamp returns Polish HH:MM format", () => {
    expect(formatTimestamp("2025-06-24T14:30:00Z")).toBe("14:30");
    expect(formatTimestamp(Date.parse("2025-06-24T14:30:00Z"))).toBe("14:30");
  });

  it("formatUpdated returns Polish updated string", () => {
    expect(formatUpdated("2025-06-24T14:30:00Z")).toBe("Zaktualizowano: 14:30:00");
  });

  it.each([
    ["2026-12-16T06:40:00Z", "Dziś, 06:40"],
    ["2026-12-16T00:00:00Z", "Dziś, 00:00"],
    ["2026-12-15T18:40:00Z", "Wczoraj, 18:40"],
    ["2026-12-14T06:40:00Z", "14 grudnia, 06:40"],
    ["2026-07-01T06:40:00Z", "1 lipca, 06:40"],
  ])("formatMoment(%s) is %s", (value, expected) => {
    expect(formatMoment(Date.parse(value), Date.parse("2026-12-16T21:00:00Z"))).toBe(expected);
  });

  it.each([
    [3.14159, 2, "3,14"],
    [21.55, 1, "21,6"],
    [-3.24, 1, "−3,2"],
    [-20, 0, "−20"],
    [-0.04, 1, "0,0"],
    [-0.4, 0, "0"],
    [1013, 0, "1013"],
    ["7", 1, "7,0"],
  ])("num(%s, %i) is %s", (value, decimals, expected) => {
    expect(num(value, decimals)).toBe(expected);
  });

  it.each([
    [1, "Ostatnia godzina"],
    [2, "Ostatnie 2 godziny"],
    [5, "Ostatnich 5 godzin"],
    [12, "Ostatnich 12 godzin"],
    [22, "Ostatnie 22 godziny"],
    [24, "Ostatnie 24 godziny"],
    [48, "Ostatnich 48 godzin"],
    [112, "Ostatnich 112 godzin"],
    [720, "Ostatnich 720 godzin"],
  ])("lastHoursHeading(%i) is %s", (hours, expected) => {
    expect(lastHoursHeading(hours)).toBe(expected);
  });

  it.each([
    ["2026-07-20", "pon"],
    ["2026-07-21", "wto"],
    ["2026-07-22", "śro"],
    ["2026-07-23", "czw"],
    ["2026-07-24", "pią"],
    ["2026-07-25", "sob"],
    ["2026-07-26", "nie"],
  ])("getPolishDayAbbr(%s) is %s", (date, expected) => {
    expect(getPolishDayAbbr(new Date(date))).toBe(expected);
  });
});

describe("icons", () => {
  it("getConditionSvgPath resolves known mdi icon", () => {
    expect(getConditionSvgPath("mdi:weather-sunny")).toBe("weather_icons/sunny.svg");
  });

  it.each([
    [null, "2025-06-24T12:00:00", "partly-cloudy-day"],
    [null, "2025-06-24T22:00:00", "partly-cloudy-night"],
    [null, "2025-06-24T06:00:00", "partly-cloudy-day"],
    [null, "2025-06-24T20:00:00", "partly-cloudy-night"],
    ["above_horizon", "2025-06-24T22:00:00", "partly-cloudy-day"],
    ["below_horizon", "2025-06-24T12:00:00", "partly-cloudy-night"],
  ])("getConditionSvgPath picks partly cloudy by sun state %s at %s", (sun, now, icon) => {
    sunState.value = sun;
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    expect(getConditionSvgPath("mdi:weather-partly-cloudy")).toBe(`weather_icons/${icon}.svg`);
    vi.useRealTimers();
  });

  it("getConditionSvgPath uses the reading's timestamp when there is no sun state", () => {
    expect(getConditionSvgPath("mdi:weather-partly-cloudy", "2025-06-24T23:00:00Z")).toBe(
      "weather_icons/partly-cloudy-night.svg",
    );
  });

  it.each([
    [true, "weather_icons/partly-cloudy-day.svg"],
    [false, "weather_icons/partly-cloudy-night.svg"],
  ])("getConditionSvgPath uses isDaytime = %s for partly cloudy only", (isDaytime, expected) => {
    expect(getConditionSvgPath("partlycloudy", null, isDaytime)).toBe(expected);
    expect(getConditionSvgPath("cloudy", null, isDaytime)).toBe("weather_icons/cloudy.svg");
  });

  it("getConditionSvgPath returns null for unknown icon", () => {
    expect(getConditionSvgPath("mdi:unknown-icon")).toBeNull();
  });

  it("getConditionSvgPath resolves a bare mdi alias (clear-night) to its SVG", () => {
    expect(getConditionSvgPath("mdi:clear-night")).toBe("weather_icons/clear-night.svg");
  });

  it.each([
    [{ value: "above_horizon", sunrise: "2026-06-24T03:00:00Z", sunset: "2026-06-23T19:00:00Z" }],
    [{ value: "below_horizon", sunrise: null }],
  ])("setSunState stores a valid reading %j", (reading) => {
    expect(setSunState(reading)).toBe(true);
    expect(sunState).toEqual({
      value: reading.value,
      sunrise: reading.sunrise ? Date.parse(reading.sunrise) : null,
      sunset: reading.sunset ? Date.parse(reading.sunset) : null,
    });
  });

  it.each([[{ value: null }], [{ value: "up" }], [{}], [undefined]])(
    "setSunState ignores an invalid reading %j",
    (reading) => {
      setSunState({ value: "above_horizon", sunrise: "2026-06-24T03:00:00Z" });
      expect(setSunState(reading)).toBe(false);
      expect(sunState.value).toBe("above_horizon");
      expect(sunState.sunrise).toBe(Date.parse("2026-06-24T03:00:00Z"));
    },
  );

  it("setSunState drops unparsable times", () => {
    setSunState({ value: "above_horizon", sunrise: "soon", sunset: 5 });
    expect(sunState).toEqual({ value: "above_horizon", sunrise: null, sunset: null });
  });

  // Next sunset 19:00, next sunrise 03:00 (sun up), or the other way round (sun down).
  it.each([
    ["2026-06-23T19:00:00Z", "2026-06-24T03:00:00Z", "2026-06-22T12:00:00Z", [[19, 27]]],
    ["2026-06-24T19:00:00Z", "2026-06-24T03:00:00Z", "2026-06-22T12:00:00Z", [[19, 27]]],
    [
      "2026-06-23T19:00:00Z",
      "2026-06-24T03:00:00Z",
      "2026-06-22T22:00:00Z",
      [
        [22, 27],
        [43, 46],
      ],
    ],
  ])("nightSpans with sunset %s and sunrise %s from %s", (sunset, sunrise, from, expected) => {
    setSunState({ value: "above_horizon", sunrise, sunset });
    const start = Date.parse(from);
    const hour = (h) => Date.parse("2026-06-22T00:00:00Z") + h * HOUR;
    expect(nightSpans(start, start + 24 * HOUR)).toEqual(
      expected.map(([a, b]) => [hour(a), hour(b)]),
    );
  });

  it("nightSpans is empty without both sun times", () => {
    expect(nightSpans(0, 24 * HOUR)).toEqual([]);
    setSunState({ value: "above_horizon", sunset: "2026-06-23T19:00:00Z" });
    expect(nightSpans(0, 24 * HOUR)).toEqual([]);
  });
});

describe("api", () => {
  it("getJson prefixes API_BASE and throws on HTTP errors", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(1)));
    await expect(getJson("/x")).resolves.toBe(1);
    expect(fetch).toHaveBeenCalledWith(`${API_BASE}/x`);

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 404 }));
    await expect(getJson("/x")).rejects.toThrow("HTTP 404");
  });

  it.each([
    ["numeric", true],
    ["pm", true],
    [undefined, true],
    ["condition", false],
    ["text", false],
    ["alerts", false],
    ["forecast", false],
  ])("isNumeric for type %s is %s", (type, expected) => {
    expect(isNumeric({ type })).toBe(expected);
  });

  it("keyForType finds the first configured sensor of a type", () => {
    Object.assign(sensorsConfig, SENSORS);
    expect(keyForType("numeric")).toBe("temperature");
    expect(keyForType("forecast")).toBe("forecast");
    expect(keyForType("pm")).toBeUndefined();
  });
});

describe("connectWebSocket", () => {
  let sockets;
  const latest = () => sockets[sockets.length - 1];

  beforeEach(() => {
    sockets = [];
    vi.stubGlobal(
      "WebSocket",
      vi.fn(function () {
        const socket = {
          readyState: 0,
          onopen: null,
          onmessage: null,
          onclose: null,
          onerror: null,
          close: vi.fn(),
        };
        sockets.push(socket);
        return socket;
      }),
    );
    // Every reconnect backfills over REST.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve([]) }),
    );
    vi.useFakeTimers();
  });

  afterEach(() => {
    resetState(); // clears the reconnect timer while it is still a fake one
    vi.useRealTimers();
  });

  it.each([
    ["http:", "ws://example.org:8332/api/weather/ws"],
    ["https:", "wss://example.org:8332/api/weather/ws"],
  ])("connects over the page's scheme (%s)", (protocol, url) => {
    vi.stubGlobal("location", { protocol, host: "example.org:8332" });
    connectWebSocket();
    expect(WebSocket).toHaveBeenCalledWith(url);
  });

  it("updates status to connected on open", () => {
    connectWebSocket();
    latest().onopen();
    const status = document.getElementById("connection-status");
    expect(status.classList.contains("status--connected")).toBe(true);
    expect(status.textContent).toContain("Połączono");
  });

  it("updates status to disconnected on close", () => {
    connectWebSocket();
    latest().onclose();
    const status = document.getElementById("connection-status");
    expect(status.classList.contains("status--disconnected")).toBe(true);
    expect(status.textContent).toContain("Rozłączono");
  });

  it("reconnects with exponential backoff and jitter", () => {
    connectWebSocket();
    expect(sockets).toHaveLength(1);

    latest().onclose(); // attempt 0: 5 s ± 20 %
    vi.advanceTimersByTime(3999);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(2001);
    expect(sockets).toHaveLength(2);

    latest().onclose(); // attempt 1: 10 s ± 20 %
    vi.advanceTimersByTime(7999);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(4001);
    expect(sockets).toHaveLength(3);
  });

  it("resets the backoff after a successful connection", () => {
    connectWebSocket();
    latest().onclose();
    vi.advanceTimersByTime(6000);
    latest().onopen();

    latest().onclose(); // back to attempt 0
    vi.advanceTimersByTime(6000);
    expect(sockets).toHaveLength(3);
  });

  it("backfills current values, charts, alerts, forecast and sun state after a reconnect, not on the first connection", async () => {
    buildDashboard({ temperature: SENSORS.temperature });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve([]) }),
    );

    connectWebSocket();
    latest().onopen();
    expect(fetch).not.toHaveBeenCalled();

    latest().onclose();
    vi.advanceTimersByTime(6000);
    latest().onopen();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(5));

    const urls = fetch.mock.calls.map((c) => c[0]);
    expect(urls).toEqual(
      expect.arrayContaining([
        `${API_BASE}/current`,
        `${API_BASE}/history/temperature?hours=${HISTORY_HOURS}`,
        `${API_BASE}/alerts`,
        `${API_BASE}/forecast`,
        `${API_BASE}/sun`,
      ]),
    );
  });

  it("backfills on the first successful open when the initial attempt failed (server was down)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) }),
    );

    connectWebSocket();
    latest().onclose(); // never opened
    vi.advanceTimersByTime(6000);
    latest().onopen();

    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(fetch.mock.calls.map((c) => c[0])).toContain(`${API_BASE}/current`);
  });

  const currentCalls = () => fetch.mock.calls.filter((c) => c[0] === `${API_BASE}/current`).length;

  it("polls /current every 60 s while sockets close without opening, with a single interval", () => {
    connectWebSocket();
    latest().onclose();
    vi.advanceTimersByTime(59999);
    expect(currentCalls()).toBe(0);
    vi.advanceTimersByTime(1);
    expect(currentCalls()).toBe(1);

    // Several refused reconnects must not stack intervals.
    for (let i = 0; i < 3; i++) {
      vi.advanceTimersByTime(60000);
      latest().onclose();
    }
    expect(sockets.length).toBeGreaterThan(3);
    const before = currentCalls();
    vi.advanceTimersByTime(60000);
    expect(currentCalls()).toBe(before + 1);
  });

  it("does not poll after a socket that opened was closed", () => {
    connectWebSocket();
    latest().onopen();
    latest().onclose();
    vi.advanceTimersByTime(4000); // before the first reconnect
    expect(wsState.pollTimer).toBeNull();
    expect(currentCalls()).toBe(0);
  });

  it("stops polling once a socket opens", async () => {
    connectWebSocket();
    latest().onclose();
    vi.advanceTimersByTime(6000);
    expect(wsState.pollTimer).not.toBeNull();

    latest().onopen();
    expect(wsState.pollTimer).toBeNull();
    await vi.waitFor(() => expect(currentCalls()).toBe(1)); // the reconnect backfill
    vi.advanceTimersByTime(120000);
    expect(currentCalls()).toBe(1);
  });

  it("resetState clears the poll timer", () => {
    connectWebSocket();
    latest().onclose();
    expect(wsState.pollTimer).not.toBeNull();
    resetState();
    expect(wsState.pollTimer).toBeNull();
    vi.advanceTimersByTime(60000);
    expect(currentCalls()).toBe(0);
  });

  it("ignores close events from a socket that was already replaced", () => {
    connectWebSocket();
    const stale = latest();
    stale.readyState = 3;
    reconnectNow(); // opens a new socket immediately
    expect(sockets).toHaveLength(2);

    stale.onclose();
    vi.advanceTimersByTime(60000);
    expect(sockets).toHaveLength(2); // no extra reconnect scheduled by the stale socket
  });

  it("reconnectNow skips the pending backoff but does nothing while connected", () => {
    connectWebSocket();
    latest().onclose(); // schedules a reconnect in ~5 s
    latest().readyState = 3;
    reconnectNow();
    expect(sockets).toHaveLength(2);
    expect(wsState.reconnectTimer).toBeNull();

    latest().readyState = 1; // open
    reconnectNow();
    expect(sockets).toHaveLength(2);
  });

  it("closes socket on error", () => {
    connectWebSocket();
    latest().onerror(new Event("error"));
    expect(latest().close).toHaveBeenCalledOnce();
  });

  it("shows a numeric reading and adds it to its chart", () => {
    buildDashboard();
    connectWebSocket();
    const timestamp = "2026-06-23T12:00:00Z";
    latest().onmessage({
      data: JSON.stringify({ parameter: "pressure", value: 1012.6, unit: "hPa", timestamp }),
    });
    expect($("pressure-value").textContent).toBe("1013");
    expect(chartPoints.pressure).toEqual([{ x: Date.parse(timestamp), y: 1012.6 }]);
  });

  it("logs warning on parse error", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    connectWebSocket();
    latest().onmessage({ data: "not-json" });
    expect(console.warn).toHaveBeenCalledWith("[WS] Message parse error:", expect.any(Error));
    vi.restoreAllMocks();
  });
});

describe("initThemeToggle", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("uses the stored preference over the OS preference", () => {
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    initThemeToggle();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  it("persists an explicit choice", () => {
    initThemeToggle();
    document.getElementById("theme-toggle").click();
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
  });

  it("follows OS theme changes only while there is no stored choice", () => {
    const listeners = {};
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: false,
        addEventListener: (type, fn) => {
          listeners[type] = fn;
        },
      })),
    );
    initThemeToggle();

    listeners.change({ matches: true });
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");

    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    listeners.change({ matches: false });
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  it("sets data-theme attribute on html", () => {
    document.documentElement.removeAttribute("data-theme");
    initThemeToggle();
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
  });

  it("falls back to the OS preference when storage is blocked", () => {
    const blocked = vi.fn(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: true })),
    );

    initThemeToggle();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    document.getElementById("theme-toggle").click();
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(blocked).toHaveBeenCalledTimes(2); // one read, one write, both swallowed
  });

  it("toggles theme on button click", () => {
    initThemeToggle();
    const btn = document.getElementById("theme-toggle");
    btn.click();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    btn.click();
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
  });
});

describe("loadSensors", () => {
  it("fetches sensors from API", async () => {
    const data = { temperature: { name: "Temperatura", type: "numeric" } };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(data),
      }),
    );

    const result = await loadSensors();
    expect(fetch).toHaveBeenCalledWith(`${API_BASE}/sensors`);
    expect(result).toEqual(data);
  });

  it("throws on HTTP error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    await expect(loadSensors()).rejects.toThrow("HTTP 500");
  });
});

describe("initAnalytics", () => {
  beforeEach(() => {
    document.head.querySelectorAll("script").forEach((s) => {
      if (s.src.includes("script.js")) s.remove();
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("injects script tag when host and id are returned", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ host: "https://umami.example.com", id: "abc-123" }),
      }),
    );

    await initAnalytics();
    const scripts = document.head.querySelectorAll("script");
    const injected = Array.from(scripts).find((s) => s.src.includes("script.js"));
    expect(injected).toBeTruthy();
    expect(injected.src).toBe("https://umami.example.com/script.js");
    expect(injected.dataset.websiteId).toBe("abc-123");
    expect(injected.defer).toBe(true);
  });

  it("normalizes trailing slash in host", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ host: "https://umami.example.com/", id: "abc-123" }),
      }),
    );

    await initAnalytics();
    const scripts = document.head.querySelectorAll("script");
    const injected = Array.from(scripts).find((s) => s.src.includes("script.js"));
    expect(injected).toBeTruthy();
    expect(injected.src).toBe("https://umami.example.com/script.js");
  });

  it.each([
    ["no host/id", async () => ({ ok: true, json: async () => ({}) })],
    [
      "no id",
      async () => ({ ok: true, json: async () => ({ host: "https://umami.example.com" }) }),
    ],
    ["HTTP error", async () => ({ ok: false, status: 404 })],
    ["network error", async () => Promise.reject(new Error("network error"))],
  ])("injects nothing on %s", async (_case, fetchImpl) => {
    vi.stubGlobal("fetch", vi.fn(fetchImpl));
    const originalLength = document.head.querySelectorAll("script").length;

    await initAnalytics();
    expect(document.head.querySelectorAll("script")).toHaveLength(originalLength);
  });
});

describe("alert", () => {
  it("ALERT_ICONS maps levels to correct paths", () => {
    expect(ALERT_ICONS.yellow).toBe("weather_icons/alert-yellow.svg");
    expect(ALERT_ICONS.orange).toBe("weather_icons/alert-orange.svg");
    expect(ALERT_ICONS.red).toBe("weather_icons/alert-red.svg");
    expect(ALERT_GREEN_ICON).toBe("weather_icons/alert-green.svg");
  });

  it.each([
    ["yellow", "alert-yellow.svg", "yellow", "alert--yellow"],
    ["orange", "alert-orange.svg", "orange", "alert--orange"],
    ["red", "alert-red.svg", "red", "alert--red"],
    ["unknown", "alert-yellow.svg", "unknown", "alert--yellow"],
    [null, "alert-green.svg", "green", "alert--green"],
  ])("showAlertCard shows level %s with %s", (level, icon, alt, levelClass) => {
    const card = $("card-alerts");
    expect(card.hidden).toBe(true); // static ribbon in index.html, hidden until an alert

    showAlertCard({ value: "old", level: "red", valid_to: "2026-07-18T19:00:00Z" });
    showAlertCard({ value: "burze", level, valid_to: "2026-07-18T19:00:00Z", updatedText: "Test" });

    expect(card.hidden).toBe(false);
    expect([...card.classList].filter((c) => c.startsWith("alert--"))).toEqual([levelClass]);
    const img = document.getElementById("alerts-icon-img");
    expect(img.src).toContain(icon);
    expect(img.alt).toBe(alt);
    expect(document.getElementById("alerts-value").textContent).toBe("burze");
    expect(document.getElementById("alerts-until").textContent).toBe("Ważny do: 18 lipca, 19:00");
    expect(document.getElementById("alerts-updated").textContent).toBe("Test");
  });

  it("showAlertCard and hideAlertCard do nothing without the ribbon", () => {
    $("card-alerts").remove();
    expect(() => showAlertCard({ value: "x", level: null, valid_to: "" })).not.toThrow();
    expect(() => hideAlertCard()).not.toThrow();
  });

  it("hideAlertCard hides the card", () => {
    const card = $("card-alerts");
    card.hidden = false;

    hideAlertCard();
    expect(card.hidden).toBe(true);
  });

  it("scheduleAlertCheck hides an alert once it expires, with a single timer", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-23T12:00:00Z"));
    const card = $("card-alerts");
    handleAlertUpdate({
      value: "burze",
      level: "red",
      valid_to: "2026-06-23T12:00:45Z",
      timestamp: "a",
    });
    expect(card.hidden).toBe(false);
    expect($("alerts-until").textContent).toBe("Ważny do: 12:00");
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");

    scheduleAlertCheck();
    scheduleAlertCheck();
    vi.advanceTimersByTime(30000);
    expect(card.hidden).toBe(false);
    vi.advanceTimersByTime(30000);

    expect(card.hidden).toBe(true);
    expect(alerts).toHaveLength(0);
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
    setIntervalSpy.mockRestore();
    resetState(); // clears the interval while it is still a fake timer
    vi.useRealTimers();
  });

  it("shows the newest valid alert, falling back to older ones as newer ones expire", () => {
    const t0 = new Date("2026-06-23T12:00:00Z").getTime();
    const hour = 3600000;
    const at = (h) => new Date(t0 + h * hour);
    const iso = (h) => at(h).toISOString();
    vi.useFakeTimers();
    vi.setSystemTime(at(0));
    const card = $("card-alerts");
    const value = () => document.getElementById("alerts-value").textContent;

    handleAlertUpdate(
      toAlert({
        value: "susza hydrologiczna",
        level: null,
        valid_to: iso(48 - 1 / 60),
        timestamp: "a",
      }),
    );
    expect(value()).toBe("susza hydrologiczna");
    vi.setSystemTime(at(1));
    handleAlertUpdate(
      toAlert({ value: "upały", level: "orange", valid_to: iso(5), timestamp: "b" }),
    );
    expect(value()).toBe("upały");
    vi.setSystemTime(at(2));
    handleAlertUpdate(toAlert({ value: "burza", level: "red", valid_to: iso(3), timestamp: "c" }));
    expect(value()).toBe("burza");

    vi.setSystemTime(at(3.01));
    updateAlertVisibility();
    expect(value()).toBe("upały");
    vi.setSystemTime(at(5.01));
    updateAlertVisibility();
    expect(value()).toBe("susza hydrologiczna");
    expect(document.getElementById("alerts-icon-img").alt).toBe("green");
    vi.setSystemTime(at(48));
    updateAlertVisibility();
    expect(card.hidden).toBe(true);
    expect(alerts).toHaveLength(0);
    resetState();
    vi.useRealTimers();
  });

  it("updateAlertVisibility shows a level-less hydro alert with the green icon", () => {
    alerts.push({ value: "susza hydrologiczna", level: null, valid_to: "2099-01-01T00:00:00Z" });
    updateAlertVisibility();

    const img = document.getElementById("alerts-icon-img");
    expect(img.src).toContain(ALERT_GREEN_ICON);
    expect(img.alt).toBe("green");
    expect(document.getElementById("alerts-value").textContent).toBe("susza hydrologiczna");
  });

  it("updateAlertVisibility drops alerts without a valid expiry", () => {
    alerts.push({ value: "undated", level: "red", valid_to: "not a date" });
    updateAlertVisibility();
    expect(alerts).toHaveLength(0);
  });

  it("updateAlertVisibility shows first valid alert", () => {
    alerts.push(
      { value: "expired", level: "red", valid_to: "2020-01-01T00:00:00Z", updatedText: "" },
      { value: "current", level: "orange", valid_to: "2099-01-01T00:00:00Z", updatedText: "" },
    );
    updateAlertVisibility();
    expect(document.getElementById("alerts-value").textContent).toBe("current");
  });

  it("updateAlertVisibility removes expired alerts from array", () => {
    const card = $("card-alerts");

    alerts.push({ value: "old", level: "red", valid_to: "2020-01-01T00:00:00Z", updatedText: "" });
    updateAlertVisibility();
    expect(alerts.length).toBe(0);
    expect(card.hidden).toBe(true);
  });

  it("updateAlertVisibility hides card when no valid alerts", () => {
    const card = $("card-alerts");
    card.hidden = false;

    alerts.push({ value: "old", level: "red", valid_to: "2020-01-01T00:00:00Z" });
    updateAlertVisibility();
    expect(card.hidden).toBe(true);
  });

  it("handleAlertUpdate adds new alert to front of array", () => {
    handleAlertUpdate({
      value: "new",
      level: "yellow",
      valid_to: "2099-01-01T00:00:00Z",
      timestamp: "2",
    });
    handleAlertUpdate({
      value: "older",
      level: "red",
      valid_to: "2099-01-01T00:00:00Z",
      timestamp: "1",
    });
    expect(alerts.length).toBe(2);
    expect(alerts[0].value).toBe("older");
    expect(document.getElementById("alerts-value").textContent).toBe("older");
  });

  it("handleAlertUpdate deduplicates by timestamp", () => {
    handleAlertUpdate({
      value: "first",
      level: "yellow",
      valid_to: "2099-01-01T00:00:00Z",
      timestamp: "same",
    });
    handleAlertUpdate({
      value: "second",
      level: "red",
      valid_to: "2099-01-01T00:00:00Z",
      timestamp: "same",
    });
    expect(alerts.length).toBe(1);
    expect(alerts[0].value).toBe("second");
  });

  it("sendAlertNotification does nothing when permission is denied", () => {
    Notification.permission = "denied";
    sendAlertNotification({ value: "test", level: "red", timestamp: "1" });
    expect(Notification).not.toHaveBeenCalled();
  });

  it("sendAlertNotification does nothing when Notification API is unavailable", () => {
    delete globalThis.Notification; // setup.js stubs it again for the next test
    expect(() =>
      sendAlertNotification({ value: "test", level: "red", timestamp: "1" }),
    ).not.toThrow();
  });

  it("sendAlertNotification fires Notification with correct title and body", () => {
    sendAlertNotification({
      value: "burze",
      level: "orange",
      timestamp: "ts1",
      valid_to: "2099-01-01T00:00:00Z",
    });
    expect(Notification).toHaveBeenCalledWith("Alert", {
      body: expect.stringMatching(/Pomarańczowy alert: burze\nWażny do: 1 stycznia, \d{2}:\d{2}/),
      tag: "ts1",
    });
  });

  it("sendAlertNotification shows only time for today expiry", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-23T12:00:00Z"));
    sendAlertNotification({
      value: "mgła",
      level: "yellow",
      timestamp: "ts2",
      valid_to: "2026-06-23T15:00:00Z",
    });
    const callBody = Notification.mock.calls[0][1].body;
    expect(callBody).toContain("Żółty alert: mgła");
    expect(callBody).toContain("Ważny do:");
    expect(callBody).not.toContain(",");
    vi.useRealTimers();
  });

  it("sendAlertNotification uses no level label for null level", () => {
    sendAlertNotification({
      value: "brak zagrożeń",
      level: null,
      timestamp: "ts3",
      valid_to: "2099-01-01T00:00:00Z",
    });
    expect(Notification).toHaveBeenCalledWith("Alert", {
      body: expect.stringMatching(/^brak zagrożeń\nWażny do: /),
      tag: "ts3",
    });
  });

  it("sendAlertNotification uses the raw level as label for an unknown level", () => {
    sendAlertNotification({
      value: "burze",
      level: "purple",
      timestamp: "ts4",
      valid_to: "2099-01-01T00:00:00Z",
    });
    expect(Notification).toHaveBeenCalledWith("Alert", {
      body: expect.stringMatching(/^purple alert: burze\n/),
      tag: "ts4",
    });
  });

  it.each([
    ["default", true],
    ["granted", false],
    ["denied", false],
  ])("requestNotificationPermission with permission %s asks: %s", (permission, asks) => {
    Notification.permission = permission;
    requestNotificationPermission();
    expect(Notification.requestPermission).toHaveBeenCalledTimes(asks ? 1 : 0);
  });

  it("requestNotificationPermission does nothing when Notification API is unavailable", () => {
    delete globalThis.Notification; // setup.js stubs it again for the next test
    expect(() => requestNotificationPermission()).not.toThrow();
  });

  it("handleAlertUpdate sends notification for new alerts", () => {
    handleAlertUpdate({
      value: "test",
      level: "yellow",
      valid_to: "2099-01-01T00:00:00Z",
      timestamp: "notif1",
    });
    expect(Notification).toHaveBeenCalledWith(
      "Alert",
      expect.objectContaining({ body: expect.stringContaining("test") }),
    );
  });

  it("loadAlerts fetches alerts and populates the array", async () => {
    const apiData = [
      {
        value_str: "burze",
        level: "yellow",
        valid_to: "2099-01-01T00:00:00Z",
        timestamp: "2026-06-23T12:00:00Z",
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(apiData),
      }),
    );

    await loadAlerts();
    expect(fetch).toHaveBeenCalledWith(`${API_BASE}/alerts`);
    expect(alerts.length).toBe(1);
    expect(alerts[0].value).toBe("burze");
  });

  it("loadAlerts logs error on fetch failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));

    await loadAlerts();
    expect(console.error).toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("WS message with alert parameter routes to handleAlertUpdate", () => {
    const wsMock = { onopen: null, onmessage: null, onclose: null, onerror: null, close: vi.fn() };
    vi.stubGlobal(
      "WebSocket",
      vi.fn(function () {
        return wsMock;
      }),
    );

    connectWebSocket();
    wsMock.onmessage({
      data: JSON.stringify({
        parameter: "alerts",
        value: "ws-alert",
        valid_to: "2099-01-01T00:00:00Z",
        level: "red",
        timestamp: "2026-06-23T12:00:00Z",
      }),
    });
    expect(alerts.length).toBe(1);
    expect(alerts[0].value).toBe("ws-alert");
    expect(document.getElementById("alerts-value").textContent).toBe("ws-alert");
  });

  it("WS message with sun parameter passes the whole reading to applySunState", () => {
    const wsMock = { onopen: null, onmessage: null, onclose: null, onerror: null, close: vi.fn() };
    vi.stubGlobal(
      "WebSocket",
      vi.fn(function () {
        return wsMock;
      }),
    );
    buildDashboard();
    connectWebSocket();
    updateReading(
      "condition",
      "Częściowe zachmurzenie",
      null,
      "2026-06-23T12:00:00Z",
      "mdi:weather-partly-cloudy",
    );
    expect($("hero-icon").getAttribute("src")).toBe("weather_icons/partly-cloudy-day.svg");

    const sun = {
      parameter: "sun",
      value: "below_horizon",
      sunrise: "2026-06-24T03:00:00Z",
      sunset: "2026-06-24T19:00:00Z",
      timestamp: "2026-06-23T22:00:00Z",
    };
    wsMock.onmessage({ data: JSON.stringify(sun) });

    expect(sunState).toEqual({
      value: "below_horizon",
      sunrise: Date.parse(sun.sunrise),
      sunset: Date.parse(sun.sunset),
    });
    expect($("hero-icon").getAttribute("src")).toBe("weather_icons/partly-cloudy-night.svg");
  });
});

describe("loadSunState", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([["above_horizon"], ["below_horizon"]])(
    "fetches sun state %s from the API into sunState",
    async (value) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ value }) }),
      );

      await loadSunState();
      expect(fetch).toHaveBeenCalledWith(`${API_BASE}/sun`);
      expect(sunState.value).toBe(value);
    },
  );

  it("ignores null sun state without overriding sunState", async () => {
    sunState.value = "above_horizon";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ value: null, timestamp: null }),
      }),
    );

    await loadSunState();
    expect(sunState.value).toBe("above_horizon");
  });

  it("re-renders the condition icon and the night shading on a sun state change", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          value: "below_horizon",
          sunrise: "2026-06-24T03:00:00Z",
          sunset: "2026-06-24T19:00:00Z",
          timestamp: "2026-06-23T22:00:00Z",
        }),
      ),
    );
    buildDashboard();
    updateReading(
      "condition",
      "Częściowe zachmurzenie",
      null,
      "2026-06-23T12:00:00Z",
      "mdi:weather-partly-cloudy",
    );
    expect($("row-temperature").querySelectorAll(".row__night")).toHaveLength(0);

    await loadSunState();

    expect($("hero-icon").getAttribute("src")).toBe("weather_icons/partly-cloudy-night.svg");
    expect($("row-temperature").querySelectorAll(".row__night").length).toBeGreaterThan(0);
  });

  it("logs warning on HTTP error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));

    await loadSunState();
    expect(console.warn).toHaveBeenCalled();
  });

  it("logs warning on fetch error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network")));

    await loadSunState();
    expect(console.warn).toHaveBeenCalled();
  });
});

describe("registerServiceWorker", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("registers service-worker.js when the browser supports it", () => {
    const register = vi.fn().mockResolvedValue({});
    vi.stubGlobal("navigator", { serviceWorker: { register } });

    registerServiceWorker();

    expect(register).toHaveBeenCalledWith("/service-worker.js", { scope: "/" });
  });

  it("only warns when registration fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const register = vi.fn().mockRejectedValue(new Error("nope"));
    vi.stubGlobal("navigator", { serviceWorker: { register } });

    registerServiceWorker();
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());

    expect(warn.mock.calls[0][0]).toContain("[SW]");
  });

  it("does nothing when the browser has no serviceWorker", () => {
    expect("serviceWorker" in navigator).toBe(false);
    expect(() => registerServiceWorker()).not.toThrow();
  });
});

describe("init", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "WebSocket",
      vi.fn(function () {
        return {
          readyState: 0, // CONNECTING, like a real socket right after construction
          onopen: null,
          onmessage: null,
          onclose: null,
          onerror: null,
          close: vi.fn(),
        };
      }),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Answers every request init() makes: the sensor config, then empty data.
  const api = () =>
    vi.fn(async (url) => {
      const path = url.slice(API_BASE.length);
      if (path === "/sensors") return jsonResponse(SENSORS);
      return jsonResponse(path.startsWith("/history/") || path === "/alerts" ? [] : {});
    });

  it("builds the dashboard from the sensor config, then loads its data", async () => {
    vi.stubGlobal("fetch", api());

    await init();

    expect($("dashboard").hidden).toBe(false);
    expect($("app-error").hidden).toBe(true);
    expect([...$("meteograms").querySelectorAll(".row")].map((r) => r.id)).toEqual([
      "row-temperature",
      "row-pressure",
      "row-water_level",
    ]);
    expect(Object.keys(charts)).toEqual(["temperature", "pressure", "water_level"]);
    expect($("hero-meta").textContent).toBe("Odczuwalna --Jakość powietrza --");
    expect($("forecast").hidden).toBe(false);
    expect(WebSocket).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls.map((c) => c[0].slice(API_BASE.length)).sort()).toEqual([
      "/alerts",
      "/analytics",
      "/current",
      "/forecast",
      `/history/apparent_temperature?hours=${HISTORY_HOURS}`,
      "/history/pressure?hours=24",
      "/history/temperature?hours=24",
      "/history/water_level?hours=720",
      "/sensors",
      "/sun",
    ]);
    resetState(); // the alert check interval
  });

  it("asks for notification permission on the first click only", async () => {
    vi.stubGlobal("fetch", api());
    Notification.permission = "default";

    await init();
    document.dispatchEvent(new Event("click"));
    document.dispatchEvent(new Event("click"));

    expect(Notification.requestPermission).toHaveBeenCalledTimes(1);
    resetState();
  });

  it("reconnects the WebSocket when the tab becomes visible or the browser comes back online", async () => {
    vi.stubGlobal("fetch", api());

    await init();
    expect(WebSocket).toHaveBeenCalledTimes(1);

    wsState.socket.readyState = 3; // closed
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(WebSocket).toHaveBeenCalledTimes(1);
    hidden.mockRestore();
    document.dispatchEvent(new Event("visibilitychange"));
    expect(WebSocket).toHaveBeenCalledTimes(2);

    wsState.socket.readyState = 3;
    window.dispatchEvent(new Event("online"));
    expect(WebSocket).toHaveBeenCalledTimes(3);

    wsState.socket.readyState = 1; // open: nothing to do
    window.dispatchEvent(new Event("online"));
    expect(WebSocket).toHaveBeenCalledTimes(3);
    resetState();
  });

  it("registers the service worker before touching the API", async () => {
    const register = vi.fn().mockResolvedValue({});
    vi.stubGlobal("navigator", { serviceWorker: { register } });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("offline"))),
    );

    await init();

    expect(register).toHaveBeenCalledWith("/service-worker.js", { scope: "/" });
  });

  it("shows an error and stops when the sensor config cannot be loaded", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503 }));

    await init();

    expect($("app-error").hidden).toBe(false);
    expect($("app-error").textContent).toContain("Nie udało się wczytać konfiguracji czujników");
    expect($("dashboard").hidden).toBe(true);
    expect($("meteograms").children).toHaveLength(0);
    expect(console.error).toHaveBeenCalledWith(
      "[Sensors] Error loading sensor configuration:",
      expect.any(Error),
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(WebSocket).not.toHaveBeenCalled();
  });
});

describe("readings", () => {
  const TS = "2026-06-23T12:00:00Z";
  const FORECAST = [
    {
      datetime: "2026-07-22T00:00:00+00:00",
      is_daytime: true,
      condition: "cloudy",
      temperature: 23.1,
    },
  ];

  beforeEach(() => {
    buildDashboard();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["temperature", 21.5, "°C", "temperature-value", "21,5"],
    ["temperature", 21.5, "°C", "hero-value", "21,5"],
    ["condition", "Pochmurno", null, "hero-condition", "Pochmurno"],
    ["air_quality", "Dobra", null, "hero-air_quality", "Dobra"],
    ["forecast", FORECAST, null, "forecast-updated", "Zaktualizowano: 12:00:00"],
  ])("updateReading sends %s = %j (%s) to #%s", (parameter, value, unit, id, expected) => {
    updateReading(parameter, value, unit, TS, "mdi:weather-cloudy");
    expect($(id).textContent).toBe(expected);
  });

  it.each([["alerts"], ["unknown"]])("updateReading shows nothing for %s", (parameter) => {
    const before = $("dashboard").innerHTML;
    updateReading(parameter, "x", null, TS);
    expect($("dashboard").innerHTML).toBe(before);
  });

  it.each([[null], [undefined], [{ value: "up" }]])(
    "applySunState ignores an invalid reading %j",
    (reading) => {
      applySunState(reading);
      expect(sunState.value).toBeNull();
    },
  );

  it("loadCurrent fills numeric, condition and text sensors from one request", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          condition: { value_str: "Słonecznie", icon: "mdi:weather-sunny", timestamp: TS },
          air_quality: { value_str: "Dobra", timestamp: TS },
          temperature: { value: 21.55, unit: "°C", timestamp: TS },
          pressure: null,
          alerts: { value_str: "burza", timestamp: TS },
          unknown: { value: 1, timestamp: TS },
        }),
      ),
    );

    await loadCurrent();

    expect(fetch).toHaveBeenCalledWith(`${API_BASE}/current`);
    expect($("hero-condition").textContent).toBe("Słonecznie");
    expect($("hero-icon").getAttribute("src")).toBe("weather_icons/sunny.svg");
    expect($("hero-air_quality").textContent).toBe("Dobra");
    expect($("temperature-value").textContent).toBe("21,6");
    expect(latestReading("temperature")).toEqual({ value: 21.55, unit: "°C", timestamp: TS });
    expect(latestReading("pressure")).toBeUndefined();
    expect($("card-alerts").hidden).toBe(true);
    expect(chartPoints.temperature).toEqual([]); // charts come from /history only
  });

  it("loadCurrent logs and survives an API error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503 }));

    await loadCurrent();

    expect(console.error).toHaveBeenCalledWith(
      "[Current] Error fetching current readings:",
      expect.any(Error),
    );
  });
});
