// node test/cfi.test.mjs — test unitari su calcolo CFI, classifica, distribuzione equa, vincoli (>=3 gg consecutivi) e sostituzioni/scambi.
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const CFI = createRequire(import.meta.url)("../js/cfi.js");

// 1. Giorni attivi: lun-ven di default, esclusi festivi infrasettimanali (es. 2026-12-08 Immacolata)
const s4 = { id: "s4", label: "S4", dal: "2026-12-07", al: "2026-12-13", posti: 2, we: false };
assert.deepEqual(CFI.giorniAttivi(s4, true), ["2026-12-07", "2026-12-09", "2026-12-10", "2026-12-11"]);
assert.equal(CFI.giorniAttivi({ ...s4, we: true }, true).length, 6); // include sab 12 e dom 13

// 2. Blocchi >= 3 giorni consecutivi: assenza mercoledì spezza Lun-Ven in 2+2 -> nessun blocco valido
const s1 = { id: "s1", label: "S1", dal: "2026-11-16", al: "2026-11-22", posti: 2, we: false };
const act1 = CFI.giorniAttivi(s1, true);
assert.deepEqual(CFI.blocchiPersona("u1", s1, act1, [{ personId: "u1", tipo: "licenza", dal: "2026-11-18", al: "2026-11-18" }], {}, 3), []);
// Assenza venerdì -> resta Lun-Gio (4 gg >= 3) valido
assert.deepEqual(CFI.blocchiPersona("u1", s1, act1, [{ personId: "u1", tipo: "licenza", dal: "2026-11-20", al: "2026-11-20" }], {}, 3),
  [["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19"]]);

// 3. Classifica: a parità di giorni assoluti vince chi ha più weekend; in modalità DPR 56/2022 il weekend pesa 2x
const people = [
  { id: "p1", nome: "Luca", cognome: "Alfa" },
  { id: "p2", nome: "Marco", cognome: "Beta" },
  { id: "p3", nome: "Nino", cognome: "Gamma" },
  { id: "p4", nome: "Omar", cognome: "Delta" }
];
const cfiData = {
  days: {
    p1: ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"], // 5 feriali, 0 we -> 5 gg, 5 pt
    p2: ["2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08", "2026-11-09"]  // 3 feriali + 2 we (7-8 nov) -> 5 gg, 7 pt
  }
};
const rkDays = CFI.classificaCfi(people, cfiData, "days", false);
assert.equal(rkDays[0].id, "p2"); // 5 gg con 2 we batte 5 gg con 0 we!
assert.equal(rkDays[0].rank, 1);
assert.equal(rkDays[1].id, "p1");
assert.equal(rkDays[1].rank, 2);
assert.equal(rkDays[0].pts, 7); // 3 + 2*2 = 7 pt DPR 56/2022

// 4. Distribuzione equa con sottoperiodi a posti diversi, vincoli e sostituzioni senza sforare i posti
const periods = CFI.creaSottoperiodi("2026-11-16", "2026-11-29", 2, false, true);
periods[0].posti = 2; // S1: 2 posti
periods[1].posti = 3; // S2: 3 posti
const plan = {
  dal: "2026-11-16", al: "2026-11-29", posti: 2, minConsec: 3, noFest: true,
  pool: ["p1", "p2", "p3", "p4"],
  periods,
  locks: { p1: { p: { s1: "no" } } }, // p1 escluso in S1
  rules: [{ id: "r1", min: 1, pids: ["p3", "p4"] }]
};
const res = CFI.generaBozza(plan, cfiData, [], people);
// In S1 (2 posti): p3 e p4 hanno 0 giorni pregressi, quindi vengono scelti prima di p2 (che ne ha già 5)
assert.deepEqual(Object.keys(res.assign.s1).sort(), ["p3", "p4"]);
// In S2 (3 posti): non sfora i 3 posti
assert.equal(Object.keys(res.assign.s2).length, 3);

// 5. Sostituzione in S1 per p3: p2 è disponibile (p1 è escluso da vincolo in S1)
plan.assign = res.assign;
const subs = CFI.trovaSostituti(plan, cfiData, [], people, "s1", "p3");
assert.deepEqual(subs.map((x) => x.p.id), ["p2"]);

console.log("cfi ok");
