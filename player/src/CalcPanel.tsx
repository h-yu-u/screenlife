// 推演: Claude working something out on screen. Numbers race up, then the
// results come in one by one. Drawn purely from `ms`, so pause and speed hold.
import { PACE } from "./script";

export interface CalcRow { label: string; value: string }
export interface Calc { title: string; rows: CalcRow[]; ms: number }

const COUNT_MS = PACE.calcCount * 1000;
const ROW_MS = PACE.calcRow * 1000;

/** Repeatable noise, so a frame always looks the same for the same moment. */
const noise = (seed: number) => {
  const x = Math.sin(seed * 127.1) * 43758.5453;
  return x - Math.floor(x);
};

const percentOf = (value: string) => {
  const m = value.match(/^([\d.]+)\s*%$/);
  return m ? Number(m[1]) : null;
};

export function CalcPanel({ calc: { title, rows, ms } }: { calc: Calc }) {
  const counted = Math.min(1, ms / COUNT_MS);
  const eased = 1 - (1 - counted) ** 3;
  // Dates and small numbers stay put; only the big ones race.
  const heading = title.replace(/\d{4,}/g, (n) => Math.round(Number(n) * eased).toLocaleString("en-US"));
  const tick = Math.floor(ms / 60);
  const hex = Array.from({ length: 11 }, (_, i) => Math.floor(noise(tick * 13 + i) * 256).toString(16).padStart(2, "0")).join(" ").toUpperCase();

  const percents = rows.map((r) => percentOf(r.value));
  const best = Math.max(...percents.map((p) => p ?? 0));
  const done = ms >= COUNT_MS + rows.length * ROW_MS;

  return (
    <div className="win98-bevel-in mt-1 px-2.5 py-2 text-[13px] leading-relaxed" style={{ background: "#050b07", color: "#4dff7c" }}>
      <div className="whitespace-pre-line font-bold">{heading}</div>
      <div className="my-1.5 h-1.5 bg-[#0c3a1a]"><div className="h-full bg-[#4dff7c]" style={{ width: `${eased * 100}%` }} /></div>
      {counted < 1 && <div className="overflow-hidden whitespace-nowrap font-mono text-[12px] opacity-60">{hex}</div>}
      {rows.map((row, i) => {
        const age = ms - COUNT_MS - i * ROW_MS;
        if (age < 0) return null;
        const settled = age >= ROW_MS * 0.6;
        const percent = percents[i] ?? null;
        const value = settled ? row.value : row.value.replace(/\d/g, (_, at: number) => String(Math.floor(noise(tick * 7 + i * 31 + at) * 10)));
        const tone = !settled || percent === null ? "" : percent === 0 ? "text-[#ff5c5c]" : done && percent === best ? "text-[#ffd84d]" : "";
        return (
          <div key={i} className={`mt-0.5 ${tone}`}>
            <div className="flex items-baseline justify-between gap-3">
              <span>{row.label}</span>
              <span className={percent === null ? "" : "text-[20px] font-black leading-none tabular-nums"}>{row.value ? value : "✓"}</span>
            </div>
            {percent !== null && (
              <div className="mt-0.5 h-1 bg-[#0c3a1a]">
                <div className="h-full bg-current" style={{ width: `${settled ? percent : 0}%`, transition: "width 0.3s ease-out" }} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
