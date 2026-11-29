/* Nazari Express — les repères de la carte : entreprises, projets, lieux importants.
   L'administrateur les ajoute avec leur nom et leur position (Plus → Repères sur la carte) ;
   les clients et les livreurs les voient, avec leur nom, sur leurs cartes (suivi du colis, course).
   Les noms viennent de la base : ils ne sont jamais insérés comme du HTML (textContent / gabarits protégés). */
(function (NZ) {
  'use strict';
  const U = NZ.ui, M = NZ.map;
  const { html, raw, str, ic, btn, field, row, empty } = U;
  const A = { roles: ['admin'] };

  /* ---------- catégories : nom, couleur, dessin (nos propres balises) ---------- */
  const KINDS = [
    { k: 'shop', t: 'Commerce, entreprise', c: '#d98a1d', g: '<path d="M5.5 9.5h13l-1 9.5h-11z"/><path d="M9 9.5V8a3 3 0 0 1 6 0v1.5"/>' },
    { k: 'project', t: 'Projet, ONG, bureau', c: '#7a5bc6', g: '<rect x="6" y="4" width="12" height="16" rx="1.5"/><path d="M9.5 8h.01M14.5 8h.01M9.5 12h.01M14.5 12h.01" stroke-width="2.6"/><path d="M10.5 20v-3.5h3V20"/>' },
    { k: 'pharmacy', t: 'Pharmacie', c: '#1e9a55', g: '<path d="M12 6.5v11M6.5 12h11"/>' },
    { k: 'agency', t: 'Agence de transport', c: '#2f80c4', g: '<rect x="5" y="4.5" width="14" height="11" rx="2.2"/><path d="M5 10h14M8 15.5V18M16 15.5V18"/>' },
    { k: 'health', t: 'Santé (hôpital, clinique)', c: '#d44646', g: '<path d="M12 19s-6.5-4.2-6.5-9a3.6 3.6 0 0 1 6.5-2.1A3.6 3.6 0 0 1 18.5 10c0 4.8-6.5 9-6.5 9z"/>' },
    { k: 'school', t: 'École, université', c: '#16899a', g: '<path d="M3.5 9.5 12 5l8.5 4.5L12 14z"/><path d="M7 11.8V15c0 1.2 2.2 2.3 5 2.3s5-1.1 5-2.3v-3.2"/>' },
    { k: 'mosque', t: 'Mosquée', c: '#2b7a5a', g: '<path d="M6 19v-5.5a6 6 0 0 1 12 0V19"/><path d="M4 19h16M12 5.2V3.5"/>' },
    { k: 'market', t: 'Marché', c: '#b5601f', g: '<path d="M4 9.5 5.2 5.5h13.6L20 9.5"/><path d="M4 9.5h16v1.2a2.7 2.7 0 0 1-5.3 0 2.7 2.7 0 0 1-5.4 0A2.7 2.7 0 0 1 4 10.7z"/><path d="M5.5 12.5V19h13v-6.5"/>' },
    { k: 'hotel', t: 'Hôtel, restaurant', c: '#bf4a86', g: '<path d="M4 18V7.5M4 14h16v4M20 14v-2.5A2.5 2.5 0 0 0 17.5 9H11v5"/><circle cx="7.5" cy="11" r="1.4"/>' },
    { k: 'landmark', t: 'Autre repère', c: '#566a5f', g: '<path d="M7 20.5V4.5M7 5h10.5l-2.3 3.8 2.3 3.7H7"/>' },
  ];
  const kindOf = (k) => KINDS.find((x) => x.k === k) || KINDS[KINDS.length - 1];
  const glyph = (kd, size) => '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '" fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + kd.g + '</svg>';
  const badge = (kd) => '<div class="in"><span class="bd" style="background:' + kd.c + '">' + glyph(kd, 14) + '</span></div>';

  /* ---------- la liste (gardée 2 minutes en mémoire) ---------- */
  const PL = { items: [], at: 0, loading: null };
  const TTL = 2 * 60 * 1000;
  const fetchList = () => NZ.api('place.list', {})
    .then((r) => { PL.items = (r && Array.isArray(r.items)) ? r.items : []; PL.at = Date.now(); return PL.items; });
  /* pour les cartes : jamais d'erreur affichée (la carte marche sans repères si la base n'est pas à jour ou si le réseau est faible) */
  function load(force) {
    if (!force && PL.at && Date.now() - PL.at < TTL) return Promise.resolve(PL.items);
    if (PL.loading) return PL.loading;
    PL.loading = fetchList()
      .catch(() => { PL.at = Date.now() - TTL + 60000; return PL.items; })   // nouvel essai dans 1 minute
      .then((v) => { PL.loading = null; return v; });
    return PL.loading;
  }
  const keep = (r) => { PL.items = (r && Array.isArray(r.items)) ? r.items : PL.items; PL.at = Date.now(); };

  /* ---------- sur une carte : un petit rond coloré, et le nom quand on est assez près ---------- */
  function paint(map) {
    if (!map || typeof map.setMarker !== 'function') return;
    const cur = map.__poi || (map.__poi = new Map());           // id du repère -> « nom|catégorie » affiché
    const seen = new Set();
    PL.items.forEach((it) => {
      const id = 'poi-' + it.id, kd = kindOf(it.kind), sig = it.name + '|' + it.kind;
      seen.add(id);
      if (cur.has(id) && cur.get(id) !== sig) map.removeMarker(id);       // renommé ou changé de catégorie : on le redessine
      map.setMarker(id, { lat: it.lat, lng: it.lng, kind: 'poi k-' + kd.k, label: it.name, html: badge(kd) });
      cur.set(id, sig);
    });
    Array.from(cur.keys()).forEach((id) => { if (!seen.has(id)) { map.removeMarker(id); cur.delete(id); } });
  }
  function attach(map) {
    paint(map);
    load().then(() => paint(map));
  }


  NZ.places = { load, attach, paint, kinds: KINDS, items: () => PL.items };
})((window.NZ = window.NZ || {}));
