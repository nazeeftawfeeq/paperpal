"""
Annotated PDF export.

Writes our annotations into a copy of the PDF as **real PDF annotations**
(`/Highlight` with `/QuadPoints`, `/Ink`, `/Text` with a `/Popup`), so Acrobat,
Zotero, browsers and other readers can show, edit and reply to them. Each one
carries its author in `/T`, its comment in `/Contents` and our `client_id` in
`/NM`, plus an appearance stream so every viewer draws it the same way.

Annotation geometry arrives in page space (see `library.models.Annotation`):
points from the top-left of the page as displayed, y down. `page_point_to_pdf`
turns that into PDF user space, taking the page's /Rotate and CropBox into
account.

Also applies the optional watermark and page range.
"""

import logging
from datetime import datetime, timezone
from io import BytesIO
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

from pikepdf import Array, Dictionary, Name, Pdf, Stream, String

from .watermark import WatermarkRenderer

logger = logging.getLogger(__name__)

# Kinds this export writes. The other kinds (underline, area, ...) come with
# the full toolset (specs/viewer.md Phase 3).
EXPORTED_KINDS = ("highlight", "ink", "ink_highlight", "note")

NOTE_ICON_SIZE = 20.0
POPUP_WIDTH = 220.0
POPUP_HEIGHT = 120.0
HIGHLIGHT_OPACITY = 0.45


# ---------------------------------------------------------------------------
# Geometry
# ---------------------------------------------------------------------------

def _page_box(page) -> Tuple[float, float, float, float]:
    """The visible box (CropBox, else MediaBox), normalised to llx <= urx, lly <= ury."""
    box = page.obj.get("/CropBox") or page.obj.get("/MediaBox") or page.MediaBox
    x0, y0, x1, y1 = (float(v) for v in box)
    return min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)


def _page_rotation(page) -> int:
    try:
        return int(page.obj.get("/Rotate", 0)) % 360
    except (TypeError, ValueError):
        return 0


def page_point_to_pdf(
    box: Tuple[float, float, float, float], rotation: int, x: float, y: float
) -> Tuple[float, float]:
    """
    A page-space point (from the top-left of the page as displayed, y down) in
    PDF user space. `box` is the visible box, `rotation` the page's /Rotate.
    """
    llx, lly, urx, ury = box
    if rotation == 90:
        return llx + y, lly + x
    if rotation == 180:
        return urx - x, lly + y
    if rotation == 270:
        return urx - y, ury - x
    return llx + x, ury - y


def _rect_to_pdf(box, rotation, rect: Sequence[float]) -> List[float]:
    x0, y0, x1, y1 = rect
    ax, ay = page_point_to_pdf(box, rotation, x0, y0)
    bx, by = page_point_to_pdf(box, rotation, x1, y1)
    return [min(ax, bx), min(ay, by), max(ax, bx), max(ay, by)]


def _quad_to_pdf(box, rotation, rect: Sequence[float]) -> List[float]:
    """QuadPoints for one text line, in the de facto order: upper-left, upper-right, lower-left, lower-right."""
    x0, y0, x1, y1 = rect
    corners = [(x0, y0), (x1, y0), (x0, y1), (x1, y1)]
    out: List[float] = []
    for cx, cy in corners:
        out.extend(page_point_to_pdf(box, rotation, cx, cy))
    return out


def _bounds(points: Iterable[Tuple[float, float]], pad: float = 0.0) -> List[float]:
    xs, ys = zip(*points)
    return [min(xs) - pad, min(ys) - pad, max(xs) + pad, max(ys) + pad]


def hex_to_rgb(color: str) -> Tuple[float, float, float]:
    value = (color or "#FFD54F").lstrip("#")
    if len(value) != 6:
        value = "FFD54F"
    return tuple(int(value[i:i + 2], 16) / 255.0 for i in (0, 2, 4))  # type: ignore[return-value]


def _num(value: float) -> str:
    return f"{value:.2f}".rstrip("0").rstrip(".") or "0"


def _pdf_date(value: Optional[datetime]) -> String:
    value = value or datetime.now(timezone.utc)
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    value = value.astimezone(timezone.utc)
    return String(value.strftime("D:%Y%m%d%H%M%SZ"))


# ---------------------------------------------------------------------------
# The service
# ---------------------------------------------------------------------------

class PDFExportService:
    """Copy a PDF, add our annotations as real PDF annotations, watermark, and trim pages."""

    def __init__(self, original_pdf_path: str, annotations: List[Dict], options: Dict):
        self.original_pdf_path = original_pdf_path
        self.annotations = annotations
        self.options = options
        self.pdf: Optional[Pdf] = None

    def export(self) -> BytesIO:
        self.pdf = Pdf.open(self.original_pdf_path)
        pages_to_include = self._get_pages_to_include()
        by_page = self._group_annotations_by_page()
        watermark = self.options.get("watermark") or {}

        for page_num, page in enumerate(self.pdf.pages):
            for annotation in by_page.get(page_num, []):
                try:
                    self._add_annotation(page, annotation)
                except Exception:
                    logger.exception("Skipping annotation %s in export", annotation.get("id"))
            if watermark.get("enabled"):
                self._apply_watermark_to_page(page)

        if pages_to_include is not None:
            for page_num in reversed(range(len(self.pdf.pages))):
                if page_num not in pages_to_include:
                    del self.pdf.pages[page_num]

        output = BytesIO()
        self.pdf.save(output)
        output.seek(0)
        return output

    # -- options ------------------------------------------------------------

    def _get_pages_to_include(self) -> Optional[set]:
        """0-based page indices from `page_range` ("1-5, 8"), or None for every page."""
        page_range = self.options.get("page_range") or {}
        if page_range.get("mode", "all") == "all":
            return None
        pages_str = page_range.get("pages", "")
        if not pages_str:
            return None
        pages = set()
        try:
            for part in pages_str.split(","):
                part = part.strip()
                if not part:
                    continue
                if "-" in part:
                    start_str, end_str = part.split("-", 1)
                    pages.update(range(int(start_str) - 1, int(end_str)))
                else:
                    pages.add(int(part) - 1)
        except (ValueError, AttributeError):
            logger.warning("Failed to parse page range %r; including all pages", pages_str)
            return None
        return pages or None

    def _group_annotations_by_page(self) -> Dict[int, List[Dict]]:
        grouped: Dict[int, List[Dict]] = {}
        for annotation in self.annotations:
            grouped.setdefault(annotation["page_index"], []).append(annotation)
        return grouped

    def _author(self, annotation: Dict) -> str:
        if not self.options.get("show_author_names", True):
            return ""
        user = annotation.get("user") or {}
        full = f"{user.get('first_name', '')} {user.get('last_name', '')}".strip()
        return full or user.get("username", "")

    # -- annotations --------------------------------------------------------

    def _add_annotation(self, page, annotation: Dict) -> None:
        kind = annotation.get("kind")
        if kind not in EXPORTED_KINDS:
            logger.info("Export skips %s annotations for now", kind)
            return
        box, rotation = _page_box(page), _page_rotation(page)
        if kind == "highlight":
            annots = [self._highlight(box, rotation, annotation)]
        elif kind in ("ink", "ink_highlight"):
            annots = [self._ink(box, rotation, annotation, highlighter=kind == "ink_highlight")]
        else:
            annots = self._note(box, rotation, annotation)
        if "/Annots" not in page.obj:
            page.obj.Annots = self.pdf.make_indirect(Array())
        for annot in annots:
            annot.P = page.obj
            page.obj.Annots.append(annot)

    def _common(self, annotation: Dict, subtype: str, rect: List[float]) -> Dictionary:
        r, g, b = hex_to_rgb(annotation.get("color", ""))
        d = Dictionary(
            Type=Name.Annot,
            Subtype=Name("/" + subtype),
            Rect=Array(rect),
            C=Array([r, g, b]),
            F=4,  # print
            T=String(self._author(annotation)),
            Contents=String(annotation.get("comment") or ""),
            M=_pdf_date(annotation.get("updated_at")),
            CreationDate=_pdf_date(annotation.get("created_at")),
        )
        if annotation.get("client_id"):
            d.NM = String(str(annotation["client_id"]))
        return d

    def _appearance(self, bbox: List[float], content: str, resources: Optional[Dictionary] = None) -> Dictionary:
        stream = Stream(self.pdf, content.encode("ascii"))
        stream.Type = Name.XObject
        stream.Subtype = Name.Form
        stream.BBox = Array(bbox)
        stream.Resources = resources or Dictionary()
        return Dictionary(N=self.pdf.make_indirect(stream))

    def _highlight(self, box, rotation, annotation: Dict):
        rects = annotation.get("rects") or []
        quads = [_quad_to_pdf(box, rotation, rect) for rect in rects]
        points = [(q[i], q[i + 1]) for q in quads for i in range(0, 8, 2)]
        rect = _bounds(points)
        d = self._common(annotation, "Highlight", rect)
        d.QuadPoints = Array([v for q in quads for v in q])
        d.CA = HIGHLIGHT_OPACITY
        r, g, b = hex_to_rgb(annotation.get("color", ""))
        ops = ["/GS0 gs", f"{_num(r)} {_num(g)} {_num(b)} rg"]
        for q in quads:
            ul, ur, ll, lr = (q[0], q[1]), (q[2], q[3]), (q[4], q[5]), (q[6], q[7])
            ops.append(
                f"{_num(ul[0])} {_num(ul[1])} m {_num(ur[0])} {_num(ur[1])} l "
                f"{_num(lr[0])} {_num(lr[1])} l {_num(ll[0])} {_num(ll[1])} l h f"
            )
        resources = Dictionary(ExtGState=Dictionary(GS0=Dictionary(
            Type=Name.ExtGState, BM=Name.Multiply, CA=HIGHLIGHT_OPACITY, ca=HIGHLIGHT_OPACITY,
        )))
        d.AP = self._appearance(rect, "\n".join(ops), resources)
        return self.pdf.make_indirect(d)

    def _ink(self, box, rotation, annotation: Dict, highlighter: bool = False):
        """An /Ink annotation. A highlighter pen's is marked `/IT /InkHighlight` and drawn
        multiplied with the page, like a highlight."""
        strokes = annotation.get("ink") or []
        width = max((s.get("width", 1) for s in strokes), default=1)
        pdf_strokes = [
            [page_point_to_pdf(box, rotation, x, y) for x, y in s.get("points", [])]
            for s in strokes if s.get("points")
        ]
        rect = _bounds([p for s in pdf_strokes for p in s], pad=width / 2 + 1)
        d = self._common(annotation, "Ink", rect)
        d.InkList = Array([Array([v for p in s for v in p]) for s in pdf_strokes])
        d.BS = Dictionary(Type=Name.Border, W=width, S=Name.S)
        r, g, b = hex_to_rgb(annotation.get("color", ""))
        ops = [f"{_num(width)} w 1 J 1 j {_num(r)} {_num(g)} {_num(b)} RG"]
        resources = None
        if highlighter:
            d.IT = Name.InkHighlight
            d.CA = HIGHLIGHT_OPACITY
            ops.insert(0, "/GS0 gs")
            resources = Dictionary(ExtGState=Dictionary(GS0=Dictionary(
                Type=Name.ExtGState, BM=Name.Multiply, CA=HIGHLIGHT_OPACITY, ca=HIGHLIGHT_OPACITY,
            )))
        for s in pdf_strokes:
            if len(s) == 1:  # a dot: a zero-length line with round caps
                s = [s[0], s[0]]
            ops.append(" ".join(
                [f"{_num(s[0][0])} {_num(s[0][1])} m"] + [f"{_num(x)} {_num(y)} l" for x, y in s[1:]]
            ) + " S")
        d.AP = self._appearance(rect, "\n".join(ops), resources)
        return self.pdf.make_indirect(d)

    def _note(self, box, rotation, annotation: Dict):
        rects = annotation.get("rects") or [[0, 0, NOTE_ICON_SIZE, NOTE_ICON_SIZE]]
        x0, y0, _, _ = rects[0]
        # The icon's top-left sits where the note was placed.
        ix, iy = page_point_to_pdf(box, rotation, x0, y0)
        rect = [ix, iy - NOTE_ICON_SIZE, ix + NOTE_ICON_SIZE, iy]
        d = self._common(annotation, "Text", rect)
        d.Name = Name.Comment
        d.Open = False
        text = self.pdf.make_indirect(d)
        popup_rect = [rect[2] + 4, rect[3] - POPUP_HEIGHT, rect[2] + 4 + POPUP_WIDTH, rect[3]]
        popup = self.pdf.make_indirect(Dictionary(
            Type=Name.Annot, Subtype=Name.Popup, Rect=Array(popup_rect), Parent=text, Open=False, F=28,
        ))
        text.Popup = popup
        return [text, popup]

    # -- watermark ----------------------------------------------------------

    def _apply_watermark_to_page(self, page):
        watermark_options = dict(self.options.get("watermark") or {})
        watermark_options["text"] = WatermarkRenderer.format_watermark_text(
            watermark_options.get("text", "DRAFT"), self.options.get("user"), self.options.get("document")
        )
        renderer = WatermarkRenderer(watermark_options)
        llx, lly, urx, ury = _page_box(page)
        buffer = renderer.create_watermark_page(urx - llx, ury - lly)
        if not buffer:
            return
        try:
            with Pdf.open(buffer) as watermark_pdf:
                self.pdf.pages.append(watermark_pdf.pages[0])
                page.add_overlay(self.pdf.pages[-1])
                del self.pdf.pages[-1]
        except Exception:
            logger.warning("Failed to add the watermark overlay; skipping it", exc_info=True)


def export_pdf_with_annotations(pdf_path: str, annotations: List[Dict], options: Dict) -> BytesIO:
    """
    Export a PDF with our annotations written into it.

    `annotations` are dicts with `kind`, `page_index`, `rects`, `ink`, `comment`,
    `color`, `client_id`, `created_at`, `updated_at` and `user` (`username`,
    `first_name`, `last_name`). `options` are the validated `ExportOptionsSerializer`
    fields plus `user` and `document` dicts for the watermark template.
    """
    if not options.get("include_annotations", True):
        annotations = []
    return PDFExportService(pdf_path, annotations, options).export()
