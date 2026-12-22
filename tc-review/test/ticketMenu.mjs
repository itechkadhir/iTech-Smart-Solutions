export async function chooseTicketAction(page, id, action) {
  const tickets = page.locator('.ticket-rows')
  await tickets.getByRole('button', { name: 'Actions for ticket ' + id, exact: true }).click()
  await tickets.getByRole('menuitem', { name: action, exact: true }).click()
}
