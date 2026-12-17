import { MIXED } from './contracts.js';

export function projectColors(id: string) {
  if (id === MIXED) return { background: '#687386', color: '#fff' };
  let seed = 0;
  for (const c of id) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0;
  const hue = seed % 360;
  // Blue and violet need light labels. Keep luminous yellows and greens off white.
  const dark = hue >= 218 && hue <= 284;
  const lightness = dark ? 52 : hue >= 40 && hue <= 185 ? 44 : 58;
  return {
    background: `hsl(${hue} 92% ${lightness}%)`,
    color: dark ? '#fff' : '#0b1020',
  };
}

export function color(id: string) {
  return projectColors(id).background;
}
