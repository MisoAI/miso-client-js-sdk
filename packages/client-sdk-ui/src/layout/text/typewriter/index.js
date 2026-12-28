import { trimObj, defineValues, Resolution, pacer } from '@miso.ai/commons';
import { STATUS, LAYOUT_TYPE, VIEW_EVENT } from '../../../constants.js';
import { dumpElementAttributes } from '../../../util/dom.js';
import ProgressiveLayout from '../../progressive.js';
import PlaintextRenderer from './plaintext.js';
import { containerElement, cursorClassName, fromSameSession, normalizeOnDebug } from './utils.js';

const TYPE = LAYOUT_TYPE.TYPEWRITER;
const DEFAULT_CLASSNAME = 'miso-typewriter';

export default class TypewriterLayout extends ProgressiveLayout {

  static get type() {
    return TYPE;
  }

  static get defaultClassName() {
    return DEFAULT_CLASSNAME;
  }

  constructor({
    className = DEFAULT_CLASSNAME,
    tag = 'auto',
    format = 'markdown',
    tooltip = false,
    speed,
    acceleration,
    nextCursorFn,
    ...options
  } = {}) {
    super({
      tag,
      format,
      tooltip,
      ...options,
    });
    defineValues(this, {
      className,
    });
    this._prevState = undefined;
    this._getNextCursor = typeof nextCursorFn === 'function' ? nextCursorFn : pacer({ speed, acceleration });
    this._readiness = new Resolution();

    // kick off sooner
    if (format === 'markdown') {
      TypewriterLayout.MisoClient.plugins.install('std:ui-markdown');
    }
  }

  initialize() {
    this._setup();
  }

  // setup //
  async _setup() {
    try {
      switch (this.options.format) {
        case 'plaintext':
          await this._setupForPlaintext();
          break;
        default:
          await this._setupForMarkdown();
      }
      this._readiness.resolve();
    } catch (e) {
      this._readiness.reject(e);
    }
  }

  async _setupForMarkdown() {
    const client = this._view.workflow._client;
    const plugin = await TypewriterLayout.MisoClient.plugins.install('std:ui-markdown');
    if (!this._view) {
      return; // destroyed
    }
    const context = plugin.getContext(client);
    const cursorClass = cursorClassName(this.className);
    const { onDebug, onCitationLink, variant, renderer: rendererOptions = {} } = this.options;
    // layout-level options take precedence over the generic renderer options
    this._renderer = context.createRenderer({
      ...rendererOptions,
      ...trimObj({
        cursorClass,
        getSource: index => this._getSource(index),
        onCitationLink,
        onDebug: normalizeOnDebug(onDebug),
        variant,
      }),
    });
    // capture citation link click if necessary
    this._unsubscribes.push(this._view.proxyElement.on('click', (e) => this._onClick(e)));
  }

  _getSource(index) {
    const { data = {} } = this._view._data;
    const { sources = [] } = data;
    return sources[index];
  }

  async _setupForPlaintext() {
    this._renderer = new PlaintextRenderer();
  }

  async _ready() {
    return this._readiness.promise;
  }

  // render //
  async render(...args) {
    await this._ready();
    await super.render(...args);
  }

  _preprocess({ state }) {
    const prev = this._prevState;
    const { value: { value = '', stage, finished } = {}, session, status } = state;
    const sameSession = fromSameSession(prev, state);
    const sameStreak = sameSession && (stage === prev.stage);
    const streak = !prev ? 0 : sameStreak ? prev.streak : prev.streak + 1;

    const doneAt = (sameSession && prev && prev.doneAt) || (status === STATUS.READY && finished ? performance.now() : undefined);
    const done = doneAt !== undefined;

    return this._prevState = Object.freeze(trimObj({
      session,
      status,
      value,
      stage,
      streak,
      doneAt,
      done,
    }));
  }

  _render(element, { state, rendered }, { notifyUpdate, writeToState, loop }) {
    const container = containerElement(this, element, state);
    // TODO: distinguish between first render and element replacement
    let result;
    const newStreak = !rendered || state.streak !== rendered.streak;
    if (newStreak) {
      // new typing streak
      result = this._renderer.clear(container, rendered);
    } else {
      result = rendered;
    }
    if (this.options.instant && !result.cursor) {
      // instant mode: while nothing is typed yet, the cursor starts at the max
      // available position (the renderer clamps it to the safe right bound) —
      // content that arrived complete (e.g. a loaded conversation message)
      // renders in one shot; ongoing content shows what is there so far at
      // once, and only the part streaming in after that types out
      result = this._renderer.update(container, result, { ...state, cursor: Infinity });
    } else if (!newStreak) {
      const cursor = this._getNextCursor(rendered.cursor, state.doneAt, rendered.timestamp, state.timestamp);
      result = this._renderer.update(container, rendered, { ...state, cursor });
    }
    writeToState(result);

    const ongoing = state.status === STATUS.READY && !result.done;
    // silence on consecutive ongoing renders
    const silent = ongoing && (!rendered || rendered.status === STATUS.READY) && !newStreak;
    notifyUpdate({ ongoing }, { silent });

    ongoing && loop();
  }

  // event //
  _onClick(event) {
    if (event.button !== 0) {
      return; // only left click
    }
    const { target } = event;

    // citation link click
    const citationLinkElement = target.closest(`[data-role="citation-link"]`);
    if (citationLinkElement) {
      const index = parseInt(citationLinkElement.dataset.index);
      if (!Number.isNaN(index)) {
        this._view._emit(VIEW_EVENT.CITATION_CLICK, { event, index });
      }
      return;
    }

    // follow-up link click
    const followUpLinkElement = target.closest(`[data-role="follow-up-link"]`);
    if (followUpLinkElement) {
      let { q } = followUpLinkElement.dataset;
      q = q ? q.trim() : undefined;
      if (q) {
        this._view._emit(VIEW_EVENT.FOLLOW_UP_CLICK, { event, q });
      }
      return;
    }

    // generic link click
    const anchorElement = target.closest('a');
    if (anchorElement) {
      if (!event.defaultPrevented) {
        // TODO: classList, attributes
        const { href, innerText, className } = anchorElement;
        if (href) {
          this._view._emit(VIEW_EVENT.LINK_CLICK, trimObj({
            event,
            url: href,
            text: innerText ? innerText.trim() : '',
            className: className || '',
            attributes: dumpElementAttributes(anchorElement),
          }));
        }
      }
      return;
    }
  }
}
