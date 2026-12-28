import { escapeHtml } from '@miso.ai/commons';
import { LAYOUT_TYPE, VIEW_EVENT } from '../../constants.js';
import ButtonLayout from './button.js';
import { getIcon } from '../../asset/svgs.js';

const TYPE = LAYOUT_TYPE.CHECKBOX;
const DEFAULT_CLASSNAME = 'miso-checkbox';

function root(layout, state) {
  const { className, role, templates } = layout;
  const checked = isChecked(layout, state);
  const roleAttr = role ? ` data-role="${role}"` : '';
  const ariaLabel = label(layout, checked);
  const ariaLabelAttr = ariaLabel ? ` aria-label="${escapeHtml(ariaLabel)}"` : '';
  const checkedAttr = checked ? ' data-checked' : '';
  const disabledAttr = layout._isDisabled(state) ? ' disabled' : '';
  return `<button type="button" class="${className}" role="switch" aria-checked="${checked}"${ariaLabelAttr}${roleAttr}${checkedAttr}${disabledAttr}>${templates.icon(layout, state)}${templates.text(layout, state)}</button>`;
}

function icon(layout, state) {
  const { icon, checkedIcon = icon } = layout.options;
  const name = isChecked(layout, state) ? checkedIcon : icon;
  return name ? getIcon(name) : '';
}

function text(layout, state) {
  const { className, options: { text, checkedText = text } } = layout;
  const value = isChecked(layout, state) ? checkedText : text;
  return value ? `<span class="${className}__text">${escapeHtml(value)}</span>` : '';
}

// the accessible name, for a control without a visible label (an icon only)
function label({ options: { ariaLabel, checkedAriaLabel = ariaLabel } }, checked) {
  return checked ? checkedAriaLabel : ariaLabel;
}

// the checked state is the mapped data value — put through the `value`
// option when given — so it renders from data alone
function isChecked({ options: { value: fn } }, { value } = {}) {
  return (typeof fn === 'function' ? fn(value) : value) === true;
}

const DEFAULT_TEMPLATES = Object.freeze({
  root,
  icon,
  text,
});

/**
 * A checkbox that looks like a button: an icon and a label, each with an
 * optional checked variant (`icon`/`text` and `checkedIcon`/`checkedText`,
 * the latter falling back to the former). An icon-only control names itself
 * via `ariaLabel`/`checkedAriaLabel` instead. It is a switch — semantically a
 * checkbox (`role="switch"`, `aria-checked`), visually a button — for
 * on/off state a user toggles, such as the answer-updates subscription of
 * the conversation panel (role `subscription`).
 *
 * The checked state comes from the data (the mapped value is the boolean —
 * e.g. role `subscription` maps to `'thread.subscribed'` — or the `value`
 * option derives it from the mapped value, as the favorite star does off the
 * whole thread record, the `disabled` option alongside), so a click emits
 * a `change` view event carrying the requested state (`{ checked }`) and
 * nothing else: the workflow acts on it and the new state arrives back down
 * the data path, like any other rendering.
 */
class CheckboxLayout extends ButtonLayout {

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

  _handleClick(event) {
    // only left click
    if (event.button !== 0) {
      return;
    }
    const button = event.target.closest(`button.${this.className}`);
    if (!button || button.disabled) {
      return;
    }
    // what the user toggles is the control's current value
    const checked = this._currentValue() === true;
    const { session } = this._view._state || {};
    this._view._emit(VIEW_EVENT.CHANGE, { session, checked: !checked, domEvent: event });
  }

}

export default CheckboxLayout;
