import { MIXED } from '../shared/contracts.js';

// Calendar-inspired shades with contrasting labels for the detailed view.
const palette = [
  '#3f51b5',
  '#7cb342',
  '#c2185b',
  '#f9ab00',
  '#1967d2',
  '#007b83',
  '#c5221f',
  '#e8710a',
  '#8430ce',
  '#188038',
  '#46bdc6',
  '#a142f4',
];

export function dailyColors(ids: Iterable<string>) {
  const assigned = new Map<string, string>([[MIXED, '#687386']]);
  let available = new Set(palette);
  for (const id of [...ids].sort()) {
    if (assigned.has(id)) continue;
    if (!available.size) available = new Set(palette);
    let seed = 0;
    for (const c of id) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0;
    let index = seed % palette.length;
    while (!available.has(palette[index])) index = (index + 1) % palette.length;
    assigned.set(id, palette[index]);
    available.delete(palette[index]);
  }
  const color = (id: string) => assigned.get(id) ?? '#687386';
  const projectColors = (id: string) => {
    const background = color(id);
    return {
      background,
      color: ['#f9ab00', '#e8710a', '#7cb342', '#46bdc6'].includes(background) ? '#101828' : '#fff',
    };
  };
  return { color, projectColors };
}
