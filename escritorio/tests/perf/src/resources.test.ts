import { describe, expect, it } from 'vitest';

import { breakdownByType, toSample, type ProcessMetric } from './resources.ts';

const metrics: ProcessMetric[] = [
  {
    pid: 1,
    type: 'Browser',
    cpu: { cumulativeCPUUsage: 3.5 },
    memory: { workingSetSize: 102_400, privateBytes: 51_200 },
  },
  {
    pid: 2,
    type: 'Tab',
    cpu: { cumulativeCPUUsage: 10 },
    memory: { workingSetSize: 204_800, privateBytes: 153_600 },
  },
  {
    pid: 3,
    type: 'GPU',
    cpu: { cumulativeCPUUsage: 1.25 },
    memory: { workingSetSize: 51_200, privateBytes: 20_480 },
  },
  { pid: 4, type: 'Tab', cpu: { cumulativeCPUUsage: 0.25 }, memory: { workingSetSize: 10_240 } },
];

describe('toSample', () => {
  it('sums the working set (KB -> MB), the private bytes and the cumulative CPU of every process', () => {
    const sample = toSample(metrics, 5000);
    expect(sample.tMs).toBe(5000);
    expect(sample.ramMb).toBe((102_400 + 204_800 + 51_200 + 10_240) / 1024);
    expect(sample.privateMb).toBe((51_200 + 153_600 + 20_480) / 1024);
    expect(sample.cpuSeconds).toBe(15);
    expect(sample.processes).toBe(4);
  });

  it('is all zeros for an empty reading (the app answered nothing)', () => {
    expect(toSample([], 0)).toEqual({
      tMs: 0,
      ramMb: 0,
      privateMb: 0,
      cpuSeconds: 0,
      processes: 0,
    });
  });

  it('treats missing optional fields as zero', () => {
    const sample = toSample(
      [{ pid: 9, type: 'Utility', cpu: {}, memory: { workingSetSize: 1024 } }],
      1,
    );
    expect(sample.cpuSeconds).toBe(0);
    expect(sample.privateMb).toBe(0);
    expect(sample.ramMb).toBe(1);
  });
});

describe('breakdownByType', () => {
  it('groups by process type, largest working set first', () => {
    const rows = breakdownByType(metrics);
    expect(rows.map((row) => row.type)).toEqual(['Tab', 'Browser', 'GPU']);
    expect(rows[0]).toEqual({ type: 'Tab', processes: 2, workingSetMb: 210, privateMb: 150 });
    expect(rows.reduce((sum, row) => sum + row.processes, 0)).toBe(4);
  });
});
