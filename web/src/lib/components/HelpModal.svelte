<script lang="ts">
  import { gameSessionStore } from "$lib/domain/store.svelte";

  // Escape closes help too: the session page's key handler owns it.
  function close() {
    gameSessionStore.closeHelp();
  }

  function handleBackdropClick(e: MouseEvent) {
    if (e.target === e.currentTarget) {
      close();
    }
  }
</script>

{#if gameSessionStore.showHelp}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class="fixed inset-0 bg-t-bg/80 flex items-center justify-center p-4 z-50"
    onclick={handleBackdropClick}
  >
    <div
      class="bg-t-bg border border-t-muted shadow-[0_0_15px_var(--t-glow)] p-6 max-w-lg w-full max-h-[85dvh] flex flex-col font-mono"
    >
      <h2
        class="text-xl font-bold text-t-primary border-b border-t-muted/30 pb-2 mb-4 shrink-0"
      >
        COMMAND REFERENCE
      </h2>

      <div class="space-y-4 text-t-muted/90 text-sm overflow-y-auto pr-1">
        <section>
          <h3 class="text-t-primary font-bold mb-1">EXPLORE MODE</h3>
          <ul class="list-disc list-inside pl-4 space-y-1">
            <li><span class="text-t-bright">act / a</span> - Open the action menu: talk, search or go</li>
            <li><span class="text-t-bright">talk / search / go / move</span> - Open the action menu at that tab</li>
            <li>
              <span class="text-t-bright">go to / move to / travel to / head towards / go / move [location]</span>
              - Move to a location
            </li>
            <li>
              <span class="text-t-bright">talk to / speak to / speak with [character]</span>
              - Start a conversation
            </li>
            <li>
              <span class="text-t-bright">look around / look</span>
              - Search the current location
            </li>
            <li>
              <span class="text-t-bright">search / inspect / look [spot]</span>
              - Search a particular spot
            </li>
            <li>
              <span class="text-t-bright">accuse [statement]</span>
              - Tell the judge who did it, and why you think so. You have three accusations
            </li>
            <li>
              <span class="text-t-bright">locations / where can i go</span>
              - Open your notebook at Places: every place you can go, and who is there
            </li>
            <li>
              <span class="text-t-bright">characters / who is here</span>
              - Open your notebook at People: everyone you have met, and where they are
            </li>
          </ul>
        </section>

        <section>
          <h3 class="text-t-primary font-bold mb-1">TALK MODE</h3>
          <ul class="list-disc list-inside pl-4 space-y-1">
            <li>
              <span class="text-t-bright">[any question]</span> - Ask the current character
            </li>
            <li>
              <span class="text-t-bright">bye / leave / end / goodbye / see you</span>
              - End the conversation
            </li>
          </ul>
        </section>

        <section>
          <h3 class="text-t-primary font-bold mb-1">ACCUSE MODE</h3>
          <ul class="list-disc list-inside pl-4 space-y-1">
            <li>
              <span class="text-t-bright">[who did it and why]</span> - Answer the judge. Add
              clues from your notebook. The judge asks, probes, then rules: not proven uses the
              accusation up
            </li>
            <li>
              <span class="text-t-bright">back / cancel / never mind</span> - Go back to
              investigating: free until the judge asks how it was done, then it uses the accusation
              up
            </li>
          </ul>
        </section>

        <section>
          <h3 class="text-t-primary font-bold mb-1">GENERAL</h3>
          <ul class="list-disc list-inside pl-4 space-y-1">
            <li><span class="text-t-bright">Tab / notebook / n</span> - Open and close your case notebook: what you know, who you have met, and every clue you have found. Inside it, left/right arrows change section, up/down arrows scroll, 1-4 jump straight to a section</li>
            <li class="hidden pointer-fine:list-item"><span class="text-t-bright">PageUp / PageDown</span> - Turn back and forth through the pages of your case. Each place you visit and each conversation you have is its own page, with its own picture. Alt+left and Alt+right do the same</li>
            <li><span class="text-t-bright">age [6-11]</span> - Change the age the story is written for, from now on, in every case you play</li>
            <li><span class="text-t-bright">help</span> - Open this list of commands</li>
            <li><span class="text-t-bright">quit / exit</span> - Stop playing this case</li>
            <li><span class="text-t-bright">&lt;a question&gt; / done</span> - Once you have solved a case, ask anything about it; type done when you have finished</li>
          </ul>
        </section>
      </div>

      <button
        class="mt-6 min-h-11 w-full border border-t-muted/50 hover:bg-t-muted/10 text-t-primary transition-colors cursor-pointer shrink-0"
        onclick={close}
      >
        [ CLOSE ]<span class="hidden pointer-fine:inline text-t-muted/60"> (Esc)</span>
      </button>
    </div>
  </div>
{/if}
