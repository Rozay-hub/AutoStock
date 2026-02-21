export function parseAppDate(input: string | null | undefined): Date {
  const raw = (input || '').trim()
  if (!raw) return new Date(NaN)

  // SQLite CURRENT_TIMESTAMP shape (UTC): YYYY-MM-DD HH:MM:SS
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)) {
    return new Date(raw.replace(' ', 'T') + 'Z')
  }

  // ISO without timezone: treat as UTC for consistency with server/db timestamps.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(raw)) {
    return new Date(raw + 'Z')
  }

  return new Date(raw)
}

