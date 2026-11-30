"""
Seed the throwaway users and documents the web end-to-end tests use (apps/web/e2e).

Local development only: it refuses to run unless DEBUG is on. Every run puts the e2e data
back the way the tests expect: it sets the users' password, deletes the e2e owner's
documents and seeded folders and makes them again, with their shares and annotations, and
clears the users' tags and colour meanings. No Celery task runs, so seeding costs no AI money.
Deleting the documents also deletes everyone's reading state in them, so the viewer opens them
at the first page again.

Besides the three viewer documents (text, JavaScript, reading), the owner gets what the library
tests look at: a private folder "[e2e] Lab" holding a paper shared on its own with the commenter
and a subfolder shared with the commenter (both show at the root of the commenter's Shared with
me), a paper that failed processing (Needs attention), and a paper read to page 3 with an
annotation (Continue reading).

    python manage.py seed_e2e [--password PW]   # prints what it made, as JSON
"""
import io
import json
import uuid
from importlib import import_module

import pikepdf
from django.conf import settings
from django.contrib.auth import BACKEND_SESSION_KEY, HASH_SESSION_KEY, SESSION_KEY
from django.contrib.auth.models import User
from django.core.files.base import ContentFile
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from accounts.models import ExtensionToken
from library.models import (
    Annotation,
    ColorLabel,
    Document,
    DocumentShare,
    Folder,
    FolderShare,
    ProcessingStatus,
    ReadingState,
    ShareRole,
    Tag,
)

OWNER, COMMENTER, VIEWER = "e2e_owner", "e2e_commenter", "e2e_viewer"
DEFAULT_PASSWORD = "paperpal-e2e-local"
SEED_PREFIX = "[e2e] "  # seeded documents and folders; folders the tests make are named otherwise
LAB_FOLDER = "[e2e] Lab"
SHARED_SUBFOLDER = "[e2e] Shared subfolder"
PROGRESS_PAGES = 4
PROGRESS_PAGE = 3  # 1-based: the owner's reading position in the progress document
FAILED_ERROR = "No text could be extracted from this PDF."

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


# The reading document (thumbnails, outline, search): six pages, a search word on known pages.
READING_PAGES = 6
SEARCH_WORD = "zebrafish"
# 1-based page → the line numbers (0-based) that carry SEARCH_WORD.
SEARCH_HITS = {3: (4, 11), 5: (7,)}
OUTLINE = [  # (title, 1-based page, children); "Discussion" goes through an /A GoTo action
    ("1 Introduction", 1, []),
    ("2 Methods", 2, [("2.1 Data", 3), ("2.2 Model", 4)]),
    ("3 Results", 5, []),
    ("4 Discussion", 6, []),
]


def reading_pdf() -> bytes:
    """Six pages of text with an outline (bookmarks) and SEARCH_WORD on the pages in SEARCH_HITS."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    width, height = letter
    for page in range(1, READING_PAGES + 1):
        c.setFont("Helvetica-Bold", 16)
        c.drawString(72, height - 72, f"Reading test page {page}")
        c.setFont("Helvetica", 11)
        for line in range(30):
            words = [WORDS[(line + i) % len(WORDS)] for i in range(10)]
            if line in SEARCH_HITS.get(page, ()):
                words[3] = SEARCH_WORD
            c.drawString(72, height - FIRST_LINE_TOP - LINE_HEIGHT * line, f"{line + 1}. {' '.join(words)}")
        c.showPage()
    c.save()
    pdf = pikepdf.open(io.BytesIO(buf.getvalue()))
    with pdf.open_outline() as outline:
        for title, page, children in OUTLINE:
            if title.endswith("Discussion"):
                action = pikepdf.Dictionary(S=pikepdf.Name.GoTo, D=[pdf.pages[page - 1].obj, pikepdf.Name.Fit])
                item = pikepdf.OutlineItem(title, action=action)
            else:
                item = pikepdf.OutlineItem(title, page - 1)
            for child_title, child_page in children:
                item.children.append(pikepdf.OutlineItem(child_title, child_page - 1))
            outline.root.append(item)
    out = io.BytesIO()
    pdf.save(out)
    return out.getvalue()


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
        # The e2e global setup passes its E2E_PASSWORD and Playwright worker count here.
        parser.add_argument("--password", default=DEFAULT_PASSWORD)
        parser.add_argument("--workers", type=int, default=1)

    def handle(self, *args, **options):
        if not settings.DEBUG:
            raise CommandError("seed_e2e only runs with DEBUG=True (local development).")
        workers = max(1, min(16, int(options["workers"])))
        password = options["password"]
        # Generate PDF bytes once and reuse across worker slots.
        two_col_bytes = text_pdf()
        js_bytes = js_payload_pdf()
        reading_bytes = reading_pdf()
        slots = []
        with transaction.atomic():
            for slot in range(workers):
                prefix = "e2e" if slot == 0 else f"e2e_w{slot}"
                owner_name, commenter_name, viewer_name = f"{prefix}_owner", f"{prefix}_commenter", f"{prefix}_viewer"
                users = {
                    "owner": self._user(owner_name, password, "Owner"),
                    "commenter": self._user(commenter_name, password, "Commenter"),
                    "viewer": self._user(viewer_name, password, "Viewer"),
                }
                # Tags, colour meanings, and extension tokens start clean on every run too.
                Tag.objects.filter(user__in=users.values()).delete()
                ColorLabel.objects.filter(user__in=users.values()).delete()
                ExtensionToken.objects.filter(user__in=users.values()).delete()
                for doc in Document.objects.filter(owner=users["owner"]):
                    doc.file.delete(save=False)
                    doc.delete()
                Folder.objects.filter(owner=users["owner"], parent=None, name__startswith=SEED_PREFIX).delete()
                two_column = self._document(users["owner"], "[e2e] text.pdf", two_col_bytes, pages=2)
                js_payload = self._document(users["owner"], "[e2e] js-payload.pdf", js_bytes, pages=1)
                reading = self._document(users["owner"], "[e2e] reading.pdf", reading_bytes, pages=READING_PAGES)
                for doc in (two_column, js_payload, reading):
                    DocumentShare.objects.create(document=doc, user=users["commenter"], role=ShareRole.COMMENTER, created_by=users["owner"])
                    DocumentShare.objects.create(document=doc, user=users["viewer"], role=ShareRole.VIEWER, created_by=users["owner"])
                library = self._library_documents(users, two_col_bytes)
                top = FIRST_LINE_TOP - 11
                seeded = Annotation.objects.create(
                    document=two_column,
                    user=users["commenter"],
                    client_id=uuid.uuid4(),
                    kind="highlight",
                    page_index=0,
                    rects=[[72, top, 300, top + 14]],
                    text="seeded by the commenter",
                    comment="Seeded comment",
                    color="#FF6B6B",
                )
                sessions = {
                    role: self._create_session_key(user) for role, user in users.items()
                }
                slots.append({
                    "users": {"owner": owner_name, "commenter": commenter_name, "viewer": viewer_name},
                    "userIds": {role: user.id for role, user in users.items()},
                    "sessions": sessions,
                    "documents": {
                        "text": two_column.id,
                        "js_payload": js_payload.id,
                        "reading": reading.id,
                        **{key: doc.id for key, doc in library["documents"].items()},
                    },
                    "folders": {key: folder.id for key, folder in library["folders"].items()},
                    "annotations": {"commenter_highlight": str(seeded.client_id)},
                })
        payload = dict(slots[0])
        if workers > 1:
            payload["workers"] = slots
        self.stdout.write(json.dumps(payload))

    def _library_documents(self, users: dict[str, User], data: bytes) -> dict:
        """The library tests' folders and papers (see the module docstring)."""
        owner, commenter = users["owner"], users["commenter"]
        lab = Folder.objects.create(owner=owner, name=LAB_FOLDER)
        subfolder = Folder.objects.create(owner=owner, name=SHARED_SUBFOLDER, parent=lab)
        nested = self._document(owner, "[e2e] nested-shared.pdf", data, pages=2, folder=lab)
        in_subfolder = self._document(owner, "[e2e] in-subfolder.pdf", data, pages=2, folder=subfolder)
        # Shared on their own: the commenter can't see the Lab folder that holds them.
        DocumentShare.objects.create(document=nested, user=commenter, role=ShareRole.COMMENTER, created_by=owner)
        FolderShare.objects.create(folder=subfolder, user=commenter, role=ShareRole.COMMENTER, created_by=owner)
        DocumentShare.objects.create(document=in_subfolder, user=commenter, role=ShareRole.COMMENTER, created_by=owner)

        failed = self._document(owner, "[e2e] failed.pdf", data, pages=0, status=ProcessingStatus.FAILED)
        progress = self._document(owner, "[e2e] progress.pdf", text_pdf(pages=PROGRESS_PAGES), pages=PROGRESS_PAGES)
        ReadingState.objects.create(user=owner, document=progress, page_index=PROGRESS_PAGE - 1)
        top = FIRST_LINE_TOP - 11
        Annotation.objects.create(
            document=progress,
            user=owner,
            client_id=uuid.uuid4(),
            kind="highlight",
            page_index=PROGRESS_PAGE - 1,
            rects=[[72, top, 300, top + 14]],
            text="seeded by the owner",
            color="#FFD54F",
        )
        return {
            "folders": {"lab": lab, "shared_subfolder": subfolder},
            "documents": {"nested_shared": nested, "in_subfolder": in_subfolder, "failed": failed, "progress": progress},
        }

    def _create_session_key(self, user: User) -> str:
        """Create a real Django browser session for an e2e user (DEBUG only)."""
        SessionStore = import_module(settings.SESSION_ENGINE).SessionStore
        session = SessionStore()
        session[SESSION_KEY] = user._meta.pk.value_to_string(user)
        session[BACKEND_SESSION_KEY] = "django.contrib.auth.backends.ModelBackend"
        session[HASH_SESSION_KEY] = user.get_session_auth_hash()
        session.save()
        return session.session_key

    def _user(self, username: str, password: str, first_name: str) -> User:
        email = f"{username}@e2e.local"
        user, _ = User.objects.get_or_create(
            username=username,
            defaults={"first_name": first_name, "email": email},
        )
        if user.first_name != first_name:
            user.first_name = first_name
        if not user.email:
            user.email = email
        user.set_password(password)
        user.save()
        return user

    def _document(
        self, owner: User, title: str, data: bytes, pages: int, *,
        folder: Folder | None = None, status: str = ProcessingStatus.COMPLETED,
    ) -> Document:
        completed = status == ProcessingStatus.COMPLETED
        doc = Document(
            owner=owner,
            folder=folder,
            title=title,
            mime="application/pdf",
            size_bytes=len(data),
            page_count=pages,
            processing_status=status,
            processing_progress=100 if completed else 0,
            processing_error="" if completed else FAILED_ERROR,
            processed_at=timezone.now() if completed else None,
        )
        doc.file.save(title.replace("[e2e] ", "e2e-"), ContentFile(data), save=False)
        doc.save()
        return doc
