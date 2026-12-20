/**
 * Opening hours like "11:00-23:00" or "18:00-02:00" (crosses midnight),
 * multiple ranges separated by commas. Evaluated in India time.
 */
export function isWithinHours(hours: string | null | undefined, now = new Date()): boolean {
  if (!hours) return true;
  const ist = new Date(now.getTime() + 330 * 60_000);
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const ranges = hours.split(",").map((r) => r.trim()).filter(Boolean);
  let parsedAny = false;
  for (const r of ranges) {
    const m = r.match(/^(\d{1,2}):?(\d{2})?\s*-\s*(\d{1,2}):?(\d{2})?$/);
    if (!m) continue;
    parsedAny = true;
    const start = Number(m[1]) * 60 + Number(m[2] ?? 0);
    const end = Number(m[3]) * 60 + Number(m[4] ?? 0);
    if (start === end) return true;
    if (start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end) return true;
  }
  return !parsedAny; // unparseable hours do not close a restaurant on their own
}
