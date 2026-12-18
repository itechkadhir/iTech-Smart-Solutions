const textLimits = {
  date: 10,
  serial: 255,
  product: 1000,
  serviceType: 255,
  action: 12000,
  recommendation: 12000,
  charges: 32,
  engineer: 255,
  otherEngineer: 255,
}

// A save replaces the report. Require every key but allow empty field values.
export function validateReport(report) {
  if (
    typeof report?.includeGST !== 'boolean' ||
    Object.keys(report).length !== Object.keys(textLimits).length + 1
  ) return 'Send all service report fields.'

  for (const [field, limit] of Object.entries(textLimits)) {
    const value = report[field]
    if (typeof value !== 'string' || !value.isWellFormed() || value.length > limit) {
      return `Invalid ${field} (maximum ${limit} characters).`
    }
  }

  const { date, charges, engineer } = report
  if (date) {
    const day = new Date(date)
    if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) {
      return 'Enter a valid report date.'
    }
  }
  if (charges && (
    !/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(charges) ||
    !Number.isSafeInteger(Math.round(Number(charges) * 100) * 118)
  )) return 'Enter valid charges with up to two decimal places.'

  if (!['R. Kadhirvelan', 'other'].includes(engineer)) {
    return 'Choose a service engineer.'
  }
  return null
}
