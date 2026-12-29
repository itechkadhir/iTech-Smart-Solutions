import { useId, useRef, useState } from 'react'
import {
  Check, ChevronDown, CircleAlert, CircleCheck, CircleMinus, FileSpreadsheet, Info, RefreshCw, Upload,
} from 'lucide-react'
import CustomerDialog from './CustomerDialog.jsx'
import { readProducts } from './productWorkbook.js'
import { request } from './useRecords.js'
import './ProductImport.css'

function ImportPreview({ catalog, preview, counts }) {
  const { title, icon: Icon, code } = catalog
  const service = catalog.key === 'services'
  const { rows, statuses } = preview
  const departments = new Set(rows.map(row => row.department)).size
  const columns = ['Row', title + ' name', 'Department', ...(service ? [] : ['Group']), code + ' code', 'Result']

  return (
    <section className="master-preview">
      <div className="preview-heading">
        <h3><Icon size={22} aria-hidden="true" />{title} preview</h3>
        <div className="preview-counts" role="status">
          <span>{rows.length} {rows.length === 1 ? 'row' : 'rows'}</span>
          <span>{departments} {departments === 1 ? 'department' : 'departments'}</span>
          <strong>{counts.New ?? 0} new</strong>
          <span>{counts.Unchanged ?? 0} unchanged</span>
          {counts.Archived && <span>{counts.Archived} archived</span>}
          {counts.Conflict && <span className="import-conflict">{counts.Conflict} {counts.Conflict === 1 ? 'conflict' : 'conflicts'}</span>}
        </div>
      </div>
      <div className="preview-scroll" tabIndex={0} role="region" aria-label={title + ' import rows'}>
        <table>
          <thead><tr>{columns.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{rows.map((row, index) => {
            const status = statuses[index]
            const Result = status === 'New' ? CircleCheck : status === 'Conflict' ? CircleAlert : CircleMinus
            return (
              <tr key={row.row}>
                <td>{row.row}</td><td>{row.name}</td><td>{row.department}</td>
                {!service && <td>{row.productGroup || '—'}</td>}
                <td>{!service && row.classificationType + ' '}{row.classificationCode}</td>
                <td><span className="preview-result" data-result={status}>
                  <Result size={14} aria-hidden="true" />{status}
                </span></td>
              </tr>
            )
          })}</tbody>
        </table>
      </div>
    </section>
  )
}

export default function ProductImport({ catalog, onSaved, onClose }) {
  const service = catalog.key === 'services'
  const fileInput = useRef(null)
  const fileId = useId()
  const [filename, setFilename] = useState('')
  const [busy, setBusy] = useState(false)
  const [book, setBook] = useState(null)
  const [sheet, setSheet] = useState('')
  const [preview, setPreview] = useState(null)
  const [error, setError] = useState('')

  function send(rows, confirm) {
    return request('/' + catalog.key + '/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [catalog.key]: rows, confirm }),
    })
  }

  async function inspect(file, name) {
    setPreview(null)
    setBusy(true)
    setError('')
    if (file) setBook(null)
    try {
      const source = file ? await readProducts(file) : book
      const selected = name ?? source.names[0]
      setBook(source)
      setSheet(selected)
      const rows = source.sheet(selected, catalog.key)
      const result = await send(rows)
      setPreview({ ...result, rows })
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    setBusy(true)
    setError('')
    try {
      onSaved(await send(preview.rows, preview.version))
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  const counts = {}
  for (const status of preview?.statuses ?? []) counts[status] = (counts[status] ?? 0) + 1
  const conflict = !!counts.Conflict
  return (
    <CustomerDialog title={'Import ' + catalog.key + ' from Excel'} icon={FileSpreadsheet} className="master-import" saving={busy} onClose={onClose}>
      <div className="master-import-body">
        <div className="import-source">
          <div className="import-file">
            <label htmlFor={fileId}>Excel file (.xls or .xlsx)
              <span className="import-filename" title={filename}>
                <FileSpreadsheet size={18} aria-hidden="true" /><span>{filename || 'No file selected'}</span>
              </span>
            </label>
            <button data-initial-focus disabled={busy} onClick={() => fileInput.current.click()}>
              <Upload size={17} aria-hidden="true" />{filename ? 'Change file' : 'Choose file'}
            </button>
            <input hidden id={fileId} ref={fileInput} type="file" accept=".xls,.xlsx" disabled={busy} onChange={e => {
              const file = e.target.files[0]
              if (!file) return
              e.target.value = ''
              setFilename(file.name)
              inspect(file)
            }} />
          </div>
          {book && <label className="import-sheet">Worksheet
            <span>
              <select disabled={busy} value={sheet} onChange={e => inspect(null, e.target.value)}>
                {book.names.map(name => <option key={name}>{name}</option>)}
              </select>
              <ChevronDown size={17} aria-hidden="true" />
            </span>
          </label>}
        </div>
        {service && !preview && <p>Only services will be imported. Use the department sections or columns for Service name, Department and SAC code.</p>}
        {preview && <>
          <ImportPreview catalog={catalog} preview={preview} counts={counts} />
          <p><Info size={17} aria-hidden="true" />Only new {catalog.key} will be imported. Matching names in different departments stay separate.</p>
          {conflict && <p role="alert">A {catalog.title.toLowerCase()} in the same department has different details. Resolve conflicts and review again.</p>}
        </>}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer>
        <button disabled={busy} onClick={onClose}>Cancel</button>
        {book && <button disabled={busy} onClick={() => inspect(null, sheet)}>
          <RefreshCw size={17} aria-hidden="true" />Refresh preview
        </button>}
        <button className="primary" disabled={busy || !counts.New || conflict} onClick={save}>
          <Check size={17} aria-hidden="true" />{busy ? 'Please wait…' : 'Confirm import'}
        </button>
      </footer>
    </CustomerDialog>
  )
}
