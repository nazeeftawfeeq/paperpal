"""
What the demo account's library holds: four well-known open-access papers from different fields,
each laid out differently, with sample annotations, notebook pages and AI conversations, one folder
and two papers part-read (so the library's tree and Continue reading strip show on the first visit).

Every paper is published under a Creative Commons Attribution licence, so it may be copied with
credit (the README's "Demo account" section lists them). The PDFs are downloaded when the demo is
seeded and never committed. Phrases are written as they read in the paper; ``geometry`` finds
them on the page, so they must stay word-for-word what the PDF says.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

# The viewer's palette (annotations/palette.ts) and its default meanings (ANNOTATION_COLOR_MEANINGS).
YELLOW = "#FFD54F"  # Important
RED = "#FF6B6B"  # Disagree
GREEN = "#51CF66"  # Method
BLUE = "#4DABF7"  # Definition (also the comment pin's colour)
PURPLE = "#B197FC"  # Follow up
PEN_RED = "#E03131"  # a pen colour (ink and text boxes)

# The demo user's one folder (the other papers stay at the library's root).
MACHINE_LEARNING = "Machine Learning"

NOTE_SIZE = 20.0  # a comment pin's box, in points
NOTE_GAP = 8.0  # between the pin and the text it points at


@dataclass(frozen=True)
class Mark:
    """One sample annotation, made by the demo user."""

    kind: str  # an AnnotationKind value
    page: int  # 1-based
    # Text markup: the words marked. Note and ink: the words they point at (a pin in the margin
    # beside them, a hand-drawn ring around them).
    phrase: str = ""
    color: str = YELLOW
    comment: str = ""
    tags: tuple[str, ...] = ()
    replies: tuple[str, ...] = ()  # comment thread replies, oldest first
    resolved: bool = False
    span: Optional[tuple[str, str]] = None  # area: the box from these words to those (a figure)
    box: Optional[tuple[float, float, float, float]] = None  # text box: where it sits, in page space
    font_size: Optional[float] = None  # text box
    side: str = "left"  # note: the margin its pin sits in


@dataclass(frozen=True)
class Source:
    """An excerpt a sample answer cites as [n]: word-for-word from that page (the viewer finds it)."""

    page: int  # 1-based
    text: str


@dataclass(frozen=True)
class Conversation:
    question: str
    answer: str
    sources: tuple[Source, ...]


@dataclass(frozen=True)
class Reading:
    """Where the demo user is in a paper, so the library shows it under Continue reading."""

    page: int  # 1-based; past page 1 and before the last page to count as in progress
    hours_ago: float = 0  # when it was last read, before the reset


@dataclass(frozen=True)
class DemoPaper:
    key: str  # stable; part of the stored file name, so the reset can find the document
    title: str
    author: str
    year: int
    journal: str
    doi: str
    url: str
    licence: str
    pdf_urls: tuple[str, ...]  # tried in order
    discipline: str
    layout: str
    volume: str = ""
    issue: str = ""
    pages: str = ""
    publisher: str = ""
    marks: tuple[Mark, ...] = ()
    conversation: Optional[Conversation] = None
    # The notebook page: ("heading" | "paragraph", text), ("quote", index into marks),
    # ("bullets", (item, ...)).
    note: tuple[tuple, ...] = ()
    # Starter questions shown when the AI tab is empty.
    suggested_questions: tuple[str, ...] = ()
    # The demo user's folder for it, as a path of folder names (empty: the library's root).
    folder: tuple[str, ...] = ()
    # The demo user's reading position in it (None: never opened).
    reading: Optional[Reading] = None


CHAIN_OF_THOUGHT = DemoPaper(
    key="chain-of-thought",
    title="Chain-of-Thought Prompting Elicits Reasoning in Large Language Models",
    author="Jason Wei, Xuezhi Wang, Dale Schuurmans, Maarten Bosma, Brian Ichter, Fei Xia, Ed H. Chi, Quoc V. Le, Denny Zhou",
    year=2022,
    journal="Advances in Neural Information Processing Systems 35 (NeurIPS 2022)",
    doi="10.48550/arXiv.2201.11903",
    url="https://arxiv.org/abs/2201.11903",
    licence="CC BY 4.0",
    pdf_urls=("https://arxiv.org/pdf/2201.11903v6",),
    discipline="Computer science (AI)",
    layout="Single-column conference paper, 43 pages: many tables and figures, a long appendix and PDF bookmarks.",
    marks=(
        Mark(
            "highlight", 1, "a series of intermediate reasoning steps", BLUE,
            comment="What the paper means by a chain of thought.", tags=("key idea",),
        ),
        Mark(
            "highlight", 1, "achieves state-of-the-art accuracy on the GSM8K benchmark of math word problems",
            YELLOW, tags=("results",),
        ),
        Mark(
            "area", 1, color=PURPLE, span=("A: The cafeteria had 23 apples originally", "Model Input"),
            comment="The same question with standard prompting and with chain-of-thought prompting.",
            tags=("figure",),
        ),
        Mark(
            "underline", 4,
            "does not positively impact performance for small models, and only yields performance gains "
            "when used with models of ∼100B parameters",
            RED, comment="It only works at scale: no help below roughly 100B parameters.", tags=("limitations",),
        ),
        Mark(
            "squiggly", 5, "more than doubled for the largest GPT and PaLM models", PURPLE,
            comment="Bigger gains on harder problems. Does this hold for newer models?", tags=("follow up",),
        ),
        Mark(
            "note", 5, "Of 50 random examples where the model returned the correct final answer", BLUE,
            comment="Only 50 correct answers were checked by hand. Is that enough?",
            replies=("Appendix D.1 has the breakdown, and Table 8 shows examples of correct chains of thought.",),
            tags=("to check",),
        ),
    ),
    conversation=Conversation(
        question="Does chain-of-thought prompting help smaller models too?",
        answer=(
            "Not really. The paper finds that chain-of-thought prompting is an emergent ability of model scale: "
            "it does not help small models, and only improves performance with models of around 100B "
            "parameters [1]. Smaller models wrote fluent but illogical chains of thought, which left them "
            "doing worse than with standard prompting [1].\n\n"
            "The gains also depend on how hard the problem is. On GSM8K, the benchmark with the lowest "
            "baseline performance, chain-of-thought prompting more than doubled the performance of the "
            "largest GPT and PaLM models, while on SingleOp, which needs only a single step, the "
            "improvements were negative or very small [2]."
        ),
        sources=(
            Source(4, (
                "First, Figure 4 shows that chain-of-thought prompting is an emergent ability of model scale "
                "(Wei et al., 2022b). That is, chain-of-thought prompting does not positively impact performance "
                "for small models, and only yields performance gains when used with models of ∼100B parameters. "
                "We qualitatively found that models of smaller scale produced fluent but illogical chains of "
                "thought, leading to lower performance than standard prompting."
            )),
            Source(5, (
                "Second, chain-of-thought prompting has larger performance gains for more-complicated problems. "
                "For instance, for GSM8K (the dataset with the lowest baseline performance), performance more "
                "than doubled for the largest GPT and PaLM models. On the other hand, for SingleOp, the easiest "
                "subset of MAWPS which only requires a single step to solve, performance improvements were "
                "either negative or very small"
            )),
        ),
    ),
    note=(
        ("heading", "Chain-of-thought prompting"),
        ("paragraph", "The idea: show the model a few worked examples whose answers spell out the steps."),
        ("quote", 0),
        ("paragraph", "Takeaways"),
        ("bullets", (
            "Only large models (around 100B parameters) benefit; smaller ones write fluent but illogical chains.",
            "The biggest gains are on multi-step problems such as GSM8K.",
            "Open question: how much do the wording and order of the examples matter?",
        )),
    ),
    suggested_questions=(
        "How does chain-of-thought prompting work?",
        "At what model scale do the gains emerge?",
        "Which reasoning benchmarks improved the most?",
        "What are the main limitations of this approach?",
    ),
    folder=(MACHINE_LEARNING,),
    reading=Reading(page=2, hours_ago=26),
)

GRAVITATIONAL_WAVES = DemoPaper(
    key="gravitational-waves",
    title="Observation of Gravitational Waves from a Binary Black Hole Merger",
    author="B. P. Abbott et al. (LIGO Scientific Collaboration and Virgo Collaboration)",
    year=2016,
    journal="Physical Review Letters",
    volume="116",
    issue="6",
    pages="061102",
    publisher="American Physical Society",
    doi="10.1103/PhysRevLett.116.061102",
    url="https://doi.org/10.1103/PhysRevLett.116.061102",
    licence="CC BY 3.0",
    pdf_urls=("https://arxiv.org/pdf/1602.03837v1",),
    discipline="Physics",
    layout="Two-column letter, 16 pages: dense equations and plots, then an author list of about a thousand names.",
    marks=(
        Mark(
            "highlight", 1,
            "This is the first direct detection of gravitational waves and the first observation of a binary "
            "black hole merger.",
            YELLOW, tags=("key idea",),
        ),
        Mark("ink", 1, "5.1σ", PEN_RED, comment="Above the 5σ threshold physicists use to claim a discovery."),
        Mark("underline", 1, "matched-filter signal-to-noise ratio of 24", GREEN, tags=("method",)),
        Mark(
            "note", 1, "Albert Einstein predicted the existence of gravitational waves", BLUE,
            comment="Predicted in 1916, first seen on 14 September 2015.",
            replies=("Almost exactly a century between the prediction and the detection.",),
            resolved=True,
        ),
    ),
    suggested_questions=(
        "How did LIGO detect the GW150914 signal?",
        "What were the masses and distance of the two black holes?",
        "How did the team rule out noise and false alarms?",
        "What does this detection confirm about general relativity?",
    ),
)

ALPHAFOLD = DemoPaper(
    key="alphafold",
    title="Highly accurate protein structure prediction with AlphaFold",
    author=(
        "John Jumper, Richard Evans, Alexander Pritzel, Tim Green, Michael Figurnov, Olaf Ronneberger, "
        "Kathryn Tunyasuvunakool, Russ Bates, Augustin Žídek, et al."
    ),
    year=2021,
    journal="Nature",
    volume="596",
    issue="7873",
    pages="583–589",
    publisher="Springer Nature",
    doi="10.1038/s41586-021-03819-2",
    url="https://www.nature.com/articles/s41586-021-03819-2",
    licence="CC BY 4.0",
    pdf_urls=("https://www.nature.com/articles/s41586-021-03819-2.pdf",),
    discipline="Biology",
    layout="Journal article, 12 pages: a Nature layout with full-page figures, a Methods section and Extended Data.",
    marks=(
        Mark(
            "highlight", 1, "the structure prediction component of the 'protein folding problem'", BLUE,
            comment="The task: a protein's 3D shape from its amino acid sequence alone.", tags=("key idea",),
        ),
        Mark("highlight", 2, "median backbone accuracy of 0.96 Å r.m.s.d.95", YELLOW, tags=("results",)),
        Mark(
            "underline", 2, "the width of a carbon atom is approximately 1.4 Å", PURPLE,
            comment="A sense of scale: the median error is smaller than the width of a carbon atom.",
        ),
    ),
    conversation=Conversation(
        question="How accurate was AlphaFold on CASP14 compared to prior methods?",
        answer=(
            "AlphaFold outperformed all competing CASP14 methods by a wide margin, reaching a median "
            "backbone accuracy of 0.96 Å r.m.s.d.95 versus 2.8 Å for the next best method [1]. For context, "
            "that median error is smaller than the ~1.4 Å width of a carbon atom [2].\n\n"
            "All-atom accuracy followed the same gap — 1.5 Å r.m.s.d.95 compared with 3.5 Å for competing "
            "approaches [3] — with accurate side chains whenever the backbone was well predicted [2]."
        ),
        sources=(
            Source(2, (
                "AlphaFold structures had a median backbone accuracy of 0.96 Å r.m.s.d.95 "
                "(Cα root-mean-square deviation at 95% residue coverage) (95% confidence interval = 0.85–1.16 Å) "
                "whereas the next best performing method had a median backbone accuracy of 2.8 Å r.m.s.d.95 "
                "(95% confidence interval = 2.7–4.0 Å)"
            )),
            Source(2, (
                "As a comparison point for this accuracy, the width of a carbon atom is approximately 1.4 Å. "
                "In addition to very accurate domain structures (Fig. 1b), AlphaFold is able to produce "
                "highly accurate side chains (Fig. 1c) when the backbone is highly accurate"
            )),
            Source(2, (
                "The all-atom accuracy of AlphaFold was 1.5 Å r.m.s.d.95 (95% confidence interval = 1.2–1.6 Å) "
                "compared with the 3.5 Å r.m.s.d.95 (95% confidence interval = 3.1–4.2 Å) of the best alternative method."
            )),
        ),
    ),
    note=(
        ("heading", "AlphaFold on CASP14"),
        ("paragraph", "Predicts 3D protein structure directly from amino acid sequence at near-experimental accuracy."),
        ("quote", 0),
        ("paragraph", "Key takeaways"),
        ("bullets", (
            "Median backbone accuracy: 0.96 Å r.m.s.d.95 vs 2.8 Å for the next best method (smaller than a 1.4 Å carbon atom).",
            "All-atom accuracy: 1.5 Å r.m.s.d.95 vs 3.5 Å for competing methods, with accurate side chains.",
            "Per-residue confidence (pLDDT) reliably tracks actual local accuracy (lDDT-Cα).",
        )),
    ),
    suggested_questions=(
        "How does the Evoformer architecture predict 3D structure?",
        "How accurate was AlphaFold on CASP14 compared to prior methods?",
        "What role do multiple sequence alignments play?",
        "What are AlphaFold's main limitations?",
    ),
    folder=(MACHINE_LEARNING,),
    reading=Reading(page=4, hours_ago=2),
)

FALSE_FINDINGS = DemoPaper(
    key="false-findings",
    title="Why Most Published Research Findings Are False",
    author="John P. A. Ioannidis",
    year=2005,
    journal="PLoS Medicine",
    volume="2",
    issue="8",
    pages="e124",
    publisher="Public Library of Science",
    doi="10.1371/journal.pmed.0020124",
    url="https://doi.org/10.1371/journal.pmed.0020124",
    licence="CC BY",
    pdf_urls=("https://journals.plos.org/plosmedicine/article/file?id=10.1371/journal.pmed.0020124&type=printable",),
    discipline="Medicine (meta-research)",
    layout="Essay, 6 pages in three columns: a little algebra, boxed examples and tables, and no methods or results sections.",
    marks=(
        Mark("highlight", 1, "It can be proven that most claimed research findings are false.", YELLOW, tags=("key idea",)),
        Mark(
            "freetext", 1, box=(45, 14, 330, 34), font_size=11, color=PEN_RED,
            comment="Six corollaries follow on pages 2 and 3.",
        ),
        Mark(
            "highlight", 2,
            "Corollary 1: The smaller the studies conducted in a scientific field, the less likely the research "
            "findings are to be true.",
            GREEN, tags=("corollaries",),
        ),
        Mark(
            "squiggly", 3,
            "Corollary 6: The hotter a scientific field (with more scientific teams involved), the less likely "
            "the research findings are to be true.",
            RED, comment="Counter-intuitive: more teams chasing a question makes each finding less reliable.",
            tags=("corollaries", "discuss"),
        ),
    ),
    suggested_questions=(
        "Why does Ioannidis argue most research findings are false?",
        "How do study size and bias affect positive predictive value?",
        "What are the six corollaries presented in the paper?",
        "What changes does the paper recommend to improve reliability?",
    ),
)

DEMO_PAPERS: tuple[DemoPaper, ...] = (CHAIN_OF_THOUGHT, GRAVITATIONAL_WAVES, ALPHAFOLD, FALSE_FINDINGS)
