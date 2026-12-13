<script lang="ts">
  import { onMount } from "svelte";

  let { text = "Loading...", class: layout = "my-4" } = $props<{ text?: string; class?: string }>();

  const frames = ["|", "/", "-", "\\"];
  let frameIndex = $state(0);

  onMount(() => {
    const intervalId = setInterval(() => {
      frameIndex = (frameIndex + 1) % frames.length;
    }, 120);

    return () => {
      clearInterval(intervalId);
    };
  });
</script>

<div class="{layout} text-t-primary/80 text-sm text-center motion-safe:animate-pulse" role="status" data-testid="terminal-spinner">
  <span class="inline-block w-8" aria-hidden="true">[{frames[frameIndex]}]</span>
  <span>{text}</span>
</div>
