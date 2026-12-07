# vaft (TwitchAdSolutions)

`vaft.user.js` : copie de
https://github.com/pixeltris/TwitchAdSolutions/blob/master/vaft/vaft.user.js (version 37.0.0,
dépôt archivé le 5 mars 2026), sous licence MIT (`LICENSE`).

**Modifiée pour RomCloud** (passages marqués « RomCloud ») : quand le lecteur demande la liste des
qualités d'un direct, vaft la demande d'abord à RomCloud (`window.__romcloudWarm`, défini par
`src/twitch_player.js`). RomCloud y répond avec une session ouverte d'avance dont la pub d'entrée
est déjà écoulée (`src/twitch_warm.rs`), sinon la requête de Twitch part normalement.

Injecté par `src/twitch.rs` dans le cadre du lecteur intégré (`player.twitch.tv`) de la fenêtre
Twitch quand le réglage « Bloquer les pubs » est activé.
