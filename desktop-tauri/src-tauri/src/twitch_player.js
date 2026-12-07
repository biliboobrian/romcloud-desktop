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
    // Blocage des pubs : pubs « Stream Display Ads » (bandeau en bas, colonne à gauche ou à droite,
    // « squeezeback ») retirées. Le lecteur y rétrécit la vidéo et la remonte pour laisser la place à
    // la pub : elle garde tout le cadre.
    if (/*ADBLOCK*/false) {
      style.textContent += '[class*="stream-display-ad__"], .pushdown-sda__landscape-upsell { display: none !important; }'
        + '[class*="video-player--stream-display-ad_"] { position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important;'
        + ' max-width: none !important; max-height: none !important; transform: none !important; transition: none !important; }';
    }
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

    // --- Amélioration de l'image (réglage « twitchEnhance », donné par la page : twitch.js) ---
    // La vidéo est redessinée dans un canvas WebGL posé juste au-dessus d'elle (sous les commandes du
    // lecteur), à la taille de l'écran : débanding (dégradés en escalier du flux compressé) dans les
    // zones unies, netteté adaptative façon AMD FidelityFX CAS ailleurs, puis un léger tramage. Une
    // image par image vidéo (requestVideoFrameCallback). Échec de WebGL : la vidéo d'origine reste.
    const ENHANCE = {
      light: { sharp: 0.35, threshold: 0.010, radius: 10 },
      strong: { sharp: 1.0, threshold: 0.018, radius: 16 },
    };
    const VERT = '#version 300 es\nin vec2 p; out vec2 uv; void main() { uv = vec2(p.x, -p.y) * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }';
    const FRAG = `#version 300 es
      precision highp float;
      in vec2 uv; out vec4 color;
      uniform sampler2D tex; uniform vec2 srcSize; uniform float sharp; uniform float threshold; uniform float radius; uniform float seed;
      float hash(vec2 v) { return fract(sin(dot(v, vec2(12.9898, 78.233)) + seed) * 43758.5453); }
      vec3 at(vec2 o) { return texture(tex, uv + o / srcSize).rgb; }
      float range3(vec3 v) { return max(v.r, max(v.g, v.b)); }
      void main() {
        // Voisinage 3 × 3 en pixels de la vidéo (lecture bilinéaire : agrandissement inclus).
        vec3 a = at(vec2(-1, -1)), b = at(vec2(0, -1)), c = at(vec2(1, -1));
        vec3 d = at(vec2(-1, 0)), e = at(vec2(0, 0)), f = at(vec2(1, 0));
        vec3 g = at(vec2(-1, 1)), h = at(vec2(0, 1)), i = at(vec2(1, 1));
        // CAS : poids négatif des voisins d'autant plus faible que le contraste local est fort.
        vec3 mn = min(min(min(d, e), min(f, b)), h);
        vec3 mn2 = min(mn, min(min(a, c), min(g, i)));
        vec3 mx = max(max(max(d, e), max(f, b)), h);
        vec3 mx2 = max(mx, max(max(a, c), max(g, i)));
        float contrast = range3(mx2 - mn2);
        mn += mn2; mx += mx2;
        vec3 amp = sqrt(clamp(min(mn, 2.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0));
        vec3 w = -amp / mix(8.0, 5.0, sharp);
        vec3 sharpened = clamp((b * w + d * w + f * w + h * w + e) / (1.0 + 4.0 * w), 0.0, 1.0);
        // Débanding : moyenne de 4 points tirés au hasard autour, si tous sont proches du centre.
        float angle = hash(gl_FragCoord.xy) * 6.2832;
        float dist = radius * (0.35 + 0.65 * hash(gl_FragCoord.yx + 7.0));
        vec2 o = vec2(cos(angle), sin(angle)) * dist;
        vec3 s1 = at(o), s2 = at(-o), s3 = at(vec2(-o.y, o.x)), s4 = at(vec2(o.y, -o.x));
        float diff = max(max(range3(abs(s1 - e)), range3(abs(s2 - e))), max(range3(abs(s3 - e)), range3(abs(s4 - e))));
        vec3 smoothed = diff < threshold * 2.0 ? (s1 + s2 + s3 + s4) * 0.25 : e;
        // Zone unie : image lissée ; détails : image plus nette.
        vec3 outc = mix(smoothed, sharpened, smoothstep(threshold, threshold * 3.0, contrast));
        // Tramage d'un demi-niveau (pas de nouvelles marches en 8 bits).
        outc += (hash(gl_FragCoord.xy + 3.1) - 0.5) / 255.0;
        color = vec4(outc, 1.0);
      }`;
    let enhanceLevel = 'off';
    let fx = null; // { video, canvas, gl, program, uniforms, handle }

    function compile(gl) {
      const shader = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const program = gl.createProgram();
      gl.attachShader(program, shader(gl.VERTEX_SHADER, VERT));
      gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(program, 'p');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      const u = {};
      for (const name of ['srcSize', 'sharp', 'threshold', 'radius', 'seed']) u[name] = gl.getUniformLocation(program, name);
      return u;
    }

    function detach() {
      if (!fx) return;
      if (fx.handle && fx.video.cancelVideoFrameCallback) fx.video.cancelVideoFrameCallback(fx.handle);
      fx.canvas.remove();
      fx.gl.getExtension('WEBGL_lose_context')?.loseContext();
      fx = null;
    }

    // Canvas calé sur la vidéo (même boîte, image « contain ») ; tampon à la taille affichée.
    function place() {
      const { video, canvas } = fx;
      const s = canvas.style;
      s.left = video.offsetLeft + 'px';
      s.top = video.offsetTop + 'px';
      s.width = video.offsetWidth + 'px';
      s.height = video.offsetHeight + 'px';
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh) return false;
      const scale = Math.min(video.offsetWidth / vw, video.offsetHeight / vh) * (window.devicePixelRatio || 1);
      const w = Math.max(1, Math.min(3840, Math.round(vw * scale)));
      const h = Math.max(1, Math.min(2160, Math.round(vh * scale)));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      return true;
    }

    function draw() {
      if (!fx) return;
      const { video, gl, u } = fx;
      fx.handle = 0;
      try {
        if (place() && video.readyState >= 2) {
          const p = ENHANCE[enhanceLevel];
          gl.viewport(0, 0, fx.canvas.width, fx.canvas.height);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
          gl.uniform2f(u.srcSize, video.videoWidth, video.videoHeight);
          gl.uniform1f(u.sharp, p.sharp);
          gl.uniform1f(u.threshold, p.threshold);
          gl.uniform1f(u.radius, p.radius);
          gl.uniform1f(u.seed, (performance.now() % 1000) / 100);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          fx.canvas.style.visibility = 'visible';
        }
      } catch (e) {
        // Vidéo illisible par WebGL (image d'une autre origine…) : traitement abandonné.
        note('amélioration de l\'image abandonnée : ' + e.message);
        enhanceLevel = 'off';
        return detach();
      }
      fx.handle = video.requestVideoFrameCallback ? video.requestVideoFrameCallback(draw) : requestAnimationFrame(draw);
    }

    function attach(video) {
      detach();
      const canvas = document.createElement('canvas');
      canvas.setAttribute('data-romcloud', 'enhance');
      canvas.style.cssText = 'position:absolute;pointer-events:none;object-fit:contain;visibility:hidden;';
      const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: false, desynchronized: true });
      if (!gl) return note('amélioration de l\'image : pas de WebGL 2');
      try {
        fx = { video, canvas, gl, u: compile(gl), handle: 0 };
      } catch (e) {
        return note('amélioration de l\'image : ' + e.message);
      }
      video.insertAdjacentElement('afterend', canvas);
      // Vidéo en pause : la dernière image traitée reste ; elle est redessinée à la reprise.
      video.addEventListener('playing', () => fx && fx.video === video && !fx.handle && draw());
      draw();
    }

    // Vidéo remplacée (rechargement du lecteur après une pub) ou niveau changé : canvas refait.
    function syncEnhance() {
      const video = document.querySelector('video');
      if (enhanceLevel === 'off' || !ENHANCE[enhanceLevel] || !video) return detach();
      if (!fx || fx.video !== video || !fx.canvas.isConnected) attach(video);
    }
    setInterval(syncEnhance, 500);
    window.addEventListener('message', (e) => {
      if (e.origin !== 'https://tauri.localhost' || !e.data || e.data.romcloud !== 'enhance') return;
      enhanceLevel = ENHANCE[e.data.level] ? e.data.level : 'off';
      syncEnhance();
    });
    // Niveau demandé à la page au démarrage (puis envoyé par elle à chaque changement).
    if (window.parent !== window) window.parent.postMessage({ romcloud: 'enhance-request' }, 'https://tauri.localhost');
    // Suivi (outils de développement).
    window.__romcloudEnhance = () => ({ level: enhanceLevel, active: !!fx, size: fx ? [fx.canvas.width, fx.canvas.height] : null });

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
