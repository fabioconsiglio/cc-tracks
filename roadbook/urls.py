from django.conf import settings
from django.contrib import admin
from django.urls import include, path, re_path
from django.views.static import serve

urlpatterns = [
    path("admin/", admin.site.urls),
    path("", include("book.urls")),
    # Seed GPX files and user uploads are served by Django itself (local use).
    re_path(r"^routes/(?P<path>.*)$", serve, {"document_root": settings.ROUTES_DIR}),
    re_path(r"^media/(?P<path>.*)$", serve, {"document_root": settings.MEDIA_ROOT}),
]
