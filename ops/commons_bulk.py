"""Prepare large Commons projections with bounded queries, then publish in one transaction."""

import hashlib
from uuid import uuid4

COMMAND_BYTES = 90_000  # Under the D1 statement and host argument size limits.


class Staging:
    """Only this run's unpublished rows are visible between commands, under fresh table names.

    The public tables, the revision check, the release history and cache version all change in
    the final batch. A failed upload must never fall back to an exclusive remote file import.
    """

    def __init__(self, insert):
        self.insert = insert
        self.prefix = 'commons_stage_' + uuid4().hex + '_'
        self.create, self.check, self.data, self.drop = [], [], [], []

    def stage(self, table, columns, rows, *, exact_float=False, key=()):
        # Names come from the loader's fixed column lists, never from source data.
        name = self.prefix + table + '_' + str(len(self.create))
        fields = ','.join(columns)
        self.create.append(f'CREATE TABLE {name} AS SELECT {fields} FROM {table} WHERE 0;')
        if key:
            self.create.append(f"CREATE UNIQUE INDEX {name}_key ON {name}({','.join(key)});")
        self.data.extend(self.insert(name, columns, rows, exact_float=exact_float, max_bytes=COMMAND_BYTES))
        # The deliberately incomplete row violates NOT NULL if a batch went missing.
        self.check.append(f"INSERT INTO datasets(id) SELECT NULL WHERE (SELECT count(*) FROM {name})<>{len(rows)};")
        self.drop.append(f'DROP TABLE IF EXISTS {name};')
        return name

    def commands(self, publish):
        """Build and size-check the entire plan before creating any tables."""
        create = '\n'.join(self.create)
        final = '\n'.join([*self.check, publish, *self.drop])
        if not create or max(len(q.encode()) for q in (create, final)) > COMMAND_BYTES:
            raise ValueError('Commons staging plan does not fit a bounded query')
        batches = []
        size = 0
        for statement in self.data:
            length = len(statement.encode())
            if size and size + 1 + length <= COMMAND_BYTES:
                batches[-1] += '\n' + statement
                size += 1 + length
            else:
                batches.append(statement)
                size = length
        return [create, *batches, final]

    def execute(self, d1, identifier, commands, *, folder=None):
        if folder is not None:
            # A killed runner cannot clean up. Record its exact scratch prefix for recovery.
            from commons_wave_refresh import _write_json
            _write_json(folder / (self.prefix + 'plan.json'), {
                'dataset': identifier, 'prefix': self.prefix,
                'command_sha256': [hashlib.sha256(q.encode()).hexdigest() for q in commands],
            })
        try:
            d1.execute('--command', commands[0], f'commons prepare {identifier}')
            for command in commands[1:-1]:
                d1.execute('--command', command, f'commons stage {identifier}')
            d1.execute('--command', commands[-1], f'commons publish {identifier}')
        except Exception as error:
            # A lost acknowledgement after commit also reaches here. Only drop scratch
            # tables created by this invocation. The caller checks the committed revision.
            try:
                d1.execute('--command', '\n'.join(self.drop), f'commons cleanup {identifier}')
            except Exception as cleanup:
                error.add_note(f'Check scratch prefix {self.prefix} after {type(cleanup).__name__}')
            raise
