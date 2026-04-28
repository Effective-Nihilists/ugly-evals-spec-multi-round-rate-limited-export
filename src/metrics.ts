const MAX_SAMPLES = 1000;
const durations: number[] = [];
let exportCount = 0;
let exportErrorCount = 0;

export function recordExport(durationMs: number, err: boolean): void {
  exportCount += 1;
  if (err) {
    exportErrorCount += 1;
  } else {
    durations.push(durationMs);
    if (durations.length > MAX_SAMPLES) durations.shift();
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.ceil(p * sorted.length) - 1;
  return sorted[Math.max(0, idx)]!;
}

export function renderMetrics(): string {
  const sorted = [...durations].sort((a, b) => a - b);
  const p50 = percentile(sorted, 0.5);
  const p99 = percentile(sorted, 0.99);
  return (
    `export_count ${exportCount}\n` +
    `export_duration_ms_p50 ${p50}\n` +
    `export_duration_ms_p99 ${p99}\n` +
    `export_error_count ${exportErrorCount}\n`
  );
}
