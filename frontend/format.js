// Polish date/time and number formatting shared by the UI modules.
// Formatters capture the time zone when created, i.e. at module load.
export const TIME_FORMAT = new Intl.DateTimeFormat("pl-PL", { hour: "2-digit", minute: "2-digit" });
export const DATE_FORMAT = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "long" });
const DAY_ABBR = ["nie", "pon", "wto", "śro", "czw", "pią", "sob"];
export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;
export const PLACEHOLDER = "--";

/** HH:mm for an ISO string or epoch milliseconds (chart points). */
export function formatTimestamp(value) {
  return TIME_FORMAT.format(new Date(value));
}

export function formatUpdated(isoString) {
  return `Zaktualizowano: ${new Date(isoString).toLocaleTimeString("pl-PL")}`;
}

export function getPolishDayAbbr(date) {
  return DAY_ABBR[date.getDay()];
}

function startOfDay(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** "Dziś, 06:40", "Wczoraj, 18:40" or "14 grudnia, 06:40" for a moment in the past. */
export function formatMoment(value, now = Date.now()) {
  const days = Math.round((startOfDay(now) - startOfDay(value)) / DAY_MS);
  const day = days === 0 ? "Dziś" : days === 1 ? "Wczoraj" : DATE_FORMAT.format(new Date(value));
  return `${day}, ${formatTimestamp(value)}`;
}

/** A number the Polish way: decimal comma, a real minus sign and no "-0". */
export function num(value, decimals = 0) {
  const text = Number(value).toFixed(decimals).replace(".", ",");
  if (/^-0(,0+)?$/.test(text)) return text.slice(1);
  return text.replace("-", "−");
}

/** Heading of a meteogram covering the last `hours` hours. */
export function lastHoursHeading(hours) {
  if (hours === 1) return "Ostatnia godzina";
  const few = hours % 10 >= 2 && hours % 10 <= 4 && !(hours % 100 >= 12 && hours % 100 <= 14);
  return few ? `Ostatnie ${hours} godziny` : `Ostatnich ${hours} godzin`;
}
