"""
Voice transcription service with domain-aware ASR (Groq Whisper).

This module provides:
1. Technical term extraction using the chat model (llm.chat_json)
2. Whisper prompt construction capped safely under Whisper's 224-token limit
3. Audio transcription via llm.transcribe() with verbose_json silence-hallucination filtering
"""

import re
import logging
from typing import Optional

from django.conf import settings

logger = logging.getLogger(__name__)


TERMS_SYSTEM_PROMPT = """Extract terms from academic text for speech recognition and concept lookup.

Return a JSON object {"terms": [...], "names": [...]} where:
- "terms" holds domain-specific technical terms, methods, architectures, dataset/model names, and acronyms (e.g., "transformer", "self-attention", "fine-tuning", "SLIDESPEECH", "SALMONN", "BERT", "ASR", "NLP", "WER"). Do NOT put people or organization names in "terms".
- "names" holds author names and organization/institution names (e.g., "Jan Niehues", "Supriti Sinhamahapatra", "Karlsruhe Institute of Technology").

Do NOT include in either list:
- Common words (the, this, however)
- Section headers (Abstract, Introduction, Methods)
- Generic phrases (this paper, our approach)

Return ONLY the JSON object, no explanation."""

# Parameters for the terms call, shared with the model eval (eval_models).
TERMS_PARAMS = {"temperature": 0.0, "max_tokens": 1000}


class TermList(list):
    """A list[str] of ASR terms that optionally remembers the concept-only subset."""

    def __init__(self, items, *, concepts: Optional[list[str]] = None):
        super().__init__(items)
        self.concepts = concepts


def terms_messages(text: str) -> list[dict]:
    """Messages for term extraction (input bounded by TERMS_CHARS_LIMIT, ~2k tokens)."""
    return [
        {"role": "system", "content": TERMS_SYSTEM_PROMPT},
        {"role": "user", "content": f"Extract technical terms from this text:\n\n{text[:settings.TERMS_CHARS_LIMIT]}"},
    ]


def _dedupe_strings(items, limit: int) -> list[str]:
    seen_lower: set[str] = set()
    cleaned: list[str] = []
    for raw in items:
        if not isinstance(raw, str):
            continue
        term = " ".join(raw.split()).strip()
        if len(term) < 2 or term.lower() in seen_lower:
            continue
        seen_lower.add(term.lower())
        cleaned.append(term)
        if len(cleaned) >= limit:
            break
    return cleaned


def clean_terms_structured(data, max_terms: int = 50) -> tuple[list[str], Optional[list[str]]]:
    """
    Parse a terms reply into ``(all_terms, concepts_or_none)``.

    Supports:
    - ``{"terms": [...], "names": [...]}`` (new structured shape: concepts stay separate from
      author/organization names, while ``all_terms`` keeps concepts first followed by names for ASR);
    - ``{"terms": [...]}``, any object holding one list, or a bare list (legacy shapes:
      ``concepts`` is ``None``).
    Raises ``ValueError`` when the reply holds no list.
    """
    if isinstance(data, dict):
        raw_terms = data.get("terms")
        raw_names = data.get("names")
        if isinstance(raw_terms, list) and isinstance(raw_names, list):
            concepts = _dedupe_strings(raw_terms, max_terms)
            combined = _dedupe_strings([*concepts, *raw_names], max_terms)
            return combined, concepts
        lists = [v for v in data.values() if isinstance(v, list)]
        flat = raw_terms if isinstance(raw_terms, list) else (lists[0] if len(lists) == 1 else None)
    else:
        flat = data

    if not isinstance(flat, list):
        raise ValueError("terms reply holds no list")

    return _dedupe_strings(flat, max_terms), None


def clean_terms(data, max_terms: int = 50) -> list[str]:
    """
    The terms in a parsed reply: ``{"terms": [...], "names": [...]}``, ``{"terms": [...]}``,
    any object holding one list, or a bare list. Deduplicated case-insensitively, keeping the
    first spelling. Raises ``ValueError`` when the reply holds no list.
    """
    combined, _ = clean_terms_structured(data, max_terms)
    return combined


def extract_terms_with_llm(text: str, max_terms: int = 50, user=None) -> list[str]:
    """
    Extract technical terms from text with the chat model.

    This is much more accurate than regex because the model understands context:
    it tells author names from section headers and recognises dataset names like
    SLIDESPEECH. Falls back to ``extract_terms_regex`` if the call fails or the reply
    isn't JSON.

    Args:
        text: Source text to extract terms from (can be multiple pages)
        max_terms: Maximum number of terms to return

    Returns:
        List of unique technical terms, author names, and acronyms (a ``TermList`` carrying
        ``.concepts`` when the model separated concepts from author/org names).
    """
    if not text or not text.strip():
        return []

    try:
        from . import llm

        data, _ = llm.chat_json(terms_messages(text), purpose="terms", user=user, **TERMS_PARAMS)
        terms, concepts = clean_terms_structured(data, max_terms)
        logger.info(f"LLM extracted {len(terms)} terms from {min(len(text), settings.TERMS_CHARS_LIMIT)} chars")
        return TermList(terms, concepts=concepts)
    except Exception as e:
        logger.error(f"LLM term extraction failed, using regex fallback: {e}")
        return extract_terms_regex(text)[:max_terms]


def extract_terms_regex(text: str) -> list[str]:
    """
    Extract technical terms from text using regex patterns.
    
    Patterns matched:
    - Acronyms: CNN, BERT, GPT-4, mRNA, COVID-19
    - Capitalized phrases: "Neural Network", "Machine Learning"
    - Hyphenated compounds: CRISPR-Cas9, self-attention, cross-entropy
    - CamelCase: transformerModel, backPropagation
    - Greek letters: α-helix, β-sheet
    - Chemical formulas: H2O, CO2, NaCl
    
    Args:
        text: Source text to extract terms from
        
    Returns:
        List of unique technical terms (deduplicated)
    """
    if not text or not text.strip():
        return []
    
    terms = set()
    
    # 1. Acronyms with optional numbers: CNN, BERT, GPT-4, mRNA, COVID-19
    acronyms = re.findall(r'\b[A-Z]{2,}(?:[-]?\d+)?\b', text)
    terms.update(acronyms)
    
    # 2. Mixed case acronyms: mRNA, tRNA, iPhone
    mixed_acronyms = re.findall(r'\b[a-z]+[A-Z]{2,}[a-z]*\b', text)
    terms.update(mixed_acronyms)
    
    # 3. Capitalized 2-word phrases (author names, proper nouns): "Jan Niehues", "Machine Learning"
    cap_phrases_2 = re.findall(r'\b[A-Z][a-z]+\s+[A-Z][a-z]+\b', text)
    terms.update(cap_phrases_2)
    
    # 4. Capitalized 3-word phrases: "Natural Language Processing"
    cap_phrases_3 = re.findall(r'\b[A-Z][a-z]+\s+[A-Z][a-z]+\s+[A-Z][a-z]+\b', text)
    terms.update(cap_phrases_3)
    
    # 4. Hyphenated compounds: CRISPR-Cas9, self-attention, cross-entropy
    hyphenated = re.findall(r'\b[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+\b', text)
    terms.update(hyphenated)
    
    # 5. CamelCase: transformerModel, backPropagation (but not just Capitalized)
    camel_case = re.findall(r'\b[a-z]+(?:[A-Z][a-z]+)+\b', text)
    terms.update(camel_case)
    
    # 6. PascalCase with numbers: ResNet50, VGG16, BERT3
    pascal_num = re.findall(r'\b[A-Z][a-z]+(?:[A-Z][a-z]*)*\d+\b', text)
    terms.update(pascal_num)
    
    # 7. Chemical formulas: H2O, CO2, NaCl, C6H12O6
    chemical = re.findall(r'\b[A-Z][a-z]?(?:\d+[A-Z][a-z]?)*\d*\b', text)
    # Filter to only keep ones that have numbers (actual formulas)
    chemical = [c for c in chemical if re.search(r'\d', c)]
    terms.update(chemical)
    
    # 8. Greek letter prefixes (common in science): α-helix, β-sheet, γ-ray
    greek = re.findall(r'[αβγδεζηθικλμνξοπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ][-]?\w+', text)
    terms.update(greek)
    
    # Filter out common English words that might match patterns
    common_words = {
        'The', 'This', 'That', 'These', 'Those', 'There', 'Their', 'They',
        'What', 'When', 'Where', 'Which', 'While', 'With', 'Would', 'Will',
        'However', 'Therefore', 'Furthermore', 'Moreover', 'Although',
        'Because', 'Before', 'After', 'During', 'Between', 'Within',
        'Figure', 'Table', 'Section', 'Chapter', 'Results', 'Methods',
        'Discussion', 'Conclusion', 'Introduction', 'Abstract', 'Reference',
        'In', 'On', 'At', 'To', 'For', 'And', 'But', 'Or', 'An', 'As', 'By',
        'We', 'Our', 'Us', 'It', 'Is', 'Are', 'Was', 'Were', 'Be', 'Been',
        'Have', 'Has', 'Had', 'Do', 'Does', 'Did', 'Can', 'Could', 'May',
    }
    
    # Filter and clean terms
    filtered = []
    seen_lower = set()  # For case-insensitive deduplication
    
    for term in terms:
        # Skip if it's a common word
        if term in common_words:
            continue
        # Skip very short terms (< 2 chars) unless they're Greek letters
        if len(term) < 2 and not re.match(r'[αβγδεζηθικλμνξοπρστυφχψω]', term):
            continue
        # Skip very long terms (likely not real terms)
        if len(term) > 50:
            continue
        # Skip terms with newlines or tabs (garbage from PDF extraction)
        if '\n' in term or '\t' in term:
            continue
        # Skip terms that are just spaces or punctuation
        if not re.search(r'[a-zA-Z]', term):
            continue
        # Case-insensitive deduplication
        term_lower = term.lower()
        if term_lower in seen_lower:
            continue
        seen_lower.add(term_lower)
        
        filtered.append(term)
    
    # Sort by length (longer terms first, more specific) then alphabetically
    filtered.sort(key=lambda x: (-len(x), x.lower()))
    
    return filtered


def get_document_terms(document) -> list[str]:
    """
    Return the cached technical terms for a document (at most 60).

    process_document_task stores them as {"all": [...]} from a single LLM call.
    """
    terms = (document.technical_terms or {}).get("all") or []
    return terms[:60]


# Whisper's initial prompt limit is 224 tokens; capping at 650 chars (~150-180 tokens)
# keeps Groq from silently truncating or rejecting long term lists.
WHISPER_PROMPT_MAX_CHARS = 650
WHISPER_TITLE_MAX_CHARS = 140

# Silence hallucination guard (replaces Silero VAD): drop a transcript when every
# verbose_json segment looks like non-speech.
NO_SPEECH_PROB_THRESHOLD = 0.75
NO_SPEECH_LOW_LOGPROB_THRESHOLD = 0.6
LOW_AVG_LOGPROB_THRESHOLD = -1.0


def build_whisper_prompt(
    terms: list[str],
    title: str = "",
    max_terms: int = 50,
    max_chars: int = WHISPER_PROMPT_MAX_CHARS,
) -> str:
    """
    Build a prompt string for Whisper with technical terms.

    Uses natural language format so the prompt looks like a previous transcript segment,
    while staying safely under Whisper's 224-token limit (<= ``max_chars`` characters)
    by stopping at whole-term boundaries.
    """
    if not terms or max_chars <= 0:
        return ""

    cleaned_terms = [t for t in (" ".join(str(raw).split()) for raw in terms[:max_terms]) if t]
    if not cleaned_terms:
        return ""

    clean_title = " ".join(title.split())[:WHISPER_TITLE_MAX_CHARS].strip() if title else ""
    if clean_title:
        prefix = f"The following is a question about a research paper titled '{clean_title}' discussing: "
    else:
        prefix = "This is a question about a research paper discussing: "
    suffix = "."

    budget = max_chars - len(prefix) - len(suffix)
    if budget <= 0:
        return (prefix.rstrip(": ") + suffix)[:max_chars]

    selected: list[str] = []
    used = 0
    for term in cleaned_terms:
        sep = 2 if selected else 0
        if used + sep + len(term) > budget:
            break
        selected.append(term)
        used += sep + len(term)

    if not selected:
        return (prefix.rstrip(": ") + suffix)[:max_chars]
    return f"{prefix}{', '.join(selected)}{suffix}"


def is_silent_transcript(segments) -> bool:
    """
    Return True when ``verbose_json`` segments indicate the recording was all silence.

    A segment counts as silent when ``no_speech_prob >= 0.75``, or when
    ``no_speech_prob >= 0.6`` with low confidence (``avg_logprob <= -1.0``).
    Returns False when no segment metadata is present so real transcripts are not dropped
    if a provider omits segments.
    """
    if not segments:
        return False
    saw_score = False
    for seg in segments:
        prob = getattr(seg, "no_speech_prob", None)
        if prob is None:
            return False
        saw_score = True
        avg_logprob = getattr(seg, "avg_logprob", None)
        silent = prob >= NO_SPEECH_PROB_THRESHOLD or (
            prob >= NO_SPEECH_LOW_LOGPROB_THRESHOLD
            and avg_logprob is not None
            and avg_logprob <= LOW_AVG_LOGPROB_THRESHOLD
        )
        if not silent:
            return False
    return saw_score


# ---------------------------------------------------------------------------
# Whisper Transcription
# ---------------------------------------------------------------------------

def transcribe_audio(
    audio_file,
    prompt: Optional[str] = None,
    language: Optional[str] = None,
    user=None,
) -> dict:
    """
    Transcribe audio with the configured speech-to-text model (llm.transcribe).

    Args:
        audio_file: File-like object with audio data
        prompt: Optional prompt with context (e.g., technical terms)
        language: Optional language code (e.g., 'en', 'es')
        user: Who the usage is attributed to

    Returns:
        dict with keys: text, language, duration

    Raises:
        Exception if transcription fails
    """
    from . import llm

    logger.info(f"Transcribing audio with prompt: {prompt[:100] if prompt else 'None'}...")

    transcript = llm.transcribe(audio_file, prompt=prompt, language=language, user=user)
    text = transcript.text.strip()
    if text and (not re.search(r"\w", text) or is_silent_transcript(transcript.segments)):
        max_prob = max(
            (s.no_speech_prob for s in transcript.segments if s.no_speech_prob is not None),
            default=0.0,
        )
        logger.info(
            "Dropped silent/empty transcription (%d segments, max no_speech_prob=%.2f)",
            len(transcript.segments), max_prob,
        )
        text = ""

    result = {
        "text": text,
        "language": transcript.language,
        "duration": transcript.duration,
    }

    logger.info(f"Transcription complete: {len(result['text'])} chars, {result['duration']}s")

    return result
