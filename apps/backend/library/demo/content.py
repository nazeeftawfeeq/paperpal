"""
What the demo account's library holds: nine accessible, open-access documents on the history, craft,
culture, and future of video games — spanning illustrated reports, magazine-style essays, visual
history studies, player psychology, esports, and neural game engines — with sample annotations,
notebook pages, cited AI conversations, three folders, and four part-read documents (so the
library's folder tree, Continue reading strip, and cross-document semantic search shine on the
first visit), plus three saved web articles, one per folder (``DEMO_ARTICLES``), for the Editorial
Reader View and the All · Papers · Articles filter.

Every document is published under a Creative Commons Attribution (CC BY 4.0) licence, so it may be
copied with credit (the README's "Demo Library Attribution & License" section lists them). The PDFs
are downloaded when the demo is seeded and never committed. Phrases are written as they read in the
document; ``geometry`` finds them on the page, so they must stay word-for-word what the PDF says.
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

# The demo user's thematic folders (two "Start Here" picks stay at the library's root).
HISTORY_AND_CRAFT = "History & Craft"
PLAYERS_AND_INDUSTRY = "Players & Industry"
FUTURE_OF_GAMES = "Future of Games"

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


# ---------------------------------------------------------------------------
# Root ("Start Here")
# ---------------------------------------------------------------------------

VIDEO_GAME_REISSUE_MARKET = DemoPaper(
    key="video-game-reissue-market",
    title="Survey of the Video Game Reissue Market in the United States",
    author="Phil Salvador",
    year=2023,
    journal="Video Game History Foundation & Software Preservation Network",
    publisher="Video Game History Foundation and Software Preservation Network",
    doi="10.5281/zenodo.8161056",
    url="https://doi.org/10.5281/zenodo.8161056",
    licence="CC BY 4.0",
    pdf_urls=(
        "https://zenodo.org/api/records/8161056/files/"
        "Survey%20of%20the%20Video%20Game%20Reissue%20Market%20in%20the%20United%20States%201.1.pdf/content",
    ),
    discipline="Video game preservation",
    layout="Illustrated report, 51 pages: cover page, table of contents, executive summary, charts, and case studies.",
    marks=(
        Mark(
            "highlight", 9,
            "Only 13 percent of classic video games published in the United States are currently in release.",
            YELLOW,
            comment="The headline finding — 87% of classic US video games are out of commercial circulation.",
            tags=("key finding", "preservation"),
        ),
        Mark(
            "underline", 9,
            "comparable to the commercial availability of pre-World War II audio recordings (10 percent or less) "
            "or the survival rate of American silent-era films (14 percent)",
            BLUE,
            comment="Puts video game loss on par with silent cinema and pre-WWII recordings.",
            tags=("comparison",),
        ),
        Mark(
            "highlight", 9,
            "The reissue rate falls below 3 percent for all games released prior 1985",
            RED,
            comment="The earliest arcade and home-computer era is almost completely absent from modern stores.",
            tags=("preservation",),
        ),
        Mark(
            "squiggly", 9,
            "6.5 percent of the Game Boy library was previously available only through Nintendo's Virtual "
            "Console storefronts for the Wii U and 3DS platforms, but since those services shuttered in "
            "March 2023, those games are no longer available in any form.",
            PURPLE,
            comment="Digital storefronts aren't permanent archives — store closures wipe out reissues overnight.",
            tags=("digital stores", "follow up"),
        ),
        Mark(
            "area", 10, color=PURPLE,
            span=("100%", "recategorized as 2009 for this chart (see footnote 111)."),
            comment="No five-year period from 1960 to 2009 ever crosses 20% availability.",
            tags=("figure",),
        ),
        Mark(
            "note", 10,
            "nearly 90 percent of the game industry's historical output is inaccessible",
            BLUE,
            comment="Without remote library access, researchers are pushed toward pricey vintage hardware or piracy.",
            replies=(
                "Footnote 2 points to the DMCA 37 C.F.R. § 201.40 triennial exemption cycle that blocks remote access.",
            ),
            tags=("policy",),
        ),
    ),
    conversation=Conversation(
        question="How many classic video games are still legally available, and why do digital stores make this fragile?",
        answer=(
            "Across over 4,000 games released in the United States before 2010, only **13 percent** are "
            "currently in commercial release — roughly on par with the survival rate of American silent-era "
            "films (14 percent) and pre-World War II audio recordings (10 percent or less) [1]. For games "
            "released before 1985, availability drops below **3 percent** [2].\n\n"
            "Digital marketplaces add a second layer of fragility: when a platform owner shuts down a legacy "
            "storefront, reissued games can vanish again overnight. For example, **6.5 percent** of the Game Boy "
            "library was available exclusively through Nintendo's Wii U and 3DS Virtual Console stores and "
            "became completely unavailable in any form after those services closed in March 2023 [3]."
        ),
        sources=(
            Source(9, (
                "Only 13 percent of classic video games published in the United States are currently in release. "
                "This figure is comparable to the commercial availability of pre-World War II audio recordings "
                "(10 percent or less) or the survival rate of American silent-era films (14 percent), two other "
                "mediums at risk."
            )),
            Source(9, (
                "The reissue rate falls below 3 percent for all games released prior 1985, a period with high "
                "historical importance to the early game industry but minimal commercial activity."
            )),
            Source(9, (
                "6.5 percent of the Game Boy library was previously available only through Nintendo's Virtual "
                "Console storefronts for the Wii U and 3DS platforms, but since those services shuttered in "
                "March 2023, those games are no longer available in any form."
            )),
        ),
    ),
    note=(
        ("heading", "Classic video game preservation crisis"),
        ("paragraph", "Empirical audit of 4,000+ pre-2010 US releases shows commercial reissues cover only a small slice of gaming history."),
        ("quote", 0),
        ("paragraph", "Takeaways"),
        ("bullets", (
            "87% of classic US video games are unavailable through rightsholders; pre-1985 titles drop below 3%.",
            "Even active ecosystems like PlayStation 2 reach only a 12% reissue rate.",
            "Digital storefront closures (e.g., Wii U / 3DS Virtual Console) actively shrink the available archive.",
        )),
    ),
    suggested_questions=(
        "What percentage of classic US video games are still commercially available?",
        "How do the Commodore 64, Game Boy, and PlayStation 2 libraries compare?",
        "Why do digital storefront shutdowns threaten game preservation?",
        "How do copyright rules affect libraries and museums preserving old games?",
    ),
    reading=Reading(page=9, hours_ago=2),
)

VIDEO_GAME_COINS = DemoPaper(
    key="video-game-coins",
    title="Gaming the System: A Numismatic Primer for Video Games",
    author="Andrew Reinhard",
    year=2015,
    journal="ANS Magazine (Zenodo archive)",
    publisher="American Numismatic Society",
    doi="10.5281/zenodo.571511",
    url="https://doi.org/10.5281/zenodo.571511",
    licence="CC BY 4.0",
    pdf_urls=(
        "https://zenodo.org/api/records/571511/files/Gaming%20v4.pdf/content",
    ),
    discipline="Game history & culture",
    layout="Illustrated magazine spread, 6 pages: rich game art, arcade cabinets, and virtual coin case studies.",
    marks=(
        Mark(
            "highlight", 1,
            "The humble US quarter—or its proxy token—was the key to unlocking minutes (sometimes seconds) "
            "of fun for millions of people.",
            YELLOW,
            comment="Arcade games literally turned physical coins into gameplay time before home consoles flipped coins inside the screen.",
            tags=("arcade era", "history"),
        ),
        Mark(
            "highlight", 1,
            "It is the study of the material culture of the immaterial.",
            BLUE,
            comment="Great one-line definition of video game numismatics.",
            tags=("definition",),
        ),
        Mark(
            "ink", 1, "1971", PEN_RED,
            comment="Computer Space — the first mass-produced coin-operated arcade game.",
        ),
        Mark(
            "underline", 2,
            "New Super Mario Bros. (2006) contains hidden star coins—over 200 in the set in the game—that "
            "unlock secret levels when a player completes the collection.",
            GREEN,
            comment="Collectible coins evolved from simple score counters into progression keys.",
            tags=("game design",),
        ),
        Mark(
            "freetext", 3, box=(46, 20, 390, 40), font_size=11, color=PEN_RED,
            comment="Skyrim's Septim coin ('Drakes') — modeled like real imperial coinage.",
        ),
    ),
    suggested_questions=(
        "How did coins shift from arcade payment to in-game currency in the 1980s?",
        "How does the Super Mario series use different coin types to shape gameplay?",
        "What historical details are built into the Septim coin in The Elder Scrolls?",
        "How do virtual currencies spill over into real-world markets?",
    ),
)

# ---------------------------------------------------------------------------
# Folder 1: History & Craft
# ---------------------------------------------------------------------------

VIDEO_GAME_GRAPHICS_HISTORY = DemoPaper(
    key="video-game-graphics-history",
    title="Observing the Coming of Age of Video Game Graphics",
    author="Adrian Demleitner",
    year=2024,
    journal="Journal of Open Humanities Data",
    volume="10",
    pages="58",
    publisher="Ubiquity Press",
    doi="10.5334/johd.251",
    url="https://doi.org/10.5334/johd.251",
    licence="CC BY 4.0",
    pdf_urls=(
        "https://openhumanitiesdata.metajnl.com/articles/251/files/676e732b3aa0e.pdf",
        "https://storage.googleapis.com/jnl-up-j-johd-files/journals/1/articles/251/676e732b3aa0e.pdf",
    ),
    discipline="Game history & visual culture",
    layout="Illustrated data essay, 14 pages: screenshot clusters mapping 1970s–1990s computer game visuals.",
    marks=(
        Mark(
            "highlight", 2,
            "Video game graphics evolved from simple text-based or basic representations in the 1970s through "
            "8-bit and 16-bit eras in the 1980s and early 1990s, culminating in the introduction of 3D graphics "
            "in the mid-1990s.",
            YELLOW,
            comment="Concise arc from text adventures to mid-1990s 3D.",
            tags=("history", "graphics"),
        ),
        Mark(
            "underline", 4,
            "the first entry with screenshots is Spacewar! (Mainframe) from 1962",
            BLUE,
            comment="Dataset starts with the 1962 mainframe classic Spacewar! via MobyGames.",
            tags=("history",),
        ),
        Mark(
            "highlight", 7,
            "I could observe a strong correlation between time of publication and visual complexity in the "
            "global structure.",
            GREEN,
            comment="Automated image clustering naturally recovered the chronological evolution of game visuals.",
            tags=("method", "results"),
        ),
        Mark(
            "note", 10,
            "the unifying semantic-formal elements are classic boxing gloves, ring-ropes, and half-naked "
            "combatants in short pants.",
            BLUE,
            comment="Even across totally different platforms and eras, visual genre tropes cluster tightly together.",
            tags=("visual design",),
        ),
    ),
    suggested_questions=(
        "How does 'distant viewing' map decades of video game graphics?",
        "What visual clusters emerged from the MobyGames screenshot dataset?",
        "Why did early computer games resemble desktop software interfaces?",
        "What gaps exist in crowdsourced archives like MobyGames?",
    ),
    folder=(HISTORY_AND_CRAFT,),
    reading=Reading(page=4, hours_ago=18),
)

FLOW_AND_IMMERSION = DemoPaper(
    key="flow-and-immersion",
    title="Flow and Immersion in Video Games: The Aftermath of a Conceptual Challenge",
    author="Lazaros Michailidis, Emili Balaguer-Ballester, Xun He",
    year=2018,
    journal="Frontiers in Psychology",
    volume="9",
    pages="1682",
    publisher="Frontiers Media SA",
    doi="10.3389/fpsyg.2018.01682",
    url="https://doi.org/10.3389/fpsyg.2018.01682",
    licence="CC BY 4.0",
    pdf_urls=(
        "https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2018.01682/pdf",
    ),
    discipline="Game design & player psychology",
    layout="Two-column mini-review, 8 pages: crisp comparison of flow, immersion, and spatial presence.",
    marks=(
        Mark(
            "highlight", 1,
            "One of the most pleasurable aspects of video games is their ability to induce immersive experiences.",
            YELLOW,
            tags=("key idea",),
        ),
        Mark(
            "highlight", 3,
            "flow is the sensation of influencing the activity in the virtual world (\"gaming action\"), "
            "whereas presence is the sense of being in the virtual world.",
            BLUE,
            comment="Clean distinction: flow = acting in the game; presence = feeling physically inside it.",
            tags=("definition", "game design"),
        ),
        Mark(
            "squiggly", 4,
            "Yun et al. (2017) found that flow peaked after 25 min of game playing.",
            PURPLE,
            comment="Interesting pacing detail — players may need ~25 minutes to shift from deliberate to effortless control.",
            tags=("follow up",),
        ),
        Mark(
            "underline", 5,
            "immersion and flow do not appear as conceptually distinct, and their proposed differences are not "
            "compelling enough to set immersion apart as a different mental state.",
            GREEN,
            tags=("results",),
        ),
    ),
    suggested_questions=(
        "What is the difference between flow, immersion, and spatial presence in games?",
        "What are the nine dimensions of flow theory mentioned in the review?",
        "Why do the authors argue flow and immersion can be used interchangeably?",
        "How long into a play session does flow tend to peak?",
    ),
    folder=(HISTORY_AND_CRAFT,),
)

# ---------------------------------------------------------------------------
# Folder 2: Players & Industry
# ---------------------------------------------------------------------------

VIDEO_GAMES_WELL_BEING = DemoPaper(
    key="video-games-well-being",
    title="Video game play is positively correlated with well-being",
    author="Niklas Johannes, Matti Vuorre, Andrew K. Przybylski",
    year=2021,
    journal="Royal Society Open Science",
    volume="8",
    issue="2",
    pages="202049",
    publisher="The Royal Society",
    doi="10.1098/rsos.202049",
    url="https://doi.org/10.1098/rsos.202049",
    licence="CC BY 4.0",
    pdf_urls=(
        "https://osf.io/qrjza/download",
    ),
    discipline="Player psychology",
    layout="Clean single-column study, 24 pages: telemetry-backed charts from Animal Crossing and Plants vs. Zombies.",
    marks=(
        Mark(
            "highlight", 2,
            "we collaborated with two games companies, Electronic Arts and Nintendo of America, to obtain "
            "players' actual play behaviour.",
            GREEN,
            comment="First study to replace unreliable self-reports with real console/server telemetry.",
            tags=("method",),
        ),
        Mark(
            "highlight", 2,
            "Contrary to many fears that excessive play time will lead to addiction and poor mental health, "
            "we found a small positive relation between game play and affective well-being.",
            YELLOW,
            comment="Core finding across both Plants vs. Zombies and Animal Crossing: New Horizons.",
            tags=("key finding", "results"),
        ),
        Mark(
            "underline", 14,
            "On average, players overestimated their play 0.5 to 1.6 hours.",
            BLUE,
            comment="Shows why self-reported screen-time surveys often distort gaming research.",
            tags=("method",),
        ),
        Mark(
            "note", 16,
            "We collected data during a pandemic.",
            BLUE,
            comment="Important caveat: Animal Crossing boomed during lockdowns when social alternatives were scarce.",
            replies=(
                "The authors also flag that Animal Crossing is a casual game, so competitive genres could look different.",
            ),
            tags=("limitations",),
        ),
    ),
    conversation=Conversation(
        question="What did the Nintendo and EA telemetry study find about playtime and player well-being?",
        answer=(
            "Combining logged play telemetry from *Plants vs. Zombies: Battle for Neighborville* and "
            "*Animal Crossing: New Horizons* with player surveys, the study found a **small positive "
            "relationship** between actual playtime and affective well-being — challenging assumptions that "
            "more playtime automatically harms mental health [1].\n\n"
            "Just as important was **how** people felt while playing: experiences of autonomy, social "
            "relatedness, and enjoyment independently predicted higher well-being, whereas extrinsic "
            "motivation (feeling pressured to play) predicted lower well-being [2]. The authors also caution "
            "that the data are correlational and were collected during a pandemic across two relatively casual "
            "titles, so they cannot claim causation or generalize to every genre [3]."
        ),
        sources=(
            Source(2, (
                "Contrary to many fears that excessive play time will lead to addiction and poor mental health, "
                "we found a small positive relation between game play and affective well-being. Need "
                "satisfaction and motivations during play did not interact with play time but were instead "
                "independently related to well-being."
            )),
            Source(15, (
                "However, conditional on play time, satisfaction of the autonomy and relatedness need, as well "
                "as enjoyment were positively associated with well-being. Extrinsic motivation, by contrast, "
                "was negatively associated with well-being."
            )),
            Source(16, (
                "We collected data during a pandemic. It is possible the positive association between play time "
                "and well-being we observed only holds during a time when people are naturally playing more and "
                "have less opportunity to follow other hobbies."
            )),
        ),
    ),
    note=(
        ("heading", "Video games and well-being (Oxford telemetry study)"),
        ("paragraph", "Merged survey scores with real logged playtime from Nintendo of America (Animal Crossing) and EA (Plants vs. Zombies)."),
        ("quote", 1),
        ("paragraph", "Key takeaways"),
        ("bullets", (
            "Actual playtime correlated slightly positively with affective well-being.",
            "Players overestimated self-reported playtime by 0.5–1.6 hours on average.",
            "Autonomy, relatedness, and enjoyment predicted higher well-being; extrinsic pressure predicted lower well-being.",
            "Caveat: cross-sectional pandemic data — doesn't prove causation or cover hyper-competitive genres.",
        )),
    ),
    suggested_questions=(
        "Why was using real telemetry from Nintendo and EA a breakthrough?",
        "How accurate were players at estimating their own playtime?",
        "Which in-game motivations predicted higher vs. lower well-being?",
        "What are the main limitations of this study?",
    ),
    folder=(PLAYERS_AND_INDUSTRY,),
    reading=Reading(page=14, hours_ago=8),
)

LOOT_BOXES_GAMBLING = DemoPaper(
    key="loot-boxes-gambling",
    title="Loot boxes are again linked to problem gambling: Results of a replication study",
    author="David Zendle, Paul Cairns",
    year=2019,
    journal="PLOS ONE",
    volume="14",
    issue="3",
    pages="e0213194",
    publisher="Public Library of Science",
    doi="10.1371/journal.pone.0213194",
    url="https://doi.org/10.1371/journal.pone.0213194",
    licence="CC BY 4.0",
    pdf_urls=(
        "https://journals.plos.org/plosone/article/file?id=10.1371/journal.pone.0213194&type=printable",
    ),
    discipline="Game monetization & policy",
    layout="Single-column journal article, 13 pages: clear charts and plain-English discussion of CS:GO, Overwatch, and FIFA.",
    marks=(
        Mark(
            "highlight", 1,
            "Loot boxes are items in video games that contain randomised contents and can be purchased with "
            "real-world money.",
            BLUE,
            tags=("definition",),
        ),
        Mark(
            "underline", 2,
            "some estimates stating that they will generate up to $30 billion dollars for the video game "
            "industry in 2018 alone",
            YELLOW,
            comment="Massive economic scale explains why studios resisted regulation.",
            tags=("business",),
        ),
        Mark(
            "highlight", 9,
            "non problem gamblers spent significantly less money per month on loot boxes (mean = $11.14) "
            "than either low-risk gamblers (mean = $21.87), moderate-risk gamblers (mean = $27.55), or "
            "problem gamblers (mean = $38.24).",
            RED,
            comment="Clear spending gradient: problem gamblers spent more than 3× as much per month on loot boxes.",
            tags=("results", "monetization"),
        ),
        Mark(
            "note", 1,
            "These gamers did not self-select into a loot box study and were not aware of the study's aims.",
            BLUE,
            comment="Clever replication fix: recruited players for a generic 'game spending' survey to avoid bias.",
            replies=("Confirmed the original effect size almost identically (η² = 0.051 vs. 0.054).",),
            resolved=True,
            tags=("method",),
        ),
    ),
    suggested_questions=(
        "How much more did problem gamblers spend on loot boxes than non-problem gamblers?",
        "How did this replication avoid selection bias from earlier studies?",
        "Why do the authors compare loot boxes to traditional gambling?",
        "How did loot box spending compare to other in-game microtransactions?",
    ),
    folder=(PLAYERS_AND_INDUSTRY,),
)

ESPORTS_BODY_AND_BRAIN = DemoPaper(
    key="esports-body-and-brain",
    title="Let the Body'n'Brain Games Begin: Toward Innovative Training Approaches in eSports Athletes",
    author="Anna Lisa Martin-Niedecken, Alexandra Schättin",
    year=2020,
    journal="Frontiers in Psychology",
    volume="11",
    pages="138",
    publisher="Frontiers Media SA",
    doi="10.3389/fpsyg.2020.00138",
    url="https://doi.org/10.3389/fpsyg.2020.00138",
    licence="CC BY 4.0",
    pdf_urls=(
        "https://zenodo.org/api/records/4589195/files/2020_MartinNiedecken_Schattin_BodynBrainGames_fpsyg.pdf/content",
        "https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2020.00138/pdf",
    ),
    discipline="Esports & sports science",
    layout="Illustrated two-column mini-review, 9 pages: figures of pro esports health, cognition, and physical exergames.",
    marks=(
        Mark(
            "highlight", 2,
            "eSports athletes are susceptible to chronic overuse or (sports) injuries such as eye fatigue "
            "[excessive exposure to light-emitting diodes (LEDs)] as well as neck, back and wrist pain",
            RED,
            comment="Competitive gaming carries real physical wear similar to high-intensity desk work.",
            tags=("health", "esports"),
        ),
        Mark(
            "underline", 3,
            "40% of the eSports athletes do not participate in any form of physical exercise or have less "
            "than 60 min of daily activity",
            PURPLE,
            comment="Big gap between esports' rapid professionalization and structured athlete health programs.",
            tags=("esports", "follow up"),
        ),
        Mark(
            "highlight", 6,
            "immersive Virtual and Augmented Reality technologies allow players to physically engage in games.",
            GREEN,
            comment="Connects competitive esports directly to VR/AR physical gaming leagues.",
            tags=("future",),
        ),
    ),
    suggested_questions=(
        "What physical and mental health risks do professional esports athletes face?",
        "How much daily physical exercise do high-level esports players currently get?",
        "Why do the authors propose combined physical-cognitive 'exergame' training?",
        "How could VR and AR create new physical esports leagues?",
    ),
    folder=(PLAYERS_AND_INDUSTRY,),
)

# ---------------------------------------------------------------------------
# Folder 3: Future of Games
# ---------------------------------------------------------------------------

DIFFUSION_GAME_ENGINES = DemoPaper(
    key="diffusion-game-engines",
    title="Diffusion Models Are Real-Time Game Engines",
    author="Dani Valevski, Yaniv Leviathan, Moab Arar, Shlomi Fruchter",
    year=2025,
    journal="International Conference on Learning Representations (ICLR 2025)",
    publisher="Google Research, Tel Aviv University, and Google DeepMind",
    doi="10.48550/arXiv.2408.14837",
    url="https://arxiv.org/abs/2408.14837",
    licence="CC BY 4.0",
    pdf_urls=(
        "https://arxiv.org/pdf/2408.14837",
    ),
    discipline="AI & future game engines",
    layout="Illustrated conference paper, 23 pages: frame-by-frame screenshots of playable neural DOOM at 20 FPS.",
    marks=(
        Mark(
            "highlight", 1,
            "We present GameNGen, the first game engine powered entirely by a neural model that also enables "
            "real-time interaction with a complex environment over long trajectories at high quality.",
            YELLOW,
            comment="No hand-coded rendering or physics loop at inference — a diffusion model predicts every pixel live.",
            tags=("key idea", "ai"),
        ),
        Mark(
            "ink", 1, "20 frames per second", PEN_RED,
            comment="Real-time playable frame rate on a single TPU.",
        ),
        Mark(
            "underline", 1,
            "the iconic game DOOM has been run on kitchen appliances, a treadmill, a camera, and within the "
            "game of Minecraft",
            BLUE,
            comment="Now DOOM runs inside a neural network too.",
            tags=("fun fact",),
        ),
        Mark(
            "highlight", 2,
            "the neural model is able to perform complex game state updates, such as tallying health and ammo, "
            "attacking enemies, damaging objects, opening doors",
            GREEN,
            comment="Emergent game logic learned purely from watching an RL agent play.",
            tags=("results",),
        ),
        Mark(
            "area", 3, color=PURPLE,
            span=("Action", "Figure 3: Method overview (see Section 3)."),
            comment="End-to-end loop: past frames and player actions condition the diffusion model to predict the next frame.",
            tags=("figure", "method"),
        ),
        Mark(
            "note", 7,
            "raters still performed at chance level, identifying the real game only 50% of the time.",
            BLUE,
            comment="Remarkable visual fidelity on 3-second clips — though the authors note they could still spot quirks.",
            replies=(
                "Context window is only 64 frames (~3 seconds of memory), so long-range level state can eventually drift.",
            ),
            tags=("limitations",),
        ),
    ),
    conversation=Conversation(
        question="How does GameNGen run playable DOOM at 20 FPS without frames degrading into noise?",
        answer=(
            "GameNGen replaces a hand-coded game loop with an adapted Stable Diffusion v1.4 model trained in "
            "two stages: first an RL agent learns to play *DOOM* and records trajectories, then the diffusion "
            "model predicts each next frame from past frames and player actions [1].\n\n"
            "Two tricks make real-time, multi-minute play possible:\n"
            "- **Noise augmentation during training:** corrupting context frames with varying Gaussian noise "
            "teaches the model to correct its own small errors instead of accumulating autoregressive drift "
            "after 20–30 frames [2].\n"
            "- **Fast 4-step sampling:** only 4 DDIM denoising steps match the quality of 20+ steps, "
            "bringing inference down to 20 FPS on a single TPU — convincing enough that human raters "
            "identified the real game only **50% of the time** (chance level) on 3-second clips [3]."
        ),
        sources=(
            Source(1, (
                "GameNGen is trained in two phases: (1) an RL-agent learns to play the game and the training "
                "sessions are recorded, and (2) a diffusion model is trained to produce the next frame, "
                "conditioned on the sequence of past frames and actions."
            )),
            Source(4, (
                "The domain shift between training with teacher-forcing and auto-regressive sampling leads to "
                "error accumulation and fast degradation in sample quality, as demonstrated in Figure 4 (top). "
                "To avoid this divergence due to auto-regressive application of the model, we corrupt context "
                "frames by adding a varying amount of Gaussian noise"
            )),
            Source(7, (
                "Despite the extended period of auto-regressive generation, raters still performed at chance "
                "level, identifying the real game only 50% of the time."
            )),
        ),
    ),
    note=(
        ("heading", "GameNGen — playable neural DOOM"),
        ("paragraph", "A real-time game engine powered purely by a diffusion model — no traditional engine code running at play time."),
        ("quote", 0),
        ("paragraph", "How it works"),
        ("bullets", (
            "Two-stage training: RL agent records 70M frames of DOOM gameplay -> Stable Diffusion v1.4 learns next-frame prediction.",
            "Noise augmentation on context frames stops autoregressive visual collapse after 20–30 steps.",
            "Runs at 20 FPS using just 4 DDIM sampling steps; human raters couldn't beat 50/50 on short clips.",
            "Main limit: only ~3 seconds (64 frames) of explicit frame history.",
        )),
    ),
    suggested_questions=(
        "How does GameNGen simulate DOOM without running the original game code?",
        "How does noise augmentation prevent autoregressive drift?",
        "Could human raters tell GameNGen clips apart from real DOOM gameplay?",
        "What are the current memory and frame-rate limitations of neural game engines?",
    ),
    folder=(FUTURE_OF_GAMES,),
    reading=Reading(page=4, hours_ago=26),
)

IMMERSIVE_VIRTUAL_REALITY = DemoPaper(
    key="immersive-virtual-reality",
    title="Enhancing Our Lives with Immersive Virtual Reality",
    author="Mel Slater, Maria V. Sanchez-Vives",
    year=2016,
    journal="Frontiers in Robotics and AI",
    volume="3",
    pages="74",
    publisher="Frontiers Media SA",
    doi="10.3389/frobt.2016.00074",
    url="https://doi.org/10.3389/frobt.2016.00074",
    licence="CC BY 4.0",
    pdf_urls=(
        "https://www.frontiersin.org/journals/robotics-and-ai/articles/10.3389/frobt.2016.00074/pdf",
    ),
    discipline="Virtual reality & future media",
    layout="Wide-ranging opinion essay, 47 pages: history of VR from the 1960s through gaming, embodiment, and social worlds.",
    marks=(
        Mark(
            "highlight", 2,
            "in the physical world, you can't suddenly turn this building into a tulip; it's just impossible. "
            "But in the virtual world you can",
            YELLOW,
            comment="Jaron Lanier's classic 1989 quote on why virtual worlds break past physical reality.",
            tags=("key idea", "history"),
        ),
        Mark(
            "highlight", 3,
            "Movies were originally just another way to show theater. It took a while before moviemakers "
            "developed a new grammar, ways of presenting a story unique to this medium. So, the same will be "
            "true of VR. Nowadays, a computer game in VR is just a traditional computer game – but displayed "
            "in a different medium.",
            PURPLE,
            comment="Great analogy: early VR games mimic flat-screen games the way early cinema mimicked stage plays.",
            tags=("game design", "future"),
        ),
        Mark(
            "underline", 5,
            "Immersion describes the technical capabilities of a system, it is the physics of the system.",
            BLUE,
            comment="Pairs nicely with Michailidis et al.'s review on flow, immersion, and presence.",
            tags=("definition",),
        ),
    ),
    suggested_questions=(
        "How do the authors compare early VR games to the early days of cinema?",
        "What is the difference between immersion, place illusion, and plausibility in VR?",
        "Why do head-mounted displays enable virtual body ownership that CAVE rooms cannot?",
        "Beyond entertainment, where do the authors see VR having the biggest impact?",
    ),
    folder=(FUTURE_OF_GAMES,),
)

DEMO_PAPERS: tuple[DemoPaper, ...] = (
    VIDEO_GAME_REISSUE_MARKET,
    VIDEO_GAME_COINS,
    VIDEO_GAME_GRAPHICS_HISTORY,
    FLOW_AND_IMMERSION,
    VIDEO_GAMES_WELL_BEING,
    LOOT_BOXES_GAMBLING,
    ESPORTS_BODY_AND_BRAIN,
    DIFFUSION_GAME_ENGINES,
    IMMERSIVE_VIRTUAL_REALITY,
)


# ---------------------------------------------------------------------------
# Saved web articles (one per folder)
# ---------------------------------------------------------------------------
#
# Three essays from The Conversation, republished verbatim (images omitted) under its Creative
# Commons Attribution-NoDerivatives 4.0 licence: never edit their words. Each article's Markdown is
# in ``articles/<key>.md`` with the author credit at the top and The Conversation's republishing
# line at the bottom, so seeding never depends on the live page.


@dataclass(frozen=True)
class RelatedPaper:
    """A demo paper an article's sample answer drew on: opens at ``page`` from the reader's rail."""

    paper_key: str  # a DemoPaper.key
    page: int  # 1-based
    excerpt: str  # word-for-word from that page


@dataclass(frozen=True)
class DemoArticleConversation:
    """A sample page-chat exchange about an article (one RelatedPaper per paper, as the chat returns them)."""

    question: str
    answer: str  # Markdown, as the page chat writes it (no [n] marks: page chat doesn't number sources)
    related: tuple[RelatedPaper, ...] = ()


@dataclass(frozen=True)
class DemoArticle:
    key: str  # stable; names the Markdown file
    url: str  # how the reset finds the seeded article (WebClip is unique per owner and url)
    title: str
    author: str
    site_name: str
    published_date: str  # YYYY-MM-DD, as the extension saves it
    excerpt: str
    summary: str  # written by hand, so neither seeding nor the reset asks the AI for one
    licence: str
    folder: tuple[str, ...] = ()
    conversation: Optional[DemoArticleConversation] = None

    @property
    def markdown_file(self) -> str:
        return f"{self.key}.md"

    @property
    def domain(self) -> str:
        return self.url.split("://", 1)[-1].split("/", 1)[0]


VIDEOGAME_PRESERVATION_ARTICLE = DemoArticle(
    key="videogame-preservation",
    url="https://theconversation.com/act-now-to-preserve-our-disappearing-videogame-culture-or-its-game-over-65922",
    title="Act now to preserve our disappearing videogame culture – or it’s ‘game over’",
    author="James Newman",
    site_name="The Conversation",
    published_date="2016-09-29",
    excerpt="Videogaming’s rich cultural history is already being lost. We need to do more to save it.",
    summary=(
        "James Newman argues that videogames are vanishing as hardware goes out of production, online servers "
        "shut down and storage media decay, and that emulation, the usual way to replay old games, runs into "
        "copyright problems. Drawing on the National Videogame Arcade's History of Videogames in 100 Objects, he "
        "shows how a bootleg cassette inlay and Jet Set Willy's copy-protection card keep the cultural context "
        "that game code alone can't."
    ),
    licence="CC BY-ND 4.0",
    folder=(HISTORY_AND_CRAFT,),
    conversation=DemoArticleConversation(
        question="Newman says videogames disappear all the time. What does the reissue survey in my library add?",
        answer=(
            "Newman makes the **qualitative** case: game systems go out of production, servers for online games "
            "shut down, and the data on chips, floppy disks and CDs decays, while emulation, the main way to play "
            "old games again, runs into copyright on the original code. He also argues that playing isn't "
            "enough: a hand-drawn bootleg cassette inlay or *Jet Set Willy*'s copy-protection card carries "
            "cultural context the code can't.\n\n"
            "The **Survey of the Video Game Reissue Market** in your library puts numbers on the loss:\n\n"
            "- Only **13 percent** of classic video games published in the US are currently in release, "
            "comparable to the survival rate of American silent-era films (14 percent).\n"
            "- For games released before 1985, the reissue rate falls below **3 percent**.\n"
            "- Digital storefronts are no safe harbour: 6.5 percent of the Game Boy library became unavailable "
            "in any form when Nintendo's Wii U and 3DS Virtual Console stores closed in March 2023.\n\n"
            "Read together, they show why commercial re-releases alone won't keep game history playable or "
            "understood, which is Newman's case for preserving the data, paper and culture now."
        ),
        related=(
            RelatedPaper(
                "video-game-reissue-market", 9,
                "Only 13 percent of classic video games published in the United States are currently in release. "
                "This figure is comparable to the commercial availability of pre-World War II audio recordings "
                "(10 percent or less) or the survival rate of American silent-era films (14 percent), two other "
                "mediums at risk.",
            ),
        ),
    ),
)

LOOT_BOXES_ARTICLE = DemoArticle(
    key="loot-boxes-or-gambling",
    url=(
        "https://theconversation.com/"
        "gaming-or-gambling-study-shows-almost-half-of-loot-boxes-in-video-games-constitute-gambling-99013"
    ),
    title="Gaming or gambling: study shows almost half of loot boxes in video games constitute gambling",
    author="Aaron Drummond, James Sauer",
    site_name="The Conversation",
    published_date="2018-06-28",
    excerpt=(
        "A study investigating the psychological effects of loot boxes in video games shows that such "
        "mechanisms are similar to gambling."
    ),
    summary=(
        "Drummond and Sauer tested the loot boxes in 22 console and PC games released in 2016 and 2017 against "
        "Mark Griffiths' five criteria for gambling and found that 45% met all five, although every game was "
        "rated as appropriate for players under the age of consent for gambling. They favour industry "
        "self-regulation and adding loot box mechanics to content warnings, without stigmatising games or gamers."
    ),
    licence="CC BY-ND 4.0",
    folder=(PLAYERS_AND_INDUSTRY,),
)

AI_THAT_PLAYS_GAMES_ARTICLE = DemoArticle(
    key="ai-that-plays-games",
    url="https://theconversation.com/why-tech-giants-are-investing-millions-in-ai-that-can-play-video-games-84151",
    title="Why tech giants are investing millions in AI that can play video games",
    author="Peter Cowling",
    site_name="The Conversation",
    published_date="2017-10-30",
    excerpt=(
        "AI just beat a top human professional in the game Dota 2, but the technology could help with much "
        "bigger strategic problems."
    ),
    summary=(
        "Peter Cowling explains why OpenAI's Dota 2 bot, which taught itself by deep reinforcement learning over "
        "millions of games against itself, matters: it beat top professionals in a fast real-time game, if only "
        "one-on-one with a single character. Esports give tech giants a clear, public measure of progress, and "
        "the same learned strategies could one day inform decisions in business or government, with humans "
        "still in the loop."
    ),
    licence="CC BY-ND 4.0",
    folder=(FUTURE_OF_GAMES,),
    conversation=DemoArticleConversation(
        question="How does the self-taught Dota 2 bot relate to GameNGen's neural DOOM in my library?",
        answer=(
            "Both start from **reinforcement learning agents that learn by playing**, but they use them for "
            "different ends.\n\n"
            "- **OpenAI's Dota 2 bot** (this article) began with only rudimentary knowledge of strategy and "
            "played against itself millions of times, learning to tell moves that lead to victory from bad "
            "ones. The goal was to *win*, and it beat professionals such as Dendi one-on-one.\n"
            "- **GameNGen** uses an RL agent as a *data source*: first the agent learns to play DOOM and its "
            "sessions are recorded, then a diffusion model is trained to produce the next frame from past "
            "frames and actions. The result runs at **20 frames per second**, and human raters picked the real "
            "game only 50% of the time on short clips.\n\n"
            "Cowling notes that designers want AI that makes games more fun, not just AI that wins. GameNGen "
            "points somewhere further: an AI that doesn't play the game but *is* the game engine."
        ),
        related=(
            RelatedPaper(
                "diffusion-game-engines", 1,
                "GameNGen is trained in two phases: (1) an RL-agent learns to play the game and the training "
                "sessions are recorded, and (2) a diffusion model is trained to produce the next frame, "
                "conditioned on the sequence of past frames and actions.",
            ),
        ),
    ),
)

DEMO_ARTICLES: tuple[DemoArticle, ...] = (
    VIDEOGAME_PRESERVATION_ARTICLE,
    LOOT_BOXES_ARTICLE,
    AI_THAT_PLAYS_GAMES_ARTICLE,
)
