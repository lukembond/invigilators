export const mixFormats = ["digital", "vinyl", "cdj", "vinyl+cdj"] as const;
export type MixFormat = (typeof mixFormats)[number];

export interface Track {
  n: number;
  artist: string;
  title: string;
  label: string;
  start?: string;
  startSeconds?: number;
}

export interface Episode {
  id: string;
  type: string;
  title: string;
  date: string;
  location: string;
  length: string;
  format?: MixFormat;
  mixcloud?: string;
  hearthis_id?: string;
  hearthis_url?: string;
  image_cover?: string;
  /** Theme colour picked from the cover by `bun run colours`. */
  cover_colour?: string;
  image_bg?: string;
  description: string;
  tracks: Track[];
  waveform?: number[];
}

export async function getEpisodes(): Promise<Episode[]> {
  const episodesDir = "./src/content/episodes";
  const waveformsDir = "./src/content/waveforms";
  const fs = await import("node:fs");
  const files = fs.readdirSync(episodesDir);
  const episodes: Episode[] = files
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const episode: Episode = JSON.parse(fs.readFileSync(`${episodesDir}/${f}`, "utf-8"));
      if (episode.format !== undefined && !mixFormats.includes(episode.format)) {
        throw new Error(`Invalid mix format in ${f}: expected ${mixFormats.join(", ")}`);
      }
      return episode;
    });

  for (const episode of episodes) {
    const waveformPath = `${waveformsDir}/${episode.id}.json`;
    if (fs.existsSync(waveformPath)) {
      episode.waveform = JSON.parse(fs.readFileSync(waveformPath, "utf-8"));
    }
  }

  episodes.sort((a, b) => {
    const dateA = new Date(a.date).getTime();
    const dateB = new Date(b.date).getTime();
    if (dateA !== dateB) return dateB - dateA;
    return b.title.localeCompare(a.title);
  });

  const ahPositions = episodes
    .map((e, i) => ({ episode: e, pos: i }))
    .filter((x) => x.episode.type === "aural-homework")
    .map((x) => x.pos);

  const auralHomework = episodes
    .filter((e) => e.type === "aural-homework")
    .sort((a, b) => b.id.localeCompare(a.id));

  for (let i = 0; i < ahPositions.length; i++) {
    episodes[ahPositions[i]] = auralHomework[i];
  }

  return episodes;
}
