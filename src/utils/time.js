const WIB = 'Asia/Jakarta';

export function getWibNow(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: WIB,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute);
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour,
    minute,
    minutesOfDay: hour * 60 + minute,
    iso: date.toISOString(),
  };
}

// Deterministic random 15-minute slot in 12:00-14:45 WIB for a given day
export function dailyRandomSlot(dateKey, secret) {
  let hash = 2166136261;
  const input = `${dateKey}:${secret || ''}:autoblog`;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const slot = (hash >>> 0) % 12; // 0..11 -> 12:00..14:45
  return 12 * 60 + slot * 15;
}

export function isWithinAutoblogWindow(wibNow) {
  // 12:00 <= time < 15:00 WIB
  return wibNow.minutesOfDay >= 12 * 60 && wibNow.minutesOfDay < 15 * 60;
}
