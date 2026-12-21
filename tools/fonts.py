"""Rigenera fonts/ e css/fonts.css: rilanciarlo quando si usa un'icona Phosphor nuova (test/icons.test.mjs avvisa).
Uso: python tools/fonts.py   (serve: pip install fonttools brotli)"""
import io, pathlib, re, urllib.request
from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
CDN = "https://cdn.jsdelivr.net/npm/@phosphor-icons/web@2.1.2/src/light/"
GF = ("https://fonts.googleapis.com/css2?family=Geist:wght@300..700&family=Geist+Mono:wght@400..500"
      "&family=Herr+Von+Muellerhoff&family=La+Belle+Aurore&family=Mrs+Saint+Delafield&display=swap")
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36"}
get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers=UA)).read()

out = ["/* generato da tools/fonts.py: non modificare a mano */"]
for name, block in re.findall(r"/\* (\S+) \*/\s*(@font-face \{.*?\})", get(GF).decode(), re.S):
    if name != "latin":
        continue
    fam = re.search(r"font-family: '(.+?)'", block)[1]
    url = re.search(r"url\((.+?)\)", block)[1]
    f = fam.lower().replace(" ", "-") + ".woff2"
    (ROOT / "fonts" / f).write_bytes(get(url))
    out.append(block.replace(url, f"../fonts/{f}"))

# icone: tutte le stringhe del JS che sono nomi Phosphor, scritte come icon("x") o in una tabella
codes = dict(re.findall(r"\.ph-light\.ph-([a-z0-9-]+):before \{\s*content: \"\\([0-9a-f]+)\"", get(CDN + "style.css").decode()))
assert len(codes) > 1000, "formato CSS Phosphor cambiato"
js = "".join(p.read_text("utf-8") for p in (ROOT / "js").glob("*.js"))
used = sorted({w for w in re.findall(r"[\"']([a-z0-9-]+)[\"']", js) if w in codes})
font = TTFont(io.BytesIO(get(CDN + "Phosphor-Light.woff2")))
o = subset.Options(); o.flavor = "woff2"; o.layout_features = []
s = subset.Subsetter(o); s.populate(unicodes=[int(codes[u], 16) for u in used]); s.subset(font)
font.flavor = "woff2"; font.save(ROOT / "fonts" / "icons.woff2")
out.append('@font-face { font-family: "H7Icons"; src: url(../fonts/icons.woff2) format("woff2"); font-display: block; }')
out.append('.ph-light { font-family: "H7Icons" !important; font-style: normal; font-weight: normal; font-variant: normal; text-transform: none; '
           'letter-spacing: 0; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }')
out += [f'.ph-{u}::before {{ content: "\\{codes[u]}"; }}' for u in used]
(ROOT / "css" / "fonts.css").write_text("\n".join(out) + "\n", "utf-8", newline="\n")
print(len(used), "icone")
