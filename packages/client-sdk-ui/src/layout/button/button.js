import { escapeHtml } from '@miso.ai/commons';
import { LAYOUT_TYPE, VIEW_EVENT } from '../../constants.js';
import TemplateBasedLayout from '../template.js';
import { getIcon } from '../../asset/svgs.js';
import prompt from '../../util/prompt.js';
import confirm from '../../util/confirm.js';

const TYPE = LAYOUT_TYPE.BUTTON;
const DEFAULT_CLASSNAME = 'miso-button';

function root(layout, state) {
  const { className, role, templates } = layout;
  const roleAttr = role ? ` data-role="${role}"` : '';
  const disabledAttr = layout._isDisabled(state) ? ' disabled' : '';
  return `<button type="button" class="${className}"${roleAttr}${disabledAttr}>${templates.icon(layout, state)}${templates.text(layout, state)}</button>`;
}

function icon(layout) {
  const { icon } = layout.options;
  return icon ? getIcon(icon) : '';
}

function text(layout) {
  const { className, options: { text } } = layout;
  return text ? `<span class="${className}__text">${escapeHtml(text)}</span>` : '';
}

const DEFAULT_TEMPLATES = Object.freeze({
  root,
  icon,
  text,
});

/**
 * A generic button: an icon and a label, both configurable (`icon` is an icon
 * name, `text` the label; either can be omitted), emitting a `submit` view
 * event when clicked — for the workflow to act on, per role.
 *
 * It carries no data of its own, so it renders in any state; use it for
 * actions that stand apart from the data they act on, such as the new chat
 * button (role `new_thread`) of the chat history interface.
 *
 * With a `prompt` option, the click asks for a text through the shared
 * prompt dialog first, pre-filled with the control's current value — the
 * role's mapped data value, as of the latest render — and the submit event
 * carries the confirmed text as `value`; a cancelled, cleared, or unchanged
 * dialog submits nothing. Use it for actions that take a text input, such
 * as the rename button (role `rename`) of the conversation header, whose
 * role maps to `'thread.title'`.
 *
 * With a `confirm` option, the click asks through the shared confirm dialog
 * first, and submits only when confirmed; the option's `message` may be a
 * function of the control's current value. Use it for destructive actions,
 * such as the delete button (role `delete`) of a thread item's context menu.
 *
 * The control's current value is the role's mapped data value, put through
 * the `value` option when given — map the role to a record and let `value`
 * pick the text the dialogs work with. A `disabled` option (a boolean, or a
 * function of the mapped value) renders the button's disabled state from
 * the data, re-evaluated on every commit — e.g. rename/delete disable while
 * their thread record has no thread id yet (a thread being created is not
 * addressable), enabling in place when the resolution patches the record.
 */
class ButtonLayout extends TemplateBasedLayout {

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
  }

  initialize(view) {
    this._unsubscribes = [
      ...this._unsubscribes,
      view.proxyElement.on('click', event => this._handleClick(event)),
    ];
  }

  _handleClick(event) {
    // only left click
    if (event.button !== 0) {
      return;
    }
    const button = event.target.closest(`button.${this.className}`);
    if (!button || button.disabled) {
      return;
    }
    this.options.prompt ? this._submitViaPrompt(event) :
      this.options.confirm ? this._submitViaConfirm(event) :
      this._submit(event);
  }

  _submit(event, payload) {
    const { session } = this._view._state || {};
    this._view._emit(VIEW_EVENT.SUBMIT, { session, domEvent: event, ...payload });
  }

  async _submitViaPrompt(event) {
    const current = this._currentValue();
    const value = await prompt({
      value: typeof current === 'string' ? current : '',
      ...this.options.prompt,
    });
    if (!value || value === current) {
      return; // cancelled, cleared, or unchanged
    }
    this._submit(event, { value });
  }

  async _submitViaConfirm(event) {
    const { message, ...options } = this.options.confirm;
    const confirmed = await confirm({
      ...options,
      message: typeof message === 'function' ? message(this._currentValue()) : message,
    });
    if (!confirmed) {
      return;
    }
    this._submit(event);
  }

  /**
   * The current value of the control: the role's mapped data value, as of
   * the latest render, put through the `value` option when given.
   *
   * @private
   */
  _currentValue() {
    const state = this._element && this._rendered.get(this._element);
    const raw = state && state.value;
    const { value } = this.options;
    return typeof value === 'function' ? value(raw) : raw;
  }

  _isDisabled(state) {
    const { disabled } = this.options;
    return typeof disabled === 'function' ? !!disabled(state && state.value) : !!disabled;
  }

}

export default ButtonLayout;
