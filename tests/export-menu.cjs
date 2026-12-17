// Exercise the visible controls in the active editor, including MV3.
const assert = require('node:assert/strict');
module.exports = async function exportFile(page,format) {
  assert.equal(await page.locator('.editbar #export').count(),0);
  const editor=page.frameLocator('#editor');
  await editor.locator('#exportButton').click();
  if (format==='mp4') return;
  const item = format ? '[data-export="'+format+'"]' : '[role=menuitem]:first-child';
  await editor.locator('#exportMenu '+item).click();
};
