"""Poll first-party institutional sources and prepare metadata for research review."""

import argparse
from collections import Counter
from datetime import date, datetime, timedelta
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from urllib.error import HTTPError
from urllib.parse import urljoin, urlsplit, urlunsplit
from urllib.request import Request, build_opener
from urllib.robotparser import RobotFileParser
from xml.etree import ElementTree
from zoneinfo import ZoneInfo

from daily_d1 import quote, save
from regional_data_freshness import NoRedirect

SOURCES = Path(__file__).with_name("institutional-research-sources.json")
USER_AGENT = "ValleyDesk-Research/1.0"
MAX_BYTES = 2_000_000
HTML_CAP = 12
RSS_CAP = 64
RECENT = """
SELECT url, source_id, source_url, publisher, kind, title, source_date, date_evidence, first_seen
FROM institutional_research_candidates
WHERE first_seen BETWEEN {start} AND {end}
ORDER BY first_seen DESC, source_id, url
"""


class BlockedSource(ValueError):
    pass


class Page(HTMLParser):
    def __init__(self, dated_card_class=None):
        super().__init__()
        self.links = []
        self.archive_dates = {}
        self.dated_card_class = dated_card_class
        self.card_depth = 0
        self.card_date = None
        self.card_links = []
        self.meta = {}
        self.canonical = None
        self.heading = []
        self.heading_seen = False
        self.in_heading = False
        self.article_date = []
        self.date_tag = None

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        classes = (attrs.get("class") or "").split()
        if tag == "div" and (self.card_depth or self.dated_card_class in classes):
            self.card_depth += 1
        if self.card_depth and tag == "time" and "datetime" in classes:
            self.card_date = attrs.get("datetime")
        if tag == "a" and attrs.get("href"):
            self.links.append(attrs["href"])
            if self.card_depth:
                self.card_links.append(attrs["href"])
        if tag == "link" and attrs.get("rel") == "canonical":
            self.canonical = attrs.get("href")
        if tag == "meta" and (key := attrs.get("property") or attrs.get("name")) and attrs.get("content"):
            self.meta[key] = attrs["content"]
        if tag == "time" and attrs.get("itemprop") == "datePublished":
            self.meta["datePublished"] = attrs.get("datetime")
        if tag == "h1" and not self.heading_seen:
            self.heading_seen = self.in_heading = True
        if "c-article__date" in classes or attrs.get("slot") == "publication-date":
            self.date_tag = tag

    def handle_endtag(self, tag):
        if tag == "div" and self.card_depth:
            self.card_depth -= 1
            if self.card_depth == 0:
                if self.card_date:
                    for link in self.card_links:
                        self.archive_dates[link] = self.card_date
                self.card_date, self.card_links = None, []
        if tag == "h1":
            self.in_heading = False
        if tag == self.date_tag:
            self.date_tag = None

    def handle_data(self, data):
        if self.in_heading:
            self.heading.append(data)
        if self.date_tag:
            self.article_date.append(data)


def parse_page(body, dated_card_class=None):
    page = Page(dated_card_class)
    page.feed(body)
    page.close()
    return page


def candidate_url(value, source):
    try:
        parts = urlsplit(urljoin(source["url"], value))
    except ValueError:
        return None
    host = urlsplit(source["url"]).netloc
    # Jefferson's archive emits same-host HTTP links. Request their HTTPS equivalents.
    if parts.scheme not in {"https", "http"} or parts.netloc != host:
        return None
    if not re.fullmatch(source["path"], parts.path):
        return None
    return urlunsplit(("https", host, parts.path, "", ""))


class PublisherReader:
    def __init__(self):
        self.opener = build_opener(NoRedirect())
        self.robots = {}

    def read(self, url, types, *, allowed=lambda url: True):
        if not allowed(url):
            raise BlockedSource("robots.txt disallows this path")
        request = Request(url, headers={"User-Agent": USER_AGENT, "Accept": ", ".join(types)})
        with self.opener.open(request, timeout=10) as response:
            if response.headers.get_content_type() not in types:
                raise ValueError("Unexpected content type")
            body = response.read(MAX_BYTES + 1)
            if len(body) > MAX_BYTES:
                raise ValueError("Response exceeds byte limit")
            return body.decode(response.headers.get_content_charset() or "utf-8", errors="replace")

    def __call__(self, url, kind):
        host = urlsplit(url).netloc
        if host not in self.robots:
            parser = RobotFileParser()
            try:
                body = self.read(f"https://{host}/robots.txt", ("text/plain",))
                parser.parse(body.splitlines())
            except HTTPError as error:
                if error.code not in {404, 410}:
                    raise
                parser.allow_all = True
            self.robots[host] = parser
        types = ("text/html", "application/xhtml+xml") if kind == "html" else (
            "application/rss+xml", "application/xml", "text/xml")
        return self.read(url, types, allowed=lambda target: self.robots[host].can_fetch(USER_AGENT, target))


def normalized_date(value, pattern, day):
    try:
        parsed = datetime.strptime(value, pattern).date()
    except (TypeError, ValueError):
        return None
    return parsed.isoformat() if parsed <= day else None


def record(source, url, title, source_date, evidence):
    title = " ".join(title.split())
    if not title or len(title) > 500 or re.search(r"[\x00-\x1f\x7f]", title):
        raise ValueError("Missing or invalid publisher heading")
    return dict(url=url, source_id=source["id"], source_url=source["url"], publisher=source["publisher"],
                kind=source["kind"], title=title, source_date=source_date, date_evidence=evidence if source_date else None)


def detail(source, url, page, day, archive_date=None):
    canonical = page.canonical or page.meta.get("og:url")
    if not canonical or candidate_url(canonical, source) != url:
        raise ValueError("Publisher did not confirm the article URL")
    title = " ".join(page.heading) or page.meta.get("og:title") or ""
    official_date = page.meta.get("datePublished") or page.meta.get("article:published_time")
    visible_date = " ".join(" ".join(page.article_date).split()).split("|", 1)[0].strip()
    evidence = None
    source_date = None
    if official_date:
        source_date = normalized_date(official_date[:10], "%Y-%m-%d", day)
        evidence = "article publication metadata"
    elif visible_date:
        source_date = (normalized_date(visible_date, "%m/%d/%y", day)
                       or normalized_date(visible_date, "%B %d, %Y", day))
        evidence = "article publication label"
    if not source_date and archive_date:
        source_date = normalized_date(archive_date[:10], "%Y-%m-%d", day)
        evidence = "publisher archive card"
    return record(source, url, title, source_date, evidence)


def feed_items(source, xml, day):
    if re.search(r"<!\s*(DOCTYPE|ENTITY)\b", xml, re.I):
        raise ValueError("Unsupported RSS declaration")
    root = ElementTree.fromstring(xml)
    channel = root.find("channel")
    if root.tag != "rss" or channel is None:
        raise ValueError("Expected an RSS channel")
    items = {}
    for item in channel.findall("item"):
        url = candidate_url(item.findtext("link") or "", source)
        if not url:
            raise ValueError("RSS item outside the reviewed collection")
        try:
            published = parsedate_to_datetime(item.findtext("pubDate")).date()
        except (AttributeError, TypeError, ValueError):
            published = None
        source_date = published.isoformat() if published and published <= day else None
        items[url] = record(source, url, item.findtext("title") or "", source_date, "RSS pubDate")
    return items


def collect(sources, fetch, day):
    records, coverage = {}, {}
    for source in sources:
        items = {}
        errors = {}
        coverage[source["id"]] = report = {"source": source["url"], "kind": source["kind"]}
        try:
            payload = fetch(source["url"], source["format"])
            if source["format"] == "rss":
                items = feed_items(source, payload, day)
                found = len(items)
                items = dict(list(items.items())[:RSS_CAP])
            else:
                archive = parse_page(payload, source.get("dated_card_class"))
                urls = {}
                for link in archive.links:
                    if url := candidate_url(link, source):
                        urls[url] = archive.archive_dates.get(link) or urls.get(url)
                found = len(urls)
                if not found:
                    raise ValueError("No links matched the reviewed article pattern")
                for url in list(urls)[:HTML_CAP]:
                    try:
                        items[url] = detail(source, url, parse_page(fetch(url, "html")), day, urls[url])
                    except (OSError, ValueError, LookupError) as error:
                        errors[url] = outcome(error)
                        if getattr(error, "code", None) == 429:
                            break
            report.update(status="partial" if errors or found > len(items) else "checked",
                          matched=found, collected=len(items), failed=errors)
        except (OSError, ValueError, LookupError, ElementTree.ParseError) as error:
            report.update(outcome(error), collected=0)
        records.update(items)
    return records, coverage


def outcome(error):
    code = getattr(error, "code", None)
    status = "blocked" if isinstance(error, BlockedSource) or code in {401, 403, 429} else "failed"
    return {"status": status, "error": type(error).__name__, "http": code}


def load_sql(records, day):
    statements = []
    columns = ("url", "source_id", "source_url", "publisher", "kind", "title", "source_date", "date_evidence")
    for row in records.values():
        values = [row[column] for column in columns] + [day, day]
        fields = ", ".join("NULL" if value is None else quote(value) for value in values)
        statements.append(f"""
INSERT INTO institutional_research_candidates ({", ".join(columns)}, first_seen, last_seen)
VALUES ({fields})
ON CONFLICT(url) DO UPDATE SET
  title=excluded.title,
  source_date=COALESCE(excluded.source_date, institutional_research_candidates.source_date),
  date_evidence=COALESCE(excluded.date_evidence, institutional_research_candidates.date_evidence),
  last_seen=excluded.last_seen
WHERE excluded.last_seen >= institutional_research_candidates.last_seen;
""")
    return "".join(statements)


def run(output, day, *, d1=None, fetch=None, sources=None):
    if sources is None:
        sources = json.loads(SOURCES.read_text())
    items, coverage = collect(sources, fetch or PublisherReader(), day)
    sql = output / "institutional-research-load.sql"
    sql.write_text(load_sql(items, day.isoformat()), encoding="utf-8")
    first = day - timedelta(days=6)
    if d1 is not None:
        if items:
            d1.execute("--file", sql, "institutional research intake")
        recent = d1.rows(RECENT.format(start=quote(first.isoformat()), end=quote(day.isoformat())),
                         "institutional research analysis")
    else:
        recent = list(items.values())
    counts = dict(Counter(row["kind"] for row in recent))
    status = "checked" if all(item["status"] == "checked" for item in coverage.values()) else "partial"
    report = {"status": status, "sources": coverage, "counts_by_kind": counts, "candidates": recent}
    report["window"] = {"first_seen_from": first.isoformat(), "first_seen_through": day.isoformat()} if d1 else None
    save(output / "institutional-research-review.json", report)
    return {"status": status, "sources": {key: row["status"] for key, row in coverage.items()}, "counts_by_kind": counts}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.mkdir(mode=0o700)
    print(json.dumps(run(args.output, datetime.now(ZoneInfo("America/New_York")).date())))
