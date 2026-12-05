from bancada import tasks as T


def test_registry_ids_are_unique_and_complete():
    ids = [t.id for t in T.TASKS]
    assert len(ids) == len(set(ids))
    for task in T.TASKS:
        info = task.info()
        assert info.id == task.id
        if task.kind != "speed":
            assert task.dataset and task.convert is not None


def test_mmlu_pro_converter():
    rows = [
        {"question_id": 7, "question": "2+2?", "options": ["3", "4", "5"], "answer_index": 1, "category": "math"},
        {"question_id": 8, "question": "broken", "options": [], "answer_index": 0, "category": "x"},
    ]
    items = T.get("mmlu-pro").convert(T.get("mmlu-pro"), rows, {}, "default")
    assert len(items) == 1
    assert items[0].answer == 1 and items[0].group == "math"


def test_labelled_choice_converter_skips_nullified():
    task = T.get("enem")
    rows = [
        {"id": "a", "question": "Q?", "choices": {"text": ["x", "y"], "label": ["A", "B"]}, "answerKey": "B"},
        {"id": "b", "question": "Q?", "choices": {"text": ["x"], "label": ["A"]}, "answerKey": "A", "nullified": True},
        {"id": "c", "question": "Q?", "choices": {"text": ["x"], "label": ["A"]}, "answerKey": "Z"},
    ]
    items = task.convert(task, rows, {}, "default")
    assert [i.id for i in items] == ["a"]
    assert items[0].answer == 1


def test_gsm8k_converter():
    task = T.get("gsm8k")
    items = task.convert(task, [{"question": "How many?", "answer": "steps\n#### 1,234"}], {}, "main")
    assert items[0].answer == "1234"


def test_class_label_converter_uses_feature_names():
    task = T.get("sst2")
    features = {"label": {"_type": "ClassLabel", "names": ["negative", "positive"]}}
    items = task.convert(task, [{"sentence": "great movie", "label": 1}], features, "default")
    assert items[0].labels == ["negative", "positive"]
    assert items[0].gold == "positive"


def test_fast_decisions_converter_keeps_heads():
    task = T.get("fast-decisions")
    row = {
        "input": "Text",
        "output": {
            "classifications": [
                {
                    "task": "genres",
                    "labels": ["kids", "drama", "horror"],
                    "true_label": ["kids", "drama"],
                    "multi_label": True,
                },
                {"task": "format", "labels": ["film", "series"], "true_label": ["series"], "multi_label": False},
            ]
        },
    }
    items = task.convert(task, [row], {}, "screen_tags")
    assert len(items) == 1
    heads = items[0].heads
    assert [h.name for h in heads] == ["genres", "format"]
    assert heads[0].multi_label and heads[0].gold == ["kids", "drama"]
    assert items[0].group == "screen_tags"


def test_prompts_render():
    item = T.McqItem(id="1", question="Capital of France?", choices=["Paris", "Rome"], answer=0, group="geography")
    prompt = T.mcq_prompt(item, "en")
    assert "A. Paris" in prompt and "B. Rome" in prompt and "geography" in prompt
    assert "Responda" in T.mcq_prompt(item, "pt")
    head = T.DecisionHead(name="format", labels=["film", "series"], gold=["film"])
    decision = T.decision_prompt(T.DecisionItem(id="x", text="A movie", heads=[head]), head)
    assert "film, series" in decision
