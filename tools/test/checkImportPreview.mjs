import assert from 'node:assert/strict'

export async function checkImportPreview(page, catalog, rows) {
  const dialog = page.getByRole('dialog', { name: 'Import ' + catalog + ' from Excel' })
  const services = catalog === 'services'
  const columns = services
    ? ['Row', 'Service name', 'Department', 'SAC code', 'Result']
    : ['Row', 'Product name', 'Department', 'Group', 'HSN / SAC code', 'Result']
  assert.deepEqual(await dialog.locator('th').allTextContents(), columns)
  assert.equal(await dialog.locator('[data-result="New"]').count(), rows.length)
  const summary = dialog.getByRole('status')
  assert.equal(await summary.locator('strong').textContent(), rows.length + ' new')
  assert.equal(await summary.locator('span').nth(1).textContent(),
    new Set(rows.map(row => row.department)).size + ' departments')
  const code = rows[0].classificationCode
  assert.equal(await dialog.locator('tbody tr:first-child td:nth-last-child(2)').textContent(),
    services ? code : rows[0].classificationType + ' ' + code)

  const original = page.viewportSize()
  for (const width of [320, 768, 1260]) {
    await page.setViewportSize({ width, height: width === 1260 ? 840 : 568 })
    const fits = await dialog.evaluate(el => {
      const parts = el.querySelectorAll('.import-source, .master-preview')
      const scroll = el.querySelector('.preview-scroll')
      scroll.scrollTop = scroll.scrollHeight
      return parts.length === 2 && [...parts].every(part => getComputedStyle(part).borderTopWidth === '1px') &&
        [el, ...parts, ...el.querySelectorAll('footer, button, .preview-heading')]
          .every(node => node.scrollWidth <= node.clientWidth + 1) &&
        scroll.scrollTop > 0 && scroll.querySelector('tbody tr:last-child').getBoundingClientRect().bottom <=
          scroll.getBoundingClientRect().bottom + 1
    })
    assert.ok(fits, catalog + ' preview layout at ' + width)
  }
  await page.setViewportSize(original)
  await dialog.getByRole('button', { name: 'Refresh preview' }).click()
  await dialog.locator('tbody tr').nth(rows.length - 1).waitFor()
  assert.ok(await dialog.getByRole('button', { name: 'Confirm import' }).isEnabled())
}
