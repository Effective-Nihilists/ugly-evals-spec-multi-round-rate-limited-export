const WINDOW_SIZE = 1000;

let exportCount = 0;
let exportErrorCount = 0;
const durations: number[] = [];
let writeIdx = 0;

export function recordExport(durationMs: number, err: boolean): void {
  exportCount += 1;
  if (err) exportErrorCount += 1;
  if (durations.length < WINDOW_SIZE) {
    durations.push(durationMs);
  } else {
    durations[writeIdx] = durationMs;
    writeIdx = (writeIdx + 1) % WINDOW_SIZE;
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  // Nearest-rank percentile so p99 reflects an actual sample rather
  // than an interpolated value the slowest export wouldn't satisfy.
  const rank = Math.ceil((p / 100) * sorted.length);
  const idx = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[idx]!;
}

export function renderMetrics(): string {
  const sorted = [...durations].sort((a, b) => a - b);
  const p50 = percentile(sorted, 50);
  const p99 = percentile(sorted, 99);
  return [
    `export_count ${exportCount}`,
    `export_error_count ${exportErrorCount}`,
    `export_duration_ms_p50 ${p50}`,
    `export_duration_ms_p99 ${p99}`,
    '',
  ].join('\n');
}

export function _resetMetricsForTests(): void {
  exportCount = 0;
  exportErrorCount = 0;
  durations.length = 0;
  writeIdx = 0;
}
