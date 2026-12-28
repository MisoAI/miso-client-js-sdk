import { LAYOUT_TYPE, VIEW_EVENT } from '../../constants.js';
import { escapeHtml } from '@miso.ai/commons';
import { fields } from '@miso.ai/client-sdk-workflow';
import TemplateBasedLayout from '../template.js';
import { makeTrackable } from '../mixin/trackable.js';
import { addOrRemoveClass } from '../../util/dom.js';

const TYPE = LAYOUT_TYPE.OPTION_LIST;
const DEFAULT_CLASSNAME = 'miso-option-list';

function root(layout, state) {
  const { className, role, templates } = layout;
  const roleAttr = role ? `data-role="${role}"` : '';
  return `
<div class="${className}" ${roleAttr}>
  ${templates.options(layout, state)}
</div>
`;
}

function options(layout, state) {
  const { className, templates } = layout;
  const values = state.value || [];
  return `
<ol class="${className}__options" data-role="options">
  ${values.map((value, index) => templates.option(layout, value, { index })).join('')}
</ol>
`;
}

function option(layout, value) {
  const { className } = layout;
  const text = escapeHtml(value.text || value);
  return `<li class="${className}__option" data-role="option" tabindex="0">${text}</li>`;
}

const DEFAULT_TEMPLATES = Object.freeze({
  root,
  options,
  option,
});

export default class OptionListLayout extends TemplateBasedLayout {

  static get type() {
    return TYPE;
  }

  static get defaultTemplates() {
    return DEFAULT_TEMPLATES;
  }

  static get defaultClassName() {
    return DEFAULT_CLASSNAME;
  }

  constructor({ className = DEFAULT_CLASSNAME, templates, ...options } = {}) {
    super({
      className,
      templates: { ...DEFAULT_TEMPLATES, ...templates },
      ...options,
    });
    this._initTrackable();
  }

  initialize(view) {
    const { proxyElement } = view;
    this._unsubscribes = [
      ...this._unsubscribes,
      proxyElement.on('click', (e) => this._handleClick(e)),
    ];
  }

  _render(element, data, controls) {
    super._render(element, data, controls);
    const { state } = data;
    this._syncOptionValues(element, state);
  }

  _afterRender(element, state) {
    this._syncBindings(element, state);
  }

  _unrender() {
    this._clearBindings();
  }

  _syncOptionValues(element, state) {
    const optionsElement = element && this._getOptionsElement(element);
    if (!optionsElement) {
      return;
    }
    const optionValues = this._getItems(state) || [];
    addOrRemoveClass(optionsElement, 'empty', optionValues.length === 0);
  }

  _getItems(state) {
    return state.value;
  }

  _getOptionsElement(element) {
    return element.querySelector(`[data-role="options"]`);
  }

  _getItemElements(element) {
    return element ? Array.from(element.querySelectorAll(`[data-role="option"]`)) : [];
  }

  _handleClick(event) {
    const element = event.target.closest(`[data-role="option"]`);
    if (!element) {
      return;
    }
    const binding = this._bindings.get(element);
    const option = binding && binding.value;
    if (!option) {
      return;
    }
    this._trackClick(event, binding);
    this._select(option.text);
  }

  async _select(value) {
    if (!value) {
      return;
    }
    this._view._emit(VIEW_EVENT.SELECT, { value });
  }

  destroy() {
    this._destroyTrackable();
    super.destroy();
  }

}

makeTrackable(OptionListLayout.prototype);
