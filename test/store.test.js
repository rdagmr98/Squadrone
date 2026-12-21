// node test/store.test.js — salvataggi ottimistici: nessuna scrittura persa, raggruppate, annullate se falliscono.
const fs = require("fs"), vm = require("vm"), assert = require("assert");

const repo = { absences: { sha: "0", text: "[]" }, personnel: { sha: "p0", text: "[]" }, cfi: { sha: "c0", text: "{}" } };
let n = 0, puts = 0, down = false, lost = false, bodies = 0;
async function fetch(url, o = {}) {
  await new Promise((r) => setTimeout(r, 5));
  if (down) throw new TypeError("Failed to fetch");
  const name = url.match(/db\/(\w+)\.json/)[1], f = repo[name];
  const res = (status, body) => ({ status, ok: status < 300, json: async () => body, headers: { get: () => f && 'W/"' + f.sha + '"' } });
  if (!o.method) {
    if (!f) return res(404, {});
    if (o.headers["If-None-Match"] === 'W/"' + f.sha + '"') return res(304, null);
    bodies++;
    return res(200, { sha: f.sha, content: Buffer.from(f.text).toString("base64") });
  }
  const b = JSON.parse(o.body);
  if (f && b.sha !== f.sha) return res(409, { message: "sha mismatch" });
  puts++;
  if (lost) { lost = false; repo[name] = { sha: "s" + ++n, text: Buffer.from(b.content, "base64").toString() }; throw new TypeError("Failed to fetch"); }
  repo[name] = { sha: "s" + ++n, text: Buffer.from(b.content, "base64").toString() };
  return res(200, { content: { sha: repo[name].sha } });
}
const mem = { sq_uid: "u" };
const localStorage = { getItem: (k) => mem[k] ?? null, setItem: (k, v) => (mem[k] = v), removeItem: (k) => delete mem[k] };
const src = fs.readFileSync(__dirname + "/../js/store.js", "utf8");
const device = () => {
  const ctx = { fetch, atob, btoa, TextEncoder, TextDecoder, setTimeout, localStorage, SQUADRONE_CONFIG: { pat: "x", wait: [5, 5] } };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx.Store;
};
const idle = async (S) => { while (S.pending()) await new Promise((r) => setTimeout(r, 5)); await new Promise((r) => setTimeout(r, 5)); };
const db = (t) => JSON.parse(repo[t].text), ids = (l) => Array.from(l, (x) => x.id).sort().join();
const push = (id) => (l) => { l.push({ id, note: "è" }); return id; };

(async () => {
  const A = device(), B = device();
  assert.strictEqual(await A.loadAll(), true);
  await B.loadAll();

  // subito visibile, tap ravvicinati = meno commit che modifiche
  await Promise.all(["a", "b", "c"].map((id) => A.mutate("absences", push(id))));
  assert.strictEqual(ids(A.tables.absences), "a,b,c");
  assert.strictEqual(puts, 0);
  await idle(A);
  assert.strictEqual(ids(db("absences")), "a,b,c");
  assert.strictEqual(db("absences")[0].note, "è");
  assert.ok(puts <= 2, "commit " + puts);

  // B ha dati vecchi: conflitto → rilegge e riapplica, nessuno perde niente
  let changed = 0;
  B.onChange = () => changed++;
  assert.strictEqual(await B.mutate("absences", push("d"), "", true), "d");
  assert.strictEqual(ids(db("absences")), "a,b,c,d");
  assert.strictEqual(ids(B.tables.absences), "a,b,c,d");
  assert.strictEqual(changed, 1);

  // scritture insieme da due dispositivi e su due tabelle
  await Promise.all([A.mutate("absences", push("e"), "", true), B.mutate("absences", push("f"), "", true), B.mutate("cfi", (c) => { c.x = 1; }, "", true)]);
  assert.strictEqual(ids(db("absences")), "a,b,c,d,e,f");
  assert.strictEqual(db("cfi").x, 1);

  // sui dati freschi la modifica non vale più: esce dalla coda con un avviso, il resto passa
  const once = (l) => { if (l.some((x) => x.id === "z")) throw new Error("già presente"); l.push({ id: "z" }); };
  let failed = "";
  A.onFail = (e) => (failed = e.message);
  await A.mutate("personnel", once, "", true);
  await B.mutate("personnel", once);
  B.onFail = (e) => (failed = e.message);
  await idle(B);
  assert.strictEqual(failed, "già presente");
  assert.strictEqual(ids(B.tables.personnel), "z");

  // rete assente: riprova, poi annulla e avvisa
  failed = ""; down = true;
  await A.mutate("absences", push("g"));
  assert.ok(ids(A.tables.absences).includes("g"));
  await idle(A);
  assert.ok(/connessione/.test(failed));
  assert.ok(!ids(A.tables.absences).includes("g"));
  await assert.rejects(A.mutate("absences", push("h"), "", true), /connessione/);
  // rete tornata durante i tentativi: salvato
  setTimeout(() => (down = false), 4);
  await A.mutate("absences", push("i"), "", true);
  assert.ok(ids(db("absences")).includes("i"));

  // PUT arrivato ma risposta persa: non si applica due volte (un interruttore tornerebbe indietro)
  lost = true;
  await A.mutate("cfi", (c) => { c.on = !c.on; }, "", true);
  assert.strictEqual(db("cfi").on, true);
  assert.strictEqual(A.tables.cfi.on, true);

  // file assente → creato; riapertura dallo snapshot, poi 304 senza scaricare niente
  await A.mutate("modello", (m) => { m.k = "v"; }, "", true);
  assert.strictEqual(db("modello").k, "v");
  const D = device(); await D.loadAll();
  const E = device(); assert.ok(E.restore());
  assert.strictEqual(ids(E.tables.absences), ids(db("absences")));
  bodies = 0;
  assert.strictEqual(await E.loadAll(), false);
  assert.strictEqual(bodies, 0);
  console.log("ok");
})().catch((e) => { console.error(e); process.exit(1); });
