"""Thin Databricks client: SQL warehouse, model calls (Unity Gateway first, Serving second, then a Hugging Face
backup), Vector Search status."""
from __future__ import annotations

import time
from functools import lru_cache

import requests

from common import config

# Unity Gateway names models system.ai.<name>; the older Serving API names them databricks-<name>.
ROUTES = {
    "gateway": ("/ai-gateway/mlflow/v1", "system.ai.{}"),
    "serving": ("/serving-endpoints", "databricks-{}"),
}
_working_route: dict[str, str] = {}

# Backup route: if Databricks refuses model calls (Free Edition quota, outage), the same open model is called on
# Hugging Face Inference Providers. Only models listed in constants.yaml (hf_backup.models) have a backup, and
# only when HF_TOKEN is set. Figures still come only from the governed SQL functions on Databricks.
HF_LABEL = "Hugging Face backup"
DBX_PAUSE_S = 300   # after Databricks refuses a model call, go straight to the backup for this long
_dbx_paused_until = 0.0


def _bare(name: str) -> str:
    for prefix in ("system.ai.", "databricks-"):
        if name.startswith(prefix):
            return name[len(prefix):]
    return name


# ---------- SQL warehouse ----------

def _sql_connection():
    from databricks import sql  # databricks-sql-connector

    return sql.connect(
        server_hostname=config.host().replace("https://", ""),
        http_path=f"/sql/1.0/warehouses/{config.env('DATABRICKS_WAREHOUSE_ID')}",
        access_token=config.env("DATABRICKS_TOKEN"),
        _socket_timeout=60,  # fail in minutes, not the 15-minute default
        _retry_stop_after_attempts_count=3,
        _retry_stop_after_attempts_duration=120,
    )


def sql(query: str, params: dict | None = None) -> list[dict]:
    """Run one statement and return rows as dicts (empty list for DDL)."""
    with _sql_connection() as conn, conn.cursor() as cur:
        if params:
            cur.execute(query, params)
        else:
            cur.execute(query)
        if cur.description is None:
            return []
        cols = [c[0] for c in cur.description]
        return [dict(zip(cols, row)) for row in cur.fetchall()]


# ---------- Models ----------

@lru_cache(maxsize=4)
def _client(route: str):
    from openai import OpenAI

    if route == "hf":
        return OpenAI(api_key=config.env("HF_TOKEN"), base_url=_hf()["base_url"], timeout=60, max_retries=1)
    path, _ = ROUTES[route]
    return OpenAI(api_key=config.env("DATABRICKS_TOKEN"), base_url=config.host() + path, timeout=60, max_retries=1)


def _hf() -> dict:
    return config.constants().get("hf_backup") or {}


def hf_model(bare: str) -> str | None:
    """The Hugging Face id of a model's backup, or None if it has none or HF_TOKEN isn't set."""
    if not config.env("HF_TOKEN", required=False):
        return None
    return (_hf().get("models") or {}).get(bare)


def _call(model: str, fn):
    """Databricks first (the route that worked last time, then the other), then the Hugging Face backup.
    Returns (result, route, full_model_name)."""
    global _dbx_paused_until
    bare = _bare(model)
    backup = hf_model(bare)
    errors: list[str] = []

    def attempt(route: str, full: str, waits: tuple):
        for wait in waits + (None,):
            try:
                result = fn(_client(route), full)
                _working_route[bare] = route
                return result
            except Exception as ex:
                if wait is not None and _rate_limited(ex):   # quota per minute: wait, then same route again
                    time.sleep(wait)
                    continue
                errors.append(f"{route}: {str(ex)[:120]}")
                return None

    if time.time() < _dbx_paused_until:   # set only when a model with a backup was refused by every Databricks route
        errors.append("databricks: skipped, it refused model calls in the last few minutes")
    else:
        order = [_working_route[bare]] if _working_route.get(bare) in ROUTES else []
        order += [r for r in ROUTES if r not in order]
        for route in order:
            full = ROUTES[route][1].format(bare)
            # With a backup there's no point sitting out a per-minute rate limit: move on to it
            result = attempt(route, full, () if backup else RATE_LIMIT_WAITS)
            if result is not None:
                return result, route, full
        if backup:
            _dbx_paused_until = time.time() + DBX_PAUSE_S
    if backup:
        result = attempt("hf", backup, RATE_LIMIT_WAITS)
        if result is not None:
            return result, "hf", backup
    raise RuntimeError(f"Model {bare} failed on every route. " + " | ".join(errors))


RATE_LIMIT_WAITS = (20, 40, 60)   # seconds; Free Edition limits output tokens per minute per workspace


def _rate_limited(ex: Exception) -> bool:
    text = str(ex)
    return "429" in text or "REQUEST_LIMIT_EXCEEDED" in text or "rate limit" in text.lower()


def chat(messages: list[dict], model: str | None = None, **kwargs):
    """OpenAI-style chat completion. kwargs: tools, max_tokens, temperature..."""
    model = model or config.model("llm")
    response, _, _ = _call(model, lambda c, m: c.chat.completions.create(model=m, messages=messages, **kwargs))
    return response


def embed(texts: list[str], model: str | None = None) -> list[list[float]]:
    model = model or config.model("embedding")
    response, _, _ = _call(model, lambda c, m: c.embeddings.create(model=m, input=texts))
    return [d.embedding for d in response.data]


def model_route(model: str) -> str | None:
    return _working_route.get(_bare(model))


def model_label(model: str) -> str:
    """How "Show your work" names a model: with "(Hugging Face backup)" when the backup answered."""
    return f"{model} ({HF_LABEL})" if model_route(model) == "hf" else model


# ---------- Vector Search ----------

def _api(method: str, path: str, **kwargs) -> dict:
    r = requests.request(
        method,
        config.host() + path,
        headers={"Authorization": f"Bearer {config.env('DATABRICKS_TOKEN')}"},
        timeout=30,
        **kwargs,
    )
    r.raise_for_status()
    return r.json() if r.content else {}


def vs_endpoint_state(name: str | None = None) -> str:
    name = name or config.env("VS_ENDPOINT", config.constants()["vector_search"]["endpoint"], required=False)
    info = _api("GET", f"/api/2.0/vector-search/endpoints/{name}")
    return info.get("endpoint_status", {}).get("state", "UNKNOWN")


DOC_COLUMNS = ["chunk_id", "doc_id", "doc_type", "title", "section", "text"]


def vs_index_name() -> str:
    return config.env("VS_INDEX", config.constants()["vector_search"]["index"], required=False)


@lru_cache(maxsize=4)
def vs_index_info(name: str) -> dict:
    return _api("GET", f"/api/2.0/vector-search/indexes/{name}")


def vs_query(query: str, k: int = 5, columns: list[str] | None = None, filters: dict | None = None,
             index: str | None = None) -> list[dict]:
    """Top-k chunks for a question, best first, each with a `score`. Works for a managed-embedding index
    (sends the text) and a self-managed one (embeds the question here first). filters e.g. {"doc_type": "glossary"}."""
    import json

    index = index or vs_index_name()
    spec = vs_index_info(index).get("delta_sync_index_spec", {})
    body: dict = {"columns": columns or DOC_COLUMNS, "num_results": k}
    if spec.get("embedding_source_columns"):
        body["query_text"] = query
    else:
        body["query_vector"] = embed([query])[0]
    if filters:
        body["filters_json"] = json.dumps(filters)
    res = _api("POST", f"/api/2.0/vector-search/indexes/{index}/query", json=body)
    cols = [c["name"] for c in res.get("manifest", {}).get("columns", [])]
    return [dict(zip(cols, row)) for row in (res.get("result", {}) or {}).get("data_array", []) or []]


def timed(fn, *args, **kwargs):
    t0 = time.time()
    out = fn(*args, **kwargs)
    return out, time.time() - t0
