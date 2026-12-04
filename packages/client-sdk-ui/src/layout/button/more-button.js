import { STATUS, LAYOUT_TYPE } from '../../constants.js';
import { fields } from '@miso.ai/client-sdk-workflow';
import TemplateBasedLayout from '../template.js';
import { helpers } from '../templates.js';

const TYPE = LAYOUT_TYPE.MORE_BUTTON;
const DEFAULT_CLASSNAME = 'miso-more-button';

// the role's value is the workflow's paging state ({ exhausted, ... }): the
// button hides once there are no more results to load
function root(layout, state) {
  const { className, role, templates } = layout;
  const { value: paging } = state;
  const roleAttr = role ? ` data-role="${role}"` : '';
  const disabledAttr = state.status !== STATUS.READY ? ' disabled' : '';
  const hiddenAttr = paging && paging.exhausted ? ' hidden' : '';
  return `
<div class="${className}"${roleAttr}${disabledAttr}${hiddenAttr}>
  ${helpers.asFunction(templates.text)(layout)}
</div>
`;
}

const DEFAULT_TEMPLATES = Object.freeze({
  root,
  text,
});

function text(layout) {
  return 'More';
}

export default class MoreButtonLayout extends TemplateBasedLayout {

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
      view.proxyElement.on('click', (e) => this._handleClick(e)),
    ];
  }

  _handleClick(event) {
    // only left click
    if (event.button !== 0) {
      return;
    }
    const button = event.target.closest('[data-role="more"]');
    if (!button || button.hasAttribute('disabled')) {
      return;
    }
    this._view.hub.trigger(fields.more());
  }

}
