import { fiscalYear } from './tickets.js'

export function sampleTickets() {
  const now = new Date()
  const year = now.getFullYear()
  const month = now.getMonth()
  const quarter = month - month % 3
  const previousYearEnd = fiscalYear(now)

  const records = [
    {
      name: 'Anika Raman', date: now, status: 'New', priority: 'High',
      department: 'Support', requestType: 'Service request / Calls',
      product: 'Laser printer', issue: 'Paper jams when printing double-sided pages.',
    },
    {
      name: 'Greenleaf Stationery', contact: 'Kavin Raj',
      date: new Date(year, month, now.getDate() - 1, 11), status: 'New', priority: 'Normal',
      department: 'Sales', requestType: 'Product sales',
      product: 'Copier', issue: 'Quote for two A3 colour copiers.',
    },
    {
      name: 'Nila Design Studio', contact: 'Uma Ravi',
      date: new Date(year, month, now.getDate() - 3, 14), status: 'Pending', priority: 'High',
      department: 'Installation', requestType: 'New project / Installation',
      product: 'Plotter', issue: 'Schedule installation after the site inspection.',
    },
    {
      name: 'Vijay Menon', date: new Date(year, month, now.getDate() - 6, 10),
      status: 'Pending', priority: 'High', department: 'Support', requestType: 'Service request / Calls',
      product: 'Scanner', issue: 'Replacement feed roller requested.',
    },
    {
      name: 'Asha Dev', date: new Date(year, month - 1, 24, 12), status: 'Completed', priority: 'Normal',
      department: 'Support', requestType: 'Service request / Calls',
      product: 'Inkjet printer', issue: 'Cleaned print heads and verified colour output.',
    },
    {
      name: 'Riverbend Textiles', contact: 'Jaya Kumar',
      date: new Date(year, month - 1, 16, 15), status: 'Completed', priority: 'Normal',
      department: 'Maintenance', requestType: 'AMC',
      product: 'Copier', issue: 'Quarterly maintenance and meter reading completed.',
    },
    {
      name: 'Meera Das', date: new Date(year, month - 1, 7, 9), status: 'Completed', priority: 'Normal',
      department: 'Sales', requestType: 'Product sales',
      product: 'Toner', issue: 'Delivered replacement cartridges.',
    },
    {
      name: 'Coral Lane Books', contact: 'Arul Mani',
      date: new Date(year, quarter - 1, 21, 14), status: 'Completed', priority: 'High',
      department: 'Installation', requestType: 'New project / Installation',
      product: 'Label printer', issue: 'Configured barcode printing at the checkout counter.',
    },
    {
      name: 'Rohan Iyer', date: new Date(year, quarter - 2, 11, 11), status: 'Completed', priority: 'Normal',
      department: 'Support', requestType: 'Service request / Calls',
      product: 'Printer', issue: 'Restored wireless printing.',
    },
    {
      name: 'Orchid Paper Works', contact: 'Sana Ali',
      date: new Date(year, quarter - 3, 5, 16), status: 'Completed', priority: 'Normal',
      department: 'Maintenance', requestType: 'AMC',
      product: 'Production printer', issue: 'Replaced worn rollers and calibrated trays.',
    },
    {
      name: 'Kavya Nair', date: new Date(previousYearEnd, 2, 31, 17), status: 'Completed', priority: 'Normal',
      department: 'Support', requestType: 'Service request / Calls',
      product: 'Scanner', issue: 'Resolved streaks on scanned documents.',
    },
    {
      name: 'Hilltop Print House', contact: 'Dev Shah',
      date: new Date(previousYearEnd, 1, 12, 10), status: 'Completed', priority: 'Normal',
      department: 'Sales', requestType: 'Product sales',
      product: 'Document feeder', issue: 'Delivered and tested the feeder.',
    },
  ]

  return records.map((record, index) => ({
    ...record,
    id: 'DEMO-' + (101 + index),
    customer: 'TEST-' + (201 + index),
    type: record.contact ? 'Company' : 'Individual',
    email: 'customer' + (201 + index) + '@example.com',
  })).sort((a, b) => b.date - a.date)
}
