// Stop old installation commands before loading credentials or creating a connection.
import { migrateSignatures } from './migration.js'

await migrateSignatures()
