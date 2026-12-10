#!/usr/bin/env python3
"""Record real runs of an API demo, so the page can replay them when the backend is down.

    python3 demo-ui/tools/record.py demo.config.json --model claude-haiku-4-5
    python3 demo-ui/tools/record.py demo.config.json --only wire-fee --dry-run

For every example (or --only one), it sends the example's inputs to modes.live.endpoint
exactly as the page would, saves recordings/<id>.json in the replay format with
"source": "recorded", today's date and the model, and points the example at it.
Emails, keys and private hostnames are scrubbed from what it saves. If the response has a
"trace" list of steps ({t_ms, type, label, payload}), those become the replay's steps.
Run it from a machine that can reach the backend; nothing secret is sent or stored.
Standard library only.
"""
from __future__ import annotations

import argparse
import datetime
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

SCRUB = [
    (re.compile(r"(sk-ant-|sk-proj-|ghp_|github_pat_|xox[abpr]-|hf_)[A-Za-z0-9_-]{8,}|\bAKIA[0-9A-Z]{16}\b"), "[redacted]"),
    (re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"), "[email]"),
    (re.compile(r"\b(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|[a-z0-9-]+\.(internal|local|corp|lan))\b", re.I), "[host]"),
]


def scrub(value):
    if isinstance(value, dict):
        return {k: scrub(v) for k, v in value.items()}
    if isinstance(value, list):
        return [scrub(v) for v in value]
    if isinstance(value, str):
        for rx, repl in SCRUB:
            value = rx.sub(repl, value)
    return value


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("config", type=Path)
    ap.add_argument("--model", help="model name to show on the label (default: the response's 'model' field)")
    ap.add_argument("--only", help="record one example id")
    ap.add_argument("--dry-run", action="store_true", help="print what would be sent, change nothing")
    args = ap.parse_args()

    cfg = json.loads(args.config.read_text())
    live = (cfg.get("modes") or {}).get("live") or {}
    endpoint = live.get("endpoint")
    if (live.get("stage") or "api") != "api" or not endpoint or endpoint.upper().startswith("REPLACE"):
        print("record.py needs modes.live.stage 'api' with a real endpoint. Embed demos are recorded by hand.")
        return 1
    inputs = live.get("inputs") or [{"name": "prompt"}]
    method = (live.get("method") or "POST").upper()
    base = args.config.parent
    today = datetime.date.today().isoformat()
    changed = False

    for ex in cfg.get("examples", []):
        if args.only and ex.get("id") != args.only:
            continue
        values = ex.get("inputs") or ({inputs[0]["name"]: ex["prompt"]} if ex.get("prompt") else None)
        if not values:
            continue
        payload = {**(live.get("extra") or {}), **values, "example": ex["id"]}
        print(f"{ex['id']}: {method} {endpoint} {json.dumps(payload)[:120]}")
        if args.dry_run:
            continue
        url, data = endpoint, None
        if method == "GET":
            url += ("&" if "?" in url else "?") + urllib.parse.urlencode(payload)
        else:
            data = json.dumps(payload).encode()
        req = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json", "Accept": "application/json"})
        started = time.monotonic()
        try:
            with urllib.request.urlopen(req, timeout=max(30, live.get("timeoutMs", 20000) / 1000)) as res:
                response = json.loads(res.read().decode())
        except (urllib.error.URLError, ValueError) as e:
            print(f"  failed: {e}. Nothing saved for this one.")
            continue
        took = int((time.monotonic() - started) * 1000)
        model = args.model or response.get("model")
        if not model:
            print("  no model name: pass --model so the label can say which model answered.")
            return 1
        question = next(iter(values.values()))
        steps = [{"t_ms": 0, "type": "message", "label": "Visitor", "payload": {"text": str(question)}}]
        steps += response.pop("trace", None) or [{"t_ms": max(800, min(took, 4000)), "type": "event", "label": "Response received", "payload": {"took_ms": took}}]
        rec = scrub({"id": ex["id"], "title": ex.get("label", ex["id"]), "source": "recorded", "recorded_at": today, "model": model,
                     "steps": steps, "outcome": {"summary": ex.get("expect") or "Answered"}, "request": payload, "response": response})
        out = base / "recordings" / f"{ex['id']}.json"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(rec, indent=2, ensure_ascii=False) + "\n")
        print(f"  saved {out.relative_to(base)} ({took} ms)")
        if ex.get("recording") != f"recordings/{ex['id']}.json":
            ex["recording"] = f"recordings/{ex['id']}.json"
            changed = True
    if changed:
        args.config.write_text(json.dumps(cfg, indent=2, ensure_ascii=False) + "\n")
        print(f"updated {args.config.name} to point the examples at their recordings")
    return 0


if __name__ == "__main__":
    import urllib.parse  # noqa: E402  (only needed for GET endpoints)
    sys.exit(main())
