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