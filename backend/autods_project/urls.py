from django.urls import include, path
from rest_framework.renderers import JSONOpenAPIRenderer
from rest_framework.schemas import get_schema_view

# §15: the OpenAPI spec is generated from the live URLconf with DRF's
# built-in schema generator (no new dependency). The frontend/API-docs
# page fetches GET /api/v1/openapi.json with the admin Bearer token
# (same auth as every other endpoint). renderer_classes is JSON-only:
# DRF's default OpenAPIRenderer renders YAML, which a ".json" URL
# must not return.
schema_view = get_schema_view(
    title="AutoDS API",
    description="AutoDS — dedicated-server traffic quota management via WHMCS.",
    version="3.0.0",
    public=True,
    renderer_classes=[JSONOpenAPIRenderer],
)

urlpatterns = [
    path("api/v1/openapi.json", schema_view, name="openapi-schema"),
    # Round 3 first: a few of its paths intentionally override earlier
    # rounds with the same path but a new shape (GET /customers,
    # GET/PUT /settings/widgets, GET/PUT /settings/webhooks,
    # GET /whmcs/services/<id>/usage). All other round-3 paths are new.
    path("api/v1/", include("core.round3_urls")),
    path("api/v1/", include("core.urls")),
    path("api/v1/", include("core.auth_urls")),
    path("api/v1/", include("core.whmcs_urls")),
    path("api/v1/", include("core.phase3_urls")),
    path("api/v1/", include("core.phase4_urls")),
    path("api/v1/", include("core.phase6_urls")),
    # Round URLs before services_urls: POST /services/identifier must win
    # over the generic services/<str:service_id> detail route.
    path("api/v1/", include("core.round_urls")),
    path("api/v1/", include("core.round2_urls")),
    path("api/v1/", include("core.services_urls")),
]
