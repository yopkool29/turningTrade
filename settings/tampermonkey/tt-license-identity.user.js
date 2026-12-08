// ==UserScript==
// @name         TT — identité licence (journal/embed local)
// @namespace    tt-local
// @version      1.0
// @description  Injecte l'identité de licence dans localStorage 'hfq-license-identity'
//               + dispatch 'hfq:license-identity' — ce que le terminal est censé
//               broadcaster (hfq-license-info) mais ne fait pas en mode web.
//               Répare le journal local (page noire / null.auth).
// @match        http://127.0.0.1:8765/*
// @match        http://localhost:8765/*
// @run-at       document-start
// @grant        none
// ==/UserScript==
(function () {
  'use strict';
  const KEY = 'hfq-license-identity';

  let lic = null;
  try {
    // synchrone : l'identité doit exister AVANT que le bundle de l'app ne lise
    const x = new XMLHttpRequest();
    x.open('GET', '/api/license', false);
    x.send();
    if (x.status === 200) lic = JSON.parse(x.responseText);
  } catch (e) { /* pas de licence lisible → on laisse tel quel */ }

  if (lic && lic.email) {
    const ident = {
      email: String(lic.email).trim().toLowerCase(),
      label: lic.label || null,
      user_id: lic.user_id || null,
      machine_id: lic.machine_id || null,
      licensed: lic.licensed !== false,
      expires_at: lic.expires_at || null,
      updated_at: Date.now(),
    };
    localStorage.setItem(KEY, JSON.stringify(ident));
    window.dispatchEvent(new CustomEvent('hfq:license-identity', { detail: ident }));
  }
})();
