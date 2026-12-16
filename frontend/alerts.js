// Meteorological and hydrological warnings (one MQTT topic): the ribbon under
// the hero showing the newest active alert, its expiry, and notifications.
import { getJson } from "./api.js";
import { DATE_FORMAT, TIME_FORMAT, formatUpdated } from "./format.js";

const ALERT_CHECK_MS = 30000;

// A null level (no warnings, or a level-less hydro warning) shows green;
// unknown levels fall back to yellow.
export const ALERT_ICONS = {
  yellow: "weather_icons/alert-yellow.svg",
  orange: "weather_icons/alert-orange.svg",
  red: "weather_icons/alert-red.svg",
};
export const ALERT_GREEN_ICON = "weather_icons/alert-green.svg";
const ALERT_LABELS = { yellow: "Żółty", orange: "Pomarańczowy", red: "Czerwony" };
const LEVEL_CLASSES = ["green", "yellow", "orange", "red"].map((level) => `alert--${level}`);

// Active alerts, newest first.
export const alerts = [];
let alertTimerId = null;

/** The shape both the REST list and WebSocket messages are turned into. */
export function toAlert({ value, valid_to, level, timestamp }) {
  return { value, valid_to, level, timestamp, updatedText: formatUpdated(timestamp) };
}

function isToday(date) {
  return date.toDateString() === new Date().toDateString();
}

/** "09:00" today, otherwise "17 grudnia, 09:00". */
function formatValidTo(validTo) {
  const time = TIME_FORMAT.format(validTo);
  return isToday(validTo) ? time : `${DATE_FORMAT.format(validTo)}, ${time}`;
}

export function showAlertCard(alert) {
  const card = document.getElementById("card-alerts");
  if (!card) return;

  // The ribbon's edge colour follows the level; unknown levels read as yellow.
  const level = alert.level == null ? "green" : alert.level in ALERT_ICONS ? alert.level : "yellow";
  card.classList.remove(...LEVEL_CLASSES);
  card.classList.add(`alert--${level}`);
  const img = document.getElementById("alerts-icon-img");
  img.src = level === "green" ? ALERT_GREEN_ICON : ALERT_ICONS[level];
  img.alt = alert.level ?? "green";
  document.getElementById("alerts-value").textContent = alert.value;
  document.getElementById("alerts-until").textContent =
    `Ważny do: ${formatValidTo(new Date(alert.valid_to))}`;
  document.getElementById("alerts-updated").textContent = alert.updatedText || "";

  card.hidden = false;
}

export function hideAlertCard() {
  const card = document.getElementById("card-alerts");
  if (card) card.hidden = true;
}

/** Drops expired (or undated) alerts, then shows the newest valid one or hides the card. */
export function updateAlertVisibility() {
  const now = new Date();
  for (let i = alerts.length - 1; i >= 0; i--) {
    if (!(new Date(alerts[i].valid_to) > now)) alerts.splice(i, 1);
  }
  if (alerts.length > 0) showAlertCard(alerts[0]);
  else hideAlertCard();
}

export function scheduleAlertCheck() {
  alertTimerId ??= setInterval(updateAlertVisibility, ALERT_CHECK_MS);
}

export function handleAlertUpdate(alert) {
  const existing = alerts.find((a) => a.timestamp === alert.timestamp);
  if (existing) {
    Object.assign(existing, alert);
  } else {
    alerts.unshift(alert);
    sendAlertNotification(alert);
  }
  updateAlertVisibility();
}

export function sendAlertNotification(alert) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const validToText = formatValidTo(new Date(alert.valid_to));
  // A null level may also mean "level unknown" (hydro warnings), so no label.
  const text =
    alert.level == null
      ? alert.value
      : `${ALERT_LABELS[alert.level] || alert.level} alert: ${alert.value}`;
  new Notification("Alert", {
    body: `${text}\nWażny do: ${validToText}`,
    tag: alert.timestamp,
  });
}

export function requestNotificationPermission() {
  if (!("Notification" in window)) return;
  if (Notification.permission === "default") Notification.requestPermission();
}

export async function loadAlerts() {
  try {
    const data = await getJson("/alerts");
    alerts.length = 0;
    for (const r of data) alerts.push(toAlert({ ...r, value: r.value_str }));
    updateAlertVisibility();
  } catch (err) {
    console.error("[Alerts] Error fetching alerts:", err);
  }
}

export function resetAlerts() {
  alerts.length = 0;
  clearInterval(alertTimerId);
  alertTimerId = null;
}
