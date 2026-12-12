<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { GameTurnRequest } from '@my2/shared';
  import type { GameState } from '$lib/types/game';
  import { MENU_TABS, moveChoices, searchChoices, talkChoices, type MenuTab } from '$lib/domain/command-choices';

  let { menu, game, onchoose, onclose }: {
    menu: MenuTab;
    game: GameState;
    onchoose: (input: GameTurnRequest['input']) => void;
    onclose: () => void;
  } = $props();

  const LABELS: Record<MenuTab, string> = { talk: 'Talk', search: 'Search', move: 'Go', accuse: 'Accuse' };
  const QUESTIONS: Record<MenuTab, string> = {
    talk: 'Who do you want to talk to?',
    search: 'Where do you want to search?',
    move: 'Where do you want to go?',
    accuse: 'Tell the judge who did it and why.',
  };

  let dialog: HTMLDialogElement;
  let panel = $state<HTMLElement | null>(null);
  const tabButtons: Partial<Record<MenuTab, HTMLButtonElement>> = {};
  // The menu remounts on every open, so the tab it opened at is read once.
  // svelte-ignore state_referenced_locally
  let tab = $state<MenuTab>(menu);
  const places = $derived(tab === 'move' ? moveChoices(game) : []);
  const people = $derived(tab === 'talk' ? talkChoices(game) : []);
  const spots = $derived(tab === 'search' ? searchChoices(game) : []);

  onMount(() => {
    dialog.showModal();
    focusFirstChoice();
  });

  /** The first choice that can be taken, or the tab itself when there is none. */
  async function focusFirstChoice() {
    await tick();
    const first = panel?.querySelector<HTMLButtonElement>('button:not(:disabled)');
    (first ?? tabButtons[tab])?.focus();
  }

  function select(next: MenuTab) {
    if (next === tab) return;
    tab = next;
    focusFirstChoice();
  }

  // Left and right move between tabs from anywhere in the menu; Tab still
  // moves focus through the tabs and choices.
  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = event.key === 'ArrowRight' ? 1 : MENU_TABS.length - 1;
    select(MENU_TABS[(MENU_TABS.indexOf(tab) + step) % MENU_TABS.length]);
  }

  function dismiss() {
    dialog.close();
    onclose();
  }

  function choose(input: GameTurnRequest['input']) {
    dialog.close();
    onchoose(input);
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="command-choices-title"
  {onkeydown}
  oncancel={(event) => { event.preventDefault(); dismiss(); }}
  class="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg flex-col gap-3 border border-t-muted bg-t-bg p-4 font-mono text-t-primary open:flex backdrop:bg-t-bg/80 sm:p-6"
>
  <h2 id="command-choices-title" class="shrink-0 text-lg font-bold">What do you want to do?</h2>

  <div role="tablist" aria-label="Actions" class="grid shrink-0 grid-cols-4 gap-2">
    {#each MENU_TABS as name (name)}
      <button
        type="button"
        role="tab"
        id="command-tab-{name}"
        aria-selected={tab === name}
        aria-controls="command-panel"
        tabindex={tab === name ? 0 : -1}
        bind:this={tabButtons[name]}
        onclick={() => select(name)}
        class="min-h-11 border px-1 text-sm text-t-bright hover:border-t-primary focus-visible:border-t-primary aria-selected:border-t-primary aria-selected:bg-t-primary/10 aria-selected:text-t-primary {tab === name ? '' : 'border-t-muted/40'}"
      >
        {LABELS[name]}
      </button>
    {/each}
  </div>

  <div
    bind:this={panel}
    id="command-panel"
    role="tabpanel"
    aria-labelledby="command-tab-{tab}"
    class="flex min-h-0 flex-col gap-2"
  >
    <h3 class="shrink-0 font-bold">{QUESTIONS[tab]}</h3>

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
          {person.first_name}
        </button>
      {/each}

      {#if tab === 'talk' && people.length === 0}
        <p class="text-sm text-t-muted">Nobody is here to talk to.</p>
      {/if}

      {#each spots as { spot, searched } (spot)}
        <button
          type="button"
          onclick={() => choose({ type: 'search', spot })}
          class="block min-h-11 w-full wrap-anywhere border border-t-muted/40 px-3 py-2 text-left hover:border-t-primary focus-visible:border-t-primary"
        >
          <span class="block font-bold text-t-bright">{spot === null ? 'Look around the room' : spot}</span>
          <span class="block text-sm text-t-muted">{searched ? 'Searched' : 'Not searched yet'}</span>
        </button>
      {/each}

      {#if tab === 'search'}
        <p class="text-sm text-t-muted">Or type <span class="text-t-bright">search</span> and anything else you want to look at.</p>
      {/if}

      {#if tab === 'accuse'}
        <button
          type="button"
          onclick={() => choose('accuse')}
          class="block min-h-11 w-full border border-t-muted/40 px-3 py-2 text-left font-bold text-t-bright hover:border-t-primary focus-visible:border-t-primary"
        >
          Start accusation
        </button>
      {/if}
    </div>
  </div>

  <button
    type="button"
    onclick={dismiss}
    class="min-h-11 shrink-0 border border-t-muted/40 text-t-bright hover:border-t-primary focus-visible:border-t-primary"
  >
    [ CLOSE ]
  </button>
</dialog>
