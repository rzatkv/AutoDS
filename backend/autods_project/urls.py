from django.urls import include, path

urlpatterns = [
    path("api/v1/", include("core.urls")),
    path("api/v1/", include("core.auth_urls")),
    path("api/v1/", include("core.whmcs_urls")),
    path("api/v1/", include("core.phase3_urls")),
    path("api/v1/", include("core.phase4_urls")),
    path("api/v1/", include("core.phase6_urls")),
    # Round URLs before services_urls: POST /services/identifier must win
    # over the generic services/<str:service_id> detail route.
    path("api/v1/", include("core.round_urls")),
    path("api/v1/", include("core.services_urls")),
]
