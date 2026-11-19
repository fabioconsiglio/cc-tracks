from django.contrib.auth import views as auth_views
from django.urls import path

from . import views

urlpatterns = [
    path("", views.home, name="home"),
    path("login/", auth_views.LoginView.as_view(), name="login"),
    path("logout/", auth_views.LogoutView.as_view(), name="logout"),
    path("signup/", views.signup, name="signup"),
    path("settings/", views.settings_view, name="settings"),
    path("api/routes/", views.api_routes),
    path("api/routes/upload/", views.api_route_upload),
    path("api/routes/<int:pk>/", views.api_route_patch),
    path("api/routes/<int:pk>/delete/", views.api_route_delete),
    path("api/routes/<int:pk>/memories/", views.api_memories),
    path("api/memories/<int:pk>/", views.api_memory),
    path("api/images/<int:pk>/", views.api_image),
]
