"""Stream provider and class metadata without constructing negotiated values."""

import json
import re
from collections import Counter, defaultdict
from datetime import date


CHUNK = 128 * 1024
MAX_EARLY_REFERENCES = 80_000
WHITESPACE = re.compile(rb"[ \t\r\n]*")
QUOTED = re.compile(rb'(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"')
STRING_RUN = re.compile(rb'[^"\\\x00-\x1f]*')
SCALAR_END = re.compile(rb"[ ,\t\r\n}\]]")
NUMBER = re.compile(rb"-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?")
IDENTIFIER = re.compile(r"[0-9]+")
STAGES = ("root_fields", "provider_references", "provider_groups", "items", "blocks", "prices")


class StopScan(Exception):
    """Stop at a stated budget or evidence boundary."""


class MalformedJSON(Exception):
    """Reject malformed syntax without including any source value in the error."""


class JSONStream:
    def __init__(self, readable, byte_limit):
        self.readable = readable
        self.limit = byte_limit
        self.loaded = 0
        self.pos = 0
        self.buffer = b""
        self.eof = False

    def fill(self):
        if self.pos < len(self.buffer):
            return True
        if self.eof:
            return False
        count = CHUNK if self.limit is None else min(CHUNK, self.limit - self.loaded)
        if count == 0:
            raise StopScan("byte_limit")
        self.buffer = self.readable.read(count)
        self.pos = 0
        self.loaded += len(self.buffer)
        self.eof = not self.buffer
        return not self.eof

    def peek(self):
        while self.fill():
            self.pos = WHITESPACE.match(self.buffer, self.pos).end()
            if self.pos < len(self.buffer):
                return self.buffer[self.pos]
        return None

    def take(self, char):
        if self.peek() != char:
            raise MalformedJSON()
        self.pos += 1

    def raw_byte(self):
        if not self.fill():
            raise MalformedJSON()
        byte = self.buffer[self.pos]
        self.pos += 1
        return byte

    def string(self, *, decode=True):
        self.take(34)
        if match := QUOTED.match(self.buffer, self.pos):
            start, self.pos = self.pos, match.end()
            return json.loads(b'"' + self.buffer[start:self.pos]) if decode else None
        parts = [b'"'] if decode else None
        while self.fill():
            start = self.pos
            self.pos = STRING_RUN.match(self.buffer, start).end()
            if parts is not None:
                parts.append(self.buffer[start:self.pos])
            if self.pos == len(self.buffer):
                continue
            char = self.raw_byte()
            if char == 34:
                return json.loads(b"".join(parts) + b'"') if parts is not None else None
            if char != 92:
                raise MalformedJSON()
            escaped = self.raw_byte()
            token = bytes((char, escaped))
            if escaped == 117:
                suffix = bytes(self.raw_byte() for _ in range(4))
                if any(byte not in b"0123456789abcdefABCDEF" for byte in suffix):
                    raise MalformedJSON()
                token += suffix
            elif escaped not in b'"\\/bfnrt':
                raise MalformedJSON()
            if parts is not None:
                parts.append(token)
        raise MalformedJSON()

    def scalar(self):
        if self.peek() is None:
            raise MalformedJSON()
        match = SCALAR_END.search(self.buffer, self.pos)
        if match is not None:
            start, self.pos = self.pos, match.start()
            value = self.buffer[start:self.pos]
        else:
            parts = [self.buffer[self.pos:]]
            self.pos = len(self.buffer)
            while self.fill():
                match = SCALAR_END.search(self.buffer)
                self.pos = match.start() if match else len(self.buffer)
                parts.append(self.buffer[:self.pos])
                if match:
                    break
            value = b"".join(parts)
        if value not in (b"true", b"false", b"null") and NUMBER.fullmatch(value) is None:
            raise MalformedJSON()
        return value

    def array(self):
        self.take(91)
        count = 0
        if self.peek() != 93:
            while True:
                yield count
                count += 1
                if self.peek() != 44:
                    break
                self.pos += 1
        self.take(93)

    def keys(self, *, decode=True):
        self.take(123)
        if self.peek() != 125:
            while True:
                key = self.string(decode=decode)
                self.take(58)
                yield key
                if self.peek() != 44:
                    break
                self.pos += 1
        self.take(125)

    def skip(self):
        char = self.peek()
        if char == 123:
            for _ in self.keys(decode=False):
                self.skip()
        elif char == 91:
            for _ in self.array():
                self.skip()
        elif char == 34:
            self.string(decode=False)
        else:
            self.scalar()

    def optional_string(self):
        if self.peek() == 34:
            return self.string()
        self.skip()
        return None

    def identifier(self, *, quoted=False):
        char = self.peek()
        if char == 34 and quoted:
            text = self.string()
        elif char is not None and 48 <= char <= 57:
            text = self.scalar().decode("ascii")
        else:
            self.skip()
            return None
        return text if IDENTIFIER.fullmatch(text) else None


class MetadataScan:
    def __init__(self, tokens, admitted_eins, admitted_pairs, mode):
        self.tokens = tokens
        self.targets = defaultdict(set)
        for ein, npi in admitted_pairs:
            self.targets[ein].add(npi)
        self.eins = set(admitted_eins) | self.targets.keys()
        self.npis = set().union(*self.targets.values())
        self.mode = mode
        self.inputs = Counter()
        self.dispositions = {stage: Counter() for stage in STAGES}
        self.complete_providers = False
        self.complete_prices = False
        self.reported_date = None
        self.labels = {}
        self.ein_hits = set()
        self.matches = []
        self.ids = Counter()
        self.external = 0
        self.witnesses = {}
        self.unknown_class = set()
        self.early_references = set()
        self.early_references_limited = False
        self.inline_rates = False
        self.target_ids = set()

    def observe(self, stage, reason="emitted"):
        self.dispositions[stage][reason] += 1

    def read_provider_group(self):
        parser = self.tokens
        tin, npis = {}, set()
        for key in parser.keys():
            if key == "tin" and parser.peek() == 123:
                for field in parser.keys():
                    if field in {"type", "value"}:
                        tin[field] = parser.optional_string()
                    else:
                        parser.skip()
            elif key == "npi" and parser.peek() == 91:
                for _ in parser.array():
                    npi = parser.identifier(quoted=True)
                    if npi in self.npis:
                        npis.add(npi)
            else:
                parser.skip()
        raw_ein = tin.get("value") or ""
        ein = raw_ein.replace("-", "") if re.fullmatch(r"[0-9]{2}-?[0-9]{7}", raw_ein) else None
        if tin.get("type") != "ein" or ein not in self.eins:
            self.observe("provider_groups", "outside_admitted_eins")
            return None, ()
        self.ein_hits.add(ein)
        matches = tuple(sorted(npis & self.targets.get(ein, set())))
        self.observe("provider_groups", "emitted" if matches else "ein_without_admitted_pair")
        return ein, matches

    def read_provider_references(self):
        parser = self.tokens
        for ref_index in parser.array():
            self.inputs["provider_references"] += 1
            group_id, inline, external = None, False, False
            pairs = []
            reference_pointer = f"/provider_references/{ref_index}"
            for key in parser.keys():
                if key == "provider_group_id":
                    group_id = parser.identifier()
                elif key == "network_name" and parser.peek() == 91:
                    for label_index in parser.array():
                        label = parser.optional_string()
                        if label and label.strip():
                            self.labels.setdefault(label, f"{reference_pointer}/network_name/{label_index}")
                elif key == "provider_groups" and parser.peek() == 91:
                    inline = True
                    for group_index in parser.array():
                        self.inputs["provider_groups"] += 1
                        ein, npis = self.read_provider_group()
                        pairs.extend((ein, npi, group_index) for npi in npis)
                elif key == "location":
                    external = True
                    parser.skip()
                else:
                    parser.skip()
            if group_id is not None:
                self.ids[group_id] += 1
            if external or not inline:
                self.external += 1
            self.observe("provider_references", "emitted" if inline else "unresolved_provider_reference")
            for ein, npi, group_index in pairs:
                self.matches.append({"ein": ein, "npi": npi, "group_id": group_id,
                                     "provider_pointer": f"{reference_pointer}/provider_groups/{group_index}"})
        self.complete_providers = True
        self.target_ids = {row["group_id"] for row in self.matches if row["group_id"] is not None}

    def read_prices(self, pointer):
        parser = self.tokens
        witness = None
        unknown = False
        for index in parser.array():
            self.inputs["prices"] += 1
            billing = None
            for key in parser.keys():
                if key == "billing_class":
                    billing = parser.optional_string()
                else:
                    parser.skip()
            if billing == "institutional":
                witness = witness or f"{pointer}/negotiated_prices/{index}"
                self.observe("prices")
            elif billing in {"professional", "both"}:
                self.observe("prices", f"literal_{billing}")
            else:
                self.observe("prices", "unknown_billing_class")
                unknown = True
        return witness, unknown

    def read_block(self, pointer):
        parser = self.tokens
        references = set()
        witness, unknown = None, True
        for key in parser.keys():
            if key == "provider_references" and parser.peek() == 91:
                for _ in parser.array():
                    reference = parser.identifier()
                    if reference is not None and (not self.complete_providers or reference in self.target_ids):
                        references.add(reference)
            elif key == "negotiated_prices" and parser.peek() == 91:
                witness, unknown = self.read_prices(pointer)
            elif key == "provider_groups":
                self.inline_rates = True
                parser.skip()
            else:
                parser.skip()
        if not references:
            self.observe("blocks", "no_target_group_reference" if self.complete_providers else "no_group_reference")
            return
        self.observe("blocks")
        if not self.complete_providers:
            unseen = references - self.early_references
            slots = MAX_EARLY_REFERENCES - len(self.early_references)
            if len(unseen) > slots:
                self.early_references_limited = True
                references = (references & self.early_references) | set(sorted(unseen)[:slots])
            self.early_references.update(references)
        for reference in references:
            if witness:
                self.witnesses.setdefault(reference, witness)
            if unknown:
                self.unknown_class.add(reference)

    def enough_witnesses(self):
        return (self.complete_providers and self.target_ids and all(row["group_id"] for row in self.matches)
                and self.target_ids <= self.witnesses.keys()
                and all(self.ids[reference] == 1 for reference in self.target_ids))

    def read_in_network(self):
        parser = self.tokens
        for item_index in parser.array():
            self.inputs["items"] += 1
            found_rates = False
            for key in parser.keys():
                if key == "negotiated_rates" and parser.peek() == 91:
                    found_rates = True
                    for block_index in parser.array():
                        self.inputs["blocks"] += 1
                        self.read_block(f"/in_network/{item_index}/negotiated_rates/{block_index}")
                        if self.mode == "witness" and self.enough_witnesses():
                            raise StopScan("all_institutional_witnesses")
                else:
                    parser.skip()
            self.observe("items", "emitted" if found_rates else "no_negotiated_rates")
        self.complete_prices = True

    def read_root(self):
        parser = self.tokens
        seen = set()
        for key in parser.keys():
            self.inputs["root_fields"] += 1
            if key in seen:
                if key == "provider_references":
                    self.complete_providers = False
                raise MalformedJSON()
            seen.add(key)
            if key == "last_updated_on":
                value = parser.optional_string()
                if value and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
                    try:
                        self.reported_date = date.fromisoformat(value).isoformat()
                    except ValueError:
                        pass
                self.observe("root_fields", "emitted" if self.reported_date else "invalid_or_missing_source_date")
            elif key == "provider_references" and parser.peek() == 91:
                self.read_provider_references()
                self.observe("root_fields")
                if self.mode == "providers" or (self.mode == "witness" and not self.matches):
                    raise StopScan("providers_complete")
                if self.mode == "witness" and self.enough_witnesses():
                    raise StopScan("all_institutional_witnesses")
            elif key == "in_network" and parser.peek() == 91 and self.mode != "providers":
                self.read_in_network()
                self.observe("root_fields")
            else:
                parser.skip()
                self.observe("root_fields", "outside_metadata_projection")
        if parser.peek() is not None:
            raise MalformedJSON()

    def receipt(self, stop_reason):
        at_eof = stop_reason == "eof"
        labels = self.labels
        network_status = (
            "unknown" if not self.complete_providers else "multiple_labels" if len(labels) > 1 else
            "unknown" if self.external else "single_label" if labels else "no_labels"
        )
        for group in self.matches:
            reference = group["group_id"]
            resolvable = self.complete_providers and self.ids[reference] == 1
            witness = self.witnesses.get(reference) if resolvable else None
            negative = (resolvable and at_eof and self.complete_prices and not self.external and not self.inline_rates
                        and not self.early_references_limited and reference not in self.unknown_class)
            group["institutional_status"] = "confirmed" if witness else "not_observed" if negative else "unverified"
            group["institutional_pointer"] = witness
        accounting = {}
        for stage in STAGES:
            observed = self.dispositions[stage]
            incomplete = self.inputs[stage] - sum(observed.values())
            if incomplete < 0:
                raise ValueError("Metadata scanner accounting does not reconcile")
            aside = {reason: value for reason, value in sorted(observed.items()) if reason != "emitted"}
            if incomplete:
                aside["scan_stopped_before_disposition"] = incomplete
            accounting[stage] = {"input": self.inputs[stage], "emitted": observed["emitted"], "set_aside": aside}
        return {
            "read_complete": at_eof, "stop_reason": stop_reason,
            "provider_references_complete": self.complete_providers, "provider_section_complete": self.complete_providers,
            "institutional_section_complete": self.complete_prices, "decompressed_bytes_read": self.tokens.loaded,
            "payload_updated_on": self.reported_date, "network_status": network_status,
            "network_labels": dict(sorted(labels.items())), "ein_hits": sorted(self.ein_hits),
            "matched_groups": self.matches, "unresolved_external_provider_references": self.external,
            "accounting": accounting,
        }


def scan(readable, admitted_eins, admitted_pairs, *, institution_mode="witness", byte_limit=None):
    """Project metadata from a decompressed binary stream, with optional early stopping."""
    if institution_mode not in {"providers", "witness", "full"} or (byte_limit is not None and byte_limit < 0):
        raise ValueError("Invalid metadata scanner mode or byte limit")
    reader = MetadataScan(JSONStream(readable, byte_limit), admitted_eins, admitted_pairs, institution_mode)
    try:
        reader.read_root()
        stop_reason = "eof"
    except StopScan as error:
        stop_reason = str(error)
    except (MalformedJSON, UnicodeError, json.JSONDecodeError, RecursionError):
        stop_reason = "malformed_json"
    except (OSError, EOFError):
        stop_reason = "stream_error"
    return reader.receipt(stop_reason)
