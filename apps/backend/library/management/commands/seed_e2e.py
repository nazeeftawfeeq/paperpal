"""
Seed the throwaway users and documents the web end-to-end tests use (apps/web/e2e).

Local development only: it refuses to run unless DEBUG is on. Every run puts the e2e data
back the way the tests expect: it sets the users' password, deletes the e2e owner's
documents and makes them again, with their shares and one annotation. No Celery task runs,
so seeding costs no AI money.

    python manage.py seed_e2e [--password PW]   # prints what it made, as JSON
"""
import io
import json
import uuid

import pikepdf
from django.conf import settings
from django.contrib.auth.models import User
from django.core.files.base import ContentFile
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from library.models import Annotation, Document, DocumentShare, ProcessingStatus, ShareRole

OWNER, COMMENTER, VIEWER = "e2e_owner", "e2e_commenter", "e2e_viewer"
DEFAULT_PASSWORD = "paperpal-e2e-local"

# Where the seeded highlight sits, in page space (points from the top-left, y down).
FIRST_LINE_TOP = 100
LINE_HEIGHT = 16
WORDS = "retrieval attention transformer embedding gradient baseline corpus token".split()


def text_pdf(pages: int = 2) -> bytes:
    """A small PDF with real text on every page: a title, then numbered lines."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    width, height = letter
    for page in range(pages):
        c.setFont("Helvetica-Bold", 16)
        c.drawString(72, height - 72, f"PaperPal end-to-end test page {page + 1}")
        c.setFont("Helvetica", 11)
        for line in range(30):
            words = " ".join(WORDS[(line + i) % len(WORDS)] for i in range(10))
            c.drawString(72, height - FIRST_LINE_TOP - LINE_HEIGHT * line, f"{line + 1}. {words}")
        c.showPage()
    c.save()
    return buf.getvalue()


def js_payload_pdf() -> bytes:
    """A one-page PDF that tries to run JavaScript when it opens and from a link."""
    pdf = pikepdf.open(io.BytesIO(text_pdf(pages=1)))
    js = pikepdf.Dictionary(S=pikepdf.Name.JavaScript, JS=pikepdf.String("app.alert('pdf-js-ran'); this.title = 'pwned';"))
    pdf.Root.OpenAction = pdf.make_indirect(js)
    page = pdf.pages[0]
    link = pikepdf.Dictionary(
        Type=pikepdf.Name.Annot,
        Subtype=pikepdf.Name.Link,
        Rect=[72, 600, 400, 620],
        Border=[0, 0, 1],
        A=js,
    )
    page.obj.Annots = pdf.make_indirect(pikepdf.Array([pdf.make_indirect(link)]))
    out = io.BytesIO()
    pdf.save(out)
    return out.getvalue()


class Command(BaseCommand):
    help = "Seed the users and documents the web end-to-end tests use (DEBUG only)."

    def add_arguments(self, parser):
        # The e2e global setup passes its E2E_PASSWORD here.
        parser.add_argument("--password", default=DEFAULT_PASSWORD)

    def handle(self, *args, **options):
        if not settings.DEBUG:
            raise CommandError("seed_e2e only runs with DEBUG=True (local development).")
        with transaction.atomic():
            users = {name: self._user(name, options["password"]) for name in (OWNER, COMMENTER, VIEWER)}
            for doc in Document.objects.filter(owner=users[OWNER]):
                doc.file.delete(save=False)
                doc.delete()
            two_column = self._document(users[OWNER], "[e2e] text.pdf", text_pdf(), pages=2)
            js_payload = self._document(users[OWNER], "[e2e] js-payload.pdf", js_payload_pdf(), pages=1)
            for doc in (two_column, js_payload):
                DocumentShare.objects.create(document=doc, user=users[COMMENTER], role=ShareRole.COMMENTER, created_by=users[OWNER])
                DocumentShare.objects.create(document=doc, user=users[VIEWER], role=ShareRole.VIEWER, created_by=users[OWNER])
            top = FIRST_LINE_TOP - 11
            seeded = Annotation.objects.create(
                document=two_column,
                user=users[COMMENTER],
                client_id=uuid.uuid4(),
                kind="highlight",
                page_index=0,
                rects=[[72, top, 300, top + 14]],
                text="seeded by the commenter",
                comment="Seeded comment",
                color="#FF6B6B",
            )
        self.stdout.write(json.dumps({
            "users": {"owner": OWNER, "commenter": COMMENTER, "viewer": VIEWER},
            "documents": {"text": two_column.id, "js_payload": js_payload.id},
            "annotations": {"commenter_highlight": str(seeded.client_id)},
        }))

    def _user(self, username: str, password: str) -> User:
        user, _ = User.objects.get_or_create(username=username, defaults={"first_name": username.split("_")[1].title()})
        user.set_password(password)
        user.save()
        return user

    def _document(self, owner: User, title: str, data: bytes, pages: int) -> Document:
        doc = Document(
            owner=owner,
            title=title,
            mime="application/pdf",
            size_bytes=len(data),
            page_count=pages,
            processing_status=ProcessingStatus.COMPLETED,
            processing_progress=100,
            processed_at=timezone.now(),
        )
        doc.file.save(title.replace("[e2e] ", "e2e-"), ContentFile(data), save=False)
        doc.save()
        return doc
