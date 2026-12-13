"""Schema upgrades applied at start (and after a restore): create_all never alters an existing table."""
from __future__ import annotations

from extensions import db


def upgrade_schema() -> None:
    """Add the columns introduced after the first release (create_all never alters a table)."""
    from sqlalchemy import inspect, text

    insp = inspect(db.engine)
    for table in db.metadata.sorted_tables:
        if not insp.has_table(table.name):
            continue
        have = {c["name"] for c in insp.get_columns(table.name)}
        for col in table.columns:
            if col.name in have:
                continue
            ddl = col.type.compile(dialect=db.engine.dialect)
            with db.engine.begin() as conn:
                conn.execute(text(f'ALTER TABLE "{table.name}" ADD COLUMN "{col.name}" {ddl}'))
