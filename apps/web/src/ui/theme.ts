export const THEME_STORAGE_KEY = "sbp-ui-theme";

export type Theme = "light" | "dark";

export function normalizeTheme(value: string | null | undefined): Theme | null {
  return value === "light" || value === "dark" ? value : null;
}

export function nextTheme(theme: Theme): Theme {
  return theme === "dark" ? "light" : "dark";
}

export const THEME_INIT_SCRIPT = `(function(){try{var key=${JSON.stringify(
  THEME_STORAGE_KEY,
)};var stored=null;try{stored=window.localStorage.getItem(key)}catch(error){}var preference=stored==="light"||stored==="dark"?stored:(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");var root=document.documentElement;root.classList.toggle("dark",preference==="dark");root.classList.toggle("light",preference==="light");root.dataset.theme=preference}catch(error){}})();`;
