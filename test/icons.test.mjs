// node test/icons.test.mjs — ogni icona usata dal JS è nel font ridotto (se manca: python tools/fonts.py).
import fs from "node:fs";
import assert from "node:assert/strict";
const css = fs.readFileSync(new URL("../css/fonts.css", import.meta.url), "utf8");
const js = fs.readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
const used = new Set([...js.matchAll(/icon\(([^)]*)\)|\bi: ("[a-z0-9-]+")|\["[a-z]+", ("[a-z0-9-]+"), "[A-Z]/g)]
  .flatMap((m) => [...(m[1] || m[2] || m[3] || "").matchAll(/(?<!=== )"([a-z0-9-]+)"/g)].map((x) => x[1])));
assert.ok(used.size > 40);
assert.deepEqual([...used].filter((n) => !css.includes(`.ph-${n}::before`)), []);
console.log("ok", used.size, "icone");
