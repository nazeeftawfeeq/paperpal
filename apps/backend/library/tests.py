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

from .models import WebClip

CLIP_URL = "/api/v1/library/documents/clip_from_web/"
CHAT_URL = "/api/v1/library/ai-conversations/chat_with_content/"


def _fake_openai_client():
    """A stand-in for openai.OpenAI(...) whose chat completion returns a fixed answer."""
    client = mock.MagicMock()
    completion = mock.MagicMock()
    completion.choices = [mock.MagicMock(message=mock.MagicMock(content="fake answer"))]
    completion.usage.total_tokens = 42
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
        patcher = mock.patch("openai.OpenAI", return_value=_fake_openai_client())
        self.openai_cls = patcher.start()
        self.addCleanup(patcher.stop)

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
        self.assertEqual(clip.summary, "fake answer")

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
        with mock.patch("openai.OpenAI", side_effect=RuntimeError(SECRET)), \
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
