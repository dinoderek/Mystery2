<script lang="ts">
  import { goto } from "$app/navigation";
  import { gameSessionStore } from "$lib/domain/store.svelte";
  import { isCoarsePointer, shouldFocusInput } from "$lib/domain/input-focus";
  import { beginInvestigation, returnToMysteryList } from "$lib/domain/session-prompts";
  import StatusBar from "./StatusBar.svelte";
  import TerminalSpinner from "./TerminalSpinner.svelte";

  const actionButtonClass = "relative min-h-11 min-w-11 whitespace-nowrap px-3 text-t-bright hover:text-t-primary disabled:opacity-50 before:pointer-events-none before:absolute before:inset-0 before:border before:border-t-muted/40 hover:before:border-t-primary pointer-coarse:px-2 pointer-coarse:text-xs pointer-coarse:before:inset-y-1";

  let inputValue = $state("");
  let inputElement = $state<HTMLInputElement | null>(null);
  let hasFocusedInput = $state(false);
  // Give focus back to the input when it returns after a sent line.
  let focusWhenReady = $state(false);

  const mode = $derived(gameSessionStore.state?.mode);
  const loading = $derived(gameSessionStore.status === "loading");
  const endAction = $derived(
    mode === "talk" ? { label: "END TALK", command: "bye" }
      : mode === "accuse" ? { label: "BACK", command: "back" }
        : null,
  );

  let placeholder = $derived(
    mode === "talk"
      ? "> Talk mode..."
      : mode === "accuse"
        ? "> Accuse mode..."
        : gameSessionStore.askingAboutCase
          ? "> Ask about the case, or type done..."
          : mode === "ended"
          ? "> Case is over..."
          : "> Explore mode...",
  );

  let showReadOnlyPrompt = $derived(
    gameSessionStore.awaitingReturnToList || gameSessionStore.viewerMode === "read_only_completed",
  );

  // The opening page holds until the player is ready to step into the case.
  let showBeginPrompt = $derived(
    !showReadOnlyPrompt && gameSessionStore.awaitingOpeningConfirmation,
  );
  const showInput = $derived(!showReadOnlyPrompt && !showBeginPrompt && !loading);

  let disabled = $derived(
    loading ||
      (mode === "ended" && !gameSessionStore.askingAboutCase) ||
      showReadOnlyPrompt ||
      showBeginPrompt,
  );

  $effect(() => {
    if (gameSessionStore.choiceMenu) {
      hasFocusedInput = false;
      focusWhenReady = false;
      return;
    }

    if (!inputElement || disabled) {
      hasFocusedInput = false;
      return;
    }

    // Blur under the notebook so no caret blinks behind it and Enter cannot
    // submit a half-typed command through the overlay. Releasing the latch is
    // what makes the branch below refocus the input when the notebook closes.
    if (gameSessionStore.showNotebook) {
      inputElement.blur();
      hasFocusedInput = false;
      return;
    }

    if (hasFocusedInput) {
      return;
    }

    const trigger = focusWhenReady ? "sent" : "ready";
    if (!shouldFocusInput(isCoarsePointer(window.matchMedia.bind(window)), trigger)) {
      return;
    }

    inputElement.focus();
    hasFocusedInput = true;
    focusWhenReady = false;
  });

  // The one path a line takes: Enter, the keyboard's action key, dictation and
  // [ SEND ] all arrive as the form's submit event.
  async function submit(e: SubmitEvent) {
    e.preventDefault();
    const text = inputValue;
    if (!text.trim() || disabled) {
      return;
    }

    inputValue = "";
    focusWhenReady = true;
    // Takes focus off the [ SEND ] button now; the effect gives it back once the turn ends.
    inputElement?.focus();
    await gameSessionStore.submitInput(text);
  }

</script>

{#snippet endState()}
  <div class="space-y-2 text-sm" data-testid="accusation-end-state">
    {#if gameSessionStore.accusationOutcome === "win"}
      <p class="text-t-bright font-bold">[ CASE SOLVED ]</p>
      <p>The accusation is correct. Justice is served.</p>
    {:else if gameSessionStore.accusationOutcome === "lose"}
      <p class="text-t-error font-bold">[ CASE UNSOLVED ]</p>
      <p>The mystery remains unsolved this time. Try it again from New game.</p>
    {/if}
    <div class="flex flex-wrap items-center gap-2" data-testid="return-to-list-prompt">
      <button
        type="button"
        data-testid="review-notebook-button"
        class="min-h-11 border border-t-muted/40 px-3 text-t-bright hover:border-t-primary hover:text-t-primary"
        onclick={() => gameSessionStore.openNotebook()}
      >
        [ NOTEBOOK ]
      </button>
      <button
        type="button"
        data-testid="return-to-list-button"
        class="min-h-11 border border-t-muted/40 px-3 text-t-bright hover:border-t-primary hover:text-t-primary"
        onclick={() => returnToMysteryList(gameSessionStore, goto)}
      >
        [ MYSTERY LIST ]
      </button>
    </div>
    <p class="text-xs text-t-muted/60">
      {#if gameSessionStore.askingAboutCase}
        Ask anything about the case. Type done<span class="hidden pointer-fine:inline">, or press Esc,</span> when you have finished.
      {:else}
        Tap a button, or press Tab for the notebook or any other key for the mystery list.
      {/if}
    </p>
  </div>
{/snippet}

<form
  class="relative mt-2 grid shrink-0 grid-cols-[minmax(0,1fr)_auto] gap-x-1 border-t border-t-muted/30 pointer-fine:gap-x-2"
  data-testid="game-input-area"
  onsubmit={submit}
>
  <div class="col-span-full col-start-1 row-start-1 {showInput ? 'pointer-coarse:col-span-1' : ''}">
    <StatusBar />
  </div>

  {#if showReadOnlyPrompt}
    <div class="col-span-full border-t border-t-muted/30 pt-2">{@render endState()}</div>
  {:else if loading}
    <TerminalSpinner class="col-span-full flex min-h-11 items-center justify-center border-t border-t-muted/30" text="Narrator is thinking..." />
  {:else if showBeginPrompt}
    <button
      type="button"
      data-testid="begin-investigation-prompt"
      class="col-span-full min-h-11 w-full animate-pulse border border-t-muted/40 px-3 text-sm text-t-bright hover:border-t-primary hover:text-t-primary"
      onclick={() => beginInvestigation(gameSessionStore)}
    >
      [ <span class="pointer-fine:hidden">TAP</span><span class="hidden pointer-fine:inline">PRESS ANY KEY</span> TO BEGIN ]
    </button>
  {:else}
    {#if gameSessionStore.askingAboutCase}
      <div class="col-span-full row-start-2 mb-2 border-t border-t-muted/30 pt-2">{@render endState()}</div>
    {/if}

    <!-- text-base is 16px: below it iOS zooms the page on focus. -->
    <input
      type="text"
      bind:this={inputElement}
      bind:value={inputValue}
      {placeholder}
      {disabled}
      class="col-start-1 row-start-3 min-h-11 min-w-0 border-t border-t-muted/30 bg-transparent font-mono text-base text-t-bright outline-none placeholder-t-muted/50 disabled:opacity-50 pointer-coarse:col-span-full"
      autocomplete="off"
      autocapitalize="off"
      autocorrect="off"
      spellcheck="false"
      enterkeyhint="send"
    />
    <div class="col-start-2 row-start-3 flex items-center gap-1 pointer-coarse:row-start-1 pointer-fine:gap-2">
      {#if mode === "explore"}
        <button
          type="button"
          data-testid="act-button"
          {disabled}
          onclick={() => gameSessionStore.openActionMenu()}
          class={actionButtonClass}
        >
          [ ACT ]
        </button>
      {:else if endAction}
        <button
          type="button"
          onclick={() => gameSessionStore.submitInput(endAction.command)}
          class={actionButtonClass}
        >
          [ {endAction.label} ]
        </button>
      {/if}
      <button
        type="submit"
        data-testid="send-button"
        {disabled}
        class={actionButtonClass}
      >
        [ SEND ]
      </button>
    </div>
  {/if}
</form>
