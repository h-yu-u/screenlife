// 一部剧的设定：主角叫什么、桌面上有哪些软件、开机画面写什么。
// 全部来自仓库里的剧集清单（JSON），换一部剧只换清单和剧本，不改播放器代码。
// 清单里没写的字段用 DEFAULT_WORLD 补齐，所以新剧只需要写和默认不同的部分。

/** Windows whose names a show may change. The ids stay fixed; only the wording varies. */
export type AppId = "claude" | "oicq" | "notepad" | "bbs" | "browser";

export interface AppConfig {
  /** 剧本里用的名字，如「打开 MSN」「MSN 小美：在吗」。 */
  name: string;
  /** 桌面图标和开始菜单上的字。 */
  label: string;
  /** 窗口标题栏。 */
  title: string;
  /** false 时桌面和开始菜单里不出现，适合没有这个软件的剧。 */
  visible: boolean;
}

export interface World {
  /** 主角在聊天记录和论坛里显示的名字。 */
  hero: string;
  /** 没开演时任务栏的时钟。 */
  clock: string;
  os: { name: string; boot: string[]; starting: string };
  apps: {
    /** 会逐字回复的对话窗口：AI、日记、机器人都可以。 */
    claude: AppConfig & { speaker: string; greeting: string; status: string };
    oicq: AppConfig & { version: string };
    notepad: AppConfig;
    bbs: AppConfig & { url: string; heading: string; empty: string };
    browser: AppConfig & { url: string; heading: string; tagline: string; links: string[] };
  };
  recycleNote: string;
}

export interface ShowEpisode { slug: string; title: string; file: string }

export interface Show {
  id: string;
  series: string;
  world: World;
  episodes: ShowEpisode[];
}

const IE = "Microsoft Internet Explorer";

export const DEFAULT_WORLD: World = {
  hero: "我",
  clock: "2000-01-01 20:00",
  os: {
    name: "Windows 98",
    boot: [
      "Award Modular BIOS v4.51PG, An Energy Star Ally",
      "Pentium III 600MHz  Memory Test : 65536K OK",
      "",
      "Detecting IDE Primary Master ... ST320410A",
      "Detecting IDE Primary Slave ... None",
    ],
    starting: "Starting Windows 98...",
  },
  apps: {
    claude: { name: "克劳德", label: "Claude.exe", title: "Claude.exe", visible: true, speaker: "Claude", greeting: "", status: "离线运行" },
    oicq: { name: "OICQ", label: "OICQ", title: "OICQ", visible: true, version: "OICQ 2000" },
    notepad: { name: "记事本", label: "记事本", title: "未命名 - 记事本", visible: true },
    bbs: {
      name: "论坛", label: "论坛", title: `论坛 - ${IE}`, visible: true,
      url: "http://bbs.example.com", heading: "★ 论坛 ★", empty: "版面冷清，还没有新帖子。",
    },
    browser: {
      name: "浏览器", label: "Internet Explorer", title: `主页 - ${IE}`, visible: true,
      url: "http://www.example.com", heading: "主页", tagline: "", links: [],
    },
  },
  recycleNote: "",
};

/** 剧本指令自己要用的词，软件不能叫这些名字。 */
const RESERVED = new Set([
  "我", "发送", "旁白", "字幕", "帖子", "删帖", "推演", "头像", "上线", "下线", "风扇", "音效", "时间", "等待", "镜头", "全景", "打开", "关闭",
  "作品", "网页", "鼠标", "开始", "开始菜单", "发送按钮", "关闭按钮", "我的电脑", "回收站", "开机", "关机", "黑屏", "蓝屏", "重启", "清屏", "结束",
]);

export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Lays `over` on `base`, keeping the shape of `base`. A field that is unknown
 * or of the wrong type is reported and skipped, so one typo cannot blank the
 * desktop halfway through a recording.
 */
function overlay<T>(base: T, over: unknown, path: string, warnings: string[]): T {
  if (over === undefined) return base;
  if (Array.isArray(base)) {
    if (Array.isArray(over) && over.every((v) => typeof v === "string")) return over as T;
    warnings.push(`${path} 应该是一组文字`);
    return base;
  }
  if (isObject(base)) {
    if (!isObject(over)) {
      warnings.push(`${path} 的格式不对`);
      return base;
    }
    const out: Record<string, unknown> = { ...base };
    for (const [key, value] of Object.entries(over)) {
      const at = `${path}.${key}`;
      if (Object.hasOwn(base, key)) out[key] = overlay(base[key], value, at, warnings);
      else warnings.push(`${at} 不认识，已忽略`);
    }
    return out as T;
  }
  if (typeof over === typeof base) return over as T;
  warnings.push(`${path} 应该是${typeof base === "boolean" ? " true 或 false" : "文字"}`);
  return base;
}

/** Reads one manifest. Throws when there is nothing playable in it. */
export function readShow(id: string, manifest: unknown): { show: Show; warnings: string[] } {
  if (!isObject(manifest)) throw new Error(`${id} 的剧集清单格式不对。`);
  const warnings: string[] = [];
  const episodes: ShowEpisode[] = [];
  const seen = new Set<string>();
  for (const [i, ep] of (Array.isArray(manifest.episodes) ? manifest.episodes : []).entries()) {
    if (!isObject(ep) || typeof ep.slug !== "string" || typeof ep.title !== "string" || typeof ep.file !== "string") {
      throw new Error(`${id} 的第 ${i + 1} 集缺少 slug、title 或 file。`);
    }
    if (seen.has(ep.slug)) throw new Error(`${id} 里有两集的 slug 都是 ${ep.slug}。`);
    seen.add(ep.slug);
    episodes.push({ slug: ep.slug, title: ep.title, file: ep.file });
  }
  if (episodes.length === 0) throw new Error(`${id} 的清单里没有剧集。`);
  const world = overlay(DEFAULT_WORLD, manifest.world, "world", warnings);
  // 只改了 name 时，图标和标题栏跟着改，免得「MSN」的窗口还写着 OICQ。
  const given = isObject(manifest.world) && isObject(manifest.world.apps) ? manifest.world.apps : {};
  for (const [id, app] of Object.entries(world.apps)) {
    const over = given[id];
    if (!isObject(over) || typeof over.name !== "string") continue;
    if (over.label === undefined) app.label = app.name;
    if (over.title === undefined) app.title = app.name;
    if ("speaker" in app && over.speaker === undefined) app.speaker = app.name;
    if ("version" in app && over.version === undefined) app.version = app.name;
  }
  const names = new Map<string, string>();
  for (const [app, { name }] of Object.entries(world.apps)) {
    const key = name.trim().toLowerCase();
    if (!key || /[\s:：]/.test(name.trim())) throw new Error(`world.apps.${app}.name 不能为空，也不能有空格或冒号。`);
    if (RESERVED.has(key)) throw new Error(`world.apps.${app}.name 不能叫「${name}」，这是剧本指令用的词。`);
    const other = names.get(key);
    if (other) throw new Error(`world.apps 里 ${other} 和 ${app} 都叫「${name}」，剧本会分不清。`);
    names.set(key, app);
  }
  return {
    show: { id, series: typeof manifest.series === "string" ? manifest.series : id, world, episodes },
    warnings,
  };
}
