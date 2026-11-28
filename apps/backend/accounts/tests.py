from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

User = get_user_model()

SEARCH_URL = "/api/v1/accounts/users/search/"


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

    def test_does_not_return_self_or_inactive_users(self):
        self.assertEqual(self.search("me@example.com").data, [])
        self.assertEqual(self.search("ghost@example.com").data, [])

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
