import hashlib
import json
import time
from pathlib import Path

import guard_lib
import lookup
import make
import repair
import small_lookup


ASSETS = Path(__file__).resolve().parents[1] / "assets"


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def plan(spec, out=None):
    nodes, edges = spec["nodes"], spec["edges"]
    ids = [n["id"] for n in nodes]
    pairs = [(e["from"], e["to"]) for e in edges]
    n = len(nodes)
    degree = dict.fromkeys(ids, 0)
    peers = {k: set() for k in ids}
    require(n and len(degree) == n, "relation_nodes_invalid")
    for a, b in pairs:
        require(a in degree and b in degree and a != b, "relation_endpoints_invalid")
        require(b not in peers[a], "relation_pair_conflict")
        peers[a].add(b)
        peers[b].add(a)
        degree[a] += 1
        degree[b] += 1
    stats = {**lookup.probe(nodes, pairs), "edgecount": len(pairs)}
    if out is not None: out.update(stats)
    print("INDEX", json.dumps(stats, ensure_ascii=False), flush=True)
    require(n <= 16 and stats["maxdeg"] <= 12, "relation_out_of_range")
    seen, pending = set(), [ids[0]]
    while pending:
        k = pending.pop()
        seen.add(k)
        pending.extend(peers[k] - seen)
    require(len(seen) == n, "relation_disconnected")
    asset = "idx_small.json" if n <= 6 else "index_all.json" if n <= 9 else "plan_index.json"
    require((ASSETS / asset).is_file(), "relation_index_missing")
    if n == 1:
        record = small_lookup.table().get("1:")
        require(record and record.get("ok") and record.get("grid") == [1, 1], "relation_index_miss")
        return {**stats, "grid": [1, 1], "source": asset, "singleton": True,
                "note": "原表仅存 1×1 网格，位置由唯一格推定。无关系，不适用走线判据。"}
    if n <= 6:
        require(small_lookup.lookup(nodes, pairs), "relation_index_miss")
    if 7 <= n <= 9:
        stats["coarseKey"] = lookup.degseq_key(nodes, pairs)
        if stats["coarseKey"] not in lookup.index_all().get("by_degseq", {}):
            asset = "plan_index.json"
            stats["fallback"] = "relation_coarse_miss"
            require((ASSETS / asset).is_file(), "relation_index_missing")
    decision = lookup.plan(nodes, pairs)
    require(decision["ok"], "relation_index_miss")
    return {**stats, "source": asset, "grid": decision.get("grid"), "tall": decision.get("tall"),
            "note": "查表后仍按实际连线精修。结构和度数不表示法律地位。"}


def ports(layout, edges):
    groups = {}
    require(len(layout["skel"]) == len(edges), "relation_edge_missing")
    for e, path in zip(edges, layout["skel"]):
        require(len(path) > 1, "relation_empty_path")
        for key, (x, y) in (("from", path[0]), ("to", path[-1])):
            node = e[key]
            l, t, w, h = layout["rects"][node]
            if abs(x-l) < .1 or abs(x-l-w) < .1:
                side, offset, cap = ("L" if abs(x-l) < .1 else "R"), y-t, 2 if h > 48 else 1
                require(0 < offset < h, "relation_wrong_port")
            else:
                side, offset, cap = ("T" if abs(y-t) < .1 else "B"), x-l, 4
                require((abs(y-t) < .1 or abs(y-t-h) < .1) and 0 < offset < w, "relation_wrong_port")
            used = groups.setdefault((node, side), [])
            require(len(used) < cap, "relation_port_capacity")
            require(all(abs(offset-p) >= 25.99 for p in used), "relation_port_gap")
            used.append(offset)
    return sum(map(len, groups.values()))


def draw(spec, layout):
    path = Path(".candidate.svg")
    issues = make.render_svg(spec, spec["nodes"], spec["edges"], set(), set(), layout, str(path))
    svg = path.read_text("utf8")
    flag = ' data-viz-single="1"' if not spec["edges"] else ""
    data = svg.replace("<svg ", '<svg data-viz-style="奇川风"' + flag + " ", 1).encode("utf8")
    path.write_bytes(data)
    ok, rows = guard_lib.check(str(path))
    if any(row["name"].startswith("relation_guard_") for row in rows):
        raise ValueError(rows[-1]["name"])
    try:
        count = ports(layout, spec["edges"])
    except ValueError as error:
        count = 0
        issues.append(str(error))
    if issues:
        rows.append(dict(name="layout", ok=False, msg="；".join(issues)))
    return dict(layout=layout, data=data, checks=rows, passed=ok and not issues, ports=count,
                cross=repair.crossings(rows), score=repair.key(rows, layout))


def improve(spec, original, history, deadline):
    if original["passed"] or not spec["edges"]:
        return original
    best = original
    print("REPAIR", repair.fails(best["checks"]), flush=True)
    start = time.monotonic()
    for tier, choices in repair.tiers(spec["nodes"], spec["edges"], original["layout"]):
        row = dict(tier=tier, attempted=0, skippedCross=0, reasons=repair.fails(best["checks"]))
        history.append(row)
        for candidate in choices:
            if time.monotonic() >= deadline:
                row["timeout"] = True
                break
            got = draw(spec, candidate)
            row["attempted"] += 1
            if got["cross"] > original["cross"]:
                row["skippedCross"] += 1
                continue
            if got["score"] < best["score"]:
                best = got
            if best["passed"]:
                break
        row.update(budgetMs=max(0,round((deadline-start)*1000)), elapsedMs=round(1000*(time.monotonic()-start)), remaining=repair.fails(best["checks"]),
                   cross=best["cross"])
        print(tier, json.dumps(row, ensure_ascii=False), flush=True)
        if best["passed"] or row.get("timeout"):
            break
        start = time.monotonic()
    return best


def run():
    start = time.monotonic()
    spec = json.loads(Path("relation.json").read_text("utf8"))
    result = dict(repairs=[], passed=False, index={})
    try:
        result["input"] = spec
        info = result["index"] = plan(spec, result["index"])
        if spec.get("planOnly"):
            return
        nodes, edges = spec["nodes"], spec["edges"]
        slug = make.safe_slug(spec.get("slug") or "relation")
        cached = Path("layout.json").exists()
        if cached:
            saved = json.loads(Path("layout.json").read_text("utf8"))
        print("SOLVE", info["source"], flush=True)
        if info.get("singleton"):
            h = 78 if sum(map(len, make.node_lines(nodes[0], 140))) > 2 else 48
            layout = saved if cached else dict(grid=[1, 1], node=[140, h], rects={nodes[0]["id"]: [0, 0, 140, h]}, skel=[])
        else:
            layout = make.get_layout(nodes, edges, ".", False)
            info.update(actualSource=layout.get("src"), tall=layout.get("tall"), grid=layout.get("grid"))
        print("GUARD", flush=True)
        if cached:
            cached = saved == layout
        original = draw(spec, layout)
        result.update(initial=original["checks"], initialCross=original["cross"],
                      initialSha256=hashlib.sha256(original["data"]).hexdigest())
        best = improve(spec, original, result["repairs"], start + spec["seconds"] - 1)
        if not original["passed"]:
            best = draw(spec, best["layout"])
            if "key" in layout:
                best["layout"]["key"] = layout["key"]
        require(best["cross"] <= original["cross"], "relation_cross_increased")
        name = slug + (".svg" if best["passed"] else "-draft.svg")
        Path(name).write_bytes(best["data"])
        result.update(checks=best["checks"], cross=best["cross"], passed=best["passed"],
                      cacheHit=cached, ports=best["ports"], svg=name,
                      sha256=hashlib.sha256(best["data"]).hexdigest(), grid=best["layout"]["grid"])
        if not best["passed"]:
            result["error"] = "relation_draft_only"
        else:
            Path("layout.json").write_text(json.dumps(best["layout"], ensure_ascii=False), encoding="utf8")
    except (ValueError, OSError) as exc:
        code = str(exc)
        result["error"] = code if code.startswith("relation_") else "relation_solver_failed"
        print(result["error"], flush=True)
        raise
    finally:
        result["elapsedMs"] = round((time.monotonic() - start) * 1000)
        Path("report.json").write_text(json.dumps(result, ensure_ascii=False), encoding="utf8")
