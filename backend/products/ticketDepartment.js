// Ticket labels differ from the established product master departments.
const departments = new Map([
  ['IT', 'IT'],
  ['SECURITY', 'Security'],
  ['ELECTRICAL', 'Electrical'],
  ['RETAIL', 'Retail'],
  ['AUDIO VIDEO AV', 'Audio Video'],
  ['INTERCOM', 'Telecom'],
  ['SOFTWARE', 'Software'],
])

export function catalogDepartment(label) {
  return typeof label === 'string' && departments.get(label.trim().toUpperCase())
}
