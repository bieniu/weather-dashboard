// Entry module (index.html loads it as app.js?v=N). The other modules are
// imported without a query string and precached by service-worker.js.
import { getJson, loadSensors, resetSensors } from "./api.js";
import {
  loadAlerts,
  requestNotificationPermission,
  resetAlerts,
  scheduleAlertCheck,
} from "./alerts.js";
import { loadAllHistory, resetCharts } from "./charts.js";
import { initForecast, loadForecast } from "./forecast.js";
import { initHero, resetHero } from "./hero.js";
import { resetIcons } from "./icons.js";
import { buildMeteograms, resetMeteograms } from "./meteogram.js";
import { loadCurrent, loadSunState } from "./readings.js";
import { initThemeToggle } from "./theme.js";
import { connectWebSocket, reconnectNow, resetWebSocket } from "./ws.js";

const SENSORS_ERROR =
  "Nie udało się wczytać konfiguracji czujników. Odśwież stronę, aby spróbować ponownie.";

export async function initAnalytics() {
  try {
    const { host, id } = await getJson("/analytics");
    if (host && id) {
      const s = document.createElement("script");
      s.src = `${host.replace(/\/+$/, "")}/script.js`;
      s.dataset.websiteId = id;
      s.defer = true;
      document.head.appendChild(s);
    }
  } catch {
    /* analytics non-critical */
  }
}

export function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("/service-worker.js", { scope: "/" }).catch((err) => {
    console.warn("[SW] Registration failed:", err);
  });
}

function showError(message) {
  const error = document.getElementById("app-error");
  error.textContent = message;
  error.hidden = false;
}

export async function init() {
  // Independent of the API being reachable: an offline visit must still get
  // the worker so the next one can use the precached shell.
  registerServiceWorker();
  initThemeToggle();

  let sensors;
  try {
    sensors = await loadSensors();
  } catch (err) {
    console.error("[Sensors] Error loading sensor configuration:", err);
    showError(SENSORS_ERROR);
    return;
  }

  buildMeteograms(document.getElementById("meteograms"), sensors);
  initHero(sensors);
  initForecast(sensors);
  document.getElementById("dashboard").hidden = false;

  // Live updates first, so nothing pushed while the initial requests are in
  // flight is lost (loadHistory merges points that arrived in the meantime).
  connectWebSocket();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") reconnectNow();
  });
  window.addEventListener("online", reconnectNow);

  await Promise.all([
    loadCurrent(),
    loadAllHistory(),
    loadForecast(),
    loadAlerts(),
    loadSunState(),
  ]);
  scheduleAlertCheck();
  initAnalytics();

  document.addEventListener("click", requestNotificationPermission, { once: true });
}

/** Clears every module's state (tests call this before each case). */
export function resetState() {
  resetSensors();
  resetIcons();
  resetHero();
  resetMeteograms();
  resetCharts();
  resetAlerts();
  resetWebSocket();
}

document.addEventListener("DOMContentLoaded", init);
