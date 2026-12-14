import { STATUS, LAYOUT_TYPE } from '../../constants.js';
import TemplateBasedLayout from '../template.js';
import CollapsibleTrait from '../../trait/collapsible.js';
import { CHEVRON } from '../../asset/svgs.js';
import { addOrRemoveClass } from '../../util/dom.js';

const TYPE = LAYOUT_TYPE.COLLAPSIBLE;
const DEFAULT_CLASSNAME = 'miso-collapsible';

// the host element itself is the collapsible box (the trait attaches to it),
// so the templates render its inside only
function root(layout, state) {
  const { templates } = layout;
  return templates.header(layout, state) + templates.body(layout, state);
}

function header(layout, state) {
  const { className, templates, options: { icon } } = layout;
  return `
<div class="${className}__header" data-role="toggle-expand">
  ${icon ? `<div class="${className}__icon">${icon}</div>` : ''}
  <div class="${className}__title" data-role="title">${templates.title(layout, state)}</div>
  <div class="${className}__toggle">${CHEVRON}</div>
</div>`.trim();
}

function title(layout) {
  return layout.options.title || '';
}

function body(layout) {
  return `<div class="${layout.className}__body"></div>`;
}

const DEFAULT_TEMPLATES = Object.freeze({
  root,
  header,
  title,
  body,
});

/**
 * A collapsible box, presenting a role that wraps other role elements (e.g.
 * the reasoning box around `<miso-reasoning>`). The host element is the box:
 * the layout attaches the collapsible trait to it (toggled by the
 * `toggle-expand`/`expand`/`collapse` data-roles inside), and marks it `done`
 * once its mapped data is finished — e.g. to end the title's ellipsis
 * animation. A host element with children of its own is left untouched, like
 * the search box's; otherwise the default header/body templates render.
 */
export default class CollapsibleLayout extends TemplateBasedLayout {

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

  _render(element, data, controls) {
    if (element.childElementCount === 0) {
      // only render the template once, and also skip if there are children already to allow customized DOM
      super._render(element, data, controls);
    }
    if (!element.collapsible) {
      this._trait = new CollapsibleTrait(element);
    }
    addOrRemoveClass(element, 'done', isDone(data.state));
  }

  unrender() {
    this._destroyTrait();
  }

  destroy() {
    this._destroyTrait();
    super.destroy();
  }

  _destroyTrait() {
    this._trait && this._trait._destroy();
    this._trait = undefined;
  }

}

// done when the mapped value says it's finished (e.g. the reasoning, ahead of
// the answer), otherwise when the data is no longer ongoing
function isDone({ status, ongoing, value }) {
  if (status !== STATUS.READY) {
    return false;
  }
  return value && value.finished !== undefined ? !!value.finished : !ongoing;
}
