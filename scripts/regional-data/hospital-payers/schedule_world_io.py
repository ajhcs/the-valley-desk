"""Pinned local inputs and private, deterministic Schedule World receipts."""

from collections import Counter
from datetime import date
from hashlib import file_digest, sha256
import json
from pathlib import Path
import re
import stat
from urllib.parse import urlsplit

from payer_index import canonical_json, object_with_unique_keys, private_output


def fields(value, required, optional=()):
    if not isinstance(value, dict) or not set(required) <= value.keys() or value.keys() - set(required) - set(optional):
        raise ValueError("Unexpected Schedule World input fields")


def text(value):
    if not isinstance(value, str) or not value.strip() or value != value.strip():
        raise ValueError("Expected nonempty, unpadded text")
    return value


def rows(value):
    if not isinstance(value, list):
        raise ValueError("Expected a list of records")
    return value


def iso_date(value):
    if not isinstance(value, str) or date.fromisoformat(value).isoformat() != value:
        raise ValueError("Expected an ISO calendar date")
    return value


def sha256_string(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{64}", value):
        raise ValueError("Expected a lowercase SHA-256")
    return value


def source_url(value, *, allow_fragment=False):
    parts = urlsplit(text(value))
    if (parts.scheme != "https" or not parts.hostname or parts.username or parts.password
            or parts.fragment and not allow_fragment
            or any(character.isspace() for character in value)):
        raise ValueError("Expected a published HTTPS source URL")
    return value


def unique_by(records, key):
    result = {}
    for record in records:
        identity = key(record)
        if identity in result:
            raise ValueError("Duplicate Schedule World occurrence or source")
        result[identity] = record
    return result


def _signature(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def _invalid_number(_):
    raise ValueError("Non-finite JSON number")


def json_value(data):
    return json.loads(data, object_pairs_hook=object_with_unique_keys, parse_constant=_invalid_number)


class Inputs:
    def __init__(self, manifest):
        self.root = manifest.absolute().parent
        self.checked = {}

    def pinned(self, reference):
        fields(reference, ("path", "sha256"))
        path = (self.root / text(reference["path"])).resolve(strict=True)
        expected = sha256_string(reference["sha256"])
        metadata = path.stat()
        if not stat.S_ISREG(metadata.st_mode):
            raise ValueError("Pinned evidence must be a regular file")
        signature = _signature(metadata)
        if path not in self.checked:
            with path.open("rb") as stream:
                actual = file_digest(stream, "sha256").hexdigest()
            if actual != expected or _signature(path.stat()) != signature:
                raise ValueError("Pinned artifact SHA-256 or filesystem identity differs")
            self.checked[path] = (expected, signature)
        if self.checked[path] != (expected, signature):
            raise ValueError("Pinned file changed or was referenced with a different digest")
        return path

    def pinned_bytes(self, reference):
        """Return the exact bytes whose SHA-256 matched the pin, so parsing uses what was hashed."""
        path = self.pinned(reference)
        data = path.read_bytes()
        if sha256(data).hexdigest() != reference["sha256"]:
            raise ValueError("Pinned artifact SHA-256 or filesystem identity differs")
        return data

    def document(self, reference):
        return json_value(self.pinned_bytes(reference))

    def jsonl(self, reference):
        return [json_value(line) for line in self.pinned_bytes(reference).splitlines() if line.strip()]

    def check_unchanged(self):
        if any(_signature(path.stat()) != signature for path, (_, signature) in self.checked.items()):
            raise ValueError("An input artifact changed while the stage ran")


def account(stage, inputs, emitted, aside):
    expected = Counter(iter(inputs))
    emitted = sorted(emitted)
    dispositions = Counter(emitted)
    for occurrence, reason in aside.items():
        text(reason)
        dispositions[occurrence] += 1
    if any(count != 1 for count in expected.values()) or expected != dispositions:
        raise ValueError("E7 disposition IDs fail to partition the stage inputs")
    return {
        "stage": stage, "input_count": len(expected), "emitted": emitted,
        "set_aside": [{"id": item, "reason": aside[item]} for item in sorted(aside)],
    }


def receipt_bytes(value):
    return (canonical_json(value) + "\n").encode()


def write_receipt(output, tables):
    with private_output(output) as staged:
        for filename, contents in tables.items():
            file = staged / filename
            file.write_bytes(contents)
            file.chmod(0o600)


def check_receipt(output, tables):
    if (not output.is_dir() or {p.name for p in output.iterdir()} != tables.keys()
            or any((output / name).is_symlink() or not (output / name).is_file()
                   or (output / name).read_bytes() != contents for name, contents in tables.items())):
        raise ValueError("Recorded output differs from independently recomputed evidence")
