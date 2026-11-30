---
---

{% raw %}
<div class="mt-3 mb-3">Seed: <code id="seed"></code></div>
<div id="miso-ask-combo" class="miso-ask-combo">
  <miso-ask logo="false">
    <miso-answer></miso-answer>
  </miso-ask>
</div>
<script>
const misocmd = window.misocmd || (window.misocmd = []);
misocmd.push(async () => {
  const client = new MisoClient('...');
  await client.ui.ready;
  const workflow = client.ui.ask;
  workflow.useApi(false);
  workflow.useInteractions(false);
  const seed = window.helpers.lorem.randomSeed();
  document.querySelector('#seed').textContent = `${seed}`;
  const answer = window.helpers.lorem.answer({ seed });
  const { session } = workflow;
  workflow.updateData({
    session,
    value: {
      answer_stage: 'summary',
      answer,
      finished: true,
    },
  });
});
</script>
{% endraw %}
