import { createStoreApi } from './app.mjs'
import { createCognitoAuthenticator } from './auth.mjs'
import { PostgresStore } from './postgres-store.mjs'

const port = Number.parseInt(process.env.PORT || '3100', 10)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.')
const allowedOrigins = (process.env.STOREFRONT_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)
const localOrigins = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
]
for (const origin of localOrigins) allowedOrigins.push(origin)

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) throw new Error('DATABASE_URL is required.')
const cognitoAuthority = process.env.COGNITO_AUTHORITY ||
  'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_vP8QkD0ry'
const cognitoClientId = process.env.COGNITO_CLIENT_ID ||
  '5oumcah9a3gtomb24unutar9d9'

const repository = new PostgresStore({
  connectionString: databaseUrl,
  ssl: { rejectUnauthorized: false },
})
const authenticate = createCognitoAuthenticator({
  authority: cognitoAuthority,
  clientId: cognitoClientId,
})
const server = createStoreApi({
  repository,
  allowedOrigins: [...new Set(allowedOrigins)],
  authenticate,
})
server.listen(port, '0.0.0.0', () => {
  console.log('Store API listening on port ' + port)
})

function shutdown() {
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(1), 5000).unref()
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
