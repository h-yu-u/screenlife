// 独立版数据层：保存的剧集放在浏览器 localStorage，同步直接拉 GitHub 仓库。
// 接口形状和 Muse Space 版的服务端 actions 保持一致，App.tsx 两边共用。

export interface SavedEpisode {
  slug: string;
  title: string;
  script: string;
  updated_at: string;
}

const STORAGE_KEY = "screenlife-player-episodes";
const REPO_RAW = "https://raw.githubusercontent.com/h-yu-u/screenlife/main";

function load(): SavedEpisode[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is SavedEpisode =>
        typeof r === "object" && r !== null &&
        typeof (r as SavedEpisode).slug === "string" &&
        typeof (r as SavedEpisode).title === "string" &&
        typeof (r as SavedEpisode).script === "string",
    );
  } catch {
    return [];
  }
}

function store(rows: SavedEpisode[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(rows));
}

export const api = {
  async listEpisodes(_args?: Record<string, never>): Promise<{ episodes: SavedEpisode[] }> {
    return { episodes: load() };
  },

  async saveEpisode(args: { slug: string; title: string; script: string }): Promise<{ episode: SavedEpisode }> {
    const title = args.title.trim();
    if (!title) throw new Error("标题不能为空");
    if (title.length > 60) throw new Error("标题太长了，最多 60 字");
    if (args.script.length > 60000) throw new Error("剧本太长了，最多 60000 字");
    const row: SavedEpisode = {
      slug: args.slug,
      title,
      script: args.script,
      updated_at: new Date().toISOString(),
    };
    const rows = load();
    const i = rows.findIndex((r) => r.slug === args.slug);
    if (i >= 0) rows[i] = row;
    else rows.push(row);
    store(rows);
    return { episode: row };
  },

  async deleteEpisode(args: { slug: string }): Promise<{ ok: boolean }> {
    store(load().filter((r) => r.slug !== args.slug));
    return { ok: true };
  },

  async syncFromGithub(_args?: Record<string, never>): Promise<{ episodes: { slug: string; title: string; script: string }[] }> {
    const fetchText = async (path: string): Promise<string | null> => {
      try {
        const res = await fetch(`${REPO_RAW}/${path}`, { cache: "no-store" });
        return res.ok ? await res.text() : null;
      } catch {
        return null;
      }
    };
    const manifestText = await fetchText("episodes.json");
    if (manifestText === null) {
      throw new Error("没拉到 GitHub 仓库的 episodes.json，检查网络后再试。");
    }
    let manifest: { episodes?: { slug: string; title: string; file: string }[] };
    try {
      manifest = JSON.parse(manifestText) as typeof manifest;
    } catch {
      throw new Error("GitHub 仓库的 episodes.json 格式不对，先检查它再同步。");
    }
    const list = manifest.episodes ?? [];
    if (list.length === 0) throw new Error("episodes.json 里没有剧集，同步已取消。");

    const texts = await Promise.all(list.map((ep) => fetchText(ep.file)));
    const pulled: { slug: string; title: string; script: string }[] = [];
    list.forEach((ep, i) => {
      const text = texts[i];
      if (text === null || text === undefined) {
        throw new Error(`没拉到 ${ep.file}，同步已取消，原来的剧本没动。`);
      }
      const script = text.replace(/\n$/, "");
      if (script.length > 60000) throw new Error(`${ep.file} 太长了，同步已取消。`);
      pulled.push({ slug: ep.slug, title: ep.title, script });
    });

    const rows = load();
    const now = new Date().toISOString();
    for (const ep of pulled) {
      const row: SavedEpisode = { ...ep, updated_at: now };
      const i = rows.findIndex((r) => r.slug === ep.slug);
      if (i >= 0) rows[i] = row;
      else rows.push(row);
    }
    store(rows);
    return { episodes: pulled };
  },
};
