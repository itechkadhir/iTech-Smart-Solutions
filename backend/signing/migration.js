// Retain the old entry points so an outdated installer fails before opening a database.
export async function migrateSignatures() {
  throw Error('Retired signing setup. See backend/ops/README.md. Signed reports use the existing service_reports table.')
}

export { migrateSignatures as grantSigning }
