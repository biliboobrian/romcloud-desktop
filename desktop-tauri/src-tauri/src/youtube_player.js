// Injecté par youtube.rs dans tous les cadres de la fenêtre YouTube, avant leurs scripts ; n'agit que
// dans le lecteur intégré (youtube.com/embed). Commandes de la page youtube.html (lecture, pause,
// avance, passages SponsorBlock à sauter), état du lecteur renvoyé à la page, meilleure qualité ;
// pubs retirées si le bloqueur est actif (marqueur remplacé par youtube.rs).
if (/(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname) && location.pathname.startsWith('/embed/')) {
  (function () {
    const PAGE = 'https://tauri.localhost';
    const send = (data) => { if (window.parent !== window) window.parent.postMessage({ romcloud: 'yt', ...data }, PAGE); };
    // Feuille de style ajoutée dès que le document existe (le script tourne avant sa création).
    const addStyle = (css) => {
      const style = document.createElement('style');
      style.textContent = css;
      const add = () => (document.head || document.documentElement).appendChild(style);
      if (document.documentElement) add();
      else new MutationObserver((_, observer) => {
        if (!document.documentElement) return;
        observer.disconnect();
        add();
      }).observe(document, { childList: true });
      // Remplacé par le chargement de la page : remis une fois le document prêt.
      document.addEventListener('DOMContentLoaded', () => { if (!style.isConnected) add(); });
    };

    if (/*ADBLOCK*/false) {
      // --- Pubs : données de pub retirées des réponses du lecteur (comme le filtre « json-prune » des
      // bloqueurs), et pub qui passerait quand même accélérée puis sautée. ---
      const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams', 'adBreakParams'];
      const prune = (obj) => {
        if (!obj || typeof obj !== 'object') return obj;
        for (const target of [obj, obj.playerResponse, obj.response]) {
          if (target && typeof target === 'object') for (const k of AD_KEYS) if (k in target) delete target[k];
        }
        return obj;
      };
      const parse = JSON.parse;
      JSON.parse = function (text, reviver) {
        return prune(parse.call(this, text, reviver));
      };
      const fetch0 = window.fetch;
      window.fetch = async function (input, init) {
        const response = await fetch0.apply(this, arguments);
        const url = String((input && input.url) || input || '');
        if (!/\/youtubei\/v1\/(player|next|get_watch)/.test(url) || !response.ok) return response;
        try {
          const text = await response.clone().text();
          const pruned = JSON.stringify(prune(parse(text)));
          return new Response(pruned, { status: response.status, statusText: response.statusText, headers: response.headers });
        } catch (e) {
          return response;
        }
      };
      // Variables de la page lues par le lecteur au démarrage.
      for (const name of ['ytInitialPlayerResponse', 'ytPlayerResponse']) {
        let value;
        try {
          Object.defineProperty(window, name, { configurable: true, get: () => value, set: (v) => { value = prune(v); } });
        } catch (e) {}
      }
      addStyle('.video-ads, .ytp-ad-module, .ytp-ad-overlay-container, .ytp-ad-image-overlay, .ytp-ad-text-overlay, .ytp-paid-content-overlay { display: none !important; }');
      let silenced = false;
      setInterval(() => {
        const player = document.querySelector('.html5-video-player');
        const video = document.querySelector('video');
        if (!player || !video) return;
        if (!player.classList.contains('ad-showing')) {
          // Fin de la pub : son et vitesse rendus à la vidéo.
          if (silenced) {
            silenced = false;
            video.muted = false;
            video.playbackRate = 1;
          }
          return;
        }
        silenced = true;
        const skip = document.querySelector('.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, .ytp-ad-skip-button-slot button');
        if (skip) skip.click();
        video.muted = true;
        if (Number.isFinite(video.duration) && video.duration > 0) {
          video.playbackRate = 16;
          video.currentTime = Math.max(0, video.duration - 0.1);
        }
        send({ type: 'ad' });
      }, 250);
    }

    // Écran de fin et suggestions à la pause masqués : la page passe à la vidéo suivante de sa liste.
    addStyle('.ytp-pause-overlay, .ytp-endscreen-content, .ytp-ce-element, .ytp-chrome-top-buttons { display: none !important; }');

    const player = () => document.getElementById('movie_player');
    const video = () => document.querySelector('video');

    // Meilleure qualité disponible, une fois les qualités connues.
    let qualitySet = false;
    function bestQuality() {
      const p = player();
      if (qualitySet || !p || !p.getAvailableQualityLevels) return;
      const levels = p.getAvailableQualityLevels().filter((q) => q !== 'auto');
      if (!levels.length) return;
      qualitySet = true;
      try {
        p.setPlaybackQualityRange(levels[0], levels[0]);
        p.setPlaybackQuality && p.setPlaybackQuality(levels[0]);
      } catch (e) {}
    }

    // Passages SponsorBlock à sauter : [[début, fin, catégorie]], donnés par la page.
    let segments = [];
    let lastSkip = -1;
    function skipSegments(v) {
      if (!segments.length || document.querySelector('.html5-video-player.ad-showing')) return;
      const t = v.currentTime;
      for (const [start, end, category] of segments) {
        if (t >= start && t < end - 0.3 && end - start > 0.5 && lastSkip !== start) {
          lastSkip = start;
          v.currentTime = end;
          send({ type: 'skipped', category });
          return;
        }
      }
    }

    // Commandes de la page.
    window.addEventListener('message', (e) => {
      if (e.origin !== PAGE || !e.data || e.data.romcloud !== 'yt') return;
      const v = video();
      const p = player();
      const d = e.data;
      if (d.cmd === 'segments') {
        segments = Array.isArray(d.segments) ? d.segments : [];
        lastSkip = -1;
      } else if (!v) {
        return;
      } else if (d.cmd === 'toggle') {
        if (v.paused || v.ended) (p && p.playVideo ? p.playVideo() : v.play());
        else (p && p.pauseVideo ? p.pauseVideo() : v.pause());
      } else if (d.cmd === 'seek') {
        const to = Math.max(0, Math.min((v.duration || 0) - 0.5, v.currentTime + Number(d.delta || 0)));
        if (p && p.seekTo) p.seekTo(to, true);
        else v.currentTime = to;
      } else if (d.cmd === 'captions') {
        const button = document.querySelector('.ytp-subtitles-button');
        if (button) button.click();
      }
    });

    // État du lecteur pour la page (barre de progression, vidéo suivante à la fin, erreurs).
    setInterval(() => {
      bestQuality();
      const v = video();
      const error = document.querySelector('.ytp-error');
      if (error && error.offsetParent !== null) {
        send({ type: 'error', text: (error.innerText || '').trim().slice(0, 300) });
        return;
      }
      if (!v) return;
      skipSegments(v);
      const ad = !!document.querySelector('.html5-video-player.ad-showing');
      send({ type: 'state', time: v.currentTime, duration: v.duration || 0, paused: v.paused, ended: v.ended, ad });
    }, 250);

    // Souris sur le lecteur : la page réaffiche ses commandes.
    let last = 0;
    window.addEventListener('mousemove', () => {
      const now = Date.now();
      if (now - last < 250) return;
      last = now;
      send({ type: 'activity' });
    }, true);
  })();
}
