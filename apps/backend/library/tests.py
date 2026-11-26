from django.test import TestCase
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient
from rest_framework import status
from .models import Document, Annotation

User = get_user_model()


class AnnotationAPITestCase(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.user = User.objects.create_user(
            username='testuser',
            password='testpass123'
        )
        self.client.force_authenticate(user=self.user)
        
        # Create a mock PDF file
        mock_file = SimpleUploadedFile(
            "test.pdf",
            b"fake pdf content",
            content_type="application/pdf"
        )
        
        # Create a test document
        self.document = Document.objects.create(
            owner=self.user,
            title="Test Document",
            file=mock_file
        )

    def test_create_annotation(self):
        """Test creating a new annotation"""
        data = {
            "document": self.document.id,
            "type": "highlight",
            "page_index": 0,
            "text": "Test highlighted text",
            "position": {
                "x": 100,
                "y": 200,
                "width": 150,
                "height": 20,
                "pageWidth": 800,
                "pageHeight": 1000
            },
            "color": "#FFD700"
        }
        
        response = self.client.post('/api/v1/library/annotations/', data, format='json')
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(Annotation.objects.count(), 1)
        self.assertEqual(response.data['text'], "Test highlighted text")

    def test_create_note_annotation(self):
        """Test creating a note annotation with note content"""
        data = {
            "document": self.document.id,
            "type": "note",
            "page_index": 0,
            "text": "Selected text",
            "note": "This is my note",
            "position": {
                "x": 100,
                "y": 200,
                "width": 150,
                "height": 20,
                "pageWidth": 800,
                "pageHeight": 1000
            },
            "color": "#1E88E5"
        }
        
        response = self.client.post('/api/v1/library/annotations/', data, format='json')
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data['note'], "This is my note")

    def test_create_drawing_annotation(self):
        """Test creating a drawing annotation"""
        data = {
            "document": self.document.id,
            "type": "draw",
            "page_index": 0,
            "text": "Drawing",
            "drawing_path": [
                {"x": 100, "y": 100},
                {"x": 150, "y": 150},
                {"x": 200, "y": 100}
            ],
            "position": {
                "x": 100,
                "y": 100,
                "width": 100,
                "height": 50,
                "pageWidth": 800,
                "pageHeight": 1000
            },
            "color": "#DC2626"
        }
        
        response = self.client.post('/api/v1/library/annotations/', data, format='json')
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(len(response.data['drawing_path']), 3)

    def test_list_annotations(self):
        """Test listing annotations"""
        Annotation.objects.create(
            document=self.document,
            user=self.user,
            type="highlight",
            page_index=0,
            text="Test",
            position={"x": 0, "y": 0, "width": 100, "height": 20, "pageWidth": 800, "pageHeight": 1000}
        )
        
        response = self.client.get('/api/v1/library/annotations/')
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 1)

    def test_filter_by_document(self):
        """Test filtering annotations by document"""
        # Create annotation for this document
        Annotation.objects.create(
            document=self.document,
            user=self.user,
            type="highlight",
            page_index=0,
            text="Test",
            position={"x": 0, "y": 0, "width": 100, "height": 20, "pageWidth": 800, "pageHeight": 1000}
        )
        
        response = self.client.get(
            f'/api/v1/library/annotations/?document_id={self.document.id}'
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 1)

    def test_filter_by_type(self):
        """Test filtering annotations by type"""
        Annotation.objects.create(
            document=self.document,
            user=self.user,
            type="highlight",
            page_index=0,
            text="Highlight",
            position={"x": 0, "y": 0, "width": 100, "height": 20, "pageWidth": 800, "pageHeight": 1000}
        )
        Annotation.objects.create(
            document=self.document,
            user=self.user,
            type="note",
            page_index=0,
            text="Note",
            note="My note",
            position={"x": 0, "y": 0, "width": 100, "height": 20, "pageWidth": 800, "pageHeight": 1000}
        )
        
        response = self.client.get('/api/v1/library/annotations/?type=highlight')
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 1)
        self.assertEqual(response.data[0]['type'], 'highlight')

    def test_update_annotation(self):
        """Test updating an annotation"""
        annotation = Annotation.objects.create(
            document=self.document,
            user=self.user,
            type="note",
            page_index=0,
            text="Original",
            note="Original note",
            position={"x": 0, "y": 0, "width": 100, "height": 20, "pageWidth": 800, "pageHeight": 1000}
        )
        
        data = {
            "note": "Updated note"
        }
        
        response = self.client.patch(
            f'/api/v1/library/annotations/{annotation.id}/',
            data,
            format='json'
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['note'], "Updated note")

    def test_delete_annotation(self):
        """Test deleting an annotation"""
        annotation = Annotation.objects.create(
            document=self.document,
            user=self.user,
            type="highlight",
            page_index=0,
            text="Test",
            position={"x": 0, "y": 0, "width": 100, "height": 20, "pageWidth": 800, "pageHeight": 1000}
        )
        
        response = self.client.delete(f'/api/v1/library/annotations/{annotation.id}/')
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertEqual(Annotation.objects.count(), 0)

    def test_bulk_delete(self):
        """Test bulk deleting annotations"""
        ann1 = Annotation.objects.create(
            document=self.document,
            user=self.user,
            type="highlight",
            page_index=0,
            text="Test1",
            position={"x": 0, "y": 0, "width": 100, "height": 20, "pageWidth": 800, "pageHeight": 1000}
        )
        ann2 = Annotation.objects.create(
            document=self.document,
            user=self.user,
            type="highlight",
            page_index=0,
            text="Test2",
            position={"x": 0, "y": 0, "width": 100, "height": 20, "pageWidth": 800, "pageHeight": 1000}
        )
        
        response = self.client.post(
            '/api/v1/library/annotations/bulk_delete/',
            {"ids": [ann1.id, ann2.id]},
            format='json'
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['deleted_count'], 2)
        self.assertEqual(Annotation.objects.count(), 0)

    def test_bulk_delete_only_deletes_own_annotations(self):
        other = User.objects.create_user(username='other', password='testpass123')
        theirs = Annotation.objects.create(
            document=self.document, user=other, type="highlight", page_index=0, text="Theirs",
            position={"x": 0, "y": 0, "width": 1, "height": 1, "pageWidth": 800, "pageHeight": 1000},
        )
        response = self.client.post(
            '/api/v1/library/annotations/bulk_delete/', {"ids": [theirs.id]}, format='json'
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['deleted_count'], 0)
        self.assertTrue(Annotation.objects.filter(id=theirs.id).exists())

    def test_bulk_delete_rejects_bad_ids(self):
        for ids in ["1,2", [1, "x"], {"a": 1}]:
            with self.subTest(ids=ids):
                response = self.client.post(
                    '/api/v1/library/annotations/bulk_delete/', {"ids": ids}, format='json'
                )
                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_document_annotations_endpoint(self):
        """Test getting annotations for a specific document"""
        Annotation.objects.create(
            document=self.document,
            user=self.user,
            type="highlight",
            page_index=0,
            text="Test",
            position={"x": 0, "y": 0, "width": 100, "height": 20, "pageWidth": 800, "pageHeight": 1000}
        )
        
        response = self.client.get(f'/api/v1/library/documents/{self.document.id}/annotations/')
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 1)

    def test_cannot_annotate_others_document(self):
        """Test that users cannot annotate documents they don't own"""
        other_user = User.objects.create_user(
            username='otheruser',
            password='otherpass123'
        )
        
        other_document = Document.objects.create(
            owner=other_user,
            title="Other Document",
            file=SimpleUploadedFile("other.pdf", b"content", content_type="application/pdf")
        )
        
        data = {
            "document": other_document.id,
            "type": "highlight",
            "page_index": 0,
            "text": "Test",
            "position": {
                "x": 0,
                "y": 0,
                "width": 100,
                "height": 20,
                "pageWidth": 800,
                "pageHeight": 1000
            }
        }
        
        response = self.client.post('/api/v1/library/annotations/', data, format='json')
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

from unittest import mock

from django.test import override_settings

from .models import AIConversation, WebClip

CLIP_URL = "/api/v1/library/documents/clip_from_web/"
CHAT_URL = "/api/v1/library/ai-conversations/chat_with_content/"


LLM_CLIENT = "library.services.llm.get_client"


def _fake_openai_client():
    """A stand-in for the OpenAI client (patch LLM_CLIENT) whose chat completion returns a fixed answer."""
    client = mock.MagicMock()
    completion = mock.MagicMock()
    completion.model = "gpt-4o-mini"
    completion.choices = [mock.MagicMock(message=mock.MagicMock(content="fake answer"))]
    completion.usage.prompt_tokens = 30
    completion.usage.completion_tokens = 12
    client.chat.completions.create.return_value = completion
    return client


@override_settings(
    MAX_QUERY_CHARS=20, MAX_CHAT_CONTENT_CHARS=100, MAX_CLIP_CHARS=200,
    ENABLE_EMBEDDINGS=False, OPENAI_API_KEY="test-key",
)
class AIInputLimitsTestCase(TestCase):
    """clip_from_web and chat_with_content reject oversized input before any AI call."""

    def setUp(self):
        self.client = APIClient()
        self.user = User.objects.create_user(username="clipper", password="testpass123")
        self.client.force_authenticate(user=self.user)
        patcher = mock.patch(LLM_CLIENT, return_value=_fake_openai_client())
        self.openai_cls = patcher.start()
        self.addCleanup(patcher.stop)
        delay_patcher = mock.patch("library.tasks.process_web_clip_task.delay")
        self.delay = delay_patcher.start()
        self.addCleanup(delay_patcher.stop)

    def page(self, **overrides):
        data = {
            "url": "https://example.com/a",
            "title": "A page",
            "content": "some text",
            "metadata": {"author": "Ann", "domain": "example.com", "description": "d"},
        }
        data.update(overrides)
        return data

    # clip_from_web
    def test_clip_rejects_content_over_limit(self):
        r = self.client.post(CLIP_URL, self.page(content="x" * 201), format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("content", r.data["errors"])
        self.assertIn("limit is 200", r.data["detail"])
        self.assertFalse(WebClip.objects.exists())
        self.openai_cls.assert_not_called()

    def test_clip_accepts_content_at_limit(self):
        r = self.client.post(CLIP_URL, self.page(content="x" * 200), format="json")
        self.assertEqual(r.status_code, 201)
        clip = WebClip.objects.get()
        self.assertEqual(clip.author, "Ann")
        self.assertEqual(clip.domain, "example.com")
        # Summary and embeddings are left to the worker; the request makes no AI call.
        self.assertEqual(r.data["processing_status"], "pending")
        self.delay.assert_called_once_with(clip.id)
        self.openai_cls.assert_not_called()

    def test_clip_allows_missing_content_and_metadata(self):
        r = self.client.post(CLIP_URL, {"url": "https://example.com/b", "title": "B"}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertEqual(WebClip.objects.get().extracted_text, "")
        self.openai_cls.assert_not_called()

    def test_clip_requires_url_and_title(self):
        r = self.client.post(CLIP_URL, {"content": "text"}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("url", r.data["errors"])
        self.assertIn("title", r.data["errors"])

    def test_clip_rejects_non_string_content(self):
        r = self.client.post(CLIP_URL, self.page(content={"a": 1}), format="json")
        self.assertEqual(r.status_code, 400)
        self.assertFalse(WebClip.objects.exists())

    def test_clip_truncates_long_title_to_column_size(self):
        r = self.client.post(CLIP_URL, self.page(title="t" * 600, metadata=None), format="json")
        self.assertEqual(r.status_code, 201)
        clip = WebClip.objects.get()
        self.assertEqual(len(clip.title), 500)
        self.assertEqual(clip.author, "")

    # chat_with_content
    def test_chat_rejects_content_over_limit(self):
        r = self.client.post(CHAT_URL, self.page(content="x" * 101, query="why?"), format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("content", r.data["errors"])
        self.assertIn("limit is 100", r.data["error"])
        self.assertFalse(WebClip.objects.exists())
        self.openai_cls.assert_not_called()

    def test_chat_rejects_query_over_limit(self):
        r = self.client.post(CHAT_URL, self.page(query="q" * 21), format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("query", r.data["errors"])
        self.openai_cls.assert_not_called()

    def test_chat_requires_content_and_query(self):
        r = self.client.post(CHAT_URL, self.page(content="", query=""), format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("content", r.data["errors"])
        self.assertIn("query", r.data["errors"])

    def test_chat_within_limits_answers(self):
        r = self.client.post(CHAT_URL, self.page(content="x" * 100, query="q" * 20), format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["ai_response"], "fake answer")
        self.assertTrue(r.data["is_new_clip"])
        self.delay.assert_called_once_with(r.data["web_clip_id"])


SECRET = "sk-proj-SECRET internal detail /srv/path"


@override_settings(ENABLE_EMBEDDINGS=True, OPENAI_API_KEY="test-key")
class NoExceptionTextLeakTestCase(TestCase):
    """Server errors return a generic message; the exception text only goes to the log."""

    def setUp(self):
        self.client = APIClient()
        self.user = User.objects.create_user(username="leaky", password="testpass123")
        self.client.force_authenticate(user=self.user)
        self.document = Document.objects.create(
            owner=self.user, title="Doc",
            file=SimpleUploadedFile("doc.pdf", b"fake pdf content", content_type="application/pdf"),
        )
        patcher = mock.patch("library.embedding_utils.generate_embedding", side_effect=RuntimeError(SECRET))
        patcher.start()
        self.addCleanup(patcher.stop)
        delay_patcher = mock.patch("library.tasks.process_web_clip_task.delay")
        delay_patcher.start()
        self.addCleanup(delay_patcher.stop)

    def assert_generic_500(self, response):
        self.assertEqual(response.status_code, 500)
        self.assertNotIn("SECRET", str(response.data))

    def test_semantic_search(self):
        with self.assertLogs("library.views", level="ERROR"):
            r = self.client.post("/api/v1/library/documents/semantic_search/", {"query": "q"}, format="json")
        self.assert_generic_500(r)

    def test_ask_ai(self):
        with self.assertLogs("library.views", level="ERROR"):
            r = self.client.post(
                "/api/v1/library/ai-conversations/ask_ai/",
                {"document_id": self.document.id, "query": "q"}, format="json",
            )
        self.assert_generic_500(r)

    def test_chat_with_content(self):
        with mock.patch(LLM_CLIENT, side_effect=RuntimeError(SECRET)), \
                self.assertLogs("library.views", level="ERROR"):
            r = self.client.post(
                CHAT_URL,
                {"url": "https://e.com", "title": "T", "content": "text", "query": "q",
                 "include_library": False},
                format="json",
            )
        self.assert_generic_500(r)


class ExportStatusOwnershipTestCase(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.owner = User.objects.create_user(username="exporter", password="testpass123")
        self.other = User.objects.create_user(username="snoop", password="testpass123")
        result = mock.MagicMock(state="SUCCESS", result={
            "success": True,
            "file_path": f"exports/{self.owner.id}/doc_annotated.pdf",
            "download_url": "https://files.example/exports/doc_annotated.pdf",
        })
        patcher = mock.patch("celery.result.AsyncResult", return_value=result)
        patcher.start()
        self.addCleanup(patcher.stop)

    def get_status(self, user):
        self.client.force_authenticate(user=user)
        return self.client.get("/api/v1/library/exports/some-task-id/")

    def test_owner_sees_download_url(self):
        r = self.get_status(self.owner)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["status"], "completed")
        self.assertIn("download_url", r.data)

    def test_other_user_gets_404(self):
        r = self.get_status(self.other)
        self.assertEqual(r.status_code, 404)
        self.assertNotIn("download_url", r.data)


@override_settings(ENABLE_EMBEDDINGS=True, OPENAI_API_KEY="test-key")
class ProcessWebClipTaskTestCase(TestCase):
    def setUp(self):
        from .tasks import process_web_clip_task
        self.task = process_web_clip_task
        self.user = User.objects.create_user(username="clipowner", password="testpass123")
        self.clip = WebClip.objects.create(
            owner=self.user, url="https://e.com/x", title="X", domain="e.com",
            extracted_text="some article text",
        )
        self.client_mock = _fake_openai_client()
        for target, kwargs in [
            (LLM_CLIENT, {"return_value": self.client_mock}),
            ("library.embedding_utils.chunk_text", {"return_value": [("chunk one", 2), ("chunk two", 2)]}),
            ("library.embedding_utils.generate_embeddings_batch",
             {"side_effect": lambda texts, **kwargs: [[0.1] * 1536 for _ in texts]}),
        ]:
            patcher = mock.patch(target, **kwargs)
            setattr(self, target.rsplit(".", 1)[1], patcher.start())
            self.addCleanup(patcher.stop)

    def test_summarises_and_embeds(self):
        result = self.task(self.clip.id)
        self.clip.refresh_from_db()
        self.assertEqual(result["status"], "completed")
        self.assertEqual(self.clip.processing_status, "completed")
        self.assertEqual(self.clip.summary, "fake answer")
        self.assertTrue(self.clip.has_embeddings)
        self.assertEqual(
            list(self.clip.chunks.order_by("chunk_index").values_list("text", flat=True)),
            ["chunk one", "chunk two"],
        )

    def test_rerun_keeps_summary_and_rebuilds_chunks(self):
        self.task(self.clip.id)
        self.task(self.clip.id)
        self.assertEqual(self.client_mock.chat.completions.create.call_count, 1)
        self.assertEqual(self.clip.chunks.count(), 2)

    def test_non_transient_error_marks_failed_without_retry(self):
        self.generate_embeddings_batch.side_effect = ValueError("boom")
        with mock.patch.object(self.task, "retry") as retry, self.assertLogs("library.tasks", level="ERROR"):
            result = self.task(self.clip.id)
        retry.assert_not_called()
        self.clip.refresh_from_db()
        self.assertEqual(result["status"], "failed")
        self.assertEqual(self.clip.processing_status, "failed")
        self.assertEqual(self.clip.summary, "fake answer")  # the step that worked is kept

    def test_transient_error_retries(self):
        import httpx
        import openai
        from celery.exceptions import Retry
        self.generate_embeddings_batch.side_effect = openai.APIConnectionError(
            request=httpx.Request("POST", "https://api.openai.com/v1/embeddings")
        )
        with mock.patch.object(self.task, "retry", side_effect=Retry()) as retry:
            with self.assertRaises(Retry):
                self.task(self.clip.id)
        retry.assert_called_once()

    def test_missing_clip_is_skipped(self):
        self.assertEqual(self.task(999999)["status"], "missing")

    @override_settings(ENABLE_EMBEDDINGS=False, OPENAI_API_KEY="")
    def test_no_ai_configured_completes_without_calls(self):
        self.task(self.clip.id)
        self.clip.refresh_from_db()
        self.assertEqual(self.clip.processing_status, "completed")
        self.get_client.assert_not_called()
        self.generate_embeddings_batch.assert_not_called()


def _openai_returning(content):
    client = _fake_openai_client()
    client.chat.completions.create.return_value.choices[0].message.content = content
    return client


@override_settings(
    OPENAI_API_KEY="test-key", METADATA_CHARS_LIMIT=10, SUMMARY_CHARS_LIMIT=20, TERMS_CHARS_LIMIT=30,
)
class LLMInputLimitsTestCase(TestCase):
    """Pipeline LLM calls truncate their input to the *_CHARS_LIMIT settings."""

    text = "abcdefghij" * 10  # 100 chars

    def sent_text(self, client):
        return client.chat.completions.create.call_args.kwargs["messages"][-1]["content"]

    def test_metadata_uses_metadata_chars_limit(self):
        from .tasks import extract_metadata_with_llm
        client = _openai_returning('{"title": "T"}')
        with mock.patch(LLM_CLIENT, return_value=client):
            self.assertEqual(extract_metadata_with_llm(self.text), {"title": "T"})
        self.assertEqual(self.sent_text(client), self.text[:10])

    def test_summary_uses_summary_chars_limit(self):
        from .tasks import generate_summary_with_llm
        client = _openai_returning("A summary.")
        with mock.patch(LLM_CLIENT, return_value=client):
            self.assertEqual(generate_summary_with_llm(self.text), "A summary.")
        self.assertEqual(self.sent_text(client), self.text[:20])

    def test_terms_use_terms_chars_limit(self):
        from .services.voice_service import extract_terms_with_llm
        client = _openai_returning('["BERT", "ASR"]')
        with mock.patch(LLM_CLIENT, return_value=client):
            self.assertEqual(extract_terms_with_llm(self.text), ["BERT", "ASR"])
        self.assertTrue(self.sent_text(client).endswith("\n\n" + self.text[:30]))


class DocumentTermsTestCase(TestCase):
    def test_get_document_terms(self):
        from .services.voice_service import get_document_terms
        doc = Document(technical_terms={"all": [f"t{i}" for i in range(100)]})
        self.assertEqual(get_document_terms(doc), [f"t{i}" for i in range(60)])
        self.assertEqual(get_document_terms(Document(technical_terms={})), [])
        self.assertEqual(get_document_terms(Document(technical_terms=None)), [])


@override_settings(OPENAI_API_KEY="test-key", LLM_CHAT_MODEL="chat-model", EMBEDDING_MODEL="embed-model", STT_MODEL="stt-model")
class LLMServiceTestCase(TestCase):
    """library.services.llm wraps the provider client and reports usage to hooks."""

    def setUp(self):
        from .services import llm
        self.llm = llm
        self.usages = []
        llm.register_usage_hook(self.usages.append)
        self.addCleanup(llm.unregister_usage_hook, self.usages.append)
        self.client = _fake_openai_client()
        patcher = mock.patch(LLM_CLIENT, return_value=self.client)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_chat_returns_text_and_reports_usage(self):
        result = self.llm.chat([{"role": "user", "content": "hi"}], purpose="rag", user=self.user(), max_tokens=5)
        self.assertEqual((result.text, result.total_tokens), ("fake answer", 42))
        kwargs = self.client.chat.completions.create.call_args.kwargs
        self.assertEqual((kwargs["model"], kwargs["max_tokens"]), ("chat-model", 5))
        [usage] = self.usages
        self.assertEqual(
            (usage.kind, usage.purpose, usage.input_tokens, usage.output_tokens, usage.user_id),
            ("chat", "rag", 30, 12, self.user().id),
        )

    def test_embed_keeps_input_order_and_reports_usage(self):
        response = mock.MagicMock()
        response.data = [mock.MagicMock(index=1, embedding=[2.0]), mock.MagicMock(index=0, embedding=[1.0])]
        response.usage.prompt_tokens = 7
        self.client.embeddings.create.return_value = response
        self.assertEqual(self.llm.embed(["a", "b"], purpose="query_embedding"), [[1.0], [2.0]])
        self.assertEqual(self.client.embeddings.create.call_args.kwargs["model"], "embed-model")
        [usage] = self.usages
        self.assertEqual((usage.kind, usage.input_tokens, usage.items), ("embed", 7, 2))

    def test_transcribe_reports_audio_seconds(self):
        self.client.audio.transcriptions.create.return_value = mock.MagicMock(
            text="hello", language="english", duration=3.5
        )
        result = self.llm.transcribe(mock.MagicMock(), prompt="BERT")
        self.assertEqual((result.text, result.duration), ("hello", 3.5))
        kwargs = self.client.audio.transcriptions.create.call_args.kwargs
        self.assertEqual((kwargs["model"], kwargs["prompt"]), ("stt-model", "BERT"))
        self.assertEqual(self.usages[0].audio_seconds, 3.5)

    def test_broken_hook_does_not_break_the_call(self):
        def broken(_usage):
            raise RuntimeError("hook bug")
        self.llm.register_usage_hook(broken)
        self.addCleanup(self.llm.unregister_usage_hook, broken)
        with self.assertLogs("library.services.llm", level="ERROR"):
            result = self.llm.chat([{"role": "user", "content": "hi"}], purpose="rag")
        self.assertEqual(result.text, "fake answer")

    def user(self):
        if not hasattr(self, "_user"):
            self._user = User.objects.create_user(username="llmuser", password="testpass123")
        return self._user


def _vec(*head):
    """A 1536-dim vector starting with ``head`` (rest zeros)."""
    return list(head) + [0.0] * (1536 - len(head))


@override_settings(OPENAI_API_KEY="test-key", ENABLE_EMBEDDINGS=True)
class RAGTestCase(TestCase):
    def setUp(self):
        from .models import DocumentChunk, DocumentShare
        self.client = APIClient()
        self.user = User.objects.create_user(username="reader", password="testpass123")
        self.stranger = User.objects.create_user(username="stranger", password="testpass123")
        self.client.force_authenticate(user=self.user)

        def doc(owner, title):
            return Document.objects.create(
                owner=owner, title=title, has_embeddings=True,
                file=SimpleUploadedFile(f"{title}.pdf", b"%PDF fake", content_type="application/pdf"),
            )
        self.doc = doc(self.user, "Mine")
        self.shared = doc(self.stranger, "SharedWithMe")
        self.private = doc(self.stranger, "NotMine")
        DocumentShare.objects.create(document=self.shared, user=self.user, role="viewer", created_by=self.stranger)
        for d, page, text, v in [
            (self.doc, 0, "close chunk", _vec(1.0, 0.0)),
            (self.doc, 3, "far chunk", _vec(0.0, 1.0)),
            (self.shared, 0, "shared chunk", _vec(0.9, 0.1)),
            (self.private, 0, "private chunk", _vec(1.0, 0.0)),
        ]:
            DocumentChunk.objects.create(
                document=d, chunk_index=page, page_number=page, text=text, embedding=v, token_count=2
            )

        self.llm_client = _fake_openai_client()
        for target, kwargs in [
            (LLM_CLIENT, {"return_value": self.llm_client}),
            ("library.embedding_utils.generate_embedding", {"return_value": _vec(1.0, 0.0)}),
            ("library.tasks.process_web_clip_task.delay", {}),
        ]:
            patcher = mock.patch(target, **kwargs)
            patcher.start()
            self.addCleanup(patcher.stop)

    def sent_messages(self):
        return self.llm_client.chat.completions.create.call_args.kwargs["messages"]

    def test_retrieve_chunks_orders_by_similarity(self):
        from .services import rag
        chunks = rag.retrieve_chunks(_vec(1.0, 0.0), rag.document_chunks(self.doc), limit=5)
        self.assertEqual([c.text for c in chunks], ["close chunk", "far chunk"])
        self.assertEqual([c.page_number for c in chunks], [1, 4])
        self.assertAlmostEqual(chunks[0].similarity, 1.0)

    def test_library_chunks_only_include_accessible_documents(self):
        from .services import rag
        chunks = rag.retrieve_chunks(_vec(1.0, 0.0), rag.library_chunks(self.user), limit=10)
        self.assertEqual({c.document_title for c in chunks}, {"Mine", "SharedWithMe"})

    def test_ask_ai_cites_pages_and_uses_own_history_and_terms(self):
        self.doc.technical_terms = {"all": ["SLIDESPEECH"]}
        self.doc.save()
        AIConversation.objects.create(document=self.doc, user=self.user, user_question="q0", ai_response="a0")
        AIConversation.objects.create(document=self.doc, user=self.stranger, user_question="secret q", ai_response="x")

        r = self.client.post(
            "/api/v1/library/ai-conversations/ask_ai/", {"document_id": self.doc.id, "query": "What?"}, format="json"
        )
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.data["ai_response"], "fake answer")
        system, user = (m["content"] for m in self.sent_messages())
        self.assertIn('Document: "Mine"', system)
        self.assertIn("SLIDESPEECH", system)
        self.assertIn("[Page 1]: close chunk", user)
        self.assertIn("User: q0\nAI: a0", user)
        self.assertNotIn("secret q", user)
        self.assertTrue(user.rstrip().endswith("Please provide a helpful answer based on the excerpts above."))
        conv = AIConversation.objects.get(user=self.user, user_question="What?")
        self.assertEqual((conv.ai_model, conv.token_count), ("gpt-4o-mini", 42))

    def test_chat_with_content_adds_related_library_documents(self):
        r = self.client.post(CHAT_URL, {
            "url": "https://e.com/p", "title": "Page", "content": "page text", "query": "Why?",
        }, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual([d["title"] for d in r.data["related_documents"]], ["Mine", "SharedWithMe"])
        user = self.sent_messages()[1]["content"]
        self.assertIn("Content from Page (https://e.com/p):\npage text", user)
        self.assertIn("Related documents from user's library:\n- Mine: close chunk\n- SharedWithMe: shared chunk", user)
        self.assertNotIn("private chunk", user)
        self.assertTrue(user.endswith("\n\nQuestion: Why?"))


class BulkUploadTestCase(TestCase):
    def test_created_entries_carry_the_file_index(self):
        client = APIClient()
        client.force_authenticate(user=User.objects.create_user(username="bulk", password="testpass123"))
        files = [
            SimpleUploadedFile("notes.txt", b"not a pdf", content_type="text/plain"),
            SimpleUploadedFile("a.pdf", b"%PDF a", content_type="application/pdf"),
            SimpleUploadedFile("b.pdf", b"%PDF b", content_type="application/pdf"),
        ]
        with mock.patch("library.tasks.process_document_task.delay", return_value=mock.MagicMock(id="task")):
            r = client.post(
                "/api/v1/library/documents/bulk_upload/",
                {"files": files, "paths": ["notes.txt", "Papers/a.pdf", "Papers/Sub/b.pdf"], "root_folder_id": "null"},
                format="multipart",
            )
        self.assertEqual(r.status_code, 201)
        self.assertEqual([(c["title"], c["index"]) for c in r.data["created"]], [("a", 1), ("b", 2)])
        self.assertEqual(r.data["skipped"], [{"name": "notes.txt", "reason": "Not a PDF"}])
        self.assertNotEqual(r.data["created"][0]["folder"], r.data["created"][1]["folder"])


def _pdf_bytes(text=None):
    """A one-page PDF: blank (like a scan with no text layer) or with ``text``."""
    import io as _io
    from reportlab.pdfgen import canvas
    buf = _io.BytesIO()
    c = canvas.Canvas(buf)
    if text:
        c.drawString(72, 720, text)
    c.showPage()
    c.save()
    return buf.getvalue()


@override_settings(OPENAI_API_KEY="test-key", ENABLE_OCR=True, OCR_STRATEGY="smart", OCR_MIN_CHARS_PER_PAGE=10)
class ProcessDocumentOCRTestCase(TestCase):
    """process_document_task on an image-only PDF runs OCR (mocked) and reads the OCR'd text."""

    OCR_TEXT = "Recognised text from the scanned page, long enough to pass."

    def setUp(self):
        self.user = User.objects.create_user(username="scanner", password="testpass123")
        self.doc = Document.objects.create(
            owner=self.user, title="scan",
            file=SimpleUploadedFile("scan.pdf", _pdf_bytes(), content_type="application/pdf"),
        )
        self.original_name = self.doc.file.name

        def fake_ocr(input_path, output_path, **kwargs):
            with open(output_path, "wb") as out:
                out.write(_pdf_bytes(self.OCR_TEXT))

        for target, kwargs in [
            ("library.tasks.ocrmypdf.ocr", {"side_effect": fake_ocr}),
            (LLM_CLIENT, {"return_value": _openai_returning('{"title": "Scanned paper"}')}),
            ("library.tasks.generate_embeddings_for_document", {"return_value": 0}),
            ("library.services.voice_service.extract_terms_with_llm", {"return_value": []}),
        ]:
            patcher = mock.patch(target, **kwargs)
            setattr(self, target.rsplit(".", 1)[1], patcher.start())
            self.addCleanup(patcher.stop)

    def test_scanned_pdf_is_ocrd_and_old_file_removed(self):
        from .services import llm
        from .tasks import process_document_task
        usages = []
        llm.register_usage_hook(usages.append)
        self.addCleanup(llm.unregister_usage_hook, usages.append)
        process_document_task(self.doc.id)
        self.doc.refresh_from_db()

        # AI usage is attributed to the document's owner
        self.assertEqual({(u.purpose, u.user_id) for u in usages},
                         {("metadata", self.user.id), ("summary", self.user.id)})

        self.assertEqual(self.doc.processing_status, "completed")
        self.assertTrue(self.doc.was_ocr_processed)
        self.assertIn("Recognised text", self.doc.full_text)
        self.ocr.assert_called_once()
        self.assertTrue(self.ocr.call_args.kwargs.get("redo_ocr"))

        # Stored under a fresh key with the original filename; the pre-OCR object is gone.
        self.assertNotEqual(self.doc.file.name, self.original_name)
        self.assertTrue(self.doc.file.name.endswith("__scan.pdf"))
        self.assertEqual(self.doc.file.name.count("__"), 1)
        self.assertFalse(self.doc.file.storage.exists(self.original_name))
        self.doc.file.storage.delete(self.doc.file.name)

    def test_falls_back_to_force_ocr(self):
        from .tasks import process_document_task
        fake = self.ocr.side_effect

        def redo_fails(input_path, output_path, **kwargs):
            if kwargs.get("redo_ocr"):
                raise RuntimeError("redo_ocr not possible")
            fake(input_path, output_path, **kwargs)
        self.ocr.side_effect = redo_fails

        process_document_task(self.doc.id)
        self.doc.refresh_from_db()
        self.assertEqual(self.doc.processing_status, "completed")
        self.assertEqual(self.ocr.call_count, 2)
        self.assertTrue(self.ocr.call_args.kwargs.get("force_ocr"))
        self.doc.file.storage.delete(self.doc.file.name)


class RetryProcessingTestCase(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.user = User.objects.create_user(username="retrier", password="testpass123")
        self.client.force_authenticate(user=self.user)
        self.doc = Document.objects.create(
            owner=self.user, title="bad",
            file=SimpleUploadedFile("bad.pdf", _pdf_bytes(), content_type="application/pdf"),
            processing_status="failed", processing_error="Processing failed.", celery_task_id="old-task",
        )
        self.addCleanup(lambda: self.doc.file.storage.delete(self.doc.file.name))

    def url(self):
        return f"/api/v1/library/documents/{self.doc.id}/retry_processing/"

    def test_retry_resets_doc_revokes_old_task_and_queues_new_one(self):
        with mock.patch("celery.current_app.control.revoke") as revoke, \
                mock.patch("library.tasks.process_document_task.delay", return_value=mock.MagicMock(id="new-task")) as delay:
            r = self.client.post(self.url())
        self.assertEqual(r.status_code, 200)
        revoke.assert_called_once_with("old-task")
        delay.assert_called_once_with(self.doc.id)
        self.doc.refresh_from_db()
        self.assertEqual(
            (self.doc.processing_status, self.doc.processing_error, self.doc.celery_task_id),
            ("pending", "", "new-task"),
        )

    def test_retry_refused_unless_failed(self):
        self.doc.processing_status = "pending"
        self.doc.save()
        with mock.patch("library.tasks.process_document_task.delay") as delay:
            r = self.client.post(self.url())
        self.assertEqual(r.status_code, 400)
        delay.assert_not_called()


@override_settings(OPENAI_API_KEY="", ENABLE_OCR=False)
class ProcessDocumentRetryPolicyTestCase(TestCase):
    """process_document_task auto-retries only transient errors."""

    def setUp(self):
        from .tasks import process_document_task
        self.task = process_document_task
        self.user = User.objects.create_user(username="policy", password="testpass123")
        self.doc = Document.objects.create(
            owner=self.user, title="blank",
            file=SimpleUploadedFile("blank.pdf", _pdf_bytes(), content_type="application/pdf"),
        )
        self.addCleanup(lambda: self.doc.file.storage.delete(self.doc.file.name))

    def test_deterministic_failure_is_not_retried(self):
        # A blank PDF with OCR off has no text: same result on every attempt.
        with mock.patch.object(self.task, "retry") as retry, self.assertLogs("library.tasks", level="ERROR"):
            with self.assertRaises(Exception):
                self.task(self.doc.id)
        retry.assert_not_called()
        self.doc.refresh_from_db()
        self.assertEqual(self.doc.processing_status, "failed")

    def test_transient_failure_is_retried_and_doc_stays_pending(self):
        from celery.exceptions import Retry
        with mock.patch("library.tasks.extract_text_with_page_count", side_effect=ConnectionError("R2 down")), \
                mock.patch.object(self.task, "retry", side_effect=Retry()) as retry:
            with self.assertRaises(Retry):
                self.task(self.doc.id)
        retry.assert_called_once()
        self.doc.refresh_from_db()
        self.assertEqual(self.doc.processing_status, "pending")



class FolderShareInheritanceTestCase(TestCase):
    """
    Sharing a folder gives access to everything below it, at any depth, including
    things added or moved in after it was shared. Shares are stored per item: sharing
    a folder copies the share onto every subfolder and document (FolderShareViewSet).
    """

    def setUp(self):
        from .models import Folder
        self.Folder = Folder
        self.owner = User.objects.create_user(username="sharer", password="testpass123")
        self.friend = User.objects.create_user(username="friend", password="testpass123")
        self.stranger = User.objects.create_user(username="nobody", password="testpass123")
        self.shared = Folder.objects.create(owner=self.owner, name="Shared")
        self.sub = Folder.objects.create(owner=self.owner, name="Sub", parent=self.shared)
        self.deep = Folder.objects.create(owner=self.owner, name="Deep", parent=self.sub)
        self.elsewhere = Folder.objects.create(owner=self.owner, name="Elsewhere")
        self.docs = {"top": self.doc(self.shared, "top"), "sub": self.doc(self.sub, "sub"), "deep": self.doc(self.deep, "deep")}
        self.client = APIClient()
        self.client.force_authenticate(user=self.owner)
        r = self.client.post("/api/v1/library/folder-shares/", {
            "folder": self.shared.id, "user_id": self.friend.id, "role": "commenter",
        }, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        delay = mock.patch("library.tasks.process_document_task.delay", return_value=mock.MagicMock(id="task"))
        delay.start()
        self.addCleanup(delay.stop)

    def doc(self, folder, title):
        return Document.objects.create(
            owner=self.owner, folder=folder, title=title, processing_status="completed",
            file=SimpleUploadedFile(f"{title}.pdf", b"%PDF fake", content_type="application/pdf"),
        )

    def assert_friend_has(self, *, docs=(), folders=()):
        from .permissions import effective_role_for_document, effective_role_for_folder
        self.client.force_authenticate(user=self.friend)
        for d in docs:
            with self.subTest(doc=d.title):
                self.assertEqual(effective_role_for_document(self.friend, d), "commenter")
                self.assertEqual(self.client.get(f"/api/v1/library/documents/{d.id}/").status_code, 200)
        for f in folders:
            with self.subTest(folder=f.name):
                self.assertEqual(effective_role_for_folder(self.friend, f), "commenter")
                self.assertEqual(self.client.get(f"/api/v1/library/folders/{f.id}/").status_code, 200)

    def test_existing_items_at_every_depth(self):
        self.assert_friend_has(docs=self.docs.values(), folders=[self.shared, self.sub, self.deep])

    def test_stranger_has_no_access(self):
        self.client.force_authenticate(user=self.stranger)
        for d in self.docs.values():
            self.assertEqual(self.client.get(f"/api/v1/library/documents/{d.id}/").status_code, 404)

    def test_friend_can_comment_at_every_depth(self):
        self.client.force_authenticate(user=self.friend)
        for name, d in self.docs.items():
            with self.subTest(doc=name):
                r = self.client.post("/api/v1/library/annotations/", {
                    "document": d.id, "type": "highlight", "page_index": 0, "text": "x",
                    "position": {"x": 0, "y": 0, "width": 1, "height": 1, "pageWidth": 800, "pageHeight": 1000},
                }, format="json")
                self.assertEqual(r.status_code, 201, r.data)

    def test_document_uploaded_later(self):
        r = self.client.post("/api/v1/library/documents/", {
            "title": "later", "folder": self.deep.id,
            "file": SimpleUploadedFile("later.pdf", b"%PDF later", content_type="application/pdf"),
        }, format="multipart")
        self.assertEqual(r.status_code, 201, r.data)
        self.assert_friend_has(docs=[Document.objects.get(id=r.data["id"])])

    def test_bulk_upload_later(self):
        r = self.client.post("/api/v1/library/documents/bulk_upload/", {
            "files": [SimpleUploadedFile("b.pdf", b"%PDF b", content_type="application/pdf")],
            "paths": ["NewDir/b.pdf"], "root_folder_id": str(self.sub.id),
        }, format="multipart")
        self.assertEqual(r.status_code, 201, r.data)
        created = r.data["created"][0]
        self.assert_friend_has(
            docs=[Document.objects.get(id=created["id"])], folders=[self.Folder.objects.get(id=created["folder"])]
        )

    def test_subfolder_created_later(self):
        r = self.client.post("/api/v1/library/folders/", {"name": "New", "parent": self.deep.id}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assert_friend_has(folders=[self.Folder.objects.get(id=r.data["id"])])

    def test_document_moved_in_later(self):
        d = self.doc(self.elsewhere, "moved")
        r = self.client.patch(f"/api/v1/library/documents/{d.id}/", {"folder": self.sub.id}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assert_friend_has(docs=[d])

    def test_folder_tree_moved_in_later(self):
        inner = self.Folder.objects.create(owner=self.owner, name="Inner", parent=self.elsewhere)
        d = self.doc(inner, "inner-doc")
        r = self.client.patch(f"/api/v1/library/folders/{self.elsewhere.id}/", {"parent": self.sub.id}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assert_friend_has(docs=[d], folders=[self.elsewhere, inner])


class FolderParentOwnershipTestCase(TestCase):
    """Folders can only be created in, or moved into, folders you own."""

    def setUp(self):
        from .models import Folder
        self.alice = User.objects.create_user(username="alice2", password="testpass123")
        self.mallory = User.objects.create_user(username="mallory", password="testpass123")
        self.alices = Folder.objects.create(owner=self.alice, name="Private")
        self.mine = Folder.objects.create(owner=self.mallory, name="Mine")
        self.client = APIClient()
        self.client.force_authenticate(user=self.mallory)

    def test_cannot_create_inside_someone_elses_folder(self):
        r = self.client.post("/api/v1/library/folders/", {"name": "Sneaky", "parent": self.alices.id}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("parent", r.data)

    def test_cannot_move_into_someone_elses_folder(self):
        r = self.client.patch(f"/api/v1/library/folders/{self.mine.id}/", {"parent": self.alices.id}, format="json")
        self.assertEqual(r.status_code, 400)
        self.mine.refresh_from_db()
        self.assertIsNone(self.mine.parent_id)

    def test_can_still_nest_own_folders(self):
        r = self.client.post("/api/v1/library/folders/", {"name": "Child", "parent": self.mine.id}, format="json")
        self.assertEqual(r.status_code, 201)


class FolderMoveUnshareTestCase(FolderShareInheritanceTestCase):
    """Moving a folder follows the same unshare rules as moving a document."""

    # Don't re-run the parent class's tests here
    test_existing_items_at_every_depth = test_stranger_has_no_access = None
    test_friend_can_comment_at_every_depth = test_document_uploaded_later = None
    test_bulk_upload_later = test_subfolder_created_later = None
    test_document_moved_in_later = test_folder_tree_moved_in_later = None

    def move(self, folder, parent, confirm=False):
        self.client.force_authenticate(user=self.owner)
        url = f"/api/v1/library/folders/{folder.id}/" + ("?confirm_unshare=true" if confirm else "")
        return self.client.patch(url, {"parent": parent.id if parent else None}, format="json")

    def friend_role(self, obj):
        from .permissions import effective_role_for_document, effective_role_for_folder
        if isinstance(obj, Document):
            return effective_role_for_document(self.friend, obj)
        return effective_role_for_folder(self.friend, obj)

    def test_moving_out_of_shared_folder_asks_first(self):
        r = self.move(self.sub, None)
        self.assertEqual(r.status_code, 403)
        self.assertTrue(r.data["requires_confirmation"])
        self.assertEqual([u["username"] for u in r.data["shared_users"]], ["friend"])
        self.assertEqual(r.data["share_count"], 1)
        self.sub.refresh_from_db()
        self.assertEqual(self.sub.parent_id, self.shared.id)
        self.assertEqual(self.friend_role(self.docs["deep"]), "commenter")

    def test_confirmed_move_out_unshares_the_whole_subtree(self):
        r = self.move(self.sub, None, confirm=True)
        self.assertEqual(r.status_code, 200, r.data)
        for obj in (self.sub, self.deep, self.docs["sub"], self.docs["deep"]):
            self.assertIsNone(self.friend_role(obj))
        # The folder it left is still shared
        self.assertEqual(self.friend_role(self.docs["top"]), "commenter")

    def test_moving_into_unshared_folder_asks_and_unshares(self):
        self.assertEqual(self.move(self.sub, self.elsewhere).status_code, 403)
        self.assertEqual(self.move(self.sub, self.elsewhere, confirm=True).status_code, 200)
        self.assertIsNone(self.friend_role(self.docs["deep"]))

    def test_moving_within_shared_tree_keeps_access_after_confirming(self):
        # Like documents: leaving a shared folder always asks, then the new parent's shares apply.
        self.assertEqual(self.move(self.deep, self.shared).status_code, 403)
        self.assertEqual(self.move(self.deep, self.shared, confirm=True).status_code, 200)
        self.assertEqual(self.friend_role(self.deep), "commenter")
        self.assertEqual(self.friend_role(self.docs["deep"]), "commenter")

    def test_directly_shared_folder_moved_to_root_keeps_shares(self):
        from .models import FolderShare
        loose = self.Folder.objects.create(owner=self.owner, name="Loose", parent=self.elsewhere)
        FolderShare.objects.create(folder=loose, user=self.friend, role="viewer", created_by=self.owner)
        r = self.move(loose, None)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(self.friend_role(loose), "viewer")

    def test_rename_does_not_ask(self):
        self.client.force_authenticate(user=self.owner)
        r = self.client.patch(f"/api/v1/library/folders/{self.sub.id}/", {"name": "Renamed"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(self.friend_role(self.docs["sub"]), "commenter")

    def test_document_move_rules_unchanged(self):
        # Documents still ask when leaving a shared folder
        r = self.client.patch(f"/api/v1/library/documents/{self.docs['deep'].id}/", {"folder": None}, format="json")
        self.assertEqual(r.status_code, 403)
        self.assertTrue(r.data["requires_confirmation"])


ASK_AI_URL = "/api/v1/library/ai-conversations/ask_ai/"
SEARCH_URL = "/api/v1/library/documents/semantic_search/"
VOICE_URL = "/api/v1/library/voice-query/"


@override_settings(MAX_QUERY_CHARS=20, ENABLE_EMBEDDINGS=True, OPENAI_API_KEY="test-key", MAX_SEARCH_RESULTS=20)
class AIRequestValidationTestCase(TestCase):
    """ask_ai, semantic_search and voice-query validate their bodies (400) before any AI call."""

    def setUp(self):
        from .models import Folder
        self.client = APIClient()
        self.user = User.objects.create_user(username="asker", password="testpass123")
        self.stranger = User.objects.create_user(username="other", password="testpass123")
        self.client.force_authenticate(user=self.user)
        self.doc = Document.objects.create(
            owner=self.user, title="Doc", has_embeddings=True,
            file=SimpleUploadedFile("doc.pdf", b"%PDF fake", content_type="application/pdf"),
        )
        self.my_folder = Folder.objects.create(owner=self.user, name="Mine")
        self.their_folder = Folder.objects.create(owner=self.stranger, name="Theirs")
        client_patcher = mock.patch(LLM_CLIENT, return_value=_fake_openai_client())
        self.get_client = client_patcher.start()
        self.addCleanup(client_patcher.stop)
        embed_patcher = mock.patch("library.embedding_utils.generate_embedding", return_value=_vec(1.0))
        self.embed = embed_patcher.start()
        self.addCleanup(embed_patcher.stop)

    def assert_rejected(self, r, field, key="error"):
        self.assertEqual(r.status_code, 400, r.data)
        self.assertIn(field, r.data["errors"])
        self.assertTrue(r.data[key].startswith(f"{field}: "), r.data[key])
        self.embed.assert_not_called()
        self.get_client.assert_not_called()

    # ask_ai
    def ask(self, **overrides):
        body = {"document_id": self.doc.id, "query": "why?"}
        body.update(overrides)
        return self.client.post(ASK_AI_URL, body, format="json")

    def test_ask_rejects_non_integer_history_limit(self):
        # Used to be an unguarded int() and a 500
        self.assert_rejected(self.ask(history_limit="lots"), "history_limit")

    def test_ask_rejects_negative_history_limit(self):
        self.assert_rejected(self.ask(history_limit=-1), "history_limit")

    def test_ask_rejects_bad_document_id(self):
        self.assert_rejected(self.ask(document_id="abc"), "document_id")
        r = self.client.post(ASK_AI_URL, {"query": "why?"}, format="json")
        self.assert_rejected(r, "document_id")

    def test_ask_rejects_blank_or_long_query(self):
        self.assert_rejected(self.ask(query="   "), "query")
        r = self.ask(query="q" * 21)
        self.assert_rejected(r, "query")
        self.assertIn("limit is 20", r.data["error"])

    def test_ask_rejects_non_boolean_include_history(self):
        self.assert_rejected(self.ask(include_history="maybe"), "include_history")

    def test_ask_caps_history_limit(self):
        from .serializers import AskAISerializer
        s = AskAISerializer(data={"document_id": 1, "query": "q", "history_limit": 50})
        self.assertTrue(s.is_valid(), s.errors)
        self.assertEqual(s.validated_data["history_limit"], 10)
        s = AskAISerializer(data={"document_id": 1, "query": " q "})
        self.assertTrue(s.is_valid(), s.errors)
        self.assertEqual(
            dict(s.validated_data),
            {"document_id": 1, "query": "q", "include_history": True, "history_limit": 5},
        )

    def test_ask_valid_request_reaches_the_document_check(self):
        r = self.ask(document_id=999999)
        self.assertEqual(r.status_code, 404)
        self.embed.assert_not_called()

    # semantic_search
    def search(self, **overrides):
        body = {"query": "neural nets"}
        body.update(overrides)
        return self.client.post(SEARCH_URL, body, format="json")

    def test_search_rejects_missing_or_long_query(self):
        self.assert_rejected(self.client.post(SEARCH_URL, {}, format="json"), "query", key="detail")
        self.assert_rejected(self.search(query="q" * 21), "query", key="detail")

    def test_search_rejects_bad_limit(self):
        # A string limit used to reach `limit * 3` (string repetition) and fail
        self.assert_rejected(self.search(limit="ten"), "limit", key="detail")
        self.assert_rejected(self.search(limit=0), "limit", key="detail")

    def test_search_caps_limit(self):
        from .serializers import SemanticSearchSerializer
        s = SemanticSearchSerializer(data={"query": "q", "limit": 1000})
        self.assertTrue(s.is_valid(), s.errors)
        self.assertEqual(s.validated_data["limit"], 20)
        s = SemanticSearchSerializer(data={"query": "q"})
        self.assertTrue(s.is_valid(), s.errors)
        self.assertEqual(
            dict(s.validated_data),
            {"query": "q", "folder_id": None, "limit": 20, "include_web_clips": True},
        )

    def test_search_rejects_bad_folder_id(self):
        self.assert_rejected(self.search(folder_id="abc"), "folder_id", key="detail")

    def test_search_checks_folder_before_embedding(self):
        r = self.search(folder_id=999999)
        self.assertEqual(r.status_code, 400)
        r = self.search(folder_id=self.their_folder.id)
        self.assertEqual(r.status_code, 403)
        self.embed.assert_not_called()

    def test_search_valid_request_runs(self):
        for folder_id in (None, self.my_folder.id):
            r = self.search(folder_id=folder_id, limit=5, include_web_clips=False)
            self.assertEqual(r.status_code, 200, r.data)
            self.assertEqual(r.data["count"], 0)
        self.assertEqual(self.embed.call_count, 2)

    # voice-query
    def voice(self, **fields):
        return self.client.post(VOICE_URL, fields, format="multipart")

    def audio(self, content=b"fake webm bytes"):
        return SimpleUploadedFile("recording.webm", content, content_type="audio/webm")

    def test_voice_requires_audio(self):
        self.assert_rejected(self.voice(document_id=self.doc.id), "audio")
        self.assert_rejected(self.voice(document_id=self.doc.id, audio=self.audio(b"")), "audio")

    def test_voice_rejects_bad_document_id(self):
        self.assert_rejected(self.voice(audio=self.audio()), "document_id")
        self.assert_rejected(self.voice(audio=self.audio(), document_id="abc"), "document_id")

    def test_voice_valid_request_transcribes(self):
        transcript = {"text": "hello", "duration": 1.0, "language": "en"}
        with mock.patch("library.services.voice_service.trim_silence_vad", side_effect=lambda b: b), \
                mock.patch("library.services.voice_service.transcribe_audio", return_value=transcript) as transcribe:
            r = self.voice(audio=self.audio(), document_id=self.doc.id, current_page=3)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["transcript"], "hello")
        transcribe.assert_called_once()


class SettingsFailFastTestCase(TestCase):
    """config/settings.py refuses to load without a real SECRET_KEY (DEBUG off) or a DATABASE_URL."""

    def load_settings(self, **env):
        import os
        import subprocess
        import sys
        from django.conf import settings as django_settings
        # Explicit (even empty) values win over .env: load_dotenv doesn't override variables already set.
        full_env = {
            **os.environ,
            "DEBUG": "False", "SECRET_KEY": "a-real-secret", "DATABASE_URL": "postgres://u:p@h/db",
            **env,
        }
        return subprocess.run(
            [sys.executable, "-c", "import config.settings as s; print(s.DEBUG, s.SECRET_KEY)"],
            cwd=django_settings.BASE_DIR, env=full_env, capture_output=True, text=True, timeout=60,
        )

    def test_production_settings_load(self):
        r = self.load_settings()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.strip(), "False a-real-secret")

    def test_debug_off_requires_secret_key(self):
        r = self.load_settings(SECRET_KEY="")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("SECRET_KEY must be set", r.stderr)

    def test_debug_off_rejects_dev_key(self):
        r = self.load_settings(SECRET_KEY="dev-insecure")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("must not be the dev key", r.stderr)

    def test_empty_debug_means_off(self):
        r = self.load_settings(DEBUG="", SECRET_KEY="")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("SECRET_KEY must be set", r.stderr)

    def test_debug_on_falls_back_to_dev_key(self):
        r = self.load_settings(DEBUG="True", SECRET_KEY="")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.strip(), "True dev-insecure")

    def test_database_url_is_required(self):
        r = self.load_settings(DEBUG="True", DATABASE_URL="")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("DATABASE_URL must be set", r.stderr)
