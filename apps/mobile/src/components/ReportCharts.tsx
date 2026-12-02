/**
 * Report charts for the phone, matching the desktop ones (Evil Charts' "monospace" tick bars and ranked bars).
 * Drawn with plain Views, so there is no chart library or native module to install.
 * Touch and slide across the day chart to read each day; tap a ranked bar to pick it.
 */
import React, { useMemo, useState } from 'react';
import { LayoutAnimation, Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import type { ReportPayload } from '../lib/report-cache';
import type { ReportType } from '../lib/reports';
import { colorTokens, numericText, typographyTokens } from '../theme/tokens';

const INK = colorTokens.brandPrimary;
const AMBER = colorTokens.signal;
const RED = colorTokens.danger;
const GRID = '#E4E2DD';
const CHART_HEIGHT = 150;

interface DayPoint {
  date: string;
  value: number;
  note?: string;
}

interface RankItem {
  label: string;
  value: number;
  detail?: string;
}

const RECENCY_LABELS: Record<string, string> = {
  '0-7': 'Bought this week',
  '8-30': '8 to 30 days ago',
  '31-90': '1 to 3 months ago',
  '90+': 'Over 3 months ago',
};

export function ReportCharts({
  reportType,
  payload,
  start,
  end,
}: {
  reportType: ReportType;
  payload: ReportPayload | null;
  start?: string;
  end?: string;
}) {
  const series: Record<string, any> | undefined = (payload as any)?.series;
  if (!series) return null;
  const s = payload?.meta?.filters?.start ?? start;
  const e = payload?.meta?.filters?.end ?? end;

  if (reportType === 'revenue' && Array.isArray(series.revenueByDay) && series.revenueByDay.length > 0) {
    return (
      <ChartCard title="Takings by day">
        <TickBars
          start={s}
          end={e}
          points={series.revenueByDay.map((row: any) => ({
            date: String(row.date),
            value: Number(row.revenue) || 0,
            note: row.invoice_count ? `${row.invoice_count} sale${row.invoice_count === 1 ? '' : 's'}` : undefined,
          }))}
        />
      </ChartCard>
    );
  }

  if (reportType === 'profit' && Array.isArray(series.profitByDay) && series.profitByDay.length > 0) {
    return (
      <ChartCard title="Profit by day">
        <TickBars
          start={s}
          end={e}
          points={series.profitByDay.map((row: any) => ({ date: String(row.date), value: Number(row.profit) || 0 }))}
        />
      </ChartCard>
    );
  }

  if (reportType === 'valuation' && Array.isArray(series.valueByCategory) && series.valueByCategory.length > 0) {
    return (
      <ChartCard title="Stock value by part type">
        <RankBars
          format={money}
          items={series.valueByCategory.map((row: any) => ({
            label: humanizeCategory(String(row.category)),
            value: Number(row.value) || 0,
          }))}
        />
      </ChartCard>
    );
  }

  if (reportType === 'turnover' && Array.isArray(series.turnoverBySku)) {
    const rows = series.turnoverBySku.filter((row: any) => row.part && Number(row.turnover) > 0);
    if (rows.length === 0) return null;
    return (
      <ChartCard title="Sizes that sell fastest">
        <RankBars
          format={(n) => `${Math.round(n * 100) / 100}×`}
          items={rows.map((row: any) => ({ label: String(row.part), value: Number(row.turnover) || 0 }))}
        />
      </ChartCard>
    );
  }

  if (reportType === 'product-performance' && Array.isArray(series.topByRevenue) && series.topByRevenue.length > 0) {
    return (
      <ChartCard title="Parts that brought in the most money">
        <RankBars
          format={money}
          items={series.topByRevenue.map((row: any) => ({
            label: String(row.product),
            value: Number(row.revenue) || 0,
            detail: `${Number(row.units_sold) || 0} sold`,
          }))}
        />
      </ChartCard>
    );
  }

  if (reportType === 'customer-analytics' && Array.isArray(series.recencyBuckets)) {
    const total = series.recencyBuckets.reduce((sum: number, row: any) => sum + (Number(row.customers) || 0), 0);
    if (total === 0) return null;
    return (
      <ChartCard title="When customers last bought">
        <RankBars
          format={(n) => `${n} customer${n === 1 ? '' : 's'}`}
          items={series.recencyBuckets.map((row: any) => ({
            label: RECENCY_LABELS[String(row.bucket)] || String(row.bucket),
            value: Number(row.customers) || 0,
          }))}
        />
      </ChartCard>
    );
  }

  return null;
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.card}>
      <Text style={styles.title}>{title}</Text>
      {children}
    </View>
  );
}

function TickBars({ points, start, end }: { points: DayPoint[]; start?: string; end?: string }) {
  const data = useMemo(() => fillDays(points, start, end), [points, start, end]);
  const [active, setActive] = useState<number | null>(null);
  const [width, setWidth] = useState(0);

  if (data.length === 0) return null;

  const total = data.reduce((sum, p) => sum + p.value, 0);
  const daysWithSales = data.filter((p) => p.value !== 0).length;
  const best = data.reduce<DayPoint | null>((top, p) => (p.value > (top?.value ?? -Infinity) ? p : top), null);
  const maxPos = Math.max(0, ...data.map((p) => p.value));
  const maxNeg = Math.max(0, ...data.map((p) => -p.value));
  const span = maxPos + maxNeg || 1;
  const zeroY = (maxPos / span) * CHART_HEIGHT; // distance from top to the zero line
  const slot = width > 0 ? width / data.length : 0;
  const tick = Math.max(2, Math.min(4, slot * 0.3));
  const picked = active !== null ? data[active] : null;

  const pick = (event: GestureResponderEvent) => {
    if (!slot) return;
    const idx = Math.min(data.length - 1, Math.max(0, Math.floor(event.nativeEvent.locationX / slot)));
    if (idx !== active) {
      LayoutAnimation.configureNext(LayoutAnimation.create(160, 'easeOut', 'scaleX'));
      setActive(idx);
    }
  };

  return (
    <View>
      <View style={styles.readoutRow}>
        <Readout label="Average on a day with sales" value={daysWithSales ? money(Math.round(total / daysWithSales)) : '—'} strong />
        <Readout
          label={best && best.value > 0 ? `Best day, ${formatDay(best.date, true)}` : 'Best day'}
          value={best && best.value > 0 ? money(best.value) : '—'}
        />
      </View>

      <View style={styles.picked}>
        {picked ? (
          <>
            <Text style={styles.pickedDay}>{formatDay(picked.date, true)}</Text>
            <Text style={[styles.pickedValue, picked.value < 0 && { color: RED }]}>
              {money(picked.value)}
              {picked.note ? <Text style={styles.pickedNote}>{`  ${picked.note}`}</Text> : null}
            </Text>
          </>
        ) : (
          <Text style={styles.hint}>
            Touch a day to see it · {daysWithSales} of {data.length} days had sales
          </Text>
        )}
      </View>

      <View
        style={styles.plot}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onResponderGrant={pick}
        onResponderMove={pick}
        onResponderTerminationRequest={() => true}
        accessibilityLabel="Day by day chart"
      >
        <Text style={[styles.axisLabel, { top: -16 }]}>{compactMoney(maxPos)}</Text>
        <View style={[styles.zeroLine, { top: zeroY }]} />
        {data.map((point, index) => {
          const isActive = index === active;
          const h = (Math.abs(point.value) / span) * CHART_HEIGHT;
          const negative = point.value < 0;
          const barWidth = isActive ? Math.max(tick, slot - 2) : tick;
          return (
            <View
              key={point.date}
              style={{
                position: 'absolute',
                left: index * slot + (slot - barWidth) / 2,
                width: barWidth,
                height: Math.max(h, point.value !== 0 ? 1 : 0),
                top: negative ? zeroY : zeroY - h,
                backgroundColor: negative ? RED : isActive ? AMBER : INK,
                opacity: active !== null && !isActive ? 0.45 : 1,
              }}
            />
          );
        })}
      </View>
      <View style={styles.axisRow}>
        <Text style={styles.axisDate}>{formatDay(data[0].date, false)}</Text>
        <Text style={styles.axisDate}>{formatDay(data[data.length - 1].date, false)}</Text>
      </View>
    </View>
  );
}

function RankBars({ items, format, limit = 8 }: { items: RankItem[]; format: (value: number) => string; limit?: number }) {
  const [active, setActive] = useState<number | null>(null);
  const data = items.filter((item) => Number.isFinite(item.value)).slice(0, limit);
  if (data.length === 0) return null;
  const max = Math.max(1, ...data.map((d) => d.value));

  return (
    <View style={{ gap: 4 }}>
      {data.map((item, index) => {
        const isActive = index === active;
        return (
          <Pressable
            key={`${item.label}-${index}`}
            onPress={() => setActive(isActive ? null : index)}
            style={[styles.rankRow, isActive && styles.rankRowActive]}
            accessibilityRole="button"
            accessibilityLabel={`${item.label}, ${format(item.value)}`}
          >
            <View style={styles.rankText}>
              <Text style={styles.rankLabel} numberOfLines={1}>{item.label}</Text>
              <Text style={styles.rankValue}>
                {format(item.value)}
                {isActive && item.detail ? <Text style={styles.pickedNote}>{`  ${item.detail}`}</Text> : null}
              </Text>
            </View>
            <View style={styles.rankTrack}>
              <View
                style={{
                  width: `${Math.max(2, (item.value / max) * 100)}%`,
                  height: 8,
                  borderRadius: 2,
                  backgroundColor: isActive ? AMBER : INK,
                  opacity: active !== null && !isActive ? 0.45 : 1,
                }}
              />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

function Readout({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={{ flexShrink: 1 }}>
      <Text style={styles.readoutLabel}>{label}</Text>
      <Text style={[styles.readoutValue, strong && styles.readoutStrong]}>{value}</Text>
    </View>
  );
}

function fillDays(points: DayPoint[], start?: string, end?: string): DayPoint[] {
  const byDate = new Map(points.map((p) => [p.date.slice(0, 10), p]));
  const sorted = [...byDate.keys()].sort();
  const from = start || sorted[0];
  const to = end || sorted[sorted.length - 1];
  if (!from || !to) return [];
  const cursor = new Date(`${from}T12:00:00`);
  const last = new Date(`${to}T12:00:00`);
  if (Number.isNaN(cursor.getTime()) || Number.isNaN(last.getTime())) return points;
  // A phone can't show one slot per day for long ranges; leave those as sent.
  if ((last.getTime() - cursor.getTime()) / 86_400_000 > 62) return points;
  const days: DayPoint[] = [];
  while (cursor.getTime() <= last.getTime()) {
    const key = toKey(cursor);
    const hit = byDate.get(key);
    days.push(hit ? { ...hit, date: key } : { date: key, value: 0 });
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

function toKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Built by hand: Hermes on Android doesn't always ship full date locale data.
function formatDay(key: string, withWeekday: boolean): string {
  const date = new Date(`${key.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(date.getTime())) return key;
  const base = `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return withWeekday ? `${WEEKDAYS[date.getDay()]} ${base}` : base;
}

function money(value: number): string {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  const hasKobo = Math.round(abs * 100) % 100 !== 0;
  const [whole, kobo] = abs.toFixed(2).split('.');
  return `${sign}₦${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${hasKobo ? `.${kobo}` : ''}`;
}

function compactMoney(value: number): string {
  const abs = Math.abs(value);
  const fmt = (n: number) => (n >= 100 ? Math.round(n).toString() : n.toFixed(1).replace(/\.0$/, ''));
  if (abs >= 1_000_000) return `₦${fmt(abs / 1_000_000)}m`;
  if (abs >= 1_000) return `₦${fmt(abs / 1_000)}k`;
  return `₦${Math.round(abs)}`;
}

function humanizeCategory(value: string): string {
  const known: Record<string, string> = {
    main: 'Main bearings',
    conrod: 'Conrod bearings',
    thrust_washer: 'Thrust washers',
    piston_ring: 'Piston rings',
    cylinder_liner: 'Cylinder liners',
    set: 'Sets',
    other: 'Other',
  };
  if (known[value]) return known[value];
  const text = value.replace(/[_-]+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    borderRadius: 6,
    backgroundColor: colorTokens.panelSurface,
    padding: 14,
    gap: 12,
  },
  title: { fontSize: typographyTokens.body, color: colorTokens.textPrimary, fontWeight: '700' },
  readoutRow: { flexDirection: 'row', gap: 20, flexWrap: 'wrap' },
  readoutLabel: { fontSize: typographyTokens.meta, color: colorTokens.textMuted },
  readoutValue: { fontSize: 15, color: colorTokens.textPrimary, fontWeight: '700', marginTop: 2, ...numericText },
  readoutStrong: { fontSize: 22, letterSpacing: -0.4 },
  picked: {
    minHeight: 40,
    justifyContent: 'center',
    borderTopWidth: 1,
    borderStyle: 'dashed',
    borderTopColor: colorTokens.borderStrong,
    paddingTop: 8,
    marginTop: 12,
  },
  pickedDay: { fontSize: typographyTokens.meta, color: colorTokens.textMuted },
  pickedValue: { fontSize: 16, fontWeight: '700', color: colorTokens.textPrimary, ...numericText },
  pickedNote: { fontSize: typographyTokens.meta, fontWeight: '400', color: colorTokens.textMuted },
  hint: { fontSize: typographyTokens.meta, color: colorTokens.textMuted },
  plot: { height: CHART_HEIGHT, marginTop: 22, position: 'relative' },
  zeroLine: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: GRID },
  axisLabel: { position: 'absolute', left: 0, fontSize: 10, color: colorTokens.textDim, ...numericText },
  axisRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  axisDate: { fontSize: 11, color: colorTokens.textMuted },
  rankRow: { paddingVertical: 8, paddingHorizontal: 6, borderRadius: 5, gap: 6, minHeight: 44 },
  rankRowActive: { backgroundColor: colorTokens.surfaceBase },
  rankText: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  rankLabel: { flex: 1, fontSize: 13, color: colorTokens.textPrimary, fontWeight: '600' },
  rankValue: { fontSize: 13, color: colorTokens.textPrimary, fontWeight: '700', ...numericText },
  rankTrack: { height: 8, backgroundColor: colorTokens.surfaceBase, borderRadius: 2, overflow: 'hidden' },
});
