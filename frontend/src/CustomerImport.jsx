import { useMemo, useState } from 'react'
import { FileSpreadsheet } from 'lucide-react'
import CustomerDialog from './CustomerDialog.jsx'
import {
  importFields,
  matchColumns,
  openWorkbook,
  prepareCustomers,
} from './customerWorkbook.js'
import { saveCustomers } from './useRecords.js'

function SheetPreview({ book, saving, onSave }) {
  const [name, setName] = useState(book.names[0])
  const sheet = useMemo(() => book.sheet(name), [book, name])

  return (
    <>
      {book.names.length > 1 && (
        <label>
          Worksheet
          <select
            value={name}
            disabled={saving}
            onChange={(event) => setName(event.target.value)}
          >
            {book.names.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
      )}
      {sheet.error || !sheet.rows.some((row) => row.some(Boolean)) ? (
        <p role="alert">{sheet.error || 'This worksheet is empty.'}</p>
      ) : (
        <ColumnMapping
          key={name}
          sheet={sheet}
          saving={saving}
          onSave={onSave}
        />
      )}
    </>
  )
}

function ColumnMapping({ sheet, saving, onSave }) {
  const { rows } = sheet
  const [header, setHeader] = useState(sheet.header)
  const [mapping, setMapping] = useState(() => matchColumns(rows[header]))
  const columns = importFields(rows[header])
  const { customers, errors } = useMemo(
    () => prepareCustomers(rows, header, mapping),
    [rows, header, mapping],
  )
  const mapped = columns.filter(({ key }) => mapping[key] !== undefined)

  function changeHeader(event) {
    const index = Number(event.target.value)
    setHeader(index)
    setMapping(matchColumns(rows[index]))
  }

  function changeColumn(key, value) {
    setMapping({
      ...mapping,
      [key]: value === '' ? undefined : Number(value),
    })
  }

  return (
    <>
      <label>
        Column headings
        <select
          value={header}
          onChange={changeHeader}
          disabled={saving}
        >
          {rows.slice(0, 20).map((row, index) => (
            <option
              key={index}
              value={index}
            >
              Row {index + 1} · {row.filter(Boolean).slice(0, 3).join(', ')}
            </option>
          ))}
        </select>
      </label>
      <fieldset
        className="import-mapping"
        disabled={saving}
      >
        <legend>Match customer fields to Excel columns</legend>
        {columns.map(({ key, label }) => (
          <label key={key}>
            {label}
            <select
              value={mapping[key] ?? ''}
              onChange={(event) => changeColumn(key, event.target.value)}
            >
              <option value="">Skip</option>
              {rows[header].map((title, index) => (
                <option
                  key={index}
                  value={index}
                >
                  {title ? `${index + 1}. ${title}` : `Column ${index + 1}`}
                </option>
              ))}
            </select>
          </label>
        ))}
      </fieldset>
      {customers.length > 0 ? (
        <>
          <h3>
            Preview · {Math.min(5, customers.length)} of {customers.length}
          </h3>
          <div
            className="import-preview"
            tabIndex={0}
            role="region"
            aria-label="Customer preview"
          >
            <table>
              <thead>
                <tr>
                  {mapped.map(({ key, label }) => (
                    <th key={key}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {customers.slice(0, 5).map((customer, index) => (
                  <tr key={index}>
                    {mapped.map(({ key }) => (
                      <td key={key}>{customer[key] || '—'}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Serial numbers are assigned automatically. Existing customer IDs
            and identical rows without IDs are skipped.
          </p>
        </>
      ) : (
        <p role="status">
          Match a column that has customer details below the headings.
        </p>
      )}
      {errors.length > 0 && (
        <div role="alert">
          {errors.slice(0, 3).map((error) => (
            <p key={error}>{error}</p>
          ))}
          {errors.length > 3 && <p>{errors.length - 3} more errors</p>}
        </div>
      )}
      <button
        type="button"
        className="primary import-save"
        disabled={saving || !customers.length || errors.length > 0}
        onClick={() => onSave(customers)}
      >
        {saving
          ? 'Importing…'
          : `Import ${customers.length} customer${customers.length === 1 ? '' : 's'}`}
      </button>
    </>
  )
}

export default function CustomerImport({ onClose, onImported }) {
  const [book, setBook] = useState(null)
  const [reading, setReading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function chooseFile(event) {
    const file = event.target.files[0]
    setBook(null)
    setError('')
    if (!file) return
    setReading(true)
    try {
      setBook(await openWorkbook(file))
    } catch (err) {
      setError(err.message)
      event.target.value = ''
    } finally {
      setReading(false)
    }
  }

  async function save(customers) {
    setError('')
    setSaving(true)
    try {
      const result = await saveCustomers(customers)
      onImported(result)
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return (
    <CustomerDialog
      title="Import customers"
      icon={FileSpreadsheet}
      className="customer-import"
      saving={saving}
      onClose={onClose}
    >
      <div className="import-body">
        <label>
          Excel file (.xlsx or .xls, up to 10 MB)
          <input
            type="file"
            accept=".xlsx,.xls"
            disabled={reading || saving}
            onChange={chooseFile}
          />
        </label>
        {reading && <p role="status">Reading workbook…</p>}
        {book && (
          <SheetPreview
            book={book}
            saving={saving}
            onSave={save}
          />
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </CustomerDialog>
  )
}
