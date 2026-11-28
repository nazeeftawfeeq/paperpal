"""
Where a phrase is on a PDF page, in the viewer's page space, read with PDFium (the engine the
viewer uses, so its text layer and ours agree).

Page space: unscaled PDF points from the top-left corner of the CropBox, y going down (see
``Annotation``). Matching ignores whitespace, case, curly quotes, ligatures (``ﬁ``) and the
extra spaces some PDFs put after them ("fi ndings"), so a phrase is written as it reads.
"""
from __future__ import annotations

from dataclasses import dataclass

import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c

Rect = list[float]  # [x0, y0, x1, y1]

LIGATURES = {"ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "st", "ﬆ": "st"}
SAME = {"‘": "'", "’": "'", "“": '"', "”": '"', "−": "-", "‐": "-", "‑": "-"}
# PDFium writes a hyphen that ends a line as U+FFFE. "chain-of-thought" split after "of-" keeps
# it as a hyphen; "prob-lems" drops it. Both readings are tried.
LINE_END_HYPHENS = ("￾", "­", "\u0002")


class PhraseNotFound(LookupError):
    pass


@dataclass
class Match:
    page_index: int
    rects: list[Rect]  # one per line
    bounds: Rect


def _fold(char: str) -> str:
    char = LIGATURES.get(char, SAME.get(char, char))
    return "".join(c for c in char.casefold() if not c.isspace())


def normalise(text: str) -> str:
    return "".join(_fold(c) for c in text)


def merge_line_rects(rects: list[Rect], gap: float = 6.0) -> list[Rect]:
    """Join rects on the same line that touch (or nearly), as one line of a text markup."""
    merged: list[Rect] = []
    for rect in sorted(rects, key=lambda r: (round((r[1] + r[3]) / 2), r[0])):
        if merged:
            last = merged[-1]
            overlap = min(last[3], rect[3]) - max(last[1], rect[1])
            same_line = overlap >= 0.5 * min(last[3] - last[1], rect[3] - rect[1])
            if same_line and rect[0] - last[2] <= gap and last[0] - rect[2] <= gap:
                merged[-1] = [min(last[0], rect[0]), min(last[1], rect[1]), max(last[2], rect[2]), max(last[3], rect[3])]
                continue
        merged.append(list(rect))
    return [[round(v, 2) for v in r] for r in merged]


def union(rects: list[Rect]) -> Rect:
    return [min(r[0] for r in rects), min(r[1] for r in rects), max(r[2] for r in rects), max(r[3] for r in rects)]


class PdfText:
    """A PDF opened for phrase lookups. Use as a context manager (it holds PDFium handles)."""

    def __init__(self, data: bytes):
        self.pdf = pdfium.PdfDocument(data)
        self._pages: dict[int, tuple] = {}
        self._folds: dict[tuple[int, str], tuple[str, list[int]]] = {}

    def __enter__(self) -> "PdfText":
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    def close(self) -> None:
        for page, textpage, *_ in self._pages.values():
            textpage.close()
            page.close()
        self._pages.clear()
        self.pdf.close()

    def __len__(self) -> int:
        return len(self.pdf)

    def page_size(self, page_index: int) -> tuple[float, float]:
        """The page's width and height in page space (its CropBox)."""
        _, _, left, bottom, right, top = self._page(page_index)
        return right - left, top - bottom

    def _page(self, page_index: int):
        if page_index not in self._pages:
            if not 0 <= page_index < len(self.pdf):
                raise PhraseNotFound(f"page {page_index + 1} is past the end ({len(self.pdf)} pages)")
            page = self.pdf[page_index]
            if page.get_rotation() % 360:
                raise PhraseNotFound(f"page {page_index + 1} is rotated, which the demo seed doesn't support")
            left, bottom, right, top = page.get_cropbox()
            self._pages[page_index] = (page, page.get_textpage(), left, bottom, right, top)
        return self._pages[page_index]

    def _folded(self, page_index: int, line_end_hyphen: str) -> tuple[str, list[int]]:
        """The page's text folded for matching, with the PDFium char index of each folded char."""
        key = (page_index, line_end_hyphen)
        if key in self._folds:
            return self._folds[key]
        _, textpage, *_ = self._page(page_index)
        chars, owners = [], []
        for i in range(textpage.count_chars()):
            code = pdfium_c.FPDFText_GetUnicode(textpage, i)
            char = chr(code) if code else " "
            folded = line_end_hyphen if char in LINE_END_HYPHENS else _fold(char)
            chars.append(folded)
            owners.extend([i] * len(folded))
        self._folds[key] = ("".join(chars), owners)
        return self._folds[key]

    def _to_page_space(self, page_index: int, left: float, bottom: float, right: float, top: float) -> Rect:
        _, _, crop_left, _, _, crop_top = self._page(page_index)
        return [left - crop_left, crop_top - top, right - crop_left, crop_top - bottom]

    def _char_span(self, page_index: int, phrase: str, after: int = -1) -> tuple[int, int]:
        """PDFium char indices [first, last] of ``phrase`` on the page (the first match past ``after``)."""
        wanted = normalise(phrase)
        if not wanted:
            raise PhraseNotFound("empty phrase")
        for hyphen in ("-", ""):
            text, owners = self._folded(page_index, hyphen)
            start = next((k for k, owner in enumerate(owners) if owner > after), len(owners))
            at = text.find(wanted, start)
            if at >= 0:
                return owners[at], owners[at + len(wanted) - 1]
        raise PhraseNotFound(f"{phrase[:60]!r} is not on page {page_index + 1}")

    def find(self, page_index: int, phrase: str) -> Match:
        """The lines ``phrase`` covers on the page, as a text markup annotation would mark them."""
        first, last = self._char_span(page_index, phrase)
        _, textpage, *_ = self._page(page_index)
        count = textpage.count_rects(first, last - first + 1)
        rects = [self._to_page_space(page_index, *textpage.get_rect(i)) for i in range(count)]
        rects = merge_line_rects([r for r in rects if r[2] > r[0] and r[3] > r[1]])
        if not rects:
            raise PhraseNotFound(f"{phrase[:60]!r} on page {page_index + 1} has no visible text")
        return Match(page_index, rects, union(rects))

    def span_bounds(self, page_index: int, start: str, end: str, pad: float = 6.0) -> Rect:
        """The box around everything from ``start`` to the next ``end`` (a figure, by its text), padded."""
        first, _ = self._char_span(page_index, start)
        _, last = self._char_span(page_index, end, after=first)
        _, textpage, *_ = self._page(page_index)
        boxes = []
        for i in range(first, last + 1):
            left, bottom, right, top = textpage.get_charbox(i, loose=True)
            if right > left and top > bottom:
                boxes.append(self._to_page_space(page_index, left, bottom, right, top))
        if not boxes:
            raise PhraseNotFound(f"nothing visible between {start[:30]!r} and {end[:30]!r}")
        width, height = self.page_size(page_index)
        x0, y0, x1, y1 = union(boxes)
        return [round(max(0.0, x0 - pad), 2), round(max(0.0, y0 - pad), 2),
                round(min(width, x1 + pad), 2), round(min(height, y1 + pad), 2)]
