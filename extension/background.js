// Look only at our own pages. Focusing a tab without changing its URL keeps
// every open editor alive and requires no access to the user's browsing data.
async function focusWorkspace() {
  const url = chrome.runtime.getURL('index.html');
  for (const candidate of await chrome.tabs.query({url})) {
    // A second click can arrive after tabs.create resolves but before the new
    // page commits. Explicitly match our URL even if Chrome ignores the filter.
    if ((candidate.pendingUrl || candidate.url) !== url) continue;
    // The tab can close between discovery and activation.
    const tab = await chrome.tabs.update(candidate.id, {active:true}).catch(() => null);
    if (tab) {
      await chrome.windows.update(tab.windowId, {focused:true});
      return tab;
    }
  }
  return chrome.tabs.create({url});
}

let opening;
function openWorkspace() {
  // Coalesce clicks while an earlier lookup or tab creation is still pending.
  if (!opening) opening = focusWorkspace().finally(() => { opening = null; });
  return opening;
}

chrome.action.onClicked.addListener(openWorkspace);
