<script lang="ts">
	import { READING_TEXT_WIDTH } from '@my2/shared';
	import type { Snippet } from 'svelte';

	let { text, art, textWidth, busy, onresize }: {
		text: Snippet;
		art: Snippet;
		textWidth: number;
		busy: boolean;
		onresize: (width: number) => Promise<unknown>;
	} = $props();
	let layout: HTMLDivElement;
	let draftWidth = $state<number | null>(null);
	let drag: { id: number; offset: number } | null = null;
	const width = $derived(draftWidth ?? textWidth);

	function clamp(percent: number): number {
		return Math.min(READING_TEXT_WIDTH.max, Math.max(READING_TEXT_WIDTH.min, Math.round(percent)));
	}

	function start(event: PointerEvent & { currentTarget: HTMLDivElement }) {
		if (busy || drag || event.button !== 0) return;
		const handle = event.currentTarget;
		const bounds = handle.getBoundingClientRect();
		drag = { id: event.pointerId, offset: event.clientX - (bounds.left + bounds.width / 2) };
		handle.setPointerCapture(event.pointerId);
	}

	function move(event: PointerEvent & { currentTarget: HTMLDivElement }) {
		if (drag?.id !== event.pointerId) return;
		const bounds = layout.getBoundingClientRect();
		const gutter = event.currentTarget.offsetWidth;
		if (gutter === 0 || bounds.width <= gutter) return;
		draftWidth = clamp((event.clientX - bounds.left - drag.offset - gutter / 2) / (bounds.width - gutter) * 100);
	}

	function cancel(event: PointerEvent) {
		if (drag?.id !== event.pointerId) return;
		drag = null;
		draftWidth = null;
	}

	async function save(percent: number) {
		if (percent === textWidth) {
			draftWidth = null;
			return;
		}
		draftWidth = percent;
		await onresize(percent);
		draftWidth = null;
	}

	function finish(event: PointerEvent & { currentTarget: HTMLDivElement }) {
		if (drag?.id !== event.pointerId) return;
		const draggedWidth = draftWidth;
		drag = null;
		if (draggedWidth !== null) void save(draggedWidth);
	}

	function keydown(event: KeyboardEvent) {
		const steps: Record<string, number> = {
			ArrowLeft: width - 2,
			ArrowRight: width + 2,
			Home: READING_TEXT_WIDTH.min,
			End: READING_TEXT_WIDTH.max,
		};
		if (!(event.key in steps) || event.altKey) return;
		event.preventDefault();
		if (!busy && !drag) void save(clamp(steps[event.key]));
	}
</script>

<div
	bind:this={layout}
	class="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,var(--text-share))_2.75rem_minmax(0,var(--art-share))] lg:grid-rows-[minmax(0,1fr)]"
	style:--text-share={`${width}fr`}
	style:--art-share={`${100 - width}fr`}
>
	<section id="session-text" class="order-2 flex min-h-0 min-w-0 flex-1 flex-col px-2 pb-2 sm:px-4 lg:order-0 lg:pr-0 lg:pt-2">
		{@render text()}
	</section>

	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (A focusable separator is an adjustable widget.) -->
	<div
		role="separator"
		tabindex="0"
		aria-label="Resize text and image"
		aria-controls="session-text"
		aria-orientation="vertical"
		aria-valuemin={READING_TEXT_WIDTH.min}
		aria-valuemax={READING_TEXT_WIDTH.max}
		aria-valuenow={width}
		aria-valuetext={`${width}% text, ${100 - width}% image`}
		aria-disabled={busy}
		onpointerdown={start}
		onpointermove={move}
		onpointerup={finish}
		onpointercancel={cancel}
		onlostpointercapture={cancel}
		onkeydown={keydown}
		class="group/divider relative hidden min-h-11 touch-none cursor-col-resize select-none items-center justify-center focus-visible:outline-2 focus-visible:outline-t-bright lg:flex"
	>
		<span class="absolute inset-y-0 w-px bg-t-muted/30 group-hover/divider:bg-t-muted/70"></span>
		<span class="relative h-11 w-3 rounded-full border border-t-muted bg-t-bg"></span>
	</div>

	<aside class="order-1 h-[var(--art-height)] shrink-0 overflow-hidden lg:order-0 lg:h-full">
		{@render art()}
	</aside>
</div>
