import { isThreadUnread, getViewThreadGroup, fields } from '@miso.ai/client-sdk-workflow';
import { STATUS, LAYOUT_TYPE, ROLE, VIEW_EVENT } from '../../constants.js';
import CollectionLayout from './collection.js';
import { listError, isSessionExpired, SESSION_EXPIRED_MESSAGE } from '../templates.js';
import { setOrRemoveAttribute } from '../../util/dom.js';

const TYPE = LAYOUT_TYPE.THREADS;
const DEFAULT_CLASSNAME = 'miso-threads';

const DEFAULT_TEMPLATES = Object.freeze({
  [STATUS.ERRONEOUS]: listError,
  errorMessage,
});

const INHERITED_DEFAULT_TEMPLATES = Object.freeze({
  ...CollectionLayout.defaultTemplates,
  ...DEFAULT_TEMPLATES,
});

function errorMessage(layout, error) {
  return isSessionExpired(error) ? SESSION_EXPIRED_MESSAGE : 'Your conversations could not be loaded.';
}

/**
 * The thread list of the chat history interface: a shell that renders one
 * <miso-thread-item> container element per thread item, incrementally —
 * fresh items land at either end of the list: a newly created thread
 * renders as a prepended item (the list is newest-first), while an older
 * page fetched by the more flow (infinite scroll: the collection layout's
 * stock trigger, viewable at the list's bottom, fires the `more` hub
 * field) renders as appended items — told apart by which boundary the
 * already-rendered records line up with. The content
 * of an item is not rendered here: each <miso-thread-item> is assigned its item
 * subworkflow (workflow._getThreadWorkflow, off the item binding) in the
 * post-render sync pass, and the role elements inside (the title, and the
 * context menu's rename/delete buttons) render through that workflow's own
 * layouts — so a record change re-renders the affected item's roles alone.
 *
 * The shell keeps the list-level behaviors. Selection comes with the data:
 * the history workflow stamps `selectedThreadId` into its value and
 * decorates each thread record with a `selected` flag, so any selection
 * change flows down the regular data path; in-place state changes on
 * existing items (selected, unread, the thread identity of a settled
 * placeholder) are applied by `_syncItems` after each render, reading the
 * fresh values off the item bindings — no item re-render needed. Each item
 * carries a context menu (vertical dots), but that is the thread workflow's
 * too: its item-container layout inserts and toggles it — the shell only
 * keeps menu clicks (by their item-menu data-roles) from selecting.
 *
 * The list presents one thread group of the history workflow, named by its
 * element's `group` attribute (`favorite`, `unfavorite`; every thread when
 * absent — the role mapping picks the group's records): the infinite scroll
 * trigger asks for the next page of that group, as the `more` hub field's
 * `group`.
 */
class ThreadsLayout extends CollectionLayout {

  static get type() {
    return TYPE;
  }

  static get defaultClassName() {
    return DEFAULT_CLASSNAME;
  }

  static get defaultTemplates() {
    return INHERITED_DEFAULT_TEMPLATES;
  }

  constructor({ className = DEFAULT_CLASSNAME, templates, ...options } = {}) {
    super({ className, templates: { ...DEFAULT_TEMPLATES, ...templates }, ...options });
  }

  // item identity: the thread id, or the local placeholder id standing in
  // for it while a thread is being created — the workflow adopts the thread
  // id at the settle, so the element and its workflow survive it
  _getItemKey(thread) {
    return thread.thread_id || thread.placeholder_id || thread;
  }

  // incremental renders cover a pure prepend (a created thread) or a pure
  // append (an older page) — anything else re-renders in full
  _shallRenderIncrementally(state, rendered) {
    if (!super._shallRenderIncrementally(state, rendered)) {
      return false;
    }
    const values = this._getItems(state) || [];
    const renderedValues = rendered.value;
    const count = values.length - renderedValues.length;
    return count === 0 || // in-place changes only
      this._getItemKey(values[0]) === this._getItemKey(renderedValues[0]) || // appended
      this._getItemKey(values[count]) === this._getItemKey(renderedValues[0]); // prepended
  }

  // the fresh items land at the head (a newly created thread — the list is
  // newest-first) or at the tail (an older page fetched by the more flow):
  // told apart by which boundary the already-rendered records line up with
  _html(state, rendered, incremental) {
    if (!incremental) {
      return this.templates.root(this, state);
    }
    const values = this._getItems(state) || [];
    const renderedValues = rendered.value;
    const count = values.length - renderedValues.length;
    if (count === 0) {
      return '';
    }
    if (this._getItemKey(values[0]) === this._getItemKey(renderedValues[0])) {
      const fresh = values.slice(renderedValues.length);
      return {
        position: 'beforeend',
        items: this.templates.items(this, state, fresh, { offset: renderedValues.length }),
      };
    }
    const fresh = values.slice(0, count);
    return {
      position: 'afterbegin',
      items: this.templates.items(this, state, fresh, { offset: 0 }),
    };
  }

  _render(element, { state }, { notifyUpdate }) {
    const { incremental, html } = state;
    if (incremental) {
      if (html) {
        this._getListElement(element).insertAdjacentHTML(html.position, html.items);
      } else {
        notifyUpdate(false);
      }
    } else {
      element.innerHTML = html;
    }
  }

  _afterRender(element, state) {
    super._afterRender(element, state); // syncs bindings to the latest values
    this._syncWorkflows(element);
    this._syncItems(element);
  }

  // assign each <miso-thread-item> its item subworkflow, off the item binding
  _syncWorkflows(element) {
    const workflow = this._view && this._view.workflow;
    if (!workflow || typeof workflow._getThreadWorkflow !== 'function') {
      return;
    }
    for (const item of this._getItemElements(element)) {
      const binding = this._bindings.get(item);
      if (binding && item.isContainer) {
        item.workflow = workflow._getThreadWorkflow(binding.value);
      }
    }
  }

  // sync in-place item state changes from the bound values onto the existing
  // item elements: selection/unread state, and the thread identity of a
  // placeholder that settled into its real record — the item contents render
  // through the thread workflows, outside this layout's render cycle
  _syncItems(element) {
    for (const item of this._getItemElements(element)) {
      const binding = this._bindings.get(item);
      if (!binding) {
        continue;
      }
      const { value } = binding;
      setOrRemoveAttribute(item, 'data-selected', value.selected ? '' : undefined);
      setOrRemoveAttribute(item, 'data-unread', isThreadUnread(value) ? '' : undefined);
      setOrRemoveAttribute(item, 'data-thread-id', value.thread_id || undefined);
    }
  }

  // the more trigger pages the group this list presents
  _onTrigger() {
    this._view.hub.trigger(fields.more(), { group: getViewThreadGroup(this._view) });
  }

  // a click on a thread item means selection — a navigation action, not a
  // content-engagement click: emit a select view event and skip click tracking
  _onClick(event) {
    if (event.target.closest(`[data-role="item-menu-button"], [data-role="item-menu"]`)) {
      return; // the item's own context menu, owned by its container layout
    }
    if (event.target.closest(`[data-role="${ROLE.FAVORITE}"]`)) {
      return; // the item's favorite star, owned by the thread workflow
    }
    const element = event.target.closest(`[data-role="item"]`);
    if (!element) {
      return;
    }
    const binding = this._bindings.get(element);
    if (!binding) {
      return;
    }
    const { session } = this._view._state;
    const { value } = binding;
    this._view._emit(VIEW_EVENT.SELECT, { session, value, element: binding.element, domEvent: event });
  }

}

export default ThreadsLayout;
