import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createStoreApi } from '../src/app.mjs'
import { StoreError } from '../src/store-error.mjs'
import { TestStore } from './test-store.mjs'

const servers = new Set()
const allowedOrigin = 'http://127.0.0.1:5173'
const authenticateCustomer = async () => ({
  sub: 'test-customer',
  email: 'customer@example.com',
  groups: ['customer'],
})

async function startServer(authenticate = authenticateCustomer) {
  const server = createStoreApi({
    repository: new TestStore(),
    allowedOrigins: [allowedOrigin],
    authenticate,
    logger: { error() {} },
  })
  servers.add(server)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return { server, baseUrl: `http://127.0.0.1:${address.port}` }
}

async function withServer(run, authenticate = authenticateCustomer) {
  const { server, baseUrl } = await startServer(authenticate)
  try {
    return await run(baseUrl)
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    servers.delete(server)
  }
}

afterEach(async () => {
  await Promise.all([...servers].map((server) => new Promise((resolve) => server.close(resolve))))
  servers.clear()
})

test('health and catalog routes return safe public data', async () => {
  await withServer(async (baseUrl) => {
    const health = await fetch(baseUrl + '/health')
    assert.equal(health.status, 200)
    assert.deepEqual(await health.json(), { status: 'ok' })

    const response = await fetch(baseUrl + '/api/products')
    const body = await response.json()
    assert.equal(response.status, 200)
    assert.equal(body.products.length, 6)
    assert.equal(body.products[0].priceCents, 6800)
    assert.equal(body.products[0].inStock, true)
    assert.equal(Object.hasOwn(body.products[0], 'stock'), false)
  })
})

test('order price is computed on the server and retry is idempotent', async () => {
  await withServer(async (baseUrl) => {
    const key = 'b7414f48-5c03-4a22-9846-00c922a9b0f1'
    const payload = { items: [{ productId: 'orbit-desk-lamp', quantity: 2 }] }
    const first = await fetch(baseUrl + '/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(payload),
    })
    const firstBody = await first.json()
    assert.equal(first.status, 201)
    assert.equal(firstBody.order.totalCents, 13600)
    assert.equal(firstBody.order.items[0].unitPriceCents, 6800)

    const retry = await fetch(baseUrl + '/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(payload),
    })
    const retryBody = await retry.json()
    assert.equal(retry.status, 200)
    assert.equal(retryBody.order.id, firstBody.order.id)
  })
})

test('checkout rejects missing idempotency key, forged prices, invalid quantities, and unknown products', async () => {
  await withServer(async (baseUrl) => {
    const send = (body, key = '') => fetch(baseUrl + '/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
      body: JSON.stringify(body),
    })
    const key = 'b7414f48-5c03-4a22-9846-00c922a9b0f2'
    assert.equal((await send({ items: [{ productId: 'orbit-desk-lamp', quantity: 1 }] })).status, 400)
    assert.equal((await send({ items: [{ productId: 'orbit-desk-lamp', quantity: 1, price: 0 }] }, key)).status, 400)
    assert.equal((await send({ items: [{ productId: 'orbit-desk-lamp', quantity: 11 }] }, key)).status, 400)
    assert.equal((await send({ items: [{ productId: 'missing-product', quantity: 1 }] }, key)).status, 404)
  })
})

test('invalid JSON, non-JSON bodies, and disallowed origins fail safely', async () => {
  await withServer(async (baseUrl) => {
    const invalidJson = await fetch(baseUrl + '/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'b7414f48-5c03-4a22-9846-00c922a9b0f3' },
      body: '{',
    })
    assert.equal(invalidJson.status, 400)
    assert.equal((await invalidJson.json()).error.code, 'INVALID_JSON')

    const badOrigin = await fetch(baseUrl + '/api/products', { headers: { Origin: 'https://attacker.example' } })
    assert.equal(badOrigin.status, 403)
    assert.equal((await badOrigin.json()).error.code, 'ORIGIN_NOT_ALLOWED')

    const preflight = await fetch(baseUrl + '/api/orders', {
      method: 'OPTIONS',
      headers: { Origin: allowedOrigin, 'Access-Control-Request-Method': 'POST' },
    })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('access-control-allow-origin'), allowedOrigin)
  })
})

test('checkout requires customer or admin token', async () => {
  const authenticate = async (request) => {
    const authorization = String(request.headers.authorization || '')
    if (authorization === 'Bearer customer') return { sub: 'customer', email: 'customer@example.com', groups: ['customer'] }
    if (authorization === 'Bearer admin') return { sub: 'admin', email: 'admin@example.com', groups: ['store-admin'] }
    if (authorization === 'Bearer ungrouped') return { sub: 'ungrouped', email: '', groups: [] }
    throw new StoreError(401, 'AUTH_REQUIRED', 'Sign in before placing an order.')
  }
  await withServer(async (baseUrl) => {
    const payload = JSON.stringify({ items: [{ productId: 'orbit-desk-lamp', quantity: 1 }] })
    const send = (authorization) => fetch(baseUrl + '/api/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'b7414f48-5c03-4a22-9846-00c922a9b0f4',
        ...(authorization ? { Authorization: authorization } : {}),
      },
      body: payload,
    })
    assert.equal((await send()).status, 401)
    assert.equal((await send('Bearer ungrouped')).status, 403)
    assert.equal((await send('Bearer customer')).status, 201)
    assert.equal((await send('Bearer admin')).status, 200)
  }, authenticate)
})

test('customer profile and address routes return customer data', async () => {
  await withServer(async (baseUrl) => {
    const profileResponse = await fetch(baseUrl + '/api/me/profile')
    assert.equal(profileResponse.status, 200)
    assert.equal((await profileResponse.json()).profile.email, 'customer@example.com')

    const updateProfile = await fetch(baseUrl + '/api/me/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'Test Customer', phone: '+910000000000' }),
    })
    assert.equal(updateProfile.status, 200)
    assert.equal((await updateProfile.json()).profile.fullName, 'Test Customer')

    const createAddress = await fetch(baseUrl + '/api/me/addresses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        label: 'Home',
        fullName: 'Test Customer',
        phone: '+910000000000',
        addressLine1: '1 Test Street',
        city: 'Pune',
        state: 'Maharashtra',
        postalCode: '411001',
        country: 'IN',
        isDefault: true,
      }),
    })
    assert.equal(createAddress.status, 201)
    const address = (await createAddress.json()).address
    assert.equal(address.city, 'Pune')
    assert.equal(address.isDefault, true)
  })
})

test('customer cart, likes, and order history routes are protected', async () => {
  await withServer(async (baseUrl) => {
    const cart = await fetch(baseUrl + '/api/me/cart')
    assert.equal(cart.status, 200)
    assert.deepEqual((await cart.json()).cart.items, [])

    const cartItem = await fetch(baseUrl + '/api/me/cart/items/orbit-desk-lamp', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quantity: 2 }),
    })
    assert.equal(cartItem.status, 200)
    assert.equal((await cartItem.json()).cart.items[0].quantity, 2)

    const removeCartItem = await fetch(baseUrl + '/api/me/cart/items/orbit-desk-lamp', {
      method: 'DELETE',
    })
    assert.equal(removeCartItem.status, 204)

    const likes = await fetch(baseUrl + '/api/me/likes')
    assert.equal(likes.status, 200)
    assert.deepEqual((await likes.json()).products, [])

    const addLike = await fetch(baseUrl + '/api/me/likes/orbit-desk-lamp', {
      method: 'POST',
    })
    assert.equal(addLike.status, 201)

    const removeLike = await fetch(baseUrl + '/api/me/likes/orbit-desk-lamp', {
      method: 'DELETE',
    })
    assert.equal(removeLike.status, 204)

    const orders = await fetch(baseUrl + '/api/me/orders')
    assert.equal(orders.status, 200)
    assert.deepEqual((await orders.json()).orders, [])

    const missingOrder = await fetch(baseUrl + '/api/me/orders/18dd1ee0-0fc2-467e-bc79-7e52c0153bd0')
    assert.equal(missingOrder.status, 404)
  })
})
