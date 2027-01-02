// 仿 2000 桌面播放器（独立版）：与 Muse 里的「仿 2000 桌面」Space 是同一套界面。
// 区别只在数据层——这里保存的剧集存在浏览器 localStorage，同步按钮直接拉
// GitHub 仓库 h-yu-u/screenlife；Space 版则走它自己的服务端存储。
// 这个文件不写任何一部剧的人名、软件名和剧情，那些都来自剧集清单（见 show.ts）。
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { api, type LoadedShow } from "./api";
import { useMutation, useQuery, useQueryClient } from "./query";
import { CalcPanel, type Calc } from "./CalcPanel";
import { PACE, captionSecs, dslHelp, estimateSecs, inShowWords, parseScript, type AvatarLook, type Step, type WinId } from "./script";
import type { World } from "./show";
import {
  loadVoices, playNamed, playVoice, setFan, setMuted, setSoundPaused, setVoiceRate, sfx, stopVoice, unlockAudio,
} from "./sound";

// 输入上限，与保存校验保持一致（标题 60 字、剧本 60000 字）。
const FIELDS = {
  saveEpisode: {
    title: { maxLength: 60, required: true },
    script: { maxLength: 60000 },
  },
};

/* ---------------- stage state ---------------- */

interface Msg { id: number; from: string; text: string; mine: boolean; at: string; peer?: string; calc?: Calc }
interface Post { id: number; title: string; body: string; mine?: boolean; leaving?: boolean }
interface WorkState { url: string; title: string; seq: number; loaded: boolean; waiting: boolean }
type Phase = "off" | "booting" | "desktop" | "bsod" | "black";
/** Camera push-in on one window; scale null = auto-fit. */
interface CameraState { win: string; scale: number | null; seq: number }
/** Full-screen black title/time card overlay. */
interface CardState { title: string; sub: string; seq: number; leaving: boolean }
/** Scripted fake mouse. target is resolved by the player before it moves. */
interface CursorTarget { type: "icon" | "file" | "win" | "start" | "send" | "close"; win: string }
interface CursorState {
  visible: boolean;
  target: CursorTarget | null;
  mode: "move" | "click" | "double";
  seq: number;
  pressed: boolean;
  actionSeq: number;
}

interface StageState {
  phase: Phase;
  open: string[];
  minimized: string[];
  claudeMsgs: Msg[];
  /** Every OICQ message; each belongs to one contact's chat (Msg.peer). */
  oicqMsgs: Msg[];
  /** Contact whose chat the OICQ window is showing. */
  oicqPeer: string;
  /** Contacts whose avatar is currently grey. */
  oicqOffline: string[];
  /** Looks the script assigned with 头像. */
  oicqLooks: Record<string, AvatarLook>;
  /** Notepad files by name; "" is the unnamed one. */
  notes: Record<string, string>;
  /** File the notepad window is showing. */
  noteFile: string;
  /** Files the script put in the recycle bin. */
  bin: { name: string; text: string }[];
  posts: Post[];
  caption: string;
  captionSeq: number;
  captionLeaving: boolean;
  draft: string;
  draftTarget: "claude" | "oicq" | "bbs" | null;
  thinking: boolean;
  clock: string;
  work: WorkState | null;
  camera: CameraState | null;
  card: CardState | null;
  cursor: CursorState;
}

const clockTimeOf = (clock: string): string => clock.split(" ").pop() ?? clock;

const hasGreeting = (world: World): boolean => world.apps.claude.visible && world.apps.claude.greeting !== "";

const idleStage = (world: World): StageState => ({
  phase: "desktop",
  open: hasGreeting(world) ? ["claude"] : [],
  minimized: [],
  claudeMsgs: hasGreeting(world)
    ? [{ id: 0, from: world.apps.claude.speaker, text: world.apps.claude.greeting, mine: false, at: clockTimeOf(world.clock) }]
    : [],
  oicqMsgs: [],
  oicqPeer: "",
  oicqOffline: [],
  oicqLooks: {},
  notes: {},
  noteFile: "",
  bin: [],
  posts: [],
  caption: "",
  captionSeq: 0,
  captionLeaving: false,
  draft: "",
  draftTarget: null,
  thinking: false,
  clock: world.clock,
  work: null,
  camera: null,
  card: null,
  cursor: { visible: false, target: null, mode: "move", seq: 0, pressed: false, actionSeq: 0 },
});

const blankStage = (world: World): StageState => ({ ...idleStage(world), open: [], claudeMsgs: [] });


/** Brings a window to the front, opening or un-minimizing it if needed. */
const raise = (s: StageState, win: string): StageState => ({
  ...s,
  open: [...s.open.filter((w) => w !== win), win],
  minimized: s.minimized.filter((w) => w !== win),
});

/** A pushed-in camera moves along when another window comes to the front. */
const follow = (s: StageState, win: string): StageState =>
  s.camera && s.camera.win !== win ? { ...s, camera: { win, scale: null, seq: s.camera.seq + 1 } } : s;

/** Switches the notepad to a file; one from the recycle bin arrives with its contents. */
const showNote = (s: StageState, file: string): StageState => ({
  ...s,
  noteFile: file,
  notes: { ...s.notes, [file]: s.notes[file] ?? s.bin.find((f) => f.name === file)?.text ?? "" },
});

/**
 * Stage state lives outside React state so that a typed character re-renders
 * only the stage, not the whole page with the script editor.
 */
function createStageStore(world: World) {
  let state = idleStage(world);
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(next: StageState | ((s: StageState) => StageState)) {
      const value = typeof next === "function" ? next(state) : next;
      if (value === state) return;
      state = value;
      listeners.forEach((fn) => fn());
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}
type StageStore = ReturnType<typeof createStageStore>;

function winTitleOf(win: string, { apps }: World): string {
  switch (win) {
    case "claude": case "oicq": case "notepad": case "bbs": case "browser": return apps[win].title;
    case "work": return "我的作品 - Microsoft Internet Explorer";
    case "computer": return "我的电脑";
    case "recycle": return "回收站";
    default: return win;
  }
}

/* ---------------- pixel-ish icons (inline SVG) ---------------- */

function Icon({ kind, size = 34 }: { kind: string; size?: number }) {
  const s = { width: size, height: size } as const;
  switch (kind) {
    case "computer":
      return (<svg style={s} viewBox="0 0 32 32" aria-hidden><rect x="3" y="4" width="26" height="20" fill="#c0c0c0" stroke="#000" /><rect x="6" y="7" width="20" height="14" fill="#008080" /><rect x="6" y="7" width="20" height="5" fill="#00a8a8" /><rect x="12" y="24" width="8" height="3" fill="#c0c0c0" stroke="#000" /><rect x="8" y="27" width="16" height="2" fill="#c0c0c0" stroke="#000" /></svg>);
    case "recycle":
      return (<svg style={s} viewBox="0 0 32 32" aria-hidden><path d="M9 9h14l-1.6 19H10.6L9 9z" fill="#e8e8e8" stroke="#000" /><rect x="7" y="6" width="18" height="3" fill="#c0c0c0" stroke="#000" /><path d="M13 13v11M19 13v11" stroke="#808080" strokeWidth="2" /><circle cx="22" cy="5" r="3.4" fill="#fff" stroke="#000" /></svg>);
    case "recycle-full":
      return (<svg style={s} viewBox="0 0 32 32" aria-hidden><path d="M9 9 7 3l6-2 2 4 4-4 6 3-2 6z" fill="#fff" stroke="#000" /><path d="M10 4l3 3M19 4l3 2" stroke="#1084d0" /><path d="M9 9h14l-1.6 19H10.6L9 9z" fill="#e8e8e8" stroke="#000" /><path d="M13 13v11M19 13v11" stroke="#808080" strokeWidth="2" /></svg>);
    case "claude":
      return (<svg style={s} viewBox="0 0 32 32" aria-hidden><rect x="4" y="4" width="24" height="24" fill="#1a1a2e" stroke="#000" /><g stroke="#f5b83d" strokeWidth="3" strokeLinecap="round"><path d="M16 8v16M9 12l14 8M23 12L9 20" /></g></svg>);
    case "oicq":
      return (<svg style={s} viewBox="0 0 32 32" aria-hidden><path d="M5 5h22v16H16l-7 6v-6H5z" fill="#fff" stroke="#000" /><circle cx="11" cy="13" r="2.2" fill="#1084d0" /><circle cx="16" cy="13" r="2.2" fill="#1084d0" /><circle cx="21" cy="13" r="2.2" fill="#1084d0" /></svg>);
    case "notepad":
      return (<svg style={s} viewBox="0 0 32 32" aria-hidden><rect x="7" y="3" width="18" height="26" fill="#fff" stroke="#000" /><rect x="7" y="3" width="18" height="5" fill="#000080" /><path d="M10 13h12M10 17h12M10 21h8" stroke="#808080" strokeWidth="1.6" /></svg>);
    case "browser":
      return (<svg style={s} viewBox="0 0 32 32" aria-hidden><circle cx="16" cy="16" r="12" fill="#7ec8e3" stroke="#000" /><ellipse cx="16" cy="16" rx="5.5" ry="12" fill="none" stroke="#1a5a8a" strokeWidth="1.6" /><path d="M4.5 12h23M4.5 20h23" stroke="#1a5a8a" strokeWidth="1.6" /></svg>);
    case "bbs":
      return (<svg style={s} viewBox="0 0 32 32" aria-hidden><rect x="4" y="5" width="24" height="22" fill="#ffffe1" stroke="#000" /><rect x="4" y="5" width="24" height="6" fill="#c00" /><path d="M8 16h16M8 20h16M8 24h10" stroke="#666" strokeWidth="1.8" /></svg>);
    default:
      return (<svg style={s} viewBox="0 0 32 32" aria-hidden><rect x="6" y="6" width="20" height="20" fill="#c0c0c0" stroke="#000" /></svg>);
  }
}

const HAIR = ["#1a1a1a", "#5a3414", "#8a4b12", "#3a2a5a", "#7a1f1f"];
const SHIRT = ["#c03028", "#1a5aa8", "#1f7a3a", "#d08a00", "#6a3a9a", "#008080"];

/** 2000-style pixel portrait. The script may set a look; colours (and any look left unset) derive from the name. */
function Avatar({ name, look, offline, size = 36 }: { name: string; look?: AvatarLook; offline: boolean; size?: number }) {
  let h = 2166136261;
  for (const ch of name) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = (h ^ (h >>> 13)) >>> 0;
  const kind: AvatarLook = look ?? (name.includes("陌生") ? "mystery" : h & 1 ? "girl" : "boy");
  const older = kind === "man" || kind === "woman";
  const long = kind === "girl" || kind === "woman";
  const hair = older ? "#5c5c5c" : HAIR[(h >>> 1) % HAIR.length];
  const shirt = SHIRT[(h >>> 5) % SHIRT.length];
  let art: ReactNode;
  if (name === "系统消息") {
    art = <><path d="M3 6h3l5-3v10l-5-3H3z" fill="#d08a00" /><path d="M13 5v6" stroke="#d08a00" strokeWidth="1" /></>;
  } else if (!name || kind === "mystery") {
    art = <><path d="M5 3h6v6H5zM2 12h2v-2h8v2h2v4H2z" fill="#404868" /><path d="M7 4h2v1h1v2H8v1H7V6h2V5H7z" fill="#fff" /></>;
  } else {
    art = (
      <>
        {kind === "girl" && <path d="M3 4h10v9H3z" fill={hair} />}
        {kind === "woman" && <path d="M3 3h10v6H3zM6 0h4v2H6z" fill={hair} />}
        <path d="M2 13h12v3H2zM4 12h8v1H4z" fill={shirt} />
        <path d="M4 4h8v7H4zM7 11h2v2H7z" fill="#f4c89a" />
        <path d={long ? "M4 2h8v1h1v5h-1V5H9V4H8v1H5v1H4v2H3V3h1z" : kind === "man" ? "M4 2h8v1h1v4h-1V4H4v3H3V3h1z" : "M4 2h8v1h1v3h-1V5H8V4H7v1H4v1H3V3h1z"} fill={hair} />
        {kind === "girl" && <path d="M11 2h3v2h-3z" fill="#e83a6a" />}
        {kind === "man" && <path d="M5 8h6v1H5z" fill="#5c5c5c" />}
        <path d="M6 6h1v1H6zM9 6h1v1H9z" fill="#000" />
        <path d="M7 9h2v1H7z" fill="#b04030" />
      </>
    );
  }
  return (
    <span
      className="win98-bevel-in inline-block shrink-0 bg-[#cfe6ff]"
      style={{ width: size, height: size, filter: offline ? "grayscale(1) brightness(0.92) opacity(0.6)" : "none", transition: "filter 0.45s" }}
    >
      <svg width="100%" height="100%" viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden>{art}</svg>
    </span>
  );
}

/* ---------------- desktop stage ---------------- */

const MsgRow = memo(function MsgRow({ msg, name, peerColor }: { msg: Msg; name: string; peerColor: string }) {
  return (
    <div className="stage-item-in mb-2">
      <span className={`font-bold ${msg.mine ? "text-[#008000]" : peerColor}`}>{name}</span>
      <span className="text-[#808080]"> {msg.at}</span>
      {msg.calc ? <CalcPanel calc={msg.calc} /> : <div className="whitespace-pre-wrap break-words">{msg.text}</div>}
    </div>
  );
});

/** Eases a scroll box to its bottom, following content that keeps growing. */
function createFollower() {
  const running = new Map<HTMLElement, number>();
  const stop = (el: HTMLElement) => {
    const raf = running.get(el);
    if (raf !== undefined) cancelAnimationFrame(raf);
    running.delete(el);
  };
  const follow = (el: HTMLElement) => {
    if (running.has(el)) return;
    // Tracked separately: scrollTop may round, which would stall the easing.
    let pos = el.scrollTop;
    let last = performance.now();
    const tick = (now: number) => {
      const goal = el.scrollHeight - el.clientHeight;
      const gap = goal - pos;
      if (!el.isConnected || Math.abs(gap) < 0.5) {
        el.scrollTop = goal;
        running.delete(el);
        return;
      }
      pos += gap * (1 - Math.exp(-Math.max(0, now - last) / 90));
      last = now;
      el.scrollTop = pos;
      running.set(el, requestAnimationFrame(tick));
    };
    running.set(el, requestAnimationFrame(tick));
  };
  return { follow, stopAll: () => [...running.keys()].forEach(stop) };
}

type Aspect = "9:16" | "4:3" | "16:9";

function defaultPos(win: string, aspect: Aspect): { left: number; top: number; width: number; height: number } {
  const tall = aspect === "9:16";
  switch (win) {
    case "claude": return tall ? { left: 4, top: 9, width: 92, height: 66 } : { left: 20, top: 6, width: 60, height: 80 };
    case "oicq": return tall ? { left: 6, top: 26, width: 88, height: 56 } : { left: 44, top: 20, width: 50, height: 70 };
    case "notepad": return tall ? { left: 6, top: 14, width: 88, height: 52 } : { left: 24, top: 12, width: 52, height: 64 };
    case "bbs": case "browser": case "work": return tall ? { left: 3, top: 8, width: 94, height: 74 } : { left: 10, top: 5, width: 80, height: 84 };
    default: return tall ? { left: 8, top: 16, width: 84, height: 48 } : { left: 28, top: 14, width: 46, height: 58 };
  }
}

interface DesktopProps {
  world: World;
  stage: StageState;
  aspect: Aspect;
  showCaption: boolean;
  speed: number;
  onStage: (fn: (s: StageState) => StageState) => void;
  onCloseWindow?: (win: string) => void;
}

function Desktop({ world, stage, aspect, showCaption, speed, onStage, onCloseWindow }: DesktopProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [selectedIcon, setSelectedIcon] = useState<string | null>(null);
  const [startOpen, setStartOpen] = useState(false);
  const [posOverride, setPosOverride] = useState<Record<string, { left: number; top: number }>>({});
  const [maximized, setMaximized] = useState<string | null>(null);
  const scrollRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const workFrameRef = useRef<HTMLIFrameElement | null>(null);
  // Fake-mouse position in desktop % coordinates (inside the camera wrapper,
  // so it zooms along with the scene like a real screen-recording push-in).
  const [cursorPos, setCursorPos] = useState({ x: 62, y: 56 });
  const camParamsRef = useRef({ s: 1, tx: 0, ty: 0 });
  const lastActionSeqRef = useRef(stage.cursor.actionSeq);

  const winTitle = useCallback((win: string): string => {
    if (win === "oicq") return stage.oicqPeer ? `${world.apps.oicq.title} - ${stage.oicqPeer}` : world.apps.oicq.title;
    if (win === "notepad" && stage.noteFile) return `${stage.noteFile} - ${world.apps.notepad.name}`;
    if (win === "work" && stage.work) return `${stage.work.title} - Microsoft Internet Explorer`;
    return winTitleOf(win, world);
  }, [stage.noteFile, stage.oicqPeer, stage.work, world]);

  // Interactive work window: hand keyboard focus to the embedded page so a
  // game can be played straight away when the script is waiting on it.
  useEffect(() => {
    if (stage.work?.waiting && stage.work.loaded) {
      workFrameRef.current?.focus({ preventScroll: true });
    }
  }, [stage.work?.waiting, stage.work?.loaded, stage.work?.seq]);

  // As in Windows, the Start menu closes when another window comes to the front.
  const frontWin = stage.open.at(-1);
  useEffect(() => setStartOpen(false), [frontWin]);

  // Switching contact (or reopening OICQ) lands on the latest message at once
  // instead of scrolling through the whole history.
  const oicqOpen = stage.open.includes("oicq");
  useLayoutEffect(() => {
    const el = scrollRefs.current.oicq;
    if (el) el.scrollTop = el.scrollHeight;
  }, [stage.oicqPeer, oicqOpen]);

  const [follower] = useState(createFollower);
  useEffect(() => follower.stopAll, [follower]);
  useEffect(() => {
    for (const key of ["claude", "oicq", "bbs", "notepad"]) {
      const el = scrollRefs.current[key];
      if (el) follower.follow(el);
    }
  }, [follower, stage.claudeMsgs, stage.oicqMsgs, stage.posts, stage.notes, stage.noteFile, stage.draft, stage.thinking, stage.open, stage.camera]);

  // Windows keep the order they were opened in, and stacking is z-index only.
  // Reordering the DOM on focus would replay the open animation, reset scroll
  // positions, reload the embedded page and shuffle the taskbar buttons.
  const orderRef = useRef<string[]>([]);
  orderRef.current = [
    ...orderRef.current.filter((w) => stage.open.includes(w)),
    ...stage.open.filter((w) => !orderRef.current.includes(w)),
  ];
  const winOrder = orderRef.current;

  const bringFront = useCallback((win: string) => {
    onStage((s) => (s.open[s.open.length - 1] === win && !s.minimized.includes(win) ? s : raise(s, win)));
  }, [onStage]);

  const openWin = useCallback((win: string) => {
    onStage((s) => raise(s, win));
  }, [onStage]);

  const openFile = useCallback((file: string) => {
    onStage((s) => raise(showNote(s, file), "notepad"));
  }, [onStage]);

  const minimize = useCallback((win: string) => {
    onStage((s) => ({ ...s, minimized: [...s.minimized.filter((w) => w !== win), win] }));
  }, [onStage]);

  const closeWin = useCallback((win: string) => {
    onStage((s) => ({
      ...s,
      open: s.open.filter((w) => w !== win),
      camera: s.camera?.win === win ? null : s.camera,
    }));
    onCloseWindow?.(win);
  }, [onStage, onCloseWindow]);

  const startDrag = (win: string) => (e: ReactPointerEvent) => {
    if (maximized === win) return;
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    const cur = posOverride[win] ?? defaultPos(win, aspect);
    const startX = e.clientX, startY = e.clientY;
    const move = (ev: PointerEvent) => {
      const left = Math.min(86, Math.max(-4, cur.left + ((ev.clientX - startX) / rect.width) * 100));
      const top = Math.min(88, Math.max(0, cur.top + ((ev.clientY - startY) / rect.height) * 100));
      setPosOverride((p) => ({ ...p, [win]: { left, top } }));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  /* ----- camera push-in -----
     The target window's layout box shrinks as the wrapper scales up, so the
     window always fills the frame exactly (nothing cropped) while its text
     renders bigger — the reference videos' big-chat-box framing. */
  const camWin = stage.camera && stage.open.includes(stage.camera.win) && !stage.minimized.includes(stage.camera.win)
    ? stage.camera.win
    : null;
  let cam = { s: 1, tx: 0, ty: 0 };
  let camLayout: { width: number; height: number } | null = null;
  if (camWin && stage.camera) {
    const base = defaultPos(camWin, aspect);
    const pos = posOverride[camWin] ?? base;
    const fit = Math.min(100 / base.width, 92 / base.height);
    const s = stage.camera.scale ?? Math.min(1.9, Math.max(1.15, fit * 1.3));
    camLayout = { width: 98 / s, height: 92 / s };
    const cx = pos.left + camLayout.width / 2;
    const cy = pos.top + camLayout.height / 2;
    cam = { s, tx: 50 - s * cx, ty: 50 - s * cy };
  }
  useEffect(() => { camParamsRef.current = cam; });
  useEffect(() => {
    if (stage.camera) setMaximized((m) => (m === stage.camera?.win ? null : m));
  }, [stage.camera]);

  /* ----- fake mouse: measure the target, glide there, act on click ----- */
  const cursor = stage.cursor;
  useEffect(() => {
    const t = cursor.target;
    if (!cursor.visible || !t) return;
    const stageEl = stageRef.current;
    if (!stageEl) return;
    const key = t.type === "start" ? "start" : `${t.type}-${t.win}`;
    const el = stageEl.querySelector(`[data-cursor="${CSS.escape(key)}"]`);
    if (!el) {
      const p = defaultPos(t.win, aspect);
      setCursorPos({ x: p.left + p.width / 2, y: p.top + p.height / 2 });
      return;
    }
    const sr = stageEl.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const fx = t.type === "win" ? 0.32 : 0.5;
    const fy = t.type === "win" ? Math.min(0.5, 14 / Math.max(1, r.height)) : t.type === "icon" || t.type === "file" ? 0.42 : 0.5;
    const sx = ((r.left + r.width * fx - sr.left) / sr.width) * 100;
    const sy = ((r.top + r.height * fy - sr.top) / sr.height) * 100;
    // Undo the camera transform: cursor lives in un-zoomed desktop coords.
    const { s, tx, ty } = camParamsRef.current;
    setCursorPos({ x: (sx - tx) / s, y: (sy - ty) / s });
    // Only re-measure when a new mouse step arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor.seq]);

  useEffect(() => {
    if (cursor.actionSeq === lastActionSeqRef.current) return;
    lastActionSeqRef.current = cursor.actionSeq;
    const t = cursor.target;
    if (!t) return;
    if (t.type === "icon") {
      sfx.click();
      if (cursor.mode === "double") openWin(t.win);
      else setSelectedIcon(t.win);
    } else if (t.type === "file") {
      sfx.click();
      if (cursor.mode === "double") openFile(t.win);
      else setSelectedIcon(`file-${t.win}`);
    } else if (t.type === "win") {
      sfx.click();
      bringFront(t.win);
      if (cursor.mode === "double") setMaximized((m) => (m === t.win ? null : t.win));
    } else if (t.type === "start") {
      sfx.click();
      setStartOpen((v) => !v);
    } else if (t.type === "send") {
      sfx.click();
    } else if (t.type === "close") {
      sfx.click();
      closeWin(t.win);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor.actionSeq]);

  // Outside the scene, so narration also shows over black / blue / boot screens.
  const withCaption = (scene: ReactNode): ReactNode => (
    <div className="win98 relative h-full w-full overflow-hidden bg-black">
      {scene}
      {showCaption && stage.caption && (
        <div
          key={stage.captionSeq}
          className={`${stage.captionLeaving ? "caption-leaving" : "caption-in"} pointer-events-none absolute inset-x-0 bottom-12 z-40 flex justify-center px-4`}
        >
          <p className="douyin-caption max-w-full text-center text-[22px] font-black leading-snug text-white sm:text-[26px]">
            {stage.caption}
          </p>
        </div>
      )}
    </div>
  );

  if (stage.phase === "off") {
    return withCaption(
      <div key="off" className="scene-in win98 flex h-full w-full items-center justify-center bg-black">
        <p className="px-6 text-center text-lg font-bold text-[#ff8000] sm:text-2xl">现在可以安全地关闭计算机了。</p>
      </div>,
    );
  }
  if (stage.phase === "black") return withCaption(<div key="black" className="h-full w-full bg-black" />);
  if (stage.phase === "booting") {
    return withCaption(
      <div key="booting" className="win98 flex h-full w-full flex-col bg-black p-5 text-[13px] leading-relaxed text-[#c0c0c0]">
        {world.os.boot.map((line, i) => (
          line ? <p key={i} className="whitespace-pre-wrap">{line}</p> : <div key={i} className="h-4 shrink-0" />
        ))}
        <p className="mt-6 text-white">{world.os.starting}</p>
        <p className="win98-caret mt-1 text-white">▌</p>
      </div>,
    );
  }
  if (stage.phase === "bsod") {
    return withCaption(
      <div key="bsod" className="win98 flex h-full w-full items-center justify-center bg-[#0000aa] p-6 text-[13px] leading-relaxed text-white sm:text-sm">
        <div className="max-w-md">
          <p className="mb-4 text-center"><span className="bg-[#c0c0c0] px-2 font-bold text-[#0000aa]">Windows</span></p>
          <p>出现致命错误 0E 在 0028:C0011E36 中，当前应用程序将被终止。</p>
          <p className="mt-3">* 按任意键终止当前应用程序。</p>
          <p>* 再按 CTRL+ALT+DEL 重新启动计算机。您将丢失所有未保存的数据。</p>
          <p className="mt-5 text-center">按任意键继续 <span className="win98-caret">▌</span></p>
        </div>
      </div>,
    );
  }

  const front = stage.open[stage.open.length - 1];
  const clockTime = clockTimeOf(stage.clock);
  const icons: { id: string; label: string }[] = [
    { id: "computer", label: "我的电脑" },
    { id: "recycle", label: "回收站" },
    ...(["claude", "oicq", "browser", "bbs", "notepad"] as const)
      .filter((id) => world.apps[id].visible)
      .map((id) => ({ id, label: world.apps[id].label })),
  ];

  const windowBody = (win: string): ReactNode => {
    if (win === "claude") {
      return (
        <div className="flex h-full flex-col">
          <div ref={(el) => { scrollRefs.current.claude = el; }} className="win98-bevel-in m-1 flex-1 overflow-y-auto p-2 text-[13px] leading-relaxed text-black">
            {stage.claudeMsgs.map((m) => (
              <MsgRow key={m.id} msg={m} name={m.from} peerColor="text-[#000080]" />
            ))}
            {stage.thinking && <div className="text-[#808080]">{world.apps.claude.speaker} 正在思考<span className="win98-caret">…</span></div>}
          </div>
          <div className="win98-bevel-in mx-1 mb-1 flex min-h-9 items-center px-2 py-1 text-[13px] text-black">
            <span className="min-w-0 whitespace-pre-wrap break-words">{stage.draftTarget === "claude" ? stage.draft : ""}<span className="win98-caret">▌</span></span>
          </div>
          <div className="flex items-center justify-between px-1 pb-1 text-[11px] text-black">
            <span>{world.apps.claude.status}</span>
            <span className="win98-btn px-3 py-0.5" data-cursor="send-claude">发送</span>
          </div>
        </div>
      );
    }
    if (win === "oicq") {
      const chat = stage.oicqMsgs.filter((m) => m.peer === stage.oicqPeer);
      const offline = stage.oicqOffline.includes(stage.oicqPeer);
      return (
        <div className="flex h-full flex-col">
          <div className="flex items-center gap-2 px-2 pt-1 text-[12px] text-black">
            <Avatar name={stage.oicqPeer} look={stage.oicqLooks[stage.oicqPeer]} offline={offline} />
            {stage.oicqPeer && (
              <span className="leading-tight">
                <b className={`block text-[14px] ${offline ? "text-[#808080]" : ""}`}>{stage.oicqPeer}</b>
                {stage.oicqPeer !== "系统消息" && (
                  <span className={offline ? "text-[#808080]" : "text-[#008000]"}>{offline ? "离线" : "在线"}</span>
                )}
              </span>
            )}
            <span className="ml-auto text-[#808080]">{world.apps.oicq.version}</span>
          </div>
          <div ref={(el) => { scrollRefs.current.oicq = el; }} className="win98-bevel-in m-1 flex-1 overflow-y-auto bg-[#ffffe1] p-2 text-[13px] leading-relaxed text-black">
            {chat.map((m) => (
              <MsgRow key={m.id} msg={m} name={m.from} peerColor="text-[#0000ff]" />
            ))}
          </div>
          <div className="win98-bevel-in mx-1 mb-1 flex min-h-9 items-center px-2 py-1 text-[13px] text-black">
            <span className="min-w-0 whitespace-pre-wrap break-words">{stage.draftTarget === "oicq" ? stage.draft : ""}<span className="win98-caret">▌</span></span>
          </div>
          <div className="flex justify-end px-1 pb-1">
            <span className="win98-btn px-3 py-0.5 text-[12px] text-black" data-cursor="send-oicq">发送(S)</span>
          </div>
        </div>
      );
    }
    if (win === "notepad") {
      return (
        <div className="flex h-full flex-col">
          <div className="px-2 py-0.5 text-[12px] text-black">文件(F)&nbsp;&nbsp;编辑(E)&nbsp;&nbsp;搜索(S)&nbsp;&nbsp;帮助(H)</div>
          <div ref={(el) => { scrollRefs.current.notepad = el; }} className="win98-bevel-in m-1 min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words p-2 font-mono text-[13px] leading-relaxed text-black">
            {stage.notes[stage.noteFile] ?? ""}<span className="win98-caret">▌</span>
          </div>
        </div>
      );
    }
    if (win === "bbs" || win === "browser") {
      const isBbs = win === "bbs";
      return (
        <div className="flex h-full flex-col">
          <div className="px-2 py-0.5 text-[12px] text-black">文件(F)&nbsp;&nbsp;编辑(E)&nbsp;&nbsp;查看(V)&nbsp;&nbsp;收藏(A)&nbsp;&nbsp;工具(T)</div>
          <div className="flex items-center gap-1 px-1 pb-1 text-[12px] text-black">
            <span>地址(D)：</span>
            <span className="win98-bevel-in flex-1 truncate px-2 py-0.5">{world.apps[win].url}</span>
          </div>
          <div ref={isBbs ? (el) => { scrollRefs.current.bbs = el; } : undefined} className="win98-bevel-in m-1 flex-1 overflow-y-auto bg-white p-3 text-[13px] leading-relaxed text-black">
            {isBbs ? (
              <>
                <p className="mb-2 border-b-2 border-[#c00] pb-1 text-center text-base font-bold text-[#c00]">{world.apps.bbs.heading}</p>
                {stage.posts.length === 0 && <p className="text-[#808080]">{world.apps.bbs.empty}</p>}
                {stage.posts.map((p) => (
                  <div key={p.id} className={`${p.leaving ? "post-leaving" : "stage-item-in"} mb-3 border-b border-dashed border-[#c0c0c0] pb-2`}>
                    <p className={`font-bold ${p.mine ? "text-[#008000]" : "text-[#000080]"}`}>{p.title}</p>
                    {p.body && <p className="mt-0.5 whitespace-pre-wrap break-words">{p.body}</p>}
                  </div>
                ))}
              </>
            ) : (
              <>
                <p className="mb-2 text-center text-lg font-bold text-[#c00]">{world.apps.browser.heading}</p>
                <p className="text-center text-[#666]">{world.apps.browser.tagline}</p>
                <div className="mx-auto mt-4 max-w-xs space-y-1.5 text-[#000080] underline">
                  {world.apps.browser.links.map((link) => <p key={link}>· {link}</p>)}
                </div>
              </>
            )}
          </div>
          {isBbs && (
            <div className="mx-1 mb-1 flex items-center gap-1 text-[12px] text-black">
              <span className="shrink-0 pl-1">回复：</span>
              <div className="win98-bevel-in flex min-h-8 min-w-0 flex-1 items-center px-2 py-1 text-[13px]">
                <span className="min-w-0 whitespace-pre-wrap break-words">{stage.draftTarget === "bbs" && <>{stage.draft}<span className="win98-caret">▌</span></>}</span>
              </div>
              <span className="win98-btn shrink-0 px-3 py-0.5" data-cursor="send-bbs">发表</span>
            </div>
          )}
          <div className="px-2 pb-1 text-[11px] text-black">完成 · 本地 Intranet 区域</div>
        </div>
      );
    }
    if (win === "work") {
      const work = stage.work;
      return (
        <div className="flex h-full flex-col">
          <div className="px-2 py-0.5 text-[12px] text-black">文件(F)&nbsp;&nbsp;编辑(E)&nbsp;&nbsp;查看(V)&nbsp;&nbsp;收藏(A)&nbsp;&nbsp;工具(T)</div>
          <div className="flex items-center gap-1 px-1 pb-1 text-[12px] text-black">
            <span>地址(D)：</span>
            <span className="win98-bevel-in min-w-0 flex-1 truncate px-2 py-0.5">{work ? work.url : "http://127.0.0.1/"}</span>
            {work && (
              <button
                type="button"
                aria-label="刷新作品网页"
                className="win98-btn shrink-0 px-2 py-0.5 text-[12px] text-black"
                style={{ minHeight: 0 }}
                onClick={() => onStage((s) => (s.work ? { ...s, work: { ...s.work, seq: s.work.seq + 1, loaded: false } } : s))}
              >
                刷新
              </button>
            )}
          </div>
          <div className="win98-bevel-in relative m-1 min-h-0 flex-1 overflow-hidden bg-white">
            {work ? (
              <>
                <iframe
                  key={work.seq}
                  ref={workFrameRef}
                  title={work.title}
                  src={work.url}
                  className="h-full w-full border-0 bg-white"
                  sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads"
                  allow="local-network-access; autoplay; fullscreen; gamepad; clipboard-write"
                  onLoad={() => {
                    const seq = work.seq;
                    // Hold the "正在连接" beat a moment even though loopback
                    // answers instantly — that's the era feel on camera.
                    window.setTimeout(() => {
                      onStage((s) => (s.work && s.work.seq === seq ? { ...s, work: { ...s.work, loaded: true } } : s));
                    }, 650);
                  }}
                />
                {!work.loaded && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-white p-4 text-center text-[13px] text-black">
                    <p>正在打开网页 {work.url} …</p>
                    <div className="win98-bevel-in h-4 w-48 overflow-hidden" aria-hidden>
                      <div className="win98-progress h-full w-1/3 bg-[#000080]" />
                    </div>
                    <p className="text-[#808080]">56K 猫正在努力，请稍候</p>
                  </div>
                )}
              </>
            ) : (
              <div className="p-4 text-[13px] leading-relaxed text-black">
                <p className="font-bold">在这里展示你本地跑的作品。</p>
                <p className="mt-2">在剧本里写一行：</p>
                <p className="mt-1 break-all font-mono text-[12px]">打开网页 http://127.0.0.1:5173/ 标题=我的作品 等待点击</p>
                <p className="mt-2 text-[#666]">先在本机把服务跑起来，再在同一台电脑的 Chrome 里打开本页。只支持 127.0.0.1。</p>
              </div>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 px-2 pb-1 text-[11px] text-black">
            <span className="truncate">
              {work && !work.loaded ? "正在连接…" : work?.waiting ? "操作完点右上角 ×，剧情继续" : "完成 · 本地 Intranet 区域"}
            </span>
            {work?.waiting && <span className="shrink-0 font-bold text-[#000080]">等待你操作…</span>}
          </div>
        </div>
      );
    }
    if (win === "computer") {
      return (
        <div className="win98-bevel-in m-1 h-[calc(100%-8px)] space-y-3 overflow-y-auto p-3 text-[13px] text-black">
          {["3.5 英寸软盘 (A:)", "本地磁盘 (C:)", "本地磁盘 (D:)", "CD-ROM (E:)", "控制面板", "打印机"].map((d) => (
            <p key={d} className="flex items-center gap-2"><Icon kind="computer" size={22} />{d}</p>
          ))}
        </div>
      );
    }
    return (
      <div className="flex h-full flex-col text-black">
        <div className="win98-bevel-in m-1 flex min-h-0 flex-1 flex-wrap content-start gap-2 overflow-y-auto p-3 text-[13px]">
          {stage.bin.length === 0 && <p>{world.recycleNote || "回收站是空的。"}</p>}
          {stage.bin.map((file) => {
            const id = `file-${file.name}`;
            return (
              <button
                key={file.name}
                type="button"
                data-cursor={id}
                aria-label={`打开${file.name}`}
                className="flex w-[84px] flex-col items-center gap-1 px-0.5 py-1"
                style={{ minHeight: 0 }}
                onPointerDown={() => setSelectedIcon(id)}
                onDoubleClick={() => { sfx.click(); openFile(file.name); }}
              >
                <Icon kind="notepad" />
                <span className={`max-w-full break-words px-0.5 text-center text-[12px] leading-tight ${selectedIcon === id ? "bg-[#000080] text-white" : ""}`}>{file.name}</span>
              </button>
            );
          })}
        </div>
        <div className="px-2 pb-1 text-[11px]">{stage.bin.length} 个对象</div>
      </div>
    );
  };

  return withCaption(
    <div
      key="desktop"
      ref={stageRef}
      className={`scene-in win98 relative h-full w-full select-none overflow-hidden bg-[#008080] ${cursor.visible && !stage.work?.waiting ? "cursor-none [&_*]:cursor-none!" : ""}`}
      onPointerDown={() => { setStartOpen(false); setSelectedIcon(null); }}
    >
      {/* camera wrapper: everything in here zooms; caption stays outside */}
      <div
        className="absolute inset-0"
        style={{
          transform: `translate(${cam.tx}%, ${cam.ty}%) scale(${cam.s})`,
          transformOrigin: "0 0",
          transition: `transform ${PACE.camera / speed}s cubic-bezier(0.45, 0, 0.2, 1)`,
        }}
      >
      {/* desktop icons */}
      <div className="absolute left-1.5 top-1.5 flex flex-col flex-wrap gap-1" style={{ maxHeight: "calc(100% - 44px)" }}>
        {icons.map((icon) => (
          <button
            key={icon.id}
            type="button"
            data-cursor={`icon-${icon.id}`}
            aria-label={`打开${icon.label}`}
            className={`win98-icon flex w-[68px] flex-col items-center gap-0.5 px-0.5 py-1 ${selectedIcon === icon.id ? "selected" : ""}`}
            style={{ minHeight: 0 }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => { setSelectedIcon(icon.id); sfx.click(); }}
            onDoubleClick={() => openWin(icon.id)}
          >
            <span className="win98-icon-img"><Icon kind={icon.id === "recycle" && stage.bin.length > 0 ? "recycle-full" : icon.id} /></span>
            <span className="win98-icon-label px-0.5 text-center text-[11px] leading-tight">{icon.label}</span>
          </button>
        ))}
      </div>

      {/* windows */}
      {winOrder.map((win) => {
        if (stage.minimized.includes(win)) return null;
        const idx = stage.open.indexOf(win);
        const base = defaultPos(win, aspect);
        const pos = posOverride[win] ?? base;
        const isMax = maximized === win;
        return (
          <section
            key={win}
            aria-label={winTitle(win)}
            data-cursor={`win-${win}`}
            className="win98-bevel-out win98-window absolute flex flex-col p-[3px]"
            style={isMax
              ? { left: 0, top: 0, width: "100%", height: "calc(100% - 36px)", zIndex: 10 + idx }
              : {
                  left: `${pos.left}%`,
                  top: `${pos.top}%`,
                  width: `${camWin === win && camLayout ? camLayout.width : base.width}%`,
                  height: `${camWin === win && camLayout ? camLayout.height : base.height}%`,
                  zIndex: 10 + idx,
                  transition: `width ${0.95 / speed}s cubic-bezier(0.22, 0.61, 0.21, 1), height ${0.95 / speed}s cubic-bezier(0.22, 0.61, 0.21, 1)`,
                }}
            onPointerDown={(e) => { e.stopPropagation(); bringFront(win); }}
          >
            <header
              className={`flex cursor-move items-center gap-1.5 px-1.5 py-[3px] text-[12px] font-bold ${front === win ? "win98-titlebar" : "win98-titlebar inactive"}`}
              onPointerDown={startDrag(win)}
            >
              <Icon kind={win === "work" ? "browser" : win} size={15} />
              <span className="flex-1 truncate">{winTitle(win)}</span>
              <button type="button" aria-label={`最小化${winTitle(win)}`} className="win98-btn px-1 text-[10px] leading-none text-black" style={{ minHeight: 14, height: 14, width: 16 }}
                onPointerDown={(e) => e.stopPropagation()} onClick={() => minimize(win)}>_</button>
              <button type="button" aria-label={`${isMax ? "还原" : "最大化"}${winTitle(win)}`} className="win98-btn px-1 text-[10px] leading-none text-black" style={{ minHeight: 14, height: 14, width: 16 }}
                onPointerDown={(e) => e.stopPropagation()} onClick={() => setMaximized(isMax ? null : win)}>□</button>
              <button type="button" data-cursor={`close-${win}`} aria-label={`关闭${winTitle(win)}`} className="win98-btn px-1 text-[10px] font-bold leading-none text-black" style={{ minHeight: 14, height: 14, width: 16 }}
                onPointerDown={(e) => e.stopPropagation()} onClick={() => closeWin(win)}>✕</button>
            </header>
            <div className="min-h-0 flex-1">{windowBody(win)}</div>
          </section>
        );
      })}

      {/* start menu */}
      {startOpen && (
        <div className="win98-bevel-out absolute bottom-9 left-0 z-50 flex w-52 text-[13px] text-black" onPointerDown={(e) => e.stopPropagation()}>
          <div className="flex w-6 items-end justify-center bg-gradient-to-t from-[#000080] to-[#1084d0] pb-2">
            <span className="rotate-180 text-[13px] font-bold tracking-widest text-white" style={{ writingMode: "vertical-rl" }}>{world.os.name}</span>
          </div>
          <div className="flex-1 py-1">
            {(["claude", "oicq", "bbs", "browser", "work", "notepad"] as const).filter((win) => win === "work" || world.apps[win].visible).map((win) => (
              <button key={win} type="button" className="flex w-full items-center gap-2 px-2 py-1.5 text-left hover:bg-[#000080] hover:text-white" style={{ minHeight: 0 }}
                onClick={() => { openWin(win); setStartOpen(false); }}>
                <Icon kind={win === "work" ? "browser" : win} size={20} />{winTitleOf(win, world)}
              </button>
            ))}
            <div className="mx-1 my-1 border-t border-[#808080] border-b border-white" />
            <button type="button" className="flex w-full items-center gap-2 px-2 py-1.5 text-left hover:bg-[#000080] hover:text-white" style={{ minHeight: 0 }}
              onClick={() => { setStartOpen(false); sfx.shutdown(); onStage((s) => ({ ...s, phase: "off", open: [] })); }}>
              <Icon kind="computer" size={20} />关闭系统…
            </button>
          </div>
        </div>
      )}

      {/* taskbar */}
      <div className="win98-bevel-out absolute inset-x-0 bottom-0 z-50 flex h-9 items-center gap-1 px-1" onPointerDown={(e) => e.stopPropagation()}>
        <button
          type="button"
          data-cursor="start"
          aria-label="开始菜单"
          className={`win98-btn flex items-center gap-1 px-2 py-1 text-[13px] font-bold text-black ${startOpen ? "pressed" : ""}`}
          style={{ minHeight: 0 }}
          onClick={() => { sfx.click(); setStartOpen((v) => !v); }}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
            <path d="M1 3.5 7 2.6v4.9H1z" fill="#f65314" /><path d="M8.4 2.4 15 1.4v6.1H8.4z" fill="#7fba00" />
            <path d="M1 8.9h6v4.9L1 12.9z" fill="#00a1f1" /><path d="M8.4 8.9H15V15l-6.6-.9z" fill="#ffbb00" />
          </svg>
          开始
        </button>
        <div className="flex min-w-0 flex-1 gap-1 overflow-hidden">
          {winOrder.map((win) => (
            <button
              key={win}
              type="button"
              aria-label={`切换到${winTitle(win)}`}
              className={`win98-btn flex min-w-0 items-center gap-1 truncate px-2 py-1 text-[12px] text-black ${front === win && !stage.minimized.includes(win) ? "pressed font-bold" : ""}`}
              style={{ minHeight: 0 }}
              onClick={() => {
                if (front === win && !stage.minimized.includes(win)) minimize(win);
                else bringFront(win);
              }}
            >
              <Icon kind={win === "work" ? "browser" : win} size={15} />
              <span className="truncate">{winTitle(win)}</span>
            </button>
          ))}
        </div>
        <div
          className="flex shrink-0 items-center gap-1.5 px-2 py-1 text-[12px] text-black"
          style={{ boxShadow: "inset -1px -1px #ffffff, inset 1px 1px #808080" }}
          title={stage.clock}
        >
          <span aria-hidden>🔊</span>
          <span>{clockTime}</span>
        </div>
      </div>

      {/* scripted fake mouse */}
      {cursor.visible && (
        <div
          aria-hidden
          className="pointer-events-none absolute z-[80]"
          style={{
            left: `${cursorPos.x}%`,
            top: `${cursorPos.y}%`,
            transition: `left ${0.85 / speed}s cubic-bezier(0.3, 0.7, 0.25, 1), top ${0.85 / speed}s cubic-bezier(0.3, 0.7, 0.25, 1)`,
          }}
        >
          {cursor.pressed && <span key={cursor.actionSeq} className="win98-click-ring" />}
          <svg
            width="22"
            height="30"
            viewBox="0 0 22 30"
            style={{
              transform: `translate(-2px, -1px) scale(${cursor.pressed ? 0.85 : 1})`,
              transition: "transform 0.12s",
              filter: "drop-shadow(1.5px 1.5px 0 rgba(0,0,0,0.45))",
            }}
          >
            <path d="M3 1 L3 23 L8.5 18.5 L11.5 26 L14.5 24.5 L11.5 17 L18 17 Z" fill="#ffffff" stroke="#000000" strokeWidth="1.6" strokeLinejoin="round" />
          </svg>
        </div>
      )}
      </div>{/* /camera wrapper */}
    </div>,
  );
}

/** Subscribes to the stage store: the desktop plus the black title card. */
function Stage({ store, ...rest }: Omit<DesktopProps, "stage" | "onStage"> & { store: StageStore }) {
  const stage = useSyncExternalStore(store.subscribe, store.get);
  const card = stage.card;
  return (
    <>
      <Desktop {...rest} stage={stage} onStage={store.set} />
      {card && (
        <div
          key={card.seq}
          className={`absolute inset-0 z-[55] flex flex-col items-center justify-center bg-black px-6 text-center ${card.leaving ? "card-leaving" : "card-in"}`}
          role="status"
          aria-label={card.sub ? `${card.title}，${card.sub}` : card.title}
        >
          <p className={`break-words font-black tracking-wide text-white ${card.title.length > 8 ? "text-3xl sm:text-4xl" : "text-5xl sm:text-6xl"}`}>
            {card.title}
          </p>
          {card.sub && <p className="mt-3 break-words text-base text-white/65 sm:text-lg">{card.sub}</p>}
        </div>
      )}
    </>
  );
}

/* ---------------- app ---------------- */

interface Episode { slug: string; title: string; script: string; source: "builtin" | "edited" | "user" }

const SNIPPETS: { label: string; text: string }[] = [
  { label: "克劳德台词", text: "克劳德：" },
  { label: "我说话", text: "我：" },
  { label: "OICQ消息", text: "OICQ 昵称：" },
  { label: "我发OICQ", text: "发送：" },
  { label: "旁白字幕", text: "旁白：" },
  { label: "打开窗口", text: "打开 克劳德" },
  { label: "打了又删", text: "打了又删：" },
  { label: "记事本文件", text: "记事本 新文件.txt：" },
  { label: "放进回收站", text: "放进回收站 文件.txt|内容" },
  { label: "论坛帖子", text: "帖子 标题|正文" },
  { label: "本地作品·停留", text: "打开网页 http://127.0.0.1:5173/ 标题=我的作品 停留=15" },
  { label: "本地作品·可玩", text: "打开网页 http://127.0.0.1:5173/ 标题=我的作品 等待点击" },
  { label: "镜头推近", text: "镜头 克劳德" },
  { label: "镜头全景", text: "镜头 全景" },
  { label: "黑屏时间卡", text: "黑屏卡 15:06" },
  { label: "鼠标移动", text: "鼠标移动 记事本" },
  { label: "鼠标点击", text: "鼠标点击 开始" },
  { label: "鼠标双击", text: "鼠标双击 OICQ" },
  { label: "等待", text: "等待 1" },
  { label: "蓝屏", text: "蓝屏\n重启" },
  { label: "拨号音", text: "音效 拨号" },
];

const SHOW_KEY = "screenlife-player-show";

/** Picks the show; the player below is remounted for each one, so nothing leaks between shows. */
export function App() {
  const shows = useQuery({ queryKey: ["shows"], queryFn: () => api.listShows({}) });
  const [showId, setShowId] = useState(() => localStorage.getItem(SHOW_KEY) ?? "");

  if (!shows.data) {
    return shows.isError ? <p className="p-4 text-sm">剧集清单没加载出来，刷新页面再试。</p> : null;
  }
  const { shows: list, problems } = shows.data;
  const current = list.find((s) => s.show.id === showId) ?? list[0];
  if (!current) {
    return <div className="p-4 text-sm">{["没有可以播放的剧。", ...problems].map((p) => <p key={p}>{p}</p>)}</div>;
  }
  const picker = (
    <>
      {list.length > 1 && (
        <label className="mb-3 flex items-center gap-2 text-sm font-bold">
          选剧
          <select
            value={current.show.id}
            onChange={(e) => { localStorage.setItem(SHOW_KEY, e.target.value); setShowId(e.target.value); }}
            className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 font-normal"
          >
            {list.map(({ show }) => <option key={show.id} value={show.id}>{show.series}</option>)}
          </select>
        </label>
      )}
      {problems.map((p) => <p key={p} className="mb-2 text-sm text-[#c0392b]" role="alert">{p}</p>)}
    </>
  );
  return <Player key={current.show.id} loaded={current} picker={picker} />;
}

function Player({ loaded, picker }: { loaded: LoadedShow; picker: ReactNode }) {
  const { show, episodes: builtins, voices } = loaded;
  const { world } = show;
  const { apps } = world;
  const queryClient = useQueryClient();
  const episodesKey = ["episodes", show.id];
  const saved = useQuery({ queryKey: episodesKey, queryFn: () => api.listEpisodes({ show: show.id }) });

  const episodes = useMemo<Episode[]>(() => {
    const rows = saved.data?.episodes ?? [];
    const bySlug = new Map(rows.map((r) => [r.slug, r]));
    const list: Episode[] = builtins.map((b) => {
      const override = bySlug.get(b.slug);
      // A saved copy identical to the built-in (e.g. just synced from
      // GitHub before any repo edit) is not an edit.
      const changed = override && (override.title !== b.title || override.script !== b.script);
      return changed
        ? { slug: b.slug, title: override.title, script: override.script, source: "edited" as const }
        : { slug: b.slug, title: b.title, script: b.script, source: "builtin" as const };
    });
    for (const row of rows) {
      if (!builtins.some((b) => b.slug === row.slug)) {
        list.push({ slug: row.slug, title: row.title, script: row.script, source: "user" });
      }
    }
    return list;
  }, [builtins, saved.data]);

  const [selectedSlug, setSelectedSlug] = useState(builtins[0]?.slug ?? "");
  const [draftTitle, setDraftTitle] = useState(builtins[0]?.title ?? "");
  const [draftScript, setDraftScript] = useState(builtins[0]?.script ?? "");
  const [notice, setNotice] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmSync, setConfirmSync] = useState(false);
  const [githubNotice, setGithubNotice] = useState("");

  const selected = episodes.find((e) => e.slug === selectedSlug) ?? episodes[0];
  const dirty = selected ? draftTitle !== selected.title || draftScript !== selected.script : false;
  const parsed = useMemo(() => parseScript(draftScript, apps), [apps, draftScript]);

  const selectEpisode = (ep: Episode) => {
    stopPlayback();
    setSelectedSlug(ep.slug);
    setDraftTitle(ep.title);
    setDraftScript(ep.script);
    setConfirmDelete(false);
    setNotice("");
    resetStage();
  };

  const save = useMutation({
    mutationFn: () => api.saveEpisode({ show: show.id, slug: selectedSlug, title: draftTitle.trim(), script: draftScript }),
    onSuccess: () => {
      setNotice("已保存。下次打开还在。");
      void queryClient.invalidateQueries({ queryKey: episodesKey });
    },
    onError: (e) => setNotice(`保存失败：${e instanceof Error ? e.message : "请重试"}`),
  });

  const createEpisode = useMutation({
    mutationFn: async (input: { title: string; script: string }) => {
      const slug = `user-${Date.now().toString(36)}`;
      await api.saveEpisode({ show: show.id, slug, title: input.title, script: input.script });
      return slug;
    },
    onSuccess: async (slug) => {
      await queryClient.invalidateQueries({ queryKey: episodesKey });
      setSelectedSlug(slug);
      setNotice("新的一集已建好，改完记得保存。");
    },
    onError: (e) => setNotice(`新建失败：${e instanceof Error ? e.message : "请重试"}`),
  });

  // Load an episode into the editor once its saved copy is known: on first
  // load, and when a freshly created one arrives.
  const loadedSlugRef = useRef("");
  useEffect(() => {
    if (saved.data && selected && loadedSlugRef.current !== selected.slug) {
      loadedSlugRef.current = selected.slug;
      setDraftTitle(selected.title);
      setDraftScript(selected.script);
    }
  }, [saved.data, selected]);

  const remove = useMutation({
    mutationFn: () => api.deleteEpisode({ show: show.id, slug: selectedSlug }),
    onSuccess: async () => {
      setConfirmDelete(false);
      await queryClient.invalidateQueries({ queryKey: episodesKey });
      const builtin = builtins.find((b) => b.slug === selectedSlug);
      if (builtin) {
        setDraftTitle(builtin.title);
        setDraftScript(builtin.script);
        setNotice("已恢复成内置版本。");
      } else {
        const first = builtins[0];
        if (first) {
          loadedSlugRef.current = first.slug;
          setSelectedSlug(first.slug);
          setDraftTitle(first.title);
          setDraftScript(first.script);
        }
        setNotice("已删除这一集。");
      }
    },
    onError: (e) => setNotice(`删除失败：${e instanceof Error ? e.message : "请重试"}`),
  });

  /* ----- GitHub maintenance (h-yu-u/screenlife) ----- */
  const syncGithub = useMutation({
    mutationFn: () => api.syncFromGithub({}),
    onSuccess: async (data) => {
      setConfirmSync(false);
      await queryClient.invalidateQueries({ queryKey: ["shows"] });
      await queryClient.invalidateQueries({ queryKey: episodesKey });
      const current = data.shows.find((s) => s.show.id === show.id)?.episodes.find((e) => e.slug === selectedSlug);
      if (current) {
        setDraftTitle(current.title);
        setDraftScript(current.script);
      }
      setGithubNotice(`已从 GitHub 同步 ${data.shows.length} 部剧，共 ${data.shows.reduce((n, s) => n + s.episodes.length, 0)} 集。`);
    },
    onError: (e) => {
      setConfirmSync(false);
      setGithubNotice(`同步失败：${e instanceof Error ? e.message : "请重试"}`);
    },
  });

  /** Where this episode lives in the repo; a new one goes next to the others. */
  const repoPath = (slug: string): string => {
    const known = show.episodes.find((e) => e.slug === slug);
    if (known) return loaded.dir + known.file;
    const beside = show.episodes[0]?.file.replace(/[^/]*$/, "") ?? "";
    return `${loaded.dir}${beside}${slug}.txt`;
  };

  const exportEpisode = () => {
    const blob = new Blob([draftScript.replace(/\n*$/, "\n")], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = repoPath(selectedSlug).split("/").pop() ?? "episode.txt";
    a.click();
    URL.revokeObjectURL(url);
    setGithubNotice(`已导出，放到仓库的 ${repoPath(selectedSlug)} 提交即可。`);
  };

  const importEpisode = async (file: File) => {
    const text = (await file.text()).replace(/\n$/, "");
    if (text.length > 60000) {
      setGithubNotice("这个文件太长了，不像一集剧本，没导入。");
      return;
    }
    setDraftScript(text);
    setGithubNotice(`已把 ${file.name} 载入「${draftTitle}」的编辑框，检查后点保存。`);
  };

  /* ----- player ----- */
  const [stageStore] = useState(() => createStageStore(world));
  const setStage = stageStore.set;
  const [stageKey, setStageKey] = useState(0);
  const [aspect, setAspect] = useState<Aspect>("9:16");
  const [playing, setPlaying] = useState(false);
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [mutedState, setMutedState] = useState(false);
  const [showCaption, setShowCaption] = useState(true);
  const [progress, setProgress] = useState<{ idx: number; total: number } | null>(null);
  const [finished, setFinished] = useState(false);
  const [recording, setRecording] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);

  const runRef = useRef(0);
  /** Run number of the single step in progress, or -1. */
  const steppingRef = useRef(-1);
  const pausedRef = useRef(false);
  const speedRef = useRef(1);
  const msgIdRef = useRef(1);
  const sessionRef = useRef<{ steps: Step[]; idx: number } | null>(null);
  // Bumped when the user closes the work window by hand, so a web step that
  // is staying / waiting on interaction can hand control back to the script.
  const workClosedRef = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // How far the last wait overran, repaid by the next one, so timer
  // granularity doesn't stretch every typed character.
  const overrunRef = useRef(0);
  // Settles when the narration line being spoken over the action has ended.
  const spokenRef = useRef<Promise<unknown>>(Promise.resolve());

  const resetStage = useCallback(() => {
    setStage(idleStage(world));
    setStageKey((k) => k + 1);
    setProgress(null);
    setFinished(false);
    sessionRef.current = null;
  }, [setStage, world]);

  /** Script-time sleep: honours pause and speed; false once the run is stale. */
  const sleep = useCallback(async (ms: number, run: number): Promise<number | false> => {
    let remaining = ms;
    let last = performance.now();
    while (remaining > 0) {
      if (runRef.current !== run) return false;
      const tick = pausedRef.current ? 30 : Math.min(30, remaining / speedRef.current);
      await new Promise((r) => setTimeout(r, tick));
      const now = performance.now();
      if (!pausedRef.current) remaining -= (now - last) * speedRef.current;
      last = now;
    }
    return runRef.current === run ? -remaining : false;
  }, []);

  const wait = useCallback(async (ms: number, run: number): Promise<boolean> => {
    const over = await sleep(ms - overrunRef.current, run);
    if (over === false) return false;
    // Capped so a throttled background tab doesn't come back with a burst.
    overrunRef.current = Math.min(60, over);
    return true;
  }, [sleep]);

  /** Fade the current narration shortly after the next beat has started. */
  const retireCaption = useCallback(async (run: number) => {
    const { caption, captionSeq, captionLeaving } = stageStore.get();
    if (!caption || captionLeaving) return;
    const current = (s: StageState) => s.captionSeq === captionSeq;
    if (await sleep(900, run) === false) return;
    await spokenRef.current;
    setStage((s) => (current(s) ? { ...s, captionLeaving: true } : s));
    if (await sleep(450, run) === false) return;
    setStage((s) => (current(s) ? { ...s, caption: "", captionLeaving: false } : s));
  }, [setStage, sleep, stageStore]);

  const ensureOpen = useCallback((win: WinId) => {
    setStage((s) => ({ ...follow(raise(s, win), win), phase: "desktop" }));
  }, [setStage]);

  const execStep = useCallback(async (step: Step, run: number): Promise<boolean> => {
    const alive = () => runRef.current === run;
    if (["claude", "me", "send", "erase", "calc", "oicq", "notepad", "bbs", "web"].includes(step.kind)) void retireCaption(run);
    switch (step.kind) {
      case "boot": {
        setStage((s) => ({ ...s, phase: "booting", open: [], camera: null, card: null }));
        if (!(await wait(1700, run))) return false;
        sfx.startup();
        setStage((s) => ({ ...s, phase: "desktop" }));
        return wait(900, run);
      }
      case "restart": {
        setStage((s) => ({ ...s, phase: "booting", open: [], camera: null, card: null, caption: s.caption }));
        if (!(await wait(1500, run))) return false;
        sfx.startup();
        setStage((s) => ({ ...s, phase: "desktop" }));
        return wait(700, run);
      }
      case "shutdown":
        setFan("off");
        sfx.shutdown();
        setStage((s) => ({ ...s, phase: "off", open: [], camera: null, card: null }));
        return wait(1200, run);
      case "black":
        setFan("off");
        setStage((s) => ({ ...s, phase: "black", open: [], camera: null, card: null }));
        return wait(500, run);
      case "bsod":
        sfx.bsod();
        setStage((s) => ({ ...s, phase: "bsod", open: [], camera: null, card: null }));
        return wait(2100, run);
      case "wait":
        return wait(step.secs * 1000, run);
      case "open": {
        const { camera } = stageStore.get();
        const pans = camera !== null && camera.win !== step.win;
        ensureOpen(step.win);
        if (step.peer) setStage((s) => ({ ...s, oicqPeer: step.peer ?? s.oicqPeer }));
        if (step.file) setStage((s) => showNote(s, step.file ?? s.noteFile));
        sfx.click();
        return wait((pans ? PACE.camera + PACE.cameraSettle : PACE.open) * 1000, run);
      }
      case "close":
        setStage((s) => ({
          ...s,
          open: s.open.filter((w) => w !== step.win),
          camera: s.camera?.win === step.win ? null : s.camera,
        }));
        return wait(PACE.close * 1000, run);
      case "caption": {
        await spokenRef.current;
        if (!alive()) return false;
        setStage((s) => ({ ...s, caption: step.text, captionSeq: s.captionSeq + 1, captionLeaving: false }));
        const ms = captionSecs(step.text, playVoice(voices[step.text]?.url ?? "")) * 1000;
        if (!step.over) return wait(ms, run);
        spokenRef.current = sleep(ms, run);
        return true;
      }
      case "clock":
        setStage((s) => ({ ...s, clock: step.label }));
        return wait(120, run);
      case "sound":
        playNamed(step.name);
        return wait(step.name === "拨号" ? 2700 : 500, run);
      case "clear":
        setStage((s) => ({ ...s, claudeMsgs: [], oicqMsgs: [], oicqOffline: [], posts: [], notes: {}, noteFile: "", caption: "", camera: null, card: null }));
        return wait(300, run);
      case "claude": {
        ensureOpen("claude");
        setStage((s) => ({ ...s, thinking: true }));
        if (!(await wait(PACE.think * 1000, run))) return false;
        const id = msgIdRef.current++;
        setStage((s) => ({ ...s, thinking: false, claudeMsgs: [...s.claudeMsgs, { id, from: apps.claude.speaker, text: "", mine: false, at: clockTimeOf(s.clock) }] }));
        // Array.from keeps emoji whole while typing.
        const chars = Array.from(step.text);
        for (let i = 1; i <= chars.length; i++) {
          if (!alive()) return false;
          const partial = chars.slice(0, i).join("");
          setStage((s) => ({ ...s, claudeMsgs: s.claudeMsgs.map((m) => (m.id === id ? { ...m, text: partial } : m)) }));
          if (!(await wait(PACE.claudeChar * 1000, run))) return false;
        }
        return wait(PACE.afterClaude * 1000, run);
      }
      case "calc": {
        ensureOpen("claude");
        const id = msgIdRef.current++;
        const { title, rows } = step;
        const show = (ms: number): Msg => ({ id, from: apps.claude.speaker, text: "", mine: false, at: clockTimeOf(stageStore.get().clock), calc: { title, rows, ms } });
        setStage((s) => ({ ...s, claudeMsgs: [...s.claudeMsgs, show(0)] }));
        const end = (PACE.calcCount + rows.length * PACE.calcRow) * 1000;
        for (let ms = 60; ms < end; ms += 60) {
          if (!(await wait(60, run))) return false;
          setStage((s) => ({ ...s, claudeMsgs: s.claudeMsgs.map((m) => (m.id === id ? show(ms) : m)) }));
          if (ms % 120 === 0) sfx.key();
        }
        setStage((s) => ({ ...s, claudeMsgs: s.claudeMsgs.map((m) => (m.id === id ? show(end) : m)) }));
        return wait(PACE.calcHold * 1000, run);
      }
      case "erase": {
        // Typed into the chat in front, thought better of, never sent.
        const front = stageStore.get().open.at(-1);
        const target = front === "claude" || front === "bbs" ? front : "oicq";
        ensureOpen(target);
        setStage((s) => ({ ...s, draft: "", draftTarget: target }));
        const chars = Array.from(step.text);
        for (let i = 1; i <= chars.length; i++) {
          setStage((s) => ({ ...s, draft: chars.slice(0, i).join("") }));
          if (i % 2 === 0) sfx.key();
          if (!(await wait(PACE.typeChar * 1000, run))) return false;
        }
        if (!(await wait(step.staySecs * 1000, run))) return false;
        for (let i = chars.length - 1; i >= 0; i--) {
          setStage((s) => ({ ...s, draft: chars.slice(0, i).join("") }));
          if (i % 2 === 0) sfx.key();
          if (!(await wait(PACE.eraseChar * 1000, run))) return false;
        }
        setStage((s) => ({ ...s, draftTarget: null }));
        return wait(PACE.afterErase * 1000, run);
      }
      case "me":
      case "send": {
        // 发送 goes to whichever is in front: the forum's reply box, else OICQ.
        const target = step.kind === "me" ? "claude" : stageStore.get().open.at(-1) === "bbs" ? "bbs" : "oicq";
        ensureOpen(target);
        setStage((s) => ({ ...s, draft: "", draftTarget: target }));
        const chars = Array.from(step.text);
        for (let i = 1; i <= chars.length; i++) {
          if (!alive()) return false;
          setStage((s) => ({ ...s, draft: chars.slice(0, i).join("") }));
          if (i % 2 === 0) sfx.key();
          if (!(await wait(PACE.typeChar * 1000, run))) return false;
        }
        if (!(await wait(PACE.beforeSend * 1000, run))) return false;
        sfx.send();
        const id = msgIdRef.current++;
        setStage((s) => ({
          ...s,
          draft: "",
          draftTarget: null,
          claudeMsgs: target === "claude" ? [...s.claudeMsgs, { id, from: world.hero, text: step.text, mine: true, at: clockTimeOf(s.clock) }] : s.claudeMsgs,
          oicqMsgs: target === "oicq" ? [...s.oicqMsgs, { id, from: world.hero, text: step.text, mine: true, at: clockTimeOf(s.clock), peer: s.oicqPeer }] : s.oicqMsgs,
          posts: target === "bbs" ? [...s.posts, { id, title: `${world.hero} 回复：`, body: step.text, mine: true }] : s.posts,
        }));
        return wait(PACE.afterSend * 1000, run);
      }
      case "oicq": {
        setStage((s) => ({ ...follow(raise(s, "oicq"), "oicq"), oicqPeer: step.peer, phase: "desktop" }));
        sfx.didi();
        const id = msgIdRef.current++;
        setStage((s) => ({ ...s, oicqMsgs: [...s.oicqMsgs, { id, from: step.peer, text: step.text, mine: false, at: clockTimeOf(s.clock), peer: step.peer }] }));
        return wait(PACE.message(step.text) * 1000, run);
      }
      case "presence":
        setStage((s) => {
          const others = s.oicqOffline.filter((p) => p !== step.peer);
          return { ...s, oicqOffline: step.online ? others : [...others, step.peer] };
        });
        return wait(500, run);
      case "avatar":
        setStage((s) => ({ ...s, oicqLooks: { ...s.oicqLooks, [step.peer]: step.look } }));
        return true;
      case "fan":
        setFan(step.level);
        return wait(100, run);
      case "notepad": {
        ensureOpen("notepad");
        // Each 记事本 line is its own note, set off from the one before.
        const file = step.file ?? stageStore.get().noteFile;
        const write = (edit: (text: string) => string) =>
          setStage((s) => ({ ...s, notes: { ...s.notes, [file]: edit(s.notes[file] ?? "") } }));
        setStage((s) => showNote(s, file));
        write((text) => (text ? `${text.trimEnd()}\n\n` : text));
        const chars = Array.from(step.text);
        for (let i = 1; i <= chars.length; i++) {
          if (!alive()) return false;
          const ch = chars[i - 1] ?? "";
          write((text) => text + ch);
          if (i % 3 === 0) sfx.key();
          if (!(await wait(65, run))) return false;
        }
        return wait(500, run);
      }
      case "recycle":
        setStage((s) => ({ ...s, bin: [...s.bin.filter((f) => f.name !== step.file), { name: step.file, text: step.text }] }));
        return true;
      case "bbs": {
        ensureOpen("bbs");
        sfx.click();
        const id = msgIdRef.current++;
        setStage((s) => ({ ...s, posts: [...s.posts, { id, title: step.title, body: step.body }] }));
        return wait(step.staySecs * 1000, run);
      }
      case "unpost": {
        ensureOpen("bbs");
        const hit = (p: Post) => p.title.includes(step.title);
        setStage((s) => ({ ...s, posts: s.posts.map((p) => (hit(p) ? { ...p, leaving: true } : p)) }));
        // Matches the .post-leaving fade.
        if (!(await wait(700, run))) return false;
        setStage((s) => ({ ...s, posts: s.posts.filter((p) => !p.leaving) }));
        return wait(PACE.unpost * 1000 - 700, run);
      }
      case "web": {
        const closedBefore = workClosedRef.current;
        sfx.click();
        setStage((s) => ({
          ...raise(s, "work"),
          phase: "desktop",
          work: {
            url: step.url,
            title: step.title,
            seq: (s.work?.seq ?? 0) + 1,
            loaded: false,
            waiting: step.waitClick,
          },
        }));
        // Let the "正在连接" beat play before the stay clock starts.
        if (!(await wait(1000, run))) return false;
        if (step.waitClick) {
          // Script holds here while the user plays in the window; closing
          // it with the × (in-world) resumes the story.
          while (workClosedRef.current === closedBefore) {
            if (!alive()) return false;
            await new Promise((r) => setTimeout(r, 80));
          }
          setStage((s) => (s.work ? { ...s, work: { ...s.work, waiting: false } } : s));
          return wait(350, run);
        }
        if (step.staySecs !== null) {
          // Timed showcase: auto-close at the end, or earlier if the user
          // closes the window by hand.
          let remaining = step.staySecs * 1000;
          let last = performance.now();
          while (remaining > 0 && workClosedRef.current === closedBefore) {
            if (!alive()) return false;
            await new Promise((r) => setTimeout(r, 40));
            const now = performance.now();
            if (!pausedRef.current) remaining -= (now - last) * speedRef.current;
            last = now;
          }
          if (!alive()) return false;
          setStage((s) => ({ ...s, open: s.open.filter((w) => w !== "work") }));
          return wait(350, run);
        }
        // No stay / wait: window stays up, story rolls on; 关闭网页 closes it.
        return wait(300, run);
      }
      case "camera": {
        if (step.win) {
          ensureOpen(step.win);
          setStage((s) => ({
            ...s,
            camera: { win: step.win as string, scale: step.scale, seq: (s.camera?.seq ?? 0) + 1 },
          }));
        } else {
          setStage((s) => ({ ...s, camera: null }));
        }
        // Let the push-in / pull-back finish before the next line lands.
        return wait((PACE.camera + PACE.cameraSettle) * 1000, run);
      }
      case "card": {
        const seq = (stageStore.get().card?.seq ?? 0) + 1;
        setStage((s) => ({ ...s, card: { title: step.title, sub: step.sub, seq, leaving: false } }));
        if (!(await wait(step.staySecs * 1000, run))) return false;
        setStage((s) => (s.card?.seq === seq ? { ...s, card: { ...s.card, leaving: true } } : s));
        if (!(await wait(320, run))) return false;
        setStage((s) => (s.card?.seq === seq ? { ...s, card: null } : s));
        return wait(150, run);
      }
      case "mouseHide":
        setStage((s) => ({ ...s, cursor: { ...s.cursor, visible: false, pressed: false } }));
        return wait(200, run);
      case "mouse": {
        const cur = stageStore.get();
        const front = cur.open[cur.open.length - 1] ?? "claude";
        let target: CursorTarget;
        if (step.file) ensureOpen("recycle");
        if (step.file) target = { type: "file", win: step.file };
        else if (step.target === "start") target = { type: "start", win: "start" };
        else if (step.target === "send") target = { type: "send", win: front === "oicq" || front === "bbs" ? front : "claude" };
        else if (step.target === "close") target = { type: "close", win: front };
        else if (step.target === "computer" || step.target === "recycle") target = { type: "icon", win: step.target };
        else target = { type: cur.open.includes(step.target) ? "win" : "icon", win: step.target };
        setStage((s) => ({
          ...s,
          phase: s.phase === "desktop" ? s.phase : "desktop",
          cursor: { ...s.cursor, visible: true, target, mode: step.mode, seq: s.cursor.seq + 1, pressed: false },
        }));
        // Glide time matches the cursor CSS transition in Desktop.
        if (!(await wait(920, run))) return false;
        if (step.mode === "move") return wait(180, run);
        const press = (act: boolean) =>
          setStage((s) => ({
            ...s,
            cursor: { ...s.cursor, pressed: true, actionSeq: act ? s.cursor.actionSeq + 1 : s.cursor.actionSeq },
          }));
        const release = () => setStage((s) => ({ ...s, cursor: { ...s.cursor, pressed: false } }));
        if (step.mode === "double") {
          press(false);
          if (!(await wait(150, run))) return false;
          release();
          if (!(await wait(140, run))) return false;
        }
        press(true);
        if (!(await wait(220, run))) return false;
        release();
        return wait(260, run);
      }
      case "end":
        return wait(400, run);
    }
  }, [apps, ensureOpen, retireCaption, setStage, stageStore, voices, wait, world]);

  const startSession = useCallback(() => {
    setFan("off");
    stopVoice();
    const { steps } = parseScript(draftScript, apps);
    sessionRef.current = { steps, idx: 0 };
    overrunRef.current = 0;
    setStage(blankStage(world));
    setStageKey((k) => k + 1);
    setFinished(false);
    setProgress({ idx: 0, total: steps.length });
    return steps;
  }, [apps, draftScript, setStage, world]);

  const voiceUrls = useMemo(
    () => parsed.steps.flatMap((s) => (s.kind === "caption" ? voices[s.text]?.url ?? [] : [])),
    [parsed.steps, voices],
  );

  const play = useCallback(async () => {
    unlockAudio();
    const run = ++runRef.current;
    pausedRef.current = false;
    setPaused(false);
    setSoundPaused(false);
    const steps = startSession();
    setPlaying(true);
    await loadVoices(voiceUrls);
    const session = sessionRef.current;
    if (!session) return;
    while (session.idx < steps.length) {
      if (runRef.current !== run) return;
      const step = steps[session.idx];
      if (!step) break;
      setProgress({ idx: session.idx + 1, total: steps.length });
      const ok = await execStep(step, run);
      if (!ok || runRef.current !== run) return;
      session.idx++;
    }
    if (runRef.current === run) {
      setFan("off");
      setPlaying(false);
      setFinished(true);
    }
  }, [execStep, startSession, voiceUrls]);

  const stepOnce = useCallback(async () => {
    unlockAudio();
    // A second click while a step is still running would play it twice.
    if (playing || steppingRef.current === runRef.current) return;
    const run = ++runRef.current;
    steppingRef.current = run;
    let session = sessionRef.current;
    if (!session || session.idx >= session.steps.length) {
      startSession();
      session = sessionRef.current;
      if (!session) return;
      await Promise.all([new Promise((r) => setTimeout(r, 60)), loadVoices(voiceUrls)]);
      if (runRef.current !== run) return;
    }
    pausedRef.current = false;
    setPaused(false);
    setSoundPaused(false);
    const step = session.steps[session.idx];
    if (!step) return;
    setProgress({ idx: session.idx + 1, total: session.steps.length });
    const ok = await execStep(step, run);
    if (steppingRef.current === run) steppingRef.current = -1;
    if (ok) {
      session.idx++;
      if (session.idx >= session.steps.length) setFinished(true);
    }
  }, [execStep, playing, startSession, voiceUrls]);

  function stopPlayback() {
    runRef.current++;
    setFan("off");
    stopVoice();
    setPlaying(false);
    setPaused(false);
    pausedRef.current = false;
    setSoundPaused(false);
  }

  // Switching to another show unmounts this player mid-scene.
  useEffect(() => () => {
    runRef.current++;
    setFan("off");
    stopVoice();
    setVoiceRate(1);
    setSoundPaused(false);
    setMuted(false);
  }, []);

  const togglePause = () => {
    pausedRef.current = !pausedRef.current;
    setPaused(pausedRef.current);
    setSoundPaused(pausedRef.current);
  };

  const enterRecording = () => {
    unlockAudio();
    void loadVoices(voiceUrls);
    setRecording(true);
    setCountdown(3);
  };

  useEffect(() => {
    if (countdown === null) return;
    if (countdown === 0) {
      setCountdown(null);
      void play();
      return;
    }
    const t = setTimeout(() => setCountdown((c) => (c === null ? null : c - 1)), 650);
    return () => clearTimeout(t);
  }, [countdown, play]);

  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setRecording(false);
        setCountdown(null);
        stopPlayback();
      }
      if (e.key === " ") {
        e.preventDefault();
        if (playing) togglePause();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [recording, playing]);

  const insertSnippet = (text: string) => {
    const el = textareaRef.current;
    if (!el) {
      setDraftScript((s) => `${s.replace(/\n*$/, "\n")}${text}`);
      return;
    }
    const start = el.selectionStart ?? draftScript.length;
    const before = draftScript.slice(0, start);
    const after = draftScript.slice(el.selectionEnd ?? start);
    const prefix = before && !before.endsWith("\n") ? "\n" : "";
    const next = `${before}${prefix}${text}${after.startsWith("\n") || !after ? after : `\n${after}`}`;
    setDraftScript(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = before.length + prefix.length + text.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const stageBox = (
    <div
      className="relative mx-auto w-full overflow-hidden bg-black shadow-[0_18px_50px_rgba(0,0,0,0.45)]"
      style={{
        aspectRatio: aspect.replace(":", " / "),
        maxWidth: recording ? `min(100vw, calc(100dvh * ${aspect === "9:16" ? "9 / 16" : aspect === "4:3" ? "4 / 3" : "16 / 9"}))` : aspect === "9:16" ? 430 : aspect === "4:3" ? 780 : 900,
        maxHeight: recording ? "100dvh" : undefined,
      }}
    >
      <Stage
        key={stageKey}
        world={world}
        store={stageStore}
        aspect={aspect}
        showCaption={showCaption}
        speed={speed}
        onCloseWindow={(win) => { if (win === "work") workClosedRef.current++; }}
      />
      {countdown !== null && countdown > 0 && (
        <div className="absolute inset-0 z-[60] flex items-center justify-center bg-black/55">
          <span className="text-8xl font-black text-white">{countdown}</span>
        </div>
      )}
    </div>
  );

  if (recording) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black">
        {stageBox}
        {/* On a narrow window this sits over the stage, so it hides once the take starts. */}
        <button
          type="button"
          aria-label="退出录制模式"
          className={`absolute right-3 top-3 z-[70] rounded-full bg-black/60 px-3 py-1.5 text-sm text-white transition-opacity ${countdown === null ? "opacity-0 hover:opacity-100 focus-visible:opacity-100" : ""}`}
          onClick={() => { setRecording(false); setCountdown(null); stopPlayback(); }}
        >
          退出录制 (Esc)
        </button>
      </div>
    );
  }

  const estSecs = Math.round(estimateSecs(parsed.steps, (text) => voices[text]?.secs ?? 0));
  const est = estSecs >= 60 ? `${Math.floor(estSecs / 60)} 分 ${String(estSecs % 60).padStart(2, "0")} 秒` : `${estSecs} 秒`;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <main className="mx-auto max-w-7xl px-3 pb-10 pt-3 sm:px-5">
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_450px]">
          {/* stage + controls */}
          <section aria-label="桌面舞台">
            {stageBox}

            <div className="mx-auto mt-3 w-full" style={{ maxWidth: aspect === "9:16" ? 430 : aspect === "4:3" ? 780 : 900 }}>
              <div className="flex flex-wrap items-center gap-2">
                {!playing ? (
                  <button type="button" onClick={() => void play()} className="rounded-lg bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--on-accent)]">
                    ▶ 播放{finished ? "（重播）" : ""}
                  </button>
                ) : (
                  <button type="button" onClick={togglePause} className="rounded-lg bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--on-accent)]">
                    {paused ? "▶ 继续" : "⏸ 暂停"}
                  </button>
                )}
                <button type="button" onClick={() => void stepOnce()} disabled={playing} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 disabled:opacity-40">
                  单步
                </button>
                <button type="button" onClick={() => { stopPlayback(); resetStage(); }} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5">
                  重置桌面
                </button>
                <button type="button" onClick={enterRecording} className="rounded-lg bg-[#c0392b] px-4 py-2.5 font-bold text-white">
                  ● 录制模式
                </button>
                <label className="ml-auto flex items-center gap-1.5 text-sm text-[var(--dim)]">
                  速度
                  <select
                    aria-label="播放速度"
                    value={speed}
                    onChange={(e) => { const v = Number(e.target.value); setSpeed(v); speedRef.current = v; setVoiceRate(v); }}
                    className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-[var(--text)]"
                  >
                    <option value={0.5}>0.5x</option>
                    <option value={1}>1x</option>
                    <option value={1.5}>1.5x</option>
                    <option value={2}>2x</option>
                  </select>
                </label>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                <div className="flex overflow-hidden rounded-lg border border-[var(--border)]" role="group" aria-label="舞台比例">
                  {(["9:16", "4:3", "16:9"] as Aspect[]).map((a) => (
                    <button
                      key={a}
                      type="button"
                      aria-pressed={aspect === a}
                      onClick={() => setAspect(a)}
                      className={`px-3 py-1.5 ${aspect === a ? "bg-[var(--accent)] font-bold text-[var(--on-accent)]" : "bg-[var(--surface)]"}`}
                    >
                      {a}{a === "9:16" ? " 竖屏" : ""}
                    </button>
                  ))}
                </div>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={showCaption} onChange={(e) => setShowCaption(e.target.checked)} className="h-4 w-4" />
                  旁白字幕
                </label>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={!mutedState}
                    onChange={(e) => { setMutedState(!e.target.checked); setMuted(!e.target.checked); }}
                    className="h-4 w-4"
                  />
                  音效
                </label>
                <span className="ml-auto text-[var(--dim)]" role="status">
                  {progress ? `第 ${progress.idx}/${progress.total} 步` : `${parsed.steps.length} 步 · 约 ${est}`}
                  {finished && !playing ? " · 演完了" : ""}
                </span>
              </div>
              {progress && (
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--border)]" aria-hidden>
                  <div className="h-full bg-[var(--accent)] transition-all" style={{ width: `${(progress.idx / Math.max(1, progress.total)) * 100}%` }} />
                </div>
              )}
              <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">
                录抖音：选 <b className="text-[var(--text)]">9:16 竖屏</b>，点「录制模式」，3 秒倒计时后自动开演，
                用手机录屏或 OBS 录这个窗口即可。开演后「退出录制」会隐藏，按 Esc 或点画面右上角退出。桌面图标可以双击打开，窗口能拖动，开始菜单和关机都是真的。
              </p>
              <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
                镜头与鼠标：<code className="text-[var(--text)]">{inShowWords("镜头 OICQ", apps)}</code> 推近到窗口（字变大，关键台词用），
                <code className="text-[var(--text)]">镜头 全景</code> 拉回；<code className="text-[var(--text)]">黑屏卡 15:06</code> 是黑屏大字转场；
                <code className="text-[var(--text)]">{inShowWords("鼠标双击 OICQ", apps)}</code>、<code className="text-[var(--text)]">鼠标点击 开始</code> 让假鼠标滑过去真的点，
                <code className="text-[var(--text)]">鼠标隐藏</code> 收起来。
              </p>
              <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
                展示本地作品：剧本里写 <code className="text-[var(--text)]">打开网页 http://127.0.0.1:5173/ 标题=我的作品 等待点击</code>，
                桌面会弹出 IE 窗口真加载你的页面，剧情停住等你操作，玩完点窗口右上角 × 就接着演；
                把「等待点击」换成 <code className="text-[var(--text)]">停留=15</code> 则是展示 15 秒自动关窗。
                只支持 127.0.0.1，所以要先在本机把服务跑起来，并在<b className="text-[var(--text)]">同一台电脑的 Chrome</b> 里打开本页录制
                （手机上打开时 127.0.0.1 指的是手机自己，连不到电脑）。
              </p>
            </div>
          </section>

          {/* episodes + editor */}
          <section aria-label="剧集与剧本编辑" className="min-w-0">
            {picker}
            <h2 className="text-base font-bold">剧集 · 《{show.series}》</h2>
            {saved.isError && <p className="mt-1 text-sm text-[#c0392b]">保存的剧集没加载出来，先用内置的 {builtins.length} 集。</p>}
            <div className="mt-2 flex flex-wrap gap-1.5">
              {episodes.map((ep) => (
                <button
                  key={ep.slug}
                  type="button"
                  aria-pressed={ep.slug === selectedSlug}
                  onClick={() => { loadedSlugRef.current = ep.slug; selectEpisode(ep); }}
                  className={`rounded-full border px-3 py-1.5 text-sm ${ep.slug === selectedSlug ? "border-transparent bg-[var(--accent)] font-bold text-[var(--on-accent)]" : "border-[var(--border)] bg-[var(--surface)]"}`}
                >
                  {ep.title}
                  {ep.source === "edited" && <span className="ml-1 text-xs opacity-75">已改</span>}
                  {ep.source === "user" && <span className="ml-1 text-xs opacity-75">自创</span>}
                </button>
              ))}
            </div>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                disabled={createEpisode.isPending}
                onClick={() => createEpisode.mutate({
                  title: `第${episodes.length + 1}集 · 未命名`,
                  script: inShowWords(`# 新的一集，改完点保存\n时间 ${world.clock}\n旁白：故事从这里开始。\nOICQ 朋友：在吗？\n发送：在，怎么了\n等待 1\n结束`, apps),
                })}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm disabled:opacity-40"
              >
                ＋ 新建一集
              </button>
              <button
                type="button"
                disabled={createEpisode.isPending}
                onClick={() => createEpisode.mutate({ title: `${draftTitle} 副本`, script: draftScript })}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm disabled:opacity-40"
              >
                复制当前集
              </button>
            </div>

            <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
              <p className="text-sm font-bold">
                GitHub 维护 ·{" "}
                <a
                  href="https://github.com/h-yu-u/screenlife"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[var(--accent)] underline"
                >
                  h-yu-u/screenlife
                </a>
              </p>
              <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
                剧本以仓库为准：所有剧列在 <code className="text-[var(--text)]">shows.json</code>，
                这部剧的清单和设定在 <code className="text-[var(--text)]">{loaded.manifest}</code>。在仓库改完提交，点同步拉最新版；
                在这里改的，导出文件覆盖回仓库提交。播放器界面源码也在仓库的 <code className="text-[var(--text)]">player/</code>，
                本机 <code className="text-[var(--text)]">npm run dev</code> 打开 127.0.0.1:2000 就能跑同一套界面。
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {confirmSync ? (
                  <>
                    <button
                      type="button"
                      disabled={syncGithub.isPending}
                      onClick={() => syncGithub.mutate()}
                      className="rounded-lg bg-[var(--accent)] px-3 py-2 text-sm font-bold text-[var(--on-accent)] disabled:opacity-40"
                    >
                      {syncGithub.isPending ? "同步中…" : "确认同步（所有剧，覆盖这里保存的同名集）"}
                    </button>
                    <button type="button" onClick={() => setConfirmSync(false)} className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm">
                      算了
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmSync(true)}
                    className="rounded-lg bg-[var(--accent)] px-3 py-2 text-sm font-bold text-[var(--on-accent)]"
                  >
                    从 GitHub 同步剧本
                  </button>
                )}
                <button type="button" onClick={exportEpisode} className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm">
                  导出当前集文件
                </button>
                <label className="cursor-pointer rounded-lg border border-[var(--border)] px-3 py-2 text-sm">
                  导入剧本文件
                  <input
                    type="file"
                    accept=".txt,.md,text/plain"
                    aria-label="导入剧本文件"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void importEpisode(file);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
              {githubNotice && <p className="mt-2 text-sm text-[var(--dim)]" role="status">{githubNotice}</p>}
            </div>

            <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
              <label htmlFor="ep-title" className="text-sm font-bold">标题</label>
              <input
                id="ep-title"
                {...FIELDS.saveEpisode.title}
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2"
              />
              <label htmlFor="ep-script" className="mt-3 block text-sm font-bold">
                剧本 <span className="font-normal text-[var(--dim)]">（改完直接点播放预览，满意了再保存）</span>
              </label>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {SNIPPETS.map((s) => (
                  <button key={s.label} type="button" onClick={() => insertSnippet(inShowWords(s.text, apps))} className="rounded-md bg-[var(--bg)] px-2 py-1 text-xs text-[var(--dim)] hover:text-[var(--text)]" style={{ minHeight: 28 }}>
                    ＋{inShowWords(s.label, apps)}
                  </button>
                ))}
              </div>
              <textarea
                id="ep-script"
                {...FIELDS.saveEpisode.script}
                ref={textareaRef}
                value={draftScript}
                onChange={(e) => setDraftScript(e.target.value)}
                rows={20}
                spellCheck={false}
                className="mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-[13px] leading-relaxed"
              />
              {parsed.errors.length > 0 && (
                <div className="mt-2 rounded-lg bg-[#c0392b]/10 px-3 py-2 text-sm text-[#c0392b]" role="alert">
                  <p className="font-bold">这几行没看懂，播放时会跳过：</p>
                  {parsed.errors.slice(0, 5).map((e) => (
                    <p key={e.line} className="font-mono text-xs">第 {e.line} 行：{e.text}</p>
                  ))}
                </div>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={save.isPending || !draftTitle.trim()}
                  onClick={() => save.mutate()}
                  className="rounded-lg bg-[var(--accent)] px-4 py-2 font-bold text-[var(--on-accent)] disabled:opacity-40"
                >
                  {save.isPending ? "保存中…" : dirty ? "保存修改" : "已保存"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(draftScript).then(
                      () => setNotice("剧本已复制。"),
                      () => setNotice("复制失败，手动选中复制吧。"),
                    );
                  }}
                  className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm"
                >
                  复制剧本
                </button>
                {selected && selected.source !== "builtin" && (
                  confirmDelete ? (
                    <>
                      <button type="button" onClick={() => remove.mutate()} disabled={remove.isPending} className="rounded-lg bg-[#c0392b] px-3 py-2 text-sm font-bold text-white disabled:opacity-40">
                        {selected.source === "edited" ? "确认恢复内置版" : "确认删除"}
                      </button>
                      <button type="button" onClick={() => setConfirmDelete(false)} className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm">算了</button>
                    </>
                  ) : (
                    <button type="button" onClick={() => setConfirmDelete(true)} className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm text-[#c0392b]">
                      {selected.source === "edited" ? "恢复内置版" : "删除这一集"}
                    </button>
                  )
                )}
                {dirty && <span className="text-sm text-[var(--dim)]">有未保存的修改</span>}
              </div>
              {notice && <p className="mt-2 text-sm text-[var(--dim)]" role="status">{notice}</p>}
              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-bold">剧本怎么写</summary>
                <pre className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-[var(--bg)] p-3 font-mono text-xs leading-relaxed">{dslHelp(apps)}</pre>
              </details>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
