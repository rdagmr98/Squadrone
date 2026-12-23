/* Squadrone Mantenimento · H7 — presenze da cellulare. */
(function () {
  "use strict";

  const TIPI = {
    licenza: { l: "Licenza", i: "suitcase-rolling", c: "#22d3ee" },
    guardia: { l: "Guardia", i: "shield-star", c: "#fbbf24" },
    polveriera: { l: "Polveriera", i: "warehouse", c: "#fb7185" },
    stormo72: { l: "Servizio isolato", i: "map-pin-line", c: "#60a5fa" }, // chiave storica: i record salvati restano validi
    orario: { l: "Assenza oraria", i: "clock-countdown", c: "#fb923c" },
    altro: { l: "Altro", i: "note-pencil", c: "#a78bfa" },
    // creato in automatico col giorno dopo la guardia, non si sceglie a mano
    rco: { l: "Recupero compensativo obbligatorio (RCO)", i: "bed", c: "#a3e635" }
  };
  const PRESENTE = { l: "Presente", i: "check-circle", c: "#34d399" };
  const GRUPPI = { officina: "Officina", tecnica: "Sezione Tecnica" };
  const ST = { attesa: "In attesa", no: "Rifiutato", si: "Accettato" };
  // Funzioni assegnate solo dal comandante (campo fn sulla persona)
  const FN = { cte: "Cte di Gruppo", aiutante: "Aiutante Maggiore" };
  // Tipi di licenza (campo sub); riposo medico e convalescenza non si inseriscono oltre il giorno prima
  const LIC = { ordinaria: "Licenza ordinaria", straordinaria: "Licenza straordinaria", festivita: "Recupero festività", l937: "Riposo L. 937/77",
    compensativo: "Recupero compensativo", l104: "Permesso L. 104/92", riposo: "Riposo medico", convalescenza: "Licenza di convalescenza", altra: "Altro" };
  const MEDICA = ["riposo", "convalescenza"];
  const KEY = "sq_uid";
  // lq/lg/lt/ls = cerca, gruppo, tipo e ordine delle Licenze · sel = id scelti per la stampa dei nullaosta · cfiTab = rank|plan
  const S = { me: null, view: "me", day: null, grp: "", lic: "todo", lq: "", lg: "", lt: "", ls: "dal", sel: new Set(), cfiTab: "rank", cfiWarn: [], reopen: null, back: null, last: 0 };

  const $ = (s, r = document) => r.querySelector(s);
  const app = $("#app"), nav = $("#nav"), dlg = $("#sheet"), toastEl = $("#toast");

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const icon = (n) => `<i class="ph-light ph-${n}"></i>`;
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => iso(new Date());
  const parse = (s) => { const [y, m, d] = s.split("-"); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
  const fmt = (s, o = { day: "numeric", month: "short" }) => parse(s).toLocaleDateString("it-IT", o);
  const range = (a) => (a.dal === a.al ? fmt(a.dal) : `${fmt(a.dal)} – ${fmt(a.al)}`) + (a.dalle ? ` · ${a.dalle}–${a.alle}` : "");
  const norm = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
  const title = (s) => norm(s).replace(/(^|[\s'-])\p{L}/gu, (m) => m.toUpperCase());
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  const fullName = (p) => `${p.cognome} ${p.nome}`;
  const initials = (p) => ((p.nome[0] || "") + (p.cognome[0] || "")).toUpperCase();
  const byId = (id) => Store.tables.personnel.find((p) => p.id === id);
  const byName = (l) => l.sort((a, b) => fullName(a).localeCompare(fullName(b), "it"));
  // effettivi: Cte di Gruppo e Aiutante Maggiore sono figure di controllo, fuori da conteggi, elenchi e assegnazioni
  const people = () => byName(Store.tables.personnel.filter((p) => !FN[p.fn]));
  const controllo = () => byName(Store.tables.personnel.filter((p) => FN[p.fn]));
  const tipo = (a) => TIPI[a.tipo] || TIPI.altro;
  const tl = (a) => LIC[a.sub] || tipo(a).l;
  // i rifiutati (dal comandante o, per le licenze, dal Cte di Gruppo) non contano come assenza, ma restano visibili in "Prossimi" a chi li ha chiesti
  const actsOn = (pid, d) => Store.tables.absences.filter((a) => a.personId === pid && a.cmd !== "no" && a.cte !== "no" && a.dal <= d && d <= a.al);
  const upcoming = (pid) => Store.tables.absences.filter((a) => a.personId === pid && a.al >= today() && a.avv?.t !== "ann").sort((a, b) => a.dal.localeCompare(b.dal));
  // impegni non rifiutati di una persona che toccano il periodo (id = impegno in modifica: lui e il suo RCO non contano)
  const inPeriodo = (dal, al, id) => Store.tables.absences.filter((a) => a.id !== id && !(id && a.rif === id) && a.cmd !== "no" && a.cte !== "no" && a.dal <= al && dal <= a.al);
  const hm = () => { const n = new Date(); return `${pad(n.getHours())}:${pad(n.getMinutes())}`; };
  // assenza oraria: assente solo dentro la sua fascia di oggi; fuori fascia (o in altri giorni) resta presente
  const assente = (a, d) => a.tipo !== "orario" || (d === today() && a.dalle <= hm() && hm() < a.alle);
  const statusOf = (pid, d) => { const a = actsOn(pid, d).find((x) => assente(x, d)); return a ? tipo(a) : PRESENTE; };

  // Ruoli: comandante = Store.cfg.cmd (unico, niente PIN) · admin = nessun gruppo · capo = admin con capo "officina"|"tecnica"
  const isCmd = (p) => !!p && p.id === Store.cfg.cmd;
  const isAdmin = (p) => !!p && (!!p.admin || isCmd(p));
  const isCte = (p) => !!p && p.fn === "cte";
  const isAiut = (p) => !!p && p.fn === "aiutante";
  const isStaff = (p) => isAdmin(p) || !!(p && FN[p.fn]); // vede Oggi e Personale come il comandante
  // il capo conta nel gruppo che comanda (totali Oggi); gli altri admin e le funzioni restano fuori
  const grp = (p) => capoDi(p) || (isAdmin(p) || FN[p.fn] || !GRUPPI[p.gruppo] ? null : p.gruppo);
  const capoDi = (p) => (p && p.admin && GRUPPI[p.capo] ? p.capo : null);
  const ruolo = (p) => isCmd(p) ? "Comandante" : [capoDi(p) ? "Capo " + GRUPPI[p.capo] : p.admin ? "Admin" : "", FN[p.fn]].filter(Boolean).join(" · ") || GRUPPI[grp(p)] || "";
  const home = (p) => (isAiut(p) ? "licenze" : isStaff(p) ? "oggi" : "me");
  // Impegno: cmd = decisione finale del comandante · capo = parere del capo gruppo (solo se inserito da un utente con gruppo)
  // Licenza: accettata col sì del comandante; il Cte di Gruppo (cte) può solo rifiutarla dopo · poi l'Aiutante Maggiore la registra (fatta)
  const stato = (a) => (a.tipo === "licenza" && a.cmd === "si" ? (a.cte === "no" ? "no" : "si") : a.cmd || "attesa");
  const stTag = (s, txt = ST[s]) => ` <span class="st ${s}">${txt}</span>`;
  // a che punto è l'impegno, detto a chi l'ha chiesto (il parere del capo resta al comandante)
  const passo = (a) => {
    const s = stato(a);
    if (richiamata(a)) return `Richiamata dal ${a.cmd ? "Cte di Gruppo" : "Comandante"}, di nuovo da decidere`;
    if (s === "attesa") return !a.gruppo ? "Ora al Comandante" : a.capo ? "Vista dal capo, ora al Comandante" : "Ora al capo e al Comandante";
    if (a.tipo !== "licenza") return "";
    if (s === "no") return a.cmd === "si" ? "Rifiutata dal Cte di Gruppo" : "Rifiutata dal Comandante";
    return a.fatta ? "Registrata dall'Aiutante Maggiore" : "Approvata, ora all'Aiutante Maggiore";
  };
  const badge = (a) => (stato(a) === "si" ? "" : stTag(stato(a)));
  const canApprove = (p) => isCmd(p) || !!capoDi(p) || isCte(p);
  // coda del Cte di Gruppo: solo licenze già accettate dal comandante
  const daCte = (a) => a.tipo === "licenza" && a.cmd === "si" && !a.cte;
  const pend = (a) => !!byId(a.personId) && ((!a.cmd && (isCmd(S.me) || (a.gruppo && !a.capo && a.gruppo === capoDi(S.me)))) || (isCte(S.me) && daCte(a)));
  const daApprovare = () => Store.tables.absences.filter(pend);
  const qKey = (a) => (a.cmd === "si" ? "cte" : isCmd(S.me) ? "cmd" : "capo");
  // avv = avviso all'Aiutante Maggiore su una licenza che aveva già ricevuto: { t, at, by, fatta: già registrata, visto }
  // t: ann = annullata (resta con cmd "no" finché non la vede, poi si elimina) · mod = modificata · ric = richiamata da un comandante · no = rifiutata dopo
  const avviso = (a, t, at) => {
    const aperto = a.avv && !a.avv.visto;
    if (a.tipo !== "licenza" && !a.avv || !(aperto || (stato(a) !== "no" && (a.cmd === "si" || a.avv)))) return {};
    return { avv: { t, at, by: S.me.id, ...((a.fatta || (aperto && a.avv.fatta)) && { fatta: true }) } };
  };
  const avvisi = () => Store.tables.absences.filter((a) => a.avv && !a.avv.visto && byId(a.personId)).sort((a, b) => b.avv.at.localeCompare(a.avv.at));
  const richiamata = (a) => a.avv?.t === "ric" && stato(a) !== "no";
  // il comandante richiama ciò che ha approvato lui, il Cte di Gruppo ciò che ha approvato lui (se non ha ancora deciso ce l'ha già in coda)
  const canRic = (a) => licOk(a) && a.cte !== "no" && (isCmd(S.me) || (isCte(S.me) && a.cte === "si"));
  const decide = (a, v) => {
    const k = qKey(a), at = new Date().toISOString();
    if (v === "no" && k !== "capo") Object.assign(a, avviso(a, "no", at));
    else if (k !== "capo" && richiamata(a)) delete a.avv;
    a[k] = v; a[k + "At"] = at;
  };
  // impegno modificato dopo l'invio: mod = { at, by, prima }, prima = ultima versione decisa dal comandante (o la prima inviata)
  const modTag = (a) => (a.mod ? stTag("mod", "Modificata") : "");
  const primaTxt = (a) => (a.mod ? "Prima: " + [tl(a.mod.prima), range(a.mod.prima), a.mod.prima.luogo, a.mod.prima.note].filter(Boolean).join(" · ") : "");
  const canCfi = (id) => isAdmin(S.me) || id === S.me.id; // ognuno segna i propri CFI, gli admin quelli di tutti
  const canDel = (a) => isAdmin(S.me) || a.personId === S.me.id;
  const dt = (s) => (s ? new Date(s).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
  // all'Aiutante appena approvata dal comandante; il parere del Cte di Gruppo è mostrato a parte
  const licOk = (a) => a.tipo === "licenza" && a.cmd === "si" && !richiamata(a) && byId(a.personId);
  const daFare = (a) => !a.fatta && a.cte !== "no";
  const giorni = (a) => Math.round((parse(a.al) - parse(a.dal)) / 864e5) + 1;
  // computabili = giorni lavorativi: esclusi sabato, domenica, festivi nazionali, Pasquetta e Santa Rosa (4/9, patrono di Viterbo)
  // licenza straordinaria: computabili anche weekend e festivi (= giorni totali)
  const FEST = ["01-01", "01-06", "04-25", "05-01", "06-02", "08-15", "09-04", "11-01", "12-08", "12-25", "12-26"];
  const pasquetta = (y) => { // Pasqua gregoriana (Meeus) + 1 giorno
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
    const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7, n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
    return iso(new Date(y, Math.floor(n / 31) - 1, (n % 31) + 2));
  };
  const computabili = (a) => {
    if (a.sub === "straordinaria") return giorni(a);
    let n = 0;
    for (let s = a.dal; s <= a.al; s = addDays(s, 1)) { const d = parse(s); if (d.getDay() % 6 && !FEST.includes(s.slice(5)) && s !== pasquetta(d.getFullYear())) n++; }
    return n;
  };
  const gruppoSeg = (v, attr = "") => `<div class="seg">${Object.entries(GRUPPI).map(([k, l]) =>
    `<label><input type="radio" name="gruppo" value="${k}" ${v === k ? "checked" : ""} ${attr}>${l}</label>`).join("")}</div>`;

  // Web Push ad app chiusa: la sottoscrizione sta in personnel[].push, la invia l'Action di squadrone-data (push/notify.mjs)
  const pushOk = () => "PushManager" in window && "serviceWorker" in navigator && !!Store.cfg.vapid;
  const iosTab = () => /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone;
  const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  async function ensureSub(ask) {
    if (!pushOk() || !S.me) return;
    if (ask && (await Notification.requestPermission()) !== "granted") throw new Error("Notifiche non consentite: abilitale nelle impostazioni");
    if (Notification.permission !== "granted") return;
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(Store.cfg.vapid) }));
    const j = sub.toJSON(), me = S.me;
    if ((me.push || []).some((x) => x.endpoint === j.endpoint)) return;
    // un dispositivo appartiene a una sola persona (telefono condiviso: passa all'ultimo che accede)
    await Store.mutate("personnel", (l) => {
      l.forEach((p) => { if (p.push) p.push = p.push.filter((x) => x.endpoint !== j.endpoint); });
      const p = l.find((x) => x.id === me.id);
      if (p) p.push = [...(p.push || []), { endpoint: j.endpoint, keys: j.keys }].slice(-5);
    }, `notifiche ${me.cognome}`, true);
  }
  const pushBar = () => (pushOk() && Notification.permission === "default"
    ? `<button class="ghost wide push-on rise" data-act="push">${icon("bell-ringing")}<span>Attiva le notifiche</span></button>` : "");
  // fuori dalla schermata Home il browser tiene le sue barre: solo installata è a tutto schermo
  const daInstallare = () => !navigator.standalone && !matchMedia("(display-mode: standalone)").matches && !localStorage.getItem("sq_noinst") && (iosTab() || !!S.inst);
  const instBar = () => (daInstallare() ? `<div class="inst rise"><span><b>Usala come app, a tutto schermo</b><small>${S.inst ? "Si apre dalla schermata Home, senza barre del browser"
    : "Tocca Condividi, poi «Aggiungi alla schermata Home»"}</small></span>
    ${S.inst ? `<button class="chip" data-act="inst">Installa</button>` : ""}<button class="icon-btn sm" data-act="noInst" aria-label="Chiudi">${icon("x")}</button></div>` : "");
  const pushHint = () => iosTab() ? "Per ricevere le notifiche: Condividi → Aggiungi alla schermata Home, poi apri l'app da lì."
    : pushOk() && Notification.permission === "denied" ? "Notifiche bloccate: riattivale dalle impostazioni del telefono." : "";

  async function hash(pw, salt) {
    const te = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", te.encode(pw), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: te.encode(salt), iterations: 100000 }, key, 256);
    return Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  /* ---------- ui primitives ---------- */

  function toast(msg, bad) {
    (dlg.open && !dlg.classList.contains("closing") ? dlg : document.body).appendChild(toastEl);
    toastEl.textContent = msg;
    toastEl.className = "toast" + (bad ? " bad" : "");
    void toastEl.offsetWidth;
    toastEl.classList.add("show");
    clearTimeout(toast.t);
    toast.t = setTimeout(() => toastEl.classList.remove("show"), bad ? 5000 : 2600);
  }

  // un tocco per sbaglio non cancella né approva: serve il secondo entro 3 secondi
  function sicuro(t, cosa) {
    if (t.classList.contains("sure")) return true;
    t.classList.add("sure");
    setTimeout(() => t.classList.remove("sure"), 3000);
    toast("Tocca di nuovo per " + cosa);
    return false;
  }

  async function run(btn, fn) {
    if (btn) { btn.classList.add("loading"); btn.disabled = true; }
    try { await fn(); } catch (e) { toast(e.message || "Errore", true); }
    finally { if (btn) { btn.classList.remove("loading"); btn.disabled = false; } }
  }

  function sheet(html) {
    $(".sheet-body", dlg).innerHTML = html;
    if (!dlg.open) dlg.showModal();
    dlg.scrollTop = $(".sheet-body", dlg).scrollTop = 0;
  }

  function closeSheet() {
    S.reopen = S.back = null;
    if (!dlg.open) return;
    dlg.classList.add("closing");
    setTimeout(() => { dlg.classList.remove("closing"); dlg.close(); }, 200);
  }

  /* ---------- views ---------- */

  const loader = `<div class="boot"><div class="crest pulse">${icon("wrench")}</div></div>`;

  const authView = () => `
    <section class="auth">
      <div class="crest rise">${icon("wrench")}</div>
      <span class="eyebrow pill rise" style="--d:1">Hangar 7</span>
      <h1 class="brand rise" style="--d:2">Squadrone<br><span>Mantenimento</span></h1>
      <div class="shell rise" style="--d:3">
        <form class="core form" id="authForm" data-mode="login" novalidate>
          <div class="seg">
            <button type="button" class="on" data-act="mode" data-m="login">Accedi</button>
            <button type="button" data-act="mode" data-m="reg">Registrati</button>
          </div>
          <input name="nome" placeholder="Nome" autocomplete="given-name" autocapitalize="words" enterkeyhint="next">
          <input name="cognome" placeholder="Cognome" autocomplete="family-name" autocapitalize="words" enterkeyhint="next">
          <div class="pw">
            <input name="pw" type="password" placeholder="Password" autocomplete="current-password" enterkeyhint="go">
            <button type="button" data-act="eye" aria-label="Mostra password">${icon("eye")}</button>
          </div>
          <div class="reg-only">${gruppoSeg("")}</div>
          <button class="cta wide" type="submit"><span>Entra</span><b>${icon("arrow-right")}</b></button>
          ${window.bioReady?.() ? `<button type="button" class="ghost wide login-only" data-act="bio">${icon("fingerprint")}<span>Accedi con impronta o volto</span></button>` : ""}
        </form>
      </div>
    </section>`;

  function header() {
    const n = canApprove(S.me) ? daApprovare().length : 0;
    return `
    <header class="top rise">
      <button class="who" data-act="profile">
        <span class="av" style="--c:${statusOf(S.me.id, today()).c}">${initials(S.me)}</span>
        <span><b>${esc(S.me.nome)} ${esc(S.me.cognome)}</b><small>${esc(ruolo(S.me) || "Sq. Mantenimento · H7")}</small></span>
      </button>
      <span class="top-r">
        ${canApprove(S.me) ? `<button class="icon-btn bell${S.view === "richieste" ? " on" : ""}" data-act="view" data-v="richieste" aria-label="Da approvare">${icon("bell")}${n ? `<b>${n}</b>` : ""}</button>` : ""}
        <button class="icon-btn" data-act="refresh" aria-label="Aggiorna">${icon("arrows-clockwise")}</button>
      </span>
    </header>`;
  }

  const navView = (v, views) =>
    [["oggi", "squares-four", "Oggi"], ["cfi", "calendar-check", "CFI"], ["personale", "users-three", "Personale"], ["me", "user", "Io"]]
      .filter(([k]) => views[k])
      .map(([k, i, l]) => `<button data-act="view" data-v="${k}" class="${v === k || (v === "miei" && k === "me") ? "on" : ""}">${icon(i)}<span>${l}</span></button>`)
      .join("") + (!["me", "miei", "cfi"].includes(v) && isAdmin(S.me) ? `<button class="plus" data-act="add" aria-label="Assegna">${icon("plus")}</button>` : "");

  function statusCard(acts, d) {
    const a = acts[0], t = a ? tipo(a) : PRESENTE;
    const sub = a ? [a.luogo && esc(a.luogo), a.dal !== a.al ? `fino al ${fmt(a.al, { day: "numeric", month: "long" })}` : "", a.dalle ? `dalle ${a.dalle} alle ${a.alle}` : "",
      stato(a) === "si" ? "" : a.cmd ? ST[stato(a)] : "In attesa di approvazione", a.note ? esc(a.note) : ""].filter(Boolean) : [];
    return `
      <div class="shell rise" style="--d:1"><div class="core status" style="--c:${t.c}">
        <div class="eyebrow">Oggi · ${fmt(d, { weekday: "long", day: "numeric", month: "long" })}</div>
        <div class="st-main"><span class="st-ic">${icon(t.i)}</span><span class="st-l">${a ? tl(a) : t.l}</span></div>
        ${sub.length ? `<div class="st-sub">${sub.join("<br>")}</div>` : ""}
      </div></div>`;
  }

  const actRow = (a, i) => {
    const t = tipo(a);
    return `<div class="row rise" style="--d:${Math.min(i, 8) + 4};--c:${t.c}">
      <span class="tag">${icon(t.i)}</span>
      <span class="row-t"><b>${tl(a)}</b><small>${range(a)}${badge(a)}${stato(a) === "attesa" ? modTag(a) : ""}</small>${a.luogo ? `<em>${esc(a.luogo)}</em>` : ""}${a.note ? `<em>${esc(a.note)}</em>` : ""}${passo(a) ? `<em>${passo(a)}</em>` : ""}</span>
      ${canDel(a) && a.tipo !== "rco" ? `<button class="icon-btn sm" data-act="edit" data-id="${a.id}" aria-label="Modifica">${icon("note-pencil")}</button>` : ""}
      ${canDel(a) ? `<button class="icon-btn sm" data-act="del" data-id="${a.id}" aria-label="Elimina">${icon("x")}</button>` : ""}
    </div>`;
  };

  function meView() {
    const d = today(), mine = upcoming(S.me.id);
    return statusCard(actsOn(S.me.id, d), d) +
      `<button class="cta wide rise" style="--d:2" data-act="add" data-who="${S.me.id}"><span>Nuovo impegno</span><b>${icon("plus")}</b></button>` +
      (mine.length ? `<h2 class="sec rise" style="--d:3">Prossimi</h2><div class="list">${mine.map(actRow).join("")}</div>` : "") +
      `<button class="quiet rise" style="--d:5" data-act="view" data-v="miei">${icon("calendar-check")}<span>I miei CFI</span>${icon("caret-right")}</button>`;
  }

  // pagina CFI personale: ognuno segna e toglie le proprie giornate
  function mieiView() {
    const id = S.me.id, r = cfiRankMap(false).get(id) || { tot: 0, fer: 0, we: 0, rank: "-" };
    return `<div class="sub-h rise"><button class="icon-btn" data-act="view" data-v="me" aria-label="Indietro">${icon("caret-left")}</button><h2>I miei CFI</h2></div>
      <div class="shell rise" style="--d:1"><div class="core">
        <div class="eyebrow">Totale</div>
        <div class="num">${r.tot}<small> ${r.tot === 1 ? "giornata" : "giornate"}</small></div>
        <div class="cfi-sub">${r.fer} feriali · ${r.we} sab/dom · #${r.rank} in classifica</div>
      </div></div>
      <button class="cta wide rise" style="--d:2" data-act="cfiAdd" data-who="${id}"><span>Segna giornate</span><b>${icon("plus")}</b></button>
      ${cfiGiornate(id)}
      <div class="rise" style="--d:4;margin-top:26px">${cfiPregresso(id)}</div>`;
  }

  function oggiView() {
    const d = S.day, all = people().filter((p) => !S.grp || grp(p) === S.grp), ass = [], ore = [], pres = [], counts = {};
    all.forEach((p) => {
      const a = actsOn(p.id, d), full = a.filter((x) => assente(x, d)), h = a.filter((x) => !assente(x, d));
      full.length ? ass.push([p, full]) : pres.push(p); // assenza oraria fuori fascia = presente, elencata a parte
      if (h.length) ore.push([p, h]);
    });
    [...ass, ...ore].forEach(([, a]) => (counts[a[0].tipo] = (counts[a[0].tipo] || 0) + 1));
    const pct = all.length ? Math.round((pres.length / all.length) * 100) : 0;
    const isToday = d === today();

    const rows = (l, d0) => l.map(([p, acts], i) => {
      const t = tipo(acts[0]), notes = [...acts.map((x) => x.luogo), ...acts.map((x) => x.note)].filter(Boolean).join(" · ");
      const when = acts.map((x) => (x.dalle ? `${x.dalle}–${x.alle}` : x.dal !== x.al ? range(x) : "")).filter(Boolean).join(", ");
      const w = acts.find((x) => stato(x) === "attesa");
      return `<div class="row tap rise" style="--d:${Math.min(i, 8) + d0};--c:${t.c}" data-act="person" data-id="${p.id}">
        <span class="tag">${icon(t.i)}</span>
        <span class="row-t"><b>${esc(fullName(p))}</b><small>${[...new Set(acts.map(tl))].join(" + ")}${when ? " · " + when : ""}${w ? stTag("attesa") : ""}</small>${notes ? `<em>${esc(notes)}</em>` : ""}</span>
      </div>`;
    }).join("");

    return `
      <div class="daybar rise">
        <button class="icon-btn" data-act="day" data-n="-1" aria-label="Giorno prima">${icon("caret-left")}</button>
        <label class="day-l">
          <small class="${isToday ? "now" : ""}">${isToday ? "Oggi" : fmt(d, { year: "numeric" })}</small>
          <span>${fmt(d, { weekday: "long", day: "numeric", month: "long" })}</span>
          <input type="date" value="${d}" data-change="day" data-act="pick" aria-label="Scegli giorno">
        </label>
        <button class="icon-btn" data-act="day" data-n="1" aria-label="Giorno dopo">${icon("caret-right")}</button>
      </div>
      <div class="seg grp rise">${[["", "Tutti"], ["officina", "Officina"], ["tecnica", "Sez. Tecnica"]].map(([k, l]) =>
        `<button data-act="filtro" data-g="${k}" class="${S.grp === k ? "on" : ""}">${l}</button>`).join("")}</div>
      <div class="bento">
        <div class="shell rise" style="--d:1"><div class="core kpi">
          <div class="eyebrow"><i class="dot" style="--c:var(--ok)"></i>Presenti</div>
          <div class="num ok">${pres.length}<small>/${all.length}</small></div>
          <div class="bar"><i style="--p:${pct}%"></i></div>
        </div></div>
        <div class="shell rise" style="--d:2"><div class="core kpi">
          <div class="eyebrow"><i class="dot" style="--c:var(--warn)"></i>Assenti</div>
          <div class="num warn">${ass.length}</div>
        </div></div>
      </div>
      <div class="chips rise" style="--d:3">
        ${isToday ? "" : `<button class="chip back" data-act="today">${icon("calendar-dots")}Oggi</button>`}
        ${(() => { const n = all.filter((p) => (cfiObj().days[p.id] || []).includes(d)).length; return n ? `<button class="chip" style="--c:#38bdf8" data-act="view" data-v="cfi">${icon("calendar-check")}CFI<b>${n}</b></button>` : ""; })()}
        ${Object.keys(TIPI).filter((k) => counts[k]).map((k) => `<span class="chip" style="--c:${TIPI[k].c}">${icon(TIPI[k].i)}${TIPI[k].l}<b>${counts[k]}</b></span>`).join("")}
      </div>
      ${ass.length ? `<h2 class="sec rise" style="--d:4">Assenti</h2><div class="list">${rows(ass, 5)}</div>` : ""}
      ${ore.length ? `<h2 class="sec rise" style="--d:5">Assenze orarie<b>${ore.length}</b></h2><div class="list">${rows(ore, 6)}</div>` : ""}
      ${pres.length ? `<details class="pres rise" style="--d:6"><summary>Presenti<b>${pres.length}</b></summary>
        <div class="names">${pres.map((p) => `<button data-act="person" data-id="${p.id}">${esc(fullName(p))}</button>`).join("")}</div></details>` : ""}`;
  }

  function personaleView() {
    const d = today(), all = people(), ctl = controllo(), rk = cfiRankMap(false);
    const pRow = (p, i) => {
      const s = statusOf(p.id, d), r = rk.get(p.id);
      const cfiTxt = r && r.tot ? `CFI ${r.tot}g (#${r.rank})` : "";
      return `<div class="row tap rise" style="--d:${Math.min(i, 8) + 2};--c:${s.c}" data-act="person" data-id="${p.id}" data-name="${esc(norm(fullName(p) + " " + p.nome + " " + p.cognome))}">
          <span class="av">${initials(p)}</span>
          <span class="row-t"><b>${esc(fullName(p))}${isAdmin(p) ? " " + icon("crown") : ""}</b><small>${[s.l, ruolo(p), cfiTxt].filter(Boolean).join(" · ")}</small></span>
          ${icon("caret-right")}
        </div>`;
    };
    return `
      <div class="search rise">${icon("magnifying-glass")}<input type="search" placeholder="Cerca" data-input="q" autocomplete="off"></div>
      <h2 class="sec rise" style="--d:1">Personale<b>${all.length}</b></h2>
      <div class="list">${all.map(pRow).join("")}</div>
      ${ctl.length ? `<h2 class="sec rise" style="--d:2">Funzioni di controllo<b>${ctl.length}</b></h2><div class="list">${ctl.map(pRow).join("")}</div>` : ""}`;
  }

  // per decidere: il giorno del periodo con più assenti nello stesso gruppo, senza contare chi chiede
  function altriAssenti(a) {
    const g = grp(byId(a.personId)), l = people().filter((p) => p.id !== a.personId && (!g || grp(p) === g)), acts = inPeriodo(a.dal, a.al, a.id);
    let max = [], quando = "";
    for (let d = a.dal; d <= a.al; d = addDays(d, 1)) {
      const via = l.filter((p) => acts.some((x) => x.personId === p.id && x.tipo !== "orario" && x.dal <= d && d <= x.al));
      if (via.length > max.length) { max = via; quando = d; }
    }
    const dove = g ? GRUPPI[g] : "Squadrone";
    return max.length ? `${dove}: ${max.length} su ${l.length + 1} già assenti${a.dal === a.al ? "" : " il " + fmt(quando)} (${max.slice(0, 4).map((p) => p.cognome).join(", ")}${max.length > 4 ? ` +${max.length - 4}` : ""})` : `${dove}: nessun altro assente`;
  }

  function reqRow(a, i) {
    const p = byId(a.personId), t = tipo(a), by = a.by !== a.personId && byId(a.by);
    const info = [ruolo(p), by && "inserito da " + fullName(by)].filter(Boolean).join(" · ");
    const capo = isCmd(S.me) && a.gruppo ? stTag(a.capo || "attesa", `Capo ${GRUPPI[a.gruppo]}: ${ST[a.capo || "attesa"].toLowerCase()}`) : "";
    return `<div class="req${a.mod ? " mod" : ""} rise" style="--d:${Math.min(i, 8) + 1};--c:${t.c}">
      <div class="row">
        <span class="tag">${icon(t.i)}</span>
        <span class="row-t"><b>${esc(fullName(p))}</b><small>${tl(a)} · ${range(a)}${a.tipo === "licenza" ? ` · ${giorni(a)} gg (${computabili(a)} comp.)` : ""}${modTag(a)}${richiamata(a) ? stTag("mod", "Richiamata") : ""}</small><em>${esc(altriAssenti(a))}</em>${a.mod ? `<em class="prima">${esc(primaTxt(a))}</em>` : ""}${a.luogo ? `<em>${esc(a.luogo)}</em>` : ""}${a.note ? `<em>${esc(a.note)}</em>` : ""}${info || capo ? `<em>${esc(info)}${capo}</em>` : ""}</span>
      </div>
      <div class="req-act">
        <button class="ghost" data-act="ok" data-id="${a.id}" data-v="no">${icon("x")}<span>Rifiuta</span></button>
        <button class="ghost yes" data-act="ok" data-id="${a.id}" data-v="si">${icon("check")}<span>Accetta</span></button>
      </div>
    </div>`;
  }

  function richiesteView() {
    const l = daApprovare().sort((a, b) => a.dal.localeCompare(b.dal)), n = l.filter((a) => !richiamata(a)).length;
    const inv = Store.tables.absences.filter((a) => a.al >= today() && canRic(a)).sort((a, b) => a.dal.localeCompare(b.dal));
    return `<h2 class="sec rise">Da approvare<b>${l.length}</b></h2>` +
      (l.length ? `${n ? `<button class="cta wide rise" data-act="okAll"><span>Approva tutto (${n})</span><b>${icon("check")}</b></button>` : ""}
        <div class="list">${l.map(reqRow).join("")}</div>` : `<p class="empty rise" style="--d:1">Nessuna richiesta in attesa</p>`) +
      (inv.length ? `<details class="pres rise" style="--d:3"><summary>Già all'Aiutante Maggiore<b>${inv.length}</b></summary>
        <div class="list">${inv.map((a) => `<div class="row" style="--c:${tipo(a).c}"><span class="tag">${icon(tipo(a).i)}</span>
          <span class="row-t"><b>${esc(nome(a))}</b><small>${tl(a)} · ${range(a)}</small><em>${a.fatta ? "Già registrata" : "Da registrare"}</em></span>
          <button class="ghost sm" data-act="richiama" data-id="${a.id}"><span>Richiama</span></button></div>`).join("")}</div></details>` : "");
  }

  // Aiutante Maggiore (desktop 16:9): licenze approvate dal comandante, da registrare; "fatta" = già lavorata
  // rifiutate dal Cte di Gruppo: non da fare, restano solo in "Tutte"
  const dn = (s) => fmt(s, { day: "2-digit", month: "2-digit", year: "numeric" });
  const CTE = { si: "Approvata", no: "Rifiutata" };
  const nome = (a) => fullName(byId(a.personId));
  const SORT = {
    dal: ["Data ↑", (a, b) => a.dal.localeCompare(b.dal) || a.at.localeCompare(b.at)],
    dalD: ["Data ↓", (a, b) => b.dal.localeCompare(a.dal) || b.at.localeCompare(a.at)],
    az: ["Nome A-Z", (a, b) => nome(a).localeCompare(nome(b), "it")],
    za: ["Nome Z-A", (a, b) => nome(b).localeCompare(nome(a), "it")],
    at: ["Ultime inserite", (a, b) => b.at.localeCompare(a.at)]
  };
  const licList = () => {
    const all = Store.tables.absences.filter(licOk), f = S.lic, q = norm(S.lq);
    const l = all.filter((a) => {
      const p = byId(a.personId);
      return (f === "todo" ? daFare(a) : f === "done" ? a.fatta : true) && (!S.lg || grp(p) === S.lg) && (!S.lt || a.sub === S.lt)
        && (!q || norm([fullName(p), p.nome, p.cognome, a.luogo, a.prov, a.note, LIC[a.sub]].join(" ")).includes(q));
    }).sort((SORT[S.ls] || SORT.dal)[1]);
    // si stampano solo le scelte tra quelle visibili: quello che si vede è quello che esce
    return { all, l, sel: l.filter((a) => S.sel.has(a.id)) };
  };
  const opts = (o, v) => Object.entries(o).map(([k, l]) => `<option value="${k}" ${k === v ? "selected" : ""}>${esc(Array.isArray(l) ? l[0] : l)}</option>`).join("");

  // annullate, modificate, richiamate: restano in cima finché l'Aiutante non conferma
  const AVV = { ann: ["x", "Annullata", "va tolta"], mod: ["note-pencil", "Modificata", "va corretta"], ric: ["arrows-clockwise", "Richiamata", "tienila in sospeso"], no: ["x", "Rifiutata", "va tolta"] };
  function avvisiView() {
    const l = avvisi();
    return l.length ? `<h2 class="sec rise">Avvisi<b>${l.length}</b></h2><div class="list avvisi">${l.map((a) => {
      const [ic, t, fare] = AVV[a.avv.t], by = byId(a.avv.by), pend = a.avv.t === "mod" && !a.cmd ? "In attesa di nuova approvazione" : "";
      return `<div class="row rise" style="--c:#fbbf24"><span class="tag">${icon(ic)}</span>
        <span class="row-t"><b>${esc(nome(a))} · ${tl(a)} · ${range(a)}</b><small>${t}${by ? " da " + esc(fullName(by)) : ""} · ${dt(a.avv.at)}</small>${a.avv.t === "mod" ? `<em>${esc(primaTxt(a))}</em>` : ""}${a.avv.fatta || pend ? `<em>${[a.avv.fatta && "L'avevi già registrata: " + fare, pend].filter(Boolean).join(" · ")}</em>` : ""}</span>
        <button class="ghost sm" data-act="visto" data-id="${a.id}" data-at="${a.avv.at}">${icon("check")}<span>Ho visto</span></button></div>`;
    }).join("")}</div>` : "";
  }

  function licenzeView() {
    const { all, l, sel } = licList(), todo = all.filter(daFare).length, fatte = all.filter((a) => a.fatta).length, f = S.lic;
    const row = (a, i) => {
      const p = byId(a.personId), by = a.by !== a.personId && byId(a.by);
      const iter = [by && `Inserita da ${fullName(by)} ${dt(a.at)}`, a.cmdAt && `Comandante ${dt(a.cmdAt)}`, a.cteAt && `Cte di Gruppo ${dt(a.cteAt)}`, a.mod && `Modificata ${dt(a.mod.at)}. ${primaTxt(a)}`, a.fatta && `Registrata ${dt(a.fattaAt)}`];
      // ponytail: celle vuote senza "—": su mobile spariscono (:empty), su desktop il trattino lo mette il CSS
      return `<div class="lic-r rise" style="--d:${Math.min(i, 8) + 2}">
        <input type="checkbox" class="sel" data-change="sel" value="${a.id}" ${S.sel.has(a.id) ? "checked" : ""} aria-label="Stampa nullaosta">
        <button class="chk" data-act="fatta" data-id="${a.id}" title="${a.fatta ? "Rimetti da fare" : "Segna come fatta"}" aria-pressed="${!!a.fatta}">${a.fatta ? "Fatta" : "Da fare"}</button>
        <span data-l="Nominativo"><b>${esc(fullName(p))}</b><small>${esc(ruolo(p))}${modTag(a)}</small></span>
        <span data-l="Tipo">${esc(LIC[a.sub] || "") || `<select data-change="sub" data-id="${a.id}" aria-label="Tipo di licenza"><option value="">Scegli</option>${opts(LIC)}</select>`}</span>
        <span data-l="Luogo">${esc(a.luogo || "")}</span>
        <span data-l="Dal">${dn(a.dal)}${daFare(a) && a.dal <= addDays(today(), 1) ? `<small class="urg">${a.dal < today() ? "già iniziata" : a.dal === today() ? "oggi" : "domani"}</small>` : ""}</span>
        <span data-l="Al">${dn(a.al)}</span>
        <span data-l="Giorni">${giorni(a)}<small>${computabili(a)} comp.</small></span>
        <span data-l="Cte di Gruppo">${a.cte ? stTag(a.cte, CTE[a.cte]) : ""}</span>
        <span data-l="Note">${esc(a.note || "")}</span>
        <span data-l="Iter">${iter.filter(Boolean).map((x) => `<small>${esc(x)}</small>`).join("")}</span>
      </div>`;
    };
    return avvisiView() + `<h2 class="sec rise">Licenze<b>${todo}</b></h2>
      <div class="seg grp lic-f rise">${[["todo", `Da fare ${todo}`], ["done", `Fatte ${fatte}`], ["all", `Tutte ${all.length}`]].map(([k, t]) =>
        `<button data-act="lic" data-f="${k}" class="${f === k ? "on" : ""}">${t}</button>`).join("")}</div>
      <div class="lic-tools rise">
        <div class="search">${icon("magnifying-glass")}<input type="search" placeholder="Cerca" data-input="lq" value="${esc(S.lq)}" autocomplete="off"></div>
        <select data-change="lg" aria-label="Gruppo"><option value="">Tutti i gruppi</option>${opts(GRUPPI, S.lg)}</select>
        <select data-change="lt" aria-label="Tipo di licenza"><option value="">Tutti i tipi</option>${opts(LIC, S.lt)}</select>
        <select data-change="ls" aria-label="Ordina">${opts(SORT, S.ls)}</select>
      </div>
      ${l.length ? `<div class="lic-sel rise">
        <label><input type="checkbox" data-change="selAll" ${sel.length === l.length ? "checked" : ""}><span>Seleziona tutte (${l.length})</span></label>
        <button class="ghost" data-act="stampa" ${sel.length ? "" : "disabled"}>${icon("printer")}<span>Stampa nullaosta (${sel.length})</span></button>
        <button class="ghost" data-act="fatteSel" ${sel.some(daFare) ? "" : "disabled"}>${icon("check")}<span>Segna fatte (${sel.filter(daFare).length})</span></button></div>
        <div class="lic-h"><span></span><span>Stato</span><span>Nominativo</span><span>Tipo</span><span>Luogo</span><span>Dal</span><span>Al</span><span>Giorni</span><span>Cte di Gruppo</span><span>Note</span><span>Iter</span></div>
        <div class="list">${l.map(row).join("")}</div>` : `<p class="empty rise" style="--d:1">${S.lq || S.lg || S.lt ? "Nessun risultato" : f === "done" ? "Nessuna licenza registrata" : "Nessuna licenza da registrare"}</p>`}`;
  }

  // nullaosta cartaceo (4 per A4, si taglia in quarti, copia unica): campi .f precompilati e modificabili sul singolo foglietto;
  // i testi fissi (data-k) sono il modello in db/modello.json: modificarne uno cambia tutti i nullaosta, anche i futuri
  const ED = 'contenteditable spellcheck="false"';
  const ENTE = "CENTRO ADDESTRATIVO AVIAZIONE dell'ESERCITO\n1° GRUPPO SQUADRONI ADDESTRATIVO “AURIGA”\n";
  const DEF = {
    "visto.officina": "Visto, si autorizza\nIL CAPO OFFICINA", "visto.tecnica": "Visto, si autorizza\nIL CAPO SEZIONE TECNICA",
    "ente.officina": ENTE + "Squadrone Mantenimento Velivoli", "ente.tecnica": ENTE + "Sezione Mantenimento Velivoli",
    ogg: "OGGETTO:", ogg2: "nullaosta licenza.", t0: "Il sottoscritto", t1: "chiede che gli venga concessa una licenza di tipo", t2: "con decorrenza dal",
    t3: "al", t4: "(giorni totali", t5: ", computabili", t6: "). Destinazione", t7: "Prov.", t8: "dichiara che nel periodo richiesto non è inserito in nessun servizio.",
    cte: "IL COMANDANTE SQD MANTENIMENTO VELIVOLI\nCap ing. (AVES) RN Gianmarco ARDIA", cdt: "IL COMANDANTE\nTen. Col. c.(AVES) P.O. Andrea SEMINARA"
  };
  const mod = (k) => Store.tables.modello[k] ?? DEF[k];
  const T = (k, tag = "span", c = "") => `<${tag}${c && ` class="${c}"`} data-k="${k}" ${ED}>${esc(mod(k)).replace(/\n/g, "<br>")}</${tag}>`;
  // sigla "a penna" con le iniziali: grafia e inclinazione fisse per persona (dal suo id), fuori dai data-k così non finisce nel modello
  const PENNE = ["Herr Von Muellerhoff", "Mrs Saint Delafield", "La Belle Aurore"];
  const sigla = (p) => {
    if (!p) return "";
    const h = [...p.id].reduce((s, c) => (Math.imul(s, 31) + c.charCodeAt(0)) >>> 0, 7);
    return `<span class="sig" aria-hidden="true" style="font-family:'${PENNE[h % 3]}',cursive;--r:${-3 - (h % 9)}deg">${esc(initials(p))}<svg viewBox="0 0 100 20" preserveAspectRatio="none"><path d="M2 ${12 + (h % 6)} C 30 ${20 - (h % 5)}, 62 2, 98 ${5 + (h % 7)}"/></svg></span>`;
  };
  function nullaosta(a) {
    const p = byId(a.personId) || {}, g = p.gruppo === "tecnica" ? "tecnica" : "officina";
    const capo = Store.tables.personnel.find((x) => capoDi(x) === g);
    const tipo = (LIC[a.sub] || "").replace(/^Licenza (di )?/, "").replace(/^./, (c) => c.toLowerCase());
    const f = (v, mm) => `<span class="f" ${ED} style="min-width:${mm}mm">${esc(v ?? "")}</span>`;
    return `<div class="na">
      <div class="na-head"><div class="na-visto">${T("visto." + g, "div")}${sigla(capo)}</div>${T("ente." + g, "div")}</div>
      <p>${T("ogg")} ${T("ogg2", "b")}</p>
      <p class="na-txt">${T("t0")} ${f(p.nome && `${p.nome} ${p.cognome.toUpperCase()}`, 45)} ${T("t1")} ${f(tipo, 28)}
        ${T("t2")} ${f(dn(a.dal), 22)} ${T("t3")} ${f(dn(a.al), 22)} ${T("t4")} ${f(giorni(a), 8)}${T("t5")} ${f(computabili(a), 8)}${T("t6")}
        ${f(a.luogo, 35)} ${T("t7")} ${f(a.prov, 9)} ${T("t8")}</p>
      <div class="na-firme"><div class="na-cte">${T("cte", "div")}${sigla(byId(Store.cfg.cmd))}</div>${T("cdt", "div", "na-cdt")}</div>
    </div>`;
  }

  // fuori da #app: refresh/render non lo toccano
  function naOpen() {
    const { sel } = licList();
    document.body.insertAdjacentHTML("beforeend", `<div id="na">
      <div class="na-bar"><button class="cta" data-act="naPrint"><span>Stampa ${sel.length} nullaosta</span><b>${icon("printer")}</b></button>
        <span>Tocca un campo per modificarlo · 4 per foglio</span>
        <button class="ghost" data-act="naClose">${icon("x")}<span>Chiudi</span></button></div>
      ${sel.map(nullaosta).join("")}</div>`);
  }

  const TITOLO = document.title;
  function render(anim) {
    S.me = S.me && byId(S.me.id);
    app.classList.toggle("anim", !!anim);
    document.title = TITOLO;
    if (!S.me) {
      nav.hidden = true;
      app.innerHTML = authView();
      return;
    }
    // Aiutante: solo Licenze · Cte: niente "Io" (figure di controllo, non effettivi)
    const staff = isStaff(S.me) && !isAiut(S.me), views = isAiut(S.me) ? { licenze: licenzeView }
      : { ...(staff && { oggi: oggiView, cfi: cfiView, personale: personaleView, richieste: richiesteView }), ...(!isCte(S.me) && { me: meView, miei: mieiView }) };
    const v = views[S.view] ? S.view : home(S.me);
    app.classList.toggle("wide", v === "licenze");
    app.innerHTML = header() + (v === "miei" ? "" : instBar() + pushBar()) + views[v]();
    nav.hidden = !staff;
    if (staff) nav.innerHTML = navView(v, views);
    // badge sull'icona dell'app installata (dove supportato): richieste da approvare
    navigator.setAppBadge?.(canApprove(S.me) ? daApprovare().length : 0)?.catch(() => {});
    // l'Aiutante lavora da PC: il numero si vede anche sulla scheda del browser
    if (isAiut(S.me)) { const n = Store.tables.absences.filter((a) => licOk(a) && daFare(a)).length + avvisi().length; document.title = (n ? `(${n}) ` : "") + TITOLO; }
    S.oraSig = oraSig();
  }

  // ad app aperta: ridisegna quando una fascia oraria di oggi inizia o finisce
  const oraSig = () => Store.tables.absences.filter((a) => a.tipo === "orario" && a.cmd !== "no" && a.dal === today() && assente(a, today())).map((a) => a.id).join();
  setInterval(() => { if (S.me && !dlg.open && oraSig() !== S.oraSig) render(); }, 60000);

  /* ---------- sheets ---------- */

  function profileSheet() {
    S.reopen = null;
    const me = S.me;
    sheet(`
      <div class="sh-head"><span class="av lg" style="--c:${statusOf(me.id, today()).c}">${initials(me)}</span>
        <div><b>${esc(me.nome)} ${esc(me.cognome)}</b><small>${esc(ruolo(me) || "Sq. Mantenimento · H7")}</small></div></div>
      ${isStaff(me) ? "" : `<div class="eyebrow grp-l">Gruppo</div>${gruppoSeg(me.gruppo, 'data-change="gruppo"')}`}
      ${pushHint() ? `<p class="push-hint">${icon("bell-slash")}<span>${pushHint()}</span></p>` : ""}
      <form class="form pw-f" id="pwForm" novalidate>
        <div class="eyebrow grp-l">Cambia password</div>
        ${me.hash ? pwField("old", "Password attuale", "current-password") : ""}
        ${pwField("pw", "Nuova password", "new-password")}
        <button class="ghost wide" type="submit">${icon("key")}<span>Cambia password</span></button>
      </form>
      <button class="ghost wide" data-act="logout">${icon("sign-out")}<span>Esci</span></button>`);
  }

  const pwField = (n, ph, ac) => `<div class="pw"><input name="${n}" type="password" placeholder="${ph}" autocomplete="${ac}">
    <button type="button" data-act="eye" aria-label="Mostra password">${icon("eye")}</button></div>`;

  function personSheet(id) {
    const p = byId(id);
    if (!p) return closeSheet();
    const s = statusOf(id, today()), mine = upcoming(id), self = id === S.me.id, adm = isAdmin(S.me), r = cfiRankMap(false).get(id);
    // admin, capi, funzioni (Cte/Aiutante) ed eliminazione: solo il comandante
    const cmdTools = !isCmd(S.me) ? "" : `
        <button data-act="admin" data-id="${id}" class="${p.admin ? "on" : ""}" ${self ? "disabled" : ""}>${icon("crown")}<span>Admin</span></button>
        ${p.admin && !self ? Object.entries(GRUPPI).map(([k, l]) =>
          `<button data-act="capo" data-id="${id}" data-g="${k}" class="${p.capo === k ? "on" : ""}">${icon("star")}<span>Capo ${l}</span></button>`).join("") : ""}
        ${self ? "" : Object.entries(FN).map(([k, l]) =>
          `<button data-act="fn" data-id="${id}" data-f="${k}" class="${p.fn === k ? "on" : ""}">${icon(k === "cte" ? "seal-check" : "clipboard-text")}<span>${l}</span></button>`).join("")}
        <button class="danger" data-act="remove" data-id="${id}" ${self ? "disabled" : ""}>${icon("trash")}<span>Elimina</span></button>`;
    sheet(`
      <div class="sh-head"><span class="av lg" style="--c:${s.c}">${initials(p)}</span>
        <div><b>${esc(fullName(p))}</b><small>${[s.l, ruolo(p)].filter(Boolean).join(" · ")}</small></div></div>
      ${r ? `<div class="row tap" style="--c:#38bdf8;margin-bottom:12px" data-act="cfiPerson" data-id="${id}">
        <span class="tag">${icon("calendar-check")}</span>
        <span class="row-t"><b>CFI · ${r.tot} gg (${r.we} sab/dom)</b><small>Rank #${r.rank} · ${r.fer} feriali · ${r.pts} pt (2× WE)</small></span>
        ${icon("caret-right")}</div>` : ""}
      ${adm || self ? `<button class="cta wide" data-act="add" data-who="${id}"><span>Nuovo impegno</span><b>${icon("plus")}</b></button>` : ""}
      ${mine.length ? `<div class="list mt">${mine.map(actRow).join("")}</div>` : ""}
      ${adm ? `<div class="tools">
        <button data-act="reset" data-id="${id}">${icon("key")}<span>Reset password</span></button>${cmdTools}
      </div>` : ""}`);
    S.reopen = () => personSheet(id);
  }

  // ed = impegno da modificare: stesso modulo, già compilato
  function addSheet(who, ed) {
    S.back = S.reopen;
    S.reopen = null;
    const p = who && byId(who), multi = !p;
    const d = multi && S.view === "oggi" ? S.day : today();
    sheet(`
      <form id="addForm" class="add" novalidate ${ed ? `data-edit="${ed.id}"` : ""}>
        <h3>${ed ? "Modifica impegno" : multi ? "Assegna" : p.id === S.me.id ? "Nuovo impegno" : esc(fullName(p))}</h3>
        ${multi ? `<div class="chi">
          <button type="button" class="chi-btn" data-act="chi">${icon("users-three")}<span class="chi-l">Chi</span><b class="chi-n"></b>${icon("caret-down")}</button>
          <div class="chi-pane">
            <div class="search">${icon("magnifying-glass")}<input type="search" placeholder="Cerca" data-input="q" autocomplete="off"></div>
            <label class="chi-r all" data-name=""><input type="checkbox" data-change="all"><span class="av">${icon("users-three")}</span><span>Tutti</span>${icon("check")}</label>
            <div class="chi-list">${people().map((x) => `<label class="chi-r" data-name="${esc(norm(fullName(x) + " " + x.nome + " " + x.cognome))}">
              <input type="checkbox" name="p" value="${x.id}"><span class="av">${initials(x)}</span><span>${esc(fullName(x))}</span>${icon("check")}</label>`).join("")}</div>
          </div>
        </div>` : `<input type="hidden" name="p" value="${p.id}">`}
        <div class="tipi">${Object.entries(TIPI).filter(([k]) => k !== "rco").map(([k, t]) =>
          `<label class="tipo" style="--c:${t.c}"><input type="radio" name="tipo" value="${k}">${icon(t.i)}<span>${t.l}</span></label>`).join("")}</div>
        <div class="lic">
          <select name="sub" aria-label="Tipo di licenza" required><option value="">${isCmd(S.me) ? "Tipo: sceglie l'Aiutante" : "Tipo di licenza"}</option>${Object.entries(LIC).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select>
          <div class="loc"><input name="luogo" placeholder="Destinazione" autocapitalize="words" enterkeyhint="next">
            <input name="prov" placeholder="Prov." aria-label="Provincia" maxlength="2" autocapitalize="characters" enterkeyhint="next"></div>
        </div>
        <div class="dates">
          <label><small>Dal</small><input type="date" name="dal" value="${d}"></label>
          <label class="d-al"><small>Al</small><input type="date" name="al" value="${d}" min="${d}"></label>
        </div>
        <div class="dates ore">
          <label><small>Dalle</small><input type="time" name="dalle" step="900"></label>
          <label><small>Alle</small><input type="time" name="alle" step="900"></label>
        </div>
        <p class="avviso" role="status" hidden></p>
        <textarea name="note" rows="2" placeholder="Note"></textarea>
        ${ed && !isCmd(S.me) ? `<p class="cfi-sub">La modifica va approvata di nuovo da tutti.</p>` : ""}
        <button class="cta wide" type="submit"><span>${ed ? "Salva modifica" : "Salva"}</span><b>${icon("check")}</b></button>
      </form>`);
    const f = $("#addForm");
    if (!ed) return avvisa(f);
    ["tipo", "sub", "luogo", "prov", "dal", "al", "dalle", "alle", "note"].forEach((k) => { if (ed[k]) f.elements[k].value = ed[k]; });
    f.elements.al.min = ed.dal;
    avvisa(f);
  }

  // chi è già impegnato nelle date scelte: avvisa, non blocca
  function avvisa(f) {
    const ids = new Set([...f.querySelectorAll("[name=p]")].filter((c) => c.type === "hidden" || c.checked).map((c) => c.value)), box = f.querySelector(".avviso");
    const { dal, al, tipo: t } = f.elements, fine = t.value === "orario" || al.value < dal.value ? dal.value : al.value;
    const l = dal.value ? inPeriodo(dal.value, fine, f.dataset.edit).filter((a) => ids.has(a.personId) && byId(a.personId)) : [];
    box.hidden = !l.length;
    box.textContent = "Già in quei giorni: " + l.slice(0, 4).map((a) => `${ids.size > 1 ? byId(a.personId).cognome + " " : ""}${tl(a)} ${range(a)}`).join(", ") + (l.length > 4 ? ` e altri ${l.length - 4}` : "");
  }

  // Etichetta del campo "Chi": primi 2 cognomi + contatore, "Tutti" se tutti
  function chiSync(w) {
    const c = [...w.querySelectorAll("[name=p]")], on = c.filter((x) => x.checked);
    w.querySelector("[data-change=all]").checked = on.length === c.length;
    w.querySelector(".chi-l").textContent = !on.length ? "Chi" : on.length === c.length ? "Tutti"
      : on.slice(0, 2).map((x) => { const p = byId(x.value); return `${p.cognome} ${p.nome[0] || ""}.`; }).join(", ");
    w.querySelector(".chi-n").textContent = on.length || "";
    w.classList.toggle("set", on.length > 0);
  }

  /* ---------- CFI (Compenso Forfettario di Impiego): contatore, classifica e pianificazione equa ---------- */

  function nextMonday(s) {
    const w = parse(s).getDay();
    return addDays(s, w === 1 ? 0 : w === 0 ? 1 : 8 - w);
  }

  function ensurePlan(c) {
    c.days = c.days || {};
    c.adj = c.adj || {};
    c.rankMode = c.rankMode || "days";
    if (!c.plan || !c.plan.dal) {
      const dal = nextMonday(today()), al = addDays(dal, 27);
      c.plan = {
        dal, al, posti: 8, we: false, noFest: true, minConsec: 3,
        pool: people().map((p) => p.id),
        periods: CFI.creaSottoperiodi(dal, al, 8, false, true),
        locks: {}, rules: [], assign: {}
      };
    }
    c.plan.periods = c.plan.periods || [];
    c.plan.locks = c.plan.locks || {};
    c.plan.rules = c.plan.rules || [];
    c.plan.assign = c.plan.assign || {};
    if (!c.plan.pool || !c.plan.pool.length) c.plan.pool = people().map((p) => p.id);
    return c;
  }

  const cfiObj = () => ensurePlan(Store.tables.cfi = Store.tables.cfi || {});
  const mutCfi = (fn, msg) => Store.mutate("cfi", (c) => { ensurePlan(c); return fn(c); }, msg);
  const cfiRankMap = (incPlan = false) => {
    const c = cfiObj(), l = CFI.classificaCfi(people(), c, c.rankMode, incPlan);
    return new Map(l.map((r) => [r.id, r]));
  };

  function groupRanges(days) {
    const s = [...new Set(days || [])].sort(), out = [];
    for (const d of s) {
      const last = out[out.length - 1];
      if (last && addDays(last.al, 1) === d) { last.al = d; last.n++; if (CFI.isWe(d)) last.we++; }
      else out.push({ dal: d, al: d, n: 1, we: CFI.isWe(d) ? 1 : 0 });
    }
    return out.reverse();
  }

  function cfiRankRow(r, i, showPlan) {
    const p = r.p, s = statusOf(p.id, today());
    const pBadge = showPlan && r.planTot ? ` <span class="st si">+${r.planTot} bozza</span>` : "";
    return `<div class="row tap rise" style="--d:${Math.min(i, 8) + 2};--c:${s.c}" data-act="cfiPerson" data-id="${p.id}" data-name="${esc(norm(fullName(p) + " " + p.nome + " " + p.cognome))}">
      <span class="cfi-rk rk-${Math.min(r.rank, 4)}">#${r.rank}</span>
      <span class="row-t"><b>${esc(fullName(p))}</b><small>${[ruolo(p), `${r.fer} fer · ${r.we} we · ${r.pts} pt`].filter(Boolean).join(" · ")}${pBadge}</small></span>
      <span class="cfi-num"><b>${r.tot}</b><small>gg</small></span>
    </div>`;
  }

  function cfiView() {
    const c = cfiObj(), all = people(), adm = isAdmin(S.me), tab = S.cfiTab === "plan" ? "plan" : "rank";
    const topSeg = `<div class="seg rise"><button data-act="cfiTab" data-t="rank" class="${tab === "rank" ? "on" : ""}">Classifica & Contatore</button>
      <button data-act="cfiTab" data-t="plan" class="${tab === "plan" ? "on" : ""}">Pianifica & Turni</button></div>`;

    if (tab === "rank") {
      const hasPlan = Object.values(c.plan.assign || {}).some((m) => Object.keys(m || {}).length > 0);
      const list = CFI.classificaCfi(all, c, c.rankMode, false).filter((r) => !S.grp || grp(r.p) === S.grp);
      const totG = list.reduce((s, r) => s + r.tot, 0), totWe = list.reduce((s, r) => s + r.we, 0);
      const avg = list.length ? (totG / list.length).toFixed(1) : "0";
      const isPts = c.rankMode === "pts";
      return `${topSeg}
        <div class="bento">
          <div class="shell rise" style="--d:1"><div class="core kpi">
            <div class="eyebrow"><i class="dot" style="--c:#38bdf8"></i>Totale CFI</div>
            <div class="num" style="color:#38bdf8">${totG}<small>gg</small></div>
            <div class="cfi-sub">${totWe} weekend · media ${avg} gg/pers.</div>
          </div></div>
          <div class="shell rise" style="--d:2"><div class="core kpi tap" data-act="cfiMode">
            <div class="eyebrow"><i class="dot" style="--c:#fbbf24"></i>Ordine ranking</div>
            <div class="cfi-mode-t">${isPts ? "Peso 2× WE" : "Giorni + WE"}</div>
            <div class="cfi-sub">${isPts ? "D.P.R. 56/2022: sab/dom = 2× fer." : "Giorni assoluti (spareggio più WE)"} · tocca per cambiare</div>
          </div></div>
        </div>
        <div class="seg grp rise" style="margin-top:14px">${[["", "Tutti"], ["officina", "Officina"], ["tecnica", "Sez. Tecnica"]].map(([k, l]) =>
          `<button data-act="filtro" data-g="${k}" class="${S.grp === k ? "on" : ""}">${l}</button>`).join("")}</div>
        ${adm ? `<button class="cta wide rise" style="--d:3" data-act="cfiAdd"><span>Segna giornate CFI</span><b>${icon("plus")}</b></button>` : ""}
        <div class="search rise" style="--d:3;margin-bottom:12px">${icon("magnifying-glass")}<input type="search" placeholder="Cerca persona" data-input="q" autocomplete="off"></div>
        <h2 class="sec rise" style="--d:4">Classifica CFI<b>${list.length}</b>${hasPlan ? `<small style="margin-left:auto;text-transform:none;letter-spacing:0">Contatori confermati</small>` : ""}</h2>
        <div class="list">${list.map((r, i) => cfiRankRow(r, i, false)).join("")}</div>`;
    }

    // Tab "plan": strumento di distribuzione equa, sottoperiodi con posti dedicati, vincoli, cambi e sostituzioni
    const pl = c.plan, periods = pl.periods || [], poolIds = new Set(pl.pool || []);
    const poolPeople = all.filter((p) => poolIds.has(p.id));
    const nLocks = Object.values(pl.locks || {}).filter((l) => (l.minW || l.maxW || (l.noDates && l.noDates.length) || Object.keys(l.p || {}).length)).length;
    const simRank = CFI.classificaCfi(poolPeople.length ? poolPeople : all, c, c.rankMode, true);
    const rMap = new Map(simRank.map((r) => [r.id, r]));
    const hasAssign = periods.some((per) => Object.keys((pl.assign && pl.assign[per.id]) || {}).length > 0);

    const perCfgRows = periods.map((per) => {
      const act = CFI.giorniAttivi(per, pl.noFest !== false);
      return `<div class="cfi-per-r">
        <div class="cfi-per-h">
          <b>${esc(per.label)}</b>
          <span>${fmt(per.dal)} – ${fmt(per.al)} <small>(${act.length} gg)</small></span>
          ${adm ? `<button class="icon-btn sm" data-act="cfiDelPer" data-p="${per.id}" title="Rimuovi sottoperiodo">${icon("trash")}</button>` : ""}
        </div>
        <div class="cfi-per-ctl">
          <span class="cfi-step">
            <small>Posti</small>
            <button type="button" data-act="cfiPerPosti" data-p="${per.id}" data-d="-1" ${adm ? "" : "disabled"}>−</button>
            <b>${per.posti}</b>
            <button type="button" data-act="cfiPerPosti" data-p="${per.id}" data-d="1" ${adm ? "" : "disabled"}>+</button>
          </span>
          <button type="button" class="chip ${per.we ? "on" : ""}" style="--c:#fbbf24" data-act="cfiPerWe" data-p="${per.id}" ${adm ? "" : "disabled"}>
            ${icon("sun-horizon")}${per.we ? "Lun–Dom" : "Lun–Ven"}
          </button>
          <button type="button" class="chip" data-act="cfiPerDays" data-p="${per.id}">
            ${icon("calendar-blank")}Giorni (${act.length})
          </button>
        </div>
      </div>`;
    }).join("");

    const turniBlocks = periods.map((per) => {
      const act = CFI.giorniAttivi(per, pl.noFest !== false), m = (pl.assign && pl.assign[per.id]) || {};
      const pids = Object.keys(m).filter((id) => byId(id) && m[id] && m[id].length).sort((a, b) => fullName(byId(a)).localeCompare(fullName(byId(b)), "it"));
      const occs = act.map((d) => pids.filter((id) => m[id].includes(d)).length);
      const minO = occs.length ? Math.min(...occs) : 0, maxO = occs.length ? Math.max(...occs) : 0;
      const occTxt = minO === maxO ? `${maxO}/${per.posti} posti` : `${minO}–${maxO}/${per.posti} posti`;
      const occCls = maxO > per.posti ? "no" : minO === per.posti ? "si" : "attesa";
      const rows = pids.map((pid) => {
        const p = byId(pid), ds = m[pid].slice().sort(), r = rMap.get(pid);
        const full = ds.length === act.length && ds.every((d, i) => d === act[i]);
        const dTxt = full ? `${ds.length} gg (${per.we ? "lun–dom" : "lun–ven"})` : `${ds.length} gg (${fmt(ds[0])}–${fmt(ds[ds.length - 1])})`;
        const shortWarn = ds.length < (pl.minConsec || 3) ? ` <span class="st no">&lt;${pl.minConsec || 3}gg</span>` : "";
        return `<div class="cfi-ass-r">
          <div class="row-t" data-act="cfiPerson" data-id="${pid}" style="cursor:pointer">
            <b>${esc(fullName(p))}</b>
            <small>${dTxt}${shortWarn}${r ? ` · Tot ${r.tot}g (${r.we} we) · #${r.rank}` : ""}</small>
          </div>
          ${adm ? `<div class="cfi-ass-act">
            <button class="chip" style="--c:#38bdf8" data-act="cfiSub" data-p="${per.id}" data-id="${pid}" title="Sostituisci o scambia turno">${icon("arrows-left-right")}Cambia</button>
            <button class="icon-btn sm" data-act="cfiRemAss" data-p="${per.id}" data-id="${pid}" aria-label="Rimuovi">${icon("x")}</button>
          </div>` : ""}
        </div>`;
      }).join("");
      return `<div class="shell rise"><div class="core cfi-turn-box">
        <div class="cfi-turn-h">
          <div><b>${esc(per.label)} · ${fmt(per.dal)} – ${fmt(per.al)}</b><span class="st ${occCls}">${occTxt}</span></div>
          ${adm ? `<button class="chip" style="--c:#34d399" data-act="cfiPerAddP" data-p="${per.id}">${icon("user-plus")}Aggiungi</button>` : ""}
        </div>
        ${rows ? `<div class="cfi-ass-list">${rows}</div>` : `<p class="cfi-sub" style="margin:8px 0 0">Nessun assegnato in ${esc(per.label)}</p>`}
      </div></div>`;
    }).join("");

    return `${topSeg}
      <div class="shell rise" style="--d:1"><div class="core">
        <div class="eyebrow" style="margin-bottom:10px">${icon("sliders")}1. Periodo e parametri base</div>
        <form id="cfiPlanForm" class="add">
          <div class="dates">
            <label><small>Dal</small><input type="date" name="dal" value="${pl.dal}" ${adm ? "" : "disabled"}></label>
            <label><small>Al</small><input type="date" name="al" value="${pl.al}" min="${pl.dal}" ${adm ? "" : "disabled"}></label>
          </div>
          <div class="dates">
            <label><small>Posti default</small><input type="number" name="posti" min="1" max="50" value="${pl.posti || 8}" ${adm ? "" : "disabled"}></label>
            <label><small>Min. gg di fila</small><input type="number" name="minConsec" min="1" max="14" value="${pl.minConsec || 3}" ${adm ? "" : "disabled"}></label>
          </div>
          <div class="cfi-checks">
            <label class="cfi-chk"><input type="checkbox" name="we" ${pl.we ? "checked" : ""} ${adm ? "" : "disabled"}><span>Includi weekend (sab/dom) di default</span></label>
            <label class="cfi-chk"><input type="checkbox" name="noFest" ${pl.noFest !== false ? "checked" : ""} ${adm ? "" : "disabled"}><span>Escludi festivi infrasettimanali</span></label>
          </div>
          ${adm ? `<div class="req-act" style="padding:0">
            <button class="ghost" type="submit">${icon("arrows-clockwise")}<span>Imposta settimane</span></button>
            <button class="ghost" type="button" data-act="cfiAddPer">${icon("plus")}<span>Sottoperiodo</span></button>
          </div>` : ""}
        </form>
      </div></div>

      <h2 class="sec rise" style="--d:2">2. Sottoperiodi e posizioni<b>${periods.length}</b></h2>
      <div class="list rise" style="--d:2">${perCfgRows || `<p class="empty">Imposta le date sopra</p>`}</div>

      <h2 class="sec rise" style="--d:3">3. Persone e vincoli</h2>
      <div class="cfi-vinc-bar rise" style="--d:3">
        <button class="ghost" data-act="cfiPool">${icon("users-three")}<span>Persone (${poolPeople.length}/${all.length})</span></button>
        <button class="ghost" data-act="cfiLocks">${icon("lock-key")}<span>Vincoli (${nLocks})</span></button>
        <button class="ghost" data-act="cfiRules">${icon("scales")}<span>Regole (${(pl.rules || []).length})</span></button>
      </div>

      ${adm ? `<button class="cta wide rise" style="--d:4;margin-top:14px" data-act="cfiGen">
        <span>Genera bozza distribuzione equa</span><b>${icon("sparkle")}</b>
      </button>` : ""}

      ${S.cfiWarn && S.cfiWarn.length ? `<div class="cfi-warn rise">${S.cfiWarn.map((w) => `<div>${icon("warning")} ${esc(w)}</div>`).join("")}</div>` : ""}

      <h2 class="sec rise" style="--d:5">4. Bozza turni & sostituzioni</h2>
      <div class="list rise" style="--d:5">${turniBlocks}</div>

      ${adm && hasAssign ? `<div class="req-act rise" style="margin-top:14px;padding:0">
        <button class="ghost" data-act="cfiClearPlan">${icon("trash")}<span>Svuota bozza</span></button>
        <button class="ghost yes" data-act="cfiApply">${icon("check-circle")}<span>Conferma nei contatori</span></button>
      </div>` : ""}

      <h2 class="sec rise" style="--d:6">5. Classifica con bozza (${c.rankMode === "pts" ? "Peso 2× WE" : "Giorni + WE"})<b>${simRank.length}</b></h2>
      <div class="list rise" style="--d:6">${simRank.map((r, i) => cfiRankRow(r, i, true)).join("")}</div>`;
  }

  const cfiPregresso = (id) => {
    const adj = cfiObj().adj[id] || {};
    return `<div class="shell" style="margin-bottom:12px"><div class="core">
        <div class="eyebrow" style="margin-bottom:10px">Giornate precedenti all'app</div>
        <div class="cfi-per-ctl" style="justify-content:space-between">${[["fer", "Feriali"], ["we", "Weekend"]].map(([k, l]) => `
          <span class="cfi-step"><small>${l}</small>
            <button type="button" data-act="cfiAdj" data-id="${id}" data-k="${k}" data-d="-1" aria-label="${l}: una in meno">−</button>
            <b>${adj[k] || 0}</b>
            <button type="button" data-act="cfiAdj" data-id="${id}" data-k="${k}" data-d="1" aria-label="${l}: una in più">+</button>
          </span>`).join("")}
        </div>
      </div></div>`;
  };
  const cfiGiornate = (id) => {
    const days = cfiObj().days[id] || [], ranges = groupRanges(days);
    return `<div class="eyebrow" style="margin:20px 4px 10px">Periodi e giornate registrate (${days.length} gg)</div>
      ${ranges.length ? `<div class="list">${ranges.map((g) => `<div class="row" style="--c:#38bdf8">
        <span class="tag">${icon("calendar-check")}</span>
        <span class="row-t"><b>${g.dal === g.al ? fmt(g.dal, { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : `${fmt(g.dal)} – ${fmt(g.al)}`}</b>
          <small>${g.n} ${g.n === 1 ? "giorno" : "giorni"}${g.we ? ` (${g.we} sab/dom)` : ""}</small></span>
        ${canCfi(id) ? `<button class="icon-btn sm" data-act="cfiDelRange" data-id="${id}" data-dal="${g.dal}" data-al="${g.al}" aria-label="Rimuovi">${icon("x")}</button>` : ""}
      </div>`).join("")}</div>` : `<p class="empty" style="padding:18px 0">Nessuna giornata registrata</p>`}`;
  };

  function cfiPersonSheet(id) {
    const p = byId(id);
    if (!p) return closeSheet();
    const adm = isAdmin(S.me), r = cfiRankMap(false).get(id) || { tot: 0, fer: 0, we: 0, pts: 0, rank: "-" };
    const d0 = today();
    sheet(`
      <div class="sh-head"><span class="av lg" style="--c:#38bdf8">${initials(p)}</span>
        <div><b>${esc(fullName(p))}</b><small>Rank #${r.rank} · ${r.tot} gg CFI (${r.fer} fer + ${r.we} we) · ${r.pts} pt</small></div></div>
      ${adm ? cfiPregresso(id) + `
      <form id="cfiAddForm" class="add" style="margin-bottom:14px">
        <input type="hidden" name="p" value="${id}">
        <div class="eyebrow">Segna periodo / giornate CFI</div>
        <div class="dates">
          <label><small>Dal</small><input type="date" name="dal" value="${d0}"></label>
          <label><small>Al</small><input type="date" name="al" value="${d0}" min="${d0}"></label>
        </div>
        <div class="cfi-checks">
          <label class="cfi-chk"><input type="checkbox" name="we"><span>Includi sabato e domenica</span></label>
          <label class="cfi-chk"><input type="checkbox" name="noFest" checked><span>Escludi festivi infrasettimanali</span></label>
        </div>
        <button class="cta wide" type="submit"><span>Aggiungi giornate CFI</span><b>${icon("plus")}</b></button>
      </form>` : ""}
      ${cfiGiornate(id)}`);
    S.reopen = () => cfiPersonSheet(id);
  }

  function cfiAddSheet(who) {
    const d0 = today();
    sheet(`
      <form id="cfiAddForm" class="add" novalidate>
        <h3>Segna giornate CFI</h3>
        ${who ? `<input type="hidden" name="p" value="${who}">` : `<div class="chi">
          <button type="button" class="chi-btn" data-act="chi">${icon("users-three")}<span class="chi-l">Chi</span><b class="chi-n"></b>${icon("caret-down")}</button>
          <div class="chi-pane">
            <div class="search">${icon("magnifying-glass")}<input type="search" placeholder="Cerca" data-input="q" autocomplete="off"></div>
            <label class="chi-r all" data-name=""><input type="checkbox" data-change="all"><span class="av">${icon("users-three")}</span><span>Tutti</span>${icon("check")}</label>
            <div class="chi-list">${people().map((x) => `<label class="chi-r" data-name="${esc(norm(fullName(x) + " " + x.nome + " " + x.cognome))}">
              <input type="checkbox" name="p" value="${x.id}"><span class="av">${initials(x)}</span><span>${esc(fullName(x))}</span>${icon("check")}</label>`).join("")}</div>
          </div>
        </div>`}
        <div class="dates">
          <label><small>Dal</small><input type="date" name="dal" value="${d0}"></label>
          <label><small>Al</small><input type="date" name="al" value="${d0}" min="${d0}"></label>
        </div>
        <div class="cfi-checks">
          <label class="cfi-chk"><input type="checkbox" name="we"><span>Includi sabato e domenica</span></label>
          <label class="cfi-chk"><input type="checkbox" name="noFest" checked><span>Escludi festivi infrasettimanali</span></label>
        </div>
        <button class="cta wide" type="submit"><span>Salva giornate CFI</span><b>${icon("check")}</b></button>
      </form>`);
  }

  function cfiPerAddSheet() {
    const pl = cfiObj().plan, d0 = pl.al ? addDays(pl.al, 1) : today(), d1 = addDays(d0, 4);
    sheet(`
      <form id="cfiPerAddForm" class="add">
        <h3>Nuovo sottoperiodo</h3>
        <input name="label" placeholder="Etichetta (es. S5)" value="S${(pl.periods || []).length + 1}">
        <div class="dates">
          <label><small>Dal</small><input type="date" name="dal" value="${d0}"></label>
          <label><small>Al</small><input type="date" name="al" value="${d1}" min="${d0}"></label>
        </div>
        <label><small>Posizioni da occupare</small><input type="number" name="posti" min="1" max="50" value="${pl.posti || 8}"></label>
        <label class="cfi-chk"><input type="checkbox" name="we" ${pl.we ? "checked" : ""}><span>Includi sabato e domenica</span></label>
        <button class="cta wide" type="submit"><span>Aggiungi sottoperiodo</span><b>${icon("plus")}</b></button>
      </form>`);
  }

  function cfiPerDaysSheet(perId) {
    const pl = cfiObj().plan, per = (pl.periods || []).find((x) => x.id === perId);
    if (!per) return closeSheet();
    const ex = new Set(per.exDays || []), days = [];
    for (let s = per.dal; s <= per.al; s = addDays(s, 1)) days.push(s);
    sheet(`
      <h3>${esc(per.label)} · Giorni attivi</h3>
      <p class="cfi-sub" style="margin:0 0 12px">Tocca un giorno per escluderlo o includerlo nel sottoperiodo.</p>
      <div class="list">${days.map((d) => {
        const we = CFI.isWe(d), fest = CFI.isFest(d);
        const autoOff = (!per.we && we) || (pl.noFest !== false && fest);
        const isOff = autoOff || ex.has(d);
        const sub = autoOff ? (we ? "Weekend (attiva Lun–Dom per includerlo)" : "Festivo infrasettimanale") : isOff ? "Escluso manualmente" : "Giorno CFI attivo";
        return `<button class="row tap" style="--c:${isOff ? "var(--warn)" : "var(--ok)"}" data-act="cfiPerDayToggle" data-p="${per.id}" data-d="${d}" ${autoOff || !isAdmin(S.me) ? "disabled" : ""}>
          <span class="tag">${icon(isOff ? "x-circle" : "check-circle")}</span>
          <span class="row-t"><b>${fmt(d, { weekday: "long", day: "numeric", month: "short" })}</b><small>${sub}</small></span>
        </button>`;
      }).join("")}</div>`);
    S.reopen = () => cfiPerDaysSheet(perId);
  }

  function cfiPoolSheet() {
    const pl = cfiObj().plan, pool = new Set(pl.pool || []), all = people(), adm = isAdmin(S.me);
    sheet(`
      <h3>Persone nella distribuzione</h3>
      <div class="chips" style="margin:8px 0 12px">
        <button type="button" class="chip" data-act="cfiPoolQuick" data-m="all">Tutti</button>
        <button type="button" class="chip" data-act="cfiPoolQuick" data-m="officina">Officina</button>
        <button type="button" class="chip" data-act="cfiPoolQuick" data-m="tecnica">Sez. Tecnica</button>
        <button type="button" class="chip" data-act="cfiPoolQuick" data-m="none">Nessuno</button>
      </div>
      <div class="search" style="margin-bottom:10px">${icon("magnifying-glass")}<input type="search" placeholder="Cerca" data-input="q" autocomplete="off"></div>
      <div class="chi-list" id="cfiPoolList" style="max-height:54dvh">${all.map((p) => {
        const absDays = Store.tables.absences.filter((a) => a.personId === p.id && a.cmd !== "no" && a.cte !== "no" && a.tipo !== "orario" && a.al >= pl.dal && a.dal <= pl.al);
        const absTxt = absDays.length ? ` · ${absDays.length} imp. nel periodo` : "";
        return `<label class="chi-r" data-name="${esc(norm(fullName(p) + " " + p.nome + " " + p.cognome))}" data-grp="${grp(p) || ""}">
          <input type="checkbox" name="poolP" value="${p.id}" ${pool.has(p.id) ? "checked" : ""} ${adm ? "" : "disabled"}>
          <span class="av">${initials(p)}</span>
          <span><b>${esc(fullName(p))}</b><br><small style="color:var(--mute)">${esc(ruolo(p))}${absTxt}</small></span>
          ${icon("check")}
        </label>`;
      }).join("")}</div>
      ${adm ? `<button class="cta wide" style="margin-top:14px" data-act="cfiPoolSave"><span>Conferma partecipanti</span><b>${icon("check")}</b></button>` : ""}`);
  }

  function cfiLocksSheet() {
    const pl = cfiObj().plan, periods = pl.periods || [], poolIds = new Set(pl.pool || []), adm = isAdmin(S.me);
    const list = people().filter((p) => poolIds.has(p.id));
    sheet(`
      <h3>Vincoli su persone e date</h3>
      <p class="cfi-sub" style="margin:0 0 10px">Tocca S1..Sn per ciclare: <b>Libero</b> → <b style="color:var(--ok)">Fisso (PIN)</b> → <b style="color:var(--warn)">Escluso (NO)</b>.</p>
      <div class="search" style="margin-bottom:10px">${icon("magnifying-glass")}<input type="search" placeholder="Cerca persona" data-input="q" autocomplete="off"></div>
      <div class="list">${list.map((p) => {
        const lk = (pl.locks && pl.locks[p.id]) || {}, lp = lk.p || {}, noD = lk.noDates || [];
        return `<div class="cfi-lock-card" data-name="${esc(norm(fullName(p) + " " + p.nome + " " + p.cognome))}">
          <div class="cfi-lock-top"><b>${esc(fullName(p))}</b><small>${esc(ruolo(p))}</small></div>
          <div class="chips" style="margin-top:6px">${periods.map((per) => {
            const st = lp[per.id] || "";
            const cls = st === "pin" ? "on-pin" : st === "no" ? "on-no" : "";
            const lbl = st === "pin" ? `${per.label}: Fisso` : st === "no" ? `${per.label}: NO` : per.label;
            return `<button type="button" class="chip cfi-p-btn ${cls}" data-act="cfiLockPer" data-id="${p.id}" data-p="${per.id}" ${adm ? "" : "disabled"}>${esc(lbl)}</button>`;
          }).join("")}</div>
          <div class="cfi-lock-row">
            <label><small>Min turni</small><input type="number" min="0" max="20" value="${lk.minW ?? ""}" placeholder="—" data-change="cfiLockMin" data-id="${p.id}" ${adm ? "" : "disabled"}></label>
            <label><small>Max turni</small><input type="number" min="0" max="20" value="${lk.maxW ?? ""}" placeholder="—" data-change="cfiLockMax" data-id="${p.id}" ${adm ? "" : "disabled"}></label>
            ${adm ? `<label><small>+ Data NO</small><input type="date" min="${pl.dal}" max="${pl.al}" data-change="cfiLockDate" data-id="${p.id}"></label>` : ""}
          </div>
          ${noD.length ? `<div class="chips" style="margin-top:6px">${noD.map((d) =>
            `<button type="button" class="chip" style="--c:var(--warn)" data-act="cfiLockDateDel" data-id="${p.id}" data-d="${d}">NO ${fmt(d)} ×</button>`).join("")}</div>` : ""}
        </div>`;
      }).join("")}</div>`);
    S.reopen = cfiLocksSheet;
  }

  function cfiRulesSheet() {
    const pl = cfiObj().plan, rules = pl.rules || [], adm = isAdmin(S.me);
    sheet(`
      <h3>Regole di presenza per sottoperiodo</h3>
      <p class="cfi-sub" style="margin:0 0 12px">Esempio: "In ogni settimana almeno 1 tra Ardia e Pompei", oppure "almeno 2 tra Arena, Di Noia, Magalotti, Zappalà".</p>
      ${rules.length ? `<div class="list" style="margin-bottom:14px">${rules.map((r) => {
        const names = (r.pids || []).map((id) => byId(id)?.cognome).filter(Boolean).join(", ");
        return `<div class="row" style="--c:#fbbf24">
          <span class="tag">${icon("scales")}</span>
          <span class="row-t"><b>Almeno ${r.min} per sottoperiodo</b><small>${esc(names)}</small></span>
          ${adm ? `<button class="icon-btn sm" data-act="cfiDelRule" data-id="${r.id}">${icon("x")}</button>` : ""}
        </div>`;
      }).join("")}</div>` : `<p class="empty" style="padding:14px 0">Nessuna regola di gruppo impostata</p>`}
      ${adm ? `<form id="cfiRuleForm" class="add">
        <div class="eyebrow">Nuova regola</div>
        <label><small>Minimo presenti insieme in ogni sottoperiodo</small><input type="number" name="min" min="1" max="10" value="1"></label>
        <div class="chi">
          <button type="button" class="chi-btn" data-act="chi">${icon("users-three")}<span class="chi-l">Scegli persone del gruppo</span><b class="chi-n"></b>${icon("caret-down")}</button>
          <div class="chi-pane">
            <div class="search">${icon("magnifying-glass")}<input type="search" placeholder="Cerca" data-input="q" autocomplete="off"></div>
            <label class="chi-r all" data-name=""><input type="checkbox" data-change="all"><span class="av">${icon("users-three")}</span><span>Tutti</span>${icon("check")}</label>
            <div class="chi-list">${people().map((x) => `<label class="chi-r" data-name="${esc(norm(fullName(x) + " " + x.nome + " " + x.cognome))}">
              <input type="checkbox" name="p" value="${x.id}"><span class="av">${initials(x)}</span><span>${esc(fullName(x))}</span>${icon("check")}</label>`).join("")}</div>
          </div>
        </div>
        <button class="cta wide" type="submit"><span>Aggiungi regola</span><b>${icon("plus")}</b></button>
      </form>` : ""}`);
    S.reopen = cfiRulesSheet;
  }

  function cfiPerAddPSheet(perId) {
    const c = cfiObj(), pl = c.plan, per = (pl.periods || []).find((x) => x.id === perId);
    if (!per) return closeSheet();
    const act = CFI.giorniAttivi(per, pl.noFest !== false), cur = (pl.assign && pl.assign[perId]) || {};
    const occ = {}; act.forEach((d) => (occ[d] = 0));
    Object.values(cur).forEach((ds) => (ds || []).forEach((d) => { if (occ[d] != null) occ[d]++; }));
    const rk = cfiRankMap(true);
    const cands = people().filter((p) => !cur[p.id]).map((p) => {
      const bs = CFI.blocchiPersona(p.id, per, act, Store.tables.absences, pl.locks, pl.minConsec || 3, pl.noFest !== false);
      const fitBs = bs.filter((b) => b.every((d) => occ[d] < per.posti)).sort((a, b) => b.length - a.length);
      return { p, b: fitBs[0] || bs[0] || null, fits: !!fitBs.length, r: rk.get(p.id) || { tot: 0, we: 0, rank: 99 } };
    }).filter((x) => x.b).sort((a, b) => (b.fits - a.fits) || (a.r.tot - b.r.tot) || (a.r.we - b.r.we));

    sheet(`
      <h3>Aggiungi in ${esc(per.label)} (${fmt(per.dal)}–${fmt(per.al)})</h3>
      <p class="cfi-sub" style="margin:0 0 10px">Ordinati da chi ha meno giornate CFI. Richiesti almeno ${pl.minConsec || 3} gg consecutivi.</p>
      <div class="list">${cands.map((x) => `<button class="row tap" style="--c:${x.fits ? "var(--ok)" : "var(--warn)"}" data-act="cfiDoAddP" data-p="${per.id}" data-id="${x.p.id}" data-days="${x.b.join(",")}">
        <span class="cfi-rk">#${x.r.rank}</span>
        <span class="row-t"><b>${esc(fullName(x.p))}</b>
          <small>${x.b.length} gg (${fmt(x.b[0])}–${fmt(x.b[x.b.length - 1])}) · Attuali: ${x.r.tot}g (${x.r.we} we)${x.fits ? "" : " · Sfora posti!"}</small></span>
        ${icon("plus-circle")}
      </button>`).join("") || `<p class="empty">Nessun candidato disponibile per almeno ${pl.minConsec || 3} giorni di fila</p>`}</div>`);
  }

  function cfiSubSheet(perId, outPid, selDays) {
    const c = cfiObj(), pl = c.plan, per = (pl.periods || []).find((x) => x.id === perId), outP = byId(outPid);
    if (!per || !outP) return closeSheet();
    const outDays = ((pl.assign && pl.assign[perId] && pl.assign[perId][outPid]) || []).slice().sort();
    const target = (selDays && selDays.length ? selDays : outDays).slice().sort();
    const subs = CFI.trovaSostituti(pl, c, Store.tables.absences, people(), perId, outPid, target);
    const swaps = target.length === outDays.length ? CFI.trovaScambi(pl, Store.tables.absences, people(), perId, outPid) : [];
    const kept = outDays.filter((d) => !target.includes(d));
    const minC = +pl.minConsec > 0 ? +pl.minConsec : 3;
    const keptWarn = kept.length > 0 && (kept.length < minC || !CFI.isContiguousIn(kept, CFI.giorniAttivi(per, pl.noFest !== false), pl.noFest !== false));

    sheet(`
      <h3>Sostituisci ${esc(fullName(outP))} (${esc(per.label)})</h3>
      <div class="eyebrow" style="margin:6px 0">Giorni da cedere (min ${minC} gg consecutivi)</div>
      <div class="chips" style="margin-bottom:10px">${outDays.map((d) => {
        const on = target.includes(d);
        return `<button type="button" class="chip ${on ? "on-pin" : ""}" data-act="cfiSubDay" data-p="${perId}" data-id="${outPid}" data-d="${d}">${fmt(d, { weekday: "short", day: "numeric" })}</button>`;
      }).join("")}</div>
      ${keptWarn ? `<div class="cfi-warn" style="margin-bottom:10px"><div>${icon("warning")} Attenzione: a ${esc(outP.cognome)} resterebbero ${kept.length} gg (meno di ${minC} gg consecutivi).</div></div>` : ""}

      <div class="eyebrow" style="margin:12px 0 8px">Sostituti liberi senza sforare i posti (${subs.length})</div>
      <div class="list">${subs.map(({ p, r }) => `<button class="row tap" style="--c:var(--ok)" data-act="cfiDoSub" data-p="${perId}" data-out="${outPid}" data-in="${p.id}" data-days="${target.join(",")}">
        <span class="cfi-rk rk-${Math.min(r.rank, 4)}">#${r.rank}</span>
        <span class="row-t"><b>${esc(fullName(p))}</b><small>${esc(ruolo(p))} · Attuali: ${r.tot} gg (${r.we} we · ${r.pts} pt)</small></span>
        ${icon("arrows-left-right")}
      </button>`).join("") || `<p class="empty" style="padding:14px 0">Nessun sostituto libero per almeno ${minC} gg consecutivi</p>`}</div>

      ${swaps.length ? `<div class="eyebrow" style="margin:16px 0 8px">Scambio turno alla pari con altra settimana (${swaps.length})</div>
        <div class="list">${swaps.map((sw) => `<button class="row tap" style="--c:#38bdf8" data-act="cfiDoSwap" data-pa="${perId}" data-ua="${outPid}" data-pb="${sw.periodId}" data-ub="${sw.p.id}">
          <span class="tag">${icon("arrows-left-right")}</span>
          <span class="row-t"><b>${esc(fullName(sw.p))} (${esc(sw.label)})</b><small>Scambia ${esc(per.label)} ↔ ${esc(sw.label)} (${sw.days.length} gg)</small></span>
        </button>`).join("")}</div>` : ""}`);
    S.reopen = () => cfiSubSheet(perId, outPid, target);
  }

  /* ---------- actions ---------- */

  const editPerson = (id, fn, msg, sure) =>
    Store.mutate("personnel", (l) => { const x = l.find((p) => p.id === id); if (!x) throw new Error("Non trovato"); fn(x); }, msg, sure);

  function afterChange() {
    render();
    if (dlg.open && S.reopen) S.reopen();
  }

  function login(p) {
    localStorage.setItem(KEY, p.id);
    Store.snapshot();
    S.me = p;
    S.view = home(p);
    render(true);
    ensureSub().catch(() => {});
    window.bioOffer?.(`${p.nome} ${p.cognome}`); // solo dopo la password: il ripristino non passa da qui
  }

  async function doAuth(f) {
    const nome = title(f.elements.nome.value), cognome = title(f.elements.cognome.value), pw = f.elements.pw.value;
    if (!nome || !cognome || !pw) throw new Error("Compila tutti i campi");
    const same = (p) => norm(p.nome) === norm(nome) && norm(p.cognome) === norm(cognome);
    await Store.loadAll();

    if (f.dataset.mode === "reg") {
      const gruppo = f.elements.gruppo.value;
      if (!gruppo) throw new Error("Scegli il gruppo");
      const salt = uid(), h = await hash(pw, salt);
      const id = uid(), createdAt = new Date().toISOString();
      const p = await Store.mutate("personnel", (l) => {
        if (l.some(same)) throw new Error("Già registrato: usa Accedi");
        const p = { id, nome, cognome, gruppo, salt, hash: h, createdAt };
        l.push(p);
        return p;
      }, `registra ${cognome} ${nome}`, true);
      return login(p);
    }

    const p = Store.tables.personnel.find(same);
    if (!p) throw new Error("Non registrato");
    if (!p.hash) {
      // ponytail: primo accesso o password azzerata dal comando → la password digitata diventa quella nuova
      const salt = uid(), h = await hash(pw, salt);
      await editPerson(p.id, (x) => { x.salt = salt; x.hash = h; }, `password ${cognome} ${nome}`, true);
      toast("Password impostata");
    } else if ((await hash(pw, p.salt)) !== p.hash) {
      throw new Error("Password errata");
    }
    login(byId(p.id));
  }

  async function doPw(f) {
    const me = S.me, old = f.elements.old?.value, pw = f.elements.pw.value;
    if (!pw || (me.hash && !old)) throw new Error("Compila tutti i campi");
    if (me.hash && (await hash(old, me.salt)) !== me.hash) throw new Error("Password attuale errata");
    const salt = uid(), h = await hash(pw, salt);
    await editPerson(me.id, (x) => { x.salt = salt; x.hash = h; }, `password ${me.cognome} ${me.nome}`, true);
    closeSheet();
    toast("Password cambiata");
  }

  // campi scelti nel modulo; il resto del record sono persona, autore e decisioni
  const CAMPI = ["tipo", "dal", "al", "note", "dalle", "alle", "sub", "luogo", "prov"];
  const campi = (a) => Object.fromEntries(CAMPI.filter((k) => a[k]).map((k) => [k, a[k]]));

  // Modifica di un impegno già inviato: cadono tutte le decisioni (capo, comandante, Cte, registrazione) e si riparte
  async function doEdit(id, r) {
    const at = new Date().toISOString(), rcoId = uid(), cmd = isCmd(S.me) && { cmd: "si" };
    const cambia = (a, nuovo) => {
      const mod = { at, by: S.me.id, prima: a.mod && !a.cmd ? a.mod.prima : campi(a) };
      return { id: a.id, personId: a.personId, by: a.by, at: a.at, ...(a.gruppo && { gruppo: a.gruppo }), ...(a.rif && { rif: a.rif }), note: "", ...campi(nuovo), ...cmd, mod, ...avviso(a, "mod", at) };
    };
    await Store.mutate("absences", (l) => {
      const i = l.findIndex((x) => x.id === id), a = l[i];
      if (!a || !canDel(a) || a.avv?.t === "ann") throw new Error("Impegno non trovato");
      if (CAMPI.every((k) => (a[k] || "") === (r[k] || ""))) throw new Error("Nessuna modifica");
      l[i] = cambia(a, r);
      // l'RCO segue la guardia: si sposta, nasce o sparisce con lei
      const j = l.findIndex((x) => x.rif === id), g = addDays(r.al, 1), rco = { tipo: "rco", dal: g, al: g };
      if (r.tipo !== "guardia") { if (j >= 0) l.splice(j, 1); }
      else if (j < 0) l.push({ id: rcoId, personId: a.personId, ...rco, note: "", by: S.me.id, at, rif: id, ...cmd });
      else if (l[j].dal !== g || l[j].cmd === "no") l[j] = cambia(l[j], rco);
    }, `modifica ${TIPI[r.tipo].l} ${r.dal}${r.al !== r.dal ? "→" + r.al : ""}`, true);
  }

  async function doAdd(f) {
    const ids = [...f.querySelectorAll("[name=p]")].filter((c) => c.type === "hidden" || c.checked).map((c) => c.value);
    const t = f.elements.tipo.value, note = f.elements.note.value.trim(), dal = f.elements.dal.value;
    const orario = t === "orario", dalle = f.elements.dalle.value, alle = f.elements.alle.value;
    const lic = t === "licenza", sub = f.elements.sub.value, luogo = f.elements.luogo.value.trim(), prov = f.elements.prov.value.trim().toUpperCase();
    const al = orario || f.elements.al.value < dal ? dal : f.elements.al.value;
    if (!ids.length) { f.querySelector(".chi")?.classList.add("open"); throw new Error("Scegli chi"); }
    if (!t) throw new Error("Scegli il tipo");
    if (lic && !sub && !isCmd(S.me)) throw new Error("Scegli il tipo di licenza");
    if (lic && !(luogo && /^[A-Z]{2}$/.test(prov))) throw new Error("Scrivi destinazione e provincia (sigla, es. VT)");
    if (!dal) throw new Error("Scegli la data");
    if (lic && MEDICA.includes(sub) && dal > addDays(today(), 1)) throw new Error("Riposo medico e convalescenza: al massimo dal giorno dopo");
    if (orario && !(dalle && alle && dalle < alle)) throw new Error("Scegli le ore: dalle … alle");
    if ((t === "altro" || (lic && sub === "altra")) && !note) throw new Error("Scrivi una nota");
    if (!isAdmin(S.me) && ids.some((id) => id !== S.me.id)) throw new Error("Non autorizzato");
    const r = { tipo: t, dal, al, note, by: S.me.id, at: new Date().toISOString() };
    if (orario) Object.assign(r, { dalle, alle });
    if (lic) Object.assign(r, { sub, ...(luogo && { luogo }), ...(prov && { prov }) });
    if (f.dataset.edit) {
      await doEdit(f.dataset.edit, r);
      const back = S.back;
      render();
      back ? back() : closeSheet();
      return toast(isCmd(S.me) ? "Modifica salvata" : "Modifica inviata per approvazione");
    }
    if (isCmd(S.me)) r.cmd = "si"; // il comandante non attende approvazione
    else if (!isAdmin(S.me) && grp(S.me)) r.gruppo = grp(S.me); // utente: lo vede anche il capo del suo gruppo
    const nuovi = ids.flatMap((pid) => {
        const id = uid(), g = addDays(al, 1);
        // guardia → RCO il giorno dopo: senza gruppo né licenza, quindi niente capo, Cte e nullaosta; decide (e riceve la notifica) solo il comandante
        return [{ id, personId: pid, ...r }, ...(t === "guardia" ? [{ id: uid(), personId: pid, tipo: "rco", dal: g, al: g, note: "", by: r.by, at: r.at, rif: id, ...(r.cmd && { cmd: "si" }) }] : [])];
    });
    // conferma attesa: chi inserisce spesso chiude subito l'app, e se fallisce il modulo resta compilato
    await Store.mutate("absences", (l) => { l.push(...nuovi); },`${(lic && LIC[sub]) || TIPI[t].l} ${dal}${al !== dal ? "→" + al : ""}${orario ? ` ${dalle}-${alle}` : ""} ×${ids.length}`, true);
    const back = S.back;
    render();
    back ? back() : closeSheet();
    toast(r.cmd ? "Salvato" : "Inviato per approvazione");
  }

  async function refresh() {
    let ch;
    try { ch = await Store.loadAll(); } catch (e) {
      if (e.status === 401) { S.scaduta = true; if (S.nuova) reload(); } // token cambiato: serve la versione nuova dell'app
      throw e;
    }
    S.last = Date.now();
    // app rimasta aperta oltre mezzanotte: "Oggi" passa al giorno nuovo
    if (S.oggi !== today()) { if (S.day === S.oggi) S.day = today(); S.oggi = today(); ch = true; }
    if (ch) S.dirty = true;
    ridisegna();
  }

  // dati cambiati da altri: si ridisegna solo se non si sta scrivendo, altrimenti al giro dopo
  const scrive = () => !!$("#na") || document.activeElement?.matches("input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable]") || (dlg.open && !S.reopen);
  function ridisegna() {
    if (!S.dirty || !S.me || scrive()) return;
    S.dirty = false;
    afterChange();
  }
  const reload = () => { if (!Store.pending()) location.reload(); };
  Store.onChange = () => { S.dirty = true; ridisegna(); };
  Store.onFail = (e) => toast(e.message || "Modifica non salvata", true);
  Store.onBusy = (on) => { $("#saving").hidden = !on; };
  addEventListener("beforeunload", (e) => { if (Store.pending()) e.preventDefault(); });
  // versione nuova pronta: si ricarica quando l'app va in secondo piano, senza interrompere
  if (navigator.serviceWorker?.controller) navigator.serviceWorker.addEventListener("controllerchange", () => { S.nuova = true; if (S.scaduta) reload(); });

  // Android/Chrome: il browser offre l'installazione, il pulsante sta in instBar
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); S.inst = e; if (S.me && !dlg.open && !scrive()) render(); });
  addEventListener("appinstalled", () => { S.inst = null; if (S.me && !dlg.open) render(); });
  // iOS ignora user-scalable=no in Safari: il pizzico si ferma qui, il doppio tocco con touch-action (app.css)
  document.addEventListener("gesturestart", (e) => e.preventDefault());
  // Samsung Internet e Chrome con lo zoom forzato (accessibilità) ignorano viewport e touch-action: si ferma il secondo dito
  for (const k of ["touchstart", "touchmove"]) document.addEventListener(k, (e) => { if (e.touches.length > 1 && e.cancelable) e.preventDefault(); }, { passive: false });

  const ACT = {
    bio() { window.bioLogin(); },
    mode(t) {
      const f = t.form, reg = t.dataset.m === "reg";
      f.dataset.mode = t.dataset.m;
      f.querySelectorAll(".seg button").forEach((b) => b.classList.toggle("on", b === t));
      $(".cta span", f).textContent = reg ? "Crea account" : "Entra";
      f.elements.pw.autocomplete = reg ? "new-password" : "current-password";
    },
    eye(t) {
      const i = t.previousElementSibling;
      i.type = i.type === "password" ? "text" : "password";
      t.innerHTML = icon(i.type === "password" ? "eye" : "eye-slash");
    },
    view(t) { S.view = t.dataset.v; render(true); scrollTo(0, 0); $("#scroll").scrollTop = 0; },
    day(t) { S.day = addDays(S.day, +t.dataset.n); render(true); },
    today() { S.day = today(); render(true); },
    filtro(t) { S.grp = t.dataset.g; render(true); },
    pick(t) { if (matchMedia("(pointer: fine)").matches) try { t.showPicker(); } catch (_) {} },
    chi(t) { t.parentNode.classList.toggle("open"); },
    refresh: (t) => run(t, refresh),
    retry: () => boot(),
    profile: profileSheet,
    close: closeSheet,
    add: (t) => addSheet(t.dataset.who),
    edit(t) {
      const a = Store.tables.absences.find((x) => x.id === t.dataset.id);
      if (a && canDel(a)) addSheet(a.personId, a);
    },
    inst: (t) => run(t, async () => { S.inst.prompt(); await S.inst.userChoice; S.inst = null; render(); }),
    noInst() { localStorage.setItem("sq_noinst", "1"); render(); },
    person: (t) => personSheet(t.dataset.id),
    del: (t) => sicuro(t, "eliminare") && run(t, async () => {
      const at = new Date().toISOString();
      // con la guardia se ne va anche il suo RCO (rif)
      await Store.mutate("absences", (l) => { for (let i = l.length; i--; ) if (l[i].id === t.dataset.id || l[i].rif === t.dataset.id) {
          const avv = Store.tables.personnel.some(isAiut) ? avviso(l[i], "ann", at) : {};
          avv.avv ? Object.assign(l[i], { cmd: "no" }, avv) : l.splice(i, 1);
        } }, "elimina impegno");
      afterChange();
    }),
    ok: (t) => run(t, async () => {
      const v = t.dataset.v;
      await Store.mutate("absences", (l) => {
        const a = l.find((x) => x.id === t.dataset.id);
        if (!a || !pend(a)) throw new Error("Richiesta non più in attesa");
        decide(a, v);
        // guardia rifiutata dal comandante: niente RCO del giorno dopo
        if (a.cmd === "no") l.forEach((x) => { if (x.rif === a.id) { x.cmd = "no"; x.cmdAt = a.cmdAt; } });
      }, `approvazione ${v}`);
      afterChange();
      toast(v === "si" ? "Accettato" : "Rifiutato");
    }),
    okAll: (t) => sicuro(t, "approvare tutto") && run(t, async () => {
      const ids = new Set(daApprovare().filter((a) => !richiamata(a)).map((a) => a.id));
      const n = await Store.mutate("absences", (l) => {
        const m = l.filter((a) => ids.has(a.id) && pend(a) && !richiamata(a));
        if (!m.length) throw new Error("Niente da approvare");
        m.forEach((a) => decide(a, "si"));
        return m.length;
      }, `approva tutto ×${ids.size}`);
      afterChange();
      toast(n + (n === 1 ? " approvata" : " approvate"));
    }),
    // torna in coda a chi richiama; l'Aiutante non la vede più tra quelle da fare e riceve l'avviso
    richiama: (t) => sicuro(t, "richiamare") && run(t, async () => {
      const at = new Date().toISOString(), ks = isCmd(S.me) ? ["cmd", "cmdAt", "cte", "cteAt"] : ["cte", "cteAt"];
      await Store.mutate("absences", (l) => {
        const a = l.find((x) => x.id === t.dataset.id);
        if (!a || !canRic(a)) throw new Error("Licenza non più richiamabile");
        Object.assign(a, avviso(a, "ric", at));
        [...ks, "fatta", "fattaAt", "mod"].forEach((k) => delete a[k]);
      }, "licenza richiamata");
      afterChange();
      toast("Richiamata: è di nuovo da approvare");
    }),
    visto: (t) => run(t, async () => {
      await Store.mutate("absences", (l) => {
        const i = l.findIndex((x) => x.id === t.dataset.id), a = l[i];
        if (!a?.avv || a.avv.at !== t.dataset.at) throw new Error("Avviso cambiato, rileggilo");
        a.avv.t === "ann" ? l.splice(i, 1) : (a.avv.visto = true);
      }, "avviso visto");
      render();
    }),
    lic(t) { S.lic = t.dataset.f; render(); },
    stampa: () => { $("#na")?.remove(); naOpen(); },
    naPrint: () => document.fonts.ready.then(() => print()), // le grafie delle sigle si scaricano all'apertura
    naClose: () => $("#na")?.remove(),
    fatta: (t) => run(t, async () => {
      const done = await Store.mutate("absences", (l) => {
        const a = l.find((x) => x.id === t.dataset.id);
        if (!a || !licOk(a)) throw new Error("Licenza non trovata");
        if (!a.fatta && !a.sub) throw new Error("Scegli prima il tipo di licenza");
        if (a.fatta) { delete a.fatta; delete a.fattaAt; } else { a.fatta = true; a.fattaAt = new Date().toISOString(); if (a.avv) a.avv.visto = true; }
        return !!a.fatta;
      }, "licenza registrata");
      render();
      toast(done ? "Licenza registrata" : "Rimessa da fare");
    }),
    fatteSel: (t) => run(t, async () => {
      const l = licList().sel.filter(daFare), ids = new Set(l.map((a) => a.id)), senza = l.filter((a) => !a.sub), at = new Date().toISOString();
      if (senza.length) throw new Error("Scegli prima il tipo di licenza: " + senza.map(nome).join(", "));
      const n = await Store.mutate("absences", (x) => {
        const m = x.filter((a) => ids.has(a.id) && licOk(a) && daFare(a));
        m.forEach((a) => { a.fatta = true; a.fattaAt = at; if (a.avv) a.avv.visto = true; });
        return m.length;
      }, `licenze registrate ×${ids.size}`);
      ids.forEach((id) => S.sel.delete(id));
      render();
      toast(n === 1 ? "1 licenza registrata" : n + " licenze registrate");
    }),
    fn: (t) => run(t, async () => {
      const k = t.dataset.f;
      await editPerson(t.dataset.id, (x) => { if (x.fn === k) delete x.fn; else x.fn = k; }, `funzione ${k}`);
      afterChange();
    }),
    reset: (t) => run(t, async () => {
      await editPerson(t.dataset.id, (x) => { delete x.hash; delete x.salt; }, "reset password");
      toast("Password azzerata: al prossimo accesso ne sceglie una nuova");
    }),
    admin: (t) => run(t, async () => {
      await editPerson(t.dataset.id, (x) => { if (x.admin) { delete x.admin; delete x.capo; } else x.admin = true; }, "ruolo admin");
      afterChange();
    }),
    capo: (t) => run(t, async () => {
      const g = t.dataset.g;
      await Store.mutate("personnel", (l) => {
        const x = l.find((p) => p.id === t.dataset.id);
        if (!x || !x.admin) throw new Error("Solo tra gli admin");
        const on = x.capo !== g;
        l.forEach((p) => { if (p.capo === g) delete p.capo; }); // un solo capo per gruppo
        if (on) x.capo = g;
      }, `capo ${g}`);
      afterChange();
    }),
    remove(t) {
      const p = byId(t.dataset.id);
      if (!p || !confirm(`Eliminare ${fullName(p)}?`)) return;
      run(t, async () => {
        await Store.mutate("personnel", (l) => { const i = l.findIndex((x) => x.id === p.id); if (i >= 0) l.splice(i, 1); }, `elimina ${fullName(p)}`);
        await Store.mutate("absences", (l) => { for (let i = l.length; i--; ) if (l[i].personId === p.id) l.splice(i, 1); }, `elimina impegni ${fullName(p)}`);
        closeSheet();
        render();
      });
    },
    push: (t) => run(t, async () => { await ensureSub(true); render(); toast("Notifiche attive"); }),
    cfiTab(t) { S.cfiTab = t.dataset.t; render(); },
    cfiMode: (t) => run(t, async () => {
      await mutCfi((c) => { c.rankMode = c.rankMode === "pts" ? "days" : "pts"; }, "criterio classifica cfi");
      render();
    }),
    cfiPerson: (t) => cfiPersonSheet(t.dataset.id),
    cfiAdd: (t) => cfiAddSheet(t.dataset.who),
    cfiAdj: (t) => run(t, async () => {
      const id = t.dataset.id, k = t.dataset.k, d = +t.dataset.d;
      if (!canCfi(id)) throw new Error("Non autorizzato");
      await mutCfi((c) => {
        const a = (c.adj[id] = c.adj[id] || { fer: 0, we: 0 });
        a[k] = Math.max(0, (a[k] || 0) + d);
      }, `pregresso cfi ${byId(id)?.cognome || id}`);
      afterChange();
    }),
    cfiDelRange: (t) => run(t, async () => {
      const id = t.dataset.id, dal = t.dataset.dal, al = t.dataset.al, fuori = (d) => d < dal || d > al;
      if (!canCfi(id)) throw new Error("Non autorizzato");
      await mutCfi((c) => {
        c.days[id] = (c.days[id] || []).filter(fuori);
        if (c.mie?.[id]) c.mie[id] = c.mie[id].filter(fuori);
      }, `rimuovi cfi ${byId(id)?.cognome || id}`);
      afterChange();
      toast("Giornate CFI rimosse");
    }),
    cfiAddPer: () => cfiPerAddSheet(),
    cfiDelPer: (t) => run(t, async () => {
      await mutCfi((c) => {
        c.plan.periods = (c.plan.periods || []).filter((p) => p.id !== t.dataset.p);
        if (c.plan.assign) delete c.plan.assign[t.dataset.p];
      }, "rimuovi sottoperiodo cfi");
      render();
    }),
    cfiPerPosti: (t) => run(t, async () => {
      const d = +t.dataset.d;
      await mutCfi((c) => {
        const p = (c.plan.periods || []).find((x) => x.id === t.dataset.p);
        if (p) p.posti = Math.max(1, (+p.posti || 1) + d);
      }, "posti sottoperiodo cfi");
      render();
    }),
    cfiPerWe: (t) => run(t, async () => {
      await mutCfi((c) => {
        const p = (c.plan.periods || []).find((x) => x.id === t.dataset.p);
        if (p) p.we = !p.we;
      }, "weekend sottoperiodo cfi");
      render();
    }),
    cfiPerDays: (t) => cfiPerDaysSheet(t.dataset.p),
    cfiPerDayToggle: (t) => run(t, async () => {
      const d = t.dataset.d;
      await mutCfi((c) => {
        const p = (c.plan.periods || []).find((x) => x.id === t.dataset.p);
        if (!p) return;
        p.exDays = p.exDays || [];
        const i = p.exDays.indexOf(d);
        if (i >= 0) p.exDays.splice(i, 1); else p.exDays.push(d);
      }, "giorni sottoperiodo cfi");
      afterChange();
    }),
    cfiPool: () => cfiPoolSheet(),
    cfiPoolQuick(t) {
      const m = t.dataset.m;
      dlg.querySelectorAll("[name=poolP]").forEach((cb) => {
        const g = cb.closest("[data-grp]")?.dataset.grp || "";
        cb.checked = m === "all" ? true : m === "none" ? false : g === m;
      });
    },
    cfiPoolSave: (t) => run(t, async () => {
      const ids = [...dlg.querySelectorAll("[name=poolP]:checked")].map((c) => c.value);
      if (!ids.length) throw new Error("Seleziona almeno una persona");
      await mutCfi((c) => { c.plan.pool = ids; }, `pool cfi (${ids.length})`);
      closeSheet();
      render();
      toast(`Partecipanti: ${ids.length}`);
    }),
    cfiLocks: () => cfiLocksSheet(),
    cfiLockPer: (t) => run(t, async () => {
      const id = t.dataset.id, perId = t.dataset.p;
      await mutCfi((c) => {
        const lk = (c.plan.locks[id] = c.plan.locks[id] || {});
        lk.p = lk.p || {};
        const cur = lk.p[perId] || "";
        const next = cur === "" ? "pin" : cur === "pin" ? "no" : "";
        if (next) lk.p[perId] = next; else delete lk.p[perId];
      }, "vincolo cfi");
      afterChange();
    }),
    cfiLockDateDel: (t) => run(t, async () => {
      const id = t.dataset.id, d = t.dataset.d;
      await mutCfi((c) => {
        const lk = c.plan.locks[id];
        if (lk && lk.noDates) lk.noDates = lk.noDates.filter((x) => x !== d);
      }, "rimuovi data esclusa cfi");
      afterChange();
    }),
    cfiRules: () => cfiRulesSheet(),
    cfiDelRule: (t) => run(t, async () => {
      await mutCfi((c) => { c.plan.rules = (c.plan.rules || []).filter((r) => r.id !== t.dataset.id); }, "rimuovi regola cfi");
      afterChange();
    }),
    cfiGen: (t) => run(t, async () => {
      let warns = [];
      await mutCfi((c) => {
        const res = CFI.generaBozza(c.plan, c, Store.tables.absences, people());
        c.plan.periods = res.periods;
        c.plan.assign = res.assign;
        warns = res.warnings || [];
      }, "genera bozza cfi");
      S.cfiWarn = warns;
      render();
      toast(warns.length ? `Bozza creata (${warns.length} avvisi)` : "Bozza equa generata");
    }),
    cfiPerAddP: (t) => cfiPerAddPSheet(t.dataset.p),
    cfiDoAddP: (t) => run(t, async () => {
      const perId = t.dataset.p, pid = t.dataset.id, ds = t.dataset.days.split(",").filter(Boolean);
      await mutCfi((c) => {
        c.plan.assign[perId] = c.plan.assign[perId] || {};
        c.plan.assign[perId][pid] = ds;
      }, `aggiungi ${byId(pid)?.cognome || pid} in ${perId}`);
      closeSheet();
      render();
      toast("Aggiunto al sottoperiodo");
    }),
    cfiRemAss: (t) => run(t, async () => {
      const perId = t.dataset.p, pid = t.dataset.id;
      await mutCfi((c) => { if (c.plan.assign?.[perId]) delete c.plan.assign[perId][pid]; }, "rimuovi da turno cfi");
      render();
    }),
    cfiSub: (t) => cfiSubSheet(t.dataset.p, t.dataset.id),
    cfiSubDay(t) {
      const perId = t.dataset.p, outPid = t.dataset.id, d = t.dataset.d;
      const curBtns = [...dlg.querySelectorAll("[data-act=cfiSubDay]")];
      const curSel = curBtns.filter((b) => b.classList.contains("on-pin")).map((b) => b.dataset.d);
      const next = curSel.includes(d) ? curSel.filter((x) => x !== d) : [...curSel, d].sort();
      if (!next.length) return toast("Seleziona almeno un giorno da cedere", true);
      cfiSubSheet(perId, outPid, next);
    },
    cfiDoSub: (t) => run(t, async () => {
      const perId = t.dataset.p, outPid = t.dataset.out, inPid = t.dataset.in, target = t.dataset.days.split(",").filter(Boolean);
      await mutCfi((c) => {
        const m = (c.plan.assign[perId] = c.plan.assign[perId] || {});
        const rem = (m[outPid] || []).filter((d) => !target.includes(d));
        if (rem.length) m[outPid] = rem; else delete m[outPid];
        m[inPid] = [...new Set([...(m[inPid] || []), ...target])].sort();
      }, `sostituzione cfi ${byId(outPid)?.cognome} → ${byId(inPid)?.cognome}`);
      closeSheet();
      render();
      toast("Sostituzione applicata");
    }),
    cfiDoSwap: (t) => run(t, async () => {
      const pa = t.dataset.pa, ua = t.dataset.ua, pb = t.dataset.pb, ub = t.dataset.ub;
      await mutCfi((c) => {
        const ma = c.plan.assign[pa] || {}, mb = c.plan.assign[pb] || {};
        const da = ma[ua], db = mb[ub];
        if (!da || !db) throw new Error("Turno non più presente");
        delete ma[ua]; delete mb[ub];
        ma[ub] = da; mb[ua] = db;
      }, `scambio cfi ${byId(ua)?.cognome} ↔ ${byId(ub)?.cognome}`);
      closeSheet();
      render();
      toast("Scambio turno completato");
    }),
    cfiClearPlan: (t) => run(t, async () => {
      await mutCfi((c) => { c.plan.assign = {}; }, "svuota bozza cfi");
      S.cfiWarn = [];
      render();
      toast("Bozza svuotata");
    }),
    cfiApply: (t) => run(t, async () => {
      await mutCfi((c) => {
        const pl = c.plan, periods = pl.periods || [];
        const pDal = periods.length ? periods[0].dal : pl.dal, pAl = periods.length ? periods[periods.length - 1].al : pl.al;
        const map = {};
        Object.values(pl.assign || {}).forEach((m) => {
          Object.entries(m || {}).forEach(([uid, ds]) => {
            (ds || []).forEach((d) => { (map[uid] = map[uid] || new Set()).add(d); });
          });
        });
        people().forEach((p) => {
          const base = (c.days[p.id] || []).filter((d) => !(pDal && pAl && d >= pDal && d <= pAl));
          const add = [...(map[p.id] || []), ...(c.mie?.[p.id] || [])];
          const merged = [...new Set([...base, ...add])].sort();
          if (merged.length) c.days[p.id] = merged; else delete c.days[p.id];
        });
      }, "conferma turni cfi nei contatori");
      render();
      toast("Contatori CFI aggiornati con i turni");
    }),
    logout() {
      // il dispositivo smette di ricevere; l'endpoint rimasto in personnel risponde 410 e l'invio lo salta
      navigator.serviceWorker?.ready.then((r) => r.pushManager?.getSubscription()).then((s) => s?.unsubscribe()).catch(() => {});
      localStorage.removeItem(KEY); Store.forget(); S.me = null; closeSheet(); render(true);
    }
  };

  async function doCfiAdd(f) {
    const ids = [...f.querySelectorAll("[name=p]")].filter((c) => c.type === "hidden" || c.checked).map((c) => c.value);
    const dal = f.elements.dal.value, al = f.elements.al.value < dal ? dal : f.elements.al.value;
    const we = !!f.elements.we?.checked, noFest = !!f.elements.noFest?.checked;
    if (!ids.length) { f.querySelector(".chi")?.classList.add("open"); throw new Error("Scegli chi"); }
    if (!ids.every(canCfi)) throw new Error("Non autorizzato");
    if (!dal) throw new Error("Scegli le date");
    const days = CFI.giorniAttivi({ dal, al, we }, noFest);
    if (!days.length) throw new Error("Nessun giorno attivo nell'intervallo scelto");
    const me = S.me, piu = (o, id) => { o[id] = [...new Set([...(o[id] || []), ...days])].sort(); };
    await mutCfi((c) => {
      ids.forEach((id) => piu(c.days, id));
      // mie = segnate dall'interessato: la conferma dei turni pianificati non le cancella
      if (ids.includes(me.id)) piu(c.mie = c.mie || {}, me.id);
    }, `cfi +${days.length}g ×${ids.length} da ${me.cognome}`);
    afterChange();
    if (!S.reopen) closeSheet();
    toast(`Aggiunte ${days.length} giornate CFI`);
  }

  async function doCfiPlanCfg(f) {
    const dal = f.elements.dal.value, al = f.elements.al.value;
    const posti = Math.max(1, +f.elements.posti.value || 8), minConsec = Math.max(1, +f.elements.minConsec.value || 3);
    const we = !!f.elements.we.checked, noFest = !!f.elements.noFest.checked;
    if (!dal || !al || al < dal) throw new Error("Intervallo date non valido");
    await mutCfi((c) => {
      Object.assign(c.plan, { dal, al, posti, minConsec, we, noFest });
      c.plan.periods = CFI.creaSottoperiodi(dal, al, posti, we, noFest);
      c.plan.assign = {};
    }, `periodo piano cfi ${dal}→${al}`);
    S.cfiWarn = [];
    render();
    toast("Sottoperiodi settimanali aggiornati");
  }

  async function doCfiPerAdd(f) {
    const label = f.elements.label.value.trim() || "S+", dal = f.elements.dal.value, al = f.elements.al.value;
    const posti = Math.max(1, +f.elements.posti.value || 8), we = !!f.elements.we.checked;
    if (!dal || !al || al < dal) throw new Error("Date non valide");
    const id = "s" + uid().slice(-4);
    await mutCfi((c) => {
      c.plan.periods.push({ id, label, dal, al, posti, we, exDays: [] });
      c.plan.periods.sort((a, b) => a.dal.localeCompare(b.dal));
    }, `nuovo sottoperiodo ${label}`);
    closeSheet();
    render();
    toast(`Sottoperiodo ${label} aggiunto`);
  }

  async function doCfiRuleAdd(f) {
    const pids = [...f.querySelectorAll("[name=p]:checked")].map((c) => c.value);
    const min = Math.max(1, +f.elements.min.value || 1);
    if (pids.length < min) { f.querySelector(".chi")?.classList.add("open"); throw new Error(`Scegli almeno ${min} persone`); }
    const id = "r" + uid().slice(-4);
    await mutCfi((c) => {
      c.plan.rules.push({ id, min, pids });
    }, "nuova regola gruppo cfi");
    afterChange();
    toast("Regola aggiunta");
  }

  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-act]");
    if (t && !t.disabled && ACT[t.dataset.act]) ACT[t.dataset.act](t, e);
  });

  document.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.target, fn = {
      authForm: doAuth, addForm: doAdd, pwForm: doPw,
      cfiAddForm: doCfiAdd, cfiPlanForm: doCfiPlanCfg, cfiPerAddForm: doCfiPerAdd, cfiRuleForm: doCfiRuleAdd
    }[f.id];
    if (fn) run(f.querySelector("[type=submit]"), () => fn(f));
  });

  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset.change === "day" && t.value) { S.day = t.value; render(true); }
    if (t.dataset.change === "gruppo") run(null, async () => {
      await editPerson(S.me.id, (x) => (x.gruppo = t.value), `gruppo ${S.me.cognome}`);
      render();
      toast("Gruppo: " + GRUPPI[t.value]);
    });
    if (t.dataset.change === "all") t.form.querySelectorAll("[name=p]").forEach((c) => (c.checked = t.checked));
    if (t.dataset.change === "sel") { S.sel[t.checked ? "add" : "delete"](t.value); render(); }
    // licenza inserita dal comandante senza tipo: lo sceglie l'Aiutante Maggiore
    if (t.dataset.change === "sub" && t.value) run(null, async () => {
      await Store.mutate("absences", (l) => {
        const a = l.find((x) => x.id === t.dataset.id);
        if (!a || !licOk(a)) throw new Error("Licenza non trovata");
        a.sub = t.value;
      }, "tipo " + LIC[t.value], true);
      render();
      toast(LIC[t.value]);
    });
    if (t.dataset.change === "selAll") { licList().l.forEach((a) => S.sel[t.checked ? "add" : "delete"](a.id)); render(); }
    if (["lg", "lt", "ls"].includes(t.dataset.change)) { S[t.dataset.change] = t.value; render(); }
    if (t.closest(".chi")) chiSync(t.closest(".chi"));
    if (t.form?.id === "addForm" && ["dal", "sub", "tipo"].includes(t.name)) dateSync(t.form);
    if (t.form?.id === "addForm") avvisa(t.form);
    if (t.form?.id === "cfiAddForm" && t.name === "dal") {
      const al = t.form.elements.al; al.min = t.value; if (al.value < t.value) al.value = t.value;
    }
    if (["cfiLockMin", "cfiLockMax"].includes(t.dataset.change)) run(null, async () => {
      const id = t.dataset.id, k = t.dataset.change === "cfiLockMin" ? "minW" : "maxW";
      await mutCfi((c) => {
        const lk = (c.plan.locks[id] = c.plan.locks[id] || {});
        if (t.value === "") delete lk[k]; else lk[k] = Math.max(0, +t.value);
      }, "vincolo min/max cfi");
    });
    if (t.dataset.change === "cfiLockDate" && t.value) run(null, async () => {
      const id = t.dataset.id, d = t.value;
      await mutCfi((c) => {
        const lk = (c.plan.locks[id] = c.plan.locks[id] || {});
        lk.noDates = [...new Set([...(lk.noDates || []), d])].sort();
      }, "data esclusa cfi");
      afterChange();
    });
  });

  // "Al" non prima di "Dal"; riposo medico e convalescenza: "Dal" al massimo domani
  function dateSync(f) {
    const { dal, al, tipo, sub } = f.elements;
    dal.max = tipo.value === "licenza" && MEDICA.includes(sub.value) ? addDays(today(), 1) : "";
    if (dal.max && dal.value > dal.max) dal.value = dal.max;
    al.min = dal.value;
    if (al.value < dal.value) al.value = dal.value;
  }

  // modello nullaosta: mentre si scrive si aggiornano tutte le copie aperte; uscendo dal testo si salva per tutti i nullaosta futuri
  document.addEventListener("input", (e) => {
    const t = e.target, k = t.dataset.k;
    if (k) document.querySelectorAll(`#na [data-k="${k}"]`).forEach((x) => x !== t && (x.innerHTML = t.innerHTML));
  });
  document.addEventListener("focusout", (e) => {
    const k = e.target.dataset?.k, v = k && e.target.innerText.trim();
    if (k && v !== mod(k)) run(null, async () => { await Store.mutate("modello", (m) => { m[k] = v; }, "modello nullaosta"); toast("Modello salvato"); });
  });

  document.addEventListener("input", (e) => {
    const t = e.target;
    if (t.dataset.input !== "lq") return;
    // cerca Licenze: filtra in licList (vale anche per stampa e "Seleziona tutte"), poi rimette il cursore dov'era
    const c = t.selectionStart;
    S.lq = t.value;
    render();
    const i = $("[data-input=lq]");
    i.focus();
    i.setSelectionRange(c, c);
  });

  document.addEventListener("input", (e) => {
    if (e.target.dataset.input !== "q") return;
    const q = norm(e.target.value);
    (e.target.closest(".chi") || app).querySelectorAll("[data-name]").forEach((r) => (r.hidden = !r.dataset.name.includes(q)));
  });

  dlg.addEventListener("click", (e) => { if (e.target === dlg) closeSheet(); });
  // l'evento close arriva in coda: se nel frattempo si è riaperto un altro sheet, non azzerarlo
  dlg.addEventListener("close", () => { if (!dlg.open) S.reopen = S.back = null; });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { if (S.nuova && !scrive() && !dlg.open) reload(); }
    else if (S.me && Date.now() - S.last > 20000) refresh().catch(() => {});
  });
  // ad app aperta i dati si aggiornano da soli (GitHub risponde 304, senza consumare quota, se nulla è cambiato)
  setInterval(() => { if (S.me && (!document.hidden || isAiut(S.me)) && Date.now() - S.last > 40000) refresh().catch(() => {}); ridisegna(); }, 45000);

  function start() {
    S.me = byId(localStorage.getItem(KEY)) || null;
    S.view = home(S.me);
    S.day = S.oggi = today();
    render(true);
  }

  async function boot() {
    // si parte con quello che c'è: login senza sessione, dati dell'ultima apertura con la sessione; la rete aggiorna dopo
    const subito = !localStorage.getItem(KEY) || Store.restore();
    if (subito) start(); else app.innerHTML = loader;
    try {
      await refresh();
    } catch (e) {
      if (subito) { if (S.me) toast("Dati dell'ultima apertura: " + e.message, true); return; }
      app.innerHTML = `<div class="boot"><div class="crest">${icon("wrench")}</div><p>${esc(e.message)}</p>
        <button class="ghost" data-act="retry">${icon("arrows-clockwise")}<span>Riprova</span></button></div>`;
      return;
    }
    if (!subito || (!S.me && localStorage.getItem(KEY))) start();
    ensureSub().catch(() => {});
  }

  boot();
})();
