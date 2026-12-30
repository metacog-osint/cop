"""Write site/sitemap.xml: the address of every page a search engine may list. Standard library only.

    python tools/sitemap.py [site]          writes sitemap.xml and prints how many addresses it holds

Runs in build.yml after the brief and the direction pages are drawn, so their days and months are in it. The addresses
have no .html, as Cloudflare Pages serves them. Left out: the 404 page, pages marked noindex, and place.html, which
shows a different place for each query string and so has no address of its own.
"""
import sys
from pathlib import Path
from xml.sax.saxutils import escape

URL = "https://cop.theintelligence.company/"
NO_ADDRESS = ("place.html",)
SKIP = ("vendor/", "data/", "doctrine/")


def address(rel):
    """index.html is its folder, and every other page loses its .html."""
    if rel == "index.html" or rel.endswith("/index.html"):
        return rel[:-len("index.html")]
    return rel[:-len(".html")]


def addresses(site):
    out = []
    for f in Path(site).rglob("*.html"):
        rel = f.relative_to(site).as_posix()
        if rel == "404.html" or rel in NO_ADDRESS or rel.startswith(SKIP):
            continue
        if 'name="robots" content="noindex' in f.read_text(encoding="utf-8"):
            continue
        out.append(URL + address(rel))
    return sorted(out)


def text(urls):
    rows = "".join(f"  <url><loc>{escape(u)}</loc></url>\n" for u in urls)
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{rows}</urlset>\n')


def main(argv=None):
    args = sys.argv[1:] if argv is None else argv
    site = Path(args[0]) if args else Path(__file__).resolve().parents[1] / "site"
    urls = addresses(site)
    (site / "sitemap.xml").write_text(text(urls), encoding="utf-8", newline="\n")
    print(f"sitemap: {len(urls)} addresses")


if __name__ == "__main__":
    main()
