"""
PDF Export Service with Annotations.

Handles rendering of highlights, notes, and drawings to PDF format,
combining them with the original document and applying watermarks.
"""

from io import BytesIO
from typing import Dict, List, Optional
import tempfile
import os

from pikepdf import Pdf, Dictionary, Name, Array, String
from reportlab.pdfgen import canvas
from reportlab.lib.colors import Color

from .coordinate_utils import (
    convert_to_pdf_coordinates,
    convert_rects_to_pdf,
    convert_drawing_path_to_pdf,
    hex_to_rgb,
    get_annotation_icon_position,
)
from .watermark import WatermarkRenderer


class PDFExportService:
    """Service for exporting PDFs with annotations and watermarks."""

    def __init__(self, original_pdf_path: str, annotations: List[Dict], options: Dict):
        """
        Initialize PDF export service.

        Args:
            original_pdf_path: Path to original PDF file
            annotations: List of annotation dicts from database
            options: Export options dict
        """
        self.original_pdf_path = original_pdf_path
        self.annotations = annotations
        self.options = options
        self.pdf = None

    def export(self) -> BytesIO:
        """
        Export PDF with annotations and watermark.

        Returns:
            BytesIO buffer containing the exported PDF
        """
        # Open original PDF
        self.pdf = Pdf.open(self.original_pdf_path)

        # Get page range to export
        pages_to_include = self._get_pages_to_include()

        # Group annotations by page
        annotations_by_page = self._group_annotations_by_page()

        # Process each page
        for page_num, page in enumerate(self.pdf.pages):
            page_annotations = annotations_by_page.get(page_num, [])

            if page_annotations:
                self._process_page_annotations(page, page_num, page_annotations)

            # Apply watermark if enabled
            if self.options.get('watermark', {}).get('enabled', False):
                self._apply_watermark_to_page(page)

        # Remove pages not in the specified range (in reverse order to maintain indices)
        if pages_to_include is not None:
            for page_num in reversed(range(len(self.pdf.pages))):
                if page_num not in pages_to_include:
                    del self.pdf.pages[page_num]

        # Save to buffer
        output = BytesIO()
        self.pdf.save(output)
        output.seek(0)

        return output

    def _get_pages_to_include(self) -> Optional[set]:
        """
        Get the set of page indices to include based on page_range option.

        Returns:
            Set of 0-based page indices to include, or None to include all pages
        """
        page_range = self.options.get('page_range', {})
        mode = page_range.get('mode', 'all')

        if mode == 'all':
            return None  # Include all pages

        # Parse custom page range
        pages_str = page_range.get('pages', '')
        if not pages_str:
            return None  # If no pages specified, include all

        pages_to_include = set()

        try:
            # Parse comma-separated parts (e.g., "1-5, 8, 11-15")
            parts = pages_str.split(',')

            for part in parts:
                part = part.strip()

                if '-' in part:
                    # Range (e.g., "1-5")
                    start_str, end_str = part.split('-', 1)
                    start = int(start_str.strip())
                    end = int(end_str.strip())

                    # Convert from 1-based to 0-based indexing
                    for page_num in range(start - 1, end):
                        pages_to_include.add(page_num)
                else:
                    # Single page (e.g., "8")
                    page_num = int(part)
                    # Convert from 1-based to 0-based indexing
                    pages_to_include.add(page_num - 1)

            return pages_to_include if pages_to_include else None

        except (ValueError, AttributeError) as e:
            import logging
            logging.warning(f"Failed to parse page range '{pages_str}': {e}. Including all pages.")
            return None  # On error, include all pages

    def _group_annotations_by_page(self) -> Dict[int, List[Dict]]:
        """Group annotations by page index."""
        grouped = {}
        for annotation in self.annotations:
            page_index = annotation['page_index']
            if page_index not in grouped:
                grouped[page_index] = []
            grouped[page_index].append(annotation)
        return grouped

    def _process_page_annotations(self, page, page_num: int, page_annotations: List[Dict]):
        """
        Process all annotations for a single page.

        Args:
            page: pikepdf Page object
            page_num: Page number (0-indexed)
            page_annotations: List of annotations for this page
        """
        # Get page dimensions
        mediabox = page.MediaBox
        page_width = float(mediabox[2] - mediabox[0])
        page_height = float(mediabox[3] - mediabox[1])

        # Create and apply overlay for highlights and drawings
        self._apply_annotation_overlay(page, page_annotations, page_width, page_height)

        # Add popup annotations for notes
        note_render_mode = self.options.get('note_render_mode', 'popup')
        if note_render_mode == 'popup':
            self._add_note_popup_annotations(page, page_annotations, page_width, page_height)

    def _apply_annotation_overlay(
        self, page, annotations: List[Dict], page_width: float, page_height: float
    ):
        """
        Create and apply a transparent overlay with highlights and drawings.

        Args:
            page: pikepdf Page object to add overlay to
            annotations: List of annotations for this page
            page_width: Page width in points
            page_height: Page height in points
        """
        # Filter annotations to render
        annotation_filters = self.options.get('annotation_filters', {})
        types_to_include = annotation_filters.get('types', ['highlight', 'note', 'draw'])

        has_visual_annotations = any(
            ann['type'] in ['highlight', 'draw'] and ann['type'] in types_to_include
            for ann in annotations
        )

        # Also include notes if rendering as textboxes
        if self.options.get('note_render_mode') == 'textbox':
            has_visual_annotations = has_visual_annotations or any(
                ann['type'] == 'note' and 'note' in types_to_include
                for ann in annotations
            )

        if not has_visual_annotations:
            return

        # Create overlay PDF
        buffer = BytesIO()
        c = canvas.Canvas(buffer, pagesize=(page_width, page_height))

        # Render each annotation
        for annotation in annotations:
            ann_type = annotation['type']

            if ann_type not in types_to_include:
                continue

            if ann_type == 'highlight':
                self._render_highlight(c, annotation, page_width, page_height)
            elif ann_type == 'draw':
                self._render_drawing(c, annotation, page_width, page_height)
            elif ann_type == 'note' and self.options.get('note_render_mode') == 'textbox':
                self._render_note_textbox(c, annotation, page_width, page_height)

        c.save()
        buffer.seek(0)

        # Open overlay PDF and merge it with the main PDF
        try:
            with Pdf.open(buffer) as overlay_pdf:
                # Import the overlay page into the main PDF
                foreign_page = self.pdf.pages.append(overlay_pdf.pages[0])
                # Now use the imported page as overlay
                page.add_overlay(self.pdf.pages[-1])
                # Remove the appended page (we just needed it for the overlay)
                del self.pdf.pages[-1]
        except Exception as e:
            import logging
            logging.warning(f"Failed to add annotation overlay: {e}. Skipping annotations.")

    def _render_highlight(
        self, c: canvas.Canvas, annotation: Dict, page_width: float, page_height: float
    ):
        """Render a highlight annotation to the canvas."""
        position = annotation['position']
        color = annotation.get('color', '#FFD700')

        # Convert color
        rgb = hex_to_rgb(color)
        fill_color = Color(rgb[0], rgb[1], rgb[2], alpha=0.4)

        c.setFillColor(fill_color)

        # Render rectangles (support multi-line highlights)
        rects = position.get('rects', [])
        if not rects:
            # Fallback to single rectangle
            coords = convert_to_pdf_coordinates(position, page_height, page_width)
            c.rect(coords['x'], coords['y'], coords['width'], coords['height'], fill=1, stroke=0)
        else:
            # Render each rectangle
            pdf_rects = convert_rects_to_pdf(rects, position, page_height, page_width)
            for rect in pdf_rects:
                c.rect(rect['x'], rect['y'], rect['width'], rect['height'], fill=1, stroke=0)

    def _render_drawing(
        self, c: canvas.Canvas, annotation: Dict, page_width: float, page_height: float
    ):
        """Render a drawing annotation to the canvas."""
        drawing_path = annotation.get('drawing_path', [])
        if not drawing_path:
            return

        position = annotation['position']
        color = annotation.get('color', '#000000')
        stroke_width = annotation.get('stroke_width', 4)

        # Convert color
        rgb = hex_to_rgb(color)
        stroke_color = Color(rgb[0], rgb[1], rgb[2], alpha=1.0)

        c.setStrokeColor(stroke_color)
        c.setLineWidth(stroke_width)
        c.setLineCap(1)  # Round caps
        c.setLineJoin(1)  # Round joins

        # Convert path to PDF coordinates
        pdf_points = convert_drawing_path_to_pdf(
            drawing_path, position, page_height, page_width
        )

        # Draw path
        if len(pdf_points) < 2:
            return

        path = c.beginPath()
        path.moveTo(pdf_points[0][0], pdf_points[0][1])
        for point in pdf_points[1:]:
            path.lineTo(point[0], point[1])
        c.drawPath(path, stroke=1, fill=0)

    def _render_note_textbox(
        self, c: canvas.Canvas, annotation: Dict, page_width: float, page_height: float
    ):
        """Render a note as a visible text box (flattened)."""
        position = annotation['position']
        note_text = annotation.get('note', '')
        author = annotation.get('user', {}).get('username', 'Unknown')

        if not note_text:
            return

        # Convert coordinates
        coords = convert_to_pdf_coordinates(position, page_height, page_width)

        # Draw background box
        box_color = Color(0.29, 0.56, 0.89, alpha=0.9)  # Blue
        c.setFillColor(box_color)

        # Calculate text box dimensions
        box_height = 60  # Fixed height for text box
        box_y = coords['y'] - box_height  # Position below the annotation

        c.rect(coords['x'], box_y, coords['width'], box_height, fill=1, stroke=0)

        # Draw text
        c.setFillColor(Color(1, 1, 1, alpha=1.0))  # White text
        c.setFont('Helvetica', 10)

        # Draw author
        c.drawString(coords['x'] + 5, box_y + box_height - 15, f"Note by {author}:")

        # Draw note text (truncate if too long)
        max_length = 60
        display_text = note_text[:max_length] + '...' if len(note_text) > max_length else note_text
        c.drawString(coords['x'] + 5, box_y + box_height - 30, display_text)

    def _add_note_popup_annotations(
        self, page, annotations: List[Dict], page_width: float, page_height: float
    ):
        """
        Add PDF popup annotations for notes.

        Args:
            page: pikepdf Page object
            annotations: List of annotations
            page_width: Page width in points
            page_height: Page height in points
        """
        annotation_filters = self.options.get('annotation_filters', {})
        types_to_include = annotation_filters.get('types', ['highlight', 'note', 'draw'])

        if 'note' not in types_to_include:
            return

        note_annotations = [ann for ann in annotations if ann['type'] == 'note']

        for annotation in note_annotations:
            self._add_single_note_popup(page, annotation, page_width, page_height)

    def _add_single_note_popup(
        self, page, annotation: Dict, page_width: float, page_height: float
    ):
        """Add a single popup note annotation to a page."""
        position = annotation['position']
        note_text = annotation.get('note', '')
        selected_text = annotation.get('text', '')
        author = annotation.get('user', {}).get('username', 'Unknown')

        # Include selected text in popup if option enabled
        include_selected = self.options.get('include_selected_text_in_popup', True)
        show_author = self.options.get('show_author_names', True)

        # Build popup content
        content_parts = []
        if include_selected and selected_text:
            content_parts.append(f"Selected text: {selected_text}")
        if note_text:
            content_parts.append(note_text)

        popup_content = '\n\n'.join(content_parts)

        # Get icon position
        icon_rect = get_annotation_icon_position(position, page_height, page_width)

        # Create annotation dictionary
        annotation_dict = Dictionary(
            Type=Name('/Annot'),
            Subtype=Name('/Text'),
            Rect=Array([icon_rect[0], icon_rect[1], icon_rect[2], icon_rect[3]]),
            Contents=String(popup_content),
            T=String(author) if show_author else String(''),
            C=Array([1, 1, 0.2]),  # Yellow color
            Name=Name('/Comment'),
            F=4,  # Print flag
        )

        # Add to page annotations
        if '/Annots' not in page:
            page.Annots = Array()
        page.Annots.append(self.pdf.make_indirect(annotation_dict))

    def _apply_watermark_to_page(self, page):
        """Apply watermark to a single page."""
        watermark_options = self.options.get('watermark', {})

        # Format watermark text with variables
        watermark_text = watermark_options.get('text', 'DRAFT')
        user = self.options.get('user')
        document = self.options.get('document')

        watermark_options['text'] = WatermarkRenderer.format_watermark_text(
            watermark_text, user, document
        )

        # Create watermark renderer
        renderer = WatermarkRenderer(watermark_options)

        # Get page dimensions
        mediabox = page.MediaBox
        page_width = float(mediabox[2] - mediabox[0])
        page_height = float(mediabox[3] - mediabox[1])

        # Create and apply watermark
        watermark_buffer = renderer.create_watermark_page(page_width, page_height)
        if watermark_buffer:
            try:
                with Pdf.open(watermark_buffer) as watermark_pdf:
                    # Import the watermark page into the main PDF
                    self.pdf.pages.append(watermark_pdf.pages[0])
                    # Use the imported page as overlay
                    page.add_overlay(self.pdf.pages[-1])
                    # Remove the appended page
                    del self.pdf.pages[-1]
            except Exception as e:
                import logging
                logging.warning(f"Failed to add watermark overlay: {e}. Skipping watermark.")


def export_pdf_with_annotations(
    pdf_path: str,
    annotations: List[Dict],
    options: Dict
) -> BytesIO:
    """
    Main function to export PDF with annotations.

    Args:
        pdf_path: Path to original PDF file
        annotations: List of annotation dictionaries
        options: Export options
            {
                'include_annotations': bool,
                'annotation_filters': {
                    'types': ['highlight', 'note', 'draw'],
                    'include_own': bool,
                    'include_others': bool,
                },
                'note_render_mode': 'popup' | 'textbox' | 'none',
                'include_selected_text_in_popup': bool,
                'show_author_names': bool,
                'watermark': {
                    'enabled': bool,
                    'type': 'text',
                    'text': str,
                    'position': 'diagonal' | 'header' | 'footer' | 'corner',
                    'opacity': int (0-100),
                    'color': str (hex),
                    'font_size': int,
                },
                'user': User object (for watermark templates),
                'document': Document object (for watermark templates),
            }

    Returns:
        BytesIO buffer with exported PDF
    """
    # Filter annotations if not including all
    if not options.get('include_annotations', True):
        annotations = []

    service = PDFExportService(pdf_path, annotations, options)
    return service.export()
