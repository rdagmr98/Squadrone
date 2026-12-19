// Accesso con impronta o volto al posto della password, solo su cellulare (WebAuthn, autenticatore del telefono).
// Stesso file in corsi, AVES e Squadrone: data-session = chiave localStorage della sessione salvata.
// Con la sessione salvata si entra come sempre, senza impronta. Attivando si tiene una copia della sessione:
// se all'apertura c'è il login (sessione assente, es. dopo «Esci»), l'impronta la rimette e ricarica,
// e l'app la ripristina come al solito. La proposta arriva dopo il login con password
// (window.bioOffer(nome) dall'app) e, a chi era già loggato, all'apertura finché non dice «Non ora».
// ponytail: blocco locale, nessun server verifica la firma: ferma chi prende in mano il telefono
// già sbloccato, non chi ha accesso ai dati del browser. Verifica lato server se arriverà un backend.
(() => {
  const SESSION = document.currentScript.dataset.session;
  const KEY = "bio:" + SESSION; // le app condividono l'origine rdagmr98.github.io: chiavi per app
  const SNAP = "bio-sess:" + SESSION; // sessione da rimettere con l'impronta
  const NO = "bio-no:" + SESSION; // «Non ora»: niente più proposta all'apertura
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
  const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const get = (k) => localStorage.getItem(k);

  let box = null;
  const close = () => { box?.remove(); box = null; };
  const btn = (a, label, main) =>
    `<button data-a="${a}" style="min-width:240px;padding:14px 20px;border-radius:12px;font:600 16px system-ui,sans-serif;color:#fff;` +
    (main ? "border:0;background:#2f80ed" : "border:1px solid #3a4652;background:transparent") + `">${label}</button>`;
  function show(html, actions) {
    close();
    box = document.createElement("div");
    box.style.cssText = "position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;align-items:center;" +
      "justify-content:center;gap:14px;padding:32px;background:#0b0f14;color:#e8edf2;font:16px system-ui,sans-serif;text-align:center";
    box.innerHTML = html;
    box.onclick = (e) => actions[e.target.closest("button")?.dataset.a]?.();
    document.body.append(box);
  }

  async function enter() {
    try {
      await navigator.credentials.get({ publicKey: {
        challenge: rnd(32), timeout: 60e3, userVerification: "required",
        allowCredentials: [{ type: "public-key", id: unb64(get(KEY)), transports: ["internal"] }],
      } });
      localStorage.setItem(SESSION, get(SNAP));
      location.reload();
    } catch { /* annullato, o senza tocco su iOS: restano i pulsanti */ }
  }

  window.bioOffer = async (name, auto) => {
    const s = get(SESSION);
    if (!mobile || !s || (get(KEY) && get(SNAP) === s) || (auto && get(NO)) || !window.PublicKeyCredential ||
        !(await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false))) return;
    show(`<div style="font:600 20px system-ui,sans-serif">Accesso con impronta o volto</div>
      <div style="color:#9aa7b4;margin-bottom:12px;max-width:320px">Al login potrai entrare con il riconoscimento del telefono, senza scrivere la password.</div>
      ${btn("on", "Attiva", true)}${btn("no", "Non ora")}`, {
      no: () => { localStorage.setItem(NO, "1"); close(); },
      on: async () => {
        try {
          const c = await navigator.credentials.create({ publicKey: {
            challenge: rnd(32), timeout: 60e3,
            rp: { name: document.title },
            user: { id: rnd(16), name: [document.title, name].filter(Boolean).join(" · "), displayName: name || document.title },
            pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
            authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
          } });
          localStorage.setItem(KEY, b64(c.rawId));
          localStorage.setItem(SNAP, s);
        } catch { /* annullato: resta la password */ }
        close();
      },
    });
  };

  const s = get(SESSION);
  // ponytail: chi aveva attivato il vecchio sblocco all'apertura (20-12) ha la credenziale ma non la copia
  if (s && get(KEY) && !get(SNAP)) localStorage.setItem(SNAP, s);
  if (s) window.bioOffer("", true); // già loggato: si entra diretti, al massimo la proposta
  else if (mobile && get(KEY) && get(SNAP)) {
    show(`<svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="#2f80ed" stroke-width="1.6"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>
      <div style="font:600 20px system-ui,sans-serif">${document.title}</div>
      <div style="color:#9aa7b4;margin-bottom:12px">Accedi con impronta o volto</div>
      ${btn("go", "Accedi", true)}${btn("pw", "Usa la password")}`, { go: enter, pw: close });
    enter(); // Android parte subito; iOS può pretendere il tocco su «Accedi»
  }
})();
