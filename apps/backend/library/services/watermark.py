"""
Watermark rendering service for PDF exports.

Supports text watermarks in various positions (diagonal, header, footer, corner)
with customizable opacity, color, and font settings.
"""

from io import BytesIO
from typing import Dict, Optional
from datetime import datetime

from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import letter
from reportlab.lib.colors import Color
from reportlab.lib.units import inch
from pikepdf import Pdf, Page
import math


class WatermarkRenderer:
    """Handles watermark creation and application to PDF pages."""

    # Font configurations
    FONTS = {
        'helvetica': 'Helvetica',
        'helvetica-bold': 'Helvetica-Bold',
        'times': 'Times-Roman',
        'times-bold': 'Times-Bold',
        'courier': 'Courier',
        'courier-bold': 'Courier-Bold',
    }

    # Preset watermark texts
    PRESETS = {
        'draft': 'DRAFT',
        'confidential': 'CONFIDENTIAL',
        'internal': 'INTERNAL ONLY',
        'copy': 'COPY',
        'sample': 'SAMPLE',
    }

    def __init__(self, options: Dict):
        """
        Initialize watermark renderer with options.

        Args:
            options: Dict with watermark configuration
                {
                    'enabled': bool,
                    'type': 'text' | 'image',
                    'text': str,
                    'position': 'diagonal' | 'header' | 'footer' | 'corner',
                    'opacity': int (0-100),
                    'color': str (hex),
                    'font_size': int,
                    'font': str,
                }
        """
        self.enabled = options.get('enabled', False)
        self.watermark_type = options.get('type', 'text')
        self.text = options.get('text', 'DRAFT')
        self.position = options.get('position', 'diagonal')
        self.opacity = options.get('opacity', 30) / 100.0  # Convert to 0-1
        self.color = options.get('color', '#888888')
        self.font_size = options.get('font_size', 60)
        self.font = self.FONTS.get(options.get('font', 'helvetica-bold'), 'Helvetica-Bold')

    def create_watermark_page(self, page_width: float, page_height: float):
        """
        Create a transparent watermark page overlay.

        Args:
            page_width: Page width in points
            page_height: Page height in points

        Returns:
            BytesIO buffer containing watermark PDF
        """
        if not self.enabled or self.watermark_type != 'text':
            return None

        # Create a buffer for the watermark PDF
        buffer = BytesIO()
        c = canvas.Canvas(buffer, pagesize=(page_width, page_height))

        # Convert hex color to RGB
        rgb = self._hex_to_rgb(self.color)
        color_obj = Color(rgb[0], rgb[1], rgb[2], alpha=self.opacity)

        # Render based on position
        if self.position == 'diagonal':
            self._render_diagonal_watermark(c, page_width, page_height, color_obj)
        elif self.position == 'header':
            self._render_header_watermark(c, page_width, page_height, color_obj)
        elif self.position == 'footer':
            self._render_footer_watermark(c, page_width, page_height, color_obj)
        elif self.position == 'corner':
            self._render_corner_watermark(c, page_width, page_height, color_obj)

        c.save()
        buffer.seek(0)

        # Return the buffer so it can be opened by the caller
        return buffer

    def _render_diagonal_watermark(
        self,
        c: canvas.Canvas,
        page_width: float,
        page_height: float,
        color: Color
    ):
        """Render diagonal watermark across the page."""
        c.saveState()
        c.setFont(self.font, self.font_size)
        c.setFillColor(color)

        # Calculate center position
        center_x = page_width / 2
        center_y = page_height / 2

        # Rotate 45 degrees
        c.translate(center_x, center_y)
        c.rotate(45)

        # Draw text centered
        text_width = c.stringWidth(self.text, self.font, self.font_size)
        c.drawString(-text_width / 2, 0, self.text)

        c.restoreState()

    def _render_header_watermark(
        self,
        c: canvas.Canvas,
        page_width: float,
        page_height: float,
        color: Color
    ):
        """Render watermark in header area."""
        c.saveState()
        c.setFont(self.font, self.font_size // 2)  # Smaller for header
        c.setFillColor(color)

        # Center at top of page
        text_width = c.stringWidth(self.text, self.font, self.font_size // 2)
        x = (page_width - text_width) / 2
        y = page_height - 0.5 * inch

        c.drawString(x, y, self.text)
        c.restoreState()

    def _render_footer_watermark(
        self,
        c: canvas.Canvas,
        page_width: float,
        page_height: float,
        color: Color
    ):
        """Render watermark in footer area."""
        c.saveState()
        c.setFont(self.font, self.font_size // 2)  # Smaller for footer
        c.setFillColor(color)

        # Center at bottom of page
        text_width = c.stringWidth(self.text, self.font, self.font_size // 2)
        x = (page_width - text_width) / 2
        y = 0.5 * inch

        c.drawString(x, y, self.text)
        c.restoreState()

    def _render_corner_watermark(
        self,
        c: canvas.Canvas,
        page_width: float,
        page_height: float,
        color: Color
    ):
        """Render watermark in bottom-right corner."""
        c.saveState()
        c.setFont(self.font, self.font_size // 3)  # Smaller for corner
        c.setFillColor(color)

        # Position at bottom-right
        text_width = c.stringWidth(self.text, self.font, self.font_size // 3)
        x = page_width - text_width - 0.5 * inch
        y = 0.3 * inch

        c.drawString(x, y, self.text)
        c.restoreState()

    def _hex_to_rgb(self, hex_color: str) -> tuple:
        """Convert hex color to RGB tuple (0-1 range)."""
        hex_color = hex_color.lstrip('#')
        if len(hex_color) == 3:
            hex_color = ''.join([c*2 for c in hex_color])
        return (
            int(hex_color[0:2], 16) / 255.0,
            int(hex_color[2:4], 16) / 255.0,
            int(hex_color[4:6], 16) / 255.0,
        )

    @staticmethod
    def format_watermark_text(template: str, user=None, document=None) -> str:
        """
        Format watermark text with template variables.

        Supports:
            {user.name} - User's full name
            {user.email} - User's email
            {date} - Current date (YYYY-MM-DD)
            {time} - Current time (HH:MM)
            {datetime} - Current datetime
            {document.title} - Document title

        Args:
            template: Template string with variables
            user: User dict (optional)
            document: Document dict (optional)

        Returns:
            Formatted string
        """
        replacements = {
            'date': datetime.now().strftime('%Y-%m-%d'),
            'time': datetime.now().strftime('%H:%M'),
            'datetime': datetime.now().strftime('%Y-%m-%d %H:%M'),
        }

        if user:
            # Handle both dict and object
            if isinstance(user, dict):
                first_name = user.get('first_name', '')
                last_name = user.get('last_name', '')
                username = user.get('username', '')
                email = user.get('email', '')
            else:
                first_name = getattr(user, 'first_name', '')
                last_name = getattr(user, 'last_name', '')
                username = getattr(user, 'username', '')
                email = getattr(user, 'email', '')

            full_name = f"{first_name} {last_name}".strip() or username
            replacements['user.name'] = full_name
            replacements['user.email'] = email
            replacements['user.username'] = username

        if document:
            # Handle both dict and object
            if isinstance(document, dict):
                title = document.get('title', '')
            else:
                title = getattr(document, 'title', '')
            replacements['document.title'] = title

        # Replace variables
        formatted_text = template
        for key, value in replacements.items():
            formatted_text = formatted_text.replace(f'{{{key}}}', value)

        return formatted_text


def apply_watermark_to_page(
    page: Page,
    watermark_page: Page,
    pdf: Pdf
) -> Page:
    """
    Apply watermark overlay to a PDF page.

    Args:
        page: Original PDF page
        watermark_page: Watermark page to overlay
        pdf: Parent Pdf object

    Returns:
        Modified page with watermark
    """
    if watermark_page is None:
        return page

    # Need to copy the watermark page to the same PDF and make it indirect
    # before it can be used as an overlay
    try:
        # Copy the watermark page into the target PDF
        copied_page = pdf.copy_foreign(watermark_page)
        # Overlay watermark on the page
        page.add_overlay(copied_page)
    except Exception as e:
        # If overlay fails, try alternative approach with form XObject
        import logging
        logging.warning(f"Failed to add watermark overlay: {e}. Skipping watermark.")
        # For now, just skip the watermark if it fails

    return page
