<script lang="ts">
  import { onMount } from 'svelte';
  import type { TurnChoice } from '@my2/shared';
  import type { GameState } from '$lib/types/game';
  import { moveChoices } from '$lib/domain/command-choices';
  import { buildPeopleView } from '$lib/domain/notebook';

  let { menu, state, onchoose, onclose }: {
    menu: TurnChoice['type'];
    state: GameState;
    onchoose: (choice: TurnChoice) => void;
    onclose: () => void;
  } = $props();

  let dialog: HTMLDialogElement;
  const places = $derived(menu === 'move' ? moveChoices(state) : []);
  const people = $derived(menu === 'talk' ? buildPeopleView(state).filter((person) => person.isHere) : []);

  onMount(() => dialog.showModal());

  function dismiss() {
    dialog.close();
    onclose();
  }

  function choose(choice: TurnChoice) {
    dialog.close();
    onchoose(choice);
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="command-choices-title"
  oncancel={(event) => { event.preventDefault(); dismiss(); }}
  class="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg flex-col gap-3 border border-t-muted bg-t-bg p-4 font-mono text-t-primary open:flex backdrop:bg-t-bg/80 sm:p-6"
>
  <h2 id="command-choices-title" class="shrink-0 text-lg font-bold">
    {menu === 'move' ? 'Where do you want to go?' : 'Who do you want to talk to?'}
  </h2>

  <div class="min-h-0 space-y-2 overflow-y-auto">
    {#each places as place (place.id)}
      <button
        type="button"
        disabled={place.isCurrent}
        onclick={() => choose({ type: 'move', destination: place.id })}
        class="block min-h-11 w-full wrap-anywhere border border-t-muted/40 px-3 py-2 text-left enabled:hover:border-t-primary focus-visible:border-t-primary"
      >
        <span class="block font-bold text-t-bright">{place.name}</span>
        <span class="block text-sm">{place.people.join(', ') || 'Nobody here'}</span>
        <span class="block text-sm text-t-muted">
          {#if place.isCurrent}
            You are here
          {:else if place.visitsAgo === undefined}
            Unvisited
          {:else}
            Visited {place.visitsAgo} {place.visitsAgo === 1 ? 'location' : 'locations'} ago
          {/if}
        </span>
      </button>
    {/each}

    {#each people as person (person.id)}
      <button
        type="button"
        onclick={() => choose({ type: 'talk', character_id: person.id })}
        class="block min-h-11 w-full wrap-anywhere border border-t-muted/40 px-3 py-2 text-left font-bold text-t-bright hover:border-t-primary focus-visible:border-t-primary"
      >
        {person.displayName}
      </button>
    {/each}

    {#if menu === 'talk' && people.length === 0}
      <p class="text-sm text-t-muted">Nobody is here to talk to.</p>
    {/if}
  </div>

  <button
    type="button"
    onclick={dismiss}
    class="min-h-11 shrink-0 border border-t-muted/40 text-t-bright hover:border-t-primary focus-visible:border-t-primary"
  >
    [ CLOSE ]
  </button>
</dialog>
