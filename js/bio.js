// Sblocco con impronta o volto all'apertura, solo su cellulare (WebAuthn, autenticatore del telefono).
// Stesso file in corsi, AVES e Squadrone: data-session = chiave localStorage della sessione salvata.
// Dopo il login con password l'app chiama window.bioOffer(nome) per proporre l'attivazione;
// a chi era già loggato la propone bio.js all'apertura, finché non risponde «Non ora».
// ponytail: blocco locale, nessun server verifica la firma: ferma chi prende in mano il telefono
// già sbloccato, non chi ha accesso ai dati del browser. Verifica lato server se arriverà un backend.
(() => {
  const SESSION = document.currentScript.dataset.session;
  const KEY = "bio:" + SESSION; // le app condividono l'origine rdagmr98.github.io: una chiave per app
  const NO = "bio-no:" + SESSION; // «Non ora» detto alla proposta automatica
  const IDLE = 5 * 60e3; // dopo 5 minuti in background si richiede lo sblocco
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
  const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const armed = () => mobile && localStorage.getItem(KEY) && localStorage.getItem(SESSION);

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

  async function unlock() {
    try {
      await navigator.credentials.get({ publicKey: {
        challenge: rnd(32), timeout: 60e3, userVerification: "required",
        allowCredentials: [{ type: "public-key", id: unb64(localStorage.getItem(KEY)), transports: ["internal"] }],
      } });
      close();
    } catch { /* annullato, o senza tocco su iOS: resta il pulsante */ }
  }

  function lock() {
    if (box) return;
    show(`<svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="#2f80ed" stroke-width="1.6"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>
      <div style="font:600 20px system-ui,sans-serif">${document.title}</div>
      <div style="color:#9aa7b4;margin-bottom:12px">Sblocca con impronta o volto</div>
      ${btn("go", "Sblocca", true)}${btn("pw", "Usa la password")}`, {
      go: unlock,
      // Impronta cambiata o non più voluta: si esce, e dopo il login con password si ripropone.
      pw: () => { localStorage.removeItem(KEY); localStorage.removeItem(SESSION); location.reload(); },
    });
    unlock(); // Android parte subito; iOS può pretendere il tocco su «Sblocca»
  }

  window.bioOffer = async (name, auto) => {
    if (!mobile || localStorage.getItem(KEY) || (auto && localStorage.getItem(NO)) || !window.PublicKeyCredential ||
        !(await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false))) return;
    show(`<div style="font:600 20px system-ui,sans-serif">Accesso con impronta o volto</div>
      <div style="color:#9aa7b4;margin-bottom:12px;max-width:320px">Alla prossima apertura entri con il riconoscimento del telefono, senza password.</div>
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
        } catch { /* annullato: resta la password */ }
        close();
      },
    });
  };

  if (armed()) lock();
  else if (localStorage.getItem(SESSION)) window.bioOffer("", true); // già loggato prima di questa funzione
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (armed() && Date.now() - hiddenAt > IDLE) lock();
  });
})();
