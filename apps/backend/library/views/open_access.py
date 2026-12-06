from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from ..services.open_access import lookup_open_access, normalize_doi
from ..throttling import UserScopedRateThrottle


class OpenAccessLookupView(APIView):
    """Look up a legal Open Access PDF URL for a public DOI via Unpaywall."""

    permission_classes = [permissions.IsAuthenticated]
    throttle_classes = [UserScopedRateThrottle]
    throttle_scope = "open_access"

    def get(self, request):
        raw_doi = request.query_params.get("doi")
        doi = normalize_doi(raw_doi)
        if not doi:
            return Response(
                {"error": "Please provide a valid DOI."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        result = lookup_open_access(doi)
        return Response(result, status=status.HTTP_200_OK)
