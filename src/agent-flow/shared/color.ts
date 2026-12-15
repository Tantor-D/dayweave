import { MIXED } from './contracts.js';
export function color(id: string) {
  if (id === MIXED) return '#727987';
  let seed = 0;
  for (const c of id) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0;
  const hue = seed % 360;
  const lightness = hue >= 40 && hue <= 180 ? 28 : 37;
  return 'hsl(' + hue + ' 58% ' + lightness + '%)';
}
