// Injecté par twitch.rs dans tous les cadres de la fenêtre Twitch, avant leurs scripts ; n'agit que
// dans le lecteur intégré (player.twitch.tv). Meilleure qualité imposée, son activé, puis le script
// vaft (blocage des pubs) s'il est activé (inséré à la place du marqueur ci-dessous).
if (location.hostname === 'player.twitch.tv') {
  // Une erreur ici ne doit pas empêcher vaft (ajouté ensuite) de tourner.
  try { (function () {
    // Réglages relus par le lecteur à son démarrage : qualité « source » (chunked), son actif.
    try {
      localStorage.setItem('video-quality', JSON.stringify({ default: 'chunked' }));
      localStorage.setItem('video-muted', JSON.stringify({ default: false }));
    } catch (e) {}

    // Lecteur de Twitch (instance du MediaPlayer) retrouvé dans l'arbre React de la page.
    function findPlayer() {
      const root = document.querySelector('#root');
      if (!root) return null;
      const key = Object.keys(root).find((k) => k.startsWith('__reactContainer'));
      let node = key ? root[key] : root._reactRootContainer && root._reactRootContainer._internalRoot && root._reactRootContainer._internalRoot.current;
      const stack = node ? [node] : [];
      let visited = 0;
      while (stack.length && visited++ < 20000) {
        node = stack.pop();
        const props = node.memoizedProps;
        const instance = props && props.mediaPlayerInstance;
        if (instance) return instance.playerInstance || instance;
        if (node.sibling) stack.push(node.sibling);
        if (node.child) stack.push(node.child);
      }
      return null;
    }

    // Qualité la plus haute (définition, puis images par seconde, puis débit) imposée dès que les
    // qualités sont connues, et de nouveau si le lecteur repasse en automatique ou change de flux.
    // Lecture relancée avec le son quand le lecteur se retrouve en pause ou muet sans que
    // l'utilisateur l'ait voulu : au démarrage (le direct commence dès le clic qui l'a ouvert) et
    // après chaque rechargement du lecteur (fin d'une pause pub : vaft recharge le lecteur, qui
    // revient en pause et muet). Une pause ou une coupure du son faite à la main dans le lecteur
    // (clic, touche) est respectée jusqu'à la prochaine action de l'utilisateur.
    // Relance faite comme l'utilisateur, par les boutons du lecteur : l'appel play() du lecteur reste
    // sans effet quand il a été recréé à l'arrêt. Il faut deux constats de suite (lecteur en cours de
    // changement d'état sinon) avant de cliquer.
    let player = null;
    const opened = Date.now();
    let userPaused = false;
    let userMuted = false;
    let lastUser = 0;
    let pausedTicks = 0;
    let mutedTicks = 0;
    // Journal des relances et des actions de l'utilisateur (outils de développement), 40 au plus.
    const note = (text) => {
      const log = (window.__romcloudLog = window.__romcloudLog || []);
      log.push(((Date.now() - opened) / 1000).toFixed(1) + 's ' + text);
      if (log.length > 40) log.shift();
    };
    const onUser = (e) => {
      note('action ' + (e && e.type) + (e && e.key ? ':' + e.key : ''));
      lastUser = Date.now();
      // État relevé une fois l'action du lecteur faite (bouton, clic sur l'image, raccourci).
      setTimeout(() => {
        const video = document.querySelector('video');
        if (!video) return;
        userPaused = video.paused;
        userMuted = video.muted;
        note('état voulu : ' + (userPaused ? 'pause' : 'lecture') + (userMuted ? ', muet' : ', son'));
      }, 400);
    };
    // Clic sur l'image du lecteur : sans effet (Twitch y met en pause ; un effleurement du pavé
    // tactile ou un clic involontaire en bougeant la souris coupait le direct). La pause reste au
    // bouton Lecture / Pause de la barre du lecteur.
    const onImage = (e) => e.target && e.target.closest && e.target.closest('[data-a-target="player-overlay-click-handler"]');
    for (const type of ['click', 'mousedown', 'mouseup', 'pointerup']) {
      window.addEventListener(type, (e) => {
        if (!onImage(e)) return;
        e.stopImmediatePropagation();
        if (type === 'click') e.preventDefault();
      }, true);
    }
    window.addEventListener('pointerdown', (e) => {
      if (!onImage(e)) onUser(e);
    }, { capture: true, passive: true });
    window.addEventListener('keydown', onUser, { capture: true, passive: true });
    window.addEventListener('wheel', onUser, { capture: true, passive: true });
    const press = (target) => {
      note('relance : ' + target);
      const button = document.querySelector('[data-a-target="' + target + '"]');
      if (button) button.click();
      return !!button;
    };
    function best() {
      const starting = Date.now() - opened < 20000;
      try {
        // Avertissement de contenu (« Commencer à regarder », contenu pour adultes) : accepté, le
        // clic qui a ouvert le direct suffit.
        const gate = document.querySelector('[data-a-target="content-classification-gate-overlay-start-watching-button"], [data-a-target="player-overlay-mature-accept"]');
        if (gate) gate.click();
        const video = document.querySelector('video');
        if (video && Date.now() - lastUser > 1000) {
          pausedTicks = video.paused && !video.ended && !userPaused ? pausedTicks + 1 : 0;
          if (pausedTicks >= 2) {
            if (!press('player-play-pause-button')) video.play().catch(() => {});
            pausedTicks = 0;
          }
          mutedTicks = video.muted && !userMuted ? mutedTicks + 1 : 0;
          if (mutedTicks >= 2) {
            if (!press('player-mute-unmute-button')) video.muted = false;
            mutedTicks = 0;
          }
        }
        // Lecteur relu à chaque tour : un rechargement (fin de pub) en crée un nouveau.
        player = findPlayer();
        const qualities = player && player.getQualities ? player.getQualities() : [];
        if (qualities.length) {
          const score = (q) => (q.height || 0) * 1e6 + (q.framerate || 0) * 1e3 + (q.bitrate || 0) / 1e6;
          const top = qualities.reduce((a, b) => (score(b) > score(a) ? b : a));
          const current = player.getQuality && player.getQuality();
          const auto = player.isAutoQualityMode && player.isAutoQualityMode();
          if (auto || !current || current.group !== top.group) player.setQuality(top);
        }
      } catch (e) {
        player = null;
      }
      setTimeout(best, starting ? 500 : 1000);
    }
    setTimeout(best, 500);

    // Bandeaux du haut de Twitch (titre, Suivre, S'abonner ; texte d'une pause pub) masqués : la
    // fenêtre a sa propre barre.
    const style = document.createElement('style');
    style.textContent = '.video-player__overlay .top-bar, .video-player__overlay > div:has([data-a-target="video-ad-label"]) { display: none !important; }';
    // Document encore vide au démarrage : feuille ajoutée dès qu'il a sa racine.
    const addStyle = () => {
      if (!document.documentElement) return false;
      document.documentElement.appendChild(style);
      return true;
    };
    if (!addStyle()) {
      const watcher = new MutationObserver(() => addStyle() && watcher.disconnect());
      watcher.observe(document, { childList: true });
    }

    // Souris sur le lecteur : signalée à la page (twitch.js), qui affiche sa barre et son carrousel
    // (un cadre ne lui transmet pas ses mouvements de souris).
    // Session préchauffée (pub d'entrée écoulée, twitch_warm.rs) demandée par vaft : la page
    // (twitch.js) la demande à RomCloud et répond par message ; null après 1,5 s sans réponse.
    const warmWaiters = new Map();
    window.__romcloudWarm = (channel) => new Promise((resolve) => {
      if (window.parent === window) return resolve(null);
      const id = Math.random().toString(36).slice(2);
      warmWaiters.set(id, resolve);
      window.parent.postMessage({ romcloud: 'warm-request', id, channel }, 'https://tauri.localhost');
      setTimeout(() => {
        if (warmWaiters.delete(id)) resolve(null);
      }, 1500);
    });
    window.addEventListener('message', (e) => {
      if (e.origin !== 'https://tauri.localhost' || !e.data || e.data.romcloud !== 'warm') return;
      const resolve = warmWaiters.get(e.data.id);
      if (!resolve) return;
      warmWaiters.delete(e.data.id);
      resolve(typeof e.data.m3u8 === 'string' && e.data.m3u8.startsWith('#EXTM3U') ? e.data.m3u8 : null);
    });

    let last = 0;
    window.addEventListener('mousemove', () => {
      const now = Date.now();
      if (now - last < 250 || window.parent === window) return;
      last = now;
      window.parent.postMessage({ romcloud: 'activity' }, '*');
    }, { passive: true, capture: true });
  })(); } catch (e) { console.error('RomCloud player script', e); }
  /*VAFT*/
}
