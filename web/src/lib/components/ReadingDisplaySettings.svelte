<script lang="ts">
	import { onMount } from 'svelte';
	import { DEFAULT_PROFILE_DISPLAY, READING_FONT_SIZE, READING_TEXT_WIDTH, type ProfileDisplay } from '@my2/shared';
	import { ProfileDisplayStore } from '$lib/domain/profile-display-store.svelte';
	import TerminalMessage from './TerminalMessage.svelte';
	import TerminalSpinner from './TerminalSpinner.svelte';

	let { name }: { name: string } = $props();
	const display = new ProfileDisplayStore();
	let draft = $state<ProfileDisplay>({ ...DEFAULT_PROFILE_DISPLAY });
	let ready = $state(false);
	let saved = $state(false);
	const changes = $derived(Object.fromEntries(
		Object.entries(draft).filter(([key, value]) => value !== display.state[key as keyof ProfileDisplay]),
	));
	const dirty = $derived(Object.keys(changes).length > 0);
	const fieldClass = 'min-h-11 w-full border border-t-muted/40 bg-t-bg px-2 text-t-bright';
	const DEFAULT_SWATCH = '#a5f3fc';

	async function load() {
		ready = await display.load();
		if (ready) draft = { ...display.state };
	}

	onMount(() => { void load(); });

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!dirty || display.saving) return;
		saved = await display.save(changes);
		if (saved) draft = { ...display.state };
	}
</script>

<section class="mt-8" aria-labelledby="reading-display-title">
	<h2 id="reading-display-title" class="mb-3 text-sm text-t-muted">&gt; READING DISPLAY FOR {name.toUpperCase()}</h2>
	{#if display.error}
		<p class="mb-2 text-sm text-t-error" role="alert">{display.error}</p>
	{/if}

	{#if display.loading}
		<TerminalSpinner text="Loading reading display..." />
	{:else if !ready}
		<button type="button" class="min-h-11 border border-t-muted/40 px-3" onclick={load}>[ RETRY ]</button>
	{:else}
		<form onsubmit={submit}>
			<fieldset disabled={display.saving} class="grid min-w-0 gap-x-4 gap-y-3 sm:grid-cols-2">
				<label class="grid gap-1 text-sm">
					<span>Text size <span class="text-t-muted">{draft.font_size} px</span></span>
					<input type="range" class="min-h-11 w-full accent-t-primary" min={READING_FONT_SIZE.min} max={READING_FONT_SIZE.max} bind:value={draft.font_size} />
				</label>
				<label class="grid gap-1 text-sm">
					<span>Text width (side by side) <span class="text-t-muted">{draft.text_width}%</span></span>
					<input type="range" class="min-h-11 w-full accent-t-primary" min={READING_TEXT_WIDTH.min} max={READING_TEXT_WIDTH.max} bind:value={draft.text_width} />
				</label>
				<label class="grid gap-1 text-sm">
					Font
					<select class={fieldClass} bind:value={draft.font_family}>
						<option value="mono">Terminal (monospace)</option>
						<option value="sans">System (sans-serif)</option>
						<option value="serif">Georgia (serif)</option>
					</select>
				</label>
				<label class="grid gap-1 text-sm">
					Style
					<select class={fieldClass} bind:value={draft.font_style}>
						<option value="regular">Regular</option>
						<option value="bold">Bold</option>
						<option value="italic">Italic</option>
						<option value="bold-italic">Bold italic</option>
					</select>
				</label>
				<div class="flex flex-wrap items-center gap-3 text-sm sm:col-span-2">
					<label class="flex min-h-11 items-center gap-2">
						<input type="checkbox" class="accent-t-primary" checked={draft.text_color !== null}
							onchange={(event) => draft.text_color = event.currentTarget.checked ? DEFAULT_SWATCH : null} />
						Use custom text colour
					</label>
					{#if draft.text_color !== null}
						<input type="color" aria-label="Text colour" class="h-11 w-16 cursor-pointer border border-t-muted/40 bg-t-bg p-1" bind:value={draft.text_color} />
					{/if}
				</div>
			</fieldset>
			<div
				class="reading-text mt-3 border border-t-muted/30 px-3 pt-3"
				data-reading-font={draft.font_family}
				data-reading-style={draft.font_style}
				data-custom-color={draft.text_color !== null}
				style:--reading-size={`${draft.font_size / 16}rem`}
				style:--reading-color={draft.text_color}
			>
				<TerminalMessage text="A small silver key glints under the desk." speaker={{ kind: 'narrator', key: 'narrator', label: 'Narrator' }} />
			</div>
			<div class="mt-3 flex flex-wrap items-center gap-3">
				<button type="submit" disabled={!dirty || display.saving} class="min-h-11 border border-t-muted/40 px-3 text-sm hover:border-t-primary disabled:opacity-50">
					[ {display.saving ? 'SAVING…' : 'SAVE DISPLAY'} ]
				</button>
				{#if saved && !dirty}<span class="text-sm text-t-muted" role="status">Reading display saved.</span>{/if}
			</div>
		</form>
	{/if}
</section>
