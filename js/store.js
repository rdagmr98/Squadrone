/* Dati: JSON in squadrone-data/db via GitHub Contents API (come corsi/AVES).
   base = ultima versione confermata da GitHub · coda = modifiche non ancora salvate · tables = base + coda (quello che si vede).
   Una modifica si vede subito e parte in sottofondo; tap ravvicinati finiscono in un solo commit. */
(function (g) {
  "use strict";

  var C = g.SQUADRONE_CONFIG || {};
  var BASE =
    "https://api.github.com/repos/" + (C.owner || "rdagmr98") + "/" +
    (C.repo || "squadrone-data") + "/contents/db/";
  var BRANCH = C.branch || "main", SNAP = "sq_snap";
  var EMPTY = { personnel: [], absences: [], modello: {}, cfi: {} }; // modello e cfi = oggetti, non liste
  var TABLES = Object.keys(EMPTY);
  var WAIT = C.wait || [1000, 3000, 8000]; // attese dopo un errore di rete, poi si rinuncia
  var tables = {}, base = {}, prima = {}, coda = [], working = false;
  var clone = function (x) { return JSON.parse(JSON.stringify(x)); };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  TABLES.forEach(function (t) { tables[t] = clone(EMPTY[t]); });

  var Store = { tables: tables, loadAll: loadAll, mutate: mutate, restore: restore, snapshot: snapshot, forget: forget, cfg: C,
    pending: function () { return coda.length; },
    // agganci della UI: dati cambiati da altri · modifica persa · inizio/fine salvataggio
    onChange: null, onFail: null, onBusy: null };

  function gh(name, opts) {
    opts = opts || {};
    opts.cache = "no-store"; // l'API risponde max-age=60: senza, sha vecchio → 409 a raffica
    opts.headers = Object.assign({
      Authorization: "Bearer " + C.pat,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    }, opts.headers);
    if (opts.body) opts.headers["Content-Type"] = "application/json";
    return g.fetch(BASE + name + ".json" + (opts.method ? "" : "?ref=" + BRANCH), opts);
  }

  function dec(b64) {
    var bin = g.atob(String(b64 || "").replace(/\s/g, ""));
    return new TextDecoder().decode(Uint8Array.from(bin, function (c) { return c.charCodeAt(0); }));
  }

  function enc(str) {
    var bin = "";
    new TextEncoder().encode(str).forEach(function (b) { bin += String.fromCharCode(b); });
    return g.btoa(bin);
  }

  async function fail(res) {
    var m = "";
    try { m = (await res.json()).message || ""; } catch (_) {}
    var limit = res.status === 429 || (res.status === 403 && /rate limit/i.test(m));
    if (limit) m = "troppe richieste, riprova tra poco";
    else if (res.status === 401 || res.status === 403) m = "token non valido";
    var e = new Error("Errore dati (" + res.status + ") " + m);
    e.status = res.status;
    e.retry = limit || res.status >= 500;
    return e;
  }

  // Con l'etag GitHub risponde 304 senza corpo (e senza consumare quota) se nulla è cambiato
  async function read(name) {
    var old = base[name];
    var res = await gh(name, old && old.etag ? { headers: { "If-None-Match": old.etag } } : {});
    if (res.status !== 304 && res.status !== 404 && !res.ok) throw await fail(res);
    var j = res.ok ? await res.json() : null;
    // nel frattempo si è salvato, o GitHub risponde ancora con la versione di prima del nostro salvataggio: lettura vecchia
    if (res.status === 304 || base[name] !== old || (j && prima[name] === j.sha)) return false;
    var txt = j ? dec(j.content).trim() : "";
    base[name] = { sha: j ? j.sha : null, etag: j ? res.headers.get("etag") : null, data: txt ? JSON.parse(txt) : clone(EMPTY[name]) };
    return !old || old.sha !== base[name].sha;
  }

  // tables = base + modifiche in coda; una modifica che sui dati nuovi non vale più (errore di fn) esce dalla coda
  function rebuild(name) {
    var d = clone(base[name].data);
    coda.slice().forEach(function (m) {
      if (m.name !== name) return;
      try { m.out = m.fn(d); } catch (e) { drop(m, e); }
    });
    tables[name] = d;
  }

  function drop(m, e) {
    var i = coda.indexOf(m);
    if (i < 0) return;
    coda.splice(i, 1);
    if (m.sure) m.ko(e); else if (Store.onFail) Store.onFail(e);
  }

  function snapshot() {
    try {
      if (!g.localStorage.getItem("sq_uid")) return; // niente dati sul telefono di chi non è entrato
      g.localStorage.setItem(SNAP, JSON.stringify(base)); } catch (_) {}
  }
  // Dati dell'ultima apertura: l'app si disegna subito, poi loadAll li aggiorna
  function restore() {
    try {
      var b = JSON.parse(g.localStorage.getItem(SNAP));
      if (!b || !TABLES.every(function (t) { return b[t] && b[t].data; })) return false;
      base = b;
      TABLES.forEach(rebuild);
      return true;
    } catch (_) { return false; }
  }
  function forget() { try { g.localStorage.removeItem(SNAP); } catch (_) {} }

  // → true se qualcosa è cambiato
  async function loadAll() {
    if (!C.pat) throw new Error("Deploy senza token");
    var ch = await Promise.all(TABLES.map(read));
    ch.forEach(function (c, i) { if (c) rebuild(TABLES[i]); });
    if (ch.some(Boolean)) snapshot();
    return ch.some(Boolean);
  }

  // fn modifica i dati ricevuti e può essere rieseguita su dati più freschi (altro utente ha salvato nel frattempo):
  // id e date si generano fuori da fn. sure = la promise aspetta la conferma di GitHub, altrimenti torna subito.
  async function mutate(name, fn, message, sure) {
    if (!base[name]) { await read(name); rebuild(name); }
    var d = clone(tables[name]), m = { name: name, fn: fn, msg: message || "update " + name, sure: sure };
    m.out = fn(d);
    tables[name] = d;
    coda.push(m);
    var p = sure && new Promise(function (ok, ko) { m.ok = ok; m.ko = ko; });
    work();
    return sure ? p : m.out;
  }

  // Un solo salvataggio alla volta: due PUT insieme sullo stesso branch si darebbero 409 a vicenda
  async function work() {
    if (working) return;
    working = true;
    if (Store.onBusy) Store.onBusy(true);
    var net = 0, conf = 0, dubbio = null; // dubbio = salvataggio partito e rimasto senza risposta: forse è arrivato
    while (coda.length) {
      var name = coda[0].name, d = clone(base[name].data), batch = [];
      coda.slice().forEach(function (m) {
        if (m.name !== name) return;
        try { m.out = m.fn(d); batch.push(m); } catch (e) { drop(m, e); }
      });
      if (!batch.length) { rebuild(name); if (Store.onChange) Store.onChange(); continue; }
      var err = null, res = null, sent = JSON.stringify(d);
      var saved = function (sha) {
        prima[name] = base[name].sha !== sha ? base[name].sha : null;
        base[name] = { sha: sha, etag: null, data: d };
        coda = coda.filter(function (m) { return batch.indexOf(m) < 0; });
        snapshot();
        batch.forEach(function (m) { if (m.sure) m.ok(m.out); });
        net = conf = 0;
        dubbio = null;
      };
      try {
        var body = {
          message: batch.map(function (m) { return m.msg; }).join(" · ").slice(0, 300),
          content: enc(sent + "\n"),
          branch: BRANCH
        };
        if (base[name].sha) body.sha = base[name].sha;
        body = JSON.stringify(body);
        // keepalive: il salvataggio arriva anche se si chiude l'app (il browser lo ammette fino a 64 KB)
        res = await gh(name, { method: "PUT", body: body, keepalive: body.length < 60000 });
        if (res.ok) {
          saved((await res.json()).content.sha);
          continue;
        }
        if (res.status === 409 || res.status === 422) {
          if (++conf > 6) err = new Error("Salvataggio in conflitto, riprova");
          else {
            await sleep(conf > 1 ? 300 * conf + Math.random() * 400 : 0);
            base[name].etag = null;
            prima[name] = null;
            var news = await read(name);
            // il PUT senza risposta era arrivato: rieseguirlo raddoppierebbe la modifica
            if (dubbio && JSON.stringify(base[name].data) === dubbio.sent) { batch = dubbio.batch; d = base[name].data; saved(base[name].sha); rebuild(name); continue; }
            if (news) { rebuild(name); snapshot(); if (Store.onChange) Store.onChange(); }
            continue;
          }
        } else err = await fail(res);
      } catch (e) {
        err = e;
        if (!err.status) { err.retry = true; if (!dubbio) dubbio = { sent: sent, batch: batch }; }
      }
      if (err.retry && net < WAIT.length) { await sleep(WAIT[net++]); continue; }
      batch.forEach(function (m) { drop(m, err.status ? err : new Error(err.retry ? "Non salvato: connessione assente" : err.message)); });
      net = conf = 0;
      dubbio = null;
      rebuild(name);
      if (Store.onChange) Store.onChange();
    }
    working = false;
    if (Store.onBusy) Store.onBusy(false);
  }

  g.Store = Store;
})(typeof window !== "undefined" ? window : globalThis);
