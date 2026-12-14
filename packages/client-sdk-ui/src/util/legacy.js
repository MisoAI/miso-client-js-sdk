import { fields } from '@miso.ai/client-sdk-workflow';
import { ROLE, STATUS } from '../constants.js';

/**
 * Backward compatibility for pages (e.g. customized ask templates) that wrap
 * `<miso-reasoning>` in the legacy reasoning box —
 * `<miso-stub trait="collapsible" data-role="reasoning-box">` — instead of
 * `<miso-reasoning-box>`: marks the box `done` once the reasoning is fully
 * typed, as the Ask workflow used to.
 *
 * @deprecated Use `<miso-reasoning-box>`, which presents the `reasoning_box` role.
 */
export function patchLegacyReasoningBox(workflow) {
  if (workflow._name !== 'ask') {
    return;
  }
  workflow._unsubscribes.push(workflow._hub.on(fields.view(ROLE.REASONING), ({ status, ongoing }) => {
    if (status !== STATUS.READY || ongoing) {
      return;
    }
    for (const view of workflow._views.getAll(ROLE.REASONING)) {
      const element = view.element && view.element.closest('[data-role="reasoning-box"]');
      element && element.classList.add('done');
    }
  }));
}
