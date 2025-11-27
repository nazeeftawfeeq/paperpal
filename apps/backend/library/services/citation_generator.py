"""
Citation generator for various academic citation styles.
Generates properly formatted citations from document metadata.
"""
from typing import Optional
from ..models import Document


class CitationGenerator:
    """Generate citations in various academic formats."""

    def __init__(self, document: Document):
        self.document = document

    def generate(self, style: str = 'apa') -> str:
        """
        Generate citation in the specified style.

        Args:
            style: Citation style ('apa', 'mla', 'chicago', 'ieee', 'harvard', 'bibtex')

        Returns:
            Formatted citation string
        """
        style = style.lower()

        if style == 'apa':
            return self.generate_apa()
        elif style == 'mla':
            return self.generate_mla()
        elif style == 'chicago':
            return self.generate_chicago()
        elif style == 'ieee':
            return self.generate_ieee()
        elif style == 'harvard':
            return self.generate_harvard()
        elif style == 'bibtex':
            return self.generate_bibtex()
        else:
            return self.generate_apa()  # Default to APA

    def _get_authors(self) -> Optional[str]:
        """Get author string from document."""
        return self.document.author or None

    def _get_title(self) -> str:
        """Get title from document, preferring extracted_title."""
        return self.document.extracted_title or self.document.title

    def _get_year(self) -> Optional[str]:
        """Get publication year as string."""
        return str(self.document.publication_year) if self.document.publication_year else None

    def _format_apa_authors(self, authors: str) -> str:
        """Format authors for APA style (Last, F., & Last, F.)"""
        # For simplicity, if already formatted nicely, return as-is
        # In production, you'd parse and reformat properly
        author_list = [a.strip() for a in authors.split(',')]

        if len(author_list) == 1:
            return author_list[0]
        elif len(author_list) == 2:
            return f"{author_list[0]}, & {author_list[1]}"
        elif len(author_list) > 2:
            # For 3+ authors, list all with & before last
            formatted = ', '.join(author_list[:-1])
            return f"{formatted}, & {author_list[-1]}"

        return authors

    def generate_apa(self) -> str:
        """
        Generate APA 7th edition citation.
        Format: Author(s). (Year). Title. Journal, Volume(Issue), pages. DOI/URL
        """
        parts = []

        # Authors
        authors = self._get_authors()
        if authors:
            parts.append(self._format_apa_authors(authors))

        # Year
        year = self._get_year()
        if year:
            parts.append(f"({year}).")

        # Title
        title = self._get_title()
        parts.append(f"{title}.")

        # Journal/Publisher info
        journal_parts = []
        if self.document.journal:
            journal_parts.append(self.document.journal)

        # Volume and Issue
        if self.document.volume:
            vol_str = self.document.volume
            if self.document.issue:
                vol_str += f"({self.document.issue})"
            journal_parts.append(vol_str)

        # Pages
        if self.document.pages:
            journal_parts.append(self.document.pages)

        if journal_parts:
            parts.append(', '.join(journal_parts) + '.')
        elif self.document.publisher:
            parts.append(f"{self.document.publisher}.")

        # DOI or URL
        if self.document.doi:
            parts.append(f"https://doi.org/{self.document.doi}")
        elif self.document.url:
            parts.append(self.document.url)

        return ' '.join(parts)

    def generate_mla(self) -> str:
        """
        Generate MLA 9th edition citation.
        Format: Author(s). "Title." Journal, vol. X, no. Y, Year, pp. pages. DOI/URL
        """
        parts = []

        # Authors (Last, First, and First Last)
        authors = self._get_authors()
        if authors:
            author_list = [a.strip() for a in authors.split(',')]
            if len(author_list) == 1:
                parts.append(f"{author_list[0]}.")
            elif len(author_list) == 2:
                parts.append(f"{author_list[0]}, and {author_list[1]}.")
            else:
                parts.append(f"{author_list[0]}, et al.")

        # Title in quotes
        title = self._get_title()
        parts.append(f'"{title}."')

        # Journal
        journal_info = []
        if self.document.journal:
            journal_info.append(self.document.journal)

        if self.document.volume:
            journal_info.append(f"vol. {self.document.volume}")

        if self.document.issue:
            journal_info.append(f"no. {self.document.issue}")

        year = self._get_year()
        if year:
            journal_info.append(year)

        if self.document.pages:
            journal_info.append(f"pp. {self.document.pages}")

        if journal_info:
            parts.append(', '.join(journal_info) + '.')
        elif self.document.publisher:
            pub_parts = []
            pub_parts.append(self.document.publisher)
            if year:
                pub_parts.append(year)
            parts.append(', '.join(pub_parts) + '.')

        # DOI or URL
        if self.document.doi:
            parts.append(f"https://doi.org/{self.document.doi}.")
        elif self.document.url:
            parts.append(f"{self.document.url}.")

        return ' '.join(parts)

    def generate_chicago(self) -> str:
        """
        Generate Chicago 17th edition citation (Notes and Bibliography).
        Format: Author(s). "Title." Journal vol, no. issue (Year): pages. DOI/URL
        """
        parts = []

        # Authors
        authors = self._get_authors()
        if authors:
            author_list = [a.strip() for a in authors.split(',')]
            if len(author_list) == 1:
                parts.append(f"{author_list[0]}.")
            elif len(author_list) <= 3:
                formatted = ', '.join(author_list[:-1])
                parts.append(f"{formatted}, and {author_list[-1]}.")
            else:
                parts.append(f"{author_list[0]} et al.")

        # Title in quotes
        title = self._get_title()
        parts.append(f'"{title}."')

        # Journal with volume/issue
        if self.document.journal:
            journal_str = self.document.journal

            if self.document.volume:
                journal_str += f" {self.document.volume}"
                if self.document.issue:
                    journal_str += f", no. {self.document.issue}"

            year = self._get_year()
            if year:
                journal_str += f" ({year})"

            if self.document.pages:
                journal_str += f": {self.document.pages}"

            parts.append(journal_str + '.')
        elif self.document.publisher:
            pub_str = self.document.publisher
            year = self._get_year()
            if year:
                pub_str += f", {year}"
            parts.append(pub_str + '.')

        # DOI or URL
        if self.document.doi:
            parts.append(f"https://doi.org/{self.document.doi}.")
        elif self.document.url:
            parts.append(f"{self.document.url}.")

        return ' '.join(parts)

    def generate_ieee(self) -> str:
        """
        Generate IEEE citation.
        Format: [1] Authors, "Title," Journal, vol. X, no. Y, pp. pages, Year.
        """
        parts = []

        # Authors (First Initial. Last)
        authors = self._get_authors()
        if authors:
            author_list = [a.strip() for a in authors.split(',')]
            if len(author_list) <= 3:
                parts.append(', '.join(author_list))
            else:
                parts.append(f"{author_list[0]} et al.")

        # Title in quotes
        title = self._get_title()
        parts.append(f'"{title},"')

        # Journal
        journal_parts = []
        if self.document.journal:
            journal_parts.append(self.document.journal)

        if self.document.volume:
            journal_parts.append(f"vol. {self.document.volume}")

        if self.document.issue:
            journal_parts.append(f"no. {self.document.issue}")

        if self.document.pages:
            journal_parts.append(f"pp. {self.document.pages}")

        year = self._get_year()
        if year:
            journal_parts.append(year)

        if journal_parts:
            parts.append(', '.join(journal_parts) + '.')
        elif self.document.publisher:
            pub_parts = [self.document.publisher]
            if year:
                pub_parts.append(year)
            parts.append(', '.join(pub_parts) + '.')

        return ' '.join(parts)

    def generate_harvard(self) -> str:
        """
        Generate Harvard citation.
        Format: Author(s) (Year) Title. Journal, Volume(Issue), pp.pages. DOI
        """
        parts = []

        # Authors and year
        authors = self._get_authors()
        year = self._get_year()

        if authors:
            author_list = [a.strip() for a in authors.split(',')]
            if len(author_list) == 1:
                author_str = author_list[0]
            elif len(author_list) == 2:
                author_str = f"{author_list[0]} and {author_list[1]}"
            else:
                author_str = f"{author_list[0]} et al."

            if year:
                parts.append(f"{author_str} ({year})")
            else:
                parts.append(author_str)
        elif year:
            parts.append(f"({year})")

        # Title
        title = self._get_title()
        parts.append(f"{title}.")

        # Journal
        if self.document.journal:
            journal_str = self.document.journal

            if self.document.volume:
                vol_str = self.document.volume
                if self.document.issue:
                    vol_str += f"({self.document.issue})"
                journal_str += f", {vol_str}"

            if self.document.pages:
                journal_str += f", pp.{self.document.pages}"

            parts.append(journal_str + '.')
        elif self.document.publisher:
            parts.append(f"{self.document.publisher}.")

        # DOI or URL
        if self.document.doi:
            parts.append(f"doi:{self.document.doi}")
        elif self.document.url:
            parts.append(f"Available at: {self.document.url}")

        return ' '.join(parts)

    def generate_bibtex(self) -> str:
        """
        Generate BibTeX entry.
        """
        # Create citation key from first author last name and year
        cite_key = "unknown"
        authors = self._get_authors()
        year = self._get_year()

        if authors:
            first_author = authors.split(',')[0].strip().split()[-1]
            cite_key = first_author.lower().replace(' ', '')
            if year:
                cite_key += year

        # Determine entry type
        entry_type = "article" if self.document.journal else "misc"

        lines = [f"@{entry_type}{{{cite_key},"]

        # Title
        title = self._get_title()
        lines.append(f'  title = {{{title}}},')

        # Author
        if authors:
            lines.append(f'  author = {{{authors}}},')

        # Year
        if year:
            lines.append(f'  year = {{{year}}},')

        # Journal-specific fields
        if self.document.journal:
            lines.append(f'  journal = {{{self.document.journal}}},')

        if self.document.volume:
            lines.append(f'  volume = {{{self.document.volume}}},')

        if self.document.issue:
            lines.append(f'  number = {{{self.document.issue}}},')

        if self.document.pages:
            lines.append(f'  pages = {{{self.document.pages}}},')

        # Publisher
        if self.document.publisher:
            lines.append(f'  publisher = {{{self.document.publisher}}},')

        # DOI
        if self.document.doi:
            lines.append(f'  doi = {{{self.document.doi}}},')

        # URL
        if self.document.url:
            lines.append(f'  url = {{{self.document.url}}},')

        lines.append("}")

        return '\n'.join(lines)
