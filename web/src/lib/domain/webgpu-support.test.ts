import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADAPTER_DEADLINE_MS, resetWebgpuAnswer, webgpuAvailable } from './webgpu-support';

describe('webgpuAvailable', () => {
  beforeEach(() => resetWebgpuAnswer());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('asks for an adapter once, and every later scene reuses the answer', async () => {
    const requestAdapter = vi.fn(async () => ({}));
    const gpu = { requestAdapter };

    expect(await webgpuAvailable(gpu)).toBe(true);
    expect(await webgpuAvailable(gpu)).toBe(true);
    expect(await Promise.all([webgpuAvailable(gpu), webgpuAvailable(gpu)])).toEqual([true, true]);
    expect(requestAdapter).toHaveBeenCalledTimes(1);
    expect(requestAdapter).toHaveBeenCalledWith({ featureLevel: 'compatibility' });
  });

  it('is false without WebGPU, or when the browser has no adapter', async () => {
    expect(await webgpuAvailable(undefined)).toBe(false);
    resetWebgpuAnswer();
    expect(await webgpuAvailable({ requestAdapter: async () => null })).toBe(false);
  });

  it('is false, logged once, when the request fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = new Error('GPU process crashed');

    expect(await webgpuAvailable({ requestAdapter: async () => { throw error; } })).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('failed'), { error });
  });

  it('is false, logged once, when the request never answers by the deadline', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const gpu = { requestAdapter: () => new Promise<unknown>(() => {}) };

    const first = webgpuAvailable(gpu);
    const second = webgpuAvailable(gpu);
    await vi.advanceTimersByTimeAsync(ADAPTER_DEADLINE_MS);

    expect(await first).toBe(false);
    expect(await second).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('did not answer'), { deadline_ms: ADAPTER_DEADLINE_MS });
  });
});
