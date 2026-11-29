from django.http import JsonResponse


def health(request):
    """Liveness probe. Does not touch the database or Redis."""
    return JsonResponse({"status": "ok"})
