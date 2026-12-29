import { useState } from 'react'
import { FileSpreadsheet } from 'lucide-react'
import CustomerDialog from './CustomerDialog.jsx'
import { readProducts } from './productWorkbook.js'
import { request } from './useRecords.js'

function send(products, confirm) {
  return request('/products/import', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ products, confirm }),
  })
}

export default function ProductImport({ onSaved, onClose }) {
  const [busy, setBusy] = useState(false)
  const [book, setBook] = useState(null)
  const [sheet, setSheet] = useState('')
  const [preview, setPreview] = useState(null)
  const [error, setError] = useState('')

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
      const products = source.sheet(selected)
      const result = await send(products)
      setPreview({ ...result, products })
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
      onSaved(await send(preview.products, preview.version))
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  const count = preview?.statuses.filter(value => value === 'New').length ?? 0
  const conflict = preview?.statuses.includes('Conflict')
  return (
    <CustomerDialog title="Import Excel" icon={FileSpreadsheet} className="master-import" saving={busy} onClose={onClose}>
      <div className="master-import-body">
        <label>Excel file (.xls or .xlsx)
          <input type="file" accept=".xls,.xlsx" disabled={busy} onChange={e => {
            const file = e.target.files[0]
            if (file) inspect(file)
          }} />
        </label>
        {book && <label>Worksheet
          <select disabled={busy} value={sheet} onChange={e => inspect(null, e.target.value)}>
            {book.names.map(name => <option key={name}>{name}</option>)}
          </select>
        </label>}
        {preview && <>
          <p role="status">{preview.products.length} rows · {new Set(preview.products.map(p => p.department)).size} departments
            {' · '}{count} new · {preview.products.length - count} existing or repeated</p>
          <div className="master-preview" tabIndex={0}>
            <table>
              <thead><tr>{['Row', 'Product name', 'Department', 'Group', 'HSN / SAC code', 'Result'].map(label =>
                <th key={label}>{label}</th>)}</tr></thead>
              <tbody>{preview.products.map((p, i) => (
                <tr key={p.row}>
                  <td>{p.row}</td><td>{p.name}</td><td>{p.department}</td><td>{p.productGroup || '—'}</td>
                  <td>{p.classificationType} {p.classificationCode}</td><td>{preview.statuses[i]}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p>Identical names in different departments stay separate. Archived and unchanged entries are skipped.</p>
          {conflict && <p role="alert">A product in the same department has different details. Resolve conflicts and review again.</p>}
        </>}
        {error && <p role="alert">{error}</p>}
        <div className="customer-form-actions">
          <button disabled={busy} onClick={onClose}>Cancel</button>
          {book && <button disabled={busy} onClick={() => inspect(null, sheet)}>Refresh preview</button>}
          <button className="primary" disabled={busy || !count || conflict} onClick={save}>
            {busy ? 'Please wait…' : 'Confirm import'}
          </button>
        </div>
      </div>
    </CustomerDialog>
  )
}
