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

type ScreenshotSource = Omit<GuideScreenshot, "src" | "source" | "credit" | "notes" | "community"> & {
  file: string;
  notes: string[];
} & ({ wikiFile: string; wikiPage: string } | { community: true });

interface GuideSource {
  guides: (Omit<GuideArticle, "sections" | "sources"> & {
    sections: { title: string; items: string[]; showIcons?: boolean; screenshots?: ScreenshotSource[] }[];
    sources: string[];
  })[];
  wiki: Record<string, Omit<GuideArticle["sources"][number], "title">>;
  keep: { name: string; slot: string; fuse?: number; link?: "extraction" | "catalog" }[];
  extractionNames: Record<string, string>;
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

  function named(kind: NamedKind, title: string, showIcon = false, link?: "extraction" | "catalog"): GuideName {
    const entry = names[kind][title];
    const en = entry?.en ?? (link === "extraction" ? source.extractionNames[title] : undefined);
    const exact = catalog[kind].filter((row) => row.name_zh === title);
    const byName = exact.length === 0 ? catalog[kind].filter((row) => row.name === (en ?? title)) : [];
    const matches = exact.length ? exact : byName;
    const match = matches.length === 1 ? matches[0] : undefined;
    const id = match?.id;
    const english = match?.name ?? en;
    const fallback = link === "extraction"
      ? `${wikiUrl("index.php")}?oldid=${source.wiki["萃取石图鉴"].revid}#${encodeURIComponent(title)}`
      : link === "catalog" ? undefined : wikiUrl(title);
    return {
      text: english ?? title,
      zh: link === "catalog" && !match ? undefined : title,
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
        screenshots: screenshots?.flatMap<GuideScreenshot>((shot) => {
          const src = `guide-images/${guide.id}/${shot.file}`;
          const available = fs.existsSync(path.join(root, "web/public", src));
          const { title, alt, width, height } = shot;
          const image = { title, alt, width, height, notes: shot.notes.map((note) => paragraph(note)) };
          if ("community" in shot) return available ? [{ ...image, src, community: true }] : [];
          const page = source.wiki[shot.wikiPage];
          if (!page?.revid) throw new Error(`Missing wiki revision for screenshot source: ${shot.wikiPage}`);
          return [{
            ...image,
            src: available ? src : undefined,
            source: `${wikiUrl("文件")}:${encodeURIComponent(shot.wikiFile)}`,
            credit: { page: shot.wikiPage, author: page.author, href: `${wikiUrl("index.php")}?oldid=${page.revid}` },
          }];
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
