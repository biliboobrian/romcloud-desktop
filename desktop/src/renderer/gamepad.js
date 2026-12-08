// Navigation dans l'interface à la manette (API Gamepad, disposition « standard » : Xbox, DualShock…).
// Croix ou stick gauche : déplace le focus vers l'élément le plus proche dans cette direction ;
// A : valider ; B : retour (comme Échap) ; X : fiche du jeu ; Y : recherche ;
// L / R : évènement « padtab » (onglet précédent / suivant : Accueil, Systèmes, Paramètres,
// Lobby, Profil) ; Start : évènement « padmenu » (menu d'alimentation du mode console) ; stick
// droit : défilement. Ignorée quand la fenêtre n'a pas le focus (jeu lancé) ou quand la page lit
// elle-même les manettes (classe « pad-capture » de body). Chargé par la page
// (window.RomCloudGamepad) et par les tests (module CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RomCloudGamepad = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /** Boutons de la disposition standard (https://w3c.github.io/gamepad/#remapping). */
  const BTN = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, START: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
  const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
  const DEAD_ZONE = 0.5;
  const REPEAT_DELAY = 400;
  const REPEAT_RATE = 110;

  /** Familles de manettes (boutons affichés) d'après le fabricant (identifiant USB). */
  const VENDOR_FAMILIES = { '045e': 'xbox', '054c': 'ps', '057e': 'nintendo' };
  const FAMILIES = ['xbox', 'ps', 'nintendo'];
  const hex = (v) => Number(v).toString(16).padStart(4, '0');

  /**
   * Famille sûre d'une manette d'après le nom donné par le navigateur (Gamepad.id) : « xbox »,
   * « ps » ou « nintendo » selon son fabricant (Microsoft 045e, Sony 054c, Nintendo 057e), sinon
   * null (fabricant inconnu). Manette XInput (« Xbox 360 Controller (XInput …) ») : le navigateur ne
   * donne pas son fabricant ; [xinputVendors] (fabricants des manettes XInput branchées, relevés par
   * l'application) le donne s'ils sont tous de la même famille (PS3 par un pilote XInput : Sony).
   */
  function detectFamily(id, xinputVendors = null) {
    const name = String(id || '').toLowerCase();
    if (/dualsense|dualshock|playstation|ps[345] controller/.test(name)) return 'ps';
    if (/xinput/.test(name)) {
      if (!xinputVendors) return null;
      const families = new Set(xinputVendors.map((v) => VENDOR_FAMILIES[hex(v)] || null));
      return families.size === 1 ? [...families][0] : null;
    }
    const vendor = /vendor:\s*([0-9a-f]{4})/.exec(name) || /^([0-9a-f]{4})-[0-9a-f]{4}-/.exec(name);
    return (vendor && VENDOR_FAMILIES[vendor[1]]) || null;
  }

  /** Famille d'une manette : la famille sûre, sinon « xbox » (boutons affichés à la Xbox par défaut). */
  function padFamily(id, xinputVendors = null) {
    return detectFamily(id, xinputVendors) || 'xbox';
  }

  /**
   * Nom affiché du bouton [button] (A, B, X, Y, LB, RB, START de la disposition standard, celle de la
   * Xbox) pour [family]. Nintendo : A et B, X et Y inversés (bouton du bas = B).
   */
  const LABELS = {
    xbox: { A: 'A', B: 'B', X: 'X', Y: 'Y', LB: 'LB', RB: 'RB', START: 'Start' },
    ps: { A: '✕', B: '○', X: '□', Y: '△', LB: 'L1', RB: 'R1', START: 'Options' },
    nintendo: { A: 'B', B: 'A', X: 'Y', Y: 'X', LB: 'L', RB: 'R', START: '+' },
  };
  function buttonLabel(family, button) {
    return (LABELS[family] || LABELS.xbox)[button] || button;
  }

  /**
   * Élément vers lequel aller depuis le rectangle [from] dans la direction [dir] parmi [candidates]
   * ({ rect, ... }) : le plus proche dont le centre est de ce côté, l'écart sur l'autre axe comptant
   * triple (on reste dans la même rangée ou colonne). [cone] : seulement ceux en face ou dans un
   * cône de 45°. null s'il n'y en a aucun.
   */
  function pickTarget(from, candidates, dir, cone = true) {
    const [dx, dy] = DIRS[dir];
    const cx = (r) => r.left + r.width / 2;
    const cy = (r) => r.top + r.height / 2;
    let best = null;
    let bestScore = Infinity;
    for (const c of candidates) {
      const r = c.rect;
      // Centre au-delà de celui de départ, dans la direction demandée.
      const along = dx ? (cx(r) - cx(from)) * dx : (cy(r) - cy(from)) * dy;
      if (along <= 1) continue;
      // Dans un cône de 45° ou en face (sinon, en bout de rangée, droite partirait vers la barre du haut).
      const facing = dx
        ? r.top < from.top + from.height && r.top + r.height > from.top
        : r.left < from.left + from.width && r.left + r.width > from.left;
      const offset = dx ? Math.abs(cy(r) - cy(from)) : Math.abs(cx(r) - cx(from));
      if (cone && !facing && offset > along) continue;
      // Distance entre bords (0 si les rectangles se chevauchent sur cet axe).
      const gap = dx
        ? Math.max(0, dx > 0 ? r.left - (from.left + from.width) : from.left - (r.left + r.width))
        : Math.max(0, dy > 0 ? r.top - (from.top + from.height) : from.top - (r.top + r.height));
      const score = gap + offset * 3;
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }

  /** Élément le plus proche du rectangle [from] (focus perdu après un nouvel affichage). */
  function nearest(from, candidates) {
    const d = (r) => Math.hypot(r.left + r.width / 2 - (from.left + from.width / 2), r.top + r.height / 2 - (from.top + from.height / 2));
    return candidates.reduce((best, c) => (!best || d(c.rect) < d(best.rect) ? c : best), null);
  }

  function start() {
    // Éléments atteignables : boutons, champs, cartes de jeux et de systèmes, lignes de la liste.
    const TEXT_FIELD = 'textarea, input:not([type]), input[type=text], input[type=search], input[type=password], input[type=email], input[type=url]';
    const FOCUSABLE = 'button, input, select, a[href], summary, [data-card], [data-system]';
    let prev = new Set();
    let held = null; // direction tenue : { dir, next } (répétition)
    let lastRect = null;
    let announced = false;
    let running = false;

    const active = () => (document.activeElement && document.activeElement !== document.body ? document.activeElement : null);

    /** Portée de la navigation : la fenêtre ouverte, sinon la page (et les notifications). */
    function candidates() {
      // Fenêtre ouverte, sinon la popup d'un système (émulateur et manettes).
      // Clavier virtuel ouvert : ses touches seulement.
      const osk = document.body.classList.contains('osk-open') && document.querySelector('#osk');
      const modal = osk || document.querySelector('#modalRoot .modal') || document.querySelector('#setupRoot .setup');
      const roots = modal ? [modal] : [document.querySelector('.topbar'), document.querySelector('#banners'), document.querySelector('#main'), document.querySelector('#toasts')];
      const list = [];
      for (const root of roots) {
        if (!root) continue;
        for (const el of root.querySelectorAll(FOCUSABLE)) {
          if (el.disabled || el.closest('.hidden')) continue;
          // Bouton ⓘ d'une jaquette : la carte elle-même suffit (X ouvre la fiche).
          if (el.matches('.info-btn')) continue;
          const rect = el.getBoundingClientRect();
          if (!rect.width || !rect.height || getComputedStyle(el).visibility === 'hidden') continue;
          list.push({ el, rect });
        }
      }
      return list;
    }

    function focus(el) {
      if (!el.matches('button, input, select, a[href]') && !el.hasAttribute('tabindex')) el.tabIndex = -1;
      // Sélection passée à un autre élément : « padmove » (bruit de navigation, voir app.js).
      const moved = el !== document.activeElement;
      el.focus({ preventScroll: true });
      if (moved) document.dispatchEvent(new CustomEvent('padmove'));
      const head = document.querySelector('.carousel-head');
      const row = head && el.closest('.carousel .row');
      if (row) {
        // Carrousel : la rangée de l'élément monte juste sous la bannière (toujours la plus haute
        // affichée, comme au cran de la molette) ; la rangée défile de côté jusqu'à lui.
        const track = el.closest('.row-track');
        if (track) {
          const t = track.getBoundingClientRect();
          const r = el.getBoundingClientRect();
          const margin = 28;
          if (r.left < t.left + margin) track.scrollLeft -= t.left + margin - r.left;
          else if (r.right > t.right - margin) track.scrollLeft += r.right - (t.right - margin);
        }
        document.querySelector('#main').scrollTo({ top: Math.max(0, row.offsetTop - head.offsetHeight), behavior: 'smooth' });
      } else {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        // Bannière fixe du carrousel : l'élément ne doit pas rester caché dessous.
        if (head && !head.contains(el)) {
          const hidden = head.getBoundingClientRect().bottom - el.getBoundingClientRect().top;
          if (hidden > 0) document.querySelector('#main').scrollTop -= hidden + 12;
        }
      }
      lastRect = el.getBoundingClientRect();
    }

    /**
     * Carrousel, passage à une autre rangée : son premier élément (rangée remise au début), et la
     * rangée quittée revient aussi au début ; sinon [target] tel quel.
     */
    function rowStart(current, target) {
      const from = current.closest('.carousel .row');
      const to = target.closest('.carousel .row');
      if (!to || to === from) return target;
      const first = [...to.querySelectorAll('[data-card], [data-system]')].find((el) => el.getBoundingClientRect().width);
      for (const track of [from, to].map((row) => row?.querySelector('.row-track')).filter(Boolean)) {
        track.style.scrollBehavior = 'auto';
        track.scrollLeft = 0;
        track.style.scrollBehavior = '';
      }
      return first || target;
    }

    /** Cartes d'une rangée (.row-track), dans l'ordre. */
    function trackItems(track) {
      return [...track.querySelectorAll(FOCUSABLE)].filter((el) => !el.disabled && !el.matches('.info-btn') && el.getBoundingClientRect().width);
    }

    function move(dir) {
      const current = active();
      // Liste déroulante : gauche / droite changent sa valeur.
      if (current?.matches('select') && (dir === 'left' || dir === 'right')) {
        const i = current.selectedIndex + (dir === 'right' ? 1 : -1);
        if (i >= 0 && i < current.options.length) {
          current.selectedIndex = i;
          current.dispatchEvent(new Event('change', { bubbles: true }));
          document.dispatchEvent(new CustomEvent('padmove'));
        }
        return;
      }
      // Champ de texte : gauche / droite déplacent le curseur dans le texte ; seulement au bout du
      // texte, la sélection passe à l'élément voisin.
      if (current?.matches(TEXT_FIELD) && (dir === 'left' || dir === 'right') && current.selectionStart != null) {
        const start = current.selectionStart;
        const end = current.selectionEnd;
        const len = current.value.length;
        // Texte sélectionné : réduit à son début (gauche) ou à sa fin (droite).
        if (start !== end) return current.setSelectionRange(dir === 'left' ? start : end, dir === 'left' ? start : end);
        if (dir === 'left' && start > 0) return current.setSelectionRange(start - 1, start - 1);
        if (dir === 'right' && start < len) return current.setSelectionRange(start + 1, start + 1);
      }
      // Curseur (volume…) : gauche / droite changent sa valeur de 5.
      if (current?.matches('input[type=range]') && (dir === 'left' || dir === 'right')) {
        if (dir === 'right') current.stepUp(5);
        else current.stepDown(5);
        current.dispatchEvent(new Event('input', { bubbles: true }));
        current.dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }
      const list = candidates();
      if (!current || !list.some((c) => c.el === current)) {
        // Rien de sélectionné (nouvel écran) : l'élément le plus proche du précédent, sinon le premier du contenu.
        const main = list.filter((c) => !c.el.closest('.topbar'));
        const first = lastRect ? nearest(lastRect, list) : main[0] || list[0];
        if (first) focus(first.el);
        return;
      }
      // Barre du haut vers le bas, accueil ou recherche (bannière sans bouton) : première carte de la première rangée.
      if (dir === 'down' && current.closest('.topbar')) {
        const first = list.find((c) => c.el.matches('.carousel.home .row [data-card], .carousel.home .row [data-system]'));
        if (first) return focus(first.el);
      }
      // Rangée de cartes (carrousel, Twitch) : gauche / droite passent à la carte voisine, rien en
      // bout de rangée. Haut / bas : la rangée voisine, à la même position (sa dernière carte si
      // elle est plus courte) ; au-dessus de la première rangée seulement, la bannière et la barre
      // du haut.
      const track = current.closest('.row > .row-track');
      if (track) {
        const items = trackItems(track);
        const i = items.indexOf(current);
        if (dir === 'left' || dir === 'right') {
          const next = items[i + (dir === 'right' ? 1 : -1)];
          if (next) focus(next);
          return;
        }
        const rows = [...document.querySelectorAll('.row')].filter((r) => r.querySelector(':scope > .row-track') && list.some((c) => r.contains(c.el)));
        const nextRow = rows[rows.indexOf(track.parentElement) + (dir === 'down' ? 1 : -1)];
        const nextTrack = nextRow && nextRow.querySelector(':scope > .row-track');
        if (nextTrack) {
          // Cartes pas encore ajoutées à cette rangée (ajout par paquets) : ajoutées jusqu'à la position.
          if (trackItems(nextTrack).length <= i) nextTrack.dispatchEvent(new CustomEvent('rowneed', { detail: i }));
          const target = trackItems(nextTrack);
          if (target.length) return focus(target[Math.min(i, target.length - 1)]);
        }
      }
      const from = current.getBoundingClientRect();
      // Depuis une rangée de cartes (haut / bas sans rangée voisine) : jamais une carte de la même rangée.
      const others = list.filter((c) => c.el !== current && !(track && track.contains(c.el)));
      // Haut / bas : à défaut d'élément en face, le plus proche de ce côté (barre du haut, bannière).
      const target = pickTarget(from, others, dir) || (dir === 'up' || dir === 'down' ? pickTarget(from, others, dir, false) : null);
      if (target) return focus(rowStart(current, target.el));
      // Clavier virtuel, haut depuis sa première rangée : retour au champ de texte.
      if (dir === 'up' && current.closest('#osk')) return globalThis.RomCloudOsk?.focusField();
      // Plus rien dans cette direction : la page défile (texte de la fiche d'un jeu).
      if (dir === 'up' || dir === 'down') scroll(dir === 'down' ? 1 : -1);
    }

    function scroll(sign) {
      const main = document.querySelector('.modal .body') || document.querySelector('#main');
      main.scrollBy({ top: sign * main.clientHeight * 0.4, behavior: 'smooth' });
    }

    function activate() {
      const el = active();
      if (!el) return move('down');
      const event = new CustomEvent('padactivate', { bubbles: true, cancelable: true });
      if (!el.dispatchEvent(event)) return;
      if (el.matches('input[type=text], input[type=search], input[type=password]')) return el.select();
      el.click();
    }

    function back() {
      const el = active();
      // Champ de texte : le quitter d'abord (Échap y est ignoré par l'interface).
      if (el?.matches('input, select')) return el.blur();
      (el || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    }

    function details() {
      const card = active()?.closest('[data-card]');
      if (card) card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    }

    function search() {
      const box = document.querySelector('#globalSearch, #gameSearch:not(.hidden)');
      // Champ caché : la loupe de la barre du haut l'affiche (et y place le focus).
      if (box) focus(box);
      else document.querySelector('[data-action="search"]')?.click();
    }

    const ACTIONS = { [BTN.A]: activate, [BTN.B]: back, [BTN.X]: details, [BTN.Y]: search, [BTN.START]: () => document.dispatchEvent(new CustomEvent('padmenu')),
      [BTN.LB]: () => document.dispatchEvent(new CustomEvent('padtab', { detail: -1 })),
      [BTN.RB]: () => document.dispatchEvent(new CustomEvent('padtab', { detail: 1 })) };

    /** Clavier virtuel ouvert : ces boutons lui sont envoyés (voir osk.js). */
    const OSK_BUTTONS = { [BTN.A]: 'A', [BTN.B]: 'B', [BTN.X]: 'X', [BTN.Y]: 'Y', [BTN.LB]: 'LB', [BTN.RB]: 'RB', [BTN.START]: 'START' };

    // Famille de la manette qui sert (body data-pad = « xbox » ou « ps », évènement « padfamily ») :
    // la dernière qui a bougé, sinon la première branchée ; Xbox tant qu'aucune n'est connue.
    let family = null;
    let lastPadId = null;
    function setFamily(next) {
      if (next === family) return;
      family = next;
      document.body.dataset.pad = next;
      // Famille de la manette qui sert, reprise par la fenêtre Twitch (même origine, twitch.js).
      if (lastPadId) try { localStorage.setItem('romcloud.padFamily', next); } catch {}
      document.dispatchEvent(new CustomEvent('padfamily', { detail: next }));
    }
    setFamily('xbox');
    let familyKnown = false;

    // Famille pas sûre (fabricant inconnu) : demandée une fois (évènement « padask », fenêtre de
    // choix dans app.js), retenue pour cette manette (localStorage).
    const CHOICES_KEY = 'romcloud.padFamilies';
    let choices = {};
    try { choices = JSON.parse(localStorage.getItem(CHOICES_KEY) || '{}') || {}; } catch {}
    let xinputVendors = null;
    const asked = new Set();
    /** Clé d'une manette pour son choix : son nom, ou pour XInput (même nom pour toutes) ses fabricants. */
    const choiceKey = (id) => (/xinput/i.test(String(id)) ? `xinput:${(xinputVendors || []).map(hex).join(',')}` : String(id || ''));
    const knownFamily = (id) => detectFamily(id, xinputVendors) || (FAMILIES.includes(choices[choiceKey(id)]) ? choices[choiceKey(id)] : null);
    function familyFor(id) {
      const known = knownFamily(id);
      if (known) return known;
      ask(id);
      return 'xbox';
    }
    /** Fenêtre de choix, après un court délai : les fabricants XInput relevés juste après le branchement. */
    function ask(id) {
      const key = choiceKey(id);
      if (!id || asked.has(key)) return;
      asked.add(key);
      setTimeout(() => {
        if (knownFamily(id)) {
          if (lastPadId === id) setFamily(knownFamily(id));
          return;
        }
        document.dispatchEvent(new CustomEvent('padask', { detail: { id, key: choiceKey(id), family } }));
      }, 2500);
    }

    /**
     * Axes vus au repos (près de 0) au moins une fois, par manette : un axe qui ne revient jamais au
     * centre (gâchette ou axe d'une manette non standard au repos à ±1, stick qui dérive) ne compte
     * pas. Sinon il défilait la page à chaque image et annulait le défilement vers la rangée choisie.
     */
    const centered = new Map();
    function axis(pad, i) {
      const value = pad.axes[i] || 0;
      const key = `${pad.index}|${pad.id}`;
      let seen = centered.get(key);
      if (!seen) centered.set(key, (seen = new Set()));
      if (Math.abs(value) <= DEAD_ZONE) seen.add(i);
      return seen.has(i) ? value : 0;
    }

    function snapshot() {
      const pressed = new Set();
      let x = 0;
      let y = 0;
      let scrollY = 0;
      for (const pad of navigator.getGamepads()) {
        if (!pad) continue;
        const ax = axis(pad, 0);
        const ay = axis(pad, 1);
        // Stick droit : seulement sur une manette à disposition standard (axe 3 = stick droit vertical).
        const as = pad.mapping === 'standard' ? axis(pad, 3) : 0;
        const moved = pad.buttons.some((b) => b.pressed) || Math.abs(ax) > DEAD_ZONE || Math.abs(ay) > DEAD_ZONE;
        if (moved) {
          lastPadId = pad.id;
          setFamily(familyFor(pad.id));
          familyKnown = true;
        }
        pad.buttons.forEach((b, i) => { if (b.pressed) pressed.add(i); });
        x = Math.abs(ax) > Math.abs(x) ? ax : x;
        y = Math.abs(ay) > Math.abs(y) ? ay : y;
        scrollY = Math.abs(as) > Math.abs(scrollY) ? as : scrollY;
      }
      let dir = null;
      if (pressed.has(BTN.UP)) dir = 'up';
      else if (pressed.has(BTN.DOWN)) dir = 'down';
      else if (pressed.has(BTN.LEFT)) dir = 'left';
      else if (pressed.has(BTN.RIGHT)) dir = 'right';
      else if (Math.max(Math.abs(x), Math.abs(y)) > DEAD_ZONE) dir = Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : (y > 0 ? 'down' : 'up');
      return { pressed, dir, scrollY };
    }

    function frame(now) {
      lastFrame = performance.now();
      const { pressed, dir, scrollY } = snapshot();
      // Fenêtre inactive (jeu au premier plan) ou manettes lues par la page (configuration des
      // manettes, choix des joueurs : classe « pad-capture ») : rien, et les boutons tenus au retour
      // ne comptent pas.
      if (!document.hasFocus() || document.body.classList.contains('pad-capture')) {
        prev = pressed;
        held = dir ? { dir, next: Infinity } : null;
      } else {
        const fresh = [...pressed].filter((b) => !prev.has(b) && ACTIONS[b]);
        // « pad-input » : la manette sert vraiment (clavier virtuel sur les champs de texte).
        if (fresh.length || dir) document.body.classList.add('pad-nav', 'pad-input');
        const osk = document.body.classList.contains('osk-open');
        for (const b of fresh) {
          if (osk && OSK_BUTTONS[b]) document.dispatchEvent(new CustomEvent('oskbutton', { detail: OSK_BUTTONS[b] }));
          else ACTIONS[b]();
        }
        prev = pressed;
        if (!dir) held = null;
        else if (!held || held.dir !== dir) {
          held = { dir, next: now + REPEAT_DELAY };
          move(dir);
        } else if (now >= held.next) {
          held.next = now + REPEAT_RATE;
          move(dir);
        }
        if (Math.abs(scrollY) > DEAD_ZONE) {
          const main = document.querySelector('.modal .body') || document.querySelector('#main');
          main.scrollTop += scrollY * 18;
        }
      }
      // Fenêtre inactive (jeu au premier plan) : manettes relues 4 fois par seconde seulement.
      if (!navigator.getGamepads().some(Boolean)) running = false;
      else schedule();
    }

    /** Prochaine lecture des manettes ; une seule en attente (relance : l'ancienne est annulée). */
    let lastFrame = 0;
    let pendingFrame = 0;
    let pendingTimer = 0;
    function schedule() {
      cancelAnimationFrame(pendingFrame);
      clearTimeout(pendingTimer);
      if (document.hasFocus()) pendingFrame = requestAnimationFrame(frame);
      else pendingTimer = setTimeout(() => frame(performance.now()), 250);
    }

    /**
     * Lecture relancée si elle s'est arrêtée alors qu'une manette est là : sortie de veille, où la
     * manette revient sans que « gamepadconnected » arrive toujours, ou une lecture restée en attente
     * (image jamais dessinée pendant la veille). Vérifié chaque seconde, au retour du focus et quand
     * la page redevient visible.
     */
    function revive() {
      if (!navigator.getGamepads().some(Boolean)) return;
      if (running && performance.now() - lastFrame < 1500) return;
      running = true;
      schedule();
    }
    setInterval(revive, 1000);
    window.addEventListener('focus', revive);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && revive());

    window.addEventListener('gamepadconnected', (e) => {
      if (!familyKnown) setFamily(familyFor(e.gamepad && e.gamepad.id));
      if (!announced) {
        announced = true;
        document.dispatchEvent(new CustomEvent('padconnected'));
      }
      if (running) return;
      running = true;
      schedule();
    });
    // Clavier : les flèches déplacent la sélection comme la croix de la manette, Entrée vaut A
    // (Échap vaut déjà B). Dans un champ de texte, gauche / droite et Entrée restent au champ.
    const ARROWS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (document.body.classList.contains('pad-capture')) return;
      const dir = ARROWS[e.key];
      if (!dir && e.key !== 'Enter') return;
      const el = active();
      const text = el?.matches('textarea, input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=range])');
      if (text && (e.key === 'Enter' || dir === 'left' || dir === 'right')) return;
      if (el?.matches('input[type=range]') && (dir === 'left' || dir === 'right')) return;
      e.preventDefault();
      document.body.classList.add('pad-nav');
      if (dir) move(dir);
      else if (!e.repeat) activate();
    });
    // Souris : plus de cadre de sélection de la manette.
    window.addEventListener('mousemove', () => document.body.classList.remove('pad-nav'));
    // Clic ou frappe d'un caractère : retour à la souris et au clavier (clavier virtuel plus ouvert
    // tout seul hors mode console).
    window.addEventListener('mousedown', (e) => { if (!e.target.closest?.('#osk')) document.body.classList.remove('pad-input'); });
    window.addEventListener('keydown', (e) => { if (e.key.length === 1 && !document.activeElement?.closest?.('#osk')) document.body.classList.remove('pad-input'); }, true);
    // Sélection posée par la page (mémoire du focus) : même défilement qu'à la manette.
    /** Fabricants des manettes XInput branchées (relevés par l'application), appliqués tout de suite. */
    function setXinputVendors(vendors) {
      xinputVendors = Array.isArray(vendors) ? vendors : null;
      if (lastPadId) setFamily(familyFor(lastPadId));
    }
    /** Famille choisie dans la fenêtre « padask » pour la manette [key], retenue. */
    function chooseFamily(key, next) {
      if (!FAMILIES.includes(next)) return;
      choices[key] = next;
      try { localStorage.setItem(CHOICES_KEY, JSON.stringify(choices)); } catch {}
      if (lastPadId) setFamily(familyFor(lastPadId));
    }
    return { focus, setXinputVendors, chooseFamily };
  }

  return { pickTarget, nearest, start, padFamily, detectFamily, buttonLabel };
});
