import type { MixFormat } from "../../services/episodes";

export const plural = (count: number, word: string, many = `${word}s`) =>
  `${count.toLocaleString("en-GB")} ${count === 1 ? word : many}`;

export const city = (location: string) => location.split(",")[0];

export const percent = (value: number) => `${Math.round(value * 100)}%`;

export const formatNames: Record<MixFormat, string> = {
  digital: "Digital",
  vinyl: "Vinyl",
  cdj: "CDJ",
  "vinyl+cdj": "Vinyl + CDJ",
};

export const formatColours: Record<MixFormat, string> = {
  digital: "bg-(--accent)",
  vinyl: "bg-(--foreground)",
  cdj: "bg-(--muted-foreground)",
  "vinyl+cdj": "stats-striped",
};

export const tallyGroups = (count: number) =>
  Array.from({ length: Math.ceil(count / 5) }, (_, group) => Math.min(5, count - group * 5));

// Every series is rendered up front; the client script unhides the selected one.
export const seriesBlock = (key: string) => ({ "data-series": key, hidden: key !== "" });

export const containerClass = "mx-auto w-[min(100%-2*clamp(16px,4vw,48px),1200px)]";
export const eyebrowClass = "font-mono text-[10px] uppercase tracking-[0.24em] text-(--accent)";
export const headingClass =
  "mt-2 font-(family-name:--font-display) text-[clamp(28px,4.5vw,52px)] font-bold uppercase leading-[0.95] tracking-[0.02em]";
export const ledeClass = "mt-3 max-w-[60ch] text-sm leading-relaxed text-(--muted-foreground)";
