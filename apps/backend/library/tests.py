import uuid

from django.test import TestCase
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient
from rest_framework import status
from .models import EMBEDDING_DIMENSIONS, Document, Annotation, DocumentShare, Folder, ReadingState, Tag, ColorLabel

User = get_user_model()

ANNOTATIONS_URL = '/api/v1/library/annotations/'


def make_annotation(document, user, **fields):
    data = {
        "client_id": uuid.uuid4(), "kind": "highlight", "page_index": 0,
        "rects": [[10, 20, 110, 32]], "text": "quoted",
    }
    data.update(fields)
    return Annotation.objects.create(document=document, user=user, **data)


class AnnotationAPITestCase(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.user = User.objects.create_user(username='testuser', password='testpass123')
        self.client.force_authenticate(user=self.user)
        self.document = Document.objects.create(
            owner=self.user, title="Test Document", page_count=3,
            file=SimpleUploadedFile("test.pdf", b"fake pdf content", content_type="application/pdf"),
        )

    def body(self, **fields):
        data = {
            "client_id": str(uuid.uuid4()),
            "document": self.document.id,
            "kind": "highlight",
            "page_index": 0,
            "rects": [[54, 117.66, 265.86, 128.37], [54, 129.66, 239.48, 140.37]],
            "text": "Test highlighted text",
            "color": "#FFD54F",
        }
        data.update(fields)
        return data

    def post(self, **fields):
        return self.client.post(ANNOTATIONS_URL, self.body(**fields), format='json')

    def test_create_highlight(self):
        response = self.post()
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        self.assertEqual(response.data['text'], "Test highlighted text")
        self.assertEqual(response.data['user']['username'], 'testuser')
        self.assertEqual(response.data['sort_key'], "000000:000117.66:000054.00")

    def test_create_note_and_ink(self):
        note = self.post(kind="note", rects=[[500, 40, 520, 60]], text="", comment="My note")
        self.assertEqual(note.status_code, status.HTTP_201_CREATED, note.data)
        self.assertEqual(note.data['comment'], "My note")
        ink = self.post(
            kind="ink", text="", rects=[[100, 100, 200, 150]],
            ink=[{"points": [[100, 100], [150, 150], [200, 100]], "width": 2}],
        )
        self.assertEqual(ink.status_code, status.HTTP_201_CREATED, ink.data)
        self.assertEqual(len(ink.data['ink'][0]['points']), 3)

    def test_list_is_in_reading_order(self):
        make_annotation(self.document, self.user, page_index=1, rects=[[10, 10, 20, 20]])
        make_annotation(self.document, self.user, page_index=0, rects=[[10, 300, 20, 310]])
        make_annotation(self.document, self.user, page_index=0, rects=[[10, 50, 20, 60]])
        response = self.client.get(ANNOTATIONS_URL, {"document_id": self.document.id})
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(
            [(a['page_index'], a['rects'][0][1]) for a in response.data], [(0, 50), (0, 300), (1, 10)]
        )

    def test_filter_by_kind(self):
        make_annotation(self.document, self.user)
        make_annotation(self.document, self.user, kind="note", text="", comment="n")
        response = self.client.get(ANNOTATIONS_URL, {"document_id": self.document.id, "kind": "note"})
        self.assertEqual([a['kind'] for a in response.data], ["note"])

    def test_bad_document_filter_is_empty_not_500(self):
        response = self.client.get(ANNOTATIONS_URL, {"document_id": "abc", "page_index": "x"})
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data, [])

    def test_update_comment_and_color(self):
        annotation = make_annotation(self.document, self.user)
        response = self.client.patch(
            f'{ANNOTATIONS_URL}{annotation.id}/', {"comment": "Updated", "color": "#4DABF7"}, format='json'
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        annotation.refresh_from_db()
        self.assertEqual((annotation.comment, annotation.color), ("Updated", "#4DABF7"))

    def test_update_cannot_change_identity(self):
        annotation = make_annotation(self.document, self.user)
        other_doc = Document.objects.create(
            owner=self.user, title="Other", file=SimpleUploadedFile("o.pdf", b"x", content_type="application/pdf"),
        )
        self.client.patch(f'{ANNOTATIONS_URL}{annotation.id}/', {
            "document": other_doc.id, "kind": "note", "page_index": 2, "client_id": str(uuid.uuid4()),
        }, format='json')
        annotation.refresh_from_db()
        self.assertEqual((annotation.document_id, annotation.kind, annotation.page_index),
                         (self.document.id, "highlight", 0))

    def test_update_rects_recomputes_sort_key(self):
        annotation = make_annotation(self.document, self.user)
        self.client.patch(f'{ANNOTATIONS_URL}{annotation.id}/', {"rects": [[5, 400, 50, 410]]}, format='json')
        annotation.refresh_from_db()
        self.assertEqual(annotation.sort_key, "000000:000400.00:000005.00")

    def test_delete_annotation(self):
        annotation = make_annotation(self.document, self.user)
        response = self.client.delete(f'{ANNOTATIONS_URL}{annotation.id}/')
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertEqual(Annotation.objects.count(), 0)

    def test_bulk_delete(self):
        ann1 = make_annotation(self.document, self.user)
        ann2 = make_annotation(self.document, self.user)
        response = self.client.post(f'{ANNOTATIONS_URL}bulk_delete/', {"ids": [ann1.id, ann2.id]}, format='json')
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['deleted_count'], 2)
        self.assertEqual(Annotation.objects.count(), 0)

    def test_bulk_delete_only_deletes_own_annotations(self):
        other = User.objects.create_user(username='other', password='testpass123')
        theirs = make_annotation(self.document, other)
        response = self.client.post(f'{ANNOTATIONS_URL}bulk_delete/', {"ids": [theirs.id]}, format='json')
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['deleted_count'], 0)
        self.assertTrue(Annotation.objects.filter(id=theirs.id).exists())

    def test_bulk_delete_rejects_bad_ids(self):
        for ids in ["1,2", [1, "x"], {"a": 1}]:
            with self.subTest(ids=ids):
                response = self.client.post(f'{ANNOTATIONS_URL}bulk_delete/', {"ids": ids}, format='json')
                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_document_annotations_endpoint(self):
        make_annotation(self.document, self.user)
        response = self.client.get(f'/api/v1/library/documents/{self.document.id}/annotations/')
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 1)

    def test_duplicate_client_id_is_rejected(self):
        client_id = str(uuid.uuid4())
        self.assertEqual(self.post(client_id=client_id).status_code, status.HTTP_201_CREATED)
        response = self.post(client_id=client_id)
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("client_id", response.data)


class AnnotationValidationTestCase(TestCase):
    """Bodies are validated before anything is stored."""

    def setUp(self):
        self.user = User.objects.create_user(username='v', password='testpass123')
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)
        self.document = Document.objects.create(
            owner=self.user, title="Doc", page_count=2,
            file=SimpleUploadedFile("d.pdf", b"x", content_type="application/pdf"),
        )

    def post(self, **fields):
        data = {
            "client_id": str(uuid.uuid4()), "document": self.document.id, "kind": "highlight",
            "page_index": 0, "rects": [[0, 0, 10, 10]],
        }
        data.update(fields)
        return self.client.post(ANNOTATIONS_URL, data, format='json')

    def assert_rejected(self, field, **fields):
        response = self.post(**fields)
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.data)
        self.assertIn(field, response.data)

    def test_rects(self):
        self.assert_rejected("rects", rects=[])
        self.assert_rejected("rects", rects=[[0, 0, 10]])
        self.assert_rejected("rects", rects=[[10, 0, 0, 10]])
        self.assert_rejected("rects", rects=[["a", 0, 1, 1]])
        self.assert_rejected("rects", rects=[[0, 0, 1e9, 1]])
        self.assert_rejected("rects", rects=[[0, 0, 1, 1]] * 501)
        self.assert_rejected("rects", rects="0,0,1,1")

    def test_ink(self):
        self.assert_rejected("ink", kind="ink", ink=[])
        self.assert_rejected("ink", kind="ink", ink=[{"points": [], "width": 1}])
        self.assert_rejected("ink", kind="ink", ink=[{"points": [[0, 0]], "width": 0}])
        self.assert_rejected("ink", kind="ink", ink=[{"points": [[0, 0, 0]], "width": 1}])
        self.assert_rejected("ink", kind="ink", ink=[{"points": [[0, 0]] * 5001, "width": 1}])
        self.assert_rejected("ink", kind="ink", ink=[{"points": [[0, 0]] * 4000, "width": 1}] * 6)
        self.assert_rejected("ink", kind="highlight", ink=[{"points": [[0, 0]], "width": 1}])

    def test_highlighter_pen_has_strokes_and_no_quote(self):
        self.assert_rejected("ink", kind="ink_highlight", ink=[])
        self.assert_rejected("text", kind="ink_highlight", text="no quotes", ink=[{"points": [[0, 0]], "width": 12}])
        made = self.post(kind="ink_highlight", ink=[{"points": [[0, 0], [10, 0]], "width": 12}])
        self.assertEqual(made.status_code, status.HTTP_201_CREATED, made.data)
        self.assertEqual(made.data["kind"], "ink_highlight")

    def test_text_fields_and_color(self):
        self.assert_rejected("color", color="yellow")
        self.assert_rejected("kind", kind="append")
        self.assert_rejected("text", kind="note", text="quotes are for text markup")
        with self.settings(MAX_ANNOTATION_COMMENT_CHARS=5, MAX_ANNOTATION_TEXT_CHARS=5):
            self.assert_rejected("comment", comment="x" * 6)
            self.assert_rejected("text", text="x" * 6)
            self.assertEqual(self.post(comment="x" * 5, text="x" * 5).status_code, status.HTTP_201_CREATED)

    def test_page_index_must_exist(self):
        self.assert_rejected("page_index", page_index=2)
        self.assert_rejected("page_index", page_index=-1)
        self.assertEqual(self.post(page_index=1).status_code, status.HTTP_201_CREATED)

    def test_client_id_must_be_uuid(self):
        self.assert_rejected("client_id", client_id="not-a-uuid")


class AnnotationRoleTestCase(TestCase):
    """owner / commenter / viewer / stranger on someone else's document."""

    def setUp(self):
        self.owner = User.objects.create_user(username='owner', password='testpass123')
        self.commenter = User.objects.create_user(username='commenter', password='testpass123')
        self.viewer = User.objects.create_user(username='viewer', password='testpass123')
        self.stranger = User.objects.create_user(username='stranger', password='testpass123')
        self.document = Document.objects.create(
            owner=self.owner, title="Shared", page_count=1,
            file=SimpleUploadedFile("s.pdf", b"x", content_type="application/pdf"),
        )
        DocumentShare.objects.create(document=self.document, user=self.commenter, role="commenter", created_by=self.owner)
        DocumentShare.objects.create(document=self.document, user=self.viewer, role="viewer", created_by=self.owner)
        self.owners = make_annotation(self.document, self.owner)
        self.commenters = make_annotation(self.document, self.commenter)
        self.client = APIClient()

    def as_user(self, user):
        self.client.force_authenticate(user=user)
        return self.client

    def create(self, user):
        return self.as_user(user).post(ANNOTATIONS_URL, {
            "client_id": str(uuid.uuid4()), "document": self.document.id, "kind": "highlight",
            "page_index": 0, "rects": [[0, 0, 10, 10]],
        }, format='json')

    def test_list(self):
        for user, expected in [(self.owner, 2), (self.commenter, 2), (self.viewer, 2), (self.stranger, 0)]:
            with self.subTest(user=user.username):
                r = self.as_user(user).get(ANNOTATIONS_URL, {"document_id": self.document.id})
                self.assertEqual(r.status_code, 200)
                self.assertEqual(len(r.data), expected)
        r = self.as_user(self.stranger).get(f'/api/v1/library/documents/{self.document.id}/annotations/')
        self.assertIn(r.status_code, (403, 404))

    def test_create(self):
        for user, code in [(self.owner, 201), (self.commenter, 201), (self.viewer, 403), (self.stranger, 403)]:
            with self.subTest(user=user.username):
                self.assertEqual(self.create(user).status_code, code)

    def test_edit_only_own(self):
        url = f'{ANNOTATIONS_URL}{self.commenters.id}/'
        for user, code in [(self.commenter, 200), (self.owner, 403), (self.viewer, 403), (self.stranger, 404)]:
            with self.subTest(user=user.username):
                r = self.as_user(user).patch(url, {"comment": user.username}, format='json')
                self.assertEqual(r.status_code, code)
        self.commenters.refresh_from_db()
        self.assertEqual(self.commenters.comment, "commenter")

    def test_commenter_cannot_edit_or_delete_owners(self):
        url = f'{ANNOTATIONS_URL}{self.owners.id}/'
        self.assertEqual(self.as_user(self.commenter).patch(url, {"comment": "x"}, format='json').status_code, 403)
        self.assertEqual(self.as_user(self.commenter).delete(url).status_code, 403)

    def test_delete(self):
        url = f'{ANNOTATIONS_URL}{self.commenters.id}/'
        for user, code in [(self.viewer, 403), (self.stranger, 404)]:
            with self.subTest(user=user.username):
                self.assertEqual(self.as_user(user).delete(url).status_code, code)
        # The document owner may delete anyone's annotation.
        self.assertEqual(self.as_user(self.owner).delete(url).status_code, 204)

    def test_viewer_demoted_from_commenter_cannot_edit_own(self):
        DocumentShare.objects.filter(user=self.commenter).update(role="viewer")
        r = self.as_user(self.commenter).patch(f'{ANNOTATIONS_URL}{self.commenters.id}/', {"comment": "x"}, format='json')
        self.assertEqual(r.status_code, 403)


class AnnotationKindsTestCase(TestCase):
    """The Phase 3 kinds: text markup, areas and text boxes, and kind changes between markups."""

    def setUp(self):
        self.user = User.objects.create_user(username='k', password='testpass123')
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)
        self.document = Document.objects.create(
            owner=self.user, title="Doc", page_count=2,
            file=SimpleUploadedFile("d.pdf", b"x", content_type="application/pdf"),
        )

    def post(self, **fields):
        data = {
            "client_id": str(uuid.uuid4()), "document": self.document.id, "kind": "highlight",
            "page_index": 0, "rects": [[0, 0, 10, 10]],
        }
        data.update(fields)
        return self.client.post(ANNOTATIONS_URL, data, format='json')

    def test_text_markup_kinds_quote_text(self):
        for kind in ("underline", "strikeout", "squiggly"):
            with self.subTest(kind=kind):
                r = self.post(kind=kind, text="quoted words", rects=[[0, 0, 10, 10], [0, 12, 8, 22]])
                self.assertEqual(r.status_code, status.HTTP_201_CREATED, r.data)
                self.assertEqual((r.data["kind"], r.data["text"]), (kind, "quoted words"))

    def test_area_is_one_box_without_a_quote(self):
        made = self.post(kind="area", rects=[[50, 60, 250, 200]], comment="Figure 2")
        self.assertEqual(made.status_code, status.HTTP_201_CREATED, made.data)
        for fields in ({"rects": [[0, 0, 1, 1], [2, 2, 3, 3]]}, {"text": "no quotes"}, {"font_size": 12}):
            with self.subTest(fields=fields):
                r = self.post(kind="area", **{"rects": [[0, 0, 10, 10]], **fields})
                self.assertEqual(r.status_code, status.HTTP_400_BAD_REQUEST, r.data)

    def test_freetext_has_its_text_and_font_size(self):
        made = self.post(kind="freetext", rects=[[72, 72, 252, 112]], comment="Typed on the page", font_size=14, color="#1C7ED6")
        self.assertEqual(made.status_code, status.HTTP_201_CREATED, made.data)
        self.assertEqual((made.data["comment"], made.data["font_size"]), ("Typed on the page", 14))
        for size in (1, 500):
            with self.subTest(size=size):
                self.assertEqual(self.post(kind="freetext", font_size=size).status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.post(kind="highlight", font_size=12).status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.post(kind="note", rects=[[0, 0, 1, 1], [2, 2, 3, 3]]).status_code, status.HTTP_400_BAD_REQUEST)
        resized = self.client.patch(f'{ANNOTATIONS_URL}{made.data["id"]}/', {"font_size": 18, "rects": [[72, 72, 300, 130]]}, format='json')
        self.assertEqual(resized.status_code, status.HTTP_200_OK, resized.data)
        self.assertEqual(resized.data["font_size"], 18)

    def test_text_markup_changes_into_another_markup(self):
        made = self.post(kind="highlight", text="quoted")
        url = f'{ANNOTATIONS_URL}{made.data["id"]}/'
        r = self.client.patch(url, {"kind": "squiggly"}, format='json')
        self.assertEqual(r.status_code, status.HTTP_200_OK, r.data)
        self.assertEqual(Annotation.objects.get(pk=made.data["id"]).kind, "squiggly")
        self.assertEqual(self.client.patch(url, {"kind": "note"}, format='json').status_code, status.HTTP_400_BAD_REQUEST)
        ink = self.post(kind="ink", ink=[{"points": [[0, 0], [5, 5]], "width": 2}])
        r = self.client.patch(f'{ANNOTATIONS_URL}{ink.data["id"]}/', {"kind": "ink_highlight"}, format='json')
        self.assertEqual(r.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(Annotation.objects.get(pk=ink.data["id"]).kind, "ink")


class AnnotationTagsTestCase(TestCase):
    """Tags: named on an annotation, private to its author, listed, renamed and deleted in tags/."""

    def setUp(self):
        self.owner = User.objects.create_user(username='owner', password='testpass123')
        self.commenter = User.objects.create_user(username='commenter', password='testpass123')
        self.viewer = User.objects.create_user(username='viewer', password='testpass123')
        self.stranger = User.objects.create_user(username='stranger', password='testpass123')
        self.document = Document.objects.create(
            owner=self.owner, title="Shared", page_count=1,
            file=SimpleUploadedFile("s.pdf", b"x", content_type="application/pdf"),
        )
        DocumentShare.objects.create(document=self.document, user=self.commenter, role="commenter", created_by=self.owner)
        DocumentShare.objects.create(document=self.document, user=self.viewer, role="viewer", created_by=self.owner)
        self.client = APIClient()

    def as_user(self, user):
        self.client.force_authenticate(user=user)
        return self.client

    def create(self, user, **fields):
        data = {
            "client_id": str(uuid.uuid4()), "document": self.document.id, "kind": "highlight",
            "page_index": 0, "rects": [[0, 0, 10, 10]],
        }
        data.update(fields)
        return self.as_user(user).post(ANNOTATIONS_URL, data, format='json')

    def test_create_with_tags_reuses_existing_ones_ignoring_case(self):
        first = self.create(self.owner, tags=["Methods", "  open   question "])
        self.assertEqual(first.status_code, status.HTTP_201_CREATED, first.data)
        self.assertEqual(first.data["tags"], ["Methods", "open question"])
        second = self.create(self.owner, tags=["methods", "METHODS", "new"])
        self.assertEqual(second.data["tags"], ["Methods", "new"])
        self.assertEqual(Tag.objects.filter(user=self.owner).count(), 3)

    def test_patch_replaces_tags_and_bumps_updated_at(self):
        made = self.create(self.owner, tags=["a", "b"])
        url = f'{ANNOTATIONS_URL}{made.data["id"]}/'
        r = self.client.patch(url, {"tags": ["b", "c"]}, format='json')
        self.assertEqual(r.status_code, status.HTTP_200_OK, r.data)
        self.assertEqual(sorted(r.data["tags"]), ["b", "c"])
        self.assertNotEqual(r.data["updated_at"], made.data["updated_at"])
        self.assertEqual(self.client.patch(url, {"tags": []}, format='json').data["tags"], [])

    def test_tag_validation(self):
        self.assertEqual(self.create(self.owner, tags=[""]).status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.create(self.owner, tags=["x" * 51]).status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.create(self.owner, tags=[f"t{i}" for i in range(21)]).status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.create(self.owner, tags="a,b").status_code, status.HTTP_400_BAD_REQUEST)

    def test_tags_belong_to_the_author_and_others_see_the_names(self):
        made = self.create(self.commenter, tags=["mine"])
        self.assertEqual(made.status_code, status.HTTP_201_CREATED, made.data)
        self.assertTrue(Tag.objects.filter(user=self.commenter, name="mine").exists())
        self.assertFalse(Tag.objects.filter(user=self.owner).exists())
        for user in (self.owner, self.viewer):
            with self.subTest(user=user.username):
                rows = self.as_user(user).get(ANNOTATIONS_URL, {"document_id": self.document.id}).data
                self.assertEqual(rows[0]["tags"], ["mine"])
        # Only the author edits an annotation, its tags included.
        url = f'{ANNOTATIONS_URL}{made.data["id"]}/'
        self.assertEqual(self.as_user(self.owner).patch(url, {"tags": ["x"]}, format='json').status_code, 403)
        self.assertEqual(self.as_user(self.viewer).patch(url, {"tags": ["x"]}, format='json').status_code, 403)
        self.assertEqual(self.as_user(self.stranger).patch(url, {"tags": ["x"]}, format='json').status_code, 404)

    def test_filter_by_tag(self):
        self.create(self.owner, tags=["Keep"])
        self.create(self.owner, tags=["other"])
        rows = self.as_user(self.owner).get(ANNOTATIONS_URL, {"document_id": self.document.id, "tag": "keep"}).data
        self.assertEqual([r["tags"] for r in rows], [["Keep"]])

    def test_tag_list_is_own_with_counts(self):
        self.create(self.owner, tags=["b", "A"])
        self.create(self.owner, tags=["A"])
        self.create(self.commenter, tags=["theirs"])
        r = self.as_user(self.owner).get('/api/v1/library/tags/')
        self.assertEqual(r.status_code, status.HTTP_200_OK)
        self.assertEqual([(t["name"], t["annotation_count"]) for t in r.data], [("A", 2), ("b", 1)])
        self.assertEqual(self.as_user(self.stranger).get('/api/v1/library/tags/').data, [])
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get('/api/v1/library/tags/').status_code, 401)

    def test_rename_and_delete_a_tag(self):
        made = self.create(self.owner, tags=["old", "keep"])
        tag = Tag.objects.get(user=self.owner, name="old")
        url = f'/api/v1/library/tags/{tag.id}/'
        self.assertEqual(self.as_user(self.owner).patch(url, {"name": "KEEP"}, format='json').status_code, 400)
        r = self.client.patch(url, {"name": "  renamed "}, format='json')
        self.assertEqual(r.status_code, status.HTTP_200_OK, r.data)
        self.assertEqual(r.data["name"], "renamed")
        row = self.client.get(ANNOTATIONS_URL, {"document_id": self.document.id}).data[0]
        self.assertEqual(sorted(row["tags"]), ["keep", "renamed"])
        self.assertNotEqual(row["updated_at"], made.data["updated_at"])
        # Someone else's tag doesn't exist for them.
        self.assertEqual(self.as_user(self.commenter).patch(url, {"name": "x"}, format='json').status_code, 404)
        self.assertEqual(self.client.delete(url).status_code, 404)
        self.assertEqual(self.as_user(self.owner).delete(url).status_code, 204)
        row = self.client.get(ANNOTATIONS_URL, {"document_id": self.document.id}).data[0]
        self.assertEqual(row["tags"], ["keep"])
        self.assertEqual(self.client.post('/api/v1/library/tags/', {"name": "x"}, format='json').status_code, 405)


class ColorLabelsTestCase(TestCase):
    """What each annotation colour means to a user (color-labels/)."""

    URL = '/api/v1/library/color-labels/'

    def setUp(self):
        self.alice = User.objects.create_user(username='alice', password='testpass123')
        self.bob = User.objects.create_user(username='bob', password='testpass123')
        self.client = APIClient()
        self.client.force_authenticate(user=self.alice)

    def labels(self):
        return {c["color"]: c["label"] for c in self.client.get(self.URL).data}

    def test_defaults(self):
        r = self.client.get(self.URL)
        self.assertEqual(r.status_code, status.HTTP_200_OK)
        self.assertEqual(r.data[0], {"color": "#FFD54F", "label": "Important", "default_label": "Important", "is_default": True})
        self.assertEqual(
            [c["label"] for c in r.data], ["Important", "Disagree", "Method", "Definition", "Follow up"],
        )

    def test_rename_and_reset(self):
        r = self.client.put(self.URL, {"color": "#51cf66", "label": "  Results "}, format='json')
        self.assertEqual(r.status_code, status.HTTP_200_OK, r.data)
        self.assertEqual(self.labels()["#51CF66"], "Results")
        self.client.put(self.URL, {"color": "#51CF66", "label": "Data"}, format='json')
        self.assertEqual(ColorLabel.objects.filter(user=self.alice).count(), 1)
        self.client.put(self.URL, {"color": "#51CF66", "label": ""}, format='json')
        self.assertEqual(self.labels()["#51CF66"], "Method")
        self.assertFalse(ColorLabel.objects.filter(user=self.alice).exists())

    def test_labels_are_per_user(self):
        self.client.put(self.URL, {"color": "#FFD54F", "label": "Key"}, format='json')
        self.client.force_authenticate(user=self.bob)
        self.assertEqual(self.labels()["#FFD54F"], "Important")

    def test_validation(self):
        for body in ({"color": "#123456", "label": "x"}, {"color": "#FFD54F", "label": "x" * 41}, {"label": "x"}, {"color": "#FFD54F"}):
            with self.subTest(body=body):
                r = self.client.put(self.URL, body, format='json')
                self.assertEqual(r.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertIn("detail", r.data)
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get(self.URL).status_code, 401)


class ReadingStateTestCase(TestCase):
    """GET/PUT documents/<id>/reading-state/: every reader keeps their own; strangers get nothing."""

    STATE = {"page_index": 3, "position_x": 0.1, "position_y": 0.42, "zoom": 1.25, "zoom_mode": "custom", "rotation": 90}

    def setUp(self):
        self.owner = User.objects.create_user(username='owner', password='testpass123')
        self.commenter = User.objects.create_user(username='commenter', password='testpass123')
        self.viewer = User.objects.create_user(username='viewer', password='testpass123')
        self.stranger = User.objects.create_user(username='stranger', password='testpass123')
        self.document = Document.objects.create(
            owner=self.owner, title="Shared", page_count=10,
            file=SimpleUploadedFile("s.pdf", b"x", content_type="application/pdf"),
        )
        DocumentShare.objects.create(document=self.document, user=self.commenter, role="commenter", created_by=self.owner)
        DocumentShare.objects.create(document=self.document, user=self.viewer, role="viewer", created_by=self.owner)
        self.url = f'/api/v1/library/documents/{self.document.id}/reading-state/'
        self.client = APIClient()

    def as_user(self, user):
        self.client.force_authenticate(user=user)
        return self.client

    def put(self, user, **changes):
        return self.as_user(user).put(self.url, {**self.STATE, **changes}, format='json')

    def test_nothing_saved_yet(self):
        r = self.as_user(self.owner).get(self.url)
        self.assertEqual(r.status_code, 204)

    def test_every_reader_saves_and_reads_their_own(self):
        for page, user in enumerate([self.owner, self.commenter, self.viewer]):
            with self.subTest(user=user.username):
                r = self.put(user, page_index=page)
                self.assertEqual(r.status_code, 200, r.data)
                r = self.as_user(user).get(self.url)
                self.assertEqual(r.status_code, 200)
                self.assertEqual(r.data["page_index"], page)
                self.assertEqual(r.data["zoom_mode"], "custom")
                self.assertEqual(r.data["rotation"], 90)
                self.assertAlmostEqual(r.data["position_y"], 0.42)
                self.assertIsNotNone(r.data["updated_at"])
        self.assertEqual(ReadingState.objects.filter(document=self.document).count(), 3)

    def test_put_updates_in_place(self):
        self.put(self.viewer)
        r = self.put(self.viewer, page_index=7, zoom_mode="fit-width", zoom=0.9, rotation=0)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(ReadingState.objects.filter(user=self.viewer).count(), 1)
        state = ReadingState.objects.get(user=self.viewer)
        self.assertEqual((state.page_index, state.zoom_mode, state.rotation), (7, "fit-width", 0))

    def test_stranger_gets_404(self):
        self.put(self.owner)
        self.assertEqual(self.as_user(self.stranger).get(self.url).status_code, 404)
        self.assertEqual(self.put(self.stranger).status_code, 404)
        self.assertFalse(ReadingState.objects.filter(user=self.stranger).exists())

    def test_anonymous_gets_401(self):
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get(self.url).status_code, 401)
        self.assertEqual(self.client.put(self.url, self.STATE, format='json').status_code, 401)

    def test_revoked_share_loses_access(self):
        self.put(self.viewer)
        DocumentShare.objects.filter(user=self.viewer).delete()
        self.assertEqual(self.as_user(self.viewer).get(self.url).status_code, 404)

    def test_validation(self):
        bad = [
            {"page_index": -1},
            {"page_index": 10},  # the document has 10 pages
            {"position_x": 1.5},
            {"position_y": -0.1},
            {"zoom": 0},
            {"zoom": 100},
            {"zoom_mode": "fit-all"},
            {"rotation": 45},
            {"zoom": "big"},
        ]
        for change in bad:
            with self.subTest(change=change):
                r = self.put(self.owner, **change)
                self.assertEqual(r.status_code, 400)
                self.assertIn("detail", r.data)
                self.assertIn("errors", r.data)
        r = self.as_user(self.owner).put(self.url, {"page_index": 1}, format='json')
        self.assertEqual(r.status_code, 400, "a partial body is refused")
        self.assertFalse(ReadingState.objects.exists())

    def test_unknown_page_count_accepts_any_page(self):
        Document.objects.filter(pk=self.document.pk).update(page_count=0)
        self.assertEqual(self.put(self.owner, page_index=500).status_code, 200)

    def test_non_finite_numbers_are_refused(self):
        body = '{"page_index": 0, "position_x": NaN, "position_y": 0, "zoom": 1, "zoom_mode": "custom", "rotation": 0}'
        r = self.as_user(self.owner).put(self.url, body, content_type='application/json')
        self.assertEqual(r.status_code, 400)

    def test_deleted_with_the_document(self):
        self.put(self.owner)
        self.document.delete()
        self.assertFalse(ReadingState.objects.exists())


def tiny_pdf(rotations=(0,), crop=None) -> bytes:
    """A blank Letter-size PDF with one page per rotation (optionally a CropBox on each)."""
    import io
    import pikepdf
    pdf = pikepdf.new()
    for rotation in rotations:
        pdf.add_blank_page(page_size=(612, 792))
        page = pdf.pages[-1]
        if rotation:
            page.obj.Rotate = rotation
        if crop:
            page.obj.CropBox = pikepdf.Array(crop)
    buffer = io.BytesIO()
    pdf.save(buffer)
    return buffer.getvalue()


class PageSpaceToPdfTestCase(TestCase):
    """Page space (top-left of the page as displayed, y down) to PDF user space."""

    def test_corners_for_each_rotation(self):
        from .services.pdf_export import page_point_to_pdf
        box = (10, 20, 622, 812)  # a 612 x 792 visible box offset by (10, 20)
        cases = {
            # rotation: {displayed point: PDF point}
            0: {(0, 0): (10, 812), (612, 792): (622, 20)},
            90: {(0, 0): (10, 20), (792, 612): (622, 812)},  # displayed 792 wide, 612 tall
            180: {(0, 0): (622, 20), (612, 792): (10, 812)},
            270: {(0, 0): (622, 812), (792, 612): (10, 20)},
        }
        for rotation, points in cases.items():
            for (x, y), expected in points.items():
                with self.subTest(rotation=rotation, point=(x, y)):
                    self.assertEqual(page_point_to_pdf(box, rotation, x, y), expected)


class PdfExportTestCase(TestCase):
    """Annotations are written as real, editable PDF annotations."""

    def export(self, annotations, pdf_bytes=None, **options):
        import io
        import os
        import tempfile
        import pikepdf
        from .services.pdf_export import export_pdf_with_annotations
        with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
            tmp.write(pdf_bytes or tiny_pdf())
        try:
            out = export_pdf_with_annotations(tmp.name, annotations, options)
        finally:
            os.remove(tmp.name)
        return pikepdf.open(io.BytesIO(out.getvalue()))

    def annotation(self, **fields):
        data = {
            "id": 1, "client_id": "0f0e8a52-1c55-4d0b-9a59-1d9a4a6e0d11", "kind": "highlight", "page_index": 0,
            "rects": [[72, 100, 300, 112], [72, 114, 200, 126]], "ink": [], "text": "quoted",
            "comment": "Important", "color": "#FF0000", "created_at": None, "updated_at": None,
            "user": {"username": "alice", "first_name": "Alice", "last_name": "Smith"},
        }
        data.update(fields)
        return data

    def annots(self, pdf, page=0):
        return list(pdf.pages[page].obj.get("/Annots", []))

    def test_highlight(self):
        pdf = self.export([self.annotation()])
        (highlight,) = self.annots(pdf)
        self.assertEqual(highlight.Subtype, "/Highlight")
        self.assertEqual(str(highlight.T), "Alice Smith")
        self.assertEqual(str(highlight.Contents), "Important")
        self.assertEqual(str(highlight.NM), "0f0e8a52-1c55-4d0b-9a59-1d9a4a6e0d11")
        self.assertEqual([float(v) for v in highlight.C], [1.0, 0.0, 0.0])
        # First line: upper-left, upper-right, lower-left, lower-right in PDF space (y up).
        self.assertEqual([float(v) for v in highlight.QuadPoints][:8], [72, 692, 300, 692, 72, 680, 300, 680])
        self.assertEqual(len(highlight.QuadPoints), 16)
        self.assertEqual([float(v) for v in highlight.Rect], [72, 666, 300, 692])
        self.assertIn("/N", highlight.AP)

    def test_ink_and_note(self):
        pdf = self.export([
            self.annotation(kind="ink", text="", comment="", rects=[[100, 100, 200, 150]],
                            ink=[{"points": [[100, 100], [150, 150], [200, 100]], "width": 3}]),
            self.annotation(kind="note", text="", comment="See section 2", rects=[[500, 40, 520, 60]]),
        ])
        ink, note, popup = self.annots(pdf)
        self.assertEqual(ink.Subtype, "/Ink")
        self.assertEqual([float(v) for v in ink.InkList[0]], [100, 692, 150, 642, 200, 692])
        self.assertEqual(float(ink.BS.W), 3)
        self.assertIn("/N", ink.AP)
        self.assertEqual(note.Subtype, "/Text")
        self.assertEqual(str(note.Contents), "See section 2")
        self.assertEqual([float(v) for v in note.Rect], [500, 732, 520, 752])
        self.assertEqual(popup.Subtype, "/Popup")
        self.assertEqual(note.Popup.objgen, popup.objgen)

    def test_highlighter_pen_is_multiplied_ink(self):
        pdf = self.export([
            self.annotation(kind="ink_highlight", text="", rects=[[100, 100, 200, 150]],
                            ink=[{"points": [[100, 120], [200, 120]], "width": 12}]),
        ])
        (pen,) = self.annots(pdf)
        self.assertEqual(pen.Subtype, "/Ink")
        self.assertEqual(pen.IT, "/InkHighlight")
        self.assertEqual(float(pen.BS.W), 12)
        appearance = pen.AP.N
        self.assertEqual(appearance.Resources.ExtGState.GS0.BM, "/Multiply")
        self.assertTrue(appearance.read_bytes().startswith(b"/GS0 gs"))

    def test_plain_ink_has_no_intent(self):
        pdf = self.export([
            self.annotation(kind="ink", text="", rects=[[100, 100, 200, 150]],
                            ink=[{"points": [[100, 120], [200, 120]], "width": 2}]),
        ])
        (ink,) = self.annots(pdf)
        self.assertNotIn("/IT", ink)

    def test_rotated_page_with_cropbox(self):
        pdf = self.export(
            [self.annotation(rects=[[0, 0, 100, 10]])],
            pdf_bytes=tiny_pdf(rotations=(90,), crop=[10, 20, 602, 772]),
        )
        (highlight,) = self.annots(pdf)
        # On a 90-degree page, displayed x runs up the page and displayed y runs right.
        self.assertEqual([float(v) for v in highlight.QuadPoints], [10, 20, 10, 120, 20, 20, 20, 120])

    def test_author_names_can_be_hidden(self):
        pdf = self.export([self.annotation()], show_author_names=False)
        self.assertEqual(str(self.annots(pdf)[0].T), "")

    def test_page_range_and_no_annotations(self):
        pdf = self.export(
            [self.annotation(page_index=1)], pdf_bytes=tiny_pdf(rotations=(0, 0, 0)),
            page_range={"mode": "custom", "pages": "2-3"}, include_annotations=False,
        )
        self.assertEqual(len(pdf.pages), 2)
        self.assertEqual(self.annots(pdf, 0), [])

    def test_unknown_kinds_are_skipped(self):
        pdf = self.export([self.annotation(kind="stamp")])
        self.assertEqual(self.annots(pdf), [])

    def test_underline_strikeout_and_squiggly(self):
        pdf = self.export([self.annotation(kind=k, client_id=f"id-{k}") for k in ("underline", "strikeout", "squiggly")])
        subtypes = [str(a.Subtype) for a in self.annots(pdf)]
        self.assertEqual(subtypes, ["/Underline", "/StrikeOut", "/Squiggly"])
        for annot in self.annots(pdf):
            with self.subTest(subtype=str(annot.Subtype)):
                self.assertEqual([float(v) for v in annot.QuadPoints][:8], [72, 692, 300, 692, 72, 680, 300, 680])
                self.assertEqual(str(annot.Contents), "Important")
                self.assertIn(b" S", annot.AP.N.read_bytes())
        # The underline sits near the bottom of each line, the strike-out across its middle.
        underline, strike, _ = self.annots(pdf)
        first_y = lambda a: float(a.AP.N.read_bytes().split(b" m")[0].split()[-1])  # noqa: E731
        self.assertLess(first_y(underline), 682)
        self.assertGreater(first_y(strike), 684)

    def test_area_is_a_square(self):
        pdf = self.export([self.annotation(kind="area", text="", comment="Figure 1", rects=[[100, 100, 300, 250]])])
        (square,) = self.annots(pdf)
        self.assertEqual(square.Subtype, "/Square")
        self.assertEqual([float(v) for v in square.Rect], [99, 541, 301, 693])
        self.assertEqual(float(square.BS.W), 2)
        self.assertEqual(str(square.Contents), "Figure 1")
        self.assertIn(b"re S", square.AP.N.read_bytes())

    def test_freetext(self):
        long_text = "A text box on the page that is long enough to wrap (twice) onto more lines \\ ok"
        pdf = self.export([self.annotation(
            kind="freetext", text="", comment=long_text, rects=[[72, 72, 252, 132]], font_size=10, color="#1C7ED6",
        )])
        (box,) = self.annots(pdf)
        self.assertEqual(box.Subtype, "/FreeText")
        self.assertEqual(str(box.Contents), long_text)
        self.assertEqual([float(v) for v in box.Rect], [72, 660, 252, 720])
        self.assertTrue(str(box.DA).startswith("/Helv 10 Tf"))
        appearance = box.AP.N
        self.assertEqual(appearance.Resources.Font.Helv.BaseFont, "/Helvetica")
        content = appearance.read_bytes()
        self.assertGreaterEqual(content.count(b"Tj"), 2)
        self.assertIn(b"\\(twice\\)", content)
        self.assertNotIn("/Rotate", box)

    def test_freetext_on_a_turned_page_reads_upright(self):
        pdf = self.export(
            [self.annotation(kind="freetext", text="", comment="Hi", rects=[[0, 0, 100, 20]])],
            pdf_bytes=tiny_pdf(rotations=(90,)),
        )
        (box,) = self.annots(pdf)
        self.assertEqual(int(box.Rotate), 90)
        self.assertEqual([float(v) for v in box.AP.N.Matrix], [0, 1, -1, 0, 0, 0])
        self.assertEqual([float(v) for v in box.Rect], [0, 0, 20, 100])

    def test_wrap_text(self):
        from .services.pdf_export import wrap_text
        self.assertEqual(wrap_text("one two three", 1000, 12), ["one two three"])
        self.assertEqual(wrap_text("a\nb", 1000, 12), ["a", "b"])
        lines = wrap_text("x" * 200, 50, 12)
        self.assertGreater(len(lines), 3)
        self.assertEqual("".join(lines), "x" * 200)

    def test_comment_thread_replies_use_irt_and_popup(self):
        from datetime import datetime, timezone as dt_tz
        t1 = datetime(2026, 11, 28, 10, 0, 0, tzinfo=dt_tz.utc)
        t2 = datetime(2026, 11, 28, 10, 5, 0, tzinfo=dt_tz.utc)
        t3 = datetime(2026, 11, 28, 10, 15, 0, tzinfo=dt_tz.utc)
        highlight = self.annotation(
            kind="highlight",
            client_id="hl-thread",
            comment="Initial thought",
            comments=[
                {
                    "id": 10,
                    "body": "Good catch!",
                    "created_at": t1,
                    "edited_at": None,
                    "user": {"username": "bob", "first_name": "Bob", "last_name": "Lee"},
                },
                {
                    "id": 11,
                    "body": "Edited follow-up",
                    "created_at": t2,
                    "edited_at": t3,
                    "user": {"username": "alice", "first_name": "Alice", "last_name": "Smith"},
                },
            ],
        )
        note = self.annotation(
            kind="note",
            client_id="note-thread",
            rects=[[500, 50, 520, 70]],
            text="",
            comment="Check figure",
            comments=[
                {
                    "id": 12,
                    "body": "Looks right.",
                    "created_at": t1,
                    "edited_at": None,
                    "user": {"username": "bob", "first_name": "", "last_name": ""},
                },
            ],
        )
        pdf = self.export([highlight, note])
        annots = self.annots(pdf)
        # highlight + its popup + 2 replies + note + its single popup + 1 reply = 7 annotations
        self.assertEqual(len(annots), 7)

        hl = next(a for a in annots if a.Subtype == "/Highlight")
        self.assertIn("/Popup", hl)
        self.assertEqual(hl.Popup.Subtype, "/Popup")
        self.assertEqual(hl.Popup.Parent, hl)

        hl_replies = [a for a in annots if a.Subtype == "/Text" and "/IRT" in a and a.IRT == hl]
        self.assertEqual(len(hl_replies), 2)
        self.assertEqual([str(r.Contents) for r in hl_replies], ["Good catch!", "Edited follow-up"])
        self.assertEqual([str(r.T) for r in hl_replies], ["Bob Lee", "Alice Smith"])
        self.assertTrue(all(r.RT == "/R" for r in hl_replies))
        self.assertEqual(str(hl_replies[0].NM), "hl-thread-reply-10")
        self.assertEqual(str(hl_replies[1].CreationDate), "D:20261128100500Z")
        self.assertEqual(str(hl_replies[1].M), "D:20261128101500Z")

        # Note already has a /Popup; replies attach without adding a second /Popup.
        note_ann = next(a for a in annots if a.Subtype == "/Text" and "/IRT" not in a)
        popups = [a for a in annots if a.Subtype == "/Popup"]
        self.assertEqual(len(popups), 2)
        note_replies = [a for a in annots if a.Subtype == "/Text" and "/IRT" in a and a.IRT == note_ann]
        self.assertEqual(len(note_replies), 1)
        self.assertEqual(str(note_replies[0].Contents), "Looks right.")
        self.assertEqual(str(note_replies[0].T), "bob")

        # show_author_names=False clears reply authors too.
        anon = self.export([highlight], show_author_names=False)
        anon_replies = [a for a in self.annots(anon) if "/IRT" in a]
        self.assertEqual([str(r.T) for r in anon_replies], ["", ""])


class ExportRequestTestCase(TestCase):
    def setUp(self):
        import shutil
        import tempfile
        from django.test import override_settings
        media = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, media, ignore_errors=True)
        media_override = override_settings(MEDIA_ROOT=media)
        media_override.enable()
        self.addCleanup(media_override.disable)
        self.owner = User.objects.create_user(username='owner', password='testpass123')
        self.viewer = User.objects.create_user(username='viewer', password='testpass123')
        self.stranger = User.objects.create_user(username='stranger', password='testpass123')
        self.document = Document.objects.create(
            owner=self.owner, title="Paper", page_count=1,
            file=SimpleUploadedFile("paper.pdf", tiny_pdf(), content_type="application/pdf"),
        )
        DocumentShare.objects.create(document=self.document, user=self.viewer, role="viewer", created_by=self.owner)
        make_annotation(self.document, self.owner, comment="mine")
        self.client = APIClient()

    def test_options_are_validated(self):
        from unittest import mock
        self.client.force_authenticate(user=self.owner)
        url = f'/api/v1/library/documents/{self.document.id}/export/'
        with mock.patch("library.tasks.export_pdf_with_annotations_task.delay") as delay:
            for body in [
                {"watermark": {"enabled": True, "position": "middle"}},
                {"watermark": {"text": "x" * 201}},
                {"annotation_filters": {"kinds": ["draw"]}},
                {"page_range": {"mode": "custom", "pages": "1; DROP"}},
            ]:
                with self.subTest(body=body):
                    r = self.client.post(url, body, format='json')
                    self.assertEqual(r.status_code, 400, r.data)
            delay.assert_not_called()
            delay.return_value.id = "task-1"
            r = self.client.post(
                url, {"annotation_filters": {"kinds": ["highlight"], "include_others": True}}, format='json'
            )
        self.assertEqual(r.status_code, 202, r.data)
        options = delay.call_args.args[2]
        self.assertEqual(options["annotation_filters"]["kinds"], ["highlight"])
        self.assertTrue(options["annotation_filters"]["include_own"])

    def test_task_lets_a_viewer_export_and_refuses_a_stranger(self):
        from .tasks import export_pdf_with_annotations_task
        options = {"annotation_filters": {"include_own": False, "include_others": True}}
        ok = export_pdf_with_annotations_task(self.document.id, self.viewer.id, dict(options))
        refused = export_pdf_with_annotations_task(self.document.id, self.stranger.id, dict(options))
        self.assertEqual(refused, {"success": False, "error": "Not permitted to export this document"})
        self.assertTrue(ok["success"], ok)
        self.assertEqual(ok["annotation_count"], 1)


from unittest import mock

from django.test import override_settings

from .models import AIConversation, WebClip
from .testing import (
    FakeLLM,
    LLM_CLIENT_TARGET as LLM_CLIENT,
    MockLLMMixin,
    make_pdf_bytes as _pdf_bytes,
    make_stream_chunks as _fake_stream_chunks,
    mock_llm,
    unit_vector as _vec,
)

CLIP_URL = "/api/v1/library/documents/clip_from_web/"
CHAT_URL = "/api/v1/library/ai-conversations/chat_with_content/"


def _fake_openai_client():
    """Backwards-compatible wrapper around the shared FakeLLM client."""
    client = FakeLLM().client
    client.embeddings.create.side_effect = None
    return client


def _parse_sse(streaming_response) -> list[tuple[str, dict]]:
    """Consume a StreamingHttpResponse of SSE frames into [(event_name, json_payload), ...]."""
    import json
    raw = b"".join(
        chunk.encode("utf-8") if isinstance(chunk, str) else chunk
        for chunk in streaming_response.streaming_content
    ).decode("utf-8")
    events = []
    for block in raw.strip().split("\n\n"):
        if not block.strip():
            continue
        event_name = "message"
        data_lines = []
        for line in block.splitlines():
            if line.startswith("event:"):
                event_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_lines.append(line.split(":", 1)[1].strip())
        events.append((event_name, json.loads("\n".join(data_lines))))
    return events


@override_settings(
    MAX_QUERY_CHARS=20, MAX_CHAT_CONTENT_CHARS=100, MAX_CLIP_CHARS=200,
    ENABLE_EMBEDDINGS=False, STT_API_KEY="test-key", LLM_API_KEY="test-key",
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


@override_settings(ENABLE_EMBEDDINGS=True, STT_API_KEY="test-key", LLM_API_KEY="test-key")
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

    def test_local_storage_path_becomes_absolute(self):
        # FileSystemStorage gives "/media/...": the web app runs on another origin in development.
        result = mock.MagicMock(state="SUCCESS", result={
            "success": True,
            "file_path": f"exports/{self.owner.id}/doc_annotated.pdf",
            "download_url": "/media/exports/doc_annotated.pdf",
        })
        with mock.patch("celery.result.AsyncResult", return_value=result):
            r = self.get_status(self.owner)
        self.assertEqual(r.data["download_url"], "http://testserver/media/exports/doc_annotated.pdf")

    def test_absolute_storage_url_is_kept(self):
        r = self.get_status(self.owner)
        self.assertEqual(r.data["download_url"], "https://files.example/exports/doc_annotated.pdf")


@override_settings(ENABLE_EMBEDDINGS=True, STT_API_KEY="test-key", LLM_API_KEY="test-key")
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
             {"side_effect": lambda texts, **kwargs: [_vec(0.1) for _ in texts]}),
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

    @override_settings(ENABLE_EMBEDDINGS=False, STT_API_KEY="", LLM_API_KEY="")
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
    STT_API_KEY="test-key", LLM_API_KEY="test-key", METADATA_CHARS_LIMIT=10, SUMMARY_CHARS_LIMIT=20, TERMS_CHARS_LIMIT=30,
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


@override_settings(STT_API_KEY="test-key", LLM_API_KEY="test-key", LLM_CHAT_MODEL="chat-model", EMBED_MODEL="embed-model", STT_MODEL="stt-model")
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

    @override_settings(EMBED_DIMENSIONS=2)
    def test_embed_keeps_input_order_and_reports_usage(self):
        response = mock.MagicMock()
        response.data = [mock.MagicMock(index=1, embedding=[0.0, 2.0]), mock.MagicMock(index=0, embedding=[1.0, 0.0])]
        response.usage.prompt_tokens = 7
        self.client.embeddings.create.return_value = response
        self.assertEqual(self.llm.embed(["a", "b"], purpose="query_embedding"), [[1.0, 0.0], [0.0, 1.0]])
        self.assertEqual(self.client.embeddings.create.call_args.kwargs["model"], "embed-model")
        [usage] = self.usages
        self.assertEqual((usage.kind, usage.input_tokens, usage.items), ("embed", 7, 2))

    def test_transcribe_reports_audio_seconds(self):
        self.client.audio.transcriptions.create.return_value = mock.MagicMock(
            text="hello",
            language="english",
            duration=3.5,
            segments=[{"text": "hello", "no_speech_prob": 0.05, "avg_logprob": -0.2}],
        )
        result = self.llm.transcribe(mock.MagicMock(), prompt="BERT")
        self.assertEqual((result.text, result.duration), ("hello", 3.5))
        self.assertEqual(len(result.segments), 1)
        self.assertEqual(result.segments[0].no_speech_prob, 0.05)
        kwargs = self.client.audio.transcriptions.create.call_args.kwargs
        self.assertEqual(
            (kwargs["model"], kwargs["prompt"], kwargs["temperature"], kwargs["response_format"]),
            ("stt-model", "BERT", 0, "verbose_json"),
        )
        self.assertEqual((self.usages[0].provider, self.usages[0].audio_seconds), ("groq", 3.5))

    def test_chat_stream_yields_deltas_and_reports_final_usage(self):
        fake = _fake_stream_chunks(["Hello", " ", "world"], model="chat-model-v2", prompt_tokens=25, completion_tokens=9)
        self.client.chat.completions.create.return_value = fake

        stream = self.llm.chat_stream([{"role": "user", "content": "hi"}], purpose="rag", user=self.user(), max_tokens=50)
        self.assertEqual(self.usages, [])  # usage not reported until stream finishes
        deltas = list(stream)

        self.assertEqual(deltas, ["Hello", " ", "world"])
        self.assertTrue(fake.closed)
        self.assertEqual(stream.result.text, "Hello world")
        self.assertEqual(stream.result.model, "chat-model-v2")
        self.assertEqual((stream.result.input_tokens, stream.result.output_tokens, stream.result.total_tokens), (25, 9, 34))
        kwargs = self.client.chat.completions.create.call_args.kwargs
        self.assertTrue(kwargs["stream"])
        self.assertEqual(kwargs["stream_options"], {"include_usage": True})
        [usage] = self.usages
        self.assertEqual(
            (usage.kind, usage.purpose, usage.model, usage.input_tokens, usage.output_tokens, usage.user_id),
            ("chat", "rag", "chat-model-v2", 25, 9, self.user().id),
        )

    def test_chat_stream_closes_on_error_and_reports_estimated_partial_usage(self):
        fake = _fake_stream_chunks(["Hi", "boom"], fail_after=1)
        self.client.chat.completions.create.return_value = fake

        stream = self.llm.chat_stream([{"role": "user", "content": "hi there"}], purpose="rag", user=self.user())
        with self.assertRaises(RuntimeError):
            list(stream)
        self.assertTrue(fake.closed)
        self.assertIsNone(stream.result)
        # The provider sent no usage chunk, but the call was paid for and counts against quotas.
        [usage] = self.usages
        self.assertTrue(usage.partial)
        self.assertEqual((usage.kind, usage.purpose, usage.user_id), ("chat", "rag", self.user().id))
        self.assertEqual((usage.input_tokens, usage.output_tokens), (2, 1))  # ~4 chars a token
        self.assertIsNone(usage.cost_usd)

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


@override_settings(STT_API_KEY="test-key", LLM_API_KEY="test-key", ENABLE_EMBEDDINGS=True)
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
        self.assertIn("[1] (page 1): close chunk", user)
        self.assertIn("[2] (page 4): far chunk", user)
        self.assertIn("User: q0\nAI: a0", user)
        self.assertNotIn("secret q", user)
        self.assertNotIn("selected this passage", user)
        self.assertTrue(user.rstrip().endswith("Cite them as [1], [2] and so on after each sentence or list item that uses them."))
        conv = AIConversation.objects.get(user=self.user, user_question="What?")
        self.assertEqual((conv.ai_model, conv.token_count), ("gpt-4o-mini", 42))

    def test_ask_ai_returns_and_stores_numbered_sources(self):
        r = self.client.post(
            "/api/v1/library/ai-conversations/ask_ai/", {"document_id": self.doc.id, "query": "What?"}, format="json"
        )
        self.assertEqual(r.status_code, 201)
        expected = [{"index": 1, "page": 1, "text": "close chunk"}, {"index": 2, "page": 4, "text": "far chunk"}]
        self.assertEqual(r.data["sources"], expected)
        self.assertEqual(AIConversation.objects.get(id=r.data["id"]).sources, expected)
        # The list endpoint (the viewer's history) carries them too.
        listed = self.client.get(f"/api/v1/library/ai-conversations/?document={self.doc.id}")
        rows = listed.data["results"] if isinstance(listed.data, dict) else listed.data
        self.assertEqual(rows[0]["sources"], expected)

    def test_source_excerpts_are_capped_at_a_word_boundary(self):
        from .services import rag
        long = "word " * 300
        text = rag.excerpt(long)
        self.assertLessEqual(len(text), rag.SOURCE_EXCERPT_CHARS)
        self.assertTrue(text.endswith("word…"))
        self.assertEqual(rag.excerpt("  a \n\n b  "), "a b")

    def test_ask_ai_quote_goes_into_prompt_and_cited_text(self):
        r = self.client.post(
            "/api/v1/library/ai-conversations/ask_ai/",
            {"document_id": self.doc.id, "query": "Explain this passage.", "quote": "  the quoted words  "},
            format="json",
        )
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.data["cited_text"], "the quoted words")
        user = self.sent_messages()[1]["content"]
        self.assertIn('selected this passage in the document and is asking about it:\n"""\nthe quoted words\n"""', user)
        self.assertIn("Current question: Explain this passage.", user)

    @override_settings(MAX_QUOTE_CHARS=10)
    def test_ask_ai_rejects_a_quote_over_the_limit(self):
        r = self.client.post(
            "/api/v1/library/ai-conversations/ask_ai/",
            {"document_id": self.doc.id, "query": "Why?", "quote": "x" * 11},
            format="json",
        )
        self.assertEqual(r.status_code, 400)
        self.assertIn("quote", r.data["errors"])
        self.llm_client.chat.completions.create.assert_not_called()

    def test_history_drops_old_citation_marks(self):
        AIConversation.objects.create(
            document=self.doc, user=self.user, user_question="q0", ai_response="It uses dropout [2]. And SGD [1, 3]."
        )
        self.client.post(
            "/api/v1/library/ai-conversations/ask_ai/", {"document_id": self.doc.id, "query": "What?"}, format="json"
        )
        user = self.sent_messages()[1]["content"]
        self.assertIn("AI: It uses dropout. And SGD.", user)

    def test_document_lists_key_terms(self):
        self.doc.technical_terms = {"all": [f"T{i}" for i in range(15)]}
        self.doc.save()
        r = self.client.get(f"/api/v1/library/documents/{self.doc.id}/")
        self.assertEqual(r.data["key_terms"], [f"T{i}" for i in range(10)])

    def test_document_key_terms_prefers_concepts_and_filters_legacy_authors(self):
        # Structured concepts omit author/org names while Whisper keeps them under "all"
        self.doc.author = "Jason Wei, Denny Zhou"
        self.doc.technical_terms = {
            "all": ["chain-of-thought", "GSM8K", "Jason Wei", "Google Research"],
            "concepts": ["chain-of-thought", "GSM8K"],
        }
        self.doc.suggested_questions = [
            "How does chain-of-thought prompting work?",
            "At what model scale do gains emerge?",
            "Which benchmarks improved most?",
            "What are the main limitations?",
            "Ignored fifth question?",
        ]
        self.doc.save()
        r = self.client.get(f"/api/v1/library/documents/{self.doc.id}/")
        self.assertEqual(r.data["key_terms"], ["chain-of-thought", "GSM8K"])
        self.assertEqual(r.data["suggested_questions"], self.doc.suggested_questions[:4])

        # Legacy documents without "concepts" still filter out exact author names
        self.doc.technical_terms = {"all": ["Jason Wei", "Denny Zhou", "PaLM", "GSM8K"]}
        self.doc.save()
        r = self.client.get(f"/api/v1/library/documents/{self.doc.id}/")
        self.assertEqual(r.data["key_terms"], ["PaLM", "GSM8K"])

    def test_ask_ai_stream_emits_sources_deltas_done_and_saves_once_finished(self):
        from .services import llm
        usages = []
        llm.register_usage_hook(usages.append)
        self.addCleanup(llm.unregister_usage_hook, usages.append)
        self.llm_client.chat.completions.create.return_value = _fake_stream_chunks(
            ["The paper ", "uses **attention** [1]."], prompt_tokens=40, completion_tokens=11
        )

        r = self.client.post(
            "/api/v1/library/ai-conversations/ask_ai/",
            {"document_id": self.doc.id, "query": "Explain?", "quote": "attention", "stream": True},
            format="json",
            HTTP_ACCEPT="application/json, text/event-stream",
        )
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r["Content-Type"].startswith("text/event-stream"))
        self.assertEqual(r["X-Accel-Buffering"], "no")
        # Not saved until the streaming generator is consumed.
        self.assertEqual(AIConversation.objects.filter(document=self.doc).count(), 0)

        events = _parse_sse(r)
        self.assertEqual([name for name, _ in events], ["sources", "delta", "delta", "done"])
        self.assertEqual(events[0][1]["sources"], [
            {"index": 1, "page": 1, "text": "close chunk"},
            {"index": 2, "page": 4, "text": "far chunk"},
        ])
        self.assertEqual(events[1][1]["text"], "The paper ")
        self.assertEqual(events[2][1]["text"], "uses **attention** [1].")
        saved = events[3][1]["conversation"]
        self.assertEqual(saved["ai_response"], "The paper uses **attention** [1].")
        self.assertEqual(saved["cited_text"], "attention")
        self.assertEqual(saved["token_count"], 51)
        conv = AIConversation.objects.get(id=saved["id"])
        self.assertEqual(conv.ai_response, "The paper uses **attention** [1].")
        self.assertEqual(conv.token_count, 51)
        self.assertEqual(len(usages), 1)
        self.assertEqual((usages[0].input_tokens, usages[0].output_tokens), (40, 11))

    def test_ask_ai_stream_accept_header_only_and_midstream_error_does_not_save_or_leak(self):
        self.llm_client.chat.completions.create.return_value = _fake_stream_chunks(["partial ", "boom"], fail_after=1)

        with self.assertLogs("library.views", level="ERROR"):
            r = self.client.post(
                "/api/v1/library/ai-conversations/ask_ai/",
                {"document_id": self.doc.id, "query": "Will this fail?"},
                format="json",
                HTTP_ACCEPT="text/event-stream",
            )
            self.assertEqual(r.status_code, 200)
            events = _parse_sse(r)

        self.assertEqual([name for name, _ in events], ["sources", "delta", "error"])
        self.assertNotIn("secret", events[2][1]["error"])
        self.assertEqual(AIConversation.objects.filter(document=self.doc).count(), 0)

    def test_ask_ai_page_number_uses_chunks_from_that_page_and_validates_bounds(self):
        self.doc.page_count = 4
        self.doc.save()

        r = self.client.post(
            "/api/v1/library/ai-conversations/ask_ai/",
            {"document_id": self.doc.id, "query": "Summarise page 4.", "page_number": 4},
            format="json",
        )
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.data["page_reference"], 4)
        self.assertEqual(r.data["sources"], [{"index": 1, "page": 4, "text": "far chunk"}])
        user_msg = self.sent_messages()[1]["content"]
        self.assertIn("[1] (page 4): far chunk", user_msg)
        self.assertNotIn("close chunk", user_msg)

        bad = self.client.post(
            "/api/v1/library/ai-conversations/ask_ai/",
            {"document_id": self.doc.id, "query": "Summarise page 9.", "page_number": 9},
            format="json",
        )
        self.assertEqual(bad.status_code, 400)
        self.assertIn("page_number", bad.data["error"])

    def test_ask_ai_prioritizes_matched_technical_terms_beyond_first_30(self):
        self.doc.technical_terms = {"all": [f"Term{i}" for i in range(40)] + ["ZebrafishNet"]}
        self.doc.save()

        r = self.client.post(
            "/api/v1/library/ai-conversations/ask_ai/",
            {"document_id": self.doc.id, "query": "Define ZebrafishNet.", "quote": "ZebrafishNet architecture"},
            format="json",
        )
        self.assertEqual(r.status_code, 201)
        system_msg = self.sent_messages()[0]["content"]
        self.assertIn("ZebrafishNet", system_msg)

    def test_hybrid_retrieval_anchors_short_quoted_term_and_prefers_quote_page(self):
        from .models import DocumentChunk
        # Add 5 semantically close distractors + 2 distant chunks containing "ad hoc" / "ad-hoc".
        for idx in range(5):
            DocumentChunk.objects.create(
                document=self.doc,
                chunk_index=10 + idx,
                page_number=0,
                text=f"generic introduction distractor {idx}",
                embedding=_vec(1.0, 0.0),
                token_count=5,
            )
        DocumentChunk.objects.create(
            document=self.doc,
            chunk_index=20,
            page_number=1,  # page 2
            text="Earlier work relied on ad-hoc rules.",
            embedding=_vec(0.0, 1.0),
            token_count=6,
        )
        DocumentChunk.objects.create(
            document=self.doc,
            chunk_index=21,
            page_number=4,  # page 5
            text="Our method avoids ad hoc heuristics completely.",
            embedding=_vec(0.0, 1.0),
            token_count=7,
        )

        r = self.client.post(
            "/api/v1/library/ai-conversations/ask_ai/",
            {
                "document_id": self.doc.id,
                "query": "Define “ad hoc” as used in this paper.",
                "quote": "ad hoc",
                "quote_page": 5,
            },
            format="json",
        )
        self.assertEqual(r.status_code, 201)
        # Source [1] must be the page 5 chunk where the reader selected "ad hoc",
        # and Source [2] the other hyphenated "ad-hoc" occurrence on page 2!
        self.assertEqual(r.data["sources"][0]["page"], 5)
        self.assertIn("ad hoc heuristics", r.data["sources"][0]["text"])
        self.assertEqual(r.data["sources"][1]["page"], 2)
        self.assertIn("ad-hoc rules", r.data["sources"][1]["text"])

    def test_hybrid_retrieval_falls_back_to_quote_page_and_boosts_lexical_terms_with_rrf(self):
        from .models import DocumentChunk
        for idx in range(6):
            DocumentChunk.objects.create(
                document=self.doc,
                chunk_index=30 + idx,
                page_number=0,
                text=f"generic background chunk {idx}",
                embedding=_vec(1.0, 0.0),
                token_count=4,
            )
        DocumentChunk.objects.create(
            document=self.doc,
            chunk_index=40,
            page_number=6,  # page 7
            text="Page seven explains the SLIDESPEECH benchmark metric in detail.",
            embedding=_vec(0.0, 1.0),
            token_count=9,
        )

        # 1. Even if a quote has OCR noise and doesn't match verbatim, quote_page anchors page 7.
        r_ocr = self.client.post(
            "/api/v1/library/ai-conversations/ask_ai/",
            {
                "document_id": self.doc.id,
                "query": "Explain this passage.",
                "quote": "garbled ocr text",
                "quote_page": 7,
            },
            format="json",
        )
        self.assertEqual(r_ocr.status_code, 201)
        self.assertEqual(r_ocr.data["sources"][0]["page"], 7)

        # 2. Without a quote, lexical FTS + RRF lifts the exact SLIDESPEECH match into top 5.
        r_lex = self.client.post(
            "/api/v1/library/ai-conversations/ask_ai/",
            {
                "document_id": self.doc.id,
                "query": "What is the SLIDESPEECH benchmark?",
            },
            format="json",
        )
        self.assertEqual(r_lex.status_code, 201)
        self.assertIn("SLIDESPEECH", " ".join(s["text"] for s in r_lex.data["sources"]))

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


@override_settings(
    LLM_API_KEY="test-key",
    ENABLE_OCR=True,
    OCR_STRATEGY="smart",
    OCR_MIN_CHARS_PER_PAGE=10,
    OCR_ENGINE="tesseract",
    OCR_JOBS=1,
    OCR_MAX_PAGES=60,
)
class ProcessDocumentOCRTestCase(TestCase):
    """process_document_task on an image-only PDF runs OCRmyPDF v17 (mocked) without Ghostscript."""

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
        import os
        from .services import llm
        from .tasks import process_document_task
        usages = []
        llm.register_usage_hook(usages.append)
        self.addCleanup(llm.unregister_usage_hook, usages.append)
        process_document_task(self.doc.id)
        self.doc.refresh_from_db()

        # AI and local OCR usage are attributed to the document's owner
        self.assertEqual({(u.purpose, u.user_id) for u in usages},
                         {("document_ocr", self.user.id), ("metadata", self.user.id), ("summary", self.user.id)})
        ocr_usage = next(u for u in usages if u.kind == "ocr")
        self.assertEqual(
            (ocr_usage.provider, ocr_usage.model, ocr_usage.pages, ocr_usage.cost_usd),
            ("local", "tesseract", 1, 0.0),
        )

        self.assertEqual(self.doc.processing_status, "completed")
        self.assertTrue(self.doc.was_ocr_processed)
        self.assertIn("Recognised text", self.doc.full_text)
        self.ocr.assert_called_once()
        in_path, out_path = self.ocr.call_args.args
        kw = self.ocr.call_args.kwargs
        self.assertTrue(kw.get("redo_ocr"))
        self.assertNotIn("deskew", kw)
        self.assertNotIn("pages", kw)
        self.assertEqual(kw.get("output_type"), "pdf")
        self.assertEqual(kw.get("rasterizer"), "pypdfium")
        self.assertEqual(kw.get("ocr_engine"), "tesseract")
        self.assertEqual(kw.get("jobs"), 1)
        self.assertTrue(kw.get("rotate_pages"))
        self.assertEqual(kw.get("optimize"), 1)
        self.assertEqual(kw.get("tesseract_timeout"), 300)
        self.assertFalse(kw.get("progress_bar"))
        self.assertFalse(os.path.exists(in_path))
        self.assertFalse(os.path.exists(out_path))

        # Stored under a fresh key with the original filename; the pre-OCR object is gone.
        self.assertNotEqual(self.doc.file.name, self.original_name)
        self.assertTrue(self.doc.file.name.endswith("__scan.pdf"))
        self.assertEqual(self.doc.file.name.count("__"), 1)
        self.assertFalse(self.doc.file.storage.exists(self.original_name))
        self.doc.file.storage.delete(self.doc.file.name)

    def test_falls_back_to_force_ocr(self):
        import os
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
        first_kw = self.ocr.call_args_list[0].kwargs
        second_kw = self.ocr.call_args_list[1].kwargs
        self.assertTrue(first_kw.get("redo_ocr"))
        self.assertNotIn("deskew", first_kw)
        self.assertTrue(second_kw.get("force_ocr"))
        self.assertTrue(second_kw.get("deskew"))
        for kw in (first_kw, second_kw):
            self.assertEqual(kw.get("output_type"), "pdf")
            self.assertEqual(kw.get("rasterizer"), "pypdfium")
            self.assertEqual(kw.get("jobs"), 1)
        in_path, out_path = self.ocr.call_args_list[1].args
        self.assertFalse(os.path.exists(in_path))
        self.assertFalse(os.path.exists(out_path))
        self.doc.file.storage.delete(self.doc.file.name)

    @override_settings(OCR_MAX_PAGES=2, OCR_JOBS=2)
    def test_ocr_max_pages_caps_pages_and_preserves_cap_on_fallback(self):
        from .services import llm
        from .tasks import process_document_task

        long_doc = Document.objects.create(
            owner=self.user, title="long_scan",
            file=SimpleUploadedFile(
                "long_scan.pdf",
                _pdf_bytes(pages=["", "", "", "", ""]),
                content_type="application/pdf",
            ),
        )
        self.addCleanup(lambda: long_doc.file.storage.delete(long_doc.file.name) if long_doc.file else None)

        def redo_fails_then_writes_5_pages(input_path, output_path, **kwargs):
            if kwargs.get("redo_ocr"):
                raise RuntimeError("redo failed")
            with open(output_path, "wb") as out:
                out.write(_pdf_bytes(pages=[self.OCR_TEXT, self.OCR_TEXT, "", "", ""]))

        self.ocr.side_effect = redo_fails_then_writes_5_pages

        usages = []
        llm.register_usage_hook(usages.append)
        self.addCleanup(llm.unregister_usage_hook, usages.append)

        with self.assertLogs("library.tasks", level="WARNING") as logs:
            process_document_task(long_doc.id)

        long_doc.refresh_from_db()
        self.assertEqual(long_doc.processing_status, "completed")
        self.assertTrue(long_doc.was_ocr_processed)
        self.assertEqual(long_doc.page_count, 5)
        self.assertEqual(self.ocr.call_count, 2)
        for call in self.ocr.call_args_list:
            self.assertEqual(call.kwargs.get("pages"), "1-2")
            self.assertEqual(call.kwargs.get("jobs"), 2)
            self.assertEqual(call.kwargs.get("output_type"), "pdf")
            self.assertEqual(call.kwargs.get("rasterizer"), "pypdfium")
        self.assertTrue(any("OCR_MAX_PAGES" in line for line in logs.output))
        ocr_usage = next(u for u in usages if u.kind == "ocr")
        self.assertEqual((ocr_usage.provider, ocr_usage.pages, ocr_usage.cost_usd), ("local", 2, 0.0))

    def test_temp_files_cleaned_up_when_all_ocr_modes_fail(self):
        import os
        from .services import llm
        from .tasks import run_ocr_and_overwrite

        seen_paths = []

        def always_fail(input_path, output_path, **kwargs):
            seen_paths.append((input_path, output_path))
            # Create a partial output file to verify cleanup removes it too.
            with open(output_path, "wb") as partial:
                partial.write(b"partial")
            raise RuntimeError("ocr exploded")

        self.ocr.side_effect = always_fail
        usages = []
        llm.register_usage_hook(usages.append)
        self.addCleanup(llm.unregister_usage_hook, usages.append)

        with self.assertLogs("library.tasks", level="ERROR"), self.assertRaises(RuntimeError):
            run_ocr_and_overwrite(self.doc, force=False, page_count=1)

        self.assertEqual(len(seen_paths), 2)
        for in_path, out_path in seen_paths:
            self.assertFalse(os.path.exists(in_path))
            self.assertFalse(os.path.exists(out_path))
        self.assertEqual([u for u in usages if u.kind == "ocr"], [])
        self.doc.file.storage.delete(self.doc.file.name)

    def test_should_run_ocr_skips_born_digital_and_respects_strategy(self):
        from .tasks import should_run_ocr, process_document_task

        # Smart strategy: born-digital skipped; sparse/empty/zero-page triggers OCR.
        self.assertEqual(should_run_ocr("A" * 50, 1)[0], False)
        self.assertEqual(should_run_ocr("short", 1)[0], True)
        self.assertEqual(should_run_ocr("   ", 2), (True, "no_text_found"))
        self.assertEqual(should_run_ocr("text", 0), (True, "no_pages_detected"))

        with override_settings(OCR_STRATEGY="never"):
            self.assertEqual(should_run_ocr("", 1), (False, "strategy_never"))
        with override_settings(OCR_STRATEGY="always"):
            self.assertEqual(should_run_ocr("A" * 500, 1), (True, "strategy_always"))

        # End-to-end skip check for born-digital PDF
        digital = Document.objects.create(
            owner=self.user, title="digital",
            file=SimpleUploadedFile(
                "digital.pdf",
                _pdf_bytes("Born digital research paper with plenty of selectable text."),
                content_type="application/pdf",
            ),
        )
        self.addCleanup(lambda: digital.file.storage.delete(digital.file.name))
        process_document_task(digital.id)
        digital.refresh_from_db()
        self.assertEqual(digital.processing_status, "completed")
        self.assertFalse(digital.was_ocr_processed)
        self.ocr.assert_not_called()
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


@override_settings(STT_API_KEY="", LLM_API_KEY="", ENABLE_OCR=False)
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
                    "client_id": str(uuid.uuid4()), "document": d.id, "kind": "highlight",
                    "page_index": 0, "text": "x", "rects": [[0, 0, 1, 1]],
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


@override_settings(MAX_QUERY_CHARS=20, ENABLE_EMBEDDINGS=True, STT_API_KEY="test-key", LLM_API_KEY="test-key", MAX_SEARCH_RESULTS=20, MAX_VOICE_MB=1)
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
            {
                "document_id": 1,
                "query": "q",
                "quote": "",
                "quote_page": None,
                "page_number": None,
                "include_history": True,
                "history_limit": 5,
                "include_library": False,
                "stream": False,
            },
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
        with mock.patch("library.services.voice_service.transcribe_audio", return_value=transcript) as transcribe:
            r = self.voice(audio=self.audio(), document_id=self.doc.id, current_page=3)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["transcript"], "hello")
        transcribe.assert_called_once()

    def test_voice_rejects_oversized_or_non_audio_before_ai_call(self):
        # Oversized audio (> 1 MB)
        oversized = SimpleUploadedFile("big.webm", b"x" * (1024 * 1024 + 1), content_type="audio/webm")
        self.assert_rejected(self.voice(audio=oversized, document_id=self.doc.id), "audio")

        # Non-audio file extension
        bad_ext = SimpleUploadedFile("paper.pdf", b"%PDF-1.4", content_type="audio/webm")
        self.assert_rejected(self.voice(audio=bad_ext, document_id=self.doc.id), "audio")

        # Non-audio MIME type
        bad_mime = SimpleUploadedFile("recording.webm", b"not audio", content_type="application/pdf")
        self.assert_rejected(self.voice(audio=bad_mime, document_id=self.doc.id), "audio")

        # Codec-parameterized browser MIME types pass validation
        transcript = {"text": "opus ok", "duration": 1.0, "language": "en"}
        opus_audio = SimpleUploadedFile("recording.webm", b"fake opus", content_type="audio/webm;codecs=opus")
        with mock.patch("library.services.voice_service.transcribe_audio", return_value=transcript):
            r = self.voice(audio=opus_audio, document_id=self.doc.id)
        self.assertEqual(r.status_code, 200, r.data)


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


class SeedE2ECommandTestCase(TestCase):
    """`manage.py seed_e2e`: the data the web end-to-end tests expect, local only."""

    def setUp(self):
        import tempfile
        self.media = tempfile.TemporaryDirectory()
        self.addCleanup(self.media.cleanup)
        media = override_settings(MEDIA_ROOT=self.media.name)
        media.enable()
        self.addCleanup(media.disable)

    def run_seed(self, debug=True):
        import io
        import json
        from django.core.management import call_command
        out = io.StringIO()
        with override_settings(DEBUG=debug):
            call_command("seed_e2e", "--password", "pw-for-tests", stdout=out)
        return json.loads(out.getvalue())

    @staticmethod
    def read(doc):
        # Closed again at once: Windows can't delete the temp folder while a file is open.
        with doc.file.open("rb") as f:
            return f.read()

    def test_refuses_without_debug(self):
        from django.core.management.base import CommandError
        with self.assertRaises(CommandError):
            self.run_seed(debug=False)
        self.assertFalse(get_user_model().objects.filter(username="e2e_owner").exists())

    def test_seeds_users_documents_shares_and_an_annotation(self):
        seeded = self.run_seed()
        owner = get_user_model().objects.get(username="e2e_owner")
        self.assertTrue(owner.check_password("pw-for-tests"))
        text = Document.objects.get(id=seeded["documents"]["text"])
        self.assertEqual((text.owner, text.page_count, text.processing_status), (owner, 2, "completed"))
        self.assertTrue(self.read(text).startswith(b"%PDF"))
        roles = dict(DocumentShare.objects.filter(document=text).values_list("user__username", "role"))
        self.assertEqual(roles, {"e2e_commenter": "commenter", "e2e_viewer": "viewer"})
        row = Annotation.objects.get(document=text)
        self.assertEqual((row.user.username, row.kind, str(row.client_id)),
                         ("e2e_commenter", "highlight", seeded["annotations"]["commenter_highlight"]))
        js = Document.objects.get(id=seeded["documents"]["js_payload"])
        self.assertIn(b"/JavaScript", self.read(js))

    def test_a_second_run_starts_over(self):
        first = self.run_seed()
        second = self.run_seed()
        self.assertFalse(Document.objects.filter(id=first["documents"]["text"]).exists())
        self.assertEqual(Document.objects.filter(owner__username="e2e_owner").count(), 7)
        self.assertEqual(Folder.objects.filter(owner__username="e2e_owner").count(), 2)
        self.assertEqual(Annotation.objects.filter(document_id=second["documents"]["text"]).count(), 1)

    def test_seeds_the_library_folders_and_papers(self):
        from .models import FolderShare, ReadingState
        seeded = self.run_seed()
        docs, folders = seeded["documents"], seeded["folders"]
        owner = get_user_model().objects.get(username="e2e_owner")
        commenter = get_user_model().objects.get(username="e2e_commenter")
        lab = Folder.objects.get(id=folders["lab"])
        sub = Folder.objects.get(id=folders["shared_subfolder"])
        self.assertEqual((lab.owner, lab.parent, sub.parent), (owner, None, lab))
        self.assertFalse(FolderShare.objects.filter(folder=lab).exists())
        self.assertEqual(list(FolderShare.objects.filter(folder=sub).values_list("user", "role")), [(commenter.id, "commenter")])
        self.assertEqual(Document.objects.get(id=docs["nested_shared"]).folder, lab)
        self.assertEqual(Document.objects.get(id=docs["in_subfolder"]).folder, sub)
        for key in ("nested_shared", "in_subfolder"):
            self.assertTrue(DocumentShare.objects.filter(document_id=docs[key], user=commenter).exists(), key)
        failed = Document.objects.get(id=docs["failed"])
        self.assertEqual(failed.processing_status, "failed")
        self.assertTrue(failed.processing_error)
        state = ReadingState.objects.get(user=owner)
        self.assertEqual((state.document_id, state.page_index), (docs["progress"], 2))
        self.assertEqual(Annotation.objects.filter(document_id=docs["progress"], user=owner).count(), 1)

        # As the commenter sees it: the private Lab folder never shows; what's inside it is at the root.
        client = APIClient()
        client.force_authenticate(commenter)
        index = client.get("/api/v1/library/index/").json()
        by_folder = {f["id"]: f for f in index["folders"]}
        by_doc = {d["id"]: d for d in index["documents"]}
        self.assertNotIn(lab.id, by_folder)
        self.assertIsNone(by_folder[sub.id]["parent"])
        self.assertIsNone(by_doc[docs["nested_shared"]]["folder"])
        self.assertEqual(by_doc[docs["in_subfolder"]]["folder"], sub.id)
        self.assertNotIn(docs["failed"], by_doc)

    def test_reading_document_has_an_outline_and_the_search_word(self):
        import io
        import pikepdf
        from pypdf import PdfReader
        from library.management.commands.seed_e2e import READING_PAGES, SEARCH_HITS, SEARCH_WORD
        seeded = self.run_seed()
        reading = Document.objects.get(id=seeded["documents"]["reading"])
        self.assertEqual(reading.page_count, READING_PAGES)
        data = self.read(reading)
        with pikepdf.open(io.BytesIO(data)) as pdf, pdf.open_outline() as outline:
            titles = [item.title for item in outline.root]
            self.assertEqual(titles, ["1 Introduction", "2 Methods", "3 Results", "4 Discussion"])
            self.assertEqual([c.title for c in outline.root[1].children], ["2.1 Data", "2.2 Model"])
            self.assertIsNotNone(outline.root[3].action, "Discussion goes through an /A GoTo")
        pages = PdfReader(io.BytesIO(data)).pages
        for number, page in enumerate(pages, start=1):
            with self.subTest(page=number):
                self.assertEqual(page.extract_text().count(SEARCH_WORD), len(SEARCH_HITS.get(number, ())))

    def test_reseeding_resets_reading_state(self):
        from .models import DocumentNote, ReadingState
        seeded = self.run_seed()
        owner = get_user_model().objects.get(username="e2e_owner")
        ReadingState.objects.create(user=owner, document_id=seeded["documents"]["reading"], page_index=4)
        DocumentNote.objects.create(
            user=owner, document_id=seeded["documents"]["reading"],
            content={"type": "doc", "content": []}, content_text="old note",
        )
        reseeded = self.run_seed()
        # Only the reading position the seed itself writes (on the progress paper) is left.
        self.assertEqual(
            list(ReadingState.objects.filter(user=owner).values_list("document_id", flat=True)),
            [reseeded["documents"]["progress"]],
        )
        self.assertFalse(DocumentNote.objects.filter(user=owner).exists())


class DocumentNoteTestCase(TestCase):
    """GET/PUT documents/<id>/note/: private per-user notebook with validation and size caps."""

    SAMPLE_DOC = {
        "type": "doc",
        "content": [
            {"type": "heading", "attrs": {"level": 2}, "content": [{"type": "text", "text": "Key takeaways"}]},
            {
                "type": "paragraph",
                "content": [
                    {"type": "text", "text": "See "},
                    {
                        "type": "text",
                        "text": "the paper",
                        "marks": [{"type": "link", "attrs": {"href": "https://example.org/paper"}}],
                    },
                    {"type": "text", "text": " for details."},
                ],
            },
            {
                "type": "annotationQuote",
                "attrs": {
                    "annotationId": "11111111-1111-1111-1111-111111111111",
                    "pageIndex": 2,
                    "rect": {"x": 72, "y": 100, "width": 200, "height": 14},
                    "kind": "highlight",
                    "color": "#FFD54F",
                    "quote": "Transformers scale cleanly.",
                    "comment": "Important claim",
                    "author": "Owner",
                },
            },
        ],
    }

    def setUp(self):
        self.owner = User.objects.create_user(username="note_owner", password="testpass123")
        self.commenter = User.objects.create_user(username="note_commenter", password="testpass123")
        self.viewer = User.objects.create_user(username="note_viewer", password="testpass123")
        self.stranger = User.objects.create_user(username="note_stranger", password="testpass123")
        self.document = Document.objects.create(
            owner=self.owner, title="Notebook paper", page_count=6,
            file=SimpleUploadedFile("n.pdf", b"%PDF-1.4", content_type="application/pdf"),
        )
        DocumentShare.objects.create(document=self.document, user=self.commenter, role="commenter", created_by=self.owner)
        DocumentShare.objects.create(document=self.document, user=self.viewer, role="viewer", created_by=self.owner)
        self.url = f"/api/v1/library/documents/{self.document.id}/note/"
        self.client = APIClient()

    def as_user(self, user):
        self.client.force_authenticate(user=user)
        return self.client

    def test_requires_authentication(self):
        r = self.client.get(self.url)
        self.assertEqual(r.status_code, 401)
        r = self.client.put(self.url, {"content": self.SAMPLE_DOC}, format="json")
        self.assertEqual(r.status_code, 401)

    def test_nothing_saved_yet_returns_204(self):
        for user in (self.owner, self.commenter, self.viewer):
            r = self.as_user(user).get(self.url)
            self.assertEqual(r.status_code, 204)

    def test_put_saves_and_extracts_plain_text(self):
        r = self.as_user(self.owner).put(self.url, {"content": self.SAMPLE_DOC}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["content"], self.SAMPLE_DOC)
        self.assertIn("Key takeaways", r.data["content_text"])
        self.assertIn("See the paper for details.", r.data["content_text"])
        self.assertIn("Transformers scale cleanly.", r.data["content_text"])
        self.assertIn("Important claim", r.data["content_text"])

        fetched = self.as_user(self.owner).get(self.url)
        self.assertEqual(fetched.status_code, 200)
        self.assertEqual(fetched.data["content"], self.SAMPLE_DOC)

    def test_put_updates_in_place_without_duplicates(self):
        from .models import DocumentNote
        self.as_user(self.owner).put(self.url, {"content": self.SAMPLE_DOC}, format="json")
        updated = {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Revised"}]}]}
        r = self.as_user(self.owner).put(self.url, {"content": updated}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["content_text"], "Revised")
        self.assertEqual(DocumentNote.objects.filter(user=self.owner, document=self.document).count(), 1)

    def test_private_per_user_across_all_roles(self):
        for user, word in ((self.owner, "owner-secret"), (self.commenter, "commenter-secret"), (self.viewer, "viewer-secret")):
            doc = {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": word}]}]}
            r = self.as_user(user).put(self.url, {"content": doc}, format="json")
            self.assertEqual(r.status_code, 200)

        for user, word in ((self.owner, "owner-secret"), (self.commenter, "commenter-secret"), (self.viewer, "viewer-secret")):
            r = self.as_user(user).get(self.url)
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.data["content_text"], word)

    def test_stranger_cannot_read_or_write(self):
        self.as_user(self.owner).put(self.url, {"content": self.SAMPLE_DOC}, format="json")
        self.assertEqual(self.as_user(self.stranger).get(self.url).status_code, 404)
        self.assertEqual(self.as_user(self.stranger).put(self.url, {"content": self.SAMPLE_DOC}, format="json").status_code, 404)

    def test_rejects_invalid_structure(self):
        bad_payloads = [
            {"content": "plain string"},
            {"content": {"type": "paragraph", "content": []}},
            {"content": {"type": "doc", "content": "not-a-list"}},
            {"content": {"type": "doc", "content": [{"type": ""}]}},
        ]
        for payload in bad_payloads:
            r = self.as_user(self.owner).put(self.url, payload, format="json")
            self.assertEqual(r.status_code, 400)
            self.assertIn("detail", r.data)

    def test_rejects_unsafe_link_protocols(self):
        for bad_href in ("javascript:alert(1)", "data:text/html,<script>", "vbscript:msgbox(1)"):
            doc = {
                "type": "doc",
                "content": [{
                    "type": "paragraph",
                    "content": [{
                        "type": "text",
                        "text": "click",
                        "marks": [{"type": "link", "attrs": {"href": bad_href}}],
                    }],
                }],
            }
            r = self.as_user(self.owner).put(self.url, {"content": doc}, format="json")
            self.assertEqual(r.status_code, 400, f"expected 400 for {bad_href}")

        ok_doc = {
            "type": "doc",
            "content": [{
                "type": "paragraph",
                "content": [{
                    "type": "text",
                    "text": "mail",
                    "marks": [{"type": "link", "attrs": {"href": "mailto:reader@example.org"}}],
                }],
            }],
        }
        self.assertEqual(self.as_user(self.owner).put(self.url, {"content": ok_doc}, format="json").status_code, 200)

    def test_rejects_excessive_nesting(self):
        node = {"type": "paragraph", "content": [{"type": "text", "text": "deep"}]}
        for _ in range(40):
            node = {"type": "blockquote", "content": [node]}
        r = self.as_user(self.owner).put(self.url, {"content": {"type": "doc", "content": [node]}}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_enforces_json_byte_and_text_caps(self):
        big_doc = {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "a" * 500}]}]}
        with override_settings(MAX_NOTE_JSON_BYTES=200):
            r = self.as_user(self.owner).put(self.url, {"content": big_doc}, format="json")
            self.assertEqual(r.status_code, 400)
            self.assertIn("too large", r.data["detail"])
        with override_settings(MAX_NOTE_TEXT_CHARS=100):
            r = self.as_user(self.owner).put(self.url, {"content": big_doc}, format="json")
            self.assertEqual(r.status_code, 400)
            self.assertIn("too long", r.data["detail"])


class AnnotationCommentsTestCase(TestCase):
    """
    AnnotationComment threads (`annotations/<id>/comments/`, `annotations/<id>/comments/<cid>/`)
    and thread resolution (`annotations/<id>/resolve/`), across every role, plus verification
    that the legacy human chat route (`chat-messages/`) is removed.
    """

    def setUp(self):
        self.owner = User.objects.create_user(username="c_owner", password="testpass123", first_name="Owner")
        self.commenter = User.objects.create_user(username="c_commenter", password="testpass123", first_name="Commenter")
        self.commenter2 = User.objects.create_user(username="c_commenter2", password="testpass123", first_name="Second")
        self.viewer = User.objects.create_user(username="c_viewer", password="testpass123", first_name="Viewer")
        self.stranger = User.objects.create_user(username="c_stranger", password="testpass123", first_name="Stranger")
        self.document = Document.objects.create(
            owner=self.owner, title="Comments paper", page_count=4,
            file=SimpleUploadedFile("c.pdf", b"%PDF-1.4", content_type="application/pdf"),
        )
        DocumentShare.objects.create(document=self.document, user=self.commenter, role="commenter", created_by=self.owner)
        DocumentShare.objects.create(document=self.document, user=self.commenter2, role="commenter", created_by=self.owner)
        DocumentShare.objects.create(document=self.document, user=self.viewer, role="viewer", created_by=self.owner)
        self.annotation = Annotation.objects.create(
            document=self.document,
            user=self.owner,
            client_id=uuid.uuid4(),
            kind="highlight",
            page_index=0,
            rects=[[72, 100, 300, 114]],
            text="key claim",
            comment="Needs verification",
            color="#FFD54F",
        )
        self.other_annotation = Annotation.objects.create(
            document=self.document,
            user=self.owner,
            client_id=uuid.uuid4(),
            kind="note",
            page_index=1,
            rects=[[72, 100, 92, 120]],
            comment="Other note",
            color="#4DABF7",
        )
        self.comments_url = f"/api/v1/library/annotations/{self.annotation.id}/comments/"
        self.resolve_url = f"/api/v1/library/annotations/{self.annotation.id}/resolve/"
        self.client = APIClient()

    def as_user(self, user):
        self.client.force_authenticate(user=user)
        return self.client

    def comment_url(self, comment_id: int) -> str:
        return f"{self.comments_url}{comment_id}/"

    def test_requires_authentication(self):
        self.assertEqual(self.client.get(self.comments_url).status_code, 401)
        self.assertEqual(self.client.post(self.comments_url, {"body": "hi"}, format="json").status_code, 401)
        self.assertEqual(self.client.post(self.resolve_url, {"resolved": True}, format="json").status_code, 401)

    def test_create_list_edit_delete_and_inline_annotation_serialization(self):
        # Owner and commenter post replies.
        r1 = self.as_user(self.commenter).post(self.comments_url, {"body": "  First reply  "}, format="json")
        self.assertEqual(r1.status_code, 201)
        self.assertEqual(r1.data["body"], "First reply")
        self.assertEqual(r1.data["user"]["username"], "c_commenter")
        self.assertIsNone(r1.data["edited_at"])

        r2 = self.as_user(self.owner).post(self.comments_url, {"body": "Second reply"}, format="json")
        self.assertEqual(r2.status_code, 201)

        # GET comments returns chronological order; viewer can read.
        listed = self.as_user(self.viewer).get(self.comments_url)
        self.assertEqual(listed.status_code, 200)
        self.assertEqual([c["body"] for c in listed.data], ["First reply", "Second reply"])

        # Annotation list includes comments inline plus resolved fields.
        anns = self.as_user(self.viewer).get(f"/api/v1/library/annotations/?document_id={self.document.id}")
        self.assertEqual(anns.status_code, 200)
        row = next(a for a in anns.data if a["id"] == self.annotation.id)
        self.assertIsNone(row["resolved_at"])
        self.assertIsNone(row["resolved_by"])
        self.assertEqual([c["body"] for c in row["comments"]], ["First reply", "Second reply"])

        # Author edits own reply -> sets edited_at.
        edited = self.as_user(self.commenter).patch(self.comment_url(r1.data["id"]), {"body": "Updated reply"}, format="json")
        self.assertEqual(edited.status_code, 200)
        self.assertEqual(edited.data["body"], "Updated reply")
        self.assertIsNotNone(edited.data["edited_at"])

        # Author deletes own reply.
        deleted = self.as_user(self.commenter).delete(self.comment_url(r1.data["id"]))
        self.assertEqual(deleted.status_code, 204)
        after = self.as_user(self.owner).get(self.comments_url)
        self.assertEqual([c["id"] for c in after.data], [r2.data["id"]])

    def test_roles_matrix_for_comments(self):
        c_owner = self.as_user(self.owner).post(self.comments_url, {"body": "Owner note"}, format="json").data
        c_comm = self.as_user(self.commenter).post(self.comments_url, {"body": "Commenter note"}, format="json").data

        # Viewer can read, cannot create / edit / delete.
        self.assertEqual(self.as_user(self.viewer).get(self.comments_url).status_code, 200)
        self.assertEqual(self.as_user(self.viewer).post(self.comments_url, {"body": "No"}, format="json").status_code, 403)
        self.assertEqual(self.as_user(self.viewer).patch(self.comment_url(c_comm["id"]), {"body": "No"}, format="json").status_code, 403)
        self.assertEqual(self.as_user(self.viewer).delete(self.comment_url(c_comm["id"])).status_code, 403)

        # Stranger gets 404 everywhere.
        self.assertEqual(self.as_user(self.stranger).get(self.comments_url).status_code, 404)
        self.assertEqual(self.as_user(self.stranger).post(self.comments_url, {"body": "No"}, format="json").status_code, 404)
        self.assertEqual(self.as_user(self.stranger).patch(self.comment_url(c_comm["id"]), {"body": "No"}, format="json").status_code, 404)
        self.assertEqual(self.as_user(self.stranger).delete(self.comment_url(c_comm["id"])).status_code, 404)

        # Another commenter cannot edit or delete someone else's reply.
        self.assertEqual(self.as_user(self.commenter2).patch(self.comment_url(c_comm["id"]), {"body": "Hack"}, format="json").status_code, 403)
        self.assertEqual(self.as_user(self.commenter2).delete(self.comment_url(c_comm["id"])).status_code, 403)

        # Document owner cannot edit someone else's reply, but CAN delete it.
        self.assertEqual(self.as_user(self.owner).patch(self.comment_url(c_comm["id"]), {"body": "Owner edit"}, format="json").status_code, 403)
        self.assertEqual(self.as_user(self.owner).delete(self.comment_url(c_comm["id"])).status_code, 204)

        # Commenter cannot delete owner's reply.
        self.assertEqual(self.as_user(self.commenter).delete(self.comment_url(c_owner["id"])).status_code, 403)

        # Downgraded commenter (now viewer) can no longer edit or delete their old reply.
        c_comm2 = self.as_user(self.commenter).post(self.comments_url, {"body": "Before downgrade"}, format="json").data
        DocumentShare.objects.filter(document=self.document, user=self.commenter).update(role="viewer")
        self.assertEqual(self.as_user(self.commenter).patch(self.comment_url(c_comm2["id"]), {"body": "After"}, format="json").status_code, 403)
        self.assertEqual(self.as_user(self.commenter).delete(self.comment_url(c_comm2["id"])).status_code, 403)

    def test_resolve_and_reopen_roles_and_validation(self):
        before_updated = self.annotation.updated_at

        # Viewer cannot resolve; stranger gets 404.
        self.assertEqual(self.as_user(self.viewer).post(self.resolve_url, {"resolved": True}, format="json").status_code, 403)
        self.assertEqual(self.as_user(self.stranger).post(self.resolve_url, {"resolved": True}, format="json").status_code, 404)

        # Commenter resolves thread.
        res = self.as_user(self.commenter).post(self.resolve_url, {"resolved": True}, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertIsNotNone(res.data["resolved_at"])
        self.assertEqual(res.data["resolved_by"]["username"], "c_commenter")
        self.annotation.refresh_from_db()
        self.assertEqual(self.annotation.updated_at, before_updated)

        # Owner reopens thread.
        reopen = self.as_user(self.owner).post(self.resolve_url, {"resolved": False}, format="json")
        self.assertEqual(reopen.status_code, 200)
        self.assertIsNone(reopen.data["resolved_at"])
        self.assertIsNone(reopen.data["resolved_by"])

        # Invalid resolved type -> 400.
        bad = self.as_user(self.owner).post(self.resolve_url, {"resolved": "maybe"}, format="json")
        self.assertEqual(bad.status_code, 400)
        self.assertIn("detail", bad.data)

    def test_comment_validation_and_scoping(self):
        # Blank / whitespace-only rejected.
        for bad_body in ("", "   \n\t  "):
            r = self.as_user(self.owner).post(self.comments_url, {"body": bad_body}, format="json")
            self.assertEqual(r.status_code, 400)
            self.assertIn("detail", r.data)

        # Max length enforced.
        with override_settings(MAX_ANNOTATION_COMMENT_CHARS=20):
            r = self.as_user(self.owner).post(self.comments_url, {"body": "x" * 21}, format="json")
            self.assertEqual(r.status_code, 400)
            self.assertIn("too long", r.data["detail"])

        # Missing body on PATCH rejected.
        c = self.as_user(self.owner).post(self.comments_url, {"body": "Valid"}, format="json").data
        self.assertEqual(self.as_user(self.owner).patch(self.comment_url(c["id"]), {}, format="json").status_code, 400)

        # Comment ID scoped to its annotation (cross-annotation access returns 404).
        other_url = f"/api/v1/library/annotations/{self.other_annotation.id}/comments/{c['id']}/"
        self.assertEqual(self.as_user(self.owner).delete(other_url).status_code, 404)

        # Deleting the annotation cascades to its comments.
        from .models import AnnotationComment
        self.assertEqual(AnnotationComment.objects.filter(annotation=self.annotation).count(), 1)
        self.annotation.delete()
        self.assertEqual(AnnotationComment.objects.filter(pk=c["id"]).count(), 0)

    def test_human_chat_endpoint_is_removed(self):
        r = self.as_user(self.owner).get("/api/v1/library/chat-messages/")
        self.assertEqual(r.status_code, 404)


@override_settings(STT_API_KEY="test-key", LLM_API_KEY="test-key")
class LLMFixtureAndNetworkGuardTestCase(TestCase):
    """Unmocked AI calls fail fast under PaperPalTestRunner; mock_llm/MockLLMMixin handle all wrappers."""

    def test_unmocked_llm_calls_are_blocked_by_test_runner(self):
        from .services import llm

        for call in (
            lambda: llm.chat([{"role": "user", "content": "hi"}], purpose="guard"),
            lambda: list(llm.chat_stream([{"role": "user", "content": "hi"}], purpose="guard")),
            lambda: llm.embed(["hello"], purpose="guard"),
            lambda: llm.transcribe(mock.MagicMock(), purpose="guard"),
        ):
            with self.subTest(call=call):
                with self.assertRaisesRegex(RuntimeError, "Unmocked AI client call blocked"):
                    call()

    def test_mock_llm_context_manager_mocks_all_wrappers_and_captures_usage(self):
        from .services import llm

        with mock_llm(chat_text="ok", transcript_text="spoken", transcript_duration=2.25) as fake:
            chat_res = llm.chat([{"role": "user", "content": "q"}], purpose="rag")
            self.assertEqual(chat_res.text, "ok")

            fake.set_stream(["a", "b"])
            stream = llm.chat_stream([{"role": "user", "content": "q"}], purpose="rag_stream")
            self.assertEqual(list(stream), ["a", "b"])

            vecs = llm.embed(["one", "two"], purpose="embed_test")
            self.assertEqual(len(vecs), 2)
            self.assertEqual(len(vecs[0]), EMBEDDING_DIMENSIONS)

            tr = llm.transcribe(mock.MagicMock(), purpose="voice_query")
            self.assertEqual((tr.text, tr.duration), ("spoken", 2.25))

            self.assertEqual([u.purpose for u in fake.usages], ["rag", "rag_stream", "embed_test", "voice_query"])


class PermissionsAndSharingTestCase(TestCase):
    """Role matrix (owner/commenter/viewer/stranger/anonymous) across documents, folders, and shares."""

    def setUp(self):
        from .models import DocumentShare, Folder, FolderShare, ProcessingStatus

        self.owner = User.objects.create_user(username="perm_owner", email="po@example.com", password="testpass123")
        self.commenter = User.objects.create_user(username="perm_comm", email="pc@example.com", password="testpass123")
        self.viewer = User.objects.create_user(username="perm_view", email="pv@example.com", password="testpass123")
        self.stranger = User.objects.create_user(username="perm_str", email="ps@example.com", password="testpass123")

        self.folder = Folder.objects.create(owner=self.owner, name="Research")
        self.sub = Folder.objects.create(owner=self.owner, name="Sub", parent=self.folder)
        self.doc = Document.objects.create(
            owner=self.owner,
            title="Paper",
            processing_status=ProcessingStatus.COMPLETED,
            file=SimpleUploadedFile("paper.pdf", _pdf_bytes("hello"), content_type="application/pdf"),
        )
        self.nested_doc = Document.objects.create(
            owner=self.owner,
            folder=self.sub,
            title="Nested",
            processing_status=ProcessingStatus.COMPLETED,
            file=SimpleUploadedFile("nested.pdf", _pdf_bytes("nested"), content_type="application/pdf"),
        )
        self.addCleanup(lambda: self.doc.file.storage.delete(self.doc.file.name))
        self.addCleanup(lambda: self.nested_doc.file.storage.delete(self.nested_doc.file.name))

        DocumentShare.objects.create(document=self.doc, user=self.commenter, role="commenter", created_by=self.owner)
        DocumentShare.objects.create(document=self.doc, user=self.viewer, role="viewer", created_by=self.owner)
        FolderShare.objects.create(folder=self.folder, user=self.viewer, role="viewer", created_by=self.owner)
        FolderShare.objects.create(folder=self.folder, user=self.commenter, role="commenter", created_by=self.owner)

    def client_for(self, user):
        c = APIClient()
        if user is not None:
            c.force_authenticate(user=user)
        return c

    def test_document_crud_and_list_matrix_across_roles(self):
        doc_url = f"/api/v1/library/documents/{self.doc.id}/"

        # Anonymous gets 401
        self.assertEqual(self.client_for(None).get(doc_url).status_code, 401)
        self.assertEqual(self.client_for(None).get("/api/v1/library/documents/").status_code, 401)

        # Stranger gets 404 on detail/annotations/PATCH/DELETE and sees nothing in list
        stranger_c = self.client_for(self.stranger)
        self.assertEqual(stranger_c.get(doc_url).status_code, 404)
        self.assertEqual(stranger_c.get(f"{doc_url}annotations/").status_code, 404)
        self.assertEqual(stranger_c.patch(doc_url, {"title": "Hacked"}, format="json").status_code, 404)
        self.assertEqual(stranger_c.delete(doc_url).status_code, 404)
        self.assertEqual(stranger_c.get("/api/v1/library/documents/?view=all").data, [])

        # Viewer & commenter can GET detail & annotations, see it in shared-with-me/all (not home),
        # and cannot PATCH or DELETE.
        for user, expected_role in ((self.viewer, "viewer"), (self.commenter, "commenter")):
            c = self.client_for(user)
            detail = c.get(doc_url)
            self.assertEqual(detail.status_code, 200)
            self.assertEqual(detail.data["my_role"], expected_role)
            self.assertEqual(c.get(f"{doc_url}annotations/").status_code, 200)
            self.assertEqual([d["id"] for d in c.get("/api/v1/library/documents/").data], [])
            self.assertEqual(
                [d["id"] for d in c.get("/api/v1/library/documents/?view=shared-with-me").data],
                [self.doc.id],
            )
            self.assertIn(self.doc.id, [d["id"] for d in c.get("/api/v1/library/documents/?view=all").data])
            self.assertEqual(c.patch(doc_url, {"title": "Nope"}, format="json").status_code, 403)
            self.assertEqual(c.delete(doc_url).status_code, 403)

        # Owner can GET (my_role="owner"), PATCH, and DELETE
        owner_c = self.client_for(self.owner)
        self.assertEqual(owner_c.get(doc_url).data["my_role"], "owner")
        self.assertEqual(owner_c.patch(doc_url, {"title": "Renamed"}, format="json").status_code, 200)
        self.assertEqual(owner_c.delete(doc_url).status_code, 204)

    def test_folder_crud_and_list_matrix_across_roles(self):
        url = f"/api/v1/library/folders/{self.folder.id}/"

        self.assertEqual(self.client_for(None).get(url).status_code, 401)
        stranger_c = self.client_for(self.stranger)
        self.assertEqual(stranger_c.get(url).status_code, 404)
        self.assertEqual(stranger_c.patch(url, {"name": "X"}, format="json").status_code, 404)
        self.assertEqual(stranger_c.delete(url).status_code, 404)

        for user in (self.viewer, self.commenter):
            c = self.client_for(user)
            self.assertEqual(c.get(url).status_code, 200)
            self.assertEqual([f["id"] for f in c.get("/api/v1/library/folders/?view=home").data], [])
            self.assertIn(self.folder.id, [f["id"] for f in c.get("/api/v1/library/folders/?view=shared-with-me").data])
            self.assertEqual(c.patch(url, {"name": "Nope"}, format="json").status_code, 403)
            self.assertEqual(c.delete(url).status_code, 403)

        owner_c = self.client_for(self.owner)
        self.assertEqual(owner_c.patch(url, {"name": "Renamed"}, format="json").status_code, 200)

    def test_only_owner_can_create_document_or_folder_shares(self):
        for actor in (self.commenter, self.viewer, self.stranger):
            c = self.client_for(actor)
            r_doc = c.post(
                "/api/v1/library/document-shares/",
                {"document": self.doc.id, "user_id": self.stranger.id, "role": "viewer"},
                format="json",
            )
            r_folder = c.post(
                "/api/v1/library/folder-shares/",
                {"folder": self.folder.id, "user_id": self.stranger.id, "role": "viewer"},
                format="json",
            )
            self.assertEqual(r_doc.status_code, 403)
            self.assertEqual(r_folder.status_code, 403)

    def test_folder_share_cascades_create_and_delete(self):
        from .models import DocumentShare, FolderShare

        owner_c = self.client_for(self.owner)
        created = owner_c.post(
            "/api/v1/library/folder-shares/",
            {"folder": self.folder.id, "user_id": self.stranger.id, "role": "commenter"},
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.data)
        self.assertTrue(FolderShare.objects.filter(folder=self.sub, user=self.stranger, role="commenter").exists())
        self.assertTrue(DocumentShare.objects.filter(document=self.nested_doc, user=self.stranger, role="commenter").exists())

        deleted = owner_c.delete(f"/api/v1/library/folder-shares/{created.data['id']}/")
        self.assertEqual(deleted.status_code, 204)
        self.assertFalse(FolderShare.objects.filter(folder=self.sub, user=self.stranger).exists())
        self.assertFalse(DocumentShare.objects.filter(document=self.nested_doc, user=self.stranger).exists())

    def test_document_share_auto_shares_ancestors_and_cleans_up_on_revoke(self):
        from .models import FolderShare

        owner_c = self.client_for(self.owner)
        created = owner_c.post(
            "/api/v1/library/document-shares/",
            {"document": self.nested_doc.id, "user_id": self.stranger.id, "role": "viewer"},
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.data)
        self.assertTrue(FolderShare.objects.filter(folder=self.sub, user=self.stranger).exists())
        self.assertTrue(FolderShare.objects.filter(folder=self.folder, user=self.stranger).exists())

        # Revoking the only shared doc cleans up ancestor folder shares too.
        self.assertEqual(owner_c.delete(f"/api/v1/library/document-shares/{created.data['id']}/").status_code, 204)
        self.assertFalse(FolderShare.objects.filter(folder=self.sub, user=self.stranger).exists())
        self.assertFalse(FolderShare.objects.filter(folder=self.folder, user=self.stranger).exists())

    def test_remove_my_access_and_share_listings(self):
        from .models import DocumentShare, FolderShare

        # Stranger cannot remove non-existent access and sees empty share lists.
        stranger_c = self.client_for(self.stranger)
        self.assertEqual(
            stranger_c.delete(f"/api/v1/library/document-shares/document/{self.doc.id}/remove-my-access/").status_code,
            404,
        )
        self.assertEqual(
            stranger_c.delete(f"/api/v1/library/folder-shares/folder/{self.folder.id}/remove-my-access/").status_code,
            404,
        )
        self.assertEqual(stranger_c.get(f"/api/v1/library/document-shares/?document={self.doc.id}").data, [])
        self.assertEqual(stranger_c.get(f"/api/v1/library/folder-shares/?folder={self.folder.id}").data, [])
        self.assertEqual(
            stranger_c.get(f"/api/v1/library/folder-shares/folder/{self.folder.id}/all-shares/").status_code,
            403,
        )

        # SharedWithMeView & SharedByMeView
        swm = self.client_for(self.viewer).get("/api/v1/library/shared/with-me/")
        self.assertEqual(swm.status_code, 200)
        self.assertEqual([d["id"] for d in swm.data["documents"]], [self.doc.id])
        self.assertEqual(swm.data["documents"][0]["share_info"]["role"], "viewer")
        self.assertEqual([f["id"] for f in swm.data["folders"]], [self.folder.id])

        sbm = self.client_for(self.owner).get("/api/v1/library/shared/by-me/")
        self.assertEqual(sbm.status_code, 200)
        self.assertEqual(len(sbm.data["document_shares"]), 2)
        self.assertEqual(len(sbm.data["folder_shares"]), 2)

        # Viewer sees all-shares forbidden; owner sees it.
        self.assertEqual(
            self.client_for(self.viewer).get(f"/api/v1/library/folder-shares/folder/{self.folder.id}/all-shares/").status_code,
            403,
        )
        all_sh = self.client_for(self.owner).get(f"/api/v1/library/folder-shares/folder/{self.folder.id}/all-shares/")
        self.assertEqual(all_sh.status_code, 200)
        self.assertEqual(all_sh.data["total_folder_shares"], 2)

        # Viewer removes own access from document and folder.
        viewer_c = self.client_for(self.viewer)
        self.assertEqual(
            viewer_c.delete(f"/api/v1/library/document-shares/document/{self.doc.id}/remove-my-access/").status_code,
            204,
        )
        self.assertFalse(DocumentShare.objects.filter(document=self.doc, user=self.viewer).exists())
        self.assertEqual(
            viewer_c.delete(f"/api/v1/library/folder-shares/folder/{self.folder.id}/remove-my-access/").status_code,
            204,
        )
        self.assertFalse(FolderShare.objects.filter(folder=self.folder, user=self.viewer).exists())


class UploadValidationTestCase(TestCase):
    """Single and bulk document upload validation, folder ownership checks, and task queueing."""

    def setUp(self):
        from .models import Folder, FolderShare

        self.owner = User.objects.create_user(username="up_owner", password="testpass123")
        self.other = User.objects.create_user(username="up_other", password="testpass123")
        self.owner_folder = Folder.objects.create(owner=self.owner, name="Owned")
        self.other_folder = Folder.objects.create(owner=self.other, name="OtherFolder")
        # Even when shared as commenter, a non-owner cannot upload into someone else's folder.
        FolderShare.objects.create(folder=self.other_folder, user=self.owner, role="commenter", created_by=self.other)
        self.client = APIClient()
        self.client.force_authenticate(user=self.owner)

    def test_single_upload_validation_and_task_queueing(self):
        # Anonymous gets 401
        anon = APIClient()
        self.assertEqual(anon.post("/api/v1/library/documents/", {"title": "NoAuth"}).status_code, 401)

        with mock.patch("library.tasks.process_document_task.delay", return_value=mock.MagicMock(id="t-1")) as delay:
            # Missing file -> 400
            r_missing = self.client.post("/api/v1/library/documents/", {"title": "MissingFile"}, format="multipart")
            self.assertEqual(r_missing.status_code, 400)
            delay.assert_not_called()

            # Uploading into another user's folder (even shared) -> 400
            r_bad_folder = self.client.post(
                "/api/v1/library/documents/",
                {
                    "title": "BadFolder",
                    "folder": self.other_folder.id,
                    "file": SimpleUploadedFile("a.pdf", _pdf_bytes("ok"), content_type="application/pdf"),
                },
                format="multipart",
            )
            self.assertEqual(r_bad_folder.status_code, 400)
            self.assertIn("folder", r_bad_folder.data)
            delay.assert_not_called()

            # Valid upload into own folder -> 201 and queues processing
            r_ok = self.client.post(
                "/api/v1/library/documents/",
                {
                    "title": "GoodDoc",
                    "folder": self.owner_folder.id,
                    "file": SimpleUploadedFile("good.pdf", _pdf_bytes("hello"), content_type="application/pdf"),
                },
                format="multipart",
            )
            self.assertEqual(r_ok.status_code, 201, r_ok.data)
            doc = Document.objects.get(id=r_ok.data["id"])
            self.addCleanup(lambda: doc.file.storage.delete(doc.file.name))
            delay.assert_called_once_with(doc.id)
            self.assertEqual(doc.celery_task_id, "t-1")
            self.assertEqual(doc.owner_id, self.owner.id)
            self.assertEqual(doc.folder_id, self.owner_folder.id)

    def test_bulk_upload_validation_limits_and_path_sanitization(self):
        from .models import Folder

        url = "/api/v1/library/documents/bulk_upload/"
        with mock.patch("library.tasks.process_document_task.delay", return_value=mock.MagicMock(id="bt-1")) as delay:
            # Empty files -> 400
            self.assertEqual(self.client.post(url, {}, format="multipart").status_code, 400)

            # Non-existent root_folder_id -> 400
            r_nf = self.client.post(
                url,
                {
                    "files": [SimpleUploadedFile("a.pdf", b"%PDF", content_type="application/pdf")],
                    "root_folder_id": "999999",
                },
                format="multipart",
            )
            self.assertEqual(r_nf.status_code, 400)

            # Someone else's (even shared) root_folder_id -> 403
            r_forb = self.client.post(
                url,
                {
                    "files": [SimpleUploadedFile("a.pdf", b"%PDF", content_type="application/pdf")],
                    "root_folder_id": str(self.other_folder.id),
                },
                format="multipart",
            )
            self.assertEqual(r_forb.status_code, 403)

            # All non-PDF files -> 400 with skipped list
            r_nonpdf = self.client.post(
                url,
                {
                    "files": [SimpleUploadedFile("readme.txt", b"hi", content_type="text/plain")],
                    "paths": ["readme.txt"],
                    "root_folder_id": "null",
                },
                format="multipart",
            )
            self.assertEqual(r_nonpdf.status_code, 400)
            self.assertEqual(r_nonpdf.data["skipped"], [{"name": "readme.txt", "reason": "Not a PDF"}])

            # Over MAX_BULK_FILES (20) files -> 400
            too_many = [
                SimpleUploadedFile(f"f{i}.pdf", b"%PDF", content_type="application/pdf")
                for i in range(21)
            ]
            r_many = self.client.post(url, {"files": too_many, "root_folder_id": "null"}, format="multipart")
            self.assertEqual(r_many.status_code, 400)
            self.assertIn("20", r_many.data["detail"])
            delay.assert_not_called()

            # Path traversal segments ("..", ".") are ignored cleanly
            r_trav = self.client.post(
                url,
                {
                    "files": [SimpleUploadedFile("safe.pdf", b"%PDF", content_type="application/pdf")],
                    "paths": ["../.././SafeDir/safe.pdf"],
                    "root_folder_id": "null",
                },
                format="multipart",
            )
            self.assertEqual(r_trav.status_code, 201, r_trav.data)
            doc = Document.objects.get(id=r_trav.data["created"][0]["id"])
            self.addCleanup(lambda: doc.file.storage.delete(doc.file.name))
            self.assertEqual(doc.folder.name, "SafeDir")
            self.assertFalse(Folder.objects.filter(name__in=[".", ".."]).exists())


class ProcessingStatusTestCase(TestCase):
    """processing_status polling, list filtering of incomplete docs, and cancel_processing rules."""

    def setUp(self):
        from django.utils import timezone
        from .models import DocumentShare, ProcessingStatus

        self.owner = User.objects.create_user(username="ps_owner", password="testpass123")
        self.commenter = User.objects.create_user(username="ps_comm", password="testpass123")
        self.viewer = User.objects.create_user(username="ps_view", password="testpass123")
        self.stranger = User.objects.create_user(username="ps_str", password="testpass123")

        self.pending_doc = Document.objects.create(
            owner=self.owner,
            title="PendingDoc",
            processing_status=ProcessingStatus.EXTRACTING_TEXT,
            processing_progress=20,
            celery_task_id="celery-pending-1",
            file=SimpleUploadedFile("p.pdf", _pdf_bytes("p"), content_type="application/pdf"),
        )
        self.done_doc = Document.objects.create(
            owner=self.owner,
            title="DoneDoc",
            processing_status=ProcessingStatus.COMPLETED,
            processing_progress=100,
            processed_at=timezone.now(),
            file=SimpleUploadedFile("d.pdf", _pdf_bytes("d"), content_type="application/pdf"),
        )
        self.failed_doc = Document.objects.create(
            owner=self.owner,
            title="FailedDoc",
            processing_status=ProcessingStatus.FAILED,
            processing_progress=40,
            processing_error="Processing failed.",
            file=SimpleUploadedFile("f.pdf", _pdf_bytes("f"), content_type="application/pdf"),
        )
        for doc in (self.pending_doc, self.done_doc, self.failed_doc):
            self.addCleanup(lambda d=doc: d.file.storage.delete(d.file.name))
            DocumentShare.objects.create(document=doc, user=self.commenter, role="commenter", created_by=self.owner)
            DocumentShare.objects.create(document=doc, user=self.viewer, role="viewer", created_by=self.owner)

    def client_for(self, user):
        c = APIClient()
        if user is not None:
            c.force_authenticate(user=user)
        return c

    def test_processing_status_payload_and_list_filters_incomplete_documents(self):
        owner_c = self.client_for(self.owner)

        # List view only shows COMPLETED documents
        listed_ids = [d["id"] for d in owner_c.get("/api/v1/library/documents/").data]
        self.assertEqual(listed_ids, [self.done_doc.id])

        # processing_status returns exact state for pending, completed, and failed docs
        from .models import ProcessingStatus
        r_pend = owner_c.get(f"/api/v1/library/documents/{self.pending_doc.id}/processing_status/")
        self.assertEqual(r_pend.status_code, 200)
        self.assertEqual(r_pend.data["status"], ProcessingStatus.EXTRACTING_TEXT)
        self.assertEqual(r_pend.data["progress"], 20)
        self.assertFalse(r_pend.data["completed"])
        self.assertIsNone(r_pend.data["processed_at"])

        r_done = owner_c.get(f"/api/v1/library/documents/{self.done_doc.id}/processing_status/")
        self.assertEqual(r_done.status_code, 200)
        self.assertTrue(r_done.data["completed"])
        self.assertEqual(r_done.data["progress"], 100)
        self.assertIsNotNone(r_done.data["processed_at"])

        r_fail = owner_c.get(f"/api/v1/library/documents/{self.failed_doc.id}/processing_status/")
        self.assertEqual(r_fail.status_code, 200)
        self.assertEqual(r_fail.data["status"], "failed")
        self.assertEqual(r_fail.data["error"], "Processing failed.")
        self.assertFalse(r_fail.data["completed"])

    def test_processing_status_permissions(self):
        url = f"/api/v1/library/documents/{self.pending_doc.id}/processing_status/"
        self.assertEqual(self.client_for(None).get(url).status_code, 401)
        self.assertEqual(self.client_for(self.stranger).get(url).status_code, 404)
        for user in (self.owner, self.commenter, self.viewer):
            self.assertEqual(self.client_for(user).get(url).status_code, 200)

    def test_cancel_processing_permissions_and_state_guards(self):
        pend_url = f"/api/v1/library/documents/{self.pending_doc.id}/cancel_processing/"
        done_url = f"/api/v1/library/documents/{self.done_doc.id}/cancel_processing/"
        fail_url = f"/api/v1/library/documents/{self.failed_doc.id}/cancel_processing/"

        self.assertEqual(self.client_for(self.stranger).post(pend_url).status_code, 404)
        self.assertEqual(self.client_for(self.viewer).post(pend_url).status_code, 403)
        self.assertEqual(self.client_for(self.commenter).post(pend_url).status_code, 403)

        owner_c = self.client_for(self.owner)
        self.assertEqual(owner_c.post(done_url).status_code, 400)
        self.assertEqual(owner_c.post(fail_url).status_code, 400)

        with mock.patch("celery.current_app.control.revoke") as revoke:
            r = owner_c.post(pend_url)
        self.assertEqual(r.status_code, 200)
        revoke.assert_called_once_with("celery-pending-1", terminate=True)
        self.assertFalse(Document.objects.filter(id=self.pending_doc.id).exists())

    # processing_statuses: the upload tray's batch poll

    BATCH_URL = "/api/v1/library/documents/processing_statuses/"

    def test_processing_statuses_payload_in_requested_order(self):
        self.done_doc.extracted_title = "A Real Title"
        self.done_doc.processing_note = "AI paused."
        self.done_doc.ai_skipped = True
        self.done_doc.save()
        ids = [self.failed_doc.id, self.pending_doc.id, self.done_doc.id]
        r = self.client_for(self.owner).get(self.BATCH_URL, {"ids": ",".join(map(str, ids))})
        self.assertEqual(r.status_code, 200)
        self.assertEqual([s["id"] for s in r.data["statuses"]], ids)
        self.assertEqual(r.data["missing"], [])
        failed, pending, done = r.data["statuses"]
        self.assertEqual(failed["status"], "failed")
        self.assertEqual(failed["error"], "Processing failed.")
        self.assertEqual(failed["title"], "FailedDoc")  # no extracted title yet: the title
        self.assertEqual(pending["progress"], 20)
        self.assertEqual(done["title"], "A Real Title")
        self.assertEqual(done["note"], "AI paused.")
        self.assertTrue(done["ai_skipped"])
        self.assertEqual(
            set(done), {"id", "status", "progress", "error", "note", "ai_skipped", "title"},
        )

    def test_processing_statuses_visibility_and_missing_ids(self):
        ids = f"{self.pending_doc.id},{self.done_doc.id}"
        self.assertEqual(self.client_for(None).get(self.BATCH_URL, {"ids": ids}).status_code, 401)
        for user in (self.commenter, self.viewer):
            r = self.client_for(user).get(self.BATCH_URL, {"ids": ids})
            self.assertEqual(r.status_code, 200)
            self.assertEqual(len(r.data["statuses"]), 2)
        # A stranger sees nothing: every id is "missing", not an error.
        r = self.client_for(self.stranger).get(self.BATCH_URL, {"ids": ids})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["statuses"], [])
        self.assertEqual(r.data["missing"], [self.pending_doc.id, self.done_doc.id])
        # A deleted document is missing too (the tray drops it).
        gone = self.failed_doc.id
        Document.objects.filter(id=gone).delete()  # keeps self.failed_doc.file.name for the cleanup
        r = self.client_for(self.owner).get(self.BATCH_URL, {"ids": f"{gone},{self.done_doc.id},{gone}"})
        self.assertEqual([s["id"] for s in r.data["statuses"]], [self.done_doc.id])
        self.assertEqual(r.data["missing"], [gone])

    def test_processing_statuses_rejects_invalid_and_too_many_ids(self):
        c = self.client_for(self.owner)
        for bad in ({}, {"ids": ""}, {"ids": " , "}, {"ids": "1,abc"}, {"ids": "0"}, {"ids": "-3"}, {"ids": "1.5"}):
            r = c.get(self.BATCH_URL, bad)
            self.assertEqual(r.status_code, 400, bad)
            self.assertIn("ids", r.data["errors"])
            self.assertTrue(r.data["detail"].startswith("ids: "))
        r = c.get(self.BATCH_URL, {"ids": ",".join(str(i) for i in range(1, 52))})
        self.assertEqual(r.status_code, 400)
        self.assertIn("At most 50", r.data["detail"])
        # Exactly 50 (with a repeated id that doesn't count twice) is fine.
        fifty = ",".join(str(i) for i in range(1, 51)) + ",1"
        r = c.get(self.BATCH_URL, {"ids": fifty})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(r.data["statuses"]) + len(r.data["missing"]), 50)


@override_settings(STT_API_KEY="test-key", LLM_API_KEY="test-key", ENABLE_EMBEDDINGS=True)
class AskAIPermissionsAndFlowTestCase(MockLLMMixin, TestCase):
    """ask_ai role access, missing-embeddings guard, and AIConversationViewSet privacy."""

    def setUp(self):
        super().setUp()
        from .models import DocumentChunk, DocumentShare

        self.owner = User.objects.create_user(username="ai_owner", password="testpass123")
        self.commenter = User.objects.create_user(username="ai_comm", password="testpass123")
        self.viewer = User.objects.create_user(username="ai_view", password="testpass123")
        self.stranger = User.objects.create_user(username="ai_str", password="testpass123")

        self.doc = Document.objects.create(
            owner=self.owner,
            title="AI Paper",
            has_embeddings=True,
            file=SimpleUploadedFile("ai.pdf", _pdf_bytes("ai"), content_type="application/pdf"),
        )
        self.unindexed = Document.objects.create(
            owner=self.owner,
            title="NoChunks",
            has_embeddings=False,
            file=SimpleUploadedFile("no.pdf", _pdf_bytes("no"), content_type="application/pdf"),
        )
        self.addCleanup(lambda: self.doc.file.storage.delete(self.doc.file.name))
        self.addCleanup(lambda: self.unindexed.file.storage.delete(self.unindexed.file.name))

        DocumentChunk.objects.create(
            document=self.doc, chunk_index=0, page_number=0, text="Attention is all you need.", embedding=_vec(1.0), token_count=5
        )
        DocumentShare.objects.create(document=self.doc, user=self.commenter, role="commenter", created_by=self.owner)
        DocumentShare.objects.create(document=self.doc, user=self.viewer, role="viewer", created_by=self.owner)

    def client_for(self, user):
        c = APIClient()
        if user is not None:
            c.force_authenticate(user=user)
        return c

    def test_role_access_matrix_for_ask_ai(self):
        body = {"document_id": self.doc.id, "query": "What is the thesis?"}

        self.assertEqual(self.client_for(None).post(ASK_AI_URL, body, format="json").status_code, 401)

        r_stranger = self.client_for(self.stranger).post(ASK_AI_URL, body, format="json")
        self.assertEqual(r_stranger.status_code, 403)
        self.llm.assert_not_called()

        for user in (self.owner, self.commenter, self.viewer):
            r = self.client_for(user).post(ASK_AI_URL, body, format="json")
            self.assertEqual(r.status_code, 201, r.data)
            self.assertEqual(r.data["ai_response"], "fake answer")

    def test_ask_ai_returns_400_when_document_has_no_chunks(self):
        r = self.client_for(self.owner).post(
            ASK_AI_URL, {"document_id": self.unindexed.id, "query": "What?"}, format="json"
        )
        self.assertEqual(r.status_code, 400)
        self.assertIn("no embeddings", r.data["error"].lower())
        self.llm.client.chat.completions.create.assert_not_called()

    def test_conversation_privacy_direct_post_blocked_delete_and_include_history_false(self):
        owner_c = self.client_for(self.owner)
        viewer_c = self.client_for(self.viewer)
        stranger_c = self.client_for(self.stranger)

        # Direct POST to /ai-conversations/ is blocked
        direct = owner_c.post(
            "/api/v1/library/ai-conversations/",
            {"document": self.doc.id, "user_question": "hi"},
            format="json",
        )
        self.assertEqual(direct.status_code, 403)

        r_owner = owner_c.post(ASK_AI_URL, {"document_id": self.doc.id, "query": "owner question"}, format="json")
        r_viewer = viewer_c.post(ASK_AI_URL, {"document_id": self.doc.id, "query": "viewer question"}, format="json")
        self.assertEqual((r_owner.status_code, r_viewer.status_code), (201, 201))

        # Each user only sees their own conversations; stranger sees none
        self.assertEqual(
            [row["user_question"] for row in owner_c.get(f"/api/v1/library/ai-conversations/?document={self.doc.id}").data],
            ["owner question"],
        )
        self.assertEqual(
            [row["user_question"] for row in viewer_c.get(f"/api/v1/library/ai-conversations/?document={self.doc.id}").data],
            ["viewer question"],
        )
        self.assertEqual(stranger_c.get(f"/api/v1/library/ai-conversations/?document={self.doc.id}").data, [])

        # include_history=False omits previous Q&A from prompt
        owner_c.post(
            ASK_AI_URL,
            {"document_id": self.doc.id, "query": "fresh question", "include_history": False},
            format="json",
        )
        self.assertNotIn("owner question", self.llm.last_chat_messages[1]["content"])

        # Viewer cannot delete owner's conversation; owner can
        self.assertEqual(viewer_c.delete(f"/api/v1/library/ai-conversations/{r_owner.data['id']}/").status_code, 404)
        self.assertEqual(owner_c.delete(f"/api/v1/library/ai-conversations/{r_owner.data['id']}/").status_code, 204)


@override_settings(
    STT_API_KEY="test-key",
    STT_BASE_URL="https://api.groq.com/openai/v1",
    STT_MODEL="whisper-large-v3-turbo",
    MAX_VOICE_MB=1,
    LLM_API_KEY="test-key",
)
class VoiceQueryViewTestCase(MockLLMMixin, TestCase):
    """VoiceQueryView permissions, Groq Whisper prompt/upload caps, silence guard, 429 and error isolation."""

    def setUp(self):
        super().setUp()
        from .models import DocumentShare

        self.owner = User.objects.create_user(username="vq_owner", password="testpass123")
        self.viewer = User.objects.create_user(username="vq_view", password="testpass123")
        self.commenter = User.objects.create_user(username="vq_comm", password="testpass123")
        self.stranger = User.objects.create_user(username="vq_str", password="testpass123")

        self.doc = Document.objects.create(
            owner=self.owner,
            title="raw_filename",
            extracted_title="Domain-Aware ASR Paper",
            technical_terms={"all": [f"Term{i}" for i in range(80)]},
            file=SimpleUploadedFile("vq.pdf", _pdf_bytes("vq"), content_type="application/pdf"),
        )
        self.plain_doc = Document.objects.create(
            owner=self.owner,
            title="NoTerms",
            technical_terms={},
            file=SimpleUploadedFile("vq2.pdf", _pdf_bytes("vq2"), content_type="application/pdf"),
        )
        self.addCleanup(lambda: self.doc.file.storage.delete(self.doc.file.name))
        self.addCleanup(lambda: self.plain_doc.file.storage.delete(self.plain_doc.file.name))
        DocumentShare.objects.create(document=self.doc, user=self.viewer, role="viewer", created_by=self.owner)
        DocumentShare.objects.create(document=self.doc, user=self.commenter, role="commenter", created_by=self.owner)

    def client_for(self, user):
        c = APIClient()
        if user is not None:
            c.force_authenticate(user=user)
        return c

    def audio(self, content=b"fake webm audio"):
        return SimpleUploadedFile("q.webm", content, content_type="audio/webm")

    def test_voice_permissions_across_roles(self):
        self.assertEqual(
            self.client_for(None).post(VOICE_URL, {"document_id": self.doc.id, "audio": self.audio()}, format="multipart").status_code,
            401,
        )
        self.assertEqual(
            self.client_for(self.owner).post(VOICE_URL, {"document_id": 999999, "audio": self.audio()}, format="multipart").status_code,
            404,
        )
        r_stranger = self.client_for(self.stranger).post(
            VOICE_URL, {"document_id": self.doc.id, "audio": self.audio()}, format="multipart"
        )
        self.assertEqual(r_stranger.status_code, 403)
        self.llm.assert_not_called()

        for user in (self.owner, self.viewer, self.commenter):
            r = self.client_for(user).post(
                VOICE_URL, {"document_id": self.doc.id, "audio": self.audio()}, format="multipart"
            )
            self.assertEqual(r.status_code, 200, r.data)
            self.assertEqual(r.data["transcript"], "fake transcript")

    def test_voice_caps_context_terms_and_whisper_prompt_and_records_usage(self):
        from .services.voice_service import WHISPER_PROMPT_MAX_CHARS

        self.llm.set_transcript(
            "what is Term0?",
            language="en",
            duration=2.5,
            segments=[{"text": "what is Term0?", "no_speech_prob": 0.04, "avg_logprob": -0.2}],
        )
        r = self.client_for(self.owner).post(
            VOICE_URL, {"document_id": self.doc.id, "audio": self.audio()}, format="multipart"
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(len(r.data["context_terms"]), 60)  # get_document_terms cap
        call_kwargs = self.llm.transcribe_calls[0].kwargs
        prompt = call_kwargs["prompt"]
        self.assertIn("Domain-Aware ASR Paper", prompt)
        self.assertIn("Term49", prompt)
        self.assertNotIn("Term50", prompt)  # build_whisper_prompt cap = 50
        self.assertLessEqual(len(prompt), WHISPER_PROMPT_MAX_CHARS)
        self.assertEqual(call_kwargs["model"], "whisper-large-v3-turbo")
        self.assertEqual(call_kwargs["temperature"], 0)
        self.assertEqual(call_kwargs["response_format"], "verbose_json")
        self.assertEqual(len(self.llm.usages), 1)
        self.assertEqual(
            (
                self.llm.usages[0].kind,
                self.llm.usages[0].provider,
                self.llm.usages[0].purpose,
                self.llm.usages[0].user_id,
                self.llm.usages[0].audio_seconds,
            ),
            ("transcribe", "groq", "voice_query", self.owner.id, 2.5),
        )

        # Document with no technical terms omits prompt
        r_plain = self.client_for(self.owner).post(
            VOICE_URL, {"document_id": self.plain_doc.id, "audio": self.audio()}, format="multipart"
        )
        self.assertEqual(r_plain.status_code, 200)
        self.assertNotIn("prompt", self.llm.transcribe_calls[1].kwargs)

    def test_whisper_prompt_caps_length_safely_under_224_token_budget(self):
        from .services.voice_service import WHISPER_PROMPT_MAX_CHARS, build_whisper_prompt

        long_title = "A Very Long Research Paper Title " * 15
        long_terms = [f"TechnicalCompoundConceptNumber{i:02d}" for i in range(50)]
        prompt = build_whisper_prompt(long_terms, title=long_title)
        self.assertLessEqual(len(prompt), WHISPER_PROMPT_MAX_CHARS)
        self.assertTrue(prompt.endswith("."))
        # Stops cleanly at whole-term boundaries without slicing a term in half
        self.assertIn("TechnicalCompoundConceptNumber00", prompt)
        self.assertNotIn("TechnicalCompoundConceptNumber49", prompt)
        self.assertEqual(build_whisper_prompt([], title="Ignored"), "")
        self.assertEqual(build_whisper_prompt(["   ", ""], title="Ignored"), "")

    def test_voice_drops_all_silent_hallucinations_and_keeps_real_speech(self):
        # 1. All segments high no_speech_prob (>= 0.75): hallucinated "Thank you." is dropped
        self.llm.set_transcript(
            "Thank you.",
            language="en",
            duration=2.0,
            segments=[{"text": "Thank you.", "no_speech_prob": 0.91, "avg_logprob": -0.35}],
        )
        r_silent = self.client_for(self.owner).post(
            VOICE_URL, {"document_id": self.doc.id, "audio": self.audio()}, format="multipart"
        )
        self.assertEqual(r_silent.status_code, 200, r_silent.data)
        self.assertEqual(r_silent.data["transcript"], "")

        # 2. All segments moderately high no_speech_prob (>= 0.6) with low avg_logprob (<= -1.0): dropped
        self.llm.set_transcript(
            "Thanks for watching.",
            language="en",
            duration=2.0,
            segments=[{"text": "Thanks for watching.", "no_speech_prob": 0.65, "avg_logprob": -1.25}],
        )
        r_low_conf = self.client_for(self.owner).post(
            VOICE_URL, {"document_id": self.doc.id, "audio": self.audio()}, format="multipart"
        )
        self.assertEqual(r_low_conf.status_code, 200, r_low_conf.data)
        self.assertEqual(r_low_conf.data["transcript"], "")

        # 3. Punctuation-only hallucination (e.g. " ." from room hum): dropped
        self.llm.set_transcript(
            " . ",
            language="en",
            duration=2.0,
            segments=[{"text": " .", "no_speech_prob": 0.0, "avg_logprob": -0.28}],
        )
        r_punct = self.client_for(self.owner).post(
            VOICE_URL, {"document_id": self.doc.id, "audio": self.audio()}, format="multipart"
        )
        self.assertEqual(r_punct.status_code, 200, r_punct.data)
        self.assertEqual(r_punct.data["transcript"], "")

        # 4. Mixed segments (one silent pause + one real speech): kept and stripped
        self.llm.set_transcript(
            " What is the baseline? ",
            language="en",
            duration=3.0,
            segments=[
                {"text": "", "no_speech_prob": 0.95, "avg_logprob": -1.5},
                {"text": " What is the baseline?", "no_speech_prob": 0.08, "avg_logprob": -0.25},
            ],
        )
        r_mixed = self.client_for(self.owner).post(
            VOICE_URL, {"document_id": self.doc.id, "audio": self.audio()}, format="multipart"
        )
        self.assertEqual(r_mixed.status_code, 200, r_mixed.data)
        self.assertEqual(r_mixed.data["transcript"], "What is the baseline?")

    def test_voice_rate_limit_returns_429_and_other_failures_return_generic_500(self):
        import httpx
        import openai

        req = httpx.Request("POST", "https://api.groq.com/openai/v1/audio/transcriptions")
        resp = httpx.Response(429, request=req, headers={"retry-after": "15"})
        self.llm.client.audio.transcriptions.create.side_effect = openai.RateLimitError(
            "Rate limit reached for whisper-large-v3-turbo", response=resp, body=None,
        )
        with self.assertLogs("library.views.voice", level="WARNING"):
            r_429 = self.client_for(self.owner).post(
                VOICE_URL, {"document_id": self.doc.id, "audio": self.audio()}, format="multipart"
            )
        self.assertEqual(r_429.status_code, 429)
        self.assertIn("try again", r_429.data["error"].lower())
        self.assertEqual(r_429.headers.get("Retry-After"), "15")

        # Unexpected transcription failure returns generic 500 without leaking exception text
        self.llm.client.audio.transcriptions.create.side_effect = RuntimeError(SECRET)
        with self.assertLogs("library.views", level="ERROR"):
            r_err = self.client_for(self.owner).post(
                VOICE_URL, {"document_id": self.doc.id, "audio": self.audio()}, format="multipart"
            )
        self.assertEqual(r_err.status_code, 500)
        self.assertNotIn("SECRET", str(r_err.data))


@override_settings(
    STT_API_KEY="test-key", LLM_API_KEY="test-key",
    MAX_QUERY_CHARS=20,
    MAX_QUOTE_CHARS=25,
    MAX_CHAT_CONTENT_CHARS=50,
    MAX_CLIP_CHARS=60,
    MAX_ANNOTATION_COMMENT_CHARS=30,
    MAX_ANNOTATION_TEXT_CHARS=30,
)
class PayloadSizeLimitsTestCase(MockLLMMixin, TestCase):
    """Enforces text and geometry payload caps across annotation and AI endpoints before any AI call."""

    def setUp(self):
        super().setUp()
        self.user = User.objects.create_user(username="limits_user", password="testpass123")
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)
        self.doc = Document.objects.create(
            owner=self.user,
            title="LimitsDoc",
            page_count=2,
            file=SimpleUploadedFile("lim.pdf", _pdf_bytes("lim"), content_type="application/pdf"),
        )
        self.addCleanup(lambda: self.doc.file.storage.delete(self.doc.file.name))

    def test_annotation_stroke_count_and_tag_limits(self):
        # Over 200 strokes rejected
        r_strokes = self.client.post(
            ANNOTATIONS_URL,
            {
                "client_id": str(uuid.uuid4()),
                "document": self.doc.id,
                "kind": "ink",
                "page_index": 0,
                "ink": [{"points": [[0, 0], [1, 1]], "width": 1}] * 201,
            },
            format="json",
        )
        self.assertEqual(r_strokes.status_code, 400)
        self.assertIn("ink", r_strokes.data)

        # Over 20 tags rejected
        r_tags = self.client.post(
            ANNOTATIONS_URL,
            {
                "client_id": str(uuid.uuid4()),
                "document": self.doc.id,
                "kind": "highlight",
                "page_index": 0,
                "rects": [[0, 0, 10, 10]],
                "tags": [f"tag{i}" for i in range(21)],
            },
            format="json",
        )
        self.assertEqual(r_tags.status_code, 400)
        self.assertIn("tags", r_tags.data)

        # Tag over 50 chars rejected
        r_long_tag = self.client.post(
            ANNOTATIONS_URL,
            {
                "client_id": str(uuid.uuid4()),
                "document": self.doc.id,
                "kind": "highlight",
                "page_index": 0,
                "rects": [[0, 0, 10, 10]],
                "tags": ["t" * 51],
            },
            format="json",
        )
        self.assertEqual(r_long_tag.status_code, 400)
        self.assertIn("tags", r_long_tag.data)

    def test_oversized_ai_payloads_rejected_before_any_llm_call(self):
        cases = [
            (ASK_AI_URL, {"document_id": self.doc.id, "query": "q" * 21}),
            (ASK_AI_URL, {"document_id": self.doc.id, "query": "ok", "quote": "x" * 26}),
            (SEARCH_URL, {"query": "s" * 21}),
            (CHAT_URL, {"url": "https://e.com/1", "title": "T", "content": "c" * 51, "query": "ok"}),
            (CLIP_URL, {"url": "https://e.com/2", "title": "T", "content": "c" * 61}),
        ]
        for url, payload in cases:
            with self.subTest(url=url):
                r = self.client.post(url, payload, format="json")
                self.assertEqual(r.status_code, 400, r.data)
        self.llm.assert_not_called()


@override_settings(
    STT_API_KEY="test-key", LLM_API_KEY="test-key",
    ENABLE_OCR=True,
    OCR_STRATEGY="smart",
    OCR_MIN_CHARS_PER_PAGE=20,
    ENABLE_EMBEDDINGS=True,
    CHUNK_SIZE=500,
    CHUNK_OVERLAP=50,
)
class ProcessDocumentTaskFixturePDFTestCase(MockLLMMixin, TestCase):
    """End-to-end process_document_task on a tiny multi-page fixture PDF with only library.services.llm mocked."""

    PAGE_1 = (
        "Transformer Architectures for ZebrafishNet Genome Analysis. "
        "We introduce ZebrafishNet, a self-attention model evaluated on the SLIDESPEECH benchmark."
    )
    PAGE_2 = (
        "Experimental Results and Conclusions. "
        "Our cross-entropy training objective reduces word error rate across all evaluated datasets."
    )

    def setUp(self):
        super().setUp()
        self.user = User.objects.create_user(username="pipeline_user", password="testpass123")
        self.doc = Document.objects.create(
            owner=self.user,
            title="fixture-paper",
            file=SimpleUploadedFile(
                "fixture-paper.pdf",
                _pdf_bytes(pages=[self.PAGE_1, self.PAGE_2]),
                content_type="application/pdf",
            ),
        )
        self.addCleanup(lambda: self.doc.file.storage.delete(self.doc.file.name))

    def test_full_pipeline_on_tiny_multipage_fixture_pdf(self):
        import json
        from .models import DocumentChunk, ProcessingStatus
        from .tasks import process_document_task

        metadata_json = json.dumps({
            "title": "Transformer Architectures for ZebrafishNet",
            "author": ["Ada Lovelace", "Alan Turing"],
            "year": 2025,
            "doi": "10.1000/zfnet.2025",
            "journal": "Journal of Research",
            "volume": "12",
            "issue": "3",
            "pages": "101-115",
            "url": "example.org/papers/zfnet",
            "publisher": "Open Science Press",
        })
        self.llm.set_chat_sequence([
            metadata_json,
            "Concise summary of ZebrafishNet and its SLIDESPEECH results.",
            json.dumps(["ZebrafishNet", "SLIDESPEECH", "self-attention"]),
        ])
        self.llm.set_embeddings([_vec(1.0, 0.0), _vec(0.0, 1.0)])

        with mock.patch("library.tasks.ocrmypdf.ocr") as ocr_mock:
            process_document_task(self.doc.id)

        ocr_mock.assert_not_called()
        self.doc.refresh_from_db()

        self.assertEqual(self.doc.processing_status, ProcessingStatus.COMPLETED)
        self.assertEqual(self.doc.processing_progress, 100)
        self.assertIsNotNone(self.doc.processed_at)
        self.assertEqual(self.doc.page_count, 2)
        self.assertFalse(self.doc.was_ocr_processed)
        self.assertIn("ZebrafishNet", self.doc.full_text)
        self.assertIn("cross-entropy", self.doc.full_text)

        # Metadata & citation fields
        self.assertEqual(self.doc.extracted_title, "Transformer Architectures for ZebrafishNet")
        self.assertEqual(self.doc.author, "Ada Lovelace, Alan Turing")
        self.assertEqual(self.doc.publication_year, 2025)
        self.assertEqual(self.doc.doi, "10.1000/zfnet.2025")
        self.assertEqual(self.doc.journal, "Journal of Research")
        self.assertEqual((self.doc.volume, self.doc.issue, self.doc.pages), ("12", "3", "101-115"))
        self.assertEqual(self.doc.url, "https://example.org/papers/zfnet")
        self.assertEqual(self.doc.publisher, "Open Science Press")

        # Summary, chunks/embeddings, and technical terms
        self.assertEqual(self.doc.summary, "Concise summary of ZebrafishNet and its SLIDESPEECH results.")
        self.assertTrue(self.doc.has_embeddings)
        self.assertEqual(self.doc.chunk_count, 2)
        chunks = list(DocumentChunk.objects.filter(document=self.doc).order_by("chunk_index"))
        self.assertEqual([c.page_number for c in chunks], [0, 1])
        self.assertIn("ZebrafishNet", chunks[0].text)
        self.assertIn("cross-entropy", chunks[1].text)
        self.assertEqual(self.doc.technical_terms, {"all": ["ZebrafishNet", "SLIDESPEECH", "self-attention"]})

        # All 4 AI stages reported usage attributed to the document owner
        self.assertEqual(
            [(u.kind, u.purpose, u.user_id) for u in self.llm.usages],
            [
                ("chat", "metadata", self.user.id),
                ("chat", "summary", self.user.id),
                ("embed", "document_embeddings", self.user.id),
                ("chat", "terms", self.user.id),
            ],
        )

    def test_pipeline_parses_structured_summary_questions_and_concepts(self):
        import json
        from .models import ProcessingStatus
        from .services.voice_service import get_document_terms
        from .tasks import process_document_task

        self.llm.set_chat_sequence([
            json.dumps({"title": "Structured Paper", "author": ["Ada Lovelace"]}),
            json.dumps({
                "summary": "A concise structured summary.",
                "suggested_questions": [
                    "How does ZebrafishNet improve accuracy?",
                    "how does zebrafishnet improve accuracy?",
                    "What dataset is used for evaluation?",
                    "What are the main limitations?",
                ],
            }),
            json.dumps({
                "terms": ["ZebrafishNet", "SLIDESPEECH", "self-attention"],
                "names": ["Ada Lovelace", "Open Science Press"],
            }),
        ])
        self.llm.set_embeddings([_vec(1.0, 0.0), _vec(0.0, 1.0)])

        with mock.patch("library.tasks.ocrmypdf.ocr"):
            process_document_task(self.doc.id)

        self.doc.refresh_from_db()
        self.assertEqual(self.doc.processing_status, ProcessingStatus.COMPLETED)
        self.assertEqual(self.doc.summary, "A concise structured summary.")
        self.assertEqual(
            self.doc.suggested_questions,
            [
                "How does ZebrafishNet improve accuracy?",
                "What dataset is used for evaluation?",
                "What are the main limitations?",
            ],
        )
        self.assertEqual(
            self.doc.technical_terms,
            {
                "all": ["ZebrafishNet", "SLIDESPEECH", "self-attention", "Ada Lovelace", "Open Science Press"],
                "concepts": ["ZebrafishNet", "SLIDESPEECH", "self-attention"],
            },
        )
        # Whisper still gets both technical concepts and author/org names
        self.assertIn("Ada Lovelace", get_document_terms(self.doc))
        self.assertEqual(get_document_terms(self.doc)[:3], ["ZebrafishNet", "SLIDESPEECH", "self-attention"])

    def test_pipeline_degrades_gracefully_on_embedding_error_and_bad_terms_json(self):
        from .models import ProcessingStatus
        from .tasks import process_document_task

        self.llm.set_chat_sequence([
            '{"title": "Partial Paper"}',
            "Summary ok.",
            "not valid json at all",
        ])
        self.llm.client.embeddings.create.side_effect = ValueError("embed error")

        with mock.patch("library.embedding_utils.time.sleep"), \
                self.assertLogs("library", level="ERROR"):
            process_document_task(self.doc.id)

        self.doc.refresh_from_db()
        self.assertEqual(self.doc.processing_status, ProcessingStatus.COMPLETED)
        self.assertFalse(self.doc.has_embeddings)
        self.assertEqual(self.doc.summary, "Summary ok.")
        # Invalid JSON from LLM falls back to regex extraction (picks up SLIDESPEECH / self-attention)
        terms = self.doc.technical_terms.get("all", [])
        self.assertTrue(any("SLIDESPEECH" in t for t in terms), terms)

    def test_missing_document_raises(self):
        from .tasks import process_document_task

        with self.assertLogs("library.tasks", level="ERROR"):
            with self.assertRaises(Document.DoesNotExist):
                process_document_task(999999)


# ---------------------------------------------------------------------------
# AI providers Phase A: chat through OpenRouter (specs/ai-providers.md)
# ---------------------------------------------------------------------------

OPENROUTER_SETTINGS = dict(
    LLM_API_KEY="or-key",
    LLM_BASE_URL="https://openrouter.ai/api/v1",
    LLM_CHAT_MODEL="main-model",
    LLM_FALLBACK_MODELS=["fb-1", "main-model", "fb-2", "fb-3", "fb-4"],
    LLM_PROVIDER_PREFERENCES={"sort": "price"},
    LLM_REASONING_EFFORT="none",
    STT_API_KEY="groq-key",
    STT_BASE_URL="https://api.groq.com/openai/v1",
    EMBED_MODEL="embed-model",
    STT_MODEL="whisper-large-v3-turbo",
)


def _openrouter_404():
    import httpx
    import openai
    request = httpx.Request("POST", "https://openrouter.ai/api/v1/chat/completions")
    return openai.NotFoundError(
        "No endpoints found that can handle the requested parameters.",
        response=httpx.Response(404, request=request), body=None,
    )


@override_settings(**OPENROUTER_SETTINGS)
class OpenRouterRoutingTestCase(MockLLMMixin, TestCase):
    """llm.chat()/chat_stream() send OpenRouter's routing options and record cost and host."""

    def setUp(self):
        super().setUp()
        from .services import llm
        self.mod = llm

    def chat_kwargs(self, **params):
        self.mod.chat([{"role": "user", "content": "hi"}], purpose="rag", **params)
        return self.llm.client.chat.completions.create.call_args.kwargs

    def test_default_call_sends_fallbacks_cheapest_routing_and_no_reasoning(self):
        kwargs = self.chat_kwargs(max_tokens=5)
        self.assertEqual(kwargs["model"], "main-model")
        self.assertEqual(kwargs["extra_body"], {
            "models": ["fb-1", "fb-2", "fb-3"],  # the main model is skipped, capped at 3
            "provider": {"sort": "price"},
            "reasoning": {"effort": "none", "exclude": True},
        })
        self.llm.get_client_mock.assert_called_with("chat")

    def test_explicit_model_runs_alone(self):
        kwargs = self.chat_kwargs(model="other/model")
        self.assertEqual(kwargs["model"], "other/model")
        self.assertNotIn("models", kwargs["extra_body"])

    def test_json_mode_requires_hosts_that_support_it(self):
        kwargs = self.chat_kwargs(response_format={"type": "json_object"})
        self.assertEqual(kwargs["extra_body"]["provider"], {"sort": "price", "require_parameters": True})
        self.assertEqual(kwargs["response_format"], {"type": "json_object"})

    def test_callers_extra_body_wins(self):
        kwargs = self.chat_kwargs(extra_body={"provider": {"sort": "latency"}, "models": ["x"], "reasoning": {"effort": "low"}})
        self.assertEqual(kwargs["extra_body"], {
            "models": ["x"], "provider": {"sort": "latency"}, "reasoning": {"effort": "low"},
        })

    @override_settings(LLM_PROVIDER_PREFERENCES={}, LLM_REASONING_EFFORT="", LLM_FALLBACK_MODELS=[])
    def test_empty_settings_send_nothing_extra(self):
        self.assertNotIn("extra_body", self.chat_kwargs())

    @override_settings(LLM_BASE_URL="https://api.openai.com/v1")
    def test_other_base_urls_get_no_openrouter_fields(self):
        self.assertNotIn("extra_body", self.chat_kwargs())

    def test_cost_host_and_serving_model_are_recorded(self):
        self.llm.set_chat("ok", model="fb-1", cost=0.00042, host="DeepInfra")
        result = self.mod.chat([{"role": "user", "content": "hi"}], purpose="summary")
        self.assertEqual(
            (result.model, result.cost_usd, result.host, result.finish_reason), ("fb-1", 0.00042, "DeepInfra", "stop")
        )
        [usage] = self.llm.usages
        self.assertEqual(
            (usage.provider, usage.model, usage.cost_usd, usage.host), ("openrouter", "fb-1", 0.00042, "DeepInfra")
        )

    def test_missing_cost_is_none(self):
        self.mod.chat([{"role": "user", "content": "hi"}], purpose="summary")
        self.assertIsNone(self.llm.usages[0].cost_usd)
        self.assertIsNone(self.llm.usages[0].host)

    def test_empty_reply_is_logged(self):
        self.llm.set_chat("  ")
        with self.assertLogs("library.services.llm", level="WARNING") as logs:
            self.mod.chat([{"role": "user", "content": "hi"}], purpose="summary")
        self.assertIn("Empty chat reply", logs.output[0])

    def test_stream_is_routed_and_reports_cost(self):
        self.llm.set_stream(["a", "b"], model="main-model", cost=0.001, host="Fireworks")
        stream = self.mod.chat_stream([{"role": "user", "content": "hi"}], purpose="rag")
        self.assertEqual("".join(stream), "ab")
        kwargs = self.llm.client.chat.completions.create.call_args.kwargs
        self.assertEqual(kwargs["extra_body"]["models"], ["fb-1", "fb-2", "fb-3"])
        self.assertEqual(kwargs["stream_options"], {"include_usage": True})
        self.assertEqual((stream.result.cost_usd, stream.result.host), (0.001, "Fireworks"))
        self.assertEqual(self.llm.usages[0].cost_usd, 0.001)

    def test_embeddings_use_openrouter_and_voice_uses_groq(self):
        self.mod.embed(["text"], purpose="query_embedding")
        self.llm.get_client_mock.assert_called_with("embed")
        self.assertEqual(self.llm.embed_calls[0].kwargs["extra_body"], {"provider": {"sort": "price"}})
        self.mod.transcribe(mock.MagicMock())
        self.llm.get_client_mock.assert_called_with("transcribe")
        self.assertEqual([u.provider for u in self.llm.usages], ["openrouter", "groq"])
        kwargs = self.llm.transcribe_calls[0].kwargs
        self.assertEqual(
            (kwargs["model"], kwargs["temperature"], kwargs["response_format"]),
            ("whisper-large-v3-turbo", 0, "verbose_json"),
        )

    def test_credentials_per_kind(self):
        self.assertEqual(self.mod._credentials("chat"), ("or-key", "https://openrouter.ai/api/v1"))
        self.assertEqual(self.mod._credentials("embed"), ("or-key", "https://openrouter.ai/api/v1"))
        self.assertEqual(self.mod._credentials("transcribe"), ("groq-key", "https://api.groq.com/openai/v1"))
        with self.assertRaises(ValueError):
            self.mod._credentials("ocr")
        self.assertTrue(self.mod.is_configured())
        with override_settings(LLM_API_KEY=""):
            self.assertFalse(self.mod.is_configured())
            self.assertFalse(self.mod.is_configured("embed"))
            self.assertTrue(self.mod.is_configured("transcribe"))
        with override_settings(STT_API_KEY=""):
            self.assertFalse(self.mod.is_configured("transcribe"))


class ParseJSONTestCase(TestCase):
    def test_tolerates_what_models_wrap_around_json(self):
        from .services.llm import parse_json
        fence = "`" * 3
        cases = {
            '{"a": 1}': {"a": 1},
            f'{fence}json\n{{"a": 1}}\n{fence}': {"a": 1},
            f'{fence}\n["x", "y"]\n{fence}': ["x", "y"],
            '<think>hmm {"no": 1</think>{"a": 2}': {"a": 2},
            'Here is the JSON: {"a": 3}. Hope it helps!': {"a": 3},
            'Terms: ["BERT", "ASR"] and more': ["BERT", "ASR"],
        }
        for text, expected in cases.items():
            with self.subTest(text=text):
                self.assertEqual(parse_json(text), expected)

    def test_raises_without_json(self):
        from .services.llm import parse_json
        for text in ("", "no json here", '{"a": 1', "<think>{}</think>"):
            with self.subTest(text=text), self.assertRaises(ValueError):
                parse_json(text)


@override_settings(**OPENROUTER_SETTINGS)
class ChatJSONTestCase(MockLLMMixin, TestCase):
    def setUp(self):
        super().setUp()
        from .services import llm
        self.mod = llm

    def test_asks_for_json_mode_and_parses(self):
        fence = "`" * 3
        self.llm.set_chat(f'{fence}json\n{{"title": "T"}}\n{fence}')
        data, result = self.mod.chat_json([{"role": "user", "content": "x"}], purpose="metadata")
        self.assertEqual(data, {"title": "T"})
        self.assertEqual(self.llm.chat_calls[0].kwargs["response_format"], {"type": "json_object"})

    def test_retries_without_json_mode_when_no_host_supports_it(self):
        self.llm.set_chat_sequence([_openrouter_404(), '{"ok": true}'])
        with self.assertLogs("library.services.llm", level="WARNING"):
            data, _ = self.mod.chat_json([{"role": "user", "content": "x"}], purpose="metadata")
        self.assertEqual(data, {"ok": True})
        first, second = self.llm.chat_calls
        self.assertIn("response_format", first.kwargs)
        self.assertNotIn("response_format", second.kwargs)
        self.assertNotIn("require_parameters", second.kwargs["extra_body"]["provider"])

    def test_invalid_json_raises_with_the_paid_result(self):
        self.llm.set_chat("Sorry, I can't.", cost=0.0001)
        with self.assertLogs("library.services.llm", level="WARNING") as logs:
            with self.assertRaises(self.mod.InvalidJSONReply) as ctx:
                self.mod.chat_json([{"role": "user", "content": "x"}], purpose="terms")
        self.assertEqual((ctx.exception.result.text, ctx.exception.result.cost_usd), ("Sorry, I can't.", 0.0001))
        self.assertTrue(any("Invalid JSON reply" in line for line in logs.output))


@override_settings(**OPENROUTER_SETTINGS)
class PipelineJSONTestCase(MockLLMMixin, TestCase):
    """Metadata and term extraction use JSON mode, a tolerant parser and their fallbacks."""

    def test_terms_accept_object_array_and_fall_back_to_regex(self):
        from .services.voice_service import extract_terms_with_llm
        fence = "`" * 3
        text = "We train BERT and SALMONN models with self-attention."
        self.llm.set_chat('{"terms": ["BERT", "bert", "SALMONN", "x", 7]}')
        self.assertEqual(extract_terms_with_llm(text), ["BERT", "SALMONN"])
        self.assertEqual(self.llm.chat_calls[-1].kwargs["response_format"], {"type": "json_object"})
        self.assertIn('{"terms": [...], "names": [...]}', self.llm.last_chat_messages[0]["content"])

        self.llm.set_chat('{"terms": ["BERT", "SALMONN"], "names": ["Jan Niehues", "BERT"]}')
        structured = extract_terms_with_llm(text)
        self.assertEqual(structured, ["BERT", "SALMONN", "Jan Niehues"])
        self.assertEqual(structured.concepts, ["BERT", "SALMONN"])

        self.llm.set_chat(f'{fence}json\n["ASR", "WER"]\n{fence}')
        self.assertEqual(extract_terms_with_llm(text), ["ASR", "WER"])

        self.llm.set_chat("I could not find any terms.")
        with self.assertLogs("library.services", level="WARNING"):
            fallback = extract_terms_with_llm(text)
        self.assertIn("BERT", fallback)

    def test_clean_terms_shapes(self):
        from .services.voice_service import clean_terms
        self.assertEqual(clean_terms({"keywords": ["A1", "B2"]}), ["A1", "B2"])
        self.assertEqual(clean_terms(["a", "Ab", "ab"], max_terms=1), ["Ab"])
        for bad in ({"a": ["x"], "b": ["y"]}, {"terms": "BERT"}, "BERT", None):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                clean_terms(bad)

    def test_parse_summary_reply_shapes(self):
        from .tasks import parse_summary_reply
        fence = "`" * 3
        summary, questions = parse_summary_reply(
            f'{fence}json\n{{"summary": "Main result.", "suggested_questions": ["How does X work?", "how does x work?", "Bad", "What limits X?"]}}\n{fence}'
        )
        self.assertEqual(summary, "Main result.")
        self.assertEqual(questions, ["How does X work?", "What limits X?"])

        # Plain-text prose still degrades cleanly without failing summarization
        self.assertEqual(parse_summary_reply("Plain summary paragraph."), ("Plain summary paragraph.", []))
        self.assertEqual(parse_summary_reply("   "), ("", []))

    def test_metadata_parses_fenced_json(self):
        from .tasks import extract_metadata_with_llm
        fence = "`" * 3
        self.llm.set_chat(f'Sure!\n{fence}json\n{{"title": "Paper", "year": 2020}}\n{fence}')
        self.assertEqual(extract_metadata_with_llm("text"), {"title": "Paper", "year": 2020})
        kwargs = self.llm.chat_calls[0].kwargs
        self.assertEqual(kwargs["response_format"], {"type": "json_object"})
        self.assertTrue(kwargs["extra_body"]["provider"]["require_parameters"])

    def test_metadata_gives_up_after_three_non_object_replies(self):
        from .tasks import extract_metadata_with_llm
        self.llm.set_chat('["not", "an", "object"]')
        with mock.patch("time.sleep") as sleep, self.assertLogs("library.tasks", level="ERROR"):
            self.assertEqual(extract_metadata_with_llm("text"), {})
        self.assertEqual(len(self.llm.chat_calls), 3)
        self.assertEqual(sleep.call_count, 2)

    @override_settings(LLM_API_KEY="")
    def test_no_chat_key_skips_pipeline_chat(self):
        from .tasks import extract_metadata_with_llm, generate_summary_with_llm
        with self.assertLogs("library.tasks", level="WARNING"):
            self.assertEqual(extract_metadata_with_llm("text"), {})
            self.assertEqual(generate_summary_with_llm("text"), "")
        self.llm.assert_not_called()


class EvalHelpersTestCase(TestCase):
    def test_cited_numbers(self):
        from .eval.runner import cited_numbers
        self.assertEqual(cited_numbers("A [1]. B [2, 3]. C [4-5] and [6–7]. Not [x]."), [1, 2, 3, 4, 5, 6, 7])
        self.assertEqual(cited_numbers("No citations."), [])

    def test_declines(self):
        from .eval.runner import declines
        for text in (
            "The excerpts do not mention the cost.",
            "This information is not provided in the excerpts.",
            "I cannot find this in the document.",
            "There is no information about ImageNet.",
        ):
            with self.subTest(text=text):
                self.assertTrue(declines(text))
        self.assertFalse(declines("The model reaches 28.4 BLEU [1]."))

    def test_lexical_top_chunks_prefers_rare_shared_words(self):
        from .eval.runner import lexical_top_chunks
        from .services.rag import RetrievedChunk

        def chunk(page, text):
            return RetrievedChunk(0, "t", "t", page, text, 0.0)

        chunks = [
            chunk(1, "The model is trained on data."),
            chunk(2, "BLEU score of 28.4 on English-to-German translation."),
            chunk(3, "The model and the data and the training."),
        ]
        top = lexical_top_chunks(chunks, "What BLEU score on English-to-German?", k=2)
        self.assertEqual(top[0].page_number, 2)
        self.assertEqual(len(top), 2)
        self.assertEqual(lexical_top_chunks([], "q"), [])


@override_settings(**OPENROUTER_SETTINGS)
class EvalModelsCommandTestCase(TestCase):
    """manage.py eval_models runs the app's prompts per model and writes a report, offline here."""

    def setUp(self):
        import json
        from . import quotas
        from .services import llm
        # The eval calls models from worker threads, whose DB connections are outside this test's
        # transaction, so the budget check and UsageEvent ledger would commit rows for real.
        for unregister, register, fn in (
            (llm.unregister_call_guard, llm.register_call_guard, quotas.ai_call_guard),
            (llm.unregister_usage_hook, llm.register_usage_hook, quotas.record_usage),
        ):
            unregister(fn)
            self.addCleanup(register, fn)
        import tempfile
        from pathlib import Path
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.papers = self.root / "papers"
        self.papers.mkdir()
        (self.papers / "tiny.pdf").write_bytes(_pdf_bytes(pages=[
            "Tiny Paper About Zebrafish. We report a BLEU score of 28.4.",
            "The zebrafish model trains for three days on eight GPUs.",
        ]))
        self.eval_set = self.root / "eval_set.json"
        self.eval_set.write_text(json.dumps({"papers": [{
            "key": "tiny", "arxiv_id": "0000.00000", "title": "Tiny Paper About Zebrafish",
            "questions": [
                {"id": "q1", "question": "What BLEU score?", "reference": "28.4", "answerable": True},
                {"id": "q2", "question": "What does it cost in dollars?", "reference": "Not stated", "answerable": False},
            ],
        }]}), encoding="utf-8")

    def call(self, *args):
        from io import StringIO
        from django.core.management import call_command
        out = StringIO()
        call_command(
            "eval_models", "--eval-set", str(self.eval_set), "--papers-dir", str(self.papers),
            "--out", str(self.root / "out"), "--no-download", "--workers", "2", *args, stdout=out,
        )
        return out.getvalue()

    def test_dry_run_calls_no_model(self):
        with mock_llm() as fake:
            output = self.call("--models", "a/one,b/two", "--dry-run")
            fake.assert_not_called()
        self.assertIn("2 models x 5 calls = 10 calls", output)
        self.assertFalse((self.root / "out").exists())

    def test_run_writes_scores_and_side_by_side_report(self):
        import json

        def reply(messages, kwargs):
            system = messages[0]["content"]
            if kwargs["model"] == "b/two" and "Extract the following metadata" in system:
                return "no json, sorry"
            if "Extract the following metadata" in system:
                return '{"title": "Tiny Paper About Zebrafish", "year": 2025}'
            if "Extract technical terms" in system:
                return '{"terms": ["BLEU", "zebrafish"]}'
            if "Summarize this document" in system:
                return "A tiny summary."
            if "dollars" in messages[-1]["content"]:
                return "The excerpts do not mention the cost."
            return "The BLEU score is 28.4 [1], see also [9]."

        with mock_llm() as fake:
            fake.set_chat_responder(reply, cost=0.0002, host="DeepInfra")
            with self.assertLogs("library.services.llm", level="WARNING"):
                self.call("--models", "a/one,b/two")
            sent_models = {c.kwargs["model"] for c in fake.chat_calls}
            purposes = {u.purpose for u in fake.usages}

        self.assertEqual(sent_models, {"a/one", "b/two"})
        self.assertTrue(all("models" not in c.kwargs.get("extra_body", {}) for c in fake.chat_calls))
        self.assertEqual(purposes, {"eval_metadata", "eval_summary", "eval_terms", "eval_answer"})
        results = json.loads((self.root / "out" / "results.json").read_text(encoding="utf-8"))
        one, two = results["scores"]["a/one"], results["scores"]["b/two"]
        self.assertEqual((one["metadata_json_valid"], one["metadata_title_correct"]), (1, 1))
        self.assertEqual((two["metadata_json_valid"], two["errors"]), (0, 0))
        self.assertEqual((one["terms_json_valid"], one["summaries_non_empty"]), (1, 1))
        self.assertEqual((one["answers_cited"], one["answers_invalid_citations"]), (1, 1))
        self.assertEqual((one["declined_unanswerable"], one["declined_answerable"]), (1, 0))
        self.assertAlmostEqual(one["cost_usd"], 0.001)  # 5 calls x $0.0002
        self.assertEqual(one["hosts"], {"DeepInfra": 5})
        report = (self.root / "out" / "report.md").read_text(encoding="utf-8")
        self.assertIn("| Metadata valid JSON | 1 / 1 | 0 / 1 |", report)
        self.assertIn("### q2. What does it cost in dollars?", report)
        self.assertIn("The excerpts do not mention the cost.", report)
        self.assertIn("cites missing [9]", report)

    def test_requires_key_and_pdfs(self):
        from django.core.management.base import CommandError
        with override_settings(LLM_API_KEY=""), self.assertRaisesMessage(CommandError, "LLM_API_KEY"):
            self.call()
        (self.papers / "tiny.pdf").unlink()
        with self.assertRaisesMessage(CommandError, "tiny"):
            self.call("--dry-run")


def _openrouter_400(message):
    import httpx
    import openai
    request = httpx.Request("POST", "https://openrouter.ai/api/v1/chat/completions")
    return openai.BadRequestError(message, response=httpx.Response(400, request=request), body=None)


MANDATORY = "Error code: 400 - Reasoning is mandatory for this endpoint and cannot be disabled."


@override_settings(**OPENROUTER_SETTINGS)
class MandatoryReasoningTestCase(MockLLMMixin, TestCase):
    """Models that can't turn reasoning off are retried once at effort=minimal."""

    def setUp(self):
        super().setUp()
        from .services import llm
        self.mod = llm

    def test_chat_retries_at_minimal(self):
        self.llm.set_chat_sequence([_openrouter_400(MANDATORY), "answer"])
        result = self.mod.chat([{"role": "user", "content": "hi"}], purpose="rag")
        self.assertEqual(result.text, "answer")
        first, second = self.llm.chat_calls
        self.assertEqual(first.kwargs["extra_body"]["reasoning"]["effort"], "none")
        self.assertEqual(second.kwargs["extra_body"]["reasoning"], {"effort": "minimal", "exclude": True})
        self.assertEqual(second.kwargs["extra_body"]["models"], first.kwargs["extra_body"]["models"])

    def test_stream_retries_at_minimal(self):
        stream = _fake_stream_chunks(["ok"])
        self.llm.client.chat.completions.create.side_effect = [_openrouter_400(MANDATORY), stream]
        result = self.mod.chat_stream([{"role": "user", "content": "hi"}], purpose="rag")
        self.assertEqual("".join(result), "ok")
        second = self.llm.chat_calls[1].kwargs
        self.assertTrue(second["stream"])
        self.assertEqual(second["extra_body"]["reasoning"]["effort"], "minimal")

    def test_other_errors_are_not_retried(self):
        import openai
        self.llm.set_chat_sequence([_openrouter_400("Error code: 400 - context length exceeded")])
        with self.assertRaises(openai.BadRequestError):
            self.mod.chat([{"role": "user", "content": "hi"}], purpose="rag")
        self.assertEqual(len(self.llm.chat_calls), 1)

    @override_settings(LLM_REASONING_EFFORT="low")
    def test_not_retried_when_effort_was_not_none(self):
        import openai
        self.llm.set_chat_sequence([_openrouter_400(MANDATORY)])
        with self.assertRaises(openai.BadRequestError):
            self.mod.chat([{"role": "user", "content": "hi"}], purpose="rag")
        self.assertEqual(len(self.llm.chat_calls), 1)


# ---------------------------------------------------------------------------
# Embeddings on OpenRouter (specs/ai-providers.md Phase B)
# ---------------------------------------------------------------------------

EMBED_SETTINGS = dict(
    OPENROUTER_SETTINGS,
    EMBED_MODEL="qwen/qwen3-embedding-8b",
    EMBED_DIMENSIONS=4,
    EMBED_QUERY_INSTRUCTION="Find the passage",
    EMBED_BATCH_SIZE=2,
)


@override_settings(**EMBED_SETTINGS)
class EmbeddingsTestCase(MockLLMMixin, TestCase):
    """llm.embed() asks OpenRouter for EMBED_DIMENSIONS, prefixes queries, and fits what comes back."""

    llm_defaults = {"embedding": [1.0, 0.0, 0.0, 0.0]}

    def setUp(self):
        super().setUp()
        from .services import llm
        self.mod = llm

    def test_document_request(self):
        self.mod.embed(["chunk one", "chunk two"], purpose="document_embeddings")
        kwargs = self.llm.embed_calls[0].kwargs
        self.assertEqual(kwargs["model"], "qwen/qwen3-embedding-8b")
        self.assertEqual(kwargs["input"], ["chunk one", "chunk two"])  # documents get no instruction
        self.assertEqual((kwargs["dimensions"], kwargs["encoding_format"]), (4, "float"))
        self.assertEqual(kwargs["extra_body"], {"provider": {"sort": "price"}})
        self.llm.get_client_mock.assert_called_with("embed")

    def test_queries_get_the_instruction(self):
        self.mod.embed(["what is attention?"], purpose="query_embedding", input_type="query")
        self.assertEqual(
            self.llm.embed_calls[0].kwargs["input"], ["Instruct: Find the passage\nQuery:what is attention?"]
        )

    @override_settings(EMBED_QUERY_INSTRUCTION="")
    def test_empty_instruction_embeds_the_query_as_is(self):
        self.mod.embed(["what is attention?"], purpose="query_embedding", input_type="query")
        self.assertEqual(self.llm.embed_calls[0].kwargs["input"], ["what is attention?"])

    def test_unknown_input_type_is_rejected(self):
        with self.assertRaises(ValueError):
            self.mod.embed(["x"], purpose="query_embedding", input_type="passage")
        self.assertEqual(self.llm.embed_calls, [])

    def test_empty_input_makes_no_request(self):
        self.assertEqual(self.mod.embed([], purpose="document_embeddings"), [])
        self.assertEqual(self.llm.embed_calls, [])

    def test_longer_vectors_are_truncated_and_normalised(self):
        # A host that ignores `dimensions` returns the full vector: keep the first 4 values at unit length.
        self.llm.set_embeddings(default_vector=[3.0, 4.0, 12.0, 0.0, 99.0, -99.0])
        with self.assertLogs("library.services.llm", level="INFO") as logs:
            [vector] = self.mod.embed(["x"], purpose="document_embeddings")
        for got, want in zip(vector, [3 / 13, 4 / 13, 12 / 13, 0.0]):
            self.assertAlmostEqual(got, want)
        self.assertTrue(any("truncating to 4" in line for line in logs.output))

    def test_right_size_vectors_are_normalised(self):
        self.llm.set_embeddings(default_vector=[0.0, 0.0, 0.0, 2.0])
        self.assertEqual(self.mod.embed(["x"], purpose="document_embeddings"), [[0.0, 0.0, 0.0, 1.0]])

    def test_short_vectors_raise_but_usage_is_still_reported(self):
        self.llm.set_embeddings(default_vector=[1.0, 0.0])
        with self.assertRaises(self.mod.EmbeddingError):
            self.mod.embed(["x"], purpose="document_embeddings")
        self.assertEqual([u.kind for u in self.llm.usages], ["embed"])

    def test_missing_vectors_raise(self):
        response = mock.MagicMock()
        response.data = [mock.MagicMock(index=0, embedding=[1.0, 0.0, 0.0, 0.0])]
        self.llm.client.embeddings.create.side_effect = None
        self.llm.client.embeddings.create.return_value = response
        with self.assertRaisesRegex(self.mod.EmbeddingError, "asked for 2 embeddings, got 1"):
            self.mod.embed(["a", "b"], purpose="document_embeddings")

    def test_zero_vector_raises(self):
        with self.assertRaises(self.mod.EmbeddingError):
            self.mod.fit_dimensions([0.0, 0.0, 0.0, 0.0], 4)

    def test_usage_records_cost_host_and_items(self):
        self.llm.set_embeddings(prompt_tokens=11, cost=1.1e-07, host="Nebius")
        self.mod.embed(["a", "b"], purpose="document_embeddings", user=7)
        [usage] = self.llm.usages
        self.assertEqual(
            (usage.kind, usage.provider, usage.model, usage.input_tokens, usage.items, usage.cost_usd, usage.host,
             usage.user_id),
            ("embed", "openrouter", "qwen/qwen3-embedding-8b", 11, 2, 1.1e-07, "Nebius", 7),
        )

    @override_settings(LLM_BASE_URL="https://api.openai.com/v1")
    def test_other_base_urls_get_no_provider_routing(self):
        self.mod.embed(["x"], purpose="document_embeddings")
        self.assertNotIn("extra_body", self.llm.embed_calls[0].kwargs)
        self.assertEqual(self.llm.embed_calls[0].kwargs["dimensions"], 4)


@override_settings(**EMBED_SETTINGS)
class EmbeddingBatchTestCase(MockLLMMixin, TestCase):
    """embedding_utils splits documents into EMBED_BATCH_SIZE requests and retries each on its own."""

    llm_defaults = {"embedding": [1.0, 0.0, 0.0, 0.0]}

    def test_documents_are_sent_in_batches(self):
        from .embedding_utils import generate_embeddings_batch
        vectors = generate_embeddings_batch(["a", "b", "c", "d", "e"])
        self.assertEqual(len(vectors), 5)
        self.assertEqual([call.kwargs["input"] for call in self.llm.embed_calls], [["a", "b"], ["c", "d"], ["e"]])
        self.assertEqual({u.purpose for u in self.llm.usages}, {"document_embeddings"})

    def test_a_failed_batch_is_retried_without_redoing_earlier_ones(self):
        from .embedding_utils import generate_embeddings_batch
        ok = self.llm.client.embeddings.create.side_effect
        outcomes = iter([None, RuntimeError("429 rate limited"), None, None])

        def flaky(*args, **kwargs):
            error = next(outcomes)
            if error:
                raise error
            return ok(*args, **kwargs)

        self.llm.client.embeddings.create.side_effect = flaky
        with mock.patch("library.embedding_utils.time.sleep") as sleep:
            vectors = generate_embeddings_batch(["a", "b", "c", "d", "e"])
        self.assertEqual(len(vectors), 5)
        self.assertEqual(
            [call.kwargs["input"] for call in self.llm.embed_calls], [["a", "b"], ["c", "d"], ["c", "d"], ["e"]]
        )
        sleep.assert_called_once_with(1)

    def test_query_embedding_uses_the_instruction(self):
        from .embedding_utils import generate_embedding
        self.assertEqual(generate_embedding("  attention?  "), [1.0, 0.0, 0.0, 0.0])
        self.assertEqual(self.llm.embed_calls[0].kwargs["input"], ["Instruct: Find the passage\nQuery:attention?"])
        self.assertEqual(self.llm.usages[0].purpose, "query_embedding")


class EmbeddingChecksTestCase(TestCase):
    """System check library.E001 (EMBED_DIMENSIONS vs the vector columns) and W001 (old EMBEDDING_MODEL)."""

    def test_default_settings_match_the_columns(self):
        from .checks import embedding_dimension_errors
        self.assertEqual(embedding_dimension_errors(), [])

    @override_settings(EMBED_DIMENSIONS=768)
    def test_mismatch_is_an_error(self):
        from django.core import checks
        errors = [e for e in checks.run_checks() if e.id == "library.E001"]
        self.assertEqual(len(errors), 2)  # DocumentChunk and WebClipChunk
        self.assertIn("EMBED_DIMENSIONS is 768", errors[0].msg)
        self.assertIn(f"EMBED_DIMENSIONS={EMBEDDING_DIMENSIONS}", errors[0].hint)

    @override_settings(EMBED_DIMENSIONS=768)
    def test_celery_worker_refuses_to_start_on_a_mismatch(self):
        from django.core.exceptions import ImproperlyConfigured
        from config.celery import check_embedding_dimensions
        with self.assertRaisesRegex(ImproperlyConfigured, "EMBED_DIMENSIONS is 768"):
            check_embedding_dimensions()

    def test_old_embedding_model_and_openai_key_variables_warn(self):
        import os
        from .checks import check_removed_embedding_settings
        with mock.patch.dict(os.environ, {"EMBEDDING_MODEL": "text-embedding-3-small", "OPENAI_API_KEY": "sk-old"}):
            ids = {w.id for w in check_removed_embedding_settings()}
            self.assertEqual(ids, {"library.W001", "library.W002"})
            del os.environ["EMBEDDING_MODEL"]
            del os.environ["OPENAI_API_KEY"]
            self.assertEqual(check_removed_embedding_settings(), [])


class VectorSearchTestCase(TestCase):
    """
    The chunk tables' HNSW index must not starve filtered searches: rag.vector_search() turns on
    pgvector's iterative scan, so a search filtered to a few rows still gets its LIMIT.
    """

    def setUp(self):
        from .models import DocumentChunk
        owner = User.objects.create_user(username="hnsw_owner", password="pw")
        self.doc = Document.objects.create(
            owner=owner, title="HNSW doc", has_embeddings=True,
            file=SimpleUploadedFile("hnsw.pdf", b"%PDF fake", content_type="application/pdf"),
        )
        self.addCleanup(lambda: self.doc.file.storage.delete(self.doc.file.name))
        # 30 chunks close to the query, then 5 far-away ones that the filter below selects. Each has a
        # direction of its own (duplicate vectors make a poor HNSW graph).
        def vec(head, i):
            v = _vec(*head)
            v[2 + i] = 0.1
            return v

        rows = [(i, vec((1.0, 0.0), i), 1) for i in range(30)]
        rows += [(30 + i, vec((0.01 * i, 1.0), 30 + i), 7) for i in range(5)]  # chunk 34 is the closest
        DocumentChunk.objects.bulk_create([
            DocumentChunk(document=self.doc, chunk_index=i, page_number=0, text=f"chunk {i}", embedding=v, token_count=t)
            for i, v, t in rows
        ])
        # Rebuild the index from this test's rows only: the kept test database's index also holds the
        # rolled-back rows of earlier tests, which would make the scan below depend on test order.
        from django.db import connection
        with connection.cursor() as cursor:
            cursor.execute("REINDEX INDEX doc_chunk_embedding_hnsw")
        self.query = _vec(1.0, 0.0)

    def force_hnsw_plan(self):
        from django.db import connection
        with connection.cursor() as cursor:
            # Make the planner use the HNSW index (not a scan + sort), and keep its candidate list short.
            cursor.execute("SET LOCAL enable_seqscan = off")
            cursor.execute("SET LOCAL enable_sort = off")
            cursor.execute("SET LOCAL hnsw.ef_search = 10")

    def far_chunks(self):
        from .models import DocumentChunk
        return DocumentChunk.objects.filter(token_count=7)

    def test_iterative_scan_is_set_inside_the_block(self):
        from django.db import connection
        from .services import rag
        with rag.vector_search():
            with connection.cursor() as cursor:
                cursor.execute("SHOW hnsw.iterative_scan")
                self.assertEqual(cursor.fetchone()[0], "strict_order")

    def test_filtered_search_gets_its_limit_through_the_hnsw_index(self):
        from pgvector.django import CosineDistance
        from .services import rag
        self.force_hnsw_plan()
        plain = list(
            self.far_chunks().annotate(distance=CosineDistance("embedding", self.query)).order_by("distance")[:5]
        )
        # Without iterative scans the index hands over its 10 nearest rows, none of which pass the filter.
        self.assertLess(len(plain), 5)

        found = rag.retrieve_chunks(self.query, self.far_chunks(), limit=5)
        self.assertEqual([c.text for c in found], [f"chunk {30 + i}" for i in range(4, -1, -1)])

    def test_semantic_search_endpoint_uses_it(self):
        from .services import rag
        self.force_hnsw_plan()
        client = APIClient()
        client.force_authenticate(self.doc.owner)
        with override_settings(ENABLE_EMBEDDINGS=True), \
                mock.patch("library.embedding_utils.generate_embedding", return_value=_vec(0.0, 1.0)), \
                mock.patch.object(rag, "vector_search", wraps=rag.vector_search) as spy:
            r = client.post("/api/v1/library/documents/semantic_search/", {"query": "far"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual([d["id"] for d in r.data["documents"]], [self.doc.id])
        self.assertTrue(spy.called)


@override_settings(LLM_API_KEY="test-key", ENABLE_EMBEDDINGS=True, CHUNK_SIZE=500, CHUNK_OVERLAP=50)
class ReembedCommandTestCase(MockLLMMixin, TestCase):
    """manage.py reembed rebuilds chunks for processed documents and web clips that have none."""

    def setUp(self):
        super().setUp()
        from .models import ProcessingStatus, WebClip
        self.user = User.objects.create_user(username="reembed_user", password="pw")
        self.doc = Document.objects.create(
            owner=self.user, title="reembed-paper", processing_status=ProcessingStatus.COMPLETED,
            file=SimpleUploadedFile("reembed.pdf", _pdf_bytes(pages=["First page text.", "Second page text."]),
                                    content_type="application/pdf"),
        )
        self.addCleanup(lambda: self.doc.file.storage.delete(self.doc.file.name))
        self.pending = Document.objects.create(
            owner=self.user, title="still processing", processing_status=ProcessingStatus.PENDING,
            file=SimpleUploadedFile("pending.pdf", b"%PDF fake", content_type="application/pdf"),
        )
        self.addCleanup(lambda: self.pending.file.storage.delete(self.pending.file.name))
        self.clip = WebClip.objects.create(
            owner=self.user, url="https://example.org/a", title="Clip", extracted_text="Some clipped article text.",
        )

    def run_command(self, *args):
        from io import StringIO
        from django.core.management import call_command
        out, err = StringIO(), StringIO()
        call_command("reembed", *args, stdout=out, stderr=err)
        return out.getvalue(), err.getvalue()

    def test_dry_run_counts_without_ai_calls(self):
        out, _ = self.run_command("--dry-run")
        self.llm.assert_not_called()
        self.assertIn("1 document(s) and 1 web clip(s)", out)
        self.assertIn(f"document {self.doc.id}: 2 chunk(s)", out)
        self.assertFalse(self.doc.chunks.exists())

    def test_embeds_missing_documents_and_clips(self):
        out, _ = self.run_command()
        self.doc.refresh_from_db()
        self.clip.refresh_from_db()
        self.assertTrue(self.doc.has_embeddings)
        self.assertEqual(list(self.doc.chunks.values_list("page_number", flat=True)), [0, 1])
        self.assertTrue(self.clip.has_embeddings)
        self.assertEqual(self.clip.chunks.count(), 1)
        self.assertFalse(self.pending.chunks.exists())
        self.assertEqual(
            sorted(u.purpose for u in self.llm.usages), ["document_embeddings", "web_clip_embeddings"]
        )
        self.assertIn("2 item(s), 3 chunk(s)", out)

        # Already embedded: a second run does nothing unless --all.
        self.llm.usages.clear()
        out, _ = self.run_command()
        self.assertIn("0 document(s) and 0 web clip(s)", out)
        self.run_command("--all")
        self.assertEqual(len(self.llm.usages), 2)

    def test_failures_are_reported_and_the_rest_continue(self):
        self.llm.client.embeddings.create.side_effect = RuntimeError("provider down")
        with mock.patch("library.embedding_utils.time.sleep"):
            out, err = self.run_command()
        self.assertIn(f"document {self.doc.id}: failed", err)
        self.assertIn(f"web clip {self.clip.id}: failed", err)
        self.assertIn("2 failed", out)

    @override_settings(LLM_API_KEY="")
    def test_needs_an_api_key(self):
        from django.core.management.base import CommandError
        with self.assertRaisesRegex(CommandError, "LLM_API_KEY"):
            self.run_command()


class CitationAndMetadataPromptTestCase(TestCase):
    """Tests for CitationGenerator author formatting and metadata extraction prompt."""

    def _make_doc(self, **kwargs):
        defaults = dict(
            title="fallback.pdf",
            extracted_title="Sources set the ceiling: claim-level verification of LLM-written drug interaction explanations",
            author="Nazeef Tawfeeq Jalal, Obayed Ur Rahman, Shumaiha Rahman, Sami Uddin, Riasat Khan",
            publication_year=2025,
            journal="Journal of Biomedical Informatics",
            volume="162",
            issue="3",
            pages="101-115",
            doi="10.1016/j.jbi.2025.101",
        )
        defaults.update(kwargs)
        return Document(**defaults)

    def test_apa_formats_author_initials_and_ampersand(self):
        from library.services.citation_generator import CitationGenerator

        cit = CitationGenerator(self._make_doc()).generate("apa")
        self.assertTrue(
            cit.startswith(
                "Jalal, N. T., Rahman, O. U., Rahman, S., Uddin, S., & Khan, R. (2025)."
            ),
            cit,
        )

    def test_mla_and_chicago_invert_first_author(self):
        from library.services.citation_generator import CitationGenerator

        doc2 = self._make_doc(author="Nazeef Tawfeeq Jalal, Obayed Ur Rahman")
        self.assertTrue(CitationGenerator(doc2).generate("mla").startswith("Jalal, Nazeef Tawfeeq, and Obayed Ur Rahman."))
        self.assertTrue(CitationGenerator(self._make_doc()).generate("mla").startswith("Jalal, Nazeef Tawfeeq, et al."))
        self.assertTrue(CitationGenerator(doc2).generate("chicago").startswith("Jalal, Nazeef Tawfeeq, and Obayed Ur Rahman."))
        self.assertTrue(CitationGenerator(self._make_doc()).generate("chicago").startswith("Jalal, Nazeef Tawfeeq, et al."))

    def test_ieee_and_harvard_author_formatting(self):
        from library.services.citation_generator import CitationGenerator

        doc2 = self._make_doc(author="Nazeef Tawfeeq Jalal, Obayed Ur Rahman")
        self.assertTrue(CitationGenerator(doc2).generate("ieee").startswith("N. T. Jalal and O. U. Rahman, \"Sources"))
        self.assertTrue(CitationGenerator(self._make_doc()).generate("ieee").startswith("N. T. Jalal et al., \"Sources"))
        self.assertTrue(CitationGenerator(doc2).generate("harvard").startswith("Jalal, N. T. and Rahman, O. U. (2025)"))
        self.assertTrue(CitationGenerator(self._make_doc()).generate("harvard").startswith("Jalal, N. T. et al. (2025)"))

    def test_bibtex_uses_and_separator_and_ascii_key(self):
        from library.services.citation_generator import CitationGenerator

        bib = CitationGenerator(self._make_doc(author="José García-López, Obayed Ur Rahman")).generate("bibtex")
        self.assertIn("@article{garcialopez2025,", bib)
        self.assertIn("author = {José García-López and Obayed Ur Rahman},", bib)

    def test_single_token_organization_author_preserved(self):
        from library.services.citation_generator import CitationGenerator

        doc = self._make_doc(author="OpenAI")
        self.assertTrue(CitationGenerator(doc).generate("apa").startswith("OpenAI. (2025)."))
        self.assertTrue(CitationGenerator(doc).generate("ieee").startswith("OpenAI, \"Sources"))

    def test_metadata_prompt_instructs_stripping_superscript_affiliations(self):
        from library.tasks import METADATA_SYSTEM_PROMPT

        self.assertIn("superscript affiliation", METADATA_SYSTEM_PROMPT.lower())
        self.assertIn("First Last", METADATA_SYSTEM_PROMPT)


class ApplyMetadataTestCase(TestCase):
    """The LLM's metadata reply is stored best-effort: a bad URL is dropped, not fatal."""

    def setUp(self):
        self.user = User.objects.create_user(username="meta", password="testpass123")
        self.doc = Document.objects.create(
            owner=self.user, title="paper",
            file=SimpleUploadedFile("paper.pdf", tiny_pdf(), content_type="application/pdf"),
        )

    def test_invalid_url_is_ignored_and_the_rest_is_saved(self):
        from .tasks import apply_metadata
        # Document.save() runs full_clean(): one bad value used to fail the whole document.
        apply_metadata(self.doc, {"title": "Real title", "url": "arxiv.org/abs/2201.11903 [cs.CL]", "year": 2022})
        self.doc.refresh_from_db()
        self.assertEqual((self.doc.extracted_title, self.doc.publication_year, self.doc.url), ("Real title", 2022, ""))

    def test_valid_url_gets_https(self):
        from .tasks import apply_metadata
        apply_metadata(self.doc, {"url": "arxiv.org/abs/2201.11903"})
        self.doc.refresh_from_db()
        self.assertEqual(self.doc.url, "https://arxiv.org/abs/2201.11903")


class DocumentMetadataPatchTestCase(TestCase):
    """Owner-only PATCH for bibliographic metadata fields and all-style citation response."""

    def setUp(self):
        from .models import DocumentShare, Folder, ShareRole

        self.owner = User.objects.create_user(username="meta_owner", password="testpass123")
        self.viewer = User.objects.create_user(username="meta_viewer", password="testpass123")
        self.commenter = User.objects.create_user(username="meta_commenter", password="testpass123")
        self.stranger = User.objects.create_user(username="meta_stranger", password="testpass123")
        self.folder = Folder.objects.create(owner=self.owner, name="Shared Papers")
        self.doc = Document.objects.create(
            owner=self.owner,
            folder=self.folder,
            title="original-file",
            file=SimpleUploadedFile("paper.pdf", tiny_pdf(), content_type="application/pdf"),
            processing_status="completed",
            summary="Original AI summary",
        )
        DocumentShare.objects.create(document=self.doc, user=self.viewer, role=ShareRole.VIEWER, created_by=self.owner)
        DocumentShare.objects.create(document=self.doc, user=self.commenter, role=ShareRole.COMMENTER, created_by=self.owner)
        self.url = f"/api/v1/library/documents/{self.doc.id}/"
        self.citation_url = f"/api/v1/library/documents/{self.doc.id}/citation/"

    def _client_for(self, user):
        client = APIClient()
        client.force_authenticate(user=user)
        return client

    def test_owner_can_patch_all_bibliographic_metadata_fields_even_when_shared(self):
        payload = {
            "extracted_title": "Attention Is All You Need",
            "author": "Ashish Vaswani, Noam Shazeer",
            "publication_year": 2017,
            "doi": "https://doi.org/10.48550/arXiv.1706.03762",
            "journal": "NeurIPS",
            "volume": "30",
            "issue": "1",
            "pages": "5998-6008",
            "url": "https://arxiv.org/abs/1706.03762",
            "publisher": "Curran Associates",
        }
        res = self._client_for(self.owner).patch(self.url, payload, format="json")
        self.assertEqual(res.status_code, 200, res.content)
        self.doc.refresh_from_db()
        self.assertEqual(self.doc.extracted_title, "Attention Is All You Need")
        self.assertEqual(self.doc.author, "Ashish Vaswani, Noam Shazeer")
        self.assertEqual(self.doc.publication_year, 2017)
        self.assertEqual(self.doc.doi, "10.48550/arXiv.1706.03762")
        self.assertEqual(self.doc.journal, "NeurIPS")
        self.assertEqual(self.doc.volume, "30")
        self.assertEqual(self.doc.issue, "1")
        self.assertEqual(self.doc.pages, "5998-6008")
        self.assertEqual(self.doc.url, "https://arxiv.org/abs/1706.03762")
        self.assertEqual(self.doc.publisher, "Curran Associates")
        # Shares on the document must remain untouched when editing metadata.
        from .models import DocumentShare
        self.assertEqual(DocumentShare.objects.filter(document=self.doc).count(), 2)

        # Citation endpoint returns all 6 styles reflecting the updated metadata.
        cit_res = self._client_for(self.owner).get(self.citation_url, {"style": "apa"})
        self.assertEqual(cit_res.status_code, 200)
        self.assertIn("Vaswani, A., & Shazeer, N.", cit_res.data["citation"])
        self.assertEqual(
            set(cit_res.data["citations"].keys()),
            {"apa", "mla", "chicago", "ieee", "harvard", "bibtex"},
        )
        self.assertIn("10.48550/arXiv.1706.03762", cit_res.data["citations"]["bibtex"])

    def test_owner_can_clear_metadata_fields_and_year_with_empty_string_or_null(self):
        self.doc.extracted_title = "Some Title"
        self.doc.publication_year = 2022
        self.doc.doi = "10.1000/abc"
        self.doc.save()

        res = self._client_for(self.owner).patch(
            self.url,
            {"extracted_title": "", "publication_year": "", "doi": ""},
            format="json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.doc.refresh_from_db()
        self.assertEqual(self.doc.extracted_title, "")
        self.assertIsNone(self.doc.publication_year)
        self.assertEqual(self.doc.doi, "")

    def test_metadata_validation_rejects_bad_year_url_and_lengths(self):
        client = self._client_for(self.owner)
        for bad_payload, field in (
            ({"publication_year": 999}, "publication_year"),
            ({"publication_year": 2101}, "publication_year"),
            ({"url": "ftp://example.com/paper.pdf"}, "url"),
            ({"url": "not-a-url"}, "url"),
            ({"doi": "x" * 101}, "doi"),
            ({"pages": "1" * 51}, "pages"),
        ):
            res = client.patch(self.url, bad_payload, format="json")
            self.assertEqual(res.status_code, 400, f"Expected 400 for {bad_payload}")
            self.assertIn(field, res.data)

    def test_readonly_processing_fields_cannot_be_overwritten_via_patch(self):
        res = self._client_for(self.owner).patch(
            self.url,
            {"summary": "Hacked summary", "processing_status": "failed", "page_count": 999},
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        self.doc.refresh_from_db()
        self.assertEqual(self.doc.summary, "Original AI summary")
        self.assertEqual(self.doc.processing_status, "completed")
        self.assertEqual(self.doc.page_count, 0)

    def test_non_owners_cannot_patch_bibliographic_metadata(self):
        payload = {"extracted_title": "Unauthorized Edit", "author": "Mallory"}
        for user, expected_status in (
            (self.viewer, 403),
            (self.commenter, 403),
            (self.stranger, 404),
        ):
            res = self._client_for(user).patch(self.url, payload, format="json")
            self.assertEqual(res.status_code, expected_status)
        self.doc.refresh_from_db()
        self.assertEqual(self.doc.extracted_title, "")


class HealthCheckTestCase(TestCase):
    """`GET /api/v1/health/`: unauthenticated DB + Redis readiness probe."""

    url = "/api/v1/health/"

    def test_healthy_returns_200_without_auth(self):
        with mock.patch("config.health._check_redis", return_value=True):
            res = self.client.get(self.url)
        self.assertEqual(res.status_code, 200)
        self.assertIn("no-store", res["Cache-Control"])
        self.assertEqual(
            res.json(),
            {"status": "ok", "checks": {"database": "ok", "redis": "ok"}},
        )

    def test_redis_failure_returns_503_without_leaking_error(self):
        fake_client = mock.MagicMock()
        fake_client.ping.side_effect = RuntimeError("redis://secret-password@host:6379 refused")
        with mock.patch("config.health.redis.Redis.from_url", return_value=fake_client):
            with self.assertLogs("config.health", level="ERROR"):
                res = self.client.get(self.url)
        self.assertEqual(res.status_code, 503)
        self.assertEqual(
            res.json(),
            {"status": "error", "checks": {"database": "ok", "redis": "error"}},
        )
        self.assertNotIn("secret-password", res.content.decode())
        fake_client.close.assert_called_once()

    def test_database_failure_returns_503_without_leaking_error(self):
        with (
            mock.patch("config.health._check_database", return_value=False),
            mock.patch("config.health._check_redis", return_value=True),
        ):
            res = self.client.get(self.url)
        self.assertEqual(res.status_code, 503)
        self.assertEqual(
            res.json(),
            {"status": "error", "checks": {"database": "error", "redis": "ok"}},
        )

    def test_rejects_post(self):
        res = self.client.post(self.url)
        self.assertEqual(res.status_code, 405)

    @override_settings(SECURE_SSL_REDIRECT=True, SECURE_REDIRECT_EXEMPT=[r"^api/v1/health/$"])
    def test_exempt_from_ssl_redirect_for_internal_container_probes(self):
        with mock.patch("config.health._check_redis", return_value=True):
            res = self.client.get(self.url)
        self.assertEqual(res.status_code, 200)


class BehindCloudflareTunnelTestCase(TestCase):
    """
    The home server (specs/home-server.md §16.3–16.4): requests reach gunicorn only through
    cloudflared, which forwards Cloudflare's ``X-Forwarded-Proto: https`` and ``CF-Connecting-IP``.
    """

    TUNNEL = {"HTTP_HOST": "paperpal-api.example.com", "REMOTE_ADDR": "172.18.0.5"}  # cloudflared's container

    @override_settings(
        ALLOWED_HOSTS=["paperpal-api.example.com"],
        SECURE_PROXY_SSL_HEADER=("HTTP_X_FORWARDED_PROTO", "https"),
        SECURE_SSL_REDIRECT=True,
    )
    def test_https_at_the_edge_is_not_redirected_again(self):
        client = APIClient()
        res = client.get("/api/v1/accounts/csrf/", HTTP_X_FORWARDED_PROTO="https", **self.TUNNEL)
        self.assertEqual(res.status_code, 200)
        # Without the header Django would redirect to https:// (a loop if the proxy never sent it).
        res = client.get("/api/v1/accounts/csrf/", **self.TUNNEL)
        self.assertEqual(res.status_code, 301)
        self.assertEqual(res["Location"], "https://paperpal-api.example.com/api/v1/accounts/csrf/")

    @override_settings(
        ALLOWED_HOSTS=["paperpal-api.example.com"],
        SECURE_PROXY_SSL_HEADER=("HTTP_X_FORWARDED_PROTO", "https"),
    )
    def test_absolute_urls_use_https_so_oauth_callbacks_match(self):
        from django.test import RequestFactory

        request = RequestFactory().get("/accounts/google/login/", HTTP_X_FORWARDED_PROTO="https", **self.TUNNEL)
        self.assertTrue(request.is_secure())
        self.assertEqual(
            request.build_absolute_uri("/accounts/google/login/callback/"),
            "https://paperpal-api.example.com/accounts/google/login/callback/",
        )

    @override_settings(ALLAUTH_TRUSTED_CLIENT_IP_HEADER="CF-Connecting-IP", ALLAUTH_TRUSTED_PROXY_COUNT=0)
    def test_client_ip_is_cf_connecting_ip_and_ignores_a_forged_forwarded_for(self):
        from django.test import RequestFactory

        from accounts.views import get_client_ip

        factory = RequestFactory()
        request = factory.get(
            "/", HTTP_CF_CONNECTING_IP="203.0.113.7", HTTP_X_FORWARDED_FOR="10.9.9.9, 203.0.113.7", **self.TUNNEL
        )
        self.assertEqual(get_client_ip(request), "203.0.113.7")
        # No header (e.g. the container healthcheck): the direct peer.
        self.assertEqual(get_client_ip(factory.get("/", **self.TUNNEL)), "172.18.0.5")

    @override_settings(ALLAUTH_TRUSTED_CLIENT_IP_HEADER="CF-Connecting-IP", ALLAUTH_TRUSTED_PROXY_COUNT=0)
    def test_demo_throttle_keys_each_visitor_by_their_own_ip(self):
        from django.test import RequestFactory

        from accounts.demo import get_or_create_demo_user
        from library.throttling import UserScopedRateThrottle

        demo = get_or_create_demo_user()
        throttle = UserScopedRateThrottle()
        throttle.scope = "ai"
        keys = set()
        for ip in ("203.0.113.7", "198.51.100.2"):
            request = RequestFactory().get("/", HTTP_CF_CONNECTING_IP=ip, **self.TUNNEL)
            request.user = demo
            keys.add(throttle.get_cache_key(request, None))
        self.assertEqual(len(keys), 2)


class ProductionHardeningTestCase(TestCase):
    """Production settings, private R2 presigned URLs, check --deploy, and export re-signing."""

    PROD_SECRET = "p0r1o2d3-4s5e6c7r8e9t-0k1e2y3-4f5o6r7-8d9e0p1l2o3y4-5c6h7e8c9k0"

    def _run_python(self, code: str, **env):
        import os
        import subprocess
        import sys
        from django.conf import settings as django_settings

        base_env = {
            **os.environ,
            "DEBUG": "False",
            "SECRET_KEY": self.PROD_SECRET,
            "DATABASE_URL": "postgres://u:p@localhost:5432/db",
            "ALLOWED_HOSTS": "api.paperpal.example.com",
            "FRONTEND_URL": "https://paperpal.example.com",
            "CORS_ORIGINS": "",
            "CSRF_TRUSTED_ORIGINS": "",
            "USE_R2": "0",
            "SENTRY_DSN": "",
            "R2_PUBLIC_BASE": "",
            "R2_QUERYSTRING_AUTH": "",
            "SECURE_PROXY_SSL_HEADER": "",
            "SECURE_SSL_REDIRECT": "",
            "SECURE_HSTS_SECONDS": "",
            "SECURE_HSTS_INCLUDE_SUBDOMAINS": "",
            "SECURE_HSTS_PRELOAD": "",
            "SESSION_COOKIE_DOMAIN": "",
            "CSRF_COOKIE_DOMAIN": "",
            "DB_CONN_MAX_AGE": "",
        }
        base_env.pop("LLM_PROVIDER_PREFERENCES", None)
        base_env.update(env)
        return subprocess.run(
            [sys.executable, "-c", code],
            cwd=django_settings.BASE_DIR,
            env=base_env,
            capture_output=True,
            text=True,
            timeout=60,
        )

    def test_production_defaults_and_cors_isolation(self):
        import json

        code = (
            "import json, config.settings as s; "
            "print(json.dumps({"
            "'proxy': list(s.SECURE_PROXY_SSL_HEADER) if s.SECURE_PROXY_SSL_HEADER else None,"
            "'ssl_redirect': s.SECURE_SSL_REDIRECT,"
            "'hsts': s.SECURE_HSTS_SECONDS,"
            "'hsts_sub': s.SECURE_HSTS_INCLUDE_SUBDOMAINS,"
            "'hsts_preload': s.SECURE_HSTS_PRELOAD,"
            "'sess_secure': s.SESSION_COOKIE_SECURE,"
            "'sess_httponly': s.SESSION_COOKIE_HTTPONLY,"
            "'csrf_secure': s.CSRF_COOKIE_SECURE,"
            "'conn_max_age': s.DATABASES['default']['CONN_MAX_AGE'],"
            "'conn_health': s.DATABASES['default']['CONN_HEALTH_CHECKS'],"
            "'cors': s.CORS_ALLOWED_ORIGINS,"
            "'csrf_trusted': s.CSRF_TRUSTED_ORIGINS,"
            "'staticfiles': s.STORAGES['staticfiles']['BACKEND'],"
            "'whitenoise': 'whitenoise.middleware.WhiteNoiseMiddleware' in s.MIDDLEWARE,"
            "'llm_provider': s.LLM_PROVIDER_PREFERENCES,"
            "'max_bulk_mb': s.MAX_BULK_MB,"
            "}))"
        )
        r = self._run_python(code)
        self.assertEqual(r.returncode, 0, r.stderr)
        data = json.loads(r.stdout)
        self.assertEqual(data["proxy"], ["HTTP_X_FORWARDED_PROTO", "https"])
        self.assertTrue(data["ssl_redirect"])
        self.assertEqual(data["hsts"], 31536000)
        self.assertTrue(data["hsts_sub"])
        self.assertTrue(data["hsts_preload"])
        self.assertTrue(data["sess_secure"])
        self.assertTrue(data["sess_httponly"])
        self.assertTrue(data["csrf_secure"])
        self.assertEqual(data["conn_max_age"], 60)
        self.assertTrue(data["conn_health"])
        self.assertEqual(
            data["cors"],
            ["https://paperpal.example.com", "chrome-extension://mmiklkblpnbgbfefbgdlojnmfmnbblip"],
        )
        self.assertEqual(data["csrf_trusted"], ["https://paperpal.example.com"])
        self.assertEqual(data["staticfiles"], "whitenoise.storage.CompressedManifestStaticFilesStorage")
        self.assertTrue(data["whitenoise"])
        # Only AI hosts that don't store or train on prompts (privacy page), cheapest first.
        self.assertEqual(data["llm_provider"], {"sort": "price", "data_collection": "deny"})
        # Folder uploads stay under Cloudflare's 100 MB request limit.
        self.assertEqual(data["max_bulk_mb"], 90)

    def test_sentry_starts_and_collects_no_personal_data(self):
        # Settings only call sentry_sdk.init() when SENTRY_DSN is set outside tests, so the suite
        # never ran it; an option the SDK no longer knows then broke every process on the server.
        import json

        code = (
            "import json, config.settings as s, sentry_sdk; "
            "c = sentry_sdk.get_client(); dc = c.options['data_collection']; "
            "print(json.dumps({'active': c.is_active(), 'user_info': dc['user_info'], "
            "'cookies': dc['cookies']['mode'], 'bodies': dc['http_bodies'], "
            "'gen_ai': dc['gen_ai'], 'sql': dc['database_query_data']}))"
        )
        r = self._run_python(code, SENTRY_DSN="https://public@o0.ingest.sentry.io/0")
        self.assertEqual(r.returncode, 0, r.stderr)
        data = json.loads(r.stdout.strip().splitlines()[-1])
        self.assertTrue(data["active"])
        self.assertFalse(data["user_info"])  # no user id, email, username or IP address
        self.assertEqual(data["cookies"], "off")
        self.assertEqual(data["bodies"], [])
        self.assertEqual(data["gen_ai"], {"inputs": False, "outputs": False})
        self.assertFalse(data["sql"])

    def test_private_r2_presigned_urls_ignore_public_base(self):
        import json

        code = (
            "import json, config.settings as s; "
            "print(json.dumps({"
            "'auth': s.AWS_QUERYSTRING_AUTH,"
            "'expire': s.AWS_QUERYSTRING_EXPIRE,"
            "'custom_domain': s.AWS_S3_CUSTOM_DOMAIN,"
            "'backend': s.STORAGES['default']['BACKEND'],"
            "}))"
        )
        r = self._run_python(
            code,
            USE_R2="1",
            R2_ACCESS_KEY_ID="k",
            R2_SECRET_ACCESS_KEY="s",
            R2_BUCKET_NAME="paperpal-prod",
            R2_ENDPOINT_URL="https://acct.r2.cloudflarestorage.com",
            R2_PUBLIC_BASE="https://pub-old.r2.dev",
        )
        self.assertEqual(r.returncode, 0, r.stderr)
        data = json.loads(r.stdout)
        self.assertTrue(data["auth"])
        self.assertEqual(data["expire"], 3600)
        self.assertIsNone(data["custom_domain"])
        self.assertEqual(data["backend"], "storages.backends.s3boto3.S3Boto3Storage")

    def test_production_security_env_overrides(self):
        import json

        code = (
            "import json, config.settings as s; "
            "print(json.dumps({"
            "'proxy': list(s.SECURE_PROXY_SSL_HEADER) if s.SECURE_PROXY_SSL_HEADER else None,"
            "'ssl_redirect': s.SECURE_SSL_REDIRECT,"
            "'hsts': s.SECURE_HSTS_SECONDS,"
            "'hsts_preload': s.SECURE_HSTS_PRELOAD,"
            "'sess_domain': s.SESSION_COOKIE_DOMAIN,"
            "'csrf_domain': s.CSRF_COOKIE_DOMAIN,"
            "'csrf_trusted': s.CSRF_TRUSTED_ORIGINS,"
            "'conn_max_age': s.DATABASES['default']['CONN_MAX_AGE'],"
            "}))"
        )
        r = self._run_python(
            code,
            SECURE_PROXY_SSL_HEADER="HTTP_X_CUSTOM_PROTO,https",
            SECURE_SSL_REDIRECT="False",
            SECURE_HSTS_SECONDS="3600",
            SECURE_HSTS_PRELOAD="False",
            SESSION_COOKIE_DOMAIN=".paperpal.example.com",
            CSRF_TRUSTED_ORIGINS="https://paperpal.example.com,https://api.paperpal.example.com",
            DB_CONN_MAX_AGE="30",
        )
        self.assertEqual(r.returncode, 0, r.stderr)
        data = json.loads(r.stdout)
        self.assertEqual(data["proxy"], ["HTTP_X_CUSTOM_PROTO", "https"])
        self.assertFalse(data["ssl_redirect"])
        self.assertEqual(data["hsts"], 3600)
        self.assertFalse(data["hsts_preload"])
        self.assertEqual(data["sess_domain"], ".paperpal.example.com")
        self.assertEqual(data["csrf_domain"], ".paperpal.example.com")
        self.assertEqual(
            data["csrf_trusted"],
            ["https://paperpal.example.com", "https://api.paperpal.example.com"],
        )
        self.assertEqual(data["conn_max_age"], 30)

    def test_manage_check_deploy_passes_cleanly_in_prod_config(self):
        import os
        import subprocess
        import sys
        from django.conf import settings as django_settings

        env = {
            **os.environ,
            "DEBUG": "False",
            "SECRET_KEY": self.PROD_SECRET,
            "DATABASE_URL": "postgres://u:p@localhost:5432/db",
            "ALLOWED_HOSTS": "api.paperpal.example.com",
            "FRONTEND_URL": "https://paperpal.example.com",
            "USE_R2": "1",
            "R2_ACCESS_KEY_ID": "k",
            "R2_SECRET_ACCESS_KEY": "s",
            "R2_BUCKET_NAME": "paperpal-prod",
            "R2_ENDPOINT_URL": "https://acct.r2.cloudflarestorage.com",
            "SENTRY_DSN": "",
        }
        r = subprocess.run(
            [sys.executable, "manage.py", "check", "--deploy", "--fail-level", "WARNING"],
            cwd=django_settings.BASE_DIR,
            env=env,
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertEqual(r.returncode, 0, r.stdout + "\n" + r.stderr)

    def test_r2_deploy_check_warns_on_missing_creds_or_public_mode(self):
        from library.checks import check_r2_deploy_settings

        with override_settings(
            USE_R2=True,
            AWS_ACCESS_KEY_ID="",
            AWS_SECRET_ACCESS_KEY="s",
            AWS_STORAGE_BUCKET_NAME="b",
            AWS_S3_ENDPOINT_URL="https://acct.r2.cloudflarestorage.com",
            AWS_QUERYSTRING_AUTH=False,
        ):
            ids = [w.id for w in check_r2_deploy_settings()]
        self.assertIn("library.W003", ids)
        self.assertIn("library.W004", ids)

    @override_settings(USE_R2=True, AWS_QUERYSTRING_AUTH=True)
    def test_export_status_resigns_private_r2_url(self):
        user = User.objects.create_user(username="r2exporter", password="testpass123")
        client = APIClient()
        client.force_authenticate(user=user)
        file_path = f"exports/{user.id}/paper_annotated.pdf"
        task_result = mock.MagicMock(
            state="SUCCESS",
            result={
                "success": True,
                "file_path": file_path,
                "download_url": "https://acct.r2.cloudflarestorage.com/old-expired-sig",
            },
        )
        with (
            mock.patch("celery.result.AsyncResult", return_value=task_result),
            mock.patch(
                "library.views.exports.default_storage.url",
                return_value="https://acct.r2.cloudflarestorage.com/paperpal-prod/exports/fresh-sig",
            ) as mock_url,
        ):
            res = client.get("/api/v1/library/exports/r2-task-1/")
        self.assertEqual(res.status_code, 200)
        mock_url.assert_called_once_with(file_path)
        self.assertEqual(
            res.data["download_url"],
            "https://acct.r2.cloudflarestorage.com/paperpal-prod/exports/fresh-sig",
        )
