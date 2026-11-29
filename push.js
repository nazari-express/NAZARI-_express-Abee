/* Nazari Express — alertes sur le téléphone (notifications Web Push), même application fermée.
   - le téléphone s'inscrit auprès du service de notification de son navigateur (Chrome, etc.) ;
   - la base de données envoie ensuite chaque alerte (commande, livreur, message, annonce, message du jour) ;
   - tout se règle d'un toucher : « Activer » ; l'administrateur règle le message du jour dans Plus → Alertes du téléphone. */
(function (NZ) {
  'use strict';
  const U = NZ.ui, { html, ic, btn, field } = U;
  const store = NZ.store;
  const K_LATER = 'nz.push.later';   // « Plus tard » (7 jours)
  const K_REG = 'nz.push.reg';       // dernier enregistrement { ep, uid, t }
  const DAY = 86400000;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const permission = () => (supported() ? Notification.permission : 'unsupported');   // default | granted | denied | unsupported
  /* le service worker de CE site : on attend que son inscription (demandée par boot.js) soit active.
     Jamais celui d'un autre site, même si les deux applications partageaient la même adresse. */
  async function ownReg(ms) {
    const end = Date.now() + ms;
    const reg = await (NZ.swReg || Promise.resolve(null));
    if (!reg) return new Promise(() => {});
    while (!reg.active) {
      if (Date.now() > end) return new Promise(() => {});
      await sleep(200);
    }
    return reg;
  }
  const swReady = (ms = 6000) => Promise.race([ownReg(ms), sleep(ms).then(() => { throw new Error('Le téléphone n\'est pas prêt, réessayez dans un instant.'); })]);
  // une opération du navigateur qui ne répond jamais ne doit jamais bloquer la suite
  const within = (p, ms, msg) => Promise.race([p, sleep(ms).then(() => { throw new Error(msg || 'Le téléphone ne répond pas. Réessayez dans un instant.'); })]);
  const K_DBG = 'nz.push.dbg';       // dernier contrôle de ce téléphone (affiché en petit dans l'écran des alertes)
  const note = (s) => { try { store.set(K_DBG, { s, t: Date.now() }); } catch (e) { /* ignore */ } };
  const diag = () => {
    const d = store.get(K_DBG, null);
    if (!d || !d.s) return '';
    let h = '';
    try { h = new Date(d.t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); } catch (e) { /* ignore */ }
    return 'Dernier contrôle : ' + d.s + (h ? ' · ' + h : '');
  };
  const fromB64u = (s) => {
    const p = String(s).replace(/-/g, '+').replace(/_/g, '/');
    const b = atob(p + '='.repeat((4 - (p.length % 4)) % 4));
    return Uint8Array.from(b, (c) => c.charCodeAt(0));
  };
  const sameKey = (sub, key) => {
    try {
      const a = new Uint8Array(sub.options.applicationServerKey), b = fromB64u(key);
      return a.length === b.length && a.every((v, i) => v === b[i]);
    } catch (e) { return false; }
  };

  async function current() {
    if (!supported()) return null;
    try { return await within((await swReady(2500)).pushManager.getSubscription(), 3000); } catch (e) { return null; }
  }
  // clé publique donnée par la base (la première fois, la fonction d'envoi la crée : on patiente un peu)
  async function serverKey() {
    for (let i = 0; i < 4; i++) {
      const r = await NZ.api('push.key', {}, { timeout: 8000, retry: 0 });
      if (r && r.key) return r.key;
      await sleep(2500);
    }
    return null;
  }
  async function register(sub) {
    const j = sub.toJSON();
    const r = await NZ.api('push.sub', { endpoint: j.endpoint, keys: j.keys, ua: (navigator.userAgent || '').slice(0, 140) }, { retry: 1 });
    store.set(K_REG, { ep: j.endpoint, uid: NZ.user() && NZ.user().id, t: Date.now() });
    note('téléphone inscrit');
    return r;
  }

  /* Activer : à appeler depuis un bouton (le navigateur exige un geste de la personne). */
  async function enable() {
    if (!supported()) throw new Error('Ce téléphone ne permet pas les alertes.');
    let p = Notification.permission;
    if (p === 'default') p = await Notification.requestPermission();
    if (p === 'denied') throw new Error('blocked');
    if (p !== 'granted') throw new Error('later');
    const key = await serverKey();
    if (!key) throw new Error('Les alertes ne sont pas encore prêtes. Réessayez dans une minute.');
    const reg = await swReady();
    let sub = await current();
    if (sub && !sameKey(sub, key)) { try { await sub.unsubscribe(); } catch (e) { /* ignore */ } sub = null; }
    if (!sub) sub = await within(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(key) }), 20000);
    await register(sub);
    store.del(K_LATER);
  }
  /* Remet CE téléphone sur le compte connecté (sans rien demander si l'autorisation est déjà donnée).
     Sert avant chaque test et à l'ouverture de l'écran « Alertes » : l'écran ne dit « activées » que si la base le confirme. */
  async function ensure() {
    if (!supported()) throw new Error('Ce téléphone ne permet pas les alertes.');
    const p = permission();
    if (p === 'denied') throw new Error('blocked');
    if (p !== 'granted') throw new Error('later');
    const sub = await current();
    if (sub) { await register(sub); return; }
    await enable();
  }
  async function disable() {
    const sub = await current();
    if (sub) {
      try { await NZ.api('push.unsub', { endpoint: sub.endpoint }); } catch (e) { /* ignore */ }
      try { await sub.unsubscribe(); } catch (e) { /* ignore */ }
    }
    store.del(K_REG);
  }
  // déconnexion : ce téléphone ne reçoit plus les alertes de ce compte (l'abonnement du navigateur est gardé).
  // Rapide et sans le service worker : l'adresse de ce téléphone a été retenue à l'inscription. Ne bloque jamais la déconnexion (2,5 s au plus).
  async function detach() {
    const reg = store.get(K_REG, null);
    store.del(K_REG);
    if (!reg || !reg.ep || !NZ.session) return;
    try { await NZ.api('push.unsub', { endpoint: reg.ep }, { timeout: 2500, retry: 0 }); } catch (e) { /* ignore */ }
  }
  /* ce compte va-t-il avec cette application ? Sinon : aucune inscription aux alertes de ce site, et aucune question. */
  const fits = () => NZ.fits();
  // au démarrage et après connexion : ce téléphone reçoit les alertes du compte connecté
  let syncing = null, syncAt = 0;
  function sync() {
    if (syncing && Date.now() - syncAt < 25000) return syncing;
    syncAt = Date.now();
    const run = (async () => {
      try {
        if (!NZ.session) { note('aucun compte connecté'); return; }
        if (!fits()) { note('compte de l\'autre application'); return; }
        if (permission() !== 'granted') { note('autorisation : ' + permission()); return; }
        let sub = await current();
        if (!sub) {                                  // autorisé mais abonnement perdu : on le recrée
          const key = await serverKey();
          if (!key) { note('clé des alertes indisponible'); return; }
          sub = await within((await swReady()).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(key) }), 20000);
        }
        const last = store.get(K_REG, null);
        const uid = NZ.user() && NZ.user().id;
        if (last && last.ep === sub.endpoint && last.uid === uid && Date.now() - last.t < 6 * 3600000) { note('déjà inscrit'); return; }
        await register(sub);
      } catch (e) { note('erreur : ' + String((e && e.message) || e).slice(0, 50)); }   // silencieux : on réessaiera
    })();
    /* le verrou se libère APRÈS l'avoir posé (un retour immédiat de la fonction ci-dessus finissait avant la pose :
       le verrou restait alors collé pour toute la vie de la page et plus aucune inscription ne se faisait) */
    syncing = run;
    const free = () => { if (syncing === run) syncing = null; };
    run.then(free, free);
    return run;
  }
  // autre filet : à chaque changement d'écran et au retour dans l'application, au plus une vérification toutes les 30 s
  let nudgeAt = 0;
  function nudge() {
    if (!NZ.session || permission() !== 'granted' || Date.now() - nudgeAt < 30000) return;
    nudgeAt = Date.now();
    sync();
  }
  async function status() {
    const p = permission();
    if (p !== 'granted') return { state: p };
    return { state: (await current()) ? 'on' : 'default' };
  }
  NZ.push = { supported, permission, enable, ensure, disable, detach, sync, status, current, scope: async () => (await swReady()).scope };

  // branchements : connexion → sync ; déconnexion → detach
  const _set = NZ.setSession;
  NZ.setSession = function (s) { const r = _set.call(this, s); if (s) setTimeout(sync, 1500); return r; };
  const _out = NZ.logout;
  NZ.logout = async function (...a) { try { await detach(); } catch (e) { /* ignore */ } return _out.apply(this, a); };
  if (NZ.session) setTimeout(sync, 2500);
  NZ.on('route', () => { setTimeout(nudge, 3500); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(nudge, 1500); });
  // toucher une notification quand l'application est déjà ouverte : le service worker nous dit où aller
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => {
      const d = e.data || {};
      if (d.type !== 'nz-open' || typeof d.url !== 'string' || !/^#\/[\w\-./]*$/.test(d.url)) return;
      if (location.hash === d.url) NZ.dispatch(); else location.hash = d.url;
    });
  }

  /* =====================================================================
     Fenêtre « Recevoir les alertes ? » — une fois, sur l'écran d'accueil
     ===================================================================== */
  const isStaff = () => NZ.role() === 'admin' || NZ.role() === 'driver';
  const askText = () => (isStaff()
    ? 'Nouvelles commandes, nouvelles courses et messages des clients : soyez prévenu sur votre téléphone, même quand l\'application est fermée.'
    : 'Votre commande, votre livreur, les messages de Nazari Express : soyez prévenu sur votre téléphone, même quand l\'application est fermée.');
  const blockedHelp = () => html`<p class="muted" style="margin-bottom:14px">Les alertes sont bloquées pour ce site. Pour les autoriser : ouvrez le menu du navigateur (⋮) → <b>Paramètres</b> → <b>Paramètres du site</b> → <b>Notifications</b>, puis autorisez Nazari Express.</p>`;

  function openAsk() {
    U.openOverlay(html`<div class="pushask"><span class="pa-ic">${ic('bell', 34)}</span><h2>Recevoir les alertes ?</h2><p class="muted">${askText()}</p>
      ${btn({ label: 'Activer les alertes', act: 'push-on', full: true, size: 'lg', icon: 'bell' })}
      <div style="margin-top:10px">${btn({ label: 'Plus tard', kind: 'ghost', act: 'push-later', full: true })}</div></div>`, { focus: false });
  }
  const HOMES = ['', '#/', '#/driver', '#/admin'];
  let asked = false;
  function maybeAsk() {
    if (asked || !NZ.session || !fits() || permission() !== 'default') return;
    const later = store.get(K_LATER, 0);
    if (later && Date.now() - later < 7 * DAY) return;
    if (!HOMES.includes(location.hash) || document.getElementById('overlay')) return;
    asked = true;
    store.set(K_LATER, Date.now());   // quoi qu'il arrive (touché à côté, fermé…), on ne redemande pas avant 7 jours
    openAsk();
  }
  NZ.on('route', () => { setTimeout(maybeAsk, 3000); });

  NZ.act('push-later', () => { store.set(K_LATER, Date.now()); U.closeOverlay(); });
  NZ.act('push-on', async (el) => {
    await U.busy(el, async () => {
      try { await enable(); U.closeOverlay(); U.toast('Alertes activées', 'ok'); }
      catch (e) {
        if (e.message === 'blocked') { U.openOverlay(html`<h2>Alertes bloquées</h2>${blockedHelp()}${btn({ label: 'Compris', act: 'overlay-close', full: true })}`, { focus: false }); }
        else if (e.message === 'later') { store.set(K_LATER, Date.now()); U.closeOverlay(); }
        else U.toast(e.message || 'Impossible d\'activer les alertes.', 'err');
      }
    });
  });

  /* =====================================================================
     « Alertes sur ce téléphone » depuis Mon compte
     ===================================================================== */
  // erreurs de ensure() / enable() : toujours une explication claire, jamais un message technique
  function explain(e) {
    const m = (e && e.message) || '';
    if (m === 'blocked') return U.openOverlay(html`<h2>Alertes bloquées</h2>${blockedHelp()}${btn({ label: 'Compris', act: 'overlay-close', full: true })}`, { focus: false });
    if (m === 'later') return openAsk();
    return U.toast(m || 'Impossible pour le moment. Réessayez dans un instant.', 'err');
  }
  // « Envoyer un test » : d'abord on remet ce téléphone sur le compte connecté, puis on envoie
  async function sendTest() {
    try {
      await ensure();
      const r = await NZ.api('push.test', {});
      U.toast(r.sent ? 'Test envoyé. Fermez l\'application : la notification arrive dans quelques secondes.' : 'Le test n\'a pas pu partir. Réessayez dans un instant.', r.sent ? 'ok' : 'err');
    } catch (e) { explain(e); }
  }
  NZ.act('push-account', async () => {
    const st = (await status()).state;
    if (st === 'unsupported') {
      return U.openOverlay(html`<h2>Alertes</h2><p class="muted" style="margin-bottom:14px">Ce téléphone ou ce navigateur ne permet pas les alertes. Essayez avec Chrome, puis ajoutez l'application à l'écran d'accueil.</p>${btn({ label: 'Fermer', act: 'overlay-close', full: true })}`, { focus: false });
    }
    if (st === 'denied') {
      return U.openOverlay(html`<h2>Alertes bloquées</h2>${blockedHelp()}${btn({ label: 'Compris', act: 'overlay-close', full: true })}`, { focus: false });
    }
    if (st === 'on') {
      // l'écran ne dit « activées » que si la base connaît ce téléphone pour CE compte (sinon on le remet en place)
      let bad = false;
      try { await within(ensure(), 6000, 'lenteur'); } catch (e) { bad = !(e && (e.network || e.message === 'lenteur')); }
      const small = diag() ? html`<p class="small muted" style="margin-top:14px">${diag()}</p>` : '';
      if (bad) {
        return U.openOverlay(html`<div class="pushask"><span class="pa-ic">${ic('bell', 34)}</span><h2>Alertes à réactiver</h2><p class="muted">Ce téléphone n'est pas encore relié à votre compte. Touchez le bouton ci-dessous.</p>
          ${btn({ label: 'Réactiver les alertes', act: 'push-on', full: true, size: 'lg', icon: 'bell' })}${small}</div>`, { focus: false });
      }
      return U.openOverlay(html`<div class="pushask"><span class="pa-ic ok">${ic('check', 34)}</span><h2>Alertes activées</h2><p class="muted">Ce téléphone est prévenu, même quand l'application est fermée.</p>
        ${btn({ label: 'Envoyer un test', act: 'push-test', full: true, icon: 'bell' })}
        <div style="margin-top:10px">${btn({ label: 'Désactiver sur ce téléphone', kind: 'ghost', act: 'push-off', full: true })}</div>${small}</div>`, { focus: false });
    }
    openAsk();
  });
  NZ.act('push-test', async (el) => {
    await U.busy(el, sendTest);
  });
  NZ.act('push-off', async (el) => {
    await U.busy(el, async () => { await disable(); U.closeOverlay(); U.toast('Alertes désactivées sur ce téléphone', 'ok'); });
  });

})((window.NZ = window.NZ || {}));
