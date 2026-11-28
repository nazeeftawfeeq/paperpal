from datetime import date
import logging
from urllib.parse import urlparse

from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

logger = logging.getLogger(__name__)


class GenerateWebCitationView(APIView):
    """Generate citations for web pages (browser extension support)."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        """
        Generate a citation from webpage metadata.

        Request body:
        {
            "url": "https://example.com/article",
            "title": "Article Title",
            "author": "Author Name (optional)",
            "publication_date": "2024-01-15 (optional)",
            "access_date": "2024-12-04 (optional, defaults to today)",
            "style": "apa" | "mla" | "chicago" | "ieee" | "harvard" | "bibtex"
        }

        Returns:
        {
            "citation": "Formatted citation string",
            "style": "apa"
        }
        """
        url = request.data.get('url', '').strip()
        title = request.data.get('title', '').strip()
        author = request.data.get('author', '').strip()
        publication_date = request.data.get('publication_date', '')
        access_date = request.data.get('access_date', date.today().isoformat())
        style = request.data.get('style', 'apa').lower()

        if not url or not title:
            return Response(
                {'error': 'url and title are required'},
                status=status.HTTP_400_BAD_REQUEST
            )

        if style not in ['apa', 'mla', 'chicago', 'ieee', 'harvard', 'bibtex']:
            return Response(
                {'error': 'Invalid style. Must be one of: apa, mla, chicago, ieee, harvard, bibtex'},
                status=status.HTTP_400_BAD_REQUEST
            )

        try:
            # Extract domain from URL
            domain = urlparse(url).netloc

            # Generate citation based on style
            if style == 'apa':
                # APA: Author. (Year). Title. Site Name. URL
                parts = []
                if author:
                    parts.append(f"{author}.")
                if publication_date:
                    parts.append(f"({publication_date[:4]}).")
                parts.append(f"{title}.")
                parts.append(f"{domain}.")
                parts.append(url)
                citation = " ".join(parts)

            elif style == 'mla':
                # MLA: Author. "Title." Site Name, Date, URL.
                parts = []
                if author:
                    parts.append(f'{author}.')
                parts.append(f'"{title}."')
                parts.append(f'{domain},')
                if publication_date:
                    parts.append(f'{publication_date},')
                parts.append(f'{url}.')
                citation = " ".join(parts)

            elif style == 'chicago':
                # Chicago: Author. "Title." Site Name. Date. URL.
                parts = []
                if author:
                    parts.append(f'{author}.')
                parts.append(f'"{title}."')
                parts.append(f'{domain}.')
                if publication_date:
                    parts.append(f'{publication_date}.')
                parts.append(f'{url}.')
                citation = " ".join(parts)

            elif style == 'ieee':
                # IEEE: [#] Author, "Title," Site Name. URL (accessed: Date).
                parts = []
                if author:
                    parts.append(f'{author},')
                parts.append(f'"{title},"')
                parts.append(f'{domain}.')
                parts.append(f'{url} (accessed: {access_date}).')
                citation = " ".join(parts)

            elif style == 'harvard':
                # Harvard: Author (Year) 'Title', Site Name. Available at: URL (Accessed: Date).
                parts = []
                if author:
                    year = publication_date[:4] if publication_date else 'n.d.'
                    parts.append(f'{author} ({year})')
                parts.append(f"'{title}',")
                parts.append(f'{domain}.')
                parts.append(f'Available at: {url} (Accessed: {access_date}).')
                citation = " ".join(parts)

            elif style == 'bibtex':
                # BibTeX format
                cite_key = title.lower().replace(' ', '_')[:20]
                bibtex_parts = [
                    f"@online{{{cite_key},",
                    f"  title = {{{title}}},"
                ]
                if author:
                    bibtex_parts.append(f"  author = {{{author}}},")
                if publication_date:
                    bibtex_parts.append(f"  year = {{{publication_date[:4]}}},")
                bibtex_parts.extend([
                    f"  url = {{{url}}},",
                    f"  urldate = {{{access_date}}}",
                    "}"
                ])
                citation = "\n".join(bibtex_parts)

            return Response({
                'citation': citation,
                'style': style
            })

        except Exception:
            logger.exception("Web citation generation failed")
            return Response(
                {'error': 'Citation generation failed. Please try again.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )
