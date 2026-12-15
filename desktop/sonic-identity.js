const SOUND_PATHS = Object.freeze({
  startup: new URL('../assets/sounds/dreamer-intro.wav', import.meta.url).href,
  ready: new URL('../assets/sounds/dream-ready.wav', import.meta.url).href,
});

export function createSonicIdentity({ AudioCtor = globalThis.Audio, onError = () => {} } = {}) {
  let preferences = { soundVolume: 70, soundMuted: false, startupSoundEnabled: true, dreamReadySoundEnabled: true };
  const active = new Set();
  const preloaded = {};
  if (typeof AudioCtor === 'function') for (const kind of ['startup', 'ready']) {
    try { const audio = new AudioCtor(SOUND_PATHS[kind]); audio.preload = 'auto'; audio.load?.(); preloaded[kind] = audio; }
    catch (error) { onError(kind, error); }
  }

  function updateVolumes() {
    const base = Math.max(0, Math.min(100, Number(preferences.soundVolume) || 0)) / 100;
    const mixed = base / Math.sqrt(Math.max(1, active.size));
    for (const audio of active) audio.volume = mixed;
  }

  function setPreferences(next = {}) {
    preferences = { ...preferences, ...next };
    updateVolumes();
  }

  function play(kind, { preview = false } = {}) {
    if (preferences.soundMuted) return null;
    if (!preview && (kind === 'startup' ? !preferences.startupSoundEnabled : !preferences.dreamReadySoundEnabled)) return null;
    const volume = Math.max(0, Math.min(100, Number(preferences.soundVolume) || 0)) / 100;
    if (volume === 0) return null;
    if (typeof AudioCtor !== 'function') { onError(kind, new Error('Audio playback is unavailable.')); return null; }
    let audio;
    try {
      audio = !preview && kind === 'startup' && preloaded.startup ? preloaded.startup : new AudioCtor(SOUND_PATHS[kind]);
      audio.preload = 'auto';
      audio.playbackRate = 1;
      audio.volume = volume / Math.sqrt(Math.max(1, active.size + 1));
      audio.preservesPitch = true;
      active.add(audio);
      const remove = () => { if (active.delete(audio)) updateVolumes(); };
      audio.currentTime = 0;
      audio.addEventListener?.('ended', remove, { once: true });
      audio.addEventListener?.('error', () => { remove(); onError(kind, new Error('The bundled sound could not be played.')); }, { once: true });
      // Rebalance all active cues as soon as this one joins the mix. Without
      // this, the first cue keeps the full master level when a second overlaps.
      updateVolumes();
      const requestedAt = globalThis.performance?.now?.() ?? Date.now();
      let started = false, failed = false;
      let result, startedPlayback;
      try { result = audio.play(); } catch (error) { failed = true; onError(kind, error); }
      startedPlayback = Promise.resolve(result).then(() => { started = true; return true; }, error => { failed = true; onError(kind, error); return false; });
      return {
        audio,
        started: startedPlayback,
        release() { try { audio.pause(); } catch {} remove(); },
        // Audio time is the startup animation's master clock. If playback is
        // blocked, fall back to monotonic time so the app always proceeds.
        elapsed: () => started ? audio.currentTime : failed ? ((globalThis.performance?.now?.() ?? Date.now()) - requestedAt) / 1000 : 0,
      };
    } catch (error) {
      if (audio) active.delete(audio);
      onError(kind, error);
      return null;
    }
  }

  return {
    setPreferences,
    playStartup: () => play('startup'),
    playReady: () => play('ready'),
    previewStartup: () => play('startup', { preview: true }),
    previewReady: () => play('ready', { preview: true }),
    dispose() { for (const audio of active) { try { audio.pause(); } catch {} } active.clear(); },
  };
}

export { SOUND_PATHS };
