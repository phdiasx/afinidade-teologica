#!/usr/bin/env python3
"""Retratos dos teólogos: busca, verificação de licença e tratamento.

  python tools/portraits.py fetch     # rede: Wikidata e Wikimedia Commons
  python tools/portraits.py process   # local: gera img/<id>.webp e src/credits.json

fetch
  1. Acha a pessoa no Wikidata pelo nome e confirma que é humano (P31 = Q5)
     com o ano de nascimento esperado (P569).
  2. Lê a imagem dela (P18), ou o arquivo indicado em FILE_OVERRIDE.
  3. Abre a página do arquivo no Commons (API parse + imageinfo/extmetadata) e
     confirma: licença de domínio público ou Creative Commons, e o nome da
     pessoa na descrição ou nas categorias.
  4. Baixa o arquivo original (upload.wikimedia.org) para tools/cache/, fora do
     site. Nada é carregado por hotlink.

process
  rembg recorta a figura, OpenCV acha o rosto (ou usa CROP_OVERRIDE), e a
  imagem vira preto e branco de alto contraste sobre #2F5BFF, 800x800, com o
  rosto no mesmo ponto em todos os retratos.

Sem licença válida, o teólogo fica sem arquivo e o site mostra as iniciais.
Nenhum rosto é gerado: todo pixel vem do arquivo original.
"""
import io
import json
import pathlib
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import date

ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE = ROOT / "tools" / "cache"
IMG = ROOT / "img"
CREDITS = ROOT / "src" / "credits.json"
UA = "portrait-credits-builder/1.0 (static site build script)"
ACCENT = (0x2F, 0x5B, 0xFF)

# id, busca no Wikidata, ano de nascimento esperado, termos que devem aparecer na página do arquivo
PEOPLE = [
    ("agostinho", "Agostinho de Hipona", "Augustine of Hippo", 354, ["augustin", "agostin", "augustine"]),
    ("aquino", "Tomás de Aquino", "Thomas Aquinas", 1225, ["aquin", "aquino"]),
    ("ratzinger", "Joseph Ratzinger", "Pope Benedict XVI", 1927, ["ratzinger", "benedict", "benedikt", "benedetto", "bento"]),
    ("rahner", "Karl Rahner", "Karl Rahner", 1904, ["rahner"]),
    ("palamas", "Gregório Palamas", "Gregory Palamas", 1296, ["palamas"]),
    ("ware", "Kallistos Ware", "Kallistos Ware", 1934, ["kallistos", "ware"]),
    ("lutero", "Martinho Lutero", "Martin Luther", 1483, ["luther", "lutero"]),
    ("bonhoeffer", "Dietrich Bonhoeffer", "Dietrich Bonhoeffer", 1906, ["bonhoeffer"]),
    ("calvino", "João Calvino", "John Calvin", 1509, ["calvin", "calvino", "calvijn"]),
    ("grudem", "Wayne Grudem", "Wayne Grudem", 1948, ["grudem"]),
    ("spurgeon", "Charles Spurgeon", "Charles Spurgeon", 1834, ["spurgeon"]),
    ("graham", "Billy Graham", "Billy Graham", 1918, ["billy graham", "graham"]),
    ("wesley", "John Wesley", "John Wesley", 1703, ["wesley"]),
    ("arminio", "Jacó Armínio", "Jacobus Arminius", 1560, ["arminius", "armínio", "arminio", "harmensz"]),
    ("fee", "Gordon Fee", "Gordon Fee", 1934, ["gordon fee", "fee"]),
    ("horton", "Stanley Horton", "Stanley M. Horton", 1916, ["horton"]),
    ("schleiermacher", "Friedrich Schleiermacher", "Friedrich Schleiermacher", 1768, ["schleiermacher"]),
    ("tillich", "Paul Tillich", "Paul Tillich", 1886, ["tillich"]),
    ("bultmann", "Rudolf Bultmann", "Rudolf Bultmann", 1884, ["bultmann"]),
    ("barth", "Karl Barth", "Karl Barth", 1886, ["barth"]),
    ("lewis", "C. S. Lewis", "C. S. Lewis", 1898, ["c. s. lewis", "c.s. lewis", "lewis"]),
]

# Item do Wikidata, quando a busca pelo nome falha. Passa pela mesma checagem (humano, ano de nascimento).
QID = {"agostinho": "Q8018", "aquino": "Q9438"}

# Arquivo escolhido à mão quando o P18 não serve (estátua, grupo, baixa resolução).
# Cada um passa pelas mesmas verificações de pessoa e licença.
FILE_OVERRIDE: dict = {}

# Rosto definido à mão, em frações da imagem original: (centro x, centro y, altura do rosto).
CROP_OVERRIDE: dict = {}

LICENSE_OK = re.compile(r"^(public domain|pd\b|pd-|cc0|cc[- ]by(-sa)?[- ]\d)", re.I)


_last = [0.0]


def get(url: str, params: dict | None = None, binary: bool = False, tries: int = 8):
    """GET educado: no máximo uma requisição a cada 2,5 s e respeito ao Retry-After (HTTP 429)."""
    import urllib.error
    if params:
        url = url + "?" + urllib.parse.urlencode(params)
    for i in range(tries):
        wait = 2.5 - (time.time() - _last[0])
        if wait > 0:
            time.sleep(wait)
        _last[0] = time.time()
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
            return data if binary else json.loads(data)
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504) or i == tries - 1:
                raise
            delay = int(e.headers.get("Retry-After") or 0) or 5 * (i + 1)
            print(f"  HTTP {e.code}, aguardando {delay + 1} s")
            time.sleep(delay + 1)
        except urllib.error.URLError as e:
            if i == tries - 1:
                raise
            print(f"  rede: {e.reason}; nova tentativa")
            time.sleep(5 * (i + 1))


def wikidata_person(query: str, year: int, qid: str | None = None) -> tuple[str, dict]:
    ids = [qid] if qid else []
    if not ids:
        res = get("https://www.wikidata.org/w/api.php", {
            "action": "wbsearchentities", "search": query, "language": "en", "type": "item", "limit": 7, "format": "json"})
        ids = [r["id"] for r in res.get("search", [])]
    if not ids:
        raise LookupError("nenhum item no Wikidata")
    ent = get("https://www.wikidata.org/w/api.php", {
        "action": "wbgetentities", "ids": "|".join(ids), "props": "claims|labels|descriptions", "languages": "en|pt", "format": "json"})
    for qid in ids:
        e = ent["entities"][qid]
        cl = e.get("claims", {})
        human = any(c["mainsnak"].get("datavalue", {}).get("value", {}).get("id") == "Q5" for c in cl.get("P31", []))
        births = [c["mainsnak"].get("datavalue", {}).get("value", {}).get("time", "") for c in cl.get("P569", [])]
        years = {int(m.group(1)) for b in births if (m := re.match(r"[+-]0*(\d+)-", b))}
        if human and any(abs(y - year) <= 1 for y in years):
            return qid, e
    raise LookupError(f"nenhum humano nascido em {year} entre {ids}")


def strip_html(s: str) -> str:
    s = re.sub(r"<[^>]+>", " ", s or "")
    s = re.sub(r"\s+", " ", s)
    return urllib.parse.unquote(s).strip()


def commons_file(title: str) -> dict:
    info = get("https://commons.wikimedia.org/w/api.php", {
        "action": "query", "titles": title, "prop": "imageinfo|categories", "cllimit": "max",
        "iiprop": "url|size|mime|extmetadata", "format": "json"})
    page = next(iter(info["query"]["pages"].values()))
    if "imageinfo" not in page:
        raise LookupError("arquivo inexistente no Commons")
    ii = page["imageinfo"][0]
    meta = {k: v.get("value") for k, v in ii.get("extmetadata", {}).items()}
    parsed = get("https://commons.wikimedia.org/w/api.php", {
        "action": "parse", "page": page["title"], "prop": "text", "format": "json", "formatversion": 2})
    return {
        "title": page["title"],
        "page_url": "https://commons.wikimedia.org/wiki/" + urllib.parse.quote(page["title"].replace(" ", "_")),
        "download_url": ii["url"],  # original em upload.wikimedia.org; a redução é feita aqui
        "original_size": [ii["width"], ii["height"]],
        "mime": ii["mime"],
        "categories": [c["title"].removeprefix("Category:") for c in page.get("categories", [])],
        "meta": meta,
        "page_text": strip_html(parsed["parse"]["text"])[:20000],
    }


def check_file(f: dict, terms: list[str]) -> list[str]:
    problems = []
    m = f["meta"]
    short = (m.get("LicenseShortName") or "").strip()
    lic = (m.get("License") or "").strip()
    if not (LICENSE_OK.match(short) or LICENSE_OK.match(lic)):
        problems.append(f"licença não aceita: {short or lic or 'ausente'}")
    if (m.get("Restrictions") or "").strip() and "personality" not in (m.get("Restrictions") or ""):
        problems.append(f"restrição: {m.get('Restrictions')}")
    haystack = " ".join([f["title"], " ".join(f["categories"]), strip_html(m.get("ImageDescription", "")),
                         strip_html(m.get("ObjectName", "")), f["page_text"][:4000]]).lower()
    if not any(t in haystack for t in terms):
        problems.append("nome da pessoa não aparece na página do arquivo")
    if f["mime"] not in ("image/jpeg", "image/png", "image/tiff", "image/webp", "image/gif"):
        problems.append(f"formato {f['mime']}")
    return problems


def fetch() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    only = set(sys.argv[2:])
    for pid, name, query, year, terms in PEOPLE:
        if only and pid not in only:
            continue
        print(f"{pid}: {query}")
        rec = {"id": pid, "name": name, "checked": date.today().isoformat()}
        try:
            qid, ent = wikidata_person(query, year, QID.get(pid))
            rec["wikidata"] = qid
            p18 = [c["mainsnak"]["datavalue"]["value"] for c in ent.get("claims", {}).get("P18", []) if "datavalue" in c["mainsnak"]]
            candidates = ([FILE_OVERRIDE[pid]] if pid in FILE_OVERRIDE else []) + ["File:" + x for x in p18]
            if not candidates:
                raise LookupError("sem imagem (P18) no Wikidata")
            rec["candidates"] = []
            for title in candidates:
                f = commons_file(title)
                problems = check_file(f, terms)
                rec["candidates"].append({"title": f["title"], "problems": problems})
                print(f"  {f['title']}: {'ok' if not problems else '; '.join(problems)}")
                if not problems:
                    data = get(f["download_url"], binary=True)
                    ext = {"image/png": ".png", "image/webp": ".webp", "image/gif": ".gif", "image/tiff": ".tif"}.get(f["mime"], ".jpg")
                    (CACHE / f"{pid}{ext}").write_bytes(data)
                    f.pop("page_text")
                    rec.update(status="ok", file=f, cached=f"{pid}{ext}")
                    break
            else:
                rec["status"] = "rejected"
        except Exception as e:  # noqa: BLE001
            rec.update(status="missing", error=str(e))
            print(f"  sem retrato: {e}")
        (CACHE / f"{pid}.json").write_text(json.dumps(rec, ensure_ascii=False, indent=1), encoding="utf-8")


# ---------------------------------------------------------------------------
# Tratamento da imagem
# ---------------------------------------------------------------------------
def process() -> None:
    import os
    os.environ.setdefault("U2NET_HOME", str(pathlib.Path(os.environ.get("REMBG_MODELS", "~/.u2net")).expanduser()))
    import cv2
    import numpy as np
    from PIL import Image, ImageFilter, ImageOps
    from rembg import new_session, remove

    IMG.mkdir(exist_ok=True)
    sess_photo = new_session("u2net_human_seg")
    sess_art = new_session("isnet-general-use")
    face_cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    alt_cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_alt2.xml")
    portraits = []
    only = set(sys.argv[2:])
    existing = {p["id"]: p for p in json.loads(CREDITS.read_text(encoding="utf-8"))["portraits"]} if CREDITS.exists() else {}

    for pid, name, query, year, terms in PEOPLE:
        rec_path = CACHE / f"{pid}.json"
        if only and pid not in only and pid in existing:
            portraits.append(existing[pid]); continue
        rec = json.loads(rec_path.read_text(encoding="utf-8")) if rec_path.exists() else {"status": "missing", "error": "não buscado"}
        if rec.get("status") != "ok":
            reason = ("retrato ainda não incluído." if not rec_path.exists() else
                      "nenhum arquivo com licença de domínio público ou Creative Commons foi encontrado no Wikimedia Commons.")
            portraits.append({"id": pid, "name": name, "status": "initials", "reason": reason,
                              "detail": rec.get("error") or "; ".join("; ".join(c["problems"]) for c in rec.get("candidates", []))})
            out = IMG / f"{pid}.webp"
            if out.exists():
                out.unlink()
            print(f"{pid}: iniciais")
            continue
        f = rec["file"]
        src = Image.open(CACHE / rec["cached"])
        src = ImageOps.exif_transpose(src).convert("RGB")
        w, h = src.size
        is_photo = year >= 1840
        rgba = remove(src, session=sess_photo if is_photo else sess_art, post_process_mask=True)
        alpha = rgba.getchannel("A").filter(ImageFilter.GaussianBlur(0.8))

        # Rosto: override manual ou o maior rosto detectado.
        if pid in CROP_OVERRIDE:
            fx, fy, fh = CROP_OVERRIDE[pid]
            cx, cy, face_h = fx * w, fy * h, fh * h
            how = "manual"
        else:
            gray = cv2.cvtColor(np.array(src), cv2.COLOR_RGB2GRAY)
            faces = []
            for casc in (face_cascade, alt_cascade):
                faces = casc.detectMultiScale(gray, scaleFactor=1.08, minNeighbors=6, minSize=(max(40, w // 14), max(40, w // 14)))
                if len(faces):
                    break
            if not len(faces):
                raise SystemExit(f"{pid}: rosto não encontrado; defina CROP_OVERRIDE")
            x, y, fw, fhh = max(faces, key=lambda r: r[2] * r[3])
            cx, cy, face_h = x + fw / 2, y + fhh / 2, fhh * 1.25  # caixa do Haar cobre testa a queixo; 1,25 inclui o cabelo
            how = "detectado"

        # Mesmo enquadramento em todos: rosto com 30% da altura, centro em (50%, 42%).
        S = 800
        scale = (0.30 * S) / face_h
        target_cx, target_cy = S * 0.5, S * 0.42
        gray_img = ImageOps.grayscale(src)
        gray_img = ImageOps.autocontrast(gray_img, cutoff=(1, 1))
        arr = np.asarray(gray_img).astype(np.float32) / 255.0
        clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
        arr = clahe.apply((arr * 255).astype(np.uint8)).astype(np.float32) / 255.0
        arr = 0.5 + (arr - 0.5) * 1.18          # mais contraste
        arr = np.clip(arr, 0, 1) ** 1.05
        gray_img = Image.fromarray((np.clip(arr, 0, 1) * 255).astype(np.uint8))

        nw, nh = max(1, round(w * scale)), max(1, round(h * scale))
        resample = Image.LANCZOS
        g2 = gray_img.resize((nw, nh), resample)
        a2 = alpha.resize((nw, nh), resample)
        ox, oy = round(target_cx - cx * scale), round(target_cy - cy * scale)
        canvas = Image.new("RGB", (S, S), ACCENT)
        fig = Image.merge("RGB", (g2, g2, g2))
        canvas.paste(fig, (ox, oy), a2)
        # Figura cortada pela borda inferior da foto original: estende o busto até o fim do quadro.
        bottom = oy + nh
        if bottom < S:
            strip_a = a2.crop((0, nh - 1, nw, nh)).resize((nw, S - bottom))
            strip_g = fig.crop((0, nh - 1, nw, nh)).resize((nw, S - bottom))
            canvas.paste(strip_g, (ox, bottom), strip_a)
        out = IMG / f"{pid}.webp"
        canvas.save(out, "WEBP", quality=82, method=6)

        m = f["meta"]
        lic = (m.get("LicenseShortName") or m.get("License") or "").strip()
        lic_url = (m.get("LicenseUrl") or "").strip()
        if not lic_url:
            lic_url = "https://commons.wikimedia.org/wiki/Commons:Licensing#Public_domain" if lic.lower().startswith(("public", "pd")) else f["page_url"]
        author = strip_html(m.get("Artist", "")) or "Autor desconhecido"
        portraits.append({
            "id": pid, "name": name, "status": "ok", "file": f"img/{pid}.webp",
            "source_title": f["title"].removeprefix("File:"), "source_url": f["page_url"],
            "author": author, "license": lic, "license_url": lic_url,
            "work": WORKS.get(pid) or strip_html(m.get("ObjectName", "")) or f["title"].removeprefix("File:"),
            "wikidata": rec.get("wikidata"), "face": how,
            "share_alike": "sa" in lic.lower(),
        })
        print(f"{pid}: {out.name} ({how}, {lic})")

    data = {
        "checked": date.today().strftime("%d/%m/%Y"),
        "changes": "Modificações: recorte quadrado no rosto, remoção do fundo, preto e branco com mais contraste, fundo azul #2F5BFF.",
        "font": {"name": "Geist", "author": "The Geist Project Authors (Vercel)", "license": "SIL Open Font License 1.1",
                 "license_url": "https://openfontlicense.org/open-font-license-official-text/",
                 "source_url": "https://github.com/vercel/geist-font"},
        "portraits": portraits,
    }
    for p in portraits:
        if p.get("share_alike"):
            p["changes"] = data["changes"] + " Esta versão modificada é distribuída sob a mesma licença (" + p["license"] + ")."
    CREDITS.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


# Descrição curta da obra (tipo e data), preenchida após conferir cada página do Commons.
WORKS: dict = {}

if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "fetch":
        fetch()
    elif cmd == "process":
        process()
    else:
        sys.exit(__doc__)
