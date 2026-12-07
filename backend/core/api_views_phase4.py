"""Phase 4 API views — mock usage collection, alerts, dashboard and reports."""
from django.http import HttpResponse
from rest_framework.decorators import (
    api_view, authentication_classes, permission_classes,
)
from rest_framework.response import Response

from core.auth_permissions import SessionAuthentication, with_perm
from core.models_generated import NfsenSources, Services
from core.phase3_services import log_system
from core.phase4_serializers import (
    AlertsReportQuerySerializer,
    CollectSerializer,
    GlobalReportQuerySerializer,
    GlobalServiceQuerySerializer,
    ReportQuerySerializer,
    ResetSerializer,
    ServiceQuerySerializer,
    UsageQuerySerializer,
)
from core.phase4_services import (
    Phase4Error,
    alerts_for,
    alerts_report,
    collect_usage,
    dashboard,
    global_alerts,
    global_usage_report,
    global_usage_summary,
    notifications_for,
    reset_period,
    series,
    usage_report,
    usage_summary,
)


def _admin(request):
    admin = request.user
    return admin if admin is not None and getattr(admin, "id", None) else None


def _auth_error():
    return Response({"detail": "authentication required"}, status=401)


def _err(exc):
    return Response({"detail": str(exc), "code": "phase4_error"}, status=400)


def _service(service_id):
    return Services.objects.filter(id=service_id, archived_at__isnull=True).first()


def _missing(what):
    return Response({"detail": what + " not found"}, status=404)


def _csv_response(body, filename):
    response = HttpResponse(body, content_type="text/csv; charset=utf-8")
    response["Content-Disposition"] = 'attachment; filename="%s"' % filename
    return response


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("usage.write")])
def usage_collect(request):
    admin = _admin(request)
    if admin is None:
        return _auth_error()
    ser = CollectSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    data = ser.validated_data
    service = _service(data["service_id"])
    if service is None:
        return _missing("service")
    source = NfsenSources.objects.filter(id=data["nfsen_source_id"]).first()
    if source is None:
        return _missing("nfsen source")
    try:
        result = collect_usage(service, source, data["buckets"], admin)
    except (Phase4Error, KeyError, ValueError) as exc:
        return _err(exc)
    return Response(result, status=201)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("usage.read")])
def usage_summary_view(request):
    if _admin(request) is None:
        return _auth_error()
    ser = GlobalServiceQuerySerializer(data=request.query_params)
    ser.is_valid(raise_exception=True)
    service_id = ser.validated_data.get("service_id")
    if service_id is None:
        # No service → the dashboard's global aggregate (all live services).
        return Response(global_usage_summary())
    service = _service(service_id)
    if service is None:
        return _missing("service")
    return Response(usage_summary(service))


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("usage.read")])
def usage_series_view(request):
    if _admin(request) is None:
        return _auth_error()
    ser = UsageQuerySerializer(data=request.query_params)
    ser.is_valid(raise_exception=True)
    data = ser.validated_data
    service = _service(data["service_id"])
    if service is None:
        return _missing("service")
    try:
        rows = series(service, data["granularity"], data.get("date_from"), data.get("date_to"))
    except Phase4Error as exc:
        return _err(exc)
    return Response({"granularity": data["granularity"], "rows": rows})


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("usage.read")])
def usage_alerts_view(request):
    if _admin(request) is None:
        return _auth_error()
    ser = GlobalServiceQuerySerializer(data=request.query_params)
    ser.is_valid(raise_exception=True)
    service_id = ser.validated_data.get("service_id")
    if service_id is None:
        # No service → the dashboard's global aggregate alerts.
        return Response({"alerts": global_alerts()})
    service = _service(service_id)
    if service is None:
        return _missing("service")
    return Response({"alerts": alerts_for(service)})


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("usage.read")])
def usage_notifications_view(request):
    if _admin(request) is None:
        return _auth_error()
    ser = ServiceQuerySerializer(data=request.query_params)
    ser.is_valid(raise_exception=True)
    service = _service(ser.validated_data["service_id"])
    if service is None:
        return _missing("service")
    return Response({
        "user": notifications_for(service, "user"),
        "admin": notifications_for(service, "admin"),
        "delivery": "mock_only",
    })


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("usage.read")])
def usage_dashboard_view(request):
    if _admin(request) is None:
        return _auth_error()
    ser = ServiceQuerySerializer(data=request.query_params)
    ser.is_valid(raise_exception=True)
    service = _service(ser.validated_data["service_id"])
    if service is None:
        return _missing("service")
    return Response(dashboard(service))


@api_view(["POST"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("usage.write")])
def usage_reset_view(request):
    admin = _admin(request)
    if admin is None:
        return _auth_error()
    ser = ResetSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    data = ser.validated_data
    service = _service(data["service_id"])
    if service is None:
        return _missing("service")
    try:
        period = reset_period(service, data["reason"], admin)
    except Phase4Error as exc:
        return _err(exc)
    return Response({"period_id": period.id, "reset_reason": period.reset_reason})


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("reports.read")])
def usage_report_view(request):
    if _admin(request) is None:
        return _auth_error()
    ser = GlobalReportQuerySerializer(data=request.query_params)
    ser.is_valid(raise_exception=True)
    data = ser.validated_data
    service_id = data.get("service_id")
    if service_id is None:
        # No service → the dashboard's global aggregate series.
        try:
            result = global_usage_report(data["granularity"], data["output"],
                                         data.get("date_from"), data.get("date_to"))
        except Phase4Error as exc:
            return _err(exc)
        if result["format"] == "csv":
            return _csv_response(result["body"], "usage-ALL.csv")
        return Response(result)
    service = _service(service_id)
    if service is None:
        return _missing("service")
    try:
        result = usage_report(service, data["granularity"], data["output"],
                              data.get("date_from"), data.get("date_to"))
    except Phase4Error as exc:
        return _err(exc)
    if result["format"] == "csv":
        return _csv_response(result["body"], "usage-%s.csv" % service.public_id)
    return Response(result)


@api_view(["GET"])
@authentication_classes([SessionAuthentication])
@permission_classes([with_perm("reports.read")])
def alerts_report_view(request):
    if _admin(request) is None:
        return _auth_error()
    ser = AlertsReportQuerySerializer(data=request.query_params)
    ser.is_valid(raise_exception=True)
    data = ser.validated_data
    service = _service(data["service_id"])
    if service is None:
        return _missing("service")
    result = alerts_report(service, data["output"])
    if result["format"] == "csv":
        return _csv_response(result["body"], "alerts-%s.csv" % service.public_id)
    return Response(result)
