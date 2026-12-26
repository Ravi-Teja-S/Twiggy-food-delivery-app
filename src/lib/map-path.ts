export type Point = { lat: number; lng: number };

export function measurePath(path: Point[]) {
  const lengths = [0];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!;
    const dx = (b.lng - a.lng) * Math.cos((a.lat + b.lat) * Math.PI / 360);
    lengths.push(lengths[i - 1]! + Math.hypot(b.lat - a.lat, dx) * 111.195);
  }
  const km = lengths.at(-1)!;
  return (fraction: number) => {
    const distance = km * Math.max(0, Math.min(1, fraction));
    let i = 1;
    while (i < path.length - 1 && lengths[i]! < distance) i++;
    const a = path[i - 1]!, b = path[i]!;
    const ratio = (distance - lengths[i - 1]!) / (lengths[i]! - lengths[i - 1]! || 1);
    const position = { lat: a.lat + ratio * (b.lat - a.lat), lng: a.lng + ratio * (b.lng - a.lng) };
    return { position, remaining: km - distance, index: i };
  };
}
