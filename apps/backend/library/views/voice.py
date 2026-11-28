import io
import logging

import openai
from rest_framework import permissions, status
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from ..models import Document
from ..permissions import effective_role_for_document
from ..serializers import VoiceQuerySerializer, first_error_message
from ..services.voice_service import get_document_terms

logger = logging.getLogger(__name__)


class VoiceQueryView(APIView):
    """
    Transcribe voice queries with document context for improved accuracy (Groq Whisper).

    POST /api/v1/library/voice-query/

    Request (multipart/form-data):
        - audio: Audio file (webm, wav, mp3, m4a, mp4, ogg, flac; max MAX_VOICE_MB)
        - document_id: ID of the document being viewed
        - current_page: ignored (terms are cached per document; the web app still sends it)

    Response:
        - transcript: Transcribed text (empty string if the clip was all silence)
        - context_terms: Technical terms used for context
        - duration: Audio duration in seconds
        - language: Detected language
    """
    parser_classes = [MultiPartParser, FormParser]
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        from ..services.voice_service import (
            build_whisper_prompt,
            transcribe_audio,
        )

        input_serializer = VoiceQuerySerializer(data=request.data)
        if not input_serializer.is_valid():
            return Response(
                {'error': first_error_message(input_serializer.errors), 'errors': input_serializer.errors},
                status=status.HTTP_400_BAD_REQUEST
            )
        audio = input_serializer.validated_data['audio']
        document_id = input_serializer.validated_data['document_id']

        # Validate document access
        try:
            document = Document.objects.get(id=document_id)
        except Document.DoesNotExist:
            return Response(
                {'error': 'Document not found'},
                status=status.HTTP_404_NOT_FOUND
            )

        # Check permission
        if document.owner != request.user:
            role = effective_role_for_document(request.user, document)
            if not role:
                return Response(
                    {'error': 'Access denied'},
                    status=status.HTTP_403_FORBIDDEN
                )

        # Cached technical terms for the whole document (extracted at processing time)
        terms = get_document_terms(document)

        # Build Whisper prompt with terms and document title (capped under 224 tokens)
        # Prefer extracted_title (from PDF content) over title (from filename)
        doc_title = document.extracted_title or document.title
        prompt = build_whisper_prompt(terms, title=doc_title) if terms else None

        try:
            audio_bytes = audio.read()
            audio_file = io.BytesIO(audio_bytes)
            audio_file.name = audio.name or 'recording.webm'

            result = transcribe_audio(audio_file, prompt=prompt, user=request.user)

            return Response({
                'transcript': result['text'],
                'context_terms': terms,
                'duration': result.get('duration'),
                'language': result.get('language')
            })

        except openai.RateLimitError as exc:
            logger.warning("Voice transcription rate-limited by STT provider")
            headers = {}
            retry_after = getattr(getattr(exc, "response", None), "headers", {}).get("retry-after")
            if retry_after:
                headers["Retry-After"] = retry_after
            return Response(
                {'error': 'Voice transcription is temporarily busy. Please try again in a moment.'},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
                headers=headers,
            )

        except Exception:
            logger.exception("Voice transcription failed")
            return Response(
                {'error': 'Transcription failed. Please try again.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )
