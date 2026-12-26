const cityAliases = new Map<string, string>([
  ["bengaluru", "Bengaluru"],
  ["bangalore", "Bengaluru"],
  ["chennai", "Chennai"],
  ["madras", "Chennai"],
  ["delhi", "Delhi"],
  ["new delhi", "Delhi"],
  ["hyderabad", "Hyderabad"],
  ["mumbai", "Mumbai"],
  ["bombay", "Mumbai"],
  ["pune", "Pune"],
]);

function normalizeCityKey(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, " ");
}

export function canonicalCity(value: string): string | undefined {
  return cityAliases.get(normalizeCityKey(value));
}

export function requireCanonicalCity(value: string): string {
  const city = canonicalCity(value);
  if (!city) throw new Error(`City "${value}" is not supported. Choose Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, or Pune.`);
  return city;
}

export function detectCityInText(text: string): string | undefined {
  const normalized = normalizeCityKey(text);
  const aliases = [...cityAliases.entries()].sort(([left], [right]) => right.length - left.length);
  for (const [alias, city] of aliases) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(?:^|[^a-z])${escaped}(?:$|[^a-z])`, "i").test(normalized)) return city;
  }
  return undefined;
}

export function sameCity(left: string, right: string): boolean {
  return canonicalCity(left) !== undefined && canonicalCity(left) === canonicalCity(right);
}

