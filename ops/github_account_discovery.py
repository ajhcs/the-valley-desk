"""Collect evidence for new GitHub accounts without changing the public catalog."""
from collections import Counter
from html.parser import HTMLParser
import json
import re
from urllib.error import HTTPError
from urllib.parse import unquote, urljoin, urlsplit, urlunsplit
from urllib.request import Request, build_opener

from daily_d1 import save
from daily_public_sources import GITHUB_RE, _github
from regional_data_freshness import NoRedirect

LOGIN = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?", re.I)
ORCID = re.compile(r"https?://orcid\.org/(\d{4}-\d{4}-\d{4}-\d{3}[\dX])/?", re.I)
PA_ADDRESS = re.compile(
    r"(?:^|,\s*)(?:PA|Pennsylvania)(?=\s*(?:\d{5}(?:-\d{4})?)?\s*"
    r"(?:,?\s*(?:U\.?S\.?A?\.?|United States(?: of America)?))?\s*\.?$)", re.I
)
PA_CITIES = {"philadelphia", "pittsburgh"}
RESERVED = {"about", "apps", "collections", "contact", "customer-stories", "enterprise",
            "events", "explore", "features", "github", "issues", "join", "login", "marketplace",
            "new", "notifications", "orgs", "pricing", "pulls", "search", "security", "settings",
            "signup", "site", "sponsors", "topics", "trending", "users"}
MAX_HTML = 2_000_000
PAGE_BATCH = 3
ACCOUNT_BATCH = 24
QUEUE = "github-account-review.json"
XLINK = "{http://www.w3.org/1999/xlink}href"


def github_login(url, *, allow_repository=False):
    try:
        parsed = urlsplit(url)
    except ValueError:
        return None
    if parsed.scheme != "https" or parsed.netloc not in {"github.com", "www.github.com"}:
        return None
    parts = parsed.path.strip("/").split("/")
    login = parts[0].casefold()
    if not LOGIN.fullmatch(login) or login in RESERVED:
        return None
    if len(parts) == 1:
        return login
    if allow_repository:
        match = GITHUB_RE.fullmatch("https://github.com/" + "/".join(parts))
        if match:
            return login
    return None


def paper_authors(document):
    """Use author-scoped affiliation xrefs and identifiers from validated PMC JATS."""
    article = document[0] if document.tag == "pmc-articleset" else document
    meta = article.find("./front/article-meta")
    affiliations = {node.get("id"): " ".join(" ".join(node.itertext()).split())
                    for node in meta.iter("aff") if node.get("id")}
    for author in meta.findall("./contrib-group/contrib"):
        if author.get("contrib-type") != "author":
            continue
        rids = {rid for x in author.findall("xref") if x.get("ref-type") == "aff"
                for rid in (x.get("rid") or "").split()}
        addresses = {affiliations[rid] for rid in rids if rid in affiliations}
        addresses.update(" ".join(" ".join(node.itertext()).split()) for node in author.findall("aff"))
        ids = {node.text.strip() for node in author.findall("contrib-id") if node.text}
        links = {node.get(XLINK, "") for node in author.findall("ext-link")}
        logins = {login for url in ids | links if (login := github_login(url))}
        orcids = {m[1].upper() for url in ids if (m := ORCID.fullmatch(url))}
        if logins or orcids:
            yield {"logins": sorted(logins), "orcids": sorted(orcids), "affiliations": sorted(addresses)}


class PageLinks(HTMLParser):
    def __init__(self, base):
        super().__init__()
        self.document = base
        self.base = base
        self.seen_base = False
        self.hrefs = set()

    def handle_starttag(self, tag, attrs):
        attrs = dict(reversed(attrs))
        if tag == "base" and not self.seen_base and "href" in attrs:
            self.seen_base = True
            self.base = None
            try:
                candidate = urljoin(self.document, attrs["href"] or "")
                part = urlsplit(candidate)
                if part.scheme == "https" and part.netloc == urlsplit(self.document).netloc:
                    self.base = candidate
            except ValueError:
                pass
        if tag == "a" and attrs.get("href"):
            self.hrefs.add(attrs["href"])

    @property
    def links(self):
        # Resolve after parsing. An unreviewed base cannot supply a host for leads.
        links = set()
        for href in self.hrefs:
            try:
                if self.base is None and not urlsplit(href).netloc:
                    continue
                links.add(urljoin(self.base or self.document, href))
            except ValueError:
                continue
        return links


def page_url(url, seed):
    """Restrict traversal to the reviewed HTTPS hostname and path prefix."""
    try:
        part, origin = urlsplit(url), urlsplit(seed["url"])
        path = unquote(part.path)
    except ValueError:
        return None
    prefix = seed["path"]
    if (part.scheme != "https" or part.netloc != origin.netloc or part.netloc != part.hostname
            or not (path.startswith(prefix) or path == prefix.rstrip("/"))
            or set(path.split("/")) & {".", ".."} or "\\" in path
            or re.search(r"\.[a-z0-9]+$", path, re.I) and not re.search(r"\.html?$", path, re.I)
            or len(url) > 2048 or re.search(r"[\x00-\x20]", part.path)):
        return None
    normalized = re.sub(r"/{2,}", "/", part.path)
    return urlunsplit((part.scheme, part.netloc, normalized, "", ""))


def fetch_page(url, seed):
    if page_url(url, seed) != url:
        raise ValueError("Institutional page outside reviewed source")
    opener = build_opener(NoRedirect())
    for _ in range(3):
        try:
            request = Request(url, headers={"Accept": "text/html", "User-Agent": "ValleyDesk-Research/1.0"})
            with opener.open(request, timeout=12) as response:
                if response.headers.get_content_type() not in {"text/html", "application/xhtml+xml"}:
                    raise ValueError("Expected HTML")
                body = response.read(MAX_HTML + 1)
                if len(body) > MAX_HTML:
                    raise ValueError("Institutional page too large")
                parser = PageLinks(url)
                parser.feed(body.decode(response.headers.get_content_charset() or "utf-8", errors="replace"))
                return parser.links
        except HTTPError as error:
            if error.code not in {301, 302, 303, 307, 308}:
                raise
            target = page_url(urljoin(url, error.headers.get("Location", "")), seed)
            if not target or target == url:
                raise ValueError("Institutional page redirected outside reviewed source") from error
            url = target
    raise ValueError("Institutional page redirect limit")


def page_leads(seeds, previous, fetch):
    outcomes, leads, cursors = [], [], {}
    for seed in seeds:
        url = seed["url"]
        checked = []

        def scan(page):
            try:
                links = fetch(page, seed)
            except (OSError, ValueError, LookupError) as error:
                checked.append({"url": page, "status": "failed", "http": getattr(error, "code", None)})
                return set()
            checked.append({"url": page, "status": "checked"})
            for link in sorted(links):
                if login := github_login(link, allow_repository=True):
                    path = urlsplit(link).path.rstrip("/")
                    leads.append({"login": login, "kind": seed["kind"], "source": page,
                                  "institution": seed["institution"], "link": f"https://github.com{path}"})
            return links

        links = scan(url)
        children = sorted({child for link in links if (child := page_url(link, seed)) and child.rstrip("/") != url.rstrip("/")})
        after = previous.get(url, "")
        ordered = [child for child in children if child > after] + [child for child in children if child <= after]
        batch = ordered[:PAGE_BATCH]
        for child in batch:
            scan(child)
        cursors[url] = batch[-1] if batch else after
        outcomes.append({"source": url, "pages": checked, "linked_pages": len(children),
                         "deferred": len(children) - len(batch)})
    return leads, outcomes, cursors


def paper_leads(links, authors):
    for edge in links:
        url = edge["repo"]
        if GITHUB_RE.fullmatch(url) and (login := github_login(url, allow_repository=True)):
            evidence = [author for identity in edge["publication"] for author in authors.get(identity, {}).get("authors", [])]
            yield {"login": login, "kind": "paper-code", "source": edge["source"],
                   "publication": edge["publication"], "repo": url, "authors": evidence}
    for identity, paper in authors.items():
        for author in paper["authors"]:
            for login in author["logins"]:
                yield {"login": login, "kind": "paper-author", "source": paper["source"],
                       "publication": [identity], "authors": [author]}


def pennsylvania(address):
    value = " ".join((address or "").split())
    return bool(PA_ADDRESS.search(value) or value.casefold() in PA_CITIES)


def registered_pa(affiliations, names):
    # Filter affiliation text by place conflict before matching institution aliases.
    # Only local institutions with PA-only sites and a regional home are in names.
    for address in affiliations:
        parts = {" ".join(part.split()).casefold().strip(" .") for part in address.split(",")}
        if parts & names and not re.search(r"(?:,\s*(?:NJ|New Jersey|DE|Delaware)\b)", address, re.I):
            return True
    return False


def inspect(lead, github, held, pa_names):
    login = lead["login"]
    if lead["kind"] == "paper-code":
        repo = github("/repos/" + lead["repo"].removeprefix("https://github.com/"))
        owner = repo.get("owner") or {}
        if (repo.get("private") is not False or not isinstance(repo.get("id"), int)
                or str(repo["id"]) in held or owner.get("login", "").casefold() != login
                or repo.get("html_url", "").casefold() != lead["repo"].casefold()):
            return {"status": "repo_unavailable_or_held"}
    else:
        owner = None
    profile = github("/users/" + login)
    identity = profile.get("id")
    if (type(identity) is not int or identity <= 0 or profile.get("type") not in {"User", "Organization"}
            or profile.get("login", "").casefold() != login
            or github_login(profile.get("html_url", "")) != login or owner and owner.get("id") != identity):
        return {"status": "identity_unresolved"}

    result = {"status": "linked_page_review", "owner_id": identity, "profile": profile["html_url"],
              "account_kind": profile["type"]}
    if owner:
        result["repo_id"] = str(repo["id"])
    if lead["kind"] in {"paper-code", "paper-author"}:
        orcid = ORCID.fullmatch(profile.get("blog") or "")
        exact = [author for author in lead["authors"] if login in author["logins"]
                 or (profile["type"] == "User" and orcid and orcid[1].upper() in author["orcids"])]
        pa_affiliations = sorted({address for author in exact for address in author["affiliations"]
                                  if pennsylvania(address) or registered_pa([address], pa_names)})
        if exact and (pa_affiliations or pennsylvania(profile.get("location"))):
            result.update(status="pennsylvania_author_review", affiliations=pa_affiliations)
            if pennsylvania(profile.get("location")):
                result["self_reported_location"] = profile["location"]
        else:
            result["status"] = "paper_link_review"
    return result


def signature(lead):
    return json.dumps([lead["login"], lead["kind"], lead["source"], lead.get("repo"), lead.get("link"),
                       lead.get("publication"), lead.get("authors")], separators=(",", ":"))


def run(root, state, output, day, *, links, authors, known, held, fetch=fetch_page, github=_github):
    queue = state / QUEUE
    previous = json.loads(queue.read_text()) if queue.is_file() else {}
    seeds = json.loads((root / "ops/github-account-sources.json").read_text())
    refs = json.loads((root / "src/content/public-directory-institutions.json").read_text())
    names = {" ".join(name.split()).casefold() for row in refs if not row["outside"]
             and row["sites"] and {site["state"] for site in row["sites"]} == {"PA"}
             for name in [row["name"], *row["aliases"]]}
    from_pages, coverage, cursors = page_leads(seeds, previous.get("page_cursors", {}), fetch)
    leads = [*previous.get("pending", []), *paper_leads(links, authors), *from_pages]
    resolved = previous.get("observations", {})
    pending = {signature(lead): lead for lead in leads
               if lead["login"] not in known and signature(lead) not in resolved}
    recent = {}
    for key in list(pending)[:ACCOUNT_BATCH]:
        lead = pending.pop(key)
        try:
            result = inspect(lead, github, held, names)
        except HTTPError as error:
            if error.code not in {404, 410}:
                pending[key] = lead
                break
            result = {"status": "unavailable", "http": error.code}
        except (RuntimeError, OSError, ValueError) as error:
            pending[key] = lead
            recent[key] = {"status": "retry", "error": type(error).__name__}
            break
        recent[key] = resolved[key] = {**lead, **result, "checked": day}
    # Names may change while the same stable GitHub account is already tracked.
    tracked_ids = {row["owner_id"] for row in known.values() if row.get("owner_id")}
    review = {key: row for key, row in resolved.items()
              if row["login"] not in known and row.get("owner_id") not in tracked_ids
              and row.get("repo_id") not in held}
    deferred = [lead for lead in pending.values()]
    save(output / "github-account-review.json", {"checked": day, "pages": coverage,
         "recent": list(recent.values()), "distinct_accounts": len({row["owner_id"] for row in review.values() if row.get("owner_id")}),
         "deferred": len(deferred)})
    save(queue, {"page_cursors": cursors, "pending": deferred, "observations": review})
    return {"page_checks": sum(len(unit["pages"]) for unit in coverage),
            "page_failures": sum(row["status"] == "failed" for unit in coverage for row in unit["pages"]),
            "outcomes": dict(Counter(row["status"] for row in recent.values())), "pending": len(deferred)}
