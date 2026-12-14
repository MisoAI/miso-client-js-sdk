/**
 * The browser page, provided to the workflow plugin (std:workflow): the
 * navigation and URL access behind workflows' `useLink()` and `autoQuery()`.
 */

/**
 * Navigate to a URL, in a new window by default.
 */
export function navigate(url, options = {}) {
  if (options.open === false) {
    window.location.href = url;
  } else {
    const target = options.target || '_blank';
    const windowFeatures = options.windowFeatures || 'noopener';
    window.open(url, target, windowFeatures);
  }
}

/**
 * The URL of the current page.
 */
export function getUrl() {
  return window.location.href;
}

/**
 * Replace the URL of the current page, without navigating or adding a history entry.
 */
export function replaceUrl(url) {
  window.history.replaceState({}, '', url);
}
