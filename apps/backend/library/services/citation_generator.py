"""
Citation generator for various academic citation styles.
Generates properly formatted citations from document metadata.
"""
import re
import unicodedata
from typing import Optional
from ..models import Document

_NAME_SUFFIXES = {"jr", "jr.", "sr", "sr.", "ii", "iii", "iv"}


def _parse_author_list(authors: str) -> list[str]:
    """Split a comma-separated (or 'and'-separated) author string into clean non-empty names."""
    parts = [p.strip() for p in authors.split(",") if p.strip()]
    return parts


def _split_name(name: str) -> tuple[str, list[str], str]:
    """Split 'First Middle Last [Jr.]' -> (last, given_parts, suffix).

    Single-token names (e.g. organizations like 'OpenAI') return (name, [], '').
    """
    tokens = name.strip().split()
    if len(tokens) <= 1:
        return (name.strip(), [], "")

    suffix = ""
    if len(tokens) >= 3 and tokens[-1].lower() in _NAME_SUFFIXES:
        suffix = tokens[-1]
        tokens = tokens[:-1]

    return (tokens[-1], tokens[:-1], suffix)


def _initials(given: list[str]) -> str:
    """['Nazeef', 'Tawfeeq'] -> 'N. T.'"""
    out = []
    for part in given:
        cleaned = part.strip()
        if not cleaned:
            continue
        if len(cleaned) == 2 and cleaned.endswith("."):
            out.append(cleaned)
        else:
            out.append(f"{cleaned[0]}.")
    return " ".join(out)


def _format_last_initials(name: str) -> str:
    """'Nazeef Tawfeeq Jalal' -> 'Jalal, N. T.'; 'OpenAI' -> 'OpenAI'."""
    last, given, suffix = _split_name(name)
    if not given:
        return last
    res = f"{last}, {_initials(given)}"
    if suffix:
        res += f", {suffix}"
    return res


def _format_last_first(name: str) -> str:
    """'Nazeef Tawfeeq Jalal' -> 'Jalal, Nazeef Tawfeeq'; 'OpenAI' -> 'OpenAI'."""
    last, given, suffix = _split_name(name)
    if not given:
        return last
    res = f"{last}, {' '.join(given)}"
    if suffix:
        res += f", {suffix}"
    return res


def _format_initials_last(name: str) -> str:
    """'Nazeef Tawfeeq Jalal' -> 'N. T. Jalal'; 'OpenAI' -> 'OpenAI'."""
    last, given, suffix = _split_name(name)
    if not given:
        return last
    res = f"{_initials(given)} {last}"
    if suffix:
        res += f", {suffix}"
    return res


def _sanitize_cite_key(text: str) -> str:
    """Convert a surname to a safe lowercase ASCII alphanumeric BibTeX key prefix."""
    ascii_str = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    cleaned = re.sub(r"[^a-z0-9]", "", ascii_str.lower())
    return cleaned or "unknown"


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
        """Format authors for APA 7th style (Last, F. M., & Last, F. M.)."""
        author_list = [_format_last_initials(a) for a in _parse_author_list(authors)]
        if not author_list:
            return authors
        if len(author_list) == 1:
            res = author_list[0]
        elif len(author_list) == 2:
            res = f"{author_list[0]}, & {author_list[1]}"
        elif len(author_list) <= 20:
            res = f"{', '.join(author_list[:-1])}, & {author_list[-1]}"
        else:
            res = f"{', '.join(author_list[:19])}, ... {author_list[-1]}"
        return res if res.endswith(".") else f"{res}."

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

        # Authors (Last, First, and First Last / Last, First, et al.)
        authors = self._get_authors()
        if authors:
            author_list = _parse_author_list(authors)
            if len(author_list) == 1:
                parts.append(f"{_format_last_first(author_list[0])}.")
            elif len(author_list) == 2:
                parts.append(f"{_format_last_first(author_list[0])}, and {author_list[1]}.")
            elif len(author_list) > 2:
                parts.append(f"{_format_last_first(author_list[0])}, et al.")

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

        # Authors (First author inverted: Last, First; subsequent: First Last)
        authors = self._get_authors()
        if authors:
            author_list = _parse_author_list(authors)
            if len(author_list) == 1:
                parts.append(f"{_format_last_first(author_list[0])}.")
            elif len(author_list) <= 3:
                first = _format_last_first(author_list[0])
                rest = author_list[1:]
                if len(rest) == 1:
                    parts.append(f"{first}, and {rest[0]}.")
                else:
                    parts.append(f"{first}, {', '.join(rest[:-1])}, and {rest[-1]}.")
            elif len(author_list) > 3:
                parts.append(f"{_format_last_first(author_list[0])}, et al.")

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
        Format: Authors, "Title," Journal, vol. X, no. Y, pp. pages, Year.
        """
        parts = []

        # Authors (F. M. Last)
        authors = self._get_authors()
        if authors:
            author_list = [_format_initials_last(a) for a in _parse_author_list(authors)]
            if len(author_list) == 1:
                parts.append(f"{author_list[0]},")
            elif len(author_list) == 2:
                parts.append(f"{author_list[0]} and {author_list[1]},")
            elif len(author_list) <= 3:
                parts.append(f"{', '.join(author_list[:-1])}, and {author_list[-1]},")
            elif len(author_list) > 3:
                parts.append(f"{author_list[0]} et al.,")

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
            author_list = [_format_last_initials(a) for a in _parse_author_list(authors)]
            if len(author_list) == 1:
                author_str = author_list[0]
            elif len(author_list) == 2:
                author_str = f"{author_list[0]} and {author_list[1]}"
            elif len(author_list) > 2:
                author_str = f"{author_list[0]} et al."
            else:
                author_str = authors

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
        author_list = _parse_author_list(authors) if authors else []
        year = self._get_year()

        if author_list:
            first_last, _, _ = _split_name(author_list[0])
            cite_key = _sanitize_cite_key(first_last)
            if year:
                cite_key += year

        # Determine entry type
        entry_type = "article" if self.document.journal else "misc"

        lines = [f"@{entry_type}{{{cite_key},"]

        # Title
        title = self._get_title()
        lines.append(f'  title = {{{title}}},')

        # Author (BibTeX requires ' and ' between authors)
        if author_list:
            lines.append(f'  author = {{{" and ".join(author_list)}}},')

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
