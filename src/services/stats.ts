import {
  getEpisodeDurationSeconds,
  getEpisodeImage,
  getEpisodePath,
  getTrackStartSeconds,
} from "../scripts/episode";
import { getHearthisApiUrl } from "../scripts/player";
import { mixFormats, type Episode } from "./episodes";

const seriesNames: Record<string, string> = {
  "aural-homework": "Aural Homework",
  mykonos: "Mykonos Sessions",
  other: "Other mixes",
};

export const getSeriesName = (type: string) =>
  seriesNames[type] ?? type.replace(/-/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

const getYear = (episode: Episode) => Number(episode.date.slice(0, 4));

export const getMixCode = (episode: Pick<Episode, "id">) => episode.id.toUpperCase();

const getCueWindow = (episode: Episode, index: number) => {
  const start = getTrackStartSeconds(episode.tracks[index]);
  const next = episode.tracks[index + 1];
  const end = next ? getTrackStartSeconds(next) : getEpisodeDurationSeconds(episode);
  return start !== null &&
    end !== null &&
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    start >= 0 &&
    end > start
    ? { start, end }
    : null;
};

export const buildMixIndex = (episodes: Episode[]) =>
  episodes.map((episode) => {
    const apiUrl = getHearthisApiUrl(episode);

    return {
      id: episode.id,
      type: episode.type,
      series: getSeriesName(episode.type),
      code: getMixCode(episode),
      title: episode.title,
      path: getEpisodePath(episode),
      image: getEpisodeImage(episode),
      colour: episode.cover_colour ?? null,
      date: episode.date,
      location: episode.location,
      length: episode.length,
      format: episode.format ?? null,
      description: episode.description,
      apiUrl,
      tracks: episode.tracks.map((track, index) => ({
        artist: track.artist.trim(),
        title: track.title.trim(),
        label: track.label.trim(),
        cue: apiUrl ? getCueWindow(episode, index) : null,
      })),
    };
  });

export type MixIndex = ReturnType<typeof buildMixIndex>;

const creditKey = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim();

// Groups by a case- and spacing-insensitive name, keeping the first spelling seen.
const tally = <T>(items: T[], getName: (item: T) => string) => {
  const groups = new Map<string, { name: string; count: number; items: T[] }>();
  for (const item of items) {
    const name = getName(item).trim();
    if (!name) continue;
    const key = creditKey(name);
    const group = groups.get(key) ?? { name, count: 0, items: [] };
    group.count++;
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
};

const average = (values: number[]) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

const versionPattern = /\(([^)]*)\)/g;
const remixPattern = /\b(remix|rework|re-?edit|edit|bootleg|dub|mix|rmx|vip)\b/i;
const originalPattern = /\b(original|extended|club|radio|intro)\b/i;
const remixerPattern = /^(.+?)\s+(?:remix|rework|re-?edit|bootleg|rmx)$/i;

const getVersions = (title: string) =>
  [...title.matchAll(versionPattern)].map((match) => match[1].trim());

const isRemix = (title: string) =>
  getVersions(title).some(
    (version) => remixPattern.test(version) && !originalPattern.test(version)
  );

const getRemixer = (title: string) => {
  for (const version of getVersions(title)) {
    const remixer = version.match(remixerPattern)?.[1];
    if (remixer && !originalPattern.test(remixer)) return remixer;
  }
  return null;
};

// Series intros are our own stings, not records, so they stay out of the credit charts.
const introPattern = /^(aural homework|mykonos sessions)\s*[-–:]?\s*intro$/i;
export const isSeriesIntro = ({
  artist,
  title,
}: Pick<Episode["tracks"][number], "artist" | "title">) =>
  introPattern.test(title.trim()) || introPattern.test(`${artist.trim()} ${title.trim()}`);

// "with", "feat.", "vs." and "pres." credit everyone either side.
const collaborationPattern = /\s+(?:with|feat\.|vs\.|pres\.)\s+/i;
const getArtists = (credit: string) => {
  const artists = new Map<string, string>();
  for (const part of credit.split(collaborationPattern)) {
    const artist = part.trim();
    if (artist && !artists.has(creditKey(artist))) artists.set(creditKey(artist), artist);
  }
  return [...artists.values()];
};
const getLeadArtist = (credit: string) => getArtists(credit)[0] ?? "";

// Record shops file "The X" under X, so the crate dividers do too.
const getFilingLetter = (artist: string) => {
  const letter = artist
    .trim()
    .replace(/^the\s+/i, "")
    .charAt(0)
    .toUpperCase();
  return /[A-Z]/.test(letter) ? letter : "#";
};
const filingLetters = ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

// Episodes arrive newest first from getEpisodes; reversing keeps its tie-break rules.
export const oldestFirst = <T extends Pick<Episode, "id">>(items: T[], episodes: Episode[]) =>
  [...items].sort(
    (a, b) =>
      episodes.findIndex(({ id }) => id === b.id) - episodes.findIndex(({ id }) => id === a.id)
  );

const getBaseTitle = (title: string) =>
  title.replace(versionPattern, " ").replace(/\s+/g, " ").trim();

const buildArchiveStats = (episodes: Episode[]) => {
  const plays = episodes.flatMap((episode) =>
    episode.tracks.map((track, index) => ({
      episode,
      track,
      trackIndex: index,
      year: getYear(episode),
      cue: getCueWindow(episode, index),
    }))
  );
  const records = plays.filter(({ track }) => !isSeriesIntro(track));
  const years = episodes.map(getYear);
  const durations = episodes.map((episode) => ({
    episode,
    seconds: getEpisodeDurationSeconds(episode) ?? 0,
  }));
  const sets = durations.filter(({ seconds }) => seconds > 0).sort((a, b) => a.seconds - b.seconds);
  const firstYear = Math.min(...years);
  const lastYear = Math.max(...years);
  const silentYears: number[] = [];
  for (let year = firstYear; year <= lastYear; year++) {
    if (!years.includes(year)) silentYears.push(year);
  }

  const cuts = plays
    .flatMap(({ episode, track, cue }) =>
      cue ? [{ episode, track, seconds: cue.end - cue.start }] : []
    )
    .sort((a, b) => a.seconds - b.seconds);
  const lastBin = 12;
  const bins = Array.from({ length: lastBin + 1 }, (_, minute) => ({
    label: minute === lastBin ? `${minute}+` : String(minute),
    count: cuts.filter(({ seconds }) => Math.min(lastBin, Math.floor(seconds / 60)) === minute)
      .length,
  }));

  const songs = new Map<
    string,
    {
      artist: string;
      title: string;
      episodes: Map<string, Episode>;
      trackIndexes: Map<string, number>;
    }
  >();
  for (const { episode, track, trackIndex } of records) {
    const title = getBaseTitle(track.title);
    const key = `${creditKey(track.artist)}|${creditKey(title)}`;
    const song = songs.get(key) ?? {
      artist: track.artist.trim(),
      title,
      episodes: new Map(),
      trackIndexes: new Map(),
    };
    song.episodes.set(episode.id, episode);
    if (!song.trackIndexes.has(episode.id)) song.trackIndexes.set(episode.id, trackIndex);
    songs.set(key, song);
  }
  const repeats = [...songs.values()]
    .filter((song) => song.episodes.size > 1)
    .map(({ artist, title, episodes: appearances, trackIndexes }) => ({
      artist,
      title,
      mixes: oldestFirst([...appearances.values()], episodes).map((episode) => ({
        id: episode.id,
        trackIndex: trackIndexes.get(episode.id) ?? 0,
        code: getMixCode(episode),
        title: episode.title,
        path: getEpisodePath(episode),
      })),
    }))
    .sort((a, b) => b.mixes.length - a.mixes.length || a.artist.localeCompare(b.artist));

  const labels = tally(records, ({ track }) => track.label);
  const artists = tally(
    records.flatMap((record) =>
      getArtists(record.track.artist).map((artist) => ({ ...record, artist }))
    ),
    ({ artist }) => artist
  );
  const remixes = records.filter(({ track }) => isRemix(track.title)).length;

  return {
    mixes: episodes.length,
    tracks: plays.length,
    hours: Math.round(durations.reduce((sum, { seconds }) => sum + seconds, 0) / 3600),
    firstYear,
    lastYear,
    silentYears,
    locations: tally(episodes, (episode) => episode.location).map(({ name, count, items }) => {
      const locationYears = items.map(getYear);
      return {
        name,
        count,
        first: Math.min(...locationYears),
        last: Math.max(...locationYears),
      };
    }),
    formats: mixFormats
      .map((format) => {
        const items = durations.filter(({ episode }) => episode.format === format);
        return {
          format,
          count: items.length,
          avgTracks: average(items.map(({ episode }) => episode.tracks.length)),
          avgMinutes: average(items.map(({ seconds }) => seconds / 60)),
        };
      })
      .filter(({ count }) => count > 0),
    unknownFormats: episodes.filter((episode) => !episode.format).length,
    artistCount: artists.length,
    artists: artists.slice(0, 10).map(({ name, count, items }) => ({
      name,
      count,
      mixes: new Set(items.map(({ episode }) => episode.id)).size,
    })),
    labelCount: labels.length,
    labels: labels.slice(0, 8).map(({ name, count, items }) => {
      const byYear: Record<number, number> = {};
      for (const { year } of items) byYear[year] = (byYear[year] ?? 0) + 1;
      const labelYears = items.map(({ year }) => year);
      return {
        name,
        count,
        mixes: new Set(items.map(({ episode }) => episode.id)).size,
        byYear,
        first: Math.min(...labelYears),
        last: Math.max(...labelYears),
      };
    }),
    remixes,
    remixShare: records.length ? remixes / records.length : 0,
    remixers: tally(
      records.flatMap(({ track }) => getRemixer(track.title) ?? []),
      (name) => name
    )
      .filter(({ count }) => count > 1)
      .slice(0, 12)
      .map(({ name, count }) => ({ name, count })),
    crates: filingLetters.map((letter) => {
      const filed = tally(
        records.filter(({ track }) => getFilingLetter(getLeadArtist(track.artist)) === letter),
        ({ track }) => getLeadArtist(track.artist)
      );
      return {
        letter,
        count: filed.reduce((sum, { count }) => sum + count, 0),
        artists: filed.length,
        top: filed[0]?.name ?? null,
      };
    }),
    repeatCount: repeats.length,
    repeats: repeats.slice(0, 8),
    cuts: {
      count: cuts.length,
      median: cuts.length ? cuts[Math.floor(cuts.length / 2)].seconds : null,
      longest: cuts[cuts.length - 1],
      bins,
    },
    shortestSet: sets[0],
    longestSet: sets[sets.length - 1],
  };
};

export type ArchiveStats = ReturnType<typeof buildArchiveStats>;

export const buildSeriesStats = (episodes: Episode[]) => {
  const series = [...new Set(episodes.map((episode) => episode.type))].sort((a, b) =>
    getSeriesName(a).localeCompare(getSeriesName(b))
  );
  return [
    { key: "", name: "All mixes", stats: buildArchiveStats(episodes) },
    ...series.map((type) => ({
      key: type,
      name: getSeriesName(type),
      stats: buildArchiveStats(episodes.filter((episode) => episode.type === type)),
    })),
  ];
};

export type SeriesStats = ReturnType<typeof buildSeriesStats>;

export const buildTimeline = (episodes: Episode[]) => {
  const years = episodes.map(getYear);
  const columns = [];
  for (let year = Math.min(...years); year <= Math.max(...years); year++) {
    columns.push({
      year,
      mixes: oldestFirst(
        episodes.filter((episode) => getYear(episode) === year),
        episodes
      ).map((episode) => ({
        id: episode.id,
        type: episode.type,
        code: getMixCode(episode),
        title: episode.title,
        path: getEpisodePath(episode),
        image: getEpisodeImage(episode),
      })),
    });
  }
  return columns;
};

export type Timeline = ReturnType<typeof buildTimeline>;

export const buildBarcode = (episodes: Episode[], mixes: MixIndex) => {
  const rows = episodes
    .map((episode, mixIndex) => ({
      episode,
      mix: mixes[mixIndex],
      mixIndex,
      seconds: getEpisodeDurationSeconds(episode) ?? 0,
    }))
    .reverse();
  const timed = rows.filter(({ mix, seconds }) => seconds > 0 && mix.tracks.some(({ cue }) => cue));
  const longest = Math.max(...timed.map(({ seconds }) => seconds));

  return {
    longest,
    rows: timed.map(({ episode, mix, mixIndex, seconds }) => ({
      mixIndex,
      id: episode.id,
      type: episode.type,
      code: mix.code,
      title: episode.title,
      path: mix.path,
      seconds,
      width: (seconds / longest) * 100,
      lead: ((mix.tracks.find(({ cue }) => cue)?.cue?.start ?? 0) / seconds) * 100,
      cuts: mix.tracks.flatMap((track, trackIndex) =>
        track.cue
          ? [
              {
                trackIndex,
                artist: track.artist,
                title: track.title,
                start: track.cue.start,
                end: track.cue.end,
                width: ((track.cue.end - track.cue.start) / seconds) * 100,
              },
            ]
          : []
      ),
    })),
    uncharted: rows
      .filter((row) => !timed.includes(row))
      .map(({ episode, mix }) => ({
        id: episode.id,
        type: episode.type,
        code: mix.code,
        path: mix.path,
      })),
  };
};

export type Barcode = ReturnType<typeof buildBarcode>;
