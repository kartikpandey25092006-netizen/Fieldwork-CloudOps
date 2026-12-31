import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AuthProvider } from 'react-oidc-context'
import { WebStorageStateStore } from 'oidc-client-ts'
import Store from './Store.tsx'
import { ErrorBoundary } from './ErrorBoundary.tsx'
import './index.css'

const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Missing storefront root element')

const authority = import.meta.env.VITE_STOREFRONT_COGNITO_AUTHORITY || ''
const clientId = import.meta.env.VITE_STOREFRONT_COGNITO_CLIENT_ID || ''

createRoot(rootElement).render(
  <StrictMode>
    <ErrorBoundary>
      {authority && clientId ? (
        <AuthProvider
          authority={authority}
          client_id={clientId}
          redirect_uri={window.location.origin + '/'}
          post_logout_redirect_uri={window.location.origin + '/'}
          response_type="code"
          scope="openid email profile"
          automaticSilentRenew={false}
          userStore={new WebStorageStateStore({ store: window.sessionStorage })}
          stateStore={new WebStorageStateStore({ store: window.sessionStorage })}
          onSigninCallback={() => window.history.replaceState({}, document.title, window.location.pathname)}
        >
          <Store />
        </AuthProvider>
      ) : (
        <Store />
      )}
    </ErrorBoundary>
  </StrictMode>,
)
