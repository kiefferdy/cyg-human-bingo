const zone = 'Asia/Manila';
const masthead = new Intl.DateTimeFormat('en-GB', {timeZone:zone, day:'numeric', month:'long', year:'numeric'});
const keepsake = new Intl.DateTimeFormat('en-PH', {timeZone:zone, day:'numeric', month:'short', year:'numeric'});

export function manilaDate(timestamp: number, style: 'masthead' | 'keepsake') {
  return (style === 'masthead' ? masthead : keepsake).format(timestamp);
}

export function untilManilaMidnight(now: number) {
  // Manila is UTC+08:00 year-round, so its calendar rolls over at 16:00 UTC.
  const midnight = new Date(now);
  midnight.setUTCHours(16, 0, 0, 0);
  if (midnight.getTime() <= now) midnight.setUTCDate(midnight.getUTCDate() + 1);
  return midnight.getTime() - now;
}
