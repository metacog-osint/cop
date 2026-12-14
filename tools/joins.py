"""COP's named-join register (config/joins.json) and the runner that runs a join by its id.

A join is one entry in the register: its id and version, the inputs it reads, how it places items (place_key: cell,
country, sea, area or entity, or time for a join that reads items by their hours alone), its windows in hours, which
inputs are signals and which only context (rules), how many signals a reading needs (needs), its base-rate window
(base_rate_days), the wording of each reading (reading) and its publish switch (published). The module the entry
names holds the join's detailed rules and reads these values from the register, so the register is where a join's
identity, windows and wording are stated once. Places by country come from the shared matcher (tools/meet.py,
places_of).

Every join still writes through tools/gate.py: the register adds no way round the gate's checks on inputs, citations
and the publish switch.

    python tools/joins.py list                      # the joins, their place keys and publish switches
    python tools/joins.py --check                   # the register is well formed and each module agrees with it
    python tools/joins.py run three-signal -- --snapshot site/data/today.geojson --publish site/data

Standard-library Python only.
"""

import argparse
import importlib
import json
import sys
from functools import lru_cache
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import gate  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
REGISTER = ROOT / "config" / "joins.json"
FORMAT = "cop-joins/1"
PLACE_KEYS = ("cell", "country", "sea", "area", "entity", "time")
RULE_KINDS = ("signal", "context", "condition", "subject")
NEEDS = ("all", "first")
REQUIRED = ("id", "version", "published", "inputs", "module", "place_key", "rules", "needs", "base_rate_days")
IDENTITY = ("id", "version", "published", "inputs")


@lru_cache(maxsize=None)
def _read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def register(path=REGISTER):
    """The register document."""
    return _read(str(path))


def entries(path=REGISTER):
    return list(register(path).get("joins") or [])


def entry(join_id, path=REGISTER):
    """The register entry for one join, or KeyError."""
    for e in entries(path):
        if e.get("id") == join_id:
            return e
    raise KeyError(f"no join {join_id!r} in {Path(path).name}")


def join_block(join_id, path=REGISTER):
    """The join block a module hands to gate.write: id, version, published, inputs, and the rule text if any."""
    e = entry(join_id, path)
    block = {k: e[k] for k in IDENTITY}
    block["inputs"] = list(block["inputs"])
    if "rule" in e:
        block["rule"] = e["rule"]
    return block


def problems(doc=None):
    """What is wrong with the register, as sentences (empty when it is well formed)."""
    doc = register() if doc is None else doc
    out = []
    if doc.get("format") != FORMAT:
        out.append(f"format is {doc.get('format')!r}, not {FORMAT!r}")
    known = gate.programs()
    seen = set()
    for i, e in enumerate(doc.get("joins") or []):
        name = e.get("id") or f"entry {i}"
        for k in REQUIRED:
            if k not in e:
                out.append(f"{name}: no {k}")
        if name in seen:
            out.append(f"{name}: listed twice")
        seen.add(name)
        if not isinstance(e.get("published"), bool):
            out.append(f"{name}: published must be true or false")
        if e.get("place_key") not in PLACE_KEYS:
            out.append(f"{name}: place_key {e.get('place_key')!r} is not one of {', '.join(PLACE_KEYS)}")
        if e.get("needs") not in NEEDS:
            out.append(f"{name}: needs {e.get('needs')!r} is not one of {', '.join(NEEDS)}")
        days = e.get("base_rate_days")
        if days is not None and not (isinstance(days, int) and not isinstance(days, bool) and days > 0):
            out.append(f"{name}: base_rate_days must be a whole number of days or null")
        windows = e.get("window_hours")
        values = windows.values() if isinstance(windows, dict) else [] if windows is None else [windows]
        if any(not isinstance(v, (int, float)) or isinstance(v, bool) or v <= 0 for v in values):
            out.append(f"{name}: window_hours must be hours, or named windows in hours")
        inputs = [str(x) for x in e.get("inputs") or []]
        for x in inputs:
            if x.partition(":")[0] not in known:
                out.append(f"{name}: input {x} is not a COP program")
        for role, r in (e.get("rules") or {}).items():
            if r.get("rule") not in RULE_KINDS:
                out.append(f"{name}: rule for {role} is {r.get('rule')!r}, not one of {', '.join(RULE_KINDS)}")
            src = str(r.get("input") or "")
            if src not in inputs and not any(x.startswith(src + ":") for x in inputs):
                out.append(f"{name}: {role} reads {src or 'nothing'}, which is not among its inputs")
        if e.get("published") and e.get("place_key") == "area" and not e.get("places"):
            out.append(f"{name}: an area join lists its places")
        if e.get("published") and not e.get("reading"):
            out.append(f"{name}: a published join states the wording of each reading")
        mcp = e.get("mcp")
        if mcp is not None and not (isinstance(mcp, dict) and mcp.get("tool") and mcp.get("place_arg")):
            out.append(f"{name}: mcp names its tool and place argument, or is null")
    return out


def module(join_id):
    return importlib.import_module(entry(join_id)["module"])


def disagreements():
    """Where a join's module does not state what the register says (its JOIN block)."""
    out = []
    for e in entries():
        mod = module(e["id"])
        if getattr(mod, "JOIN", None) != join_block(e["id"]):
            out.append(f"{e['id']}: {e['module']}.JOIN differs from the register")
    return out


def run(join_id, argv=()):
    """Run one join by id: its module's main with these arguments. The module writes through gate.write."""
    return module(join_id).main(list(argv))


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv[:1] == ["run"]:
        if len(argv) < 2:
            raise SystemExit("usage: joins.py run <id> [-- module arguments]")
        rest = argv[2:]
        return run(argv[1], rest[1:] if rest[:1] == ["--"] else rest)
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("what", nargs="?", choices=("list",), help="list the joins")
    ap.add_argument("--check", action="store_true", help="fail if the register or a module disagrees with it")
    a = ap.parse_args(argv)
    if a.check:
        found = problems() + disagreements()
        for p in found:
            print(f"JOINS: {p}")
        if not found:
            print(f"joins: {len(entries())} joins in {REGISTER.name}, each module agrees with the register")
        return 1 if found else 0
    if a.what == "list":
        for e in entries():
            print(f"{e['id']} {e['version']}  place {e['place_key']}  needs {e['needs']}  "
                  f"{'published' if e['published'] else 'not published'}  ({e['module']}.py)")
        return 0
    ap.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
