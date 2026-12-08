// Interface de RomCloud pour Windows (script classique, API window.romcloud exposée par
// desktop-tauri/src-tauri/src/bridge.js).
(function () {
  const rc = window.romcloud;
  const { t, errorText, formatSize } = window.I18N;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  // ---------------------------------------------------------------------------
  // État
  // ---------------------------------------------------------------------------

  const S = {
    settings: null,
    // Jeu à plusieurs : appareils RomCloud du réseau local, systèmes compatibles (émulateur choisi),
    // partie à rejoindre dès la fin du téléchargement de son jeu.
    peers: [],
    // Multijoueurs (serveur) : joueurs connectés, lobbies, ce PC ; lobby dont il est membre.
    lobbies: { players: [], lobbies: [], me: null },
    lobby: null,
    netplayAllowed: {},
    pendingJoin: null,
    systems: [],
    systemsOffline: false,
    systemsError: null,
    systemsLoading: true,
    search: { query: '', results: [], downloaded: new Set(), offline: false, loading: false, error: null },
    // Place occupée sur le PC par système et espace de la partition des ROMs (library:usage).
    usage: { systems: {}, disk: null },
    // Page du stockage : place par système et par catégorie (storage:details).
    storage: null,
    games: { systemId: null, list: [], downloaded: new Set(), resumable: new Set(), offline: false, loading: false, error: null, query: '' },
    downloads: {}, // gameId -> { status, bytes, total, title, error }
    // Jeux à lancer à la fin de leur téléchargement, avec les options du lancement (reprise…).
    autoLaunch: new Map(),
    // Écrans racines : « home » (accueil : Reprendre, Favoris, Installés) et « systems » (systèmes par
    // constructeur), reliés par la barre du haut ; recherche globale ouverte par la loupe.
    route: { name: 'home' },
    homeSystemId: null, // accueil et écran Systèmes : système survolé, affiché dans la bannière
    history: [],
    searchOpen: false,
    homeResumable: new Set(), // jeux téléchargés, tous systèmes, avec une partie à reprendre
    focusedGameId: null,
    // Carte précise du jeu sélectionné (rangée et jeu) : un jeu présent dans deux rangées n'encadre que celle-ci.
    focusedCardKey: null,
    cast: { status: 'idle', device: null, error: null },
    account: { signedIn: false }, // profil du joueur sur le serveur
    playtime: {}, // temps de jeu du profil : { [gameId]: secondes }
    connectivity: { online: true, pending: 0 }, // serveur joignable ; envois en attente
    localSystems: new Set(), // systèmes avec des jeux sur le PC (seuls affichés hors ligne)
    localGames: [], // jeux téléchargés, tous systèmes (rangée de la page des systèmes)
    favorites: [], // jeux favoris, téléchargés ou non (rangée au-dessus des jeux téléchargés)
    // Manettes du moteur intégré dans la fiche du jeu (pads:event) : service du système affiché.
    pads: { key: null },
    // Mode console : RomCloud à la place du bureau Windows (choisi pour ce compte ; actif dans cette session).
    shell: { available: false, enabled: false, active: false, other: null },
    winUpdate: { data: null, searching: false, installing: false, error: null, timer: 0 }, // Mise à jour Windows (mode console)
    appUpdate: { searching: false, result: null }, // Mise à jour de RomCloud cherchée depuis À propos
    // Twitch : état du compte (twitch:status), listes de l'écran, recherche de chaînes.
    twitch: { status: null, followed: [], streams: [], games: [], results: null, query: '', loading: false, error: null, loadedAt: 0 },
    // YouTube : état du compte Google (youtube:status), rangées de l'écran, recherche (InnerTube).
    youtube: { status: null, rows: {}, results: null, query: '', loading: false, error: null, loadedAt: 0 },
    devices: { sound: null, wifi: null, bluetooth: null, screens: null, btFound: null, busy: {}, error: null }, // Son, Wi-Fi, Bluetooth (mode console)
  };

  // ---------------------------------------------------------------------------
  // Utilitaires
  // ---------------------------------------------------------------------------

  const ICONS = {
    link: 'M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z',
    crown: 'M5 16 3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z',
    group: 'M12 12.75c1.63 0 3.07.39 4.24.9 1.08.48 1.76 1.56 1.76 2.73V18H6v-1.61c0-1.18.68-2.26 1.76-2.73 1.17-.52 2.61-.91 4.24-.91zM4 13c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm1.13 1.1c-.37-.06-.74-.1-1.13-.1-.99 0-1.93.21-2.78.58A2.01 2.01 0 0 0 0 16.43V18h4.5v-1.61c0-.83.23-1.61.63-2.29zM20 13c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm4 3.43c0-.81-.48-1.53-1.22-1.85A6.95 6.95 0 0 0 20 14c-.39 0-.76.04-1.13.1.4.68.63 1.46.63 2.29V18H24v-1.57zM12 6c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3z',
    back: 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z',
    gear: 'M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.48.48 0 0 0-.48-.41h-3.84a.48.48 0 0 0-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.48.48 0 0 0-.59.22L2.74 8.87a.47.47 0 0 0 .12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.47.47 0 0 0-.12-.61l-2.01-1.58zM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2z',
    refresh: 'M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z',
    search: 'M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
    close: 'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
    play: 'M8 5v14l11-7z',
    pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
    cloudOff: 'M19.35 10.04A7.49 7.49 0 0 0 12 4c-1.48 0-2.85.43-4.01 1.17l1.46 1.46A5.497 5.497 0 0 1 17.5 11v.5H19c1.66 0 3 1.34 3 3 0 1.13-.64 2.11-1.56 2.62l1.45 1.45C23.16 17.16 24 15.68 24 14c0-2.64-2.05-4.78-4.65-4.96zM3 5.27l2.75 2.74C2.56 8.15 0 10.77 0 14c0 3.31 2.69 6 6 6h11.73l2 2L21 20.73 4.27 4 3 5.27zM7.73 10l8 8H6c-2.21 0-4-1.79-4-4s1.79-4 4-4h1.73z',
    cloud: 'M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.994 5.994 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM17 13l-5 5-5-5h3V9h4v4h3z',
    check: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z',
    error: 'M11 15h2v2h-2zm0-8h2v6h-2zm.99-5C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8z',
    info: 'M11 7h2v2h-2zm0 4h2v6h-2zm1-9C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z',
    filter: 'M10 18h4v-2h-4v2zM3 6v2h18V6H3zm3 7h12v-2H6v2z',
    folder: 'M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z',
    trash: 'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z',
    open: 'M19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z',
    cast: 'M21 3H3c-1.1 0-2 .9-2 2v3h2V5h18v14h-7v2h7c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zM1 18v3h3c0-1.66-1.34-3-3-3zm0-4v2c2.76 0 5 2.24 5 5h2c0-3.87-3.13-7-7-7zm0-4v2c4.97 0 9 4.03 9 9h2c0-6.08-4.93-11-11-11z',
    castOn: 'M1 18v3h3c0-1.66-1.34-3-3-3zm0-4v2c2.76 0 5 2.24 5 5h2c0-3.87-3.13-7-7-7zm18-7H5v1.63c3.96 1.28 7.09 4.41 8.37 8.37H19V7zM1 10v2c4.97 0 9 4.03 9 9h2c0-6.08-4.93-11-11-11zm20-7H3c-1.1 0-2 .9-2 2v3h2V5h18v14h-7v2h7c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2z',
    user: 'M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z',
    timer: 'M15 1H9v2h6V1zm-4 13h2V8h-2v6zm8.03-6.61 1.42-1.42c-.43-.51-.9-.99-1.41-1.41l-1.42 1.42A8.962 8.962 0 0 0 12 4c-4.97 0-9 4.03-9 9s4.02 9 9 9 9-4.03 9-9c0-2.12-.74-4.07-1.97-5.61zM12 20c-3.87 0-7-3.13-7-7s3.13-7 7-7 7 3.13 7 7-3.13 7-7 7z',
    favorite: 'm12 21.35-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z',
    favoriteBorder: 'M16.5 3c-1.74 0-3.41.81-4.5 2.09C10.91 3.81 9.24 3 7.5 3 4.42 3 2 5.42 2 8.5c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-1.32C18.6 15.36 22 12.28 22 8.5 22 5.42 19.58 3 16.5 3zm-4.4 15.55-.1.1-.1-.1C7.14 14.24 4 11.39 4 8.5 4 6.5 5.5 5 7.5 5c1.54 0 3.04.99 3.57 2.36h1.87C13.46 5.99 14.96 5 16.5 5c2 0 3.5 1.5 3.5 3.5 0 2.89-3.14 5.74-7.9 10.05z',
    power: 'M13 3h-2v10h2V3zm4.83 2.17-1.42 1.42A6.92 6.92 0 0 1 19 12c0 3.87-3.13 7-7 7A6.995 6.995 0 0 1 7.58 6.58L6.17 5.17A8.932 8.932 0 0 0 3 12a9 9 0 0 0 18 0c0-2.74-1.23-5.18-3.17-6.83z',
    battery: 'M15.67 4H14V2h-4v2H8.33C7.6 4 7 4.6 7 5.33v15.33C7 21.4 7.6 22 8.33 22h7.33c.74 0 1.34-.6 1.34-1.33V5.33C17 4.6 16.4 4 15.67 4z',
    batteryCharging: 'M15.67 4H14V2h-4v2H8.33C7.6 4 7 4.6 7 5.33v15.33C7 21.4 7.6 22 8.33 22h7.33c.74 0 1.34-.6 1.34-1.33V5.33C17 4.6 16.4 4 15.67 4zM11 20v-5.5H9L13 7v5.5h2L11 20z',
    wifiOff: 'M22.99 9C19.15 5.16 13.8 3.76 8.84 4.78l2.52 2.52c3.47-.17 6.99 1.05 9.63 3.7l2-2zm-4 4a9.793 9.793 0 0 0-4.49-2.56l3.53 3.53.96-.97zM2 3.05 5.07 6.1C3.6 6.82 2.22 7.78 1 9l1.99 2c1.24-1.24 2.67-2.16 4.2-2.77l2.24 2.24A9.684 9.684 0 0 0 5 13v.01L6.99 15a7.042 7.042 0 0 1 4.92-2.06L18.98 20l1.27-1.26L3.29 1.79 2 3.05zM9 17l3 3 3-3a4.237 4.237 0 0 0-6 0z',
    sleep: 'M12.34 2.02C6.59 1.82 2 6.42 2 12c0 5.52 4.48 10 10 10 3.71 0 6.93-2.02 8.66-5.02-7.51-.25-12.09-8.43-8.32-14.96z',
    logout: 'M17 7l-1.41 1.41L18.17 11H8v2h10.17l-2.58 2.58L17 17l5-5zM4 5h8V3H4c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h8v-2H4V5z',
    desktop: 'M21 2H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h7v2H8v2h8v-2h-2v-2h7c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H3V4h18v12z',
    file: 'M14 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V8l-6-6zm-1 7V3.5L18.5 9H13z',
    drive: 'M20 13H4c-.55 0-1 .45-1 1v6c0 .55.45 1 1 1h16c.55 0 1-.45 1-1v-6c0-.55-.45-1-1-1zM7 19c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zM20 3H4c-.55 0-1 .45-1 1v6c0 .55.45 1 1 1h16c.55 0 1-.45 1-1V4c0-.55-.45-1-1-1zM7 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z',
    windows: 'M3 5H1v16c0 1.1.9 2 2 2h16v-2H3V5zm18-4H7c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V3c0-1.1-.9-2-2-2zm0 16H7V3h14v14z',
    volume: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z',
    volumeOff: 'M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z',
    wifi: 'M1 9l2 2c4.97-4.97 13.03-4.97 18 0l2-2C16.93 2.93 7.08 2.93 1 9zm8 8l3 3 3-3c-1.65-1.66-4.34-1.66-6 0zm-4-4l2 2c2.76-2.76 7.24-2.76 10 0l2-2C15.14 9.14 8.87 9.14 5 13z',
    bluetooth: 'M17.71 7.71L12 2h-1v7.59L6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 11 14.41V22h1l5.71-5.71-4.3-4.29 4.3-4.29zM13 5.83l1.88 1.88L13 9.59V5.83zm1.88 10.46L13 18.17v-3.76l1.88 1.88z',
    pad: 'M21 6H3c-1.1 0-2 .9-2 2v8c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm-10 7H8v3H6v-3H3v-2h3V8h2v3h3v2zm4.5 2a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm4-3a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z',
  };
  const icon = (name, size = 20) => `<svg class="icon" viewBox="0 0 24 24" style="width:${size}px;height:${size}px"><path d="${ICONS[name]}"/></svg>`;

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  /** Appelle le processus principal ; lève une erreur traduite en cas d'échec. */
  async function call(fn, ...args) {
    const r = await fn(...args);
    if (!r.ok) {
      const err = new Error(errorText(r.error));
      err.info = r.error;
      throw err;
    }
    return r.data;
  }

  function toast(message, { type = '', action, onAction, duration } = {}) {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `<span>${esc(message)}</span>`;
    if (action) {
      const btn = document.createElement('button');
      btn.className = 'btn primary';
      btn.textContent = action;
      btn.onclick = () => {
        el.remove();
        onAction();
      };
      el.append(btn);
    }
    $('#toasts').append(el);
    setTimeout(() => el.remove(), duration ?? (action ? 10000 : type === 'error' ? 7000 : 3500));
  }

  // Clé d'API, et identifiant de ce PC (appareils d'une clé d'accès générée sur le serveur).
  const withKey = (url) => (S.settings.apiKey
    ? `${url}${url.includes('?') ? '&' : '?'}key=${encodeURIComponent(S.settings.apiKey)}${S.settings.deviceId ? `&device_id=${encodeURIComponent(S.settings.deviceId)}` : ''}`
    : url);

  /** Nombre de captures d'écran du jeu (serveur d'avant les 4 captures : 0 ou 1). */
  const screenshotCount = (game) => game.screenshotCount ?? (game.hasScreenshot ? 1 : 0);
  /** Médias des captures du jeu : « screenshot », « screenshot2 »… */
  const screenshotTypes = (game) => Array.from({ length: screenshotCount(game) }, (_, i) => (i ? `screenshot${i + 1}` : 'screenshot'));

  /**
   * Image d'un jeu ; [size] : version allégée du serveur (« thumb » : grilles et listes, « medium » :
   * fiche et fond d'écran), sinon l'original (capture en grand).
   */
  function mediaUrl(game, type, size) {
    const shot = /^screenshot(\d?)$/.exec(type);
    const has = type === 'boxart' ? game.hasBoxart : type === 'background' ? game.hasBackground : shot ? Number(shot[1] || 1) <= screenshotCount(game) : false;
    if (!has || !S.settings.serverUrl) return null;
    const sized = size ? `&size=${size}` : '';
    return withKey(`${S.settings.serverUrl}/api/games/${game.id}/media/${type}?v=${encodeURIComponent(game.updatedAt || '')}${sized}`);
  }

  /**
   * Image de fond d'un jeu (bannière, fiche) : son image de fond scrapée (fanart, en grand), sinon sa
   * première capture, sinon sa jaquette.
   */
  const backdropUrl = (game) => mediaUrl(game, 'background') || mediaUrl(game, 'screenshot') || mediaUrl(game, 'boxart', 'medium');

  /**
   * Image de fond en plein écran : capture d'origine (la version « medium », 800 px, étirée sur un
   * écran 1440p ou 4K était floue), avec la version réduite, déjà en cache, en fond du temps qu'elle
   * arrive (même cadrage : object-fit et background-size « cover »).
   */
  function backdropImg(game) {
    const url = backdropUrl(game);
    if (!url) return '';
    const preview = !mediaUrl(game, 'background') && mediaUrl(game, 'screenshot', 'medium');
    const style = preview ? ` style="background: url(&quot;${esc(preview)}&quot;) center / cover no-repeat"` : '';
    return `<img src="${esc(url)}" alt=""${style}>`;
  }

  /** Image du système, en vignette (cartes des systèmes, pastilles). */
  function systemImageUrl(system) {
    if (!system?.hasImage || !S.settings.serverUrl) return null;
    return withKey(`${S.settings.serverUrl}/api/systems/${encodeURIComponent(system.id)}/image?v=${encodeURIComponent(system.imageVersion || '')}&size=thumb`);
  }

  const systemById = (id) => S.systems.find((s) => s.id === id);
  const year = (g) => (g.releaseDate && /^\d{4}/.test(g.releaseDate) ? g.releaseDate.slice(0, 4) : null);
  const mainGenre = (g) => (g.genre || '').split(/[,/;]/)[0].trim() || null;
  // Taille du jeu et de ses parties (disques, mises à jour, DLC téléchargés avec lui).
  const gameSize = (game) => game.totalSize ?? game.size;
  // Jeu PC compressé par le serveur (une archive par fichier) : taille installée et taille à télécharger.
  const zipped = (game) => Boolean(game.folder && game.packed && game.packed !== 'flat' && game.packedSize != null);
  const sizeLabel = (game) =>
    zipped(game) ? t('size.flatZip', { size: formatSize(gameSize(game)), zip: formatSize(game.packedSize) }) : formatSize(gameSize(game));

  // ---------------------------------------------------------------------------
  // Statut local des jeux (téléchargé, en cours, échec)
  // ---------------------------------------------------------------------------

  function statusOf(game, downloaded) {
    const d = S.downloads[game.id];
    // Jeu PC compressé : unpack, part décompressée (null : rien à décompresser) ; unpacking : tout est
    // reçu, la décompression continue (jeu jouable à la fin).
    if (d?.status === 'running') {
      const unpack = d.unpackTotal ? d.unpackBytes / d.unpackTotal : null;
      // Tout est reçu (et décompressé) : le jeu est rangé, il sera jouable dans un instant.
      if (d.total && d.bytes >= d.total && (unpack == null || unpack >= 1)) return { kind: 'finishing' };
      return { kind: 'running', progress: d.total ? d.bytes / d.total : 0, unpack, unpacking: unpack != null && d.bytes >= d.total && unpack < 1, d };
    }
    // Téléchargement terminé, jeu pas encore relu parmi ceux présents : « Veuillez patienter ».
    if (d?.status === 'finishing' && !downloaded.has(game.id)) return { kind: 'finishing' };
    if (d?.status === 'failed') return { kind: 'failed', error: errorText(d.error) };
    return downloaded.has(game.id) ? { kind: 'downloaded' } : { kind: 'remote' };
  }

  /**
   * Barres en bas de la jaquette : téléchargement et, collée dessous, décompression (jeu PC
   * compressé : archives décompressées une à une pendant le téléchargement).
   */
  function cardBarsHtml(gameId, st) {
    const pct = (v) => `${Math.round((v || 0) * 100)}%`;
    const running = st.kind === 'running' || st.kind === 'finishing';
    const unpack = st.kind === 'running' && st.unpack != null;
    return `<div class="progress-bars${running ? '' : ' hidden'}" data-progress="${gameId}">
      <div class="progress"><div style="width:${pct(st.kind === 'finishing' ? 1 : st.progress)}"></div></div>
      ${unpack ? `<div class="progress unpack"><div style="width:${pct(st.unpack)}"></div></div>` : ''}</div>`;
  }

  /**
   * Vitesse du téléchargement et fichiers qui restent à recevoir (jeu PC, jeu en plusieurs
   * parties) ; rien une fois tout reçu (décompression des derniers fichiers) ; « En pause » s'il
   * est mis en pause.
   */
  function downloadExtras(st) {
    const d = st.d;
    if (d.paused) return [t('download.paused')];
    if (st.unpacking || d.bytes >= d.total) return [];
    const extras = [];
    if (d.speed > 0) extras.push(t('download.speed', { speed: formatSize(d.speed) }));
    if (d.files > 1 && d.filesLeft > 0) extras.push(t('download.filesLeft', { n: d.filesLeft.toLocaleString(window.I18N.language) }));
    return extras;
  }

  /**
   * Progression écrite sous les barres : octets reçus, vitesse, fichiers restants, puis octets
   * décompressés (jeu PC compressé).
   */
  function downloadProgressText(st) {
    const d = st.d;
    const unpack = st.unpack != null ? t('download.unpack', { bytes: formatSize(d.unpackBytes), total: formatSize(d.unpackTotal) }) : '';
    if (st.unpacking && !d.paused) return `${t('download.unpackingPlayable')} ${unpack}`;
    const received = t('download.progress', { bytes: formatSize(d.bytes), total: formatSize(d.total) });
    return [received, ...downloadExtras(st), unpack].filter(Boolean).join(' · ');
  }

  function statusHtml(st) {
    switch (st.kind) {
      case 'downloaded': return `<span class="status-icon ok" title="${esc(t('status.downloaded'))}">${icon('check', 24)}</span>`;
      case 'running': return `<span class="ring">${Math.round((st.unpacking ? st.unpack : st.progress) * 100)}%</span>`;
      case 'finishing': return `<span class="ring" title="${esc(t('download.finishing'))}">100%</span>`;
      case 'failed': return `<span class="status-icon error" title="${esc(t('status.failed', { error: st.error }))}">${icon('error', 22)}</span>`;
      default: return `<span class="status-icon remote" title="${esc(t('status.remote'))}">${icon('cloud', 22)}</span>`;
    }
  }

  /** Met à jour l'affichage d'un jeu (progression) sans redessiner l'écran. */
  function patchGame(gameId) {
    const game = findGame(gameId);
    if (!game) return;
    const st = statusOf(game, shownDownloaded());
    for (const el of $$(`[data-status="${gameId}"]`)) el.innerHTML = statusHtml(st);
    for (const el of $$(`[data-progress="${gameId}"]`)) el.outerHTML = cardBarsHtml(gameId, st);
    for (const el of $$(`[data-card="${gameId}"]`)) el.classList.toggle('remote', st.kind !== 'downloaded');
    if (S.route.name === 'game' && S.route.gameId === gameId) renderGame();
    if ((S.route.name === 'games' || S.route.name === 'home' || searchMode()) && S.focusedGameId === gameId) renderHero();
  }

  /** Accueil ou systèmes (écrans racines, sans flèche de retour). */
  const rootScreen = () => S.route.name === 'home' || S.route.name === 'systems';
  /** Identifiants des jeux téléchargés, tous systèmes (rangées de l'accueil). */
  const localIds = () => new Set(S.localGames.map((g) => g.id));

  /** Jeux présents sur le PC parmi ceux affichés : résultats de recherche, accueil ou système ouvert. */
  function shownDownloaded() {
    if (rootScreen()) return S.search.query.trim() ? S.search.downloaded : localIds();
    return S.games.downloaded;
  }

  function findGame(id) {
    return S.games.list.find((g) => g.id === id) || S.search.results.find((g) => g.id === id) || S.localGames.find((g) => g.id === id) || S.favorites.find((g) => g.id === id) || S.detailGame?.id === id && S.detailGame;
  }

  // ---------------------------------------------------------------------------
  // Navigation
  // ---------------------------------------------------------------------------

  function go(route, { replace = false } = {}) {
    if (!replace) {
      S.route.focus = focusMemo();
      S.history.push(S.route);
    }
    S.route = route;
    render();
  }

  function back() {
    // Invité d'un lobby : il ne quitte la page du lobby qu'en quittant le lobby.
    if (lobbyLocked() && S.route.name === 'lobby') return;
    // Jeux d'un système : toujours le menu Systèmes, sur ce système (pas l'écran d'avant : accueil,
    // ou fiche d'un jeu ouverte avant d'aller dans le système).
    if (S.route.name === 'games') {
      S.homeSystemId = S.route.systemId;
      return goRoot('systems');
    }
    S.route = S.history.pop() || { name: 'home' };
    render();
    restoreFocus(S.route.focus);
  }

  /** Accueil ou systèmes choisi dans la barre du haut : écran racine, historique vidé. */
  /** Onglet Accueil / Systèmes : l'écran sans recherche (champ refermé et vidé). */
  /**
   * Onglets parcourus avec L / R à la manette, en boucle : Accueil, Systèmes, Paramètres, Lobby
   * (le lobby rejoint, sinon la fenêtre des lobbies) et Profil (sa fenêtre, par-dessus l'écran).
   */
  const PAD_TABS = ['home', 'systems', 'twitch', 'youtube', 'settings', 'lobby', 'profile'];
  let padTabModal = null; // fenêtre ouverte par L / R : 'profile'

  /** Onglet affiché ; null si une autre fenêtre est ouverte (confirmation…) : L / R n'y font rien. */
  function currentTab() {
    if ($('#modalRoot').innerHTML) {
      if (S.multiplayerOpen) return 'lobby';
      return padTabModal === 'profile' ? 'profile' : null;
    }
    padTabModal = null;
    const name = S.route.name;
    if (name === 'games' || name === 'game') return 'systems';
    if (name === 'twitchGame') return 'twitch';
    if (name === 'storage') return 'settings';
    return PAD_TABS.includes(name) ? name : 'home';
  }

  // Bruits de navigation (navsound.js) : sélection déplacée à la manette ou au clavier, onglet changé
  // avec L / R ; coupés dans Paramètres › Affichage.
  const navSound = (kind) => S.settings?.navSounds !== false && window.RomCloudSound?.play(kind);
  document.addEventListener('padmove', () => navSound('move'));

  function switchTab(step) {
    // Invité d'un lobby (il n'en sort qu'en le quittant), popup d'un système ouverte : rien.
    if (lobbyLocked() || $('#setupRoot').innerHTML) return;
    const from = currentTab();
    if (!from) return;
    navSound('tab');
    tabFocus[from] = focusMemo() || tabFocus[from];
    const tabs = PAD_TABS.filter((id) => id !== 'lobby' || S.account.signedIn);
    const i = tabs.indexOf(from);
    const to = tabs[(i < 0 ? 0 : i + step + tabs.length) % tabs.length];
    $('#modalRoot').innerHTML = '';
    S.multiplayerOpen = false;
    padTabModal = null;
    if (to === 'lobby') {
      if (S.lobby) go({ name: 'lobby' });
      else showMultiplayer();
    } else if (to === 'profile') {
      openProfile();
      padTabModal = 'profile';
    } else if (to === 'settings') {
      S.history = [];
      go({ name: 'settings' }, { replace: true });
    } else goRoot(to);
    if (to !== 'lobby' && to !== 'profile') restoreFocus(tabFocus[to]);
  }

  /** Élément quitté sur chaque onglet (L / R y ramène). */
  const tabFocus = {};

  function goRoot(name) {
    S.history = [];
    S.route = { name };
    clearTimeout(searchTimer);
    S.searchOpen = false;
    S.search = { query: '', results: [], downloaded: new Set(), offline: false, loading: false, error: null };
    render();
  }

  function render() {
    if (lobbyLocked() && S.route.name !== 'lobby') S.route = { name: 'lobby' };
    // Pas de transition de la barre du haut pendant le changement d'écran : une mise en page forcée
    // entre le retrait et le retour de ses classes (« immersive »…) la montrerait opaque, avec sa
    // bordure, le temps de l'animation. Rétablies une fois le nouvel écran peint.
    document.body.classList.add('switching');
    requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('switching')));
    // Remise en haut avant tout changement de classe (elle force une mise en page).
    $('#main').scrollTop = 0;
    $('#modalRoot').innerHTML = '';
    closeSetup();
    $('#banners').innerHTML = '';
    $('#backBtn').classList.toggle('hidden', rootScreen() || S.route.name === 'twitch' || S.route.name === 'youtube');
    // Accueil et Systèmes gardent « immersive » : chacun le règle lui-même (pas d'état intermédiaire).
    document.body.classList.remove('game-screen', 'settings-screen');
    if (!rootScreen()) document.body.classList.remove('immersive');
    applySystemColor();
    paintMainNav();
    if (S.route.name !== 'game') stopPads();
    ({ home: renderHome, systems: renderSystems, games: renderGames, game: renderGame, settings: renderSettings, lobby: renderLobby, storage: renderStorage, twitch: renderTwitch, twitchGame: renderTwitchGame, youtube: renderYoutube })[S.route.name]();
  }

  /**
   * Barre du haut, à gauche : profil (avatar et nom), puis Accueil et Systèmes, soulignés sur leur
   * écran (Systèmes aussi dans la liste des jeux d'un système).
   */
  function paintMainNav() {
    const name = S.route.name;
    const current = name === 'home' ? 'home' : name === 'systems' || name === 'games' ? 'systems' : isTwitchRoute() ? 'twitch' : name === 'youtube' ? 'youtube' : null;
    for (const el of $$('[data-nav]')) {
      const on = el.dataset.nav === current;
      el.classList.toggle('current', on);
      if (on) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    }
  }

  /** Couleur donnée à la barre de titre de la fenêtre (envoyée seulement quand elle change). */
  let titleColor = null;

  /**
   * Écran des systèmes sur fond noir ; liste des jeux et fiche d'un jeu sur la couleur du système
   * (réglages du serveur), surfaces et bordures éclaircies à partir d'elle.
   */
  function applySystemColor() {
    const { name, systemId } = S.route;
    // Lobby : couleur du système du jeu choisi, sinon fond noir (comme l'écran des systèmes).
    const lobbyColor = name === 'lobby' && S.lobby?.game ? systemById(S.lobby.game.systemId)?.color : null;
    const color = ((name === 'games' || name === 'game') && systemById(systemId)?.color) || lobbyColor;
    document.body.classList.toggle('home-screen', name === 'home' || name === 'systems');
    document.body.classList.toggle('systems-screen', name === 'systems' || name === 'home' || (name === 'lobby' && !lobbyColor));
    const style = document.body.style;
    if (!rootScreen() || !S.homeSystemId) homeGradient(null);
    for (const [prop, light] of [['--bg', 0], ['--surface', 6], ['--surface-2', 12], ['--border', 20]]) {
      if (color && /^#[0-9a-f]{6}$/i.test(color)) style.setProperty(prop, light ? `color-mix(in srgb, ${color}, #fff ${light}%)` : color);
      else style.removeProperty(prop);
    }
    // Barre de titre de la fenêtre : même couleur que le fond affiché. Lue après le rendu de l'écran :
    // lire le style ici, entre le retrait et le retour de « immersive », figerait la barre du haut
    // opaque et lancerait sa transition vers transparent (fond et bordure visibles un instant).
    requestAnimationFrame(() => {
      const rgb = getComputedStyle(document.body).backgroundColor.match(/\d+(\.\d+)?/g)?.slice(0, 3).map(Number);
      const hex = rgb && `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
      if (hex && hex !== titleColor && rc.window?.titleColor) {
        titleColor = hex;
        rc.window.titleColor(hex).catch(() => {});
      }
    });
  }

  /** Dégradé du fond de l'accueil : couleur du système survolé, sinon le violet habituel. */
  function homeGradient(color) {
    const style = document.body.style;
    if (color && /^#[0-9a-f]{6}$/i.test(color)) {
      style.setProperty('--grad-a', color);
      style.setProperty('--grad-b', `color-mix(in srgb, ${color}, #000 60%)`);
    } else {
      style.removeProperty('--grad-a');
      style.removeProperty('--grad-b');
    }
  }

  function setTopbar({ title, subtitle = '', center = '', right = '', disk = false }) {
    $('#title').textContent = title;
    // Accueil et systèmes : pas de titre (le nom de l'application n'est plus affiché).
    $('.title-block').classList.toggle('hidden', !title && !subtitle && !disk);
    renderDiskBar(disk ? S.usage.disk : null);
    $('#subtitle').textContent = subtitle;
    $('#topbarCenter').innerHTML = center;
    $('#topbarRight').innerHTML = right;
    lobbyTopbarButton();
  }

  // Barre d'espace de la partition des ROMs : place occupée, espace libre (rouge sous 10 %).
  function renderDiskBar(disk) {
    const bar = $('#diskBar');
    bar.classList.toggle('hidden', !disk);
    if (!disk) return;
    const used = 1 - disk.free / disk.total;
    bar.classList.toggle('low', disk.free / disk.total < 0.1);
    bar.title = t('disk.tooltip', { free: formatSize(disk.free), total: formatSize(disk.total), dir: S.settings.rootDir });
    bar.innerHTML = `<div class="track"><div class="fill" style="width:${Math.round(used * 100)}%"></div></div><span>${esc(t('disk.free', { size: formatSize(disk.free) }))}</span>`;
    // Clic : page du stockage (place occupée par système et par catégorie).
    bar.onclick = () => go({ name: 'storage' });
  }

  // Place occupée par les jeux de chaque système sur le PC et espace de la partition, puis
  // mise à jour de l'écran des systèmes s'il est affiché.
  async function loadUsage() {
    const usage = await call(rc.library.usage, S.systems).catch(() => null);
    if (!usage) return;
    S.usage = usage;
    if (S.route.name === 'systems') {
      renderDiskBar(usage.disk);
      if (!S.search.query.trim()) renderSystemsBody();
    }
  }

  function banner(text, error = false) {
    $('#banners').insertAdjacentHTML('beforeend', `<div class="banner${error ? ' error' : ''}">${esc(text)}</div>`);
  }

  // Bouton de diffusion sur un Chromecast, placé avant celui des paramètres sur chaque écran.
  const castBtnInner = () => icon(S.cast.status === 'idle' ? 'cast' : 'castOn');
  const castBtnTitle = () => (S.cast.status === 'idle' ? t('cast.button') : t('cast.active', { name: S.cast.device?.name || '' }));
  // Infobulle du profil (pastille avatar et nom, à gauche de la barre du haut).
  const profileTitle = () => (S.account.signedIn ? t('profile.signedInAs', { name: S.account.username }) : t('profile.button'));
  // Pastille « hors ligne », placée avant ces boutons sur chaque écran.
  const offlineTitle = () => [t('offline.badge'), S.connectivity.pending ? t('offline.pending', { n: S.connectivity.pending }) : ''].filter(Boolean).join(' ');
  const offlineBadge = () => `<button class="offline-badge${S.connectivity.online ? ' hidden' : ''}" data-offline data-action="reconnect" title="${esc(offlineTitle())}">${icon('cloudOff', 20)}</button>`;
  // Barre du haut, à droite sur chaque écran : recherche dans tous les jeux, diffusion, paramètres
  // (le profil est à gauche, avant Accueil et Systèmes).
  const settingsBtn = () => offlineBadge()
    + `<button class="icon-btn" data-action="search" title="${esc(t('nav.search'))}">${icon('search')}</button>`
    + `<button class="icon-btn${S.cast.status === 'idle' ? '' : ' casting'}" data-action="cast" title="${esc(castBtnTitle())}">${castBtnInner()}</button>`
    + `<button class="icon-btn${S.route.name === 'settings' ? ' current' : ''}" data-action="settings" title="${esc(t('app.settings'))}">${icon('gear')}</button>`;

  /** Champ de recherche globale (accueil et systèmes), affiché par la loupe ou s'il contient un texte. */
  const globalSearchHtml = () => (S.searchOpen || S.search.query
    ? `<input type="search" class="search-box" id="globalSearch" placeholder="${esc(t('app.searchAll'))}" value="${esc(S.search.query)}">`
    : '');

  /**
   * Champ de recherche vide quitté pour de bon : [close] le retire. Pas quand le focus va au clavier
   * virtuel ou que la fenêtre perd le focus (il reste là au retour).
   */
  function closeEmptySearchOnLeave(box, close) {
    box.addEventListener('blur', () => setTimeout(() => {
      if (box.value.trim() || !box.isConnected || !document.hasFocus()) return;
      if (document.activeElement === box || document.activeElement?.closest('#osk')) return;
      close();
    }));
  }

  function bindGlobalSearch() {
    const box = $('#globalSearch');
    if (!box) return;
    box.oninput = (e) => setSearch(e.target.value);
    // Loupe cliquée puis rien cherché : le champ disparaît en le quittant (sans tout réafficher : le
    // clic qui a déplacé le focus n'est pas perdu).
    closeEmptySearchOnLeave(box, () => {
      S.searchOpen = false;
      box.remove();
    });
    box.onkeydown = (e) => {
      // Échap dans un champ vide : il se referme.
      if (e.key === 'Escape' && !box.value) {
        e.stopPropagation();
        S.searchOpen = false;
        box.blur();
        render();
      }
    };
  }

  /**
   * Loupe : recherche dans les jeux du système affiché ; ailleurs dans tous les jeux, sur l'accueil (ou
   * l'écran des systèmes s'il est affiché).
   */
  function openSearch() {
    // Écran Twitch : recherche de chaînes.
    if (S.route.name === 'twitch' && $('#twSearch')) return $('#twSearch').focus();
    if (S.route.name === 'youtube' && $('#ytSearch')) return $('#ytSearch').focus();
    // Écran d'un système : la loupe affiche le champ de recherche de ses jeux.
    const gameSearch = S.route.name === 'games' && $('#gameSearch');
    if (gameSearch) {
      gameSearch.classList.remove('hidden');
      return gameSearch.focus();
    }
    S.searchOpen = true;
    if (!rootScreen()) {
      S.history = [];
      S.route = { name: 'home' };
    }
    render();
    $('#globalSearch')?.focus();
  }

  document.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-nav]');
    if (nav) goRoot(nav.dataset.nav);
    const el = e.target.closest('[data-action]');
    if (el?.dataset.action === 'search') openSearch();
    if (el?.dataset.action === 'settings') go({ name: 'settings' });
    if (el?.dataset.action === 'cast') openCast();
    if (el?.dataset.action === 'profile') openProfile();
    if (el?.dataset.action === 'reconnect') reconnect();
  });

  // ---------------------------------------------------------------------------
  // Profil du joueur : connexion, temps de jeu, sauvegardes en ligne
  // ---------------------------------------------------------------------------

  /** Durée lisible : « 3 h 05 », « 12 min », « moins d'une minute ». */
  function formatDuration(seconds) {
    const s = Math.round(seconds || 0);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (h) return t('profile.hours', { h, m: String(m).padStart(2, '0') });
    return m ? t('profile.minutes', { m }) : t('profile.lessThanMinute');
  }

  /** Temps de jeu du profil pour ce jeu (bannière, fiche) ; vide s'il n'y a jamais joué. */
  function playtimeHtml(game) {
    const seconds = S.playtime[game.id];
    if (!S.account.signedIn || !seconds) return '';
    return `<div class="playtime">${icon('timer', 16)} ${esc(t('profile.playtime', { time: formatDuration(seconds) }))}</div>`;
  }

  function paintProfileButtons() {
    for (const el of $$('[data-action="profile"]')) {
      el.classList.toggle('signed-in', S.account.signedIn);
      el.title = profileTitle();
    }
    // Profil de la barre du haut : avatar (emoji choisi, sinon silhouette) et nom du joueur.
    const avatar = $('#profileAvatar');
    if (avatar) avatar.innerHTML = S.account.signedIn && S.account.avatar ? esc(S.account.avatar) : icon('user', 18);
    const name = $('#profileName');
    if (name) name.textContent = S.account.signedIn ? S.account.username : t('nav.signIn');
  }

  /** Profil et temps de jeu relus (connexion, fin de partie) ; l'écran affiché est mis à jour. */
  async function refreshAccount() {
    S.account = await call(rc.account.state).catch(() => ({ signedIn: false }));
    S.playtime = S.account.signedIn ? await call(rc.account.playtime).catch(() => ({})) : {};
    paintProfileButtons();
    if (S.route.name === 'games') renderHero();
    // Accueil : temps de jeu de la bannière et des cartes.
    if (S.route.name === 'home' && !S.search.query.trim()) renderHomeBody();
    if (S.route.name === 'game' && !$('#modalRoot').innerHTML) renderGame();
  }

  const PLATFORMS = { android: 'Android', androidtv: 'Android TV', windows: 'Windows' };

  /**
   * Statistiques du profil : totaux, jeux téléchargés et temps de jeu par appareil, jeux les plus
   * joués et dernières parties (dates du serveur en UTC, affichées à l'heure du PC).
   */
  function profileStatsHtml(stats) {
    const date = (utc) => new Date(`${utc.replace(' ', 'T')}Z`).toLocaleString(window.I18N.language, { dateStyle: 'medium', timeStyle: 'short' });
    const line = (title, detail) => `<li><strong>${esc(title)}</strong><span class="muted small">${esc(detail)}</span></li>`;
    const join = (...parts) => parts.filter(Boolean).join(' · ');
    const { totals } = stats;
    const figure = (value, label) => `<div class="stat-figure"><strong>${esc(value)}</strong><span class="muted small">${esc(label)}</span></div>`;
    return `<h4>${esc(t('stats.title'))}</h4>
      <div class="stat-figures">
        ${figure(formatDuration(totals.seconds), t('stats.playtime'))}
        ${figure(String(totals.sessions), t('stats.sessions'))}
        ${figure(String(totals.gamesPlayed), t('stats.gamesPlayed'))}
        ${figure(String(totals.gamesDownloaded), t('stats.gamesDownloaded'))}
      </div>
      ${stats.devices.length ? `<h4>${esc(t('stats.devices'))}</h4><ul class="stat-list">${stats.devices.map((d) => line(
        join(d.device || t('stats.unknownDevice'), PLATFORMS[d.platform] || d.platform),
        join(t('stats.deviceGames', { n: d.games }), d.seconds > 0 && t('stats.devicePlaytime', { time: formatDuration(d.seconds) })),
      )).join('')}</ul>` : ''}
      ${stats.topGames.length ? `<h4>${esc(t('stats.topGames'))}</h4><ul class="stat-list">${stats.topGames.map((g) => line(
        g.title || `#${g.gameId}`, join(formatDuration(g.seconds), t('stats.gameSessions', { n: g.sessions })),
      )).join('')}</ul>` : ''}
      <h4>${esc(t('stats.history'))}</h4>
      ${stats.history.length ? `<ul class="stat-list">${stats.history.slice(0, 20).map((h) => line(
        h.title || `#${h.gameId}`, join(date(h.endedAt), h.device, formatDuration(h.seconds)),
      )).join('')}</ul>` : `<p class="muted small">${esc(t('stats.historyEmpty'))}</p>`}`;
  }

  /**
   * Profil. Pas connecté : onglets Connexion et Créer un profil, et en mode console « QR code »
   * (proposé d'abord : rien à taper à la manette).
   */
  function openProfile(tab = null) {
    stopPairing();
    if (S.account.signedIn) {
      const a = S.account;
      const avatars = a.avatars || [];
      const root = modal({
        title: t('profile.title'),
        body: `<div class="profile-head">${a.avatar ? `<span class="avatar big">${esc(a.avatar)}</span>` : icon('user', 40)}<div><h4>${esc(a.username)}</h4>
            ${a.offline ? `<span class="muted">${esc(t('profile.offline'))}</span>`
            : `<span class="muted">${esc(a.playSeconds ? t('profile.stats', { time: formatDuration(a.playSeconds), n: a.gamesPlayed }) : t('profile.noPlay'))}</span>`}</div></div>
          ${avatars.length ? `<h4>${esc(t('profile.avatar'))}</h4>
          <p class="muted small">${esc(t('profile.avatarHint'))}</p>
          <div class="avatar-grid">
            <button class="avatar-choice${a.avatar ? '' : ' selected'}" data-avatar="" title="${esc(t('profile.noAvatar'))}">${icon('user', 22)}</button>
            ${avatars.map((v) => `<button class="avatar-choice${v === a.avatar ? ' selected' : ''}" data-avatar="${esc(v)}">${esc(v)}</button>`).join('')}
          </div>` : ''}
          <p class="muted">${esc(t('profile.cloudHint'))}</p>
          <div id="profileStats" class="profile-stats"></div>`,
        buttons: [
          { label: t('profile.logout'), kind: 'danger', left: true, onClick: async () => { await call(rc.account.logout); toast(t('profile.loggedOut')); } },
          { label: t('app.close'), kind: 'primary' },
        ],
      });
      $('.modal', root).classList.add('wide');
      call(rc.account.stats).then((stats) => {
        const el = $('#profileStats', root);
        if (stats && el) el.innerHTML = profileStatsHtml(stats);
      }).catch(() => {});
      // Avatar choisi : enregistré sur le serveur, affiché à côté du nom dans les lobbies.
      for (const el of $$('[data-avatar]', root)) {
        el.onclick = async () => {
          try {
            S.account = await call(rc.account.setAvatar, el.dataset.avatar || null);
            openProfile();
          } catch (err) {
            toast(err.message, { type: 'error' });
          }
        };
      }
      return;
    }
    if (!S.settings.serverUrl) return toast(t('app.configure'), { type: 'error' });
    const tabs = S.shell.active ? ['qr', 'login', 'register'] : ['login', 'register'];
    if (!tabs.includes(tab)) tab = tabs[0];
    const tabsHtml = `<div class="line">${tabs.map((k) => `<button class="chip${k === tab ? ' selected' : ''}" data-profile-tab="${k}">${esc(t(`profile.${k}`))}</button>`).join('')}</div>`;
    if (tab === 'qr') return openPairing(tabsHtml);
    const creating = tab === 'register';
    const root = modal({
      title: t('profile.title'),
      body: `${tabsHtml}
        <p class="muted">${esc(t(creating ? 'profile.registerHint' : 'profile.loginHint'))}</p>
        <form id="profileForm" class="profile-form">
          <label>${esc(t('profile.username'))}<input type="text" id="profileUser" autocomplete="username" maxlength="32"></label>
          <label>${esc(t('profile.password'))}<input type="password" id="profilePass" autocomplete="${creating ? 'new-password' : 'current-password'}"></label>
          ${creating ? `<label>${esc(t('profile.confirm'))}<input type="password" id="profilePass2" autocomplete="new-password"></label>` : ''}
          <p class="bad hidden" id="profileError"></p>
          <button type="submit" class="hidden"></button>
        </form>`,
      buttons: [
        { label: t('app.cancel'), kind: 'ghost' },
        { label: t(creating ? 'profile.create' : 'profile.signIn'), kind: 'primary', keepOpen: true, onClick: () => submit() },
      ],
    });
    for (const el of $$('[data-profile-tab]', root)) el.onclick = () => openProfile(el.dataset.profileTab);
    $('#profileUser', root).focus();
    $('#profileForm', root).onsubmit = (e) => {
      e.preventDefault();
      submit();
    };
    async function submit() {
      const username = $('#profileUser', root).value.trim();
      const password = $('#profilePass', root).value;
      const error = $('#profileError', root);
      const fail = (message) => {
        error.textContent = message;
        error.classList.remove('hidden');
      };
      if (!username || !password) return fail(t('profile.required'));
      if (creating && password !== $('#profilePass2', root).value) return fail(t('profile.mismatch'));
      try {
        await call(creating ? rc.account.register : rc.account.login, username, password);
      } catch (err) {
        return fail(err.message);
      }
      root.innerHTML = '';
      toast(t(creating ? 'profile.created' : 'profile.welcome', { name: username }));
    }
  }

  // Connexion par QR code (mode console) : code demandé au serveur, scanné et validé par
  // l'application RomCloud d'un téléphone connecté ; relu toutes les 2 s, renouvelé à expiration.
  let pairing = null; // { stop } de l'attente en cours
  function stopPairing() {
    pairing?.stop();
    pairing = null;
  }

  function openPairing(tabsHtml) {
    const root = modal({
      title: t('profile.title'),
      body: `${tabsHtml}
        <div class="pair-panel">
          <div class="pair-qr" id="pairQr"><span class="muted">${esc(t('app.loading'))}</span></div>
          <div class="pair-text">
            <h4>${esc(t('profile.qrTitle'))}</h4>
            <p>${esc(t('profile.qrText'))}</p>
            <p class="muted" id="pairCode"></p>
            <p class="bad hidden" id="pairError"></p>
          </div>
        </div>`,
      buttons: [{ label: t('app.cancel'), kind: 'ghost', onClick: stopPairing }],
    });
    $('.modal', root).classList.add('wide');
    for (const el of $$('[data-profile-tab]', root)) el.onclick = () => openProfile(el.dataset.profileTab);
    $('[data-profile-tab="qr"]', root)?.focus();
    let stopped = false;
    let timer = 0;
    const me = { stop: () => { stopped = true; clearTimeout(timer); } };
    pairing = me;
    // Fenêtre refermée (bouton, Échap, B) : plus d'attente.
    const alive = () => !stopped && document.body.contains($('#pairQr', root));
    const show = (pair) => {
      $('#pairQr', root).innerHTML = pair.svg || '';
      $('#pairCode', root).textContent = t('profile.qrCode', { code: pair.code.match(/.{1,4}/g).join(' ') });
      $('#pairError', root).classList.add('hidden');
    };
    const fail = (message) => {
      const el = $('#pairError', root);
      el.textContent = t('profile.qrError', { error: message });
      el.classList.remove('hidden');
    };
    async function next() {
      if (!alive()) return me.stop();
      let pair;
      try {
        pair = await call(rc.account.pairCreate);
      } catch (err) {
        if (!alive()) return;
        fail(err.message);
        timer = setTimeout(next, 10_000);
        return;
      }
      if (!alive()) return;
      show(pair);
      const poll = async () => {
        if (!alive()) return me.stop();
        const status = await call(rc.account.pairPoll, pair.code, pair.secret).catch(() => null);
        if (!alive()) return;
        if (status?.status === 'approved') {
          me.stop();
          root.innerHTML = '';
          toast(t('profile.welcome', { name: status.username || '' }));
          return;
        }
        if (status?.status === 'expired') return next();
        timer = setTimeout(poll, 2000);
      };
      timer = setTimeout(poll, 2000);
    }
    next();
  }

  rc.account.onUpdate(() => {
    refreshAccount();
    loadFavorites(); // connexion (favoris du profil), déconnexion
    call(rc.connectivity.state).then(paintConnectivity).catch(() => {});
  });

  // ---------------------------------------------------------------------------
  // Connexion au serveur : pastille « hors ligne », synchronisation au retour
  // ---------------------------------------------------------------------------

  function paintConnectivity(state) {
    S.connectivity = { online: state.online, pending: state.pending || 0 };
    for (const el of $$('[data-offline]')) {
      el.classList.toggle('hidden', state.online);
      el.title = offlineTitle();
    }
  }

  /** Écran affiché redessiné après un changement de connexion. */
  function rerenderLists() {
    if (rootScreen()) renderRoot();
    else if (S.route.name === 'games') renderGames();
  }

  /** Pastille « hors ligne » touchée : le serveur est sondé ; joignable, l'application repasse en ligne. */
  async function reconnect() {
    const badges = $$('[data-offline]');
    if (badges.some((b) => b.classList.contains('checking'))) return;
    for (const b of badges) b.classList.add('checking');
    try {
      const state = await call(rc.connectivity.check);
      if (!state.online) toast(t('offline.still'), { type: 'error' });
    } catch {
      toast(t('offline.still'), { type: 'error' });
    } finally {
      for (const b of $$('[data-offline]')) b.classList.remove('checking');
    }
  }

  /**
   * Sauvegardes faites hors ligne (retour en ligne, ouverture de l'application) : envoi proposé. Ne
   * sont pas envoyées celles qui ne seraient pas gardées (assez d'états plus récents en ligne pour le
   * jeu) ou qui écraseraient une sauvegarde plus récente du serveur.
   */
  let askingUpload = false;
  let uploadingPending = false;
  function askUploadPending(n) {
    if (askingUpload || uploadingPending || !n || !S.connectivity.online) return;
    askingUpload = true;
    const done = () => (askingUpload = false);
    modal({
      title: t('offline.uploadTitle'),
      body: `<p>${esc(t('offline.uploadText', { n }))}</p><p class="muted">${esc(t('offline.uploadRule'))}</p>`,
      buttons: [
        { label: t('offline.uploadLater'), kind: 'ghost', onClick: done },
        {
          label: t('offline.uploadSend'),
          kind: 'primary',
          onClick: async () => {
            uploadingPending = true;
            try {
              const r = await call(rc.account.uploadPending);
              if (r.sent) toast(t('offline.synced', { n: r.sent }));
              if (r.skipped) toast(t('offline.uploadSkipped', { n: r.skipped }));
              paintConnectivity(await call(rc.connectivity.state));
            } catch (e) {
              toast(e.message, { type: 'error' });
            } finally {
              uploadingPending = false;
            }
          },
        },
      ],
    });
    // Fermée sans choisir (clic à côté) : comme « Plus tard ».
    const root = $('#modalRoot');
    const watch = new MutationObserver(() => {
      if (root.innerHTML) return;
      watch.disconnect();
      done();
    });
    watch.observe(root, { childList: true });
  }

  // Émulateur géré (RPCS3, shadPS4, Cemu…) récupéré par le serveur avant son premier lancement : signalé une fois.
  const mirroring = new Set();
  rc.emulators.onMirror?.(({ name, done }) => {
    if (done) return mirroring.delete(name);
    if (mirroring.has(name)) return;
    mirroring.add(name);
    toast(t('emulator.serverPreparingLaunch', { name }), { duration: 8000 });
  });

  rc.connectivity.onUpdate(async (state) => {
    const wasOnline = S.connectivity.online;
    paintConnectivity(state);
    if (state.online) askUploadPending(state.pendingSaves);
    if (wasOnline === state.online) return;
    if (state.online) {
      // Listes complètes relues sur le serveur.
      toast(t('offline.back'));
      await loadSystems();
      if (S.games.systemId) await loadGames();
      rerenderLists();
    } else {
      // Sans attendre une nouvelle requête : seuls les jeux du PC restent proposés.
      toast(t('offline.lost'), { type: 'error' });
      S.systemsOffline = true;
      S.games.offline = true;
      if (S.search.query) S.search.offline = true;
      await refreshLocalSystems();
      rerenderLists();
    }
  });


  // ---------------------------------------------------------------------------
  // Moteur intégré arrêté sur une erreur : réinitialiser le cœur
  // ---------------------------------------------------------------------------

  /** Supprime le cœur (téléchargé à nouveau au lancement suivant) et ses options pour ce système. */
  async function resetCore(systemId, core) {
    try {
      await call(rc.player.resetCore, systemId, core);
      toast(t('crash.resetDone', { core }), { duration: 7000 });
    } catch (err) {
      toast(err.message, { type: 'error' });
    }
    if (S.route.name === 'game') renderGame();
  }

  /** Rapport d'erreur (paramètres) : description et journaux, envoyés au serveur après confirmation (gardés hors ligne). */
  function showReport() {
    const root = modal({
      title: t('report.title'),
      body: `<p class="muted">${esc(t('report.confirm'))}</p>
        <label>${esc(t('report.description'))}<textarea id="reportText" rows="4"></textarea></label>
        <label class="check"><input type="checkbox" id="reportLogs" checked> ${esc(t('report.withLogs'))}</label>`,
      buttons: [
        { label: t('app.cancel'), kind: 'ghost' },
        {
          label: t('report.confirmSend'),
          kind: 'primary',
          keepOpen: true,
          onClick: async (close) => {
            for (const btn of $$('.foot .btn', root)) btn.disabled = true;
            try {
              const result = await call(rc.account.sendReport, $('#reportText', root).value, $('#reportLogs', root).checked);
              toast(t(result.sent ? 'report.sent' : 'report.queued'));
              close();
            } catch (err) {
              toast(err.message, { type: 'error' });
              for (const btn of $$('.foot .btn', root)) btn.disabled = false;
            }
          },
        },
      ],
    });
    $('#reportText', root).focus();
  }

  function confirmResetCore(systemId, core) {
    modal({
      title: t('crash.resetTitle', { core }),
      body: `<p>${esc(t('crash.resetText', { core }))}</p>`,
      buttons: [
        { label: t('app.cancel'), kind: 'ghost' },
        { label: t('crash.reset'), kind: 'danger', onClick: () => resetCore(systemId, core) },
      ],
    });
  }

  rc.player.onCrash((crash) => {
    modal({
      title: t('crash.title'),
      body: `<p>${esc(t('crash.text', { game: crash.game.title || '', core: crash.core, code: crash.code > 255 ? `0x${(crash.code >>> 0).toString(16).toUpperCase()}` : crash.code }))}</p>
        <p class="muted">${esc(t('crash.hint'))}</p>
        ${crash.log ? `<details><summary class="muted">${esc(t('crash.log'))}</summary><pre class="mono crash-log">${esc(crash.log)}</pre></details>` : ''}`,
      buttons: [
        { label: t('app.close'), kind: 'ghost' },
        { label: t('crash.reset'), kind: 'primary', onClick: () => resetCore(crash.system.id, crash.core) },
      ],
    });
  });

  // ---------------------------------------------------------------------------
  // Diffusion de l'écran sur un Chromecast
  // ---------------------------------------------------------------------------

  function paintCastButtons() {
    for (const el of $$('[data-action="cast"]')) {
      el.innerHTML = castBtnInner();
      el.title = castBtnTitle();
      el.classList.toggle('casting', S.cast.status !== 'idle');
    }
  }

  function openCast() {
    if (S.cast.status !== 'idle') {
      modal({
        title: t('cast.title'),
        body: `<p>${esc(t(S.cast.status === 'casting' ? 'cast.active' : 'cast.connecting', { name: S.cast.device?.name || '' }))}</p>
          <p class="muted">${esc(t('cast.hint'))}</p>`,
        buttons: [
          { label: t('app.close'), kind: 'ghost' },
          { label: t('cast.stop'), kind: 'primary', onClick: () => call(rc.cast.stop).catch(() => {}) },
        ],
      });
      return;
    }
    const root = modal({
      title: t('cast.title'),
      body: `<div id="castDevices"></div><p class="muted">${esc(t('cast.hint'))}</p>`,
      buttons: [
        { label: t('cast.search'), kind: 'ghost', left: true, keepOpen: true, onClick: () => scan() },
        { label: t('app.cancel'), kind: 'ghost' },
      ],
    });
    async function scan() {
      const list = $('#castDevices', root);
      if (!list) return;
      list.innerHTML = `<p>${esc(t('cast.searching'))}</p>`;
      let devices = [];
      try {
        devices = await call(rc.cast.discover);
      } catch (err) {
        list.innerHTML = `<p class="bad">${esc(err.message)}</p>`;
        return;
      }
      if (!$('#castDevices', root)) return; // fenêtre fermée pendant la recherche
      if (!devices.length) {
        list.innerHTML = `<p>${esc(t('cast.none'))}</p>`;
        return;
      }
      list.innerHTML = `<div class="cast-devices">${devices.map((d, i) => `<button class="btn cast-device" data-device="${i}">
        ${icon('cast', 18)}<span><b>${esc(d.name)}</b>${d.model ? `<span class="muted"> · ${esc(d.model)}</span>` : ''}</span></button>`).join('')}</div>`;
      for (const el of $$('[data-device]', list)) {
        el.onclick = () => {
          root.innerHTML = '';
          startCast(devices[Number(el.dataset.device)]);
        };
      }
    }
    scan();
  }

  async function startCast(device) {
    toast(t('cast.connecting', { name: device.name }));
    try {
      await call(rc.cast.start, device);
      toast(t('cast.started', { name: device.name }));
    } catch (err) {
      toast(err.message, { type: 'error', duration: 12000 });
    }
  }

  rc.cast.onUpdate((state) => {
    const was = S.cast.status;
    S.cast = state;
    paintCastButtons();
    if (state.error && state.status === 'idle' && was !== 'idle') toast(errorText(state.error), { type: 'error', duration: 12000 });
    else if (was === 'casting' && state.status === 'idle') toast(t('cast.stopped'));
  });

  // ---------------------------------------------------------------------------
  // Systèmes et recherche globale
  // ---------------------------------------------------------------------------

  async function loadSystems() {
    S.systemsLoading = true;
    const before = JSON.stringify([S.systems, S.systemsOffline, S.systemsError]);
    try {
      const r = await call(rc.api.systems);
      S.systems = r.data;
      S.systemsOffline = r.offline;
      S.systemsError = null;
      if (r.offline) await refreshLocalSystems();
    } catch (err) {
      S.systemsError = err.message;
    }
    S.systemsLoading = false;
    // Même liste que celle affichée (gardée sur le PC) : rien à redessiner.
    if (rootScreen() && JSON.stringify([S.systems, S.systemsOffline, S.systemsError]) !== before) renderRoot();
  }

  async function refreshLocalSystems() {
    S.localSystems = new Set(await call(rc.library.systemsWithGames, S.systems).catch(() => []));
  }

  /** Systèmes proposés : hors ligne, seulement ceux dont des jeux sont sur le PC. */
  // Lobby : seulement les systèmes que tous ses membres savent jouer en réseau (émulateur intégré).
  const visibleSystems = () => (S.systemsOffline ? S.systems.filter((s) => S.localSystems.has(s.id)) : S.systems)
    .filter((s) => !S.lobby || lobbySystem(s.id));

  let searchTimer = null;
  function setSearch(query) {
    S.search.query = query;
    clearTimeout(searchTimer);
    if (!query.trim()) {
      S.search = { query: '', results: [], downloaded: new Set(), offline: false, loading: false, error: null };
      renderRootBody();
      return;
    }
    S.search.loading = true;
    searchTimer = setTimeout(runSearch, 350);
  }

  async function runSearch() {
    const query = S.search.query.trim();
    try {
      const r = await call(rc.api.search, query);
      if (S.search.query.trim() !== query) return;
      const ids = await call(rc.library.downloaded, S.systems, r.data);
      S.search = { ...S.search, results: r.data, downloaded: new Set(ids), offline: r.offline, loading: false, error: null };
    } catch (err) {
      S.search = { ...S.search, loading: false, error: err.message };
    }
    if (rootScreen()) renderRootBody();
  }

  /** Écran racine affiché, redessiné en entier ou seulement son contenu. */
  const renderRoot = () => (S.route.name === 'home' ? renderHome() : renderSystems());
  const renderRootBody = () => (S.route.name === 'home' ? renderHomeBody() : renderSystemsBody());

  /** Boutons de droite des écrans racines : multijoueurs, actualiser, puis ceux de chaque écran. */
  function rootTopbarRight() {
    return `${multiplayerBtn()}<button class="icon-btn" id="refreshBtn" title="${esc(t('app.refresh'))}">${icon('refresh')}</button>${settingsBtn()}`;
  }

  function bindRootTopbar(refresh) {
    $('#netplayBtn')?.addEventListener('click', showMultiplayer);
    bindGlobalSearch();
    $('#refreshBtn').onclick = () => {
      refresh();
      if (S.search.query) runSearch();
    };
  }

  /** Message de l'écran racine quand il n'y a rien à montrer (serveur à régler, injoignable…) ; true s'il est affiché. */
  function rootPlaceholder(main) {
    if (!S.settings.serverUrl) {
      main.innerHTML = `<div class="centered"><p>${esc(t('app.configure'))}</p><button class="btn primary" data-action="settings">${esc(t('app.settings'))}</button></div>`;
      return true;
    }
    if (S.search.query.trim()) {
      renderSearchResults();
      return true;
    }
    if (S.systemsOffline) banner(t('app.offline'));
    if (!visibleSystems().length) {
      const text = S.systemsLoading ? t('app.loading') : S.systemsError ? t('app.unreachable', { detail: S.systemsError }) : t('app.noSystems');
      main.innerHTML = `<div class="centered"><p>${esc(text)}</p>${S.systemsError ? `<button class="btn" data-action="settings">${esc(t('app.settings'))}</button>` : ''}</div>`;
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // Accueil : jeu mis en avant (capture et dégradé), puis Reprendre, Favoris et Installés
  // ---------------------------------------------------------------------------

  function renderHome() {
    // Retour sur l'accueil : la bannière montre de nouveau un jeu (pas le système survolé avant).
    S.homeSystemId = null;
    homeGradient(null);
    loadLocalGames();
    loadFavorites();
    if (S.systems.length) refreshHomeResumable();
    setTopbar({ title: '', center: globalSearchHtml(), right: rootTopbarRight() });
    bindRootTopbar(() => {
      loadSystems();
      loadLocalGames();
      loadFavorites();
    });
    renderHomeBody();
  }

  /**
   * Accueil redessiné une seule fois quand plusieurs listes arrivent coup sur coup (jeux du PC,
   * favoris, parties à reprendre, temps de jeu).
   */
  let homeRenderTimer = 0;
  function scheduleHomeRender() {
    clearTimeout(homeRenderTimer);
    homeRenderTimer = setTimeout(() => {
      if (S.route.name === 'home' && !S.search.query.trim()) renderHomeBody();
    }, 120);
  }

  /** Rangées de l'accueil, tous systèmes confondus (logo du système sur les cartes). */
  function homeRows() {
    const ids = localIds();
    const local = S.localGames.filter((g) => systemById(g.systemId) && fitsLobby(g));
    // Hors ligne : favoris téléchargés seulement.
    const favorites = S.favorites.filter((g) => systemById(g.systemId) && fitsLobby(g) && (!S.systemsOffline || ids.has(g.id)));
    return [
      { cls: 'resume-row', title: t('row.resume'), games: local.filter((g) => S.homeResumable.has(g.id)) },
      { cls: 'favorite-row', title: t('row.favorites'), games: favorites },
      // Installés : sans les jeux déjà dans « Reprendre ».
      { cls: 'local-row', title: t('row.installed'), games: local.filter((g) => !S.homeResumable.has(g.id)) },
    ].filter((r) => r.games.length);
  }

  /** Jeux des rangées de l'accueil, sans doublon, dans l'ordre des rangées. */
  function homeGames() {
    const seen = new Set();
    return homeRows().flatMap((r) => r.games).filter((g) => !seen.has(g.id) && seen.add(g.id));
  }

  function renderHomeBody() {
    const main = $('#main');
    $('#banners').innerHTML = '';
    document.body.classList.remove('immersive');
    if (rootPlaceholder(main)) return;
    const rows = homeRows();
    if (!rows.length && !S.homeReady) {
      main.innerHTML = '';
      return;
    }
    if (!rows.length) {
      main.innerHTML = `<div class="centered"><p>${esc(t('home.empty'))}</p><button class="btn primary" data-nav="systems">${esc(t('home.browse'))}</button></div>`;
      return;
    }
    const ids = localIds();
    const card = (g) => cardHtml(g, ids, { badge: true });
    const keep = [S.focusedGameId, pendingCardId()];
    // Systèmes rangés par constructeur, comme l'écran Systèmes.
    const makers = [...Object.keys(MAKERS), 'other'];
    const systems = [...visibleSystems()].sort((a, b) => makers.indexOf(makerOf(a)) - makers.indexOf(makerOf(b)));
    // Comme le carrousel d'un système : image du jeu mis en avant sous la barre du haut, en dégradé.
    document.body.classList.toggle('immersive', !S.systemsOffline);
    // Capture du jeu deux fois, calée sur la fenêtre : sous les rangées, et dans la bannière fixe
    // (qui cache les rangées qui défilent dessous) ; les deux se raccordent.
    main.innerHTML = `<div class="carousel home">
      <div class="backdrop" id="backdropBg"></div>
      <div class="carousel-head"><div class="backdrop" id="backdrop"></div><div class="hero" id="hero"></div></div>
      ${rows.map((r) => `<section class="row ${r.cls}"><h3>${esc(r.title)} <span class="count">· ${r.games.length}</span></h3>
        <div class="row-track">${r.games.slice(0, chunkCount(r.games, keep)).map(card).join('')}</div></section>`).join('')}
      ${systems.length ? `<section class="row systems-row"><h3>${esc(t('nav.systems'))} <span class="count">· ${systems.length}</span></h3>
        <div class="row-track">${systems.map(systemCardHtml).join('')}</div></section>` : ''}
    </div>`;
    for (const el of $$('[data-system]', main)) {
      el.onclick = () => openSystem(el.dataset.system);
      const select = () => S.homeSystemId !== el.dataset.system && selectHomeSystem(el.dataset.system);
      el.addEventListener('mouseenter', select);
      el.addEventListener('focus', select);
    }
    bindCarouselMouse(main);
    renderHero();
    const games = homeGames();
    bindHeroCards(main, games);
    bindRowChunks(main, rows, card, (box) => bindHeroCards(box, games));
    focusShownCard();
  }

  /**
   * Carte encadrée dans la bannière (jeu ou système) : focus posé dessus à l'affichage de l'écran,
   * pour que A / Entrée la lance tout de suite (sinon le premier appui ne fait que la sélectionner).
   * Pas si le focus est déjà ailleurs dans la page (champ de recherche, bouton de la barre du haut).
   */
  function focusShownCard(card = $('#main .game-card.selected, #main .system-card.selected')) {
    // Retour sur l'écran : l'élément qu'on y avait quitté plutôt que la carte de la bannière.
    if (applyPendingFocus() || pendingFocus) return;
    const active = document.activeElement;
    if (!card || (active && active !== document.body && active.isConnected)) return;
    if (!card.hasAttribute('tabindex')) card.tabIndex = -1;
    card.focus({ preventScroll: true });
    // Sa rangée sous la bannière, comme à la manette : la carte sélectionnée ne reste pas hors de l'écran.
    const row = card.closest('.carousel .row');
    const head = $('#main .carousel-head');
    if (row && head && (S.shell.active || document.body.classList.contains('pad-nav'))) $('#main').scrollTop = Math.max(0, row.offsetTop - head.offsetHeight);
  }

  /**
   * Cartes de l'accueil, de la recherche et d'un système : survol ou focus à la manette met le jeu dans la
   * bannière ; clic gauche ou A (✕) : reprendre la partie (sinon jouer, ou télécharger) ; clic droit,
   * bouton ⓘ, X (□) ou, sur les écrans racines [escDetails], B (○) : fiche du jeu.
   */
  function bindHeroCards(main, games, { escDetails = true } = {}) {
    const details = (g) => openGameDetail(g.systemId, g.id);
    const primary = (g) => {
      const system = systemById(g.systemId);
      if (!isLobbyHost() && canResume(g)) return playChecked(system, g, { resume: true });
      return onGameClick(system, g);
    };
    bindCards(main, games, details, primary);
    for (const el of $$('.game-card[data-card]', main)) {
      const game = games.find((g) => g.id === Number(el.dataset.card));
      if (!game) continue;
      const select = () => !isSelectedCard(game, el) && selectGame(game, el);
      el.addEventListener('focus', select);
      el.addEventListener('mouseenter', select);
      // B (○) à la manette envoie Échap sur la carte : fiche du jeu au lieu du retour (écran racine).
      if (!escDetails) continue;
      el.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        details(game);
      });
    }
  }

  /** Jeux téléchargés (tous systèmes) avec une partie à reprendre : rangée « Reprendre » de l'accueil. */
  async function refreshHomeResumable() {
    const bySystem = new Map();
    for (const g of S.localGames) {
      const system = systemById(g.systemId);
      if (system) bySystem.set(system, [...(bySystem.get(system) || []), g]);
    }
    const ids = new Set();
    await Promise.all([...bySystem].map(async ([system, games]) => {
      for (const id of await call(rc.launcher.resumableIds, system, games).catch(() => [])) ids.add(id);
    }));
    const sig = (set) => [...set].sort((a, b) => a - b).join(',');
    const changed = sig(ids) !== sig(S.homeResumable);
    S.homeResumable = ids;
    if (changed) scheduleHomeRender();
  }

  // ---------------------------------------------------------------------------
  // Twitch : directs des chaînes suivies, directs et jeux populaires, recherche de chaînes ; lecture
  // dans une fenêtre à part (twitch.html), avec blocage des pubs en option (script vaft, twitch.rs).
  // ---------------------------------------------------------------------------

  const isTwitchRoute = () => S.route.name === 'twitch' || S.route.name === 'twitchGame';
  let twitchPoll = 0; // connexion en cours : vérification du code

  /** Miniature d'un direct ou jaquette d'un jeu (modèle {width}x{height} de Twitch). */
  const twitchImg = (url, w, h) => String(url || '').replace('{width}', w).replace('{height}', h).replace('%{width}', w).replace('%{height}', h);
  const twitchViewers = (n) => new Intl.NumberFormat(window.I18N.language, { notation: 'compact', maximumFractionDigits: 1 }).format(n || 0);

  function twitchStreamCard(s) {
    return `<button class="tw-card" data-tw-watch="${esc(s.user_login)}" data-tw-title="${esc(s.user_name)}">
      <div class="tw-thumb"><img src="${esc(twitchImg(s.thumbnail_url, 440, 248))}" alt="" loading="lazy">
        <span class="tw-live">${esc(t('twitch.live'))}</span><span class="tw-viewers">${esc(t('twitch.viewers', { n: twitchViewers(s.viewer_count) }))}</span></div>
      <div class="tw-name">${esc(s.user_name)}</div>
      <div class="tw-meta">${esc(s.game_name || '')}</div>
      <div class="tw-desc">${esc(s.title || '')}</div>
    </button>`;
  }

  function twitchChannelCard(c) {
    return `<button class="tw-card tw-channel" data-tw-watch="${esc(c.broadcaster_login)}" data-tw-title="${esc(c.display_name)}">
      <div class="tw-avatar"><img src="${esc(c.thumbnail_url)}" alt="" loading="lazy">${c.is_live ? `<span class="tw-live">${esc(t('twitch.live'))}</span>` : ''}</div>
      <div class="tw-name">${esc(c.display_name)}</div>
      <div class="tw-meta">${esc(c.is_live ? c.game_name || '' : t('twitch.offline'))}</div>
    </button>`;
  }

  function twitchGameCard(g) {
    return `<button class="tw-card tw-game" data-tw-game="${esc(g.id)}" data-tw-game-name="${esc(g.name)}">
      <div class="tw-box"><img src="${esc(twitchImg(g.box_art_url, 188, 250))}" alt="" loading="lazy"></div>
      <div class="tw-name">${esc(g.name)}</div>
    </button>`;
  }

  /** Champ « Regarder une chaîne » : nom ou adresse twitch.tv/… */
  const twitchWatchForm = () => `<form class="tw-watch" id="twWatchForm">
      <input type="text" id="twChannel" placeholder="${esc(t('twitch.channelPh'))}" autocomplete="off" spellcheck="false">
      <button class="btn" type="submit">${icon('play', 18)} ${esc(t('twitch.watch'))}</button>
    </form>`;

  async function twitchWatch(login, title = '') {
    try {
      await call(rc.twitch.watch, login, title);
    } catch (e) {
      toast(errorText(e), { type: 'error' });
    }
  }

  function bindTwitch(root) {
    for (const track of $$('.row-track', root)) bindTrackDrag(track);
    for (const el of $$('[data-tw-watch]', root)) el.onclick = () => twitchWatch(el.dataset.twWatch, el.dataset.twTitle);
    for (const el of $$('[data-tw-game]', root)) el.onclick = () => go({ name: 'twitchGame', gameId: el.dataset.twGame, gameName: el.dataset.twGameName });
    const form = $('#twWatchForm', root);
    if (form) {
      form.onsubmit = (e) => {
        e.preventDefault();
        const value = $('#twChannel', form).value.trim();
        if (value) twitchWatch(value);
      };
    }
    $('[data-tw-login]', root)?.addEventListener('click', twitchLogin);
    $('[data-tw-setup]', root)?.addEventListener('click', () => openSettingsSection('twitch'));
  }

  /** Listes de l'écran Twitch (compte connecté), relues au plus toutes les 60 s sauf [force]. */
  async function loadTwitch(force = false) {
    const tw = S.twitch;
    tw.status = await call(rc.twitch.status).catch(() => tw.status);
    if (!tw.status?.signedIn) {
      paintTwitch();
      return promptExpiredTwitch();
    }
    if (!force && tw.loadedAt && Date.now() - tw.loadedAt < 60_000) return paintTwitch();
    tw.loading = true;
    tw.error = null;
    paintTwitch();
    const safe = (p) => p.catch((e) => {
      tw.error = errorText(e);
      return null;
    });
    const [followed, streams, games] = await Promise.all([safe(call(rc.twitch.followed)), safe(call(rc.twitch.streams, '')), safe(call(rc.twitch.topGames))]);
    Object.assign(tw, { followed: followed || [], streams: streams || [], games: games || [], loading: false, loadedAt: tw.error ? 0 : Date.now() });
    // Jeton révoqué : état relu (déconnecté).
    tw.status = await call(rc.twitch.status).catch(() => tw.status);
    paintTwitch();
    if (!tw.status?.signedIn) return promptExpiredTwitch();
    // Blocage des pubs : directs proposés préchauffés (pub d'entrée écoulée avant le clic,
    // twitch_warm.rs) ; chaînes suivies puis premiers directs populaires.
    if (tw.status?.adblock) {
      const logins = [...tw.followed, ...tw.streams.slice(0, 12)].map((s) => s.user_login);
      if (logins.length) call(rc.twitch.warm, logins).catch(() => {});
    }
  }

  /** Session Twitch expirée : fenêtre de connexion (QR code) ouverte d'office, une fois par lancement. */
  function promptExpiredTwitch() {
    const tw = S.twitch;
    if (!tw.status?.expired || tw.expiredPrompted || S.route.name !== 'twitch' || $('#twLoginState')) return;
    tw.expiredPrompted = true;
    toast(t('twitch.signedOut'));
    twitchLogin();
  }

  function renderTwitch() {
    document.body.classList.remove('immersive');
    setTopbar({
      title: '',
      center: `<input type="search" class="search-box" id="twSearch" placeholder="${esc(t('twitch.searchPh'))}" value="${esc(S.twitch.query)}">`,
      right: `<button class="icon-btn" id="refreshBtn" title="${esc(t('app.refresh'))}">${icon('refresh')}</button>${settingsBtn()}`,
    });
    $('#refreshBtn').onclick = () => loadTwitch(true);
    const box = $('#twSearch');
    let timer = 0;
    box.oninput = () => {
      clearTimeout(timer);
      S.twitch.query = box.value;
      if (!box.value.trim()) {
        S.twitch.results = null;
        return paintTwitch();
      }
      timer = setTimeout(() => twitchSearch(box.value), 400);
    };
    box.onkeydown = (e) => {
      if (e.key === 'Enter') {
        clearTimeout(timer);
        twitchSearch(box.value);
      }
    };
    paintTwitch();
    loadTwitch();
  }

  async function twitchSearch(query) {
    if (!query.trim() || !S.twitch.status?.signedIn) return;
    const results = await call(rc.twitch.search, query).catch((e) => {
      toast(errorText(e), { type: 'error' });
      return null;
    });
    if (results && S.twitch.query === query) {
      S.twitch.results = results;
      paintTwitch();
    }
  }

  function paintTwitch() {
    if (S.route.name !== 'twitch') return;
    const tw = S.twitch;
    const st = tw.status;
    const main = $('#main');
    const focus = focusMemo();
    // Recherche de chaînes : compte connecté seulement (API Helix).
    $('#twSearch')?.classList.toggle('hidden', !st?.signedIn);
    if (!st) {
      main.innerHTML = `<div class="centered"><p>${esc(t('app.loading'))}</p></div>`;
      return;
    }
    if (!st.clientId || !st.signedIn) {
      main.innerHTML = `<div class="centered tw-intro">
        <div class="tw-logo">Twitch</div>
        <p>${esc(t(st.clientId ? 'twitch.signInText' : 'twitch.setupText'))}</p>
        ${st.clientId ? `<button class="btn primary big" data-tw-login>${esc(t('twitch.signIn'))}</button>` : `<button class="btn primary big" data-tw-setup>${esc(t('twitch.setup'))}</button>`}
        <p class="muted">${esc(t('twitch.orChannel'))}</p>
        ${twitchWatchForm()}
      </div>`;
      bindTwitch(main);
      return;
    }
    const row = (title, items, card, empty = '') => `<section class="row tw-row"><h3>${esc(title)}${items.length ? ` <span class="count">· ${items.length}</span>` : ''}</h3>
      ${items.length ? `<div class="row-track">${items.map(card).join('')}</div>` : `<p class="muted tw-empty">${esc(empty)}</p>`}</section>`;
    main.innerHTML = `<div class="tw-page">
      <div class="tw-head"><span class="muted">${esc(t('twitch.signedInAs', { name: st.displayName || st.login || '' }))}${st.adblock ? ` · <span class="tw-adblock">${esc(t('twitch.adblockOn'))}</span>` : ''}</span>
        <span class="grow"></span>${twitchWatchForm()}</div>
      ${tw.error ? `<p class="tw-error">${esc(tw.error)}</p>` : ''}
      ${tw.results ? row(t('twitch.results', { q: tw.query }), tw.results, twitchChannelCard, t('twitch.noResults')) : ''}
      ${row(t('twitch.followed'), tw.followed, twitchStreamCard, tw.loading ? t('app.loading') : t('twitch.noFollowed'))}
      ${row(t('twitch.topStreams'), tw.streams, twitchStreamCard, tw.loading ? t('app.loading') : '')}
      ${row(t('twitch.topGames'), tw.games, twitchGameCard, tw.loading ? t('app.loading') : '')}
    </div>`;
    bindTwitch(main);
    restoreFocus(focus);
  }

  /** Directs d'un jeu. */
  async function renderTwitchGame() {
    const { gameId, gameName } = S.route;
    document.body.classList.remove('immersive');
    setTopbar({ title: gameName, subtitle: 'Twitch', right: settingsBtn() });
    const main = $('#main');
    main.innerHTML = `<div class="centered"><p>${esc(t('app.loading'))}</p></div>`;
    const list = await call(rc.twitch.streams, gameId).catch((e) => {
      main.innerHTML = `<div class="centered"><p>${esc(errorText(e))}</p></div>`;
      return null;
    });
    if (!list || S.route.name !== 'twitchGame' || S.route.gameId !== gameId) return;
    main.innerHTML = list.length
      ? `<div class="tw-grid">${list.map(twitchStreamCard).join('')}</div>`
      : `<div class="centered"><p>${esc(t('twitch.noStreams'))}</p></div>`;
    bindTwitch(main);
    applyPendingFocus() || $('.tw-card', main)?.focus({ preventScroll: true });
  }

  /** Connexion par code d'appareil : code à saisir sur twitch.tv/activate, vérifié toutes les N s. */
  async function twitchLogin() {
    let login;
    try {
      login = await call(rc.twitch.loginStart);
    } catch (e) {
      return toast(errorText(e), { type: 'error' });
    }
    const stop = () => clearTimeout(twitchPoll);
    // QR code : le lien contient déjà le code, il ne reste qu'« Autoriser » sur le téléphone.
    const root = modal({
      title: t('twitch.signInTitle'),
      body: `<div class="pair-panel">
          ${login.qr ? `<div class="pair-qr">${login.qr}</div>` : ''}
          <div class="pair-text">
            ${login.qr ? `<h4>${esc(t('twitch.qrTitle'))}</h4><p>${esc(t('twitch.qrText'))}</p>` : ''}
            <p class="muted">${esc(t(login.qr ? 'twitch.qrOr' : 'twitch.signInStep1'))}</p>
            <p class="tw-uri">${esc(login.uri.replace(/^https:\/\//, '').replace(/\?.*$/, ''))}</p>
            <p class="muted">${esc(t('twitch.signInStep2'))}</p>
            <p class="tw-code">${esc(login.userCode)}</p>
            <p class="muted small" id="twLoginState">${esc(t('twitch.signInWaiting'))}</p>
          </div>
        </div>`,
      buttons: [
        ...(S.shell.active ? [] : [{ label: t('twitch.openBrowser'), kind: 'ghost', left: true, keepOpen: true, onClick: () => rc.shell.openExternal(login.uri) }]),
        { label: t('app.cancel'), kind: 'ghost', onClick: stop },
      ],
    });
    if (login.qr) $('.modal', root).classList.add('wide');
    const deadline = Date.now() + login.expiresIn * 1000;
    const tick = async () => {
      if (!root.innerHTML || !$('#twLoginState')) return; // fenêtre fermée
      if (Date.now() > deadline) {
        $('#twLoginState').textContent = t('twitch.loginExpired');
        return;
      }
      try {
        const r = await call(rc.twitch.loginPoll);
        if (!r.pending) {
          root.innerHTML = '';
          S.twitch.status = r;
          toast(t('twitch.signedInAs', { name: r.displayName || r.login }));
          return loadTwitch(true);
        }
      } catch (e) {
        if ($('#twLoginState')) $('#twLoginState').textContent = errorText(e);
        return;
      }
      twitchPoll = setTimeout(tick, Math.max(2, login.interval) * 1000);
    };
    stop();
    twitchPoll = setTimeout(tick, Math.max(2, login.interval) * 1000);
  }

  /** Paramètres → Twitch : Client ID, compte, blocage des pubs (vaft). */
  function twitchSettingsHtml() {
    const s = S.settings;
    const st = S.twitch.status || {};
    return `<div class="set-card">
        <label class="set-field">${esc(t('twitch.clientId'))}<input type="text" id="twClientId" value="${esc(s.twitchClientId || '')}" placeholder="${esc(st.defaultClientId || '')}" autocomplete="off" spellcheck="false"></label>
        <p class="set-hint">${esc(t('twitch.clientIdHint'))}</p>
        <div class="line"><button class="btn" id="twClientSave">${esc(t('app.save'))}</button>
          <button class="btn ghost" id="twConsole">${icon('open', 18)} dev.twitch.tv</button></div>
      </div>
      <div class="set-card rows">
        ${settingRow(t('twitch.account'), st.signedIn ? t('twitch.signedInAs', { name: st.displayName || st.login || '' }) : t('twitch.signedOutHint'),
          st.signedIn ? `<button class="btn" id="twLogout">${esc(t('twitch.signOut'))}</button>` : `<button class="btn primary" id="twLogin"${st.clientId ? '' : ' disabled'}>${esc(t('twitch.signIn'))}</button>`)}
      </div>
      <h2 class="set-sub">${esc(t('twitch.enhance'))}</h2>
      <div class="set-card rows">
        ${settingRow(t('twitch.enhance'), t('twitch.enhanceHint'), `<select id="twEnhance">${['off', 'light', 'strong'].map((v) => `<option value="${v}"${(s.twitchEnhance || 'light') === v ? ' selected' : ''}>${esc(t(`twitch.enhance_${v}`))}</option>`).join('')}</select>`)}
      </div>
      <h2 class="set-sub">${esc(t('twitch.adblock'))}</h2>
      <div class="set-card rows">
        ${settingRow(t('twitch.adblock'), t('twitch.adblockHint'), switchHtml('twAdblock', Boolean(s.twitchAdblock), t('twitch.adblock')))}
      </div>
      <p class="set-hint">${esc(t('twitch.adblockWarning'))}</p>`;
  }

  async function bindTwitchSettings() {
    const refresh = async () => {
      S.twitch.status = await call(rc.twitch.status).catch(() => S.twitch.status);
      S.twitch.loadedAt = 0;
      renderSettings();
    };
    if (!S.twitch.status) return refresh();
    $('#twConsole').onclick = () => rc.shell.openExternal('https://dev.twitch.tv/console/apps');
    $('#twClientSave').onclick = async () => {
      S.settings = await call(rc.settings.save, { twitchClientId: $('#twClientId').value.trim() });
      toast(t('settings.saved'));
      refresh();
    };
    $('#twLogin')?.addEventListener('click', twitchLogin);
    $('#twLogout')?.addEventListener('click', async () => {
      S.twitch.status = await call(rc.twitch.logout).catch(() => S.twitch.status);
      Object.assign(S.twitch, { followed: [], streams: [], games: [], results: null, loadedAt: 0 });
      renderSettings();
    });
    const flipSwitch = (el) => {
      const on = el.getAttribute('aria-checked') !== 'true';
      el.setAttribute('aria-checked', String(on));
      return on;
    };
    $('#twEnhance').onchange = async (e) => {
      S.settings = await call(rc.settings.save, { twitchEnhance: e.currentTarget.value });
    };
    $('#twAdblock').onclick = async (e) => {
      S.settings = await call(rc.settings.save, { twitchAdblock: flipSwitch(e.currentTarget) });
      S.twitch.status = await call(rc.twitch.status).catch(() => S.twitch.status);
    };
  }

  // ---------------------------------------------------------------------------
  // YouTube : nouvelles vidéos des abonnements, vidéos aimées, tendances (compte Google, API
  // officielle), recherche sans compte (InnerTube) ; lecture dans une fenêtre à part (youtube.html),
  // avec le bloqueur intégré (pubs, Shorts, SponsorBlock ; voir youtube.rs).
  // ---------------------------------------------------------------------------

  let youtubePoll = 0; // connexion en cours : vérification du code
  const YT_SPONSOR_CATEGORIES = ['sponsor', 'selfpromo', 'interaction', 'intro', 'outro', 'preview', 'music_offtopic', 'filler'];

  /** « il y a 3 jours » d'une date ISO. */
  function ytAgo(iso) {
    const ms = Date.parse(iso || '');
    if (!ms) return '';
    const s = (ms - Date.now()) / 1000;
    const rtf = new Intl.RelativeTimeFormat(window.I18N.language, { numeric: 'auto' });
    for (const [unit, size] of [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]]) {
      if (Math.abs(s) >= size) return rtf.format(Math.round(s / size), unit);
    }
    return rtf.format(0, 'minute');
  }

  function ytCard(v, row, i) {
    const views = v.views != null ? t('youtube.views', { n: twitchViewers(v.views) }) : v.viewsText || '';
    const when = v.publishedText || ytAgo(v.published);
    return `<button class="tw-card yt-card" data-yt-row="${esc(row)}" data-yt-i="${i}">
      <div class="tw-thumb">${v.thumb ? `<img src="${esc(v.thumb)}" alt="" loading="lazy">` : ''}
        ${v.live ? `<span class="tw-live">${esc(t('twitch.live'))}</span>` : ''}${v.duration ? `<span class="yt-dur">${esc(v.duration)}</span>` : ''}</div>
      <div class="tw-name yt-title">${esc(v.title)}</div>
      <div class="tw-meta">${esc(v.channel || '')}</div>
      <div class="tw-desc">${esc([views, when].filter(Boolean).join(' · '))}</div>
    </button>`;
  }

  /** Champ « Regarder une vidéo » : adresse youtube.com / youtu.be ou identifiant. */
  const youtubeWatchForm = () => `<form class="tw-watch" id="ytWatchForm">
      <input type="text" id="ytVideo" placeholder="${esc(t('youtube.videoPh'))}" autocomplete="off" spellcheck="false">
      <button class="btn" type="submit">${icon('play', 18)} ${esc(t('twitch.watch'))}</button>
    </form>`;

  /** Vidéo [i] de la rangée [row] ouverte, la rangée en carrousel ; ou une adresse ([input]). */
  async function youtubeWatch(row, i, input = '') {
    const list = row ? (row === 'results' ? S.youtube.results : S.youtube.rows[row]) || [] : [];
    try {
      await call(rc.youtube.watch, input, list, i);
    } catch (e) {
      toast(errorText(e), { type: 'error' });
    }
  }

  function bindYoutube(root) {
    for (const track of $$('.row-track', root)) bindTrackDrag(track);
    for (const el of $$('[data-yt-row]', root)) el.onclick = () => youtubeWatch(el.dataset.ytRow, Number(el.dataset.ytI));
    const form = $('#ytWatchForm', root);
    if (form) {
      form.onsubmit = (e) => {
        e.preventDefault();
        const value = $('#ytVideo', form).value.trim();
        if (value) youtubeWatch(null, 0, value);
      };
    }
    $('[data-yt-login]', root)?.addEventListener('click', youtubeLogin);
    $('[data-yt-setup]', root)?.addEventListener('click', () => openSettingsSection('youtube'));
  }

  /** Rangées de l'écran YouTube (compte connecté), relues au plus toutes les 5 min sauf [force]. */
  async function loadYoutube(force = false) {
    const yt = S.youtube;
    yt.status = await call(rc.youtube.status).catch(() => yt.status);
    if (!yt.status?.signedIn) {
      paintYoutube();
      return promptExpiredYoutube();
    }
    if (!force && yt.loadedAt && Date.now() - yt.loadedAt < 300_000) return paintYoutube();
    yt.loading = true;
    yt.error = null;
    paintYoutube();
    const safe = (p) => p.catch((e) => {
      yt.error = errorText(e);
      return null;
    });
    const [feed, liked, popular, gaming] = await Promise.all([
      safe(call(rc.youtube.feed, force)), safe(call(rc.youtube.liked)), safe(call(rc.youtube.popular, '')), safe(call(rc.youtube.popular, '20')),
    ]);
    yt.rows = { feed: feed || [], liked: liked || [], popular: popular || [], gaming: gaming || [] };
    yt.loading = false;
    yt.loadedAt = yt.error ? 0 : Date.now();
    yt.status = await call(rc.youtube.status).catch(() => yt.status);
    paintYoutube();
    if (!yt.status?.signedIn) promptExpiredYoutube();
  }

  /** Session expirée (accès retiré, application Google en mode test) : connexion rouverte, une fois. */
  function promptExpiredYoutube() {
    const yt = S.youtube;
    if (!yt.status?.expired || yt.expiredPrompted || S.route.name !== 'youtube' || $('#ytLoginState')) return;
    yt.expiredPrompted = true;
    toast(t('youtube.signedOut'));
    youtubeLogin();
  }

  function renderYoutube() {
    document.body.classList.remove('immersive');
    setTopbar({
      title: '',
      center: `<input type="search" class="search-box" id="ytSearch" placeholder="${esc(t('youtube.searchPh'))}" value="${esc(S.youtube.query)}">`,
      right: `<button class="icon-btn" id="refreshBtn" title="${esc(t('app.refresh'))}">${icon('refresh')}</button>${settingsBtn()}`,
    });
    $('#refreshBtn').onclick = () => loadYoutube(true);
    const box = $('#ytSearch');
    let timer = 0;
    box.oninput = () => {
      clearTimeout(timer);
      S.youtube.query = box.value;
      if (!box.value.trim()) {
        S.youtube.results = null;
        return paintYoutube();
      }
      timer = setTimeout(() => youtubeSearch(box.value), 500);
    };
    box.onkeydown = (e) => {
      if (e.key === 'Enter') {
        clearTimeout(timer);
        youtubeSearch(box.value);
      }
    };
    paintYoutube();
    loadYoutube();
  }

  async function youtubeSearch(query) {
    if (!query.trim()) return;
    const results = await call(rc.youtube.search, query).catch((e) => {
      toast(errorText(e), { type: 'error' });
      return null;
    });
    if (results && S.youtube.query === query) {
      S.youtube.results = results;
      paintYoutube();
    }
  }

  function paintYoutube() {
    if (S.route.name !== 'youtube') return;
    const yt = S.youtube;
    const st = yt.status;
    const main = $('#main');
    const focus = focusMemo();
    if (!st) {
      main.innerHTML = `<div class="centered"><p>${esc(t('app.loading'))}</p></div>`;
      return;
    }
    const row = (key, title, items, empty = '') => `<section class="row tw-row"><h3>${esc(title)}${items.length ? ` <span class="count">· ${items.length}</span>` : ''}</h3>
      ${items.length ? `<div class="row-track">${items.map((v, i) => ytCard(v, key, i)).join('')}</div>` : `<p class="muted tw-empty">${esc(empty)}</p>`}</section>`;
    const results = yt.results ? row('results', t('youtube.results', { q: yt.query }), yt.results, t('youtube.noResults')) : '';
    const badges = [st.adblock && t('youtube.adblockOn'), st.hideShorts && t('youtube.shortsHidden'), st.sponsorBlock && 'SponsorBlock'].filter(Boolean).join(' · ');
    if (!st.signedIn) {
      main.innerHTML = `<div class="tw-page">
        <div class="centered tw-intro yt-intro">
          <div class="tw-logo yt-logo">YouTube</div>
          <p>${esc(t(st.configured ? 'youtube.signInText' : 'youtube.setupText'))}</p>
          ${st.configured ? `<button class="btn primary big" data-yt-login>${esc(t('youtube.signIn'))}</button>` : `<button class="btn primary big" data-yt-setup>${esc(t('youtube.setup'))}</button>`}
          <p class="muted">${esc(t('youtube.orVideo'))}</p>
          ${youtubeWatchForm()}
        </div>
        ${results}
      </div>`;
      bindYoutube(main);
      restoreFocus(focus);
      return;
    }
    const r = yt.rows;
    const loading = yt.loading ? t('app.loading') : '';
    main.innerHTML = `<div class="tw-page">
      <div class="tw-head"><span class="muted">${esc(t('youtube.signedInAs', { name: st.name || '' }))}${badges ? ` · <span class="yt-blocker">${esc(badges)}</span>` : ''}</span>
        <span class="grow"></span>${youtubeWatchForm()}</div>
      ${yt.error ? `<p class="tw-error">${esc(yt.error)}</p>` : ''}
      ${results}
      ${row('feed', t('youtube.feed'), r.feed || [], loading || t('youtube.noFeed'))}
      ${row('liked', t('youtube.liked'), r.liked || [], loading)}
      ${row('popular', t('youtube.popular'), r.popular || [], loading)}
      ${(r.gaming || []).length ? row('gaming', t('youtube.gaming'), r.gaming) : ''}
    </div>`;
    bindYoutube(main);
    restoreFocus(focus);
  }

  /** Connexion par code d'appareil de Google : code à saisir sur google.com/device. */
  async function youtubeLogin() {
    let login;
    try {
      login = await call(rc.youtube.loginStart);
    } catch (e) {
      return toast(errorText(e), { type: 'error' });
    }
    const stop = () => clearTimeout(youtubePoll);
    const root = modal({
      title: t('youtube.signInTitle'),
      body: `<div class="pair-panel">
          ${login.qr ? `<div class="pair-qr">${login.qr}</div>` : ''}
          <div class="pair-text">
            ${login.qr ? `<h4>${esc(t('youtube.qrTitle'))}</h4><p>${esc(t('youtube.qrText'))}</p>` : ''}
            <p class="tw-uri yt-uri">${esc(login.uri.replace(/^https:\/\//, ''))}</p>
            <p class="muted">${esc(t('twitch.signInStep2'))}</p>
            <p class="tw-code">${esc(login.userCode)}</p>
            <p class="muted small" id="ytLoginState">${esc(t('twitch.signInWaiting'))}</p>
          </div>
        </div>`,
      buttons: [
        ...(S.shell.active ? [] : [{ label: t('twitch.openBrowser'), kind: 'ghost', left: true, keepOpen: true, onClick: () => rc.shell.openExternal(login.uri) }]),
        { label: t('app.cancel'), kind: 'ghost', onClick: stop },
      ],
    });
    if (login.qr) $('.modal', root).classList.add('wide');
    const deadline = Date.now() + login.expiresIn * 1000;
    const tick = async () => {
      if (!root.innerHTML || !$('#ytLoginState')) return;
      if (Date.now() > deadline) {
        $('#ytLoginState').textContent = t('youtube.loginExpired');
        return;
      }
      try {
        const r = await call(rc.youtube.loginPoll);
        if (!r.pending) {
          root.innerHTML = '';
          S.youtube.status = r;
          toast(t('youtube.signedInAs', { name: r.name || '' }));
          if (S.route.name === 'settings') renderSettings();
          return loadYoutube(true);
        }
      } catch (e) {
        if ($('#ytLoginState')) $('#ytLoginState').textContent = errorText(e);
        return;
      }
      youtubePoll = setTimeout(tick, Math.max(2, login.interval) * 1000);
    };
    stop();
    youtubePoll = setTimeout(tick, Math.max(2, login.interval) * 1000);
  }

  /** Paramètres → YouTube : client OAuth (projet Google Cloud), compte, bloqueur intégré. */
  function youtubeSettingsHtml() {
    const s = S.settings;
    const st = S.youtube.status || {};
    const cats = new Set(Array.isArray(s.youtubeSponsorCategories) ? s.youtubeSponsorCategories : ['sponsor', 'selfpromo', 'interaction']);
    const sponsorOn = Boolean(s.youtubeSponsorBlock);
    return `<div class="set-card">
        <label class="set-field">${esc(t('youtube.clientId'))}<input type="text" id="ytClientId" value="${esc(s.youtubeClientId || '')}" autocomplete="off" spellcheck="false"></label>
        <label class="set-field">${esc(t('youtube.clientSecret'))}<input type="password" id="ytClientSecret" value="${esc(s.youtubeClientSecret || '')}" autocomplete="off" spellcheck="false"></label>
        <p class="set-hint">${esc(t('youtube.clientHint'))}</p>
        <div class="line"><button class="btn" id="ytClientSave">${esc(t('app.save'))}</button>
          <button class="btn ghost" id="ytConsole">${icon('open', 18)} console.cloud.google.com</button></div>
      </div>
      <div class="set-card rows">
        ${settingRow(t('youtube.account'), st.signedIn ? t('youtube.signedInAs', { name: st.name || '' }) : t('twitch.signedOutHint'),
          st.signedIn ? `<button class="btn" id="ytLogout">${esc(t('twitch.signOut'))}</button>` : `<button class="btn primary" id="ytLogin"${st.configured ? '' : ' disabled'}>${esc(t('youtube.signIn'))}</button>`)}
      </div>
      <h2 class="set-sub">${esc(t('twitch.enhance'))}</h2>
      <div class="set-card rows">
        ${settingRow(t('twitch.enhance'), t('youtube.enhanceHint'), `<select id="ytEnhance">${['off', 'light', 'strong'].map((v) => `<option value="${v}"${(s.youtubeEnhance || 'light') === v ? ' selected' : ''}>${esc(t(`twitch.enhance_${v}`))}</option>`).join('')}</select>`)}
      </div>
      <h2 class="set-sub">${esc(t('youtube.blocker'))}</h2>
      <div class="set-card rows">
        ${settingRow(t('youtube.adblock'), t('youtube.adblockHint'), switchHtml('ytAdblock', s.youtubeAdblock !== false, t('youtube.adblock')))}
        ${settingRow(t('youtube.hideShorts'), t('youtube.hideShortsHint'), switchHtml('ytHideShorts', s.youtubeHideShorts !== false, t('youtube.hideShorts')))}
        ${settingRow(t('youtube.sponsorBlock'), t('youtube.sponsorBlockHint'), switchHtml('ytSponsor', sponsorOn, t('youtube.sponsorBlock')))}
      </div>
      <div class="set-card rows${sponsorOn ? '' : ' hidden'}" id="ytCats">
        ${YT_SPONSOR_CATEGORIES.map((c) => settingRow(t(`youtube.cat.${c}`), t(`youtube.catHint.${c}`), switchHtml(`ytCat_${c}`, cats.has(c), t(`youtube.cat.${c}`)))).join('')}
      </div>
      <p class="set-hint">${esc(t('youtube.blockerWarning'))}</p>`;
  }

  async function bindYoutubeSettings() {
    const refresh = async () => {
      S.youtube.status = await call(rc.youtube.status).catch(() => S.youtube.status);
      S.youtube.loadedAt = 0;
      renderSettings();
    };
    if (!S.youtube.status) return refresh();
    $('#ytConsole').onclick = () => rc.shell.openExternal('https://console.cloud.google.com/apis/credentials');
    $('#ytClientSave').onclick = async () => {
      S.settings = await call(rc.settings.save, { youtubeClientId: $('#ytClientId').value.trim(), youtubeClientSecret: $('#ytClientSecret').value.trim() });
      toast(t('settings.saved'));
      refresh();
    };
    $('#ytLogin')?.addEventListener('click', youtubeLogin);
    $('#ytLogout')?.addEventListener('click', async () => {
      S.youtube.status = await call(rc.youtube.logout).catch(() => S.youtube.status);
      Object.assign(S.youtube, { rows: {}, results: null, loadedAt: 0 });
      renderSettings();
    });
    const flipSwitch = (el) => {
      const on = el.getAttribute('aria-checked') !== 'true';
      el.setAttribute('aria-checked', String(on));
      return on;
    };
    const saved = async (patch) => {
      S.settings = await call(rc.settings.save, patch);
      S.youtube.status = await call(rc.youtube.status).catch(() => S.youtube.status);
      // Listes relues (Shorts masqués ou non).
      S.youtube.loadedAt = 0;
    };
    $('#ytEnhance').onchange = async (e) => {
      S.settings = await call(rc.settings.save, { youtubeEnhance: e.currentTarget.value });
      toast(t('settings.saved'));
    };
    $('#ytAdblock').onclick = (e) => saved({ youtubeAdblock: flipSwitch(e.currentTarget) });
    $('#ytHideShorts').onclick = (e) => saved({ youtubeHideShorts: flipSwitch(e.currentTarget) });
    $('#ytSponsor').onclick = (e) => {
      const on = flipSwitch(e.currentTarget);
      $('#ytCats').classList.toggle('hidden', !on);
      saved({ youtubeSponsorBlock: on });
    };
    for (const c of YT_SPONSOR_CATEGORIES) {
      $(`#ytCat_${c}`).onclick = (e) => {
        flipSwitch(e.currentTarget);
        const list = YT_SPONSOR_CATEGORIES.filter((k) => $(`#ytCat_${k}`).getAttribute('aria-checked') === 'true');
        saved({ youtubeSponsorCategories: list });
      };
    }
  }

  // ---------------------------------------------------------------------------
  // Systèmes, rangés par constructeur
  // ---------------------------------------------------------------------------

  /** Constructeur de chaque système (identifiants des plateformes du serveur). */
  const MAKERS = {
    Nintendo: 'nes fds snes snesmsu1 satellaview n64 gb gbc gba nds ndsi 3ds gc wii wiiware wiiu switch switch2 virtualboy pokemini gw',
    Sega: 'master sms gamegear sg1000 genesis genesismsu megadrive segacd sega32x saturn dreamcast',
    Sony: 'psx ps1 ps2 ps3 ps4 ps5 psp vita',
    Microsoft: 'xbox xbox360',
    NEC: 'tg16 tgcd pcengine pcfx supergrafx pc88 pc98',
    SNK: 'neogeo neogeocd ngp ngpc',
    Atari: 'atari2600 atari5200 atari7800 atarist lynx jaguar jaguarcd',
    Bandai: 'ws wsc',
    Arcade: 'arcade mame fbneo cps1 cps2 cps3 naomi atomiswave',
    computers: 'pc windows dos amiga appleii bbcmicro c64 cpc gx4000 msx plus4 vic20 x1 x68000 zx81 zxspectrum scummvm',
  };
  const MAKER_OF = Object.fromEntries(Object.entries(MAKERS).flatMap(([maker, ids]) => ids.split(' ').map((id) => [id, maker])));
  const makerOf = (s) => MAKER_OF[String(s.id).toLowerCase()] || MAKER_OF[String(s.shortname).toLowerCase()] || 'other';
  const makerLabel = (maker) => (maker === 'computers' ? t('maker.computers') : maker === 'other' ? t('maker.other') : maker);

  /** Carte d'un système : image (ou sigle) sur sa couleur, nom, nombre de jeux, taille, place sur ce PC. */
  function systemCardHtml(s) {
    const img = systemImageUrl(s);
    const color = /^#[0-9a-f]{6}$/i.test(s.color || '') ? ` style="--card:${s.color}"` : '';
    return `<div class="system-card" data-system="${esc(s.id)}"${color}>
      <div class="img">${img ? `<img src="${esc(img)}" alt="">` : `<span class="short">${esc(s.shortname.toUpperCase())}</span>`}</div>
      <div class="info"><div class="name">${esc(s.name)}</div>
      <div class="muted">${esc(t('app.games', { n: s.gameCount }))} · ${esc(formatSize(s.totalSize))}</div>
      ${S.usage.systems[s.id] ? `<div class="small on-pc">${esc(t('app.onPc', { size: formatSize(S.usage.systems[s.id]) }))}</div>` : ''}</div>
    </div>`;
  }

  function renderSystems() {
    loadUsage();
    setTopbar({
      title: '',
      disk: true,
      subtitle: S.systems.length ? t('app.games', { n: S.systems.reduce((n, s) => n + s.gameCount, 0) }) : '',
      center: globalSearchHtml(),
      right: rootTopbarRight(),
    });
    bindRootTopbar(loadSystems);
    renderSystemsBody();
  }

  function renderSystemsBody() {
    const main = $('#main');
    $('#banners').innerHTML = '';
    document.body.classList.remove('immersive');
    if (rootPlaceholder(main)) return;
    // Comme l'accueil : système survolé dans la bannière, fond au dégradé de sa couleur, une rangée
    // par constructeur ; mêmes molette et navigation à la manette.
    document.body.classList.add('home-screen');
    document.body.classList.toggle('immersive', !S.systemsOffline);
    const order = [...Object.keys(MAKERS), 'other'];
    const groups = new Map(order.map((m) => [m, []]));
    for (const s of visibleSystems()) groups.get(makerOf(s)).push(s);
    const rows = [...groups].filter(([, list]) => list.length);
    main.innerHTML = `<div class="carousel home">
      <div class="backdrop" id="backdropBg"></div>
      <div class="carousel-head"><div class="backdrop" id="backdrop"></div><div class="hero" id="hero"></div></div>
      ${rows.map(([maker, list]) => `<section class="row maker-row"><h3>${esc(makerLabel(maker))} <span class="count">· ${list.length}</span></h3>
        <div class="row-track">${list.map(systemCardHtml).join('')}</div></section>`).join('')}
    </div>`;
    for (const el of $$('[data-system]', main)) {
      el.onclick = () => openSystem(el.dataset.system);
      const select = () => S.homeSystemId !== el.dataset.system && selectHomeSystem(el.dataset.system);
      el.addEventListener('mouseenter', select);
      el.addEventListener('focus', select);
    }
    bindCarouselMouse(main);
    // Système choisi avant (retour d'un système, survol sur l'accueil), sinon le premier ; sa rangée
    // revient en haut et sa carte en vue.
    const card = $$('[data-system]', main).find((el) => el.dataset.system === S.homeSystemId) || $('[data-system]', main);
    selectHomeSystem(card.dataset.system);
    focusShownCard(card);
    const row = card.closest('.row');
    if (row !== $('.row', main)) main.scrollTop = row.offsetTop - $('.carousel-head', main).offsetHeight;
    const track = card.closest('.row-track');
    const left = card.getBoundingClientRect().left - track.getBoundingClientRect().left + track.scrollLeft;
    track.scrollLeft = Math.max(0, left - (track.clientWidth - card.offsetWidth) / 2);
  }

  /** Jeux favoris (rangée de la page des systèmes) : ceux du profil, sinon ceux de ce PC ; réaffichée s'ils changent. */
  async function loadFavorites() {
    const games = await call(rc.account.favorites).catch(() => S.favorites);
    showFavorites(games);
  }

  function showFavorites(games) {
    const sig = (list) => JSON.stringify(list.map((g) => [g.id, g.updatedAt, g.hasBoxart, g.title]));
    const same = sig(games) === sig(S.favorites);
    S.favorites = games;
    if (!same) scheduleHomeRender();
  }

  /** Ajoute le jeu aux favoris, ou l'en retire (fiche du jeu). */
  async function toggleFavorite(game) {
    const favorite = !S.favorites.some((g) => g.id === game.id);
    try {
      showFavorites(await call(rc.account.setFavorite, game, favorite));
    } catch (err) {
      toast(t('detail.favoriteNotSaved', { detail: err.message }), { type: 'error' });
    }
    if (S.route.name === 'game') renderGame();
  }

  /**
   * Jeux téléchargés sur le PC (rangée de la page des systèmes), réaffichée si elle change (jeux,
   * ordre, ou fiche : jaquette, titre) ; puis fiches relues sur le serveur, rangée mise à jour.
   */
  async function loadLocalGames() {
    const show = async () => {
      const games = await call(rc.library.downloadedGames).catch(() => []);
      const sig = (list) => JSON.stringify(list.map((g) => [g.id, g.updatedAt, g.hasBoxart, g.title]));
      const same = sig(games) === sig(S.localGames);
      S.localGames = games;
      if (!same) refreshHomeResumable();
      if (!same || !S.homeReady) scheduleHomeRender();
      S.homeReady = true;
    };
    await show();
    if (await call(rc.library.refreshDownloaded).catch(() => false)) await show();
  }

  /** Recherche affichée (accueil ou systèmes, champ rempli) : rangées par système, comme l'accueil. */
  const searchMode = () => rootScreen() && !!S.search.query.trim();

  /** Résultats de la recherche jouables ici (hors ligne : seulement ceux présents sur le PC). */
  function searchGames() {
    const s = S.search;
    return (s.offline ? s.results.filter((g) => s.downloaded.has(g.id)) : s.results).filter((g) => systemById(g.systemId) && fitsLobby(g));
  }

  /** Une rangée par système des résultats, systèmes rangés par constructeur (comme l'écran Systèmes). */
  function searchRows() {
    const games = searchGames();
    const makers = [...Object.keys(MAKERS), 'other'];
    const systems = visibleSystems().filter((sys) => games.some((g) => g.systemId === sys.id))
      .sort((a, b) => makers.indexOf(makerOf(a)) - makers.indexOf(makerOf(b)));
    return systems.map((sys) => ({ cls: 'system-row', title: sys.name, games: games.filter((g) => g.systemId === sys.id) }));
  }

  /**
   * Résultats de la recherche présentés comme l'accueil : jeu survolé dans la bannière sur son image en
   * dégradé, une rangée par système, mêmes clics, molette et navigation à la manette.
   */
  function renderSearchResults() {
    const main = $('#main');
    const s = S.search;
    if (s.offline) banner(t('app.searchOffline'));
    S.homeSystemId = null;
    homeGradient(null);
    document.body.classList.add('home-screen');
    const rows = searchRows();
    if (!rows.length) {
      document.body.classList.remove('immersive');
      const text = s.loading ? t('app.loading') : s.error ? s.error : t('app.searchNone', { q: s.query });
      main.innerHTML = `<div class="centered"><p>${esc(text)}</p></div>`;
      return;
    }
    document.body.classList.toggle('immersive', !s.offline);
    const card = (g) => cardHtml(g, s.downloaded, { badge: true });
    const keep = [S.focusedGameId, pendingCardId()];
    main.innerHTML = `<div class="carousel home">
      <div class="backdrop" id="backdropBg"></div>
      <div class="carousel-head"><div class="backdrop" id="backdrop"></div><div class="hero" id="hero"></div></div>
      ${rows.map((r) => `<section class="row ${r.cls}"><h3>${esc(r.title)} <span class="count">· ${r.games.length}</span></h3>
        <div class="row-track">${r.games.slice(0, chunkCount(r.games, keep)).map(card).join('')}</div></section>`).join('')}
    </div>`;
    main.scrollTop = 0;
    bindCarouselMouse(main);
    renderHero();
    const games = searchGames();
    bindHeroCards(main, games);
    bindRowChunks(main, rows, card, (box) => bindHeroCards(box, games));
    focusShownCard();
  }

  // ---------------------------------------------------------------------------
  // Cartes et lignes de jeux
  // ---------------------------------------------------------------------------

  /** Note du jeu en 5 étoiles, remplies au prorata (3,5 : trois étoiles et demie) ; vide sans note. */
  function starsHtml(game) {
    const r = Number(game?.rating);
    if (game?.rating == null || !Number.isFinite(r) || r <= 0) return '';
    const v = Math.min(5, r);
    const label = esc(t('detail.rating', { v: `${v.toFixed(1)} / 5` }));
    return `<span class="stars" title="${label}" aria-label="${label}"><span class="on" style="width:${(v / 5) * 100}%">★★★★★</span>★★★★★</span>`;
  }

  function cardHtml(game, downloaded, { badge = false } = {}) {
    const st = statusOf(game, downloaded);
    const cover = mediaUrl(game, 'boxart', 'thumb');
    const system = systemById(game.systemId);
    const logo = systemImageUrl(system);
    return `<div class="game-card${st.kind === 'downloaded' ? '' : ' remote'}" data-card="${game.id}">
      <div class="cover">
        ${cover ? `<img src="${esc(cover)}" alt="" loading="lazy">` : esc(game.title)}
        <div class="overlay status" data-status="${game.id}">${statusHtml(st)}</div>
        <button class="overlay info-btn" data-info="${game.id}" title="${esc(t('action.details'))}">${icon('info', 18)}</button>
        ${badge && system ? `<div class="overlay badge"${/^#[0-9a-f]{6}$/i.test(system.color || '') ? ` style="background:${system.color}"` : ''}>${logo ? `<img src="${esc(logo)}" alt="${esc(system.name)}">` : esc(system.shortname.toUpperCase())}</div>` : ''}
        ${cardBarsHtml(game.id, st)}
      </div>
      <div class="title">${esc(game.title)}${multiBadge(game)}</div>
      <div class="meta">${starsHtml(game)}${esc([year(game), partsSummary(game), sizeLabel(game)].filter(Boolean).join(' · '))}</div>
    </div>`;
  }

  /**
   * Clic : [onClick] (par défaut la fiche du jeu) ; bouton ⓘ ou clic droit : fiche du jeu
   * (jouer / télécharger depuis la fiche ou la bannière).
   */
  function bindCards(root, games, onDetails, onClick = onDetails) {
    const byId = new Map(games.map((g) => [g.id, g]));
    for (const el of $$('[data-card]', root)) {
      const game = byId.get(Number(el.dataset.card));
      el.onclick = (e) => (e.target.closest('[data-info]') ? onDetails(game) : onClick(game, el));
      el.oncontextmenu = (e) => {
        e.preventDefault();
        onDetails(game);
      };
    }
  }

  /**
   * Système de l'accueil ou de l'écran Systèmes affiché dans la bannière (survol, focus à la manette) :
   * constructeur, nombre de jeux et nom ; fond au dégradé de sa couleur, sans image ; sa carte est encadrée.
   */
  function selectHomeSystem(systemId) {
    const system = systemById(systemId);
    const hero = $('#hero');
    if (!system || !hero) return;
    S.homeSystemId = systemId;
    for (const el of $$('.game-card[data-card]', $('#main'))) el.classList.remove('selected');
    for (const el of $$('.system-card[data-system]', $('#main'))) el.classList.toggle('selected', el.dataset.system === systemId);
    for (const el of $$('#backdrop, #backdropBg')) el.innerHTML = '';
    homeGradient(system.color);
    hero.innerHTML = `<div class="home-hero">
      <div class="kicker"><span class="sys">${esc(makerLabel(makerOf(system)))}</span><span>${esc(t('app.games', { n: system.gameCount }))}</span></div>
      <h2>${esc(system.name)}</h2>
    </div>`;
  }

  /** Clé d'une carte de jeu : sa rangée (rang dans l'écran) et son jeu. */
  function cardKey(el) {
    const row = el.closest('.row');
    return `${row ? $$('.row', $('#main')).indexOf(row) : -1}:${el.dataset.card}`;
  }

  /**
   * Carte déjà sélectionnée (même jeu, même rangée, aucun système survolé à l'accueil) : pas de nouvelle
   * sélection. Retour d'un système vers le jeu sélectionné avant : le jeu reprend la bannière.
   */
  const isSelectedCard = (game, el) => !(rootScreen() && S.homeSystemId) &&S.focusedGameId === game.id && (!el || S.focusedCardKey === cardKey(el));

  /**
   * Encadre une seule carte du jeu [gameId] : celle choisie (rangée retenue), sinon la première ; les
   * rangées sont indépendantes, le même jeu dans une autre rangée n'est pas encadré.
   */
  function markSelectedCard(gameId) {
    const cards = $$('.game-card[data-card]', $('#main'));
    const same = cards.filter((el) => Number(el.dataset.card) === gameId);
    const chosen = (S.focusedCardKey && same.find((el) => cardKey(el) === S.focusedCardKey)) || same[0];
    for (const el of cards) el.classList.toggle('selected', el === chosen);
  }

  /** Jeu du carrousel affiché dans la bannière ; sa carte [el] (sinon la première du jeu) est encadrée. */
  function selectGame(game, el = null) {
    if (S.homeSystemId && rootScreen()) {
      S.homeSystemId = null;
      homeGradient(null);
      for (const card of $$('.system-card.selected', $('#main'))) card.classList.remove('selected');
    }
    S.focusedGameId = game.id;
    S.focusedCardKey = el ? cardKey(el) : null;
    renderHero();
  }

  // ---------------------------------------------------------------------------
  // Jeux d'un système
  // ---------------------------------------------------------------------------

  function openSystem(systemId) {
    if (S.games.systemId !== systemId) {
      S.games = { systemId, list: [], downloaded: new Set(), resumable: new Set(), offline: false, loading: true, error: null, query: '' };
      S.focusedGameId = null;
      S.focusedCardKey = null;
    }
    go({ name: 'games', systemId });
    loadGames();
  }

  /** Empreinte d'une liste de jeux affichée (jeux, fiches, téléchargés, parties à reprendre, jeu à plusieurs, hors ligne). */
  const gamesSig = () => `${S.games.offline}|${S.games.downloaded.size}|${S.games.resumable.size}|${JSON.stringify(S.netplayAllowed[S.games.systemId] ?? null)}|${S.games.list.map((g) => `${g.id}.${g.updatedAt || ''}`).join(',')}`;

  async function loadGames() {
    const systemId = S.games.systemId;
    S.games.loading = true;
    // Liste gardée sur le PC affichée tout de suite (grandes bibliothèques), puis celle du serveur.
    let shownSig = null;
    if (!S.games.list.length) {
      const cached = await call(rc.api.cachedGames, systemId).catch(() => null);
      if (cached?.data?.length && S.games.systemId === systemId && !S.games.list.length) {
        const ids = await call(rc.library.downloaded, S.systems, cached.data).catch(() => []);
        Object.assign(S.games, { list: cached.data, offline: false, downloaded: new Set(ids) });
        await refreshResumable();
        if (S.route.name === 'games' && S.route.systemId === systemId) {
          renderGames();
          shownSig = gamesSig();
        }
      }
    }
    try {
      const r = await call(rc.api.games, systemId);
      const ids = await call(rc.library.downloaded, S.systems, r.data);
      Object.assign(S.games, { list: r.data, offline: r.offline, downloaded: new Set(ids), error: null });
      await refreshResumable();
      await refreshNetplaySystem(systemById(systemId), true);
    } catch (err) {
      S.games.error = err.message;
    }
    S.games.loading = false;
    if (S.route.name !== 'games' || S.route.systemId !== systemId) return;
    // Liste du serveur identique à celle déjà affichée : rien à redessiner.
    if (shownSig && !S.games.error && gamesSig() === shownSig) return;
    // Barre du haut aussi : bouton « Filtres » et nombre de jeux dépendent de la liste chargée.
    const typing = document.activeElement?.id === 'gameSearch';
    renderGames();
    if (typing) $('#gameSearch')?.focus();
  }

  /** Jeux téléchargés du système affiché avec une partie sauvegardée (moteur intégré) : « Reprendre ». */
  async function refreshResumable() {
    const system = systemById(S.games.systemId);
    const games = S.games.list.filter((g) => S.games.downloaded.has(g.id));
    S.games.resumable = new Set(system && games.length ? await call(rc.launcher.resumableIds, system, games).catch(() => []) : []);
  }

  async function refreshDownloaded() {
    if (S.games.list.length) {
      S.games.downloaded = new Set(await call(rc.library.downloaded, S.systems, S.games.list));
      await refreshResumable();
    }
    if (S.search.results.length) S.search.downloaded = new Set(await call(rc.library.downloaded, S.systems, S.search.results));
    loadLocalGames();
  }

  function visibleGames() {
    const q = S.games.query.trim().toLowerCase();
    return S.games.list.filter((g) => {
      if (!fitsLobby(g)) return false; // lobby : jeux à assez de joueurs pour ses membres
      if (q && !g.title.toLowerCase().includes(q) && !g.fileName.toLowerCase().includes(q)) return false;
      // Nombre de joueurs choisi (solo, 2 et +, 4 et +, coopératif).
      if (S.games.players && !window.RomCloudCriteria.matches(g, { players: S.games.players })) return false;
      if (S.games.offline) return S.games.downloaded.has(g.id); // hors ligne : jeux du PC seulement
      return true;
    });
  }

  /** Rangées façon Netflix (même règle que l'application Android). */
  function carouselRows(games, downloaded) {
    const rows = [];
    const dl = games.filter((g) => downloaded.has(g.id));
    if (dl.length) rows.push({ title: t('row.downloaded'), games: dl });
    if (games.length > 20 && games.some((g) => g.addedAt)) {
      rows.push({ title: t('row.recent'), games: [...games].sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || '')).slice(0, 20) });
    }
    const other = t('row.other');
    const byGenre = new Map();
    for (const g of games) {
      const key = mainGenre(g) || other;
      byGenre.set(key, [...(byGenre.get(key) || []), g]);
    }
    [...byGenre.entries()]
      .sort((a, b) => (a[0] === other) - (b[0] === other) || b[1].length - a[1].length)
      .forEach(([genre, list]) => rows.push({ title: byGenre.size === 1 && genre === other ? t('row.all') : genre, games: list }));
    return rows;
  }

  /** Jeux de la bannière, téléchargés et à reprendre : accueil (tous systèmes) ou système affiché. */
  function heroContext() {
    if (searchMode()) return { games: searchGames(), downloaded: S.search.downloaded, resumable: S.homeResumable };
    if (S.route.name === 'home') return { games: homeGames(), downloaded: localIds(), resumable: S.homeResumable };
    return { games: visibleGames(), downloaded: S.games.downloaded, resumable: S.games.resumable };
  }

  function featured(games, downloaded = heroContext().downloaded) {
    const by = (list) => list.sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || ''))[0];
    return games.find((g) => g.id === S.focusedGameId)
      || by(games.filter((g) => (g.hasBackground || g.hasScreenshot) && downloaded.has(g.id)))
      || by(games.filter((g) => g.hasBackground || g.hasScreenshot))
      || by(games.filter((g) => g.hasBoxart))
      || games[0];
  }

  // ---------------------------------------------------------------------------
  // Recherche avancée (genre, décennie, joueurs, région, note, éditeur)
  // ---------------------------------------------------------------------------

  const PLAYER_FILTERS = ['solo', 'multi', 'four', 'coop'];

  /** Bouton du filtre par nombre de joueurs (barre du haut d'un système). */
  function playersFilterBtn() {
    const v = S.games.players;
    return `<button class="btn ghost players-filter${v ? ' on' : ''}" id="playersFilterBtn" title="${esc(t('criteria.players'))}">${icon('group', 18)}<span>${esc(v ? t(`criteria.players.${v}`) : t('filter.allPlayers'))}</span></button>`;
  }

  function openPlayersFilter() {
    const options = [{ value: '', label: t('filter.allPlayers'), current: !S.games.players }]
      .concat(PLAYER_FILTERS.map((v) => ({ value: v, label: t(`criteria.players.${v}`), current: S.games.players === v })));
    choiceModal(t('criteria.players'), options, (v) => {
      S.games.players = v;
      renderGames();
      $('#playersFilterBtn')?.focus();
    });
  }

  function renderGames() {
    const system = systemById(S.route.systemId);
    setTopbar({
      title: system?.name || '',
      subtitle: t('games.subtitle', { n: S.games.list.length, d: S.games.downloaded.size }),
      center: `<div class="games-toolbar">
        <input type="search" class="search-box${S.games.query ? '' : ' hidden'}" id="gameSearch" placeholder="${esc(t('games.search'))}" value="${esc(S.games.query)}" style="width:240px">
      </div>`,
      right: `${playersFilterBtn()}${multiplayerBtn()}<button class="icon-btn" id="setupBtn" title="${esc(t('setup.button'))}">${icon('pad')}</button>
        <button class="icon-btn" id="refreshBtn" title="${esc(t('app.refresh'))}">${icon('refresh')}</button>${settingsBtn()}`,
    });
    // Recherche dans le système : champ caché, affiché par la loupe ; vide, il se cache en le quittant
    // (Échap, B à la manette, clic ailleurs).
    const gameSearch = $('#gameSearch');
    gameSearch.oninput = (e) => {
      S.games.query = e.target.value;
      renderGamesBody();
    };
    gameSearch.onkeydown = (e) => {
      if (e.key !== 'Escape' || gameSearch.value) return;
      e.stopPropagation();
      gameSearch.blur();
    };
    closeEmptySearchOnLeave(gameSearch, () => gameSearch.classList.add('hidden'));
    $('#refreshBtn').onclick = loadGames;
    $('#setupBtn').onclick = () => openSystemSetup(S.route.systemId);
    $('#netplayBtn')?.addEventListener('click', showMultiplayer);
    $('#playersFilterBtn').onclick = openPlayersFilter;
    renderGamesBody();
  }

  function renderGamesBody() {
    const main = $('#main');
    $('#banners').innerHTML = '';
    if (S.games.offline) banner(t('app.offline'));
    $('#subtitle').textContent = t('games.subtitle', { n: S.games.list.length, d: S.games.downloaded.size });
    const games = visibleGames();
    // Carrousel : comme l'accueil (image du jeu en fondu vers le dégradé de la couleur du système,
    // barre du haut transparente), aussi pendant le chargement ou sans jeu (pas de fond uni).
    document.body.classList.toggle('immersive', !S.games.offline);
    document.body.classList.add('home-screen', 'systems-screen');
    homeGradient(systemById(S.route.systemId)?.color);
    if (!games.length) {
      const text = S.games.loading ? t('app.loading') : S.games.error || t(S.games.players && S.games.list.length ? 'filter.none' : 'games.none');
      main.innerHTML = `<div class="centered"><p>${esc(text)}</p></div>`;
      return;
    }
    const rows = S.games.query.trim() ? [{ title: S.games.query, games }] : carouselRows(games, S.games.downloaded);
    const card = (g) => cardHtml(g, S.games.downloaded);
    const keep = [S.focusedGameId, pendingCardId()];
    // Bannière fixe en haut (image du jeu, système, titre) : les rangées défilent dessous.
    main.innerHTML = `<div class="carousel home">
      <div class="backdrop" id="backdropBg"></div>
      <div class="carousel-head"><div class="backdrop" id="backdrop"></div><div class="hero" id="hero"></div></div>
      ${rows.map((r) => `<section class="row"><h3>${esc(r.title)} <span class="count">· ${r.games.length}</span></h3>
        <div class="row-track">${r.games.slice(0, chunkCount(r.games, keep)).map(card).join('')}</div></section>`).join('')}
    </div>`;
    bindCarouselMouse(main);
    renderHero();
    // Comme l'accueil (B garde le retour).
    bindHeroCards(main, games, { escDetails: false });
    bindRowChunks(main, rows, card, (box) => bindHeroCards(box, games, { escDetails: false }));
    focusShownCard();
  }

  /**
   * Grandes bibliothèques : une rangée n'affiche d'abord que ses [ROW_CHUNK] premières cartes (plus
   * celles à resélectionner, [keep]) ; la suite arrive quand on approche de la fin de la rangée.
   */
  const ROW_CHUNK = 30;
  function chunkCount(list, keep = []) {
    if (list.length <= ROW_CHUNK * 2) return list.length;
    let n = ROW_CHUNK;
    for (const id of keep) {
      const i = id == null ? -1 : list.findIndex((g) => g.id === id);
      if (i >= 0) n = Math.max(n, i + 12);
    }
    return Math.min(list.length, n);
  }

  /** Jeu que restoreFocus doit resélectionner (retour sur l'écran), s'il y en a un. */
  function pendingCardId() {
    const m = /data-card="(\d+)"/.exec(pendingFocus?.selector || '');
    return m ? Number(m[1]) : null;
  }

  /** Cartes suivantes de chaque rangée ajoutées au défilement ou au focus près de la fin ; [bind] les relie. */
  function bindRowChunks(main, rows, cardFn, bind) {
    $$('.row-track', main).forEach((track, i) => {
      const list = rows[i]?.games;
      if (!list || track.children.length >= list.length) return;
      let shown = track.children.length;
      const more = () => {
        if (shown >= list.length || !track.isConnected) return;
        const box = document.createElement('div');
        box.innerHTML = list.slice(shown, shown + ROW_CHUNK).map(cardFn).join('');
        shown = Math.min(list.length, shown + ROW_CHUNK);
        bind(box);
        track.append(...box.children);
      };
      track.addEventListener('scroll', () => {
        if (track.scrollLeft + track.clientWidth * 2 >= track.scrollWidth) more();
      }, { passive: true });
      track.addEventListener('focusin', (e) => {
        const c = e.target.closest('[data-card]');
        if (c && [...track.children].indexOf(c) >= shown - 8) more();
      });
      // Manette, passage d'une rangée à l'autre à la même position (gamepad.js) : cartes jusqu'à elle.
      track.addEventListener('rowneed', (e) => {
        while (shown <= e.detail && shown < list.length) more();
      });
    });
  }

  /**
   * Souris dans le carrousel : chaque cran de molette passe à la rangée suivante ou précédente
   * (alignée sous la bannière fixe) ; un clic maintenu fait glisser une rangée de côté, avec un
   * peu d'élan au lâcher. Un glisser n'ouvre pas le jeu sous le pointeur.
   */
  function bindCarouselMouse(main) {
    const carousel = $('.carousel', main);
    const head = $('.carousel-head', main);
    const rows = $$('.row', main);
    if (!carousel || !rows.length) return;

    let wheelLock = 0;
    carousel.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) < Math.abs(e.deltaX) || e.ctrlKey) return;
      e.preventDefault();
      // Un cran par geste : les pavés tactiles envoient une rafale d'évènements.
      const now = Date.now();
      if (now < wheelLock) return;
      wheelLock = now + 280;
      const top = head ? head.offsetHeight : 0;
      // Rangée en haut de la zone visible (sous la bannière), puis la voisine.
      const offset = (row) => row.offsetTop - top;
      const current = rows.findIndex((row) => offset(row) >= main.scrollTop - 4);
      const index = current === -1 ? rows.length - 1 : current;
      const atRow = Math.abs(offset(rows[index]) - main.scrollTop) <= 4;
      const target = e.deltaY > 0 ? (atRow ? index + 1 : index) : index - 1;
      const next = Math.max(0, Math.min(rows.length - 1, target));
      main.scrollTo({ top: next === 0 && e.deltaY < 0 ? 0 : offset(rows[next]), behavior: 'smooth' });
    }, { passive: false });

    for (const track of $$('.row-track', main)) bindTrackDrag(track);

    // Place sous la dernière rangée pour qu'elle aussi puisse monter juste sous la bannière (cran de la
    // molette) ; recalculée quand la fenêtre, la bannière (titre plus long) ou les rangées changent de taille.
    const last = rows[rows.length - 1];
    const fit = () => {
      if (!carousel.isConnected) return observer.disconnect();
      const below = parseFloat(getComputedStyle(carousel).paddingBottom) || 0;
      const content = carousel.offsetHeight - below;
      const needed = main.clientHeight - (head ? head.offsetHeight : 0) - (content - last.offsetTop);
      carousel.style.paddingBottom = `${Math.max(0, Math.ceil(needed))}px`;
    };
    const observer = new ResizeObserver(fit);
    for (const el of [main, head, last].filter(Boolean)) observer.observe(el);
    fit();
  }

  /** Clic maintenu dans une rangée : glissée de côté, avec un peu d'élan au lâcher. */
  function bindTrackDrag(track) {
    let drag = null; // { x, left, moved, samples }
    let glide = 0;
    track.addEventListener('dragstart', (e) => e.preventDefault()); // pas de fantôme des jaquettes
    track.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.pointerType !== 'mouse') return;
      cancelAnimationFrame(glide);
      track.classList.remove('gliding');
      drag = { x: e.clientX, left: track.scrollLeft, moved: false, samples: [[e.timeStamp, e.clientX]] };
    });
    track.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      if (!drag.moved && Math.abs(dx) < 6) return;
      if (!drag.moved) {
        drag.moved = true;
        track.setPointerCapture(e.pointerId);
        track.classList.add('dragging'); // défilement immédiat (pas d'animation) et curseur
      }
      track.scrollLeft = drag.left - dx;
      drag.samples = [...drag.samples, [e.timeStamp, e.clientX]].slice(-5);
    });
    const end = (e) => {
      if (!drag) return;
      const { moved, samples } = drag;
      drag = null;
      if (!moved) return;
      track.releasePointerCapture?.(e.pointerId);
      // Le clic qui suit le relâchement ne doit pas sélectionner la carte sous le pointeur.
      track.addEventListener('click', (c) => { c.stopPropagation(); c.preventDefault(); }, { capture: true, once: true });
      track.classList.remove('dragging');
      track.classList.add('gliding'); // défilement direct pendant l'élan
      // Élan : vitesse des derniers déplacements, amortie.
      const [t0, x0] = samples[0];
      const [t1, x1] = samples[samples.length - 1];
      let speed = t1 > t0 ? (x1 - x0) / (t1 - t0) : 0; // px/ms
      let last = performance.now();
      const step = (now) => {
        const dt = now - last;
        last = now;
        track.scrollLeft -= speed * dt;
        speed *= Math.pow(0.95, dt / 16);
        if (Math.abs(speed) > 0.02) glide = requestAnimationFrame(step);
        else track.classList.remove('gliding');
      };
      if (Math.abs(speed) > 0.1) glide = requestAnimationFrame(step);
      else track.classList.remove('gliding');
    };
    track.addEventListener('pointerup', end);
    track.addEventListener('pointercancel', end);
  }

  /** Partie sauvegardée dans le moteur intégré pour ce jeu téléchargé. */
  const canResume = (game, ctx = heroContext()) => ctx.resumable.has(game.id) && statusOf(game, ctx.downloaded).kind === 'downloaded';

  function renderHero() {
    const hero = $('#hero');
    if (!hero) return;
    // Accueil, système survolé : il reste dans la bannière.
    if (rootScreen() && S.homeSystemId && !searchMode()) return selectHomeSystem(S.homeSystemId);
    const ctx = heroContext();
    const game = featured(ctx.games, ctx.downloaded);
    if (!game) return;
    markSelectedCard(game.id);
    // Accueil et recherche : dégradé du fond à la couleur du système du jeu mis en avant.
    if (rootScreen()) homeGradient(systemById(game.systemId)?.color || null);
    $('#backdrop').innerHTML = backdropImg(game);
    if ($('#backdropBg')) $('#backdropBg').innerHTML = $('#backdrop').innerHTML;
    renderHomeHero(hero, game, statusOf(game, ctx.downloaded));
  }

  /** Libellé d'un émulateur proposé pour un système (moteur intégré, émulateur externe…). */
  function emuOptionLabel(o) {
    if (o.kind === 'builtin' && o.name) return t(o.installed ? 'emu.builtinApp' : 'emu.builtinAppPending', { name: o.name });
    if (o.kind === 'builtin') return t(o.installed ? 'emu.builtin' : 'emu.builtinPending', { core: o.core });
    if (o.kind === 'emulator') return o.installed ? o.name : t('emu.notInstalled', { name: o.name });
    return t(`emu.${o.kind}`);
  }

  /**
   * Bannière de l'accueil, de la recherche et d'un système, sur l'image du jeu en dégradé : système,
   * temps de jeu et titre (le jeu se lance et sa fiche s'ouvre depuis sa carte).
   */
  function renderHomeHero(hero, game, st) {
    const system = systemById(game.systemId);
    const seconds = S.account.signedIn ? S.playtime[game.id] : 0;
    const kicker = seconds ? t('home.playtime', { time: formatDuration(seconds) }) : st.kind === 'downloaded' ? t('home.installed') : '';
    hero.innerHTML = `<div class="home-hero">
      <div class="kicker">${system ? `<span class="sys">${esc(system.shortname.toUpperCase())}</span>` : ''}${kicker ? `<span>${esc(kicker)}</span>` : ''}</div>
      <h2>${esc(game.title)}</h2>
    </div>`;
  }

  // ---------------------------------------------------------------------------
  // Clic sur un jeu : jouer, ou proposer le téléchargement
  // ---------------------------------------------------------------------------

  async function onGameClick(system, game) {
    if (isLobbyHost()) return openGameDetail(game.systemId, game.id);
    const st = statusOf(game, shownDownloaded());
    if (st.kind === 'downloaded') {
      // Émulateur externe à configurer : la fiche du jeu explique quoi corriger.
      if ((await gameIssues(system, game)).length) return openGameDetail(system.id, game.id);
      return playChecked(system, game);
    }
    // Mis en pause : la fiche du jeu (« Reprendre » ou « Abandonner »).
    if (st.kind === 'running') return st.d.paused ? openGameDetail(system.id, game.id) : askCancel(game);
    if (st.kind === 'finishing') return toast(t('download.finishing'));
    return askDownload(system, game, st.kind === 'failed' ? st.error : null);
  }

  const biosSize = (list) => formatSize(list.reduce((n, b) => n + b.size, 0));

  /** Problèmes qui empêchent de jouer avec l'émulateur externe choisi ([] : prêt, ou moteur intégré). */
  const gameIssues = (system, game) => (system && rc.launcher.issues ? call(rc.launcher.issues, system, game).catch(() => []) : Promise.resolve([]));
  const issueText = (issue) => t(issue.key, issue.vars || {});

  /** Encadré des problèmes en tête de la section de l'émulateur, dans la fiche du jeu. */
  function issuesHtml(issues) {
    if (!issues.length) return '';
    return `<div class="emu-issues"><strong>${icon('info', 18)} ${esc(t('issues.title'))}</strong>
      <ul>${issues.map((i) => `<li>${esc(issueText(i))}</li>`).join('')}</ul></div>`;
  }

  /** Joue, en proposant d'abord de télécharger les BIOS du système absents du PC. */
  /** Même cœur, aux variantes près (« mupen64plus_next » / « mupen64plus_next_gles3 »). */
  const sameCore = (a, b) => Boolean(a && b) && (a === b || a.startsWith(`${b}_`) || b.startsWith(`${a}_`));

  /**
   * Reprise ou état de l'historique faits avec un autre cœur que l'émulateur choisi pour le système :
   * l'émulateur du système devient ce cœur (les états ne passent pas d'un cœur à l'autre), après
   * confirmation. Renvoie faux si l'utilisateur annule.
   */
  async function confirmCoreSwitch(system, game, options) {
    const target = options.stateCore || options.resumeCore
      || (options.resume ? await call(rc.launcher.resumeCore, system, game).catch(() => null) : null);
    if (!target) return true;
    const opts = await call(rc.launcher.options, system).catch(() => null);
    const current = opts?.options?.find((o) => o.id === opts.selected);
    if (!opts || (current?.kind === 'builtin' && sameCore(current.core, target))) return true;
    const next = opts.options.find((o) => o.kind === 'builtin' && sameCore(o.core, target));
    if (!next) return true;
    const label = (o) => (!o ? '?' : o.kind === 'builtin' ? (o.name ? t('emu.builtinApp', { name: o.name }) : t('emu.builtin', { core: o.core }))
      : o.name || t(`emu.${o.kind}`));
    return new Promise((resolve) => {
      let confirmed = false;
      modal({
        title: t('coreSwitch.title'),
        body: `<p>${esc(t('coreSwitch.text', { core: next.core, from: label(current), to: label(next) }))}</p>`,
        buttons: [
          { label: t('app.cancel'), kind: 'ghost', left: true },
          {
            label: t('coreSwitch.confirm'),
            kind: 'primary',
            onClick: () => {
              confirmed = true;
              call(rc.launcher.choose, system.id, next.id).catch(() => {}).then(() => resolve(true));
            },
          },
        ],
      });
      // Fermeture sans confirmation (Annuler, clic à côté, Échap) : annulé.
      const root = $('#modalRoot');
      const watch = new MutationObserver(() => {
        if (root.innerHTML) return;
        watch.disconnect();
        if (!confirmed) resolve(false);
      });
      watch.observe(root, { childList: true });
    });
  }

  async function playChecked(system, game, options = {}) {
    if ((options.resume || options.state) && !(await confirmCoreSwitch(system, game, options))) return;
    const missing = await call(rc.bios.missing, system).catch(() => []);
    if (!missing.length) return play(system, game, options);
    modal({
      title: t('bios.beforePlayTitle'),
      body: `<p>${esc(t('bios.beforePlayText', { n: missing.length, size: biosSize(missing) }))}</p>`,
      buttons: [
        { label: t('app.cancel'), kind: 'ghost', left: true },
        { label: t('bios.playAnyway'), onClick: () => play(system, game, options) },
        {
          label: t('bios.downloadAndPlay'),
          kind: 'primary',
          onClick: async () => {
            S.autoLaunch.set(game.id, options);
            await call(rc.downloads.dismiss, game.id);
            await call(rc.downloads.start, system, game, { bios: missing, includeRom: false });
          },
        },
      ],
    });
  }

  // ---------------------------------------------------------------------------
  // Jeu à plusieurs en réseau local (appareils RomCloud du même réseau : PC, téléphones, TV)
  // ---------------------------------------------------------------------------

  /** Nombre de joueurs maximal d'après le champ « joueurs » du scraping (« 1-2 », « 4 »…), 0 si inconnu. */
  const maxPlayers = (players) => Math.max(0, ...String(players || '').split(/\D+/).filter(Boolean).map(Number));

  /**
   * Façon de jouer à plusieurs avec ce jeu : 'netplay' (système et émulateur compatibles) ou 'link'
   * (consoles reliées : câble, ad hoc), jeu à plusieurs joueurs ; null sinon.
   */
  const playKind = (game) => {
    const kind = S.netplayAllowed[game.systemId];
    if (kind !== 'netplay' && kind !== 'link') return null;
    // GBA : seulement les jeux que gpSP sait relier, même annoncés à un joueur (échanges Pokémon).
    if (kind === 'link' && LINK_OF[String(game.systemId).toLowerCase()] === 'gba') return gbaLinkGame(game) ? kind : null;
    return maxPlayers(game.players) >= 2 ? kind : null;
  };

  /** Au moins un appareil libre sur le réseau (ni hôte d'une partie, ni en partie) : une partie peut être proposée. */
  const anyAvailable = () => S.peers.some((p) => !p.hosting && !p.busy);

  /** Appareils qui proposent ce jeu (même jeu du serveur, ou même fichier). */
  const hostsOf = (game) => S.peers.filter((p) => p.hosting && p.hosting.systemId === game.systemId
    && (p.hosting.gameId === game.id || (p.hosting.fileName === game.fileName && p.hosting.size === game.size)));

  /** Icône du jeu : partie à proposer, ou ce jeu proposé par un appareil (à rejoindre). */
  const together = (game) => ((anyAvailable() || hostsOf(game).length) ? playKind(game) : null);

  /**
   * Jeux GBA que gpSP sait relier (sa liste, gba_over.h ; même règle que LinkRules.kt) : câble de
   * Pokémon Rubis / Saphir et d'Advance Wars, adaptateur sans fil des autres. Ailleurs, le mode à
   * plusieurs du jeu attend une console qui ne répond jamais (écran noir).
   */
  const GBA_LINK_GAMES = new RegExp('pokemon.*(ruby|rubis|rubin|rubi|rubino|sapphire|saphir|zafiro|zaffiro|emerald|emeraude|smaragd|esmeralda|smeraldo|'
    + 'fire ?red|rouge feu|feuerrot|rojo fuego|rosso fuoco|leaf ?green|vert feuille|blattgrun|verde hoja|verde foglia)'
    + "|advance wars|mario golf|mario (power )?tennis|battle network [56]|rockman exe [56]|digimon racing|buu'?s fury"
    + '|narnia|shrek super slam|third age|tiers age|hamtaro|hamutaro|chailien');
  const plain = (text) => String(text || '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
  const gbaLinkGame = (game) => GBA_LINK_GAMES.test(plain(game.title)) || GBA_LINK_GAMES.test(plain(game.fileName));

  const multiBadge = (game) => {
    const kind = together(game);
    if (!kind) return '';
    const link = kind === 'link';
    return ` <span class="multi-badge${link ? ' link' : ''}" title="${esc(t(link ? 'link.badge' : 'netplay.badge'))}">${icon(link ? 'link' : 'group', 16)}</span>`;
  };

  /** Liaison de chaque console (même règle que netplay.rs). */
  const LINK_OF = { gb: 'gb', gbc: 'gb', gbcolor: 'gb', gba: 'gba', psp: 'psp' };

  /** Le système se joue-t-il à plusieurs (avec l'émulateur choisi) ou se relie-t-il ? (mémorisé ; [force] : relu). */
  async function refreshNetplaySystem(system, force = false) {
    if (!system || (!force && S.netplayAllowed[system.id] !== undefined)) return;
    S.netplayAllowed[system.id] = await call(rc.netplay.systemTogether, system).catch(() => null);
  }

  /** Nom affiché d'un appareil : précédé du profil par Internet (« alice · Pixel 8 »). */
  const peerName = (p) => (p.internet && p.user ? `${p.user} · ${p.name}` : p.name);

  const platformLabel = (p) => t(p === 'androidtv' ? 'netplay.platform.tv' : p === 'windows' ? 'netplay.platform.pc' : 'netplay.platform.phone');

  /**
   * Rejoint la partie proposée par [peer] : même jeu du serveur (même fichier), avec le cœur de
   * l'hôte ; jeu absent du PC : téléchargé d'abord, partie rejointe à la fin du téléchargement.
   */
  async function joinNetplay(peer) {
    const hosted = peer?.hosting;
    if (!hosted) return;
    const system = systemById(hosted.systemId);
    let game = null;
    if (system) {
      const r = await call(rc.api.games, system.id).catch(() => null);
      game = r?.data.find((g) => g.id === hosted.gameId && g.fileName === hosted.fileName)
        || r?.data.find((g) => g.fileName === hosted.fileName && g.size === hosted.size) || null;
    }
    if (!system || !game) {
      toast(t('netplay.unknownGame', { title: hosted.title }), { type: 'error' });
      return;
    }
    const downloaded = new Set(await call(rc.library.downloaded, [system], [game]));
    if (!downloaded.has(game.id)) {
      S.pendingJoin = { gameId: game.id, peer };
      const bios = system.biosCount ? await call(rc.bios.missing, system).catch(() => []) : [];
      await call(rc.downloads.start, system, game, { bios, includeRom: true });
      toast(t('netplay.downloading', { title: game.title }));
      return;
    }
    // Par Internet : relais du serveur ; aller-retour de l'hôte jusqu'au serveur (délai des touches).
    play(system, game, { netplay: { join: { address: peer.address, port: peer.port, peerName: peerName(peer), game: hosted, internet: !!peer.internet, rtt: peer.rtt || 0 } } });
  }

  /** État des appareils qui change les icônes et les boutons : appareils libres, parties proposées. */
  const peersSignature = () => `${anyAvailable()}|${S.peers.filter((p) => p.hosting).map((p) => `${p.id}:${p.hosting.gameId}:${p.hosting.fileName}`).sort().join(',')}`;

  rc.netplay.onPeers((peers) => {
    const before = peersSignature();
    S.peers = peers || [];
    // Icônes et boutons mis à jour quand un appareil se libère, propose une partie ou disparaît.
    if (rootScreen()) {
      // Bouton « Multijoueurs » : profil connecté (relu avec les lobbies).
    } else if (before !== peersSignature()) {
      if (S.route.name === 'games') renderGamesBody();
      if (S.route.name === 'game') renderGame();
    }
  });

  // ---------------------------------------------------------------------------
  // Multijoueurs : joueurs connectés à un profil (pastille présent / absent) et lobbies du serveur.
  // Un lobby a un hôte (qui choisit le jeu et le lance) et des invités (qui rejoignent sa partie) ;
  // la partie elle-même passe par le mécanisme habituel (réseau local ou relais du serveur).
  // ---------------------------------------------------------------------------

  /** Lobby dont ce PC est membre (null sinon). */
  const myLobby = () => S.lobbies.lobbies.find((l) => l.members.some((m) => m.id === S.lobbies.me)) || null;
  const isLobbyHost = (lobby = S.lobby) => Boolean(lobby) && lobby.host === S.lobbies.me;
  /** Invité d'un lobby : il reste sur la page du lobby tant qu'il ne l'a pas quitté. */
  const lobbyLocked = () => Boolean(S.lobby) && !isLobbyHost();
  /** Joueurs minimum des jeux affichés dans un lobby (2 au moins). */
  const lobbyPlayers = () => (S.lobby ? Math.max(2, S.lobby.members.length) : 0);
  /** Système jouable en réseau par tous les membres du lobby (émulateur intégré chez chacun). */
  const lobbySystem = (systemId) => !S.lobby?.systems || S.lobby.systems.includes(systemId);
  /** Jeu jouable par les membres du lobby (système, nombre de joueurs du jeu suffisant). */
  const fitsLobby = (game) => !S.lobby || (lobbySystem(game.systemId) && maxPlayers(game.players) >= lobbyPlayers());
  /** Systèmes que ce PC sait jouer en réseau avec un émulateur intégré (envoyés au lobby). */
  const capableSystems = () => call(rc.netplay.capabilities, S.systems).catch(() => null);
  /** Façons de jouer en réseau possibles pour ce jeu (netplay, liaison entre consoles). */
  const lobbyModes = (game) => [playKind(game)].filter(Boolean);
  const lobbyTitle = (lobby) => lobby.game?.title || t('lobby.new');
  // Avatar du profil devant le nom (lobbies, joueurs connectés).
  const memberName = (m) => `${m.avatar ? `${m.avatar} ` : ''}${m.user ? `${m.user} · ${m.name}` : m.name}`;

  /** Bouton « Multijoueurs » de l'écran principal (nombre de lobbies ouverts en pastille). */
  const multiplayerBtn = () => {
    if (!S.account.signedIn) return '';
    const n = S.lobbies.lobbies.length;
    return `<button class="icon-btn netplay-btn" id="netplayBtn" title="${esc(t('netplay.title'))}">${icon('group')}${n ? `<span class="pill">${n}</span>` : ''}</button>`;
  };

  /** Bouton de retour au lobby (hôte parti choisir un jeu), dans la barre du haut. */
  function lobbyTopbarButton() {
    $('#lobbyBackBtn')?.remove();
    if (!S.lobby || S.route.name === 'lobby') return;
    $('#topbarRight').insertAdjacentHTML('afterbegin', `<button class="btn primary small" id="lobbyBackBtn">${icon('group', 18)} ${esc(t('lobby.back'))}</button>`);
    $('#lobbyBackBtn').onclick = () => go({ name: 'lobby' });
  }

  /** Lobbies et joueurs relus sur le serveur ; lobby dissous ou quitté : retour à l'écran d'accueil. */
  async function refreshLobbies() {
    if (!S.account.signedIn) {
      S.lobbies = { players: [], lobbies: [], me: null };
      S.lobby = null;
      return;
    }
    const data = await call(rc.lobby.list).catch(() => null);
    if (!data) return;
    const before = S.lobby;
    S.lobbies = { players: data.players || [], lobbies: data.lobbies || [], me: data.me };
    S.lobby = myLobby();
    if (before && !S.lobby) {
      if (!S.lobbyLeaving) toast(t('lobby.dissolved'));
      S.lobbyLeaving = false;
      S.history = [];
      S.route = { name: 'home' };
      render();
      return;
    }
    await syncLobbyStatus();
    if (S.route.name === 'lobby') renderLobby();
    else if (rootScreen() || S.route.name === 'games') $('#netplayBtn')?.replaceWith(...htmlNodes(multiplayerBtn(), showMultiplayer));
    if (S.multiplayerOpen) renderMultiplayer();
    // Joueurs du lobby changés : systèmes et jeux affichés (nombre de joueurs, émulateurs) à revoir.
    const size = `${lobbyPlayers()}|${S.lobby?.systems?.join(',') ?? ''}`;
    if (size !== S.lobbySize) {
      S.lobbySize = size;
      if (S.route.name === 'games') renderGamesBody();
      if (rootScreen() && !S.search.query) renderRootBody();
    }
  }

  /** Éléments d'un fragment HTML, le premier relié à [onClick]. */
  function htmlNodes(html, onClick) {
    const box = document.createElement('div');
    box.innerHTML = html;
    if (box.firstElementChild && onClick) box.firstElementChild.addEventListener('click', onClick);
    return box.childNodes.length ? [...box.childNodes] : [document.createTextNode('')];
  }

  /**
   * « En jeu » tant qu'un jeu lancé par l'application est ouvert : de retour en attente à sa fermeture
   * (évènement « game:exited », et contrôle de secours à chaque relecture des lobbies).
   */
  async function syncLobbyStatus() {
    const self = S.lobby?.members.find((m) => m.id === S.lobbies.me);
    if (!self || self.status !== 'playing') return;
    // Jeu en cours de lancement (téléchargement du cœur, invité qui attend la fin d'un téléchargement).
    if (Date.now() - (S.lobbyPlayingSince || 0) < 20000) return;
    const running = await call(rc.launcher.running).catch(() => null);
    if (running === 0) {
      await call(rc.lobby.status, S.lobby.id, 'waiting').catch(() => {});
      self.status = 'waiting';
    }
  }

  rc.launcher.onExited?.(async ({ running }) => {
    const self = S.lobby?.members.find((m) => m.id === S.lobbies.me);
    if (!self || self.status !== 'playing' || running > 0) return;
    await call(rc.lobby.status, S.lobby.id, 'waiting').catch(() => {});
    await refreshLobbies();
  });

  // Lobbies et pastilles : relus toutes les 3 s (profil connecté).
  setInterval(() => {
    // Jeu en cours hors lobby : rien à relire, RomCloud se fait discret.
    if (!S.gameRunning || S.lobby) refreshLobbies();
  }, 3000);

  // Activité de l'utilisateur : joueur « présent » pour les autres (signalée au plus toutes les 30 s).
  let lastActivity = 0;
  const onActivity = () => {
    const now = Date.now();
    if (now - lastActivity < 30000) return;
    lastActivity = now;
    rc.presence?.activity().catch(() => {});
  };
  for (const type of ['keydown', 'mousedown', 'mousemove', 'wheel']) window.addEventListener(type, onActivity, { passive: true, capture: true });

  /** Fenêtre « Multijoueurs » : joueurs connectés à gauche, lobbies à droite. */
  function showMultiplayer() {
    if (!S.account.signedIn) {
      modal({ title: t('netplay.title'), body: `<p>${esc(t('lobby.signIn'))}</p>`, buttons: [{ label: t('app.close'), kind: 'primary' }] });
      return;
    }
    S.multiplayerOpen = true;
    const root = modal({ title: t('netplay.title'), body: '<div class="multiplayer" id="multiplayerBody"></div>', buttons: [{ label: t('app.close'), kind: 'ghost' }] });
    $('.modal', root).classList.add('wide');
    // « Créer un lobby » dans la barre du titre (masqué tant que ce PC est dans un lobby).
    const title = $('.modal h3', root);
    title.classList.add('with-action');
    title.insertAdjacentHTML('beforeend', `<button class="btn primary small" id="lobbyCreateBtn">${icon('group', 18)} ${esc(t('lobby.create'))}</button>`);
    $('#lobbyCreateBtn').onclick = () => createLobby();
    renderMultiplayer();
    const watch = new MutationObserver(() => {
      if (!root.innerHTML) {
        S.multiplayerOpen = false;
        watch.disconnect();
      }
    });
    watch.observe(root, { childList: true });
    refreshLobbies();
  }

  function renderMultiplayer() {
    const box = $('#multiplayerBody');
    if (!box) return;
    const players = [...S.lobbies.players].sort((a, b) => (b.id === S.lobbies.me) - (a.id === S.lobbies.me) || Number(b.active) - Number(a.active));
    box.innerHTML = `<section>
        <h4>${esc(t('lobby.players'))}</h4>
        ${players.length ? players.map((p) => `<div class="mp-row">
          <span class="dot ${p.active ? 'present' : 'away'}" title="${esc(t(p.active ? 'lobby.present' : 'lobby.away'))}"></span>
          <div class="grow"><strong>${esc(memberName(p))}</strong>${p.id === S.lobbies.me ? ` <span class="muted">${esc(t('lobby.you'))}</span>` : ''}
            <div class="muted small">${esc(platformLabel(p.platform))}${p.busy ? ` · ${esc(t('lobby.inGame'))}` : ''}</div></div>
        </div>`).join('') : `<p class="muted">${esc(t('netplay.nobody'))}</p>`}
      </section>
      <section>
        <h4>${esc(t('lobby.lobbies'))}</h4>
        ${S.lobbies.lobbies.length ? S.lobbies.lobbies.map((l) => `<button class="mp-lobby${l.members.some((m) => m.id === S.lobbies.me) ? ' mine' : ''}" data-lobby="${esc(l.id)}">
          <strong>${esc(lobbyTitle(l))}</strong>
          <span class="muted small">${esc(l.members.map(memberName).join(', '))}</span>
          <span class="tag">${l.members.length}</span>
        </button>`).join('') : `<p class="muted">${esc(t('lobby.none'))}</p>`}
      </section>`;
    $('#lobbyCreateBtn')?.classList.toggle('hidden', Boolean(S.lobby));
    for (const el of $$('[data-lobby]', box)) el.onclick = () => openLobby(el.dataset.lobby);
  }

  /** Nouveau lobby (vierge, ou avec ce jeu) : ce PC en est l'hôte. */
  async function createLobby(game = null) {
    if (game) await refreshNetplaySystem(systemById(game.systemId));
    const options = { ...(game ? { game: lobbyGameOf(game), modes: lobbyModes(game) } : {}), systems: await capableSystems() };
    try {
      S.lobby = await call(rc.lobby.create, options);
      await refreshLobbies();
      $('#modalRoot').innerHTML = '';
      go({ name: 'lobby' });
    } catch (err) {
      toast(err.message, { type: 'error' });
    }
  }

  /** Jeu tel que le lobby le garde (identifiant, fichier, nombre de joueurs). */
  const lobbyGameOf = (game) => ({ gameId: game.id, systemId: game.systemId, title: game.title, fileName: game.fileName, size: game.size, players: maxPlayers(game.players) });

  /** Ouvre un lobby : le rejoint d'abord si ce PC n'en est pas membre. */
  async function openLobby(id) {
    const lobby = S.lobbies.lobbies.find((l) => l.id === id);
    try {
      if (lobby && !lobby.members.some((m) => m.id === S.lobbies.me)) await call(rc.lobby.join, id, await capableSystems());
      await refreshLobbies();
      $('#modalRoot').innerHTML = '';
      if (S.lobby) go({ name: 'lobby' });
    } catch (err) {
      toast(err.message, { type: 'error' });
    }
  }

  /** Jeu du lobby (fiche du serveur), mémorisé ; null sans jeu ou hors de la bibliothèque. */
  async function lobbyGame(lobby) {
    const g = lobby?.game;
    if (!g) return null;
    if (S.lobbyGame && S.lobbyGame.id === g.gameId && S.lobbyGame.fileName === g.fileName) return S.lobbyGame;
    const system = systemById(g.systemId);
    const r = system ? await call(rc.api.games, system.id).catch(() => null) : null;
    S.lobbyGame = r?.data.find((x) => x.id === g.gameId) || r?.data.find((x) => x.fileName === g.fileName && x.size === g.size) || null;
    return S.lobbyGame;
  }

  /** Page du lobby : jeu, façon de jouer, membres (couronne de l'hôte, statut), boutons. */
  async function renderLobby() {
    const lobby = S.lobby;
    if (!lobby) return;
    const host = isLobbyHost(lobby);
    const hostMember = lobby.members.find((m) => m.host);
    applySystemColor(); // jeu du lobby changé : couleur de son système
    setTopbar({ title: lobbyTitle(lobby), subtitle: t('lobby.hostedBy', { name: hostMember ? memberName(hostMember) : '?' }) });
    $('#backBtn').classList.toggle('hidden', !host);
    const game = await lobbyGame(lobby);
    if (S.route.name !== 'lobby' || S.lobby !== lobby) return;
    const system = game && systemById(game.systemId);
    const cover = game && mediaUrl(game, 'boxart', 'thumb');
    const self = lobby.members.find((m) => m.id === S.lobbies.me);
    const canPlay = Boolean(lobby.game) && (host || lobby.started);
    const modeText = (m) => t(m === 'link' ? 'lobby.mode.link' : 'lobby.mode.netplay');
    const mode = lobby.modes.length > 1 && host
      ? `<label class="lobby-mode">${esc(t('lobby.modeLabel'))} <select id="lobbyMode">${lobby.modes.map((m) => `<option value="${m}"${m === lobby.mode ? ' selected' : ''}>${esc(modeText(m))}</option>`).join('')}</select></label>`
      : lobby.mode ? `<p class="muted">${esc(t('lobby.modeUsed', { mode: modeText(lobby.mode) }))}</p>` : '';
    $('#main').innerHTML = `<div class="page lobby">
      <div class="lobby-game">
        <div class="cover-lg">${cover ? `<img src="${esc(cover)}" alt="">` : icon('pad', 64)}</div>
        <div class="col">
          <h2>${esc(lobbyTitle(lobby))}</h2>
          ${system ? `<p class="muted">${starsHtml(game)}${esc(system.name)}${game.players ? ` · ${esc(t('detail.players', { v: game.players }))}` : ''}</p>` : ''}
          ${lobby.game ? mode : `<p class="muted">${esc(t(host ? 'lobby.chooseHint' : 'lobby.waitGame'))}</p>`}
          <div class="actions">
            ${self?.status === 'playing'
              ? `<button class="btn primary big" disabled>${icon('play')} ${esc(t('lobby.playing'))}</button>`
              : canPlay
                ? `<button class="btn primary big" id="lobbyPlayBtn">${icon('play')} ${esc(t('action.play'))}</button>`
                : host ? '' : `<button class="btn big" disabled>${esc(t(lobby.game ? 'lobby.waitHost' : 'lobby.waitGame'))}</button>`}
            ${host ? `<button class="btn big" id="lobbyChooseBtn">${icon('search', 18)} ${esc(t(lobby.game ? 'lobby.changeGame' : 'lobby.chooseGame'))}</button>` : ''}
            ${host
              ? `<button class="btn danger" id="lobbyDissolveBtn">${icon('close', 18)} ${esc(t('lobby.dissolve'))}</button>`
              : `<button class="btn" id="lobbyLeaveBtn">${icon('back', 18)} ${esc(t('lobby.leave'))}</button>`}
          </div>
          ${game ? `<div class="lobby-download hidden" data-lobby-download="${game.id}"><div class="progress update-progress"><div></div></div><p class="muted"></p></div>` : ''}
        </div>
      </div>
      <h3>${esc(t('lobby.members', { n: lobby.members.length }))}</h3>
      <div class="lobby-members">${lobby.members.map((m) => `<div class="mp-row">
        <span class="crown">${m.host ? icon('crown', 18) : ''}</span>
        <div class="grow"><strong>${esc(memberName(m))}</strong>${m.id === S.lobbies.me ? ` <span class="muted">${esc(t('lobby.you'))}</span>` : ''}</div>
        <span class="tag${m.status === 'playing' ? ' playing' : ''}">${esc(t(m.status === 'playing' ? 'lobby.statusPlaying' : 'lobby.statusWaiting'))}</span>
      </div>`).join('')}</div>
    </div>`;
    if (game) patchLobbyDownload(game.id);
    $('#lobbyMode')?.addEventListener('change', (e) => call(rc.lobby.update, lobby.id, { mode: e.target.value }).then(refreshLobbies).catch((err) => toast(err.message, { type: 'error' })));
    $('#lobbyChooseBtn')?.addEventListener('click', () => go({ name: 'systems' }));
    $('#lobbyPlayBtn')?.addEventListener('click', () => playLobby(lobby, system, game));
    $('#lobbyLeaveBtn')?.addEventListener('click', async () => {
      S.lobbyLeaving = true;
      await call(rc.lobby.leave, lobby.id).catch(() => {});
      await refreshLobbies();
    });
    $('#lobbyDissolveBtn')?.addEventListener('click', () => modal({
      title: t('lobby.dissolve'),
      body: `<p>${esc(t('lobby.dissolveText'))}</p>`,
      buttons: [
        { label: t('app.cancel'), kind: 'ghost', left: true },
        {
          label: t('lobby.dissolve'),
          kind: 'danger',
          onClick: async () => {
            S.lobbyLeaving = true;
            await call(rc.lobby.dissolve, lobby.id).catch(() => {});
            await refreshLobbies();
          },
        },
      ],
    }));
  }

  /** Page du lobby : progression du téléchargement de son jeu (absent de l'appareil). */
  function patchLobbyDownload(gameId) {
    const el = $(`[data-lobby-download="${gameId}"]`);
    if (!el) return;
    const d = S.downloads[gameId];
    const running = d?.status === 'running';
    el.classList.toggle('hidden', !running);
    if (!running) return;
    const pct = Math.round((d.total ? d.bytes / d.total : 0) * 100);
    $('.progress > div', el).style.width = `${pct}%`;
    $('p', el).textContent = t('lobby.downloadProgress', { pct });
  }

  /**
   * « Jouer » dans le lobby : l'hôte lance la partie (le moteur la propose), les invités la
   * rejoignent ; chacun passe « en jeu » pour les autres.
   */
  async function playLobby(lobby, system, game) {
    if (!system || !game) {
      toast(t('netplay.unknownGame', { title: lobbyTitle(lobby) }), { type: 'error' });
      return;
    }
    if (isLobbyHost(lobby)) {
      const downloaded = new Set(await call(rc.library.downloaded, [system], [game]));
      if (!downloaded.has(game.id)) {
        const bios = system.biosCount ? await call(rc.bios.missing, system).catch(() => []) : [];
        await call(rc.downloads.start, system, game, { bios, includeRom: true });
        toast(t('lobby.downloading', { title: game.title }));
        return;
      }
      await play(system, game, { netplay: { host: true } });
    } else {
      // Partie de l'hôte (son appareil annonce le jeu proposé) : rejointe, jeu téléchargé d'abord s'il manque.
      // Moteur de l'hôte qui s'ouvre encore : sa partie est attendue quelques secondes.
      const hostPeer = () => S.peers.find((p) => p.id === lobby.host && p.hosting);
      let peer = hostPeer();
      for (let i = 0; !peer && i < 20; i++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        peer = hostPeer();
      }
      if (!peer) {
        toast(t('lobby.hostNotReady'), { type: 'error' });
        return;
      }
      await joinNetplay(peer);
    }
    S.lobbyPlayingSince = Date.now();
    await call(rc.lobby.status, lobby.id, 'playing').catch((err) => toast(err.message, { type: 'error' }));
    await refreshLobbies();
  }

  /** Hôte : ce jeu devient celui du lobby, retour à la page du lobby. */
  async function setLobbyGame(game) {
    await refreshNetplaySystem(systemById(game.systemId));
    try {
      await call(rc.lobby.update, S.lobby.id, { game: lobbyGameOf(game), modes: lobbyModes(game) });
      S.lobbyGame = null;
      await refreshLobbies();
      S.history = [];
      go({ name: 'lobby' }, { replace: true });
    } catch (err) {
      toast(err.message, { type: 'error' });
    }
  }

  /** Lobbies ouverts pour ce jeu (même jeu du serveur, ou même fichier). */
  const lobbiesOf = (game) => S.lobbies.lobbies.filter((l) => l.game && l.game.systemId === game.systemId
    && (l.game.gameId === game.id || (l.game.fileName === game.fileName && l.game.size === game.size)));

  /** « Rejoindre un lobby » de la fiche du jeu : directement, ou choix entre les lobbies de ce jeu. */
  function joinLobbyOf(game) {
    const list = lobbiesOf(game);
    if (list.length === 1) return openLobby(list[0].id);
    const root = modal({
      title: t('lobby.joinTitle'),
      body: `<div class="multiplayer single">${list.map((l) => `<button class="mp-lobby" data-lobby="${esc(l.id)}">
        <strong>${esc(memberName(l.members.find((m) => m.host) || l.members[0]))}</strong>
        <span class="muted small">${esc(l.members.map(memberName).join(', '))}</span>
        <span class="tag">${l.members.length}</span></button>`).join('')}</div>`,
      buttons: [{ label: t('app.cancel'), kind: 'ghost' }],
    });
    for (const el of $$('[data-lobby]', root)) el.onclick = () => openLobby(el.dataset.lobby);
  }

  /** Lance le jeu ; `options.resume` : reprend la partie sauvegardée (moteur intégré). */
  /**
   * Écran de lancement (jaquette, titre, « Lancement… ») : retiré quand le jeu prend le premier plan,
   * en cas d'erreur, ou au bout de 15 s.
   */
  let launchTimer = 0;
  function showLaunch(game) {
    hideLaunch();
    const cover = mediaUrl(game, 'boxart', 'thumb');
    const el = document.createElement('div');
    el.id = 'launchOverlay';
    el.innerHTML = `<div class="launch-card">${cover ? `<img src="${esc(cover)}" alt="">` : ''}
      <h2>${esc(game.title)}</h2><p class="muted"><span class="rc-spin"></span>${esc(t('launch.starting'))}</p></div>`;
    document.body.append(el);
    launchTimer = setTimeout(hideLaunch, 15000);
  }
  function hideLaunch() {
    clearTimeout(launchTimer);
    $('#launchOverlay')?.remove();
  }
  window.addEventListener('blur', hideLaunch);

  async function play(system, game, options) {
    // Lancement plus long que d'habitude (cœur du moteur intégré à télécharger) : message d'attente.
    const waiting = setTimeout(() => toast(t('emu.preparing')), 700);
    showLaunch(game);
    try {
      const result = await call(rc.launcher.play, system, game, options);
      if (result?.manual) {
        hideLaunch();
        showManualLaunch(result);
      }
    } catch (err) {
      hideLaunch();
      const key = err.info?.key;
      rc.account.reportError({ context: `launch:${system.id}`, message: err.message, details: game.fileName });
      if (key === 'errors.emulatorMissing') {
        showEmulatorMissing(err.info.vars.id);
      } else {
        toast(err.message, { type: 'error' });
      }
    } finally {
      clearTimeout(waiting);
    }
  }

  /** Émulateur ouvert seul (pas de lancement direct possible) : indiquer le jeu à ouvrir. */
  function showManualLaunch({ emulator, file }) {
    modal({
      title: t('emulator.manualTitle', { name: emulator }),
      body: `<p>${esc(t('emulator.manualText', { name: emulator }))}</p><p class="mono">${esc(file)}</p>`,
      buttons: [
        { label: t('emulator.copyPath'), left: true, keepOpen: true, onClick: () => { navigator.clipboard.writeText(file); toast(t('emulator.copied')); } },
        { label: t('detail.showInFolder'), onClick: () => rc.shell.showItem(file) },
        { label: t('app.close'), kind: 'primary' },
      ],
    });
  }

  /** Émulateurs des jeux de la Switch 2 (launcher.rs). */
  const SWITCH2_EMULATORS = ['orchid', 'fritchii', 'lichii'];
  /** Aide de configuration de l'émulateur (« emulator.<id>Setup »), vide s'il n'en a pas. */
  const setupHelp = (id) => {
    const text = t(`emulator.${id}Setup`);
    return text === `emulator.${id}Setup` ? '' : text;
  };

  /** Émulateur du catalogue introuvable : le télécharger ou indiquer son emplacement. */
  async function showEmulatorMissing(id) {
    const emu = (await call(rc.emulators.list)).find((e) => e.id === id);
    if (!emu) return;
    modal({
      title: t('emulator.missingTitle', { name: emu.name }),
      body: `<p>${esc(t('emulator.missingText', { name: emu.name }))}</p>
        ${SWITCH2_EMULATORS.includes(emu.id) ? `<p class="muted small">${esc(t(`emulator.${emu.id}Setup`))}</p>` : ''}
        <p class="muted">${esc(t('emulator.defaultLocation', { path: emu.defaultLocation }))}</p>`,
      buttons: [
        { label: t('app.cancel'), kind: 'ghost', left: true },
        { label: t(emu.folder ? 'emulator.browseFolder' : 'emulator.browse'), onClick: () => locateEmulator(emu) },
        { label: t('emulator.download', { name: emu.name }), kind: 'primary', onClick: () => downloadEmulator(emu) },
      ],
    });
  }

  /**
   * « Télécharger » : émulateur installable par RomCloud (Eden) -> dernière version téléchargée et
   * décompressée dans le dossier choisi (proposé par défaut, créé s'il n'existe pas) ; sinon son site.
   */
  async function downloadEmulator(emu, button) {
    if (!emu.updatable) return rc.shell.openExternal(emu.url);
    const label = button?.innerHTML;
    if (button) {
      button.disabled = true;
      button.textContent = t('emulator.checking');
    }
    let u;
    try {
      u = await call(rc.emulators.checkUpdate, emu.id);
      u = await waitServerCopy(emu, u, (text) => {
        if (button) button.textContent = text;
      });
    } catch (err) {
      toast(err.message, { type: 'error' });
      return;
    } finally {
      if (button) {
        button.disabled = false;
        button.innerHTML = label;
      }
    }
    if (!u.asset) {
      toast(t('emulator.noBuild'), { type: 'error' });
      return rc.shell.openExternal(emu.url);
    }
    const root = modal({
      title: t('emulator.installTitle', { name: emu.name, version: u.latest }),
      body: `<p>${esc(t('emulator.installText', { file: u.asset }))}</p>
        <label>${esc(t('emulator.installDir'))}<span class="line"><input type="text" id="emuInstallDir" value="${esc(u.dir)}">
        <button class="btn" id="emuInstallBrowse">${esc(t('settings.browse'))}</button></span></label>
        <p class="muted small">${esc(t('emulator.installDirHint'))}</p>
        ${setupHelp(emu.id) ? `<p class="muted small">${esc(setupHelp(emu.id))}</p>` : ''}`,
      buttons: [
        { label: t('app.cancel'), kind: 'ghost', left: true },
        { label: t('emulator.website'), keepOpen: true, onClick: () => rc.shell.openExternal(emu.url) },
        {
          label: t('emulator.installVersion', { version: u.latest }),
          kind: 'primary',
          keepOpen: true,
          onClick: async (close) => {
            const dir = $('#emuInstallDir', root).value.trim();
            if (!dir) return;
            const buttons = $$('.foot .btn', root);
            const install = buttons.pop();
            for (const b of [...buttons, install, $('#emuInstallBrowse', root)]) b.disabled = true;
            install.textContent = t('emulator.installing');
            try {
              const done = await call(rc.emulators.update, emu.id, dir);
              close();
              toast(t('emulator.installed', { name: emu.name, version: done.installed || done.latest }));
              if (S.route.name === 'game') renderGame();
              else if (S.route.name === 'settings') renderSettings();
              refreshSetup();
            } catch (err) {
              toast(err.message, { type: 'error' });
              for (const b of [...buttons, install, $('#emuInstallBrowse', root)]) b.disabled = false;
              install.textContent = t('emulator.installVersion', { version: u.latest });
            }
          },
        },
      ],
    });
    $('#emuInstallBrowse', root).onclick = async () => {
      const dir = await pickPath({ folder: true });
      if (dir) $('#emuInstallDir', root).value = dir;
    };
  }

  /**
   * Version pas encore sur le serveur RomCloud (il la récupère sur Internet et en garde une copie) :
   * état relu toutes les 2 s, progression passée à [show], jusqu'à ce qu'elle y soit. Renvoie le
   * dernier état ; erreur si le serveur n'a pas pu la récupérer.
   */
  async function waitServerCopy(emu, u, show) {
    while (u.preparing) {
      const pct = u.serverTotal ? Math.floor((u.serverReceived / u.serverTotal) * 100) : 0;
      show(t('emulator.serverPreparing', { version: u.latest, pct }));
      await new Promise((resolve) => setTimeout(resolve, 2000));
      u = await call(rc.emulators.checkUpdate, emu.id);
    }
    if (u.server === 'error' && !u.updateAvailable) throw new Error(t('errors.mirrorFetch', { name: `${emu.name} ${u.latest}`, detail: u.serverError || '' }));
    return u;
  }

  /** Choix manuel de l'exécutable d'un émulateur. */
  async function locateEmulator(emu) {
    // Émulateur indiqué par son dossier (Eden : eden.exe et eden-cli.exe) ; sinon son exécutable.
    const file = await pickPath({ folder: Boolean(emu.folder), filters: [{ name: emu.name, extensions: ['exe'] }] });
    if (!file) return false;
    try {
      await call(rc.emulators.setPath, emu.id, file);
    } catch (err) {
      toast(err.message, { type: 'error' });
      return false;
    }
    toast(t('emulator.located', { name: emu.name }));
    if (S.route.name === 'game') renderGame();
    else if (S.route.name === 'settings') renderSettings();
    refreshSetup();
    return true;
  }

  async function detectEmulators(button) {
    if (button) {
      button.disabled = true;
      button.textContent = t('emulator.detecting');
    }
    const list = await call(rc.emulators.detect);
    toast(t('emulator.detected', { n: list.filter((e) => e.path).length }));
    if (S.route.name === 'game') renderGame();
    else if (S.route.name === 'settings') renderSettings();
    refreshSetup();
  }

  /** Capture d'écran en grand ; flèches (ou clic sur les côtés) pour passer aux autres, Échap pour fermer. */
  function showScreenshot(urls, index) {
    const root = $('#modalRoot');
    let i = index;
    const draw = () => {
      root.innerHTML = `<div class="modal-backdrop shot-viewer">
        <img src="${esc(urls[i])}" alt="">
        ${urls.length > 1 ? `<button class="icon-btn prev" aria-label="${esc(t('detail.previous'))}">${icon('back', 28)}</button>
          <button class="icon-btn next" aria-label="${esc(t('detail.next'))}">${icon('back', 28)}</button>
          <div class="count">${i + 1} / ${urls.length}</div>` : ''}</div>`;
      const go = (step) => {
        i = (i + step + urls.length) % urls.length;
        draw();
      };
      $('.prev', root)?.addEventListener('click', () => go(-1));
      $('.next', root)?.addEventListener('click', () => go(1));
      $('.modal-backdrop', root).onclick = (e) => {
        if (e.target === e.currentTarget || e.target.tagName === 'IMG') close();
      };
      goShot = go;
    };
    const close = () => {
      root.innerHTML = '';
      goShot = null;
    };
    draw();
  }
  // Capture affichée en grand : passage à la précédente / suivante au clavier.
  let goShot = null;
  document.addEventListener('keydown', (e) => {
    if (!goShot || !$('.shot-viewer')) return;
    if (e.key === 'ArrowLeft') goShot(-1);
    else if (e.key === 'ArrowRight') goShot(1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  function modal({ title, body, buttons }) {
    const root = $('#modalRoot');
    root.innerHTML = `<div class="modal-backdrop"><div class="modal" role="dialog">
      <h3>${esc(title)}</h3><div class="body">${body}</div><div class="foot"></div></div></div>`;
    const foot = $('.foot', root);
    const close = () => (root.innerHTML = '');
    for (const b of buttons) {
      const btn = document.createElement('button');
      btn.className = `btn ${b.kind || ''} ${b.left ? 'left' : ''}`;
      btn.textContent = b.label;
      btn.onclick = () => {
        if (b.keepOpen) return b.onClick(close);
        close();
        b.onClick?.();
      };
      foot.append(btn);
    }
    $('.modal-backdrop', root).onclick = (e) => {
      if (e.target.classList.contains('modal-backdrop')) close();
    };
    const primary = $$('.btn.primary', foot).pop();
    primary?.focus();
    return root;
  }

  /**
   * Historique des états du jeu (moteur intégré) : états de ce PC et du profil en ligne, avec leur
   * miniature ; jouer à partir d'un état, l'épingler, l'envoyer en ligne ou le supprimer.
   */
  async function showStates(system, game) {
    const history = await call(rc.states.list, system, game).catch((e) => {
      toast(e.message, { type: 'error' });
      return null;
    });
    if (!history) return;
    const states = history.states || [];
    const dateText = (ms) => new Date(ms).toLocaleString(window.I18N.language, { dateStyle: 'medium', timeStyle: 'short' });
    const rows = states.map((st) => `<div class="state-row" data-id="${esc(st.id)}">
        <div class="state-thumb">${icon('pad', 32)}<span class="state-download">${icon('cloud', 28)}</span></div>
        <div class="state-info">
          <strong>${esc(dateText(st.createdAt))}</strong>
          <span class="muted">${esc(st.local ? t('states.thisPc') : st.device || t('states.otherDevice'))}${st.online ? ` · ${icon('cloud', 14)} ${esc(t('states.online'))}` : ''}${st.pinned ? ` · ${esc(t('states.pinned'))}` : ''}${st.auto ? ` · ${esc(t('states.auto'))}` : ''}${st.disk != null ? ` · ${esc(t('states.disc', { n: st.disk + 1 }))}` : ''}</span>
          ${(history.cores || []).length > 1 ? `<span class="muted small">${esc(t('states.core', { core: st.core }))}</span>` : ''}
          <span class="state-status muted small"></span>
          <div class="line">
            <button class="btn primary" data-state-play>${icon('play', 18)} ${esc(t('action.play'))}</button>
            <button class="btn ghost" data-state-pin>${esc(t(st.pinned ? 'states.unpin' : 'states.pin'))}</button>
            ${st.canUpload && history.signedIn ? `<button class="btn ghost" data-state-upload>${icon('cloud', 18)} ${esc(t('states.upload'))}</button>` : ''}
            <button class="btn ghost danger" data-state-delete title="${esc(t('states.delete'))}">${icon('trash', 18)}</button>
          </div>
        </div>
      </div>`).join('');
    const root = modal({
      title: t('states.title'),
      body: `${history.signedIn && !history.online ? `<p class="muted">${esc(t('states.offline'))}</p>` : ''}
        ${states.length ? `<div class="state-list">${rows}</div>` : `<p>${esc(t('states.empty'))}</p>`}`,
      buttons: [{ label: t('app.close'), kind: 'ghost' }],
    });
    $('.modal', root).classList.add('wide');
    const close = () => (root.innerHTML = '');
    const run = async (action, st) => {
      try {
        await call(rc.states.action, system, game, action, st);
        if (action === 'upload') toast(t('states.uploaded'));
      } catch (e) {
        toast(e.message, { type: 'error' });
      }
      showStates(system, game);
      if (action === 'delete') renderGame();
    };
    for (const row of $$('.state-row', root)) {
      const st = states.find((s) => s.id === row.dataset.id);
      call(rc.states.action, system, game, 'thumbnail', st).then((url) => {
        if (url) $('.state-thumb', row).innerHTML = `<img src="${esc(url)}" alt=""><span class="state-download">${icon('cloud', 28)}</span>`;
      }).catch(() => {});
      $('[data-state-play]', row).onclick = async () => {
        // État d'un autre appareil : téléchargé d'abord, icône de téléchargement sur sa ligne.
        if (!st.local) {
          row.classList.add('downloading');
          $('.state-status', row).innerHTML = `${icon('cloud', 14)} ${esc(t('states.downloading'))}`;
          for (const b of $$('button', root)) b.disabled = true;
          try {
            await call(rc.states.action, system, game, 'download', st);
          } catch (e) {
            toast(e.message, { type: 'error' });
            showStates(system, game);
            return;
          }
        }
        close();
        // Chargé avec le cœur qui l'a créé.
        playChecked(system, game, { state: st.id, stateCore: st.core });
      };
      $('[data-state-pin]', row).onclick = () => run(st.pinned ? 'unpin' : 'pin', st);
      const upload = $('[data-state-upload]', row);
      if (upload) upload.onclick = () => run('upload', st);
      $('[data-state-delete]', row).onclick = () => modal({
        title: t('states.deleteTitle'),
        body: `<p>${esc(t(st.online ? 'states.deleteTextOnline' : 'states.deleteText', { date: dateText(st.createdAt) }))}</p>`,
        buttons: [
          { label: t('app.cancel'), kind: 'ghost', onClick: () => showStates(system, game) },
          { label: t('states.delete'), kind: 'danger', onClick: () => run('delete', st) },
        ],
      });
    }
  }

  async function askDownload(system, game, lastError) {
    const missing = await call(rc.bios.missing, system).catch(() => []);
    const root = modal({
      title: t('download.title'),
      body: `<p>${esc(t('download.text', { title: game.title }))}</p>
        <p class="muted">${esc(game.fileName)}${game.parts?.length ? ` + ${esc(partsSummary(game, true))}` : ''} · ${esc(sizeLabel(game))}</p>
        ${lastError ? `<p class="bad">${esc(t('download.lastError', { error: lastError }))}</p>` : ''}
        <label class="check"><input type="checkbox" id="launchAfter" checked> ${esc(t('download.launchAfter'))}</label>
        ${rc.shortcut ? `<label class="check"><input type="checkbox" id="desktopShortcut"> ${esc(t('download.shortcut'))}</label>` : ''}
        ${missing.length ? `<label class="check"><input type="checkbox" id="withBios" checked> ${esc(t('bios.downloadToo', { n: missing.length, size: biosSize(missing) }))}</label>` : ''}`,
      buttons: [
        { label: t('action.details'), kind: 'ghost', left: true, onClick: () => openGameDetail(game.systemId, game.id) },
        { label: t('app.cancel'), kind: 'ghost' },
        {
          label: t('action.download'),
          kind: 'primary',
          keepOpen: true,
          onClick: async (close) => {
            const launchAfter = $('#launchAfter', root).checked;
            const bios = $('#withBios', root)?.checked ? missing : [];
            if ($('#desktopShortcut', root)?.checked) createShortcut(game);
            close();
            await startDownload(system, game, launchAfter, bios);
          },
        },
      ],
    });
  }

  /** Raccourci du jeu sur le bureau : il ouvre RomCloud et lance le jeu ([playFromShortcut]). */
  async function createShortcut(game) {
    try {
      await call(rc.shortcut.create, game);
      toast(t('download.shortcutDone', { title: game.title }));
    } catch (err) {
      toast(t('download.shortcutFailed', { detail: err.message }), { type: 'error' });
    }
  }

  /**
   * Jeu demandé par son raccourci sur le bureau : sa fiche, puis le jeu lancé (reprise de la partie
   * s'il y en a une) ; pas sur le PC : la fiche reste affichée.
   */
  async function playFromShortcut(request) {
    if (!request?.systemId || !request.gameId) return;
    await openGameDetail(request.systemId, request.gameId);
    const system = systemById(request.systemId);
    const game = S.detailGame;
    if (!system || !game) return;
    const downloaded = await call(rc.library.downloaded, [system], [game]).catch(() => []);
    if (!downloaded.length) return;
    const [localResume, online] = await Promise.all([
      call(rc.launcher.resumable, system, game).catch(() => false),
      S.account.signedIn ? call(rc.launcher.resumableOnline, system, game).catch(() => null) : null,
    ]);
    playChecked(system, game, localResume || online ? { resume: true, resumeCore: !localResume && online?.core ? online.core : undefined } : {});
  }

  async function startDownload(system, game, launchAfter, bios = []) {
    await call(rc.downloads.dismiss, game.id);
    if (launchAfter) S.autoLaunch.set(game.id, {});
    await call(rc.downloads.start, system, game, { bios });
  }

  function askCancel(game) {
    modal({
      title: t('download.inProgressTitle'),
      body: `<p>${esc(t('download.inProgressText', { title: game.title }))}</p>`,
      buttons: [
        { label: t('download.cancel'), kind: 'danger', onClick: () => { S.autoLaunch.delete(game.id); rc.downloads.cancel(game.id); } },
        { label: t('app.continue'), kind: 'primary' },
      ],
    });
  }

  // ---------------------------------------------------------------------------
  // Fiche d'un jeu
  // ---------------------------------------------------------------------------

  async function openGameDetail(systemId, gameId) {
    let game = findGame(gameId);
    if (!game) {
      try {
        game = (await call(rc.api.games, systemId)).data.find((g) => g.id === gameId);
      } catch {
        /* affiché comme introuvable */
      }
    }
    S.detailGame = game || null;
    go({ name: 'game', systemId, gameId });
  }

  /** Informations détaillées du jeu (scraping, nom de fichier) : [libellé, valeur, lien ?]. */
  // « 3 disques · 1 DLC » (le premier disque est le jeu lui-même) ; [extraOnly] : parties seules
  // (« 2 disques » de plus, mises à jour, DLC).
  function partsSummary(game, extraOnly = false) {
    const parts = game.parts || [];
    if (!parts.length) return '';
    const count = (kind) => parts.filter((p) => p.kind === kind).length;
    const discs = count('disc');
    return [
      discs && t('parts.discs', { n: discs + (extraOnly ? 0 : 1) }),
      count('update') && t('parts.updates', { n: count('update') }),
      count('dlc') && t('parts.dlcs', { n: count('dlc') }),
    ].filter(Boolean).join(' · ');
  }

  // Fichiers du jeu, un par ligne (« Disque 2 : FF7 (Disc 2).chd (512 Mo) »).
  function partsText(game) {
    const label = (p) => (p.kind === 'disc' ? t('parts.disc', { n: p.index ?? '?' }) : t(`parts.${p.kind}`));
    return (game.parts || []).map((p) => `${label(p)} : ${p.fileName} (${formatSize(p.size)})`).join('\n');
  }

  // Note sur 5 en étoiles entières (« ★★★★☆ »).
  function starsText(rating) {
    const n = Math.min(5, Math.max(0, Math.round(Number(rating) || 0)));
    return '★'.repeat(n) + '☆'.repeat(5 - n);
  }

  // Notes de chaque source combinées par le serveur (« LaunchBox ★★★★☆ (120 votes) »).
  function ratingsText(ratings) {
    const name = { screenscraper: 'ScreenScraper', launchbox: 'LaunchBox', steam: 'Steam', press: t('info.press') };
    return (ratings || []).filter((r) => r.rating != null).map((r) => [
      name[r.source] || r.source,
      starsText(r.rating),
      r.count && `(${t(r.source === 'press' ? 'info.sites' : 'info.votes', { n: r.count })})`,
    ].filter(Boolean).join(' ')).join('\n');
  }

  function gameFacts(game) {
    const d = game.details || {};
    const region = (code) => (!code ? null : code.toLowerCase() === 'wor' ? t('info.world') : code.toUpperCase());
    const byRegion = (list) => (list || []).map((e) => (region(e.region) ? `${region(e.region)} : ${e.text}` : e.text)).join('\n');
    const list = (v) => (v || []).join(', ');
    const facts = [
      [t('info.otherTitles'), byRegion(d.otherTitles)],
      [t('info.releaseDates'), byRegion(d.releaseDates)],
      [t('info.regions'), list(d.regions)],
      [t('info.languages'), list(d.languages)],
      [t('info.ratings'), ratingsText(d.ratings)],
      [t('info.series'), d.series],
      // Coopération signalée par LaunchBox sans être citée dans les modes de jeu.
      [t('info.modes'), list([...(d.modes || []), ...(d.cooperative && !(d.modes || []).some((m) => /coop/i.test(m)) ? [t('criteria.players.coop')] : [])])],
      [t('info.themes'), list(d.themes)],
      [t('info.ageRatings'), (d.ageRatings || []).map((r) => [r.type, r.text].filter(Boolean).join(' ')).join(', ')],
      [t('info.serial'), d.serial],
      [t('info.romFlags'), list(d.romFlags)],
      [t('info.arcadeSet'), [d.arcadeSet, d.arcadeParent && `(${t('info.arcadeClone', { name: d.arcadeParent })})`].filter(Boolean).join(' ')],
      [t('info.resolution'), d.resolution],
      [t('info.rotation'), d.rotation],
      [t('info.controls'), d.controls],
      [t('info.features'), [d.rumble && t('info.rumble'), d.analog && t('info.analog')].filter(Boolean).join(', ')],
      [t('info.file'), game.fileName],
      [t('info.parts'), partsText(game)],
      [t('info.size'), formatSize(gameSize(game))],
      ...(zipped(game) ? [[t('info.sizeZip'), formatSize(game.packedSize)], [t('info.compression'), t(game.packed === 'zip' ? 'info.compressionZip' : 'info.compressionPartial', { format: { zst: 'zstd', xz: 'xz', mixed: 'zstd + xz + zip' }[game.packFormat] || 'zip' })]] : []),
      ['CRC32', game.crc32 && game.crc32.toUpperCase()],
      ['MD5', game.md5],
      ...(d.links || []).map((l) => [l.label, l.url.replace(/^https?:\/\//, '').split('/')[0], l.url]),
    ];
    return facts.filter(([, value]) => value);
  }

  // Prérequis d'un jeu PC (chemin de l'exécutable) -> nom affiché.
  const EXTRA_EXE_KINDS = [
    [/dxsetup|dxwebsetup|directx/i, 'DirectX'], [/vc_?redist|vcredist/i, 'Visual C++'], [/dotnet|ndp\d|netfx/i, '.NET'],
    [/physx/i, 'PhysX'], [/oalinst/i, 'OpenAL'], [/xnafx/i, 'XNA'], [/ue[34]?prereq/i, 'Unreal Engine'],
  ];

  /** Autre exécutable d'un jeu PC : « DirectX (DXSETUP.exe) », sinon son nom de fichier. */
  function extraExeLabel(path) {
    const name = path.split('/').pop();
    const kind = EXTRA_EXE_KINDS.find(([re]) => re.test(path))?.[1];
    return kind ? `${kind} (${name})` : name;
  }

  function gameInfoHtml(game) {
    const facts = gameFacts(game);
    if (!facts.length) return '';
    const rows = facts.map(([label, value, url]) => `<dt>${esc(label)}</dt><dd>${url
      ? `<a href="${esc(url)}" target="_blank" rel="noreferrer">${esc(value)}</a>`
      : esc(value)}</dd>`).join('');
    return `<div class="info"><h3>${esc(t('info.title'))}</h3><dl>${rows}</dl></div>`;
  }

  async function renderGame() {
    const { systemId, gameId } = S.route;
    const system = systemById(systemId);
    const game = S.detailGame?.id === gameId ? S.detailGame : findGame(gameId);
    setTopbar({ title: '', right: settingsBtn() });
    const main = $('#main');
    // Bannière sur la capture du jeu, dégradé de la couleur du système (comme l'écran du système).
    document.body.classList.add('game-screen', 'systems-screen', 'immersive');
    homeGradient(system?.color || null);
    if (!game || !system) {
      main.innerHTML = `<div class="centered"><p>${esc(t('detail.notFound'))}</p></div>`;
      return;
    }
    // Image du jeu affichée tout de suite, à sa place définitive : l'écran précédent (carrousel, qui
    // a déjà perdu ses classes) ne reste pas visible, décalé, pendant la lecture des informations.
    // Arrivée sur la fiche (pas un réaffichage) : focus sur le bouton principal une fois affichée.
    const arriving = !$(`.gsheet[data-game="${game.id}"]`, main);
    if (arriving) main.innerHTML = `<div class="detail gsheet" data-game="${game.id}"><div class="gs-bg">${backdropImg(game)}</div></div>`;
    const downloaded = new Set(await call(rc.library.downloaded, [system], [game]));
    const multiDisc = downloaded.size > 0 && (game.parts || []).some((p) => p.kind === 'disc');
    const [emu, localPath, missingBios, emulators, command, localResume, online, history, issues, discs] = await Promise.all([
      call(rc.launcher.options, system),
      call(rc.library.path, system, game),
      system.biosCount ? call(rc.bios.missing, system).catch(() => []) : [],
      call(rc.emulators.list),
      call(rc.launcher.describe, system, game),
      call(rc.launcher.resumable, system, game),
      S.account.signedIn ? call(rc.launcher.resumableOnline, system, game).catch(() => null) : null,
      // Historique des états (moteur intégré) : null pour un autre émulateur.
      rc.states && downloaded.size ? call(rc.states.list, system, game).catch(() => null) : null,
      gameIssues(system, game),
      // Jeu en plusieurs disques : { count, resume (partie à reprendre sur chaque disque), latest }.
      multiDisc ? call(rc.launcher.resumeDiscs, system, game).catch(() => null) : null,
    ]);
    const savedStates = history?.states?.length || 0;
    const hasShortcut = rc.shortcut ? await call(rc.shortcut.exists, game.id).catch(() => false) : false;
    // Jeu PC téléchargé : nouvelle version sur le serveur (seuls les fichiers changés sont téléchargés).
    const folderStatus = game.folder && downloaded.size ? await call(rc.library.folderStatus, system, game).catch(() => null) : null;
    // Jeu à plusieurs : compatibilité de l'émulateur choisi (relue : il a pu changer).
    await refreshNetplaySystem(system, true);
    // Partie à reprendre : état sur ce PC ou sauvegarde en ligne (récupérée au lancement si plus récente).
    // Jeu en plusieurs disques : disque choisi (celui de la dernière partie par défaut), « Reprendre »
    // reprend la dernière partie faite sur lui, « Jouer » démarre sur lui ; sauvegarde en ligne seule
    // (disque inconnu) : reprise sur le premier.
    let disc = discs ? Math.min(S.discChoice?.[game.id] ?? discs.latest ?? 0, discs.count - 1) : 0;
    const resumableOn = (d) => (discs ? Boolean(discs.resume[d]) || (Boolean(online) && !localResume && d === 0) : localResume || Boolean(online));
    let resumable = resumableOn(disc);
    if (S.route.name !== 'game' || S.route.gameId !== gameId) return;
    const st = statusOf(game, downloaded);
    const cover = mediaUrl(game, 'boxart', 'medium');
    // Vignettes des captures ; en grand (clic) : les originaux.
    const shotThumbs = screenshotTypes(game).map((type) => mediaUrl(game, type, 'thumb'));
    const shots = screenshotTypes(game).map((type) => mediaUrl(game, type));
    const selected = emu.options.find((o) => o.id === emu.selected);
    const optionLabel = emuOptionLabel;
    const catalogEmu = selected.kind === 'emulator' ? emulators.find((e) => e.id === selected.emuId) : null;
    // Vita3K (sans ligne de commande personnalisée) : procédure d'installation du jeu.
    const vita = catalogEmu?.id === 'vita3k' && !catalogEmu.customArgs ? await call(rc.launcher.vitaStatus, system, game).catch(() => null) : null;
    const meta = [
      game.releaseDate && t('detail.release', { v: game.releaseDate }),
      game.genre,
      game.developer && t('detail.developer', { v: game.developer }),
      game.publisher && t('detail.publisher', { v: game.publisher }),
      game.players && t('detail.players', { v: game.players }),
      game.rating != null && t('detail.rating', { v: starsText(game.rating) }),
      game.version && t('detail.version', { v: game.version }),
    ].filter(Boolean);

    let actions = '';
    const favorite = S.favorites.some((g) => g.id === game.id);
    // Raccourci sur le bureau : jeu sur le PC, ou raccourci à retirer.
    const shortcutLabel = t(hasShortcut ? 'detail.shortcutRemove' : 'detail.shortcutAdd');
    const roundBtn = (id, ic, label, cls = '') => `<button class="round-btn${cls}" id="${id}" title="${esc(label)}" aria-label="${esc(label)}">${icon(ic, 22)}</button>`;
    const onPc = st.kind === 'downloaded' && !isLobbyHost();
    const roundBtns = [
      !game.folder && roundBtn('setupBtnDetail', 'pad', t('setup.button')),
      game.folder && game.extraExes?.length && roundBtn('exeBtn', 'gear', t('exe.button')),
      roundBtn('favoriteBtn', favorite ? 'favorite' : 'favoriteBorder', t(favorite ? 'detail.favoriteRemove' : 'detail.favoriteAdd'), favorite ? ' on' : ''),
      rc.shortcut && (downloaded.size || hasShortcut) && roundBtn('shortcutBtn', 'open', shortcutLabel, hasShortcut ? ' on' : ''),
      onPc && roundBtn('folderBtn', 'folder', t('detail.showInFolder')),
      onPc && roundBtn('deleteBtn', 'trash', t('detail.delete'), ' danger'),
    ].filter(Boolean).join('');
    // Ce jeu proposé par un autre appareil : partie rejointe (jeu téléchargé d'abord s'il manque).
    const joinBtns = hostsOf(game).map((p) => `<button class="btn primary big" data-join-peer="${esc(p.id)}">${icon(p.hosting.link ? 'link' : 'group')} ${esc(t(p.hosting.link ? 'link.joinPeer' : 'netplay.joinPeer', { name: peerName(p) }))}</button>`).join('');
    if (st.kind === 'running') {
      actions = `<div style="flex:1"><div class="bars"><div class="bar"><div style="width:${Math.round(st.progress * 100)}%"></div></div>
        ${st.unpack != null ? `<div class="bar unpack"><div style="width:${Math.round(st.unpack * 100)}%"></div></div>` : ''}</div>
        <p class="muted">${esc(downloadProgressText(st))}</p></div>
        ${st.d.paused
          // Pause : fichiers reçus gardés, puis reprise là où il s'était arrêté ou abandon (fichiers supprimés).
          ? `<button class="btn primary" id="resumeDownloadBtn">${icon('play', 18)} ${esc(t('download.resumePercent', { p: Math.round(st.progress * 100) }))}</button>
            <button class="btn" id="abandonDownloadBtn">${icon('close', 18)} ${esc(t('download.abandon'))}</button>`
          : `<button class="btn" id="pauseDownloadBtn">${icon('pause', 18)} ${esc(t('download.pausePercent', { p: Math.round(st.progress * 100) }))}</button>`}`;
    } else if (st.kind === 'finishing') {
      actions = `<div style="flex:1"><div class="bars"><div class="bar"><div style="width:100%"></div></div></div>
        <p class="muted">${esc(t('download.finishing'))}</p></div>`;
    } else if (isLobbyHost()) {
      // Hôte d'un lobby : ce jeu devient celui du lobby (téléchargé au lancement de la partie).
      actions = playKind(game)
        ? `<button class="btn primary big" id="lobbySetGameBtn">${icon('group')} ${esc(t('lobby.setGame'))}</button>`
        : `<p class="muted">${esc(t('lobby.notNetwork'))}</p>`;
    } else if (st.kind === 'downloaded') {
      // Partie sauvegardée dans le moteur intégré : « Reprendre » d'abord, puis « Jouer » (nouvelle partie).
      actions = `${joinBtns}${resumable || discs ? `<button class="btn primary big" id="resumeBtn"${resumable ? '' : ' hidden'}>${icon('play')} ${esc(t('action.resume'))}</button>` : ''}
        ${issues.length
          // Émulateur externe à configurer : « Configurer » mène à l'encadré de l'émulateur au lieu de lancer le jeu.
          ? `<button class="btn primary big" id="configureBtn">${icon('gear')} ${esc(t('action.configure'))}</button>`
          : `<button class="btn ${resumable ? '' : 'primary '}big" id="playBtn">${icon(resumable ? 'refresh' : 'play')} ${esc(t('action.play'))}</button>`}
        ${S.account.signedIn && !S.lobby && playKind(game) ? `<button class="btn big" id="lobbyCreateGameBtn">${icon(playKind(game) === 'link' ? 'link' : 'group')} ${esc(t('lobby.create'))}</button>` : ''}
        ${S.account.signedIn && !S.lobby && lobbiesOf(game).length ? `<button class="btn big" id="lobbyJoinGameBtn">${icon('group')} ${esc(t('lobby.join'))}</button>` : ''}`;
    } else {
      actions = `${joinBtns}<button class="btn primary big" id="downloadBtn">${icon('cloud')} ${esc(st.kind === 'failed' ? t('app.retry') : t('download.withSize', { size: sizeLabel(game) }))}</button>`;
    }

    const year = String(game.releaseDate || '').match(/\d{4}/)?.[0];
    const seconds = S.account.signedIn ? S.playtime[game.id] : 0;
    const metaLine = [
      game.rating != null && `<span class="star">★ ${esc((Number(game.rating) || 0).toFixed(1))}</span>`,
      year && `<span>${esc(year)}</span>`,
      game.genre && `<span>${esc(game.genre)}</span>`,
      game.players && `<span>${esc(t('detail.players', { v: game.players }))}</span>`,
      `<span>${esc(sizeLabel(game))}</span>`,
      game.version && `<span class="tag">${esc(t('detail.version', { v: game.version }))}</span>`,
    ].filter(Boolean).join('');
    const subLine = [
      online && `${icon('cloud', 16)} ${esc(t('profile.onlineSave', { device: online.device || '?', date: new Date(online.savedAt).toLocaleString(window.I18N.language) }))}`,
      st.kind === 'downloaded' && `<span class="ok">${esc(t('detail.onPc'))}</span>`,
    ].filter(Boolean).join(' · ');
    const field = (label, value) => (value ? `<div class="gs-field"><span>${esc(label)}</span><span>${esc(value)}</span></div>` : '');
    // Encadré de ce qui bloque ou reste à faire avec l'émulateur (problèmes, Vita3K) ; jeu PC : exécutables.
    // (jeu PC : l'exécutable manquant ; les autres exécutables sont dans la popup « Exécutables »).
    const panel = game.folder
      ? (game.exe ? '' : `<label class="muted">${esc(t('detail.exe'))}</label><div class="mono">${esc(t('detail.noExe'))}</div>`)
      : `${issuesHtml(issues)}${vita ? vitaProcedureHtml(vita) : ''}`;
    const states = (history?.states || []).slice(0, 8);
    const dateText = (ms) => new Date(ms).toLocaleString(window.I18N.language, { dateStyle: 'medium', timeStyle: 'short' });
    const facts = gameFacts(game);

    main.innerHTML = `<div class="detail gsheet" data-game="${game.id}">
      <div class="gs-bg">${backdropImg(game)}</div>
      <div class="gs-top">
        <section class="gs-left">
          <div class="kicker"><span class="sys">${esc(system.shortname.toUpperCase())}</span>${seconds ? `<span>${esc(t('home.playtime', { time: formatDuration(seconds) }))}</span>` : ''}</div>
          <h1>${esc(game.title)}</h1>
          ${st.kind === 'downloaded' && folderStatus?.updateAvailable
            ? `<div class="line"><span class="warn">${esc(
                game.version && folderStatus.localVersion && folderStatus.localVersion !== game.version
                  ? t('detail.updateFrom', { v: game.version, local: folderStatus.localVersion })
                  : game.version ? t('detail.update', { v: game.version }) : t('detail.updateUnknown'),
              )}</span> <button class="btn small" id="updateBtn">${icon('cloud', 18)} ${esc(t('detail.updateBtn'))}</button></div>`
            : ''}
          ${st.kind === 'failed' ? `<div class="error">${esc(t('status.failed', { error: st.error }))}</div>` : ''}
          ${st.kind === 'remote' ? `<div class="muted">${esc(t('detail.mustDownload'))}</div>` : ''}
          ${discs && st.kind === 'downloaded' && !isLobbyHost() ? `<div class="line disc-choice">${Array.from({ length: discs.count }, (_, d) => `<button class="chip${d === disc ? ' selected' : ''}${discs.resume[d] ? ' has-resume' : ''}" data-disc="${d}"${discs.resume[d] ? ` title="${esc(t('parts.discResume'))}"` : ''}>${esc(t('parts.disc', { n: d + 1 }))}</button>`).join('')}</div>` : ''}
          <div class="actions">${actions}</div>
          <div class="round-btns">${roundBtns}</div>
          ${system.biosCount && st.kind !== 'running' ? (missingBios.length
            ? `<div class="line"><span class="muted">${esc(t('bios.missing', { n: missingBios.length, size: biosSize(missingBios) }))}</span>${st.kind === 'downloaded' ? `<button class="btn small" id="biosBtn">${icon('cloud', 18)} ${esc(t('bios.download'))}</button>` : ''}</div>`
            : `<div class="ok">${esc(t('bios.present', { n: system.biosCount }))}</div>`) : ''}
        </section>
        <section class="gs-right">
          <div class="gs-meta">${metaLine}</div>
          ${subLine ? `<div class="gs-sub">${subLine}</div>` : ''}
          ${game.description ? `<p class="gs-desc" tabindex="0" title="${esc(game.description)}">${esc(game.description)}</p>` : ''}
          <div class="gs-grid">
            ${field(t('info.developer'), game.developer)}
            ${field(t('info.publisher'), game.publisher)}
            ${field(t('info.release'), game.releaseDate)}
            ${game.folder ? '' : field(t('detail.emulator'), optionLabel(selected))}
          </div>
        </section>
      </div>
      ${panel.trim() ? `<div class="gs-panel${issues.length ? ' blocked' : ''}" id="emuBox">${panel}</div>` : ''}
      ${states.length ? `<section class="gs-row">
        <h2>${esc(t('states.title'))} <span>· ${savedStates}</span><button class="btn small" id="statesBtn">${esc(t('detail.seeAll'))}</button></h2>
        <div class="gs-track">${states.map((x) => `<button class="gs-state" data-state="${esc(x.id)}">
          <div class="thumb">${icon('pad', 32)}<span class="badge">${esc(x.local ? t('states.thisPc') : x.device || t('states.otherDevice'))}</span></div>
          <div class="text"><strong>${esc(dateText(x.createdAt))}</strong><span>${[x.online && t('states.online'), x.pinned && t('states.pinned'), x.disk != null && t('states.disc', { n: x.disk + 1 })].filter(Boolean).map(esc).join(' · ') || '&nbsp;'}</span></div>
        </button>`).join('')}</div>
      </section>` : ''}
      ${shots.length ? `<section class="gs-row">
        <h2>${esc(t('detail.screenshots'))} <span>· ${shots.length}</span></h2>
        <div class="gs-track">${shotThumbs.map((url, i) => `<button class="gs-shot" data-shot="${i}" title="${esc(t('detail.screenshot', { n: i + 1, total: shots.length }))}"><img src="${esc(url)}" alt=""></button>`).join('')}</div>
      </section>` : ''}
      <section class="gs-details">
        <h2>${esc(t('info.title'))}</h2>
        <div class="gs-grid wide">
          ${facts.map(([label, value, url]) => `<div class="gs-field"><span>${esc(label)}</span><span>${url ? `<a href="${esc(url)}" target="_blank" rel="noreferrer">${esc(value)}</a>` : esc(value)}</span></div>`).join('')}
          ${command ? `<div class="gs-field full"><span>${esc(t('emulator.command'))}</span><span class="mono">${esc(command)}</span></div>` : ''}
          <div class="gs-field full"><span>${esc(t('detail.location'))}</span><span class="mono">${esc(localPath)}</span></div>
        </div>
      </section>
    </div>`;

    // États de sauvegarde : vignette, puis reprise de l'état (celui d'un autre appareil : liste complète).
    for (const card of $$('[data-state]', main)) {
      const x = states.find((v) => v.id === card.dataset.state);
      call(rc.states.action, system, game, 'thumbnail', x).then((url) => {
        if (url) $('.thumb', card).insertAdjacentHTML('afterbegin', `<img src="${esc(url)}" alt="">`);
      }).catch(() => {});
      card.addEventListener('click', () => (x.local ? playChecked(system, game, { state: x.id, stateCore: x.core }) : showStates(system, game)));
    }
    $('.gs-desc', main)?.addEventListener('click', (e) => e.currentTarget.classList.toggle('open'));
    $('.topbar').classList.toggle('scrolled', main.scrollTop > 8);

    // Partie en ligne d'un autre cœur intégré : reprise avec lui.
    const discOption = () => (discs ? { disk: disc } : {});
    $('#resumeBtn')?.addEventListener('click', () => playChecked(system, game, { resume: true, resumeCore: !localResume && online?.core ? online.core : undefined, ...discOption() }));
    $('#playBtn')?.addEventListener('click', () => playChecked(system, game, discOption()));
    // Choix du disque : boutons « Reprendre » et « Jouer » mis à jour sans tout redessiner.
    for (const btn of $$('[data-disc]', main)) {
      btn.addEventListener('click', () => {
        disc = Number(btn.dataset.disc);
        S.discChoice = { ...S.discChoice, [game.id]: disc };
        resumable = resumableOn(disc);
        for (const other of $$('[data-disc]', main)) other.classList.toggle('selected', other === btn);
        const resumeBtn = $('#resumeBtn');
        if (resumeBtn) resumeBtn.hidden = !resumable;
        const playBtn = $('#playBtn');
        if (playBtn) {
          playBtn.classList.toggle('primary', !resumable);
          playBtn.innerHTML = `${icon(resumable ? 'refresh' : 'play')} ${esc(t('action.play'))}`;
        }
      });
    }
    // Émulateur à configurer : la popup « Émulateur et manettes » du système.
    $('#configureBtn')?.addEventListener('click', () => openSystemSetup(system.id, game));
    $('#setupBtnDetail')?.addEventListener('click', () => openSystemSetup(system.id, game));
    $('#statesBtn')?.addEventListener('click', () => showStates(system, game));
    for (const btn of $$('[data-shot]')) btn.addEventListener('click', () => showScreenshot(shots, Number(btn.dataset.shot)));
    $('#lobbyCreateGameBtn')?.addEventListener('click', () => createLobby(game));
    $('#lobbyJoinGameBtn')?.addEventListener('click', () => joinLobbyOf(game));
    $('#lobbySetGameBtn')?.addEventListener('click', () => setLobbyGame(game));
    for (const btn of $$('[data-join-peer]')) {
      btn.addEventListener('click', () => joinNetplay(S.peers.find((p) => p.id === btn.dataset.joinPeer && p.hosting)));
    }
    $('#downloadBtn')?.addEventListener('click', () => startDownload(system, game, false, missingBios));
    // Mise à jour du jeu PC : téléchargement des fichiers changés (les autres gardés).
    $('#updateBtn')?.addEventListener('click', () => startDownload(system, game, false));
    $('#favoriteBtn')?.addEventListener('click', () => toggleFavorite(game));
    $('#shortcutBtn')?.addEventListener('click', async () => {
      if (hasShortcut) {
        await call(rc.shortcut.remove, game.id).catch(() => {});
        toast(t('detail.shortcutRemoved', { title: game.title }));
      } else {
        await createShortcut(game);
      }
      if (S.route.name === 'game') renderGame();
    });
    $('#biosBtn')?.addEventListener('click', async () => {
      await call(rc.downloads.dismiss, game.id);
      await call(rc.downloads.start, system, game, { bios: missingBios, includeRom: false });
    });
    $('#pauseDownloadBtn')?.addEventListener('click', () => rc.downloads.pause(game.id));
    $('#resumeDownloadBtn')?.addEventListener('click', () => rc.downloads.resume(game.id));
    $('#abandonDownloadBtn')?.addEventListener('click', () => { S.autoLaunch.delete(game.id); rc.downloads.abandon(game.id); });
    $('#folderBtn')?.addEventListener('click', () => rc.shell.showItem(localPath));
    $('#exeBtn')?.addEventListener('click', () => openExePopup(system, game, st.kind === 'downloaded'));
    if (!setup) stopPads();
    $('#vitaLicenseSave')?.addEventListener('click', async () => {
      await call(rc.launcher.setVitaLicense, game.id, $('#vitaLicense').value);
      toast(t('vita.licenseSaved'));
      renderGame();
    });
    $('#deleteBtn')?.addEventListener('click', () => modal({
      title: t('detail.deleteTitle'),
      body: `<p>${esc(t(game.folder && game.uninstallExe ? 'detail.deleteUninstallText' : 'detail.deleteText', { exe: game.uninstallExe }))}</p>`,
      buttons: [
        { label: t('app.cancel'), kind: 'ghost' },
        {
          label: t('detail.delete'),
          kind: 'danger',
          onClick: async () => {
            // Jeu PC avec un désinstalleur : désinstallation à terminer dans sa fenêtre.
            const removed = await call(rc.library.remove, system, game);
            if (removed?.uninstalling) toast(t('detail.uninstalling', { title: game.title }));
            await refreshDownloaded();
            loadUsage();
            renderGame();
          },
        },
      ],
    }));
    // Bouton principal (Reprendre, Jouer, Configurer, Télécharger, reprise du téléchargement) : focus à
    // l'arrivée, ou quand l'élément qui l'avait a disparu au réaffichage.
    const active = document.activeElement;
    if (arriving || !active || active === document.body || !active.isConnected) {
      const usable = (b) => !b.hidden && !b.disabled;
      const buttons = $$('.gs-left .actions .btn', main);
      // Téléchargement en cours : « Pause » (seul bouton, pas en couleur principale).
      (buttons.find((b) => b.classList.contains('primary') && usable(b)) || buttons.find(usable))?.focus({ preventScroll: true });
    }
  }

  /** Bloc d'un émulateur du catalogue : emplacement, téléchargement, ligne de commande. */
  function emulatorBlock(emu, { compact = false, config = true } = {}) {
    const status = emu.path
      ? `<div class="good">${esc(t('emulator.found', { path: emu.path }))}</div>`
      : `<div class="bad">${esc(t('emulator.notFound'))}</div><div class="muted">${esc(t('emulator.defaultLocation', { path: emu.defaultLocation }))}</div>`;
    const args = emu.direct || emu.customArgs
      ? `<label class="muted">${esc(t(compact ? 'emulator.argsShort' : 'emulator.args'))}<input type="text" data-emu-args="${esc(emu.id)}" value="${esc(emu.customArgs)}" placeholder="${esc(emu.defaultArgs)}"></label>`
      : emu.id === 'vita3k' ? '' : `<div class="muted">${esc(t('emulator.manual', { name: emu.name }))}</div>`;
    return `<div class="emu-block" data-emu="${esc(emu.id)}">
      ${compact ? '' : status}
      <div class="emu-actions">
        ${emu.path ? `<button class="btn" data-emu-launch>${icon('open', 18)} ${esc(t('emulator.launch', { name: emu.name }))}</button>` : `<button class="btn primary" data-emu-download>${icon('cloud', 18)} ${esc(t('emulator.download', { name: emu.name }))}</button>`}
        <button class="btn" data-emu-browse>${icon('folder', 18)} ${esc(t(emu.folder ? 'emulator.browseFolder' : 'emulator.browse'))}</button>
        ${emu.path ? `<button class="btn ghost" data-emu-download>${esc(t('emulator.website'))}</button>` : `<button class="btn ghost" data-emu-detect>${icon('search', 18)} ${esc(t('emulator.detect'))}</button>`}
        ${config && emu.path && emu.configurable ? `<button class="btn" data-emu-config>${icon('gear', 18)} ${esc(t('emulator.configure', { name: emu.name }))}</button>` : ''}
        ${emu.updatable ? `<button class="btn ghost" data-emu-check>${icon('refresh', 18)} ${esc(t('emulator.checkUpdate'))}</button>` : ''}
      </div>
      ${emu.updatable ? '<div class="emu-update" data-emu-update></div>' : ''}
      ${setupHelp(emu.id) ? `<div class="muted small">${esc(setupHelp(emu.id))}</div>` : ''}
      ${args}
    </div>`;
  }

  // ---------------------------------------------------------------------------
  // Exécutables d'un jeu PC : le jeu (lancé par « Jouer ») et les installations fournies avec lui
  // (DirectX, Visual C++…), dans une popup comme celle de l'émulateur
  // ---------------------------------------------------------------------------

  let exePopup = null; // { system, game, onPc, pick, ran: Set }

  function openExePopup(system, game, onPc) {
    exePopup = { system, game, onPc, pick: game.extraExes[0], ran: new Set() };
    paintExePopup();
    $('[data-exe-pick].on', $('#setupRoot'))?.focus();
  }

  function paintExePopup() {
    if (!exePopup) return;
    const { game, onPc, ran } = exePopup;
    const MAIN = '';
    const kindOf = (path) => EXTRA_EXE_KINDS.find(([re]) => re.test(path))?.[1];
    const nameOf = (path) => (path === MAIN ? game.exe.split('/').pop() : extraExeLabel(path));
    const subOf = (path) => {
      if (path === MAIN) return [t('exe.mainSub'), 'good'];
      const kind = kindOf(path);
      return [kind ? t('exe.installSub', { kind }) : t('exe.toolSub'), 'muted'];
    };
    const radio = (path) => {
      const on = path === exePopup.pick;
      const [sub, tone] = subOf(path);
      return `<button class="setup-radio${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-exe-pick="${esc(path)}">
        <span class="ring"></span>
        <span class="grow"><span class="name">${esc(nameOf(path))}</span><span class="sub ${tone}">${esc(sub)}</span></span>
        ${ran.has(path) ? `<span class="tag">${esc(t('exe.ran'))}</span>` : ''}
      </button>`;
    };
    const pick = exePopup.pick;
    const main = pick === MAIN;
    const kind = !main && kindOf(pick);
    const hint = main ? t('exe.mainHint') : kind ? t('exe.installHint', { kind }) : t('exe.toolHint');
    const run = main ? `${icon('play', 18)} ${esc(t('action.play'))}` : `${icon('open', 18)} ${esc(t('exe.run'))}`;

    $('#setupRoot').innerHTML = `<div class="setup-backdrop"><div class="setup exe-setup" role="dialog" aria-modal="true" aria-labelledby="setupTitle">
      <div class="setup-head">
        <div class="grow">
          <h2 id="setupTitle">${esc(t('exe.title'))}</h2>
          <span class="muted"><span class="setup-sys">PC</span>${esc(game.title)}</span>
        </div>
        <button class="setup-close" data-exe-close aria-label="${esc(t('app.close'))}" title="${esc(t('app.close'))}">${icon('close', 20)}</button>
      </div>
      <div class="setup-main">
        <div class="setup-list" role="radiogroup" aria-label="${esc(t('exe.title'))}">
          ${game.exe ? `<span class="setup-label">${esc(t('exe.game'))}</span>${radio(MAIN)}` : ''}
          <span class="setup-label">${esc(t('exe.extras'))}</span>${game.extraExes.map(radio).join('')}
        </div>
        <div class="setup-options">
          <div class="setup-options-head">
            <div class="grow"><h3>${esc(nameOf(pick))}</h3><span class="muted small mono">${esc(main ? game.exe : pick)}</span></div>
          </div>
          <div class="setup-body"><div class="setup-pane">
            <p>${esc(hint)}</p>
            ${onPc ? '' : `<p class="accent">${esc(t('exe.notOnPc'))}</p>`}
          </div></div>
          <div class="setup-foot">
            <span class="setup-note">${main ? '' : `${icon('info', 16)} ${esc(t('exe.note'))}`}</span>
            <button class="btn" data-exe-close>${esc(t('app.close'))}</button>
            <button class="btn primary" data-exe-run${onPc ? '' : ' disabled'}>${run}</button>
          </div>
        </div>
      </div>
    </div></div>`;
    const root = $('#setupRoot');
    $('.setup-backdrop', root).onclick = (e) => { if (e.target.classList.contains('setup-backdrop')) closeSetup(); };
    for (const el of $$('[data-exe-close]', root)) el.onclick = closeSetup;
    for (const el of $$('[data-exe-pick]', root)) {
      el.onclick = () => {
        if (exePopup.pick === el.dataset.exePick) return;
        exePopup.pick = el.dataset.exePick;
        paintExePopup();
        $(`[data-exe-pick="${CSS.escape(exePopup.pick)}"]`, root)?.focus();
      };
    }
    $('[data-exe-run]', root).onclick = async () => {
      const { system } = exePopup;
      if (main) {
        closeSetup();
        return playChecked(system, game);
      }
      try {
        await call(rc.library.runExtra, system, game, pick);
        toast(t('exe.started', { name: nameOf(pick) }));
        if (!exePopup) return;
        exePopup.ran.add(pick);
        paintExePopup();
        $('[data-exe-run]', root)?.focus();
      } catch (err) {
        toast(err.message, { type: 'error' });
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Popup « Émulateur et manettes » d'un système : choix de l'émulateur (pour tous ses jeux) à gauche,
  // ses options à droite (installation, réglages par onglet, manettes du moteur intégré)
  // ---------------------------------------------------------------------------

  let setup = null; // { system, emu, emulators, pick, tab, command, models, values }

  async function openSystemSetup(systemId, game = null) {
    const system = systemById(systemId);
    if (!system) return;
    try {
      const [emu, emulators] = await Promise.all([call(rc.launcher.options, system), call(rc.emulators.list)]);
      // [game] : ouverte depuis la fiche d'un jeu (manettes : profil propre à ce jeu possible).
      setup = { system, game, emu, emulators, pick: emu.selected, tab: null, command: emu.command || '', models: {}, values: {} };
    } catch (err) {
      toast(err.message, { type: 'error' });
      return;
    }
    paintSetup();
  }

  function closeSetup() {
    // Popup des exécutables d'un jeu PC (même emplacement que celle de l'émulateur).
    if (exePopup) {
      exePopup = null;
      $('#setupRoot').innerHTML = '';
    }
    if (!setup) return;
    setup = null;
    $('#setupRoot').innerHTML = '';
    stopPads();
  }

  /** Émulateur installé, retiré ou mis à jour pendant que la popup est ouverte : relue. */
  async function refreshSetup() {
    if (!setup) return;
    const [emu, emulators] = await Promise.all([call(rc.launcher.options, setup.system), call(rc.emulators.list)]).catch(() => []);
    if (!setup || !emu) return;
    Object.assign(setup, { emu: { ...emu, selected: setup.emu.selected }, emulators, models: {} });
    paintSetup();
  }

  /** Nom d'un choix d'émulateur, dans la liste et en titre de ses options. */
  function setupOptionName(o) {
    if (o.kind === 'builtin') return o.name || t('setup.core', { core: o.core });
    if (o.kind === 'emulator') return o.name;
    return t(o.kind === 'custom' ? 'emu.custom' : 'emu.default');
  }

  /** Ligne d'état d'un choix : prêt, à installer… (et sa couleur). */
  function setupOptionStatus(o) {
    if (o.kind === 'builtin') return o.installed ? [t('setup.ready'), 'good'] : [t('setup.firstLaunch'), 'accent'];
    if (o.kind === 'emulator') return o.installed ? [t('setup.installed'), 'good'] : [t('setup.notInstalled'), 'accent'];
    return [o.kind === 'custom' ? t('setup.customSub') : t('setup.defaultSub'), 'muted'];
  }

  function setupRadio(o) {
    const on = o.id === setup.pick;
    const [status, tone] = setupOptionStatus(o);
    return `<button class="setup-radio${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-setup-pick="${esc(o.id)}">
      <span class="ring"></span>
      <span class="grow"><span class="name">${esc(setupOptionName(o))}</span><span class="sub ${tone}">${esc(status)}</span></span>
      ${o.id === setup.emu.selected ? `<span class="tag">${esc(t('setup.current'))}</span>` : ''}
    </button>`;
  }

  async function paintSetup() {
    if (!setup) return;
    const { system, emu, emulators } = setup;
    const opt = emu.options.find((o) => o.id === setup.pick) || emu.options[0];
    const catalog = opt.kind === 'emulator' ? emulators.find((e) => e.id === opt.emuId) : null;
    // Réglages de l'émulateur du catalogue (lus une fois par ouverture).
    let model = null;
    if (catalog?.path && catalog.configurable) {
      if (!(catalog.id in setup.models)) setup.models[catalog.id] = await emulatorConfigModel(catalog).catch(() => null);
      if (!setup) return;
      model = setup.models[catalog.id];
    }
    const builtinPads = opt.kind === 'builtin' && !opt.name;
    // Onglets selon le choix : manettes (moteur intégré), installation puis réglages (émulateur du catalogue).
    const tabs = builtinPads ? [['pads', t('setup.pads')]]
      : catalog ? [['install', t('setup.install')], ...(model?.schema.groups.map((g, i) => [`g${i}`, cfgText(g.title)]) || [])]
      : [];
    if (!tabs.some(([id]) => id === setup.tab)) setup.tab = tabs[0]?.[0] || null;
    const name = setupOptionName(opt);
    const group = (title, list) => (list.length ? `<span class="setup-label">${esc(title)}</span>${list.map(setupRadio).join('')}` : '');
    const builtins = emu.options.filter((o) => o.kind === 'builtin');
    const externals = emu.options.filter((o) => o.kind === 'emulator');
    const others = emu.options.filter((o) => o.kind === 'custom' || o.kind === 'default');

    // Options du choix : en-tête (état, actions) et contenu de l'onglet.
    let headSub = '';
    let headActions = '';
    if (catalog) {
      headSub = catalog.path ? t('emulator.found', { path: catalog.path }) : t('emulator.notFound');
      headActions = catalog.path
        ? `<button class="btn" data-setup-launch>${icon('open', 18)} ${esc(t('emulator.launch', { name: catalog.name }))}</button>`
        : `<button class="btn primary" data-setup-download>${icon('cloud', 18)} ${esc(t('emulator.download', { name: catalog.name }))}</button>`;
    } else if (opt.kind === 'builtin') {
      headSub = t(opt.installed ? 'setup.builtinReady' : 'setup.builtinPending', { core: opt.core });
      if (opt.installed && !opt.name) headActions = `<button class="btn" data-setup-reset>${icon('refresh', 18)} ${esc(t('crash.reset'))}</button>`;
    }
    const values = (setup.values[catalog?.id] ||= {});
    const panels = [];
    if (builtinPads) panels.push(['pads', '<section class="pads" id="padsBox"></section>']);
    if (catalog) {
      panels.push(['install', `<div class="setup-pane">${emulatorBlock(catalog, { compact: true, config: false })}</div>`]);
      model?.schema.groups.forEach((g, gi) => {
        let index = model.schema.groups.slice(0, gi).reduce((n, x) => n + x.fields.length, 0);
        panels.push([`g${gi}`, `<div class="setup-fields">${g.fields.map((f) => {
          const i = index++;
          const v = values[i] ?? model.initial[i];
          return `<div class="setup-field"><span class="grow">${esc(cfgText(f.label))}${f.type === 'number' && f.unit ? ` (${esc(f.unit)})` : ''}
            ${f.hint ? `<span class="muted small">${esc(cfgText(f.hint))}</span>` : ''}</span>${emulatorConfigControl(f, `setupCfg${i}`, v)}</div>`;
        }).join('')}</div>`]);
      });
    }
    let body = '';
    if (opt.kind === 'builtin' && opt.name) body = `<p class="muted">${esc(t('setup.appPads', { name }))}</p>`;
    else if (opt.kind === 'custom') {
      body = `<div class="setup-pane"><label class="muted">${esc(t('detail.command'))}
        <input type="text" id="setupCommand" value="${esc(setup.command)}" placeholder="${esc(t('detail.commandHint'))}"></label></div>`;
    } else if (opt.kind === 'default') body = `<p class="muted">${esc(t('setup.defaultHint'))}</p>`;
    const note = model && setup.tab?.startsWith('g') ? cfgText(model.schema.note).replaceAll('{name}', name) : '';
    const confirm = opt.id !== emu.selected ? t('setup.use', { name }) : t('app.save');

    $('#setupRoot').innerHTML = `<div class="setup-backdrop"><div class="setup" role="dialog" aria-modal="true" aria-labelledby="setupTitle">
      <div class="setup-head">
        <div class="grow">
          <h2 id="setupTitle">${esc(t('setup.title'))}</h2>
          <span class="muted"><span class="setup-sys">${esc(system.shortname.toUpperCase())}</span>${esc(t('setup.scope', { system: system.name }))}</span>
        </div>
        <button class="setup-close" data-setup-close aria-label="${esc(t('app.close'))}" title="${esc(t('app.close'))}">${icon('close', 20)}</button>
      </div>
      <div class="setup-main">
        <div class="setup-list" role="radiogroup" aria-label="${esc(t('setup.title'))}">
          ${group(t('setup.builtin'), builtins)}${group(t('setup.external'), externals)}${group(t('setup.other'), others)}
        </div>
        <div class="setup-options">
          <div class="setup-options-head">
            <div class="grow"><h3>${esc(t('setup.optionsOf', { name }))}</h3>${headSub ? `<span class="muted small">${esc(headSub)}</span>` : ''}</div>
            ${headActions}
          </div>
          ${tabs.length > 1 ? `<div class="setup-tabs" role="tablist">${tabs.map(([id, label]) => `<button class="setup-tab${id === setup.tab ? ' on' : ''}" role="tab" aria-selected="${id === setup.tab}" data-setup-tab="${id}">${esc(label)}</button>`).join('')}</div>` : ''}
          <div class="setup-body">${panels.map(([id, html]) => `<div class="setup-panel" data-setup-panel="${id}"${id === setup.tab ? '' : ' hidden'}>${html}</div>`).join('')}${body}</div>
          <div class="setup-foot">
            <span class="setup-note">${note ? `${icon('info', 16)} ${esc(note)}` : ''}</span>
            <button class="btn" data-setup-close>${esc(t('app.cancel'))}</button>
            <button class="btn primary" data-setup-confirm>${esc(confirm)}</button>
          </div>
        </div>
      </div>
    </div></div>`;
    const root = $('#setupRoot');
    $('.setup-backdrop', root).onclick = (e) => { if (e.target.classList.contains('setup-backdrop')) closeSetup(); };
    for (const el of $$('[data-setup-close]', root)) el.onclick = closeSetup;
    for (const el of $$('[data-setup-pick]', root)) {
      el.onclick = () => {
        if (setup.pick === el.dataset.setupPick) return;
        setup.pick = el.dataset.setupPick;
        paintSetup().then(() => $(`[data-setup-pick="${CSS.escape(setup?.pick || '')}"]`, root)?.focus());
      };
    }
    for (const el of $$('[data-setup-tab]', root)) {
      el.onclick = () => {
        setup.tab = el.dataset.setupTab;
        for (const tab of $$('[data-setup-tab]', root)) tab.classList.toggle('on', tab === el);
        for (const panel of $$('[data-setup-panel]', root)) panel.hidden = panel.dataset.setupPanel !== setup.tab;
        const noteEl = $('.setup-note', root);
        const text = model && setup.tab.startsWith('g') ? cfgText(model.schema.note).replaceAll('{name}', name) : '';
        noteEl.innerHTML = text ? `${icon('info', 16)} ${esc(text)}` : '';
      };
    }
    // Réglages : valeurs gardées en changeant d'onglet ou d'émulateur, écrites à l'enregistrement.
    for (const el of $$('[id^="setupCfg"]', root)) el.onchange = () => (values[Number(el.id.slice(8))] = el.value);
    $('#setupCommand', root)?.addEventListener('input', (e) => (setup.command = e.target.value));
    $('[data-setup-launch]', root)?.addEventListener('click', () => call(rc.emulators.launch, catalog.id).catch((err) => toast(err.message, { type: 'error' })));
    $('[data-setup-download]', root)?.addEventListener('click', (e) => downloadEmulator(catalog, e.currentTarget));
    $('[data-setup-reset]', root)?.addEventListener('click', () => confirmResetCore(system.id, opt.core));
    if (catalog) bindEmulatorBlock(root, catalog, refreshSetup);
    if (builtinPads) startPads(system, opt.core, setup.game);
    else stopPads();
    $('[data-setup-confirm]', root).onclick = async () => {
      try {
        if (opt.kind === 'custom') await call(rc.launcher.choose, system.id, 'custom', setup.command);
        else if (opt.id !== emu.selected) await call(rc.launcher.choose, system.id, opt.id);
        const changes = model ? emulatorConfigChanges(model, (i) => values[i]) : [];
        if (changes.length) await call(rc.emulators.saveConfig, catalog.id, changes);
        if (opt.id !== emu.selected) toast(t('setup.chosen', { name, system: system.name }));
        else if (changes.length) toast(t('emulator.configSaved', { name }));
      } catch (err) {
        toast(err.message, { type: 'error' });
        return;
      }
      closeSetup();
      if (S.route.name === 'game') renderGame();
      else if (S.route.name === 'games') loadGames();
    };
    if (!root.contains(document.activeElement)) $('.setup-radio.on', root)?.focus();
  }

  /**
   * Procédure Vita3K selon le jeu : .vpk / .zip installés puis démarrés au premier lancement, .pkg
   * installés avec leur licence (zRIF), jeu déjà installé démarré directement.
   */
  function vitaProcedureHtml(vita) {
    const step = (key, vars) => `<li>${esc(t(key, vars))}</li>`;
    const steps = [step('vita.stepFirmware')];
    if (vita.installed) steps.push(step('vita.stepInstalled', { id: vita.titleId }));
    else if (vita.format === 'vpk' || vita.format === 'zip') steps.push(step('vita.stepArchive'));
    else if (vita.format === 'pkg' && !vita.titleId) steps.push(step('vita.stepNoTitleId'));
    else if (vita.format === 'pkg') {
      steps.push(`<li>${esc(t('vita.stepLicense'))}
        <div class="line"><input type="text" id="vitaLicense" class="mono" value="${esc(vita.license || '')}" placeholder="KO5ifR1dQ+eHBl…">
        <button class="btn" id="vitaLicenseSave">${esc(t('vita.licenseSave'))}</button></div>
        ${vita.license ? `<div class="${vita.licenseFromServer ? 'muted' : 'ok'}">${esc(t(vita.licenseFromServer ? 'vita.licenseServer' : 'vita.licenseKnown'))}</div>` : ''}</li>`);
      steps.push(step('vita.stepPkgInstall', { id: vita.titleId }));
    } else steps.push(step('vita.stepFormat', { format: vita.format }));
    return `<div class="vita-steps">
      <h4>${esc(t('vita.title'))}</h4>
      <ol>${steps.join('')}</ol>
      ${vita.appDir ? `<div class="muted small">${esc(t('vita.appDir', { dir: vita.appDir }))}</div>` : ''}
    </div>`;
  }

  function bindEmulatorBlock(root, emu, refresh) {
    const block = $(`[data-emu="${emu.id}"]`, root);
    if (!block) return;
    // Émulateur absent : dernière version installée par RomCloud si possible ; présent : son site.
    for (const b of $$('[data-emu-download]', block)) b.onclick = () => (emu.path ? rc.shell.openExternal(emu.url) : downloadEmulator(emu, b));
    $('[data-emu-browse]', block).onclick = () => locateEmulator(emu);
    $('[data-emu-detect]', block)?.addEventListener('click', (e) => detectEmulators(e.currentTarget));
    $('[data-emu-launch]', block)?.addEventListener('click', async () => {
      try {
        await call(rc.emulators.launch, emu.id);
      } catch (err) {
        toast(err.message, { type: 'error' });
      }
    });
    $('[data-emu-args]', block)?.addEventListener('change', async (e) => {
      await call(rc.emulators.setArgs, emu.id, e.target.value);
      refresh();
    });
    $('[data-emu-check]', block)?.addEventListener('click', (e) => checkEmulatorUpdate(emu, block, e.currentTarget, refresh));
    $('[data-emu-config]', block)?.addEventListener('click', () => showEmulatorConfig(emu));
  }

  /**
   * « Configurer … » : principaux réglages de l'émulateur (emulator-config/emulator-config.json, commun
   * avec Android), lus dans ses fichiers et enregistrés à leur place (emulator_config.rs) ; seuls les
   * réglages changés sont écrits, un réglage absent du fichier reste à la valeur par défaut de
   * l'émulateur tant qu'il n'est pas choisi.
   */
  let emulatorConfigs = null;

  /**
   * Réglages de l'émulateur lus dans ses fichiers : groupes de Windows, réglages à plat, valeur actuelle
   * de chacun (vide : absent du fichier) ; null si l'émulateur n'en a pas.
   */
  async function emulatorConfigModel(emu) {
    emulatorConfigs ??= await fetch('emulator-config/emulator-config.json').then((r) => r.json());
    const current = await call(rc.emulators.config, emu.id);
    const all = emulatorConfigs.schemas[emulatorConfigs.windows[emu.id]];
    if (!all) return null;
    // Réglages et valeurs de Windows seulement (« platforms » absent : toutes les plateformes).
    const here = (x) => !x.platforms || x.platforms.includes('windows');
    const schema = {
      note: all.notes.windows,
      groups: all.groups.map((g) => ({ ...g, fields: g.fields.filter(here).map((f) => (f.options ? { ...f, options: f.options.filter(here) } : f)) })),
    };
    const fields = schema.groups.flatMap((g) => g.fields);
    const raw = (f) => current.files?.[f.file]?.values?.[`${f.section}/${f.key}`];
    // Valeur du fichier ramenée à celle d'une option (Dolphin écrit « 0x00000004 » pour 4).
    const valueOf = (f) => {
      const v = raw(f);
      if (v == null) return '';
      if (f.type === 'bool') return String(v).toLowerCase() === String(f.on).toLowerCase() ? f.on : f.off;
      if (f.type === 'select') {
        const hit = f.options.find((o) => o.value === v || (o.value !== '' && !Number.isNaN(Number(v)) && Number(o.value) === Number(v)));
        return hit ? hit.value : v;
      }
      return Number.isNaN(Number(v)) ? v : String(Number(v));
    };
    return { current, schema, fields, initial: fields.map(valueOf), missing: Object.values(current.files || {}).some((f) => !f.exists) };
  }

  /** Texte d'un réglage, traduit (chaîne, ou { fr, en… }). */
  const cfgText = (l) => (l == null || typeof l === 'string' ? l || '' : l[window.I18N.language] || l.en);

  /** Champ d'un réglage de l'émulateur (valeur [v], vide : celle de l'émulateur par défaut). */
  function emulatorConfigControl(f, id, v) {
    const unset = t('emulator.configDefault');
    if (f.type === 'bool') {
      const options = [['', unset], [f.on, t('emulator.configOn')], [f.off, t('emulator.configOff')]];
      return `<select id="${id}">${options.map(([value, label]) => `<option value="${esc(value)}"${v === value ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
    }
    if (f.type === 'number') return `<input type="number" id="${id}" min="${f.min}" max="${f.max}" value="${esc(v)}" placeholder="${esc(unset)}">`;
    const known = v === '' || f.options.some((o) => o.value === v);
    const options = [{ value: '', label: unset }, ...f.options, ...(known ? [] : [{ value: v, label: t('emulator.configOther', { value: v }) }])];
    return `<select id="${id}">${options.map((o) => `<option value="${esc(o.value)}"${v === o.value ? ' selected' : ''}>${esc(cfgText(o.label))}</option>`).join('')}</select>`;
  }

  /** Réglages changés ([value(i)] : valeur choisie du réglage i), prêts pour rc.emulators.saveConfig. */
  function emulatorConfigChanges(model, value) {
    const changes = [];
    model.fields.forEach((f, i) => {
      let v = String(value(i) ?? '').trim();
      if (v === '' || v === model.initial[i]) return;
      if (f.type === 'number') {
        const n = Math.round(Number(v));
        if (Number.isNaN(n)) return;
        v = String(Math.min(f.max, Math.max(f.min, n)));
      }
      changes.push({ file: f.file, section: f.section, key: f.key, value: v });
    });
    return changes;
  }

  async function showEmulatorConfig(emu) {
    let model;
    try {
      model = await emulatorConfigModel(emu);
    } catch (err) {
      toast(err.message, { type: 'error' });
      return;
    }
    if (!model) return;
    const { schema, current, missing } = model;
    const tr = cfgText;
    const control = (f, i) => {
      const hint = f.hint ? `<span class="muted small">${esc(tr(f.hint))}</span>` : '';
      return `<label>${esc(tr(f.label))}${f.type === 'number' && f.unit ? ` (${esc(f.unit)})` : ''}${emulatorConfigControl(f, `emuCfg${i}`, model.initial[i])}${hint}</label>`;
    };
    let index = 0;
    const groups = schema.groups.map((g) => `<h4>${esc(tr(g.title))}</h4><div class="emu-config-grid">${g.fields.map((f) => control(f, index++)).join('')}</div>`).join('');
    const root = modal({
      title: t('emulator.configTitle', { name: emu.name }),
      body: `<p class="muted small">${esc(tr(schema.note).replaceAll('{name}', emu.name))}</p>
        ${missing ? `<p class="muted small">${esc(t('emulator.configNoFile', { name: emu.name }))}</p>` : ''}
        <div class="emu-config">${groups}</div>
        <p class="muted small mono">${esc(current.dir)}</p>`,
      buttons: [
        { label: t('detail.showInFolder'), left: true, keepOpen: true, onClick: () => {
          const file = Object.keys(current.files || {}).find((name) => current.files[name].exists);
          rc.shell.showItem(file ? `${current.dir}\\${file}` : current.dir);
        } },
        { label: t('app.cancel'), kind: 'ghost' },
        {
          label: t('app.save'),
          kind: 'primary',
          keepOpen: true,
          onClick: async (close) => {
            const changes = emulatorConfigChanges(model, (i) => $(`#emuCfg${i}`, root).value);
            if (!changes.length) return close();
            try {
              await call(rc.emulators.saveConfig, emu.id, changes);
              close();
              toast(t('emulator.configSaved', { name: emu.name }));
            } catch (err) {
              toast(err.message, { type: 'error' });
            }
          },
        },
      ],
    });
    $('.modal', root).classList.add('wide');
  }

  /**
   * Dernière version de l'émulateur (Eden) : comparée à celle installée, avec un bouton pour
   * l'installer (même variante que l'actuelle, dans son dossier).
   */
  async function checkEmulatorUpdate(emu, block, button, refresh) {
    const box = $('[data-emu-update]', block);
    button.disabled = true;
    box.innerHTML = `<span class="muted">${esc(t('emulator.checking'))}</span>`;
    try {
      const u = await waitServerCopy(emu, await call(rc.emulators.checkUpdate, emu.id), (text) => {
        box.innerHTML = `<span class="muted">${esc(text)}</span>`;
      });
      const installed = u.installed ? t('emulator.installedVersion', { version: u.installed, variant: u.variant }) : t('emulator.notInstalledVersion');
      const status = !u.asset ? t('emulator.noBuild') : u.updateAvailable ? t(u.installed ? 'emulator.updateAvailable' : 'emulator.installAvailable', { version: u.latest }) : t('emulator.upToDate');
      box.innerHTML = `<div class="${u.updateAvailable ? 'good' : 'muted'}">${esc(installed)} · ${esc(t('emulator.latestVersion', { version: u.latest }))} — ${esc(status)}</div>
        ${u.updateAvailable ? `<div class="line"><button class="btn primary" data-emu-install>${icon('cloud', 18)} ${esc(t(u.installed ? 'emulator.updateTo' : 'emulator.installVersion', { version: u.latest }))}</button>
          <span class="muted small">${esc(t('emulator.installHint', { file: u.asset, dir: u.dir }))}</span></div>` : ''}`;
      $('[data-emu-install]', box)?.addEventListener('click', async (e) => {
        const install = e.currentTarget;
        install.disabled = true;
        install.textContent = t('emulator.installing');
        try {
          const done = await call(rc.emulators.update, emu.id);
          toast(t('emulator.installed', { name: emu.name, version: done.installed || done.latest }));
          refresh();
        } catch (err) {
          toast(err.message, { type: 'error' });
          install.disabled = false;
          install.textContent = t(u.installed ? 'emulator.updateTo' : 'emulator.installVersion', { version: u.latest });
        }
      });
    } catch (err) {
      box.innerHTML = `<div class="bad">${esc(err.message)}</div>`;
    } finally {
      button.disabled = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Manettes du moteur intégré (fiche du jeu) : romcloud-player sans fenêtre (pads.rs) donne les
  // manettes des joueurs, les boutons de la console et, pour chacun, l'élément de la manette qui le
  // commande ; mêmes réglages que le menu du jeu (« Joueurs des manettes », « Configurer la manette »).
  // ---------------------------------------------------------------------------

  // Illustrations des manettes (pads/<nom>.webp, desktop/native/player/pads/generate_pads.py), manette de chaque console.
  const CONSOLE_PADS = {
    nes: 'nes', fds: 'famicom', snes: 'snes', snesmsu1: 'snes', satellaview: 'snes', n64: 'n64', gc: 'gamecube', ngc: 'gamecube',
    wii: 'wii', psx: 'psx', ps2: 'ps2', genesis: 'genesis', genesismsu: 'genesis', segacd: 'genesis', sega32x: 'genesis',
    pico: 'genesis', master: 'master', sg1000: 'master', gamegear: 'gamegear', saturn: 'saturn', stv: 'saturn', dreamcast: 'dreamcast', naomi: 'dreamcast',
    atomiswave: 'dreamcast', tg16: 'pcengine', tgcd: 'pcengine', supergrafx: 'pcengine', neogeo: 'neogeo', neogeocd: 'neogeo',
    atari2600: 'atari2600', gb: 'gameboy', gbc: 'gameboy', megaduck: 'gameboy', gw: 'gameboy', pokemini: 'gameboy',
    supervision: 'gameboy', gba: 'gba', psp: 'psp', pspminis: 'psp', ngp: 'ngp', ngpc: 'ngp', cps1: 'cps', cps2: 'cps',
    cps3: 'cps', fbneo: 'arcade', mame: 'arcade', gx4000: 'gx4000', atari7800: 'atari7800', lynx: 'lynx',
  };
  const consolePadImage = (system) => {
    const name = CONSOLE_PADS[(system.shortname || '').toLowerCase()] || CONSOLE_PADS[system.id];
    return name ? `pads/${name}.webp` : null;
  };

  /** Manette branchée (type donné par SDL, nom) : son image et la famille des noms de ses boutons. */
  function controllerOf(pad) {
    const kind = pad.kind || '';
    if (/^ps[345]$/.test(kind)) return { image: kind, family: 'ps' };
    if (kind.startsWith('switch') || kind.startsWith('joycon')) return { image: 'joycon', family: 'nintendo' };
    if (kind === 'xbox360') return { image: 'xbox360', family: 'xbox' };
    if (kind === 'xboxone') return { image: /series/i.test(pad.name || '') ? 'xboxseries' : 'xboxone', family: 'xbox' };
    return { image: 'xboxseries', family: 'xbox' };
  }

  /** Image d'un joueur : manette de la console du jeu, sinon celle qui est branchée. */
  const playerPadImage = (pad) => consolePadImage(S.pads.system) || `pads/${controllerOf(pad).image}.webp`;

  // Éléments de SDL (position sur la manette : « a » = bouton du bas) -> nom sur chaque famille.
  const PAD_BUTTON_NAMES = {
    xbox: { a: 'A', b: 'B', x: 'X', y: 'Y', leftshoulder: 'LB', rightshoulder: 'RB', lefttrigger: 'LT', righttrigger: 'RT', leftstick: 'LS', rightstick: 'RS', start: 'Menu', back: 'View', guide: 'Xbox' },
    ps: { a: '✕', b: '○', x: '□', y: '△', leftshoulder: 'L1', rightshoulder: 'R1', lefttrigger: 'L2', righttrigger: 'R2', leftstick: 'L3', rightstick: 'R3', start: 'Options', back: 'Share', guide: 'PS' },
    nintendo: { a: 'B', b: 'A', x: 'Y', y: 'X', leftshoulder: 'L', rightshoulder: 'R', lefttrigger: 'ZL', righttrigger: 'ZR', leftstick: 'L3', rightstick: 'R3', start: '+', back: '−', guide: 'Home' },
  };

  /** Nom de l'élément de la manette (« a », « dpup », « +rightx », source brute « b7 »…) pour sa famille. */
  function padElementLabel(element, family) {
    if (!element) return '—';
    const arrows = { up: '↑', down: '↓', left: '←', right: '→' };
    let m = /^dp(up|down|left|right)$/.exec(element);
    if (m) return t('pads.dpad', { dir: arrows[m[1]] });
    m = /^([+-]?)(left|right)([xy])$/.exec(element);
    if (m) {
      const dir = !m[1] ? (m[3] === 'x' ? '↔' : '↕') : m[3] === 'x' ? (m[1] === '+' ? '→' : '←') : m[1] === '+' ? '↓' : '↑';
      return t(m[2] === 'left' ? 'pads.leftStick' : 'pads.rightStick', { dir });
    }
    m = /^b(\d+)$/.exec(element);
    if (m) return t('pads.button', { n: Number(m[1]) + 1 });
    m = /^h\d+\.(\d+)$/.exec(element);
    if (m) return t('pads.dpad', { dir: { 1: '↑', 2: '→', 4: '↓', 8: '←' }[m[1]] || '?' });
    m = /^([+-]?)a(\d+)~?$/.exec(element);
    if (m) return `${t('pads.axis', { n: Number(m[2]) + 1 })}${m[1] ? ` ${m[1]}` : ''}`;
    return (PAD_BUTTON_NAMES[family] || PAD_BUTTON_NAMES.xbox)[element] || element;
  }

  /**
   * Service des manettes pour le système du jeu (relancé seulement si le système, le cœur ou le jeu
   * change) ; [game] : profil de manettes propre à ce jeu proposé.
   */
  function startPads(system, core, game = null, { playersOnly = false } = {}) {
    const key = `${system.id}|${core}|${game?.fileName || ''}|${playersOnly}`;
    if (S.pads.key !== key) {
      S.pads = { key, system, core, game, gameProfile: false, playersOnly, steps: [], pads: [], wizard: null, order: null, shown: null, error: null };
      if (game) {
        call(rc.pads.gameProfile, system.id, game.fileName).then((on) => {
          if (S.pads.key !== key) return;
          S.pads.gameProfile = on;
          paintPads();
        }).catch(() => {});
      }
      call(rc.pads.start, system, core, game?.fileName || '').catch((err) => {
        S.pads.error = err.message;
        paintPads();
      });
    }
    paintPads();
  }

  /** Arrête le service ; celui de la fenêtre des joueurs (menu rapide) seulement à sa fermeture ([force]). */
  function stopPads(force = false) {
    if (!S.pads.key || (S.pads.playersOnly && !force)) return;
    S.pads = { key: null };
    document.body.classList.remove('pad-capture');
    rc.pads.stop();
  }

  function paintPads() {
    const box = $('#padsBox');
    const p = S.pads;
    if (!box || !p.key) return;
    const connected = p.pads.filter((x) => x.name);
    const shown = connected.find((x) => x.port === p.shown) || connected[0];
    const family = shown ? controllerOf(shown).family : 'xbox';
    const image = consolePadImage(p.system);
    const player = (port) => {
      const pad = p.pads.find((x) => x.port === port) || { port };
      // Manette de la console du jeu (sinon celle branchée) ; joueur 1 sans manette : le clavier.
      const tile = pad.name ? playerPadImage(pad) : port === 0 ? 'pads/keyboard.webp' : null;
      const name = pad.name || (port === 0 ? t('pads.keyboard') : pad.saved ? t('pads.unplugged') : t('pads.none'));
      return `<div class="pad-player${tile ? '' : ' empty'}">
        <div class="pad-tile">${tile ? `<img src="${tile}" alt="">` : icon('pad', 32)}</div>
        <strong>${esc(t('pads.player', { n: port + 1 }))}</strong><span class="muted small">${esc(name)}</span>
        ${pad.name ? `<button class="btn ghost small pad-identify" data-pad-identify="${port}" title="${esc(t('pads.identifyHint'))}">${esc(t('pads.identify'))}</button>` : ''}</div>`;
    };
    const bindIdentify = () => {
      for (const el of $$('[data-pad-identify]', box)) el.onclick = () => call(rc.pads.command, `identify ${el.dataset.padIdentify}`).catch(() => {});
    };
    // Fenêtre des joueurs (menu rapide) : joueurs et leur ordre seulement.
    if (p.playersOnly) {
      box.innerHTML = `${p.error ? `<p class="bad">${esc(p.error)}</p>` : ''}
        <div class="pad-players">${[0, 1, 2, 3].map(player).join('')}</div>
        <div class="line"><button class="btn primary" id="padOrderBtn"${connected.length ? '' : ' disabled'}>${icon('group', 18)} ${esc(t('pads.order'))}</button></div>
        <p class="muted small">${esc(t('pads.playersHint'))}</p>`;
      $('#padOrderBtn', box).onclick = openPadOrder;
      bindIdentify();
      return;
    }
    const gameRow = p.game ? `<div class="set-card rows pad-game">${settingRow(t('pads.gameProfile', { title: p.game.title }), t('pads.gameProfileHint'), switchHtml('padGameProfile', Boolean(p.gameProfile), t('pads.gameProfile', { title: p.game.title })))}</div>` : '';
    box.innerHTML = `<h3>${esc(t('pads.title'))}</h3>
      ${p.error ? `<p class="bad">${esc(p.error)}</p>` : ''}
      <div class="pad-players">${[0, 1, 2, 3].map(player).join('')}</div>
      <div class="line"><button class="btn" id="padOrderBtn"${connected.length ? '' : ' disabled'}>${icon('group', 18)} ${esc(t('pads.order'))}</button></div>
      <div class="pad-layout">
        ${image ? `<div class="pad-tile big"><img src="${image}" alt="${esc(p.system.name)}"></div>` : ''}
        <div class="grow">
          ${connected.length > 1 ? `<div class="line">${connected.map((x) => `<button class="chip${x === shown ? ' selected' : ''}" data-pad-shown="${x.port}">${esc(t('pads.player', { n: x.port + 1 }))}</button>`).join('')}</div>` : ''}
          ${connected.length ? `<table class="pad-binds"><tr><th>${esc(p.system.name)}</th><th>${esc(shown.name)}</th></tr>
            ${p.steps.map((label, i) => `<tr><td>${esc(label)}</td><td>${esc(padElementLabel(shown.elements?.[i], family))}</td></tr>`).join('')}</table>`
            : `<p class="muted">${esc(t('pads.noPad'))}</p>`}
        </div>
      </div>
      <div class="line"><button class="btn" id="padConfigBtn"${connected.length ? '' : ' disabled'}>${icon('pad', 18)} ${esc(t('pads.configure'))}</button></div>
      ${gameRow}
      <p class="muted small">${esc(p.gameProfile ? t('pads.hintGame', { title: p.game.title }) : t('pads.hint', { system: p.system.name }))}</p>`;
    bindIdentify();
    const profile = $('#padGameProfile', box);
    if (profile) {
      profile.onclick = async () => {
        try {
          await call(rc.pads.setGameProfile, p.system.id, p.game.fileName, !p.gameProfile);
        } catch (err) {
          toast(err.message, { type: 'error' });
          return;
        }
        // Service relancé sur le bon profil (système ou jeu).
        S.pads.key = null;
        startPads(p.system, p.core, p.game);
        $('#padGameProfile')?.focus();
      };
    }
    for (const el of $$('[data-pad-shown]', box)) {
      el.onclick = () => {
        p.shown = Number(el.dataset.padShown);
        paintPads();
      };
    }
    $('#padOrderBtn', box).onclick = openPadOrder;
    $('#padConfigBtn', box).onclick = openPadWizard;
  }

  /** Fenêtre de la page qui lit les manettes : navigation à la manette suspendue, rétablie à sa fermeture. */
  function padCaptureModal(options, onClosed) {
    document.body.classList.add('pad-capture');
    const root = modal(options);
    const dialog = $('.modal', root);
    if (options.wide) dialog.classList.add('wide');
    const observer = new MutationObserver(() => {
      if (dialog.isConnected) return;
      observer.disconnect();
      document.body.classList.remove('pad-capture');
      onClosed?.();
    });
    observer.observe(root, { childList: true });
    return root;
  }

  function closePadModal() {
    if ($('#padOrderBody') || $('#padWizardBody')) $('#modalRoot').innerHTML = '';
  }

  /** Joueurs des manettes : chaque joueur appuie à son tour sur un bouton de sa manette. */
  function openPadOrder() {
    S.pads.order = [];
    padCaptureModal({
      title: t('pads.orderTitle'),
      body: '<div id="padOrderBody"></div>',
      buttons: [
        { label: t('app.cancel'), kind: 'ghost', left: true },
        { label: t('pads.orderDone'), kind: 'primary', onClick: () => savePadOrder() },
      ],
    }, () => {
      S.pads.order = null;
      if (S.pads.playersOnly) openPlayersModal();
    });
    paintPadModal();
  }

  /**
   * Joueurs des manettes depuis le menu rapide (sans jeu) : quelle manette est le joueur 1, 2…,
   * reconnaissable par sa vibration et sa lumière ; mêmes réglages que le moteur intégré.
   */
  function openPlayersModal() {
    const system = S.systems.find((s) => String(s.shortname || s.id).toLowerCase() === 'snes') || S.systems[0];
    if (!system) return toast(t('pads.noSystem'), { type: 'error' });
    if (!S.pads.playersOnly) {
      stopPads(true);
      startPads(system, '', null, { playersOnly: true });
    }
    const root = modal({ title: t('pads.playersTitle'), body: '<div id="padsBox" class="players-box"></div>', buttons: [{ label: t('app.close'), kind: 'ghost' }] });
    const dialog = $('.modal', root);
    dialog.classList.add('wide');
    const observer = new MutationObserver(() => {
      if (dialog.isConnected) return;
      observer.disconnect();
      // Choix de l'ordre ouvert par-dessus : le service continue.
      if (!$('#padOrderBody')) stopPads(true);
    });
    observer.observe(root, { childList: true });
    paintPads();
    ($('#padOrderBtn:not([disabled])', root) || $('.foot .btn', root))?.focus();
  }

  function savePadOrder() {
    const order = S.pads.order || [];
    if (!order.length) return;
    call(rc.pads.command, `order ${order.join(',')}`);
    toast(t('pads.orderSaved'));
  }

  function onPadPress(e) {
    const p = S.pads;
    if (!p.order || !$('#padOrderBody') || p.order.includes(e.port)) return;
    p.order.push(e.port);
    // Toutes les manettes branchées ont un joueur : enregistré.
    if (p.order.length >= p.pads.filter((x) => x.name).length) {
      savePadOrder();
      closePadModal();
      return;
    }
    paintPadModal();
  }

  /** Configuration d'une manette, étape par étape, comme dans le menu du jeu. */
  function openPadWizard() {
    S.pads.wizard = { device: '', step: 0, message: '', assigned: [] };
    call(rc.pads.command, 'config');
    padCaptureModal({
      title: t('pads.configTitle'),
      wide: true,
      body: '<div id="padWizardBody"></div>',
      buttons: [
        { label: t('app.cancel'), kind: 'ghost', left: true, keepOpen: true, onClick: () => call(rc.pads.command, 'cancel') },
        { label: t('pads.reset'), keepOpen: true, onClick: () => call(rc.pads.command, 'reset') },
        { label: t('pads.skip'), kind: 'primary', keepOpen: true, onClick: () => call(rc.pads.command, 'skip') },
      ],
    }, () => {
      if (S.pads.wizard) call(rc.pads.command, 'cancel');
    });
    paintPadModal();
  }

  /**
   * Illustration de la manette de la console pendant sa configuration (comme dans le menu du jeu) :
   * repère de la couleur de l'application sur le bouton demandé, vert sur ceux déjà attribués,
   * discret sur les autres ; vide sans illustration ou sans repère.
   */
  function padArt(p, w) {
    if (!p.art || !p.spots?.some(Boolean)) return '';
    const circles = p.spots.map((spot, i) => {
      if (!spot) return '';
      const [x, y, r] = spot;
      if (w.device && i === w.step) return `<circle class="current" cx="${x}" cy="${y}" r="${r + 1.5}"/><circle class="ring" cx="${x}" cy="${y}" r="${r + 3}"/>`;
      return `<circle class="${w.assigned[i] ? 'done' : 'idle'}" cx="${x}" cy="${y}" r="${r + 1.5}"/>`;
    }).join('');
    // Partie de l'image où est la manette (sans le fond autour), comme le moteur.
    return `<svg class="pad-art" viewBox="10 55 271 190"><image href="pads/${esc(p.art)}.webp" width="291" height="306"/>${circles}</svg>`;
  }

  function paintPadModal() {
    const p = S.pads;
    const order = $('#padOrderBody');
    if (order && p.order) {
      const next = p.order.length;
      order.innerHTML = `<p class="pad-prompt">${esc(t('pads.orderPrompt', { n: next + 1 }))}</p>
        <div class="pad-players">${[0, 1, 2, 3].map((n) => {
          const pad = p.pads.find((x) => x.port === p.order[n]);
          return `<div class="pad-player${pad ? '' : ' empty'}${n === next ? ' current' : ''}">
            <div class="pad-tile">${pad ? `<img src="${playerPadImage(pad)}" alt="">` : icon('pad', 32)}</div>
            <strong>${esc(t('pads.player', { n: n + 1 }))}</strong><span class="muted small">${esc(pad?.name || '…')}</span></div>`;
        }).join('')}</div>`;
    }
    const wizard = $('#padWizardBody');
    const w = p.wizard;
    if (!wizard || !w) return;
    const image = consolePadImage(p.system);
    const current = p.steps[w.step];
    const art = padArt(p, w);
    wizard.innerHTML = `<div class="pad-wizard${art ? ' with-art' : ''}">
        ${art || (image ? `<div class="pad-tile big"><img src="${image}" alt=""></div>` : '')}
        <div class="grow">
          <p class="pad-prompt">${esc(w.device ? t('pads.press', { button: current || '' }) : t('pads.pressAny'))}</p>
          ${w.device ? `<p class="muted small">${esc(t('pads.configuring', { name: w.device }))}</p>` : ''}
          ${w.message ? `<p class="bad">${esc(w.message)}</p>` : ''}
          <ol class="pad-steps">${p.steps.map((label, i) => `<li class="${i === w.step && w.device ? 'current' : ''}${w.assigned[i] ? ' done' : ''}">
            <span>${esc(label)}</span><span class="muted">${esc(w.assigned[i] || '')}</span></li>`).join('')}</ol>
        </div>
      </div>
      <p class="muted small">${esc(t('pads.wizardHint', { system: p.system.name }))}</p>`;
    // Passer et Par défaut : une fois la manette choisie.
    const buttons = $$('#modalRoot .foot .btn');
    for (const b of buttons.slice(1)) b.disabled = !w.device;
  }

  // ---------------------------------------------------------------------------
  // Paramètres
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Stockage : place occupée par système et par catégorie (clic sur la barre du disque)
  // ---------------------------------------------------------------------------

  /** Catégories de la page du stockage, dans l'ordre des barres et de la légende, et leur couleur. */
  const STORAGE_KINDS = [
    ['games', '#9d95ff'],
    ['emulators', '#3fb6e8'],
    ['bios', '#f2b84b'],
    ['drivers', '#ff7ab8'],
    ['saves', '#2eb872'],
  ];
  const storageTotal = (sizes) => STORAGE_KINDS.reduce((n, [k]) => n + (sizes[k] || 0), 0);

  /** Segments d'une barre : part de chaque catégorie de [sizes] sur [scale] octets. */
  function storageSegments(sizes, scale) {
    return STORAGE_KINDS.filter(([k]) => sizes[k] > 0).map(([k, color]) => {
      const width = scale ? (sizes[k] / scale) * 100 : 0;
      return `<div class="seg" style="width:${width.toFixed(3)}%;background:${color}" title="${esc(`${t(`storage.kind.${k}`)} · ${formatSize(sizes[k])}`)}"></div>`;
    }).join('');
  }

  async function renderStorage() {
    setTopbar({ title: t('storage.title'), right: settingsBtn() });
    const main = $('#main');
    if (!S.storage) main.innerHTML = `<div class="centered"><p>${esc(t('app.loading'))}</p></div>`;
    try {
      S.storage = await call(rc.storage.details, S.systems);
    } catch (err) {
      if (S.route.name === 'storage') main.innerHTML = `<div class="centered"><p>${esc(err.message)}</p></div>`;
      return;
    }
    if (S.route.name !== 'storage') return;
    const { disk } = S.storage;
    const { rows, sums } = storageRows(S.storage.systems);
    const romcloud = storageTotal(sums);
    // Partition du dossier RomCloud : données de RomCloud par catégorie, autres fichiers, espace libre.
    const summary = disk ? `<div class="storage-summary">
        <div class="storage-bar big">${storageSegments(sums, disk.total)}<div class="seg other" style="width:${(Math.max(0, disk.total - disk.free - romcloud) / disk.total * 100).toFixed(3)}%" title="${esc(t('storage.other'))}"></div></div>
        <div class="muted small">${esc(t('storage.summary', { used: formatSize(romcloud), free: formatSize(disk.free), total: formatSize(disk.total), dir: S.settings.rootDir }))}</div>
      </div>` : '';
    main.innerHTML = `<div class="page storage-page">${summary}${storageListHtml(rows, sums, disk)}</div>`;
    bindStorageClear(main, rows);
  }

  /** Données de RomCloud par système (les plus gros d'abord) et totaux par catégorie. */
  function storageRows(details) {
    const rows = Object.entries(details)
      .map(([id, sizes]) => ({ id, sizes, total: storageTotal(sizes), system: systemById(id) }))
      .filter((r) => r.total > 0)
      .sort((a, b) => b.total - a.total);
    const sums = Object.fromEntries(STORAGE_KINDS.map(([k]) => [k, rows.reduce((n, r) => n + (r.sizes[k] || 0), 0)]));
    return { rows, sums };
  }

  /** Liste par système (barre par catégorie, bouton de suppression) et légende. */
  function storageListHtml(rows, sums, disk) {
    const max = rows[0]?.total || 0;
    const legend = `<div class="storage-legend">${STORAGE_KINDS.map(([k, color]) => `<span><i style="background:${color}"></i>${esc(t(`storage.kind.${k}`))} <span class="muted">${esc(formatSize(sums[k]))}</span></span>`).join('')}
      ${disk ? `<span><i class="other"></i>${esc(t('storage.other'))}</span><span><i class="free"></i>${esc(t('storage.free'))} <span class="muted">${esc(formatSize(disk.free))}</span></span>` : ''}</div>`;
    return `${rows.length ? `<div class="storage-list">${rows.map((r) => `<div class="storage-row">
          <div class="name"><strong>${esc(r.system?.name || r.id)}</strong><span class="muted small">${esc(formatSize(r.total))}</span></div>
          <div class="storage-bar">${storageSegments(r.sizes, max)}</div>
          <button class="icon-btn danger" data-clear="${esc(r.id)}" title="${esc(t('storage.clear'))}">${icon('trash')}</button>
        </div>`).join('')}</div>` : `<p class="muted">${esc(t('storage.empty'))}</p>`}
      ${legend}`;
  }

  function bindStorageClear(root, rows) {
    for (const el of $$('[data-clear]', root)) {
      const row = rows.find((r) => r.id === el.dataset.clear);
      el.onclick = () => confirmClearSystem(row);
    }
  }

  /** Détail du stockage sous la section Stockage des paramètres, chargé après l'affichage. */
  async function fillSettingsStorage() {
    try {
      S.storage = await call(rc.storage.details, S.systems);
    } catch (err) {
      const box = $('#storageDetails');
      if (box) box.innerHTML = `<p class="muted">${esc(err.message)}</p>`;
      return;
    }
    const box = $('#storageDetails');
    if (!box || S.route.name !== 'settings') return;
    const { rows, sums } = storageRows(S.storage.systems);
    box.innerHTML = storageListHtml(rows, sums, S.storage.disk);
    bindStorageClear(box, rows);
  }

  /** Suppression des données d'un système : catégories cochées (sauvegardes décochées par défaut). */
  function confirmClearSystem(row) {
    const system = row.system || { id: row.id, folder: row.id };
    const kinds = STORAGE_KINDS.filter(([k]) => row.sizes[k] > 0);
    const root = modal({
      title: t('storage.clearTitle', { name: system.name || row.id }),
      body: `<p>${esc(t('storage.clearText'))}</p><div class="storage-kinds">${kinds.map(([k, color]) => `<label class="check">
          <input type="checkbox" data-kind="${k}"${k === 'saves' ? '' : ' checked'}><i style="background:${color}"></i>
          ${esc(t(`storage.kind.${k}`))} <span class="muted">${esc(formatSize(row.sizes[k]))}</span></label>`).join('')}</div>
        <p class="muted small">${esc(t('storage.clearHint'))}</p>`,
      buttons: [
        { label: t('app.cancel'), kind: 'ghost' },
        {
          label: t('storage.clearButton'),
          kind: 'danger',
          keepOpen: true,
          onClick: async (close) => {
            const chosen = $$('[data-kind]:checked', root).map((el) => el.dataset.kind);
            if (!chosen.length) return;
            close();
            try {
              const freed = await call(rc.storage.clear, system, chosen, S.systems);
              toast(t('storage.cleared', { size: formatSize(freed), name: system.name || row.id }));
            } catch (err) {
              toast(err.message, { type: 'error' });
            }
            await refreshDownloaded();
            loadUsage();
            loadLocalGames();
            if (S.route.name === 'storage') renderStorage();
            else if (S.route.name === 'settings') renderSettings();
          },
        },
      ],
    });
  }

  // Sections des paramètres (colonne de gauche) ; Mode console seulement là où il est possible.
  const SETTINGS_SECTIONS = ['server', 'display', 'storage', 'emulators', 'keyboard', 'twitch', 'youtube', 'console', 'sound', 'wifi', 'bluetooth', 'screens', 'winupdate', 'about'];

  /** Interrupteur (rôle switch) : piste colorée et pastille à droite quand il est actif. */
  const switchHtml = (id, on, label, disabled = false) => `<button class="switch" role="switch" id="${id}" aria-checked="${on}" aria-label="${esc(label)}"${disabled ? ' disabled' : ''}><span></span></button>`;

  /** Ligne d'un réglage : titre, explication, et la commande à droite. */
  const settingRow = (title, hint, control) => `<div class="set-row"><div class="grow"><span class="name">${esc(title)}</span>${hint ? `<span class="hint">${esc(hint)}</span>` : ''}</div>${control}</div>`;

  /** Choix en segments (Par nom / Par note, langues). */
  const segmentHtml = (attr, options, current) => `<div class="segment">${options.map(([v, label]) => `<button data-${attr}="${v}" aria-pressed="${v === current}" class="${v === current ? 'on' : ''}">${esc(label)}</button>`).join('')}</div>`;

  /** Place occupée par système (les 4 plus gros, puis « Autres ») : barre et légende. */
  function storageUsageHtml() {
    const colors = ['var(--accent)', '#7ee2a8', '#ffb224', '#5eb0ef', '#8a8a96'];
    const list = Object.entries(S.usage.systems || {}).filter(([, n]) => n > 0).sort((x, y) => y[1] - x[1]);
    const used = list.reduce((n, [, v]) => n + v, 0);
    const items = list.slice(0, 4).map(([id, size]) => ({ name: systemById(id)?.name || id, size }));
    const rest = list.slice(4).reduce((n, [, v]) => n + v, 0);
    if (rest) items.push({ name: t('settings.others'), size: rest });
    const disk = S.usage.disk;
    return `<div class="set-usage">
      <div class="line between"><span>${esc(t('settings.used'))} <b>${esc(formatSize(used))}</b></span>${disk ? `<span>${esc(t('settings.freeSpace', { size: formatSize(disk.free) }))}</span>` : ''}</div>
      <div class="set-bar">${items.map((x, i) => `<div style="width:${used ? ((x.size / used) * 100).toFixed(2) : 0}%;background:${colors[i]}"></div>`).join('')}</div>
      ${items.length ? `<div class="set-legend">${items.map((x, i) => `<div><i style="background:${colors[i]}"></i><span class="grow">${esc(x.name)}</span><span class="muted">${esc(formatSize(x.size))}</span></div>`).join('')}</div>` : ''}
    </div>`;
  }

  async function renderSettings() {
    const s = S.settings;
    // Mode console : console seulement là où il est possible, Mise à jour Windows seulement en mode console.
    const sections = SETTINGS_SECTIONS.filter((id) => (id !== 'console' || S.shell.available) && ((id !== 'winupdate' && !DEVICE_SECTIONS.includes(id)) || S.shell.active));
    const section = sections.includes(S.settingsSection) ? S.settingsSection : 'server';
    const [version, emulators, keys] = await Promise.all([
      call(rc.app.version),
      section === 'emulators' ? call(rc.emulators.list) : [],
      section === 'keyboard' ? call(rc.keyboard.layout) : null,
      // Place occupée par système et espace libre, relus à l'ouverture du stockage.
      section === 'storage' ? loadUsage() : null,
    ]);
    if (S.route.name !== 'settings') return;
    // Nom des systèmes du serveur quand ils existent, sinon l'identifiant court.
    const systemLabel = (id) => S.systems.find((x) => x.shortname === id || x.id === id)?.name;
    setTopbar({ title: '', right: settingsBtn() });
    document.body.classList.add('settings-screen');
    const langs = [['system', t('settings.system')], ['fr', 'Français'], ['en', 'English']];
    const title = (id) => t(`settings.section.${id}`);
    const panels = {
      server: `<div class="set-card">
          <label class="set-field">${esc(t('settings.serverUrl'))}<input type="text" id="serverUrl" value="${esc(s.serverUrl)}"></label>
          <label class="set-field">${esc(t('settings.apiKey'))}<input type="password" id="apiKey" value="${esc(s.apiKey)}"></label>
          <div class="line"><button class="btn primary" id="testBtn">${esc(t('settings.test'))}</button><button class="btn" id="saveBtn">${esc(t('app.save'))}</button><span id="testResult" class="muted"></span></div>
        </div>
        <div class="set-card rows">${settingRow(t('settings.autoUploadStates'), t('settings.autoUploadStatesHint'), switchHtml('autoUploadStates', s.autoUploadStates !== false, t('settings.autoUploadStates')))}</div>`,
      display: `<div class="set-card rows">
          ${settingRow(t('settings.hideUnidentified'), t('settings.hideUnidentifiedHint'), switchHtml('hideUnidentified', Boolean(s.hideUnidentified), t('settings.hideUnidentified')))}
          ${settingRow(t('settings.gameOrder'), t('settings.gameOrderHint'), segmentHtml('order', [['name', t('settings.order.name')], ['rating', t('settings.order.rating')]], s.gameOrder || 'name'))}
          ${settingRow(t('settings.language'), '', segmentHtml('lang', langs, s.language))}
          ${settingRow(t('settings.navSounds'), t('settings.navSoundsHint'), switchHtml('navSounds', s.navSounds !== false, t('settings.navSounds')))}
        </div>`,
      storage: `<div class="set-card">
          <div class="line"><div class="grow"><span class="label">${esc(t('settings.rootDir'))}</span><span class="mono big" id="rootDirText">${esc(s.rootDir)}</span></div>
            <button class="btn" id="rootBrowse">${esc(t('settings.chooseFolder'))}</button></div>
          ${storageUsageHtml()}
        </div>
        <p class="set-hint">${esc(t('settings.rootHint'))}</p>
        <h2 class="set-sub">${esc(t('settings.storageDetails'))}</h2>
        <div class="set-card storage-page" id="storageDetails">${S.storage ? (() => { const { rows, sums } = storageRows(S.storage.systems); return storageListHtml(rows, sums, S.storage.disk); })() : `<p class="muted">${esc(t('app.loading'))}</p>`}</div>`,
      emulators: `<p class="set-hint">${esc(t('settings.emulatorsHint'))}</p>
        <div class="line"><button class="btn" id="detectBtn">${icon('search', 18)} ${esc(t('emulator.detect'))}</button></div>
        <div class="emu-list">${emulators.map((e) => `<div class="emu-item set-card">
          <div class="emu-head"><strong>${esc(e.name)}</strong>
            <span class="${e.path ? 'good' : 'muted'}">${esc(e.path || t('emulator.notFound'))}</span></div>
          <div class="muted small">${esc(t('settings.emulatorSystems', { list: e.systems.map((id, i) => systemLabel(id) || e.systemNames[i]).join(', ') }))}${e.direct ? '' : ` · ${esc(t('emulator.noDirect'))}`}</div>
          ${emulatorBlock(e, { compact: true })}
        </div>`).join('')}</div>`,
      keyboard: keys ? `<p class="set-hint">${esc(t('settings.keyboardHint'))}</p>
        <div class="set-card"><div class="key-grid">${keys.buttons.map((b) => `<div class="key-row">
          <span>${esc(buttonLabel(b))}</span>
          <button class="btn key-btn" data-key="${b}"></button>
          <button class="icon-btn" data-key-clear="${b}" title="${esc(t('settings.keyClear'))}">${icon('close', 16)}</button>
        </div>`).join('')}</div></div>
        <div class="line"><button class="btn" id="keysReset">${esc(t('settings.keyReset'))}</button></div>` : '',
      console: shellSettingsHtml(),
      twitch: twitchSettingsHtml(),
      youtube: youtubeSettingsHtml(),
      winupdate: `<div id="wuPanel">${winUpdateHtml()}</div>`,
      sound: '<div id="devPanel"></div>',
      wifi: '<div id="devPanel"></div>',
      bluetooth: '<div id="devPanel"></div>',
      screens: '<div id="devPanel"></div>',
      about: `<div class="set-card rows">
          ${settingRow(t('settings.versionShort', { v: version }), t('settings.versionHint'), '')}
          <div id="appUpdateRow">${appUpdateHtml()}</div>
          ${settingRow(t('report.section'), t('report.hint'), `<button class="btn" id="reportBtn">${esc(t('report.send'))}</button>`)}
        </div>`,
    };
    $('#main').innerHTML = `<div class="set-page">
      <nav class="set-nav" aria-label="${esc(t('settings.title'))}">
        <span class="set-nav-title">${esc(t('settings.title'))}</span>
        ${sections.map((id) => `<button data-section="${id}" class="${id === section ? 'on' : ''}"${id === section ? ' aria-current="page"' : ''}>${esc(title(id))}</button>`).join('')}
        <span class="grow"></span>
        <span class="set-version">${esc(t('settings.version', { v: version }))}</span>
      </nav>
      <div class="set-main"><div class="set-content">
        <h1>${esc(title(section))}</h1>
        ${panels[section]}
      </div></div>
    </div>`;

    for (const el of $$('[data-section]')) {
      el.onclick = () => {
        if (S.settingsSection === el.dataset.section) return;
        S.settingsSection = el.dataset.section;
        renderSettings().then(() => $(`[data-section="${el.dataset.section}"]`)?.focus());
      };
    }
    const flip = (el) => {
      const on = el.getAttribute('aria-checked') !== 'true';
      el.setAttribute('aria-checked', String(on));
      return on;
    };
    if (section === 'server') bindServerSettings();
    if (section === 'twitch') bindTwitchSettings();
    if (section === 'youtube') bindYoutubeSettings();
    if (section === 'display') {
      // Appliqué tout de suite : listes de jeux rechargées à la prochaine ouverture d'un système.
      $('#hideUnidentified').onclick = async (e) => {
        S.settings = await call(rc.settings.save, { hideUnidentified: flip(e.currentTarget) });
        S.games = { ...S.games, systemId: null, list: [] };
      };
      $('#navSounds').onclick = async (e) => {
        S.settings = await call(rc.settings.save, { navSounds: flip(e.currentTarget) });
        navSound('move');
      };
      for (const el of $$('[data-lang]')) {
        el.onclick = async () => {
          S.settings = await call(rc.settings.save, { language: el.dataset.lang });
          window.I18N.setLanguage(S.settings.effectiveLanguage);
          paintTopbarTexts();
          renderSettings().then(() => $(`[data-lang="${el.dataset.lang}"]`)?.focus());
        };
      }
      for (const el of $$('[data-order]')) {
        el.onclick = async () => {
          S.settings = await call(rc.settings.save, { gameOrder: el.dataset.order });
          S.games = { ...S.games, systemId: null, list: [] };
          for (const b of $$('[data-order]')) {
            b.classList.toggle('on', b === el);
            b.setAttribute('aria-pressed', String(b === el));
          }
        };
      }
    }
    if (section === 'storage') {
      if (S.storage) bindStorageClear($('#storageDetails'), storageRows(S.storage.systems).rows);
      fillSettingsStorage();
      // Nouveau dossier enregistré tout de suite (les fichiers déjà présents ne sont pas déplacés).
      $('#rootBrowse').onclick = async () => {
        const dir = await pickPath({ folder: true });
        if (!dir) return;
        S.settings = await call(rc.settings.save, { rootDir: dir });
        toast(t('settings.saved'));
        await refreshDownloaded();
        await loadUsage();
        if (S.route.name === 'settings') renderSettings();
      };
    }
    if (section === 'emulators') {
      $('#detectBtn').onclick = (e) => detectEmulators(e.currentTarget);
      for (const e of emulators) bindEmulatorBlock($('#main'), e, () => renderSettings());
    }
    if (section === 'keyboard') bindKeyboard(keys);
    if (section === 'console') bindShellSettings();
    // Son, Wi-Fi, Bluetooth : dernier état affiché tout de suite, puis relu.
    if (section === 'sound') {
      paintDevices();
      loadDevices('sound', () => call(rc.sound.state));
    }
    if (section === 'wifi') {
      paintDevices();
      if (!S.devices.wifi) loadDevices('wifi', () => call(rc.wifi.state, false)).then(() => wifiScan());
      else wifiScan();
    }
    if (section === 'bluetooth') {
      paintDevices();
      loadDevices('bluetooth', () => call(rc.bluetooth.state));
    }
    if (section === 'screens') {
      paintDevices();
      loadDevices('screens', () => call(rc.display.state));
    }
    if (section === 'winupdate') {
      bindWinUpdate();
      if (!S.winUpdate.data && !S.winUpdate.searching) refreshWinUpdate(true);
    }
    if (section === 'about') {
      $('#reportBtn').onclick = showReport;
      bindAppUpdate();
    }
  }

  // ---------------------------------------------------------------------------
  // Son, Wi-Fi et Bluetooth du PC (paramètres du mode console, où le bureau de Windows n'est pas là)
  // ---------------------------------------------------------------------------

  const DEVICE_SECTIONS = ['sound', 'wifi', 'bluetooth', 'screens'];

  /** Élément retrouvé après un nouvel affichage du panneau : son id, sinon son premier attribut data-. */
  function focusKey(el) {
    if (!el || !$('#devPanel')?.contains(el)) return null;
    if (el.id) return `#${CSS.escape(el.id)}`;
    const attr = [...el.attributes].find((a) => a.name.startsWith('data-'));
    return attr ? `[${attr.name}="${CSS.escape(attr.value)}"]` : null;
  }

  function paintDevices() {
    const panel = $('#devPanel');
    const section = S.settingsSection;
    if (!panel || S.route.name !== 'settings' || !DEVICE_SECTIONS.includes(section)) return;
    const key = focusKey(document.activeElement);
    panel.innerHTML = ({ sound: soundHtml, wifi: wifiHtml, bluetooth: bluetoothHtml, screens: screensHtml })[section]();
    ({ sound: bindSound, wifi: bindWifi, bluetooth: bindBluetooth, screens: bindScreens })[section]();
    if (key) $(key, panel)?.focus({ preventScroll: true });
  }

  /** État relu pour la section [section] ([fetch] : appel au processus principal), puis affiché. */
  async function loadDevices(section, fetch) {
    try {
      S.devices[section] = await fetch();
      S.devices.error = null;
    } catch (err) {
      S.devices.error = err.message;
    }
    paintDevices();
  }

  const devLoading = () => `<div class="set-card"><p class="muted">${esc(S.devices.error || t('app.loading'))}</p></div>`;

  // ---- Son ----
  function soundHtml() {
    const s = S.devices.sound;
    if (!s) return devLoading();
    return `<div class="set-card rows">
        ${settingRow(t('dev.volume'), '', `<div class="dev-volume"><input type="range" id="volRange" min="0" max="100" step="1" value="${s.volume}" aria-label="${esc(t('dev.volume'))}"><span id="volValue">${esc(s.muted ? t('dev.muted') : `${s.volume} %`)}</span></div>`)}
        ${settingRow(t('dev.mute'), t('dev.muteHint'), switchHtml('muteSwitch', s.muted, t('dev.mute')))}
      </div>
      <h2 class="set-sub">${esc(t('dev.output'))}</h2>
      <div class="set-card rows">${s.outputs.map((o) => `<button class="set-row dev-choice${o.default ? ' on' : ''}" role="radio" aria-checked="${o.default}" data-output="${esc(o.id)}">
          <span class="ring"></span><span class="grow"><span class="name">${esc(o.name)}</span></span>${o.default ? `<span class="tag">${esc(t('dev.current'))}</span>` : ''}
        </button>`).join('')}</div>`;
  }

  let volumeTimer = 0;
  function bindSound() {
    const range = $('#volRange');
    if (!range) return;
    const label = () => {
      $('#volValue').textContent = S.devices.sound.muted && Number(range.value) === 0 ? t('dev.muted') : `${range.value} %`;
    };
    // Volume appliqué pendant le glissement (au plus toutes les 80 ms), sans réafficher le curseur.
    range.addEventListener('input', () => {
      label();
      clearTimeout(volumeTimer);
      volumeTimer = setTimeout(async () => {
        try {
          S.devices.sound = await call(rc.sound.setVolume, Number(range.value));
          $('#muteSwitch')?.setAttribute('aria-checked', String(S.devices.sound.muted));
        } catch (err) {
          toast(err.message, { type: 'error' });
        }
      }, 80);
    });
    $('#muteSwitch').onclick = async (e) => {
      const on = e.currentTarget.getAttribute('aria-checked') !== 'true';
      try {
        S.devices.sound = await call(rc.sound.setMute, on);
      } catch (err) {
        toast(err.message, { type: 'error' });
      }
      paintDevices();
    };
    for (const el of $$('[data-output]')) {
      el.onclick = async () => {
        if (el.classList.contains('on')) return;
        try {
          S.devices.sound = await call(rc.sound.setOutput, el.dataset.output);
        } catch (err) {
          toast(err.message, { type: 'error' });
        }
        paintDevices();
      };
    }
  }

  // ---- Wi-Fi ----
  /** Force du signal en 4 barres. */
  const wifiBars = (signal) => {
    const level = signal >= 75 ? 4 : signal >= 50 ? 3 : signal >= 25 ? 2 : 1;
    return `<span class="wifi-bars" aria-hidden="true">${[1, 2, 3, 4].map((i) => `<i class="${i <= level ? 'on' : ''}"></i>`).join('')}</span>`;
  };

  function wifiHtml() {
    const w = S.devices.wifi;
    if (!w) return devLoading();
    if (!w.available) return `<div class="set-card"><p class="muted">${esc(t('dev.noWifi'))}</p></div>`;
    const busy = S.devices.busy;
    const current = w.networks.find((n) => n.connected);
    const scan = `<button class="btn" id="wifiScan"${busy.scan ? ' disabled' : ''}>${esc(busy.scan ? t('dev.searching') : t('dev.refresh'))}</button>`;
    const row = (n) => {
      const working = busy.wifi === n.ssid;
      const actions = working ? `<span class="muted">${esc(t('dev.connecting'))}</span>`
        : n.connected ? `<button class="btn" data-wifi-disconnect="${esc(n.ssid)}">${esc(t('dev.disconnect'))}</button>`
        : `${n.supported ? `<button class="btn primary" data-wifi-connect="${esc(n.ssid)}">${esc(t('dev.connect'))}</button>` : ''}${n.saved ? `<button class="btn" data-wifi-forget="${esc(n.profile || n.ssid)}">${esc(t('dev.forget'))}</button>` : ''}`;
      const hint = [n.connected && t('dev.connected'), !n.connected && n.saved && t('dev.saved'), n.secured ? t('dev.secured') : t('dev.open'), !n.supported && t('dev.enterprise')].filter(Boolean).join(' · ');
      return `<div class="set-row">${wifiBars(n.signal)}<div class="grow"><span class="name">${esc(n.ssid)}</span><span class="hint">${esc(hint)}</span></div><div class="line">${actions}</div></div>`;
    };
    return `<div class="set-card rows">${settingRow(current ? t('dev.connectedTo', { name: current.ssid }) : t('dev.notConnected'), t('dev.wifiHint'), scan)}</div>
      <h2 class="set-sub">${esc(t('dev.networks'))}</h2>
      ${w.networks.length ? `<div class="set-card rows">${w.networks.map(row).join('')}</div>` : `<p class="set-hint">${esc(w.locationHint ? t('dev.locationHint') : t('dev.noNetwork'))}</p>`}`;
  }

  async function wifiScan() {
    S.devices.busy.scan = true;
    paintDevices();
    await loadDevices('wifi', () => call(rc.wifi.state, true));
    S.devices.busy.scan = false;
    paintDevices();
  }

  async function wifiConnect(ssid, password = null) {
    S.devices.busy.wifi = ssid;
    paintDevices();
    try {
      const r = await call(rc.wifi.connect, ssid, password);
      toast(t(r.connected ? 'dev.wifiConnected' : 'dev.wifiFailed', { name: ssid }), r.connected ? {} : { type: 'error' });
    } catch (err) {
      toast(err.message, { type: 'error' });
    }
    S.devices.busy.wifi = null;
    await loadDevices('wifi', () => call(rc.wifi.state, false));
  }

  /** Mot de passe d'un nouveau réseau (clavier virtuel en mode console) ; Entrée valide. */
  function askWifiPassword(ssid) {
    const root = modal({
      title: t('dev.wifiPassword', { name: ssid }),
      body: `<label class="set-field">${esc(t('dev.password'))}<input type="password" id="wifiPass" autocomplete="off"></label>`,
      buttons: [
        { label: t('app.cancel'), kind: 'ghost' },
        {
          label: t('dev.connect'),
          kind: 'primary',
          keepOpen: true,
          onClick: (close) => {
            const pass = $('#wifiPass', root).value;
            if (!pass) return $('#wifiPass', root).focus();
            close();
            wifiConnect(ssid, pass);
          },
        },
      ],
    });
    const input = $('#wifiPass', root);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') $('.foot .btn.primary', root)?.click();
    });
    input.focus();
  }

  function bindWifi() {
    $('#wifiScan')?.addEventListener('click', wifiScan);
    for (const el of $$('[data-wifi-connect]')) {
      el.onclick = () => {
        const n = S.devices.wifi.networks.find((x) => x.ssid === el.dataset.wifiConnect);
        if (n && n.secured && !n.saved) askWifiPassword(n.ssid);
        else wifiConnect(el.dataset.wifiConnect);
      };
    }
    for (const el of $$('[data-wifi-disconnect]')) {
      el.onclick = async () => {
        await call(rc.wifi.disconnect).catch((err) => toast(err.message, { type: 'error' }));
        await loadDevices('wifi', () => call(rc.wifi.state, false));
      };
    }
    for (const el of $$('[data-wifi-forget]')) {
      el.onclick = async () => {
        await call(rc.wifi.forget, el.dataset.wifiForget).catch((err) => toast(err.message, { type: 'error' }));
        await loadDevices('wifi', () => call(rc.wifi.state, false));
      };
    }
  }

  // ---- Bluetooth ----
  const btKind = (kind) => t(`dev.bt.${['peripheral', 'audio', 'phone', 'computer', 'le'].includes(kind) ? kind : 'other'}`);

  function bluetoothHtml() {
    const b = S.devices.bluetooth;
    if (!b) return devLoading();
    if (b.radio === 'none') return `<div class="set-card"><p class="muted">${esc(t('dev.noBluetooth'))}</p></div>`;
    const busy = S.devices.busy;
    const on = b.radio === 'on';
    const found = (S.devices.btFound || []).filter((d) => !b.paired.some((p) => p.id === d.id));
    const deviceRow = (d, action) => `<div class="set-row"><span class="dev-icon">${icon(d.kind === 'peripheral' ? 'pad' : 'cast', 22)}</span>
      <div class="grow"><span class="name">${esc(d.name)}</span><span class="hint">${esc([btKind(d.kind), action === 'unpair' && (d.connected ? t('dev.connected') : t('dev.notConnectedShort'))].filter(Boolean).join(' · '))}</span></div>
      ${busy.bt === d.id ? `<span class="muted">${esc(t(action === 'pair' ? 'dev.pairing' : 'dev.removing'))}</span>`
        : action === 'pair' ? `<button class="btn primary" data-bt-pair="${esc(d.id)}">${esc(t('dev.pair'))}</button>`
        : `<button class="btn" data-bt-unpair="${esc(d.id)}">${esc(t('dev.unpair'))}</button>`}
    </div>`;
    return `<div class="set-card rows">${settingRow(t('dev.btRadio'), t('dev.btRadioHint'), switchHtml('btRadio', on, t('dev.btRadio')))}</div>
      ${on ? `<h2 class="set-sub">${esc(t('dev.paired'))}</h2>
      ${b.paired.length ? `<div class="set-card rows">${b.paired.map((d) => deviceRow(d, 'unpair')).join('')}</div>` : `<p class="set-hint">${esc(t('dev.noPaired'))}</p>`}
      <h2 class="set-sub">${esc(t('dev.addDevice'))}</h2>
      <div class="set-card rows">${settingRow(busy.btScan ? t('dev.btSearching') : t('dev.btSearch'), t('dev.btSearchHint'), `<button class="btn primary" id="btScan"${busy.btScan ? ' disabled' : ''}>${esc(busy.btScan ? t('dev.searching') : t('dev.search'))}</button>`)}
        ${found.map((d) => deviceRow(d, 'pair')).join('')}</div>
      ${S.devices.btFound && !found.length && !busy.btScan ? `<p class="set-hint">${esc(t('dev.btNothing'))}</p>` : ''}` : ''}`;
  }

  function bindBluetooth() {
    $('#btRadio')?.addEventListener('click', async (e) => {
      const on = e.currentTarget.getAttribute('aria-checked') !== 'true';
      await loadDevices('bluetooth', () => call(rc.bluetooth.setRadio, on));
      if (S.devices.error) toast(S.devices.error, { type: 'error' });
    });
    $('#btScan')?.addEventListener('click', async () => {
      S.devices.busy.btScan = true;
      paintDevices();
      try {
        S.devices.btFound = await call(rc.bluetooth.scan);
      } catch (err) {
        toast(err.message, { type: 'error' });
      }
      S.devices.busy.btScan = false;
      paintDevices();
    });
    for (const el of $$('[data-bt-pair]')) {
      el.onclick = async () => {
        const id = el.dataset.btPair;
        const name = S.devices.btFound?.find((d) => d.id === id)?.name || '';
        S.devices.busy.bt = id;
        paintDevices();
        try {
          const r = await call(rc.bluetooth.pair, id);
          toast(t(r.paired ? 'dev.paired1' : 'dev.pairFailed', { name }), r.paired ? {} : { type: 'error' });
          if (r.paired) S.devices.btFound = S.devices.btFound.filter((d) => d.id !== id);
        } catch (err) {
          toast(err.message, { type: 'error' });
        }
        S.devices.busy.bt = null;
        await loadDevices('bluetooth', () => call(rc.bluetooth.state));
      };
    }
    for (const el of $$('[data-bt-unpair]')) {
      el.onclick = async () => {
        S.devices.busy.bt = el.dataset.btUnpair;
        paintDevices();
        await loadDevices('bluetooth', () => call(rc.bluetooth.unpair, el.dataset.btUnpair));
        S.devices.busy.bt = null;
        if (S.devices.error) toast(S.devices.error, { type: 'error' });
        paintDevices();
      };
    }
  }

  // ---------------------------------------------------------------------------
  // Mise à jour Windows (paramètres du mode console) : état, recherche, installation par Windows
  // ---------------------------------------------------------------------------

  const winUpdateShown = () => S.route.name === 'settings' && S.settingsSection === 'winupdate' && $('#wuPanel');

  function winUpdateHtml() {
    const w = S.winUpdate;
    const d = w.data;
    if (!d) {
      return `<div class="set-card"><p class="${w.error ? 'bad' : 'muted'}">${esc(w.error || t('wu.searching'))}</p>
        ${w.error ? `<div class="line"><button class="btn" id="wuSearch">${esc(t('wu.search'))}</button></div>` : ''}</div>`;
    }
    const dateText = (iso) => new Date(iso).toLocaleString(window.I18N.language, { dateStyle: 'medium', timeStyle: 'short' });
    const required = d.updates.filter((u) => !u.optional);
    const optional = d.updates.length - required.length;
    const state = d.rebootRequired ? t('wu.reboot') : w.installing ? t('wu.installing') : required.length ? t('wu.available', { n: required.length }) : t('wu.upToDate');
    const action = d.rebootRequired
      ? `<button class="btn primary" id="wuRestart">${esc(t('wu.restart'))}</button>`
      : required.length && !w.installing ? `<button class="btn primary" id="wuInstall">${esc(t('wu.install'))}</button>` : '';
    const search = `<button class="btn" id="wuSearch"${w.searching ? ' disabled' : ''}>${esc(w.searching ? t('wu.searching') : t('wu.search'))}</button>`;
    return `<div class="set-card rows">
        ${settingRow(state, d.lastSearch ? t('wu.lastSearch', { date: dateText(d.lastSearch) }) : t('wu.never'), `<div class="line">${action}${search}</div>`)}
        ${required.map((u) => `<div class="set-row"><div class="grow"><span class="name wu-title">${esc(u.title)}</span>
          <span class="hint">${esc([u.size ? formatSize(u.size) : '', u.downloaded ? t('wu.downloaded') : '', u.reboot ? t('wu.needsRestart') : ''].filter(Boolean).join(' · '))}</span></div></div>`).join('')}
      </div>
      ${optional ? `<p class="set-hint">${esc(t('wu.optional', { n: optional }))}</p>` : ''}
      ${w.error ? `<p class="set-hint bad">${esc(w.error)}</p>` : ''}
      <div class="set-note">${icon('info', 20)}<span>${esc(t('wu.note'))}</span></div>
      ${d.activity?.length ? `<h2 class="set-sub">${esc(t('wu.activity'))}</h2>
        <div class="set-card rows">${d.activity.map((a) => `<div class="set-row"><div class="grow"><span>${esc(a.text)}</span><span class="hint">${esc(dateText(a.time))}</span></div></div>`).join('')}</div>` : ''}`;
  }

  function paintWinUpdate() {
    const panel = winUpdateShown();
    if (!panel) return;
    const had = document.activeElement?.id;
    panel.innerHTML = winUpdateHtml();
    bindWinUpdate();
    if (had && $(`#${had}`)) $(`#${had}`).focus();
  }

  /** État relu ; [online] : nouvelle recherche sur les serveurs de Microsoft (une dizaine de secondes). */
  async function refreshWinUpdate(online, { quiet = false } = {}) {
    const w = S.winUpdate;
    if (!quiet) {
      w.searching = true;
      paintWinUpdate();
    }
    try {
      w.data = await call(rc.winUpdate.status, online);
      w.error = w.data.error || null;
    } catch (err) {
      w.error = err.message;
    }
    if (!quiet) w.searching = false;
    paintWinUpdate();
  }

  /**
   * Installation confiée au service de Windows : état relu toutes les 15 s (informations déjà connues
   * de Windows, sans nouvelle recherche) jusqu'à ce qu'il ne reste rien à installer, qu'un
   * redémarrage soit demandé, ou au bout d'une heure.
   */
  async function installWinUpdate() {
    const w = S.winUpdate;
    w.installing = true;
    paintWinUpdate();
    try {
      await call(rc.winUpdate.install);
      toast(t('wu.installStarted'));
    } catch (err) {
      w.installing = false;
      w.error = err.message;
      paintWinUpdate();
      return;
    }
    const until = Date.now() + 3600_000;
    clearInterval(w.timer);
    w.timer = setInterval(async () => {
      await refreshWinUpdate(false, { quiet: true });
      const left = (w.data?.updates || []).filter((u) => !u.optional).length;
      if (!left || w.data?.rebootRequired || Date.now() > until) {
        clearInterval(w.timer);
        w.installing = false;
        paintWinUpdate();
      }
    }, 15000);
  }

  function bindWinUpdate() {
    $('#wuSearch')?.addEventListener('click', () => refreshWinUpdate(true));
    $('#wuInstall')?.addEventListener('click', installWinUpdate);
    $('#wuRestart')?.addEventListener('click', () => call(rc.shellMode.power, 'restart').catch((err) => toast(err.message, { type: 'error' })));
  }

  /** Serveur : test de la connexion, adresse et clé enregistrées (systèmes rechargés si elles changent). */
  function bindServerSettings() {
    $('#autoUploadStates').onclick = async (e) => {
      const on = e.currentTarget.getAttribute('aria-checked') !== 'true';
      e.currentTarget.setAttribute('aria-checked', String(on));
      S.settings = await call(rc.settings.save, { autoUploadStates: on });
    };
    $('#testBtn').onclick = async () => {
      const out = $('#testResult');
      out.className = 'muted';
      out.textContent = t('settings.testing');
      try {
        const info = await call(rc.api.test, $('#serverUrl').value, $('#apiKey').value);
        out.className = 'good';
        const connected = t('settings.connected', { name: info.name, version: info.version });
        // Systèmes permis à la clé (clé d'accès limitée à certains systèmes) ; serveur plus ancien : rien.
        const systems = info.access?.systems;
        const access = !info.access ? ''
          : systems ? t('settings.accessLimited', { n: systems.length, list: systems.map((s) => s.name).join(', ') })
            : t('settings.accessAll');
        out.textContent = access ? `${connected} · ${access}` : connected;
      } catch (err) {
        out.className = 'bad';
        out.textContent = err.message;
      }
    };
    $('#saveBtn').onclick = async () => {
      const before = S.settings.serverUrl + S.settings.apiKey;
      S.settings = await call(rc.settings.save, {
        serverUrl: $('#serverUrl').value,
        apiKey: $('#apiKey').value.trim(),
      });
      toast(t('settings.saved'));
      if (before !== S.settings.serverUrl + S.settings.apiKey) {
        S.games = { ...S.games, systemId: null, list: [] };
        await loadSystems();
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Téléchargements (événements du processus principal)
  // ---------------------------------------------------------------------------

  rc.pads.onEvent(({ event: e }) => {
    const p = S.pads;
    if (!p.key) return;
    if (e.type === 'press') return onPadPress(e);
    if (e.type === 'steps') Object.assign(p, { steps: e.steps, art: e.art, spots: e.spots || [] });
    else if (e.type === 'pads') p.pads = e.pads;
    else if (e.type === 'wizard') p.wizard = e;
    else if (e.type === 'wizardDone') {
      p.wizard = null;
      closePadModal();
      if (e.result) toast(e.result);
    }
    paintPads();
    paintPadModal();
  });

  rc.downloads.onUpdate(async ({ gameId, state, event }) => {
    if (state) S.downloads[gameId] = state;
    else delete S.downloads[gameId];
    if (event?.type === 'completed') {
      await refreshDownloaded();
      loadUsage();
      if (S.pendingJoin?.gameId === gameId) {
        const pending = S.pendingJoin;
        S.pendingJoin = null;
        joinNetplay(S.peers.find((p) => p.id === pending.peer.id && p.hosting) || pending.peer);
        return;
      }
      const system = systemById(event.systemId);
      const game = findGame(gameId) || { id: gameId, systemId: event.systemId, title: event.title };
      const launchOptions = S.autoLaunch.get(gameId);
      if (S.autoLaunch.delete(gameId) && document.hasFocus()) {
        play(system, game, launchOptions);
      } else if (event.romIncluded === false) {
        toast(t('bios.done', { system: system?.name || '' }));
      } else {
        toast(t('download.done', { title: event.title }), { action: t('action.play'), onAction: () => onGameClick(system, game) });
      }
      if (S.route.name === 'games') renderGamesBody();
      else if (rootScreen() && S.search.query) renderRootBody();
    } else if (event?.type === 'abandoned') {
      // Téléchargement abandonné : fichiers reçus supprimés (jeu PC mis à jour : plus sur le PC).
      await refreshDownloaded();
      loadUsage();
    } else if (event?.type === 'uninstalled') {
      // Jeu PC désinstallé : dossier effacé (ou laissé si la désinstallation n'a pas abouti).
      await refreshDownloaded();
      loadUsage();
      toast(t(event.complete ? 'detail.uninstalled' : 'detail.uninstallIncomplete', { title: event.title }), event.complete ? {} : { type: 'error' });
      if (S.route.name === 'game' && S.route.gameId === gameId) renderGame();
    } else if (event?.type === 'failed') {
      S.autoLaunch.delete(gameId);
      toast(t('download.failed', { title: event.title, error: errorText(event.error) }), { type: 'error' });
    }
    patchGame(gameId);
    patchLobbyDownload(gameId);
  });

  // Touches du clavier (moteur intégré) : un bouton par bouton de manette ; clic, puis touche.
  const buttonLabel = (b) => (['up', 'down', 'left', 'right'].includes(b) ? t(`key.${b}`) : b.toUpperCase().replace('START', 'Start').replace('SELECT', 'Select'));
  const KEY_SYMBOLS = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Backspace: '⌫' };
  let layoutMap = null; // disposition du clavier (AZERTY…) : « KeyQ » affiché « A »
  navigator.keyboard?.getLayoutMap?.().then((m) => { layoutMap = m; }).catch(() => {});

  function keyName(code) {
    if (!code) return t('settings.keyNone');
    if (KEY_SYMBOLS[code]) return KEY_SYMBOLS[code];
    const named = t(`keyname.${code}`);
    if (named !== `keyname.${code}`) return named;
    const local = layoutMap?.get(code);
    if (local && local.trim()) return local.toUpperCase();
    return code.replace(/^Key|^Digit/, '').replace(/^Numpad(.+)/, (m, k) => t('keyname.numpad', { key: k }));
  }

  function bindKeyboard(layout) {
    let keys = { ...layout.keys };
    let waiting = null; // bouton en attente d'une touche
    const paint = () => {
      for (const el of $$('[data-key]')) {
        const b = el.dataset.key;
        el.textContent = waiting === b ? t('settings.keyPress') : keyName(keys[b]);
        el.classList.toggle('selected', waiting === b);
        el.classList.toggle('unset', !keys[b]);
      }
    };
    const save = async (next) => {
      keys = next;
      paint();
      keys = await call(rc.keyboard.save, next);
      paint();
    };
    const stop = () => {
      waiting = null;
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', cancel, true);
      paint();
    };
    const cancel = (e) => { if (!e.target.closest?.('[data-key]')) stop(); };
    function onKey(e) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      const button = waiting;
      if (e.code === 'Escape') return stop();
      if (layout.reserved.includes(e.code)) return toast(t('settings.keyReserved', { key: e.code }), { type: 'error' });
      if (!layout.codes.includes(e.code)) return toast(t('settings.keyUnknown'), { type: 'error' });
      // Une touche ne commande qu'un bouton : retirée de celui qui l'avait.
      const next = { ...keys };
      for (const b of layout.buttons) if (next[b] === e.code) next[b] = '';
      next[button] = e.code;
      stop();
      save(next);
    }
    for (const el of $$('[data-key]')) {
      el.onclick = () => {
        if (waiting === el.dataset.key) return stop();
        if (!waiting) {
          window.addEventListener('keydown', onKey, true);
          window.addEventListener('mousedown', cancel, true);
        }
        waiting = el.dataset.key;
        el.blur(); // Espace / Entrée ne doivent pas recliquer le bouton
        paint();
      };
    }
    for (const el of $$('[data-key-clear]')) el.onclick = () => save({ ...keys, [el.dataset.keyClear]: '' });
    $('#keysReset').onclick = () => save({ ...layout.defaults });
    paint();
  }

  // ---------------------------------------------------------------------------
  // Mode console : RomCloud à la place du bureau Windows (voir shell_mode.rs). Plein écran, interface
  // agrandie, barre d'état (heure, batterie, réseau) et menu d'alimentation (bouton, Start de la
  // manette, Alt+F4), pointeur de la souris caché quand il ne bouge plus.
  // ---------------------------------------------------------------------------

  let consoleTimers = [];
  let power = { battery: null, charging: false };

  /**
   * Effets visuels réduits (classe « lite » : ni transitions, ni flous, ni ombres) : réglage « effects »,
   * ou en automatique en mode console sur un petit PC (4 cœurs ou 4 Go au plus, carte graphique Intel
   * intégrée ou pilote de base).
   */
  let gpuNameCache = null;
  function gpuName() {
    if (gpuNameCache != null) return gpuNameCache;
    gpuNameCache = '';
    try {
      const gl = document.createElement('canvas').getContext('webgl');
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      if (ext) gpuNameCache = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // pas de WebGL : nom inconnu
    }
    return gpuNameCache;
  }
  function liteWanted() {
    const mode = S.settings.effects || 'auto';
    if (mode !== 'auto') return mode === 'reduced';
    if (!S.shell.active) return false;
    if ((navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4) return true;
    const gpu = gpuName();
    return (/intel/i.test(gpu) && !/\barc\b/i.test(gpu)) || /basic render|swiftshader|llvmpipe/i.test(gpu);
  }
  function applyEffects() {
    document.body.classList.toggle('lite', liteWanted());
  }

  function applyConsole() {
    applyEffects();
    const on = Boolean(S.shell.active);
    document.body.classList.toggle('console', on);
    $('#consoleStatus').classList.toggle('hidden', !on);
    for (const id of consoleTimers) clearInterval(id);
    consoleTimers = [];
    if (!on) return;
    paintConsoleStatus();
    refreshPower();
    consoleTimers.push(setInterval(paintConsoleStatus, 10_000), setInterval(refreshPower, 60_000));
  }

  let batteryWarned = 100;
  async function refreshPower() {
    power = await call(rc.shellMode.status).catch(() => power);
    // Batterie faible (20 %, puis 10 %) : prévenu une fois par seuil, jusqu'au prochain branchement.
    if (power.battery != null && !power.charging) {
      const level = [10, 20].find((n) => power.battery <= n && batteryWarned > n);
      if (level) {
        batteryWarned = level;
        toast(t('shell.batteryLow', { n: power.battery }), { type: 'error', duration: 12000 });
      }
    } else batteryWarned = 100;
    paintConsoleStatus();
  }

  function paintConsoleStatus() {
    const root = $('#consoleStatus');
    if (!S.shell.active) return;
    const time = new Date().toLocaleTimeString(S.settings.effectiveLanguage || undefined, { hour: '2-digit', minute: '2-digit' });
    const battery = power.battery == null ? ''
      : `<span class="battery${power.battery <= 15 && !power.charging ? ' low' : ''}" title="${esc(t(power.charging ? 'shell.charging' : 'shell.battery', { n: power.battery }))}">${icon(power.charging ? 'batteryCharging' : 'battery', 20)}${power.battery} %</span>`;
    const network = navigator.onLine ? '' : `<span class="net-off" title="${esc(t('shell.noNetwork'))}">${icon('wifiOff', 20)}</span>`;
    root.innerHTML = `${network}${battery}<span class="clock">${esc(time)}</span>
      <button class="icon-btn" data-action="power" title="${esc(t('shell.power'))}">${icon('power')}</button>`;
  }

  const POWER_ITEMS = [
    ['windows', 'windows'],
    ['sleep', 'sleep'],
    ['restart', 'refresh'],
    ['shutdown', 'power'],
    ['logoff', 'logout'],
    ['desktop', 'desktop'],
  ];

  function openPowerMenu() {
    if ($('#powerMenu')) return ($('#modalRoot').innerHTML = '');
    const root = modal({
      title: t('shell.power'),
      body: `<div class="power-list" id="powerMenu">${POWER_ITEMS.map(([action, ic]) => `<button class="power-item" data-power="${action}">
          ${icon(ic, 26)}<span><strong>${esc(t(`shell.action.${action}`))}</strong><span class="muted">${esc(t(`shell.hint.${action}`))}</span></span>
        </button>`).join('')}</div>`,
      buttons: [{ label: t('app.cancel'), kind: 'ghost' }],
    });
    for (const el of $$('[data-power]', root)) {
      el.onclick = async () => {
        root.innerHTML = '';
        if (el.dataset.power === 'windows') return openWindows();
        try {
          await call(rc.shellMode.power, el.dataset.power);
        } catch (err) {
          toast(err.message, { type: 'error' });
        }
      };
    }
    $('[data-power]', root)?.focus();
  }

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-action="power"]')) openPowerMenu();
  });
  document.addEventListener('padmenu', () => {
    if (S.shell.active) openPowerMenu();
  });
  document.addEventListener('padtab', (e) => switchTab(e.detail));
  rc.shellMode.onMenu(() => openPowerMenu());
  rc.shellMode.onUpdate((state) => {
    S.shell = state;
    applyConsole();
  });
  window.addEventListener('online', paintConsoleStatus);
  window.addEventListener('offline', paintConsoleStatus);

  // Pointeur caché après 3 s sans mouvement (mode console : on joue à la manette).
  let cursorTimer = 0;
  window.addEventListener('mousemove', () => {
    document.body.classList.remove('cursor-idle');
    clearTimeout(cursorTimer);
    if (S.shell.active) cursorTimer = setTimeout(() => document.body.classList.add('cursor-idle'), 3000);
  }, { passive: true });

  /** Section des paramètres : RomCloud au démarrage de Windows, à la place du bureau. */
  function shellSettingsHtml() {
    if (!S.shell.available) return '';
    const other = S.shell.other ? `<p class="bad">${esc(t('shell.errors.other', { program: S.shell.other }))}</p>` : '';
    return `<div class="set-card rows">${settingRow(t('shell.enableShort'), t('shell.enableHint'), switchHtml('shellMode', Boolean(S.shell.enabled), t('shell.enableShort'), Boolean(S.shell.other)))}</div>
      <div class="set-note">${icon('info', 20)}<span>${esc(t('shell.escapeHint'))}</span></div>${other}
      <p class="set-hint" id="shellNote">${S.shell.enabled !== S.shell.active && !S.shell.other ? esc(t(S.shell.enabled ? 'shell.nextSession' : 'shell.offNextSession')) : ''}</p>
      ${autologonHtml()}
      <h2 class="set-sub">${esc(t('tune.title'))}</h2>
      <div class="set-card rows">
        ${settingRow(t('tune.gamePerf'), t('tune.gamePerfHint'), switchHtml('gamePerfSwitch', S.settings.gamePerformance !== false, t('tune.gamePerf')))}
        ${settingRow(t('tune.gameBar'), t('tune.gameBarHint'), switchHtml('gameBarSwitch', false, t('tune.gameBar')))}
        ${settingRow(t('tune.idle'), t('tune.idleHint'), segmentHtml('idle', [['0', t('tune.never')], ['15', '15 min'], ['30', '30 min'], ['60', '60 min']], String(S.settings.idleSleep ?? 30)))}
        ${settingRow(t('tune.size'), t('tune.sizeHint'), segmentHtml('uiscale', [['1', t('tune.size.normal')], ['1.15', t('tune.size.large')], ['1.3', t('tune.size.xlarge')]], String(S.settings.uiScale ?? 1)))}
        ${settingRow(t('tune.effects'), t('tune.effectsHint'), segmentHtml('effects', [['auto', t('tune.effects.auto')], ['full', t('tune.effects.full')], ['reduced', t('tune.effects.reduced')]], S.settings.effects || 'auto'))}
      </div>`;
  }

  /** Réglages de la section Mode console (hors activation) : enregistrés au choix. */
  function bindConsoleTuning() {
    const perf = $('#gamePerfSwitch');
    if (perf) {
      perf.onclick = async () => {
        const on = perf.getAttribute('aria-checked') !== 'true';
        S.settings = await call(rc.settings.save, { gamePerformance: on });
        perf.setAttribute('aria-checked', String(on));
      };
    }
    // Interrupteur allumé : bouton Xbox laissé à RomCloud (Game Bar de Windows désactivée).
    const bar = $('#gameBarSwitch');
    if (bar) {
      call(rc.console.gameBar).then((opens) => bar.setAttribute('aria-checked', String(!opens))).catch(() => {});
      bar.onclick = async () => {
        const reserve = bar.getAttribute('aria-checked') !== 'true';
        try {
          const opens = await call(rc.console.setGameBar, !reserve);
          bar.setAttribute('aria-checked', String(!opens));
        } catch (err) {
          toast(err.message, { type: 'error' });
        }
      };
    }
    const segment = (attr, patch, after) => {
      for (const el of $$(`[data-${attr}]`)) {
        el.onclick = async () => {
          if (el.classList.contains('on')) return;
          S.settings = await call(rc.settings.save, patch(el.dataset[attr]));
          for (const other of $$(`[data-${attr}]`)) {
            other.classList.toggle('on', other === el);
            other.setAttribute('aria-pressed', String(other === el));
          }
          after?.();
        };
      }
    };
    segment('idle', (v) => ({ idleSleep: Number(v) }));
    segment('uiscale', (v) => ({ uiScale: Number(v) }), () => call(rc.shellMode.applyZoom).catch(() => {}));
    segment('effects', (v) => ({ effects: v }), applyEffects);
  }

  function bindShellSettings() {
    bindAutologon();
    bindConsoleTuning();
    const box = $('#shellMode');
    if (!box) return;
    box.onclick = async () => {
      const on = box.getAttribute('aria-checked') !== 'true';
      try {
        S.shell = await call(rc.shellMode.setEnabled, on);
        box.setAttribute('aria-checked', String(Boolean(S.shell.enabled)));
      } catch (err) {
        toast(err.message, { type: 'error' });
        return;
      }
      $('#shellNote').textContent = S.shell.enabled !== S.shell.active ? t(S.shell.enabled ? 'shell.nextSession' : 'shell.offNextSession') : '';
      // Retiré pendant une session en mode console : le bureau Windows peut s'ouvrir tout de suite.
      if (!S.shell.enabled && S.shell.active) {
        modal({
          title: t('shell.section'),
          body: `<p>${esc(t('shell.openNow'))}</p>`,
          buttons: [
            { label: t('shell.later'), kind: 'ghost' },
            { label: t('shell.action.desktop'), kind: 'primary', onClick: () => call(rc.shellMode.power, 'desktop').catch((err) => toast(err.message, { type: 'error' })) },
          ],
        });
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Menu du jeu (Guide tenu 1 s, ou Back + Start tenus 2 s, pendant une partie : voir console.rs),
  // fenêtres des autres programmes, notifications des manettes et de la batterie.
  // ---------------------------------------------------------------------------

  function openGameMenu({ title, exe } = {}) {
    const item = (id, ic, kind = '') => `<button class="power-item${kind}" data-gm="${id}">${icon(ic, 26)}<span><strong>${esc(t(`gm.${id}`))}</strong><span class="muted">${esc(t(`gm.${id}Hint`))}</span></span></button>`;
    const root = modal({
      title: t('gm.title'),
      body: `<p class="gm-name">${esc(title || exe || t('gm.unknown'))}</p>
        <div class="power-list" id="gameMenu">${item('resume', 'play')}${item('quit', 'close', ' danger')}${item('windows', 'windows')}</div>`,
      buttons: [],
    });
    $('[data-gm="resume"]', root).onclick = async () => {
      root.innerHTML = '';
      const back = await call(rc.console.resumeGame).catch(() => false);
      if (!back) toast(t('gm.gone'));
    };
    $('[data-gm="quit"]', root).onclick = async () => {
      root.innerHTML = '';
      try {
        const n = await call(rc.console.quitGame);
        toast(t(n ? 'gm.quitDone' : 'gm.quitNothing'), n ? {} : { type: 'error' });
      } catch (err) {
        toast(err.message, { type: 'error' });
      }
    };
    $('[data-gm="windows"]', root).onclick = () => openWindows();
    $('[data-gm="resume"]', root).focus();
  }

  /** Fenêtres ouvertes des autres programmes : y revenir ou les fermer. */
  async function openWindows() {
    const list = await call(rc.console.windows).catch((err) => {
      toast(err.message, { type: 'error' });
      return null;
    });
    if (!list) return;
    const root = modal({ title: t('win.title'), body: '<div class="win-list" id="winList"></div>', buttons: [{ label: t('app.close'), kind: 'ghost' }] });
    paintWindows(root, list);
  }

  function paintWindows(root, list) {
    const box = $('#winList', root);
    if (!box) return;
    box.innerHTML = list.length
      ? list.map((w) => `<div class="win-row">
          <span class="dev-icon">${icon(w.game ? 'pad' : 'windows', 22)}</span>
          <div class="grow"><strong>${esc(w.title)}</strong><span class="muted">${esc(w.exe)}</span></div>
          <button class="btn primary" data-win-show="${w.id}">${esc(t('win.show'))}</button>
          <button class="btn" data-win-close="${w.id}">${esc(t('win.close'))}</button>
        </div>`).join('')
      : `<p class="muted">${esc(t('win.none'))}</p>`;
    for (const el of $$('[data-win-show]', box)) {
      el.onclick = () => {
        root.innerHTML = '';
        call(rc.console.focusWindow, Number(el.dataset.winShow)).catch((err) => toast(err.message, { type: 'error' }));
      };
    }
    for (const el of $$('[data-win-close]', box)) {
      el.onclick = async () => {
        el.disabled = true;
        paintWindows(root, await call(rc.console.closeWindow, Number(el.dataset.winClose)).catch(() => list));
      };
    }
    ($('[data-win-show]', box) || $('.foot .btn', root))?.focus();
  }

  rc.console.onGameMenu((info) => openGameMenu(info));
  rc.console.onWindowAppeared(({ id, title }) => toast(t('win.appeared', { title }), { action: t('win.show'), onAction: () => call(rc.console.focusWindow, id).catch(() => {}), duration: 10000 }));
  // Manette Xbox : son numéro ; manette Sony ou Nintendo : son nom.
  rc.console.onPad(({ index, name, connected }) => {
    if (!S.shell.active) return;
    const key = connected ? 'pad.joined' : 'pad.left';
    toast(t(name ? `${key}Name` : key, { n: (index ?? 0) + 1, name }));
  });
  rc.console.onPadBattery(({ index, name, level }) => {
    const key = level === 'empty' ? 'pad.batteryEmpty' : 'pad.batteryLow';
    toast(t(name ? `${key}Name` : key, { n: (index ?? 0) + 1, name }), { type: 'error', duration: 10000 });
  });

  /** Section des paramètres ouverte directement (menu rapide). */
  function openSettingsSection(section) {
    $('#modalRoot').innerHTML = '';
    S.settingsSection = section;
    S.history = [];
    go({ name: 'settings' }, { replace: true });
  }

  /**
   * Menu rapide (appui court sur le bouton Xbox, RomCloud au premier plan) : volume, puis Wi-Fi,
   * Bluetooth, écrans, fenêtres ouvertes, alimentation et paramètres.
   */
  const QUICK_ITEMS = [
    ['wifi', 'wifi'],
    ['bluetooth', 'bluetooth'],
    ['screens', 'desktop'],
    ['players', 'group'],
    ['windows', 'windows'],
    ['power', 'power'],
    ['settings', 'gear'],
  ];
  let quickVolumeTimer = 0;
  function openQuickMenu() {
    if ($('#quickMenu')) return ($('#modalRoot').innerHTML = '');
    const root = modal({
      title: t('qm.title'),
      body: `<div id="quickMenu">
          <div class="qm-volume"><button class="icon-btn" id="qmMute" title="${esc(t('dev.mute'))}">${icon('volume', 24)}</button>
            <input type="range" id="qmVol" min="0" max="100" step="1" value="${S.devices.sound?.volume ?? 50}" aria-label="${esc(t('dev.volume'))}"><span id="qmVolValue">…</span></div>
          <div class="power-list">${QUICK_ITEMS.map(([id, ic]) => `<button class="power-item" data-qm="${id}">${icon(ic, 26)}<span><strong>${esc(t(`qm.${id}`))}</strong></span></button>`).join('')}</div>
        </div>`,
      buttons: [{ label: t('app.close'), kind: 'ghost' }],
    });
    const range = $('#qmVol', root);
    const paint = () => {
      const s = S.devices.sound;
      if (!s || !$('#qmVol')) return;
      range.value = s.volume;
      $('#qmVolValue', root).textContent = s.muted ? t('dev.muted') : `${s.volume} %`;
      $('#qmMute', root).innerHTML = icon(s.muted ? 'volumeOff' : 'volume', 24);
    };
    call(rc.sound.state).then((s) => {
      S.devices.sound = s;
      paint();
    }).catch(() => ($('#qmVolValue', root).textContent = ''));
    range.addEventListener('input', () => {
      $('#qmVolValue', root).textContent = `${range.value} %`;
      clearTimeout(quickVolumeTimer);
      quickVolumeTimer = setTimeout(async () => {
        S.devices.sound = await call(rc.sound.setVolume, Number(range.value)).catch(() => S.devices.sound);
        paint();
      }, 80);
    });
    $('#qmMute', root).onclick = async () => {
      S.devices.sound = await call(rc.sound.setMute, !S.devices.sound?.muted).catch(() => S.devices.sound);
      paint();
    };
    for (const el of $$('[data-qm]', root)) {
      el.onclick = () => {
        const id = el.dataset.qm;
        $('#modalRoot').innerHTML = '';
        if (id === 'windows') return openWindows();
        if (id === 'power') return openPowerMenu();
        if (id === 'players') return openPlayersModal();
        openSettingsSection(id === 'settings' ? 'server' : id);
      };
    }
    $('[data-qm]', root).focus();
  }
  rc.console.onGuide(() => {
    // Autre fenêtre ouverte (confirmation, menu du jeu…) : le bouton ne la remplace pas.
    if (!S.shell.active || ($('#modalRoot').innerHTML && !$('#quickMenu'))) return;
    openQuickMenu();
  });

  // Mise en veille automatique (mode console, rien en cours) : prévenue une minute avant ; toucher la
  // manette, la souris ou le clavier l'annule (« seconds » vide : fenêtre refermée).
  let idleTimer = 0;
  rc.console.onIdle(({ seconds }) => {
    clearInterval(idleTimer);
    if (seconds == null) {
      if ($('#idleBox')) $('#modalRoot').innerHTML = '';
      return;
    }
    let left = seconds;
    modal({ title: t('idle.title'), body: `<p id="idleBox">${esc(t('idle.text', { n: left }))}</p>`, buttons: [{ label: t('idle.stay'), kind: 'primary' }] });
    idleTimer = setInterval(() => {
      left -= 1;
      const p = $('#idleBox');
      if (!p || left <= 0) return clearInterval(idleTimer);
      p.textContent = t('idle.text', { n: left });
    }, 1000);
  });

  // Jeu en cours : interface en pause (animations, lobbies) ; au retour, petite animation d'entrée.
  let returnPending = false;
  const playReturn = () => {
    returnPending = false;
    document.body.classList.add('returning');
    setTimeout(() => document.body.classList.remove('returning'), 700);
  };
  rc.console.onGameRunning(({ running }) => {
    S.gameRunning = running;
    document.body.classList.toggle('game-running', running);
    hideLaunch();
    if (running) return;
    if (document.hasFocus()) playReturn();
    else returnPending = true;
  });
  window.addEventListener('focus', () => {
    if (returnPending) playReturn();
  });

  // ---------------------------------------------------------------------------
  // Ouverture de session automatique (section Mode console ; voir autologon.rs)
  // ---------------------------------------------------------------------------

  function autologonHtml() {
    const a = S.autologon;
    const hint = a?.other ? t('autologon.other', { user: a.other }) : t('autologon.hint', { user: a?.user || '…' });
    return `<h2 class="set-sub">${esc(t('autologon.title'))}</h2>
      <div class="set-card rows">${settingRow(t('autologon.enable'), hint, switchHtml('autologonSwitch', Boolean(a?.enabled), t('autologon.enable'), !a || S.autologonBusy))}</div>
      <p class="set-hint">${esc(t('autologon.note'))}</p>`;
  }

  function bindAutologon() {
    if (!S.autologon) {
      call(rc.autologon.state).then((a) => {
        S.autologon = a;
        if (S.route.name === 'settings' && S.settingsSection === 'console') renderSettings();
      }).catch(() => {});
      return;
    }
    const box = $('#autologonSwitch');
    if (!box) return;
    box.onclick = async () => {
      if (!S.autologon.enabled) return askAutologonPassword();
      S.autologonBusy = true;
      renderSettings();
      try {
        S.autologon = await call(rc.autologon.disable);
        toast(t('autologon.removed'));
      } catch (err) {
        toast(err.message, { type: 'error' });
      }
      S.autologonBusy = false;
      if (S.route.name === 'settings') renderSettings().then(() => $('#autologonSwitch')?.focus());
    };
  }

  function askAutologonPassword() {
    const root = modal({
      title: t('autologon.passwordTitle'),
      body: `<p>${esc(t('autologon.passwordText', { user: S.autologon.user }))}</p>
        <label class="set-field">${esc(t('dev.password'))}<input type="password" id="autologonPass" autocomplete="off"></label>
        <p class="muted small" id="autologonStatus"></p>`,
      buttons: [
        { label: t('app.cancel'), kind: 'ghost' },
        {
          label: t('autologon.confirm'),
          kind: 'primary',
          keepOpen: true,
          onClick: async (close) => {
            const input = $('#autologonPass', root);
            const btn = $('.foot .btn.primary', root);
            const status = $('#autologonStatus', root);
            btn.disabled = true;
            status.className = 'muted small';
            status.textContent = t('autologon.waiting');
            try {
              S.autologon = await call(rc.autologon.enable, input.value);
              close();
              toast(t('autologon.done'));
              if (S.route.name === 'settings') renderSettings().then(() => $('#autologonSwitch')?.focus());
            } catch (err) {
              btn.disabled = false;
              status.className = 'bad small';
              status.textContent = err.message;
              input.focus();
            }
          },
        },
      ],
    });
    const input = $('#autologonPass', root);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') $('.foot .btn.primary', root)?.click();
    });
    input.focus();
  }

  // ---------------------------------------------------------------------------
  // Écrans du PC (section Écrans du mode console ; voir display.rs)
  // ---------------------------------------------------------------------------

  /** Liste de choix à la manette (une valeur par ligne) : [{ value, label, current, tag }]. */
  function choiceModal(title, options, onPick) {
    const root = modal({
      title,
      body: `<div class="choice-list">${options.map((o, i) => `<button class="set-row dev-choice${o.current ? ' on' : ''}" role="radio" aria-checked="${Boolean(o.current)}" data-choice="${i}">
          <span class="ring"></span><span class="grow"><span class="name">${esc(o.label)}</span></span>${o.tag ? `<span class="tag">${esc(o.tag)}</span>` : ''}
        </button>`).join('')}</div>`,
      buttons: [{ label: t('app.cancel'), kind: 'ghost' }],
    });
    for (const el of $$('[data-choice]', root)) {
      el.onclick = () => {
        root.innerHTML = '';
        const o = options[Number(el.dataset.choice)];
        if (!o.current) onPick(o.value);
      };
    }
    ($('[data-choice].on', root) || $('[data-choice]', root))?.focus();
  }

  function screensHtml() {
    const d = S.devices.screens;
    if (!d) return devLoading();
    const many = d.monitors.length > 1;
    const topologies = [['internal', t('scr.top.internal')], ['clone', t('scr.top.clone')], ['extend', t('scr.top.extend')], ['external', t('scr.top.external')]];
    const projection = d.connected > 1 ? `<div class="set-card rows">${settingRow(t('scr.projection'), t('scr.projectionHint'), segmentHtml('topology', topologies, d.topology))}</div>` : '';
    return projection + d.monitors.map((m, i) => `<h2 class="set-sub">${esc(m.name)}${m.primary && many ? ` · ${esc(t('scr.primary'))}` : ''}</h2>
      <div class="set-card rows">
        ${settingRow(t('scr.resolution'), '', `<button class="btn" data-scr-res="${i}">${esc(`${m.width} × ${m.height}`)}</button>`)}
        ${settingRow(t('scr.rate'), '', `<button class="btn" data-scr-rate="${i}">${esc(`${m.hz} Hz`)}</button>`)}
        ${m.scale ? settingRow(t('scr.scale'), t('scr.scaleHint'), `<button class="btn" data-scr-scale="${i}">${esc(`${m.scale} %`)}</button>`) : ''}
        ${many && !m.primary ? settingRow(t('scr.makePrimary'), t('scr.makePrimaryHint'), `<button class="btn" data-scr-primary="${i}">${esc(t('scr.makePrimaryShort'))}</button>`) : ''}
      </div>`).join('');
  }

  function bindScreens() {
    const d = S.devices.screens;
    if (!d) return;
    const mon = (el, key) => d.monitors[Number(el.dataset[key])];
    for (const el of $$('[data-scr-res]')) {
      el.onclick = () => {
        const m = mon(el, 'scrRes');
        choiceModal(t('scr.resolution'), m.modes.map((x, i) => ({ value: x, label: `${x.width} × ${x.height}`, current: x.width === m.width && x.height === m.height, tag: i === 0 ? t('scr.max') : '' })),
          (x) => tryMode(m, x.width, x.height, x.rates.includes(m.hz) ? m.hz : x.rates[0]));
      };
    }
    for (const el of $$('[data-scr-rate]')) {
      el.onclick = () => {
        const m = mon(el, 'scrRate');
        const rates = m.modes.find((x) => x.width === m.width && x.height === m.height)?.rates || [m.hz];
        choiceModal(t('scr.rate'), rates.map((hz) => ({ value: hz, label: `${hz} Hz`, current: hz === m.hz })), (hz) => tryMode(m, m.width, m.height, hz));
      };
    }
    for (const el of $$('[data-scr-scale]')) {
      el.onclick = () => {
        const m = mon(el, 'scrScale');
        choiceModal(t('scr.scale'), m.scales.map((p) => ({ value: p, label: `${p} %`, current: p === m.scale, tag: p === m.recommended ? t('scr.recommended') : '' })),
          (p) => screensDo(() => call(rc.display.setScale, m.id, p)));
      };
    }
    for (const el of $$('[data-scr-primary]')) el.onclick = () => screensDo(() => call(rc.display.setPrimary, mon(el, 'scrPrimary').id));
    for (const el of $$('[data-topology]')) {
      el.onclick = async () => {
        const before = d.topology;
        if (el.dataset.topology === before) return;
        if (await screensDo(() => call(rc.display.setTopology, el.dataset.topology)) && before) confirmScreen(() => call(rc.display.setTopology, before), null);
      };
    }
  }

  /** Réglage d'écran [fn] puis état affiché ; faux en cas d'échec. */
  async function screensDo(fn) {
    try {
      S.devices.screens = await fn();
      paintDevices();
      return true;
    } catch (err) {
      toast(err.message, { type: 'error' });
      return false;
    }
  }

  async function tryMode(m, width, height, hz) {
    if (await screensDo(() => call(rc.display.setMode, { id: m.id, width, height, hz, save: false }))) {
      confirmScreen(() => call(rc.display.revert, m.id), () => call(rc.display.setMode, { id: m.id, width, height, hz, save: true }));
    }
  }

  /**
   * Nouveau réglage d'écran essayé : gardé sur demande ([keep]), sinon annulé ([undo]) au bout de
   * 15 s ou si la fenêtre est fermée (écran noir ou illisible : on ne peut pas répondre).
   */
  function confirmScreen(undo, keep) {
    let left = 15;
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearInterval(timer);
      screensDo(ok ? keep || (() => call(rc.display.state)) : undo);
    };
    const root = modal({
      title: t('scr.keepTitle'),
      body: `<p id="scrCountdown">${esc(t('scr.keepText', { n: left }))}</p>`,
      buttons: [
        { label: t('scr.undo'), kind: 'ghost', onClick: () => finish(false) },
        { label: t('scr.keep'), kind: 'primary', onClick: () => finish(true) },
      ],
    });
    const timer = setInterval(() => {
      const p = $('#scrCountdown');
      if (!p) return finish(false);
      left -= 1;
      p.textContent = t('scr.keepText', { n: left });
      if (left <= 0) {
        root.innerHTML = '';
        finish(false);
      }
    }, 1000);
  }

  // ---------------------------------------------------------------------------
  // Sélecteur de fichiers et de dossiers dans l'interface (mode console ou manette : la fenêtre de
  // Windows ne se pilote pas à la manette). B remonte d'un dossier, puis ferme.
  // ---------------------------------------------------------------------------

  let pickerDir = '';

  /** Chemin choisi (null : annulé). [filters] : [{ name, extensions }] comme la fenêtre de Windows. */
  function pickPath({ folder = false, filters = [] } = {}) {
    if (!S.shell.active && !document.body.classList.contains('pad-input')) {
      return folder ? call(rc.dialog.pickFolder) : call(rc.dialog.pickFile, filters);
    }
    const extensions = filters.flatMap((f) => f.extensions || []).map((e) => e.toLowerCase());
    return new Promise((resolve) => {
      let done = false;
      let current = null;
      const finish = (value) => {
        if (done) return;
        done = true;
        clearInterval(watch);
        resolve(value);
      };
      const root = modal({ title: t(folder ? 'picker.folder' : 'picker.file'), body: '<div class="picker" id="picker"></div>', buttons: [{ label: t('app.cancel'), kind: 'ghost', onClick: () => finish(null) }] });
      $('.modal', root).classList.add('picker-modal');
      // Fenêtre fermée autrement (Échap, B, clic à côté) : annulé.
      const watch = setInterval(() => {
        if (!$('#picker')) finish(null);
      }, 300);
      const box = $('#picker', root);
      box.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || !current?.path) return;
        e.preventDefault();
        e.stopPropagation();
        open(current.parent || '');
      });
      const label = (e) => (e.kind === 'place' ? t(`picker.place.${e.id}`) : e.kind === 'drive' ? `${e.name || t('picker.drive')} (${e.path.slice(0, 2)})` : e.name);
      const detail = (e) => (e.kind === 'drive' && e.total ? t('picker.free', { free: formatSize(e.free), total: formatSize(e.total) }) : e.kind === 'file' ? formatSize(e.size) : e.kind === 'place' ? e.path : '');
      const kindIcon = { place: 'folder', drive: 'drive', dir: 'folder', file: 'file' };
      const open = async (path) => {
        let data;
        try {
          data = await call(rc.files.list, path);
        } catch (err) {
          if (path) return open('');
          toast(err.message, { type: 'error' });
          return;
        }
        if (!box.isConnected) return;
        current = data;
        pickerDir = data.path;
        const shown = data.entries.filter((e) => e.kind !== 'file' || (!folder && (!extensions.length || extensions.includes(e.name.split('.').pop().toLowerCase()))));
        box.innerHTML = `<div class="picker-head">
            ${data.path ? `<button class="btn" id="pickerUp">${icon('back', 18)} ${esc(t('picker.up'))}</button>` : ''}
            <span class="mono grow">${esc(data.path || t('picker.root'))}</span>
            ${folder && data.path ? `<button class="btn primary" id="pickerHere">${esc(t('picker.choose'))}</button>` : ''}
          </div>
          <div class="picker-list">${shown.map((e, i) => `<button class="picker-item" data-pick="${i}">${icon(kindIcon[e.kind], 22)}<span class="grow">${esc(label(e))}</span><span class="muted">${esc(detail(e))}</span></button>`).join('') || `<p class="muted">${esc(t('picker.empty'))}</p>`}</div>`;
        $('#pickerUp', box)?.addEventListener('click', () => open(data.parent || ''));
        $('#pickerHere', box)?.addEventListener('click', () => {
          root.innerHTML = '';
          finish(data.path);
        });
        for (const el of $$('[data-pick]', box)) {
          el.onclick = () => {
            const e = shown[Number(el.dataset.pick)];
            if (e.kind !== 'file') return open(e.path);
            root.innerHTML = '';
            finish(e.path);
          };
        }
        ($('[data-pick]', box) || $('#pickerHere', box) || $('#pickerUp', box))?.focus();
      };
      open(pickerDir);
    });
  }

  // ---------------------------------------------------------------------------
  // Barre d'aide des boutons de la manette, en bas de l'écran quand la manette sert : boutons utiles
  // selon l'écran, la fenêtre ouverte et l'élément sélectionné.
  // ---------------------------------------------------------------------------

  const hintsBar = document.createElement('div');
  hintsBar.id = 'hints';
  hintsBar.setAttribute('aria-hidden', 'true');
  document.body.append(hintsBar);
  // Boutons dessinés selon la manette qui sert (gamepad.js : body data-pad) : Xbox par défaut,
  // PlayStation (✕ ○ □ △, L1 / R1, Options) pour une manette Sony, Nintendo (B A Y X, L / R, +).
  const padFamily = () => (['ps', 'nintendo'].includes(document.body.dataset.pad) ? document.body.dataset.pad : 'xbox');
  const padLabel = (b) => window.RomCloudGamepad.buttonLabel(padFamily(), b);
  const hintBtn = (b) => {
    const family = padFamily();
    const text = b === 'START' ? ({ ps: '≡', nintendo: '+' }[family] || '☰') : padLabel(b);
    return `<span class="hint-btn b-${b.toLowerCase()} pad-${family}">${text}</span>`;
  };

  function hintsFor() {
    const el = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    if ($('#modalRoot').innerHTML || $('#setupRoot').innerHTML) return [['A', t('hint.select')], ['B', $('#pickerUp') ? t('hint.up') : t('hint.close')]];
    const list = [];
    if (el?.closest('[data-card]')) list.push(['A', t('hint.play')], ['X', t('hint.details')]);
    else if (el?.closest('[data-system]')) list.push(['A', t('hint.open')]);
    else list.push(['A', t('hint.select')]);
    if (!rootScreen() && S.route.name !== 'twitch' && S.route.name !== 'youtube') list.push(['B', t('hint.back')]);
    list.push(['Y', t('hint.search')], ['LB', t('hint.tabs')]);
    if (S.shell.active) list.push(['START', t('hint.menu')]);
    return list;
  }

  let hintsFrame = 0;
  function paintHints() {
    cancelAnimationFrame(hintsFrame);
    hintsFrame = requestAnimationFrame(() => {
      if (!document.body.classList.contains('pad-input')) return;
      hintsBar.innerHTML = hintsFor().map(([b, label]) => `<span class="hint">${b === 'LB' ? hintBtn('LB') + hintBtn('RB') : hintBtn(b)}<span>${esc(label)}</span></span>`).join('');
    });
  }
  document.addEventListener('focusin', paintHints);
  document.addEventListener('padfamily', paintHints);
  for (const type of ['mousedown', 'keydown']) document.addEventListener(type, () => { pendingFocus = null; }, true);
  for (const el of [$('#modalRoot'), $('#setupRoot')]) new MutationObserver(paintHints).observe(el, { childList: true });
  new MutationObserver(paintHints).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  // ---------------------------------------------------------------------------
  // Mémoire du focus : en revenant sur un écran (retour, onglet L / R), l'élément qu'on y avait
  // quitté est de nouveau sélectionné (jeu, système, section des paramètres).
  // ---------------------------------------------------------------------------

  /** Sélecteur de l'élément sélectionné dans la page, pour le retrouver après un nouvel affichage. */
  function focusMemo() {
    const el = document.activeElement;
    if (!el || el === document.body || !$('#main').contains(el)) return null;
    const card = el.closest('[data-card]');
    if (card) return `[data-card="${CSS.escape(card.dataset.card)}"]`;
    const system = el.closest('[data-system]');
    if (system) return `[data-system="${CSS.escape(system.dataset.system)}"]`;
    const section = el.closest('[data-section]');
    if (section) return `[data-section="${CSS.escape(section.dataset.section)}"]`;
    return el.id ? `#${CSS.escape(el.id)}` : null;
  }

  /**
   * Élément [selector] sélectionné dès qu'il est affiché, et de nouveau pendant 3 s si l'écran se
   * redessine (accueil : jeux locaux, favoris et parties à reprendre arrivent en plusieurs fois).
   */
  let pendingFocus = null;
  function restoreFocus(selector) {
    pendingFocus = selector ? { route: S.route, selector, until: performance.now() + 3000 } : null;
    if (!pendingFocus) return;
    const attempt = () => {
      if (applyPendingFocus() || !pendingFocus) return;
      if (performance.now() < pendingFocus.until) return requestAnimationFrame(attempt);
      // Élément disparu (jeu supprimé…) : la carte de la bannière, comme à l'ordinaire.
      pendingFocus = null;
      focusShownCard();
    };
    requestAnimationFrame(attempt);
  }

  /** Élément retenu par restoreFocus sélectionné s'il est affiché ; vrai si c'est fait. */
  function applyPendingFocus() {
    const p = pendingFocus;
    if (!p) return false;
    if (S.route !== p.route || performance.now() > p.until) {
      pendingFocus = null;
      return false;
    }
    if ($('#modalRoot').innerHTML) return false;
    const el = $$(`#main ${p.selector}`).find((x) => x.getBoundingClientRect().width);
    if (!el) return false;
    const active = document.activeElement;
    if (active === el) return true;
    // Sélection déplacée depuis (manette) : plus rien à rétablir.
    if (p.done && active && active !== document.body && active.isConnected) {
      pendingFocus = null;
      return false;
    }
    p.done = true;
    if (padNav?.focus) padNav.focus(el);
    else {
      if (!el.matches('button, input, select, a[href]') && !el.hasAttribute('tabindex')) el.tabIndex = -1;
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'nearest' });
    }
    return true;
  }

  // ---------------------------------------------------------------------------
  // Démarrage
  // ---------------------------------------------------------------------------

  $('#backBtn').innerHTML = icon('back');
  $('#backBtn').title = t('app.back');
  $('#backBtn').onclick = back;
  /** Textes fixes de la barre du haut, à reposer quand la langue change. */
  function paintTopbarTexts() {
    $('#backBtn').title = t('app.back');
    $('#navHome').textContent = t('nav.home');
    $('#navSystems').textContent = t('nav.systems');
    $('#navTwitch').textContent = t('nav.twitch');
  $('#navYoutube').textContent = t('nav.youtube');
    paintProfileButtons();
  }
  paintTopbarTexts();
  // Navigation à la manette ; touches rappelées à la première utilisation.
  const padNav = window.RomCloudGamepad.start();
  // Fabricants des manettes vues comme des manettes Xbox (XInput) : une PS3 par un pilote XInput
  // affiche ✕ ○ □ △.
  if (rc.console?.padVendors) call(rc.console.padVendors).then((v) => padNav.setXinputVendors(v)).catch(() => {});
  rc.console?.onPadVendors?.((v) => padNav.setXinputVendors(v));
  // Manette au fabricant inconnu (branchée ou premier appui) : ses boutons sont demandés, une fois.
  document.addEventListener('padask', ({ detail }) => {
    // Autre fenêtre ouverte, manettes lues par la page : demandé un peu plus tard.
    if ($('#modalRoot').innerHTML || $('#setupRoot').innerHTML || document.body.classList.contains('pad-capture')) {
      return setTimeout(() => document.dispatchEvent(new CustomEvent('padask', { detail })), 3000);
    }
    const name = /xinput/i.test(detail.id) ? '' : String(detail.id).replace(/\s*\(.*$/, '').trim();
    const option = (f) => `<option value="${f}"${f === detail.family ? ' selected' : ''}>${esc(t(`pad.family_${f}`))}</option>`;
    const root = modal({
      title: t('pad.askTitle'),
      body: `<p>${esc(name ? t('pad.askTextName', { name }) : t('pad.askText'))}</p>
        <label class="set-field">${esc(t('pad.askLabel'))}<select id="padFamilyPick">${['xbox', 'ps', 'nintendo'].map(option).join('')}</select></label>
        <p class="muted small">${esc(t('pad.askHint'))}</p>`,
      buttons: [{ label: t('pad.askOk'), kind: 'primary', onClick: () => padNav.chooseFamily(detail.key, pick.value) }],
    });
    const pick = $('#padFamilyPick', root);
    pick.focus();
  });
  // Clavier virtuel sur les champs de texte : en mode console, ou quand la manette sert.
  window.RomCloudOsk.init({
    enabled: () => Boolean(S.shell.active) || document.body.classList.contains('pad-input'),
    language: () => window.I18N.language,
    labels: () => ({
      space: t('osk.space'),
      enter: t('osk.enter'),
      help: t('osk.help', { a: padLabel('A'), b: padLabel('B'), x: padLabel('X'), y: padLabel('Y'), l: padLabel('LB'), r: padLabel('RB'), start: padLabel('START') }),
    }),
  });
  document.addEventListener('padconnected', () => toast(t('pad.connected'), { duration: 8000 }));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('#modalRoot').innerHTML) $('#modalRoot').innerHTML = '';
    else if (e.key === 'Escape' && (setup || exePopup)) closeSetup();
    else if ((e.key === 'Escape' || (e.altKey && e.key === 'ArrowLeft')) && !rootScreen() && S.route.name !== 'twitch' && S.route.name !== 'youtube' && !e.target.matches('input')) back();
  });
  // Bouton « précédent » de la souris (bouton 3) : fenêtre ouverte fermée, sinon retour, là où la
  // flèche de retour est affichée ; bouton « suivant » (bouton 4) : clic sur ce qui est sous le
  // pointeur. Navigation du navigateur intégré empêchée (boutons 3 et 4).
  const mouseHistoryButton = (e) => e.button === 3 || e.button === 4;
  document.addEventListener('mousedown', (e) => {
    if (mouseHistoryButton(e)) e.preventDefault();
  });
  document.addEventListener('mouseup', (e) => {
    if (!mouseHistoryButton(e)) return;
    e.preventDefault();
    if (e.button === 4) {
      const target = e.target instanceof Element ? e.target : null;
      // Champ de saisie : sélectionné, comme au clic ; le reste : clic (mêmes actions qu'au bouton gauche).
      if (target?.matches('input:not([type=checkbox]):not([type=radio]), textarea, select')) target.focus();
      else target?.click();
      return;
    }
    if ($('#modalRoot').innerHTML) $('#modalRoot').innerHTML = '';
    else if (!$('#backBtn').classList.contains('hidden')) back();
  });
  // Erreurs de l'interface signalées à l'administration (avec le profil connecté).
  window.addEventListener('error', (e) => rc.account.reportError({ context: 'ui', message: e.message, details: e.error?.stack }));
  window.addEventListener('unhandledrejection', (e) => rc.account.reportError({ context: 'ui', message: String(e.reason?.message || e.reason), details: e.reason?.stack }));

  // Au retour dans l'application (fin de partie), met à jour les jeux présents.
  window.addEventListener('focus', async () => {
    await refreshDownloaded();
    if (S.route.name === 'games') renderGamesBody();
  });

  // Barre du haut opaque dès que le contenu défile dessous (mode immersif).
  // Carrousel : la bannière reste fixe sous la barre, qui reste translucide.
  $('#main').addEventListener('scroll', (e) => {
    $('.topbar').classList.toggle('scrolled', e.target.scrollTop > 8 && !$('.carousel-head'));
  });

  // Fin du défilement : la carte coupée par le haut (sous la bannière du carrousel : la rangée) est
  // montrée en entier si plus de la moitié en est visible, sinon la suivante est remontée en haut.
  let snapTimer = 0;
  $('#main').addEventListener('onscrollend' in window ? 'scrollend' : 'scroll', () => {
    clearTimeout(snapTimer);
    snapTimer = setTimeout(snapCards, 'onscrollend' in window ? 0 : 160);
  });

  function snapCards() {
    const main = $('#main');
    const head = $('.carousel-head', main);
    const items = $('.carousel', main) ? $$('.row', main) : $$('.system-card, .cards-grid .game-card', main);
    if (!items.length) return;
    const top = main.getBoundingClientRect().top + (head ? head.offsetHeight : 0);
    const boxes = items.map((el) => el.getBoundingClientRect());
    const cut = boxes.find((r) => r.top < top - 1 && r.bottom > top + 1);
    if (!cut) return;
    let delta = cut.top - top;
    if (cut.bottom - top < cut.height / 2) {
      const next = Math.min(...boxes.filter((r) => r.top >= cut.bottom - 1).map((r) => r.top));
      if (!Number.isFinite(next)) return;
      delta = next - top;
      // Bas de la page déjà atteint : la suivante ne peut pas monter plus haut.
      if (main.scrollTop + delta > main.scrollHeight - main.clientHeight + 1) return;
    }
    main.scrollBy({ top: delta, behavior: 'smooth' });
  }

  // ---------------------------------------------------------------------------
  // Mise à jour de l'application (vérifiée au chargement)
  // ---------------------------------------------------------------------------

  /** Ligne « Mises à jour » d'À propos : dernière recherche, et le bouton qui la refait ou installe. */
  function appUpdateHtml() {
    const { searching, result } = S.appUpdate;
    const update = result?.state === 'available' ? result.update : null;
    const hint = searching
      ? t('update.searching')
      : !result
        ? t('update.hint')
        : update
          ? t('update.text', { version: update.version, installed: update.installed })
          : result.state === 'upToDate'
            ? t('update.upToDate', { version: result.installed })
            : result.state === 'dev'
              ? t('update.dev')
              : t('update.error', { error: result.error || t('update.offline') });
    const button = update
      ? `<button class="btn primary" id="appUpdateInstall">${icon('cloud', 18)} ${esc(t('update.installVersion', { version: update.version }))}</button>`
      : `<button class="btn" id="appUpdateCheck"${searching ? ' disabled' : ''}>${icon('refresh', 18)} ${esc(t('update.check'))}</button>`;
    return `<div class="set-row"><div class="grow"><span class="name">${esc(t('update.section'))}</span><span class="hint">${esc(hint)}</span></div>${button}</div>${update ? changesHtml(update) : ''}`;
  }

  function bindAppUpdate() {
    const row = $('#appUpdateRow');
    if (!row) return;
    $('#appUpdateCheck', row)?.addEventListener('click', searchAppUpdate);
    $('#appUpdateInstall', row)?.addEventListener('click', () => installUpdate(S.appUpdate.result.update));
  }

  /** Repeint la ligne en gardant la sélection de la manette sur son bouton. */
  function paintAppUpdate() {
    const row = $('#appUpdateRow');
    if (!row) return;
    const hadFocus = row.contains(document.activeElement);
    row.innerHTML = appUpdateHtml();
    bindAppUpdate();
    if (hadFocus) $('button:not([disabled])', row)?.focus();
  }

  async function searchAppUpdate() {
    if (S.appUpdate.searching) return;
    S.appUpdate.searching = true;
    paintAppUpdate();
    const result = await call(rc.update.status).catch((err) => ({ state: 'error', error: err.message }));
    Object.assign(S.appUpdate, { searching: false, result });
    paintAppUpdate();
  }

  async function checkUpdate() {
    const update = await call(rc.update.check).catch(() => null);
    if (!update) return;
    modal({
      title: t('update.title'),
      body: `<p>${esc(t('update.text', { version: update.version, installed: update.installed }))}</p>
        <p class="muted">${esc(t(update.portable ? 'update.portable' : 'update.installer', { size: update.size ? formatSize(update.size) : t('update.sizeUnknown') }))}</p>
        ${changesHtml(update)}`,
      buttons: [
        { label: t('update.later'), kind: 'ghost' },
        { label: t('update.install'), kind: 'primary', onClick: () => installUpdate(update) },
      ],
    });
  }

  /** Modifications depuis la version installée, par version (repliées). */
  function changesHtml(update) {
    const groups = update.changes || [];
    if (!groups.length) return '';
    return `<details class="update-changes">
      <summary>${esc(t('update.changes', { installed: update.installed, version: update.version }))}</summary>
      ${groups.map((g) => `<h4>v${esc(g.version)}</h4><ul>${g.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`).join('')}
    </details>`;
  }

  async function installUpdate(update) {
    const root = modal({
      title: t('update.downloading', { version: update.version }),
      body: `<div class="progress update-progress"><div style="width:0%"></div></div>
        <p class="muted" id="updateBytes">${esc(formatSize(0))}${update.size ? ` / ${esc(formatSize(update.size))}` : ''}</p>`,
      buttons: [],
    });
    rc.update.onProgress(({ bytes, total: announced }) => {
      // Taille annoncée par le téléchargement, sinon celle trouvée en cherchant la mise à jour.
      const total = announced || update.size;
      const bar = $('.progress > div', root);
      if (bar && total) bar.style.width = `${Math.min(100, Math.round((bytes / total) * 100))}%`;
      const text = $('#updateBytes', root);
      if (!text) return;
      if (total && bytes >= total) text.textContent = t('update.restarting');
      else text.textContent = total ? `${formatSize(bytes)} / ${formatSize(total)}` : formatSize(bytes);
    });
    try {
      await call(rc.update.install); // RomCloud se ferme puis se relance une fois à jour
    } catch (err) {
      root.innerHTML = '';
      toast(t('update.failed', { error: err.message }), { type: 'error' });
    }
  }

  // Fenêtre Twitch fermée : réglages relus (niveau d'amélioration de l'image changé pendant le direct).
  rc.twitch.onClosed?.(async () => {
    S.settings = await call(rc.settings.get).catch(() => S.settings);
  });

  // Retour du jeu (moteur intégré fermé) : la fiche affiche « Reprendre » si la partie a été sauvegardée.
  window.addEventListener('focus', () => {
    if (S.route.name === 'game' && !$('#modalRoot').innerHTML) renderGame();
  });

  (async function init() {
    S.settings = await call(rc.settings.get);
    window.I18N.setLanguage(S.settings.effectiveLanguage);
    paintTopbarTexts();
    // Tout ce qui est sur le PC, en même temps (systèmes : dernière liste gardée) ; l'interface
    // s'affiche avant d'interroger le serveur.
    const [downloads, cast, account, peers, shell, connectivity, cachedSystems] = await Promise.all([
      call(rc.downloads.states),
      call(rc.cast.state),
      call(rc.account.state).catch(() => ({ signedIn: false })),
      call(rc.netplay.peers).catch(() => []),
      call(rc.shellMode.state).catch(() => S.shell),
      call(rc.connectivity.state).catch(() => S.connectivity),
      S.settings.serverUrl ? call(rc.api.cachedSystems).catch(() => null) : null,
    ]);
    Object.assign(S, { downloads, cast, account, peers, shell, connectivity });
    if (cachedSystems?.data?.length) S.systems = cachedSystems.data;
    paintProfileButtons();
    applyConsole();
    render();
    hideSplash();
    checkUpdate();
    if (S.account.signedIn) {
      call(rc.account.playtime).then((playtime) => {
        S.playtime = playtime;
        scheduleHomeRender();
      }).catch(() => {});
    }
    // Mode en ligne ou hors ligne : le serveur est sondé une fois à l'ouverture (hors ligne, il n'est
    // plus interrogé jusqu'à ce que la pastille soit touchée) ; puis les systèmes à jour.
    if (S.settings.serverUrl) {
      const state = await call(rc.connectivity.check).catch(() => null);
      if (state) {
        paintConnectivity(state);
        askUploadPending(state.pendingSaves);
      }
      await loadSystems();
    } else {
      askUploadPending(S.connectivity.pendingSaves);
    }
    // Ouvert par le raccourci d'un jeu sur le bureau (puis raccourcis utilisés RomCloud ouvert).
    if (rc.shortcut) {
      playFromShortcut(await call(rc.shortcut.pending).catch(() => null));
      rc.shortcut.onPlay(playFromShortcut);
    }
  })().finally(hideSplash);

  function hideSplash() {
    const el = $('#splash');
    if (!el || el.classList.contains('gone')) return;
    el.classList.add('gone');
    setTimeout(() => el.remove(), 450);
  }
})();
