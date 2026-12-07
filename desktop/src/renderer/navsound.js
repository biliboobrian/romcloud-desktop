// Petits bruits de navigation (manette et clavier) : sélection qui passe à un autre élément (jeu,
// bouton, menu) ou à un autre onglet. Synthétisés à la volée (Web Audio), sans fichier son : un
// « tic » bref et doux, plus grave et un peu plus long pour un onglet. Chargé avant app.js, qui
// décide quand les jouer (réglage « navSounds »).
(function () {
  let ctx = null;
  let last = 0;

  // Réglages de chaque bruit : fréquence de départ et d'arrivée (Hz), durée (s) et volume.
  const SOUNDS = {
    move: { from: 1320, to: 1080, duration: 0.05, volume: 0.05 },
    tab: { from: 760, to: 620, duration: 0.09, volume: 0.06 },
  };

  function context() {
    if (!ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      ctx = new Ctx();
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  function play(kind = 'move') {
    const sound = SOUNDS[kind] || SOUNDS.move;
    const audio = context();
    if (!audio) return;
    // Sélection qui défile vite (flèche tenue) : un bruit toutes les 40 ms au plus.
    const now = audio.currentTime;
    if (now - last < 0.04) return;
    last = now;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    const filter = audio.createBiquadFilter();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(sound.from, now);
    osc.frequency.exponentialRampToValueAtTime(sound.to, now + sound.duration);
    // Attaque très courte (pas de clic), puis extinction rapide.
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(sound.volume, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + sound.duration);
    filter.type = 'lowpass';
    filter.frequency.value = 3000;
    osc.connect(filter).connect(gain).connect(audio.destination);
    osc.start(now);
    osc.stop(now + sound.duration + 0.02);
  }

  window.RomCloudSound = { play };
})();
