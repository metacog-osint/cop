"""data/sources.json: every source COP's picture names, with its licence and the programs that read it.

Joined from each item's `properties.sources[]` (the feeds' own source lists) against config/sources.json. A source
the registry does not know falls back to the name and licence its own feed gives it. The registry's commercial_ok
and basis are a reading of other publishers' terms for a possible paid tier, so they are left out of this public
file. Standard library only.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def lookup(registry, key):
    """The registry entry for a source id: an exact key, else the longest `prefix*` key that covers it."""
    if key in registry:
        return registry[key]
    best = None
    for k, v in registry.items():
        if k.endswith("*") and key.startswith(k[:-1]) and (best is None or len(k) > len(best[0])):
            best = (k, v)
    return best[1] if best else None


def catalog(features, registry, now):
    """{"generated_at", "count", "sources": [{id, name, licence, programs}]} for the items' sources, by id."""
    found = {}
    for f in features:
        p = f.get("properties") or {}
        prog = p.get("cop_program")
        for s in p.get("sources") or []:
            if not isinstance(s, dict):
                continue
            key = s.get("id") or s.get("publisher")
            if not isinstance(key, str):
                continue
            row = found.setdefault(key, {"feed": s, "programs": set()})
            if prog:
                row["programs"].add(prog)
    out = []
    for key in sorted(found):
        feed = found[key]["feed"]
        reg = lookup(registry, key) or {}
        out.append({"id": key,
                    "name": reg.get("name") or feed.get("publisher") or key,
                    "licence": reg.get("licence") or feed.get("licence"),
                    "programs": sorted(found[key]["programs"])})
    return {"generated_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "count": len(out), "sources": out}
