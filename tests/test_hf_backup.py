"""The Hugging Face backup route in common/dbx.py: used only when Databricks refuses, then for a few minutes."""
import pytest

from common import dbx

REFUSED = "Error code: 400 - BAD_REQUEST: Cannot create or query foundation model endpoints, please try again later."


@pytest.fixture
def routes(monkeypatch):
    """Fake clients: records (route, model) per call; `down` is the set of routes that raise."""
    calls, down = [], set()

    class Client:
        def __init__(self, route):
            self.route = route

    def fn(client, model):
        calls.append((client.route, model))
        if client.route in down:
            raise RuntimeError(REFUSED)
        return f"ok from {client.route}"

    monkeypatch.setattr(dbx, "_client", lambda route: Client(route))
    monkeypatch.setattr(dbx, "_working_route", {})
    monkeypatch.setattr(dbx, "_dbx_paused_until", 0.0)
    monkeypatch.setenv("HF_TOKEN", "test-token")
    return calls, down, fn


def test_databricks_first_when_it_works(routes):
    calls, down, fn = routes
    result, route, full = dbx._call("gpt-oss-120b", fn)
    assert (result, route, full) == ("ok from gateway", "gateway", "system.ai.gpt-oss-120b")
    assert calls == [("gateway", "system.ai.gpt-oss-120b")]
    assert dbx.model_label("gpt-oss-120b") == "gpt-oss-120b"


def test_backup_when_databricks_refuses(routes):
    calls, down, fn = routes
    down.update({"gateway", "serving"})
    result, route, full = dbx._call("gpt-oss-120b", fn)
    assert (route, full) == ("hf", "openai/gpt-oss-120b")
    assert [c[0] for c in calls] == ["gateway", "serving", "hf"]
    assert dbx.model_label("gpt-oss-120b") == "gpt-oss-120b (Hugging Face backup)"


def test_databricks_skipped_for_a_while_after_refusal(routes):
    calls, down, fn = routes
    down.update({"gateway", "serving"})
    dbx._call("gpt-oss-120b", fn)
    calls.clear()
    dbx._call("gpt-oss-120b", fn)
    assert [c[0] for c in calls] == ["hf"]
    with pytest.raises(RuntimeError, match="skipped"):   # a model with no backup fails fast instead of retrying
        dbx._call("qwen35-122b-a10b", fn)


def test_databricks_tried_again_after_the_pause(routes, monkeypatch):
    calls, down, fn = routes
    down.update({"gateway", "serving"})
    dbx._call("gpt-oss-120b", fn)
    down.clear()
    monkeypatch.setattr(dbx, "_dbx_paused_until", 0.0)
    calls.clear()
    _, route, _ = dbx._call("gpt-oss-120b", fn)
    assert route == "gateway"
    assert dbx.model_label("gpt-oss-120b") == "gpt-oss-120b"


def test_no_backup_without_token(routes, monkeypatch):
    calls, down, fn = routes
    monkeypatch.delenv("HF_TOKEN")
    down.update({"gateway", "serving"})
    with pytest.raises(RuntimeError, match="failed on every route"):
        dbx._call("gpt-oss-120b", fn)
    assert "hf" not in [c[0] for c in calls]
    assert dbx._dbx_paused_until == 0.0


def test_model_without_backup_keeps_old_behaviour(routes):
    calls, down, fn = routes
    down.update({"gateway", "serving"})
    with pytest.raises(RuntimeError):
        dbx._call("qwen35-122b-a10b", fn)
    assert [c[0] for c in calls] == ["gateway", "serving"]
