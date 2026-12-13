<script lang="ts">
  import { gameSessionStore } from "$lib/domain/store.svelte";
  import { accusationsLeftText } from "$lib/domain/accusations";

  let statusBar: HTMLDivElement;
  let expanded = $state(false);

  function dismissOutside(event: MouseEvent) {
    if (expanded && event.target instanceof Node && !statusBar.contains(event.target)) {
      expanded = false;
    }
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key !== "Escape" || !expanded) return;
    event.preventDefault();
    expanded = false;
  }

  const currentLocationName = $derived.by(() => {
    const state = gameSessionStore.state;
    if (!state) return "UNKNOWN";
    const loc = state.locations.find((l) => l.id === state.location);
    return loc?.name || state.location;
  });

  const visibleCharacters = $derived.by(() => {
    const state = gameSessionStore.state;
    if (!state) {
      return [];
    }

    const currentLocation = state.location.trim().toLowerCase();
    return state.characters.filter(
      (character) => character.location_name.trim().toLowerCase() === currentLocation,
    );
  });

  // Who is here before the counts, which matter less when the line is cut.
  // One string, so a clipped line has no pieces running past its edge.
  const statusLine = $derived(
    [
      currentLocationName,
      visibleCharacters.map((char) => char.first_name).join(", "),
      `ACTIONS: ${gameSessionStore.state?.action_count ?? 0}`,
      `ACCUSATIONS: ${gameSessionStore.state?.accusations_left ?? 0}`,
    ]
      .filter(Boolean)
      .join(" · "),
  );
</script>

<svelte:window onclick={dismissOutside} />

<div bind:this={statusBar} class="flex min-w-0 items-center gap-2 text-xs">
  <button
    type="button"
    class="min-h-11 shrink-0 whitespace-nowrap text-t-primary hover:text-t-bright transition-colors cursor-pointer"
    onclick={() => gameSessionStore.openNotebook()}
  >
    <span class="text-t-muted/70 font-bold">CLUES:</span>
    {gameSessionStore.state?.discovered_clues.length ?? 0}
  </button>
  <button
    type="button"
    class="flex min-h-11 min-w-11 flex-1 items-center gap-1 text-left leading-5 hover:text-t-bright"
    aria-expanded={expanded}
    aria-controls="session-status-details"
    data-testid="status-line"
    title={accusationsLeftText(gameSessionStore.state?.accusations_left ?? 0)}
    onclick={() => (expanded = !expanded)}
    onkeydown={handleKeydown}
  >
    <span class="min-w-0 truncate">{statusLine}</span>
    <span aria-hidden="true" class="text-t-muted">{expanded ? "▾" : "▴"}</span>
  </button>
  <div
    id="session-status-details"
    hidden={!expanded}
    class="absolute inset-x-0 bottom-full z-30 mb-1 max-h-32 overflow-y-auto wrap-anywhere border border-t-muted/60 bg-t-bg px-3 py-2 leading-5 shadow-lg"
  >
    {#if expanded}{statusLine}{/if}
  </div>
</div>
