import MisoComponentElement from './miso-component.js';
import { ROLE } from '../../constants.js';

/**
 * The collapsible box wrapping `<miso-reasoning>`, marked `done` once the
 * reasoning is finished.
 */
class MisoReasoningBoxElement extends MisoComponentElement {

  constructor() {
    super({
      role: ROLE.REASONING_BOX,
    });
  }

  static get tagName() {
    return 'miso-reasoning-box';
  }

}

export default MisoReasoningBoxElement;
