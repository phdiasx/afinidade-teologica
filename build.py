#!/usr/bin/env python3
"""Gera index.html a partir de src/page.html.

1. Embute a fonte EB Garamond (woff2, subconjunto latino) como data: URI,
   para que a página não faça nenhuma requisição externa.
2. Calcula o hash SHA-256 de cada <script> inline e o grava na
   Content-Security-Policy, que assim bloqueia qualquer script não previsto
   e qualquer conexão de rede (default-src 'none').
"""
import base64
import hashlib
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent
SRC = ROOT / "src" / "page.html"
OUT = ROOT / "index.html"
FONTS = [
    ("normal", ROOT / "src" / "fonts" / "eb-garamond-latin.woff2"),
    ("italic", ROOT / "src" / "fonts" / "eb-garamond-italic-latin.woff2"),
]


def font_faces() -> str:
    rules = []
    for style, path in FONTS:
        data = base64.b64encode(path.read_bytes()).decode("ascii")
        rules.append(
            '@font-face{font-family:"EB Garamond";font-style:%s;font-weight:400 800;'
            'font-display:swap;src:url(data:font/woff2;base64,%s) format("woff2");}' % (style, data)
        )
    return "\n".join(rules)


def main() -> None:
    html = SRC.read_text(encoding="utf-8")
    html = html.replace("/*@FONTS@*/", font_faces(), 1)
    scripts = re.findall(r"<script>(.*?)</script>", html, flags=re.S)
    hashes = [
        "'sha256-%s'" % base64.b64encode(hashlib.sha256(s.encode("utf-8")).digest()).decode("ascii")
        for s in scripts
    ]
    html = html.replace("@SCRIPT_HASHES@", " ".join(hashes), 1)
    OUT.write_text(html, encoding="utf-8")
    print(f"{OUT.name}: {OUT.stat().st_size / 1024:.1f} KiB, {len(scripts)} scripts com hash na CSP")


if __name__ == "__main__":
    main()
