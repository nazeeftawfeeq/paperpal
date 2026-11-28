from unittest import mock
import uuid

from allauth.account.models import EmailAddress
from allauth.core import context as allauth_context
from allauth.socialaccount.internal.flows.login import complete_login
from allauth.socialaccount.models import SocialAccount, SocialApp
from allauth.socialaccount.providers.github.provider import GitHubProvider
from allauth.socialaccount.providers.google.provider import GoogleProvider
from django.conf import settings
from django.contrib import admin
from django.contrib.auth import get_user_model
from django.contrib.auth.models import AnonymousUser
from django.contrib.messages.storage.fallback import FallbackStorage
from django.contrib.sessions.middleware import SessionMiddleware
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import RequestFactory, TestCase, override_settings
from django.urls import resolve
from rest_framework.test import APIClient

from accounts.adapters import AccountAdapter, SocialAccountAdapter
from accounts.admin import ModerationUserAdmin, throttled_admin_login
from accounts.demo import get_or_create_demo_user
from accounts.models import ExtensionToken
from library.models import (
    AIConversation,
    Annotation,
    Document,
    DocumentShare,
    Folder,
    FolderShare,
    ProcessingStatus,
    WebClip,
)
from library.testing import make_pdf_bytes

User = get_user_model()

SEARCH_URL = "/api/v1/accounts/users/search/"
ME_URL = "/api/v1/accounts/me/"
CSRF_URL = "/api/v1/accounts/csrf/"
LOGOUT_URL = "/api/v1/accounts/logout/"
DEMO_LOGIN_URL = "/api/v1/accounts/demo-login/"
EXTENSION_TOKEN_URL = "/api/v1/accounts/extension-token/"


def _request_with_session(factory: RequestFactory, path: str = "/"):
    request = factory.get(path)
    SessionMiddleware(lambda r: None).process_request(request)
    request.session.save()
    request.user = AnonymousUser()
    request._messages = FallbackStorage(request)
    return request


class UnauthenticatedAndLegacyEndpointsTestCase(TestCase):
    def setUp(self):
        self.client = APIClient()

    def test_unauthenticated_requests_return_401(self):
        for method, url in [
            ("get", ME_URL),
            ("post", LOGOUT_URL),
            ("get", EXTENSION_TOKEN_URL),
            ("post", EXTENSION_TOKEN_URL),
            ("get", "/api/v1/library/documents/"),
            ("get", SEARCH_URL),
        ]:
            with self.subTest(method=method, url=url):
                resp = getattr(self.client, method)(url)
                self.assertEqual(resp.status_code, 401)
                self.assertIn("WWW-Authenticate", resp)

    def test_legacy_jwt_and_register_endpoints_are_removed(self):
        for url in [
            "/api/v1/accounts/register/",
            "/api/v1/accounts/token/",
            "/api/v1/accounts/token/refresh/",
        ]:
            with self.subTest(url=url):
                self.assertEqual(self.client.post(url, {}).status_code, 404)


class SessionAndCSRFAuthTestCase(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="alice",
            email="alice@example.com",
            password="pw-test-only",
            first_name="Alice",
            last_name="Smith",
        )
        self.client = APIClient(enforce_csrf_checks=True)

    def test_session_auth_works_and_enforces_csrf_on_unsafe_methods(self):
        # Fetch CSRF cookie first
        csrf_resp = self.client.get(CSRF_URL)
        self.assertEqual(csrf_resp.status_code, 200)
        csrf_token = csrf_resp.cookies["csrftoken"].value
        self.assertTrue(csrf_token)

        self.client.force_login(self.user)

        # Safe GET works with session cookie
        me_resp = self.client.get(ME_URL)
        self.assertEqual(me_resp.status_code, 200)
        self.assertEqual(
            set(me_resp.data.keys()),
            {
                "id",
                "username",
                "email",
                "first_name",
                "last_name",
                "date_joined",
                "is_staff",
                "providers",
            },
        )
        self.assertEqual(me_resp.data["username"], "alice")
        self.assertEqual(me_resp.data["is_staff"], False)
        self.assertEqual(me_resp.data["providers"], [])

        # Unsafe POST without CSRF header is rejected (403)
        no_csrf = self.client.post("/api/v1/library/folders/", {"name": "Blocked"}, format="json")
        self.assertEqual(no_csrf.status_code, 403)

        # Refresh CSRF cookie after login (Django rotates CSRF token on login)
        csrf_token = self.client.get(CSRF_URL).cookies["csrftoken"].value

        # Unsafe POST with valid X-CSRFToken succeeds
        with_csrf = self.client.post(
            "/api/v1/library/folders/",
            {"name": "Allowed"},
            format="json",
            HTTP_X_CSRFTOKEN=csrf_token,
        )
        self.assertEqual(with_csrf.status_code, 201)

        # Logout without CSRF fails
        self.assertEqual(self.client.post(LOGOUT_URL).status_code, 403)

        # Logout with CSRF clears session
        logout_resp = self.client.post(LOGOUT_URL, HTTP_X_CSRFTOKEN=csrf_token)
        self.assertEqual(logout_resp.status_code, 200)

        # Subsequent authenticated request returns 401
        self.assertEqual(self.client.get(ME_URL).status_code, 401)


class DemoLoginAndRestrictionsTestCase(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.other = User.objects.create_user(
            username="bob", email="bob@example.com", password="pw-test-only"
        )

    def tearDown(self):
        cache.clear()

    def test_demo_login_starts_session_with_httponly_lax_cookie(self):
        resp = self.client.post(DEMO_LOGIN_URL)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data["username"], settings.DEMO_USERNAME)

        cookie = resp.cookies.get(settings.SESSION_COOKIE_NAME)
        self.assertIsNotNone(cookie)
        self.assertTrue(cookie["httponly"])
        self.assertEqual(cookie["samesite"], "Lax")

        # Session authenticates /me/
        me_resp = self.client.get(ME_URL)
        self.assertEqual(me_resp.status_code, 200)
        self.assertEqual(me_resp.data["username"], settings.DEMO_USERNAME)

    @override_settings(DEMO_LOGIN_ENABLED=False)
    def test_demo_login_disabled_returns_403(self):
        resp = self.client.post(DEMO_LOGIN_URL)
        self.assertEqual(resp.status_code, 403)

    def test_demo_login_inactive_user_returns_403(self):
        demo = get_or_create_demo_user()
        demo.is_active = False
        demo.save(update_fields=["is_active"])
        resp = self.client.post(DEMO_LOGIN_URL)
        self.assertEqual(resp.status_code, 403)

    def test_demo_login_is_throttled_per_ip(self):
        # Default rate is 10/hour; 11th request from same IP should return 429
        for i in range(10):
            r = self.client.post(DEMO_LOGIN_URL)
            self.assertEqual(r.status_code, 200, f"Request {i + 1} failed unexpectedly")
        throttled = self.client.post(DEMO_LOGIN_URL)
        self.assertEqual(throttled.status_code, 429)

    @override_settings(TURNSTILE_SECRET_KEY="test-secret")
    @mock.patch("accounts.views._verify_turnstile")
    def test_demo_login_turnstile_verification(self, mock_verify):
        # Missing token
        r_missing = self.client.post(DEMO_LOGIN_URL, {}, format="json")
        self.assertEqual(r_missing.status_code, 400)
        mock_verify.assert_not_called()

        # Invalid token
        mock_verify.return_value = False
        r_bad = self.client.post(DEMO_LOGIN_URL, {"turnstile_token": "bad"}, format="json")
        self.assertEqual(r_bad.status_code, 400)

        # Valid token
        mock_verify.return_value = True
        r_ok = self.client.post(DEMO_LOGIN_URL, {"turnstile_token": "good"}, format="json")
        self.assertEqual(r_ok.status_code, 200)

    def test_demo_user_cannot_upload_delete_share_or_connect_extension(self):
        login_resp = self.client.post(DEMO_LOGIN_URL)
        self.assertEqual(login_resp.status_code, 200)
        demo = User.objects.get(username=settings.DEMO_USERNAME)

        folder = Folder.objects.create(owner=demo, name="Demo Papers")
        doc = Document.objects.create(
            owner=demo,
            folder=folder,
            title="Attention Is All You Need",
            file=SimpleUploadedFile("demo.pdf", make_pdf_bytes(), content_type="application/pdf"),
            mime="application/pdf",
            size_bytes=1234,
            page_count=1,
            processing_status=ProcessingStatus.COMPLETED,
        )
        clip = WebClip.objects.create(
            owner=demo,
            url="https://example.com/paper",
            title="Demo Clip",
            extracted_text="hello",
        )

        # Cannot upload single PDF
        pdf = SimpleUploadedFile("paper.pdf", make_pdf_bytes(), content_type="application/pdf")
        self.assertEqual(
            self.client.post("/api/v1/library/documents/", {"title": "New", "file": pdf}).status_code,
            403,
        )

        # Cannot bulk upload
        pdf2 = SimpleUploadedFile("paper2.pdf", make_pdf_bytes(), content_type="application/pdf")
        self.assertEqual(
            self.client.post("/api/v1/library/documents/bulk_upload/", {"files": [pdf2]}).status_code,
            403,
        )

        # Cannot clip from web
        self.assertEqual(
            self.client.post(
                "/api/v1/library/documents/clip_from_web/",
                {"url": "https://example.com/a", "title": "A", "content": "text"},
                format="json",
            ).status_code,
            403,
        )

        # Cannot delete document or cancel processing
        self.assertEqual(self.client.delete(f"/api/v1/library/documents/{doc.id}/").status_code, 403)
        self.assertEqual(
            self.client.post(f"/api/v1/library/documents/{doc.id}/cancel_processing/").status_code,
            403,
        )
        self.assertTrue(Document.objects.filter(pk=doc.id).exists())

        # Cannot create or delete folder
        self.assertEqual(
            self.client.post("/api/v1/library/folders/", {"name": "New Folder"}, format="json").status_code,
            403,
        )
        self.assertEqual(self.client.delete(f"/api/v1/library/folders/{folder.id}/").status_code, 403)
        self.assertTrue(Folder.objects.filter(pk=folder.id).exists())

        # Cannot delete web clip
        self.assertEqual(self.client.delete(f"/api/v1/library/web-clips/{clip.id}/").status_code, 403)

        # Cannot share document or folder
        self.assertEqual(
            self.client.post(
                "/api/v1/library/document-shares/",
                {"document": doc.id, "user": self.other.id, "role": "viewer"},
                format="json",
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.post(
                "/api/v1/library/folder-shares/",
                {"folder": folder.id, "user": self.other.id, "role": "viewer"},
                format="json",
            ).status_code,
            403,
        )

        # Cannot connect extension
        self.assertEqual(self.client.post(EXTENSION_TOKEN_URL).status_code, 403)

        # CAN read documents and create annotations in the viewer
        self.assertEqual(self.client.get(f"/api/v1/library/documents/{doc.id}/").status_code, 200)
        ann_resp = self.client.post(
            "/api/v1/library/annotations/",
            {
                "document": doc.id,
                "client_id": str(uuid.uuid4()),
                "kind": "highlight",
                "page_index": 0,
                "rects": [[10, 10, 100, 24]],
                "text": "Attention",
                "color": "#FFF59D",
            },
            format="json",
        )
        self.assertEqual(ann_resp.status_code, 201)


class ExtensionTokenAuthTestCase(TestCase):
    def setUp(self):
        cache.clear()
        self.alice = User.objects.create_user(
            username="alice", email="alice@example.com", password="pw-test-only"
        )
        self.bob = User.objects.create_user(
            username="bob", email="bob@example.com", password="pw-test-only"
        )

    def tearDown(self):
        cache.clear()

    def test_mint_authenticate_and_revoke_lifecycle(self):
        session_client = APIClient()
        session_client.force_login(self.alice)

        # Mint token via browser session
        mint_resp = session_client.post(EXTENSION_TOKEN_URL)
        self.assertEqual(mint_resp.status_code, 201)
        raw_token = mint_resp.data["token"]
        token_id = mint_resp.data["id"]
        self.assertTrue(raw_token.startswith("pp_ext_"))

        # DB stores only the SHA-256 hash, never plaintext
        db_token = ExtensionToken.objects.get(pk=token_id)
        self.assertNotEqual(db_token.token_hash, raw_token)
        self.assertEqual(db_token.token_hash, ExtensionToken.hash_token(raw_token))
        self.assertIsNone(db_token.last_used_at)

        # Listing active tokens hides hash and raw token
        list_resp = session_client.get(EXTENSION_TOKEN_URL)
        self.assertEqual(list_resp.status_code, 200)
        self.assertEqual(len(list_resp.data), 1)
        self.assertEqual(set(list_resp.data[0].keys()), {"id", "token_prefix", "created_at", "last_used_at"})

        # Extension authenticates with Authorization: Token ... (no CSRF required)
        ext_client = APIClient(enforce_csrf_checks=True)
        ext_client.credentials(HTTP_AUTHORIZATION=f"Token {raw_token}")
        me_resp = ext_client.get(ME_URL)
        self.assertEqual(me_resp.status_code, 200)
        self.assertEqual(me_resp.data["id"], self.alice.id)

        db_token.refresh_from_db()
        self.assertIsNotNone(db_token.last_used_at)

        # Extension token cannot mint another extension token
        self.assertEqual(ext_client.post(EXTENSION_TOKEN_URL).status_code, 403)

        # Mint a second token from session so we can verify targeted vs bulk revoke
        mint_resp_2 = session_client.post(EXTENSION_TOKEN_URL)
        self.assertEqual(mint_resp_2.status_code, 201)
        raw_token_2 = mint_resp_2.data["token"]

        # Extension revokes its own token via DELETE /extension-token/
        del_resp = ext_client.delete(EXTENSION_TOKEN_URL)
        self.assertEqual(del_resp.status_code, 200)
        self.assertEqual(del_resp.data["revoked"], 1)

        # First token is now rejected with 401
        self.assertEqual(ext_client.get(ME_URL).status_code, 401)

        # Second token still works
        ext_client_2 = APIClient()
        ext_client_2.credentials(HTTP_AUTHORIZATION=f"Token {raw_token_2}")
        self.assertEqual(ext_client_2.get(ME_URL).status_code, 200)

        # Another user cannot revoke Alice's token by ID
        bob_client = APIClient()
        bob_client.force_login(self.bob)
        self.assertEqual(
            bob_client.delete(f"{EXTENSION_TOKEN_URL}{mint_resp_2.data['id']}/").status_code,
            404,
        )

        # Session revokes all remaining tokens
        revoke_all = session_client.delete(EXTENSION_TOKEN_URL)
        self.assertEqual(revoke_all.status_code, 200)
        self.assertEqual(revoke_all.data["revoked"], 1)
        self.assertEqual(ext_client_2.get(ME_URL).status_code, 401)

    def test_invalid_malformed_and_inactive_user_tokens_rejected(self):
        client = APIClient()

        # Unknown token
        client.credentials(HTTP_AUTHORIZATION="Token pp_ext_does_not_exist")
        self.assertEqual(client.get(ME_URL).status_code, 401)

        # Malformed header
        client.credentials(HTTP_AUTHORIZATION="Token extra parts")
        self.assertEqual(client.get(ME_URL).status_code, 401)

        # Inactive user
        _, raw_token = ExtensionToken.mint(self.alice)
        self.alice.is_active = False
        self.alice.save(update_fields=["is_active"])
        client.credentials(HTTP_AUTHORIZATION=f"Token {raw_token}")
        self.assertEqual(client.get(ME_URL).status_code, 401)

    def test_extension_token_mint_is_throttled(self):
        client = APIClient()
        client.force_login(self.alice)
        for _ in range(5):
            self.assertEqual(client.post(EXTENSION_TOKEN_URL).status_code, 201)
        self.assertEqual(client.post(EXTENSION_TOKEN_URL).status_code, 429)

    def test_cors_pins_extension_id_and_rejects_arbitrary_extension_origins(self):
        pinned_id = settings.DEFAULT_EXTENSION_ID
        self.assertRegex(pinned_id, r"^[a-p]{32}$")
        self.assertEqual(settings.EXTENSION_ID, pinned_id)
        pinned_origin = f"chrome-extension://{pinned_id}"
        self.assertIn(pinned_origin, settings.CORS_ALLOWED_ORIGINS)
        self.assertFalse(getattr(settings, "CORS_ALLOWED_ORIGIN_REGEXES", []))

        _, raw_token = ExtensionToken.mint(self.alice)
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Token {raw_token}")

        allowed = client.get(ME_URL, HTTP_ORIGIN=pinned_origin)
        self.assertEqual(allowed.status_code, 200)
        self.assertEqual(allowed.headers.get("Access-Control-Allow-Origin"), pinned_origin)

        spoofed_origin = "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        blocked = client.get(ME_URL, HTTP_ORIGIN=spoofed_origin)
        self.assertEqual(blocked.status_code, 200)
        self.assertNotIn("Access-Control-Allow-Origin", blocked.headers)


class AllauthHeadlessAndSocialLinkingTestCase(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.factory = RequestFactory()

    def test_headless_config_and_social_only_routes(self):
        cfg = self.client.get("/_allauth/browser/v1/config")
        self.assertEqual(cfg.status_code, 200)
        data = cfg.json()["data"]
        self.assertFalse(data["account"]["is_open_for_signup"])

        # Email/password login and signup endpoints are disabled by SOCIALACCOUNT_ONLY
        self.assertEqual(self.client.post("/_allauth/browser/v1/auth/login", {}).status_code, 404)
        self.assertEqual(self.client.post("/_allauth/browser/v1/auth/signup", {}).status_code, 404)

        # Social OAuth callbacks are mounted at /accounts/<provider>/login/callback/
        self.assertEqual(resolve("/accounts/google/login/callback/").url_name, "google_callback")
        self.assertEqual(resolve("/accounts/github/login/callback/").url_name, "github_callback")

    @override_settings(
        SOCIALACCOUNT_PROVIDERS={
            "google": {
                "SCOPE": ["openid", "profile", "email"],
                "APP": {"client_id": "g-id", "secret": "g-secret", "key": ""},
            },
            "github": {
                "SCOPE": ["user:email"],
                "APP": {"client_id": "gh-id", "secret": "gh-secret", "key": ""},
            },
        }
    )
    def test_headless_provider_redirect_accepts_csrf_form_post(self):
        csrf_client = APIClient(enforce_csrf_checks=True)
        csrf_resp = csrf_client.get(CSRF_URL)
        csrf_token = csrf_resp.cookies["csrftoken"].value

        # Config lists both configured providers
        cfg = csrf_client.get("/_allauth/browser/v1/config")
        provider_ids = {p["id"] for p in cfg.json()["data"]["socialaccount"]["providers"]}
        self.assertEqual(provider_ids, {"google", "github"})

        # Form POST with csrfmiddlewaretoken redirects (302) to Google OAuth consent URL
        resp = csrf_client.post(
            "/_allauth/browser/v1/auth/provider/redirect",
            {
                "provider": "google",
                "callback_url": "http://localhost:5173/library",
                "process": "login",
                "csrfmiddlewaretoken": csrf_token,
            },
        )
        self.assertEqual(resp.status_code, 302)
        self.assertIn("accounts.google.com", resp["Location"])

    def test_adapters_enforce_social_only_signup(self):
        req = _request_with_session(self.factory)
        self.assertFalse(AccountAdapter().is_open_for_signup(req))
        self.assertTrue(SocialAccountAdapter().is_open_for_signup(req, None))

    @override_settings(
        SOCIALACCOUNT_PROVIDERS={
            "google": {
                "SCOPE": ["openid", "profile", "email"],
                "APP": {"client_id": "g-id", "secret": "g-secret", "key": ""},
            },
            "github": {
                "SCOPE": ["user:email"],
                "VERIFIED_EMAIL": False,
                "APP": {"client_id": "gh-id", "secret": "gh-secret", "key": ""},
            },
        }
    )
    def test_verified_email_links_google_and_github_to_one_user_with_auto_username(self):
        # Reserve the GitHub handle "demo" to prove auto-username never collides
        get_or_create_demo_user()
        adapter = SocialAccountAdapter()

        req1 = _request_with_session(self.factory)
        with allauth_context.request_context(req1):
            google_provider = adapter.get_provider(req1, "google")
            google_login = google_provider.sociallogin_from_response(
                req1,
                {
                    "sub": "google-uid-123",
                    "email": "researcher@example.com",
                    "email_verified": True,
                    "given_name": "Ada",
                    "family_name": "Lovelace",
                },
            )
            complete_login(req1, google_login)

        user = User.objects.get(email="researcher@example.com")
        self.assertEqual(user.first_name, "Ada")
        self.assertEqual(user.last_name, "Lovelace")
        self.assertTrue(user.username)
        self.assertNotEqual(user.username, "demo")
        self.assertFalse(user.has_usable_password())

        # Now sign in with GitHub using the same verified email (and conflicting login "demo")
        req2 = _request_with_session(self.factory)
        with allauth_context.request_context(req2):
            github_provider = adapter.get_provider(req2, "github")
            github_login = github_provider.sociallogin_from_response(
                req2,
                {
                    "id": 99999,
                    "login": "demo",
                    "name": "Ada Lovelace",
                    "email": "researcher@example.com",
                    "emails": [
                        {"email": "researcher@example.com", "primary": True, "verified": True},
                    ],
                },
            )
            complete_login(req2, github_login)

        # Must link to the exact same User and auto-connect the GitHub SocialAccount
        self.assertEqual(User.objects.filter(email="researcher@example.com").count(), 1)
        providers = set(SocialAccount.objects.filter(user=user).values_list("provider", flat=True))
        self.assertEqual(providers, {"google", "github"})

    def test_unverified_provider_email_is_rejected_and_never_links(self):
        existing = User.objects.create_user(
            username="victim", email="victim@example.com", password="pw-test-only"
        )
        EmailAddress.objects.create(
            user=existing, email="victim@example.com", verified=True, primary=True
        )
        github_app = SocialApp(provider="github", client_id="gh-id", secret="gh-secret")

        req = _request_with_session(self.factory)
        with allauth_context.request_context(req):
            github_provider = GitHubProvider(req, app=github_app)
            github_login = github_provider.sociallogin_from_response(
                req,
                {
                    "id": 55555,
                    "login": "spoof",
                    "name": "Spoofer",
                    "email": "victim@example.com",
                    "emails": [
                        {"email": "victim@example.com", "primary": True, "verified": False},
                    ],
                },
            )
            # pre_social_login aborts with ImmediateHttpResponse redirect to login error URL
            resp = complete_login(req, github_login)
        self.assertEqual(resp.status_code, 302)
        self.assertIn("/login", resp["Location"])
        self.assertFalse(SocialAccount.objects.filter(provider="github", uid="55555").exists())
        self.assertEqual(User.objects.filter(email="victim@example.com").count(), 1)


class AdminSecurityAndModerationTestCase(TestCase):
    def setUp(self):
        cache.clear()
        self.factory = RequestFactory()

    def tearDown(self):
        cache.clear()

    def test_default_admin_path_is_not_mounted(self):
        self.assertEqual(self.client.get("/admin/").status_code, 404)

    def test_moderation_models_registered_in_admin(self):
        registered = admin.site._registry
        for model in (
            User,
            ExtensionToken,
            Folder,
            Document,
            Annotation,
            AIConversation,
            FolderShare,
            DocumentShare,
        ):
            with self.subTest(model=model.__name__):
                self.assertIn(model, registered)

    def test_admin_login_throttle_blocks_after_limit(self):
        with mock.patch.object(admin.site, "login", return_value=mock.Mock(status_code=200)) as mock_login:
            for _ in range(settings.ADMIN_LOGIN_RATE_LIMIT):
                req = self.factory.post("/manage-secret/login/", {"username": "x", "password": "y"})
                SessionMiddleware(lambda r: None).process_request(req)
                req.session.save()
                req.user = AnonymousUser()
                resp = throttled_admin_login(req)
                self.assertEqual(resp.status_code, 200)
            self.assertEqual(mock_login.call_count, settings.ADMIN_LOGIN_RATE_LIMIT)

            req_blocked = self.factory.post("/manage-secret/login/", {"username": "x", "password": "y"})
            resp_blocked = throttled_admin_login(req_blocked)
            self.assertEqual(resp_blocked.status_code, 429)
            self.assertEqual(mock_login.call_count, settings.ADMIN_LOGIN_RATE_LIMIT)

    def test_ban_action_deactivates_user_and_revokes_extension_tokens(self):
        staff = User.objects.create_superuser("mod", "mod@example.com", "pw-super-secret")
        target = User.objects.create_user("spammer", "spam@example.com", "pw-test-only")
        token, _ = ExtensionToken.mint(target)

        model_admin = ModerationUserAdmin(User, admin.site)
        req = _request_with_session(self.factory)
        req.user = staff
        model_admin.ban_users_and_revoke_tokens(req, User.objects.filter(pk__in=[staff.pk, target.pk]))

        staff.refresh_from_db()
        target.refresh_from_db()
        token.refresh_from_db()
        self.assertTrue(staff.is_active)  # Moderator cannot accidentally ban self
        self.assertFalse(target.is_active)
        self.assertTrue(token.revoked)


class SearchUsersPrivacyTestCase(TestCase):
    def setUp(self):
        self.me = User.objects.create_user(username="me", email="me@example.com", password="pw-123456")
        self.alice = User.objects.create_user(
            username="alice", email="Alice@Example.com", password="pw-123456", first_name="Alice"
        )
        User.objects.create_user(username="alfred", email="alfred@example.com", password="pw-123456")
        User.objects.create_user(
            username="ghost", email="ghost@example.com", password="pw-123456", is_active=False
        )
        self.demo = get_or_create_demo_user()
        self.client = APIClient()
        self.client.force_authenticate(user=self.me)

    def search(self, q):
        return self.client.get(SEARCH_URL, {"q": q})

    def test_exact_email_match_is_case_insensitive(self):
        r = self.search("alice@example.COM")
        self.assertEqual(r.status_code, 200)
        self.assertEqual([u["id"] for u in r.data], [self.alice.id])

    def test_response_never_contains_email(self):
        r = self.search("alice@example.com")
        self.assertEqual(len(r.data), 1)
        self.assertNotIn("email", r.data[0])
        self.assertEqual(set(r.data[0]), {"id", "username", "first_name", "last_name"})

    def test_partial_queries_return_nothing(self):
        for q in ["al", "alice", "example.com", "@example.com", "Alice", "alice@example"]:
            with self.subTest(q=q):
                self.assertEqual(self.search(q).data, [])

    def test_does_not_return_self_inactive_or_demo_users(self):
        self.assertEqual(self.search("me@example.com").data, [])
        self.assertEqual(self.search("ghost@example.com").data, [])
        self.assertEqual(self.search(self.demo.email).data, [])

    def test_empty_query_returns_nothing(self):
        self.assertEqual(self.search("").data, [])
        self.assertEqual(self.client.get(SEARCH_URL).data, [])

    def test_requires_authentication(self):
        self.client.force_authenticate(user=None)
        self.assertEqual(self.search("alice@example.com").status_code, 401)

    def test_trims_whitespace_and_ignores_username_queries(self):
        r = self.search("  alice@example.com  ")
        self.assertEqual([u["id"] for u in r.data], [self.alice.id])
        self.assertEqual(self.search("alice").data, [])

    def test_caps_results_at_five(self):
        for i in range(6):
            User.objects.create_user(
                username=f"dup{i}", email="shared@example.com", password="pw-123456"
            )
        r = self.search("shared@example.com")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(r.data), 5)
        for item in r.data:
            self.assertNotIn("email", item)


class ProfileSettingsAndDeleteTestCase(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="nazeef6",
            email="nazeef@example.com",
            password="pw-test-only",
            first_name="Nazeef",
            last_name="Tawfeeq",
        )
        self.client = APIClient(enforce_csrf_checks=True)

    def _login_and_csrf(self, user=None) -> str:
        self.client.force_login(user or self.user)
        return self.client.get(CSRF_URL).cookies["csrftoken"].value

    def test_get_me_returns_sorted_providers_and_staff_flag(self):
        from allauth.socialaccount.models import SocialAccount

        SocialAccount.objects.create(user=self.user, provider="google", uid="g-1")
        SocialAccount.objects.create(user=self.user, provider="github", uid="gh-1")
        self._login_and_csrf()

        resp = self.client.get(ME_URL)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data["providers"], ["github", "google"])
        self.assertFalse(resp.data["is_staff"])

    def test_patch_me_updates_display_name_and_ignores_immutable_fields(self):
        csrf = self._login_and_csrf()

        # CSRF enforced
        no_csrf = self.client.patch(ME_URL, {"first_name": "Ada"}, format="json")
        self.assertEqual(no_csrf.status_code, 403)

        resp = self.client.patch(
            ME_URL,
            {
                "first_name": "  Ada  ",
                "last_name": "  Lovelace ",
                "username": "hijacked",
                "email": "evil@example.com",
                "is_staff": True,
            },
            format="json",
            HTTP_X_CSRFTOKEN=csrf,
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data["first_name"], "Ada")
        self.assertEqual(resp.data["last_name"], "Lovelace")
        self.assertEqual(resp.data["username"], "nazeef6")
        self.assertEqual(resp.data["email"], "nazeef@example.com")
        self.assertFalse(resp.data["is_staff"])

        self.user.refresh_from_db()
        self.assertEqual(self.user.first_name, "Ada")
        self.assertEqual(self.user.last_name, "Lovelace")
        self.assertEqual(self.user.username, "nazeef6")
        self.assertEqual(self.user.email, "nazeef@example.com")
        self.assertFalse(self.user.is_staff)

    def test_patch_me_allows_single_name_and_rejects_empty_or_control_chars(self):
        csrf = self._login_and_csrf()

        # Clearing last_name while keeping first_name is fine
        resp = self.client.patch(
            ME_URL,
            {"first_name": "Nazeef", "last_name": ""},
            format="json",
            HTTP_X_CSRFTOKEN=csrf,
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data["first_name"], "Nazeef")
        self.assertEqual(resp.data["last_name"], "")

        # Clearing both fails
        both_empty = self.client.patch(
            ME_URL,
            {"first_name": "   ", "last_name": ""},
            format="json",
            HTTP_X_CSRFTOKEN=csrf,
        )
        self.assertEqual(both_empty.status_code, 400)

        # Control characters rejected
        bad_chars = self.client.patch(
            ME_URL,
            {"first_name": "Nazeef\nAdmin"},
            format="json",
            HTTP_X_CSRFTOKEN=csrf,
        )
        self.assertEqual(bad_chars.status_code, 400)

    def test_patch_and_delete_me_blocked_for_demo_and_extension_token(self):
        demo = get_or_create_demo_user()
        csrf = self._login_and_csrf(demo)

        self.assertEqual(
            self.client.patch(
                ME_URL, {"first_name": "Hacked"}, format="json", HTTP_X_CSRFTOKEN=csrf
            ).status_code,
            403,
        )
        self.assertEqual(self.client.delete(ME_URL, HTTP_X_CSRFTOKEN=csrf).status_code, 403)
        self.assertTrue(User.objects.filter(pk=demo.pk).exists())

        # Extension bearer token cannot edit or delete account
        _, raw_token = ExtensionToken.mint(self.user)
        ext_client = APIClient()
        ext_client.credentials(HTTP_AUTHORIZATION=f"Token {raw_token}")
        self.assertEqual(
            ext_client.patch(ME_URL, {"first_name": "Ext"}, format="json").status_code,
            403,
        )
        self.assertEqual(ext_client.delete(ME_URL).status_code, 403)
        self.assertTrue(User.objects.filter(pk=self.user.pk).exists())

    def test_delete_me_blocked_for_staff_and_superuser(self):
        staff = User.objects.create_user(
            username="staffer",
            email="staff@example.com",
            password="pw-test-only",
            is_staff=True,
        )
        csrf = self._login_and_csrf(staff)
        resp = self.client.delete(ME_URL, HTTP_X_CSRFTOKEN=csrf)
        self.assertEqual(resp.status_code, 403)
        self.assertTrue(User.objects.filter(pk=staff.pk).exists())

    def test_delete_me_cascades_user_data_deletes_files_and_keeps_usage_ledger(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        from library.models import Document, Folder, UsageEvent, UsageKind

        folder = Folder.objects.create(name="Papers", owner=self.user)
        doc = Document.objects.create(
            title="Test Paper",
            owner=self.user,
            folder=folder,
            file=SimpleUploadedFile("test-delete-me.pdf", b"%PDF-1.4\n%%EOF", content_type="application/pdf"),
            size_bytes=14,
            processing_status="completed",
        )
        file_name = doc.file.name
        storage = doc.file.storage
        self.addCleanup(lambda: storage.delete(file_name) if storage.exists(file_name) else None)
        self.assertTrue(storage.exists(file_name))

        token_obj, _ = ExtensionToken.mint(self.user)
        event = UsageEvent.objects.create(
            user=self.user,
            kind=UsageKind.CHAT,
            purpose="rag",
            cost_usd="0.0005",
        )

        csrf = self._login_and_csrf()
        # CSRF enforced
        self.assertEqual(self.client.delete(ME_URL).status_code, 403)

        resp = self.client.delete(ME_URL, HTTP_X_CSRFTOKEN=csrf)
        self.assertEqual(resp.status_code, 204)

        # User and owned rows are gone, PDF file removed from storage
        self.assertFalse(User.objects.filter(pk=self.user.pk).exists())
        self.assertFalse(Folder.objects.filter(pk=folder.pk).exists())
        self.assertFalse(Document.objects.filter(pk=doc.pk).exists())
        self.assertFalse(ExtensionToken.objects.filter(pk=token_obj.pk).exists())
        self.assertFalse(storage.exists(file_name))

        # UsageEvent preserved with user=None for aggregate spend accounting
        event.refresh_from_db()
        self.assertIsNone(event.user_id)

        # Session cleared
        self.assertEqual(self.client.get(ME_URL).status_code, 401)

    def test_owner_display_name_exposed_on_documents_folders_and_shared_with_me(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        from library.models import Document, DocumentShare, Folder, FolderShare

        collab = User.objects.create_user(
            username="collab1",
            email="collab@example.com",
            password="pw-test-only",
            first_name="Bob",
            last_name="Lee",
        )
        folder = Folder.objects.create(name="ML", owner=self.user)
        doc = Document.objects.create(
            title="Attention",
            owner=self.user,
            folder=folder,
            file=SimpleUploadedFile("attn.pdf", b"%PDF-1.4\n%%EOF", content_type="application/pdf"),
            size_bytes=14,
            processing_status="completed",
        )
        self.addCleanup(lambda: doc.file.storage.delete(doc.file.name) if doc.file and doc.file.storage.exists(doc.file.name) else None)
        FolderShare.objects.create(folder=folder, user=collab, role="viewer", created_by=self.user)
        DocumentShare.objects.create(document=doc, user=collab, role="viewer", created_by=self.user)

        # Collaborator fetches shared-with-me, folder detail, and doc detail
        collab_client = APIClient()
        collab_client.force_authenticate(user=collab)

        doc_resp = collab_client.get(f"/api/v1/library/documents/{doc.id}/")
        self.assertEqual(doc_resp.status_code, 200)
        self.assertEqual(doc_resp.data["owner"], "nazeef6")
        self.assertEqual(doc_resp.data["owner_display_name"], "Nazeef Tawfeeq")

        folder_resp = collab_client.get(f"/api/v1/library/folders/{folder.id}/")
        self.assertEqual(folder_resp.status_code, 200)
        self.assertEqual(folder_resp.data["owner"], "nazeef6")
        self.assertEqual(folder_resp.data["owner_display_name"], "Nazeef Tawfeeq")

        shared_resp = collab_client.get("/api/v1/library/shared/with-me/")
        self.assertEqual(shared_resp.status_code, 200)
        self.assertEqual(shared_resp.data["folders"][0]["owner_display_name"], "Nazeef Tawfeeq")
        self.assertEqual(
            shared_resp.data["folders"][0]["share_info"]["shared_by_display_name"],
            "Nazeef Tawfeeq",
        )
        self.assertEqual(shared_resp.data["documents"][0]["owner_display_name"], "Nazeef Tawfeeq")
        self.assertEqual(
            shared_resp.data["documents"][0]["share_info"]["shared_by_display_name"],
            "Nazeef Tawfeeq",
        )

        # Updating display name via PATCH /me/ immediately reflects everywhere
        csrf = self._login_and_csrf()
        self.assertEqual(
            self.client.patch(
                ME_URL,
                {"first_name": "Nazeef", "last_name": "T."},
                format="json",
                HTTP_X_CSRFTOKEN=csrf,
            ).status_code,
            200,
        )
        doc_resp2 = collab_client.get(f"/api/v1/library/documents/{doc.id}/")
        self.assertEqual(doc_resp2.data["owner_display_name"], "Nazeef T.")
