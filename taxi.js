/* Nazari Express — réservation d'un taxi (côté client).
   Le voyageur choisit un taxi, dit combien ils sont, où le taxi l'attend (à la descente), quel jour, où il va,
   puis paye avec MyNITA, Amanata ou Wave et joint la photo du reçu. L'administrateur vérifie le reçu :
   le ticket (code QR) apparaît alors dans l'application, à montrer au chauffeur.
   Le chauffeur contrôle le ticket avec la page publique « #/ticket/CODE » (ouverte par le code QR). */
(function (NZ) {
  'use strict';
  const U = NZ.ui, V = NZ.v, K = NZ.kit;
  const { html, raw, str, ic, il, btn, fcfa } = U;

  const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const nm = (x) => cleanName(x).length >= 2;
  const ph8 = (x) => /^\d{8}$/.test(String(x || ''));
  const setReady = (id, ok) => { const b = document.getElementById(id); if (b) b.disabled = !ok; };
  const errBox = (m) => (m ? html`<div class="err-box" role="alert">${ic('alert', 26)}<div>${m}</div></div>` : '');
  const bigNext = (id, act, ok, label, icon) => html`<div class="foot"><button type="button" class="btn primary xl full" id="${id}" data-act="${act}"${ok ? '' : raw(' disabled')}>${label || 'Suivant'}${ic(icon || 'next', 28)}</button></div>`;
  const NBSP = String.fromCharCode(160);
  const nbsp = (t) => (typeof t === 'string' ? t.replace(/ ([?!:;»])/g, NBSP + '$1').replace(/« /g, '«' + NBSP) : t);
  const plural = (n, a, b) => (n > 1 ? b : a);
  const persons = (n) => n + NBSP + 'personne' + plural(n, '', 's');
  const autoName = (n) => /^Client \d+$/.test(String(n || ''));

  /* =====================================================================
     Jours (heure du Niger) et textes
     ===================================================================== */
  const dkey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Niamey', year: 'numeric', month: '2-digit', day: '2-digit' });
  const addDays = (n) => dkey.format(new Date(Date.now() + n * 864e5));
  const dayRe = /^\d{4}-\d{2}-\d{2}$/;
  const longDay = (k) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(k || ''));
    if (!m) return '';
    return new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)));
  };
  const shortDay = (k) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(k || ''));
    if (!m) return '';
    return new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)));
  };
  const hm = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? +m[1] + NBSP + 'h' + (m[2] === '00' ? '' : NBSP + m[2]) : ''; };
  const dayWord = (k) => (k === addDays(0) ? 'Aujourd\'hui' : k === addDays(1) ? 'Demain' : '');
  const whenText = (k, t) => (dayWord(k) ? dayWord(k) + ' (' + longDay(k) + ')' : longDay(k)) + (t ? ' à' + NBSP + hm(t) : '');
  const whenShort = (k, t) => (dayWord(k) || shortDay(k)) + (t ? ' à' + NBSP + hm(t) : '');

  /* =====================================================================
     Données : liste des taxis, numéros de paiement, mes réservations
     (un ticket déjà reçu reste visible même sans réseau : il est gardé dans le téléphone)
     ===================================================================== */
  const PAYS = [{ k: 'mynita', t: 'MyNITA' }, { k: 'amanata', t: 'Amanata' }, { k: 'wave', t: 'Wave' }];
  const payName = (k) => (PAYS.find((p) => p.k === k) || { t: '' }).t;
  const uid = () => (NZ.user() && NZ.user().id) || 'x';
  const bKey = (id) => 'nz.tx.' + uid() + '.b.' + id;
  const cacheB = (b) => { if (b && b.id) NZ.store.set(bKey(b.id), b); };
  const cachedB = (id) => { const b = NZ.store.get(bKey(id), null); return b && b.id === id ? b : null; };
  let TX = { taxis: [], pay: {}, mine: [], ok: false };
  async function loadList() {
    const r = await NZ.api('taxi.list', {}, { retry: 1 });
    TX = { taxis: r.taxis || [], pay: r.pay || {}, mine: r.mine || [], ok: true };
    NZ.store.set('nz.tx.' + uid() + '.mine', TX.mine);
    TX.mine.forEach(cacheB);
    NZ.syncPhotos(TX.taxis);
    return TX;
  }
  const taxiTotal = (t, n) => (t.per_person ? t.price * n : t.price);
  const taxiLine = (t) => [t.car, t.seats + NBSP + 'place' + plural(t.seats, '', 's')].filter(Boolean).join(' · ');

  /* =====================================================================
     Statuts d'une réservation
     ===================================================================== */
  const ST = {
    paid: { il: 'clock', t: 'Paiement en vérification', s: 'Nous regardons votre reçu. Votre ticket arrive ici dès que c\'est bon.', cls: 'amber' },
    confirmed: { il: 'ticket', t: 'Votre ticket est prêt', s: 'Montrez-le au chauffeur.', cls: '' },
    rejected: { il: 'error', t: 'Paiement à revoir', s: '', cls: 'red' },
    done: { il: 'success', t: 'Course terminée', s: 'Merci d\'avoir voyagé avec ' + 'Nazari Express.', cls: '' },
    cancelled: { il: 'st-cancelled', t: 'Réservation annulée', s: '', cls: 'red' },
  };
  const recRow = (ilName, label, main, sub) => html`<div class="r">${il(ilName, 42)}<div class="rt"><small>${label}</small><b>${main}</b>${sub ? html`<span>${sub}</span>` : ''}</div></div>`;
  function bCard(b) {
    const st = ST[b.status] || ST.paid;
    return html`<a class="oc" href="#/taxi/b/${b.id}" data-vid="tb-${b.id}"><span class="oi">${il(b.status === 'confirmed' ? 'ticket' : b.status === 'paid' ? 'taxi' : st.il, 46)}</span>
      <span class="ob"><span class="ot">Taxi vers ${b.destination}</span><span class="os">${whenShort(b.arrive_on, b.arrive_time)} · ${persons(b.passengers)}</span><span class="ost ${st.cls}">${st.t}</span></span>
      <span class="op">${fcfa(b.total)}</span></a>`;
  }

  /* =====================================================================
     Accueil du taxi : mes réservations + la liste des taxis
     ===================================================================== */
  const taxiTile = (t) => html`<button type="button" class="tile hz tx-tile" data-act="tx-pick" data-id="${t.id}" data-vid="tx-${t.id}">${V.ppBox({ id: t.id, pv: t.pv, kind: 'taxi' }, { icon: 50 })}<span class="tx"><span class="tt">${t.name}</span><span class="ts">${taxiLine(t)}</span></span><span class="tx-price"><b>${U.fnum(t.price)}</b><small>FCFA${t.per_person ? ' par personne' : ''}</small></span></button>`;
  function homeView(o) {
    const act = TX.mine.filter((b) => ['paid', 'confirmed', 'rejected'].includes(b.status));
    const old = TX.mine.filter((b) => !act.includes(b));
    const wa = NZ.waHref('Bonjour, je voudrais réserver un taxi à Agadez.');
    return html`<div class="tx-home">
      <div class="tx-hero">${il('taxi', 88)}<div><h1>Un taxi vous attend à la descente</h1><p>Choisissez, payez avec MyNITA, Amanata ou Wave, puis montrez votre ticket au chauffeur.</p></div></div>
      ${o && o.offline ? html`<div class="tx-off">${ic('info', 22)}<span>Pas de connexion : voici ce que le téléphone a gardé.</span></div>` : ''}
      ${act.length ? html`<h2 class="tx-sec">Mes réservations</h2>${act.map(bCard)}` : ''}
      <h2 class="tx-sec">${act.length ? 'Réserver un autre taxi' : 'Quel taxi voulez-vous ?'}</h2>
      ${TX.taxis.length ? TX.taxis.map(taxiTile)
        : html`<div class="empty" style="padding:18px 10px">${il('empty', 96, 'c')}<div class="t" style="font-size:21px;margin-top:6px">Aucun taxi pour le moment</div><p class="muted" style="margin-top:6px">Les taxis seront bientôt disponibles. Écrivez-nous pour réserver.</p>
          ${wa ? html`<div style="margin-top:14px"><a class="btn primary xl full" href="${wa}" target="_blank" rel="noopener noreferrer">${ic('wa', 26)}Écrire sur WhatsApp</a></div>` : ''}</div>`}
      ${old.length ? html`<h2 class="tx-sec">Déjà faites</h2>${old.map(bCard)}` : ''}
    </div>`;
  }
  NZ.route('/taxi', async (ctx) => {
    ctx.shell({ title: 'Taxi', back: '#/', tab: 'home', cls: 'cl', skeleton: false });
    const cachedMine = NZ.store.get('nz.tx.' + uid() + '.mine', []);
    if (!TX.ok && cachedMine.length) { TX.mine = cachedMine; }
    ctx.main(TX.ok || cachedMine.length ? homeView({}) : U.skeleton(3));
    let sig = '';
    const load = async () => {
      try { await loadList(); } catch (e) {
        if (!e.network) throw e;
        if (!sig) { NZ.scrollKeep(() => ctx.main(homeView({ offline: true }))); }
        return;
      }
      const s = JSON.stringify([TX.taxis, TX.mine]);
      if (s !== sig) { sig = s; NZ.scrollKeep(() => ctx.main(homeView({}))); NZ.paintPhotos(); }
    };
    try { await load(); } catch (e) { return ctx.fail(e); }
    NZ.refreshMe();
    ctx.poll(20000, load);
  }, { roles: ['client'] });

  /* =====================================================================
     Réserver : une question par écran
     ===================================================================== */
  const IDS = ['pax', 'place', 'when', 'dest', 'who', 'review', 'pay'];
  let TD = null, WZ = null;
  function newDraft(taxi) {
    const u = NZ.user() || {};
    return {
      taxi, pax: 1, place: '', placeOther: false, day: 'today', date: '', time: '', dest: '', note: '',
      who: { name: u.name && !autoName(u.name) ? u.name : '', phone: u.phone || '' },
      method: '', ref: '', receipt: '', err: '',
    };
  }
  const dayKey = (D) => (D.day === 'today' ? addDays(0) : D.day === 'tomorrow' ? addDays(1) : D.date);
  const dayOk = (k) => dayRe.test(k || '') && k >= addDays(0) && k <= addDays(60);
  const timeOk = (t) => !t || /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  const READY = {
    pax: (D) => D.pax >= 1 && D.pax <= D.taxi.seats,
    place: (D) => nm(D.place),
    when: (D) => dayOk(dayKey(D)) && timeOk(D.time),
    dest: (D) => cleanName(D.dest).length >= 3,
    who: (D) => nm(D.who.name) && ph8(D.who.phone),
    review: () => true,
    pay: (D) => !!D.method && !!D.receipt,
  };
  const agencies = () => ((NZ.config && NZ.config.partners) || []).filter((p) => p.kind === 'agency');
  const EXTRA_PLACES = ['Gare routière', 'Aéroport'];
  const isTile = (n) => EXTRA_PLACES.includes(n) || agencies().some((p) => p.name === n);

  /* le bloc « payer » sert aussi à renvoyer un reçu refusé : D = le brouillon, ou { method, ref, receipt } du renvoi */
  function payBlock(D, total) {
    const have = PAYS.filter((m) => TX.pay && TX.pay[m.k]);
    if (!have.length) {
      const wa = NZ.waHref('Bonjour, je veux payer mon taxi mais je ne vois pas où envoyer l\'argent.');
      return html`<div class="err-box">${ic('alert', 26)}<div>Le paiement n'est pas encore prêt. Écrivez-nous, nous vous donnons le numéro tout de suite.</div></div>
        <div class="tx-next"><a class="btn primary xl full" href="#/chat" data-vid="nopay-chat">${il('chat', 34)}Écrire à ${NZ.company().name}</a>
        ${wa ? html`<a class="btn ghost xl full" href="${wa}" target="_blank" rel="noopener noreferrer">${ic('wa', 26)}Écrire sur WhatsApp</a>` : ''}</div>`;
    }
    const m = have.find((x) => x.k === D.method) || null;
    const num = m ? TX.pay[m.k] : '';
    return html`<div class="tx-step"><i>1</i>Envoyez l'argent avec</div>
      ${have.map((x) => html`<button type="button" class="tile hz tx-meth${D.method === x.k ? ' sel' : ''}" data-act="tx-method" data-v="${x.k}" data-vid="m-${x.k}">${il('cash', 44)}<span class="tx"><span class="tt">${x.t}</span><span class="ts">+227 ${U.fphone(TX.pay[x.k])}</span></span><span class="mk">${D.method === x.k ? ic('check', 18) : ''}</span></button>`)}
      ${m ? html`<div class="tx-send"><small>Envoyez exactement</small><span class="amt">${fcfa(total)}</span><small>par ${m.t} au numéro</small><span class="nb">${U.fphone(num)}</span>${TX.pay.holder ? html`<span class="who">${TX.pay.holder}</span>` : ''}
          <button type="button" class="btn ghost full" data-act="tx-copy" data-v="${num}" data-vid="copy">${ic('copy', 24)}Copier le numéro</button></div>` : ''}
      ${TX.pay.note ? html`<div class="note-soft" style="margin-top:0">${ic('info', 24)}<span>${TX.pay.note}</span></div>` : ''}
      <div class="tx-step"><i>2</i>Photo du reçu</div>
      <div class="pframe rc${D.receipt ? ' ok' : ''}">${D.receipt ? html`<img src="${D.receipt}" alt="Votre reçu de paiement"><span class="okbadge">${ic('check', 28)}</span><span class="pcap">Reçu prêt</span>` : il('receipt', 96)}</div>
      ${K.photoButtons('rc', { cam: D.receipt ? 'Reprendre la photo' : 'Prendre la photo', gal: 'Capture d\'écran' })}
      ${U.field({ label: 'Numéro de la transaction', bind: 'ref', value: D.ref, maxlength: 40, optional: true, placeholder: 'Sur le message de confirmation' })}`;
  }

  const UI = {
    pax(D) {
      const t = D.taxi;
      return {
        q: 'Combien de personnes voyagent ?', il: 'people', sub: 'Ce taxi prend ' + persons(t.seats) + ' au maximum.',
        body: html`<div class="pax"><button type="button" data-act="tx-pax" data-d="-1" aria-label="Une personne de moins"${D.pax <= 1 ? raw(' disabled') : ''}>${ic('minus', 34)}</button>
            <div class="n" aria-live="polite">${D.pax}<small>personne${plural(D.pax, '', 's')}</small></div>
            <button type="button" data-act="tx-pax" data-d="1" aria-label="Une personne de plus"${D.pax >= t.seats ? raw(' disabled') : ''}>${ic('plus', 34)}</button></div>
          <div class="price-big"><small>${t.per_person ? fcfa(t.price) + ' par personne' : 'Prix du taxi, pour tout le monde'}</small><span class="n">${U.fnum(taxiTotal(t, D.pax))}<u>FCFA</u></span></div>`,
      };
    },

    place(D) {
      const list = agencies();
      const custom = D.place && !isTile(D.place) ? D.place : '';
      const sel = (n) => D.place === n && !D.placeOther;
      const tiles = list.map((p, i) => html`<button type="button" class="tile${sel(p.name) ? ' sel' : ''}" data-act="tx-place" data-v="${p.name}" data-vid="pl${i}">${V.ppBox(p, { icon: 52 })}<span class="tt">${p.name}</span></button>`);
      const extra = EXTRA_PLACES.map((n, i) => html`<button type="button" class="tile q${sel(n) ? ' sel' : ''}" data-act="tx-place" data-v="${n}" data-vid="px${i}">${ic(i ? 'send' : 'bus', 26)}<span class="tt">${n}</span></button>`);
      const showOther = D.placeOther || !!custom;
      return {
        q: 'Où le taxi vous attend-il ?', il: 'agency', sub: 'À la descente du car, de l\'avion ou du véhicule.',
        body: html`${list.length ? html`<div class="grid2">${tiles}</div>` : ''}<div class="grid2" style="margin-top:10px">${extra}</div>
          ${showOther ? html`<div class="card-who" style="margin-top:12px">${U.field({ label: 'Autre endroit', bind: 'place', value: custom, maxlength: 80, placeholder: 'Ex. Agence Rimbo, devant la gare' })}</div>`
            : html`<button type="button" class="tile other" data-act="tx-place-other" style="margin-top:12px;width:100%;min-height:52px;flex-direction:row" data-vid="plo">${ic('plus', 24)}<span class="tt">Un autre endroit</span></button>`}`,
        foot: showOther ? bigNext('wz-next', 'tx-next', READY.place(D)) : '',
      };
    },

    when(D) {
      const t0 = addDays(0), t1 = addDays(1);
      const dt = (k, title, sub) => html`<button type="button" class="tile dayt${D.day === k ? ' sel' : ''}" data-act="tx-day" data-v="${k}" data-vid="d-${k}">${il('calendar', 54)}<span class="tt">${title}</span>${sub ? html`<span class="ts">${sub}</span>` : ''}</button>`;
      return {
        q: 'Quel jour arrivez-vous ?', il: 'calendar',
        body: html`<div class="grid2">${dt('today', 'Aujourd\'hui', longDay(t0))}${dt('tomorrow', 'Demain', longDay(t1))}
            <button type="button" class="tile wide${D.day === 'other' ? ' sel' : ''}" data-act="tx-day" data-v="other" data-vid="d-other">${ic('plus', 24)}<span class="tt">Un autre jour</span></button></div>
          ${D.day === 'other' ? html`<div class="card-who" style="margin-top:12px">${U.field({ label: 'Choisissez le jour', type: 'date', bind: 'date', value: D.date, attrs: 'min="' + t0 + '" max="' + addDays(60) + '"' })}</div>` : ''}
          <div class="card-who" style="margin-top:12px">${U.field({ label: 'Heure d\'arrivée', type: 'time', bind: 'time', value: D.time, optional: true, hint: 'Si vous ne la connaissez pas, laissez vide.' })}</div>`,
      };
    },

    dest(D) {
      const Q = ((NZ.config && NZ.config.quartiers) || []).filter((x) => !V.isGeoName(x.name));
      return {
        q: 'Où voulez-vous aller ?', il: 'location', sub: 'Le quartier, l\'hôtel ou l\'adresse.',
        body: html`<div class="card-who">${U.field({ label: 'Votre destination', bind: 'dest', value: D.dest, maxlength: 120, placeholder: 'Ex. Hôtel, quartier Sabon Gari' })}</div>
          ${bigNext('wz-next', 'tx-next', READY.dest(D))}
          ${Q.length ? html`<p class="tx-or">ou touchez un quartier</p><div class="tx-quart">${Q.map((x, i) => html`<button type="button" class="tile q${D.dest === x.name ? ' sel' : ''}" data-act="tx-quart" data-v="${x.name}" data-vid="tq${i}">${ic('pin', 26)}<span class="tt">${x.name}</span></button>`)}</div>` : ''}`,
        foot: '',
      };
    },

    who(D) {
      return {
        q: 'Qui voyage ?', il: 'from', sub: 'Le chauffeur vous appelle à ce numéro.',
        body: html`<div class="card-who">
          ${U.field({ label: 'Nom et prénom', bind: 'who.name', value: D.who.name, autocomplete: 'name', maxlength: 60 })}
          ${U.field({ label: 'Numéro de téléphone', kind: 'phone', bind: 'who.phone', value: D.who.phone })}
          ${U.field({ label: 'Un mot pour le chauffeur', bind: 'note', value: D.note, maxlength: 160, optional: true, placeholder: 'Ex. beaucoup de bagages' })}</div>`,
      };
    },

    review(D) {
      const t = D.taxi, tot = taxiTotal(t, D.pax);
      return {
        q: 'C\'est bon ?', sub: 'Vérifiez, puis touchez le bouton vert.',
        body: html`<div class="rec">
            ${recRow('taxi', 'Taxi', t.name, t.car)}
            ${recRow('people', 'Voyageurs', persons(D.pax), cleanName(D.who.name) + ' · +227 ' + U.fphone(D.who.phone))}
            ${recRow('agency', 'Le taxi vous attend à', cleanName(D.place), whenText(dayKey(D), D.time))}
            ${recRow('location', 'Vous allez à', cleanName(D.dest))}
          </div>
          <div class="price-big"><small>${t.per_person ? persons(D.pax) + ' × ' + fcfa(t.price) : 'Prix du taxi'}</small><span class="n">${U.fnum(tot)}<u>FCFA</u></span>
            <span class="x">Vous payez maintenant avec MyNITA, Amanata ou Wave.</span></div>`,
        foot: bigNext('wz-next', 'tx-next', true, 'Payer ' + fcfa(tot)),
      };
    },

    pay(D) {
      const tot = taxiTotal(D.taxi, D.pax);
      if (D.gone) {
        return {
          q: 'Ce taxi n\'est plus disponible', il: 'taxi',
          body: html`<div class="tx-gone">${errBox('Ce taxi vient d\'être retiré de la liste. Choisissez-en un autre.')}
            ${btn({ href: '#/taxi', label: 'Choisir un autre taxi', kind: 'primary', full: true, size: 'xl', icon: 'car' })}
            <p class="tx-or" style="margin-top:18px">Vous avez déjà envoyé l'argent ?</p>
            <p class="muted" style="text-align:center;margin:0 4px 12px">Écrivez-nous : nous réglons cela avec vous, sans que vous payiez deux fois.</p>
            <a class="btn ghost xl full" href="#/chat" data-vid="gone-chat">${il('chat', 34)}Écrire à ${NZ.company().name}</a></div>`,
          foot: '',
        };
      }
      return {
        q: 'Payez ' + fcfa(tot), il: 'cash',
        body: html`${errBox(D.err)}${payBlock(D, tot)}`,
        foot: html`<div class="foot"><button type="button" class="btn primary xl full" id="wz-next" data-act="tx-send"${READY.pay(D) ? '' : raw(' disabled')}>${ic('check', 30)}J'ai payé : envoyer</button></div>
          <div class="note-soft" style="margin-top:14px">${ic('lock', 24)}<span>Votre ticket arrive ici dès que nous avons vérifié votre paiement. Vous recevez une alerte.</span></div>`,
      };
    },
  };

  function frame(n, S, D) {
    const foot = S.foot !== undefined ? S.foot : bigNext('wz-next', 'tx-next', READY[IDS[n]](D));
    return html`<div class="wz">
      <div class="dots" aria-hidden="true">${IDS.map((s, i) => html`<i class="${i < n ? 'done' : i === n ? 'now' : ''}"></i>`)}</div>
      <div class="qrow">${S.il ? html`<span class="qill">${il(S.il, 54)}</span>` : ''}<div class="qtxt"><h1 class="qt">${nbsp(S.q)}</h1>${S.sub ? html`<p class="qs">${S.sub}</p>` : ''}</div></div>
      ${S.body}${foot}</div>`;
  }
  function onBind() {
    if (!WZ || !TD) return;
    const fn = READY[WZ.id];
    if (fn) setReady('wz-next', fn(TD));
  }
  function renderStep() {
    if (!WZ || !TD) return;
    const D = TD;
    if (!WZ.ctx.main(frame(WZ.n, UI[WZ.id](D), D))) return;
    NZ.bindTarget = D; NZ.onBind = onBind;
    PC = { o: D, paint: renderStep };
    NZ.paintPhotos();
  }
  NZ.route('/taxi/new/:n', async (ctx) => {
    const n = parseInt(ctx.params.n, 10);
    if (!TD || !(n >= 0 && n < IDS.length)) return NZ.go('/taxi', { replace: true });
    WZ = { ctx, n, id: IDS[n] };
    ctx.shell({ title: 'Réserver un taxi', backAct: 'tx-back', cls: 'cl', skeleton: false });
    if (!NZ.config) { try { await NZ.loadConfig(); } catch (e) { /* les quartiers et agences sont facultatifs ici */ } }
    TD.err = ''; TD.gone = false;
    renderStep();
    if (WZ.id === 'pay') refreshPay(ctx);
  }, { roles: ['client'] });
  const goStep = (k) => NZ.go('/taxi/new/' + k);
  const advance = () => goStep(WZ.n + 1);
  NZ.act('tx-pick', (el) => {
    const t = TX.taxis.find((x) => x.id === el.dataset.id);
    if (!t) return;
    TD = newDraft(t);
    NZ.go('/taxi/new/0');
  });
  NZ.act('tx-back', () => { if (WZ && WZ.n > 0) goStep(WZ.n - 1); else NZ.go('/taxi'); });
  NZ.act('tx-next', () => {
    if (!TD || !WZ || !READY[WZ.id](TD)) return;
    if (WZ.id === 'when' && TD.day !== 'other') TD.date = '';
    advance();
  });
  NZ.act('tx-pax', (el) => {
    if (!TD) return;
    TD.pax = Math.max(1, Math.min(TD.taxi.seats, TD.pax + (el.dataset.d === '1' ? 1 : -1)));
    NZ.scrollKeep(renderStep);
  });
  NZ.act('tx-place', (el) => { TD.place = el.dataset.v; TD.placeOther = false; advance(); });
  NZ.act('tx-place-other', () => {
    TD.placeOther = true;
    if (isTile(TD.place)) TD.place = '';
    NZ.scrollKeep(renderStep);
    const i = document.querySelector('input[data-bind="place"]'); if (i) i.focus();
  });
  NZ.act('tx-day', (el) => { TD.day = el.dataset.v; NZ.scrollKeep(renderStep); });
  NZ.act('tx-quart', (el) => { TD.dest = el.dataset.v; advance(); });
  NZ.act('tx-method', (el) => { const o = PC && PC.o; if (!o) return; o.method = el.dataset.v; NZ.scrollKeep(PC.paint); });
  NZ.act('tx-copy', (el) => U.copyText(el.dataset.v));

  /* le paiement : numéros à jour au moment de payer, prix du taxi relu */
  async function refreshPay(ctx) {
    const before = JSON.stringify([TX.pay, TD && TD.taxi]);
    try { await loadList(); } catch (e) { return; }
    if (!ctx.alive() || !TD || !WZ || WZ.id !== 'pay') return;
    const t = TX.taxis.find((x) => x.id === TD.taxi.id);
    if (!t) { TD.gone = true; renderStep(); return; }
    TD.gone = false; TD.taxi = t; TD.pax = Math.min(TD.pax, t.seats);
    if (JSON.stringify([TX.pay, TD.taxi]) !== before) NZ.scrollKeep(renderStep);
  }

  /* qui reçoit le choix du moyen de paiement et la photo : le brouillon, ou le renvoi d'un reçu */
  let PC = null;
  const prevPhoto = K.onPhoto;
  K.onPhoto = (key, url) => {
    if (key !== 'rc') return prevPhoto ? prevPhoto(key, url) : null;
    if (!PC || !PC.o) return null;
    PC.o.receipt = url;
    NZ.scrollKeep(PC.paint);
    return null;
  };
  const payload = (D) => ({
    taxi_id: D.taxi.id, passengers: D.pax, traveller: cleanName(D.who.name), phone: D.who.phone,
    destination: cleanName(D.dest), arrive_place: cleanName(D.place), arrive_on: dayKey(D), arrive_time: D.time || '',
    note: cleanName(D.note), pay_method: D.method, pay_ref: cleanName(D.ref), receipt: D.receipt,
  });
  NZ.act('tx-send', async (el) => {
    const D = TD;
    if (!D || !READY.pay(D)) return;
    await U.busy(el, async () => {
      try {
        const r = await NZ.api('taxi.book', payload(D), { retry: 2, timeout: 60000 });
        TD = null;
        cacheB(r.booking);
        TX.ok = false;
        NZ.refreshMe();
        location.hash = '#/taxi/b/' + r.booking.id + '?new=1';
      } catch (e) {
        D.err = e.message + (e.network ? ' Votre réservation n\'est pas perdue : touchez encore le bouton, il n\'y aura pas de doublon.' : '');
        if (e.code === 'invalid' && /plus disponible/i.test(e.message || '')) D.gone = true;
        renderStep();
        const b = document.querySelector('.err-box'); if (b && b.scrollIntoView) b.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    });
  });

  /* =====================================================================
     Ma réservation : état, ticket à montrer, renvoi d'un reçu, annulation
     ===================================================================== */
  function ticketCard(b) {
    const used = b.status === 'done';
    let qr = '';
    try { qr = V.qrSvg(NZ.appUrl() + '#/ticket/' + b.code, 'Code QR du ticket ' + b.code); } catch (e) { qr = ''; }
    return html`<div class="tx-ticket${used ? ' used' : ''}" data-vid="ticket">
      <div class="hd">${ic('ticket', 22)}Ticket taxi${used ? ' · utilisé' : ''}</div>
      <div class="qrbox">${qr}</div>
      <span class="code num">${b.code}</span>
      <div class="big"><b>${b.passengers}</b><span>personne${plural(b.passengers, '', 's')}</span></div>
      <div class="sep"></div>
      <div class="rec">
        ${recRow('people', 'Voyageur', b.traveller, '+227 ' + U.fphone(b.phone))}
        ${recRow('agency', 'Le taxi vous attend à', b.arrive_place, whenText(b.arrive_on, b.arrive_time))}
        ${recRow('location', 'Destination', b.destination)}
        ${recRow('taxi', 'Taxi', b.taxi.name, b.taxi.car)}
      </div></div>`;
  }
  function bookingPage(b, o) {
    o = o || {};
    const st = ST[b.status] || ST.paid;
    const live = b.status === 'confirmed' || b.status === 'done';
    const canAlert = typeof Notification !== 'undefined' && Notification.permission === 'default';
    return html`<div class="tx-book">
      ${o.isNew && b.status === 'paid' ? html`<div class="stp" style="margin-bottom:12px">${il('success', 96)}<h1>Réservation envoyée !</h1><p>Nous vérifions votre paiement. Votre ticket arrive ici dans quelques minutes.</p></div>` : ''}
      ${o.offline ? html`<div class="tx-off" style="margin:0 0 10px">${ic('info', 22)}<span>Pas de connexion : voici ce que le téléphone a gardé.</span></div>` : ''}
      ${live ? ticketCard(b) : html`<div class="stp ${st.cls}" data-vid="stp">${il(st.il, 100)}<h1>${st.t}</h1><p>${b.status === 'rejected' ? (b.reject_reason || 'Votre reçu n\'a pas pu être validé.') : b.status === 'cancelled' ? (b.reject_reason || st.s) : st.s}</p><span class="code num">${b.code}</span></div>`}
      ${b.status === 'confirmed' ? html`<div class="tx-hint">${ic('info', 24)}<span>Faites une capture d'écran du ticket : il restera dans votre téléphone.</span></div>` : ''}
      ${live && b.taxi && b.taxi.phone ? html`<div class="cbox"><h2>Votre chauffeur</h2><div class="drv"><span class="av">${U.initials(b.taxi.name)}</span><div><b>${b.taxi.name}</b><span>${b.taxi.car || ''}${b.taxi.car ? ' · ' : ''}<span class="nw">+227 ${U.fphone(b.taxi.phone)}</span></span></div></div>
          <div style="margin-top:14px">${btn({ href: U.telLink(b.taxi.phone), label: 'Appeler le chauffeur', kind: 'primary', full: true, icon: 'phone', size: 'xl' })}</div></div>` : ''}
      ${b.status === 'rejected' ? html`<div style="margin-top:12px">${btn({ href: '#/taxi/b/' + b.id + '/resend', label: 'Envoyer un nouveau reçu', kind: 'primary', full: true, size: 'xl', icon: 'camera' })}</div>` : ''}
      ${b.status === 'paid' && canAlert ? html`<div class="cbox"><h2>Être prévenu</h2><p class="muted" style="margin-bottom:12px">Activez les alertes : le téléphone sonne dès que votre ticket est prêt, même application fermée.</p>${btn({ label: 'Activer les alertes', kind: 'ghost', full: true, icon: 'bell', act: 'push-account' })}</div>` : ''}
      ${live ? '' : html`<div class="cbox"><h2>Votre réservation</h2><div class="rec" style="box-shadow:none;border:0;padding:0">
          ${recRow('taxi', 'Taxi', b.taxi.name, b.taxi.car)}
          ${recRow('people', 'Voyageurs', persons(b.passengers), b.traveller + ' · +227 ' + U.fphone(b.phone))}
          ${recRow('agency', 'Le taxi vous attend à', b.arrive_place, whenText(b.arrive_on, b.arrive_time))}
          ${recRow('location', 'Vous allez à', b.destination)}</div></div>`}
      <div class="cbox"><h2>Paiement</h2><div class="pay-row" style="margin-top:0">${il('cash', 42)}<span>${fcfa(b.total)} · ${payName(b.pay_method)}${b.pay_ref ? html` · <span class="nw">réf. ${b.pay_ref}</span>` : ''}</span></div></div>
      <div class="cbox"><a class="btn primary xl full" href="#/chat">${il('chat', 34)}Écrire à ${NZ.company().name}</a></div>
      ${b.status === 'paid' || b.status === 'rejected' ? html`<div style="margin-top:18px">${btn({ label: 'Annuler la réservation', kind: 'danger', full: true, act: 'tx-cancel', id: b.id })}</div>` : ''}
    </div>`;
  }
  NZ.route('/taxi/b/:id', async (ctx) => {
    ctx.shell({ title: 'Mon taxi', back: '#/taxi', cls: 'cl', skeleton: false });
    const id = ctx.params.id;
    const isNew = ctx.query.new === '1';
    let cur = cachedB(id), offline = false, sig = '';
    const paint = () => NZ.scrollKeep(() => ctx.main(bookingPage(cur, { isNew, offline })));
    if (cur) { sig = JSON.stringify([cur, offline]); ctx.main(bookingPage(cur, { isNew, offline })); } else ctx.main(U.skeleton(3));
    const load = async () => {
      let b;
      try { b = (await NZ.api('taxi.get', { id })).booking; } catch (e) {
        if (e.network && cur) { if (!offline) { offline = true; sig = ''; paint(); } return; }
        throw e;
      }
      const was = cur && cur.status;
      cur = b; offline = false; cacheB(b);
      if (was === 'paid' && b.status === 'confirmed') { U.toast('Votre ticket est prêt !', 'ok'); NZ.refreshMe(); }
      const s = JSON.stringify([cur, offline]);
      if (s !== sig) { sig = s; paint(); }
    };
    try { await load(); } catch (e) { if (!cur) return ctx.fail(e); }
    ctx.poll(12000, load);
  }, { roles: ['client'] });
  NZ.act('tx-cancel', async (el) => {
    const id = el.dataset.id;
    const ok = await U.confirmBox({ title: 'Annuler cette réservation ?', text: 'Si vous avez déjà payé, nous vous rembourserons.', ok: 'Annuler la réservation', cancel: 'Garder', danger: true });
    if (!ok) return;
    try {
      const r = await NZ.api('taxi.cancel', { id });
      cacheB(r.booking); TX.ok = false;
      U.toast('Réservation annulée', 'ok');
      NZ.refreshMe();
      NZ.go('/taxi');
    } catch (e) { U.toast(e.message, 'err'); }
  });

  /* reçu refusé : un nouveau reçu */
  let RS = null;
  const paintResend = () => {
    if (!RS || !RS.ctx.alive()) return;
    const o = RS, b = o.b;
    RS.ctx.main(html`<div class="wz">
      <div class="stp red" style="margin-bottom:14px">${il('error', 84)}<h1>Paiement à revoir</h1><p>${b.reject_reason || 'Votre reçu n\'a pas pu être validé.'}</p></div>
      ${errBox(o.err)}${payBlock(o, b.total)}
      <div class="foot"><button type="button" class="btn primary xl full" id="wz-next" data-act="tx-resend"${READY.pay(o) ? '' : raw(' disabled')}>${ic('check', 30)}Envoyer le reçu</button></div></div>`);
    NZ.bindTarget = o;
    NZ.onBind = () => setReady('wz-next', READY.pay(o));
    PC = { o, paint: paintResend };
  };
  NZ.route('/taxi/b/:id/resend', async (ctx) => {
    ctx.shell({ title: 'Nouveau reçu', back: '#/taxi/b/' + ctx.params.id, cls: 'cl', skeleton: false });
    ctx.main(U.skeleton(2));
    let b;
    try { [b] = await Promise.all([NZ.api('taxi.get', { id: ctx.params.id }).then((r) => r.booking), loadList().catch(() => null)]); } catch (e) { return ctx.fail(e); }
    if (b.status !== 'rejected') return NZ.go('/taxi/b/' + b.id, { replace: true });
    RS = { ctx, b, method: b.pay_method || '', ref: '', receipt: '', err: '' };
    paintResend();
  }, { roles: ['client'] });
  NZ.act('tx-resend', async (el) => {
    const o = RS;
    if (!o || !READY.pay(o)) return;
    await U.busy(el, async () => {
      try {
        const r = await NZ.api('taxi.resend', { id: o.b.id, receipt: o.receipt, pay_method: o.method, pay_ref: cleanName(o.ref) }, { retry: 1, timeout: 60000 });
        cacheB(r.booking); TX.ok = false; RS = null;
        U.toast('Reçu envoyé. Nous vérifions.', 'ok');
        NZ.refreshMe();
        NZ.go('/taxi/b/' + r.booking.id);
      } catch (e) { o.err = e.message; paintResend(); }
    });
  });

  /* =====================================================================
     Contrôle d'un ticket par le chauffeur (page publique, ouverte par le code QR)
     ===================================================================== */
  const VF = {
    valid: { cls: '', il: 'success', t: 'Ticket valable', s: 'Le voyageur peut monter.' },
    used: { cls: 'warn', il: 'clock', t: 'Ticket déjà utilisé', s: 'Cette course a déjà été faite.' },
    pending: { cls: 'warn', il: 'clock', t: 'Pas encore valable', s: 'Le paiement n\'est pas encore vérifié.' },
    invalid: { cls: 'bad', il: 'error', t: 'Ticket non valable', s: 'Cette réservation est annulée ou refusée.' },
    unknown: { cls: 'bad', il: 'error', t: 'Ticket introuvable', s: 'Vérifiez le code : TX- puis 6 caractères.' },
  };
  function vfResult(r) {
    const s = VF[r.state] || VF.unknown;
    const ok = r.state === 'valid' || r.state === 'used';
    return html`<div class="tx-vf ${s.cls}" data-vid="vf-${r.state}">${il(s.il, 92)}<h1>${s.t}</h1><p>${r.state === 'used' && r.done_at ? 'Utilisé : ' + U.fwhen(r.done_at) : s.s}</p>${r.code ? html`<span class="code num">${r.code}</span>` : ''}
        ${ok ? html`<div class="big"><b>${r.passengers}</b><span>personne${plural(r.passengers, '', 's')}</span></div>` : ''}</div>
      ${ok ? html`<div class="rec" style="margin-top:12px">
        ${recRow('from', 'Voyageur', r.first_name || '—')}
        ${recRow('location', 'Destination', r.destination)}
        ${recRow('agency', 'Il descend à', r.arrive_place, whenText(r.arrive_on, r.arrive_time))}
        ${recRow('taxi', 'Taxi', r.taxi, r.car)}</div>` : ''}`;
  }
  const VS = { code: '', res: null, err: '', busy: false };
  const vfPaint = () => {
    const m = document.getElementById('main');
    if (m) m.innerHTML = str(vfView());
  };
  const vfView = () => html`<div class="wz"><div class="qrow"><span class="qill">${il('ticket', 54)}</span><div class="qtxt"><h1 class="qt">Contrôler un ticket</h1><p class="qs">Scannez le code QR du voyageur, ou écrivez le code.</p></div></div>
    <form data-submit="tx-vf" novalidate><div class="card-who">${U.field({ label: 'Code du ticket', name: 'code', value: VS.code, maxlength: 12, placeholder: 'TX-ABC123', attrs: 'autocapitalize="characters" spellcheck="false"' })}</div>
      <div class="foot"><button type="submit" class="btn primary xl full">${ic('search', 28)}Vérifier</button></div></form>
    <div id="vf-out" style="margin-top:16px">${VS.err ? errBox(VS.err) : ''}${VS.res ? vfResult(VS.res) : ''}</div></div>`;
  async function vfRun(code, el) {
    VS.code = code; VS.err = ''; VS.res = null;
    await U.busy(el, async () => {
      try { VS.res = await NZ.api('taxi.verify', { code }, { anon: true, retry: 1 }); } catch (e) { VS.err = e.message; }
    });
    const out = document.getElementById('vf-out');
    if (out) out.innerHTML = str(html`${VS.err ? errBox(VS.err) : ''}${VS.res ? vfResult(VS.res) : ''}`);
  }
  NZ.submit('tx-vf', (f) => {
    const code = String(f.elements.code.value || '').trim();
    if (code.replace(/[^A-Za-z0-9]/g, '').length < 6) { VS.res = null; VS.err = 'Écrivez le code du ticket : TX- puis 6 caractères.'; return vfPaint(); }
    return vfRun(code, f.querySelector('button[type=submit]'));
  });
  const vfRoute = async (ctx) => {
    ctx.shell({ title: 'Contrôle du ticket', cls: 'cl', skeleton: false, back: NZ.session && NZ.role() === 'client' ? '#/' : undefined });
    VS.code = ctx.params.code || ''; VS.res = null; VS.err = '';
    ctx.main(vfView());
    if (VS.code) await vfRun(VS.code, null);
  };
  NZ.route('/ticket', vfRoute, { public: true });
  NZ.route('/ticket/:code', vfRoute, { public: true });

  NZ.taxi = { whenText, loadList, _state: () => ({ TX, TD, RS }) };
})((window.NZ = window.NZ || {}));
