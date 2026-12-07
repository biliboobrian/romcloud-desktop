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
    // lecteur), à la taille de l'écran (4K au plus), en trois passes :
    //  1. débanding à la résolution de la vidéo (dégradés en escalier du flux compressé) ;
    //  2. agrandissement AMD FidelityFX Super Resolution 1 « EASU » (suit les contours) quand l'écran
    //     est plus grand que la vidéo, bilinéaire sinon ;
    //  3. netteté FSR 1 « RCAS », puis un léger tramage.
    // Une image par image vidéo (requestVideoFrameCallback). Échec de WebGL : la vidéo d'origine reste.
    // FSR 1 : algorithme d'AMD publié sous licence MIT (GPUOpen FidelityFX), réécrit ici en GLSL.
    const ENHANCE = {
      light: { sharpness: 0.6, threshold: 0.010, radius: 10 },
      strong: { sharpness: 1.0, threshold: 0.018, radius: 16 },
    };
    const VERT = '#version 300 es\nin vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }';
    const HEAD = '#version 300 es\nprecision highp float; precision highp int; out vec4 color;\n';
    // Passe 1 : vidéo vers une texture à sa résolution. La vidéo a son origine en haut ; les textures
    // intermédiaires et le canvas l'ont en bas (comme tout rendu WebGL) : seule cette passe retourne.
    const DEBAND = HEAD + `
      uniform sampler2D tex; uniform vec2 size; uniform float threshold; uniform float radius; uniform float seed;
      float hash(vec2 v) { return fract(sin(dot(v, vec2(12.9898, 78.233)) + seed) * 43758.5453); }
      float range3(vec3 v) { return max(v.r, max(v.g, v.b)); }
      vec3 at(vec2 px) { return texture(tex, px / size).rgb; }
      void main() {
        vec2 px = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
        vec3 e = at(px);
        // Moyenne de 4 points tirés au hasard autour, si tous sont proches du centre (zone unie).
        float angle = hash(gl_FragCoord.xy) * 6.2832;
        vec2 o = vec2(cos(angle), sin(angle)) * radius * (0.35 + 0.65 * hash(gl_FragCoord.yx + 7.0));
        vec3 s1 = at(px + o), s2 = at(px - o), s3 = at(px + vec2(-o.y, o.x)), s4 = at(px + vec2(o.y, -o.x));
        float diff = max(max(range3(abs(s1 - e)), range3(abs(s2 - e))), max(range3(abs(s3 - e)), range3(abs(s4 - e))));
        color = vec4(diff < threshold ? (s1 + s2 + s3 + s4) * 0.25 : e, 1.0);
      }`;
    // Passe 2 : FSR 1 EASU (agrandissement), 12 points autour de la position dans la vidéo.
    const EASU = HEAD + `
      uniform sampler2D tex; uniform vec2 inSize; uniform vec2 outSize;
      vec3 T(ivec2 p) { return texelFetch(tex, clamp(p, ivec2(0), ivec2(inSize) - 1), 0).rgb; }
      float L(vec3 c) { return c.b * 0.5 + (c.r * 0.5 + c.g); }
      void easuSet(inout vec2 dir, inout float len, float w, float lA, float lB, float lC, float lD, float lE) {
        float dc = lD - lC, cb = lC - lB;
        float lenX = max(abs(dc), abs(cb));
        lenX = lenX > 0.0 ? 1.0 / lenX : 0.0;
        float dirX = lD - lB;
        dir.x += dirX * w;
        lenX = clamp(abs(dirX) * lenX, 0.0, 1.0);
        len += lenX * lenX * w;
        float ec = lE - lC, ca = lC - lA;
        float lenY = max(abs(ec), abs(ca));
        lenY = lenY > 0.0 ? 1.0 / lenY : 0.0;
        float dirY = lE - lA;
        dir.y += dirY * w;
        lenY = clamp(abs(dirY) * lenY, 0.0, 1.0);
        len += lenY * lenY * w;
      }
      void easuTap(inout vec3 aC, inout float aW, vec2 off, vec2 dir, vec2 len2, float lob, float clp, vec3 c) {
        vec2 v = vec2(dot(off, dir), dot(off, vec2(-dir.y, dir.x))) * len2;
        float d2 = min(dot(v, v), clp);
        float wB = 0.4 * d2 - 1.0, wA = lob * d2 - 1.0;
        wB *= wB; wA *= wA;
        wB = 1.5625 * wB - 0.5625;
        float w = wB * wA;
        aC += c * w; aW += w;
      }
      void main() {
        vec2 pp = gl_FragCoord.xy * (inSize / outSize) - 0.5;
        vec2 fp = floor(pp);
        pp -= fp;
        ivec2 q = ivec2(fp);
        //    b c
        //  e f g h
        //  i j k l
        //    n o
        vec3 b = T(q + ivec2(0, -1)), c = T(q + ivec2(1, -1));
        vec3 e = T(q + ivec2(-1, 0)), f = T(q), g = T(q + ivec2(1, 0)), h = T(q + ivec2(2, 0));
        vec3 i = T(q + ivec2(-1, 1)), j = T(q + ivec2(0, 1)), k = T(q + ivec2(1, 1)), l = T(q + ivec2(2, 1));
        vec3 n = T(q + ivec2(0, 2)), o = T(q + ivec2(1, 2));
        float bL = L(b), cL = L(c), eL = L(e), fL = L(f), gL = L(g), hL = L(h);
        float iL = L(i), jL = L(j), kL = L(k), lL = L(l), nL = L(n), oL = L(o);
        // Direction et longueur du contour, pondérées sur les 4 points les plus proches.
        vec2 dir = vec2(0.0);
        float len = 0.0;
        easuSet(dir, len, (1.0 - pp.x) * (1.0 - pp.y), bL, eL, fL, gL, jL);
        easuSet(dir, len, pp.x * (1.0 - pp.y), cL, fL, gL, hL, kL);
        easuSet(dir, len, (1.0 - pp.x) * pp.y, fL, iL, jL, kL, nL);
        easuSet(dir, len, pp.x * pp.y, gL, jL, kL, lL, oL);
        float dirR = dot(dir, dir);
        bool zro = dirR < 1.0 / 32768.0;
        dir = zro ? vec2(1.0, 0.0) : dir * inversesqrt(dirR);
        len = len * 0.5;
        len *= len;
        float stretch = dot(dir, dir) / max(abs(dir.x), abs(dir.y));
        vec2 len2 = vec2(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
        float lob = 0.5 + ((1.0 / 4.0 - 0.04) - 0.5) * len;
        float clp = 1.0 / lob;
        vec3 aC = vec3(0.0);
        float aW = 0.0;
        easuTap(aC, aW, vec2(0.0, -1.0) - pp, dir, len2, lob, clp, b);
        easuTap(aC, aW, vec2(1.0, -1.0) - pp, dir, len2, lob, clp, c);
        easuTap(aC, aW, vec2(-1.0, 1.0) - pp, dir, len2, lob, clp, i);
        easuTap(aC, aW, vec2(0.0, 1.0) - pp, dir, len2, lob, clp, j);
        easuTap(aC, aW, vec2(0.0, 0.0) - pp, dir, len2, lob, clp, f);
        easuTap(aC, aW, vec2(-1.0, 0.0) - pp, dir, len2, lob, clp, e);
        easuTap(aC, aW, vec2(1.0, 1.0) - pp, dir, len2, lob, clp, k);
        easuTap(aC, aW, vec2(2.0, 1.0) - pp, dir, len2, lob, clp, l);
        easuTap(aC, aW, vec2(2.0, 0.0) - pp, dir, len2, lob, clp, h);
        easuTap(aC, aW, vec2(1.0, 0.0) - pp, dir, len2, lob, clp, g);
        easuTap(aC, aW, vec2(1.0, 2.0) - pp, dir, len2, lob, clp, o);
        easuTap(aC, aW, vec2(0.0, 2.0) - pp, dir, len2, lob, clp, n);
        // Pas de dépassement (halos) : bornes des 4 points les plus proches.
        vec3 mn = min(min(f, g), min(j, k)), mx = max(max(f, g), max(j, k));
        color = vec4(clamp(aC / aW, mn, mx), 1.0);
      }`;
    // Passe 2 bis : écran pas plus grand que la vidéo, simple réduction bilinéaire.
    const COPY = HEAD + `
      uniform sampler2D tex; uniform vec2 outSize;
      void main() { color = vec4(texture(tex, gl_FragCoord.xy / outSize).rgb, 1.0); }`;
    // Passe 3 : FSR 1 RCAS (netteté) vers le canvas, puis tramage d'un demi-niveau.
    const RCAS = HEAD + `
      uniform sampler2D tex; uniform vec2 outSize; uniform float sharpness; uniform float seed;
      vec3 T(ivec2 p) { return texelFetch(tex, clamp(p, ivec2(0), ivec2(outSize) - 1), 0).rgb; }
      float L(vec3 c) { return c.b * 0.5 + (c.r * 0.5 + c.g); }
      float hash(vec2 v) { return fract(sin(dot(v, vec2(12.9898, 78.233)) + seed) * 43758.5453); }
      void main() {
        ivec2 p = ivec2(gl_FragCoord.xy);
        vec3 b = T(p + ivec2(0, -1)), d = T(p + ivec2(-1, 0)), e = T(p), f = T(p + ivec2(1, 0)), h = T(p + ivec2(0, 1));
        vec3 mn4 = min(min(b, d), min(f, h)), mx4 = max(max(b, d), max(f, h));
        vec3 hitMin = min(mn4, e) / max(4.0 * mx4, vec3(1e-5));
        vec3 hitMax = (1.0 - max(mx4, e)) / min(4.0 * mn4 - 4.0, vec3(-1e-5));
        vec3 lobeRGB = max(-hitMin, hitMax);
        float lobe = max(-0.1875, min(max(lobeRGB.r, max(lobeRGB.g, lobeRGB.b)), 0.0)) * sharpness;
        // Bruit (grain du flux) moins accentué.
        float bL = L(b), dL = L(d), eL = L(e), fL = L(f), hL = L(h);
        float nz = abs(0.25 * (bL + dL + fL + hL) - eL) / max(max(max(bL, dL), max(eL, max(fL, hL))) - min(min(bL, dL), min(eL, min(fL, hL))), 1e-5);
        lobe *= 1.0 - 0.5 * clamp(nz, 0.0, 1.0);
        vec3 c = (lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0);
        c += (hash(gl_FragCoord.xy + 3.1) - 0.5) / 255.0;
        color = vec4(clamp(c, 0.0, 1.0), 1.0);
      }`;
    let enhanceLevel = 'off';
    let fx = null; // { video, canvas, gl, programs, textures, sizes, handle }

    function program(gl, src) {
      const shader = (type, text) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, text);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const prog = gl.createProgram();
      gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, src));
      gl.bindAttribLocation(prog, 0, 'p');
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      const u = {};
      const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
      for (let k = 0; k < count; k++) {
        const name = gl.getActiveUniform(prog, k).name;
        u[name] = gl.getUniformLocation(prog, name);
      }
      return { prog, u };
    }

    function texture(gl) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      return t;
    }

    // Texture intermédiaire [w] × [h] et son framebuffer, refaits si la taille change.
    function target(gl, slot, w, h) {
      if (slot.w === w && slot.h === h) return slot;
      if (!slot.tex) {
        slot.tex = texture(gl);
        slot.fb = gl.createFramebuffer();
      }
      gl.bindTexture(gl.TEXTURE_2D, slot.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, slot.fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, slot.tex, 0);
      slot.w = w;
      slot.h = h;
      return slot;
    }

    function setup(gl) {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      return {
        deband: program(gl, DEBAND),
        easu: program(gl, EASU),
        copy: program(gl, COPY),
        rcas: program(gl, RCAS),
        video: texture(gl),
        src: {},
        up: {},
      };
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
      const fit = Math.min(1, 3840 / (vw * scale), 2160 / (vh * scale));
      const w = Math.max(1, Math.round(vw * scale * fit));
      const h = Math.max(1, Math.round(vh * scale * fit));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      return true;
    }

    function pass(gl, p, out, w, h, input, uniforms) {
      gl.useProgram(p.prog);
      gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fb : null);
      gl.viewport(0, 0, w, h);
      gl.bindTexture(gl.TEXTURE_2D, input);
      for (const [name, value] of Object.entries(uniforms)) {
        const loc = p.u[name];
        if (loc == null) continue;
        if (Array.isArray(value)) gl.uniform2f(loc, value[0], value[1]);
        else gl.uniform1f(loc, value);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    function draw() {
      if (!fx) return;
      const { video, gl, r } = fx;
      fx.handle = 0;
      try {
        if (place() && video.readyState >= 2) {
          const p = ENHANCE[enhanceLevel];
          const vw = video.videoWidth;
          const vh = video.videoHeight;
          const ow = fx.canvas.width;
          const oh = fx.canvas.height;
          const seed = (performance.now() % 1000) / 100;
          gl.bindTexture(gl.TEXTURE_2D, r.video);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
          const src = target(gl, r.src, vw, vh);
          pass(gl, r.deband, src, vw, vh, r.video, { size: [vw, vh], threshold: p.threshold, radius: p.radius, seed });
          const up = target(gl, r.up, ow, oh);
          fx.upscale = ow > vw || oh > vh;
          pass(gl, fx.upscale ? r.easu : r.copy, up, ow, oh, src.tex, { inSize: [vw, vh], outSize: [ow, oh] });
          pass(gl, r.rcas, null, ow, oh, up.tex, { outSize: [ow, oh], sharpness: p.sharpness, seed });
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
        fx = { video, canvas, gl, r: setup(gl), handle: 0, upscale: false };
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
    window.__romcloudEnhance = () => ({ level: enhanceLevel, active: !!fx, size: fx ? [fx.canvas.width, fx.canvas.height] : null, fsr: !!(fx && fx.upscale) });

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
