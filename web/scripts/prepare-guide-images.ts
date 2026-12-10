/**
 * Build-time guide screenshot step. Game imagery is never committed: the screenshots that
 * translate/manual/guides.json cites (`wikiFile`) are downloaded from their BWIKI file pages.
 *
 *   MediaWiki API prop=imageinfo -> original file (sha1 checked) -> WebP, same size
 *   cache:  data/raw/guides/images/<guide>/<file> + index.json (git-ignored; a rebuild does not hit the wiki)
 *   output: web/public/guide-images/<guide>/<file> (git-ignored, rebuilt from the cache on every build)
 *   Community screenshots can be placed in the same cache for copying without a network request.
 *
 * The wiki cannot be reached -> a warning, and the guide shows the caption, the credit and the wiki link
 * without the image. IMAGES=none -> no screenshots at all.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

type J = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const WEB = path.resolve(import.meta.dirname, "..");
const ROOT = path.resolve(WEB, "..");
const API = "https://wiki.biligame.com/bookofyog/api.php";
const USER_AGENT = "yog-guide-build/1.0 (personal non-commercial offline reference)";
const CACHE = path.join(ROOT, "data", "raw", "guides", "images");
const INDEX = path.join(CACHE, "index.json");
const OUT = path.join(WEB, "public", "guide-images");
const TIMEOUT_MS = 30_000;
const mode = (process.env.IMAGES ?? "icons").toLowerCase();

interface Shot { guide: string; file: string; wikiFile?: string; width: number; height: number }

const guides: J = JSON.parse(fs.readFileSync(path.join(ROOT, "translate", "manual", "guides.json"), "utf8"));
const shots: Shot[] = guides.guides.flatMap((g: J) => g.sections.flatMap((s: J) =>
  (s.screenshots ?? []).map((x: J) => ({ guide: g.id, file: x.file, wikiFile: x.wikiFile, width: x.width, height: x.height }))));
const cached = (s: Shot) => path.join(CACHE, s.guide, s.file);
const key = (s: Shot) => `${s.guide}/${s.file}`;

async function get(url: string): Promise<Response> {
  const r = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (r.status === 567) throw new Error("wiki rate limit (HTTP 567), try later");
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return r;
}

/** File title (without the 文件: prefix) -> current imageinfo. */
async function imageInfo(files: string[]): Promise<Map<string, J>> {
  const out = new Map<string, J>();
  for (let i = 0; i < files.length; i += 50) {
    const part = files.slice(i, i + 50);
    const q = new URLSearchParams({
      action: "query", format: "json", formatversion: "2", prop: "imageinfo",
      iiprop: "url|size|sha1|timestamp", titles: part.map((f) => `文件:${f}`).join("|"),
    });
    const data: J = await (await get(`${API}?${q}`)).json();
    const back = new Map<string, string>((data.query?.normalized ?? []).map((n: J) => [n.to, n.from]));
    for (const page of data.query?.pages ?? []) {
      const title: string = back.get(page.title) ?? page.title;
      if (page.imageinfo?.[0]) out.set(title.replace(/^(文件|File):/, ""), page.imageinfo[0]);
    }
  }
  return out;
}

fs.rmSync(OUT, { recursive: true, force: true });
if (mode === "none") {
  console.log("guide screenshots: none (IMAGES=none)");
  process.exit(0);
}

const index: Record<string, J> = fs.existsSync(INDEX) ? JSON.parse(fs.readFileSync(INDEX, "utf8")) : {};
const todo = shots.filter((s): s is Shot & { wikiFile: string } => Boolean(s.wikiFile) && !fs.existsSync(cached(s)));
const alreadyCached = shots.filter((s) => fs.existsSync(cached(s))).length;
const failed: string[] = [];
if (todo.length) {
  let info = new Map<string, J>();
  try {
    info = await imageInfo([...new Set(todo.map((s) => s.wikiFile))]);
  } catch (e) {
    console.warn(`guide screenshots: wiki not reachable (${(e as Error).message})`);
  }
  const sharp = info.size ? (await import("sharp")).default : undefined;
  for (const s of todo) {
    const ii = info.get(s.wikiFile);
    try {
      if (!ii || !sharp) throw new Error("no image info");
      const buf = Buffer.from(await (await get(ii.url)).arrayBuffer());
      const sha1 = crypto.createHash("sha1").update(buf).digest("hex");
      if (sha1 !== ii.sha1) throw new Error(`sha1 ${sha1} differs from the wiki's ${ii.sha1}`);
      const meta = await sharp(buf).metadata();
      if (meta.width !== s.width || meta.height !== s.height) {
        console.warn(`guide screenshots: ${s.wikiFile} is ${meta.width}x${meta.height}, guides.json says ${s.width}x${s.height}`);
      }
      fs.mkdirSync(path.dirname(cached(s)), { recursive: true });
      await sharp(buf).webp({ quality: 80 }).toFile(cached(s) + ".tmp");
      fs.renameSync(cached(s) + ".tmp", cached(s));
      index[key(s)] = {
        wikiFile: s.wikiFile, url: ii.url, sha1: ii.sha1, uploaded: ii.timestamp,
        width: meta.width, height: meta.height, fetched_at: new Date().toISOString(),
      };
    } catch (e) {
      failed.push(s.wikiFile);
      if (info.size) console.warn(`guide screenshots: ${s.wikiFile} not downloaded (${(e as Error).message})`);
    }
  }
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(INDEX, JSON.stringify(index, null, 1) + "\n");
}

let copied = 0;
for (const s of shots) {
  if (!fs.existsSync(cached(s))) continue;
  fs.mkdirSync(path.join(OUT, s.guide), { recursive: true });
  fs.copyFileSync(cached(s), path.join(OUT, s.guide, s.file));
  copied++;
}
console.log(
  `guide screenshots: ${copied}/${shots.length} (downloaded ${todo.length - failed.length}, cached ${alreadyCached})` +
    (failed.length ? ` — not available, shown without the image: ${failed.join(", ")}` : ""),
);
