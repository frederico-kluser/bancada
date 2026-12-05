"""Benchmark task registry: datasets, item conversion and prompts.

Every quality task maps public Hugging Face dataset rows to typed items. Items
are sampled with a fixed seed so every model sees exactly the same questions.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from .datasets import class_names
from .schemas import DatasetInfo, TaskInfo
from .scoring import gsm8k_gold, letters

# ---------------------------------------------------------------- items


@dataclass
class McqItem:
    id: str
    question: str
    choices: list[str]
    answer: int
    group: str | None = None


@dataclass
class MathItem:
    id: str
    question: str
    answer: str
    group: str | None = None


@dataclass
class ClassItem:
    id: str
    text: str
    labels: list[str]
    gold: str
    group: str | None = None


@dataclass
class DecisionHead:
    name: str
    labels: list[str]
    gold: list[str]
    multi_label: bool = False


@dataclass
class DecisionItem:
    id: str
    text: str
    heads: list[DecisionHead]
    group: str | None = None


Item = McqItem | MathItem | ClassItem | DecisionItem
Converter = Callable[["TaskDef", list[dict[str, Any]], dict[str, Any], str], list[Any]]


@dataclass(frozen=True)
class TaskDef:
    id: str
    name: str
    description: str
    category: str
    kind: str
    applies_to: tuple[str, ...]
    metric: str
    language: str
    dataset: str | None = None
    configs: tuple[str, ...] = ("default",)
    split: str = "test"
    license: str | None = None
    rows: int | None = None
    default_samples: int = 100
    seconds_per_item: float = 0.1
    instruction: str = ""
    head: str = "label"
    convert: Converter | None = None
    label_map: dict[str, str] = field(default_factory=dict)

    def info(self) -> TaskInfo:
        dataset = None
        if self.dataset:
            config = None if self.configs == ("default",) else ",".join(self.configs)
            if config and len(self.configs) > 3:
                config = f"{len(self.configs)} configs"
            dataset = DatasetInfo(
                id=self.dataset,
                config=config,
                split=self.split,
                url=f"https://huggingface.co/datasets/{self.dataset}",
                license=self.license,
                rows=self.rows,
            )
        return TaskInfo(
            id=self.id,
            name=self.name,
            description=self.description,
            category=self.category,  # type: ignore[arg-type]
            kind=self.kind,  # type: ignore[arg-type]
            applies_to=list(self.applies_to),  # type: ignore[arg-type]
            metric=self.metric,
            language=self.language,
            dataset=dataset,
            default_samples=self.default_samples,
            seconds_per_item=self.seconds_per_item,
        )


# ---------------------------------------------------------------- converters


def _mmlu_pro(task: TaskDef, rows: list[dict[str, Any]], _f: dict[str, Any], _c: str) -> list[Any]:
    out = []
    for row in rows:
        options = [str(o) for o in row.get("options") or []]
        idx = row.get("answer_index")
        if not options or idx is None or not 0 <= int(idx) < len(options):
            continue
        out.append(
            McqItem(
                id=str(row.get("question_id")),
                question=str(row["question"]).strip(),
                choices=options,
                answer=int(idx),
                group=str(row.get("category") or "") or None,
            )
        )
    return out


def _mmlu(task: TaskDef, rows: list[dict[str, Any]], _f: dict[str, Any], _c: str) -> list[Any]:
    out = []
    for i, row in enumerate(rows):
        choices = [str(c) for c in row.get("choices") or []]
        if len(choices) < 2:
            continue
        out.append(
            McqItem(
                id=f"mmlu-{i}",
                question=str(row["question"]).strip(),
                choices=choices,
                answer=int(row["answer"]),
                group=str(row.get("subject") or "").replace("_", " ") or None,
            )
        )
    return out


def _labelled_choices(task: TaskDef, rows: list[dict[str, Any]], _f: dict[str, Any], _c: str) -> list[Any]:
    """ARC, ENEM and OAB: choices {text: [...], label: [...]}, answerKey is one of the labels."""
    out = []
    for i, row in enumerate(rows):
        if row.get("nullified"):
            continue
        choices = row.get("choices") or {}
        texts = [str(t) for t in choices.get("text") or []]
        labels = [str(lbl) for lbl in choices.get("label") or []]
        key = str(row.get("answerKey") or "").strip()
        if not texts or key not in labels:
            continue
        group = row.get("exam_year") or row.get("question_type") or None
        out.append(
            McqItem(
                id=str(row.get("id") or f"{task.id}-{i}"),
                question=str(row["question"]).strip(),
                choices=texts,
                answer=labels.index(key),
                group=str(group) if group else None,
            )
        )
    return out


def _gsm8k(task: TaskDef, rows: list[dict[str, Any]], _f: dict[str, Any], _c: str) -> list[Any]:
    out = []
    for i, row in enumerate(rows):
        gold = gsm8k_gold(str(row["answer"]))
        if gold is not None:
            out.append(MathItem(id=f"gsm8k-{i}", question=str(row["question"]).strip(), answer=gold))
    return out


def _class_label(text_key: str, label_key: str = "label") -> Converter:
    def convert(task: TaskDef, rows: list[dict[str, Any]], features: dict[str, Any], _c: str) -> list[Any]:
        names = class_names(features, label_key)
        labels = [task.label_map.get(n, n) for n in names]
        out = []
        for i, row in enumerate(rows):
            value = row.get(label_key)
            if value is None or not 0 <= int(value) < len(labels):
                continue
            out.append(
                ClassItem(
                    id=f"{task.id}-{i}",
                    text=str(row[text_key]).strip(),
                    labels=labels,
                    gold=labels[int(value)],
                )
            )
        return out

    return convert


def _assin2(task: TaskDef, rows: list[dict[str, Any]], _f: dict[str, Any], _c: str) -> list[Any]:
    out = []
    for row in rows:
        judgment = row.get("entailment_judgment")
        if judgment is None:
            continue
        out.append(
            ClassItem(
                id=f"assin2-{row.get('sentence_pair_id')}",
                text=f"Premissa: {row['premise']}\nHipótese: {row['hypothesis']}",
                labels=["sim", "não"],
                gold="sim" if int(judgment) == 1 else "não",
            )
        )
    return out


def _fast_decisions(task: TaskDef, rows: list[dict[str, Any]], _f: dict[str, Any], config: str) -> list[Any]:
    out = []
    for i, row in enumerate(rows):
        heads = []
        for head in (row.get("output") or {}).get("classifications") or []:
            labels = [str(lbl) for lbl in head.get("labels") or []]
            gold = [str(lbl) for lbl in head.get("true_label") or []]
            if labels and gold:
                heads.append(
                    DecisionHead(
                        name=str(head.get("task") or "decision"),
                        labels=labels,
                        gold=gold,
                        multi_label=bool(head.get("multi_label")),
                    )
                )
        if heads:
            out.append(DecisionItem(id=f"{config}-{i}", text=str(row["input"]), heads=heads, group=config))
    return out


FAST_DECISION_DOMAINS = (
    "agent_handoff",
    "banking_intent",
    "benefits_request",
    "clinic_request",
    "document_type",
    "email_triage",
    "news_topic",
    "paper_field",
    "product_feedback",
    "restaurant_review",
    "review_sentiment",
    "screen_tags",
    "sports_recap",
    "support_intent",
    "support_topic",
    "ticket_route",
    "travel_request",
)

# ---------------------------------------------------------------- registry

TASKS: tuple[TaskDef, ...] = (
    TaskDef(
        id="mmlu-pro",
        name="MMLU-Pro",
        description="Harder 10-option successor of MMLU across 14 disciplines (knowledge + reasoning).",
        category="knowledge",
        kind="mcq",
        applies_to=("llm",),
        metric="accuracy",
        language="en",
        dataset="TIGER-Lab/MMLU-Pro",
        split="test",
        license="MIT",
        rows=12032,
        default_samples=200,
        seconds_per_item=0.12,
        convert=_mmlu_pro,
    ),
    TaskDef(
        id="mmlu",
        name="MMLU",
        description="57-subject multiple-choice exam of world knowledge (4 options).",
        category="knowledge",
        kind="mcq",
        applies_to=("llm",),
        metric="accuracy",
        language="en",
        dataset="cais/mmlu",
        configs=("all",),
        split="test",
        license="MIT",
        rows=14042,
        default_samples=200,
        seconds_per_item=0.08,
        convert=_mmlu,
    ),
    TaskDef(
        id="arc-challenge",
        name="ARC-Challenge",
        description="Grade-school science questions that defeat retrieval and co-occurrence baselines.",
        category="reasoning",
        kind="mcq",
        applies_to=("llm",),
        metric="accuracy",
        language="en",
        dataset="allenai/ai2_arc",
        configs=("ARC-Challenge",),
        split="test",
        license="CC-BY-SA-4.0",
        rows=1172,
        default_samples=200,
        seconds_per_item=0.08,
        convert=_labelled_choices,
    ),
    TaskDef(
        id="gsm8k",
        name="GSM8K",
        description="Grade-school math word problems solved step by step; exact numeric answer.",
        category="math",
        kind="math",
        applies_to=("llm",),
        metric="accuracy",
        language="en",
        dataset="openai/gsm8k",
        configs=("main",),
        split="test",
        license="MIT",
        rows=1319,
        default_samples=100,
        seconds_per_item=1.6,
        convert=_gsm8k,
    ),
    TaskDef(
        id="enem",
        name="ENEM",
        description="Brazilian national high-school exam (ENEM 2009-2023), 5-option questions in Portuguese.",
        category="portuguese",
        kind="mcq",
        applies_to=("llm",),
        metric="accuracy",
        language="pt",
        dataset="eduagarcia/enem_challenge",
        split="train",
        license="MIT",
        rows=1432,
        default_samples=200,
        seconds_per_item=0.12,
        convert=_labelled_choices,
    ),
    TaskDef(
        id="oab",
        name="OAB Exams",
        description="Brazilian Bar Association exams (2010-2018), 4-option law questions in Portuguese.",
        category="portuguese",
        kind="mcq",
        applies_to=("llm",),
        metric="accuracy",
        language="pt",
        dataset="eduagarcia/oab_exams",
        split="train",
        license="CC-BY-SA-4.0",
        rows=2210,
        default_samples=200,
        seconds_per_item=0.1,
        convert=_labelled_choices,
    ),
    TaskDef(
        id="fast-decisions",
        name="Fast Decisions",
        description=(
            "Fastino's operational decision suite: 17 domains (intent, routing, triage, sentiment, handoff, "
            "severity...), single- and multi-label heads, exact set match per decision, averaged over domains. "
            "Uses the public development split (100 per domain); published numbers use a held-out test split."
        ),
        category="decision",
        kind="decision",
        applies_to=("llm", "decision"),
        metric="macro_accuracy",
        language="en",
        dataset="fastino/fast-decisions",
        configs=FAST_DECISION_DOMAINS,
        split="train",
        license="Apache-2.0",
        rows=1700,
        default_samples=0,
        seconds_per_item=0.05,
        convert=_fast_decisions,
    ),
    TaskDef(
        id="banking77",
        name="Banking77",
        description="Fine-grained intent detection: 77 online-banking intents.",
        category="decision",
        kind="classification",
        applies_to=("llm", "decision"),
        metric="accuracy",
        language="en",
        dataset="PolyAI/banking77",
        split="test",
        license="CC-BY-4.0",
        rows=3080,
        default_samples=300,
        seconds_per_item=0.06,
        instruction="What is the intent of this online banking customer message?",
        head="intent",
        convert=_class_label("text"),
    ),
    TaskDef(
        id="ag-news",
        name="AG News",
        description="News topic classification into World, Sports, Business and Sci/Tech.",
        category="decision",
        kind="classification",
        applies_to=("llm", "decision"),
        metric="accuracy",
        language="en",
        dataset="fancyzhx/ag_news",
        split="test",
        license="Non-commercial research",
        rows=7600,
        default_samples=300,
        seconds_per_item=0.05,
        instruction="What is the topic of this news article?",
        head="topic",
        convert=_class_label("text"),
    ),
    TaskDef(
        id="sst2",
        name="SST-2",
        description="Binary sentiment of movie-review sentences (Stanford Sentiment Treebank).",
        category="decision",
        kind="classification",
        applies_to=("llm", "decision"),
        metric="accuracy",
        language="en",
        dataset="stanfordnlp/sst2",
        split="validation",
        license="Unknown (research)",
        rows=872,
        default_samples=300,
        seconds_per_item=0.04,
        instruction="What is the sentiment of this movie review?",
        head="sentiment",
        convert=_class_label("sentence"),
    ),
    TaskDef(
        id="assin2-rte",
        name="ASSIN2 RTE",
        description="Portuguese textual entailment: does the hypothesis follow from the premise?",
        category="portuguese",
        kind="classification",
        applies_to=("llm", "decision"),
        metric="accuracy",
        language="pt",
        dataset="nilc-nlp/assin2",
        split="test",
        license="Unknown (research)",
        rows=2448,
        default_samples=300,
        seconds_per_item=0.05,
        instruction="A hipótese é uma consequência lógica da premissa?",
        head="acarretamento",
        convert=_assin2,
    ),
    TaskDef(
        id="speed",
        name="Speed & efficiency",
        description=(
            "Throughput, latency and energy on your GPU. LLMs: decode tok/s, prompt tok/s, time to first token, "
            "concurrent throughput. Decision models: items/s across a batch-size sweep (best one reported) "
            "and p50/p95 latency."
        ),
        category="speed",
        kind="speed",
        applies_to=("llm", "decision"),
        metric="tokens_per_sec",
        language="en",
        default_samples=0,
        seconds_per_item=40.0,
    ),
)

BY_ID: dict[str, TaskDef] = {task.id: task for task in TASKS}


def get(task_id: str) -> TaskDef:
    return BY_ID[task_id]


# ---------------------------------------------------------------- prompts

MCQ_PROMPT = {
    "en": "The following is a multiple choice question{about}.\n\n{question}\n\n{options}\n\n"
    "Reply with the letter of the correct option.",
    "pt": "A seguir há uma questão de múltipla escolha{about}.\n\n{question}\n\n{options}\n\n"
    "Responda com a letra da alternativa correta.",
}
MATH_PROMPT = (
    "Solve the following math problem step by step. "
    'On the last line write the final answer as "Answer: <number>".\n\n{question}'
)
CLASS_PROMPT = {
    "en": "{instruction}\n\nText: {text}\n\nOptions: {options}\n\nReply with exactly one option.",
    "pt": "{instruction}\n\nTexto: {text}\n\nOpções: {options}\n\nResponda com exatamente uma opção.",
}
DECISION_PROMPT = 'Make the decision "{head}" for the text below.\n\nText: {text}\n\nOptions: {options}\n\n{rule}'


def mcq_prompt(item: McqItem, language: str) -> str:
    about = ""
    if item.group and language == "en" and not item.group.isdigit():
        about = f" about {item.group}"
    options = "\n".join(
        f"{letter}. {choice}" for letter, choice in zip(letters(len(item.choices)), item.choices, strict=True)
    )
    return MCQ_PROMPT["pt" if language == "pt" else "en"].format(about=about, question=item.question, options=options)


def math_prompt(item: MathItem) -> str:
    return MATH_PROMPT.format(question=item.question)


def class_prompt(task: TaskDef, item: ClassItem) -> str:
    template = CLASS_PROMPT["pt" if task.language == "pt" else "en"]
    return template.format(instruction=task.instruction, text=item.text, options=", ".join(item.labels))


def decision_prompt(item: DecisionItem, head: DecisionHead) -> str:
    rule = "Reply with every option that applies." if head.multi_label else "Reply with exactly one option."
    return DECISION_PROMPT.format(head=head.name, text=item.text, options=", ".join(head.labels), rule=rule)
