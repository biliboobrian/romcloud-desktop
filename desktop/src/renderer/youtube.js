// Fenêtre YouTube (ouverte par youtube.rs, réglages dans window.__YOUTUBE__) : lecteur intégré
// officiel de YouTube (youtube.com/embed, piloté par youtube_player.js injecté dans son cadre), liste
// de la rangée choisie en carrousel, vidéo suivante à la fin, passages SponsorBlock sautés.
// Manette : A pause / lecture, ◀ ▶ reculer / avancer de 10 s, LB / RB vidéo précédente / suivante,
// ▼ carrousel (◀ ▶ choisir, A regarder, ▲ ou B le fermer), X sous-titres, Y amélioration de l’image,
// B fermer, Start plein écran.
// Clavier : Espace / Entrée, ← →, PageHaut / PageBas, ↓ / ↑, C, I, Échap, F11.
(function () {
  const cfg = (() => {
    try {
      return JSON.parse(sessionStorage.getItem('youtube') || 'null') || window.__YOUTUBE__ || {};
    } catch {
      return window.__YOUTUBE__ || {};
    }
  })();
  const en = cfg.language === 'en';
  const T = en
    ? { close: '← Back', full: 'Full screen', fx: { off: 'Picture: original', light: 'Picture: light', strong: 'Picture: strong' }, adblock: 'Ads blocked', sponsor: 'SponsorBlock', rail: 'Up next', skipped: (c) => `Skipped: ${c}`,
        cats: { sponsor: 'sponsor', selfpromo: 'self-promotion', interaction: 'subscribe reminder', intro: 'intro', outro: 'end cards', preview: 'preview', music_offtopic: 'non-music', filler: 'filler' },
        error: 'This video can’t be played here.', errorNext: 'Next video in a few seconds…', errorLast: (k) => `${k.B} / Esc to go back.`,
        hint: (k) => `${k.A} pause · ◀ ▶ 10 s · ${k.LB} ${k.RB} prev. / next · ▼ list · ${k.X} subtitles · ${k.Y} picture · ${k.B} back · ${k.START} full screen`,
        railHint: (k) => `◀ ▶ choose · ${k.A} watch · ▲ / ${k.B} close the list` }
    : { close: '← Retour', full: 'Plein écran', fx: { off: 'Image : d’origine', light: 'Image : légère', strong: 'Image : forte' }, adblock: 'Pubs bloquées', sponsor: 'SponsorBlock', rail: 'À suivre', skipped: (c) => `Passage sauté : ${c}`,
        cats: { sponsor: 'sponsor', selfpromo: 'autopromotion', interaction: 'rappel d’abonnement', intro: 'intro', outro: 'fin', preview: 'aperçu', music_offtopic: 'hors musique', filler: 'remplissage' },
        error: 'Cette vidéo ne peut pas être lue ici.', errorNext: 'Vidéo suivante dans quelques secondes…', errorLast: (k) => `${k.B} / Échap pour revenir.`,
        hint: (k) => `${k.A} pause · ◀ ▶ 10 s · ${k.LB} ${k.RB} préc. / suiv. · ▼ liste · ${k.X} sous-titres · ${k.Y} image · ${k.B} retour · ${k.START} plein écran`,
        railHint: (k) => `◀ ▶ choisir · ${k.A} regarder · ▲ / ${k.B} fermer la liste` };
  const $ = (id) => document.getElementById(id);
  const ipc = (channel, ...args) => window.__TAURI__.core.invoke('ipc', { channel, args }).catch(() => null);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const list = Array.isArray(cfg.list) ? cfg.list.filter((v) => v && v.id) : [];
  let index = Math.max(0, Math.min(list.length - 1, Number(cfg.index) || 0));
  const sponsor = Array.isArray(cfg.sponsor) ? cfg.sponsor : [];

  document.documentElement.lang = en ? 'en' : 'fr';
  $('closeBtn').textContent = T.close;
  $('fullBtn').textContent = T.full;
  $('railTitle').textContent = T.rail;
  $('badges').innerHTML = `${cfg.adblock ? `<span class="yt-badge">${esc(T.adblock)}</span>` : ''}${sponsor.length ? `<span class="yt-badge alt">${esc(T.sponsor)}</span>` : ''}`;

  // Boutons de la manette qui sert (gamepad.js) ; famille retenue par la fenêtre principale si son
  // fabricant est inconnu.
  const Pad = window.RomCloudGamepad;
  let family = null;
  const keys = () => Object.fromEntries(['A', 'B', 'X', 'Y', 'LB', 'RB', 'START'].map((b) => [b, Pad.buttonLabel(family, b)]));
  function paintHint() {
    $('hint').textContent = (railOpen ? T.railHint : T.hint)(keys());
  }
  const guess = (id) => {
    let stored = null;
    try { stored = localStorage.getItem('romcloud.padFamily'); } catch {}
    return Pad.detectFamily(id) || (['xbox', 'ps', 'nintendo'].includes(stored) ? stored : 'xbox');
  };
  function setFamily(next) {
    if (next === family) return;
    family = next;
    paintHint();
  }

  // --- Lecteur ---
  const ORIGIN = 'https://www.youtube.com';
  let frame = null;
  let state = { time: 0, duration: 0, paused: false };
  let segments = [];
  let segmentsSent = false;
  let errorTimer = 0;
  const post = (data) => frame?.contentWindow?.postMessage({ romcloud: 'yt', ...data }, ORIGIN);

  function play(i) {
    if (!list[i]) return;
    index = i;
    const v = list[index];
    $('title').textContent = v.title || 'YouTube';
    $('channel').textContent = v.channel || '';
    document.title = v.title ? `YouTube — ${v.title}` : 'YouTube';
    $('error').classList.add('hidden');
    clearTimeout(errorTimer);
    state = { time: 0, duration: 0, paused: false };
    segments = [];
    segmentsSent = false;
    paintProgress();
    frame?.remove();
    frame = document.createElement('iframe');
    const params = new URLSearchParams({ autoplay: '1', enablejsapi: '1', rel: '0', playsinline: '1', iv_load_policy: '3', modestbranding: '1', origin: location.origin, widget_referrer: location.origin });
    frame.src = `${ORIGIN}/embed/${encodeURIComponent(v.id)}?${params}`;
    frame.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
    frame.allowFullscreen = true;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    $('player').appendChild(frame);
    loadSegments(v.id);
    paintRail();
    // Rechargement de la page (autre liste) : vidéo en cours gardée.
    try { sessionStorage.setItem('youtube', JSON.stringify({ ...cfg, index, enhance })); } catch {}
  }

  // SponsorBlock : passages de la vidéo demandés par préfixe de l'empreinte SHA-256 de son
  // identifiant (le service ne sait pas quelle vidéo est regardée).
  async function loadSegments(id) {
    if (!sponsor.length) return;
    try {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
      const prefix = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 4);
      const url = `https://sponsor.ajay.app/api/skipSegments/${prefix}?categories=${encodeURIComponent(JSON.stringify(sponsor))}`;
      const response = await fetch(url);
      if (!response.ok) return;
      const entry = (await response.json()).find((e) => e.videoID === id);
      if (!entry || list[index]?.id !== id) return;
      segments = entry.segments.filter((s) => s.actionType === 'skip' || !s.actionType).map((s) => [s.segment[0], s.segment[1], s.category]);
      segmentsSent = false;
      paintProgress();
    } catch {}
  }

  const clock = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor(s / 60) % 60;
    const r = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
  };
  function paintProgress() {
    const d = state.duration || 0;
    $('progressFill').style.width = d ? `${(100 * state.time) / d}%` : '0';
    $('time').textContent = d ? `${clock(state.time)} / ${clock(d)}${state.ad ? ' · pub' : ''}` : '';
    $('progressSegs').innerHTML = d ? segments.map(([a, b]) => `<i style="left:${(100 * a) / d}%;width:${(100 * (b - a)) / d}%"></i>`).join('') : '';
  }

  let toastTimer = 0;
  function toast(text) {
    $('toast').textContent = text;
    $('toast').classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.add('hidden'), 2500);
  }

  // Amélioration de l’image (débanding, FSR 1, faite dans le lecteur : youtube_player.js) : d’origine,
  // légère ou forte ; le choix est gardé pour les prochaines vidéos.
  const LEVELS = ['off', 'light', 'strong'];
  let enhance = LEVELS.includes(cfg.enhance) ? cfg.enhance : 'light';
  const sendEnhance = () => post({ cmd: 'enhance', level: enhance });
  function paintEnhance() {
    $('fxBtn').textContent = T.fx[enhance];
    $('fxBtn').classList.toggle('on', enhance !== 'off');
  }
  function cycleEnhance() {
    enhance = LEVELS[(LEVELS.indexOf(enhance) + 1) % LEVELS.length];
    paintEnhance();
    sendEnhance();
    ipc('youtube:enhance', enhance);
    toast(T.fx[enhance]);
    try { sessionStorage.setItem('youtube', JSON.stringify({ ...cfg, index, enhance })); } catch {}
  }
  paintEnhance();
  $('fxBtn').onclick = cycleEnhance;

  let ended = false;
  window.addEventListener('message', (e) => {
    if (e.origin !== ORIGIN || !e.data || e.data.romcloud !== 'yt' || e.source !== frame?.contentWindow) return;
    const d = e.data;
    if (d.type === 'activity') wake();
    else if (d.type === 'enhance-request') sendEnhance();
    else if (d.type === 'skipped') toast(T.skipped(T.cats[d.category] || d.category));
    else if (d.type === 'error') showError();
    else if (d.type === 'state') {
      if (!segmentsSent && segments.length) {
        post({ cmd: 'segments', segments });
        segmentsSent = true;
      }
      const wasPaused = state.paused;
      state = d;
      paintProgress();
      // Pause : commandes affichées ; reprise : masquées après le délai.
      if (d.paused && !wasPaused) wake(true);
      if (d.ended && !ended && !d.ad) {
        ended = true;
        if (list[index + 1]) play(index + 1);
      } else if (!d.ended) ended = false;
    }
  });

  // Vidéo non intégrable (propriétaire), supprimée, privée : la suivante après quelques secondes.
  function showError() {
    if (!$('error').classList.contains('hidden')) return;
    $('errorText').textContent = T.error;
    $('errorHint').textContent = list[index + 1] ? T.errorNext : T.errorLast(keys());
    $('error').classList.remove('hidden');
    if (list[index + 1]) errorTimer = setTimeout(() => play(index + 1), 4000);
  }

  const close = () => ipc('youtube:close');
  const fullscreen = () => ipc('youtube:fullscreen');
  $('closeBtn').onclick = close;
  $('fullBtn').onclick = fullscreen;

  // Commandes masquées après 4 s sans souris, clavier ni manette (sauf en pause ou liste ouverte).
  let idleTimer = 0;
  function wake(keep = false) {
    document.body.classList.remove('idle');
    clearTimeout(idleTimer);
    if (keep) return;
    idleTimer = setTimeout(() => {
      if (!state.paused && !railOpen) document.body.classList.add('idle');
      else wake();
    }, 4000);
  }
  document.addEventListener('mousemove', () => wake());

  // --- Carrousel de la liste ---
  let railOpen = false;
  let sel = index;
  function cardHtml(v, i) {
    const meta = [v.channel, v.viewsText || '', v.publishedText || ''].filter(Boolean).join(' · ');
    return `<button class="card${i === sel ? ' sel' : ''}${i === index ? ' playing' : ''}" data-i="${i}" title="${esc(v.title)}">
        <div class="thumb">${v.thumb ? `<img src="${esc(v.thumb)}" alt="" loading="lazy">` : ''}
          ${v.live ? '<span class="live">LIVE</span>' : ''}${v.duration ? `<span class="dur">${esc(v.duration)}</span>` : ''}</div>
        <div class="name">${esc(v.title)}</div>
        <div class="meta">${esc(meta)}</div>
      </button>`;
  }
  function paintRail() {
    $('railTrack').innerHTML = list.map(cardHtml).join('');
    for (const el of $('railTrack').children) el.onclick = () => play(Number(el.dataset.i));
    reveal();
  }
  // Carte choisie centrée en faisant défiler le carrousel seul (pas scrollIntoView : la page entière
  // défilerait).
  function reveal() {
    const track = $('railTrack');
    const el = track.children[sel];
    if (el) track.scrollTo({ left: el.offsetLeft - (track.clientWidth - el.offsetWidth) / 2, behavior: 'smooth' });
  }
  window.addEventListener('scroll', () => {
    if (document.scrollingElement.scrollTop || document.scrollingElement.scrollLeft) document.scrollingElement.scrollTo(0, 0);
  });
  function openRail(open) {
    if (list.length < 2) open = false;
    railOpen = open;
    document.body.classList.toggle('rail-open', open);
    if (open) {
      sel = Math.min(list.length - 1, index + 1);
      [...$('railTrack').children].forEach((el, k) => el.classList.toggle('sel', k === sel));
      requestAnimationFrame(reveal);
    }
    paintHint();
    wake();
  }
  function select(i) {
    sel = Math.max(0, Math.min(list.length - 1, i));
    [...$('railTrack').children].forEach((el, k) => el.classList.toggle('sel', k === sel));
    reveal();
  }

  // --- Actions (clavier et manette) ---
  function act(action) {
    const hidden = document.body.classList.contains('idle');
    wake();
    if (railOpen) {
      if (action === 'left') select(sel - 1);
      else if (action === 'right') select(sel + 1);
      else if (action === 'ok') {
        openRail(false);
        play(sel);
      } else if (action === 'up' || action === 'back') openRail(false);
      else if (action === 'full') fullscreen();
      return;
    }
    if (action === 'ok') post({ cmd: 'toggle' });
    else if (action === 'left') post({ cmd: 'seek', delta: -10 });
    else if (action === 'right') post({ cmd: 'seek', delta: 10 });
    else if (action === 'prev') play(Math.max(0, index - 1));
    else if (action === 'next') list[index + 1] && play(index + 1);
    else if (action === 'down') openRail(true);
    else if (action === 'captions') post({ cmd: 'captions' });
    else if (action === 'picture') cycleEnhance();
    else if (action === 'back') close();
    else if (action === 'full') fullscreen();
    else if (action === 'up' && hidden) wake();
  }

  const KEYS = { ' ': 'ok', Enter: 'ok', k: 'ok', ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', PageUp: 'prev', PageDown: 'next', c: 'captions', i: 'picture', Escape: 'back', F11: 'full' };
  document.addEventListener('keydown', (e) => {
    const action = KEYS[e.key] || KEYS[e.key.toLowerCase?.()];
    if (!action) return;
    e.preventDefault();
    act(action);
  });
  // Un clic dans le lecteur lui donne le focus : rendu à la page pour que le clavier reste actif.
  window.addEventListener('blur', () => setTimeout(() => {
    if (document.activeElement !== frame) return;
    frame.blur();
    window.focus();
  }, 0));

  // Manette : boutons de la disposition standard ; flèches et stick gauche répétés quand on les tient.
  const BUTTONS = { 0: 'ok', 1: 'back', 2: 'captions', 3: 'picture', 4: 'prev', 5: 'next', 9: 'full', 12: 'up', 13: 'down', 14: 'left', 15: 'right' };
  const REPEAT = new Set([14, 15]);
  let prev = new Set();
  let held = { key: null, next: 0 };
  function poll(now) {
    const pressed = new Set();
    for (const pad of navigator.getGamepads ? navigator.getGamepads() : []) {
      if (!pad) continue;
      if (pad.buttons.some((b) => b.pressed)) setFamily(guess(pad.id));
      pad.buttons.forEach((b, i) => b.pressed && pressed.add(i));
      const [x = 0, y = 0] = pad.axes;
      if (x < -0.6) pressed.add(14);
      if (x > 0.6) pressed.add(15);
      if (y < -0.6) pressed.add(12);
      if (y > 0.6) pressed.add(13);
    }
    if (document.hasFocus()) {
      for (const i of pressed) {
        if (prev.has(i) || !BUTTONS[i]) continue;
        act(BUTTONS[i]);
        if (REPEAT.has(i)) held = { key: i, next: now + 400 };
      }
      if (held.key !== null && pressed.has(held.key) && now >= held.next) {
        act(BUTTONS[held.key]);
        held.next = now + (railOpen ? 120 : 250);
      } else if (held.key !== null && !pressed.has(held.key)) {
        held = { key: null, next: 0 };
      }
    }
    prev = pressed;
    requestAnimationFrame(poll);
  }

  setFamily(guess([...(navigator.getGamepads ? navigator.getGamepads() : [])].find(Boolean)?.id));
  window.addEventListener('gamepadconnected', (e) => setFamily(guess(e.gamepad.id)));
  requestAnimationFrame(poll);
  wake();
  play(index);
})();
