import { defineValues, escapeHtml, findInAncestors, debounce } from '@miso.ai/commons';
import { STATUS, EVENT_TYPE, LAYOUT_TYPE, VIEW_EVENT } from '../../constants.js';
import { fields } from '@miso.ai/client-sdk-workflow';
import TemplateBasedLayout from '../template.js';
import { imageBlock, productInfoBlock } from '../templates.js';
import { getIcon } from '../../asset/svgs.js';
import { addOrRemoveClass } from '../../util/dom.js';

const TYPE = LAYOUT_TYPE.SEARCH_BOX;
const DEFAULT_CLASSNAME = 'miso-search-box';
const DEFAULT_AUTOCOMPLETE_CLASSNAME = 'miso-autocomplete';

function root(layout) {
  const { className, templates, role, options, autocomplete } = layout;
  const { placeholder } = options;
  const roleAttr = role ? `data-role="${role}"` : '';
  return `
<div class="${className}" ${roleAttr}>
  <div class="${className}__input-group">
    <input class="${className}__input" type="text" data-role="input" ${placeholder ? `placeholder="${placeholder}"` : ''}>
    <button class="${className}__button" type="submit" data-role="submit">${templates.buttonContent(layout)}</button>
  </div>
  <div class="${autocomplete.className}" data-role="autocomplete"></div>
</div>`.trim();
}

function buttonContent(layout) {
  const { templates, options } = layout;
  if (options.buttonText) {
    return options.buttonText; // legacy
  }
  const { buttonText, buttonIcon } = templates;
  const text = typeof buttonText === 'function' ? buttonText(layout) : `${buttonText}`;
  const icon = typeof buttonIcon === 'function' ? buttonIcon(layout) : (getIcon(buttonIcon) || `${buttonIcon}`);
  return text + icon;
}

function completions(layout, items) {
  const { templates, workflow, autocomplete } = layout;
  // use options under layout.autocomplete from now on
  layout = {
    templates,
    workflow,
    ...autocomplete,
  };

  const products = [], queries = [];
  for (const item of items) {
    (item.product ? products : queries).push(item);
  }

  return templates.queries(layout, queries) + (queries.length > 0 && products.length > 0 ? `<hr>` : '') + templates.products(layout, products);
}

function queries(layout, items) {
  const { templates } = layout;
  return templates.completionList(layout, 'query', items);
}

function products(layout, items) {
  const { templates } = layout;
  return templates.completionList(layout, 'product', items);
}

function query(layout, { text, text_with_inverted_markups } = {}) {
  return text_with_inverted_markups || escapeHtml(text);
}

function product(layout, { product }) {
  const { templates } = layout;
  const [openTag, closeTag] = templates.helpers.tagPair(layout, product, { role: false });
  return [
    openTag,
    templates.imageBlock(layout, product),
    templates.productInfoBlock(layout, product),
    closeTag,
  ].join('');
}

function completionList(layout, type, items) {
  const { className, templates } = layout;
  return `<ul class="${className}__${type}-list" data-role="${type}-list">${items.map(item => templates.completionItem(layout, type, item)).join('')}</ul>`;
}

function completionItem(layout, type, item) {
  const { className, templates } = layout;
  return `
<li class="${className}__${type}-item" data-role="${type}-item" data-index="${item._index}" tabindex="0">
  ${templates[type](layout, item)}
</li>`.trim();
}

const DEFAULT_TEMPLATES = Object.freeze({
  root,
  buttonContent,
  buttonText: '',
  buttonIcon: 'search',
  completions,
  completionList,
  completionItem,
  queries,
  products,
  query,
  product,
  imageBlock,
  productInfoBlock,
});

const DEFAULT_AUTOCOMPLETE_OPTIONS = Object.freeze({
  className: DEFAULT_AUTOCOMPLETE_CLASSNAME,
  debounce: 300,
});

export default class SearchBoxLayout extends TemplateBasedLayout {

  static get type() {
    return TYPE;
  }

  static get defaultTemplates() {
    return DEFAULT_TEMPLATES;
  }

  static get defaultClassName() {
    return DEFAULT_CLASSNAME;
  }

  constructor({ className = DEFAULT_CLASSNAME, templates, autocomplete, ...options } = {}) {
    super({
      className,
      templates: { ...DEFAULT_TEMPLATES, ...templates },
      ...options,
    });
    defineValues(this, {
      autocomplete: { ...DEFAULT_AUTOCOMPLETE_OPTIONS, ...autocomplete },
    });
    this._contexts = new WeakMap();
    this._prevInput = undefined;
    this._debounce = debounce(this.autocomplete.debounce);
  }

  initialize(view) {
    const { proxyElement, hub } = view;
    this._unsubscribes = [
      ...this._unsubscribes,
      proxyElement.on('input', (e) => this._syncInput(e)),
      proxyElement.on('keydown', (e) => this._handleKeyDown(e)),
      proxyElement.on('click', (e) => this._handleClick(e)),
      proxyElement.on('focusin', (e) => this._handleFocusIn(e)),
      proxyElement.on('focusout', (e) => this._handleFocusOut(e)),
      hub.on(fields.completions(), () => view.refresh({ force: true })),
    ];
    if (this.options.disableWhenOngoing) {
      // disable submission while the main view is still displaying an answer
      const mainRole = view.workflow._roles && view.workflow._roles.main;
      if (mainRole) {
        this._unsubscribes.push(hub.on(fields.view(mainRole), state => this._syncDisabled(!!state.ongoing)));
      }
    }
  }

  _syncDisabled(disabled) {
    if (this._disabled === disabled) {
      return;
    }
    this._disabled = disabled;
    this._syncDisabledAttributes();
  }

  _syncDisabledAttributes() {
    // the user can keep typing; only submission is disabled
    const element = this._element;
    const button = element && element.querySelector(`[data-role="submit"]`);
    if (button) {
      button.disabled = !!this._disabled;
    }
  }

  focus() {
    // TODO: support blur as well
    if (this._element) {
      this._context().focus();
    } else {
      // take a rain check, wait for render
      this._focusRequested = true;
    }
  }

  open() {
    this._element.classList.add('open');
  }

  close() {
    this._element.classList.remove('open');
  }

  set value(value) {
    if (this._element) {
      this._context().value = value;
    } else {
      this._valueRequested = value;
    }
  }

  _preprocess({ state }) {
    state = super._preprocess({ state });
    return {
      ...state,
      completions: this._view.hub.states[fields.completions()],
    };
  }

  _render(element, data, controls) {
    if (element.childElementCount === 0) {
      // only render the template once, and also skip if there are children already to allow customized DOM
      super._render(element, data, controls);
    }
    this._updateCompletions(element, data, controls);
  }

  _afterRender(element, state) {
    this._fullfillFocusRequest(element);
    this._fullfillValueRequest(element);
    this._syncDisabledAttributes(); // a re-render replaces the input element
  }

  _updateCompletions(element, { state, rendered }, { writeToState }) {
    if (!state.completions) {
      return;
    }
    const { status = STATUS.INITIAL, session, value: completions } = state.completions;
    const { index } = session;
    if (rendered && rendered.completions.index === index && rendered.completions.status === status) {
      return;
    }
    const context = this._context(element);
    const { autocompleteElement } = context;
    if (!autocompleteElement) {
      return;
    }

    const items = context.trackItems(completions);

    addOrRemoveClass(element, 'nonempty', items.length > 0);
    autocompleteElement.setAttribute('data-status', status);
    autocompleteElement.innerHTML = this.templates.completions(this, items);

    writeToState({ completions: { index, status } });
  }

  _fullfillFocusRequest(element) {
    if (!element || !this._focusRequested) {
      return;
    }
    this._focusRequested = false;
    this._context(element).focus();
  }

  _fullfillValueRequest(element) {
    if (!element || !this._valueRequested) {
      return;
    }
    this._context(element).value = this._valueRequested;
    this._valueRequested = undefined;
  }

  _context(element) {
    element = element || this._view.element;
    if (!element) {
      return Context.empty();
    }
    let context = this._contexts.get(element);
    if (!context) {
      this._contexts.set(element, context = new Context(element));
    }
    return context;
  }

  _syncInput() {
    const { inputElement } = this._context();
    if (!inputElement) {
      return;
    }
    const value = inputElement.value.trim();

    if (this._prevInput === value) {
      return;
    }
    this._prevInput = value;

    const self = this;
    this._debounce(() => self._view.hub.update(fields.input(), { value }));
  }

  _handleFocusIn({ target }) {
    if (!this._element) {
      return;
    }
    if (target.matches('[data-role="input"]')) {
      this._syncInput();
      this.open();
    }
  }

  _handleFocusOut({ relatedTarget }) {
    if (!this._element) {
      return;
    }
    if (!relatedTarget || !findInAncestors(relatedTarget, element => element === this._element || undefined)) {
      this.close();
    }
  }

  _handleKeyDown({ key, target, isComposing }) {
    if (!isComposing && key === 'Enter' && target.matches('[data-role="input"]')) {
      this._submit(target.value);
      if (this.options.blurOnSubmit !== false) {
        target.blur();
      }
    }
    // TODO: select completion items with arrow keys
  }

  _handleClick(event) {
    const { target } = event;
    const { inputElement } = this._context();
    for (let element = target; element && element !== this._element; element = element.parentElement) {
      if (element.matches('[data-role="submit"]') || element.matches('[data-role="button"]') || element.matches('[type="submit"]')) {
        if (inputElement) {
          if (this.options.blurOnSubmit !== false) {
            inputElement.blur();
          }
          this._submit(inputElement.value);
        }
        return;
      }
      if (element.matches('[data-role="query-item"]')) {
        const index = element.getAttribute('data-index');
        const item = this._context().data.get(parseInt(index));
        const value = item && item.text;
        if (value) {
          if (inputElement) {
            inputElement.value = value;
          }
          this._view._emit(VIEW_EVENT.SELECT, Object.freeze({ value: item, index, domEvent: event }));
          if (!event.defaultPrevented) {
            this._submit(value);
          }
        }
        this.close();
        return;
      }
      if (element.matches('[data-role="product-item"]')) {
        this._view._emit(VIEW_EVENT.SELECT, Object.freeze({ value: item, index, domEvent: event }));
        return;
      }
    }
  }

  async _submit(value) {
    if (this._disabled || !value || !value.trim()) {
      return;
    }
    this.close();
    // a view event, like the buttons: the workflow routes it into its query
    // flow (or its own submission semantics), the layout stays hands-off
    const { session } = this._view._state || {};
    this._view._emit(VIEW_EVENT.SUBMIT, Object.freeze({ session, value }));
    if (this.options.clearOnSubmit) {
      const inputElement = this._element && this._element.querySelector(`[data-role="input"]`);
      if (inputElement) {
        inputElement.value = '';
      }
    }
    this._trackSubmit(value);
  }

  _trackSubmit(value) {
    const { [EVENT_TYPE.SUBMIT]: options } = this._view.tracker.options || {};
    if (!options) {
      return;
    }
    this._view.tracker.submit({ value }); // not array
  }

}

class Context {

  static empty() {
    return Context._empty || (Context._empty = new Context());
  }

  constructor(element) {
    this._element = element;
    this._cache = {};
    this._data = new Map();
  }

  get inputElement() {
    return this._get('input');
  }

  get autocompleteElement() {
    return this._get('autocomplete');
  }

  get data() {
    return this._data;
  }

  trackItems(completions) {
    let index = 0;
    const data = this._data = new Map();
    const items = [];
    for (let [field, item] of iterateCompletionItems(completions)) {
      if (typeof item === 'string') {
        item = { text: item };
      }
      if (item.product && !item.product.url) {
        continue; // product without URL is not clickable
      }
      item._index = index;
      if (field) {
        item._field = field;
      }
      data.set(index, item);
      items.push(item);
      index++;
    }
    return items;
  }

  focus() {
    if (!this._element) {
      return;
    }
    const { inputElement } = this;
    inputElement && inputElement.focus();
  }

  set value(value) {
    if (!this._element) {
      return;
    }
    const { inputElement } = this;
    inputElement && (inputElement.value = value);
  }

  _get(role) {
    return !this._element ? undefined : this._cache[role] || (this._cache[role] = this._element.querySelector(`[data-role="${role}"]`));
  }

}

function * iterateCompletionItems(completions) {
  if (Array.isArray(completions)) {
    for (const item of completions) {
      yield [undefined, item];
    }
  } else {
    for (const field in completions) {
      for (const item of completions[field]) {
        yield [field, item];
      }
    }
  }
}
