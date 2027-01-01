import { Pool } from 'pg'
import { StoreError } from './store-error.mjs'

export class PostgresStore {
  constructor({ connectionString, pool, ssl = false } = {}) {
    this.pool = pool || new Pool({ connectionString, ssl })
  }

  async ready() {
    await this.pool.query('SELECT 1')
  }

  async listProducts() {
    const result = await this.pool.query(`
      SELECT id, name, category, price_cents, description,
             color, tag, stock, active
      FROM products
      WHERE active = TRUE
      ORDER BY name
    `)

    return result.rows.map((product) => ({
      id: product.id,
      name: product.name,
      category: product.category,
      priceCents: product.price_cents,
      description: product.description,
      color: product.color,
      tag: product.tag,
      inStock: product.stock > 0,
    }))
  }

  async getProduct(id) {
    const result = await this.pool.query(`
      SELECT id, name, category, price_cents, description,
             color, tag, stock, active
      FROM products
      WHERE id = $1 AND active = TRUE
    `, [id])

    if (!result.rows[0]) return null

    const product = result.rows[0]
    return {
      id: product.id,
      name: product.name,
      category: product.category,
      priceCents: product.price_cents,
      description: product.description,
      color: product.color,
      tag: product.tag,
      inStock: product.stock > 0,
    }
  }

  async getCustomerProfile(cognitoSub, email) {
    const profileEmail = email || `${cognitoSub}@cognito.local`
    const result = await this.pool.query(`
      INSERT INTO customer_profiles (cognito_sub, email)
      VALUES ($1, $2)
      ON CONFLICT (cognito_sub) DO UPDATE SET
        email = EXCLUDED.email,
        updated_at = NOW()
      RETURNING cognito_sub, email, full_name, phone, created_at, updated_at
    `, [cognitoSub, profileEmail])
    return this.mapProfile(result.rows[0])
  }

  async upsertCustomerProfile(cognitoSub, email, profile) {
    const profileEmail = email || `${cognitoSub}@cognito.local`
    const result = await this.pool.query(`
      INSERT INTO customer_profiles (cognito_sub, email, full_name, phone)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (cognito_sub) DO UPDATE SET
        email = EXCLUDED.email,
        full_name = EXCLUDED.full_name,
        phone = EXCLUDED.phone,
        updated_at = NOW()
      RETURNING cognito_sub, email, full_name, phone, created_at, updated_at
    `, [cognitoSub, profileEmail, profile.fullName || null, profile.phone || null])
    return this.mapProfile(result.rows[0])
  }

  mapProfile(row) {
    return {
      cognitoSub: row.cognito_sub,
      email: row.email,
      fullName: row.full_name || '',
      phone: row.phone || '',
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    }
  }

  async listAddresses(cognitoSub) {
    const result = await this.pool.query(`
      SELECT id, label, full_name, phone, address_line1, address_line2,
             city, state, postal_code, country, is_default, created_at
      FROM addresses
      WHERE cognito_sub = $1
      ORDER BY is_default DESC, created_at DESC
    `, [cognitoSub])
    return result.rows.map((row) => this.mapAddress(row))
  }

  async createAddress(cognitoSub, address) {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      if (address.isDefault) await client.query('UPDATE addresses SET is_default = FALSE WHERE cognito_sub = $1', [cognitoSub])
      const result = await client.query(`
        INSERT INTO addresses (
          cognito_sub, label, full_name, phone, address_line1, address_line2,
          city, state, postal_code, country, is_default
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        RETURNING id, label, full_name, phone, address_line1, address_line2,
                  city, state, postal_code, country, is_default, created_at
      `, [
        cognitoSub, address.label, address.fullName, address.phone,
        address.addressLine1, address.addressLine2, address.city,
        address.state, address.postalCode, address.country, address.isDefault,
      ])
      await client.query('COMMIT')
      return this.mapAddress(result.rows[0])
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      client.release()
    }
  }

  async updateAddress(cognitoSub, addressId, address) {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      if (address.isDefault) await client.query('UPDATE addresses SET is_default=FALSE WHERE cognito_sub=$1', [cognitoSub])
      const result = await client.query(`
        UPDATE addresses
        SET label=$2, full_name=$3, phone=$4, address_line1=$5,
            address_line2=$6, city=$7, state=$8, postal_code=$9,
            country=$10, is_default=$11
        WHERE id=$1 AND cognito_sub=$12
        RETURNING id, label, full_name, phone, address_line1, address_line2,
                  city, state, postal_code, country, is_default, created_at
      `, [
        addressId, address.label, address.fullName, address.phone,
        address.addressLine1, address.addressLine2, address.city,
        address.state, address.postalCode, address.country, address.isDefault,
        cognitoSub,
      ])
      if (!result.rows[0]) throw new StoreError(404, 'ADDRESS_NOT_FOUND', 'Address was not found.')
      await client.query('COMMIT')
      return this.mapAddress(result.rows[0])
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      client.release()
    }
  }

  async deleteAddress(cognitoSub, addressId) {
    const result = await this.pool.query(
      'DELETE FROM addresses WHERE id=$1 AND cognito_sub=$2',
      [addressId, cognitoSub],
    )
    if (!result.rowCount) throw new StoreError(404, 'ADDRESS_NOT_FOUND', 'Address was not found.')
  }

  async setDefaultAddress(cognitoSub, addressId) {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      const found = await client.query(
        'SELECT id FROM addresses WHERE id=$1 AND cognito_sub=$2',
        [addressId, cognitoSub],
      )
      if (!found.rows[0]) throw new StoreError(404, 'ADDRESS_NOT_FOUND', 'Address was not found.')
      await client.query('UPDATE addresses SET is_default=FALSE WHERE cognito_sub=$1', [cognitoSub])
      const result = await client.query(`
        UPDATE addresses SET is_default=TRUE
        WHERE id=$1 AND cognito_sub=$2
        RETURNING id, label, full_name, phone, address_line1, address_line2,
                  city, state, postal_code, country, is_default, created_at
      `, [addressId, cognitoSub])
      await client.query('COMMIT')
      return this.mapAddress(result.rows[0])
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      client.release()
    }
  }

  mapAddress(row) {
    return {
      id: row.id,
      label: row.label,
      fullName: row.full_name,
      phone: row.phone,
      addressLine1: row.address_line1,
      addressLine2: row.address_line2 || '',
      city: row.city,
      state: row.state,
      postalCode: row.postal_code,
      country: row.country,
      isDefault: row.is_default,
      createdAt: row.created_at.toISOString(),
    }
  }

  async getCart(cognitoSub) {
      const cartResult = await this.pool.query(`
        INSERT INTO carts (cognito_sub)
        VALUES ($1)
        ON CONFLICT (cognito_sub) DO UPDATE SET updated_at = NOW()
        RETURNING id
      `, [cognitoSub])
      const cartId = cartResult.rows[0].id
      const itemsResult = await this.pool.query(`
        SELECT ci.product_id, p.name, p.price_cents, ci.quantity,
               p.stock, p.active
        FROM cart_items ci
        JOIN products p ON p.id = ci.product_id
        WHERE ci.cart_id = $1
        ORDER BY p.name
      `, [cartId])
      return {
        id: cartId,
        items: itemsResult.rows.map((item) => ({
          productId: item.product_id,
          name: item.name,
          quantity: item.quantity,
          unitPriceCents: item.price_cents,
          lineTotalCents: item.price_cents * item.quantity,
          inStock: item.active && item.stock > 0,
        })),
      }
    }

    async setCartItem(cognitoSub, productId, quantity) {
      const cart = await this.getCart(cognitoSub)
      if (quantity === 0) {
        await this.pool.query('DELETE FROM cart_items WHERE cart_id=$1 AND product_id=$2', [cart.id, productId])
        return this.getCart(cognitoSub)
      }
      const product = await this.pool.query(
        'SELECT id, stock, active FROM products WHERE id=$1',
        [productId],
      )
      if (!product.rows[0] || !product.rows[0].active) {
        throw new StoreError(404, 'PRODUCT_NOT_FOUND', 'Product was not found.')
      }
      if (product.rows[0].stock < quantity) {
        throw new StoreError(409, 'INSUFFICIENT_STOCK', 'Requested quantity is unavailable.')
      }
      await this.pool.query(`
        INSERT INTO cart_items (cart_id, product_id, quantity)
        VALUES ($1,$2,$3)
        ON CONFLICT (cart_id, product_id) DO UPDATE SET quantity=EXCLUDED.quantity
      `, [cart.id, productId, quantity])
      return this.getCart(cognitoSub)
    }

    async removeCartItem(cognitoSub, productId) {
      const cart = await this.getCart(cognitoSub)
      await this.pool.query('DELETE FROM cart_items WHERE cart_id=$1 AND product_id=$2', [cart.id, productId])
    }

    async clearCart(cognitoSub) {
      const cart = await this.getCart(cognitoSub)
      await this.pool.query('DELETE FROM cart_items WHERE cart_id=$1', [cart.id])
    }

    async listLikes(cognitoSub) {
      const result = await this.pool.query(`
        SELECT p.id, p.name, p.category, p.price_cents, p.description,
               p.color, p.tag, p.stock, p.active
        FROM likes l
        JOIN products p ON p.id = l.product_id
        WHERE l.cognito_sub = $1
        ORDER BY l.created_at DESC
      `, [cognitoSub])
      return result.rows.map((product) => ({
        id: product.id,
        name: product.name,
        category: product.category,
        priceCents: product.price_cents,
        description: product.description,
        color: product.color,
        tag: product.tag,
        inStock: product.active && product.stock > 0,
      }))
    }

    async addLike(cognitoSub, productId) {
      const product = await this.pool.query('SELECT id FROM products WHERE id=$1 AND active=TRUE', [productId])
      if (!product.rows[0]) throw new StoreError(404, 'PRODUCT_NOT_FOUND', 'Product was not found.')
      await this.pool.query(`
        INSERT INTO likes (cognito_sub, product_id)
        VALUES ($1,$2)
        ON CONFLICT (cognito_sub, product_id) DO NOTHING
      `, [cognitoSub, productId])
    }

    async removeLike(cognitoSub, productId) {
      await this.pool.query('DELETE FROM likes WHERE cognito_sub=$1 AND product_id=$2', [cognitoSub, productId])
    }

    async listOrders(cognitoSub) {
      const result = await this.pool.query(`
        SELECT id, status, total_cents, created_at, updated_at
        FROM orders
        WHERE cognito_sub=$1
        ORDER BY created_at DESC
      `, [cognitoSub])
      return result.rows.map((row) => ({
        id: row.id,
        status: row.status,
        totalCents: row.total_cents,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
      }))
    }

    async getOrder(cognitoSub, orderId) {
      const orderResult = await this.pool.query(`
        SELECT id, status, total_cents, created_at, updated_at
        FROM orders
        WHERE id=$1 AND cognito_sub=$2
      `, [orderId, cognitoSub])
      if (!orderResult.rows[0]) return null
      const itemsResult = await this.pool.query(`
        SELECT product_id, name, quantity, unit_price_cents, line_total_cents
        FROM order_items
        WHERE order_id=$1
        ORDER BY product_id
      `, [orderId])
      const row = orderResult.rows[0]
      return {
        id: row.id,
        status: row.status,
        totalCents: row.total_cents,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        items: itemsResult.rows.map((item) => ({
          productId: item.product_id,
          name: item.name,
          quantity: item.quantity,
          unitPriceCents: item.unit_price_cents,
          lineTotalCents: item.line_total_cents,
        })),
      }
    }

  async listAdminOrders() {
    const result = await this.pool.query(`
          SELECT o.id, o.cognito_sub, o.status, o.total_cents,
                 o.created_at, o.updated_at, cp.email
          FROM orders o
          LEFT JOIN customer_profiles cp ON cp.cognito_sub = o.cognito_sub
          ORDER BY o.created_at DESC
    `)
    return result.rows.map((row) => ({
          id: row.id,
          cognitoSub: row.cognito_sub,
          email: row.email || '',
          status: row.status,
          totalCents: row.total_cents,
          createdAt: row.created_at.toISOString(),
          updatedAt: row.updated_at.toISOString(),
    }))
  }

  async getAdminOrder(orderId) {
    const orderResult = await this.pool.query(`
          SELECT o.id, o.cognito_sub, o.status, o.total_cents,
                 o.created_at, o.updated_at, cp.email
          FROM orders o
          LEFT JOIN customer_profiles cp ON cp.cognito_sub = o.cognito_sub
          WHERE o.id=$1
    `, [orderId])
        if (!orderResult.rows[0]) return null
    const itemsResult = await this.pool.query(`
          SELECT product_id, name, quantity, unit_price_cents, line_total_cents
          FROM order_items
          WHERE order_id=$1
          ORDER BY product_id
    `, [orderId])
    const row = orderResult.rows[0]
    return {
          id: row.id,
          cognitoSub: row.cognito_sub,
          email: row.email || '',
          status: row.status,
          totalCents: row.total_cents,
          createdAt: row.created_at.toISOString(),
          updatedAt: row.updated_at.toISOString(),
          items: itemsResult.rows.map((item) => ({
            productId: item.product_id,
            name: item.name,
            quantity: item.quantity,
            unitPriceCents: item.unit_price_cents,
            lineTotalCents: item.line_total_cents,
          })),
    }
  }

  async getOrderStatus(orderId) {
    const result = await this.pool.query('SELECT status FROM orders WHERE id=$1', [orderId])
    return result.rows[0]?.status || null
  }

  async updateOrderStatus(orderId, status, adminSub, adminEmail) {
    const client = await this.pool.connect()
        try {
          await client.query('BEGIN')
          const current = await client.query('SELECT status FROM orders WHERE id=$1 FOR UPDATE', [orderId])
          if (!current.rows[0]) throw new StoreError(404, 'ORDER_NOT_FOUND', 'Order was not found.')
          const oldStatus = current.rows[0].status
          const orderResult = await client.query(`
            UPDATE orders
            SET status=$2, updated_at=NOW()
            WHERE id=$1
            RETURNING id, status, total_cents, created_at, updated_at
          `, [orderId, status])
          await client.query(`
            INSERT INTO order_status_audit (
              order_id, old_status, new_status, admin_sub, admin_email
            )
            VALUES ($1,$2,$3,$4,$5)
          `, [orderId, oldStatus, status, adminSub, adminEmail])
          await client.query('COMMIT')
          const row = orderResult.rows[0]
          return {
            id: row.id,
            status: row.status,
            totalCents: row.total_cents,
            createdAt: row.created_at.toISOString(),
            updatedAt: row.updated_at.toISOString(),
          }
        } catch (error) {
          await client.query('ROLLBACK').catch(() => {})
          throw error
    } finally {
      client.release()
    }
  }

  async createOrder(items, idempotencyKey, cognitoSub) {
    const existing = await this.fetchExistingOrder(idempotencyKey)
    if (existing) return { order: existing, created: false }

    const client = await this.pool.connect()

    try {
      await client.query('BEGIN')

      const productIds = items.map((item) => item.productId)
      const productsResult = await client.query(`
        SELECT id, name, price_cents, stock, active
        FROM products
        WHERE id = ANY($1::text[])
        FOR UPDATE
      `, [productIds])

      const productsById = new Map(
        productsResult.rows.map((product) => [product.id, product])
      )

      const selected = []
      for (const item of items) {
        const product = productsById.get(item.productId)

        if (!product || !product.active) {
          throw new StoreError(
            404,
            'PRODUCT_NOT_FOUND',
            'One or more products are unavailable.'
          )
        }

        if (product.stock < item.quantity) {
          throw new StoreError(
            409,
            'INSUFFICIENT_STOCK',
            'Requested quantity is unavailable.'
          )
        }

        selected.push({ product, quantity: item.quantity })
      }

      const totalCents = selected.reduce(
        (total, entry) => total + entry.product.price_cents * entry.quantity,
        0
      )

      const orderResult = await client.query(`
        INSERT INTO orders (
          cognito_sub,
          status,
          total_cents,
          idempotency_key
        )
        VALUES ($1, 'PLACED', $2, $3)
        RETURNING id, status, created_at, total_cents
      `, [cognitoSub, totalCents, idempotencyKey])

      const orderRow = orderResult.rows[0]

      for (const entry of selected) {
        await client.query(`
          INSERT INTO order_items (
            order_id,
            product_id,
            name,
            quantity,
            unit_price_cents,
            line_total_cents
          )
          VALUES ($1, $2, $3, $4, $5, $6)
        `, [
          orderRow.id,
          entry.product.id,
          entry.product.name,
          entry.quantity,
          entry.product.price_cents,
          entry.product.price_cents * entry.quantity,
        ])

        await client.query(`
          UPDATE products
          SET stock = stock - $1,
              updated_at = NOW()
          WHERE id = $2
        `, [entry.quantity, entry.product.id])
      }

      await client.query('COMMIT')

      const order = {
        id: orderRow.id,
        status: orderRow.status,
        createdAt: orderRow.created_at.toISOString(),
        totalCents: orderRow.total_cents,
        items: selected.map(({ product, quantity }) => ({
          productId: product.id,
          name: product.name,
          quantity,
          unitPriceCents: product.price_cents,
          lineTotalCents: product.price_cents * quantity,
        })),
      }

      return { order, created: true }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})

      if (error.code === '23505') {
        const existing = await this.fetchExistingOrder(idempotencyKey)
        if (existing) return { order: existing, created: false }
      }

      throw error
    } finally {
      client.release()
    }
  }

  async fetchExistingOrder(idempotencyKey) {
    const orderResult = await this.pool.query(`
      SELECT id, status, created_at, total_cents
      FROM orders
      WHERE idempotency_key = $1
    `, [idempotencyKey])

    if (!orderResult.rows[0]) return null

    const orderRow = orderResult.rows[0]
    const itemsResult = await this.pool.query(`
      SELECT product_id, name, quantity,
             unit_price_cents, line_total_cents
      FROM order_items
      WHERE order_id = $1
      ORDER BY product_id
    `, [orderRow.id])

    return {
      id: orderRow.id,
      status: orderRow.status,
      createdAt: orderRow.created_at.toISOString(),
      totalCents: orderRow.total_cents,
      items: itemsResult.rows.map((item) => ({
        productId: item.product_id,
        name: item.name,
        quantity: item.quantity,
        unitPriceCents: item.unit_price_cents,
        lineTotalCents: item.line_total_cents,
      })),
    }
  }
}