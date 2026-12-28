import { findInAncestors } from '@miso.ai/commons';
import { VIEW_EVENT } from '../../constants.js';
import TemplateBasedLayout from '../template.js';
import { requiresImplementation } from '../templates.js';

function root(layout) {
  const { className, role, templates } = layout;
  const roleAttr = role ? `data-role="${role}"` : '';
  return `
<div class="${className}" ${roleAttr}>
  ${templates.options(layout)}
</div>
`;
}

function option(layout, data) {
  const { className, templates } = layout;
  return `
<div role="button" class="${className}__option" data-value="${data.value}">
  ${templates.content(layout, data)}
</div>
`;
}

const DEFAULT_TEMPLATES = Object.freeze({
  ...requiresImplementation('options'),
  root,
  option,
});

/**
 * A set of options to pick one of — or none, as clicking the selected option
 * unselects it. The selection is the role's mapped data value (the selected
 * option's `data-value`, or undefined), so the layout renders from data
 * alone: the options render once, and the root's `data-selected` attribute
 * follows the value. A click emits a `change` view event carrying the
 * requested value (`{ value }`, undefined to unselect) and nothing else: the
 * workflow writes it into the data layer (a writable role mapping) and the
 * new selection arrives back down the data path.
 */
export default class RadioLayout extends TemplateBasedLayout {

  static get defaultTemplates() {
    return DEFAULT_TEMPLATES;
  }

  constructor({ className, templates, ...options } = {}) {
    super({
      className,
      templates: { ...DEFAULT_TEMPLATES, ...templates },
      ...options,
    });
  }

  initialize(view) {
    const { proxyElement } = view;
    this._unsubscribes = [
      ...this._unsubscribes,
      proxyElement.on('click', (e) => this._handleClick(e)),
    ];
  }

  // the options render once; after that, only the selection syncs
  _preprocess({ state, rendered }) {
    if (rendered) {
      return state;
    }
    return super._preprocess({ state });
  }

  _render(element, { state }) {
    if (state.html !== undefined) {
      element.innerHTML = state.html;
    }
    this._syncSelected(element, state.value);
  }

  _syncSelected(element, value) {
    const root = element.children[0];
    if (!root) {
      return;
    }
    if (value === undefined) {
      root.removeAttribute('data-selected');
    } else {
      root.setAttribute('data-selected', value);
    }
  }

  _handleClick(event) {
    const element = findInAncestors(event.target, (element) => element.hasAttribute('data-value') ? element : undefined);
    if (!element) {
      return;
    }
    const value = element.getAttribute('data-value');
    // clicking the selected option unselects it
    const requested = value === this._currentValue() ? undefined : value;
    const { session } = this._view._state || {};
    this._view._emit(VIEW_EVENT.CHANGE, { session, value: requested, domEvent: event });
  }

  // the role's mapped data value, as of the latest render
  _currentValue() {
    const state = this._element && this._rendered.get(this._element);
    return state && state.value;
  }

}
