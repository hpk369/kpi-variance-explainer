"""Uptime check for the live demo, run on a schedule by .github/workflows/uptime.yml.

Asks the agent one suggested question the same way the Space does and fails (exit 1) unless it gets a live,
number-checked answer. An answer from the Hugging Face backup counts as live but is flagged, because it means
Databricks is refusing model calls. Northlake Bank is fictional; all data is synthetic.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from agent.graph import run  # noqa: E402
from space import fallback  # noqa: E402

QUESTION = os.environ.get("UPTIME_QUESTION", "Are there any reconciliation breaks?")


def main() -> int:
    try:
        work = run(QUESTION)
    except Exception as ex:   # noqa: BLE001 - any failure is a failed check
        print(f"::error::No live answer: {type(ex).__name__}: {str(ex)[:400]}")
        return 1
    backend = fallback.work_backend_error(work)
    nc = work.get("number_check") or {}
    models = ", ".join(work.get("models") or []) or "-"
    print(f"outcome={work.get('outcome')} number_check={'passed' if nc.get('passed') else 'failed'} "
          f"models={models} seconds={(work.get('latency_ms') or 0) / 1000:.1f}")
    if backend:
        print(f"::error::The SQL tools couldn't reach Databricks, so the Space would show a recorded answer: {backend[:300]}")
        return 1
    if work.get("outcome") != "answered" or not nc.get("passed"):
        print("::error::The agent ran but didn't produce a number-checked answer.")
        return 1
    if "Hugging Face backup" in models:
        print("::warning::Live, but on the Hugging Face backup: Databricks is refusing model calls right now.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
