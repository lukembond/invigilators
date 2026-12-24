import { THEME_FADE_MS, THEME_STORAGE_KEY } from "./constants";
import { prefersReducedMotion } from "./utils";

export const THEME_CHANGE_EVENT = "invigilators:themechange";

const HEX_COLOUR = /^#[0-9a-f]{6}$/i;

export const isThemeColour = (value: unknown): value is string =>
  typeof value === "string" && HEX_COLOUR.test(value);

const currentTheme = () => document.documentElement.style.getPropertyValue("--theme").trim();

/**
 * Fades the site palette to `colour` and remembers it, so the list, Merch, Stats
 * and the landing page keep the last episode's colours on later visits.
 */
export const setThemeColour = (colour: string | undefined) => {
  if (!isThemeColour(colour) || currentTheme().toLowerCase() === colour.toLowerCase()) return;

  document.documentElement.style.setProperty("--theme", colour);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", colour);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, colour);
  } catch {
    // Storage can be unavailable (private mode, quotas); the fade still applies for this page.
  }
  window.dispatchEvent(
    new CustomEvent(THEME_CHANGE_EVENT, {
      detail: { colour, durationMs: prefersReducedMotion() ? 0 : THEME_FADE_MS },
    })
  );
};

/** Calls `paint` on every frame while the palette is fading, for canvas drawings that can't use CSS. */
export const onThemeFrame = (paint: () => void) => {
  let frame = 0;
  window.addEventListener(THEME_CHANGE_EVENT, (event) => {
    const { durationMs } = (event as CustomEvent<{ durationMs: number }>).detail;
    const end = performance.now() + durationMs + 100;
    window.cancelAnimationFrame(frame);
    const tick = (now: number) => {
      paint();
      if (now < end) frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
  });
};
