// The landing globe's land points (design/FEATURES-WOW.md §11), sampled on the sphere at about 1.5°:
// rows of latitude 1.5° apart, each with as many longitude samples as its circumference allows
// (240 × cos latitude), so dots are evenly spaced on the globe instead of bunching at the poles. Land is
// stored as runs of consecutive samples per row ("start.length" in base 36), which keeps ~4,500 points
// in a few kilobytes. scripts/geo/generate-land.mjs encodes with this file; the globe decodes with it.
//
// No imports: the generator loads this file directly with Node's type stripping.

export const GLOBE_STEP = 1.5;
/** Rows from the south pole to the north pole. */
export const GLOBE_ROWS = 180 / GLOBE_STEP;

const RAD = Math.PI / 180;

/** Latitude of a row's centre: −89.25° for row 0, then every 1.5°. */
export function rowLatitude(row: number): number {
  return -90 + GLOBE_STEP * (row + 0.5);
}

/** Longitude samples on a row: fewer toward the poles, at least one. */
export function rowSamples(row: number): number {
  return Math.max(1, Math.round((360 / GLOBE_STEP) * Math.cos(rowLatitude(row) * RAD)));
}

/** Longitude of sample `k` on `row`, centred in its slot. */
export function sampleLongitude(row: number, k: number): number {
  return -180 + (360 * (k + 0.5)) / rowSamples(row);
}

/** Rows (south to north) of sorted land sample indices → the compact string. */
export function encodeLandRows(rows: ReadonlyArray<ReadonlyArray<number>>): string {
  return rows
    .map((samples) => {
      const runs: string[] = [];
      let i = 0;
      while (i < samples.length) {
        const start = samples[i]!;
        let length = 1;
        while (samples[i + length] === start + length) length++;
        runs.push(`${start.toString(36)}.${length.toString(36)}`);
        i += length;
      }
      return runs.join(',');
    })
    .join('|');
}

/** The compact string → lon/lat pairs in degrees: [lon0, lat0, lon1, lat1, …]. */
export function decodeLandPoints(encoded: string): Float32Array {
  const rows = encoded.split('|');
  const pairs: number[] = [];
  rows.forEach((line, row) => {
    if (!line) return;
    const lat = rowLatitude(row);
    for (const run of line.split(',')) {
      const [start, length] = run.split('.').map((n) => parseInt(n, 36));
      if (start === undefined || length === undefined || Number.isNaN(start) || Number.isNaN(length))
        throw new Error(`bad land run "${run}" on row ${row}`);
      for (let k = start; k < start + length; k++) pairs.push(sampleLongitude(row, k), lat);
    }
  });
  return Float32Array.from(pairs);
}
