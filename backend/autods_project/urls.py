from django.urls import include, path

urlpatterns = [
    path("api/v1/", include("core.urls")),
    path("api/v1/", include("core.auth_urls")),
    path("api/v1/", include("core.whmcs_urls")),
    path("api/v1/", include("core.phase3_urls")),
    path("api/v1/", include("core.phase4_urls")),
    path("api/v1/", include("core.phase6_urls")),
    path("api/v1/", include("core.services_urls")),
]
