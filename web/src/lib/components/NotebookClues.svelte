<script lang="ts">
  import { tick } from 'svelte';
  import type { NotebookLink } from '@my2/shared';
  import type { DiscoveredClue } from '$lib/types/game';
  import { clueStatus, doesntFit, groupCluesByOrigin } from '$lib/domain/notebook';

  const filters = ['All', 'New', 'Taken back', "Doesn't fit"] as const;
  const emptyMessage = {
    All: '',
    New: 'No clues new this turn.',
    'Taken back': 'No statements taken back yet.',
    "Doesn't fit": 'No clues that disagree yet.',
  };
  const linkLabels = {
    taken_back_by: '→ now says',
    broken_by: '✗ broken by',
    doesnt_fit: "doesn't fit",
    backed_up_by: 'backed up by',
  } satisfies Record<NotebookLink['kind'], string>;

  let { clues, newIds }: { clues: DiscoveredClue[]; newIds: string[] } = $props();
  let filter = $state<(typeof filters)[number]>('All');
  const fresh = $derived(new Set(newIds));
  const byId = $derived(new Map(clues.map((clue) => [clue.id, clue])));
  const matching = {
    All: () => true,
    New: (clue: DiscoveredClue) => fresh.has(clue.id),
    'Taken back': (clue: DiscoveredClue) => clue.taken_back,
    "Doesn't fit": doesntFit,
  };
  const visible = $derived(clues.filter(matching[filter]));
  const buckets = $derived(groupCluesByOrigin(visible));

  async function showClue(id: string) {
    if (!visible.some((clue) => clue.id === id)) filter = 'All';
    await tick();
    const target = document.getElementById(`notebook-clue-${id}`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'center' });
  }
</script>

{#if clues.length > 0}
  <div class="flex flex-wrap gap-2" role="group" aria-label="Filter clues">
    {#each filters as label}
      <button
        type="button"
        aria-pressed={filter === label}
        class="min-h-11 min-w-11 rounded-full border px-4 font-bold transition-colors cursor-pointer {filter === label
          ? 'border-t-primary bg-t-primary/10 text-t-primary'
          : 'border-t-muted/40 hover:border-t-primary text-t-muted/90'}"
        onclick={() => filter = label}
      >
        {label}
      </button>
    {/each}
  </div>

  {#if buckets.length === 0}
    <p class="italic text-t-muted/80" role="status">
      {emptyMessage[filter]}
    </p>
  {/if}

  {#each buckets as bucket (bucket.bucket)}
    <div>
      <h3 class="text-t-primary font-bold text-xs uppercase mb-2">{bucket.label}</h3>
      <div class="space-y-3">
        {#each bucket.groups as group (group.key)}
          <div>
            <h4 class="text-t-muted/70 font-bold text-xs mb-1">{group.label} ({group.count})</h4>
            <ul class="space-y-2">
              {#each group.clues as clue (clue.id)}
                <li
                  id="notebook-clue-{clue.id}"
                  tabindex="-1"
                  class="rounded border border-t-muted/20 p-2.5 focus:outline-2 focus:outline-t-primary [overflow-wrap:anywhere]"
                >
                  <div class="flex flex-wrap items-baseline gap-x-2 text-xs">
                    <span class="font-bold text-t-primary">{clue.kind === 'statement' ? 'Said' : 'Found'}</span>
                    <span class="text-t-muted/90">{clueStatus(clue, fresh)}</span>
                  </div>
                  <p class="mt-1 text-t-bright">
                    <span class:line-through={clue.taken_back}>{clue.text}</span>
                    {#if clue.off_script}<span class="text-t-muted/80">(a lucky break!)</span>{/if}
                  </p>
                  {#each clue.links as link (link.kind)}
                    {#each link.to as id (id)}
                      {@const target = byId.get(id)}
                      {#if target}
                        <button
                          type="button"
                          class="block min-h-11 min-w-11 max-w-full text-left text-t-primary underline underline-offset-4 cursor-pointer hover:text-t-bright"
                          onclick={() => showClue(id)}
                        >
                          {linkLabels[link.kind]} {target.text}
                        </button>
                      {/if}
                    {/each}
                  {/each}
                </li>
              {/each}
            </ul>
          </div>
        {/each}
      </div>
    </div>
  {/each}
{/if}
