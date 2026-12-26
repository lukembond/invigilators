interface PlaybackItem {
  artist: string;
  title: string;
  start: number;
  end: number | null;
}

export const bindScrobblePlayback = (
  audio: HTMLAudioElement,
  getItem: () => PlaybackItem | null
) => {
  let started = false;
  let playing = false;

  const update = () => {
    const item = started ? getItem() : null;
    const fields = {
      scrobbleArtist: item?.artist,
      scrobbleTitle: item?.title,
      scrobbleDuration:
        item && item.end !== null && item.end > item.start
          ? String(Math.floor(item.end - item.start))
          : undefined,
      scrobblePosition: item
        ? String(Math.max(0, Math.floor(audio.currentTime - item.start)))
        : undefined,
    };
    for (const [key, value] of Object.entries(fields)) {
      if (audio.dataset[key] === value) continue;
      if (value === undefined) delete audio.dataset[key];
      else audio.dataset[key] = value;
    }
    audio.toggleAttribute("data-scrobble-playing", Boolean(item) && playing && !audio.paused);
  };

  audio.addEventListener("playing", () => {
    started = playing = true;
    update();
  });
  for (const event of ["pause", "waiting"]) {
    audio.addEventListener(event, () => {
      playing = false;
      update();
    });
  }
  for (const event of ["ended", "emptied", "error"]) {
    audio.addEventListener(event, () => {
      started = playing = false;
      update();
    });
  }
  for (const event of ["timeupdate", "seeked", "durationchange"]) {
    audio.addEventListener(event, update);
  }
  return update;
};
