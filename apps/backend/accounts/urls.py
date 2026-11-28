from django.urls import path

from .views import (
    CsrfView,
    DemoLoginView,
    ExtensionTokenDetailView,
    ExtensionTokenView,
    LogoutView,
    MeView,
    SearchUsersView,
    UsageView,
)

urlpatterns = [
    path("csrf/", CsrfView.as_view(), name="csrf"),
    path("me/", MeView.as_view(), name="me"),
    path("logout/", LogoutView.as_view(), name="logout"),
    path("usage/", UsageView.as_view(), name="usage"),
    path("demo-login/", DemoLoginView.as_view(), name="demo_login"),
    path("extension-token/", ExtensionTokenView.as_view(), name="extension_token"),
    path(
        "extension-token/<int:pk>/",
        ExtensionTokenDetailView.as_view(),
        name="extension_token_detail",
    ),
    path("users/search/", SearchUsersView.as_view(), name="accounts-search-users"),
]
