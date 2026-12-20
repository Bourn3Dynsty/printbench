// Runs fill.js on the store's page itself, where the store's own "add to cart" is. fill.js is made from public/bambucart.js, the same as the bookmark.
browser.runtime.onMessage.addListener((m, from) => {
  if (m !== 'fill' || from.id !== browser.runtime.id || from.frameId !== 0 || !from.tab) return;
  return browser.scripting.executeScript({ target: { tabId: from.tab.id }, world: 'MAIN', files: ['fill.js'] }).then(() => true);
});
