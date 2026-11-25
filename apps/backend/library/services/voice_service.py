"""
Voice transcription service with VAD and domain-aware ASR.

This module provides:
1. Technical term extraction using LLM (GPT-4o-mini)
2. Voice Activity Detection (VAD) to trim silence using Silero VAD
3. Audio transcription using OpenAI Whisper API with context prompts
"""

import re
import io
import json
import logging
from typing import Optional

from django.conf import settings

logger = logging.getLogger(__name__)


def extract_terms_with_llm(text: str, max_terms: int = 50) -> list[str]:
    """
    Extract technical terms from text using GPT-4o-mini.
    
    This provides much more accurate extraction than regex by understanding
    context - distinguishing author names from section headers, recognizing
    dataset names like SLIDESPEECH, etc.
    
    Args:
        text: Source text to extract terms from (can be multiple pages)
        max_terms: Maximum number of terms to return
        
    Returns:
        List of unique technical terms, author names, and acronyms
    """
    if not text or not text.strip():
        return []
    
    # Keep the prompt bounded (TERMS_CHARS_LIMIT, default 8000 chars ≈ 2k tokens)
    text_sample = text[:settings.TERMS_CHARS_LIMIT]
    
    try:
        from openai import OpenAI
        
        client = OpenAI(api_key=settings.OPENAI_API_KEY)
        
        response = client.chat.completions.create(
            model="gpt-4o-mini",
            messages=[
                {
                    "role": "system",
                    "content": """Extract technical terms from academic text for speech recognition.

Return a JSON array of strings containing:
- Author names (e.g., "Jan Niehues", "Supriti Sinhamahapatra")
- Dataset/model names (e.g., "SLIDESPEECH", "SALMONN", "BERT")
- Acronyms (e.g., "ASR", "NLP", "WER")
- Technical terms (e.g., "transformer", "self-attention", "fine-tuning")
- Organization names (e.g., "Karlsruhe Institute of Technology")

Do NOT include:
- Common words (the, this, however)
- Section headers (Abstract, Introduction, Methods)
- Generic phrases (this paper, our approach)

Return ONLY the JSON array, no explanation."""
                },
                {
                    "role": "user", 
                    "content": f"Extract technical terms from this text:\n\n{text_sample}"
                }
            ],
            temperature=0.0,
            max_tokens=1000
        )
        
        content = response.choices[0].message.content.strip()
        
        # Parse JSON response
        # Handle markdown code blocks if present
        if content.startswith("```"):
            content = content.split("```")[1]
            if content.startswith("json"):
                content = content[4:]
        
        terms = json.loads(content)
        
        if not isinstance(terms, list):
            logger.warning(f"LLM returned non-list: {type(terms)}")
            return []
        
        # Deduplicate (case-insensitive) and clean
        seen_lower = set()
        clean_terms = []
        for term in terms:
            if not isinstance(term, str):
                continue
            term = term.strip()
            if not term or len(term) < 2:
                continue
            term_lower = term.lower()
            if term_lower not in seen_lower:
                seen_lower.add(term_lower)
                clean_terms.append(term)
        
        logger.info(f"LLM extracted {len(clean_terms)} terms from {len(text_sample)} chars")
        return clean_terms[:max_terms]
        
    except json.JSONDecodeError as e:
        logger.error(f"Failed to parse LLM response as JSON: {e}")
        # Fall back to regex extraction
        return extract_terms_regex(text)[:max_terms]
    except Exception as e:
        logger.error(f"LLM term extraction failed: {e}")
        # Fall back to regex extraction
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


def get_terms_for_page_range(document_id: int, center_page: int = 0, radius: int = 2) -> list[str]:
    """
    Get cached technical terms for a document.
    
    Now simplified since LLM extraction stores all terms under "all" key.
    Falls back to combining per-page terms for legacy data.
    
    Args:
        document_id: ID of the document
        center_page: Kept for API compatibility (now ignored)
        radius: Kept for API compatibility (now ignored)
        
    Returns:
        List of technical terms for the document
    """
    from library.models import Document
    
    try:
        document = Document.objects.get(id=document_id)
    except Document.DoesNotExist:
        logger.warning(f"Document {document_id} not found")
        return []
    
    if not document.technical_terms:
        logger.debug(f"Document {document_id} has no cached technical terms")
        return []
    
    # New format: terms stored under "all" key (from LLM extraction)
    if "all" in document.technical_terms:
        terms = document.technical_terms["all"]
        logger.debug(f"Document {document_id}: returning {len(terms)} LLM-extracted terms")
        return terms[:60]
    
    # Legacy format: per-page terms (from regex extraction)
    # Combine all pages and deduplicate
    all_terms = set()
    seen_lower = set()
    
    for page_key, page_terms in document.technical_terms.items():
        for term in page_terms:
            if '\n' in term or '\t' in term:
                continue
            term_lower = term.lower()
            if term_lower not in seen_lower:
                seen_lower.add(term_lower)
                all_terms.add(term)
    
    # Sort by quality for legacy data
    def term_sort_key(term):
        is_all_caps = term.isupper() and len(term) >= 3
        is_single_word = ' ' not in term
        if is_all_caps:
            return (0, -len(term), term.lower())
        elif is_single_word:
            return (1, -len(term), term.lower())
        return (2, -len(term), term.lower())
    
    sorted_terms = sorted(all_terms, key=term_sort_key)
    return sorted_terms[:60]


def build_whisper_prompt(terms: list[str], title: str = "", max_terms: int = 50) -> str:
    """
    Build a prompt string for Whisper with technical terms.
    
    Uses natural language format following OpenAI's recommendation:
    the prompt should look like a previous transcript segment.
    
    Args:
        terms: List of technical terms
        title: Document title (optional, for context)
        max_terms: Maximum number of terms to include (default: 50)
        
    Returns:
        Prompt string for Whisper API
    """
    if not terms:
        return ""
    
    # Take top terms (already sorted by importance)
    selected = terms[:max_terms]
    terms_str = ", ".join(selected)
    
    # Natural language format - mimics a previous transcript segment
    if title:
        return f"The following is a question about a research paper titled '{title}' discussing: {terms_str}."
    else:
        return f"This is a question about a research paper discussing: {terms_str}."


# ---------------------------------------------------------------------------
# VAD (Voice Activity Detection) - requires silero-vad and torch
# ---------------------------------------------------------------------------

def trim_silence_vad(audio_bytes: bytes, sample_rate: int = 16000) -> bytes:
    """
    Use Silero VAD to detect and trim silence from audio.
    
    Args:
        audio_bytes: Raw audio bytes (WAV format expected)
        sample_rate: Audio sample rate (will resample to 16kHz for VAD)
        
    Returns:
        Trimmed audio bytes (WAV format)
    """
    try:
        import torch
        import torchaudio
    except ImportError:
        logger.warning("torch/torchaudio not installed, skipping VAD")
        return audio_bytes
    
    try:
        # Load Silero VAD model (cached after first load)
        model, utils = torch.hub.load(
            repo_or_dir='snakers4/silero-vad',
            model='silero_vad',
            force_reload=False,
            trust_repo=True
        )
        get_speech_timestamps, _, read_audio, _, collect_chunks = utils
        
        # Load audio from bytes
        audio_buffer = io.BytesIO(audio_bytes)
        waveform, sr = torchaudio.load(audio_buffer)
        
        # Resample to 16kHz if needed (Silero VAD expects 16kHz)
        if sr != 16000:
            resampler = torchaudio.transforms.Resample(sr, 16000)
            waveform = resampler(waveform)
            sr = 16000
        
        # Convert to mono if stereo
        if waveform.shape[0] > 1:
            waveform = waveform.mean(dim=0, keepdim=True)
        
        # Get speech timestamps
        speech_timestamps = get_speech_timestamps(
            waveform.squeeze(),
            model,
            sampling_rate=sr,
            threshold=0.5,
            min_speech_duration_ms=100,
            min_silence_duration_ms=100
        )
        
        if not speech_timestamps:
            logger.info("No speech detected in audio")
            return audio_bytes  # Return original if no speech found
        
        # Collect speech chunks
        trimmed_waveform = collect_chunks(speech_timestamps, waveform.squeeze())
        
        # Add small padding (100ms) at start and end for natural sound
        padding_samples = int(0.1 * sr)
        if len(trimmed_waveform) > padding_samples * 2:
            trimmed_waveform = trimmed_waveform.unsqueeze(0)
        else:
            trimmed_waveform = trimmed_waveform.unsqueeze(0)
        
        # Save to bytes
        output_buffer = io.BytesIO()
        torchaudio.save(output_buffer, trimmed_waveform, sr, format='wav')
        output_buffer.seek(0)
        
        original_duration = waveform.shape[1] / sr
        trimmed_duration = trimmed_waveform.shape[1] / sr
        logger.info(
            f"VAD: Trimmed audio from {original_duration:.2f}s to {trimmed_duration:.2f}s "
            f"(removed {original_duration - trimmed_duration:.2f}s silence)"
        )
        
        return output_buffer.read()
        
    except Exception as e:
        logger.error(f"VAD processing failed: {e}")
        return audio_bytes  # Return original on error


# ---------------------------------------------------------------------------
# Whisper Transcription
# ---------------------------------------------------------------------------

def transcribe_audio(
    audio_file,
    prompt: Optional[str] = None,
    language: Optional[str] = None
) -> dict:
    """
    Transcribe audio using OpenAI Whisper API.
    
    Args:
        audio_file: File-like object with audio data
        prompt: Optional prompt with context (e.g., technical terms)
        language: Optional language code (e.g., 'en', 'es')
        
    Returns:
        dict with keys: text, language, duration
        
    Raises:
        Exception if transcription fails
    """
    from openai import OpenAI
    
    client = OpenAI(api_key=settings.OPENAI_API_KEY)
    
    # Build request kwargs
    kwargs = {
        "model": "whisper-1",
        "file": audio_file,
        "response_format": "verbose_json"
    }
    
    if prompt:
        kwargs["prompt"] = prompt
    
    if language:
        kwargs["language"] = language
    
    logger.info(f"Transcribing audio with prompt: {prompt[:100] if prompt else 'None'}...")
    
    response = client.audio.transcriptions.create(**kwargs)
    
    result = {
        "text": response.text,
        "language": getattr(response, "language", None),
        "duration": getattr(response, "duration", None)
    }
    
    logger.info(f"Transcription complete: {len(result['text'])} chars, {result['duration']}s")
    
    return result
