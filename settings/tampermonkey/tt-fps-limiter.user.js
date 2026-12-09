// ==UserScript==
// @name         TT — limiteur de fps adaptatif
// @namespace    tt-local
// @version      1.0
// @match        http://127.0.0.1:8765/*
// @match        http://localhost:8765/*
// @run-at       document-start
// @grant        none
// ==/UserScript==
//
// Plafonne requestAnimationFrame dans la page ET les iframes (chaque panneau
// du terminal a sa propre boucle de rendu). Quand une frame coûte cher, le
// débit redescend encore — les frames sont "laissées courir" au lieu de
// saturer le thread principal, ce qui laisse du CPU au pipeline de données.
//
// Réglage : localStorage['tt-fps-cap'] = fps max (défaut 30). 0 = désactivé.
// Pas de panneau UI volontairement : script d'appoint en attendant un
// limiteur vendor.

(function () {
  'use strict';

  let cap = 30;
  try { cap = parseFloat(localStorage.getItem('tt-fps-cap')) || 30; } catch (e) {}
  if (!(cap > 0)) return;

  const interval = 1000 / cap;
  const origRaf = window.requestAnimationFrame.bind(window);
  const origCaf = window.cancelAnimationFrame.bind(window);

  // coût moyen d'une frame (moyenne exponentielle), partagé par contexte
  let emaCost = 0;
  const ALPHA = 0.12;

  const live = new Map(); // id retourné -> état annulable

  window.requestAnimationFrame = function (cb) {
    const st = { cancelled: false, key: 0 };
    let t0 = 0;

    const loop = (t) => {
      if (st.cancelled) { live.delete(st.key); return; }
      if (!t0) t0 = t;
      // cadence effective : plafond fixe, élargi si les frames coûtent cher
      const eff = Math.max(interval, emaCost * 1.3);
      if (t - t0 >= eff - 4) { // tolérance jitter vsync
        live.delete(st.key);
        const a = performance.now();
        cb(t);
        const d = performance.now() - a;
        emaCost = emaCost ? emaCost + ALPHA * (d - emaCost) : d;
        return;
      }
      origRaf(loop); // frame sauté : on attend le vsync suivant
    };

    const id = origRaf(loop);
    st.key = id;
    live.set(id, st);
    return id;
  };

  window.cancelAnimationFrame = function (id) {
    const st = live.get(id);
    if (st) { st.cancelled = true; live.delete(id); }
    origCaf(id);
  };

  console.log('[TT-FPS] limiteur actif, plafond', cap, 'fps (adaptatif à la baisse si frames lourdes)');
})();
