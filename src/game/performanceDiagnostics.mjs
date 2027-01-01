export const PERFORMANCE_SAMPLE_CAPACITY = 120;
export const PERFORMANCE_REPORT_INTERVAL_MS = 500;
const SPIKE_FRAME_MS = 33.333;

export class PerformanceDiagnostics {
  enabled = false;
  frameTimes = new Float64Array(PERFORMANCE_SAMPLE_CAPACITY);
  cursor = 0;
  count = 0;
  spikeCount = 0;
  updatesSinceReport = 0;
  dtSinceReport = 0;
  reportStartedAt = 0;
  lastReportAt = 0;
  totalFrameCount = 0;
  totalFrameMs = 0;
  maxFrameMs = 0;

  setEnabled(enabled, now = 0) {
    this.enabled = enabled;
    this.reportStartedAt = now;
    this.lastReportAt = now;
    this.updatesSinceReport = 0;
    this.dtSinceReport = 0;
    if (enabled) {
      this.cursor = 0;
      this.count = 0;
      this.spikeCount = 0;
      this.totalFrameCount = 0;
      this.totalFrameMs = 0;
      this.maxFrameMs = 0;
    }
  }

  recordFrame(frameMs, updateCount, simulationDt, now, metadata) {
    if (!this.enabled) return null;
    const safeFrameMs = Number.isFinite(frameMs) && frameMs >= 0 ? frameMs : 0;
    if (this.count === PERFORMANCE_SAMPLE_CAPACITY) {
      if (this.frameTimes[this.cursor] > SPIKE_FRAME_MS) this.spikeCount--;
    } else {
      this.count++;
    }
    this.frameTimes[this.cursor] = safeFrameMs;
    if (safeFrameMs > SPIKE_FRAME_MS) this.spikeCount++;
    this.cursor = (this.cursor + 1) % PERFORMANCE_SAMPLE_CAPACITY;
    this.totalFrameCount++;
    this.totalFrameMs += safeFrameMs;
    this.maxFrameMs = Math.max(this.maxFrameMs, safeFrameMs);
    this.updatesSinceReport += updateCount;
    this.dtSinceReport += simulationDt;

    if (now - this.lastReportAt < PERFORMANCE_REPORT_INTERVAL_MS) return null;
    let windowMs = 0;
    for (let i = 0; i < this.count; i++) windowMs += this.frameTimes[i];
    const averageFrameMs = this.count ? windowMs / this.count : 0;
    const elapsedSeconds = Math.max((now - this.lastReportAt) / 1000, 0.001);
    const snapshot = {
      currentFps: safeFrameMs > 0 ? 1000 / safeFrameMs : 0,
      rollingFps: averageFrameMs > 0 ? 1000 / averageFrameMs : 0,
      averageFrameMs,
      maxFrameMs: this.maxFrameMs,
      frameSpikes: this.spikeCount,
      simulationUpdatesPerSecond: this.updatesSinceReport / elapsedSeconds,
      simulationDeltaMs: this.count ? (this.dtSinceReport / Math.max(this.updatesSinceReport, 1)) * 1000 : 0,
      sampleCount: this.count,
      graphicsProfile: metadata.graphicsProfile,
      devicePixelRatio: metadata.devicePixelRatio,
      rendererWidth: metadata.rendererWidth,
      rendererHeight: metadata.rendererHeight,
      heapUsedMb: metadata.heapUsedMb,
    };
    this.lastReportAt = now;
    this.updatesSinceReport = 0;
    this.dtSinceReport = 0;
    return snapshot;
  }
}
