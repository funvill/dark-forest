// Axial hex coordinates on a hexagon-shaped board centred on (0,0).

export const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const ORIGIN = { q: 0, r: 0 };

export const key = (h) => h.q + ',' + h.r;
export const unkey = (k) => {
  const [q, r] = k.split(',');
  return { q: +q, r: +r };
};

export function dist(a, b) {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

export const onBoard = (h, R) => dist(h, ORIGIN) <= R;

// Every board hex within n steps of c (including c).
export function ball(c, n, R) {
  const out = [];
  for (let dq = -n; dq <= n; dq++) {
    for (let dr = Math.max(-n, -dq - n); dr <= Math.min(n, -dq + n); dr++) {
      const h = { q: c.q + dq, r: c.r + dr };
      if (onBoard(h, R)) out.push(h);
    }
  }
  return out;
}

export const neighbors = (h, R) =>
  DIRS.map(([dq, dr]) => ({ q: h.q + dq, r: h.r + dr })).filter((n) => onBoard(n, R));

export const boardHexes = (R) => ball(ORIGIN, R, R);

// Small seeded random generator so games can be replayed from a seed.
export function makeRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.int = (n) => Math.floor(next() * n);
  next.pick = (arr) => arr[next.int(arr.length)];
  return next;
}
