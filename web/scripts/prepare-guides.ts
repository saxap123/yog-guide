/** Resolve guide terms and cross-links using the same source data as the catalog. */
import fs from "node:fs";
import path from "node:path";
import type { GuideArticle, GuideData, GuideName, GuideScreenshot } from "../src/guide-data.ts";

interface NameEntry {
  en?: string | null;
  source?: string;
  note?: string;
  unofficial?: boolean;
}

interface CatalogEntry {
  id?: string;
  name?: string | null;
  name_zh?: string;
}

interface ScreenshotSource extends Omit<GuideScreenshot, "src" | "source" | "credit" | "notes"> {
  file: string;
  wikiFile: string;
  wikiPage: string;
  notes: string[];
}

/** keep-list / token link target when the item has no English catalog entry:
 *  "extraction" = its row in the cited Extraction Stone catalog, "catalog" = no link (no wiki page) */
type LinkMode = "extraction" | "catalog";

interface GuideSource {
  guides: (Omit<GuideArticle, "sections" | "sources"> & {
    sections: { title: string; items: string[]; showIcons?: boolean; screenshots?: ScreenshotSource[] }[];
    sources: string[];
  })[];
  wiki: Record<string, Omit<GuideArticle["sources"][number], "title">>;
  keep: { name: string; slot: string; fuse?: number; link?: LinkMode }[];
  /** gear that data/names.json does not cover: English from the game files (checked by the tests), or
   *  an unofficial name with its note */
  gearNames: Record<string, NameEntry>;
  deepMist: { floors: string; stones: string[] }[];
}

interface Catalogs {
  gear: CatalogEntry[];
  characters: CatalogEntry[];
  factions: CatalogEntry[];
  stones: CatalogEntry[];
}

type NamedKind = "gear" | "characters" | "factions" | "black_stones";
type NamedTable = Record<NamedKind, Record<string, NameEntry>>;

export function prepareGuides(
  root: string, gloss: Record<string, NameEntry>, names: NamedTable, catalogs: Catalogs,
): GuideData {
  const source: GuideSource = JSON.parse(fs.readFileSync(path.join(root, "translate/manual/guides.json"), "utf8"));
  const { stones, ...namedCatalogs } = catalogs;
  const catalog: Record<NamedKind, CatalogEntry[]> = { ...namedCatalogs, black_stones: stones };
  const routes: Record<NamedKind, string> = {
    gear: "gear", characters: "c", factions: "factions", black_stones: "stones",
  };
  const wikiUrl = (title: string) => "https://wiki.biligame.com/bookofyog/" + encodeURIComponent(title);

  function named(kind: NamedKind, title: string, showIcon = false, link?: LinkMode): GuideName {
    const listed = names[kind][title];
    const entry = listed?.en ? listed : (kind === "gear" ? source.gearNames[title] : undefined) ?? listed;
    const en = entry?.en ?? undefined;
    const exact = catalog[kind].filter((row) => row.name_zh === title);
    const byName = en && exact.length === 0 ? catalog[kind].filter((row) => row.name === en) : [];
    const matches = exact.length ? exact : byName;
    const match = matches.length === 1 ? matches[0] : undefined;
    const id = match?.id;
    const english = match?.name ?? en;
    const fallback = link === "extraction"
      ? `${wikiUrl("index.php")}?oldid=${source.wiki["萃取石图鉴"].revid}#${encodeURIComponent(title)}`
      : link === "catalog" ? undefined : wikiUrl(title);
    return {
      text: english ?? title,
      zh: title,
      href: id ? `#/${routes[kind]}/${encodeURIComponent(id)}` : fallback,
      icon: showIcon && id && kind !== "factions" ? { kind, id } : undefined,
      unofficial: entry?.unofficial && english === entry.en ? { note: entry.note ?? "", kind: entry.source ?? "" } : undefined,
    };
  }

  function glossaryTerm(title: string): string {
    const en = gloss[title]?.en;
    if (!en) throw new Error(`Guide term missing from the glossary: ${title}`);
    return en;
  }

  function paragraph(text: string, showIcons = false): GuideName[] {
    const tokens = text.split(/\[\[([atcfgse]):([^\]]+)\]\]/g);
    const kinds = { c: "characters", f: "factions", g: "gear", s: "black_stones", e: "gear" } as const;
    const parts: GuideName[] = [{ text: tokens[0] }];
    for (let i = 1; i < tokens.length; i += 3) {
      const token = tokens[i] as "a" | "t" | keyof typeof kinds;
      const title = tokens[i + 1];
      if (token === "a") {
        const article = source.guides.find((guide) => guide.id === title);
        if (!article) throw new Error(`Unknown guide: ${title}`);
        parts.push({ text: article.title, href: `#/guides/${article.id}` });
      } else {
        parts.push(token === "t" ? { text: glossaryTerm(title) }
          : named(kinds[token], title, showIcons, token === "e" ? "extraction" : undefined));
      }
      parts.push({ text: tokens[i + 2] });
    }
    return parts.filter((part) => part.text);
  }

  return {
    articles: source.guides.map((guide) => ({
      ...guide,
      sections: guide.sections.map(({ title, items, showIcons, screenshots }) => ({
        title,
        items: items.map((item) => paragraph(item, showIcons)),
        screenshots: screenshots?.map(({ file, wikiFile, wikiPage, notes, ...image }) => {
          // downloaded from the wiki by scripts/prepare-guide-images.ts; without it the figure keeps its
          // caption, credit and wiki link
          const src = `guide-images/${guide.id}/${file}`;
          const page = source.wiki[wikiPage];
          if (!page?.revid) throw new Error(`Missing wiki revision for screenshot source: ${wikiPage}`);
          return {
            ...image,
            src: fs.existsSync(path.join(root, "web/public", src)) ? src : undefined,
            source: `${wikiUrl("文件")}:${encodeURIComponent(wikiFile)}`,
            credit: { page: wikiPage, author: page.author, href: `${wikiUrl("index.php")}?oldid=${page.revid}` },
            notes: notes.map((note) => paragraph(note)),
          };
        }),
      })),
      sources: guide.sources.map((title) => {
        const reference = source.wiki[title];
        if (!reference?.revid) throw new Error(`Missing wiki revision for guide source: ${title}`);
        return { title, ...reference };
      }),
    })),
    keep: source.keep.map(({ name, slot, fuse, link }) => ({
      name: named("gear", name, true, link), slot: glossaryTerm(slot), fuse,
    })).sort((a, b) => (b.fuse ?? 0) - (a.fuse ?? 0)),
    deepMist: source.deepMist.map(({ floors, stones }) => ({
      floors, stones: stones.map((name) => named("black_stones", name, true)),
    })),
  };
}
