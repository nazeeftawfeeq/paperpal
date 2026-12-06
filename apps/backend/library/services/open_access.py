"""
Legal Open Access PDF lookup via the Unpaywall v2 API (specs/extension-capture-ux.md §3.2).

- Only sends public paper DOIs (never user identity, IP, or browsing history) to Unpaywall.
- Caches hits and misses in Django's cache (Redis outside tests) under SHA-256 DOI keys.
- Never proxies or downloads PDFs on the server; returns validated `http(s)` PDF URLs for
  the Chrome extension to fetch and upload through the normal document upload endpoint.
- `_fetch_unpaywall` is patched by `PaperPalTestRunner` so unmocked tests fail fast.
"""

from __future__ import annotations

import hashlib
import logging
import re
from urllib.parse import quote, urlparse

import requests
from django.conf import settings
from django.core.cache import cache

logger = logging.getLogger(__name__)

MAX_DOI_LENGTH = 200
MAX_URL_LENGTH = 2000

_DOI_PREFIX_RE = re.compile(
    r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)",
    re.IGNORECASE,
)
_DOI_TRAILING_PUNCT_RE = re.compile(r"[.,;)\]]+$")
_DOI_STRICT_RE = re.compile(r"^10\.\d{4,9}/[-._;()/:a-z0-9]+$")

_REPO_HOST_MAP: tuple[tuple[str, str], ...] = (
    ("arxiv.org", "arXiv"),
    ("ncbi.nlm.nih.gov", "PubMed Central"),
    ("europepmc.org", "PubMed Central"),
    ("zenodo.org", "Zenodo"),
    ("biorxiv.org", "bioRxiv"),
    ("medrxiv.org", "medRxiv"),
)


def normalize_doi(raw: str | None) -> str | None:
    """Normalize and strictly validate a DOI string, returning lowercase canonical form or None."""
    if not isinstance(raw, str):
        return None
    value = raw.strip()
    if not value:
        return None
    value = _DOI_PREFIX_RE.sub("", value).strip()
    value = _DOI_TRAILING_PUNCT_RE.sub("", value).strip()
    value = value.lower()
    if not value or len(value) > MAX_DOI_LENGTH:
        return None
    if not _DOI_STRICT_RE.match(value):
        return None
    return value


def _is_safe_http_url(raw: object) -> str | None:
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    if not cleaned or len(cleaned) > MAX_URL_LENGTH:
        return None
    if any(ch.isspace() or ord(ch) < 32 for ch in cleaned):
        return None
    try:
        parsed = urlparse(cleaned)
    except ValueError:
        return None
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return None
    return cleaned


def _friendly_source_name(location: dict, pdf_url: str) -> str:
    host = (urlparse(pdf_url).hostname or "").lower()
    for domain, label in _REPO_HOST_MAP:
        if host == domain or host.endswith(f".{domain}"):
            return label

    repo_institution = location.get("repository_institution")
    if isinstance(repo_institution, str) and repo_institution.strip():
        return repo_institution.strip()

    cleaned_host = host.removeprefix("www.")
    return cleaned_host or "Open Access repository"


def _extract_best_pdf_location(data: dict) -> tuple[dict, str] | None:
    candidates: list[object] = []
    best = data.get("best_oa_location")
    if isinstance(best, dict):
        candidates.append(best)
    locations = data.get("oa_locations")
    if isinstance(locations, list):
        candidates.extend(locations)

    for candidate in candidates:
        if not isinstance(candidate, dict):
            continue
        pdf_url = _is_safe_http_url(candidate.get("url_for_pdf"))
        if pdf_url:
            return candidate, pdf_url
    return None


def _cache_key(doi: str) -> str:
    digest = hashlib.sha256(doi.encode("utf-8")).hexdigest()
    return f"oa:unpaywall:v1:{digest}"


def _fetch_unpaywall(doi: str, email: str, timeout: float) -> tuple[int, dict | None]:
    url = f"https://api.unpaywall.org/v2/{quote(doi, safe='')}?email={quote(email, safe='')}"
    response = requests.get(
        url,
        headers={
            "User-Agent": "PaperPal/1.1",
            "Accept": "application/json",
        },
        timeout=timeout,
    )
    if response.status_code == 404:
        return 404, None
    if response.status_code == 200:
        try:
            payload = response.json()
        except ValueError:
            return 502, None
        return (200, payload) if isinstance(payload, dict) else (502, None)
    return response.status_code, None


def _cache_set_safe(key: str, value: dict, ttl: int) -> None:
    if ttl <= 0:
        return
    try:
        cache.set(key, value, timeout=ttl)
    except Exception:
        logger.debug("Open Access cache write skipped for key=%s", key)


def _cache_get_safe(key: str) -> dict | None:
    try:
        cached = cache.get(key)
    except Exception:
        logger.debug("Open Access cache read skipped for key=%s", key)
        return None
    return cached if isinstance(cached, dict) else None


def lookup_open_access(raw_doi: str) -> dict:
    """
    Look up a legal Open Access PDF URL for a normalized DOI via Unpaywall.

    Raises ``ValueError`` if ``raw_doi`` is not a valid DOI.
    """
    doi = normalize_doi(raw_doi)
    if not doi:
        raise ValueError("Please provide a valid DOI.")

    email = (getattr(settings, "UNPAYWALL_EMAIL", "") or "").strip()
    if not email:
        return {"found": False, "doi": doi, "reason": "unconfigured"}

    key = _cache_key(doi)
    cached = _cache_get_safe(key)
    if cached is not None:
        return cached

    timeout = float(getattr(settings, "UNPAYWALL_TIMEOUT_SECONDS", 5.0))
    hit_ttl = int(getattr(settings, "UNPAYWALL_CACHE_HIT_TTL", 86400))
    miss_ttl = int(getattr(settings, "UNPAYWALL_CACHE_MISS_TTL", 21600))

    try:
        status_code, data = _fetch_unpaywall(doi, email, timeout)
    except (requests.RequestException, TimeoutError, OSError) as exc:
        logger.warning("Unpaywall lookup failed for doi=%s: %s", doi, exc)
        return {"found": False, "doi": doi, "reason": "upstream_error"}

    if status_code == 404:
        miss = {"found": False, "doi": doi, "reason": "not_found"}
        _cache_set_safe(key, miss, miss_ttl)
        return miss

    if status_code != 200 or not isinstance(data, dict):
        logger.warning("Unpaywall returned status=%s for doi=%s", status_code, doi)
        return {"found": False, "doi": doi, "reason": "upstream_error"}

    best_match = _extract_best_pdf_location(data)
    if not best_match:
        miss = {"found": False, "doi": doi, "reason": "no_oa_pdf"}
        _cache_set_safe(key, miss, miss_ttl)
        return miss

    location, pdf_url = best_match
    landing_url = (
        _is_safe_http_url(location.get("url_for_landing_page"))
        or _is_safe_http_url(location.get("url"))
        or ""
    )
    payload = {
        "found": True,
        "doi": doi,
        "pdf_url": pdf_url,
        "landing_url": landing_url,
        "source": _friendly_source_name(location, pdf_url),
        "version": str(location.get("version") or "").strip(),
        "license": str(location.get("license") or "").strip(),
    }
    _cache_set_safe(key, payload, hit_ttl)
    return payload
