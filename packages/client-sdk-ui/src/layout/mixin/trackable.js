import { mixin, findInAncestors } from '@miso.ai/commons';
import Bindings from '../../util/bindings.js';
import Viewables from '../../util/viewables.js';
import { isTracked, markAsTracked } from '@miso.ai/client-sdk-workflow';

export function makeTrackable(prototype) {
  mixin(prototype, TrackableMixin.prototype);
}

export class TrackableMixin {

  _initTrackable() {
    this._bindings = new Bindings();
    this._viewables = new Viewables();
  }

  _syncBindings(element, state) {
    const values = this._getItems(state) || [];
    const keys = values.map(value => this._getItemKey(value));
    const elements = this._getItemElements(element);

    const { bounds, unbounds } = this._bindings.update(keys, values, elements);
    this._onBindingsUpdate(bounds, unbounds);
  }

  _clearBindings() {
    const { bounds, unbounds } = this._bindings.clear();
    this._onBindingsUpdate(bounds, unbounds);
  }

  _getItemKey(value) {
    return this._view.tracker.getItemKey(value);
  }

  _getItems(state) {
    throw new Error(`Not implemented.`);
  }

  _getItemElements(element) {
    throw new Error(`Not implemented.`);
  }

  _onBindingsUpdate(bounds, unbounds) {
    this._trackImpressions(bounds);
    this._untrackViewables(unbounds);
    this._trackViewables(bounds);
  }

  _trackImpressions(entries) {
    if (entries.length === 0) {
      return;
    }
    const { impression: options } = this._view.tracker.options || {};
    if (!options) {
      return;
    }
    this._view.tracker.impression(entries.map(({ value }) => value));
  }

  _untrackViewables(entries) {
    for (const { element } of entries) {
      this._viewables.untrack(element);
    }
  }

  _trackViewables(entries) {
    if (entries.length === 0) {
      return;
    }
    const { viewable: options } = this._view.tracker.options || {};
    if (!options) {
      return;
    }
    for (const { value, element } of entries) {
      (async () => (await this._viewables.track(element, options)) && this._view.tracker.viewable([value]))();
    }
  }

  _trackClick(event, binding) {
    const { click: options } = this._view.tracker.options || {};
    if (validateClick(options, event)) {
      markAsTracked(event);
      this._view.tracker.click([binding.value]);
    }
  }

  _destroyTrackable() {
    const { unbounds } = this._bindings.clear();
    this._untrackViewables(unbounds);
  }

}

function validateClick(options = {}, event) {
  if (!options) {
    return false;
  }

  if (typeof options.validate === 'function') {
    return options.validate(event);
  }

  if (options.lenient) {
    return true;
  }

  // standard criteria
  // 1. each event can only be tracked once
  if (isTracked(event)) {
    return false;
  }
  // 2. it must be a left click
  if (event.button !== 0) {
    return false;
  }
  // 3. event default must not be prevented
  if (event.defaultPrevented) {
    return false;
  }
  // 4. must go through a real link
  if (!findInAncestors(event.target, element => (element.tagName === 'A' && element.href) || undefined)) {
    return false;
  }

  return true;
}
