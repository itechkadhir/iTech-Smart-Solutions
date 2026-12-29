import { useEffect, useMemo, useRef, useState } from 'react'
import { workbookReader } from './workbookReader.js'
import { FileSpreadsheet } from 'lucide-react'
import CustomerDialog from './CustomerDialog.jsx'
import {
  displayHeading,
  importFields,
  matchColumns,
  prepareCustomers,
} from './customerWorkbook.js'
import { saveCustomers } from './useRecords.js'

function SheetPreview({ book, saving, onSave, onSheet }) {
  const { name, sheet } = book

  return (
    <>
      {book.names.length > 1 && (
        <label>
          Worksheet
          <select
            value={name}
            disabled={saving}
            onChange={(event) => onSheet(event.target.value)}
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
  const visibleColumn = (_, index) => index !== mapping.customer
  const { customers, rowNumbers, errors } = useMemo(
    () => prepareCustomers(rows, header, mapping),
    [rows, header, mapping],
  )
  const mapped = columns.filter(({ key }) => key === 'type' || mapping[key] !== undefined)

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
              Row {index + 1} · {row.filter(visibleColumn).filter(Boolean).slice(0, 3).map(displayHeading).join(', ')}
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
              <option value="">{key === 'type' ? 'Company (default)' : 'Skip'}</option>
              {rows[header].map((title, index) => index !== mapping.customer && (
                <option
                  key={index}
                  value={index}
                >
                  {title ? `${index + 1}. ${displayHeading(title)}` : `Column ${index + 1}`}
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
          <p>Duplicate customers are skipped.</p>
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
        onClick={() => onSave(customers, rowNumbers)}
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
  const reader = useRef(null)
  const input = useRef(null)

  useEffect(() => () => {
    reader.current?.close()
    reader.current = null
  }, [])

  function chooseFile(event) {
    const file = event.target.files[0]
    reader.current?.close()
    setBook(null)
    setError('')
    if (!file) return
    reader.current = workbookReader(file)
    readSheet()
  }

  async function readSheet(name) {
    const current = reader.current
    const start = performance.now()
    setReading(true)
    try {
      const data = await current.read(name)
      if (reader.current !== current) return
      if (data.error) throw new Error(data.error)
      setBook(data)
      requestAnimationFrame(() => performance.measure('customers.preview', { start }))
    } catch (err) {
      if (reader.current !== current) return
      setError(err.message)
      input.current.value = ''
      current.close()
      setBook(null)
    } finally {
      if (reader.current === current) setReading(false)
    }
  }

  async function save(customers, rowNumbers) {
    setError('')
    setSaving(true)
    try {
      const result = await saveCustomers(customers, rowNumbers)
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
      <div className="import-body" onChange={() => setError('')}>
        <label>
          Excel file (.xlsx or .xls, up to 10 MB)
          <input
            ref={input}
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
            onSheet={readSheet}
            saving={saving || reading}
            onSave={save}
          />
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </CustomerDialog>
  )
}
