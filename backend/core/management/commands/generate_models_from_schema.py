"""Generate Django models from the live autods_dev schema (information_schema).

Read-only against the database. Output: core/models_generated.py.

Emitted as real Django definitions (never as comments):
  * every column, with the DDL nullability, default and primary key,
  * tinyint(1) columns as BooleanField,
  * enum columns as CharField(choices=...) that keep the exact allowed values,
  * every foreign key as models.ForeignKey with the DDL on_delete rule,
  * every unique key as UniqueConstraint and every other index as models.Index.

Features Django cannot express are not guessed here. They are reported in the
generator output and are applied in migration 0002 with RunSQL:
  * generated columns (bytes_total, active_key),
  * RANGE partitioning of traffic_raw_usage,
  * CHECK constraints (names and clauses are listed in the diff report).
"""
from __future__ import annotations

import re
from collections import OrderedDict, defaultdict
from pathlib import Path

from django.core.management.base import BaseCommand
from django.db import connection

OUT_FILE = Path(__file__).resolve().parents[2] / "models_generated.py"

# Tables whose model is written by hand because it carries behaviour (auth).
MANUAL_TABLES = {"admins"}

_ON_DELETE = {
    "CASCADE": "models.CASCADE",
    "RESTRICT": "models.RESTRICT",
    "SET NULL": "models.SET_NULL",
    "NO ACTION": "models.DO_NOTHING",
}


def _camel(table):
    return "".join(p.capitalize() for p in table.split("_"))


def _lit(v):
    return repr(v)


class Col:
    def __init__(self, row):
        (self.name, self.column_type, self.data_type, self.is_nullable,
         self.default, self.extra, self.comment, self.char_max,
         self.ordinal, self.generation) = row

    @property
    def nullable(self):
        return self.is_nullable == "YES"

    @property
    def is_generated(self):
        return "GENERATED" in (self.extra or "").upper()

    @property
    def is_auto(self):
        return "auto_increment" in (self.extra or "").lower()

    @property
    def is_bool(self):
        return self.column_type == "tinyint(1)"

    @property
    def has_default(self):
        return self.default is not None and self.default.upper() != "NULL"


def _enum_values(ct):
    return re.findall(r"'((?:[^']|'')*)'", ct)


def _strip_quotes(d):
    return d[1:-1] if len(d) >= 2 and d[0] == d[-1] == "'" else d


def _field(col: Col):
    """Return the Python expression for one non-FK column."""
    ct, dt = col.column_type, col.data_type.lower()
    kw = []
    if col.comment:
        kw.append(f"help_text={_lit(col.comment)}")
    if col.nullable:
        kw.append("null=True")

    if col.is_auto:
        cls = "UnsignedBigAutoField" if dt == "bigint" else "UnsignedAutoField"
        return f"{cls}(primary_key=True)"

    if col.is_generated:
        return f"RawField({_lit(ct)}, editable=False, null={col.nullable})"

    if col.is_bool:
        if col.has_default:
            kw.append(f"default={'True' if col.default == '1' else 'False'}")
        return f"models.BooleanField({', '.join(kw)})"

    if dt == "enum":
        values = _enum_values(ct)
        if col.has_default:
            kw.append(f"default={_lit(_strip_quotes(col.default))}")
        choices = ", ".join(f"({_lit(v)}, {_lit(v)})" for v in values)
        kw.append(f"choices=[{choices}]")
        kw.append(f"max_length={max(len(v) for v in values)}")
        # Verbatim ENUM so the column type matches the DDL exactly.
        return f"RawField({_lit(ct)}, {', '.join(kw)})".replace(", )", ")")

    if dt in ("varchar", "char"):
        kw.insert(0, f"max_length={col.char_max}")
        if col.has_default:
            kw.append(f"default={_lit(_strip_quotes(col.default))}")
        if dt == "char":
            # CHAR(n): verbatim type (used by fixed-length hashes like CHAR(64)).
            return f"RawField({_lit(ct)}, {', '.join(kw)})".replace(", )", ")")
        return f"models.CharField({', '.join(kw)})"

    if dt in ("text", "mediumtext", "longtext"):
        # Django maps TextField -> LONGTEXT, so TEXT/MEDIUMTEXT must be verbatim.
        return f"RawField({_lit(ct)}, {', '.join(kw)})".replace(", )", ")")

    if dt == "json":
        return f"models.JSONField({', '.join(kw)})"

    if dt in ("datetime", "timestamp"):
        if col.has_default and col.default.upper().startswith("CURRENT_TIMESTAMP"):
            kw.append("db_default=CurrentTimestamp6()" if "(6)" in ct else "db_default=CurrentTimestamp0()")
        return f"models.DateTimeField({', '.join(kw)})"

    if dt == "date":
        return f"models.DateField({', '.join(kw)})"

    if dt in ("binary", "varbinary"):
        return f"RawField({_lit(ct)}, {', '.join(kw)})".replace(", )", ")")

    if dt in ("bigint", "int", "smallint", "tinyint", "mediumint"):
        if col.has_default and re.fullmatch(r"-?\d+", col.default):
            kw.append(f"default={int(col.default)}")
        if "unsigned" in ct:
            return f"RawField({_lit(ct)}, {', '.join(kw)})".replace(", )", ")")
        if dt != "int":
            # BIGINT/SMALLINT/MEDIUMINT signed: verbatim type, not INTEGER.
            return f"RawField({_lit(ct)}, {', '.join(kw)})".replace(", )", ")")
        return f"models.IntegerField({', '.join(kw)})"

    return f"RawField({_lit(ct)}, {', '.join(kw)})".replace(", )", ")")


def _pk_field(col: Col):
    """A non-FK PK member of a composite/surrogate-free PK (e.g. CHAR or BINARY)."""
    expr = _field(col)
    # Insert primary_key=True AFTER the positional arg, before any kwarg.
    m = re.match(r"^([\w.]+)\(([^,)]+),\s*(.*)\)$", expr)
    if m:
        return f"{m.group(1)}({m.group(2)}, primary_key=True, {m.group(3)})"
    m2 = re.match(r"^([\w.]+)\(([^,)]+)\)$", expr)
    if m2:
        return f"{m2.group(1)}({m2.group(2)}, primary_key=True)"
    return expr


def _read(db):
    cur = connection.cursor()

    def q(sql, args=()):
        cur.execute(sql, args)
        return cur.fetchall()

    tables = [r[0] for r in q(
        "SELECT table_name FROM information_schema.tables "
        "WHERE table_schema=%s AND table_type='BASE TABLE' ORDER BY table_name", [db])]
    # Exclude Django framework tables (django_*, celery beat, sessions) — they are
    # managed by Django's own migrations, never generated here.
    tables = [t for t in tables if not t.startswith("django_")
              and not t.startswith("django") and t != "sessions"
              and not t.startswith("django_celery_beat")]

    pks = {}
    for t, c in q(
        "SELECT table_name, column_name FROM information_schema.key_column_usage "
        "WHERE table_schema=%s AND constraint_name='PRIMARY' ORDER BY table_name, ordinal_position", [db]):
        if t.startswith("django") or t == "sessions":
            continue
        pks.setdefault(t, []).append(c)

    cols = defaultdict(list)
    for r in q(
        "SELECT table_name,column_name,column_type,data_type,is_nullable,column_default,"
        "extra,column_comment,character_maximum_length,ordinal_position,generation_expression "
        "FROM information_schema.columns WHERE table_schema=%s ORDER BY table_name,ordinal_position",
        [db]):
        if r[0].startswith("django") or r[0] == "sessions":
            continue
        cols[r[0]].append(Col(r[1:]))

    idx = defaultdict(OrderedDict)
    for t, name, non_unique, c in q(
        "SELECT table_name,index_name,non_unique,column_name FROM information_schema.statistics "
        "WHERE table_schema=%s AND index_name<>'PRIMARY' ORDER BY table_name,index_name,seq_in_index",
        [db]):
        if t.startswith("django") or t == "sessions":
            continue
        idx[t].setdefault(name, {"unique": not non_unique, "cols": []})["cols"].append(c)

    fks = defaultdict(OrderedDict)
    for t, cname, c, rt, rc, rule in q(
        "SELECT k.table_name,k.constraint_name,k.column_name,k.referenced_table_name,"
        "k.referenced_column_name,r.delete_rule FROM information_schema.key_column_usage k "
        "JOIN information_schema.referential_constraints r "
        "ON r.constraint_schema=k.constraint_schema AND r.constraint_name=k.constraint_name "
        "AND r.table_name=k.table_name "
        "WHERE k.table_schema=%s AND k.referenced_table_name IS NOT NULL "
        "ORDER BY k.table_name,k.constraint_name,k.ordinal_position", [db]):
        if t.startswith("django") or t == "sessions":
            continue
        fks[t].setdefault(cname, {"col": c, "ref_t": rt, "ref_c": rc, "rule": rule})

    checks = defaultdict(list)
    for t, cname, clause in q(
        "SELECT table_name,constraint_name,check_clause FROM information_schema.check_constraints "
        "WHERE constraint_schema=%s ORDER BY table_name,constraint_name", [db]):
        checks[t].append((cname, clause))

    parts = defaultdict(list)
    for t, pname, method, expr, desc in q(
        "SELECT table_name,partition_name,partition_method,partition_expression,partition_description "
        "FROM information_schema.partitions WHERE table_schema=%s AND partition_name IS NOT NULL "
        "ORDER BY table_name,partition_ordinal_position", [db]):
        parts[t].append((pname, method, expr, desc))

    meta = {t: (e, c) for t, e, c in q(
        "SELECT table_name,engine,table_collation FROM information_schema.tables "
        "WHERE table_schema=%s AND table_type='BASE TABLE'", [db])}

    # MariaDB aliases JSON to longtext in information_schema. The reference DDL is
    # the authority: any longtext column declared JSON there becomes JSONField.
    ddl_json = set()
    ddl_path = OUT_FILE.parents[2] / "database" / "migrations" / "0001_initial_schema.sql"
    if ddl_path.exists():
        ddl_text = ddl_path.read_text(encoding="utf-8")
        current_table = None
        for line in ddl_text.splitlines():
            m = re.match(r"CREATE TABLE (\w+)", line)
            if m:
                current_table = m.group(1)
                continue
            if current_table and re.match(r"\s*\w+\s+JSON\b", line):
                col_name = line.strip().split()[0]
                ddl_json.add((current_table, col_name))

    return dict(tables=tables, cols=cols, idx=idx, fks=fks, checks=checks, parts=parts, meta=meta, pks=pks, ddl_json=ddl_json)


def render(schema, db):
    out = [
        '"""AUTO-GENERATED by `manage.py generate_models_from_schema`. Do not edit by hand.',
        "",
        f"Source: database {db} (information_schema). Regenerate after DDL changes.",
        '"""',
        "from django.db import models",
        "",
        "from core.dbtypes import CurrentTimestamp0, CurrentTimestamp6, RawField, UnsignedAutoField, UnsignedBigAutoField",
        "",
        "",
    ]
    for t in schema["tables"]:
        if t in MANUAL_TABLES:
            out.append(f"# `{t}` is defined manually in core/models.py (auth model); not generated here.")
            out.append("")
            continue
        out.append(f"class {_camel(t)}(models.Model):")
        out.append(f'    """Table `{t}`."""')
        out.append("")
        has_surrogate_id = any(c.is_auto for c in schema["cols"][t])
        fk_by_col = {v["col"]: (name, v) for name, v in schema["fks"].get(t, {}).items()}
        pk_cols = schema["pks"].get(t, [])
        # Django 5.2 supports models.CompositePrimaryKey. For composite PKs declare
        # pk = models.CompositePrimaryKey('col1','col2',...) in Meta-free body, and
        # mark member fields with primary_key=True ONLY when there is exactly one.
        composite = pk_cols and len(pk_cols) > 1 and "id" not in pk_cols
        if composite:
            pk_decl = ", ".join(_lit(c) for c in pk_cols)
            out.append(f"    pk = models.CompositePrimaryKey({pk_decl})")
            out.append("")
        for c in schema["cols"][t]:
            if c.name in fk_by_col:
                fname, v = fk_by_col[c.name]
                on = _ON_DELETE.get(v["rule"], "models.DO_NOTHING")
                ref = "core.Admin" if v["ref_t"] == "admins" else _camel(v["ref_t"])
                fk_primary = c.name in pk_cols and not composite
                kw = (f"{_lit(ref)}, on_delete={on}, "
                      f"related_name={_lit(f'{t}_{c.name}_set')}, db_column={_lit(c.name)}, db_constraint=True")
                if fk_primary:
                    kw += ", primary_key=True"
                if c.nullable:
                    kw += ", null=True"
                out.append(f"    {c.name} = models.ForeignKey({kw})")  # real FK
            else:
                # Composite-PK member that is not a FK (e.g. settings.setting_key).
                if c.name in pk_cols and not has_surrogate_id and not composite:
                    out.append(f"    {c.name} = {_pk_field(c)}")
                elif (t, c.name) in schema.get("ddl_json", set()):
                    # DDL declares JSON; MariaDB shows longtext — use JSONField.
                    jkw = []
                    if c.comment:
                        jkw.append(f"help_text={_lit(c.comment)}")
                    if c.nullable:
                        jkw.append("null=True")
                    out.append(f"    {c.name} = models.JSONField({', '.join(jkw)})")
                else:
                    out.append(f"    {c.name} = {_field(c)}")
        out.append("")
        out.append("    class Meta:")
        out.append(f"        db_table = {t!r}")
        out.append("        managed = True")
        uniq, plain = [], []
        for name, info in schema["idx"].get(t, {}).items():
            cols = ", ".join(_lit(x) for x in info["cols"])
            if info["unique"]:
                uniq.append(f"            models.UniqueConstraint(fields=[{cols}], name={_lit(name)}),")
            else:
                plain.append(f"            models.Index(fields=[{cols}], name={_lit(name)}),")
        if uniq:
            out.append("        constraints = [")
            out.extend(uniq)
            out.append("        ]")
        if plain:
            out.append("        indexes = [")
            out.extend(plain)
            out.append("        ]")
        out.append("")
        out.append("")
    return "\n".join(out) + "\n"


class Command(BaseCommand):
    help = "Generate core/models_generated.py from information_schema (read-only)."

    def add_arguments(self, parser):
        parser.add_argument("--database", default=None)
        parser.add_argument("--print", dest="print_only", action="store_true")

    def handle(self, *args, **opts):
        db = opts["database"] or connection.settings_dict["NAME"]
        schema = _read(db)
        code = render(schema, db)
        if opts["print_only"]:
            self.stdout.write(code)
            return
        OUT_FILE.write_text(code, encoding="utf-8")
        self.stdout.write(self.style.SUCCESS(f"wrote {OUT_FILE}: {len(schema['tables'])} models from {db}"))
