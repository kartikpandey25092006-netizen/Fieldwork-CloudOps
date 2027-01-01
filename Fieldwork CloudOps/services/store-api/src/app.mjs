import { createServer } from 'node:http'
import { StoreError } from './store-error.mjs'

const MAX_BODY_BYTES = 32 * 1024
const PRODUCT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/
const IDEMPOTENCY_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function sendJson(response, status, body, headers = {}) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': status === 200 ? 'no-store' : 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  })
  response.end(JSON.stringify(body))
}

function allowCors(request, response, allowedOrigins) {
  const origin = request.headers.origin
  if (origin && allowedOrigins.has(origin)) {
    response.setHeader('Access-Control-Allow-Origin', origin)
    response.setHeader('Vary', 'Origin')
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Idempotency-Key, Authorization')
    response.setHeader('Access-Control-Max-Age', '300')
    return true
  }
  return !origin
}

async function readJson(request) {
  let size = 0
  const chunks = []
  for await (const chunk of request) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new StoreError(413, 'BODY_TOO_LARGE', 'Request body is too large.')
    chunks.push(chunk)
  }
  if (size === 0) throw new StoreError(400, 'INVALID_JSON', 'A JSON request body is required.')
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new StoreError(400, 'INVALID_JSON', 'Request body must be valid JSON.')
  }
}

function validateOrder(body, idempotencyKey) {
  if (!IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey || '')) {
    throw new StoreError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send a valid Idempotency-Key UUID.')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => key !== 'items')) {
    throw new StoreError(400, 'INVALID_ORDER', 'Order body must contain only an items list.')
  }
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 20) {
    throw new StoreError(400, 'INVALID_ITEMS', 'Order must contain between 1 and 20 items.')
  }

  const seen = new Set()
  const items = body.items.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        Object.keys(item).some((key) => key !== 'productId' && key !== 'quantity')) {
      throw new StoreError(400, 'INVALID_ITEM', 'Each item must contain only productId and quantity.')
    }
    const { productId, quantity } = item
    if (typeof productId !== 'string' || !PRODUCT_ID_PATTERN.test(productId)) {
      throw new StoreError(400, 'INVALID_PRODUCT_ID', 'Product ID is invalid.')
    }
    if (seen.has(productId)) throw new StoreError(400, 'DUPLICATE_PRODUCT', 'Combine quantities for each product.')
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
      throw new StoreError(400, 'INVALID_QUANTITY', 'Quantity must be a whole number from 1 to 10.')
    }
    seen.add(productId)
    return { productId, quantity }
  })
  return { items, idempotencyKey }
}

function requireCustomer(identity) {
  if (!identity.groups.includes('customer') && !identity.groups.includes('store-admin')) {
    throw new StoreError(403, 'CUSTOMER_ACCESS_REQUIRED', 'Customer or admin access is required.')
  }
}

function validateProfile(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new StoreError(400, 'INVALID_PROFILE', 'Profile body must be an object.')
  }
  const allowed = new Set(['fullName', 'phone'])
  if (Object.keys(body).some((key) => !allowed.has(key))) {
    throw new StoreError(400, 'INVALID_PROFILE', 'Profile contains unsupported fields.')
  }
  const fullName = body.fullName ?? ''
  const phone = body.phone ?? ''
  if (typeof fullName !== 'string' || fullName.length > 120 ||
      typeof phone !== 'string' || phone.length > 30) {
    throw new StoreError(400, 'INVALID_PROFILE', 'Profile values are invalid.')
  }
  return { fullName: fullName.trim(), phone: phone.trim() }
}

function validateAddress(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new StoreError(400, 'INVALID_ADDRESS', 'Address body must be an object.')
  }
  const allowed = new Set([
    'label', 'fullName', 'phone', 'addressLine1', 'addressLine2',
    'city', 'state', 'postalCode', 'country', 'isDefault',
  ])
  if (Object.keys(body).some((key) => !allowed.has(key))) {
    throw new StoreError(400, 'INVALID_ADDRESS', 'Address contains unsupported fields.')
  }
  const required = ['fullName', 'phone', 'addressLine1', 'city', 'state', 'postalCode']
  for (const key of required) {
    if (typeof body[key] !== 'string' || !body[key].trim()) {
      throw new StoreError(400, 'INVALID_ADDRESS', `${key} is required.`)
    }
  }

  return {
    label: typeof body.label === 'string' ? body.label.trim() || 'Home' : 'Home',
    fullName: body.fullName.trim(),
    phone: body.phone.trim(),
    addressLine1: body.addressLine1.trim(),
    addressLine2: typeof body.addressLine2 === 'string' ? body.addressLine2.trim() : '',
    city: body.city.trim(),
    state: body.state.trim(),
    postalCode: body.postalCode.trim(),
    country: typeof body.country === 'string' && body.country.trim()
      ? body.country.trim().toUpperCase()
      : 'IN',
    isDefault: body.isDefault === true,
  }
}

function validateCartItem(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((key) => key !== 'quantity')) {
    throw new StoreError(400, 'INVALID_CART_ITEM', 'Cart item body must contain only quantity.')
  }
  if (!Number.isInteger(body.quantity) || body.quantity < 0 || body.quantity > 10) {
    throw new StoreError(400, 'INVALID_QUANTITY', 'Quantity must be a whole number from 0 to 10.')
  }
  return body.quantity
}

const ORDER_STATUS_TRANSITIONS = {
  PLACED: ['PACKED', 'CANCELLED'],
  PACKED: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['DELIVERED', 'CANCELLED'],
  DELIVERED: ['REFUNDED'],
  CANCELLED: [],
  REFUNDED: [],
}

function requireAdmin(identity) {
  if (!identity.groups.includes('store-admin')) {
    throw new StoreError(403, 'ADMIN_ACCESS_REQUIRED', 'Admin access is required.')
  }
}

function validateStatus(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((key) => key !== 'status')) {
    throw new StoreError(400, 'INVALID_STATUS', 'Status body must contain only status.')
  }
  if (typeof body.status !== 'string') {
    throw new StoreError(400, 'INVALID_STATUS', 'Status must be a string.')
  }
  return body.status
}

export function createStoreApi({ repository, allowedOrigins = [], authenticate, logger = console }) {
  if (!authenticate) throw new Error('authenticate is required.')
  const origins = new Set(allowedOrigins)

  return createServer(async (request, response) => {
    const corsAllowed = allowCors(request, response, origins)
    if (!corsAllowed) {
      sendJson(response, 403, { error: { code: 'ORIGIN_NOT_ALLOWED', message: 'Origin is not allowed.' } })
      return
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(204)
      response.end()
      return
    }

    let url
    try {
      url = new URL(request.url || '/', 'http://localhost')
    } catch {
      sendJson(response, 400, { error: { code: 'INVALID_URL', message: 'Request URL is invalid.' } })
      return
    }

    try {
      if (request.method === 'GET' && url.pathname === '/health') {
        sendJson(response, 200, { status: 'ok' })
        return
      }
      if (request.method === 'GET' && url.pathname === '/ready') {
        await repository.ready()
        sendJson(response, 200, { status: 'ready' })
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/products') {
        const products = await repository.listProducts()
        sendJson(response, 200, { products })
        return
      }
      if (request.method === 'GET' && url.pathname.startsWith('/api/products/')) {
        let id
        try {
          id = decodeURIComponent(url.pathname.slice('/api/products/'.length))
        } catch {
          throw new StoreError(400, 'INVALID_PRODUCT_ID', 'Product ID is invalid.')
        }
        if (!PRODUCT_ID_PATTERN.test(id)) throw new StoreError(400, 'INVALID_PRODUCT_ID', 'Product ID is invalid.')
        const product = await repository.getProduct(id)
        if (!product) throw new StoreError(404, 'PRODUCT_NOT_FOUND', 'Product was not found.')
        sendJson(response, 200, { product })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/orders') {
        const identity = await authenticate(request)
        requireCustomer(identity)
        if (!String(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
          throw new StoreError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use application/json.')
        }
        const { items, idempotencyKey } = validateOrder(
          await readJson(request),
          String(request.headers['idempotency-key'] || ''),
        )
        const result = await repository.createOrder(items, idempotencyKey, identity.sub)
        sendJson(response, result.created ? 201 : 200, { order: result.order })
        return
      }
      if (url.pathname === '/api/me/profile') {
        const identity = await authenticate(request)
        requireCustomer(identity)
        if (request.method === 'GET') {
          const profile = await repository.getCustomerProfile(identity.sub, identity.email)
          sendJson(response, 200, { profile })
          return
        }
        if (request.method === 'PUT') {
          if (!String(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
            throw new StoreError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use application/json.')
          }
          const profile = await repository.upsertCustomerProfile(
            identity.sub,
            identity.email,
            validateProfile(await readJson(request)),
          )
          sendJson(response, 200, { profile })
          return
        }
      }
      if (url.pathname === '/api/me/addresses') {
        const identity = await authenticate(request)
        requireCustomer(identity)
        if (request.method === 'GET') {
          sendJson(response, 200, { addresses: await repository.listAddresses(identity.sub) })
          return
        }
        if (request.method === 'POST') {
          if (!String(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
            throw new StoreError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use application/json.')
          }
          const address = await repository.createAddress(identity.sub, validateAddress(await readJson(request)))
          sendJson(response, 201, { address })
          return
        }
      }
      const addressMatch = url.pathname.match(/^\/api\/me\/addresses\/([0-9a-f-]{36})$/i)
      if (addressMatch) {
        const identity = await authenticate(request)
        requireCustomer(identity)
        const addressId = addressMatch[1]
        if (request.method === 'PUT') {
          if (!String(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
            throw new StoreError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use application/json.')
          }
          const address = await repository.updateAddress(
            identity.sub,
            addressId,
            validateAddress(await readJson(request)),
          )
          sendJson(response, 200, { address })
          return
        }
        if (request.method === 'DELETE') {
          await repository.deleteAddress(identity.sub, addressId)
          sendJson(response, 204)
          return
        }
      }
      const defaultAddressMatch = url.pathname.match(/^\/api\/me\/addresses\/([0-9a-f-]{36})\/default$/i)
      if (defaultAddressMatch && request.method === 'POST') {
        const identity = await authenticate(request)
        requireCustomer(identity)
        const address = await repository.setDefaultAddress(identity.sub, defaultAddressMatch[1])
        sendJson(response, 200, { address })
        return
      }
      if (url.pathname === '/api/me/cart') {
        const identity = await authenticate(request)
        requireCustomer(identity)
        if (request.method === 'GET') {
          sendJson(response, 200, { cart: await repository.getCart(identity.sub) })
          return
        }
        if (request.method === 'DELETE') {
          await repository.clearCart(identity.sub)
          sendJson(response, 204)
          return
        }
      }
      const cartItemMatch = url.pathname.match(/^\/api\/me\/cart\/items\/([a-z0-9][a-z0-9-]{1,63})$/i)
      if (cartItemMatch && ['PUT', 'DELETE'].includes(request.method || '')) {
        const identity = await authenticate(request)
        requireCustomer(identity)
        if (request.method === 'DELETE') {
          await repository.removeCartItem(identity.sub, cartItemMatch[1])
          sendJson(response, 204)
          return
        }
        if (!String(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
          throw new StoreError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use application/json.')
        }
        const quantity = validateCartItem(await readJson(request))
        const cart = await repository.setCartItem(identity.sub, cartItemMatch[1], quantity)
        sendJson(response, 200, { cart })
        return
      }
      if (url.pathname === '/api/me/likes') {
        const identity = await authenticate(request)
        requireCustomer(identity)
        if (request.method === 'GET') {
          sendJson(response, 200, { products: await repository.listLikes(identity.sub) })
          return
        }
      }
      const likeMatch = url.pathname.match(/^\/api\/me\/likes\/([a-z0-9][a-z0-9-]{1,63})$/i)
      if (likeMatch && ['POST', 'DELETE'].includes(request.method || '')) {
        const identity = await authenticate(request)
        requireCustomer(identity)
        if (request.method === 'POST') {
          await repository.addLike(identity.sub, likeMatch[1])
          sendJson(response, 201, { liked: true, productId: likeMatch[1] })
          return
        }
        await repository.removeLike(identity.sub, likeMatch[1])
        sendJson(response, 204)
        return
      }
      if (url.pathname === '/api/me/orders') {
        const identity = await authenticate(request)
        requireCustomer(identity)
        if (request.method === 'GET') {
          sendJson(response, 200, { orders: await repository.listOrders(identity.sub) })
          return
        }
      }
      const orderMatch = url.pathname.match(/^\/api\/me\/orders\/([0-9a-f-]{36})$/i)
      if (orderMatch && request.method === 'GET') {
        const identity = await authenticate(request)
        requireCustomer(identity)
        const order = await repository.getOrder(identity.sub, orderMatch[1])
        if (!order) throw new StoreError(404, 'ORDER_NOT_FOUND', 'Order was not found.')
        sendJson(response, 200, { order })
        return
      }
      if (url.pathname === '/api/admin/orders') {
        const identity = await authenticate(request)
        requireAdmin(identity)
        if (request.method === 'GET') {
          sendJson(response, 200, { orders: await repository.listAdminOrders() })
          return
        }
      }
      const adminOrderMatch = url.pathname.match(/^\/api\/admin\/orders\/([0-9a-f-]{36})$/i)
      if (adminOrderMatch && request.method === 'GET') {
        const identity = await authenticate(request)
        requireAdmin(identity)
        const order = await repository.getAdminOrder(adminOrderMatch[1])
        if (!order) throw new StoreError(404, 'ORDER_NOT_FOUND', 'Order was not found.')
        sendJson(response, 200, { order })
        return
      }
      const statusMatch = url.pathname.match(/^\/api\/admin\/orders\/([0-9a-f-]{36})\/status$/i)
      if (statusMatch && request.method === 'PUT') {
        const identity = await authenticate(request)
        requireAdmin(identity)
        if (!String(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
          throw new StoreError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use application/json.')
        }
        const status = validateStatus(await readJson(request))
        const current = await repository.getOrderStatus(statusMatch[1])
        if (!current) throw new StoreError(404, 'ORDER_NOT_FOUND', 'Order was not found.')
        if (!ORDER_STATUS_TRANSITIONS[current]?.includes(status)) {
          throw new StoreError(409, 'INVALID_STATUS_TRANSITION', `Cannot change ${current} to ${status}.`)
        }
        const order = await repository.updateOrderStatus(
          statusMatch[1],
          status,
          identity.sub,
          identity.email,
        )
        sendJson(response, 200, { order })
        return
      }

      if (!['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'].includes(request.method || '')) {
        response.setHeader('Allow', 'GET, POST, PUT, DELETE, OPTIONS')
        throw new StoreError(405, 'METHOD_NOT_ALLOWED', 'Method is not allowed.')
      }
      throw new StoreError(404, 'NOT_FOUND', 'Route was not found.')
    } catch (error) {
      if (error instanceof StoreError) {
        sendJson(response, error.status, { error: { code: error.code, message: error.message } })
        return
      }
      logger.error('Store API request failed', {
        method: request.method,
        path: url.pathname,
        name: error?.name || 'Error',
        message: error?.message || '',
        stack: error?.stack || '',
      })
      sendJson(response, 500, { error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' } })
    }
  })
}
