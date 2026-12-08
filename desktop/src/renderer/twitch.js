// Fenêtre Twitch (ouverte par twitch.rs, réglages dans window.__TWITCH__) : lecteur intégré officiel
// de Twitch, domaine de la page (tauri.localhost) donné en « parent », et carrousel des autres directs
// (chaînes suivies puis directs populaires) en bas de l'écran.
// Manette : ◀ ▶ choisir un direct, A le regarder, B fermer, Start plein écran.
// Clavier : ← → choisir, Entrée regarder, Échap fermer, F11 plein écran.
(function () {
  // Autre chaîne ouverte dans la même fenêtre : réglages laissés par twitch.rs avant le rechargement.
  const cfg = (() => {
    try {
      return JSON.parse(sessionStorage.getItem('twitch') || 'null') || window.__TWITCH__ || {};
    } catch {
      return window.__TWITCH__ || {};
    }
  })();
  const en = cfg.language === 'en';
  const T = en
    ? { close: '← Back', full: 'Full screen', fx: { off: 'Picture: original', light: 'Picture: light', strong: 'Picture: strong' }, adblock: 'Ad blocking (vaft)', rail: 'Other live streams', fav: 'Followed', viewers: (n) => `${n} viewers`,
        hint: (k) => `◀ ▶ choose · ${k.A} / Enter watch · ${k.B} / Esc back · ${k.Y} / I picture · ${k.START} / F11 full screen` }
    : { close: '← Retour', full: 'Plein écran', fx: { off: 'Image : d’origine', light: 'Image : légère', strong: 'Image : forte' }, adblock: 'Pubs bloquées (vaft)', rail: 'Autres directs', fav: 'Suivie', viewers: (n) => `${n} spectateurs`,
        hint: (k) => `◀ ▶ choisir · ${k.A} / Entrée regarder · ${k.B} / Échap retour · ${k.Y} / I image · ${k.START} / F11 plein écran` };
  const $ = (id) => document.getElementById(id);
  const ipc = (channel, ...args) => window.__TAURI__.core.invoke('ipc', { channel, args }).catch(() => null);
  const current = (cfg.channel || '').toLowerCase();
  const parent = encodeURIComponent(location.hostname);

  document.documentElement.lang = en ? 'en' : 'fr';
  $('title').textContent = cfg.title || cfg.channel || 'Twitch';
  $('closeBtn').textContent = T.close;
  $('fullBtn').textContent = T.full;
  $('adblock').textContent = T.adblock;
  $('adblock').classList.toggle('hidden', !cfg.adblock);
  $('railTitle').textContent = T.rail;
  // Aide aux boutons de la manette qui sert (gamepad.js) : PlayStation pour une manette Sony, Xbox
  // sinon (par défaut).
  const Pad = window.RomCloudGamepad;
  let family = null;
  function setFamily(next) {
    if (next === family) return;
    family = next;
    const k = {};
    for (const b of ['A', 'B', 'Y', 'START']) k[b] = Pad.buttonLabel(family, b);
    $('hint').textContent = T.hint(k);
  }
  // Fabricant inconnu (manette XInput…) : la famille retenue par la fenêtre principale (gamepad.js).
  const guess = (id) => {
    let stored = null;
    try { stored = localStorage.getItem('romcloud.padFamily'); } catch {}
    return Pad.detectFamily(id) || (['xbox', 'ps', 'nintendo'].includes(stored) ? stored : 'xbox');
  };
  setFamily(guess([...(navigator.getGamepads ? navigator.getGamepads() : [])].find(Boolean)?.id));
  window.addEventListener('gamepadconnected', (e) => setFamily(guess(e.gamepad.id)));

  // Lecteur : lecture immédiate avec le son (qualité maximale imposée par le script injecté).
  const player = document.createElement('iframe');
  player.src = `https://player.twitch.tv/?channel=${encodeURIComponent(current)}&parent=${parent}&autoplay=true&muted=false`;
  player.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
  player.allowFullscreen = true;
  $('player').appendChild(player);

  const close = () => ipc('twitch:close');
  const fullscreen = () => ipc('twitch:fullscreen');
  // Amélioration de l'image (netteté CAS et débanding, faite dans le lecteur : twitch_player.js) :
  // d'origine, légère ou forte ; le choix est gardé pour les prochains directs.
  const LEVELS = ['off', 'light', 'strong'];
  let enhance = LEVELS.includes(cfg.enhance) ? cfg.enhance : 'light';
  const sendEnhance = () => player.contentWindow?.postMessage({ romcloud: 'enhance', level: enhance }, 'https://player.twitch.tv');
  function paintEnhance() {
    $('fxBtn').textContent = T.fx[enhance];
    $('fxBtn').classList.toggle('on', enhance !== 'off');
  }
  function cycleEnhance() {
    enhance = LEVELS[(LEVELS.indexOf(enhance) + 1) % LEVELS.length];
    paintEnhance();
    sendEnhance();
    ipc('twitch:enhance', enhance);
    // Rechargement de la page (autre direct) : niveau gardé aussi dans ses réglages.
    try {
      sessionStorage.setItem('twitch', JSON.stringify({ ...cfg, enhance }));
    } catch {}
  }
  paintEnhance();
  $('fxBtn').onclick = cycleEnhance;
  $('closeBtn').onclick = close;
  $('fullBtn').onclick = fullscreen;

  // Barre et carrousel masqués après 4 s sans souris, clavier ni manette.
  let idleTimer = 0;
  const isIdle = () => document.body.classList.contains('idle');
  function wake() {
    document.body.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => document.body.classList.add('idle'), 4000);
  }
  document.addEventListener('mousemove', wake);
  // Souris sur le lecteur : signalée par le script injecté dans son cadre (twitch_player.js).
  // Session préchauffée demandée par vaft dans le lecteur : liste des qualités sans pub d'entrée
  // (twitch_warm.rs), ou null.
  const warmUsed = new Set();
  window.addEventListener('message', async (e) => {
    if (e.origin !== 'https://player.twitch.tv' || !e.data) return;
    if (e.data.romcloud === 'activity') wake();
    if (e.data.romcloud === 'enhance-request') sendEnhance();
    if (e.data.romcloud === 'warm-request' && e.source) {
      // Une fois par direct ouvert : au premier démarrage du lecteur seulement. Un rechargement du
      // lecteur (fin d'une pause pub) ne démarre pas sur une session déjà lue (il resterait à
      // l'arrêt) : il passe par la demande normale.
      const channel = String(e.data.channel || '').toLowerCase();
      const first = !warmUsed.has(channel);
      warmUsed.add(channel);
      const m3u8 = cfg.adblock && first ? await ipc('twitch:warmed', channel) : null;
      // Suivi (outils de développement) : sessions préchauffées demandées et données.
      (window.__warmLog = window.__warmLog || []).push({ channel: e.data.channel, warm: !!m3u8 });
      e.source.postMessage({ romcloud: 'warm', id: e.data.id, m3u8 }, 'https://player.twitch.tv');
    }
  });
  wake();

  // --- Carrousel des autres directs ---
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const viewers = (n) => T.viewers(n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace('.', en ? '.' : ',')} k` : n);
  let streams = [];
  let sel = 0;

  function cardHtml(s, i) {
    const img = (s.thumbnail_url || '').replace('{width}', '440').replace('{height}', '248');
    return `<button class="card${i === sel ? ' sel' : ''}" data-i="${i}" title="${esc(s.title)}">
        <div class="thumb">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : ''}
          <span class="live">LIVE</span>${s.fav ? `<span class="fav">${esc(T.fav)}</span>` : ''}
          <span class="viewers">${esc(viewers(s.viewer_count || 0))}</span></div>
        <div class="name">${esc(s.user_name || s.user_login)}</div>
        <div class="meta">${esc(s.game_name || '')}${s.title ? ` · ${esc(s.title)}` : ''}</div>
      </button>`;
  }

  function paint() {
    document.body.classList.toggle('no-rail', !streams.length);
    $('railTrack').innerHTML = streams.map(cardHtml).join('');
    for (const el of $('railTrack').children) el.onclick = () => watch(Number(el.dataset.i));
    reveal();
  }

  // Carte choisie centrée en faisant défiler le carrousel seul. Pas de scrollIntoView : carrousel
  // masqué (glissé sous le bas de l'écran), il faisait défiler toute la page, lecteur compris (image
  // remontée d'un tiers, noir en dessous).
  function reveal() {
    const track = $('railTrack');
    const el = track.children[sel];
    if (el) track.scrollTo({ left: el.offsetLeft - (track.clientWidth - el.offsetWidth) / 2, behavior: 'smooth' });
  }
  // Page jamais défilée (sécurité : focus ou autre défilement imprévu).
  window.addEventListener('scroll', () => {
    if (document.scrollingElement.scrollTop || document.scrollingElement.scrollLeft) document.scrollingElement.scrollTo(0, 0);
  });

  function select(i) {
    if (!streams.length) return;
    sel = Math.max(0, Math.min(streams.length - 1, i));
    [...$('railTrack').children].forEach((el, k) => el.classList.toggle('sel', k === sel));
    reveal();
  }

  function watch(i) {
    const s = streams[i];
    if (s) ipc('twitch:watch', s.user_login, s.user_name || s.user_login);
  }

  // Chaînes suivies en direct d'abord, puis directs populaires ; sans la chaîne en cours ni doublons.
  async function load() {
    const [followed, top] = await Promise.all([ipc('twitch:followed'), ipc('twitch:streams', '')]);
    const seen = new Set([current]);
    const list = [];
    for (const [items, fav] of [[followed, true], [top, false]]) {
      for (const s of Array.isArray(items) ? items : []) {
        const login = (s.user_login || '').toLowerCase();
        if (!login || seen.has(login)) continue;
        seen.add(login);
        list.push({ ...s, fav });
      }
    }
    const selected = streams[sel] && streams[sel].user_login;
    streams = list;
    const keep = streams.findIndex((s) => s.user_login === selected);
    sel = keep >= 0 ? keep : 0;
    paint();
    // Directs du carrousel préchauffés (pub d'entrée écoulée d'avance) : chaînes suivies, puis les
    // premiers directs populaires ; la chaîne en cours aussi, pour y revenir.
    if (cfg.adblock) ipc('twitch:warm', [current, ...streams.slice(0, 16).map((s) => s.user_login)]);
  }
  load();
  setInterval(load, 90_000);

  // Premier appui sur une flèche : le carrousel réapparaît, sans changer de direct choisi.
  function move(delta) {
    const hidden = isIdle();
    wake();
    if (!hidden) select(sel + delta);
  }

  // Clavier : seulement quand la page (pas le cadre du lecteur) a le focus.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    else if (e.key === 'F11') fullscreen();
    else if (e.key === 'i' || e.key === 'I') cycleEnhance();
    else if (e.key === 'ArrowLeft') move(-1);
    else if (e.key === 'ArrowRight') move(1);
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') wake();
    else if (e.key === 'Enter') {
      if (isIdle()) wake();
      else watch(sel);
    } else return;
    e.preventDefault();
  });
  // Un clic dans le lecteur lui donne le focus : rendu à la page pour que le clavier reste actif.
  window.addEventListener('blur', () => setTimeout(() => {
    if (document.activeElement !== player) return; // fenêtre quittée (autre application) : rien
    player.blur();
    window.focus();
  }, 0));

  // Manette : boutons de la disposition standard ; flèches et stick gauche répétés quand on les tient.
  const ACTIONS = {
    0: () => (isIdle() ? wake() : watch(sel)),
    1: close,
    3: cycleEnhance,
    9: fullscreen,
    12: wake,
    13: wake,
    14: () => move(-1),
    15: () => move(1),
  };
  let prev = new Set();
  let held = { key: null, next: 0 };
  function poll(now) {
    const pressed = new Set();
    for (const pad of navigator.getGamepads ? navigator.getGamepads() : []) {
      if (!pad) continue;
      if (pad.buttons.some((b) => b.pressed)) setFamily(guess(pad.id));
      pad.buttons.forEach((b, i) => b.pressed && pressed.add(i));
      const x = pad.axes[0] || 0;
      if (x < -0.6) pressed.add(14);
      if (x > 0.6) pressed.add(15);
    }
    for (const i of pressed) {
      if (prev.has(i)) continue;
      wake();
      ACTIONS[i]?.();
      if (i === 14 || i === 15) held = { key: i, next: now + 400 };
    }
    if (held.key !== null && pressed.has(held.key) && now >= held.next) {
      ACTIONS[held.key]();
      held.next = now + 120;
    } else if (held.key !== null && !pressed.has(held.key)) {
      held = { key: null, next: 0 };
    }
    prev = pressed;
    requestAnimationFrame(poll);
  }
  requestAnimationFrame(poll);
})();
