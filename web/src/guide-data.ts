export interface GuideName {
  text: string;
  zh?: string;
  href?: string;
  icon?: { kind: "gear" | "characters" | "black_stones"; id: string };
  /** no official English: shown with the "unofficial name" mark */
  unofficial?: { note: string; kind: string };
}

export interface GuideScreenshot {
  title: string;
  alt: string;
  width: number;
  height: number;
  /** served image; missing when the wiki could not be reached at build time or IMAGES=none */
  src?: string;
  /** the wiki file page of the original image */
  source?: string;
  /** the wiki article the screenshot comes from, at the cited revision */
  credit?: { page: string; author?: string; href: string };
  community?: boolean;
  notes: GuideName[][];
}

export interface GuideArticle {
  id: string;
  title: string;
  summary: string;
  sections: { title: string; items: GuideName[][]; screenshots?: GuideScreenshot[] }[];
  sources: { title: string; label: string; revid: number; date: string; interactive?: boolean; author?: string }[];
  references?: { label: string; href: string }[];
  communityCredit?: string;
  officialAnnouncements?: boolean;
}

export interface GuideData {
  articles: GuideArticle[];
  keep: { name: GuideName; slot: string; fuse?: number }[];
  deepMist: { floors: string; stones: GuideName[] }[];
}
