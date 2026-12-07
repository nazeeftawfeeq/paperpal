import json
import logging

from django.conf import settings
from django.http import StreamingHttpResponse
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.renderers import BaseRenderer, JSONRenderer
from rest_framework.response import Response

from .. import quotas
from ..models import AIConversation, Document, WebClip, WebClipChunk
from ..permissions import effective_role_for_document
from ..serializers import (
    AIConversationSerializer,
    AskAISerializer,
    ChatWithContentSerializer,
    ClearAIConversationSerializer,
    first_error_message,
)
from ..services import llm, rag
from ..services.voice_service import get_document_terms
from ..sharing import inherit_shares_for_web_clip
from ..throttling import ThrottledActionsMixin
from ._helpers import _queue_web_clip_processing

logger = logging.getLogger(__name__)


class EventStreamRenderer(BaseRenderer):
    """Allows DRF content negotiation to accept ``Accept: text/event-stream`` on streaming actions."""
    media_type = "text/event-stream"
    format = "sse"
    charset = "utf-8"
    render_style = "text"

    def render(self, data, accepted_media_type=None, renderer_context=None):
        if isinstance(data, (bytes, bytearray)):
            return bytes(data)
        if isinstance(data, str):
            return data.encode(self.charset)
        return f"event: error\ndata: {json.dumps(data, ensure_ascii=False)}\n\n".encode(self.charset)


def _sse_event(event: str, payload: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


class AIConversationViewSet(ThrottledActionsMixin, viewsets.ModelViewSet):
    """
    ViewSet for managing user-private AI Q&A conversations.
    Each user can only see and manage their own AI conversations.

    Questions (``ask_ai``, ``chat_with_content``) are rate-limited (``ai`` scope), count against
    ``QUOTA_AI_QUESTIONS_PER_DAY`` and need AI to be on (kill switch and daily budget).
    """
    throttle_scopes = {"ask_ai": "ai", "chat_with_content": "ai"}
    serializer_class = AIConversationSerializer
    permission_classes = [permissions.IsAuthenticated]
    http_method_names = ['get', 'post', 'delete', 'head', 'options']  # No PUT/PATCH

    def get_queryset(self):
        """
        Return only the current user's AI conversations.
        Privacy: Users can only see their own AI Q&A history.
        """
        user = self.request.user
        document_id = self.request.query_params.get('document')

        # CRITICAL: Always filter by current user for privacy
        qs = AIConversation.objects.select_related('user', 'document').filter(user=user)

        # Filter by document if specified
        if document_id:
            # Verify user has access to this document
            try:
                document = Document.objects.only("id", "owner_id", "folder_id").get(id=document_id)
                role = effective_role_for_document(user, document)
                if not role and document.owner_id != user.id:
                    # User doesn't have access to this document
                    return AIConversation.objects.none()
            except Document.DoesNotExist:
                return AIConversation.objects.none()

            qs = qs.filter(document_id=document_id)

        return qs.order_by('-created_at')

    def perform_create(self, serializer):
        """
        This endpoint is not used for creating AI conversations.
        Use the ask_ai action instead.
        """
        raise PermissionDenied("Use the ask_ai endpoint to create AI conversations")

    def perform_destroy(self, instance):
        """
        Only allow users to delete their own AI conversations.
        """
        if instance.user_id != self.request.user.id:
            raise PermissionDenied("You can only delete your own AI conversations")
        instance.delete()

    @action(detail=False, methods=['post'], url_path='clear')
    def clear(self, request):
        """
        Bulk-delete the current user's own AI conversation turns for one document or article.
        """
        input_serializer = ClearAIConversationSerializer(data=request.data)
        if not input_serializer.is_valid():
            return Response(
                {'error': first_error_message(input_serializer.errors), 'errors': input_serializer.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )
        data = input_serializer.validated_data
        qs = AIConversation.objects.filter(user=request.user)
        if data['document_id'] is not None:
            qs = qs.filter(document_id=data['document_id'])
        else:
            qs = qs.filter(web_clip_id=data['web_clip_id'])
        deleted, _ = qs.delete()
        return Response({'deleted': deleted}, status=status.HTTP_200_OK)

    @action(
        detail=False,
        methods=['post'],
        url_path='ask_ai',
        renderer_classes=[JSONRenderer, EventStreamRenderer],
    )
    def ask_ai(self, request):
        """
        Ask AI a question about a document using RAG (Retrieval Augmented Generation).

        Privacy: Only includes the current user's previous AI conversations as context.
        Human chat messages are NEVER included in AI context.

        Expects:
            - document_id: ID of the document to query
            - query: The question to ask
            - quote: Optional passage the question is about (selected text), stored as cited_text
            - page_number: Optional 1-based page number (e.g. "Summarise this page") to retrieve
              chunks directly from that page
            - include_history: Whether to include user's AI conversation history (default: True)
            - history_limit: Number of previous Q&A pairs to include (default: 5, max: 10)
            - stream: When true (or Accept: text/event-stream), streams SSE events:
              ``sources``, ``delta`` (token chunks), ``done`` (saved conversation), or ``error``.

        Returns:
            JSON AIConversation (201) when non-streaming, or text/event-stream SSE when streaming.
            429 ``quota_exceeded`` when the user is out of today's questions, 503
            ``ai_unavailable`` when AI is off or over today's budget.
        """
        from ..embedding_utils import generate_embedding

        input_serializer = AskAISerializer(data=request.data)
        if not input_serializer.is_valid():
            return Response(
                {'error': first_error_message(input_serializer.errors), 'errors': input_serializer.errors},
                status=status.HTTP_400_BAD_REQUEST
            )
        data = input_serializer.validated_data
        document_id, query, quote = data['document_id'], data['query'], data['quote']
        quote_page = data['quote_page']
        page_number = data['page_number']
        include_history, history_limit = data['include_history'], data['history_limit']
        include_library = data['include_library']
        want_stream = data['stream'] or request.accepted_media_type == EventStreamRenderer.media_type

        # Check user has access to document (defer full_text so it isn't pulled over the WAN)
        try:
            document = Document.objects.defer("full_text").get(id=document_id)
            role = effective_role_for_document(request.user, document)
            if not role and document.owner_id != request.user.id:
                raise PermissionDenied("You don't have access to this document")
        except Document.DoesNotExist:
            return Response(
                {'error': 'Document not found'},
                status=status.HTTP_404_NOT_FOUND
            )

        if page_number is not None and document.page_count and page_number > document.page_count:
            return Response(
                {'error': f'page_number: Page must be between 1 and {document.page_count}.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        # Before any AI call: AI must be on, and the user must have a question left today.
        quotas.ensure_ai_available()
        quotas.check_quota(request.user, quotas.AI_QUESTIONS)

        # Step 1 & 2: Retrieve relevant chunks (page-scoped when page_number is specified, else hybrid RAG)
        # and optionally cross-check against other papers in the user's library.
        relevant_chunks = []
        related_chunks = []
        query_embedding = None

        if page_number is not None:
            try:
                relevant_chunks = rag.page_chunks(document, page_number, limit=8)
            except Exception:
                logger.exception("ask_ai: page chunk lookup failed for document %s page %s", document_id, page_number)
                return Response(
                    {'error': 'Failed to search the document. Please try again.'},
                    status=status.HTTP_500_INTERNAL_SERVER_ERROR
                )

        if not relevant_chunks:
            try:
                query_embedding = generate_embedding(f"{query}\n\n{quote}" if quote else query, user=request.user)
            except llm.AIUnavailable:
                raise
            except Exception:
                logger.exception("ask_ai: failed to embed query for document %s", document_id)
                return Response(
                    {'error': 'Failed to process your question. Please try again.'},
                    status=status.HTTP_500_INTERNAL_SERVER_ERROR
                )

            try:
                want_refs = rag.query_asks_about_references(query, quote)
                with rag.vector_search():
                    relevant_chunks = rag.hybrid_retrieve_chunks(
                        query_embedding,
                        rag.document_chunks(document, include_references=want_refs),
                        query=query,
                        quote=quote,
                        quote_page=quote_page,
                        limit=6,
                    )
                    # Safety fallback: if a PDF consists solely of reference chunks (e.g. a
                    # standalone bibliography), search all chunks so it never looks unembedded.
                    if not relevant_chunks and not want_refs:
                        relevant_chunks = rag.hybrid_retrieve_chunks(
                            query_embedding,
                            rag.document_chunks(document, include_references=True),
                            query=query,
                            quote=quote,
                            quote_page=quote_page,
                            limit=6,
                        )
                    if relevant_chunks and include_library and settings.ENABLE_EMBEDDINGS:
                        try:
                            related_chunks = rag.retrieve_related_documents(
                                query_embedding,
                                rag.library_chunks(request.user),
                                limit=4,
                                exclude_document_id=document.id,
                            )
                        except Exception:
                            logger.warning("ask_ai: cross-library lookup failed for document %s", document_id, exc_info=True)
            except Exception:
                logger.exception("ask_ai: chunk search failed for document %s", document_id)
                return Response(
                    {'error': 'Failed to search the document. Please try again.'},
                    status=status.HTTP_500_INTERNAL_SERVER_ERROR
                )
        elif include_library and settings.ENABLE_EMBEDDINGS:
            # Page-scoped question with cross-library check enabled: embed title + query once.
            try:
                doc_title = (document.extracted_title or document.title or "").strip()
                embed_text = f"{doc_title}\n{query}" if doc_title else query
                query_embedding = generate_embedding(embed_text, user=request.user)
                related_chunks = rag.retrieve_related_documents(
                    query_embedding,
                    rag.library_chunks(request.user),
                    limit=4,
                    exclude_document_id=document.id,
                )
            except llm.AIUnavailable:
                raise
            except Exception:
                logger.warning("ask_ai: cross-library lookup failed for document %s", document_id, exc_info=True)

        if not relevant_chunks:
            return Response(
                {'error': 'Document has no embeddings. Please wait for processing to complete.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        related_documents = rag.serialize_related_documents(related_chunks, query=query, quote=quote)

        # Step 3: The user's own AI conversation history (PRIVACY: never other users' or human chat)
        history = ""
        if include_history:
            recent_conversations = (
                AIConversation.objects
                .filter(document_id=document.id, user=request.user)
                .order_by('-created_at')
                [:history_limit]
            )
            history = rag.format_history(reversed(list(recent_conversations)))

        # Step 4: Build the prompt (prioritizing any technical terms mentioned in the quote or question)
        sources = rag.sources_for(relevant_chunks, query=query, quote=quote)
        terms = rag.prioritize_terms(get_document_terms(document), quote, query, limit=30)
        messages = rag.build_document_messages(
            document, relevant_chunks, query,
            history=history, terms=terms, quote=quote, related=related_chunks,
        )
        max_tokens = 750 if include_library else 500

        if want_stream:
            def event_stream():
                yield _sse_event("sources", {"sources": sources, "related_documents": related_documents})
                llm_stream = None
                try:
                    llm_stream = rag.answer_stream(messages, purpose="rag", user=request.user, max_tokens=max_tokens)
                    for delta in llm_stream:
                        yield _sse_event("delta", {"text": delta})
                    result = llm_stream.result
                    ai_conversation = AIConversation.objects.create(
                        document=document,
                        user=request.user,
                        user_question=query,
                        page_reference=page_number,
                        cited_text=quote,
                        sources=sources,
                        related_documents=related_documents,
                        ai_response=result.text if result else "",
                        ai_model=(result.model if result else "")[:50],
                        token_count=result.total_tokens if result else 0,
                    )
                    yield _sse_event("done", {"conversation": self.get_serializer(ai_conversation).data})
                except llm.AIUnavailable as exc:
                    yield _sse_event("error", {"error": exc.message, "code": quotas.AIPaused.default_code})
                except Exception:
                    logger.exception("ask_ai: LLM stream failed for document %s", document_id)
                    yield _sse_event("error", {"error": "Failed to get an AI response. Please try again."})
                finally:
                    if llm_stream is not None:
                        llm_stream.close()

            resp = StreamingHttpResponse(event_stream(), content_type="text/event-stream; charset=utf-8")
            resp["Cache-Control"] = "no-cache"
            resp["X-Accel-Buffering"] = "no"
            return resp

        try:
            response = rag.answer(messages, purpose="rag", user=request.user, max_tokens=max_tokens)
            ai_message = response.text
            token_usage = response.total_tokens
        except llm.AIUnavailable:
            raise
        except Exception:
            logger.exception("ask_ai: LLM call failed for document %s", document_id)
            return Response(
                {'error': 'Failed to get an AI response. Please try again.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

        # Step 5: Save as AIConversation (single record with Q&A pair), with the numbered
        # sources the answer's [n] citations point at
        ai_conversation = AIConversation.objects.create(
            document=document,
            user=request.user,
            user_question=query,
            page_reference=page_number,
            cited_text=quote,
            sources=sources,
            related_documents=related_documents,
            ai_response=ai_message,
            ai_model=response.model[:50],
            token_count=token_usage
        )

        # Step 6: Return the conversation
        serializer = self.get_serializer(ai_conversation)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @action(
        detail=False,
        methods=['post'],
        url_path='chat_with_content',
        renderer_classes=[JSONRenderer, EventStreamRenderer],
    )
    def chat_with_content(self, request):
        """
        Chat with webpage or saved article content (for browser extension and web reader).

        Supports:
        - ``web_clip_id`` (chat against an already-saved owned article without re-sending content)
        - ``url``, ``title``, ``content`` (extension page chat; saves or updates a WebClip when
          ``save_clip=True``, or runs ephemeral multi-turn chat when ``save_clip=False``)
        - ``quote`` (optional selected passage)
        - ``include_history`` / ``history_limit`` / inline ``history`` (for ephemeral turns)
        - ``stream=True`` (or ``Accept: text/event-stream``): emits SSE events ``related``,
          ``delta``, ``done``, or ``error`` with early-abort partial usage tracking.

        Counts against ``QUOTA_AI_QUESTIONS_PER_DAY``, and a newly saved clip also against
        ``QUOTA_CLIPS_PER_DAY`` (429); needs AI to be on (503).
        """
        from ..embedding_utils import generate_embedding

        input_serializer = ChatWithContentSerializer(data=request.data, context={'request': request})
        if not input_serializer.is_valid():
            return Response(
                {'error': first_error_message(input_serializer.errors), 'errors': input_serializer.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )
        data = input_serializer.validated_data
        web_clip_id = data['web_clip_id']
        query = data['query']
        quote = data['quote']
        include_library = data['include_library']
        include_history = data['include_history']
        history_limit = data['history_limit']
        ephemeral_history = data['history']
        want_stream = data['stream'] or request.accepted_media_type == EventStreamRenderer.media_type

        web_clip = None
        is_new = False

        if web_clip_id is not None:
            web_clip = WebClip.objects.filter(id=web_clip_id).first()
            if web_clip is None:
                return Response({'error': 'Article not found'}, status=status.HTTP_404_NOT_FOUND)
            if web_clip.owner_id != request.user.id:
                raise PermissionDenied("Only the owner can chat with this article.")
            url = web_clip.url
            title = web_clip.title
            content = (web_clip.extracted_text or web_clip.content_markdown or "")
            save_clip = True
        else:
            url, title, content = data['url'], data['title'], data['content']
            save_clip = data['save_clip']

        quotas.ensure_ai_available()
        quotas.check_quota(request.user, quotas.AI_QUESTIONS)
        if web_clip is None and save_clip:
            if not WebClip.objects.filter(owner=request.user, url=url).exists():
                quotas.check_quota(request.user, quotas.CLIPS)

        try:
            # Step 1: Create, retrieve, or skip WebClip depending on web_clip_id / save_clip
            if web_clip is not None:
                web_clip.access_count += 1
                web_clip.save(update_fields=['access_count', 'last_accessed'])
            elif save_clip:
                web_clip, is_new = WebClip.objects.get_or_create(
                    owner=request.user,
                    url=url,
                    defaults={
                        'folder': data['folder'],
                        'title': title,
                        'author': data['author'],
                        'domain': data['domain'],
                        'site_name': data['site_name'],
                        'published_date': data['published_date'],
                        'excerpt': data['excerpt'],
                        'extracted_text': content,
                        'content_markdown': data['content_markdown'],
                    },
                )
                if is_new:
                    inherit_shares_for_web_clip(web_clip)
                    quotas.record_clip(request.user)
                    # Summary + embeddings run in the worker; this answer uses `content` directly.
                    _queue_web_clip_processing(web_clip)
                else:
                    update_fields = ['access_count', 'last_accessed']
                    web_clip.access_count += 1
                    if not web_clip.content_markdown and data['content_markdown']:
                        web_clip.content_markdown = data['content_markdown']
                        update_fields.append('content_markdown')
                    if not web_clip.site_name and data['site_name']:
                        web_clip.site_name = data['site_name']
                        update_fields.append('site_name')
                    if not web_clip.published_date and data['published_date']:
                        web_clip.published_date = data['published_date']
                        update_fields.append('published_date')
                    if not web_clip.excerpt and data['excerpt']:
                        web_clip.excerpt = data['excerpt']
                        update_fields.append('excerpt')
                    web_clip.save(update_fields=update_fields)

            # Step 2: Single query embedding reused for both saved-article hybrid RAG
            # (WebClipChunk pgvector + GIN FTS) and cross-library related papers lookup.
            clip_chunks = []
            sources = []
            related_chunks = []
            has_clip_chunks = (
                web_clip is not None
                and settings.ENABLE_EMBEDDINGS
                and WebClipChunk.objects.filter(web_clip_id=web_clip.id).exists()
            )
            if settings.ENABLE_EMBEDDINGS and (has_clip_chunks or include_library):
                try:
                    if quote:
                        embed_text = f"{query}\n\n{quote}"
                    elif include_library and len(query.strip()) < 60 and (title or "").strip():
                        embed_text = f"{title.strip()}\n{query}"
                    else:
                        embed_text = query
                    query_embedding = generate_embedding(embed_text, user=request.user)
                    with rag.vector_search():
                        if has_clip_chunks and web_clip is not None:
                            try:
                                clip_chunks = rag.hybrid_retrieve_web_clip_chunks(
                                    query_embedding,
                                    rag.web_clip_chunks(web_clip),
                                    query=query,
                                    quote=quote,
                                    limit=6,
                                )
                            except Exception:
                                logger.warning("chat_with_content: article chunk retrieval failed", exc_info=True)
                        if include_library:
                            try:
                                related_chunks = rag.retrieve_related_documents(
                                    query_embedding, rag.library_chunks(request.user), limit=5
                                )
                            except Exception:
                                logger.warning("chat_with_content: library search failed", exc_info=True)
                except llm.AIUnavailable:
                    raise
                except Exception:
                    logger.warning("chat_with_content: embedding/retrieval failed", exc_info=True)

            if clip_chunks:
                sources = rag.clip_sources_for(clip_chunks, query=query, quote=quote)
            related_documents = rag.serialize_related_documents(related_chunks, query=query, quote=quote)

            # Step 3: Load conversation history (persisted for saved articles, inline for ephemeral)
            history = ""
            if include_history and history_limit > 0:
                if web_clip is not None:
                    recent_conversations = (
                        AIConversation.objects
                        .filter(web_clip=web_clip, user=request.user)
                        .order_by('-created_at')[:history_limit]
                    )
                    history = rag.format_history(reversed(list(recent_conversations)))
                elif ephemeral_history:
                    history = rag.format_history(ephemeral_history[-history_limit:])

            # Step 4: Build the prompt
            messages = rag.build_page_messages(
                title=title,
                url=url,
                content=content,
                question=query,
                related=related_chunks,
                history=history,
                quote=quote,
                chunks=clip_chunks,
            )

            if want_stream:
                clip_ref = web_clip

                def event_stream():
                    yield _sse_event(
                        "related",
                        {
                            "related_documents": related_documents,
                            "sources": sources,
                            "web_clip_id": clip_ref.id if clip_ref else None,
                            "is_new_clip": is_new,
                        },
                    )
                    llm_stream = None
                    try:
                        llm_stream = rag.answer_stream(
                            messages, purpose="web_chat", user=request.user, max_tokens=1000
                        )
                        for delta in llm_stream:
                            yield _sse_event("delta", {"text": delta})
                        result = llm_stream.result
                        ai_text = result.text if result else ""
                        conversation = None
                        if clip_ref is not None:
                            conversation = AIConversation.objects.create(
                                web_clip=clip_ref,
                                user=request.user,
                                user_question=query,
                                cited_text=quote,
                                sources=sources,
                                ai_response=ai_text,
                                related_documents=related_documents,
                                ai_model=(result.model if result else "")[:50],
                                token_count=result.total_tokens if result else 0,
                            )
                        yield _sse_event(
                            "done",
                            {
                                "conversation_id": conversation.id if conversation else None,
                                "web_clip_id": clip_ref.id if clip_ref else None,
                                "related_documents": related_documents,
                                "sources": sources,
                                "is_new_clip": is_new,
                                "ai_response": ai_text,
                            },
                        )
                    except llm.AIUnavailable as exc:
                        yield _sse_event("error", {"error": exc.message, "code": quotas.AIPaused.default_code})
                    except Exception:
                        logger.exception("chat_with_content: LLM stream failed")
                        yield _sse_event("error", {"error": "Chat failed. Please try again."})
                    finally:
                        if llm_stream is not None:
                            llm_stream.close()

                resp = StreamingHttpResponse(event_stream(), content_type="text/event-stream; charset=utf-8")
                resp["Cache-Control"] = "no-cache"
                resp["X-Accel-Buffering"] = "no"
                return resp

            # Non-streaming path
            response = rag.answer(messages, purpose="web_chat", user=request.user, max_tokens=1000)
            ai_response = response.text
            token_usage = response.total_tokens

            conversation = None
            if web_clip is not None:
                conversation = AIConversation.objects.create(
                    web_clip=web_clip,
                    user=request.user,
                    user_question=query,
                    cited_text=quote,
                    sources=sources,
                    ai_response=ai_response,
                    related_documents=related_documents,
                    ai_model=response.model[:50],
                    token_count=token_usage,
                )

            return Response({
                'ai_response': ai_response,
                'web_clip_id': web_clip.id if web_clip else None,
                'conversation_id': conversation.id if conversation else None,
                'related_documents': related_documents,
                'sources': sources,
                'is_new_clip': is_new,
            })

        except llm.AIUnavailable:
            raise
        except Exception:
            logger.exception("chat_with_content failed")
            return Response(
                {'error': 'Chat failed. Please try again.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
