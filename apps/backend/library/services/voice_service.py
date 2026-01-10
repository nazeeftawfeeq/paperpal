"""
Voice transcription service with VAD and domain-aware ASR.

This module provides:
1. Technical term extraction using regex patterns
2. Voice Activity Detection (VAD) to trim silence using Silero VAD
3. Audio transcription using OpenAI Whisper API with context prompts
"""

import re
import io
import logging
from typing import Optional

from django.conf import settings

logger = logging.getLogger(__name__)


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
    
    # 3. Capitalized multi-word phrases: "Neural Network", "Machine Learning"
    cap_phrases = re.findall(r'\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+\b', text)
    terms.update(cap_phrases)
    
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
        filtered.append(term)
    
    # Sort by length (longer terms first, more specific) then alphabetically
    filtered.sort(key=lambda x: (-len(x), x.lower()))
    
    return filtered


def get_terms_for_page_range(document_id: int, center_page: int, radius: int = 2) -> list[str]:
    """
    Get cached technical terms for a page range from Document.technical_terms.
    
    Args:
        document_id: ID of the document
        center_page: Center page number (0-indexed)
        radius: Number of pages on each side to include
        
    Returns:
        Combined list of unique terms from the page range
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
    
    # Collect terms from pages in range
    all_terms = set()
    start_page = max(0, center_page - radius)
    end_page = center_page + radius
    
    for page_num in range(start_page, end_page + 1):
        page_key = str(page_num)
        if page_key in document.technical_terms:
            all_terms.update(document.technical_terms[page_key])
    
    # Sort and limit
    sorted_terms = sorted(all_terms, key=lambda x: (-len(x), x.lower()))
    return sorted_terms[:40]  # Limit for Whisper prompt


def build_whisper_prompt(terms: list[str], max_terms: int = 25) -> str:
    """
    Build a prompt string for Whisper with technical terms.
    
    The prompt helps Whisper recognize domain-specific vocabulary.
    
    Args:
        terms: List of technical terms
        max_terms: Maximum number of terms to include
        
    Returns:
        Prompt string for Whisper API
    """
    if not terms:
        return ""
    
    # Take top terms (already sorted by importance)
    selected = terms[:max_terms]
    
    # Build prompt - Whisper uses this as context
    return f"Technical terms: {', '.join(selected)}."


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
