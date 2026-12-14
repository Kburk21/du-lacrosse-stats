/** The counting every section shares, so a percentage always comes with its count. */
export interface Count { top: number; of: number }
export const percent = (c: Count) => (c.of ? `${Math.round((100 * c.top) / c.of)}% (${c.top} of ${c.of})` : "None yet");
export const tally = <R>(rows: R[], top: (r: R) => boolean, of: (r: R) => boolean = () => true): Count => {
  const all = rows.filter(of);
  return { top: all.filter(top).length, of: all.length };
};
/** Split rows into groups, biggest first. Rows with no name for their group are left out. */
export function groups<R>(rows: R[], key: (r: R) => string): { name: string; rows: R[] }[] {
  const m = new Map<string, R[]>();
  for (const r of rows) { const k = key(r); if (k) m.set(k, [...(m.get(k) ?? []), r]); }
  return [...m].map(([name, list]) => ({ name, rows: list })).sort((a, b) => b.rows.length - a.rows.length || (a.name < b.name ? -1 : 1));
}
export interface Stat<R> { id: string; name: string; what: string; how: string; why: string; value: (rows: R[]) => string }
