// 独立版数据层：剧集清单和剧本来自仓库文件，网页里改过的剧集存在浏览器 localStorage，
// 同步直接拉 GitHub 仓库。接口形状和 Muse Space 版的服务端 actions 保持一致，App.tsx 两边共用。
import { isObject, readShow, type Show } from "./show";

export interface SavedEpisode {
  slug: string;
  title: string;
  script: string;
  updated_at: string;
}

export interface EpisodeText { slug: string; title: string; script: string }

export interface LoadedShow {
  show: Show;
  /** Path of the manifest in the repo, and its folder ("" or ending in "/"). */
  manifest: string;
  dir: string;
  episodes: EpisodeText[];
  /** Recorded narration, by the exact text of the line. */
  voices: Record<string, VoiceClip>;
}

export interface VoiceClip { url: string; secs: number }

const REPO_RAW = "https://raw.githubusercontent.com/h-yu-u/screenlife/main";
const SYNCED_KEY = "screenlife-player-synced";
const MAX_SCRIPT = 60000;

/** The first show was saved before the player knew about shows; its key must not change. */
const storageKey = (show: string) =>
  show === "claude2000" ? "screenlife-player-episodes" : `screenlife-player-episodes:${show}`;

/* ---------------- repo files ---------------- */

/** Repo files bundled at build time (hot-reloaded by npm run dev), keyed by repo path. */
const bundled = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>(
      ["../../shows.json", "../../episodes.json", "../../scripts/*.txt", "../../shows/**/*.{json,txt}"],
      { query: "?raw", import: "default", eager: true },
    ),
  ).map(([path, text]) => [path.replace("../../", ""), text]),
);

/** Narration recordings bundled the same way, as URLs. */
const bundledAudio = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>(["../../voice/*.mp3", "../../shows/**/voice/*.mp3"], { query: "?url", import: "default", eager: true }),
  ).map(([path, url]) => [path.replace("../../", ""), url]),
);

const repoUrl = (path: string) => `${REPO_RAW}/${path.split("/").map(encodeURIComponent).join("/")}`;

type Files = Record<string, string>;

function parseJson(path: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${path} 不是合法的 JSON，先检查它。`);
  }
}

function readIndex(text: string): { id: string; manifest: string }[] {
  const index = parseJson("shows.json", text);
  const list = isObject(index) && Array.isArray(index.shows) ? index.shows : [];
  const seen = new Set<string>();
  return list.map((entry: unknown, i) => {
    if (!isObject(entry) || typeof entry.id !== "string" || !entry.id || typeof entry.manifest !== "string") {
      throw new Error(`shows.json 的第 ${i + 1} 部剧缺少 id 或 manifest。`);
    }
    if (seen.has(entry.id)) throw new Error(`shows.json 里有两部剧的 id 都是 ${entry.id}。`);
    seen.add(entry.id);
    return { id: entry.id, manifest: entry.manifest };
  });
}

const dirOf = (path: string) => path.replace(/[^/]*$/, "");

/** Optional list of recorded narration, next to the manifest. */
const voiceIndexOf = (manifest: string) => `${dirOf(manifest)}voice/voice.json`;

function readVoices(manifest: string, files: Files): Record<string, VoiceClip> {
  const path = voiceIndexOf(manifest);
  const text = files[path];
  if (!text) return {};
  const index = parseJson(path, text);
  const lines = isObject(index) && isObject(index.lines) ? index.lines : {};
  const voices: Record<string, VoiceClip> = {};
  for (const [line, clip] of Object.entries(lines)) {
    if (!isObject(clip) || typeof clip.file !== "string" || typeof clip.secs !== "number") continue;
    const file = dirOf(path) + clip.file;
    voices[line] = { url: bundledAudio[file] ?? repoUrl(file), secs: clip.secs };
  }
  return voices;
}

/** Builds a show from its files; throws, naming the file, when one is missing or broken. */
function buildShow(id: string, manifest: string, files: Files): { loaded: LoadedShow; warnings: string[] } {
  const need = (path: string): string => {
    const text = files[path];
    if (text === undefined) throw new Error(`找不到 ${path}。`);
    return text;
  };
  const { show, warnings } = readShow(id, parseJson(manifest, need(manifest)));
  const dir = dirOf(manifest);
  const episodes = show.episodes.map(({ slug, title, file }) => {
    const script = need(dir + file).replace(/\r\n/g, "\n").replace(/\n$/, "");
    if (script.length > MAX_SCRIPT) throw new Error(`${dir + file} 太长了，最多 ${MAX_SCRIPT} 字。`);
    return { slug, title, script };
  });
  return { loaded: { show, manifest, dir, episodes, voices: readVoices(manifest, files) }, warnings };
}

/** Bundled files under a show's folder, as one string, to tell whether a git pull changed them. */
function fingerprint(manifest: string): string {
  let h = 2166136261;
  const files = [manifest, voiceIndexOf(manifest)];
  try {
    files.push(...readShow("", JSON.parse(bundled[manifest] ?? "")).show.episodes.map((e) => dirOf(manifest) + e.file));
  } catch { /* not bundled, or broken: the manifest text alone decides */ }
  for (const ch of files.map((f) => bundled[f] ?? "").join("\0")) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 16777619);
  return String(h >>> 0);
}

/* ---------------- browser storage ---------------- */

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function load(show: string): SavedEpisode[] {
  const rows = read(storageKey(show));
  if (!Array.isArray(rows)) return [];
  return rows.filter(
    (r: unknown): r is SavedEpisode =>
      isObject(r) && typeof r.slug === "string" && typeof r.title === "string" && typeof r.script === "string",
  );
}

function store(show: string, rows: SavedEpisode[]): void {
  localStorage.setItem(storageKey(show), JSON.stringify(rows));
}

interface SyncedShow { id: string; manifest: string; files: Files; base: string }

/**
 * Shows pulled by the last sync. One whose local files have changed since
 * (a git pull, or an edit) is dropped, so stale copies never hide newer files.
 */
function loadSynced(): SyncedShow[] {
  const rows = read(SYNCED_KEY);
  if (!Array.isArray(rows)) return [];
  return rows.filter(
    (r: unknown): r is SyncedShow =>
      isObject(r) && typeof r.id === "string" && typeof r.manifest === "string" && isObject(r.files) &&
      r.base === fingerprint(r.manifest),
  );
}

/* ---------------- api ---------------- */

export const api = {
  /** Every playable show. One broken show is reported in `problems` and does not hide the rest. */
  async listShows(_args?: Record<string, never>): Promise<{ shows: LoadedShow[]; problems: string[] }> {
    const problems: string[] = [];
    let index: { id: string; manifest: string }[] = [];
    try {
      index = readIndex(bundled["shows.json"] ?? "");
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e));
    }
    const synced = loadSynced();
    const entries = [...index, ...synced.filter((s) => !index.some((i) => i.id === s.id))];
    const shows: LoadedShow[] = [];
    for (const { id, manifest } of entries) {
      try {
        const pulled = synced.find((s) => s.id === id);
        const { loaded, warnings } = buildShow(id, pulled?.manifest ?? manifest, pulled?.files ?? bundled);
        shows.push(loaded);
        problems.push(...warnings.map((w) => `《${loaded.show.series}》的设定：${w}`));
      } catch (e) {
        problems.push(`${id} 没加载：${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return { shows, problems };
  },

  async listEpisodes(args: { show: string }): Promise<{ episodes: SavedEpisode[] }> {
    return { episodes: load(args.show) };
  },

  async saveEpisode(args: { show: string; slug: string; title: string; script: string }): Promise<{ episode: SavedEpisode }> {
    const title = args.title.trim();
    if (!title) throw new Error("标题不能为空");
    if (title.length > 60) throw new Error("标题太长了，最多 60 字");
    if (args.script.length > MAX_SCRIPT) throw new Error(`剧本太长了，最多 ${MAX_SCRIPT} 字`);
    const row: SavedEpisode = {
      slug: args.slug,
      title,
      script: args.script,
      updated_at: new Date().toISOString(),
    };
    const rows = load(args.show);
    const i = rows.findIndex((r) => r.slug === args.slug);
    if (i >= 0) rows[i] = row;
    else rows.push(row);
    store(args.show, rows);
    return { episode: row };
  },

  async deleteEpisode(args: { show: string; slug: string }): Promise<{ ok: boolean }> {
    store(args.show, load(args.show).filter((r) => r.slug !== args.slug));
    return { ok: true };
  },

  /** Pulls every show from the repo. Nothing is stored unless all of them arrive intact. */
  async syncFromGithub(_args?: Record<string, never>): Promise<{ shows: LoadedShow[] }> {
    const fetchText = async (path: string, optional = false): Promise<string> => {
      let res: Response;
      try {
        res = await fetch(repoUrl(path), { cache: "no-store" });
      } catch {
        throw new Error(`没拉到 ${path}，检查网络后再试。原来的剧本没动。`);
      }
      if (optional && res.status === 404) return "";
      if (!res.ok) throw new Error(`没拉到 ${path}（${res.status}），同步已取消，原来的剧本没动。`);
      return res.text();
    };
    const index = readIndex(await fetchText("shows.json"));
    if (index.length === 0) throw new Error("shows.json 里没有剧，同步已取消。");

    const pulled = await Promise.all(index.map(async ({ id, manifest }) => {
      const files: Files = { [manifest]: await fetchText(manifest) };
      const { show } = readShow(id, parseJson(manifest, files[manifest] ?? ""));
      const paths = show.episodes.map((ep) => dirOf(manifest) + ep.file);
      const texts = await Promise.all(paths.map((path) => fetchText(path)));
      paths.forEach((path, i) => { files[path] = texts[i] ?? ""; });
      files[voiceIndexOf(manifest)] = await fetchText(voiceIndexOf(manifest), true);
      return { loaded: buildShow(id, manifest, files).loaded, synced: { id, manifest, files, base: fingerprint(manifest) } };
    }));

    localStorage.setItem(SYNCED_KEY, JSON.stringify(pulled.map((p) => p.synced)));
    for (const { loaded } of pulled) {
      const slugs = new Set(loaded.episodes.map((e) => e.slug));
      store(loaded.show.id, load(loaded.show.id).filter((r) => !slugs.has(r.slug)));
    }
    return { shows: pulled.map((p) => p.loaded) };
  },
};
