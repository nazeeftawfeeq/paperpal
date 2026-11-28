import io
import logging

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
    Transcribe voice queries with document context for improved accuracy.

    POST /api/v1/library/voice-query/

    Request (multipart/form-data):
        - audio: Audio file (webm, mp3, wav, m4a, ogg)
        - document_id: ID of the document being viewed
        - current_page: ignored (terms are cached per document; the web app still sends it)

    Response:
        - transcript: Transcribed text
        - context_terms: Technical terms used for context
        - duration: Audio duration in seconds
    """
    parser_classes = [MultiPartParser, FormParser]
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        from ..services.voice_service import (
            build_whisper_prompt,
            transcribe_audio,
            trim_silence_vad,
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

        # Build Whisper prompt with terms and document title
        # Prefer extracted_title (from PDF content) over title (from filename)
        doc_title = document.extracted_title or document.title
        prompt = build_whisper_prompt(terms, title=doc_title) if terms else None

        try:
            # Read audio bytes
            audio_bytes = audio.read()

            # Apply VAD to trim silence (optional optimization)
            try:
                trimmed_audio = trim_silence_vad(audio_bytes)
                logger.info(f"VAD trimmed audio from {len(audio_bytes)} to {len(trimmed_audio)} bytes")
            except Exception as vad_error:
                logger.warning(f"VAD failed, using original audio: {vad_error}")
                trimmed_audio = audio_bytes

            # Create file-like object for Whisper API
            audio_file = io.BytesIO(trimmed_audio)
            audio_file.name = audio.name or 'recording.webm'

            # Transcribe with OpenAI Whisper
            result = transcribe_audio(audio_file, prompt=prompt, user=request.user)

            return Response({
                'transcript': result['text'],
                'context_terms': terms,
                'duration': result.get('duration'),
                'language': result.get('language')
            })

        except Exception:
            logger.exception("Voice transcription failed")
            return Response(
                {'error': 'Transcription failed. Please try again.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )
