"""
Coordinate conversion utilities for PDF annotation rendering.

Frontend uses top-left origin (web coordinates), while PDF uses bottom-left origin.
This module handles conversion between coordinate systems and scaling.
"""

from typing import Dict, List, Tuple


def convert_to_pdf_coordinates(
    annotation_position: Dict,
    pdf_page_height: float,
    pdf_page_width: float
) -> Dict:
    """
    Convert frontend annotation coordinates to PDF coordinates.

    Args:
        annotation_position: Position dict with x, y, width, height, pageWidth, pageHeight
        pdf_page_height: Actual PDF page height in points
        pdf_page_width: Actual PDF page width in points

    Returns:
        Dict with scaled PDF coordinates (x, y, width, height)
    """
    # Calculate scaling factors
    scale_x = pdf_page_width / annotation_position['pageWidth']
    scale_y = pdf_page_height / annotation_position['pageHeight']

    # Scale coordinates
    scaled_x = annotation_position['x'] * scale_x
    scaled_width = annotation_position['width'] * scale_x
    scaled_height = annotation_position['height'] * scale_y

    # Convert Y coordinate from top-left to bottom-left origin
    # In frontend: Y increases downward from top
    # In PDF: Y increases upward from bottom
    scaled_y_from_top = annotation_position['y'] * scale_y
    pdf_y = pdf_page_height - scaled_y_from_top - scaled_height

    return {
        'x': scaled_x,
        'y': pdf_y,
        'width': scaled_width,
        'height': scaled_height
    }


def convert_rects_to_pdf(
    rects: List[Dict],
    annotation_position: Dict,
    pdf_page_height: float,
    pdf_page_width: float
) -> List[Dict]:
    """
    Convert multiple rectangles (for multi-line highlights) to PDF coordinates.

    Args:
        rects: List of rectangle dicts with x, y, width, height
        annotation_position: Parent annotation position (for page dimensions)
        pdf_page_height: Actual PDF page height in points
        pdf_page_width: Actual PDF page width in points

    Returns:
        List of dicts with scaled PDF coordinates
    """
    scale_x = pdf_page_width / annotation_position['pageWidth']
    scale_y = pdf_page_height / annotation_position['pageHeight']

    pdf_rects = []
    for rect in rects:
        scaled_x = rect['x'] * scale_x
        scaled_width = rect['width'] * scale_x
        scaled_height = rect['height'] * scale_y
        scaled_y_from_top = rect['y'] * scale_y
        pdf_y = pdf_page_height - scaled_y_from_top - scaled_height

        pdf_rects.append({
            'x': scaled_x,
            'y': pdf_y,
            'width': scaled_width,
            'height': scaled_height
        })

    return pdf_rects


def convert_drawing_path_to_pdf(
    drawing_path: List[Dict],
    annotation_position: Dict,
    pdf_page_height: float,
    pdf_page_width: float
) -> List[Tuple[float, float]]:
    """
    Convert SVG drawing path points to PDF coordinates.

    Args:
        drawing_path: List of dicts with x, y coordinates
        annotation_position: Parent annotation position (for page dimensions)
        pdf_page_height: Actual PDF page height in points
        pdf_page_width: Actual PDF page width in points

    Returns:
        List of (x, y) tuples in PDF coordinate space
    """
    scale_x = pdf_page_width / annotation_position['pageWidth']
    scale_y = pdf_page_height / annotation_position['pageHeight']

    pdf_points = []
    for point in drawing_path:
        scaled_x = point['x'] * scale_x
        scaled_y_from_top = point['y'] * scale_y
        pdf_y = pdf_page_height - scaled_y_from_top

        pdf_points.append((scaled_x, pdf_y))

    return pdf_points


def hex_to_rgb(hex_color: str) -> Tuple[float, float, float]:
    """
    Convert hex color to RGB tuple (values 0-1 for PDF).

    Args:
        hex_color: Color string like "#FFD700" or "#fd0"

    Returns:
        Tuple of (r, g, b) with values 0-1
    """
    hex_color = hex_color.lstrip('#')

    # Handle shorthand hex colors (#rgb -> #rrggbb)
    if len(hex_color) == 3:
        hex_color = ''.join([c*2 for c in hex_color])

    # Convert to RGB 0-1 range
    r = int(hex_color[0:2], 16) / 255.0
    g = int(hex_color[2:4], 16) / 255.0
    b = int(hex_color[4:6], 16) / 255.0

    return (r, g, b)


def get_annotation_icon_position(
    annotation_position: Dict,
    pdf_page_height: float,
    pdf_page_width: float,
    icon_size: int = 20
) -> Tuple[float, float, float, float]:
    """
    Calculate position for annotation icon (for note popups).

    Places icon at top-right corner of the annotation area.

    Args:
        annotation_position: Position dict with x, y, width, height
        pdf_page_height: Actual PDF page height in points
        pdf_page_width: Actual PDF page width in points
        icon_size: Size of icon in points (default 20)

    Returns:
        Tuple of (x1, y1, x2, y2) for icon rectangle
    """
    coords = convert_to_pdf_coordinates(
        annotation_position,
        pdf_page_height,
        pdf_page_width
    )

    # Position icon at top-right of annotation area
    icon_x = coords['x'] + coords['width'] - icon_size
    icon_y = coords['y'] + coords['height']

    return (icon_x, icon_y, icon_x + icon_size, icon_y + icon_size)
