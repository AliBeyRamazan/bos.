// The overview charts the results pages share (grades, attendance, free work, exams): a table of
// subjects against platoons coloured by a measure, a week-by-week line against a reference with a
// strip of its own underneath, and the platoons as bars by birləşmə. What is measured, its scale and
// its words come from the page.
import { Fragment, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { PlatoonGroup } from '@/app/lib/platoon-groups';
import { cn } from '@/app/components/ui/utils';
import { formatDate } from '@backend/services/dates';
import { ordinal } from '@backend/services/ordinals';

// The width of a box in pixels, so an SVG is drawn at its real size (text stays the size it is meant to be).
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    setWidth(box.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setWidth(box.clientWidth));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

export const weekLabel = (monday: string) => {
  const end = new Date(Date.parse(`${monday}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
  return `${formatDate(monday).slice(0, 5)} – ${formatDate(end)}`;
};

// ---------------------------------------------------------------------------------------------
// Heat table

// A step of a heat scale: from `min` up, this colour and the legend's words. Steps run from the
// highest down; the last one catches the rest.
export type HeatStep = { min: number; className: string; label: string };
export type HeatCell = { value: number; text: string; title: string };

export const stepFor = (steps: HeatStep[], value: number) => steps.find((step) => value >= step.min) || steps[steps.length - 1];

export function HeatLegend({ steps, label }: { steps: HeatStep[]; label: string }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-slate-600" aria-label={label}>
      {[...steps].reverse().map((step) => (
        <li key={step.label} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className={cn('h-3 w-5 rounded-[3px] ring-1 ring-inset ring-slate-900/5', step.className)} />
          {step.label}
        </li>
      ))}
      <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="flex h-3 w-5 items-center justify-center rounded-[3px] bg-slate-50 text-[9px] text-slate-400">·</span>məlumat yoxdur</li>
    </ul>
  );
}

export type HeatRow = { key: string; label: string; section?: string };

// Rows (subjects) down the side in their sections, platoons across by birləşmə (the İT platoons
// together last); each cell coloured by its step and opening on a click. The last column and the
// last row are the rows' and the platoons' totals.
export function HeatTable({ caption, rows, groups, steps, cell, rowTotal, columnTotal, grandTotal, onOpen, testId, cellTestId, totalLabel = 'Cəmi' }: {
  caption: string;
  totalLabel?: string;
  rows: HeatRow[];
  groups: PlatoonGroup[];
  steps: HeatStep[];
  cell: (team: number, row: HeatRow) => HeatCell | null;
  rowTotal: (row: HeatRow) => HeatCell | null;
  columnTotal: (team: number) => HeatCell | null;
  grandTotal: HeatCell | null;
  onOpen: (team: number, row: HeatRow) => void;
  testId: string;
  cellTestId: string;
}) {
  const columns = groups.flatMap((group) => group.teams.map((team) => ({ team: Number(team), group })));
  const sideCell = 'sticky left-0 z-[1] bg-white pr-3 text-left';
  const lowest = steps[steps.length - 1];
  // A total in the lowest step is told by its colour of text: it is the one to look at.
  const totalTone = (total: HeatCell | null) => (total === null ? 'text-meta' : stepFor(steps, total.value) === lowest ? 'text-danger' : 'text-slate-900');
  let section: string | undefined;

  return (
    <div className="overflow-x-auto pb-1" data-testid={testId}>
      <table className="border-separate border-spacing-[2px] text-xs">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th rowSpan={2} scope="col" className={cn(sideCell, 'min-w-[8.5rem] align-bottom text-[11px] font-semibold uppercase tracking-wide text-slate-600 sm:min-w-[12rem]')}>Fənn</th>
            {groups.map((group) => (
              <th key={group.key} colSpan={group.teams.length} scope="colgroup" className={cn('whitespace-nowrap rounded-md px-1.5 py-1 text-[10px] font-bold uppercase tracking-wide', group.it ? 'bg-brand text-white' : 'bg-slate-100 text-slate-700')} title={group.it ? 'İT ixtisası taqımları' : `Birləşmə: ${group.label}`}>
                {group.teams.length > 1 || group.it ? group.label : `${group.teams[0]}`}
              </th>
            ))}
            <th rowSpan={2} scope="col" className="min-w-[3.25rem] align-bottom text-[11px] font-semibold uppercase tracking-wide text-slate-600">{totalLabel}</th>
          </tr>
          <tr>
            {columns.map(({ team, group }) => (
              <th key={team} scope="col" className={cn('w-10 pb-1 text-[11px] font-semibold tabular-nums', group.it ? 'text-brand' : 'text-slate-600')}>{team}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const heading = row.section && row.section !== section ? row.section : null;
            section = row.section;
            const total = rowTotal(row);
            return (
              <Fragment key={row.key}>
                {heading && (
                  <tr>
                    <th colSpan={columns.length + 2} scope="colgroup" className="sticky left-0 bg-white pb-1 pt-3 text-left text-[10px] font-bold uppercase tracking-[0.12em] text-brand">{heading}</th>
                  </tr>
                )}
                <tr>
                  <th scope="row" className={cn(sideCell, 'max-w-[8.5rem] truncate font-medium text-slate-800 sm:max-w-[15rem]')} title={row.label}>{row.label}</th>
                  {columns.map(({ team }) => {
                    const value = cell(team, row);
                    return (
                      <td key={team} className="p-0">
                        {value ? (
                          <button
                            type="button"
                            onClick={() => onOpen(team, row)}
                            title={value.title}
                            aria-label={`${ordinal(team)} taqım, ${row.label}: ${value.text}`}
                            data-testid={cellTestId}
                            className={cn('flex h-8 w-10 items-center justify-center rounded-md text-[12px] font-semibold tabular-nums transition-transform duration-150 hover:relative hover:z-[2] hover:scale-110 hover:shadow-md focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring', stepFor(steps, value.value).className)}
                          >
                            {value.text}
                          </button>
                        ) : (
                          <span aria-hidden="true" className="flex h-8 w-10 items-center justify-center rounded-md bg-slate-50 text-slate-300">·</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="p-0 pl-1">
                    <span className={cn('flex h-8 items-center justify-center rounded-md px-2 text-[12px] font-bold tabular-nums', totalTone(total))} title={total?.title}>{total?.text ?? '—'}</span>
                  </td>
                </tr>
              </Fragment>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className={cn(sideCell, 'pt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-600')}>Taqım üzrə</th>
            {columns.map(({ team }) => {
              const total = columnTotal(team);
              return <td key={team} className={cn('pt-2 text-center text-[12px] font-bold tabular-nums', totalTone(total))} title={total?.title}>{total?.text ?? '—'}</td>;
            })}
            <td className={cn('pt-2 text-center text-[12px] font-bold tabular-nums', totalTone(grandTotal))} title={grandTotal?.title}>{grandTotal?.text ?? '—'}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Week by week

export type TrendScale = { min: number; max: number; pad: number; step: number };

// The weeks of the chosen records as a line against a reference (dashed), on a scale that fits both
// within the measure's bounds; a second measure week by week as small bars of its own scale beneath.
export function TrendChart<T>({ weeks, series, reference, value, format, scale, seriesLabel, referenceLabel, strip, describe, testId }: {
  weeks: string[];
  series: Map<string, T>;
  reference?: Map<string, T>;
  value: (entry: T | undefined) => number | null;
  format: (value: number) => string;
  scale: TrendScale;
  seriesLabel: string;
  referenceLabel?: string;
  // The measure under the line: its value, words and colour (a status fill, e.g. bg-danger/70).
  strip?: { value: (entry: T | undefined) => number | null; label: string; fill: string; legend: string; format: (value: number) => string };
  // A week's line of the tooltip for the chosen records.
  describe: (entry: T) => string;
  testId: string;
}) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const height = 190;
  const stripHeight = strip ? 52 : 0;
  const pad = { left: 34, right: 16, top: 14, bottom: 24 };
  const values = weeks.flatMap((week) => [value(series.get(week)), reference ? value(reference.get(week)) : null]).filter((item): item is number => item !== null);
  const roundDown = (item: number) => Math.floor(item / scale.step) * scale.step;
  const roundUp = (item: number) => Math.ceil(item / scale.step) * scale.step;
  const low = Math.max(scale.min, roundDown(Math.min(...values, scale.max) - scale.pad));
  const high = Math.min(scale.max, Math.max(low + 2 * scale.step, roundUp(Math.max(...values, scale.min) + scale.pad)));
  const plotWidth = Math.max(0, width - pad.left - pad.right);
  const x = (index: number) => pad.left + (weeks.length <= 1 ? plotWidth / 2 : (index / (weeks.length - 1)) * plotWidth);
  const y = (item: number) => pad.top + (1 - (item - low) / (high - low)) * (height - pad.top - pad.bottom);
  const path = (map?: Map<string, T>) => {
    let line = '';
    let open = false;
    weeks.forEach((week, index) => {
      const item = value(map?.get(week));
      if (item === null) {
        open = false;
        return;
      }
      line += `${open ? 'L' : 'M'}${x(index).toFixed(1)},${y(item).toFixed(1)} `;
      open = true;
    });
    return line.trim();
  };
  const ticks: number[] = [];
  for (let tick = low; tick <= high + 1e-9; tick += scale.step) ticks.push(Math.round(tick * 100) / 100);
  const shownTicks = ticks.length <= 6 ? ticks : ticks.filter((_, index) => index % 2 === 0);
  const every = Math.max(1, Math.ceil(weeks.length / Math.max(1, Math.floor(plotWidth / 70))));
  const strips = strip ? weeks.map((week) => strip.value(series.get(week))) : [];
  const stripMax = Math.max(1, ...strips.map((item) => item ?? 0));
  const onMove = (event: MouseEvent<SVGSVGElement>) => {
    if (!weeks.length) return;
    const box = event.currentTarget.getBoundingClientRect();
    const at = event.clientX - box.left;
    let nearest = 0;
    weeks.forEach((_, index) => {
      if (Math.abs(x(index) - at) < Math.abs(x(nearest) - at)) nearest = index;
    });
    setHover(nearest);
  };
  const hovered = hover === null ? null : weeks[hover];
  const last = [...weeks].reverse().find((week) => value(series.get(week)) !== null);

  return (
    <div data-testid={testId}>
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600" aria-hidden="true">
        <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-5 rounded-full bg-brand" />{seriesLabel}</span>
        {reference && referenceLabel && <span className="inline-flex items-center gap-1.5"><span className="w-5 border-t-2 border-dashed border-slate-400" />{referenceLabel}</span>}
        {strip && <span className="inline-flex items-center gap-1.5"><span className={cn('h-2.5 w-2 rounded-sm', strip.legend)} />{strip.label}</span>}
      </div>
      <div ref={ref} className="relative">
        {width > 0 && (
          <svg width={width} height={height + stripHeight} className="block touch-none" role="img" aria-label={`${seriesLabel}: həftələr üzrə`} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
            {shownTicks.map((tick) => (
              <g key={tick}>
                <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} className="stroke-slate-200" strokeWidth={1} />
                <text x={pad.left - 6} y={y(tick) + 3} textAnchor="end" className="fill-meta text-[10px] tabular-nums">{format(tick)}</text>
              </g>
            ))}
            {weeks.map((week, index) => (index % every === 0 || index === weeks.length - 1) && (
              <text key={week} x={x(index)} y={height - 6} textAnchor="middle" className="fill-meta text-[10px] tabular-nums">{formatDate(week).slice(0, 5)}</text>
            ))}
            {reference && <path d={path(reference)} fill="none" className="stroke-slate-400" strokeWidth={1.5} strokeDasharray="5 4" />}
            <path d={path(series)} pathLength={1} fill="none" className="draw-line stroke-brand" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {last && <circle cx={x(weeks.indexOf(last))} cy={y(value(series.get(last)) as number)} r={4} className="fill-brand stroke-white" strokeWidth={2} />}
            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={height + stripHeight - 4} className="stroke-slate-400" strokeWidth={1} strokeDasharray="3 3" />}
            {hovered && hovered !== last && value(series.get(hovered)) !== null && (
              <circle cx={x(hover as number)} cy={y(value(series.get(hovered)) as number)} r={4} className="fill-white stroke-brand" strokeWidth={2} />
            )}
            {strip && (
              <>
                <text x={pad.left - 6} y={height + 12} textAnchor="end" className="fill-meta text-[10px] tabular-nums">{strip.format(stripMax)}</text>
                {strips.map((item, index) => {
                  if (item === null) return null;
                  const barHeight = Math.max(1.5, (item / stripMax) * (stripHeight - 14));
                  const barWidth = Math.max(3, Math.min(14, plotWidth / Math.max(1, weeks.length) - 4));
                  return <rect key={weeks[index]} x={x(index) - barWidth / 2} y={height + stripHeight - 4 - barHeight} width={barWidth} height={barHeight} rx={2} className={cn('grow-y-svg', strip.fill)} />;
                })}
              </>
            )}
          </svg>
        )}
        {hovered && hover !== null && (
          <div className="pointer-events-none absolute top-0 z-10 w-max max-w-[19rem] -translate-x-1/2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-md" style={{ left: Math.min(Math.max(x(hover), 120), width - 120) }}>
            <p className="font-semibold text-slate-900">{weekLabel(hovered)}</p>
            {series.get(hovered) !== undefined ? (
              <p className="mt-0.5 text-slate-700">{seriesLabel}: {describe(series.get(hovered) as T)}</p>
            ) : <p className="mt-0.5 text-meta">{seriesLabel}: məlumat yoxdur</p>}
            {reference && referenceLabel && value(reference.get(hovered)) !== null && <p className="text-slate-600">{referenceLabel}: <b className="tabular-nums">{format(value(reference.get(hovered)) as number)}</b></p>}
          </div>
        )}
      </div>
      <div className="sr-only"><table>
        <caption>{seriesLabel}: həftələr üzrə</caption>
        <thead><tr><th>Həftə</th><th>{seriesLabel}</th>{reference && <th>{referenceLabel}</th>}{strip && <th>{strip.label}</th>}</tr></thead>
        <tbody>
          {weeks.map((week) => {
            const own = value(series.get(week));
            const theirs = reference ? value(reference.get(week)) : null;
            const under = strip ? strip.value(series.get(week)) : null;
            return <tr key={week}><td>{weekLabel(week)}</td><td>{own === null ? '—' : format(own)}</td>{reference && <td>{theirs === null ? '—' : format(theirs)}</td>}{strip && <td>{under === null ? '—' : strip.format(under)}</td>}</tr>;
          })}
        </tbody>
      </table></div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Platoons by birləşmə

// One platoon's bar: its share of the bar's full length, its figure and a note beside it.
export type UnitBar = { share: number; text: string; low: boolean; note?: string; noteLow?: boolean; label?: string };

// Each birləşmə (and the İT platoons) with its platoons as bars; a platoon opens on a click when
// onOpen is given. As many columns as the box has room for; one group spans it.
export function UnitBars({ groups, bar, groupFigure, onOpen, testId, noteLabel, dots = false, axis }: {
  groups: PlatoonGroup[];
  // Dots on a track instead of bars from zero, for a measure that sits far from zero (a rate of
  // 90–100%): share is then the place on the track, whose ends `axis` names.
  dots?: boolean;
  axis?: [string, string];
  bar: (team: string) => UnitBar | null;
  groupFigure: (group: PlatoonGroup) => ReactNode;
  onOpen?: (team: string) => void;
  testId: string;
  noteLabel?: string;
}) {
  return (
    <div className="@container" data-testid={testId}>
      <div className={cn('grid gap-3', groups.length > 1 && '@xl:grid-cols-2 @4xl:grid-cols-3')}>
        {groups.map((group) => (
          <section key={group.key} className={cn('rounded-xl border p-3.5', group.it ? 'border-brand-muted bg-brand-soft/60' : 'border-slate-200 bg-white')} aria-label={group.it ? group.label : `Birləşmə: ${group.label}`}>
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-xs font-bold text-slate-900">{group.it ? group.label : <>Birləşmə: {group.label}</>}</p>
              <p className="text-xs text-slate-600">{groupFigure(group)}</p>
            </div>
            {dots && axis && <p aria-hidden="true" className="mt-1.5 flex justify-between pl-[5.6rem] pr-[5.85rem] text-[10px] tabular-nums text-meta"><span>{axis[0]}</span><span>{axis[1]}</span></p>}
            <ul className="mt-2.5 space-y-1">
              {group.teams.map((team) => {
                const item = bar(team);
                const body = (
                  <>
                    <span className="w-[4.6rem] shrink-0 whitespace-nowrap text-left text-xs font-medium text-slate-800">{ordinal(team)} taqım</span>
                    {dots ? (
                      <span aria-hidden="true" className="relative h-2 min-w-0 flex-1 rounded-full bg-slate-100">
                        {item && <span className={cn('fade-in absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-sm', item.low ? 'bg-danger' : 'bg-ramp-3')} style={{ left: `${Math.max(0, Math.min(1, item.share)) * 100}%` }} />}
                      </span>
                    ) : (
                      <span aria-hidden="true" className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-slate-100">
                        {item && <span className={cn('grow-x block h-full rounded-full', item.low ? 'bg-danger' : 'bg-ramp-3')} style={{ width: `${Math.max(0, Math.min(1, item.share)) * 100}%` }} />}
                      </span>
                    )}
                    <span className={cn('w-11 shrink-0 text-right text-xs font-bold tabular-nums', item?.low ? 'text-danger' : 'text-slate-900')}>{item?.text ?? '—'}</span>
                    <span className={cn('w-10 shrink-0 text-right text-[11px] tabular-nums', item?.noteLow ? 'font-semibold text-danger' : 'text-slate-600')} title={noteLabel}>{item?.note ?? ''}</span>
                  </>
                );
                return (
                  <li key={team}>
                    {onOpen ? (
                      <button type="button" onClick={() => onOpen(team)} className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-white/80 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring" aria-label={item?.label || `${ordinal(team)} taqım: ${item?.text ?? 'məlumat yoxdur'}`}>{body}</button>
                    ) : <div className="flex items-center gap-2 px-1.5 py-1">{body}</div>}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
