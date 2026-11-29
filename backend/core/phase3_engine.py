"""Phase 3 template/command engine — validate, render and mask only.

This module NEVER opens a network connection and NEVER executes a command.
All rules come from docs/06-network-command-templates.md and DECISIONS D-05/D-08.
"""
import hashlib
import ipaddress
import json
import re


# docs/06 §1 — rejected even when they appear inside a template body.
FORBIDDEN_KEYWORDS = (
    "reload", "erase", "format", "write erase", "delete", "squeeze",
    "copy", "debug", "no logging", "username", "enable secret", "crypto key",
)

# docs/06 §3 — the only variables an admin may declare and use.
VARIABLE_RULES = {
    "interface": re.compile(
        r"^(GigabitEthernet|TenGigabitEthernet|FastEthernet|Port-channel|Vlan)"
        r"[0-9]+(/[0-9]+){0,3}(\.[0-9]{1,4})?$"
    ),
    "vlan_id": None,          # int 1..4094
    "policy_name": re.compile(r"^AUTODS-[A-Z0-9-]{1,48}$"),
    "acl_name": re.compile(r"^AUTODS-ACL-[A-Z0-9-]{1,40}$"),
    "customer_ip_range": None,  # IPv4 CIDR /8..32
    "rate_bps": None,         # int 64000..10000000000
    "burst_bytes": None,      # int 1500..100000000
    "direction": re.compile(r"^(in|out)$"),
}

_PLACEHOLDER = re.compile(r"\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}")
_SECRET_PATTERN = re.compile(
    r"(?i)\b(password|passwd|secret|token|api[_-]?key|private[_-]?key|credential)"
    r"\s*[:=]\s*\S+"
)


class TemplateError(ValueError):
    """Raised for an unsafe or invalid template/variable combination."""


def sha256_text(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def mask_secrets(value):
    """Remove secret-looking assignments from any text written to a log."""
    if value is None:
        return None
    text = str(value)
    return _SECRET_PATTERN.sub(lambda m: m.group(1) + "=<redacted>", text)


def mask_structure(value):
    """Recursively mask strings in a JSON-serialisable structure."""
    if isinstance(value, dict):
        return {k: mask_structure(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [mask_structure(v) for v in value]
    if isinstance(value, str):
        return mask_secrets(value)
    return value


def validate_variable(name, value):
    """Validate one variable per docs/06 §3. Returns the canonical value."""
    if name not in VARIABLE_RULES:
        raise TemplateError("unknown variable: " + str(name))
    rule = VARIABLE_RULES[name]
    if name in ("vlan_id", "rate_bps", "burst_bytes"):
        if isinstance(value, bool) or not isinstance(value, int):
            raise TemplateError(name + " must be an integer")
        limits = {
            "vlan_id": (1, 4094),
            "rate_bps": (64000, 10000000000),
            "burst_bytes": (1500, 100000000),
        }
        low, high = limits[name]
        if not low <= value <= high:
            raise TemplateError(name + " out of range")
        return value
    if name == "customer_ip_range":
        if not isinstance(value, str):
            raise TemplateError("customer_ip_range must be a CIDR string")
        try:
            net = ipaddress.IPv4Network(value, strict=True)
        except (ValueError, ipaddress.AddressValueError):
            raise TemplateError("customer_ip_range must be IPv4 CIDR")
        if not 8 <= net.prefixlen <= 32:
            raise TemplateError("customer_ip_range prefix must be /8../32")
        return str(net)
    if not isinstance(value, str) or not rule.match(value):
        raise TemplateError("invalid value for " + name)
    return value


def validate_variables(variables, declared):
    """Require exactly the declared variables; reject secret-like names."""
    if not isinstance(variables, dict):
        raise TemplateError("variables must be an object")
    if not isinstance(declared, (list, tuple)):
        raise TemplateError("declared variables must be a list")
    missing = [n for n in declared if n not in variables]
    extra = [n for n in variables if n not in declared]
    if missing:
        raise TemplateError("missing variables: " + ", ".join(sorted(missing)))
    if extra:
        raise TemplateError("undeclared variables: " + ", ".join(sorted(extra)))
    return {name: validate_variable(name, variables[name]) for name in declared}


def validate_body(body, declared):
    """Check forbidden keywords, allowed placeholders and the D-09 footer."""
    if not isinstance(body, str) or not body.strip():
        raise TemplateError("template body must not be empty")
    lowered = body.lower()
    for keyword in FORBIDDEN_KEYWORDS:
        if re.search(r"\b" + re.escape(keyword) + r"\b", lowered):
            raise TemplateError("forbidden keyword in template body: " + keyword)
    names = set(_PLACEHOLDER.findall(body))
    unknown = names - set(VARIABLE_RULES)
    if unknown:
        raise TemplateError("unknown placeholder(s): " + ", ".join(sorted(unknown)))
    undeclared = names - set(declared or [])
    if undeclared:
        raise TemplateError("undeclared placeholder(s): " + ", ".join(sorted(undeclared)))
    lines = [line.strip() for line in body.strip().splitlines() if line.strip()]
    if len(lines) < 2 or lines[-2:] != ["end", "write memory"]:
        raise TemplateError("template must end with 'end' then 'write memory' (D-09)")
    return body


def render(body, variables, declared):
    """Return (rendered_text, commands). No device is contacted."""
    validate_body(body, declared)
    canon = validate_variables(variables, declared)
    rendered = body
    for name, value in canon.items():
        rendered = rendered.replace("{{" + name + "}}", str(value))
        rendered = rendered.replace("{{ " + name + " }}", str(value))
    if "{{" in rendered or "}}" in rendered:
        raise TemplateError("unresolved placeholder after render")
    return rendered, [line for line in rendered.splitlines() if line.strip()]


def canonical_variables(variables, declared):
    canon = validate_variables(variables, declared)
    return canon, json.dumps(canon, sort_keys=True, separators=(",", ":"))
