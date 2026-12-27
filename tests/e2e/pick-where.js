/** Pick a trail (or place) in the log's search bar, from the full list. */
export async function pickWhere(page, id) {
  await page.locator('#tab-log .lg-where-arrow').click();
  await page.locator(`#tab-log [data-where="${id}"]`).click();
}
