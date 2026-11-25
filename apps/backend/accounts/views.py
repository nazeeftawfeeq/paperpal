from rest_framework import generics, permissions
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.permissions import IsAuthenticated
from django.contrib.auth import get_user_model

from .serializers import RegisterSerializer, UserSerializer, PublicUserSerializer

User = get_user_model()


class RegisterView(generics.CreateAPIView):
    """
    POST /api/v1/accounts/register
    """
    permission_classes = [permissions.AllowAny]
    serializer_class = RegisterSerializer


class MeView(APIView):
    """
    GET /api/v1/accounts/me
    """
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        return Response(UserSerializer(request.user).data)

class SearchUsersView(APIView):
    """
    GET /api/v1/accounts/users/search/?q=<email>

    Finds users to share with by their exact email address (case-insensitive).
    Partial matches are not supported, and emails are never returned, so the
    endpoint can't be used to list or discover other users' accounts.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        q = (request.query_params.get("q") or "").strip()
        if not q or "@" not in q:
            return Response([])

        qs = (
            User.objects.filter(email__iexact=q, is_active=True)
            .exclude(id=request.user.id)
            .order_by("id")[:5]
        )
        return Response(PublicUserSerializer(qs, many=True).data)