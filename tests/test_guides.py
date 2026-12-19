"""Guide data tests: translate/manual/guides.json names stay keyed by Chinese and sourced.

    python -m unittest discover -s tests -v

`gearNames` holds English for gear that data/names.json does not cover. Entries from the game files are
checked against them (skipped when data/raw/game_db is not unpacked); nothing from the game files is
copied here, the test reads them at run time.

Wiki links are checked offline: a guide may link a plain wiki page only when that page is in the
downloaded wiki list (data/raw/manifest.json pages, data/raw/categories members, existing links of the
rendered pages in data/raw/rendered).
"""
import copy
import glob
import json
import os
import re
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "translate"))
import gamedict  # noqa: E402

HAN = re.compile(r"[㐀-鿿]")
TOKEN = re.compile(r"\[\[([ge]):([^\]]+)\]\]")


def load(p):
    with open(p, encoding="utf-8") as f:
        return json.load(f)


GUIDES = load(os.path.join(ROOT, "translate", "manual", "guides.json"))
NAMES = load(os.path.join(ROOT, "data", "names.json"))
HAS_DB = gamedict.find_db() is not None


def gear_tokens() -> set[str]:
    out = set()
    for guide in GUIDES["guides"]:
        for section in guide["sections"]:
            texts = list(section["items"])
            for shot in section.get("screenshots") or []:
                texts += shot["notes"]
            for text in texts:
                out |= {name for _, name in TOKEN.findall(text)}
    return out


NAMED = re.compile(r"\[\[([cfgse]):([^\]]+)\]\]")
KINDS = {"c": "characters", "f": "factions", "g": "gear", "e": "gear", "s": "black_stones"}
EN = os.path.join(ROOT, "data", "en")


def downloaded_wiki_titles() -> set[str]:
    """Downloaded pages (manifest), category members, and the links the downloaded rendered pages
    (data/raw/rendered, MediaWiki parse) mark as existing."""
    raw = os.path.join(ROOT, "data", "raw")
    titles = {p["title"] for p in load(os.path.join(raw, "manifest.json"))["pages"].values()}
    for p in glob.glob(os.path.join(raw, "categories", "*.json")):
        titles |= {m["title"] for m in load(p)["members"]}
    for p in glob.glob(os.path.join(raw, "rendered", "*.json")):
        titles |= {link["title"] for link in load(p)["response"]["parse"]["links"] if link.get("exists")}
    return titles


def catalogs() -> dict[str, list[tuple[str, str | None, str | None]]]:
    """(id, English name, Chinese name) per kind, as web/scripts/prepare-data.ts passes them to the guides."""
    out = {"characters": [(c["id"], c.get("name"), c.get("page_title"))
                          for c in map(load, sorted(glob.glob(os.path.join(EN, "characters", "*.json"))))]}
    for kind in ("gear", "factions", "black_stones"):
        out[kind] = [(it.get("id"), it.get("name"),
                      (it.get("i18n") or {}).get("name_zh") or it.get("page_title") or it.get("name_zh"))
                     for it in load(os.path.join(EN, kind + ".json"))["items"]]
    return out


def wiki_page_links(guides: dict, cats: dict) -> list[tuple[str, str]]:
    """(where, title) of every plain wiki page link the guides produce. Names mirror named() in
    web/scripts/prepare-guides.ts: a name with exactly one catalog entry links to our catalog,
    [[e:…]] and keep rows with `link` never link a wiki page, anything else links the wiki page.
    Interactive sources link their live page (web/src/views/guides.ts); other sources link a revision."""
    out = [(f"{guide['id']}: source {title}", title) for guide in guides["guides"] for title in guide["sources"]
           if guides["wiki"][title].get("interactive")]

    def refs():
        for guide in guides["guides"]:
            for section in guide["sections"]:
                texts = list(section["items"]) + [n for s in section.get("screenshots") or [] for n in s["notes"]]
                for text in texts:
                    for token, title in NAMED.findall(text):
                        yield f"{guide['id']}: [[{token}:{title}]]", KINDS[token], title, token == "e"
        for row in guides["keep"]:
            yield f"keep: {row['name']}", "gear", row["name"], bool(row.get("link"))
        for band in guides["deepMist"]:
            for name in band["stones"]:
                yield f"deepMist: {name}", "black_stones", name, False

    for where, kind, title, elsewhere in refs():
        listed = NAMES[kind].get(title) or {}
        entry = listed if listed.get("en") else (guides["gearNames"].get(title) if kind == "gear" else None) or listed
        en = entry.get("en")
        matches = [c for c in cats[kind] if c[2] == title] or ([c for c in cats[kind] if c[1] == en] if en else [])
        if len(matches) != 1 and not elsewhere:
            out.append((where, title))
    return out


class TestGuideWikiLinks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.titles = downloaded_wiki_titles()
        cls.cats = catalogs()

    def test_wiki_links_only_to_downloaded_pages(self):
        dead = [(where, title) for where, title in wiki_page_links(GUIDES, self.cats) if title not in self.titles]
        self.assertEqual(dead, [], "guide links to wiki pages that are not in the downloaded wiki list")

    def test_rule_catches_a_page_missing_from_the_list(self):
        # synthetic names, not game data: an unknown item would link a wiki page that was never downloaded
        guides = copy.deepcopy(GUIDES)
        guides["guides"][0]["sections"][0]["items"].append("Try [[g:测试装备甲]] and [[e:测试装备乙]].")
        guides["keep"] += [{"name": "测试装备丙", "slot": "腰带"}, {"name": "测试装备丁", "slot": "腰带", "link": "catalog"}]
        guides["wiki"]["测试模拟器"] = {"label": "test", "revid": 1, "date": "2026-01-01", "interactive": True}
        guides["wiki"]["测试页面"] = {"label": "test", "revid": 2, "date": "2026-01-01"}
        guides["guides"][0]["sources"] += ["测试模拟器", "测试页面"]
        dead = {title for _, title in wiki_page_links(guides, self.cats) if title not in self.titles}
        self.assertEqual(dead, {"测试装备甲", "测试装备丙", "测试模拟器"})


class TestGuideNames(unittest.TestCase):
    def test_keep_list_keyed_by_chinese(self):
        for row in GUIDES["keep"]:
            self.assertRegex(row["name"], HAN, row)
            self.assertIn(row.get("link"), (None, "extraction", "catalog"), row)

    def test_gear_names_used_and_sourced(self):
        used = gear_tokens() | {row["name"] for row in GUIDES["keep"]}
        for zh, e in GUIDES["gearNames"].items():
            self.assertIn(zh, used, zh)
            self.assertFalse((NAMES["gear"].get(zh) or {}).get("en"), f"{zh}: already in data/names.json")
            self.assertTrue(e.get("en"), zh)
            if e["source"] == "game_db":
                self.assertTrue(e.get("table") and e.get("game_id") and e.get("text_id"), zh)
                self.assertFalse(e.get("unofficial"), zh)
            else:
                # not in the game files: an unofficial name with its note, shown with the mark
                self.assertEqual(e["source"], "translated", zh)
                self.assertIs(e.get("unofficial"), True, zh)
                self.assertTrue(e.get("note"), zh)

    @unittest.skipUnless(HAS_DB, "game files not unpacked under data/raw/game_db")
    def test_gear_names_match_game_files(self):
        gd = gamedict.get()
        for zh, e in GUIDES["gearNames"].items():
            if e["source"] != "game_db":
                # the game files have no such item, otherwise its English would be official
                rows = [r for r in gd.table("tpl_sc_equipment") if gd.zh(gamedict._int(r.get("name_id"))) == zh]
                self.assertEqual(rows, [], zh)
                continue
            ids = e["game_id"] if isinstance(e["game_id"], list) else [e["game_id"]]
            rows = [r for r in gd.table(e["table"]) if r.get("id") in ids]
            self.assertEqual(sorted(r["id"] for r in rows), sorted(ids), zh)
            for r in rows:
                self.assertEqual(gamedict._int(r.get("name_id")), e["text_id"], (zh, r["id"]))
            self.assertEqual(gd.zh(e["text_id"]), zh)
            self.assertEqual(gd.en(e["text_id"]), e["en"], zh)


if __name__ == "__main__":
    unittest.main()
