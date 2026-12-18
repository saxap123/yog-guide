"""Guide data tests: translate/manual/guides.json names stay keyed by Chinese and sourced.

    python -m unittest discover -s tests -v

`gearNames` holds English for gear that data/names.json does not cover. Entries from the game files are
checked against them (skipped when data/raw/game_db is not unpacked); nothing from the game files is
copied here, the test reads them at run time.
"""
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
