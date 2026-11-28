// Whether scenes can render with WebGPU, asked of the browser once per page.
//
// A WebGPU renderer asks for an adapter before it draws, and a browser under
// load can leave that request unanswered for good; a renderer that waits on it
// never draws. So the question is asked once, with a deadline, and every scene
// reuses the answer: without WebGPU, renderers start on WebGL2 and never ask.

/** How long the adapter request may take before WebGPU counts as unavailable. */
export const ADAPTER_DEADLINE_MS = 3000;

interface GpuLike {
  requestAdapter(options?: { featureLevel?: string }): Promise<unknown>;
}

let answer: Promise<boolean> | null = null;

/** Asks once whether an adapter is available within the deadline. */
async function askForAdapter(gpu: GpuLike | undefined, deadlineMs: number): Promise<boolean> {
  if (!gpu) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<'unanswered'>((resolve) => {
    timer = setTimeout(() => resolve('unanswered'), deadlineMs);
  });
  try {
    // The same level three asks for, so the answer is the one a renderer would get.
    const adapter = await Promise.race([gpu.requestAdapter({ featureLevel: 'compatibility' }), deadline]);
    if (adapter === 'unanswered') {
      console.warn('[scene] The WebGPU adapter request did not answer; rendering with WebGL2', { deadline_ms: deadlineMs });
      return false;
    }
    return adapter !== null && adapter !== undefined;
  } catch (error) {
    console.warn('[scene] The WebGPU adapter request failed; rendering with WebGL2', { error });
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Whether this page can render with WebGPU: asked on the first call, the same answer after. */
export function webgpuAvailable(
  gpu: GpuLike | undefined = (globalThis.navigator as { gpu?: GpuLike } | undefined)?.gpu,
  deadlineMs = ADAPTER_DEADLINE_MS,
): Promise<boolean> {
  answer ??= askForAdapter(gpu, deadlineMs);
  return answer;
}

/** Forgets the answer, so a test can ask again. */
export function resetWebgpuAnswer(): void {
  answer = null;
}
