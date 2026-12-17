#!/usr/bin/env python3
"""Gera index.html e creditos.html a partir de src/.

1. Injeta src/base.css nas duas páginas (a fonte Geist fica em fonts/, mesmo domínio).
2. Injeta no config o mapa id -> img/<id>.webp dos retratos aprovados em src/credits.json.
3. Calcula o SHA-256 de cada <script> inline e grava na Content-Security-Policy:
   só esses scripts rodam, e default-src 'none' impede conexões a outros domínios.
4. Gera creditos.html (sem nenhum script) com autor, licença e fonte de cada retrato.
"""
import base64
import hashlib
import html
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent
SRC = ROOT / "src"
BASE_CSS = (SRC / "base.css").read_text(encoding="utf-8")
CREDITS = json.loads((SRC / "credits.json").read_text(encoding="utf-8"))
FOOTER = ('<footer class="foot" id="site-foot"><div class="wrap foot__in">'
          '<p>Feito por <strong>Paulo Henrique Dias</strong></p>'
          '<span class="tag">Em desenvolvimento</span></div></footer>')


def photo_map() -> dict:
    out = {}
    for p in CREDITS["portraits"]:
        if p.get("status") != "ok":
            continue
        f = ROOT / p["file"]
        if not f.is_file():
            sys.exit(f"retrato ausente: {p['file']}")
        out[p["id"]] = p["file"]
    return out


def build_index() -> None:
    page = (SRC / "page.html").read_text(encoding="utf-8")
    page = page.replace("/*@BASE_CSS@*/", BASE_CSS, 1)
    page = page.replace("<!--@FOOTER@-->", FOOTER, 1)
    photos = json.dumps(photo_map(), ensure_ascii=False, separators=(",", ":"))
    if "photos: {} /*@PHOTOS@*/" not in page:
        sys.exit("marcador @PHOTOS@ não encontrado")
    page = page.replace("photos: {} /*@PHOTOS@*/", "photos: " + photos, 1)
    scripts = re.findall(r"<script>(.*?)</script>", page, flags=re.S)
    hashes = " ".join(
        "'sha256-%s'" % base64.b64encode(hashlib.sha256(s.encode("utf-8")).digest()).decode("ascii")
        for s in scripts
    )
    page = page.replace("@SCRIPT_HASHES@", hashes, 1)
    (ROOT / "index.html").write_text(page, encoding="utf-8")
    print(f"index.html: {len(page) / 1024:.1f} KiB, {len(scripts)} scripts na CSP, {len(json.loads(photos))} retratos")


def esc(s: str) -> str:
    return html.escape(s, quote=True)


def build_credits() -> None:
    rows = []
    for p in CREDITS["portraits"]:
        name = esc(p["name"])
        if p.get("status") == "ok":
            mods = esc(p.get("changes", CREDITS["changes"]))
            work = esc(p["work"])
            rows.append(
                f'<li class="c"><img src="{esc(p["file"])}" width="800" height="800" alt="" loading="lazy" decoding="async">'
                f'<div><h2>{name}</h2>'
                f'<p>{work}. Autor: {esc(p["author"])}.</p>'
                f'<p>Licença: <a href="{esc(p["license_url"])}">{esc(p["license"])}</a>. '
                f'Fonte: <a href="{esc(p["source_url"])}">{esc(p["source_title"])}</a>.</p>'
                f'<p class="muted">{mods}</p></div></li>'
            )
        else:
            initials = "".join(w[0] for w in re.sub(r"\(.*?\)", "", p["name"]).split() if w[0].isupper())
            initials = (initials[0] + initials[-1]) if len(initials) > 1 else initials
            rows.append(
                f'<li class="c"><span class="ini" aria-hidden="true">{esc(initials)}</span>'
                f'<div><h2>{name}</h2><p>Sem retrato: {esc(p["reason"])}</p></div></li>'
            )
    font = CREDITS["font"]
    n_ok = sum(1 for p in CREDITS["portraits"] if p.get("status") == "ok")
    if n_ok:
        lead = (f"Retratos do Wikimedia Commons, em domínio público ou Creative Commons, verificados em {esc(CREDITS['checked'])}. "
                "Todos foram recortados, convertidos para preto e branco e postos sobre fundo azul.")
    else:
        lead = "Os retratos ainda não foram incluídos. Por enquanto, cada teólogo aparece com as iniciais do nome."
    doc = f"""<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<title>Créditos · Afinidade teológica</title>
<link rel="icon" href="favicon-48.png" sizes="48x48" type="image/png">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<style>
{BASE_CSS}
.credits {{ padding: 32px 0 96px; max-width: 760px; }}
.credits h1 {{ font-size: clamp(2.5rem, 9vw, 4rem); letter-spacing: -.04em; line-height: 1.05; margin: 0 0 16px; }}
.credits .lead {{ color: var(--muted); margin: 0 0 48px; }}
.list {{ list-style: none; margin: 0; padding: 0; display: grid; gap: 36px; }}
.c {{ display: grid; grid-template-columns: 72px 1fr; gap: 20px; align-items: start; }}
.c img, .c .ini {{ width: 72px; height: 72px; border-radius: 50%; display: grid; place-items: center; background: var(--accent); }}
.c .ini {{ background: var(--surface); color: var(--text); border: 3px solid var(--accent); font-weight: 700; font-size: 1.5rem; }}
.c h2 {{ font-size: 1.25rem; font-weight: 600; margin: 0 0 6px; letter-spacing: -.01em; }}
.c p {{ margin: 0 0 6px; overflow-wrap: anywhere; }}
.muted {{ color: var(--muted); }}
.font {{ margin-top: 64px; }}
.font h2 {{ font-size: 1.5rem; margin: 0 0 12px; }}
</style>
</head>
<body>
<header class="top"><div class="wrap top__in"><a class="brand" href="./">Afinidade teológica</a></div></header>
<main class="wrap credits">
<h1>Créditos</h1>
<p class="lead">{lead}</p>
<ul class="list">
{chr(10).join(rows)}
</ul>
<section class="font">
<h2>Fonte tipográfica</h2>
<p>{esc(font["name"])}, de {esc(font["author"])}. Licença: <a href="{esc(font["license_url"])}">{esc(font["license"])}</a>. Fonte: <a href="{esc(font["source_url"])}">{esc(font["source_url"])}</a>.</p>
</section>
<p style="margin-top:48px"><a href="./">Voltar ao teste</a></p>
</main>
{FOOTER}
</body>
</html>
"""
    (ROOT / "creditos.html").write_text(doc, encoding="utf-8")
    ok = sum(1 for p in CREDITS["portraits"] if p.get("status") == "ok")
    print(f"creditos.html: {ok} retratos, {len(CREDITS['portraits']) - ok} com iniciais")


if __name__ == "__main__":
    build_index()
    build_credits()
