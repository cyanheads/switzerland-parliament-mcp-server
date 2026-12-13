/**
 * @fileoverview Check synchronous Parliament text processing against thread CPU time.
 * @module tests/helpers/linear-scan
 */

import { expect } from 'vitest';

function costUs(scan: (input: string) => unknown, input: string, repetitions: number) {
  const start = process.threadCpuUsage();
  for (let i = 0; i < repetitions; i++) scan(input);
  const { user, system } = process.threadCpuUsage(start);
  return (user + system) / repetitions;
}

/** Compare paired samples to reduce noise from scheduling on different cores and garbage collection. */
export function expectLinearScan(
  makeInput: (length: number) => string,
  scan: (input: string) => unknown,
) {
  const small = makeInput(5_000);
  scan(small);
  for (let factor = 2; factor <= 64; factor *= 2) {
    const input = makeInput(5_000 * factor);
    let bestUs = Infinity;
    let growth = Infinity;
    for (let sample = 0; sample < 3; sample++) {
      const baselineUs = costUs(scan, small, 8);
      const elapsedUs = costUs(scan, input, Math.max(1, 8 / factor));
      bestUs = Math.min(bestUs, elapsedUs);
      growth = Math.min(growth, elapsedUs / baselineUs);
    }
    expect(bestUs, `CPU µs at ${factor}×`).toBeLessThan(500_000);
    if (factor === 64) expect(growth, 'CPU growth at 64×').toBeLessThan(256);
  }
}
