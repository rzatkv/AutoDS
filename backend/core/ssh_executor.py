"""Real SSH shell execution engine (core spec, user 2026-12-01).

The system itself SSHes to the device and runs a shell: the commands
run IN SEQUENCE over ONE interactive SSH session (``invoke_shell`` —
config-mode state such as ``conf t`` / ``interface ...`` must survive
between commands, which ``exec_command`` cannot do), the FULL output
of every command goes into the execution log (``CommandExecutions`` +
``CommandExecutionLogs``), then the system exits SSH cleanly.

Shells in this module use ``%var%`` placeholders (the core-spec shell
style — e.g. ``%interfacemode%``, ``%interface%``, ``%shape%``), NOT
the phase-3 template ``{{var}}`` style. Unresolved ``%var%`` fails the
execution with a clear error: a shell is NEVER run with a literal
``%var%`` in it.

Nothing here ever fakes a success: paramiko missing, no stored
credentials, or a failed login all raise ``SshExecutionError`` and
the caller records a FAILED execution. Credentials are decrypted in
memory only and are never logged or returned.
"""
import re
import secrets
import socket

from django.utils import timezone

from core.phase3_engine import mask_secrets, sha256_text

# The user's verbatim provision shell (core spec step 4): login, then
# these commands in order. ``%shape%`` is the Shape in Mbps, so the
# service-policy line reads e.g. ``service-policy output 100m``.
PROVISION_SHAPE_SHELL = (
    "show run interface %interfacemode% %interface%\n"
    "conf t\n"
    "interface %interfacemode% %interface%\n"
    "service-policy output %shape%m\n"
    "end\n"
    "copy run st\n"
    "show run interface %interfacemode% %interface%"
)

# The Shape check shell (user, 2026-12-08): READ-ONLY — show the
# interface running-config so the caller can see whether the
# service-policy line is present. Never changes config.
SHAPE_CHECK_SHELL = (
    "show run interface %interfacemode% %interface%"
)

# The Shape apply shell (user, 2026-12-08): the same command set as
# the provision shell (show run / conf t / interface / service-policy /
# end / copy run st / show run), but the policy direction comes from
# the request (%direction% = input|output) instead of the provision
# shell's hardcoded output.
SHAPE_APPLY_SHELL = (
    "show run interface %interfacemode% %interface%\n"
    "conf t\n"
    "interface %interfacemode% %interface%\n"
    "service-policy %direction% %shape%m\n"
    "end\n"
    "copy run st\n"
    "show run interface %interfacemode% %interface%"
)

_PERCENT_VAR_RE = re.compile(r"%([A-Za-z_][A-Za-z0-9_]*)%")
# "GigabitEthernet0/1" / "GigabitEthernet 0/1" / "Port-channel1" /
# "Vlan100" / "TenGigabitEthernet1/0/1" -> (mode, number).
_INTERFACE_RE = re.compile(
    r"^([A-Za-z][A-Za-z\-]*)\s*([0-9][0-9/]*(?:\.[0-9]+)?)$")
MAX_DEVICE_OUTPUT = 65536  # CommandExecutions.device_output is truncated to 64 KB


class SshExecutionError(ValueError):
    """SSH could not run the shell (no library, no credentials, login
    failed, transport error). Never a faked success."""


class UnresolvedVariableError(ValueError):
    """A %var% (or {{var}}) in the shell could not be resolved from the
    service/device context."""


def split_interface(interface_on_device):
    """Split an interface string into (mode, number).

    "GigabitEthernet0/1" -> ("GigabitEthernet", "0/1");
    "Port-channel1" -> ("Port-channel", "1"); "Vlan100" ->
    ("Vlan", "100"); "0/1" (bare number) -> (None, "0/1");
    "" / None -> (None, None).
    """
    text = (interface_on_device or "").strip()
    if not text:
        return None, None
    match = _INTERFACE_RE.match(text)
    if match:
        return match.group(1), match.group(2)
    if re.match(r"^[0-9][0-9/]*(\.[0-9]+)?$", text):
        return None, text
    return None, text


def build_service_context(service, device=None):
    """The %var% values for one service (+ its router device).

    interfacemode/interface come from service.interface_on_device,
    shape from shaped_bandwidth_mbps, ip_range from the service,
    service_id is the public id (ADS-SRV-...).
    """
    mode, number = split_interface(getattr(service, "interface_on_device", ""))
    shape = getattr(service, "shaped_bandwidth_mbps", None)
    return {
        "interfacemode": mode or "",
        "interface": number or "",
        "interface_full": (getattr(service, "interface_on_device", "") or ""),
        "shape": (str(int(shape)) if shape is not None else ""),
        "ip_range": (getattr(service, "ip_range", "") or ""),
        "service_id": (getattr(service, "public_id", "") or ""),
        "service_public_id": (getattr(service, "public_id", "") or ""),
        "router_device": (
            getattr(service, "router_device", "")
            or (device.name if device is not None else "")),
    }


def resolve_percent_variables(shell_text, context):
    """Substitute every %var% from ``context``. Raises
    UnresolvedVariableError naming every variable that is missing or
    empty — the caller must not run the shell then."""
    names = _PERCENT_VAR_RE.findall(shell_text or "")
    missing = sorted({n for n in names if not (context.get(n) or "")})
    if missing:
        raise UnresolvedVariableError(
            "unresolved variable(s) in shell: " + ", ".join(
                "%" + n + "%" for n in missing))
    rendered = _PERCENT_VAR_RE.sub(
        lambda m: str(context[m.group(1)]), shell_text)
    leftover = _PERCENT_VAR_RE.findall(rendered)
    if leftover:
        raise UnresolvedVariableError(
            "unresolved variable(s) in shell after substitution: " + ", ".join(
                "%" + n + "%" for n in sorted(set(leftover))))
    return rendered


def render_shell_for_service(body, service, device=None, declared=None):
    """Render a shell for one service: %var% first (from the service
    context), then {{var}} for any declared phase-3 template variables
    (mapped from the same context). Returns (rendered_text, commands).

    Declared {{var}} mapping: interface -> the full interface string,
    rate_bps -> shape in bps, customer_ip_range -> ip_range,
    direction -> "out" (the shape shell applies on output),
    policy_name -> "AUTODS-" + the public id. A declared variable
    with no derivable value raises UnresolvedVariableError.
    """
    context = build_service_context(service, device)
    rendered = resolve_percent_variables(body, context)
    if "{{" not in rendered:
        return rendered, [line for line in rendered.splitlines() if line.strip()]
    from core.phase3_engine import render as _phase3_render

    declared = list(declared or [])
    shape = getattr(service, "shaped_bandwidth_mbps", None)
    mapping = {
        "interface": context["interface_full"],
        "rate_bps": (int(shape) * 1000000 if shape is not None else None),
        "customer_ip_range": context["ip_range"],
        "direction": "out",
        "policy_name": ("AUTODS-" + re.sub(
            r"[^A-Z0-9-]", "-",
            (getattr(service, "public_id", "") or "").upper())[:48]),
    }
    missing = [n for n in declared if mapping.get(n) in (None, "")]
    if missing:
        raise UnresolvedVariableError(
            "unresolved template variable(s) for this service: " + ", ".join(missing))
    canon = {name: mapping[name] for name in declared}
    return _phase3_render(rendered, canon, declared)


def _drain(channel, idle_timeout):
    """Read whatever the channel has until it goes idle."""
    chunks = []
    channel.settimeout(idle_timeout)
    try:
        while True:
            try:
                data = channel.recv(65536)
            except socket.timeout:
                break
            if not data:
                break
            chunks.append(data)
    except (OSError, ValueError):
        pass
    return b"".join(chunks).decode("utf-8", "replace")


def run_shell_session(client, commands, idle_timeout=2.0,
                      command_timeout=30.0):
    """Drive an already-connected paramiko SSHClient's interactive
    shell: send each command, capture everything it prints, then
    ``exit``. Returns the full transcript (commands echoed inline)."""
    channel = client.invoke_shell()
    transcript = [_drain(channel, idle_timeout)]
    started = timezone.now()
    try:
        for command in commands:
            if (timezone.now() - started).total_seconds() > command_timeout * max(
                    1, len(commands)):
                raise SshExecutionError(
                    "shell timed out after %d command(s)" % len(transcript))
            channel.send(command + "\n")
            transcript.append("$ " + command + "\n")
            transcript.append(_drain(channel, idle_timeout))
        try:
            channel.send("exit\n")
        except (OSError, ValueError):
            pass
        transcript.append(_drain(channel, idle_timeout))
    finally:
        try:
            channel.close()
        except (OSError, ValueError):
            pass
    return "".join(transcript)


def _default_client_factory():
    import paramiko

    return paramiko.SSHClient()


def execute_shell_on_device(device, commands, client_factory=None,
                            timeout=30.0):
    """Log in to ``device`` with its stored credentials and run
    ``commands`` in sequence over one SSH session.

    Returns {"ok": True, "output": <full transcript>, "host", "port",
    "username"}. Raises SshExecutionError when paramiko is missing,
    no credentials are stored, the credential cannot be decrypted,
    or the login/transport fails — never a faked success. The
    password is never included in any output or error.
    """
    from core.crypto import decrypt
    from core.models_generated import DeviceCredentials
    from core.services_common import ip_str

    try:
        import paramiko
    except ImportError:
        raise SshExecutionError(
            "paramiko is not installed in this backend, so SSH execution "
            "is unavailable — install paramiko to run shells on devices "
            "(no command was run, nothing was faked)")
    if device is None:
        raise SshExecutionError("no device to execute the shell on")
    cred = (DeviceCredentials.objects.filter(
        device_id=device, revoked_at__isnull=True)
        .order_by("-created_at").first())
    if cred is None:
        raise SshExecutionError(
            "no SSH credentials stored for device %s — register its SSH "
            "username/password first" % device.name)
    password = None
    if cred.password_enc:
        try:
            password = decrypt(bytes(cred.password_enc)).decode("utf-8")
        except Exception:
            raise SshExecutionError(
                "the stored SSH credential for device %s could not be "
                "decrypted" % device.name)
    host = ip_str(device.mgmt_ip)
    port = int(device.mgmt_port or 22)
    client = (client_factory or _default_client_factory)()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    try:
        client.connect(
            host, port=port, username=cred.username, password=password,
            timeout=10, banner_timeout=10, auth_timeout=10,
            allow_agent=False, look_for_keys=False)
    except Exception as exc:
        try:
            client.close()
        except (OSError, ValueError):
            pass
        raise SshExecutionError(
            "SSH login to %s:%d as %s failed: %s" % (
                host, port, cred.username, exc))
    try:
        output = run_shell_session(client, commands, command_timeout=timeout)
    except SshExecutionError:
        raise
    except Exception as exc:
        raise SshExecutionError(
            "SSH shell on %s:%d failed: %s" % (host, port, exc))
    finally:
        try:
            client.close()
        except (OSError, ValueError):
            pass
    return {"ok": True, "output": output, "host": host, "port": port,
            "username": cred.username}


def resolve_device_for_service(service):
    """The router device for a service: the router_device_ref FK
    first, else a device whose name matches router_device."""
    from core.models_generated import Devices

    ref = getattr(service, "router_device_ref", None)
    if ref is not None:
        return ref
    name = (getattr(service, "router_device", "") or "").strip()
    if not name:
        return None
    return Devices.objects.filter(
        name=name, deleted_at__isnull=True).first()


def record_shell_execution(*, device, service=None, template_version=None,
                           rendered_text, variables, output, status,
                           admin=None, error=None, idempotency_key=None):
    """Write a shell run to the execution log (CommandExecutions +
    CommandExecutionLogs) and return the execution row.

    mode is always 'execute' and sent_to_device True when the shell
    really ran on the device (False for a failed login — nothing was
    sent). device_output is truncated to 64 KB and secrets are masked
    before storage. approved_by is the triggering admin: the reference
    DDL requires an approver for mode='execute' rows.
    """
    from core.models_generated import (
        CommandExecutionLogs,
        CommandExecutions,
    )

    now = timezone.now()
    key = idempotency_key or sha256_text(
        "shell|%s|%s|%s" % (
            device.id if device is not None else "",
            service.id if service is not None else "",
            secrets.token_hex(16)))
    execution = CommandExecutions.objects.create(
        uuid=secrets.token_bytes(16),
        template_version_id=template_version,
        device_id=device,
        service_id=service,
        mode="execute",
        status=status,
        variables_json=dict(variables or {}),
        rendered_text=mask_secrets(rendered_text),
        device_output=mask_secrets(output or "")[:MAX_DEVICE_OUTPUT],
        error=mask_secrets(error) if error else None,
        idempotency_key=key,
        requested_by=admin,
        approved_by=admin,
        sent_to_device=(status == "succeeded"),
        created_at=now,
        started_at=now,
        finished_at=now,
    )
    CommandExecutionLogs.objects.create(
        execution_id=execution, step="connect", level="info",
        output="SSH session to device %s" % (
            device.name if device is not None else "?"),
        created_at=now)
    CommandExecutionLogs.objects.create(
        execution_id=execution, step="send", level="info",
        output=mask_secrets(rendered_text), created_at=now)
    if output:
        CommandExecutionLogs.objects.create(
            execution_id=execution, step="verify", level="info",
            output=mask_secrets(output)[:MAX_DEVICE_OUTPUT], created_at=now)
    if error:
        CommandExecutionLogs.objects.create(
            execution_id=execution, step="send", level="error",
            error=mask_secrets(error), created_at=now)
    CommandExecutionLogs.objects.create(
        execution_id=execution, step="disconnect", level="info",
        output="SSH session closed", created_at=now)
    return execution
