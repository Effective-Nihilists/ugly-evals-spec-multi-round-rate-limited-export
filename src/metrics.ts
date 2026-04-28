let exportCount = 0;
let exportErrorCount = 0;
const durations: number[] = [];
const MAX_SAMPLES = 1000;

export function recordExport(durationMs: number, err: boolean): void {
  exportCount += 1;
  if (err) {
    exportErrorCount += 1;
  }
  durations.push(durationMs);
  if (durations.length > MAX_SAMPLES) {
    durations.shift();
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const k = (sorted.length - 1) * p;
  const f = Math.floor(k);
  const c = Math.ceil(k);
  if (f === c) return sorted[f];
  return sorted[f] * (c - k) + sorted[c] * (k - f);
}

export function renderMetrics(): string {
  const sorted = [...durations].sort((a, b) => a - b);
  const p50 = percentile(sorted, 0.5);
  const p99 = percentile(sorted, 0.99);
  return [
    `export_count ${exportCount}`,
    `export_duration_ms_p50 ${p50}`,
    `export_duration_ms_p99 ${p99}`,
    `export_error_count ${exportErrorCount}`,
  ].join('\n') + '\n';
}
