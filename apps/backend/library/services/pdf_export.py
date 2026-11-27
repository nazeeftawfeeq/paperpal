"""
Annotated PDF export.

Writes our annotations into a copy of the PDF as **real PDF annotations**
(`/Highlight`, `/Underline`, `/StrikeOut` and `/Squiggly` with `/QuadPoints`,
`/Ink`, `/Square` for an area, `/FreeText` for a text box, `/Text` with a
`/Popup` for a note), so Acrobat, Zotero, browsers and other readers can show,
edit and reply to them. Each one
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

# Every kind the viewer makes.
TEXT_MARKUP_SUBTYPES = {"highlight": "Highlight", "underline": "Underline", "strikeout": "StrikeOut", "squiggly": "Squiggly"}
EXPORTED_KINDS = (*TEXT_MARKUP_SUBTYPES, "ink", "ink_highlight", "note", "area", "freetext")

NOTE_ICON_SIZE = 20.0
POPUP_WIDTH = 220.0
POPUP_HEIGHT = 120.0
HIGHLIGHT_OPACITY = 0.45
# An area's outline (the viewer draws it 2 pt wide).
AREA_STROKE_WIDTH = 2.0
FREETEXT_FONT_SIZE = 12.0
FREETEXT_PADDING = 2.0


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


def _pdf_text(value: str) -> str:
    """A string for a content stream's `( ) Tj`: Latin-1 (WinAnsi), with ( ) \\ escaped."""
    text = value.encode("latin-1", "replace").decode("latin-1")
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def wrap_text(text: str, width: float, font_size: float, font: str = "Helvetica") -> List[str]:
    """Break text into lines no wider than `width` points, at spaces where it can."""
    from reportlab.pdfbase.pdfmetrics import stringWidth

    lines: List[str] = []
    for paragraph in (text or "").replace("\r\n", "\n").split("\n"):
        line = ""
        for word in paragraph.split(" "):
            candidate = f"{line} {word}" if line else word
            if stringWidth(candidate, font, font_size) <= width or not line:
                line = candidate
            else:
                lines.append(line)
                line = word
            # A single word wider than the box is cut where it overflows.
            while stringWidth(line, font, font_size) > width and len(line) > 1:
                cut = len(line)
                while cut > 1 and stringWidth(line[:cut], font, font_size) > width:
                    cut -= 1
                lines.append(line[:cut])
                line = line[cut:]
        lines.append(line)
    return lines


def _pdf_date(value: Optional[datetime | str]) -> String:
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            value = None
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

    def _author_for_user(self, user: Optional[Dict]) -> str:
        if not self.options.get("show_author_names", True):
            return ""
        user = user or {}
        full = f"{user.get('first_name', '')} {user.get('last_name', '')}".strip()
        return full or user.get("username", "")

    def _author(self, annotation: Dict) -> str:
        return self._author_for_user(annotation.get("user"))

    # -- annotations --------------------------------------------------------

    def _add_annotation(self, page, annotation: Dict) -> None:
        kind = annotation.get("kind")
        if kind not in EXPORTED_KINDS:
            logger.info("Export skips %s annotations for now", kind)
            return
        box, rotation = _page_box(page), _page_rotation(page)
        if kind == "highlight":
            annots = [self._highlight(box, rotation, annotation)]
        elif kind in TEXT_MARKUP_SUBTYPES:
            annots = [self._text_line(box, rotation, annotation)]
        elif kind in ("ink", "ink_highlight"):
            annots = [self._ink(box, rotation, annotation, highlighter=kind == "ink_highlight")]
        elif kind == "area":
            annots = [self._area(box, rotation, annotation)]
        elif kind == "freetext":
            annots = [self._freetext(box, rotation, annotation)]
        else:
            annots = self._note(box, rotation, annotation)
        parent = annots[0]
        parent_rect = [float(v) for v in parent.Rect]
        annots.extend(self._replies_for(parent, parent_rect, annotation))
        if "/Annots" not in page.obj:
            page.obj.Annots = self.pdf.make_indirect(Array())
        for annot in annots:
            annot.P = page.obj
            page.obj.Annots.append(annot)

    def _popup(self, parent, parent_rect: List[float]):
        popup_rect = [parent_rect[2] + 4, parent_rect[3] - POPUP_HEIGHT, parent_rect[2] + 4 + POPUP_WIDTH, parent_rect[3]]
        popup = self.pdf.make_indirect(Dictionary(
            Type=Name.Annot, Subtype=Name.Popup, Rect=Array(popup_rect), Parent=parent, Open=False, F=28,
        ))
        parent.Popup = popup
        return popup

    def _replies_for(self, parent, parent_rect: List[float], annotation: Dict) -> List:
        """
        Write comment thread replies as PDF `/Text` annotations pointing at `parent`
        via `/IRT` (In Reply To) + `/RT /R` (ISO 32000-1 §12.5.6.2), ensuring the parent
        has a `/Popup` so Acrobat, Zotero and PDFium group the thread in its popup.
        """
        comments = annotation.get("comments") or []
        if not comments:
            return []
        extra = []
        if "/Popup" not in parent:
            extra.append(self._popup(parent, parent_rect))
        parent_nm = str(annotation.get("client_id") or annotation.get("id") or "annot")
        for idx, c in enumerate(comments):
            body = c.get("body") or ""
            created = c.get("created_at")
            modified = c.get("edited_at") or created
            reply = Dictionary(
                Type=Name.Annot,
                Subtype=Name.Text,
                Rect=Array(list(parent_rect)),
                IRT=parent,
                RT=Name.R,
                Name=Name.Comment,
                Open=False,
                F=28,
                T=String(self._author_for_user(c.get("user"))),
                Contents=String(body),
                CreationDate=_pdf_date(created),
                M=_pdf_date(modified),
                NM=String(f"{parent_nm}-reply-{c.get('id', idx)}"),
            )
            extra.append(self.pdf.make_indirect(reply))
        return extra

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

    def _text_line(self, box, rotation, annotation: Dict):
        """An underline, strike-out or squiggly line under (or through) each line of text."""
        kind = annotation["kind"]
        rects = annotation.get("rects") or []
        quads = [_quad_to_pdf(box, rotation, rect) for rect in rects]
        points = [(q[i], q[i + 1]) for q in quads for i in range(0, 8, 2)]
        rect = _bounds(points, pad=1)
        d = self._common(annotation, TEXT_MARKUP_SUBTYPES[kind], rect)
        d.QuadPoints = Array([v for q in quads for v in q])
        r, g, b = hex_to_rgb(annotation.get("color", ""))
        ops = [f"{_num(r)} {_num(g)} {_num(b)} RG 1 J 1 j"]
        to_pdf = lambda x, y: page_point_to_pdf(box, rotation, x, y)  # noqa: E731
        for x0, y0, x1, y1 in rects:
            h = max(y1 - y0, 1.0)
            width = max(0.75, h / 14)
            if kind == "squiggly":
                # A zigzag along the bottom of the line.
                amplitude, step = h * 0.06 + 0.5, max(h * 0.16, 1.5)
                base = y1 - amplitude - width / 2
                xs, x = [], x0
                while x < x1:
                    xs.append(x)
                    x += step
                xs.append(x1)
                path = [to_pdf(x, base + (amplitude if i % 2 else -amplitude)) for i, x in enumerate(xs)]
            else:
                y = y1 - width / 2 - h * 0.04 if kind == "underline" else y0 + h * 0.55
                path = [to_pdf(x0, y), to_pdf(x1, y)]
            ops.append(f"{_num(width)} w " + " ".join(
                [f"{_num(path[0][0])} {_num(path[0][1])} m"] + [f"{_num(px)} {_num(py)} l" for px, py in path[1:]]
            ) + " S")
        d.AP = self._appearance(rect, "\n".join(ops))
        return self.pdf.make_indirect(d)

    def _area(self, box, rotation, annotation: Dict):
        """An area (a box drawn around a figure or a passage): a /Square with an outline."""
        rects = annotation.get("rects") or [[0, 0, 0, 0]]
        x0, y0, x1, y1 = _rect_to_pdf(box, rotation, rects[0])
        w = AREA_STROKE_WIDTH
        rect = [x0 - w / 2, y0 - w / 2, x1 + w / 2, y1 + w / 2]
        d = self._common(annotation, "Square", rect)
        d.BS = Dictionary(Type=Name.Border, W=w, S=Name.S)
        r, g, b = hex_to_rgb(annotation.get("color", ""))
        ops = f"{_num(w)} w {_num(r)} {_num(g)} {_num(b)} RG {_num(x0)} {_num(y0)} {_num(x1 - x0)} {_num(y1 - y0)} re S"
        d.AP = self._appearance(rect, ops)
        return self.pdf.make_indirect(d)

    def _freetext(self, box, rotation, annotation: Dict):
        """
        A text box: /FreeText with its text in /Contents, the font in /DA, and an
        appearance that draws the text upright as the reader saw it (on a turned page
        the appearance is turned with /Matrix).
        """
        rects = annotation.get("rects") or [[0, 0, 100, 20]]
        px0, py0, px1, py1 = rects[0]
        width, height = max(px1 - px0, 1.0), max(py1 - py0, 1.0)
        rect = _rect_to_pdf(box, rotation, rects[0])
        d = self._common(annotation, "FreeText", rect)
        size = float(annotation.get("font_size") or FREETEXT_FONT_SIZE)
        r, g, b = hex_to_rgb(annotation.get("color", "") or "#212529")
        color = f"{_num(r)} {_num(g)} {_num(b)}"
        d.DA = String(f"/Helv {_num(size)} Tf {color} rg")
        d.BS = Dictionary(Type=Name.Border, W=0)
        if rotation:
            d.Rotate = rotation
        # The form is drawn upright in a width x height box; its /Matrix turns it with the page.
        lines = wrap_text(annotation.get("comment") or "", width - 2 * FREETEXT_PADDING, size)
        leading = size * 1.2
        ops = [f"q 0 0 {_num(width)} {_num(height)} re W n BT /Helv {_num(size)} Tf {color} rg {_num(leading)} TL"]
        ops.append(f"{_num(FREETEXT_PADDING)} {_num(height - FREETEXT_PADDING - size)} Td")
        for i, line in enumerate(lines):
            ops.append(("" if i == 0 else "T* ") + f"({_pdf_text(line)}) Tj")
        ops.append("ET Q")
        font = Dictionary(Type=Name.Font, Subtype=Name.Type1, BaseFont=Name.Helvetica, Encoding=Name.WinAnsiEncoding)
        resources = Dictionary(Font=Dictionary(Helv=font))
        stream = Stream(self.pdf, "\n".join(ops).encode("latin-1"))
        stream.Type = Name.XObject
        stream.Subtype = Name.Form
        stream.BBox = Array([0, 0, width, height])
        stream.Resources = resources
        turn = {0: [1, 0, 0, 1], 90: [0, 1, -1, 0], 180: [-1, 0, 0, -1], 270: [0, -1, 1, 0]}[rotation]
        stream.Matrix = Array([*turn, 0, 0])
        d.AP = Dictionary(N=self.pdf.make_indirect(stream))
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

    `annotations` are dicts with `kind`, `page_index`, `rects`, `ink`, `comment`, `font_size`,
    `color`, `client_id`, `created_at`, `updated_at` and `user` (`username`,
    `first_name`, `last_name`). `options` are the validated `ExportOptionsSerializer`
    fields plus `user` and `document` dicts for the watermark template.
    """
    if not options.get("include_annotations", True):
        annotations = []
    return PDFExportService(pdf_path, annotations, options).export()
