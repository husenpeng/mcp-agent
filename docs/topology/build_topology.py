#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Tomato Harness 研发视角拓扑生成器。

唯一人工维护源：docs/topology/manifest.json
事实来源（只读）：
  - packages/*/*/package.json、plugins/*/package.json、apps/*/package.json
  - packages/bundle/*/cordis.patch.yml            (profile 组合行)
  - docs/tool-catalog.zh.md                      (模型可见工具)
  - docs/event-producer-consumer.zh.md           (事件矩阵)
  - docs/capability-seams.md                     (ctx 服务与提供方)

用法：
  python3 docs/topology/build_topology.py            # 生成 topology.html
  python3 docs/topology/build_topology.py --check    # 覆盖率 + 漂移校验（CI 门禁）
  python3 docs/topology/build_topology.py --stats    # 打印统计

门禁（--check 退出码非 0 即失败）：
  1. 引用存在：manifest 里的包 / 工具 / ctx 服务 / 事件必须真的存在于仓库。
  2. 无孤儿：profile 组合行、工具、事件、ctx 服务都必须至少归属一个功能。
  3. 零漂移：重新生成的内存产物与磁盘 topology.html 逐字相等。
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))          # docs/topology -> repo root
MANIFEST = os.path.join(HERE, "manifest.json")
OUTPUT = os.path.join(HERE, "topology.html")

PACKAGE_DIRS = ("packages/*/*", "plugins/*", "apps/*")
BUNDLE_GLOB_DIR = os.path.join(ROOT, "packages", "bundle")

DOC_TOOL_CATALOG = os.path.join(ROOT, "docs", "tool-catalog.zh.md")
DOC_EVENT_MATRIX = os.path.join(ROOT, "docs", "event-producer-consumer.zh.md")
DOC_SEAMS = os.path.join(ROOT, "docs", "capability-seams.md")

DRAWER_WIDTH = 560


# --------------------------------------------------------------------------- #
# 事实采集
# --------------------------------------------------------------------------- #
def read_text(path: str) -> str:
    with open(path, "r", encoding="utf-8") as fh:
        return fh.read()


def collect_packages() -> dict:
    """npm 包名 -> 元信息。"""
    out: dict = {}
    for pattern in PACKAGE_DIRS:
        for pkgjson in sorted(_glob(os.path.join(ROOT, pattern, "package.json"))):
            try:
                meta = json.loads(read_text(pkgjson))
            except Exception:
                continue
            name = meta.get("name")
            if not name:
                continue
            rel = os.path.dirname(os.path.relpath(pkgjson, ROOT))
            tomato = meta.get("tomato") or {}
            readme = os.path.join(ROOT, rel, "README.zh.md")
            out[name] = {
                "name": name,
                "short": name.replace("@tomato/", ""),
                "path": rel,
                "family": rel.split(os.sep)[1] if rel.startswith("packages") else
                          (rel.split(os.sep)[1] if rel.startswith(("plugins", "apps")) else ""),
                "kind": ("package" if rel.startswith("packages") else
                         "plugin" if rel.startswith("plugins") else "app"),
                "desc": (meta.get("description") or "").strip(),
                "tomato": sorted(tomato.keys()),
                "client": bool(tomato.get("client")),
                "bundle": bool(tomato.get("bundle")),
                "readme": rel + "/README.zh.md" if os.path.exists(readme) else "",
            }
    # vendor 包（@tomato/cordis 等）在 workspace 之外构建
    for pkgjson in sorted(_glob(os.path.join(ROOT, "vendor", "*", "package.json"))):
        try:
            meta = json.loads(read_text(pkgjson))
        except Exception:
            continue
        name = meta.get("name")
        if not name:
            continue
        rel = os.path.dirname(os.path.relpath(pkgjson, ROOT))
        out.setdefault(name, {
            "name": name, "short": name.replace("@tomato/", ""), "path": rel,
            "family": "vendor", "kind": "vendor",
            "desc": (meta.get("description") or "").strip(),
            "tomato": [], "client": False, "bundle": False, "readme": "",
        })
    return out


def _glob(pattern: str):
    import glob as _g
    return _g.glob(pattern)


def collect_tools() -> list:
    """tool-catalog.zh.md -> [{pkg,name,desc}]，同一个 name 可能出现在不同包里。"""
    tools = []
    pkg = ""
    lines = read_text(DOC_TOOL_CATALOG).splitlines()
    for i, line in enumerate(lines):
        head_pkg = re.match(r"^##\s+`(@[^`]+)`", line)
        if head_pkg:
            pkg = head_pkg.group(1)
            continue
        head_tool = re.match(r"^###\s+`([^`]+)`", line)
        if head_tool:
            desc = ""
            for j in range(i + 1, min(i + 14, len(lines))):
                candidate = lines[j].strip()
                if candidate and not candidate.startswith(("#", "```")):
                    desc = candidate.lstrip("-").strip()
                    break
            tools.append({"pkg": pkg, "name": head_tool.group(1), "desc": desc[:400]})
    return tools


def collect_events() -> list:
    """event-producer-consumer.zh.md -> [{name,mode,producers:[plugin id]}]。"""
    events = []
    for line in read_text(DOC_EVENT_MATRIX).splitlines():
        row = re.match(r"^\|\s*`([^`]+)`\s*\|\s*`?([a-z]+)`?\s*\|", line)
        if not row:
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        producer_cell = cells[3] if len(cells) > 3 else ""
        consumers_cell = cells[4] if len(cells) > 4 else ""
        producers = re.findall(r"\[`([^`]+)`\]\([^)]*\)\s*\(`?[a-z.]+`?\)", producer_cell)
        producers += re.findall(r"(?<!\])`([a-z0-9][a-z0-9/.-]*)`\s*\(`?[a-z.]+`?\)", producer_cell)
        consumers = re.findall(r"\[`([^`]+)`\]\([^)]*\)", consumers_cell)
        consumers += re.findall(r"(?<!\])`([a-z0-9][a-z0-9/.-]*)`", consumers_cell)
        events.append({
            "name": row.group(1),
            "mode": row.group(2),
            "producers": sorted(set(producers)),
            "consumers": sorted(set(consumers)),
        })
    return events


def collect_seams() -> dict:
    """capability-seams.md -> ctx key -> {purpose, providers:[短包名], consumers:[短包名]}。

    图中边语义：`pkg_x --> svc_y` 是提供方，`svc_y --> pkg_z` 是直接消费方，
    虚线 `-. 原因 .->` 是事件门控的消费方。
    """
    txt = read_text(DOC_SEAMS)
    services: dict = {}
    for m in re.finditer(r'svc_([A-Za-z0-9_]+)\[\"(ctx\.[^<\"]*)(?:<br/>([^\"]*))?\"\]', txt):
        services[m.group(2).strip()] = {"purpose": (m.group(3) or "").strip(),
                                        "providers": [], "consumers": []}
    label_of: dict = {}
    for m in re.finditer(r'pkg_([A-Za-z0-9_]+)\[\"([^\"]+)\"\]', txt):
        label_of[m.group(1)] = m.group(2)
    label_to_key = {}
    for m in re.finditer(r'svc_([A-Za-z0-9_]+)\[\"(ctx\.[^<\"]*)', txt):
        label_to_key[m.group(1)] = m.group(2).strip()

    for m in re.finditer(r'^\s*pkg_([A-Za-z0-9_]+)\s*-->\s*svc_([A-Za-z0-9_]+)', txt, re.M):
        key = label_to_key.get(m.group(2))
        if key:
            services[key]["providers"].append(label_of.get(m.group(1), m.group(1)))
    for m in re.finditer(r'^\s*svc_([A-Za-z0-9_]+)\s*(?:-->|-\.\s*[^.]+?\.->)\s*pkg_([A-Za-z0-9_]+)', txt, re.M):
        key = label_to_key.get(m.group(1))
        if key:
            services[key]["consumers"].append(label_of.get(m.group(2), m.group(2)))

    for svc in services.values():
        svc["providers"] = sorted(set(svc["providers"]))
        svc["consumers"] = sorted(set(svc["consumers"]))
    return services


def collect_bundles() -> list:
    """packages/bundle/*/cordis.patch.yml -> [{name,package,rows,presets}]。"""
    bundles = []
    for patch in sorted(_glob(os.path.join(BUNDLE_GLOB_DIR, "*", "cordis.patch.yml"))):
        rel = os.path.relpath(patch, ROOT)
        bundle_dir = os.path.dirname(rel)
        try:
            meta = json.loads(read_text(os.path.join(ROOT, bundle_dir, "package.json")))
        except Exception:
            meta = {}
        rows = len(re.findall(r"^\s*-\s+id:", read_text(patch), re.M))
        presets = [os.path.basename(p)[:-4] for p in sorted(_glob(os.path.join(BUNDLE_GLOB_DIR, os.path.basename(bundle_dir), "presets", "*.yml")))]
        bundles.append({
            "name": meta.get("name", bundle_dir),
            "dir": bundle_dir,
            "desc": (meta.get("description") or "").strip(),
            "rows": rows,
            "presets": presets,
            "profile": bool((meta.get("tomato") or {}).get("profile")),
            "patchRel": rel,
        })
    return bundles


def collect_composition_rows() -> list:
    """profile 组合行：bundle 目录 -> [(id, packageName)]。"""
    rows = {}
    for patch in sorted(_glob(os.path.join(BUNDLE_GLOB_DIR, "*", "cordis.patch.yml"))):
        rows[os.path.basename(os.path.dirname(patch))] = _parse_rows(read_text(patch))
    return rows


def _parse_rows(txt: str) -> list:
    out = []
    current_id = None
    for line in txt.splitlines():
        m_id = re.match(r"^\s*-\s+id:\s*([A-Za-z0-9_.@/-]+)", line)
        if m_id:
            if current_id:
                out.append(current_id)
            current_id = [m_id.group(1), ""]
            continue
        m_name = re.match(r"^\s+name:\s*['\"]?([^'\"\n]+)['\"]?", line)
        if m_name and current_id and not current_id[1]:
            current_id[1] = m_name.group(1).strip()
    if current_id:
        out.append(current_id)
    return [tuple(r) for r in out]


# --------------------------------------------------------------------------- #
# 校验与派生
# --------------------------------------------------------------------------- #
class Gate:
    def __init__(self):
        self.errors: list = []
        self.notes: list = []

    def fail(self, msg: str):
        self.errors.append(msg)

    def note(self, msg: str):
        self.notes.append(msg)

    @property
    def ok(self) -> bool:
        return not self.errors


def build(manifest: dict, packages: dict, tools: list, events: list, seams: dict,
          bundles: list, composition: dict, gate: Gate) -> dict:
    cmap = manifest.get("meta") or {}
    tool_index = {(t["pkg"], t["name"]): t for t in tools}
    tools_by_name: dict = {}
    for t in tools:
        tools_by_name.setdefault(t["name"], []).append(t)
    event_index = {e["name"]: e for e in events}
    ignore = manifest.get("ignore") or {}

    domains = sorted(manifest["domains"], key=lambda d: int(re.sub(r"\D", "", d["id"]) or 0))
    features = sorted(manifest["features"], key=lambda f: _fkey(f["id"]))
    domain_ids = {d["id"] for d in domains}

    # --- 引用存在性 ---
    used_packages: dict = {}
    used_tools: dict = {}
    used_events: dict = {}
    used_seams: dict = {}

    for feat in features:
        if feat["domain"] not in domain_ids:
            gate.fail(f"功能 {feat['id']} 指向未知能力域 {feat['domain']}")
        for name in feat.get("packages", []):
            if name not in packages:
                gate.fail(f"功能 {feat['id']} 引用了不存在的包：{name}")
                continue
            used_packages.setdefault(name, feat["id"])
        for tool_id in feat.get("tools", []):
            pkg, _, tname = tool_id.partition("::")
            if (pkg, tname) not in tool_index:
                gate.fail(f"功能 {feat['id']} 引用了不存在的工具：{tool_id}")
                continue
            used_tools.setdefault((pkg, tname), feat["id"])
        for ev in feat.get("events", []):
            if ev not in event_index:
                gate.fail(f"功能 {feat['id']} 引用了不存在的会话/运行事件：{ev}")
                continue
            used_events.setdefault(ev, feat["id"])
        for key in feat.get("seams", []):
            if key not in seams:
                gate.fail(f"功能 {feat['id']} 引用了不存在的 ctx 服务：{key}")
                continue
            used_seams.setdefault(key, feat["id"])

    # --- 孤儿检查：profile 组合行 ---
    orphan_rows = []
    for bundle_name, rows in composition.items():
        for row_id, pkg_name in rows:
            if not pkg_name or pkg_name in (ignore.get("packages") or []):
                continue
            if pkg_name not in packages:
                continue  # 别名模块（@tomato/plugin-manager/tools 等）已按包解析
            if pkg_name not in used_packages:
                orphan_rows.append(f"{bundle_name}:{row_id} -> {pkg_name}")
    if orphan_rows:
        gate.fail("profile 组合行未归属任何功能（孤儿插件）：\n    " + "\n    ".join(orphan_rows))

    # --- 孤儿检查：仓库内所有包 ---
    unassigned = sorted(
        n for n in packages
        if n not in used_packages and n not in (ignore.get("packages") or [])
    )
    if unassigned:
        gate.fail("仓库内的包未归属任何功能（孤儿包）：" + ", ".join(unassigned))

    # --- 孤儿检查：工具 ---
    orphan_tools = [f"{p}::{n}" for (p, n) in tool_index if (p, n) not in used_tools]
    if orphan_tools:
        gate.fail("工具未归属任何功能（孤儿工具）：" + ", ".join(sorted(orphan_tools)))

    # --- 孤儿检查：事件 ---
    orphan_events = [e for e in event_index if e not in used_events]
    if orphan_events:
        gate.fail("事件未归属任何功能（孤儿事件）：" + ", ".join(sorted(orphan_events)))

    # --- 孤儿检查：ctx 服务 ---
    orphan_seams = [k for k in seams if k not in used_seams and k not in (ignore.get("seams") or [])]
    if orphan_seams:
        gate.fail("ctx 服务未归属任何功能（孤儿契约）：" + ", ".join(sorted(orphan_seams)))

    # --- 契约节点派生：工具 + ctx 服务 + 事件（产出方） ---
    plugin_id_to_pkg = {}
    for _, rows in composition.items():
        for row_id, pkg_name in rows:
            if pkg_name and pkg_name in packages:
                plugin_id_to_pkg.setdefault(row_id, pkg_name)

    contracts: dict = {}
    package_contracts: dict = {}

    def add_contract(cid, kind, label, purpose, owner_pkg):
        node = contracts.get(cid)
        if node is None:
            node = contracts[cid] = {"id": cid, "kind": kind, "label": label,
                                     "purpose": purpose, "owner": owner_pkg, "features": []}
        package_contracts.setdefault(owner_pkg, []).append(cid)
        for feat in features:
            if _feat_owns(feat, cid):
                if feat["id"] not in node["features"]:
                    node["features"].append(feat["id"])

    for tool in tools:
        cid = f"tool:{tool['pkg']}::{tool['name']}"
        add_contract(cid, "tool", tool["name"], tool["desc"], tool["pkg"])
    for key, svc in seams.items():
        providers = svc.get("providers") or svc.get("owners") or []
        owner = _resolve_owner(providers, packages)
        node_id = f"ctx:{key}"
        add_contract(node_id, "ctx", key, svc["purpose"], owner or "")
        entry = contracts[node_id]
        entry["providers"] = [n for n in (_resolve_all(providers, packages))][:6]
        entry["consumers"] = len(svc.get("consumers") or [])
    def _owner_of(pid: str) -> str:
        if pid in plugin_id_to_pkg:
            return plugin_id_to_pkg[pid]
        for cand in ("@tomato/" + pid, "@tomato/experimental-" + pid):
            if cand in packages:
                return cand
        return _resolve_one(pid, packages)

    for ev in events:
        owner = ""
        for pid in ev["producers"]:
            owner = _owner_of(pid)
            if owner:
                break
        add_contract(f"event:{ev['name']}", "event", ev["name"],
                     f"{ev['mode']} · {len(ev['consumers'])} 个消费方", owner or "")

    # --- 组装输出数据 ---
    pkg_out = []
    for name, meta in packages.items():
        if name not in used_packages:
            continue
        entry = dict(meta)
        entry["contracts"] = sorted(set(package_contracts.get(name, [])))
        entry["featureIds"] = sorted({f["id"] for f in features if name in f.get("packages", [])},
                                     key=_fkey)
        entry["mounts"] = [
            {"bundle": bundle, "id": row_id}
            for bundle, rows in composition.items()
            for row_id, pkg_name in rows
            if pkg_name == name
        ]
        entry["groupLabel"], entry["rank"] = _group_label(entry)
        pkg_out.append(entry)
    pkg_out.sort(key=lambda p: (p["rank"], p["groupLabel"], p["short"]))
    pkg_names = {p["name"] for p in pkg_out}

    feat_out = []
    for feat in features:
        pkgs = [n for n in feat.get("packages", []) if n in packages]
        if not pkgs:
            gate.fail(f"功能 {feat['id']} 没有任何有效插件")
        feat_out.append({
            "id": feat["id"],
            "domain": feat["domain"],
            "name": feat["name"],
            "summary": feat.get("summary", ""),
            "packages": pkgs,
            "tools": feat.get("tools", []),
            "seams": feat.get("seams", []),
            "events": feat.get("events", []),
            "docs": feat.get("docs", []),
            "layer": feat.get("layer", ""),
        })

    dom_out = []
    for dom in domains:
        children = [f["id"] for f in feat_out if f["domain"] == dom["id"]]
        if not children:
            gate.fail(f"能力域 {dom['id']} 没有任何功能")
        dom_out.append({
            "id": dom["id"], "group": dom["group"], "name": dom["name"],
            "summary": dom.get("summary", ""), "features": children,
        })

    contract_out = [c for c in contracts.values() if c["owner"] in pkg_names or not c["owner"]]
    for c in contract_out:
        c["features"] = sorted(c["features"], key=_fkey)

    used_contract_ids = set()
    for feat in feat_out:
        for tid in feat["tools"]:
            pkg, _, tname = tid.partition("::")
            used_contract_ids.add(f"tool:{pkg}::{tname}")
        for key in feat["seams"]:
            used_contract_ids.add(f"ctx:{key}")
        for ev in feat["events"]:
            used_contract_ids.add(f"event:{ev}")
    for c in contract_out:
        c["linked"] = c["id"] in used_contract_ids

    floaters = [c["id"] for c in contract_out if not c.get("owner")]
    if floaters:
        gate.note(f"{len(floaters)} 个契约未能定位到唯一提供方（卡片仍可读，只是没有连线）：" + ", ".join(sorted(floaters)))

    data = {
        "meta": {
            "title": cmap.get("title", "Tomato Harness 研发拓扑"),
            "subtitle": cmap.get("subtitle", ""),
            "version": cmap.get("version", ""),
            "commit": cmap.get("commit", ""),
            "generated": cmap.get("generated", ""),
            "drawerWidth": DRAWER_WIDTH,
            "stats": {
                "groups": len({d["group"] for d in dom_out}),
                "domains": len(dom_out),
                "features": len(feat_out),
                "packages": len(pkg_out),
                "contracts": len(contract_out),
                "tools": len(tools),
                "events": len(events),
                "seams": len(seams),
                "repoPackages": len(packages),
            },
        },
        "groups": manifest.get("groups", []),
        "domains": dom_out,
        "features": feat_out,
        "packages": pkg_out,
        "contracts": sorted(contract_out, key=lambda c: (c["kind"], c["id"])),
        "bundles": bundles,
        "composition": {k: [{"id": r[0], "pkg": r[1]} for r in v] for k, v in composition.items()},
        "profile": _profile_html(manifest, bundles, composition, packages),
        "docs": cmap.get("docs", []),
        "commands": cmap.get("commands", []),
    }
    return data


def _group_label(pkg: dict) -> tuple:
    """列 03 的分组标题与排序档位：组合层 → 应用 → 包族 → 外挂 → vendor。"""
    fam = pkg.get("family") or ""
    kind = pkg.get("kind")
    if kind == "app":
        return ("apps", 1)
    if kind == "plugin":
        return ("plugins", 3)
    if kind == "vendor":
        return ("vendor", 4)
    if fam == "bundle":
        return ("bundle 组合层", 0)
    return ("packages/" + fam, 2)


def _fkey(fid: str):
    head, _, tail = fid.partition(".")
    num = re.sub(r"\D", "", head)
    rest = re.sub(r"\D", "", tail) or "0"
    return (int(num or 0), int(rest))


def _feat_owns(feat: dict, cid: str) -> bool:
    kind, _, rest = cid.partition(":")
    if kind == "tool":
        return rest in feat.get("tools", [])
    if kind == "ctx":
        return rest in feat.get("seams", [])
    if kind == "event":
        return rest in feat.get("events", [])
    return False


def _norm_short(text: str) -> str:
    return text.replace("experimental-", "")


def _resolve_one(label: str, packages: dict) -> str:
    """图里的节点标签是短名，可能省略 experimental- 前缀，也可能是反过来的。"""
    target = _norm_short(label)
    exact = [n for n, p in packages.items() if _norm_short(p["short"]) == target]
    if not exact:
        fuzzy = [n for n, p in packages.items()
                 if _norm_short(p["short"]).endswith(target) or target.endswith(_norm_short(p["short"]))]
        exact = fuzzy
    if not exact:
        return ""
    return sorted(exact, key=len)[0]


def _resolve_all(labels: list, packages: dict) -> list:
    out = []
    for label in labels:
        name = _resolve_one(label, packages)
        if name:
            out.append(name)
    return sorted(set(out))


def _resolve_owner(labels: list, packages: dict) -> str:
    for label in labels:
        name = _resolve_one(label, packages)
        if name:
            return name
    return ""


def _profile_html(manifest: dict, bundles: list, composition: dict, packages: dict) -> str:
    by_dir = {b["dir"].split(os.sep)[-1]: b for b in bundles}
    profiles = (manifest.get("meta") or {}).get("profiles") or []
    zh = (manifest.get("meta") or {}).get("bundle_desc") or {}

    def chips_for(dirs: list) -> str:
        out = []
        for dirname in dirs:
            b = by_dir.get(dirname)
            if not b:
                continue
            out.append(f'<span class="pchip">{_esc(b["name"])}<em>{b["rows"]}</em></span>')
        out.append('<span class="pchip dashed">cordis.patch.yml</span>')
        return "".join(out)

    rows = []
    for prof in profiles:
        rows.append(
            f'<div class="pcard"><div class="phead"><b>--profile {_esc(prof["name"])}</b>'
            f'<small>{_esc(prof.get("desc", ""))}</small></div>'
            f'<div class="pchain">{chips_for(prof.get("bundles", []))}</div></div>'
        )
    return "".join(rows)


def _esc(text: str) -> str:
    return (text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"))


# --------------------------------------------------------------------------- #
# 渲染
# --------------------------------------------------------------------------- #
def render(data: dict) -> str:
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    html = TEMPLATE
    html = html.replace("__TITLE__", _esc(data["meta"]["title"]))
    html = html.replace("__CSS__", CSS)
    html = html.replace("__JS__", JS)
    html = html.replace("__HEADER__", header_html(data))
    html = html.replace("__PROFILE__", data["profile"])
    html = html.replace("__FOOTER__", footer_html(data))
    html = html.replace("__DRAWERW__", str(DRAWER_WIDTH))
    html = html.replace("__DATA__", payload.replace("</", "<\\/"))
    return html


def header_html(data: dict) -> str:
    s = data["meta"]["stats"]
    chips = [
        ("能力域", s["domains"]), ("功能", s["features"]),
        ("插件/包", s["packages"]), ("契约", s["contracts"]),
        ("模型可见工具", s["tools"]), ("事件", s["events"]), ("ctx 服务", s["seams"]),
    ]
    out = [f'<span class="chip strong">{_esc(data["meta"]["version"])}</span>']
    for label, value in chips:
        out.append(f'<span class="chip"><b>{value}</b> {label}</span>')
    out.append(f'<span class="chip"><b>{s["packages"]}/{s["repoPackages"]}</b> 包覆盖</span>')
    return "".join(out)


def footer_html(data: dict) -> str:
    cmds = data.get("commands") or []
    items = "".join(f"<code>{_esc(c)}</code>" for c in cmds)
    docs = data.get("docs") or []
    links = "".join(
        f'<a href="{_esc(d["href"])}">{_esc(d["label"])}</a>' for d in docs
    )
    return (f'<div class="foot-left">事实源：{_esc(data["meta"].get("subtitle", ""))}'
            f'<span class="sep">·</span>重建 {items}</div>'
            f'<div class="foot-right">{links}</div>')


TEMPLATE = """<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>__TITLE__</title>
<style>
__CSS__
</style>
</head>
<body>
<header id="top">
  <h1>__TITLE__</h1>
  <p class="lede">产品视角读到「功能」为止，技术视角继续下钻到「插件」与「契约」。四列 = 能力域 → 功能 → 插件/包 → 契约面（ctx 服务 / 模型工具 / 事件）。</p>
  <div id="stats" class="stats">__HEADER__</div>
</header>

<details id="profile">
  <summary>组装剖面 · 运行中的 <code>tomato</code> 是按 profile 叠出来的 Cordis 插件树，每行都能被上层 patch 按 id 覆盖</summary>
  <div class="profgrid">__PROFILE__</div>
</details>

<div id="toolbar">
  <div class="trow">
    <input id="q" type="search" placeholder="搜索 域 / 功能 / 插件 / 契约 …" autocomplete="off"/>
    <select id="scope" aria-label="收敛到某个能力域"></select>
    <button id="btn-collapse" type="button">收起全部列</button>
    <span class="hint">点击节点 = 高亮整条链路 · 卡片右下「详情 ›」= 打开抽屉 · Esc = 关闭</span>
  </div>
</div>

<main id="board">
  <svg id="wires" aria-hidden="true"></svg>
  <section class="col" data-idx="0">
    <header class="colhead"><span class="idx">01</span><span class="ttl">能力域</span><span class="cnt" id="cnt0">0</span><button class="collapse" type="button" title="收起本列">–</button></header>
    <div class="body" id="col0"></div>
  </section>
  <section class="col" data-idx="1">
    <header class="colhead"><span class="idx">02</span><span class="ttl">功能</span><span class="cnt" id="cnt1">0</span><button class="collapse" type="button" title="收起本列">–</button></header>
    <div class="body" id="col1"></div>
  </section>
  <section class="col" data-idx="2">
    <header class="colhead"><span class="idx">03</span><span class="ttl">插件 / 包</span><span class="cnt" id="cnt2">0</span><button class="collapse" type="button" title="收起本列">–</button></header>
    <div class="body" id="col2"></div>
  </section>
  <section class="col" data-idx="3">
    <header class="colhead"><span class="idx">04</span><span class="ttl">契约面</span><span class="cnt" id="cnt3">0</span><button class="collapse" type="button" title="收起本列">–</button></header>
    <div class="body" id="col3"></div>
  </section>
</main>

<div id="btrack" aria-hidden="true"><i></i></div>

<aside id="drawer" hidden>
  <header><div class="dhead"><span id="dkind" class="badge"></span><span id="did" class="did"></span></div>
  <button id="dclose" type="button" aria-label="关闭">×</button></header>
  <div id="dbody"></div>
</aside>

<footer id="foot">__FOOTER__</footer>

<script type="application/json" id="wiki-data">__DATA__</script>
<script>
__JS__
</script>
</body>
</html>
"""


CSS = r"""
:root{
  --bg:#0d1117; --bg2:#111823; --panel:#151d29; --panel2:#1b2533;
  --line:#243040; --line2:#2e3d51; --ink:#dde6f1; --ink2:#9aabc1; --ink3:#8294ac;
  --g1:#e0a63c; --g2:#5b9cf5; --g3:#a784f0;
  /* 层级色：域 / 功能 / 包 / 契约 */
  --d1:#efb457; --d2:#79aefb; --d3:#b993fb; --d4:#48d8c2;
  --sel:#48d8c2;
  --mono:ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,monospace;
  --sans:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;
}
@media (prefers-color-scheme: light){
  :root{
    --bg:#f5f7fa; --bg2:#eceff4; --panel:#ffffff; --panel2:#f1f4f9;
    --line:#dce3ec; --line2:#c4cfdc; --ink:#151b26; --ink2:#3b4759; --ink3:#5d6a7d;
    --g1:#9c6b0c; --g2:#1f5bb5; --g3:#5b39bd;
    --d1:#96650d; --d2:#2059b4; --d3:#5b32c4; --d4:#0c7f6d;
    --sel:#0c7f6d;
  }
}
*{box-sizing:border-box}
html,body{height:100%;margin:0;padding:0}
body{display:flex;flex-direction:column;background:var(--bg);color:var(--ink);
     font-family:var(--sans);font-size:13px;line-height:1.45;overflow:hidden;-webkit-font-smoothing:antialiased}
a{color:var(--sel);text-decoration:none;border-bottom:1px dotted color-mix(in srgb,var(--sel) 40%,transparent)}
a:hover{border-bottom-style:solid}
code{font-family:var(--mono);font-size:11px;background:var(--panel2);border:1px solid var(--line);border-radius:4px;padding:0 4px}

/* header */
#top{flex:0 0 auto;display:grid;grid-template-columns:auto 1fr;gap:4px 16px;align-items:baseline;
     padding:9px 16px 7px;border-bottom:1px solid var(--line);background:var(--bg2)}
#top h1{margin:0;font-size:15px;font-weight:650;letter-spacing:.2px;white-space:nowrap;grid-column:1}
#top .lede{margin:0;color:var(--ink3);font-size:11.5px;grid-column:2}
.stats{display:flex;gap:5px;flex-wrap:wrap;grid-column:1 / -1;justify-content:flex-start}
.chip{display:inline-flex;gap:4px;align-items:center;padding:2px 7px;border:1px solid var(--line);
      border-radius:999px;background:var(--panel);color:var(--ink3);font-size:10.5px;white-space:nowrap}
.chip b{font-family:var(--mono);color:var(--ink);font-weight:600;font-size:11px}
.chip.strong{color:var(--sel);border-color:color-mix(in srgb,var(--sel) 40%,var(--line))}

/* profile */
#profile{flex:0 0 auto;border-bottom:1px solid var(--line);background:var(--bg)}
#profile>summary{cursor:pointer;padding:6px 16px;color:var(--ink2);font-size:11.5px;list-style:none;display:flex;gap:8px;align-items:center}
#profile>summary::-webkit-details-marker{display:none}
#profile>summary::before{content:"▸";color:var(--ink3);font-size:10px}
#profile[open]>summary::before{content:"▾"}
#profile>summary:hover{color:var(--ink)}
.profgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:6px;
          padding:2px 16px 10px;max-height:230px;overflow:auto}
.pcard{border:1px solid var(--line);border-radius:7px;background:var(--panel);padding:6px 8px;display:flex;flex-direction:column;gap:4px}
.pcard .phead{display:flex;gap:6px;align-items:baseline}
.pcard .phead b{font-family:var(--mono);font-size:11px;color:var(--ink)}
.pcard .phead small{color:var(--ink3);font-size:10px;line-height:1.3}
.pcard .pchain{display:flex;gap:4px;flex-wrap:wrap}
.pchip{display:inline-flex;gap:4px;align-items:center;font-family:var(--mono);font-size:9.5px;
       border:1px solid var(--line2);border-radius:4px;padding:0 4px;color:var(--ink2)}
.pchip em{font-style:normal;color:var(--d2);font-size:9px}
.pchip.dashed{border-style:dashed;color:var(--ink3)}

/* toolbar */
#toolbar{flex:0 0 auto;padding:6px 16px 7px;border-bottom:1px solid var(--line);background:var(--bg2);
         display:flex;flex-direction:column;gap:5px}
.trow{display:flex;gap:8px;align-items:center}
#q{flex:0 0 250px;padding:4px 9px;border-radius:6px;border:1px solid var(--line2);background:var(--panel);
   color:var(--ink);font-family:var(--mono);font-size:11.5px;outline:none}
#q:focus{border-color:var(--sel);box-shadow:0 0 0 3px color-mix(in srgb,var(--sel) 18%,transparent)}
#toolbar button{padding:4px 9px;border-radius:6px;border:1px solid var(--line2);background:var(--panel);
   color:var(--ink2);font-size:11px;cursor:pointer;white-space:nowrap}
#toolbar button:hover{color:var(--ink);border-color:var(--sel)}
#scope{flex:0 1 320px;padding:4px 6px;border-radius:6px;border:1px solid var(--line2);
       background:var(--panel);color:var(--ink2);font-size:11.5px;font-family:var(--sans);outline:none}
#scope:focus{border-color:var(--sel);box-shadow:0 0 0 3px color-mix(in srgb,var(--sel) 18%,transparent)}
.trow{flex-wrap:wrap}
.trow .hint{color:var(--ink3);font-size:10.5px;flex:1 1 auto;min-width:0;
            white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

/* board */
#board{position:relative;flex:1 1 auto;min-height:0;display:flex;align-items:flex-start;gap:20px;
       padding:10px 14px 60px;overflow:auto;transition:margin-right .18s ease}
body.drawer-open #board{margin-right:__DRAWERW__px}
#wires{position:absolute;left:0;top:0;pointer-events:none;z-index:5;overflow:visible}
#wires .trunk{fill:none;stroke-width:1.3;opacity:.85}
#wires .stub{fill:none;stroke-width:.7;opacity:.3}
#wires path.w0,#wires g.w0{--wire:var(--d1)}
#wires path.w1,#wires g.w1{--wire:var(--d2)}
#wires path.w2,#wires g.w2{--wire:var(--d3)}
#wires .trunk,#wires .stub{stroke:var(--wire,var(--line2))}
#wires .on{stroke:var(--sel);stroke-width:1.5;opacity:.9;stroke-linecap:round}
#wires .badge rect{fill:color-mix(in srgb,var(--wire,var(--line2)) 8%,var(--panel));
      stroke:color-mix(in srgb,var(--wire,var(--line2)) 45%,var(--line2))}
#wires .badge text{fill:color-mix(in srgb,var(--wire,var(--ink3)) 70%,var(--ink3));
      font-family:var(--mono);font-size:9px}
#wires .badge.on rect{stroke:var(--sel)}
#wires .badge.on text{fill:var(--sel)}

.col{position:relative;flex:1 1 0;min-width:200px;max-width:520px;display:flex;flex-direction:column;
     background:var(--panel);border:1px solid var(--line);border-radius:9px}
.col[data-idx="0"]{flex:0 1 232px;max-width:250px}
.col[data-idx="1"]{flex:0 1 300px;max-width:330px}
.col[data-idx="2"]{flex:1 1 360px}
.col[data-idx="3"]{flex:1 1 380px}
.colhead{position:sticky;top:-10px;z-index:6;display:flex;align-items:center;gap:7px;padding:6px 9px;
         background:linear-gradient(180deg,var(--panel2),var(--panel));border-bottom:1px solid var(--line);
         border-radius:9px 9px 0 0}
.col[data-idx="0"] .colhead{--tone:var(--d1)}
.col[data-idx="1"] .colhead{--tone:var(--d2)}
.col[data-idx="2"] .colhead{--tone:var(--d3)}
.col[data-idx="3"] .colhead{--tone:var(--d4)}
.colhead{box-shadow:inset 0 -2px 0 -1px color-mix(in srgb,var(--tone,var(--line2)) 45%,transparent)}
.colhead .idx{font-family:var(--mono);font-size:9.5px;
      color:color-mix(in srgb,var(--tone,var(--ink3)) 80%,var(--ink3))}
.colhead .ttl{color:color-mix(in srgb,var(--tone,var(--ink2)) 42%,var(--ink2))}
.colhead .ttl{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--ink2)}
.colhead .cnt{margin-left:auto;font-family:var(--mono);font-size:10px;color:var(--ink3)}
.colhead .collapse{width:18px;height:18px;line-height:1;border-radius:4px;border:1px solid var(--line2);
                   background:transparent;color:var(--ink3);cursor:pointer;padding:0}
.colhead .collapse:hover{color:var(--sel);border-color:var(--sel)}
.col.collapsed{flex:0 0 40px;min-width:40px;max-width:40px}
.col.collapsed .body{display:none}
.col.collapsed .colhead{writing-mode:vertical-rl;height:100%;padding:10px 4px;justify-content:flex-start;border-radius:9px}
.col.collapsed .colhead .cnt{margin:6px 0 0}
.col.collapsed .colhead .idx{display:none}
.body{padding:6px;display:flex;flex-direction:column;gap:4px}

/* 自绘滚动条 */
#btrack{position:fixed;width:6px;background:transparent;z-index:40;pointer-events:none;display:none}
#btrack i{position:absolute;left:1px;width:4px;border-radius:3px;background:var(--line2);display:block}

/* cards */
.sep{margin:8px 2px 1px;padding:2px 4px;font-size:9.5px;letter-spacing:.1em;text-transform:uppercase;
     color:var(--ink3);border-bottom:1px dashed var(--line);display:flex;gap:5px;align-items:center}
.sep .gdot{width:6px;height:6px;border-radius:2px;background:var(--ink3)}
.sep.g1 .gdot{background:var(--g1)} .sep.g2 .gdot{background:var(--g2)} .sep.g3 .gdot{background:var(--g3)}

.col[data-idx="0"] .card{--tone:var(--d1)}
.col[data-idx="1"] .card{--tone:var(--d2)}
.col[data-idx="2"] .card{--tone:var(--d3)}
.col[data-idx="3"] .card{--tone:var(--d4)}
.card{position:relative;padding:5px 34px 5px 8px;border:1px solid var(--line);
      border-left:2px solid color-mix(in srgb,var(--tone,var(--line2)) 42%,var(--line2));
      border-radius:6px;background:var(--panel2);cursor:pointer;
      transition:border-color .12s,background .12s,opacity .12s,box-shadow .12s}
.card:hover{border-color:color-mix(in srgb,var(--tone,var(--line2)) 55%,var(--line2));
      border-left-color:var(--tone,var(--line2));
      background:color-mix(in srgb,var(--tone,var(--line2)) 7%,var(--panel2))}
.card:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
.card .row1{display:flex;align-items:baseline;gap:5px;min-width:0}
.card .nm{font-size:12px;color:var(--ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.card .k{font-family:var(--mono);font-size:9px;flex:0 0 auto;white-space:nowrap;
        color:color-mix(in srgb,var(--tone,var(--ink3)) 62%,var(--ink3));
        border:1px solid color-mix(in srgb,var(--tone,var(--line2)) 30%,var(--line));
        border-radius:3px;padding:0 3px;background:color-mix(in srgb,var(--tone,transparent) 8%,transparent)}
.card .sub{font-size:10.5px;color:var(--ink3);margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.card .n{position:absolute;right:6px;top:5px;font-family:var(--mono);font-size:9px;color:var(--ink3);white-space:nowrap}
.card .more{position:absolute;right:6px;bottom:4px;border:0;background:transparent;color:var(--ink3);
            font-size:9.5px;cursor:pointer;opacity:0;transition:opacity .12s;padding:0}
.card:hover .more,.card:focus-visible .more{opacity:1;color:var(--sel);font-weight:600}
.card.sel{border-color:color-mix(in srgb,var(--sel) 78%,var(--line2));
      border-left:3px solid var(--sel);padding-left:7px;
      background:color-mix(in srgb,var(--sel) 12%,var(--panel2));
      box-shadow:0 0 0 1px color-mix(in srgb,var(--sel) 22%,transparent), 0 6px 18px -12px color-mix(in srgb,var(--sel) 60%,transparent)}
.card.rel{border-left-color:color-mix(in srgb,var(--sel) 65%,var(--line2));
      background:color-mix(in srgb,var(--sel) 5%,var(--panel2))}
.card.dim{opacity:.42;filter:saturate(.55)}
.card.dim:hover{opacity:.7}
.card.off{opacity:.5}
.card.ghost{display:none}
.card.hidden{display:none}
.sep.hidden{display:none}
.col[data-idx="2"] .card .nm,.col[data-idx="3"] .card .nm{font-family:var(--mono);font-size:11px}

/* drawer */
#drawer{position:fixed;top:0;right:0;width:__DRAWERW__px;height:100vh;z-index:50;display:flex;flex-direction:column;
        background:var(--panel);border-left:1px solid var(--line2);box-shadow:-18px 0 40px rgba(0,0,0,.28)}
#drawer[hidden]{display:none}
#drawer>header{display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-bottom:1px solid var(--line)}
#drawer .dhead{display:flex;flex-direction:column;gap:2px;min-width:0}
#drawer .did{font-family:var(--mono);font-size:10.5px;color:var(--ink3);word-break:break-all}
#drawer #dclose{margin-left:auto;width:24px;height:24px;border-radius:6px;border:1px solid var(--line2);
                background:transparent;color:var(--ink2);font-size:14px;cursor:pointer;flex:0 0 auto}
#drawer #dclose:hover{color:var(--sel);border-color:var(--sel)}
#dbody{padding:12px 14px 30px;overflow:auto;flex:1}
#dbody h3{margin:14px 0 5px;font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--ink3)}
#dbody h3:first-child{margin-top:0}
#dbody p{margin:0 0 6px;color:var(--ink2);font-size:12px}
#dbody ul{margin:0;padding-left:15px;color:var(--ink2);font-size:12px}
#dbody li{margin:1px 0}
#dbody .badge{display:inline-block;padding:1px 7px;border-radius:999px;border:1px solid var(--line2);
              font-family:var(--mono);font-size:9.5px;color:var(--ink2)}
#dbody table{width:100%;border-collapse:collapse;font-size:11.5px}
#dbody td{padding:3px 5px;border-bottom:1px solid var(--line);vertical-align:top;color:var(--ink2)}
#dbody td:first-child{width:42%;font-family:var(--mono);font-size:11px;color:var(--ink)}
#dbody .linkish{color:var(--sel);cursor:pointer;border-bottom:1px dotted color-mix(in srgb,var(--sel) 45%,transparent)}
#dbody td:first-child .linkish,#dbody td:first-child a{color:var(--sel)}
#dbody .linkish:hover{text-decoration:underline}
#dbody .kv{font-family:var(--mono);font-size:11px;color:var(--ink2);background:var(--panel2);
           border:1px solid var(--line);border-radius:5px;padding:5px 7px;margin:0 0 5px;word-break:break-all;white-space:pre-wrap}
#dbody .tagrow{display:flex;gap:4px;flex-wrap:wrap;margin:0 0 5px}

/* footer */
#foot{flex:0 0 auto;display:flex;gap:12px;justify-content:space-between;align-items:center;flex-wrap:wrap;
      padding:5px 16px;border-top:1px solid var(--line);background:var(--bg2);color:var(--ink3);font-size:10.5px}
#foot .sep{margin:0;border:0;padding:0;display:inline;color:var(--ink3)}
#foot .foot-left{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
#foot .foot-right{display:flex;gap:10px;flex-wrap:wrap}
#foot code{padding:0 3px;font-size:10px}

@media (max-width:1180px){
  #board{gap:12px;padding:8px}
  .col[data-idx="0"]{flex:0 0 176px}
  .col[data-idx="1"]{flex:0 0 230px}
}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
"""


JS = r"""
(function(){
  "use strict";
  var DATA;
  try { DATA = JSON.parse(document.getElementById("wiki-data").textContent); }
  catch (err) { console.error("topology data parse failed", err); return; }

  var domains = DATA.domains, features = DATA.features, packages = DATA.packages, contracts = DATA.contracts;
  var groupById = {};
  (DATA.groups || []).forEach(function(g){ groupById[g.id] = g; });

  var featureById = {}, domainById = {}, pkgByName = {}, contractById = {};
  features.forEach(function(f){ featureById[f.id] = f; });
  domains.forEach(function(d){ domainById[d.id] = d; });
  packages.forEach(function(p){ pkgByName[p.name] = p; });
  contracts.forEach(function(c){ contractById[c.id] = c; });

  var DOWN = {}, UP = {};
  function link(a, b){
    if (!a || !b) return;
    (DOWN[a] || (DOWN[a] = [])).push(b);
    (UP[b] || (UP[b] = [])).push(a);
  }
  domains.forEach(function(d){ d.features.forEach(function(f){ link(d.id, f); }); });
  features.forEach(function(f){ f.packages.forEach(function(p){ if (pkgByName[p]) link(f.id, p); }); });
  packages.forEach(function(p){ p.contracts.forEach(function(c){ if (contractById[c]) link(p.name, c); }); });

  var COLS = ["#col0", "#col1", "#col2", "#col3"];
  var bodies = COLS.map(function(sel){ return document.querySelector(sel); });
  var cols = Array.prototype.slice.call(document.querySelectorAll(".col"));
  var nodeIndex = {}, nodeCol = {};
  var board = document.getElementById("board");
  var svg = document.getElementById("wires");
  var drawer = document.getElementById("drawer");
  var dbody = document.getElementById("dbody");
  var dkind = document.getElementById("dkind");
  var did = document.getElementById("did");
  var selected = null, query = "", scope = null;

  function mk(tag, cls){ var n = document.createElement(tag); if (cls) n.className = cls; return n; }

  /* ---------------- cards ---------------- */
  function card(id, col, kindLabel, name, sub, extra){
    var el = mk("article", "card");
    el.dataset.id = id;
    el.dataset.col = String(col);
    el.dataset.search = (name + " " + (sub || "") + " " + (extra || "")).toLowerCase();
    el.tabIndex = 0;
    var row = mk("div", "row1");
    var k = mk("span", "k"); k.textContent = kindLabel;
    var nm = mk("span", "nm"); nm.textContent = name;
    row.appendChild(k); row.appendChild(nm);
    el.appendChild(row);
    if (sub) { var s = mk("div", "sub"); s.textContent = sub; el.appendChild(s); }
    var more = mk("button", "more");
    more.type = "button"; more.textContent = "详情 ›";
    more.addEventListener("click", function(ev){ ev.stopPropagation(); openDrawer(id); });
    el.appendChild(more);
    el.addEventListener("click", function(){ toggleSelect(id); });
    el.addEventListener("keydown", function(ev){
      if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); openDrawer(id); }
    });
    nodeIndex[id] = el; nodeCol[id] = col;
    return el;
  }

  function sep(label, tone){
    var d = mk("div", "sep" + (tone ? " " + tone : ""));
    var dot = mk("span", "gdot"); d.appendChild(dot);
    d.appendChild(document.createTextNode(label));
    return d;
  }

  domains.forEach(function(d){
    var el = card(d.id, 0, "域", d.name, d.summary, (groupById[d.group] || {}).name || "");
    var n = mk("span", "n"); n.textContent = d.features.length + " 功能";
    el.appendChild(n);
    bodies[0].appendChild(el);
  });

  var lastGroup = "";
  features.forEach(function(f, i){
    var d = domainById[f.domain] || {};
    if (d.group && d.group !== lastGroup) {
      lastGroup = d.group;
      var g = groupById[d.group] || { name: d.group };
      bodies[1].appendChild(sep(g.name, (g.tone || "").toLowerCase()));
    }
    var el = card(f.id, 1, "功能", f.name, f.summary, (f.packages || []).join(" "));
    var n = mk("span", "n"); n.textContent = f.packages.length + " 包";
    el.appendChild(n);
    bodies[1].appendChild(el);
  });

  var KIND_LABEL = { package: "包", bundle: "组合", client: "客户端", app: "应用", plugin: "外挂", vendor: "vendor" };
  var lastFamily = "";
  packages.forEach(function(p){
    var fam = p.groupLabel || p.family || "other";
    if (fam !== lastFamily) { lastFamily = fam; bodies[2].appendChild(sep(fam)); }
    var label = KIND_LABEL[p.kind === "app" ? "app" : (p.client ? "client" : (p.bundle ? "bundle" : "package"))] || p.kind;
    var sub = (p.desc || "").replace(/\s+/g, " ").slice(0, 150);
    var el = card(p.name, 2, label, p.short, sub, p.path);
    var n = mk("span", "n");
    n.textContent = p.contracts.length ? p.contracts.length + " 契约"
                  : (p.kind === "app" ? "载体" : (p.bundle ? "组合层" : "纯组合"));
    el.appendChild(n);
    bodies[2].appendChild(el);
  });

  var KIND_CN = { ctx: "ctx 服务", tool: "模型工具", event: "事件" };
  var lastKind = "";
  contracts.forEach(function(c){
    if (c.kind !== lastKind) { lastKind = c.kind; bodies[3].appendChild(sep(KIND_CN[c.kind] || c.kind)); }
    var label = c.kind === "tool" ? c.label + "()" : c.label;
    var el = card(c.id, 3, KIND_CN[c.kind] || c.kind, label, c.purpose || "", c.owner || "");
    var n = mk("span", "n"); n.textContent = c.features.length ? c.features.length + " 功能" : "";
    el.appendChild(n);
    bodies[3].appendChild(el);
  });

  /* ---------------- scope select ---------------- */
  var scopeSel = document.getElementById("scope");
  (function(){
    var all = mk("option"); all.value = ""; all.textContent = "能力域：全部（" + domains.length + "）";
    scopeSel.appendChild(all);
    (DATA.groups || []).forEach(function(g){
      var og = document.createElement("optgroup");
      og.label = g.name;
      domains.filter(function(d){ return d.group === g.id; }).forEach(function(d){
        var o = mk("option"); o.value = d.id; o.textContent = d.name + "（" + d.features.length + " 功能）";
        og.appendChild(o);
      });
      scopeSel.appendChild(og);
    });
    scopeSel.addEventListener("change", function(){ scope = this.value || null; applyView(); });
  })();

  /* ---------------- view filtering ---------------- */
  function inScope(id){
    if (!scope) return true;
    /* 能力域是坐标轴：永远保留，便于直接换一个域 */
    if (domainById[id]) return true;
    if (featureById[id]) return featureById[id].domain === scope;
    if (pkgByName[id]) return (pkgByName[id].featureIds || []).some(function(f){ return featureById[f] && featureById[f].domain === scope; });
    if (contractById[id]) return (contractById[id].features || []).some(function(f){ return featureById[f] && featureById[f].domain === scope; });
    return true;
  }

  function applyView(){
    var shown = {0:0,1:0,2:0,3:0};
    var keep = null;
    if (query) {
      keep = {};
      Object.keys(nodeIndex).forEach(function(id){
        if (nodeIndex[id].dataset.search.indexOf(query) !== -1) keep[id] = true;
      });
      var frontier = Object.keys(keep), next = [];
      while (frontier.length) {
        next = [];
        frontier.forEach(function(id){
          (UP[id] || []).forEach(function(u){ if (!keep[u]) { keep[u] = true; next.push(u); } });
        });
        frontier = next;
      }
    }
    Object.keys(nodeIndex).forEach(function(id){
      var el = nodeIndex[id];
      var hide = keep ? !keep[id] : !inScope(id);
      el.classList.toggle("hidden", hide);
      if (!hide) shown[nodeCol[id]] = (shown[nodeCol[id]] || 0) + 1;
    });
    Array.prototype.forEach.call(document.querySelectorAll(".sep"), function(s){
      var found = false, n = s.nextElementSibling;
      while (n && !n.classList.contains("sep")) {
        if (n.classList.contains("card") && !n.classList.contains("hidden")) { found = true; break; }
        n = n.nextElementSibling;
      }
      s.classList.toggle("hidden", !found);
    });
    [0,1,2,3].forEach(function(i){
      var c = document.getElementById("cnt" + i);
      if (c) c.textContent = shown[i];
    });
    if (scopeSel.value !== (scope || "")) scopeSel.value = scope || "";
    Object.keys(domainById).forEach(function(did){
      var el2 = nodeIndex[did];
      if (el2) el2.classList.toggle("off", !!scope && did !== scope);
    });
    if (selected && nodeIndex[selected] && nodeIndex[selected].classList.contains("hidden")) {
      selected = null;
    }
    paint(); drawWires();
  }

  /* ---------------- wires ---------------- */
  function rectOf(el){
    var b = board.getBoundingClientRect(), r = el.getBoundingClientRect();
    return { x: r.left - b.left + board.scrollLeft, y: r.top - b.top + board.scrollTop,
             w: r.width, cy: r.top - b.top + board.scrollTop + r.height / 2 };
  }
  function shown(el){
    return !!el && !el.classList.contains("hidden") && !cols[nodeCol[el.dataset.id]].classList.contains("collapsed");
  }
  function clampY(y, lo, hi){ return y < lo ? lo : (y > hi ? hi : y); }

  function drawWires(){
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var st = board.scrollTop, vh = board.clientHeight;
    var lo = st + 22, hi = st + vh - 22;
    if (hi <= lo) return;
    svg.setAttribute("width", board.scrollWidth);
    svg.setAttribute("height", Math.max(board.scrollHeight, vh));
    var NS = "http://www.w3.org/2000/svg";
    var badges = [];
    var bx = board.getBoundingClientRect();

    for (var gi = 0; gi < 3; gi++) {
      var ca = cols[gi], cb = cols[gi + 1];
      if (ca.classList.contains("collapsed") || cb.classList.contains("collapsed")) continue;
      var xA = ca.getBoundingClientRect().right - bx.left + board.scrollLeft;
      var xB = cb.getBoundingClientRect().left - bx.left + board.scrollLeft;
      if (xB - xA < 6) continue;
      var tx = (xA + xB) / 2;

      var left = [], right = [], ys = [];
      var srcIds = Object.keys(nodeIndex).filter(function(id){ return nodeCol[id] === gi; });
      srcIds.forEach(function(sid){
        var sEl = nodeIndex[sid];
        if (!shown(sEl)) return;
        var ra = rectOf(sEl);
        var sy = clampY(ra.cy, lo, hi);
        var kids = DOWN[sid] || [];
        var any = false;
        kids.forEach(function(kid){
          var kEl = nodeIndex[kid];
          if (!kEl || nodeCol[kid] !== gi + 1 || !shown(kEl)) return;
          var rb = rectOf(kEl);
          var ky = clampY(rb.cy, lo, hi);
          left.push("M" + (ra.x + ra.w).toFixed(1) + " " + sy.toFixed(1) + "H" + tx.toFixed(1));
          right.push("M" + tx.toFixed(1) + " " + ky.toFixed(1) + "H" + rb.x.toFixed(1));
          ys.push(sy, ky);
          any = true;
        });
        if (any) { /* trunk 范围由 ys 决定 */ }
      });
      if (!ys.length) continue;

      var y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
      var trunk = document.createElementNS(NS, "path");
      trunk.setAttribute("class", "trunk w" + gi);
      trunk.setAttribute("d", "M" + tx.toFixed(1) + " " + y0.toFixed(1) + "V" + y1.toFixed(1));
      svg.appendChild(trunk);
      if (left.length) {
        var lp = document.createElementNS(NS, "path");
        lp.setAttribute("class", "stub w" + gi); lp.setAttribute("d", left.join(""));
        svg.appendChild(lp);
      }
      if (right.length) {
        var rp = document.createElementNS(NS, "path");
        rp.setAttribute("class", "stub w" + gi); rp.setAttribute("d", right.join(""));
        svg.appendChild(rp);
      }
      badges.push({ x: tx, y0: y0, y1: y1, lo: lo, hi: hi, gi: gi,
                    a: countShown(gi), b: countShown(gi + 1) });
    }

    badges.forEach(function(b){
      if (b.a === 0 || b.b === 0) return;
      var g = document.createElementNS(NS, "g");
      g.setAttribute("class", "badge w" + b.gi);
      var mid = clampY((b.y0 + b.y1) / 2, b.lo + 18, b.hi - 18);
      var label = b.a + "→" + b.b;
      var w = Math.max(30, label.length * 6 + 10);
      var r = document.createElementNS(NS, "rect");
      r.setAttribute("x", (b.x - w / 2).toFixed(1)); r.setAttribute("y", (mid - 8).toFixed(1));
      r.setAttribute("width", w.toFixed(1)); r.setAttribute("height", 15); r.setAttribute("rx", 7);
      var t = document.createElementNS(NS, "text");
      t.setAttribute("x", b.x.toFixed(1)); t.setAttribute("y", (mid + 3).toFixed(1));
      t.setAttribute("text-anchor", "middle"); t.textContent = label;
      g.appendChild(r); g.appendChild(t);
      svg.appendChild(g);
    });

    if (selected) drawChain();
  }

  function countShown(gi){
    return Object.keys(nodeIndex).filter(function(id){
      return nodeCol[id] === gi && shown(nodeIndex[id]);
    }).length;
  }

  function drawChain(){
    var chain = chainOf(selected);
    var NS = "http://www.w3.org/2000/svg";
    var bx = board.getBoundingClientRect();
    Object.keys(chain).forEach(function(sid){
      (DOWN[sid] || []).forEach(function(kid){
        if (!chain[kid]) return;
        var a = nodeIndex[sid], b = nodeIndex[kid];
        if (!shown(a) || !shown(b)) return;
        var ca = cols[nodeCol[sid]], cb = cols[nodeCol[sid] + 1];
        if (!ca || !cb || ca.classList.contains("collapsed") || cb.classList.contains("collapsed")) return;
        var ra = rectOf(a), rb = rectOf(b);
        var xA = ca.getBoundingClientRect().right - bx.left + board.scrollLeft;
        var xB = cb.getBoundingClientRect().left - bx.left + board.scrollLeft;
        var tx = (xA + xB) / 2;
        var p = document.createElementNS(NS, "path");
        p.setAttribute("class", "on w" + nodeCol[sid] + " hl");
        p.setAttribute("d", "M" + (ra.x + ra.w).toFixed(1) + " " + ra.cy.toFixed(1) + "H" + tx.toFixed(1) +
                          "M" + tx.toFixed(1) + " " + rb.cy.toFixed(1) + "H" + rb.x.toFixed(1));
        svg.appendChild(p);
      });
    });
  }

  function chainOf(id){
    var keep = {}; keep[id] = true;
    var f = [id], next = [];
    while (f.length) { next = []; f.forEach(function(c){ (UP[c] || []).forEach(function(u){ if (!keep[u]) { keep[u] = true; next.push(u); } }); }); f = next; }
    f = [id];
    while (f.length) { next = []; f.forEach(function(c){ (DOWN[c] || []).forEach(function(u){ if (!keep[u]) { keep[u] = true; next.push(u); } }); }); f = next; }
    return keep;
  }

  function paint(){
    var chain = selected ? chainOf(selected) : null;
    Object.keys(nodeIndex).forEach(function(id){
      var el = nodeIndex[id];
      el.classList.toggle("sel", id === selected);
      el.classList.toggle("rel", !!(chain && chain[id] && id !== selected));
      el.classList.toggle("dim", !!(chain && !chain[id]));
    });
  }

  function toggleSelect(id){
    selected = (selected === id) ? null : id;
    paint(); drawWires();
    if (selected && domainById[id]) {
      scope = (scope === id) ? scope : id;
      applyView();
    }
  }

  /* ---------------- drawer ---------------- */
  function el(tag, cls, text){ var n = mk(tag, cls); if (text != null) n.textContent = text; return n; }
  function h3(t){ return el("h3", null, t); }
  function para(t){ return el("p", null, t); }
  function list(items){
    var ul = el("ul");
    items.forEach(function(it){
      var li = el("li");
      if (typeof it === "string") li.textContent = it; else li.appendChild(it);
      ul.appendChild(li);
    });
    return ul;
  }
  function linkBtn(text, fn){
    var a = el("span", "linkish", text);
    a.addEventListener("click", fn);
    return a;
  }
  function table(rows){
    var t = el("table");
    rows.forEach(function(pair){
      var tr = el("tr");
      tr.appendChild(el("td", null, pair[0]));
      var td = el("td");
      var v = pair[1];
      if (v && v.nodeType) td.appendChild(v); else td.textContent = v || "";
      tr.appendChild(td); t.appendChild(tr);
    });
    return t;
  }

  function openDrawer(id){
    var node = domainById[id] || featureById[id] || pkgByName[id] || contractById[id];
    if (!node) return;
    dbody.innerHTML = "";
    if (domainById[id]) renderDomain(domainById[id]);
    else if (featureById[id]) renderFeature(featureById[id]);
    else if (pkgByName[id]) renderPackage(pkgByName[id]);
    else renderContract(contractById[id]);
    drawer.hidden = false;
    document.body.classList.add("drawer-open");
    schedule();
  }
  function closeDrawer(){
    drawer.hidden = true;
    document.body.classList.remove("drawer-open");
    schedule();
  }

  function renderDomain(d){
    dkind.textContent = "能力域";
    did.textContent = d.id + " · " + ((groupById[d.group] || {}).name || d.group);
    dbody.appendChild(para(d.summary));
    dbody.appendChild(h3("功能（" + d.features.length + "）"));
    dbody.appendChild(list(d.features.map(function(fid){
      var f = featureById[fid];
      return linkBtn(f.id + " " + f.name, function(){ openDrawer(fid); toggleSelect(fid); });
    })));
    var set = {};
    d.features.forEach(function(fid){ featureById[fid].packages.forEach(function(p){ set[p] = 1; }); });
    dbody.appendChild(h3("涉及插件（" + Object.keys(set).length + "）"));
    dbody.appendChild(para(Object.keys(set).map(function(p){ return p.replace("@tomato/", ""); }).join(" · ")));
  }

  function renderFeature(f){
    var d = domainById[f.domain];
    dkind.textContent = "功能 · " + f.id;
    did.textContent = (d ? d.name : f.domain) + " → " + f.name;
    dbody.appendChild(para(f.summary));
    if (f.layer) { var tags = el("div", "tagrow"); tags.appendChild(el("span", "badge", f.layer)); dbody.appendChild(tags); }
    dbody.appendChild(h3("插件组成（" + f.packages.length + "）"));
    dbody.appendChild(table(f.packages.map(function(name){
      var p = pkgByName[name] || {};
      var cell = el("div");
      var a = el("span", "linkish", p.short || name);
      a.addEventListener("click", function(){ openDrawer(name); });
      cell.appendChild(a);
      var sm = el("div", null, (p.desc || "").slice(0, 120));
      sm.style.cssText = "color:var(--ink3);font-size:10.5px";
      cell.appendChild(sm);
      return [p.family || "", cell];
    })));
    if (f.tools.length) {
      dbody.appendChild(h3("模型可见工具（" + f.tools.length + "）"));
      dbody.appendChild(table(f.tools.map(function(tid){
        var c = contractById["tool:" + tid] || {};
        return [c.label ? c.label + "()" : tid, (c.purpose || "").slice(0, 140)];
      })));
    }
    if (f.seams.length) {
      dbody.appendChild(h3("ctx 服务（" + f.seams.length + "）"));
      dbody.appendChild(table(f.seams.map(function(k){ return [k, (contractById["ctx:" + k] || {}).purpose || ""]; })));
    }
    if (f.events.length) {
      dbody.appendChild(h3("事件（" + f.events.length + "）"));
      dbody.appendChild(table(f.events.map(function(ev){ return [ev, (contractById["event:" + ev] || {}).purpose || ""]; })));
    }
    if (f.docs && f.docs.length) {
      dbody.appendChild(h3("源码与文档"));
      dbody.appendChild(list(f.docs.map(function(doc){
        var a = el("a", null, doc);
        a.href = doc.replace(/^docs\//, "../").replace(/^packages\//, "../../packages/")
                    .replace(/^apps\//, "../../apps/").replace(/^plugins\//, "../../plugins/")
                    .replace(/^README\.zh\.md$/, "../../README.zh.md");
        return a;
      })));
    }
  }

  function renderPackage(p){
    dkind.textContent = p.kind === "app" ? "应用" : p.client ? "客户端插件" : p.bundle ? "组合包" : "插件包";
    did.textContent = p.name;
    dbody.appendChild(para(p.desc || "（package.json 未写 description）"));
    var tags = el("div", "tagrow");
    ["family:" + (p.family || "-")].concat(p.tomato || []).forEach(function(t){ tags.appendChild(el("span", "badge", t)); });
    dbody.appendChild(tags);
    dbody.appendChild(h3("位置"));
    dbody.appendChild(el("pre", "kv", p.path));
    if (p.readme) {
      var a = el("a", null, "README.zh.md ↗");
      a.href = "../../" + p.readme;
      dbody.appendChild(a);
    }
    if ((p.mounts || []).length) {
      dbody.appendChild(h3("在 profile 组合中的挂载点"));
      dbody.appendChild(table(p.mounts.map(function(m){ return [m.bundle + " # " + m.id, "按 id 可被上层 patch 覆盖"]; })));
    }
    dbody.appendChild(h3("归属功能（" + (p.featureIds || []).length + "）"));
    dbody.appendChild(list((p.featureIds || []).map(function(fid){
      var f = featureById[fid];
      return linkBtn(f.id + " " + f.name, function(){ openDrawer(fid); toggleSelect(fid); });
    })));
    dbody.appendChild(h3("对外契约（" + (p.contracts || []).length + "）"));
    if (!(p.contracts || []).length) {
      dbody.appendChild(para("纯组合包：只挂载别人，自己不暴露 ctx 服务、模型工具或事件。"));
    } else {
      dbody.appendChild(table(p.contracts.map(function(cid){
        var c = contractById[cid] || {};
        var k = c.kind === "ctx" ? "ctx" : c.kind === "tool" ? "工具" : "事件";
        return [k + " · " + (c.label || cid), (c.purpose || "").slice(0, 120)];
      })));
    }
  }

  function renderContract(c){
    dkind.textContent = c.kind === "ctx" ? "ctx 服务" : c.kind === "tool" ? "模型工具" : "事件";
    did.textContent = c.label;
    dbody.appendChild(para(c.purpose || "（无说明）"));
    dbody.appendChild(h3("提供方"));
    var provs = (c.providers && c.providers.length) ? c.providers : (c.owner ? [c.owner] : []);
    if (provs.length) {
      dbody.appendChild(list(provs.map(function(name){
        return linkBtn(name, function(){ openDrawer(name); });
      })));
    } else {
      dbody.appendChild(para("未在 profile 组合中定位到唯一提供方"));
    }
    if (typeof c.consumers === "number") {
      dbody.appendChild(h3("直接消费方"));
      dbody.appendChild(para(c.consumers + " 个包（按 capability-seams 图的 svc→pkg 边计）"));
    }
    if ((c.features || []).length) {
      dbody.appendChild(h3("被这些功能使用（" + c.features.length + "）"));
      dbody.appendChild(list(c.features.map(function(fid){
        var f = featureById[fid];
        return linkBtn(f.id + " " + f.name, function(){ openDrawer(fid); toggleSelect(fid); });
      })));
    }
  }

  document.getElementById("dclose").addEventListener("click", closeDrawer);

  /* ---------------- toolbar ---------------- */
  document.getElementById("btn-collapse").addEventListener("click", function(){
    var anyOpen = cols.some(function(c){ return !c.classList.contains("collapsed"); });
    cols.forEach(function(c){ c.classList.toggle("collapsed", anyOpen); });
    this.textContent = anyOpen ? "展开全部列" : "收起全部列";
    setTimeout(schedule, 220);
  });
  cols.forEach(function(c){
    c.querySelector(".collapse").addEventListener("click", function(){
      c.classList.toggle("collapsed");
      setTimeout(schedule, 220);
    });
  });

  var q = document.getElementById("q");
  q.addEventListener("input", function(){
    query = this.value.trim().toLowerCase();
    applyView();
  });

  document.addEventListener("keydown", function(ev){
    if (ev.key === "Escape") {
      if (!drawer.hidden) closeDrawer();
      else if (selected) { selected = null; paint(); drawWires(); }
    }
  });

  /* 自绘滚动条（macOS overlay 滚动条让原生条几乎不可见） */
  var track = document.getElementById("btrack");
  var thumb = track.firstElementChild;
  function syncTrack(){
    var br = board.getBoundingClientRect();
    var total = board.scrollHeight, view = board.clientHeight;
    if (total <= view + 4) { track.style.display = "none"; return; }
    track.style.display = "block";
    track.style.top = br.top + "px";
    track.style.height = view + "px";
    track.style.right = Math.max(2, window.innerWidth - br.right + 2) + "px";
    var h = Math.max(30, view * view / total);
    thumb.style.height = h.toFixed(1) + "px";
    thumb.style.top = (board.scrollTop / (total - view) * (view - h)).toFixed(1) + "px";
  }

  var pending = false;
  function schedule(){
    if (pending) return;
    pending = true;
    requestAnimationFrame(function(){ pending = false; drawWires(); syncTrack(); });
  }
  board.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  if (window.ResizeObserver) {
    var ro = new ResizeObserver(schedule);
    cols.forEach(function(c){ ro.observe(c); });
  }

  applyView();
  schedule();
  setTimeout(schedule, 80);
})();
"""


# --------------------------------------------------------------------------- #
# 入口
# --------------------------------------------------------------------------- #
def load_manifest() -> dict:
    return json.loads(read_text(MANIFEST))


def compose() -> tuple:
    packages = collect_packages()
    tools = collect_tools()
    events = collect_events()
    seams = collect_seams()
    bundles = collect_bundles()
    composition = collect_composition_rows()
    return packages, tools, events, seams, bundles, composition


def main(argv) -> int:
    ap = argparse.ArgumentParser(description="Build the Tomato Harness R&D topology page.")
    ap.add_argument("--check", action="store_true", help="覆盖率 + 漂移校验，CI 门禁")
    ap.add_argument("--stats", action="store_true", help="只打印统计")
    args = ap.parse_args(argv)

    manifest = load_manifest()
    packages, tools, events, seams, bundles, composition = compose()
    gate = Gate()
    data = build(manifest, packages, tools, events, seams, bundles, composition, gate)
    stats = data["meta"]["stats"]

    if args.stats:
        print(json.dumps(stats, ensure_ascii=False, indent=2))
        return 0

    html = render(data)

    if args.check:
        for err in gate.errors:
            print("FAIL " + err, file=sys.stderr)
        if not gate.ok:
            print(f"\n覆盖率校验失败：{len(gate.errors)} 条", file=sys.stderr)
            return 1
        if not os.path.exists(OUTPUT):
            print("FAIL 产物不存在：" + os.path.relpath(OUTPUT, ROOT), file=sys.stderr)
            return 1
        if read_text(OUTPUT) != html:
            print("FAIL 漂移：磁盘上的 topology.html 与 manifest 重新生成的结果不一致", file=sys.stderr)
            return 1
        if "{{" in html:
            print("FAIL 产物含未替换的模板花括号 {{", file=sys.stderr)
            return 1
        for note in gate.notes:
            print("note: " + note)
        print(f"OK 覆盖 {stats['domains']} 域 / {stats['features']} 功能 / {stats['packages']} 插件 "
              f"/ {stats['contracts']} 契约（工具 {stats['tools']}、事件 {stats['events']}、ctx 服务 {stats['seams']}），"
              f"0 孤儿、0 漂移")
        return 0

    if not gate.ok:
        for err in gate.errors:
            print("FAIL " + err, file=sys.stderr)
        print(f"\n生成中止：{len(gate.errors)} 条校验失败", file=sys.stderr)
        return 1

    with open(OUTPUT, "w", encoding="utf-8") as fh:
        fh.write(html)
    size = os.path.getsize(OUTPUT)
    print(f"wrote {os.path.relpath(OUTPUT, ROOT)}  ({size/1024:.1f} KB)")
    print(f"  {stats['domains']} 域 / {stats['features']} 功能 / {stats['packages']} 插件 / "
          f"{stats['contracts']} 契约 · 工具 {stats['tools']} · 事件 {stats['events']} · ctx {stats['seams']}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
