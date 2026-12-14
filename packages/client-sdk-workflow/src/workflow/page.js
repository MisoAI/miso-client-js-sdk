/**
 * The browser page — `{ navigate, getUrl, replaceUrl }` — provided
 * to the workflow plugin by the UI plugin (std:ui).
 */
export function getPage(workflow, feature) {
  const { page } = workflow._plugin;
  if (!page) {
    throw new Error(`${feature} requires the browser page, provided by the UI plugin (std:ui)`);
  }
  return page;
}
