"""D1 access and public snapshot storage for the daily directory job."""

from collections import defaultdict
import json
import os
import re
import subprocess
from urllib.parse import quote as url_quote

from nightly_retry import ReadFailure, check_response, command_failure, read_with_retry

DATABASE = "the-valley-desk"
ORIGIN = "https://thevalleydesk.org"
SNAPSHOT_REF = "refs/heads/data/directory-snapshots"
KINDS = ("project", "publication", "study")
REMOVALS = {
    "project": "SELECT github_id AS id FROM public_directory_removals",
    "publication": "SELECT id FROM publication_removals",
    "study": "SELECT id FROM study_removals",
}
INBOX = "SELECT id,kind,item_type,url FROM reader_inbox WHERE status='new' AND id > {after} ORDER BY id LIMIT 500"
VERSION = "SELECT first FROM research_summary_kinds WHERE scope_field='data' AND scope_value='' AND kind='directory'"
SNAPSHOT_VERSION = f"""SELECT ({VERSION}) AS revision,r.response_revision,r.study_revision,s.generation
FROM directory_project_revision r CROSS JOIN research_current_snapshot s WHERE r.id=1"""
PROJECTS = "SELECT id,record FROM research_listings WHERE kind='project'"
PROBE = "SELECT id FROM research_visible WHERE kind='project' ORDER BY id LIMIT 1"
LISTINGS = "SELECT id,record FROM research_visible WHERE kind={kind} AND id>{after} ORDER BY id LIMIT 2000"


def compact(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def quote(value):
    if "\0" in value:
        raise ValueError("NUL in SQL input")
    return "'" + value.replace("'", "''") + "'"


def save(path, value):
    staged = path.with_suffix(".tmp")
    staged.write_text(compact(value) + "\n", encoding="utf-8")
    staged.replace(path)


def command(root, *args, label, input=None, env=None, timeout=600):
    result = subprocess.run(args, input=input, text=True, capture_output=True, cwd=root, timeout=timeout, env=env)
    if result.returncode:
        raise command_failure(args, result, label)
    return result.stdout


class D1:
    def __init__(self, root, binding="VALLEY_DESK_DB", database=DATABASE):
        self.root = root
        bindings = json.loads((root / "wrangler.jsonc").read_text())["d1_databases"]
        # The Worker may bind more than one database; the job writes only the one it names.
        matches = [b for b in bindings if b["binding"] == binding]
        if len(matches) != 1 or matches[0]["database_name"] != database:
            raise RuntimeError("Unexpected D1 target")
        self.database = database
        self.wrangler = str(root / "node_modules/.bin/wrangler")
        self.reads = defaultdict(int)
        self.unmeasured = set()
        self.read_events = []

    def execute(self, flag, value, label):
        unattended = ("--yes",) if flag == "--file" else ()
        response = command(self.root, self.wrangler, "d1", "execute", self.database, "--remote",
                           "--json", *unattended, flag, str(value), label=label)
        # Imports can print progress before the result array.
        start = re.search(r"^\[\s*(?:\{|\])", response, re.M)
        if not start:
            raise RuntimeError(f"{label} returned no D1 result")
        payload = json.JSONDecoder().raw_decode(response[start.start():])[0]
        if not payload or any(item.get("success") is not True for item in payload):
            raise RuntimeError(f"{label} failed in D1")
        for item in payload:
            count = item.get("meta", {}).get("rows_read")
            if not isinstance(count, int):
                self.unmeasured.add(label)
            else:
                self.reads[label] += count
        return payload

    def rows(self, sql, label):
        def read():
            try:
                return self.execute("--command", sql, label)[0]["results"]
            except subprocess.TimeoutExpired:
                raise ReadFailure("D1 command timeout") from None

        # No retries for imports, mutations or multi-statement commands.
        if re.match(r"^\s*SELECT\b", sql, re.I) and ";" not in sql:
            return read_with_retry(read, label, self.read_events)
        return read()

    def bookmark(self):
        payload = json.loads(command(self.root, self.wrangler, "d1", "time-travel", "info", self.database,
                                     "--json", label="D1 bookmark"))
        value = payload.get("bookmark")
        if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f-]{30,100}", value):
            raise RuntimeError("D1 did not return a Time Travel bookmark")
        return value

    def revision(self):
        rows = self.rows(VERSION, "directory revision")
        return rows[0]["first"] if rows else None

    def probe(self):
        found = self.rows(PROBE, "smoke project candidate")
        if not found or not re.fullmatch(r"[1-9][0-9]{0,19}", found[0]["id"]):
            raise RuntimeError("No public project available for the live check")
        return found[0]["id"]

    def listings(self, kind):
        result = {}
        last = ""
        while True:
            page = self.rows(LISTINGS.format(kind=quote(kind), after=quote(last)), f"{kind} inventory")
            for row in page:
                record = json.loads(row["record"])
                if record["id"] != row["id"]:
                    raise RuntimeError(f"Invalid {kind} identity")
                result[record["id"]] = record
            if len(page) < 2000:
                return result
            last = page[-1]["id"]

    def inbox(self):
        last = 0
        while True:
            rows = self.rows(INBOX.format(after=last), "new inbox rows")
            yield from rows
            if len(rows) < 500:
                return
            last = int(rows[-1]["id"])


def git(root, *args, **kwargs):
    return command(root, "git", *args, label="Git snapshot " + args[0], **kwargs).strip()


def snapshot_study_fields(record):
    """Copy only typed listing values. Public fields must not carry nested source evidence."""
    import study_records as studies

    listing = {}
    fields = (studies.ORIGINAL | studies.LISTING) - {"sites"}
    for key in record.keys() & fields:
        value = record[key]
        if value is None and key in ("first_posted", "last_updated", "topic", "enrollment"):
            listing[key] = None
            continue
        if key in ("phases", "conditions", "institutions", "counties"):
            if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
                raise ValueError("Invalid study snapshot list")
            value = list(value)
        elif key == "sponsor":
            if (not isinstance(value, dict) or not studies.is_str(value.get("name"), 300)
                    or not isinstance(value.get("class"), str) or value["class"] not in studies.SPONSOR_CLASSES):
                raise ValueError("Invalid study snapshot sponsor")
            value = {"name": value["name"], "class": value["class"]}
        elif key == "enrollment":
            if (not isinstance(value, dict) or type(value.get("count")) is not int or value["count"] < 0
                    or "type" not in value or value["type"] not in (None, "ACTUAL", "ESTIMATED")):
                raise ValueError("Invalid study snapshot enrollment")
            value = {"count": value["count"], "type": value["type"]}
        elif key in ("sites_total", "countries_total"):
            if type(value) is not int or value < 0:
                raise ValueError("Invalid study snapshot total")
        elif not isinstance(value, str):
            raise ValueError("Invalid study snapshot text")
        listing[key] = value
    return listing


def snapshot_study(record):
    """Mirror publicStudy at the Git boundary. The collector still needs the original D1 evidence."""
    import study_records as studies

    sites = record.get("sites")
    if not isinstance(sites, list) or not sites:
        raise ValueError("Invalid study snapshot sites")
    version = record.get("site_labels_version")
    classified = type(version) is int and version == studies.SITE_LABELS_VERSION
    listing = snapshot_study_fields(record)
    listing["sites"] = []
    for site in sites:
        if not isinstance(site, dict):
            raise ValueError("Invalid study snapshot site")
        public = {key: site[key] for key in ("city", "state", "zip", "county") if key in site}
        public["status"] = site.get("status")
        if any(value is not None and not isinstance(value, str) for value in public.values()):
            raise ValueError("Invalid study snapshot site fields")
        public["status"] = public["status"] or None
        kind = site.get("kind", "named")
        if "kind" in site and kind in studies.KINDS:
            public["kind"] = kind
        label = "Site not named"
        if kind == "placeholder":
            label = "Site name not published"
        elif classified and kind in ("named", "office"):
            # Never fall back to the registry text behind an invalid override.
            # Older v1 rows also need today's name checks before permanent export.
            name = site.get("display_name", site.get("facility"))
            if studies.is_str(name, 300) and name.strip():
                label = studies.public_site_name(site)
        listing["sites"].append({**public, "facility": label, "display_name": label})
    return listing


def snapshot_guard(d1, revision):
    """Bind this inventory to the committed batch and its public projection in one D1 read."""
    def read():
        rows = d1.rows(SNAPSHOT_VERSION, "snapshot projection")
        if len(rows) != 1 or not isinstance(rows[0], dict):
            raise RuntimeError("Missing or ambiguous directory snapshot projection")
        token = tuple(rows[0].get(key) for key in ("revision", "response_revision", "study_revision", "generation"))
        if token[0] != revision or not all(isinstance(v, str) and re.fullmatch(r"[0-9a-f]{32}", v) for v in token):
            raise RuntimeError("Invalid directory snapshot projection or different committed batch")
        return token

    before = read()

    def verify():
        if read() != before:
            raise RuntimeError("Directory projection changed after snapshot inventory began")

    return verify


def snapshot(root, run_dir, day, records, *, guard):
    """Push a public-data-only commit using an isolated index and a normal fast-forward push."""
    latest = git(root, "ls-remote", "origin", SNAPSHOT_REF)
    parent = latest.split()[0] if latest else None
    stamp = f"Directory data {day}"
    if parent:
        git(root, "fetch", "--quiet", "origin", SNAPSHOT_REF)
    # A fresh index avoids recording checkout files, credentials or acquisition state.
    env = dict(os.environ, GIT_INDEX_FILE=str(run_dir / "snapshot.index"))
    git(root, "read-tree", "--empty", env=env)
    files = defaultdict(list)
    for kind, entries in records.items():
        for identifier, record in sorted(entries.items()):
            name = "regional-data.jsonl" if kind == "regional-data" else kind + "s.jsonl"
            if kind == "publication":
                year = (record.get("published") or "")[:4]
                name = f"publications/{year if year.isdigit() else 'undated'}.jsonl"
            elif kind == "study":
                record = snapshot_study(record)
            files[name].append(compact(record))
    index = []
    for name, lines in sorted(files.items()):
        blob = git(root, "hash-object", "-w", "--stdin", input="\n".join(lines) + "\n")
        index.append(f"100644 {blob}\t{name}\n")
    git(root, "update-index", "--index-info", input="".join(index), env=env)
    tree = git(root, "write-tree", env=env)
    if parent and git(root, "show", "-s", "--format=%T%n%s", parent) == f"{tree}\n{stamp}":
        guard()
        return parent
    args = ("-p", parent) if parent else ()
    commit = git(root, "commit-tree", tree, *args, "-m", stamp)
    guard()
    git(root, "push", "--quiet", "origin", f"{commit}:{SNAPSHOT_REF}")
    try:
        guard()
    except Exception as error:
        # D1 and Git cannot commit together. Keep the cursor pending for readback and repair.
        raise RuntimeError("Snapshot pushed but projection unconfirmed. Inspect the published ref.") from error
    return commit


def live_checks(root, project_id, *, migration_required=True, records=None, events=None):
    paths = ("/", "/discover/county/philadelphia", f"/discover/work/{project_id}", f"/api/directory/projects/{project_id}")

    def fetch(path, detail=False):
        try:
            response = command(root, "curl", "--silent", "--show-error", "--max-time", "35",
                               "--dump-header", "-", *(() if detail else ("--output", os.devnull)),
                               ORIGIN + path, label="live directory smoke", timeout=40)
        except subprocess.TimeoutExpired:
            raise ReadFailure("curl timeout", transient=True) from None
        if detail:
            # curl emits one header block per response (including proxy negotiation).
            headers = ""
            while response.startswith("HTTP/"):
                headers, separator, response = response.replace("\r\n", "\n").partition("\n\n")
                if not separator:
                    raise ReadFailure("missing HTTP header terminator")
            check_response(headers, require_d1=False)
            return response
        check_response(response, require_d1=migration_required)

    for path in paths:
        read_with_retry(lambda: fetch(path), f"Live directory smoke {path}", events)
    statuses = dict.fromkeys(paths, 200)
    for kind, endpoint, key in (("publication", "publications", "publication"), ("study", "studies", "study"),
                                ("dataset", "datasets", "dataset"), ("regional-data", "regional-data", "regional_data")):
        rows = (records or {}).get(kind)
        if not rows:
            continue
        row = max(rows.values(), key=lambda row: (row.get("added") or "", row["id"]))
        path = f"/api/directory/{endpoint}/{url_quote(row['id'], safe='')}"
        body = read_with_retry(lambda: fetch(path + "?refresh-check=1", detail=True),
                               f"live {kind} detail", events)
        if (json.loads(body).get(key) or {}).get("id") != row["id"]:
            raise RuntimeError(f"Live {kind} detail did not match the D1 listing")
        statuses[path] = 200
    return statuses
