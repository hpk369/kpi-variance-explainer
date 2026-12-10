#!/usr/bin/env python3
"""Check a demo.config.json and its recordings before you commit or ship.

    python3 demo-ui/tools/check_config.py demo.config.json

Errors (exit code 1): missing required fields, a key or token anywhere, recordings that
are missing, malformed, or contain emails, keys or private hostnames.
Warnings: things the 60-second test or CLAUDE.md asks for (3 examples, all four customer
artifacts, real recordings instead of synthetic ones, a health check for live mode).
Standard library only.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

SECRET_KEY = re.compile(r"(api[_-]?key|secret|token|password|passwd|bearer|authorization|private[_-]?key|client[_-]?secret)", re.I)
SECRET_VALUE = re.compile(r"(sk-ant-[A-Za-z0-9_-]{8,}|sk-proj-[A-Za-z0-9_-]{8,}|\bsk-[A-Za-z0-9]{24,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}"
                          r"|\bAKIA[0-9A-Z]{16}\b|xox[abpr]-[A-Za-z0-9-]{10,}|\bhf_[A-Za-z0-9]{24,}|-----BEGIN [A-Z ]*PRIVATE KEY)")
EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
PRIVATE_HOST = re.compile(r"\b(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[a-z0-9-]+\.(internal|local|corp|lan))\b", re.I)
STEP_TYPES = {"event", "tool_call", "tool_result", "message", "metric", "log", "alert"}
BLOCKS = {"answer", "text", "badge", "metrics", "citations", "table", "list", "kv", "json"}
ARTIFACTS = ["Architecture", "Quickstart", "Troubleshooting", "Known limitations"]

errors: list[str] = []
warnings: list[str] = []


def placeholder(v) -> bool:
    return not v or str(v).upper().startswith("REPLACE")


def walk(value, path, found):
    if isinstance(value, dict):
        for k, v in value.items():
            if SECRET_KEY.search(k) and v not in (None, "", True, False) and not isinstance(v, (dict, list)):
                found.append(f"{path}.{k}")
            walk(v, f"{path}.{k}", found)
    elif isinstance(value, list):
        for i, v in enumerate(value):
            walk(v, f"{path}[{i}]", found)
    elif isinstance(value, str) and SECRET_VALUE.search(value):
        found.append(path)
    return found


def check_recording(path: Path, label: str) -> None:
    if not path.exists():
        errors.append(f"{label}: recording {path.name} doesn't exist.")
        return
    text = path.read_text()
    try:
        rec = json.loads(text)
    except ValueError as e:
        errors.append(f"{label}: {path.name} isn't valid JSON ({e}).")
        return
    for what, rx in (("a key or token", SECRET_VALUE), ("an email address", EMAIL), ("a private hostname", PRIVATE_HOST)):
        m = rx.search(text)
        if m:
            errors.append(f"{label}: {path.name} contains {what} ({m.group(0)[:24]}…). Scrub it before committing.")
    if rec.get("source") == "synthetic":
        warnings.append(f"{label}: {path.name} is a synthetic example. Replace it with a real recorded run before launch (tools/record.py does this for API demos).")
    elif rec.get("source") == "recorded":
        if not rec.get("recorded_at") or not rec.get("model"):
            errors.append(f'{label}: {path.name} says "recorded" but is missing recorded_at or model (the page shows both).')
    else:
        errors.append(f'{label}: {path.name} needs "source": "recorded" or "synthetic".')
    last = -1
    for i, s in enumerate(rec.get("steps", [])):
        if s.get("type") not in STEP_TYPES:
            errors.append(f"{label}: {path.name} step {i} has type {s.get('type')!r}; allowed: {', '.join(sorted(STEP_TYPES))}.")
        if not isinstance(s.get("t_ms"), (int, float)) or s["t_ms"] < last:
            errors.append(f"{label}: {path.name} step {i} needs a t_ms at or after the previous step.")
        else:
            last = s["t_ms"]
    if not rec.get("steps") and "response" not in rec:
        errors.append(f"{label}: {path.name} has no steps and no response, so there is nothing to play.")


def main(path: Path) -> int:
    try:
        cfg = json.loads(path.read_text())
    except (OSError, ValueError) as e:
        print(f"Can't read {path}: {e}")
        return 1
    base = path.parent
    p = cfg.get("project", {})
    for key, why in (("name", "the page title"), ("pitch", "one plain-English sentence"), ("notice", "what is fictional, synthetic, simulated or recorded")):
        if not p.get(key):
            errors.append(f"project.{key} is required: {why}.")
    if p.get("pitch") and len(p["pitch"]) > 220:
        warnings.append("project.pitch is long. Recruiters read it first: aim for one sentence under about 200 characters.")
    for s in walk(cfg, "config", []):
        errors.append(f"{s} looks like a credential. Keys belong in the backend's environment, never in the page.")

    modes = cfg.get("modes", {})
    live = modes.get("live")
    available = []
    if live:
        stage = live.get("stage") or ("api" if live.get("endpoint") else "custom" if live.get("module") else "embed")
        target = live.get("endpoint") if stage == "api" else live.get("url", live.get("module")) if stage == "custom" else live.get("url")
        if placeholder(target):
            warnings.append("modes.live isn't connected yet (placeholder address). The page skips live mode until it is.")
        else:
            available.append("live")
            if not live.get("health") and stage != "custom":
                hint = ' Use {"type": "hf-space", "space": "owner/name"} for a Hugging Face Space.' if "hf.space" in str(target) else ""
                warnings.append(f"modes.live has no health check, so a sleeping backend can't be told apart from a working one.{hint}")
            hc = live.get("health")
            if isinstance(hc, dict) and hc.get("url") and placeholder(hc["url"]):
                errors.append("modes.live.health.url is still a placeholder, so live mode would always look down.")
            if live.get("headers") and any(SECRET_KEY.search(k) for k in live["headers"]):
                errors.append("modes.live.headers must not carry credentials.")
        if stage == "api":
            for f in live.get("inputs", []):
                if f.get("type", "text") in ("text", "textarea") and not f.get("maxLength"):
                    warnings.append(f"Input {f.get('name')} has no maxLength; the default cap ({500 if f.get('type') == 'textarea' else 200}) applies.")
            for b in live.get("output", []):
                if b.get("type") not in BLOCKS:
                    errors.append(f"modes.live.output block type {b.get('type')!r} isn't one of {', '.join(sorted(BLOCKS))}.")
        if stage == "custom" and not placeholder(live.get("module")) and not (base / live["module"]).exists():
            errors.append(f"modes.live.module {live['module']} doesn't exist.")
    if modes.get("sim", {}).get("module"):
        available.append("sim")
        if not (base / modes["sim"]["module"]).exists():
            errors.append(f"modes.sim.module {modes['sim']['module']} doesn't exist.")

    examples = cfg.get("examples", [])
    if len(examples) < 2:
        warnings.append("Give 2 or 3 examples so a visitor can see it work in one click.")
    ids = set()
    recorded = 0
    for i, ex in enumerate(examples):
        label = f"examples[{i}] ({ex.get('id', '?')})"
        if not ex.get("label"):
            errors.append(f"{label} needs a label.")
        if ex.get("id") in ids:
            errors.append(f"{label}: duplicate id.")
        ids.add(ex.get("id"))
        if ex.get("recording"):
            recorded += 1
            check_recording(base / ex["recording"], label)
        if ex.get("explain") and len(ex["explain"]) != 3:
            warnings.append(f"{label}: explain works best as exactly 3 plain sentences.")
    for r in modes.get("replay", {}).get("recordings", []):
        recorded += 1
        check_recording(base / r, "modes.replay")
    if recorded:
        available.append("replay")
    elif "live" in available:
        warnings.append("No recordings: if the live demo is down, visitors see an error instead of a recorded run.")
    if not available:
        errors.append("Nothing to show: connect modes.live, add a recording to an example, or add modes.sim.")

    if cfg.get("layout") == "detailed":
        labels = {a.get("label", "").lower() for a in cfg.get("artifacts", [])}
        missing = [a for a in ARTIFACTS if a.lower() not in labels]
        if missing:
            warnings.append(f"Customer artifacts missing from 'artifacts': {', '.join(missing)}.")
    elif not (p.get("links") or {}).get("blog") and not (p.get("links") or {}).get("readme"):
        warnings.append("No links.blog or links.readme: the How it works button won't show.")
    for link in [*(p.get("links") or {}).values(), *(a.get("href") for a in cfg.get("artifacts", []))]:
        if link and "REPLACE" in str(link):
            warnings.append(f"A link still has a placeholder: {link}")

    print(f"{path}: {len(errors)} error(s), {len(warnings)} warning(s). Modes that will show: {', '.join(available) or 'none'}.")
    for e in errors:
        print(f"  error    {e}")
    for w in warnings:
        print(f"  warning  {w}")
    return 1 if errors else 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(2)
    sys.exit(main(Path(sys.argv[1])))
