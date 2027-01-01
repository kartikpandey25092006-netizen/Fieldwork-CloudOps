import { createRemoteJWKSet, jwtVerify } from 'jose'
import { StoreError } from './store-error.mjs'

function getBearerToken(request) {
  const authorization = String(request.headers.authorization || '')
  const match = authorization.match(/^Bearer\s+(.+)$/i)
  if (!match) {
    throw new StoreError(401, 'AUTH_REQUIRED', 'Sign in before placing an order.')
  }
  return match[1]
}

export function createCognitoAuthenticator({
  authority,
  clientId,
}) {
  const issuer = authority.replace(/\/$/, '')
  const jwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`))

  return async (request) => {
    const token = getBearerToken(request)

    try {
      const { payload } = await jwtVerify(token, jwks, { issuer })

      if (payload.token_use !== 'access') {
        throw new StoreError(401, 'INVALID_TOKEN', 'A Cognito access token is required.')
      }
      if (payload.client_id !== clientId) {
        throw new StoreError(401, 'INVALID_TOKEN', 'The access token belongs to another app client.')
      }

      const groups = Array.isArray(payload['cognito:groups'])
        ? payload['cognito:groups'].filter((group) => typeof group === 'string')
        : []

      return {
        sub: typeof payload.sub === 'string' ? payload.sub : '',
        email: typeof payload.email === 'string' && payload.email
          ? payload.email
          : `${payload.sub}@cognito.local`,
        groups,
      }
    } catch (error) {
      if (error instanceof StoreError) throw error
      throw new StoreError(401, 'INVALID_TOKEN', 'The access token is invalid or expired.')
    }
  }
}
