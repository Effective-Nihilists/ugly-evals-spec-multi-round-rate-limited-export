// STUB — only tracks export_count. Agent must add p50, p99, and
// error_count, all derived from a recent rolling window of duration
// samples (not all-time aggregates).

let exportCount = 0;

export function recordExport(_durationMs: number, _err: boolean): void {
  // STUB: only the counter increments. Duration samples + error
  // counts must be added.
  exportCount += 1;
}

export function renderMetrics(): string {
  // Prometheus-style plain text. Agent must extend with the missing
  // metrics; do NOT remove the existing line.
  return `export_count ${exportCount}\n`;
}
