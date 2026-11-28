// Clinic-local time without a library. Every clinic has an IANA timezone;
// these helpers turn instants into that clinic's calendar and back.

export function localParts(date, tz) {
  const f = new Intl.DateTimeFormat("en-NZ", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute };
}

// The local calendar day as "YYYY-MM-DD".
export function localDay(date, tz) {
  const p = localParts(date, tz);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

export function addDays(day, n) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// The instant at which it is `hh:mm` on local `day` in `tz`.
export function atLocal(day, hh, mm, tz) {
  let guess = new Date(`${day}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00Z`);
  for (let i = 0; i < 3; i++) {
    const p = localParts(guess, tz);
    const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
    const want = Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), hh, mm);
    if (asUtc === want) break;
    guess = new Date(guess.getTime() + (want - asUtc));
  }
  return guess;
}

// "Tuesday 1 December at 9:30am"
export function friendly(date, tz) {
  const day = new Intl.DateTimeFormat("en-NZ", { timeZone: tz, weekday: "long", day: "numeric", month: "long" }).format(date).replace(",", "");
  const time = new Intl.DateTimeFormat("en-NZ", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true })
    .format(date).replace(/\s/g, "").toLowerCase();
  return `${day} at ${time}`;
}

// Hold a non-urgent send that would land in quiet hours until the morning.
export function outOfQuietHours(at, tz, quiet = { from: 21, to: 8 }) {
  const p = localParts(at, tz);
  if (p.h >= quiet.from) return atLocal(addDays(localDay(at, tz), 1), quiet.to, 0, tz);
  if (p.h < quiet.to) return atLocal(localDay(at, tz), quiet.to, 0, tz);
  return at;
}
