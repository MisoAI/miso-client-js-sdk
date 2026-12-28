import { LAYOUT_TYPE, STATUS, VIEW_EVENT } from '../../constants.js';
import { escapeHtml, kebabOrSnakeToHuman } from '@miso.ai/commons';
import TemplateBasedLayout from '../template.js';
import { makeTrackable } from '../mixin/trackable.js';

const TYPE = LAYOUT_TYPE.SELECT;
const DEFAULT_CLASSNAME = 'miso-select';

function root(layout, state) {
  const { className, role, templates } = layout;
  const roleAttr = role ? `data-role="${role}"` : '';
  const values = layout._getItems(state);
  const selected = values.find(value => value.selected) || values[0];
  return `
<div class="${className}" ${roleAttr}>
  ${templates.button(layout, selected, state)}
  ${templates.options(layout, state)}
</div>`;
}

function button(layout, value, state) {
  const { className, templates } = layout;
  const disabledAttr = layout._isDisabled(state) ? ' disabled' : '';
  return `<button class="${className}__button" data-role="button" tabindex="0"${disabledAttr}>${templates.text(layout, value)}</button>`;
}

function options(layout, state) {
  const { className, templates } = layout;
  const values = layout._getItems(state);
  return `<ul class="${className}__options">${values.map((value, index) => templates.option(layout, value, { index })).join('')}</ul>`;
}

function option(layout, value) {
  const { className, templates } = layout;
  const selectedClass = value.selected ? 'selected' : '';
  return `<li class="${className}__option ${selectedClass}" data-role="option" tabindex="0">${templates.text(layout, value)}</li>`;
}

function text(layout, value) {
  return escapeHtml(value && value.text && kebabOrSnakeToHuman(value.text) || value || '');
}

const DEFAULT_TEMPLATES = Object.freeze({
  root,
  button,
  options,
  option,
  text,
});

export default class SelectLayout extends TemplateBasedLayout {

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

  _afterRender(element, state) {
    this._syncBindings(element, state);

  }

  _unrender() {
    this._clearBindings();
  }

  _getItems(state) {
    return state.value || [];
  }

  // there is nothing to apply the option to until the data is loaded
  _isDisabled({ status } = {}) {
    return status === STATUS.INITIAL || status === STATUS.LOADING;
  }

  _getOptionsElement(element) {
    return element.querySelector(`[data-role="options"]`);
  }

  _getItemElements(element) {
    return element ? Array.from(element.querySelectorAll(`[data-role="option"]`)) : [];
  }

  _handleClick(event) {
    if (!this._element || this._isDisabled(this._view._state)) {
      return;
    }
    for (let element = event.target; element && element !== this._element; element = element.parentElement) {
      const { role } = element.dataset;
      switch (role) {
        case 'button':
          this._toggle();
          break;
        case 'option':
          const binding = this._bindings.get(element);
          this._select(binding && binding.value, event);
          break;
      }
    }
  }

  _toggle() {
    if (!this._element) {
      return;
    }
    const child = this._element.children[0];
    child && child.classList.toggle('open');
  }

  // The requested option goes out as a change view event: the workflow writes
  // it into the data layer (a writable role mapping), and the new selection
  // arrives back down the data path — unless it is the current one, which
  // changes nothing and renders nothing, so the menu is closed here.
  _select(value, domEvent) {
    if (!value) {
      return;
    }
    this._close();
    const { session } = this._view._state || {};
    this._view._emit(VIEW_EVENT.CHANGE, { session, value, domEvent });
  }

  _close() {
    const child = this._element && this._element.children[0];
    child && child.classList.remove('open');
  }

  destroy() {
    this._destroyTrackable();
    super.destroy();
  }

}

makeTrackable(SelectLayout.prototype);
