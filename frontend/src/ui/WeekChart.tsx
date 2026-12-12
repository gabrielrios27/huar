import { useState } from "react";

import type { Payment } from "../chain/store";
import { weekOf } from "../chain/week";
import { useI18n } from "../i18n";
import { fmtAda } from "./amount";

const W = 280;
const H = 92;
const BASE = 74;

/**
 * The week's spending: one bar per day of the cap's period, against the cap,
 * and where the money went. A single series, so no legend: the title names it.
 */
export function WeekChart({
  payments,
  periodMs,
  cap,
  now,
  labelOf,
}: {
  payments: Payment[];
  periodMs: number;
  cap: bigint;
  now: number;
  labelOf: (l: string) => string;
}) {
  const { t, lang } = useI18n();
  const [hover, setHover] = useState<number | null>(null);
  const { days, payees, total } = weekOf(payments, now, periodMs);
  const top = days.reduce((m, d) => (d.lovelace > m ? d.lovelace : m), 0n);
  const scale = top > 0n ? top : 1n;
  const slot = W / days.length;
  const bar = Math.min(22, slot - 8);
  // The cap's days start at 00:00 UTC; a day is named by its middle, so it reads
  // right in the owner's own time zone (off by at most half a day at its edges).
  const mid = (ms: number) => ms + 43_200_000;
  const day = (ms: number) =>
    new Intl.DateTimeFormat(lang, { weekday: "short" }).format(mid(ms));
  const dayLong = (ms: number) =>
    new Intl.DateTimeFormat(lang, {
      weekday: "long",
      day: "numeric",
      month: "short",
    }).format(mid(ms));
  const today = days.findIndex(
    (d, i) =>
      now >= d.start && (i === days.length - 1 || now < days[i + 1].start),
  );
  const left = cap > total ? cap - total : 0n;
  const h = hover !== null ? days[hover] : null;

  return (
    <figure className="week" aria-labelledby="week-title">
      <figcaption className="week-head">
        <span id="week-title" className="caps">
          {t("week.title")}
        </span>
        <span className="week-sum">
          {t("week.sum", { spent: fmtAda(total), left: fmtAda(left) })}
        </span>
      </figcaption>
      {total > 0n && (
        <div className="week-plot">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={t("week.aria", {
              spent: fmtAda(total),
              cap: fmtAda(cap),
            })}
            onMouseLeave={() => setHover(null)}
          >
            <line
              x1="0"
              x2={W}
              y1={BASE + 0.5}
              y2={BASE + 0.5}
              className="week-axis"
            />
            {days.map((d, i) => {
              const x = i * slot + (slot - bar) / 2;
              const hgt =
                d.lovelace > 0n
                  ? Math.max(3, Number((d.lovelace * 64n) / scale))
                  : 0;
              return (
                <g
                  key={d.start}
                  onMouseEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  tabIndex={d.count ? 0 : -1}
                  aria-label={`${dayLong(d.start)}: ${fmtAda(d.lovelace)} ADA`}
                >
                  {/* The hit area is the whole day, wider than the bar. */}
                  <rect
                    x={i * slot}
                    y="0"
                    width={slot}
                    height={H}
                    fill="transparent"
                  />
                  {hgt > 0 && (
                    <path
                      className={`week-bar ${hover === i ? "is-hover" : ""}`}
                      d={roundedTop(x, BASE - hgt, bar, hgt, Math.min(4, hgt))}
                    />
                  )}
                  <text
                    x={i * slot + slot / 2}
                    y={H - 4}
                    textAnchor="middle"
                    className={`week-day ${i === today ? "is-today" : ""}`}
                  >
                    {day(d.start)}
                  </text>
                </g>
              );
            })}
          </svg>
          {h && (
            <div
              className="week-tip"
              role="status"
              style={{ left: `${((hover! + 0.5) / days.length) * 100}%` }}
            >
              <b>{fmtAda(h.lovelace)} ADA</b>
              <span>{dayLong(h.start)}</span>
              <span>
                {h.count === 1 ? t("week.one") : t("week.many", { n: h.count })}
              </span>
            </div>
          )}
        </div>
      )}
      {payees.length > 0 && (
        <ul className="week-payees">
          {payees.slice(0, 3).map((p) => (
            <li key={p.label}>
              <span className="week-payee">{labelOf(p.label)}</span>
              <span className="week-meter" aria-hidden="true">
                <i
                  style={{
                    width: `${Number((p.lovelace * 1000n) / (total || 1n)) / 10}%`,
                  }}
                />
              </span>
              <span className="week-amt">{fmtAda(p.lovelace)} ADA</span>
            </li>
          ))}
        </ul>
      )}
      <table className="sr-only">
        <caption>{t("week.title")}</caption>
        <tbody>
          {days.map((d) => (
            <tr key={d.start}>
              <th scope="row">{dayLong(d.start)}</th>
              <td>{fmtAda(d.lovelace)} ADA</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** A bar with its top corners rounded and its foot square on the baseline. */
function roundedTop(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): string {
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
