"""Read a retained payer payload after verifying both receipt digests."""

import gzip
from hashlib import sha256
from pathlib import Path


def read_payer_payload(snapshot, part):
    name = part["file"]
    if Path(name).name != name:
        raise ValueError("Invalid payer receipt filename")
    compressed = (snapshot / "raw" / name).read_bytes()
    if sha256(compressed).hexdigest() != part["compressed_sha256"]:
        raise ValueError(f"Payer gzip differs: {name}")
    payload = gzip.decompress(compressed)
    if sha256(payload).hexdigest() != part["json_sha256"]:
        raise ValueError(f"Payer JSON differs: {name}")
    return payload
