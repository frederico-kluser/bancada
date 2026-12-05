import httpx
import pytest
import respx

from bancada.engines.lmstudio import LMStudio, LMStudioError
from bancada.schemas import LmStudioSettings

BASE = "http://127.0.0.1:1234"


@pytest.fixture
def lm():
    return LMStudio(lambda: LmStudioSettings(base_url=BASE))


@respx.mock
async def test_choose_parses_structured_answer(lm):
    route = respx.post(f"{BASE}/v1/chat/completions").mock(
        return_value=httpx.Response(
            200,
            json={"choices": [{"message": {"content": '{"answer": "B"}'}}], "usage": {"completion_tokens": 6}},
        )
    )
    chosen, _latency, usage = await lm.choose("m", "prompt", ["A", "B", "C"])
    assert chosen == ["B"]
    assert usage["completion_tokens"] == 6
    body = route.calls[0].request.content.decode()
    assert '"reasoning_effort":"none"' in body.replace(" ", "")
    assert '"enum":["A","B","C"]' in body.replace(" ", "")


@respx.mock
async def test_choose_multi_and_garbage(lm):
    respx.post(f"{BASE}/v1/chat/completions").mock(
        side_effect=[
            httpx.Response(200, json={"choices": [{"message": {"content": '{"answer": ["x", "y"]}'}}]}),
            httpx.Response(200, json={"choices": [{"message": {"content": "not json"}}]}),
        ]
    )
    assert (await lm.choose("m", "p", ["x", "y"], multi=True))[0] == ["x", "y"]
    assert (await lm.choose("m", "p", ["x", "y"]))[0] == []


@respx.mock
async def test_chat_returns_message_and_stats(lm):
    respx.post(f"{BASE}/api/v1/chat").mock(
        return_value=httpx.Response(
            200,
            json={
                "output": [
                    {"type": "reasoning", "content": "thinking"},
                    {"type": "message", "content": "Answer: 5"},
                ],
                "stats": {"tokens_per_second": 80.5, "input_tokens": 12},
            },
        )
    )
    reply = await lm.chat("m", "2+3?", max_tokens=32)
    assert reply.text == "Answer: 5"
    assert reply.reasoning == "thinking"
    assert reply.stats["tokens_per_second"] == 80.5


@respx.mock
async def test_systemone(lm):
    respx.post(f"{BASE}/v1/systemone").mock(
        return_value=httpx.Response(200, json={"answers": {"route": {"type": "choice", "choice": "billing"}}})
    )
    answers, _ = await lm.systemone("m", "charged twice", {"route": {"type": "choice", "criteria": {"billing": None}}})
    assert answers["route"]["choice"] == "billing"


@respx.mock
async def test_errors_are_typed(lm):
    respx.post(f"{BASE}/api/v1/chat").mock(return_value=httpx.Response(400, json={"error": {"message": "bad model"}}))
    with pytest.raises(LMStudioError, match="bad model"):
        await lm.chat("m", "x", max_tokens=4)
    respx.get(f"{BASE}/api/v1/models").mock(side_effect=httpx.ConnectError("refused"))
    assert await lm.reachable() is False


def test_runtime_description():
    assert LMStudio.describe_runtime("llama.cpp-win-x86_64-nvidia-cuda13-avx2", "2.86.0") == (
        "llama.cpp 2.86.0 · CUDA 13",
        True,
    )
    assert LMStudio.describe_runtime("llama.cpp-win-x86_64-avx2", "1.0")[1] is False


def test_match_local_and_load_ref():
    local = [
        {"modelKey": "lfm3-1.7b", "path": "LiquidAI/LFM3-1.7B-GGUF/LFM3-1.7B-Q8_0.gguf", "variants": None},
        {
            "modelKey": "qwen",
            "path": "Qwen/X-GGUF/X-Q4_K_M.gguf",
            "variants": ["qwen@q4_k_m", "qwen@q8_0"],
        },
    ]
    hit = LMStudio.match_local(local, "LiquidAI/LFM3-1.7B-GGUF", "LFM3-1.7B-Q8_0.gguf")
    assert hit is not None and LMStudio.load_ref(hit, "Q8_0") == "lfm3-1.7b"
    hit = LMStudio.match_local(local, "Qwen/X-GGUF", "X-Q4_K_M.gguf")
    assert LMStudio.load_ref(hit, "Q8_0") == "qwen@q8_0"
    assert LMStudio.match_local(local, "Other/Repo", "file.gguf") is None


@respx.mock
async def test_error_bodies_with_any_shape_raise(lm):
    respx.post(f"{BASE}/v1/systemone").mock(
        side_effect=[
            # LM Studio answers unknown routes with HTTP 200 and a string error.
            httpx.Response(200, json={"error": "Unexpected endpoint or method. (POST /v1/systemone)"}),
            httpx.Response(400, json={"error": "plain string"}),
        ]
    )
    with pytest.raises(LMStudioError, match="Unexpected endpoint"):
        await lm.systemone("m", "state", {"q": {"type": "noul", "instructions": "?"}})
    with pytest.raises(LMStudioError, match="plain string"):
        await lm.systemone("m", "state", {"q": {"type": "noul", "instructions": "?"}})
