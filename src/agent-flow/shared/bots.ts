export function botName(original: string, aliases: Record<string, string>) {
  const seen = new Set<string>();
  while (Object.hasOwn(aliases, original) && !seen.has(original)) {
    seen.add(original);
    original = aliases[original];
  }
  return original;
}

export function suggestions(names: string[]) {
  const normalized = (s: string) =>
    s
      .toLowerCase()
      .replace(/[\s_.-]+\d+$/, '')
      .replace(/[\s_.-]/g, '');
  const sorted = [...new Set(names)].sort((a, b) => a.length - b.length || a.localeCompare(b));
  return sorted.flatMap((from, i) => {
    const to = sorted.slice(0, i).find((name) => normalized(name) === normalized(from));
    return to ? [{ from, to }] : [];
  });
}
