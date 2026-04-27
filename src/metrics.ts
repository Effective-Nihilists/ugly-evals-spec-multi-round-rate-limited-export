const MAX_SAMPLES = 1000;

const durations: number[] = [];
let errorCount = 0;
let exportCount = 0;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx];
}

export function recordExport(durationMs: number, err: boolean): void {
  exportCount++;
  if (err) errorCount++;
  durations.push(durationMs);
  if (durations.length > MAX_SAMPLES) durations.shift();
}

export function renderMetrics(): string {
  const sorted = [...durations].sort((a, b) => a - b);
  const p50 = percentile(sorted, 0.50);
  const p99 = percentile(sorted, 0.99);
  return [
    `export_count ${exportCount}`,
    `export_duration_ms_p50 ${p50}`,
    `export_duration_ms_p99 ${p99}`,
    `export_error_count ${errorCount}`,
  ].join('\n') + '\n';
}