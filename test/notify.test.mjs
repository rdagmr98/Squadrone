// node test/notify.test.mjs — chi riceve quale notifica push a ogni cambio di absences.
import assert from "node:assert/strict";
import { notifiche, payload } from "../push/notify.mjs";

const people = [
  { id: "mubqvhx6r8lx4o", nome: "Mario", cognome: "Cmd", admin: true },
  { id: "capo", nome: "Ugo", cognome: "Capo", admin: true, capo: "officina" },
  { id: "cte", nome: "Ada", cognome: "Cte", fn: "cte" },
  { id: "aiut", nome: "Eva", cognome: "Aiut", fn: "aiutante" },
  { id: "u1", nome: "Luca", cognome: "Rossi", gruppo: "officina" }
];
const L = { id: "a1", personId: "u1", by: "u1", tipo: "licenza", sub: "ordinaria", dal: "2026-11-02", al: "2026-11-04", gruppo: "officina" };
const who = (b, a) => Object.fromEntries([...notifiche(b, a, people)].map(([k, l]) => [k, l.map((m) => m.t)]));

// inserita dall'utente: comandante e capo del gruppo
assert.deepEqual(who([], [L]), { mubqvhx6r8lx4o: ["Da approvare"], capo: ["Da approvare"] });
// parere del capo: nessuna novità
assert.deepEqual(who([L], [{ ...L, capo: "si" }]), {});
// comandante accetta la licenza: Cte da approvare, Aiutante da registrare, utente informato
assert.deepEqual(who([L], [{ ...L, cmd: "si" }]), { cte: ["Da approvare"], aiut: ["Licenza da registrare"], u1: ["Richiesta accettata"] });
// Cte accetta: già accettata, niente; rifiuta: l'utente; registrata: niente
const ok = { ...L, cmd: "si", cte: "si" };
assert.deepEqual(who([{ ...L, cmd: "si" }], [ok]), {});
assert.deepEqual(who([{ ...L, cmd: "si" }], [{ ...L, cmd: "si", cte: "no", avv: { t: "no", at: "t1", by: "cte" } }]), { aiut: ["Licenza rifiutata"], u1: ["Richiesta rifiutata"] });
// già all'Aiutante: annullata, richiamata (niente «da approvare» a chi l'ha richiamata), riapprovata, avviso visto
const av = (t, by) => ({ avv: { t, at: "t9", by } }), ric = { ...L, ...av("ric", "mubqvhx6r8lx4o") };
assert.deepEqual(who([ok], [{ ...ok, cmd: "no", ...av("ann", "u1") }]), { aiut: ["Licenza annullata"] });
assert.deepEqual(who([ok], [{ ...ok, cmd: "no", ...av("ann", "capo") }]), { aiut: ["Licenza annullata"], u1: ["Licenza annullata"] });
assert.deepEqual(who([{ ...ok, fatta: true }], [ric]), { aiut: ["Licenza richiamata"], u1: ["Licenza richiamata"] });
assert.deepEqual(who([ric], [{ ...L, cmd: "si" }]), { cte: ["Da approvare"], aiut: ["Licenza da registrare"], u1: ["Richiesta accettata"] });
assert.deepEqual(who([ric], [{ ...ric, avv: { ...ric.avv, visto: true } }]), {});
assert.deepEqual(who([ok], [{ ...ok, fatta: true }]), {});
// rifiuto del comandante
assert.deepEqual(who([L], [{ ...L, cmd: "no" }]), { u1: ["Richiesta rifiutata"] });
// assegnata dal comandante (cmd "si" automatico): non è una licenza → solo l'interessato
const G = { id: "g1", personId: "u1", by: "mubqvhx6r8lx4o", tipo: "guardia", dal: "2026-11-05", al: "2026-11-05", cmd: "si" };
assert.deepEqual(who([], [G]), { u1: ["Nuovo impegno"] });
// licenza propria del comandante: al Cte, non a sé stesso
assert.deepEqual(who([], [{ ...L, id: "a2", personId: "mubqvhx6r8lx4o", by: "mubqvhx6r8lx4o", cmd: "si", gruppo: undefined }]), { cte: ["Da approvare"], aiut: ["Licenza da registrare"] });
// guardia dell'utente + RCO automatico (senza gruppo): la guardia a comandante e capo, l'RCO solo al comandante
const G2 = { id: "g2", personId: "u1", by: "u1", tipo: "guardia", dal: "2026-11-05", al: "2026-11-05", gruppo: "officina" };
assert.deepEqual(who([], [G2, { id: "r2", personId: "u1", by: "u1", tipo: "rco", dal: "2026-11-06", al: "2026-11-06", rif: "g2" }]),
  { mubqvhx6r8lx4o: ["Da approvare", "Da approvare"], capo: ["Da approvare"] });
// modificata dopo l'accettazione: di nuovo a comandante e capo, poi Cte e Aiutante; ancora in coda: riavvisati lo stesso
const M = { ...L, al: "2026-11-06", mod: { at: "t1", by: "u1", prima: {} } };
const rifare = { mubqvhx6r8lx4o: ["Modifica da approvare"], capo: ["Modifica da approvare"] };
assert.deepEqual(who([{ ...ok, fatta: true }], [{ ...M, ...av("mod", "u1") }]), { ...rifare, aiut: ["Licenza modificata, in attesa di approvazione"] });
assert.deepEqual(who([L], [M]), rifare);
assert.deepEqual(who([M], [{ ...M, capo: "si" }]), {});
assert.deepEqual(who([M], [{ ...M, cmd: "si" }]), { cte: ["Modifica da approvare"], aiut: ["Licenza modificata da registrare"], u1: ["Richiesta accettata"] });
// modificata dal comandante: l'interessato lo sa
assert.deepEqual(who([G], [{ ...G, dal: "2026-11-07", al: "2026-11-07", mod: { at: "t2", by: "mubqvhx6r8lx4o", prima: {} } }]), { u1: ["Impegno modificato"] });
// più novità per una persona → una notifica sola
assert.equal(payload([{ t: "A", b: "x" }, { t: "B", b: "y" }]).title, "2 novità");
assert.equal(notifiche([], [L], people).get("capo")[0].b, "Rossi Luca · Licenza ordinaria 02/11–04/11");
console.log("notify ok");
