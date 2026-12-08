// ==UserScript==
// @name         TT — debug journal (identité + capture erreurs)
// @namespace    tt-local
// @version      1.0
// @match        http://127.0.0.1:8765/*
// @match        http://localhost:8765/*
// @run-at       document-start
// @grant        none
// ==/UserScript==
(function () {
  'use strict';
  const P = '[TT-DBG]';
  const KEY = 'hfq-license-identity';

  // --- identité licence ---
  let lic = null;
  try {
    const x = new XMLHttpRequest();
    x.open('GET', '/api/license', false);
    x.send();
    if (x.status === 200) lic = JSON.parse(x.responseText);
  } catch (e) {}
  if (lic && lic.email) {
    const ident = {
      email: String(lic.email).trim().toLowerCase(),
      label: lic.label || null, user_id: lic.user_id || null,
      machine_id: lic.machine_id || null, licensed: lic.licensed !== false,
      expires_at: lic.expires_at || null, updated_at: Date.now(),
    };
    localStorage.setItem(KEY, JSON.stringify(ident));
    window.dispatchEvent(new CustomEvent('hfq:license-identity', { detail: ident }));
    console.log(P, 'identité posée:', ident.email, 'licensed:', ident.licensed);
  } else {
    console.warn(P, 'pas de licence via /api/license');
  }

  // --- capture erreurs ---
  window.addEventListener('error', (e) => {
    console.error(P, 'ERROR', e.message, '@', (e.filename || '').split('/').pop() + ':' + e.lineno + ':' + e.colno);
  }, true);
  window.addEventListener('unhandledrejection', (e) => {
    console.error(P, 'REJECTION', e.reason && (e.reason.stack || e.reason.message || e.reason));
  });
  const origErr = console.error.bind(console);
  console.error = (...a) => { if (!String(a[0]).startsWith(P)) origErr(P, 'console.error>', ...a); };
  const origWarn = console.warn.bind(console);
  console.warn = (...a) => { if (!String(a[0]).startsWith(P)) origWarn(P, 'console.warn>', ...a); };

  // --- état du rendu après quelques secondes ---
  const check = () => {
    const root = document.getElementById('root') || document.getElementById('app') || document.body.firstElementChild;
    const kids = root ? root.children.length : -1;
    const txt = (document.body.innerText || '').trim().length;
    console.log(P, `rendu: url=${location.pathname}${location.search} rootKids=${kids} texte=${txt}o license=${!!localStorage.getItem(KEY)}`);
  };
  window.addEventListener('DOMContentLoaded', () => setTimeout(check, 3000));
  setTimeout(check, 9000);
})();
