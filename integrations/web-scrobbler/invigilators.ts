export {};

Connector.playerSelector = "[data-scrobble-player]";

const getAudio = () =>
  document.querySelector<HTMLAudioElement>("[data-scrobble-player] audio[data-scrobble-title]");

Connector.isPlaying = () => getAudio()?.hasAttribute("data-scrobble-playing") ?? false;
Connector.getTrackInfo = () => {
  const data = getAudio()?.dataset;
  if (!data) return null;

  return {
    artist: data.scrobbleArtist,
    track: data.scrobbleTitle,
    duration: data.scrobbleDuration === undefined ? null : Number(data.scrobbleDuration),
    currentTime: Number(data.scrobblePosition),
  };
};
