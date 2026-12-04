"""Request budget of the scraper (step 5): a normal update must stay within ~20 API requests.

No network: a fake API answers from the stored data/raw (categories, revids in manifest.json,
missing_lookup.json); nothing is written (write_json is replaced).

Run:  python -m unittest discover -s tests -v     (from the yog-guide folder)
"""
import contextlib
import io
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scraper"))
sys.path.insert(0, str(ROOT))
import completeness  # noqa: E402
import fetch  # noqa: E402
import resolve_missing  # noqa: E402
from yog import update  # noqa: E402

RAW = ROOT / "data" / "raw"


def load(p: Path):
    return json.loads(p.read_text(encoding="utf-8"))


class FakeWiki(fetch.Api):
    """Answers like the wiki would when nothing changed since data/raw was fetched."""

    def __init__(self):
        super().__init__(session=mock.MagicMock())
        self.calls: list[dict] = []
        man = load(RAW / "manifest.json")
        self.revid = {k.split("/", 1)[1]: v.get("revid") for k, v in man["pages"].items()}
        self.members = {load(p)["category"]: load(p)["members"] for p in (RAW / "categories").glob("*.json")}
        lookup = load(RAW / "missing_lookup.json")["names"]
        self.found = {n for n, r in lookup.items() if r.get("query") and r["query"].get("found")}

    def get(self, **params) -> dict:
        self.calls.append(params)
        self.requests += 1
        if params.get("list") == "categorymembers":
            return {"query": {"categorymembers": self.members.get(params["cmtitle"], [])}}
        if params.get("action") == "parse":
            return {"parse": {"revid": self.revid.get(params["page"]), "text": "", "links": []}}
        titles = params.get("titles", "").split("|") if params.get("titles") else []
        if params.get("prop") == "revisions":
            return {"query": {"pages": [
                {"title": t, "pageid": 1, "ns": 0, "revisions": [{"revid": self.revid[t]}]} if t in self.revid
                else {"title": t, "missing": True} for t in titles]}}
        if params.get("prop") == "info|categories":
            return {"query": {"pages": [
                {"title": t, "pageid": 1, "ns": 0, "lastrevid": self.revid.get(t, 1)} if t in self.found
                else {"title": t, "missing": True} for t in titles]}}
        return {"query": {}}


@contextlib.contextmanager
def quiet_no_writes():
    with tempfile.TemporaryDirectory() as tmp, \
            mock.patch.object(fetch, "write_json"), mock.patch.object(fetch, "log"), \
            mock.patch.object(completeness, "OUT", Path(tmp) / "completeness.json"), \
            contextlib.redirect_stdout(io.StringIO()):
        yield


class FetchBudgetTest(unittest.TestCase):
    def test_revids_in_batches_of_50(self):
        api = FakeWiki()
        titles = sorted(api.revid)[:120]
        meta = fetch.page_meta(api, titles)
        self.assertEqual(len(api.calls), 3)                       # 50 + 50 + 20
        for c in api.calls:
            self.assertEqual((c["prop"], c["rvprop"]), ("revisions", "ids"))
            self.assertLessEqual(len(c["titles"].split("|")), 50)
        self.assertEqual({t: m["revid"] for t, m in meta.items()}, {t: api.revid[t] for t in titles})

    def test_unchanged_wiki_costs_at_most_20_requests(self):
        api = FakeWiki()
        man = load(RAW / "manifest.json")
        man["failed"] = {}
        with quiet_no_writes():
            code = fetch.run(api, man, force=False)
        self.assertEqual(code, 0)
        self.assertLessEqual(api.requests, 20, [c.get("prop") or c.get("list") or c.get("action") for c in api.calls])
        downloads = [c for c in api.calls if "content" in c.get("rvprop", "") or c.get("action") == "browsebysubject"]
        self.assertEqual(downloads, [])

    def test_lookup_does_not_search_again(self):
        """resolve_missing keeps earlier search answers: only the title lookup (batches of 50) runs."""
        api = FakeWiki()
        with quiet_no_writes(), mock.patch.object(resolve_missing.fetch, "download_smw"):
            resolve_missing.lookup(api)
        self.assertEqual([c for c in api.calls if c.get("list") == "search"], [])
        self.assertLessEqual(api.requests, 5)


class UpdateRateLimitTest(unittest.TestCase):
    def test_fetch_exit_code_on_567(self):
        api = FakeWiki()
        api.get = mock.Mock(side_effect=fetch.WikiRateLimited(fetch.RATE_LIMIT_MSG))
        with quiet_no_writes(), mock.patch.object(fetch, "Api", return_value=api), \
                mock.patch.object(sys, "argv", ["fetch.py"]):
            self.assertEqual(fetch.main(), fetch.RATE_LIMITED)
        self.assertEqual(fetch.RATE_LIMITED, update.RATE_LIMITED)

    def test_update_stops_with_message(self):
        def fake_run(title, cmd, cwd=update.ROOT, ok=(0,), capture=False, extra_env=None):
            self.assertIn(update.RATE_LIMITED, ok)
            return update.RATE_LIMITED, ""
        err = io.StringIO()
        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch.object(update, "UNFINISHED", Path(tmp) / "unfinished"), \
                mock.patch.object(update, "run", side_effect=fake_run), \
                contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(err):
            self.assertEqual(update.main([]), 1)
        self.assertIn("wiki rate limit, try later", err.getvalue())


class ChangelogFromCommitTest(unittest.TestCase):
    def test_entry_replaces_uncommitted_entries(self):
        """Re-runs before a commit write one entry on top of the committed changelog."""
        base = "# Changelog (data)\n\nWhat changed in `data/en` with each `python -m yog update` " \
               "(newest first). Source: BWIKI 依盖之书, CC BY-NC-SA 4.0.\n\n## 2026-01-01 — update\n\nold\n"
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(update, "CHANGELOG", Path(tmp) / "c.md"):
            update.write_changelog("## first run\n", base)
            update.write_changelog("## second run\n", base)
            text = update.CHANGELOG.read_text(encoding="utf-8")
        self.assertIn("## second run", text)
        self.assertNotIn("## first run", text)
        self.assertEqual(text.count("## 2026-01-01 — update"), 1)

    def test_committed_snapshot_reads_git_head(self):
        try:
            subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, check=True)
        except (OSError, subprocess.CalledProcessError):
            self.skipTest("no git")
        snap = update.committed_snapshot()
        self.assertEqual(snap["ref"], "HEAD")
        self.assertTrue(snap["records"] and snap["revids"] and snap["changelog"].startswith("# Changelog"))


if __name__ == "__main__":
    unittest.main()
