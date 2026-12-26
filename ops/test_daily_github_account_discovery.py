import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock
from xml.etree import ElementTree

import github_account_discovery as accounts

ROOT = Path(__file__).resolve().parents[1]


class AccountDiscoveryTests(unittest.TestCase):
    def test_author_specific_location_and_orcid(self):
        article = ElementTree.fromstring("""
            <article xmlns:xlink="http://www.w3.org/1999/xlink"><front><article-meta>
                <aff id="penn">University of Pennsylvania, Philadelphia, PA, USA</aff>
                <aff id="elsewhere">Research Institute, Boston, MA, USA</aff>
                <contrib-group>
                    <contrib contrib-type="author"><xref ref-type="aff" rid="penn"/>
                        <contrib-id contrib-id-type="orcid">https://orcid.org/0000-0000-0000-0001</contrib-id>
                    </contrib>
                    <contrib contrib-type="author"><xref ref-type="aff" rid="elsewhere"/>
                        <ext-link xlink:href="https://github.com/other-owner"/>
                    </contrib>
                </contrib-group>
            </article-meta></front></article>
        """)
        paper = "https://europepmc.org/articles/PMC1"
        authors = {"pmid:10": {"source": paper, "authors": list(accounts.paper_authors(article))}}
        repo = "https://github.com/pa-owner/code"
        linked = {"repo": repo, "source": paper, "publication": ["pmid:10"]}
        code, direct = list(accounts.paper_leads([linked], authors))
        self.assertEqual(direct["login"], "other-owner")
        source = {"id": 111, "owner": {"id": 12, "login": "pa-owner"}, "html_url": repo, "private": False}
        profile = {"id": 12, "type": "User", "login": "pa-owner", "html_url": "https://github.com/pa-owner",
                   "blog": "https://orcid.org/0000-0000-0000-0001"}
        github = Mock(side_effect=[source, profile])
        result = accounts.inspect(code, github, set(), set())
        self.assertEqual(result["status"], "pennsylvania_author_review")
        self.assertEqual(result["affiliations"], ["University of Pennsylvania, Philadelphia, PA, USA"])
        profile["blog"] = None
        profile["location"] = "Philadelphia, PA"
        self.assertEqual(accounts.inspect(code, Mock(side_effect=[source, profile]), set(), set())["status"],
                         "paper_link_review")
        self.assertEqual(accounts.inspect(code, Mock(return_value=source), {"111"}, set())["status"],
                         "repo_unavailable_or_held")

    def test_document_base(self):
        root = "https://dept.example.edu/unit/lab/"
        seed = {"url": root, "path": "/unit/lab/", "kind": "lab", "institution": "Example"}
        parser = accounts.PageLinks(root)
        parser.feed('<a href="lab/#"><base href="/unit/"><base href="/ignored/">'
                    '<a href="lab/team"><a href="elsewhere"><a href="lab/%2E%2E/private">')
        fetch = Mock(side_effect=[parser.links, set()])
        _, outcomes, _ = accounts.page_leads([seed], {}, fetch)
        self.assertEqual([p["url"] for p in outcomes[0]["pages"]], [root, root + "team"])
        for base in ("https://alias.example.edu/", "https://github.com/", "http://dept.example.edu/", "https://["):
            parser = accounts.PageLinks(root)
            parser.feed(f'<base href="{base}"><a href="lab/#section"><a href="/unit/lab/team">'
                        '<a href="https://github.com/explicit"><a href="//github.com/also-explicit">')
            self.assertEqual(parser.links, {"https://github.com/explicit", "https://github.com/also-explicit"})
        parser = accounts.PageLinks(root)
        parser.feed('<a href="/about">')
        self.assertEqual(parser.links, {"https://dept.example.edu/about"})

    def test_site_scope_and_path_rotation(self):
        seed = {"url": "https://dept.example.edu/people", "path": "/people/",
                "kind": "roster", "institution": "Example University"}
        self.assertIsNone(accounts.page_url("https://dept.example.edu/people/%2E%2E/admin", seed))
        self.assertIsNone(accounts.page_url("https://dept.example.edu.evil.test/people/a", seed))
        self.assertEqual(accounts.page_url("https://dept.example.edu/people//a#work", seed),
                         "https://dept.example.edu/people/a")
        self.assertIsNone(accounts.github_login("https://github.com@evil.test/person"))
        root = seed["url"]
        children = [root + "/" + name for name in ("a", "b", "c", "d")]
        fetch = Mock(side_effect=lambda url, _: set(children) if url == root else {"https://github.com/person"})
        leads, evidence, cursor = accounts.page_leads([seed], {}, fetch)
        self.assertEqual((len(leads), evidence[0]["deferred"]), (3, 1))
        second, _, _ = accounts.page_leads([seed], cursor, fetch)
        self.assertEqual(second[0]["source"], children[3])

    def test_retry_and_duplicate_owner_resolution(self):
        source = "https://github.com/untracked"
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            fetch = Mock(side_effect=lambda url, seed: {source} if url == seed["url"] else set())
            github = Mock(side_effect=RuntimeError("GitHub unavailable"))
            result = accounts.run(ROOT, state, state, "2026-11-30", links=[], authors={},
                                  known={}, held=set(), fetch=fetch, github=github)
            self.assertGreater(result["pending"], 0)
            self.assertEqual(result["outcomes"], {"retry": 1})
            github = Mock(return_value={"id": 12, "login": "untracked", "type": "User", "html_url": source})
            result = accounts.run(ROOT, state, state, "2026-12-01", links=[], authors={},
                                  known={"old-login": {"owner_id": 12}}, held=set(), fetch=fetch, github=github)
            current = json.loads((state / accounts.QUEUE).read_text())
            self.assertEqual((result["pending"], current["observations"]), (0, {}))
