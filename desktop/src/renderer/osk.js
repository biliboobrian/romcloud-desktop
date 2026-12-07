// Clavier virtuel : affiché en bas de l'écran quand un champ de texte prend le focus, en mode console
// ou après une utilisation de la manette (classe « pad-input » de body). Le clavier physique reste
// utilisable : le champ garde le focus tant qu'on ne va pas sur les touches, et une frappe pendant
// qu'une touche est sélectionnée va quand même dans le champ.
//
// Manette (évènement « oskbutton » de gamepad.js) : A tape la touche sélectionnée, B ferme, X efface,
// Y espace, L / R déplacent le curseur, Start valide (Entrée). Souris : les touches ne prennent pas
// le focus, le champ le garde.
(function () {
  const TEXT = 'textarea, input:not([type]), input[type=text], input[type=search], input[type=password], input[type=email], input[type=url]';
  const LAYOUTS = {
    azerty: ['1234567890', 'azertyuiop', 'qsdfghjklm', 'wxcvbn,.'],
    qwerty: ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm,.'],
    symbols: ['!?@#$%&*()', 'éèêàâçùûôî', "'\"/:;+=<>", '[]{}\\|~^'],
  };
  let options = { enabled: () => false, language: () => 'fr', labels: {} };
  let root = null;
  let target = null; // champ dans lequel le clavier écrit
  let shift = false;
  let symbols = false;
  let suppress = false; // focus rendu au champ par le clavier lui-même : pas de réouverture

  const isOpen = () => Boolean(root && !root.hidden);
  // Textes relus à chaque affichage (langue changée dans les paramètres).
  const label = (key, fallback) => (typeof options.labels === 'function' ? options.labels() : options.labels)[key] || fallback;

  function rows() {
    if (symbols) return LAYOUTS.symbols;
    return options.language() === 'fr' ? LAYOUTS.azerty : LAYOUTS.qwerty;
  }

  function keyHtml(action, text, cls = '', value = '') {
    return `<button type="button" class="osk-key ${cls}" data-osk="${action}"${value ? ` data-value="${value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"` : ''} tabindex="-1">${text}</button>`;
  }

  function paint() {
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const lines = rows().map((row, i) => {
      const keys = [...row].map((c) => {
        const ch = shift && !symbols ? c.toUpperCase() : c;
        return keyHtml('char', esc(ch), '', ch);
      });
      // Dernière rangée : Maj à gauche, Effacer à droite.
      if (i === rows().length - 1) {
        keys.unshift(keyHtml('shift', '⇧', `wide${shift ? ' on' : ''}`));
        keys.push(keyHtml('back', '⌫', 'wide'));
      }
      return `<div class="osk-row">${keys.join('')}</div>`;
    });
    lines.push(`<div class="osk-row">
      ${keyHtml('symbols', symbols ? 'ABC' : '?123', 'wide')}
      ${keyHtml('char', '@', '', '@')}
      ${keyHtml('space', esc(label('space', 'Espace')), 'space')}
      ${keyHtml('char', '-', '', '-')}
      ${keyHtml('char', '_', '', '_')}
      ${keyHtml('enter', esc(label('enter', 'OK')), 'wide primary')}
      ${keyHtml('close', '⌄', 'wide', '')}
    </div>
    <div class="osk-help">${esc(label('help', 'A : touche · B : fermer · X : effacer · Y : espace · L / R : curseur · Start : OK'))}</div>`);
    // La touche sélectionnée garde sa place après un changement de disposition (Maj, ?123).
    const focused = root.contains(document.activeElement) ? [...root.querySelectorAll('.osk-key')].indexOf(document.activeElement) : -1;
    root.innerHTML = `<div class="osk-board">${lines.join('')}</div>`;
    if (focused >= 0) root.querySelectorAll('.osk-key')[focused]?.focus({ preventScroll: true });
  }

  function open(input) {
    target = input;
    shift = false;
    symbols = false;
    root.hidden = false;
    document.body.classList.add('osk-open');
    paint();
    // Le champ reste visible au-dessus du clavier.
    requestAnimationFrame(() => target?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  }

  function close({ refocus = true } = {}) {
    if (!isOpen()) return;
    const wasInside = root.contains(document.activeElement);
    root.hidden = true;
    document.body.classList.remove('osk-open');
    if (refocus && wasInside && target?.isConnected) {
      suppress = true;
      target.focus({ preventScroll: true });
      suppress = false;
    }
    target = null;
  }

  /** Remplace la sélection du champ par [text] (ou efface un caractère avant le curseur). */
  function insert(text) {
    if (!target?.isConnected) return close();
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? start;
    if (text === null) {
      if (start === end && start === 0) return;
      target.setRangeText('', start === end ? start - 1 : start, end, 'end');
    } else {
      target.setRangeText(text, start, end, 'end');
    }
    target.dispatchEvent(new Event('input', { bubbles: true }));
    if (shift && text) {
      shift = false;
      paint();
    }
  }

  function caret(step) {
    if (!target?.isConnected || target.selectionStart == null) return;
    const at = Math.max(0, Math.min(target.value.length, target.selectionStart + step));
    target.setSelectionRange(at, at);
  }

  function enter() {
    const input = target;
    close();
    input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
    // Formulaire : envoyé comme avec Entrée.
    input?.form?.requestSubmit?.();
  }

  function press(key) {
    const action = key.dataset.osk;
    if (action === 'char') insert(key.dataset.value);
    else if (action === 'space') insert(' ');
    else if (action === 'back') insert(null);
    else if (action === 'enter') enter();
    else if (action === 'close') close();
    else if (action === 'shift') {
      shift = !shift;
      paint();
    } else if (action === 'symbols') {
      symbols = !symbols;
      paint();
    }
  }

  function init(opts) {
    options = { ...options, ...opts };
    root = document.createElement('div');
    root.id = 'osk';
    root.hidden = true;
    root.setAttribute('role', 'group');
    document.body.appendChild(root);

    // Souris : la touche ne prend pas le focus (le champ le garde, la frappe physique continue).
    root.addEventListener('mousedown', (e) => {
      if (e.target.closest('.osk-key')) e.preventDefault();
    });
    root.addEventListener('click', (e) => {
      const key = e.target.closest('.osk-key');
      if (key) press(key);
    });

    // Champ de texte sélectionné sans la souris (manette, retour sur un écran, Tab) : curseur à la
    // fin du texte, pas au début (un clic garde la position cliquée).
    let mouseAt = 0;
    window.addEventListener('mousedown', () => { mouseAt = performance.now(); }, true);
    document.addEventListener('focusin', (e) => {
      const el = e.target;
      if (!suppress && el.matches?.(TEXT) && el.value && performance.now() - mouseAt > 300) {
        try { el.setSelectionRange(el.value.length, el.value.length); } catch {}
      }
    });

    document.addEventListener('focusin', (e) => {
      const el = e.target;
      if (root.contains(el)) return;
      if (el.matches?.(TEXT) && !el.readOnly && !el.disabled) {
        if (el === target) return;
        if (!suppress && options.enabled()) open(el);
        else if (isOpen()) close({ refocus: false });
      } else if (isOpen()) close({ refocus: false });
    });
    // Champ retiré de la page (nouvel écran, fenêtre fermée) : clavier fermé.
    new MutationObserver(() => {
      if (isOpen() && !target?.isConnected) close({ refocus: false });
    }).observe(document.body, { childList: true, subtree: true });

    // Clavier physique pendant qu'une touche du clavier virtuel est sélectionnée : la frappe va au champ.
    window.addEventListener('keydown', (e) => {
      if (!isOpen() || !root.contains(document.activeElement)) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        return close();
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        return insert(null);
      }
      if (e.key.length === 1 && e.key !== ' ') {
        e.preventDefault();
        e.stopPropagation();
        insert(e.key);
      } else if (e.key === ' ') {
        // Espace sur une touche sélectionnée : la frappe d'une espace, pas un clic sur la touche.
        e.preventDefault();
        insert(' ');
      }
    }, true);

    // Boutons de la manette quand le clavier est ouvert (gamepad.js).
    document.addEventListener('oskbutton', (e) => {
      const b = e.detail;
      if (b === 'A') {
        const key = document.activeElement?.closest?.('.osk-key');
        if (key && root.contains(key)) press(key);
        else root.querySelector('.osk-key[data-osk="char"]')?.focus({ preventScroll: true });
      } else if (b === 'B') close();
      else if (b === 'X') insert(null);
      else if (b === 'Y') insert(' ');
      else if (b === 'LB') caret(-1);
      else if (b === 'RB') caret(1);
      else if (b === 'START') enter();
    });
  }

  /** Focus rendu au champ (haut depuis la première rangée), clavier gardé ouvert. */
  function focusField() {
    if (!target?.isConnected) return;
    suppress = true;
    target.focus({ preventScroll: true });
    suppress = false;
  }

  window.RomCloudOsk = { init, isOpen, close, focusField };
})();
