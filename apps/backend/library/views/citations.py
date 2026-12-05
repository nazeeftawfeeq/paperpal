from datetime import date
import logging
import re
from urllib.parse import urlparse

from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from ..services.citation_generator import (
    _format_initials_last,
    _format_last_first,
    _format_last_initials,
    _parse_author_list,
    _sanitize_cite_key,
    _split_name,
)

logger = logging.getLogger(__name__)

STYLES = ("apa", "mla", "chicago", "ieee", "harvard", "bibtex")


def _clean_str(value) -> str:
    return value.strip() if isinstance(value, str) else ""


def _clean_doi(raw: str) -> str:
    cleaned = raw.strip()
    lower = cleaned.lower()
    for prefix in ("https://doi.org/", "http://doi.org/", "https://dx.doi.org/", "http://dx.doi.org/", "doi:"):
        if lower.startswith(prefix):
            return cleaned[len(prefix):].strip()
    return cleaned


def _extract_year(pub_date: str) -> str:
    m = re.search(r"\b(\d{4})\b", pub_date or "")
    return m.group(1) if m else ""


def _format_apa_authors(authors: str) -> str:
    formatted = [_format_last_initials(a) for a in _parse_author_list(authors)]
    if not formatted:
        return authors
    if len(formatted) == 1:
        res = formatted[0]
    elif len(formatted) == 2:
        res = f"{formatted[0]}, & {formatted[1]}"
    elif len(formatted) <= 20:
        res = f"{', '.join(formatted[:-1])}, & {formatted[-1]}"
    else:
        res = f"{', '.join(formatted[:19])}, ... {formatted[-1]}"
    return res if res.endswith(".") else f"{res}."


def _build_web_citations(
    *,
    url: str,
    title: str,
    author: str = "",
    publication_date: str = "",
    access_date: str = "",
    journal: str = "",
    doi: str = "",
    volume: str = "",
    issue: str = "",
    pages: str = "",
    publisher: str = "",
    site_name: str = "",
) -> dict[str, str]:
    domain = urlparse(url).netloc.removeprefix("www.")
    container = journal or site_name or domain
    year = _extract_year(publication_date)
    author_list = _parse_author_list(author) if author else []
    doi_url = f"https://doi.org/{doi}" if doi else ""
    link = doi_url or url

    # ---- APA 7th ----
    apa_parts = []
    if author:
        apa_parts.append(_format_apa_authors(author))
    if year:
        apa_parts.append(f"({year}).")
    elif publication_date:
        apa_parts.append(f"({publication_date}).")
    else:
        apa_parts.append("(n.d.).")
    apa_parts.append(f"{title}.")
    if journal:
        j_parts = [journal]
        if volume:
            j_parts.append(f"{volume}({issue})" if issue else volume)
        if pages:
            j_parts.append(pages)
        apa_parts.append(", ".join(j_parts) + ".")
    elif container:
        apa_parts.append(f"{container}.")
    elif publisher:
        apa_parts.append(f"{publisher}.")
    apa_parts.append(link)
    apa = " ".join(apa_parts)

    # ---- MLA 9th ----
    mla_parts = []
    if len(author_list) == 1:
        mla_parts.append(f"{_format_last_first(author_list[0])}.")
    elif len(author_list) == 2:
        mla_parts.append(f"{_format_last_first(author_list[0])}, and {author_list[1]}.")
    elif len(author_list) > 2:
        mla_parts.append(f"{_format_last_first(author_list[0])}, et al.")
    mla_parts.append(f'"{title}."')
    mla_meta = []
    if container:
        mla_meta.append(container)
    if volume:
        mla_meta.append(f"vol. {volume}")
    if issue:
        mla_meta.append(f"no. {issue}")
    if publication_date:
        mla_meta.append(publication_date)
    if pages:
        mla_meta.append(f"pp. {pages}")
    if mla_meta:
        mla_parts.append(", ".join(mla_meta) + ",")
    mla_parts.append(f"{link}.")
    mla = " ".join(mla_parts)

    # ---- Chicago 17th ----
    chi_parts = []
    if len(author_list) == 1:
        chi_parts.append(f"{_format_last_first(author_list[0])}.")
    elif 2 <= len(author_list) <= 3:
        first = _format_last_first(author_list[0])
        rest = author_list[1:]
        if len(rest) == 1:
            chi_parts.append(f"{first}, and {rest[0]}.")
        else:
            chi_parts.append(f"{first}, {', '.join(rest[:-1])}, and {rest[-1]}.")
    elif len(author_list) > 3:
        chi_parts.append(f"{_format_last_first(author_list[0])}, et al.")
    chi_parts.append(f'"{title}."')
    if journal:
        j_str = journal
        if volume:
            j_str += f" {volume}"
            if issue:
                j_str += f", no. {issue}"
        if year:
            j_str += f" ({year})"
        if pages:
            j_str += f": {pages}"
        chi_parts.append(j_str + ".")
    else:
        if container:
            chi_parts.append(f"{container}.")
        if publication_date:
            chi_parts.append(f"{publication_date}.")
    chi_parts.append(f"{link}.")
    chicago = " ".join(chi_parts)

    # ---- IEEE ----
    ieee_parts = []
    if author_list:
        fmt = [_format_initials_last(a) for a in author_list]
        if len(fmt) == 1:
            ieee_parts.append(f"{fmt[0]},")
        elif len(fmt) == 2:
            ieee_parts.append(f"{fmt[0]} and {fmt[1]},")
        elif len(fmt) == 3:
            ieee_parts.append(f"{fmt[0]}, {fmt[1]}, and {fmt[2]},")
        else:
            ieee_parts.append(f"{fmt[0]} et al.,")
    ieee_parts.append(f'"{title},"')
    ieee_meta = []
    if container:
        ieee_meta.append(container)
    if volume:
        ieee_meta.append(f"vol. {volume}")
    if issue:
        ieee_meta.append(f"no. {issue}")
    if pages:
        ieee_meta.append(f"pp. {pages}")
    if year:
        ieee_meta.append(year)
    if ieee_meta:
        ieee_parts.append(", ".join(ieee_meta) + ".")
    if doi:
        ieee_parts.append(f"doi: {doi}.")
    else:
        ieee_parts.append(f"{url} (accessed: {access_date}).")
    ieee = " ".join(ieee_parts)

    # ---- Harvard ----
    harv_parts = []
    if author_list:
        fmt = [_format_last_initials(a) for a in author_list]
        if len(fmt) == 1:
            a_str = fmt[0]
        elif len(fmt) == 2:
            a_str = f"{fmt[0]} and {fmt[1]}"
        else:
            a_str = f"{fmt[0]} et al."
        harv_parts.append(f"{a_str} ({year or 'n.d.'})")
    elif year:
        harv_parts.append(f"({year})")
    harv_parts.append(f"'{title}',")
    if journal:
        j_str = journal
        if volume:
            j_str += f", {volume}({issue})" if issue else f", {volume}"
        if pages:
            j_str += f", pp.{pages}"
        harv_parts.append(j_str + ".")
    elif container:
        harv_parts.append(f"{container}.")
    if doi:
        harv_parts.append(f"doi:{doi}.")
    else:
        harv_parts.append(f"Available at: {url} (Accessed: {access_date}).")
    harvard = " ".join(harv_parts)

    # ---- BibTeX ----
    if author_list:
        first_last, _, _ = _split_name(author_list[0])
        cite_key = _sanitize_cite_key(first_last) + (year or "")
    else:
        cite_key = _sanitize_cite_key(title)[:20] + (year or "")
    entry_type = "article" if journal else "online"
    bib_lines = [
        f"@{entry_type}{{{cite_key},",
        f"  title = {{{title}}},",
    ]
    if author_list:
        bib_lines.append(f"  author = {{{' and '.join(author_list)}}},")
    if year:
        bib_lines.append(f"  year = {{{year}}},")
    if journal:
        bib_lines.append(f"  journal = {{{journal}}},")
    elif container:
        bib_lines.append(f"  organization = {{{container}}},")
    if volume:
        bib_lines.append(f"  volume = {{{volume}}},")
    if issue:
        bib_lines.append(f"  number = {{{issue}}},")
    if pages:
        bib_lines.append(f"  pages = {{{pages}}},")
    if publisher:
        bib_lines.append(f"  publisher = {{{publisher}}},")
    if doi:
        bib_lines.append(f"  doi = {{{doi}}},")
    bib_lines.append(f"  url = {{{url}}},")
    if not journal:
        bib_lines.append(f"  urldate = {{{access_date}}},")
    bib_lines[-1] = bib_lines[-1].rstrip(",")
    bib_lines.append("}")
    bibtex = "\n".join(bib_lines)

    return {
        "apa": apa,
        "mla": mla,
        "chicago": chicago,
        "ieee": ieee,
        "harvard": harvard,
        "bibtex": bibtex,
    }


class GenerateWebCitationView(APIView):
    """Generate citations for web articles and academic pages across all 6 styles."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        url = _clean_str(request.data.get("url"))
        title = _clean_str(request.data.get("title"))
        author = _clean_str(request.data.get("author"))
        publication_date = _clean_str(request.data.get("publication_date"))
        access_date = _clean_str(request.data.get("access_date")) or date.today().isoformat()
        journal = _clean_str(request.data.get("journal"))
        doi = _clean_doi(_clean_str(request.data.get("doi")))
        volume = _clean_str(request.data.get("volume"))
        issue = _clean_str(request.data.get("issue"))
        pages = _clean_str(request.data.get("pages"))
        publisher = _clean_str(request.data.get("publisher"))
        site_name = _clean_str(request.data.get("site_name"))
        style = (_clean_str(request.data.get("style")) or "apa").lower()

        if not url or not title:
            return Response(
                {"error": "url and title are required"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if style not in STYLES:
            return Response(
                {"error": "Invalid style. Must be one of: apa, mla, chicago, ieee, harvard, bibtex"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            citations = _build_web_citations(
                url=url,
                title=title,
                author=author,
                publication_date=publication_date,
                access_date=access_date,
                journal=journal,
                doi=doi,
                volume=volume,
                issue=issue,
                pages=pages,
                publisher=publisher,
                site_name=site_name,
            )
            return Response({
                "citation": citations[style],
                "style": style,
                "citations": citations,
            })
        except Exception:
            logger.exception("Web citation generation failed")
            return Response(
                {"error": "Citation generation failed. Please try again."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
