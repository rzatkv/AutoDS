"""Phase 6 API views — mock notification channels, templates and delivery."""
from django.http import HttpResponse
from rest_framework.decorators import (
    api_view, authentication_classes, permission_classes,
)
from rest_framework.response import Response

from core.auth_permissions import SessionAuthentication, with_perm
from core.models_generated import OutboxEvents, Services
from core.phase6_serializers import (
    ChannelCreateSerializer,
    ChannelUpdateSerializer,
    HistoryQuerySerializer,
    PrefsQuerySerializer,
    PrefsSerializer,
    SendSerializer,
    TemplateCreateSerializer,
    TemplateUpdateSerializer,
)
from core.phase6_services import (
    Phase6Error,
    channel_create,
    channel_delete,
    channel_get,
    channel_list,
    channel_toggle,
    channel_update,
    dispatch_notifications,
    fail_notification,
    history_output,
    notification_history,
    prefs_get,
    prefs_set,
    queue_status,
    render_template,
    retry_notification,
    send_notification,
    template_create,
    template_delete,
    template_get,
    template_list,
    template_update,
)


def _admin(request):
    admin = request.user
    return admin if admin is not None and getattr(admin, "id", None) else None


def _auth_error():
    return Response({"detail": "authentication required"}, status=401)


def _err(exc):
    return Response({"detail": str(exc), "code": "phase6_error"}, status=400)


def _missing(what):
    return Response({"detail": what + " not found"}, status=404)


def _csv(body, filename):
    response = HttpResponse(body, content_type="text/csv; charset=utf-8")
    response["Content-Disposition"] = 'attachment; filename="%s"' % filename
    return response


@api_view(["GET", "POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def channels(request):
    admin = _admin(request)
    if admin is None:
        return _auth_error()
    if request.method == "GET":
        return Response({"channels": channel_list()})
    ser = ChannelCreateSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        channel = channel_create(ser.validated_data, admin)
    except Phase6Error as exc:
        return _err(exc)
    return Response(channel, status=201)


@api_view(["GET", "PATCH", "DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def channel_detail(request, channel_id):
    admin = _admin(request)
    if admin is None:
        return _auth_error()
    channel = channel_get(channel_id)
    if channel is None:
        return _missing("notification channel")
    if request.method == "GET":
        return Response(channel)
    if request.method == "DELETE":
        return Response(channel_delete(channel_id, admin))
    ser = ChannelUpdateSerializer(data=request.data, partial=True)
    ser.is_valid(raise_exception=True)
    try:
        updated = channel_update(channel_id, ser.validated_data, admin)
    except Phase6Error as exc:
        return _err(exc)
    return Response(updated)


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def channel_toggle_view(request, channel_id):
    admin = _admin(request)
    if admin is None:
        return _auth_error()
    if channel_get(channel_id) is None:
        return _missing("notification channel")
    return Response(channel_toggle(channel_id, bool(request.data.get("is_active")), admin))


@api_view(["GET", "POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def templates(request):
    admin = _admin(request)
    if admin is None:
        return _auth_error()
    if request.method == "GET":
        return Response({"templates": template_list()})
    ser = TemplateCreateSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        template = template_create(ser.validated_data, admin)
    except Phase6Error as exc:
        return _err(exc)
    return Response(template, status=201)


@api_view(["GET", "PATCH", "DELETE"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("settings.manage")])
def template_detail(request, template_id):
    admin = _admin(request)
    if admin is None:
        return _auth_error()
    template = template_get(template_id)
    if template is None:
        return _missing("notification template")
    if request.method == "GET":
        return Response(template)
    if request.method == "DELETE":
        return Response(template_delete(template_id, admin))
    ser = TemplateUpdateSerializer(data=request.data, partial=True)
    ser.is_valid(raise_exception=True)
    try:
        updated = template_update(template_id, ser.validated_data, admin)
    except Phase6Error as exc:
        return _err(exc)
    return Response(updated)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("usage.read")])
def prefs_view(request):
    if _admin(request) is None:
        return _auth_error()
    ser = PrefsQuerySerializer(data=request.query_params)
    ser.is_valid(raise_exception=True)
    service_id = ser.validated_data["service_id"]
    if Services.objects.filter(id=service_id, archived_at__isnull=True).first() is None:
        return _missing("service")
    return Response(prefs_get(service_id))


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("usage.write")])
def prefs_update_view(request):
    admin = _admin(request)
    if admin is None:
        return _auth_error()
    ser = PrefsSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    data = ser.validated_data
    if Services.objects.filter(id=data["service_id"], archived_at__isnull=True).first() is None:
        return _missing("service")
    try:
        prefs = prefs_set(data["service_id"], data, admin)
    except Phase6Error as exc:
        return _err(exc)
    return Response(prefs)


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("usage.write")])
def send_view(request):
    admin = _admin(request)
    if admin is None:
        return _auth_error()
    ser = SendSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    data = ser.validated_data
    service = Services.objects.filter(
        id=data["service_id"], archived_at__isnull=True
    ).first()
    if service is None:
        return _missing("service")
    template = template_get(data["template_id"])
    channel = channel_get(data["channel_id"])
    if template is None:
        return _missing("notification template")
    if channel is None:
        return _missing("notification channel")
    try:
        notification, event, created = send_notification(
            data["event_type"], service, template, channel,
            data["variables"], data["recipient"], admin,
        )
    except Phase6Error as exc:
        return _err(exc)
    return Response({
        "notification_id": notification.id if notification else None,
        "event_id": event.id,
        "status": queue_status(event),
        "idempotent_replay": not created,
        "real_delivery": False,
    }, status=200 if not created else 202)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("usage.read")])
def queue_view_list(request):
    if _admin(request) is None:
        return _auth_error()
    events = OutboxEvents.objects.filter(aggregate_type="notification").order_by("id")
    return Response({"events": [{
        "id": e.id, "status": queue_status(e), "attempts": int(e.attempts),
        "last_error": e.last_error, "next_attempt_at": e.next_attempt_at,
        "event_type": e.event_type,
    } for e in events[:200]]})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("usage.write")])
def dispatch_view(request):
    admin = _admin(request)
    if admin is None:
        return _auth_error()
    processed, recovered = dispatch_notifications()
    return Response({
        "processed": [e.id for e in processed],
        "recovered": [e.id for e in recovered],
        "real_delivery": False,
    })


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("usage.write")])
def fail_view(request, event_id):
    if _admin(request) is None:
        return _auth_error()
    event = OutboxEvents.objects.filter(id=event_id, aggregate_type="notification").first()
    if event is None:
        return _missing("notification event")
    event = fail_notification(event, request.data.get("error", "mock channel error"))
    return Response({"id": event.id, "status": queue_status(event),
                     "attempts": event.attempts})


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("usage.write")])
def retry_view(request, event_id):
    admin = _admin(request)
    if admin is None:
        return _auth_error()
    event = OutboxEvents.objects.filter(id=event_id, aggregate_type="notification").first()
    if event is None:
        return _missing("notification event")
    try:
        event = retry_notification(event, admin)
    except Phase6Error as exc:
        return _err(exc)
    return Response({"id": event.id, "status": queue_status(event)})


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("usage.read")])
def history_view(request):
    if _admin(request) is None:
        return _auth_error()
    ser = HistoryQuerySerializer(data=request.query_params)
    ser.is_valid(raise_exception=True)
    data = ser.validated_data
    rows = notification_history({
        "type": data.get("type"), "status": data.get("status"),
        "date_from": data.get("date_from"), "date_to": data.get("date_to"),
    })
    result = history_output(rows, data["output"])
    if result["format"] == "csv":
        return _csv(result["body"], "notification-history.csv")
    return Response(result)
