// Invio Web Push: lo esegue l'Action .github/workflows/push.yml di squadrone-data a ogni commit su db/absences.json.
// Confronta absences prima/dopo il commit e notifica chi deve agire o chi è coinvolto.
// Uso: node push/notify.mjs <cartella checkout squadrone-data>   (env VAPID_PUBLIC, VAPID_PRIVATE)
// Sta qui e non nel repo dati: il PAT pubblico del sito scrive su squadrone-data e non deve poter cambiare codice che vede i secret.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

// ponytail: regole copiate da js/app.js (TIPI, LIC, isCmd, capoDi, stato, pend, licOk): se cambiano lì, aggiornare qui
const CMD = "mubqvhx6r8lx4o";
const TIPI = { licenza: "Licenza", guardia: "Guardia", polveriera: "Polveriera", stormo72: "Servizio isolato", orario: "Assenza oraria", altro: "Altro", rco: "Recupero compensativo obbligatorio (RCO)" };
const LIC = { ordinaria: "Licenza ordinaria", straordinaria: "Licenza straordinaria", festivita: "Recupero festività", l937: "Riposo L. 937/77",
  compensativo: "Recupero compensativo", l104: "Permesso L. 104/92", riposo: "Riposo medico", convalescenza: "Licenza di convalescenza", altra: "Altro" };
const GRUPPI = { officina: 1, tecnica: 1 };

const isCmd = (p) => p.id === CMD;
const capoDi = (p) => (p.admin && GRUPPI[p.capo] ? p.capo : null);
const stato = (a) => (a.tipo === "licenza" && a.cmd === "si" ? (a.cte === "no" ? "no" : "si") : a.cmd || "attesa");
const daCte = (a) => a.tipo === "licenza" && a.cmd === "si" && !a.cte;
const pendFor = (p, a) => (!a.cmd && (isCmd(p) || (a.gruppo && !a.capo && a.gruppo === capoDi(p)))) || (p.fn === "cte" && daCte(a));
const licOk = (a) => a.tipo === "licenza" && a.cmd === "si" && a.cte !== "no" && !a.fatta && a.avv?.t !== "ric"; // all'Aiutante già dopo il comandante
const dm = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
const what = (a) => `${LIC[a.sub] || TIPI[a.tipo] || "Altro"} ${a.dal === a.al ? dm(a.dal) : `${dm(a.dal)}–${dm(a.al)}`}${a.dalle ? ` ${a.dalle}–${a.alle}` : ""}`;
const esito = (a) => (stato(a) === "si" ? "Richiesta accettata" : stato(a) === "no" ? "Richiesta rifiutata" : "");

// avv = avviso all'Aiutante su una licenza che aveva già ricevuto (js/app.js)
const AVV = { ann: "Licenza annullata", mod: "Licenza modificata, in attesa di approvazione", ric: "Licenza richiamata", no: "Licenza rifiutata" };

// → Map personId → [{ t, b }]
export function notifiche(before, after, people) {
  const byId = new Map(people.map((p) => [p.id, p])), prev = new Map(before.map((a) => [a.id, a]));
  const name = (id) => { const p = byId.get(id); return p ? `${p.cognome} ${p.nome}` : "?"; };
  const out = new Map(), add = (id, t, b) => out.set(id, [...(out.get(id) || []), { t, b }]);
  for (const a of after) {
    if (!byId.has(a.personId)) continue;
    const b = prev.get(a.id), chi = `${name(a.personId)} · ${what(a)}`;
    if (a.avv && !a.avv.visto && a.avv.at !== b?.avv?.at) {
      if (!licOk(a)) people.filter((p) => p.fn === "aiutante").forEach((p) => add(p.id, AVV[a.avv.t], chi));
      // annullata o richiamata: chi l'aveva chiesta lo sa, nessuno deve riapprovare per questo
      if (a.avv.t === "ann" || a.avv.t === "ric") { if (a.avv.by !== a.personId) add(a.personId, AVV[a.avv.t], `${what(a)} (da ${name(a.avv.by)})`); continue; }
    }
    // mod = modificata dopo l'invio: chi deve decidere va riavvisato anche se l'aveva già in coda
    const nuova = !b || a.mod?.at !== b.mod?.at, by = (a.mod || a).by;
    for (const p of people) {
      if (p.id !== by && pendFor(p, a) && (nuova || !pendFor(p, b))) add(p.id, a.mod ? "Modifica da approvare" : "Da approvare", chi);
      if (p.fn === "aiutante" && licOk(a) && (nuova || !licOk(b))) add(p.id, a.mod ? "Licenza modificata da registrare" : "Licenza da registrare", chi);
    }
    if (b && esito(a) && esito(a) !== esito(b)) add(a.personId, esito(a), what(a));
    if (b && nuova && by !== a.personId) add(a.personId, "Impegno modificato", `${what(a)} (da ${name(by)})`);
    if (!b && a.by && a.by !== a.personId) add(a.personId, "Nuovo impegno", `${what(a)} (da ${name(a.by)})`);
  }
  return out;
}

export const payload = (l) => (l.length === 1 ? { title: l[0].t, body: l[0].b }
  : { title: `${l.length} novità`, body: l.map((m) => `${m.t}: ${m.b}`).join("\n") });

async function main(dir) {
  const show = (rev, f) => { try { return JSON.parse(execFileSync("git", ["-C", dir, "show", `${rev}:${f}`], { maxBuffer: 1 << 28 })); } catch { return []; } };
  // ponytail: HEAD~1 = commit precedente; ogni scrittura del sito (Contents API) è un push con un solo commit
  const people = show("HEAD", "db/personnel.json");
  // Annuncio a mano (workflow_dispatch con testo, ANNUNCIO): va a tutti i dispositivi registrati.
  const out = process.env.ANNUNCIO ? new Map(people.filter((p) => p.push?.length).map((p) => [p.id, [{ t: "Squadrone H7", b: process.env.ANNUNCIO }]]))
    : notifiche(show("HEAD~1", "db/absences.json"), show("HEAD", "db/absences.json"), people);
  const { default: wp } = await import("web-push");
  wp.setVapidDetails("https://rdagmr98.github.io/Squadrone/", process.env.VAPID_PUBLIC, process.env.VAPID_PRIVATE);
  const jobs = [...out].flatMap(([id, l]) => (people.find((p) => p.id === id)?.push || []).map((s) =>
    wp.sendNotification(s, JSON.stringify(payload(l)), { TTL: 86400, urgency: "high" })));
  const r = await Promise.allSettled(jobs);
  // solo conteggi nel log: niente nomi né endpoint
  console.log(`destinatari ${out.size}, invii ${r.filter((x) => x.status === "fulfilled").length}/${r.length}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv[2] || ".");
