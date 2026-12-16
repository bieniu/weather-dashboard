// Light/dark theme toggle; an explicit choice is persisted and wins over the OS.
// The button's sun/moon icon follows the theme in CSS, like every colour does.
export const THEME_STORAGE_KEY = "theme";

function readStoredTheme() {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    return stored === "dark" || stored === "light" ? stored : null;
  } catch {
    return null; // storage disabled (private mode, blocked site data)
  }
}

function storeTheme(theme) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    /* preference simply does not persist */
  }
}

// The CSS already renders the OS preference before this runs (no flash); the
// attribute set here only matters for an explicit choice, which is persisted.
export function initThemeToggle() {
  const btn = document.getElementById("theme-toggle");
  const html = document.documentElement;
  const systemDark = matchMedia("(prefers-color-scheme: dark)");
  let theme = readStoredTheme() ?? (systemDark.matches ? "dark" : "light");

  const applyTheme = () => {
    html.setAttribute("data-theme", theme);
    btn.setAttribute("aria-label", theme === "dark" ? "Włącz jasny motyw" : "Włącz ciemny motyw");
  };
  applyTheme();

  systemDark.addEventListener?.("change", (event) => {
    if (readStoredTheme()) return; // an explicit choice wins over the OS
    theme = event.matches ? "dark" : "light";
    applyTheme();
  });

  btn.addEventListener("click", () => {
    theme = theme === "dark" ? "light" : "dark";
    storeTheme(theme);
    applyTheme();
  });
}
