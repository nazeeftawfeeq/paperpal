from unittest import mock

import requests
from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import override_settings
from rest_framework import status
from rest_framework.test import APITestCase

from library.services.open_access import lookup_open_access, normalize_doi


@override_settings(
    UNPAYWALL_EMAIL="hello@nazeef.dev",
    UNPAYWALL_TIMEOUT_SECONDS=5.0,
    UNPAYWALL_CACHE_HIT_TTL=86400,
    UNPAYWALL_CACHE_MISS_TTL=21600,
)
class OpenAccessLookupTestCase(APITestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="oa_tester",
            email="oa@example.com",
            password="test-password-123",
        )
        self.url = "/api/v1/library/open-access/"

    def tearDown(self):
        cache.clear()

    def test_normalize_doi_variants(self):
        self.assertEqual(
            normalize_doi("https://doi.org/10.1038/S41586-021-03819-2."),
            "10.1038/s41586-021-03819-2",
        )
        self.assertEqual(
            normalize_doi("http://dx.doi.org/10.1145/3442188.3445922;"),
            "10.1145/3442188.3445922",
        )
        self.assertEqual(
            normalize_doi("doi: 10.48550/arXiv.2303.08774)"),
            "10.48550/arxiv.2303.08774",
        )
        self.assertIsNone(normalize_doi(""))
        self.assertIsNone(normalize_doi("not-a-doi"))
        self.assertIsNone(normalize_doi("10.1038/" + "a" * 200))
        self.assertIsNone(normalize_doi("10.1038/foo bar"))

    def test_unauthenticated_returns_401(self):
        resp = self.client.get(self.url, {"doi": "10.1038/s41586-021-03819-2"})
        self.assertEqual(resp.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_missing_or_invalid_doi_returns_400(self):
        self.client.force_authenticate(user=self.user)
        for query in ({}, {"doi": ""}, {"doi": "not-a-doi"}, {"doi": "https://example.com/paper"}):
            resp = self.client.get(self.url, query)
            self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
            self.assertIn("error", resp.data)

    @override_settings(UNPAYWALL_EMAIL="")
    def test_unconfigured_email_returns_found_false_without_upstream_call(self):
        self.client.force_authenticate(user=self.user)
        with mock.patch("library.services.open_access._fetch_unpaywall") as fetch_mock:
            resp = self.client.get(self.url, {"doi": "10.1038/s41586-021-03819-2"})
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(
            resp.data,
            {
                "found": False,
                "doi": "10.1038/s41586-021-03819-2",
                "reason": "unconfigured",
            },
        )
        fetch_mock.assert_not_called()

    def test_valid_doi_hit_and_cache_reuse(self):
        self.client.force_authenticate(user=self.user)
        unpaywall_payload = {
            "doi": "10.1038/s41586-021-03819-2",
            "best_oa_location": {
                "url_for_pdf": "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8371605/pdf/41586_2021_3819.pdf",
                "url_for_landing_page": "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8371605/",
                "repository_institution": "NIH",
                "host_type": "repository",
                "version": "publishedVersion",
                "license": "cc-by",
            },
            "oa_locations": [],
        }

        with mock.patch(
            "library.services.open_access._fetch_unpaywall",
            return_value=(200, unpaywall_payload),
        ) as fetch_mock:
            first = self.client.get(
                self.url,
                {"doi": "https://doi.org/10.1038/S41586-021-03819-2"},
            )
            second = self.client.get(
                self.url,
                {"doi": "10.1038/s41586-021-03819-2"},
            )

        self.assertEqual(first.status_code, status.HTTP_200_OK)
        self.assertEqual(second.status_code, status.HTTP_200_OK)
        self.assertEqual(fetch_mock.call_count, 1)
        expected = {
            "found": True,
            "doi": "10.1038/s41586-021-03819-2",
            "pdf_url": "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8371605/pdf/41586_2021_3819.pdf",
            "landing_url": "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8371605/",
            "source": "PubMed Central",
            "version": "publishedVersion",
            "license": "cc-by",
        }
        self.assertEqual(first.data, expected)
        self.assertEqual(second.data, expected)

    def test_404_miss_is_cached(self):
        self.client.force_authenticate(user=self.user)
        with mock.patch(
            "library.services.open_access._fetch_unpaywall",
            return_value=(404, None),
        ) as fetch_mock:
            first = self.client.get(self.url, {"doi": "10.1000/does-not-exist"})
            second = self.client.get(self.url, {"doi": "10.1000/does-not-exist"})

        self.assertEqual(first.status_code, status.HTTP_200_OK)
        self.assertEqual(
            first.data,
            {"found": False, "doi": "10.1000/does-not-exist", "reason": "not_found"},
        )
        self.assertEqual(second.data, first.data)
        self.assertEqual(fetch_mock.call_count, 1)

    def test_oa_locations_fallback_when_best_location_has_no_pdf(self):
        self.client.force_authenticate(user=self.user)
        unpaywall_payload = {
            "best_oa_location": {
                "url_for_pdf": None,
                "url_for_landing_page": "https://publisher.example.com/article",
            },
            "oa_locations": [
                {
                    "url_for_pdf": "https://arxiv.org/pdf/2103.00020.pdf",
                    "url_for_landing_page": "https://arxiv.org/abs/2103.00020",
                    "version": "submittedVersion",
                    "license": "cc-by",
                }
            ],
        }
        with mock.patch(
            "library.services.open_access._fetch_unpaywall",
            return_value=(200, unpaywall_payload),
        ):
            resp = self.client.get(self.url, {"doi": "10.1145/1234567.1234568"})

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertTrue(resp.data["found"])
        self.assertEqual(resp.data["pdf_url"], "https://arxiv.org/pdf/2103.00020.pdf")
        self.assertEqual(resp.data["source"], "arXiv")

    def test_non_http_urls_are_rejected(self):
        self.client.force_authenticate(user=self.user)
        unpaywall_payload = {
            "best_oa_location": {
                "url_for_pdf": "javascript:alert(1)",
                "url_for_landing_page": "file:///etc/passwd",
            },
            "oa_locations": [
                {
                    "url_for_pdf": "ftp://repo.example.org/paper.pdf",
                },
                {
                    "url_for_pdf": "https://zenodo.org/records/12345/files/paper.pdf",
                    "url_for_landing_page": "javascript:void(0)",
                    "version": "acceptedVersion",
                },
            ],
        }
        with mock.patch(
            "library.services.open_access._fetch_unpaywall",
            return_value=(200, unpaywall_payload),
        ):
            resp = self.client.get(self.url, {"doi": "10.5281/zenodo.12345"})

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertTrue(resp.data["found"])
        self.assertEqual(resp.data["pdf_url"], "https://zenodo.org/records/12345/files/paper.pdf")
        self.assertEqual(resp.data["landing_url"], "")
        self.assertEqual(resp.data["source"], "Zenodo")

    def test_all_non_http_urls_returns_no_oa_pdf(self):
        self.client.force_authenticate(user=self.user)
        unpaywall_payload = {
            "best_oa_location": {"url_for_pdf": "javascript:alert(1)"},
            "oa_locations": [{"url_for_pdf": "data:application/pdf;base64,abc"}],
        }
        with mock.patch(
            "library.services.open_access._fetch_unpaywall",
            return_value=(200, unpaywall_payload),
        ):
            resp = self.client.get(self.url, {"doi": "10.1000/bad-scheme"})

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(
            resp.data,
            {"found": False, "doi": "10.1000/bad-scheme", "reason": "no_oa_pdf"},
        )

    def test_friendly_source_institution_and_hostname_fallback(self):
        self.client.force_authenticate(user=self.user)
        with mock.patch(
            "library.services.open_access._fetch_unpaywall",
            return_value=(
                200,
                {
                    "best_oa_location": {
                        "url_for_pdf": "https://dspace.mit.edu/bitstream/paper.pdf",
                        "repository_institution": "MIT DSpace",
                    }
                },
            ),
        ):
            resp = self.client.get(self.url, {"doi": "10.1000/mit-repo"})
        self.assertEqual(resp.data["source"], "MIT DSpace")

        with mock.patch(
            "library.services.open_access._fetch_unpaywall",
            return_value=(
                200,
                {
                    "best_oa_location": {
                        "url_for_pdf": "https://www.open-journal.org/articles/123.pdf",
                    }
                },
            ),
        ):
            resp2 = self.client.get(self.url, {"doi": "10.1000/host-fallback"})
        self.assertEqual(resp2.data["source"], "open-journal.org")

    def test_upstream_timeout_degrades_gracefully_and_is_not_cached(self):
        self.client.force_authenticate(user=self.user)
        with mock.patch(
            "library.services.open_access._fetch_unpaywall",
            side_effect=requests.Timeout("read timed out"),
        ) as fetch_mock:
            first = self.client.get(self.url, {"doi": "10.1000/slow-paper"})
            second = self.client.get(self.url, {"doi": "10.1000/slow-paper"})

        self.assertEqual(first.status_code, status.HTTP_200_OK)
        self.assertEqual(
            first.data,
            {"found": False, "doi": "10.1000/slow-paper", "reason": "upstream_error"},
        )
        self.assertEqual(second.data, first.data)
        self.assertEqual(fetch_mock.call_count, 2)

    def test_upstream_5xx_degrades_gracefully_and_is_not_cached(self):
        self.client.force_authenticate(user=self.user)
        with mock.patch(
            "library.services.open_access._fetch_unpaywall",
            return_value=(503, None),
        ) as fetch_mock:
            first = self.client.get(self.url, {"doi": "10.1000/server-err"})
            second = self.client.get(self.url, {"doi": "10.1000/server-err"})

        self.assertEqual(first.status_code, status.HTTP_200_OK)
        self.assertEqual(first.data["reason"], "upstream_error")
        self.assertEqual(fetch_mock.call_count, 2)

    def test_throttle_enforced(self):
        self.client.force_authenticate(user=self.user)
        with mock.patch(
            "library.throttling.UserScopedRateThrottle.get_rate",
            return_value="2/hour",
        ), mock.patch(
            "library.services.open_access._fetch_unpaywall",
            return_value=(404, None),
        ):
            r1 = self.client.get(self.url, {"doi": "10.1000/rate-1"})
            r2 = self.client.get(self.url, {"doi": "10.1000/rate-2"})
            r3 = self.client.get(self.url, {"doi": "10.1000/rate-3"})

        self.assertEqual(r1.status_code, status.HTTP_200_OK)
        self.assertEqual(r2.status_code, status.HTTP_200_OK)
        self.assertEqual(r3.status_code, status.HTTP_429_TOO_MANY_REQUESTS)
        self.assertEqual(r3.data.get("code"), "throttled")

    def test_test_runner_blocks_unmocked_unpaywall_call(self):
        with self.assertRaises(RuntimeError) as ctx:
            lookup_open_access("10.1038/s41586-021-03819-2")
        self.assertIn("Unmocked Unpaywall lookup blocked", str(ctx.exception))
