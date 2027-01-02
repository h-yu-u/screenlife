// 剧本 DSL：每行一条指令，# 开头是注释。
//   开机 / 关机 / 蓝屏 / 重启 / 黑屏
//   等待 1.5                     停顿（秒）
//   打开 克劳德|OICQ|记事本|论坛|浏览器
//   关闭 克劳德|OICQ|记事本|论坛|浏览器
//   克劳德：台词                  Claude 在自己窗口里逐字回复
//   我：台词                      主角在 Claude 窗口里打字发送
//   OICQ 昵称：台词               对方发来消息（自动弹窗口 + 嘀嘀声）
//   发送：台词                    主角在 OICQ 里打字发送（论坛在最前面时改为回帖）
//   打开 OICQ 苏晴                切到和某人的聊天；每个联系人的记录各自独立
//   头像 苏晴 女生                指定头像：男生/女生/大叔/阿姨/神秘人，不写则按昵称自动生成
//   上线 老爸 / 下线 苏晴          头像变亮 / 变灰
//   风扇 小|大|关                 机箱风扇声，一直响到改档；黑屏、关机、演完自动停
//   旁白：台词                    底部抖音字幕条
//   旁白 同时：台词               边念边往下演，不等念完
//   记事本：内容                  在记事本里逐字打出（\n 换行）
//   记事本 代价.txt：内容         写进指定文件；打开 记事本 代价.txt 切到它
//   放进回收站 代价.txt|内容      回收站里多一个文件，鼠标双击 代价.txt 打开
//   打了又删：台词                在聊天框里打完又删掉，不发出去
//   推演 标题|项目=61%|项目       克劳德算东西的画面，数字滚动后逐条出结果
//   帖子 标题|正文 停留=1         论坛里出现一个新帖，停留秒数可选
//   删帖 标题                    标题里有这几个字的帖子淡出消失；「删帖 全部」清空版面
//   打开网页 http://127.0.0.1:5173/ 标题=我的作品 停留=15
//                                在 IE 窗口里嵌入本地作品（只支持 127.0.0.1），
//                                停留 N 秒后自动关窗；写「等待点击」则停住，
//                                等你亲手操作完、点窗口右上角 × 再继续剧情；
//                                两个都不写则窗口留着、剧情继续，之后用「关闭网页」关
//   关闭网页                     关掉作品窗口
//   镜头 克劳德                  镜头平滑推近到该窗口（字跟着变大）
//   镜头 OICQ 1.6                推得更近，倍数 1.1–2.5 可选
//   镜头 全景                    拉回整个桌面（单独写「全景」也行）
//   黑屏卡 15:06                 黑屏大字时间卡，停留约1.6秒后回到桌面
//   黑屏卡 2001年4月26日|CIH发作 停留=2.5
//                                | 后面是小字副标题，停留秒数可选
//   鼠标移动 记事本              假鼠标滑到目标上（图标名/窗口名/开始/发送/关闭按钮）
//   鼠标点击 开始                滑过去并点一下，动作是真的（选中图标、弹开始菜单…）
//   鼠标双击 OICQ                双击打开图标
//   鼠标隐藏                     收起假鼠标
//   音效 嘀嘀|开机|拨号|错误|发送
//   时间 2000-09-03 21:47        设置任务栏时钟
//   清屏 / 结束
//
// 上面的「克劳德 / OICQ / 记事本 / 论坛 / 浏览器」是默认叫法。每部剧可以在清单的
// world.apps 里改名，改名后新旧两种写法都认，见 show.ts。

import { DEFAULT_WORLD, type AppId, type World } from "./show";

export type WinId = "claude" | "oicq" | "notepad" | "bbs" | "browser" | "work" | "computer" | "recycle";

/** Where the fake mouse can go: a window/icon id, or a fixed control. */
export type MouseTarget = WinId | "file" | "start" | "send" | "close";

export type AvatarLook = "boy" | "girl" | "man" | "woman" | "mystery";

const LOOK_NAMES: Record<string, AvatarLook> = {
  "男生": "boy",
  "女生": "girl",
  "大叔": "man",
  "阿姨": "woman",
  "神秘人": "mystery",
};

export type Step =
  | { kind: "boot" }
  | { kind: "shutdown" }
  | { kind: "black" }
  | { kind: "bsod" }
  | { kind: "restart" }
  | { kind: "wait"; secs: number }
  | { kind: "open"; win: WinId; peer?: string; file?: string }
  | { kind: "close"; win: WinId }
  | { kind: "claude"; text: string }
  | { kind: "me"; text: string }
  | { kind: "oicq"; peer: string; text: string }
  | { kind: "send"; text: string }
  | { kind: "erase"; text: string; staySecs: number }
  | { kind: "calc"; title: string; rows: { label: string; value: string }[] }
  | { kind: "presence"; peer: string; online: boolean }
  | { kind: "avatar"; peer: string; look: AvatarLook }
  | { kind: "fan"; level: "off" | "low" | "high" }
  // over: the script carries on while this line is still being spoken.
  | { kind: "caption"; text: string; over?: boolean }
  | { kind: "notepad"; text: string; file?: string }
  | { kind: "recycle"; file: string; text: string }
  | { kind: "bbs"; title: string; body: string; staySecs: number }
  | { kind: "unpost"; title: string } // "" takes every post down
  | { kind: "web"; url: string; title: string; staySecs: number | null; waitClick: boolean }
  | { kind: "camera"; win: WinId | null; scale: number | null }
  | { kind: "card"; title: string; sub: string; staySecs: number }
  | { kind: "mouse"; target: MouseTarget; mode: "move" | "click" | "double"; file?: string }
  | { kind: "mouseHide" }
  | { kind: "sound"; name: string }
  | { kind: "clock"; label: string }
  | { kind: "clear" }
  | { kind: "end" };

export interface ParseResult {
  steps: Step[];
  errors: { line: number; text: string }[];
}

const WIN_NAMES: Record<string, WinId> = {
  "克劳德": "claude",
  "claude": "claude",
  "oicq": "oicq",
  "记事本": "notepad",
  "论坛": "bbs",
  "bbs": "bbs",
  "浏览器": "browser",
  "ie": "browser",
  "作品": "work",
  "网页": "work",
  "我的电脑": "computer",
  "回收站": "recycle",
};

type Apps = World["apps"];

/** Built-in window names plus the ones this show uses; the show's own names win. */
function windowNames(apps: Apps): Record<string, WinId> {
  const names = { ...WIN_NAMES };
  for (const id of Object.keys(apps) as AppId[]) names[apps[id].name.trim().toLowerCase()] = id;
  return names;
}

const CONTROL_NAMES: Record<string, MouseTarget> = {
  "开始": "start",
  "开始菜单": "start",
  "发送": "send",
  "发送按钮": "send",
  "关闭按钮": "close",
  "关闭": "close",
  "叉": "close",
  "×": "close",
};

const RECYCLE_LINE = /^放进回收站\s+([^|]*[^|\s])\s*(?:\|(.*))?$/;

export function parseScript(source: string, apps: Apps = DEFAULT_WORLD.apps): ParseResult {
  const winNames = windowNames(apps);
  const mouseNames: Record<string, MouseTarget> = { ...winNames, ...CONTROL_NAMES };
  const winOf = (raw: string): WinId | null => winNames[raw.trim().toLowerCase()] ?? null;
  /** Regex alternation of every name that means this window, longest first. */
  const namesOf = (win: WinId) =>
    Object.keys(winNames)
      .filter((name) => winNames[name] === win)
      .sort((a, b) => b.length - a.length)
      .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|");
  const openChat = new RegExp(`^打开\\s*(?:${namesOf("oicq")})\\s+(.+)$`, "i");
  const claudeLine = new RegExp(`^(?:${namesOf("claude")})\\s*[:：]\\s*(.+)$`, "i");
  const chatLine = new RegExp(`^(?:${namesOf("oicq")})\\s+(.+?)\\s*[:：]\\s*(.+)$`, "i");
  const notepadLine = new RegExp(`^(?:${namesOf("notepad")})(?:\\s+([^:：]+?))?\\s*[:：]\\s*(.+)$`, "i");
  const openNote = new RegExp(`^打开\\s*(?:${namesOf("notepad")})\\s+(.+)$`, "i");
  const steps: Step[] = [];
  const errors: { line: number; text: string }[] = [];
  const lines = source.split("\n");
  // Files the fake mouse can point at, by lower-cased name.
  const binFiles = new Map<string, string>();
  for (const line of lines) {
    const name = line.trim().match(RECYCLE_LINE)?.[1];
    if (name) binFiles.set(name.toLowerCase(), name);
  }
  lines.forEach((rawLine, i) => {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) return;
    const fail = () => errors.push({ line: i + 1, text: rawLine.trim() });

    if (line === "开机") return void steps.push({ kind: "boot" });
    if (line === "关机") return void steps.push({ kind: "shutdown" });
    if (line === "黑屏") return void steps.push({ kind: "black" });
    if (line === "蓝屏") return void steps.push({ kind: "bsod" });
    if (line === "重启") return void steps.push({ kind: "restart" });
    if (line === "清屏") return void steps.push({ kind: "clear" });
    if (line === "结束") return void steps.push({ kind: "end" });

    let m = line.match(/^等待\s*([\d.]+)?$/);
    if (m) return void steps.push({ kind: "wait", secs: m[1] ? parseFloat(m[1]) : 1 });

    // 镜头 克劳德 [倍数] / 镜头 全景 / 全景
    if (line === "全景" || line === "拉回全景") {
      return void steps.push({ kind: "camera", win: null, scale: null });
    }
    m = line.match(/^(?:镜头|推镜|放大)\s+(\S+)(?:\s+([\d.]+)倍?)?$/);
    if (m) {
      const name = m[1] ?? "";
      if (name === "全景" || name === "恢复" || name === "拉回") {
        return void steps.push({ kind: "camera", win: null, scale: null });
      }
      const win = winOf(name);
      if (!win) return fail();
      const scale = m[2] ? Math.min(2.5, Math.max(1.1, parseFloat(m[2]))) : null;
      return void steps.push({ kind: "camera", win, scale });
    }

    // 黑屏卡 15:06 / 黑屏卡 2001年4月26日|副标题 停留=2.5
    m = line.match(/^(?:黑屏卡|时间卡|黑屏字幕)\s+(.+?)(?:\s+停留[=：]?([\d.]+)秒?)?$/);
    if (m) {
      const [title, ...rest] = (m[1] ?? "").split("|");
      const staySecs = m[2]
        ? Math.min(30, Math.max(0.4, parseFloat(m[2])))
        : Math.min(2.6, Math.max(1.4, 0.9 + (title ?? "").trim().length * 0.09));
      return void steps.push({
        kind: "card",
        title: (title ?? "").trim(),
        sub: rest.join("|").trim(),
        staySecs,
      });
    }

    // 鼠标移动/点击/双击 目标 / 鼠标隐藏
    if (line === "鼠标隐藏" || line === "鼠标消失" || line === "隐藏鼠标") {
      return void steps.push({ kind: "mouseHide" });
    }
    m = line.match(/^鼠标\s*(移动到|移动|移到|点击|单击|双击)?\s*(.+)$/);
    if (m) {
      const name = (m[2] ?? "").trim().toLowerCase();
      const file = binFiles.get(name);
      const target = mouseNames[name] ?? (file ? "file" : undefined);
      if (!target) return fail();
      const verb = m[1] ?? "移动";
      const mode = verb === "双击" ? "double" : verb === "点击" || verb === "单击" ? "click" : "move";
      return void steps.push({ kind: "mouse", target, mode, ...(target === "file" ? { file } : {}) });
    }

    // 打开网页 http://127.0.0.1:5173/ 标题=我的作品 停留=15 | 等待点击
    // 只支持 127.0.0.1（本机服务），其它地址一律报错行。
    m = line.match(/^(?:打开网页|打开作品|展示作品)\s+(\S+)(?:\s+(.+))?$/);
    if (m) {
      const rawUrl = m[1] ?? "";
      const urlMatch = rawUrl.match(/^(?:https?:\/\/)?127\.0\.0\.1(?::(\d{1,5}))?(\/\S*)?$/i);
      if (!urlMatch) return fail();
      const port = urlMatch[1] ? parseInt(urlMatch[1], 10) : null;
      if (port !== null && (port < 1 || port > 65535)) return fail();
      const url = `http://127.0.0.1${port ? `:${port}` : ""}${urlMatch[2] ?? "/"}`;
      let title = "我的作品";
      let staySecs: number | null = null;
      let waitClick = false;
      const opts = (m[2] ?? "").trim();
      if (opts) {
        for (const token of opts.split(/\s+/)) {
          const titleMatch = token.match(/^标题[=：](.+)$/);
          const stayMatch = token.match(/^停留[=：]?([\d.]+)秒?$/);
          if (titleMatch) title = (titleMatch[1] ?? title).slice(0, 40);
          else if (stayMatch) staySecs = Math.min(600, Math.max(0, parseFloat(stayMatch[1] ?? "0")));
          else if (token === "等待点击" || token === "等我操作" || token === "手动继续") waitClick = true;
          else return fail();
        }
      }
      if (waitClick && staySecs !== null) return fail();
      return void steps.push({ kind: "web", url, title, staySecs, waitClick });
    }

    // 打开 OICQ 苏晴：直接切到和她的聊天
    m = line.match(openChat);
    if (m) return void steps.push({ kind: "open", win: "oicq", peer: (m[1] ?? "").trim() });

    // 打开 记事本 代价.txt：切到这个文件
    m = line.match(openNote);
    if (m) return void steps.push({ kind: "open", win: "notepad", file: (m[1] ?? "").trim() });

    m = line.match(RECYCLE_LINE);
    if (m) return void steps.push({ kind: "recycle", file: m[1] ?? "", text: (m[2] ?? "").replace(/\\n/g, "\n") });

    // 上线 老爸 / 下线 苏晴：头像变亮 / 变灰
    m = line.match(/^(上线|下线)\s+(.+)$/);
    if (m) return void steps.push({ kind: "presence", peer: (m[2] ?? "").trim(), online: m[1] === "上线" });

    // 头像 苏晴 女生
    m = line.match(/^头像\s+(.+?)\s+(\S+)$/);
    if (m) {
      const look = LOOK_NAMES[m[2] ?? ""];
      if (!look) return fail();
      return void steps.push({ kind: "avatar", peer: m[1] ?? "", look });
    }

    m = line.match(/^风扇\s*(小|大|关)$/);
    if (m) return void steps.push({ kind: "fan", level: m[1] === "大" ? "high" : m[1] === "小" ? "low" : "off" });

    m = line.match(/^(打开|关闭)\s*(\S+)$/);
    if (m) {
      const win = winOf(m[2] ?? "");
      if (!win) return fail();
      return void steps.push({ kind: m[1] === "打开" ? "open" : "close", win });
    }

    m = line.match(claudeLine);
    if (m) return void steps.push({ kind: "claude", text: m[1] ?? "" });

    m = line.match(/^我\s*[:：]\s*(.+)$/);
    if (m) return void steps.push({ kind: "me", text: m[1] ?? "" });

    m = line.match(chatLine);
    if (m) return void steps.push({ kind: "oicq", peer: m[1] ?? "", text: m[2] ?? "" });

    m = line.match(/^发送\s*[:：]\s*(.+)$/);
    if (m) return void steps.push({ kind: "send", text: m[1] ?? "" });

    m = line.match(/^推演\s+(.+)$/);
    if (m) {
      const [title, ...rows] = (m[1] ?? "").split("|").map((part) => part.trim());
      return void steps.push({
        kind: "calc",
        title: (title ?? "").replace(/\\n/g, "\n"),
        rows: rows.filter(Boolean).map((row) => {
          const [label, value] = row.split(/[=＝]/);
          return { label: (label ?? "").trim(), value: (value ?? "").trim() };
        }),
      });
    }

    m = line.match(/^打了又删\s*[:：]\s*(.+?)(?:\s+停留[=：]?([\d.]+)秒?)?$/);
    if (m) {
      const staySecs = m[2] ? Math.min(30, Math.max(0.2, parseFloat(m[2]))) : PACE.secondThoughts;
      return void steps.push({ kind: "erase", text: (m[1] ?? "").replace(/\\n/g, "\n"), staySecs });
    }

    m = line.match(/^(?:旁白|字幕)(\s*同时)?\s*[:：]\s*(.+)$/);
    if (m) return void steps.push({ kind: "caption", text: m[2] ?? "", ...(m[1] ? { over: true } : {}) });

    m = line.match(notepadLine);
    if (m) return void steps.push({ kind: "notepad", text: (m[2] ?? "").replace(/\\n/g, "\n"), ...(m[1] ? { file: m[1] } : {}) });

    m = line.match(/^删帖\s+(.+)$/);
    if (m) return void steps.push({ kind: "unpost", title: m[1] === "全部" ? "" : m[1] ?? "" });

    m = line.match(/^帖子\s+(.+?)(?:\s+停留[=：]?([\d.]+)秒?)?$/);
    if (m) {
      const [title, ...rest] = (m[1] ?? "").split("|");
      const post = { title: (title ?? "").trim(), body: rest.join("|").trim() };
      const staySecs = m[2]
        ? Math.min(30, Math.max(0.2, parseFloat(m[2])))
        : Math.min(3.5, 1.2 + (post.title.length + post.body.length) * 0.045);
      return void steps.push({ kind: "bbs", ...post, staySecs });
    }

    m = line.match(/^音效\s*(\S+)$/);
    if (m) return void steps.push({ kind: "sound", name: m[1] ?? "" });

    m = line.match(/^时间\s+(.+)$/);
    if (m) return void steps.push({ kind: "clock", label: (m[1] ?? "").trim() });

    fail();
  });
  // A bare 打开 OICQ opens straight onto whoever speaks next, so the window
  // never flashes the previous contact's chat first.
  steps.forEach((step, i) => {
    if (step.kind !== "open" || step.win !== "oicq" || step.peer) return;
    const next = steps.slice(i + 1).find((s) => s.kind === "oicq" || s.kind === "send" || ((s.kind === "open" || s.kind === "close") && s.win === "oicq"));
    if (next?.kind === "oicq") step.peer = next.peer;
  });
  // Likewise a bare 打开 记事本 opens on the file written next.
  steps.forEach((step, i) => {
    if (step.kind !== "open" || step.win !== "notepad" || step.file) return;
    const next = steps.slice(i + 1).find((s) => s.kind === "notepad" || ((s.kind === "open" || s.kind === "close") && s.win === "notepad"));
    if (next?.kind === "notepad" && next.file) step.file = next.file;
  });
  return { steps, errors };
}

/** How long each beat lasts, in seconds at 1x speed. The player and the estimate below both read it. */
export const PACE = {
  breath: 0.5, // silence after a narration line
  open: 0.9,
  close: 0.5,
  camera: 1.3, // the push-in itself
  cameraSettle: 0.25,
  typeChar: 0.115,
  beforeSend: 0.5,
  afterSend: 1.1, // the other side needs a moment before answering
  message: (text: string) => 1.4 + text.length * 0.075,
  think: 1,
  claudeChar: 0.1,
  afterClaude: 0.9,
  secondThoughts: 1.2, // 打了又删: how long the text sits there before it is deleted
  eraseChar: 0.05,
  afterErase: 0.6,
  calcCount: 1.8, // 推演: the numbers racing up
  calcRow: 0.75, // each result coming in
  calcHold: 1.4,
  unpost: 1.4, // the fade, then a beat on what is left
};

/** How long a narration line stays up before the next step: at least until its recording ends. */
export function captionSecs(text: string, voiceSecs = 0): number {
  return Math.max(Math.min(2.8, Math.max(0.9, text.length * 0.085)), voiceSecs && voiceSecs + PACE.breath);
}

/** Rough runtime estimate in seconds at 1x speed. */
export function estimateSecs(steps: Step[], voiceSecs: (text: string) => number = () => 0): number {
  let total = 0;
  let zoomed: string | null = null; // the window the camera is on
  let spoken = 0; // when the 旁白 同时 line still being spoken ends
  for (const s of steps) {
    switch (s.kind) {
      case "boot": total += 2.6; break;
      case "restart": total += 2.2; break;
      case "bsod": total += 2.1; break;
      case "shutdown": total += 1.2; break;
      case "black": total += 0.5; break;
      case "wait": total += s.secs; break;
      case "claude": total += PACE.think + PACE.afterClaude + s.text.length * PACE.claudeChar; break;
      case "me": case "send": total += PACE.beforeSend + PACE.afterSend + s.text.length * PACE.typeChar; break;
      case "calc": total += PACE.calcCount + s.rows.length * PACE.calcRow + PACE.calcHold; break;
      case "erase": total += s.staySecs + PACE.afterErase + s.text.length * (PACE.typeChar + PACE.eraseChar); break;
      case "oicq": total += PACE.message(s.text); break;
      case "caption": {
        const ends = Math.max(total, spoken) + captionSecs(s.text, voiceSecs(s.text));
        total = s.over ? Math.max(total, spoken) : ends;
        spoken = ends;
        break;
      }
      case "notepad": total += 0.5 + s.text.length * 0.065; break;
      case "bbs": total += s.staySecs; break;
      case "unpost": total += PACE.unpost; break;
      case "web": total += 1.2 + (s.waitClick ? 10 : (s.staySecs ?? 0)); break;
      case "camera":
        total += PACE.camera + PACE.cameraSettle;
        zoomed = s.win;
        break;
      case "card": total += s.staySecs + 0.45; break;
      case "mouse": total += s.mode === "move" ? 1.1 : s.mode === "click" ? 1.35 : 1.6; break;
      case "mouseHide": total += 0.2; break;
      case "open":
        total += zoomed && zoomed !== s.win ? PACE.camera + PACE.cameraSettle : PACE.open;
        zoomed &&= s.win;
        break;
      case "close": total += PACE.close; break;
      case "sound": total += s.name === "拨号" ? 2.7 : 0.5; break;
      case "clock": total += 0.12; break;
      case "presence": total += 0.5; break;
      case "fan": total += 0.1; break;
      case "clear": total += 0.3; break;
      case "end": total += 0.4; break;
    }
  }
  return total;
}

const DSL_HELP = `每行一条指令，# 开头是注释
状态栏会显示预计时长（1x 速度）
写剧本的钩子套路：
开头 3 秒先抛结果或冲突，再倒回讲经过，如
  黑屏 / 旁白：它说能预知未来，然后它蓝屏了。
结尾卡在新消息、未解问题或一句反转上，别把话说完，如
  音效 嘀嘀 / OICQ 陌生人：你也是从2026年回来的吧？

开机 / 关机 / 蓝屏 / 重启 / 黑屏
等待 1.5            停顿几秒
打开 克劳德          也可以是 OICQ / 记事本 / 论坛 / 浏览器
关闭 OICQ
克劳德：台词         它在自己窗口逐字回复
我：台词             你在 Claude 窗口打字
OICQ 老爸：台词      对方发消息，自动弹窗口+嘀嘀声
发送：台词           你在 OICQ 里打字发送；
                     论坛窗口在最前面时，改为在论坛回帖
打了又删：台词       在最前面的聊天框里打字，停一下再全部删掉，
                     不发出去，\\n 换行
                     末尾可以写 停留=3，让字多留一会儿
推演 已推演 1048576 种可能|劝她别出门=3%|有人陪着=61%
                     克劳德算东西的画面：标题里四位以上的数字
                     飞快滚上去，再逐条亮出结果；= 后面是数值，
                     百分比会画成长条，不写 = 就打勾
                     标题里可以用 \\n 换行
每个联系人的聊天记录各自独立；「发送」发给当前窗口里的人
打开 OICQ 苏晴       切到和她的聊天，再「发送」就是发给她
头像 苏晴 女生       指定头像：男生/女生/大叔/阿姨/神秘人，
                     不写就按昵称自动生成一个固定的
上线 老爸            头像变亮
下线 苏晴            头像变灰
风扇 小              机箱风扇声：小 / 大 / 关，一直响到改档，
                     黑屏、关机、演完会自动停
旁白：台词           底部抖音字幕条，黑屏/蓝屏时也显示，
                     下一句对话开始后自动淡出；
                     有配音时会念出来
旁白 同时：台词      边念边往下演，不等念完；
                     念完之前不会开始下一句旁白
记事本：内容         在记事本逐字打出，\\n 换行，
                     每条指令之间自动空一行
记事本 代价.txt：内容  写进指定的文件，每个文件各自独立；
                     不写文件名就接着写当前打开的文件
打开 记事本 代价.txt  切到这个文件
放进回收站 代价.txt|内容
                     回收站图标变满，里面多一个能打开的文件；
                     「打开 / 关闭 / 镜头 回收站」也能用
鼠标双击 代价.txt    在回收站里双击打开这个文件
帖子 标题|正文       论坛里出现新帖，末尾可以写 停留=1，
                     不写按字数自动停 1.2–3.5 秒
删帖 寻人            标题里有这几个字的帖子淡出消失，
                     「删帖 全部」清空版面
打开网页 http://127.0.0.1:5173/ 标题=我的作品 停留=15
                     在 IE 窗口里展示你本地跑的网页/游戏，
                     停留 15 秒后自动关窗、剧情继续
打开网页 127.0.0.1:3000/snake 标题=贪吃蛇 等待点击
                     剧情停住，你在窗口里亲手玩，
                     玩完点窗口右上角 ×，剧情接着走
打开网页 http://127.0.0.1:5173/
                     窗口留着、剧情继续，之后写「关闭网页」关掉
关闭网页
                     只支持 127.0.0.1：先在本机把服务跑起来，
                     再在同一台电脑的 Chrome 里打开本页录制
                     （手机上打开时，127.0.0.1 指的是手机自己）
镜头 克劳德          镜头平滑推近到该窗口，字跟着变大
镜头 OICQ 1.6        推得更近（倍数 1.1–2.5，可选）
镜头 全景            拉回整个桌面（单独写「全景」也行）
                     推近后剧情照常演，旁白字幕不受影响；
                     打开别的窗口时，镜头会自己跟过去；
                     适合关键台词、陌生人消息这种高潮处
黑屏卡 15:06         黑屏大字时间卡，停一会儿回到桌面
黑屏卡 2001年4月26日|CIH 病毒发作 停留=2.5
                     | 后面是小字副标题，停留秒数可选，
                     不写按字数自动停 1.4–2.6 秒
鼠标移动 记事本      假鼠标滑过去。目标可以是图标名、
                     窗口名、开始、发送、关闭按钮
鼠标点击 开始        滑过去点一下，动作是真的：
                     点图标会被选中，点开始弹菜单，
                     点关闭按钮真的关掉最前面的窗口
鼠标双击 OICQ        双击打开图标（窗口已开则放大/还原）
鼠标隐藏             收起假鼠标（它在时真鼠标会藏起来）
音效 嘀嘀            嘀嘀 / 开机 / 拨号 / 错误 / 发送
时间 2000-09-03 21:47   任务栏时钟
清屏 / 结束`;

/** Rewrites text that uses the default window names into this show's names. */
export function inShowWords(text: string, apps: Apps): string {
  const swap = new Map((Object.keys(apps) as AppId[]).map((id) => [DEFAULT_WORLD.apps[id].name, apps[id].name]));
  return text.replace(new RegExp([...swap.keys()].join("|"), "g"), (name) => swap.get(name) ?? name);
}

export const dslHelp = (apps: Apps): string => inShowWords(DSL_HELP, apps);
