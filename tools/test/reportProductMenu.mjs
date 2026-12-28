import assert from 'node:assert/strict'

export async function checkReportProductMenu(page, input) {
  const viewport = page.viewportSize()
  try {
    await page.setViewportSize({ width: 568, height: 320 })
    await input.click()
    const list = page.locator('dialog.service-report [role="listbox"]')
    await list.getByRole('option').first().waitFor()
    for (const block of ['start', 'center', 'end', 'center']) {
      await input.evaluate((field, block) => field.scrollIntoView({ block }), block)
      const clipped = await list.evaluate(async panel => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const bounds = panel.getBoundingClientRect()
        const editor = panel.closest('.report-editor').getBoundingClientRect()
        if (bounds.top < editor.top || bounds.bottom > editor.bottom) return ['panel']
        const top = bounds.top + panel.clientTop
        const failures = []
        // Check the whole button, including padding, for every reachable row.
        for (const [index, option] of panel.querySelectorAll('[role="option"]').entries()) {
          panel.scrollTop += option.getBoundingClientRect().top - top
          const rect = option.getBoundingClientRect()
          if (rect.top < top - 0.5 || rect.bottom > top + panel.clientHeight + 0.5 ||
              option.scrollWidth > option.clientWidth + 1) failures.push(index)
        }
        return failures
      })
      assert.deepEqual(clipped, [], 'Clipped service report products at ' + block)
    }
    await input.press('Escape')
  } finally {
    await page.setViewportSize(viewport)
  }
}
