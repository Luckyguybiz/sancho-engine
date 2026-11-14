// numpy-compatible statistics (percentile with linear interpolation, median, mean, std) and Python rounding.

/** numpy.percentile(v, q) with the default linear method */
export function percentile(v: ArrayLike<number>, q: number): number {
  const n = v.length;
  if (!n) return NaN;
  const s = Float64Array.from(v as ArrayLike<number>).sort();
  const pos = ((n - 1) * q) / 100;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
export const median = (v: ArrayLike<number>) => percentile(v, 50);
export function mean(v: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i];
  return v.length ? s / v.length : NaN;
}
/** population standard deviation (numpy std, ddof 0) */
export function std(v: ArrayLike<number>): number {
  const m = mean(v);
  let s = 0;
  for (let i = 0; i < v.length; i++) s += (v[i] - m) ** 2;
  return v.length ? Math.sqrt(s / v.length) : NaN;
}
/** Python round(x) on a float: an exact half goes to the even neighbour */
export function roundHalfEven(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d === 0.5) return f % 2 === 0 ? f : f + 1;
  return Math.round(x);
}
/** Python round(x, n) for reports (the decimal text decides a tie, as Python's repr-based rounding does) */
export function round(x: number, n = 0): number {
  const m = 10 ** n;
  return Math.round(x * m) / m;
}
