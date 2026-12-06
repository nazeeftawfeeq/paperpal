from django.urls import path, include
from rest_framework.routers import DefaultRouter

from .views import (
    DocumentViewSet,
    AnnotationViewSet,
    FolderViewSet,
    FolderShareViewSet,
    DocumentShareViewSet,
    WebClipShareViewSet,
    AIConversationViewSet,
    WebClipViewSet,
    SharedWithMeView,
    SharedByMeView,
    ExportStatusView,
    DeleteExportView,
    CancelExportView,
    GenerateWebCitationView,
    LibraryIndexView,
    OpenAccessLookupView,
    VoiceQueryView,
    TagViewSet,
    ColorLabelsView,
)

router = DefaultRouter()
router.register(r"documents", DocumentViewSet, basename="document")
router.register(r"annotations", AnnotationViewSet, basename="annotation")
router.register(r"tags", TagViewSet, basename="tag")
router.register(r"folders", FolderViewSet, basename="folder")
router.register(r"folder-shares", FolderShareViewSet, basename="folder-share")
router.register(r"document-shares", DocumentShareViewSet, basename="document-share")
router.register(r"web-clip-shares", WebClipShareViewSet, basename="web-clip-share")
router.register(r"ai-conversations", AIConversationViewSet, basename="ai-conversation")
router.register(r"web-clips", WebClipViewSet, basename="web-clip")

urlpatterns = [
    path("", include(router.urls)),
    path("index/", LibraryIndexView.as_view(), name="library-index"),
    path("shared/with-me/", SharedWithMeView.as_view(), name="shared-with-me"),
    path("shared/by-me/", SharedByMeView.as_view(), name="shared-by-me"),
    path("exports/<str:task_id>/", ExportStatusView.as_view(), name="export-status"),
    path("exports/<str:task_id>/delete/", DeleteExportView.as_view(), name="delete-export"),
    path("exports/<str:task_id>/cancel/", CancelExportView.as_view(), name="cancel-export"),
    path("citations/generate-web/", GenerateWebCitationView.as_view(), name="generate-web-citation"),
    path("open-access/", OpenAccessLookupView.as_view(), name="open-access-lookup"),
    path("voice-query/", VoiceQueryView.as_view(), name="voice-query"),
    path("color-labels/", ColorLabelsView.as_view(), name="color-labels"),
]
