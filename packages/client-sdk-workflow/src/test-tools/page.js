const DEFAULT_URL = 'https://example.com/';

/**
 * A virtual browser page, standing in for the one the UI plugin provides to
 * the workflow plugin (`{ navigate, getUrl, replaceUrl }`): the URL
 * autoQuery() reads the query from and keeps in sync, and the navigations
 * of useLink(), recorded rather than performed.
 */
export class VirtualPage {

  constructor() {
    this.reset();
    for (const name of ['getUrl', 'replaceUrl', 'navigate']) {
      this[name] = this[name].bind(this);
    }
  }

  // Back to a blank page, for a new run; or to the page at the given URL
  reset(url = DEFAULT_URL) {
    this._url = url;
    this._navigations = [];
  }

  get url() {
    return this._url;
  }

  // the navigations so far, `{ url, options }`
  get navigations() {
    return this._navigations;
  }

  getUrl() {
    return this._url;
  }

  replaceUrl(url) {
    this._url = url;
  }

  navigate(url, options) {
    this._navigations.push({ url, options });
  }

}
