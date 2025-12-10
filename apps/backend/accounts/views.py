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
    permission_classes = [IsAuthenticated]

    def get(self, request):
        q = (request.query_params.get("q") or "").strip()
        if not q:
            return Response([])

        qs = User.objects.all()
        # very simple match on username/email/name
        qs = qs.filter(
            username__icontains=q
        ) | qs.filter(
            email__icontains=q
        ) | qs.filter(
            first_name__icontains=q
        ) | qs.filter(
            last_name__icontains=q
        )

        # Don’t list me
        qs = qs.exclude(id=request.user.id)[:20]
        return Response(PublicUserSerializer(qs, many=True).data)