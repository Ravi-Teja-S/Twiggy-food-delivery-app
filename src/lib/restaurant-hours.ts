const indiaTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function minutes(time: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN;
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

export function restaurantHours(restaurant: { isOpen: boolean; openHours: string }, now = Date.now()) {
  const [start, end, extra] = restaurant.openHours.split("-");
  const opens = minutes(start ?? "");
  const closes = minutes(end ?? "");
  if (!restaurant.isOpen || extra !== undefined || !Number.isFinite(opens + closes) || opens === closes) {
    return { isOpen: false, closedLabel: "Closed", nextChangeAt: null };
  }
  const current = minutes(indiaTime.format(now));
  const isOpen = opens < closes ? current >= opens && current < closes : current >= opens || current < closes;
  const untilChange = ((isOpen ? closes : opens) - current + 1440) % 1440;
  const hour = Math.floor(opens / 60);
  const fraction = opens % 60 ? ":" + String(opens % 60).padStart(2, "0") : "";
  return {
    isOpen,
    closedLabel: isOpen ? null : `Opens at ${hour % 12 || 12}${fraction} ${hour < 12 ? "AM" : "PM"}`,
    nextChangeAt: (Math.floor(now / 60000) + untilChange) * 60000,
  };
}
