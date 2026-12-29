const addressLabel = 'Address details'

export const customerFields = [
  {
    key: 'name',
    label: 'Customer name',
    aliases: [
      'name',
      'customer',
      'client name',
      'company name',
      'company',
      'business name',
      'party name',
      'full name',
      'customer / company name',
    ],
  },
  {
    key: 'contact',
    label: 'Contact person',
    aliases: ['contact name', 'contact person name', 'attention'],
  },
  {
    key: 'mobile',
    label: 'Contact number',
    input: 'tel',
    max: 50,
    aliases: [
      'mobile',
      'mobile no',
      'contact',
      'mobile number',
      'contact no',
      'phone',
      'phone no',
      'phone number',
      'tel',
      'telephone',
      'cell',
      'mobile no 1',
    ],
  },
  {
    key: 'email',
    label: 'Email ID',
    input: 'email',
    max: 320,
    aliases: ['email', 'email address', 'mail id', 'mail'],
  },
  {
    key: 'gst',
    label: 'GST number',
    max: 50,
    aliases: ['GST', 'GSTIN', 'GST No', 'GSTIN number'],
  },
  {
    key: 'address',
    label: addressLabel,
    input: 'textarea',
    max: 12000,
    aliases: [
      'address',
      'customer address',
      'full address',
      'billing address',
      'location',
    ],
  },
]

// The manual customer form already has its own type selector.
const workbookFields = [
  ...customerFields,
  {
    key: 'type',
    label: 'Customer type',
    aliases: ['client type', 'type of customer', 'cust type', 'type'],
  },
]

// Earlier customer spreadsheets may include these optional fields.
const optionalColumns = [
  {
    key: 'customer',
    label: 'Customer ID',
    aliases: [
      'id',
      'customer code',
      'client id',
      'customer no',
      'customer number',
    ],
  },
  {
    key: 'whatsapp',
    label: 'WhatsApp number',
    max: 50,
    aliases: ['whatsapp', 'whatsapp no', 'whatsapp mobile'],
  },
]

const columns = [...workbookFields, ...optionalColumns]

export function importFields(headers) {
  const matches = matchColumns(headers)
  return [
    ...workbookFields,
    // Keep legacy IDs for duplicate checks without offering them as visible fields.
    ...optionalColumns.filter(({ key }) => key !== 'customer' && key in matches),
  ]
}

function normalize(text) {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '')
}

// Older workbooks used the contact field as the prefix for the address heading.
// Only translate headings, never the underlying spreadsheet cell values.
function isLegacyAddress(normalized) {
  return normalized.match(/^(.+)details$/)?.[1] === 'contact'
}

export function displayHeading(title) {
  return isLegacyAddress(normalize(title)) ? addressLabel : title
}

export function matchColumns(headers) {
  const mapping = {}
  const normalized = headers.map(normalize)
  const address = normalize(addressLabel)
  if (!normalized.includes(address)) {
    const legacy = normalized.findIndex(isLegacyAddress)
    if (legacy !== -1) normalized[legacy] = address
  }
  // Prefer an exact field label over an earlier, less specific alias.
  for (const { key, label, aliases } of columns) {
    for (const title of [label, ...aliases]) {
      const index = normalized.indexOf(normalize(title))
      if (index === -1) continue
      mapping[key] = index
      break
    }
  }
  return mapping
}

export async function openWorkbook(file, library) {
  if (!/\.xlsx?$/i.test(file.name) || file.size > 10 * 1024 * 1024) {
    throw new Error('Choose an .xlsx or .xls file up to 10 MB.')
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b
  const ole = bytes[0] === 0xd0 && bytes[1] === 0xcf
  if (!zip && !ole)
    throw new Error('This file is not a valid Excel workbook.')

  const { read, utils } = library ?? await import('xlsx')
  const started = performance.now()
  let book
  try {
    book = read(bytes, {
      sheetRows: 5021,
      cellFormula: false,
      cellHTML: false,
      cellNF: true,
    })
  } catch {
    throw new Error(
      'Could not read the workbook. Try an unprotected Excel file.',
    )
  }
  performance.measure('customers.parse', { start: started })
  if (!book.SheetNames.length) throw new Error('No worksheets found.')

  function sheet(name) {
    const started = performance.now()
    const data = book.Sheets[name]
    if (!data?.['!ref']) return { rows: [], header: 0 }
    const range = utils.decode_range(data['!fullref'] || data['!ref'])
    if (range.e.r >= 5021 || range.e.c >= 256) {
      return {
        error:
          'Choose a smaller sheet with up to 5,000 customers and 256 columns.',
      }
    }
    const rows = []
    let header = 0
    let bestScore = -1
    for (let r = 0; r <= range.e.r; r++) {
      const values = []
      for (let c = 0; c <= range.e.c; c++) {
        const cell = data[utils.encode_cell({ r, c })]
        // Keep formatted IDs with leading zeros and avoid exponential phone numbers.
        const plainNumber =
          cell?.t === 'n' && (!cell.z || cell.z === 'General')
        const value = plainNumber ? cell.v : utils.format_cell(cell)
        values.push(String(value ?? '').trim())
      }
      rows.push(values)
      if (r < 20 && values.some(Boolean)) {
        const score = Object.keys(matchColumns(values)).length
        if (score > bestScore) {
          header = r
          bestScore = score
        }
      }
    }
    performance.measure('customers.convert', { start: started })
    return { rows, header }
  }
  return { names: book.SheetNames, sheet }
}

export function prepareCustomers(rows, header, mapping) {
  const customers = []
  const rowNumbers = []
  const firstById = new Map()
  const errors = []
  for (let index = header + 1; index < rows.length; index++) {
    const row = {}
    for (const { key, label, max = 255 } of columns) {
      row[key] = String(rows[index][mapping[key]] ?? '').trim()
      if (key !== 'type' && row[key].length > max) {
        const field = key === 'customer' ? `column ${mapping[key] + 1}` : label
        errors.push(
          `Row ${index + 1} exceeds ${max} characters for ${field}.`,
        )
      }
    }
    if (!columns.some(({ key }) => key !== 'type' && row[key])) continue
    const type = row.type.toLowerCase()
    if (!type || type === 'company') row.type = 'Company'
    else if (type === 'individual') row.type = 'Individual'
    else errors.push(`Row ${index + 1} has an invalid customer type. Enter Company or Individual.`)
    if (row.email && !/^[^\s@]+@[^\s@]+$/.test(row.email)) {
      errors.push(`Row ${index + 1} has an invalid email address.`)
    }
    if (row.customer) {
      const first = firstById.get(row.customer)
      if (first === undefined) firstById.set(row.customer, customers.length)
      else if (columns.some(({ key }) => customers[first][key] !== row[key])) {
        errors.push(`Rows ${rowNumbers[first]} and ${index + 1} have the same customer ID with different details. Check both rows.`)
      }
    }
    customers.push(row)
    rowNumbers.push(index + 1)
  }
  if (customers.length > 5000)
    errors.push('Import up to 5,000 customers at a time.')
  return { customers, rowNumbers, errors }
}
