"""Field classes that reproduce the MariaDB column types written in the DDL.

Django cannot express every MariaDB type that the reference DDL uses (unsigned
integers, verbatim ENUM, MEDIUMTEXT, BINARY(16), datetime(0), AUTO_INCREMENT on
unsigned keys, and CURRENT_TIMESTAMP(6) defaults). These classes pin the exact
column type so that the generated models and the schema comparison agree.
"""
from django.db import models
from django.db.models import Func


class RawField(models.Field):
    """A column whose MariaDB type is given verbatim, e.g. 'bigint(20) unsigned'."""

    def __init__(self, sql_type, *args, **kwargs):
        self.sql_type = sql_type
        super().__init__(*args, **kwargs)

    def db_type(self, connection):
        return self.sql_type

    def deconstruct(self):
        name, path, args, kwargs = super().deconstruct()
        kwargs["sql_type"] = self.sql_type
        return name, path, args, kwargs


class UnsignedBigAutoField(models.BigAutoField):
    """BIGINT UNSIGNED AUTO_INCREMENT primary key."""

    def db_type(self, connection):
        return "bigint(20) unsigned AUTO_INCREMENT"

    def rel_db_type(self, connection):
        return "bigint(20) unsigned"


class UnsignedAutoField(models.AutoField):
    """INT UNSIGNED AUTO_INCREMENT primary key."""

    def db_type(self, connection):
        return "int(10) unsigned AUTO_INCREMENT"

    def rel_db_type(self, connection):
        return "int(10) unsigned"


class CurrentTimestamp6(Func):
    """CURRENT_TIMESTAMP(6) used as a database-level default."""

    template = "CURRENT_TIMESTAMP(6)"
    arity = 0

    def __init__(self, **extra):
        super().__init__(output_field=models.DateTimeField(), **extra)


class CurrentTimestamp0(Func):
    """CURRENT_TIMESTAMP (second precision) used as a database-level default."""

    template = "CURRENT_TIMESTAMP"
    arity = 0

    def __init__(self, **extra):
        super().__init__(output_field=models.DateTimeField(), **extra)
