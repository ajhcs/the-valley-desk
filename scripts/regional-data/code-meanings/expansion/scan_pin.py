"""Check the inputs and staging directory for the reviewed 647-drug release."""

from hashlib import file_digest, sha256
import json
from pathlib import Path

BASELINE_RATIOS_SHA256 = "8ef9990dd89a03ddaa739075f57b5c8d10ff6c411ef352c18f83749d0445e2cc"
SCAN_RECEIPT_SHA256 = "5ff658a1b2e70595a565e4ba1d82354c239904e576725c9dd6ae4118af3764e8"
PRIVATE_LINES_SHA256 = "60155f32a11d802dc8591aca45e5c65a68ce8dfd0872da4dbbc3c1f5a3d74589"


def verify_scan(receipt, lines):
    """Check both inputs before staging. Rewind the verified file for gzip."""
    digest = sha256(receipt).hexdigest()
    if digest != SCAN_RECEIPT_SHA256:
        raise ValueError("scan receipt differs from the reviewed drug-price scan")
    if file_digest(lines, "sha256").hexdigest() != PRIVATE_LINES_SHA256:
        raise ValueError("private price lines do not match the reviewed drug-price scan")
    lines.seek(0)
    return digest


def baseline_inputs(folder):
    """Keep the regenerated baseline and its five reviewed companion files together."""
    reviewed = Path(__file__).parent / "baseline"
    inputs = {}
    for name in ("drug-set", "price-files", "conventions", "summary", "medicare-coinsurance"):
        path = folder / (name + ".json")
        data = path.read_bytes()
        if data != (reviewed / path.name).read_bytes():
            raise ValueError(f"{path.name} differs from the reviewed 113-drug panel")
        inputs[name] = json.loads(data)
    return inputs


def baseline_ratios(path):
    """Check the regenerated 113-drug panel before combining it with any new amounts."""
    with path.open("rb") as ratios:
        if file_digest(ratios, "sha256").hexdigest() != BASELINE_RATIOS_SHA256:
            raise ValueError("baseline ratios differ from the reviewed 113-drug panel")
        ratios.seek(0)
        return [json.loads(row) for row in ratios]


def prepare_output(out):
    """Reserve a new receipt directory so an interrupted build cannot contaminate the next one."""
    if out.exists() and (not out.is_dir() or any(out.iterdir())):
        raise ValueError("--out must be absent or an empty directory")
    receipts = out / "receipts"
    receipts.mkdir(parents=True)
    return receipts
