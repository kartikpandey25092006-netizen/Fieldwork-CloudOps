import { useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from 'react-oidc-context'
import { ArrowRight, Check, LogOut, Menu, Minus, Plus, Search, ShieldCheck, ShoppingBag, UserRound, X } from 'lucide-react'
import { Button } from './components/ui/button'
import { Badge } from './components/ui/badge'
import { Input } from './components/ui/input'
import './store.css'

type Product = {
  id: string
  name: string
  category: string
  priceCents: number
  description: string
  color: string
  tag: string
  inStock: boolean
}

type CustomerProfile = {
  email: string
  fullName: string
  phone: string
}

type CustomerAddress = {
  id: string
  label: string
  fullName: string
  phone: string
  addressLine1: string
  addressLine2: string
  city: string
  state: string
  postalCode: string
  country: string
  isDefault: boolean
}

type OrderSummary = {
  id: string
  status: string
  totalCents: number
  createdAt: string
  updatedAt: string
}

type OrderDetail = OrderSummary & {
  items: Array<{
    productId: string
    name: string
    quantity: number
    unitPriceCents: number
    lineTotalCents: number
  }>
}

type AdminOrderSummary = OrderSummary & {
  cognitoSub: string
  email: string
}

type AdminOrderDetail = AdminOrderSummary & {
  items: Array<{
    productId: string
    name: string
    quantity: number
    unitPriceCents: number
    lineTotalCents: number
  }>
}

const emptyAddress = {
  label: 'Home',
  fullName: '',
  phone: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  state: '',
  postalCode: '',
  country: 'IN',
  isDefault: false,
}

const categories = ['All pieces', 'Workspace', 'Accessories', 'Kitchen', 'Paper goods']
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`

const cloudOpsUrl = import.meta.env.VITE_CLOUDOPS_URL || 'http://localhost:5174/'
const storeApiUrl = (import.meta.env.VITE_STORE_API_URL || 'http://127.0.0.1:3100').replace(/\/$/, '')
const cognitoDomain = (import.meta.env.VITE_STOREFRONT_COGNITO_DOMAIN || '').replace(/\/$/, '')
const storefrontClientId = import.meta.env.VITE_STOREFRONT_COGNITO_CLIENT_ID || ''

function getGroups(profile: unknown): string[] {
  if (!profile || typeof profile !== 'object') return []
  const groups = (profile as { 'cognito:groups'?: unknown })['cognito:groups']
  if (Array.isArray(groups)) return groups.filter((group): group is string => typeof group === 'string')
  if (typeof groups === 'string') return [groups]
  return []
}

function getIdTokenEmail(idToken?: string): string {
  if (!idToken) return ''
  try {
    const payload = idToken.split('.')[1]
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/')
    const decoded = JSON.parse(globalThis.atob(normalized))
    return typeof decoded.email === 'string' ? decoded.email : ''
  } catch {
    return ''
  }
}

function Store() {
  const auth = useAuth()
  const [category, setCategory] = useState('All pieces')
  const [search, setSearch] = useState('')
  const [cart, setCart] = useState<Record<string, number>>({})
  const [cartOpen, setCartOpen] = useState(false)
  const [mobileNav, setMobileNav] = useState(false)
  const [notice, setNotice] = useState('')
  const [products, setProducts] = useState<Product[]>([])
  const [productsLoading, setProductsLoading] = useState(true)
  const [productsError, setProductsError] = useState('')
  const [checkoutPending, setCheckoutPending] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [accountView, setAccountView] = useState<'profile' | 'addresses' | 'likes' | 'orders' | 'admin-orders'>('profile')
  const [profile, setProfile] = useState<CustomerProfile>({ email: '', fullName: '', phone: '' })
  const [addresses, setAddresses] = useState<CustomerAddress[]>([])
  const [profileFullName, setProfileFullName] = useState('')
  const [profilePhone, setProfilePhone] = useState('')
  const [addressFormOpen, setAddressFormOpen] = useState(false)
  const [editingAddressId, setEditingAddressId] = useState('')
  const [addressForm, setAddressForm] = useState(emptyAddress)
  const [accountLoading, setAccountLoading] = useState(false)
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set())
  const [orders, setOrders] = useState<OrderSummary[]>([])
  const [selectedOrder, setSelectedOrder] = useState<OrderDetail | null>(null)
  const [adminOrders, setAdminOrders] = useState<AdminOrderSummary[]>([])
  const [selectedAdminOrder, setSelectedAdminOrder] = useState<AdminOrderDetail | null>(null)
  const checkoutKeyRef = useRef('')
  const groups = getGroups(auth.user?.profile)
  const isAdmin = groups.includes('store-admin')
  const isCustomer = groups.includes('customer') || isAdmin
  const accountLabel = auth.user?.profile.email ||
    getIdTokenEmail(auth.user?.id_token) ||
    auth.user?.profile.name ||
    'Account'

  const applyCart = (cartBody: { items: Array<{ productId: string; quantity: number }> }) => {
    setCart(Object.fromEntries(cartBody.items.map((item) => [item.productId, item.quantity])))
  }

  const authenticatedFetch = async (path: string, options: RequestInit = {}) => {
    const token = auth.user?.access_token
    if (!token) throw new Error('Sign in again to continue.')
    const response = await fetch(`${storeApiUrl}${path}`, {
      ...options,
      headers: {
        ...(options.headers || {}),
        Authorization: `Bearer ${token}`,
      },
    })
    const body = response.status === 204 ? null : await response.json()
    if (!response.ok) throw new Error(body?.error?.message || 'The request could not be completed.')
    return body
  }

  const loadAccount = async () => {
    if (!auth.isAuthenticated || !isCustomer) return
    setAccountLoading(true)
    try {
      const profileBody = await authenticatedFetch('/api/me/profile')
      const [addressBody, cartBody, likesBody, ordersBody] = await Promise.all([
        authenticatedFetch('/api/me/addresses'),
        authenticatedFetch('/api/me/cart'),
        authenticatedFetch('/api/me/likes'),
        authenticatedFetch('/api/me/orders'),
      ])
      const adminOrdersBody = isAdmin
        ? await authenticatedFetch('/api/admin/orders')
        : { orders: [] }
      setProfile(profileBody.profile)
      setProfileFullName(profileBody.profile.fullName || '')
      setProfilePhone(profileBody.profile.phone || '')
      setAddresses(addressBody.addresses)
      applyCart(cartBody.cart)
      setLikedIds(new Set(likesBody.products.map((product: Product) => product.id)))
      setOrders(ordersBody.orders)
      setAdminOrders(adminOrdersBody.orders)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not load account.')
      window.setTimeout(() => setNotice(''), 3500)
    } finally {
      setAccountLoading(false)
    }
  }

  useEffect(() => {
    if (!auth.isAuthenticated || !isCustomer) return
    authenticatedFetch('/api/me/profile').then(() => Promise.all([
      authenticatedFetch('/api/me/cart'),
      authenticatedFetch('/api/me/likes'),
    ])).then(([cartBody, likesBody]) => {
      applyCart(cartBody.cart)
      setLikedIds(new Set(likesBody.products.map((product: Product) => product.id)))
    }).catch(() => {
      setNotice('Could not load your saved cart.')
      window.setTimeout(() => setNotice(''), 3500)
    })
  }, [auth.isAuthenticated, isCustomer, auth.user?.access_token])

  const openAccount = () => {
    if (!auth.isAuthenticated) {
      void auth.signinRedirect()
      return
    }
    if (!isCustomer) {
      setNotice('Your account does not have customer access.')
      window.setTimeout(() => setNotice(''), 3500)
      return
    }
    setAccountOpen(true)
    void loadAccount()
  }

  const saveProfile = async () => {
    try {
      const body = await authenticatedFetch('/api/me/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName: profileFullName, phone: profilePhone }),
      })
      setProfile(body.profile)
      setNotice('Profile saved.')
      window.setTimeout(() => setNotice(''), 2500)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not save profile.')
      window.setTimeout(() => setNotice(''), 3500)
    }
  }

  const openAddressForm = (address?: CustomerAddress) => {
    setEditingAddressId(address?.id || '')
    setAddressForm(address ? {
      label: address.label,
      fullName: address.fullName,
      phone: address.phone,
      addressLine1: address.addressLine1,
      addressLine2: address.addressLine2,
      city: address.city,
      state: address.state,
      postalCode: address.postalCode,
      country: address.country,
      isDefault: address.isDefault,
    } : emptyAddress)
    setAddressFormOpen(true)
  }

  const saveAddress = async () => {
    try {
      const path = editingAddressId
        ? `/api/me/addresses/${editingAddressId}`
        : '/api/me/addresses'
      const body = await authenticatedFetch(path, {
        method: editingAddressId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(addressForm),
      })
      setAddressFormOpen(false)
      setEditingAddressId('')
      setAddressForm(emptyAddress)
      setAddresses((current) => {
        const next = body.address.isDefault
          ? current.map((address) => ({ ...address, isDefault: false }))
          : current
        return editingAddressId
          ? next.map((address) => address.id === editingAddressId ? body.address : address)
          : [...next, body.address]
      })
      setNotice(editingAddressId ? 'Address updated.' : 'Address added.')
      window.setTimeout(() => setNotice(''), 2500)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not save address.')
      window.setTimeout(() => setNotice(''), 3500)
    }
  }

  const deleteAddress = async (addressId: string) => {
    try {
      await authenticatedFetch(`/api/me/addresses/${addressId}`, { method: 'DELETE' })
      setAddresses((current) => current.filter((address) => address.id !== addressId))
      setNotice('Address deleted.')
      window.setTimeout(() => setNotice(''), 2500)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not delete address.')
      window.setTimeout(() => setNotice(''), 3500)
    }
  }

  const setDefaultAddress = async (addressId: string) => {
    try {
      const body = await authenticatedFetch(`/api/me/addresses/${addressId}/default`, { method: 'POST' })
      setAddresses((current) => current.map((address) => ({
        ...address,
        isDefault: address.id === body.address.id,
      })))
      setNotice('Default address updated.')
      window.setTimeout(() => setNotice(''), 2500)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not update default address.')
      window.setTimeout(() => setNotice(''), 3500)
    }
  }

  const toggleLike = async (productId: string) => {
      if (!auth.isAuthenticated) {
        void auth.signinRedirect()
        return
      }
      if (!isCustomer) {
        setNotice('Your account does not have customer access.')
        window.setTimeout(() => setNotice(''), 3500)
        return
      }
      const liked = likedIds.has(productId)
      try {
        await authenticatedFetch(`/api/me/likes/${productId}`, {
          method: liked ? 'DELETE' : 'POST',
        })
        setLikedIds((current) => {
          const next = new Set(current)
          if (liked) next.delete(productId)
          else next.add(productId)
          return next
        })
        setNotice(liked ? 'Removed from wishlist.' : 'Product added to wishlist.')
        window.setTimeout(() => setNotice(''), 2500)
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Could not update likes.')
        window.setTimeout(() => setNotice(''), 3500)
      }
  }

  const openOrder = async (orderId: string) => {
    try {
      const body = await authenticatedFetch(`/api/me/orders/${orderId}`)
      setSelectedOrder(body.order)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not load order.')
      window.setTimeout(() => setNotice(''), 3500)
    }
  }

  const openAdminOrder = async (orderId: string) => {
    try {
      const body = await authenticatedFetch(`/api/admin/orders/${orderId}`)
      setSelectedAdminOrder(body.order)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not load admin order.')
      window.setTimeout(() => setNotice(''), 3500)
    }
  }

  const updateAdminStatus = async (orderId: string, status: string) => {
    try {
      const body = await authenticatedFetch(`/api/admin/orders/${orderId}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      setAdminOrders((current) => current.map((order) => order.id === orderId
        ? { ...order, status: body.order.status, updatedAt: body.order.updatedAt }
        : order))
      setSelectedAdminOrder((current) => current?.id === orderId
        ? { ...current, status: body.order.status, updatedAt: body.order.updatedAt }
        : current)
      setNotice(`Order changed to ${status}.`)
      window.setTimeout(() => setNotice(''), 2500)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not update order status.')
      window.setTimeout(() => setNotice(''), 3500)
    }
  }

  useEffect(() => {
    let active = true
    fetch(`${storeApiUrl}/api/products`)
      .then(async (response) => {
        const body = await response.json()
        if (!response.ok) throw new Error(body?.error?.message || 'Could not load products.')
        return body.products as Product[]
      })
      .then((nextProducts) => {
        if (active) setProducts(nextProducts)
      })
      .catch((error) => {
        if (active) setProductsError(error instanceof Error ? error.message : 'Could not load products.')
      })
      .finally(() => {
        if (active) setProductsLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const filtered = useMemo(() => products.filter((product) =>
    (category === 'All pieces' || product.category === category) &&
    `${product.name} ${product.description} ${product.category}`.toLowerCase().includes(search.toLowerCase())
  ), [products, category, search])
  const cartItems = products.filter((product) => cart[product.id])
  const quantity = Object.values(cart).reduce((sum, count) => sum + count, 0)
  const subtotal = cartItems.reduce((sum, product) => sum + product.priceCents * cart[product.id], 0)

  const updateQuantity = async (id: string, amount: number) => {
    if (!auth.isAuthenticated) {
      void auth.signinRedirect()
      return
    }
    if (!isCustomer) {
      setNotice('Your account does not have customer access.')
      window.setTimeout(() => setNotice(''), 3500)
      return
    }
    checkoutKeyRef.current = ''
    const nextQuantity = Math.max(0, (cart[id] || 0) + amount)
    try {
      const body = await authenticatedFetch(`/api/me/cart/items/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quantity: nextQuantity }),
      })
      applyCart(body.cart)
      checkoutKeyRef.current = ''
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not update cart.')
      window.setTimeout(() => setNotice(''), 3500)
    }
  }

  const checkout = async () => {
    if (!quantity || checkoutPending) return
    if (!auth.isAuthenticated) {
      void auth.signinRedirect()
      return
    }
    if (!isCustomer) {
      setNotice('Your account does not have customer access.')
      window.setTimeout(() => setNotice(''), 3500)
      return
    }
    if (!checkoutKeyRef.current) checkoutKeyRef.current = globalThis.crypto.randomUUID()
    setCheckoutPending(true)
    try {
      const response = await fetch(`${storeApiUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': checkoutKeyRef.current,
          ...(auth.user?.access_token ? { Authorization: `Bearer ${auth.user.access_token}` } : {}),
        },
        body: JSON.stringify({
          items: Object.entries(cart).map(([productId, itemQuantity]) => ({
            productId,
            quantity: itemQuantity,
          })),
        }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body?.error?.message || 'Could not place the order.')
      setCart({})
      await authenticatedFetch('/api/me/cart', { method: 'DELETE' })
      setCartOpen(false)
      checkoutKeyRef.current = ''
      setNotice(`Order ${body.order.id} placed. No payment was collected.`)
      window.setTimeout(() => setNotice(''), 4500)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not place the order.')
      window.setTimeout(() => setNotice(''), 4500)
    } finally {
      setCheckoutPending(false)
    }
  }

  const openCart = () => {
    if (!auth.isAuthenticated) {
      void auth.signinRedirect()
      return
    }
    if (!isCustomer) {
      setNotice('Your account does not have customer access.')
      window.setTimeout(() => setNotice(''), 3500)
      return
    }
    setCartOpen(true)
  }

  const signUp = () => {
    void auth.signinRedirect({ extraQueryParams: { prompt: 'create' } })
  }

  const logout = () => {
    if (!cognitoDomain || !storefrontClientId) {
      void auth.signoutRedirect()
      return
    }
    const logoutUri = window.location.origin + '/'
    const url = `${cognitoDomain}/logout?client_id=${encodeURIComponent(storefrontClientId)}&logout_uri=${encodeURIComponent(logoutUri)}`
    void auth.removeUser().finally(() => window.location.assign(url))
  }

  return (
    <div className="store-shell">
      <div className="store-announcement">A little care goes a long way <span>Free shipping on demo orders over $75</span></div>
      <header className="store-header">
        <button className="store-mobile-toggle" onClick={() => setMobileNav(!mobileNav)} aria-label="Toggle menu"><Menu size={20} /></button>
        <a className="store-wordmark" href="#home" aria-label="Fieldwork home">fieldwork<span>.</span></a>
        <nav className={mobileNav ? 'store-nav is-open' : 'store-nav'} aria-label="Main navigation">
          <a href="#shop" onClick={() => setMobileNav(false)}>Shop</a><a href="#story" onClick={() => setMobileNav(false)}>Our story</a>
          <a href="#footer" onClick={() => setMobileNav(false)}>Journal</a>
          {isAdmin && <a className="store-nav-dashboard" href={cloudOpsUrl} target="_blank" rel="noreferrer">CloudOps dashboard <ArrowRight size={14} /></a>}
        </nav>
        <div className="store-header-actions">
          {!auth.isAuthenticated && <>
            <Button variant="ghost" onClick={() => void auth.signinRedirect()}>Login</Button>
            <Button variant="ghost" onClick={signUp}>Sign up</Button>
          </>}
          {auth.isAuthenticated && <>
            <div className="store-account-pill" title={accountLabel} onClick={openAccount}>
              <span className="store-account-avatar"><UserRound size={15} /></span>
              <span className="store-account-email">{accountLabel}</span>
              <button onClick={(event) => { event.stopPropagation(); logout() }} aria-label="Logout"><LogOut size={15} /></button>
            </div>
          </>}
          <Button variant="ghost" className="store-cart-button" onClick={openCart} aria-label={`Open cart with ${quantity} items`}><ShoppingBag size={19} /><span>Bag</span><b>{quantity}</b></Button>
        </div>
      </header>

      <main id="home">
        <section className="store-hero">
          <div className="store-hero-copy">
            <div className="store-eyebrow"><span className="store-eyebrow-line" /> OBJECTS FOR EVERYDAY LIVING</div>
            <h1>Make room<br />for <em>good things.</em></h1>
            <p>Thoughtful pieces for slower mornings, clearer desks, and the little rituals that make a day feel like yours.</p>
            <a className="store-primary-button" href="#shop">Explore the collection <ArrowRight size={17} /></a>
            <div className="store-social-proof"><div className="store-avatar-stack"><i>J</i><i>M</i><i>A</i></div><span><strong>Made for real life.</strong><br />Loved in 18,000+ homes</span></div>
          </div>
          <div className="store-hero-art" aria-label="Still life of curated home objects">
            <div className="hero-art-sun" /><div className="hero-art-arch" />
            <div className="hero-art-vase"><span /></div><div className="hero-art-book hero-art-book-one" /><div className="hero-art-book hero-art-book-two" />
            <div className="hero-art-branch"><i /><i /><i /><i /><i /></div>
            <div className="hero-art-label">OBJECTS TO KEEP<br /><small>EST. 2024 · MADE WITH INTENTION</small></div>
            <div className="hero-art-stamp">made<br />to last</div>
          </div>
          <div className="store-hero-index">01 <span /> 03</div>
        </section>

        <section className="store-values" id="story">
          <p>GOOD DESIGN, FEEL-GOOD LIVING.</p><span><i>✳</i> Made with care</span><span><i>✳</i> Built to last</span><span><i>✳</i> Ships with intention</span>
        </section>

        <section className="store-products" id="shop">
          <div className="store-section-heading"><div><span className="store-eyebrow"><span className="store-eyebrow-line" /> THE EDIT</span><h2>Useful things,<br className="mobile-break" /> <em>beautifully made.</em></h2></div><a href="#footer" className="store-text-link">Our approach <ArrowRight size={15} /></a></div>
          <div className="store-shop-controls">
            <div className="store-category-list" aria-label="Filter products by category">{categories.map((item) => <button key={item} className={category === item ? 'active' : ''} onClick={() => setCategory(item)}>{item}</button>)}</div>
            <label className="store-search"><Search size={16} /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find something..." aria-label="Search products" /><kbd>/</kbd></label>
          </div>
          {productsLoading && <div className="store-no-results">Loading the collection...</div>}
          {!productsLoading && productsError && <div className="store-no-results">{productsError}</div>}
          {!productsLoading && !productsError && <div className="store-product-grid">
            {filtered.map((product, index) => <article className="store-product-card" key={product.id}>
              <button className={`store-like-button ${likedIds.has(product.id) ? 'active' : ''}`} onClick={() => void toggleLike(product.id)} aria-label={`${likedIds.has(product.id) ? 'Remove' : 'Add'} ${product.name} ${likedIds.has(product.id) ? 'from' : 'to'} likes`}>♥</button>
              <div className={`store-product-art art-${product.color}`}>
                <Badge className="store-product-tag">{product.tag}</Badge><ProductArt color={product.color} index={index} />
                <button className="store-quick-add" onClick={() => { updateQuantity(product.id, 1); setNotice(`${product.name} added to your bag`); window.setTimeout(() => setNotice(''), 2500) }} aria-label={`Add ${product.name} to bag`}>
                  <Plus size={17} /> Quick add
                </button>
              </div>
              <div className="store-product-info"><div><h3>{product.name}</h3><span>{product.category}</span></div><strong>{money(product.priceCents)}</strong></div>
              <p className="store-product-description">{product.description}</p>
            </article>)}
            {!filtered.length && <div className="store-no-results">No pieces found. Try another search.</div>}
          </div>}
          <button className="store-outline-button" onClick={() => { setCategory('All pieces'); setSearch('') }}>View the full collection <ArrowRight size={16} /></button>
        </section>

        <section className="store-note"><span>THE FIELDWORK NOTE</span><blockquote>“The best things in a home aren’t just useful. They remind you to slow down and enjoy being there.”</blockquote><p>— A note from our studio</p></section>

        <section className="store-newsletter"><div><span className="store-eyebrow"><span className="store-eyebrow-line" /> GOOD NOTES, OCCASIONALLY</span><h2>A little something<br /><em>for your inbox.</em></h2><p>New pieces, studio stories, and ideas for making the everyday better.</p></div><form onSubmit={(event) => { event.preventDefault(); setNotice('Demo form only. Your email was not saved.'); window.setTimeout(() => setNotice(''), 3500) }}><label htmlFor="store-email">Your email address</label><div><Input id="store-email" type="email" placeholder="you@example.com" required /><Button variant="ghost" size="icon" type="submit" aria-label="Join newsletter"><ArrowRight size={18} /></Button></div><small>Demo form only. Submissions are not stored or sent.</small></form></section>
      </main>

      <footer className="store-footer" id="footer"><a className="store-wordmark" href="#home">fieldwork<span>.</span></a><span>Useful things for everyday living.</span><div><a href="#shop">Shop</a><a href="#story">Our story</a><a href={cloudOpsUrl} target="_blank" rel="noreferrer">CloudOps dashboard</a></div><small>© 2026 Fieldwork Studio · Portfolio demonstration storefront</small></footer>

      {notice && <div role="status" className="store-toast"><Check size={17} />{notice}</div>}
      {accountOpen && <div className="store-account-backdrop" onClick={() => setAccountOpen(false)}>
        <aside className="store-account-drawer" onClick={(event) => event.stopPropagation()} aria-label="Customer account">
          <div className="store-drawer-header"><div><span className="store-eyebrow">YOUR ACCOUNT</span><h2>Hello, {profile.fullName || accountLabel}.</h2></div><button onClick={() => setAccountOpen(false)} aria-label="Close account"><X size={21} /></button></div>
          <div className="store-account-tabs">
            <button className={accountView === 'profile' ? 'active' : ''} onClick={() => setAccountView('profile')}>Profile</button>
            <button className={accountView === 'addresses' ? 'active' : ''} onClick={() => setAccountView('addresses')}>Addresses</button>
            <button className={accountView === 'likes' ? 'active' : ''} onClick={() => setAccountView('likes')}>Likes</button>
            <button className={accountView === 'orders' ? 'active' : ''} onClick={() => setAccountView('orders')}>Orders</button>
            {isAdmin && <button className={accountView === 'admin-orders' ? 'active' : ''} onClick={() => setAccountView('admin-orders')}>Admin orders</button>}
          </div>
          {accountLoading && <div className="store-account-empty">Loading account...</div>}
          {!accountLoading && accountView === 'profile' && <div className="store-account-form">
            <label>Email<input value={accountLabel} disabled /></label>
            <label>Full name<input value={profileFullName} onChange={(event) => setProfileFullName(event.target.value)} /></label>
            <label>Phone<input value={profilePhone} onChange={(event) => setProfilePhone(event.target.value)} /></label>
            <Button variant="brand" onClick={saveProfile}>Save profile</Button>
          </div>}
          {!accountLoading && accountView === 'addresses' && <div className="store-addresses">
            <Button variant="brand" onClick={() => openAddressForm()}>Add address</Button>
            {addresses.map((address) => <div className="store-address-card" key={address.id}>
              <div><strong>{address.label}{address.isDefault && <span>Default</span>}</strong><p>{address.fullName} · {address.phone}</p><p>{address.addressLine1}{address.addressLine2 ? `, ${address.addressLine2}` : ''}</p><p>{address.city}, {address.state} {address.postalCode}, {address.country}</p></div>
              <div className="store-address-actions">
                {!address.isDefault && <button onClick={() => void setDefaultAddress(address.id)}>Set default</button>}
                <button onClick={() => openAddressForm(address)}>Edit</button>
                <button onClick={() => void deleteAddress(address.id)}>Delete</button>
              </div>
            </div>)}
            {!addresses.length && <div className="store-account-empty">No addresses added yet.</div>}
          </div>}
          {!accountLoading && accountView === 'likes' && <div className="store-likes">
            {products.filter((product) => likedIds.has(product.id)).map((product) => <div className="store-like-row" key={product.id}>
              <div><strong>{product.name}</strong><span>{money(product.priceCents)}</span></div>
              <button onClick={() => void toggleLike(product.id)}>Remove</button>
            </div>)}
            {!products.some((product) => likedIds.has(product.id)) && <div className="store-account-empty">No liked products yet.</div>}
          </div>}
          {!accountLoading && accountView === 'orders' && <div className="store-orders">
            {orders.map((order) => <button className="store-order-row" key={order.id} onClick={() => void openOrder(order.id)}>
              <span><strong>{order.id.slice(0, 8)}</strong><small>{order.status} · {new Date(order.createdAt).toLocaleDateString()}</small></span>
              <strong>{money(order.totalCents)}</strong>
            </button>)}
            {!orders.length && <div className="store-account-empty">No orders yet.</div>}
            {selectedOrder && <div className="store-order-detail">
              <h3>Order {selectedOrder.id.slice(0, 8)}</h3>
              <p>{selectedOrder.status} · {new Date(selectedOrder.createdAt).toLocaleString()}</p>
              {selectedOrder.items.map((item) => <div key={item.productId}><span>{item.name} × {item.quantity}</span><strong>{money(item.lineTotalCents)}</strong></div>)}
              <p><strong>Total {money(selectedOrder.totalCents)}</strong></p>
              <button onClick={() => setSelectedOrder(null)}>Close details</button>
            </div>}
          </div>}
            {!accountLoading && accountView === 'admin-orders' && isAdmin && <div className="store-orders">
              {adminOrders.map((order) => <button className="store-order-row" key={order.id} onClick={() => void openAdminOrder(order.id)}>
                <span><strong>{order.id.slice(0, 8)}</strong><small>{order.status} · {order.email || 'No email'} · {new Date(order.createdAt).toLocaleDateString()}</small></span>
                <strong>{money(order.totalCents)}</strong>
              </button>)}
              {!adminOrders.length && <div className="store-account-empty">No orders yet.</div>}
              {selectedAdminOrder && <div className="store-order-detail">
                <h3>Order {selectedAdminOrder.id.slice(0, 8)}</h3>
                <p>{selectedAdminOrder.email || 'No email'} · {selectedAdminOrder.status} · {new Date(selectedAdminOrder.createdAt).toLocaleString()}</p>
                {selectedAdminOrder.items.map((item) => <div key={item.productId}><span>{item.name} × {item.quantity}</span><strong>{money(item.lineTotalCents)}</strong></div>)}
                <p><strong>Total {money(selectedAdminOrder.totalCents)}</strong></p>
                <label className="store-status-select">Status
                  <select value={selectedAdminOrder.status} onChange={(event) => void updateAdminStatus(selectedAdminOrder.id, event.target.value)}>
                    <option value="PLACED">PLACED</option>
                    <option value="PACKED">PACKED</option>
                    <option value="SHIPPED">SHIPPED</option>
                    <option value="DELIVERED">DELIVERED</option>
                    <option value="CANCELLED">CANCELLED</option>
                    <option value="REFUNDED">REFUNDED</option>
                  </select>
                </label>
                <button onClick={() => setSelectedAdminOrder(null)}>Close details</button>
              </div>}
            </div>}
          {addressFormOpen && <div className="store-address-form">
            <h3>{editingAddressId ? 'Edit address' : 'Add address'}</h3>
            {([
              ['label', 'Label'],
              ['fullName', 'Full name'],
              ['phone', 'Phone'],
              ['addressLine1', 'Address line 1'],
              ['addressLine2', 'Address line 2'],
              ['city', 'City'],
              ['state', 'State'],
              ['postalCode', 'Postal code'],
              ['country', 'Country'],
            ] as const).map(([key, label]) => <label key={key}>{label}<input value={addressForm[key]} onChange={(event) => setAddressForm((current) => ({ ...current, [key]: event.target.value }))} /></label>)}
            <label className="store-address-default"><input type="checkbox" checked={addressForm.isDefault} onChange={(event) => setAddressForm((current) => ({ ...current, isDefault: event.target.checked }))} /> Set as default</label>
            <div className="store-address-form-actions"><Button variant="ghost" onClick={() => setAddressFormOpen(false)}>Cancel</Button><Button variant="brand" onClick={saveAddress}>Save address</Button></div>
          </div>}
        </aside>
      </div>}
      {cartOpen && <div className="store-drawer-backdrop" onClick={() => setCartOpen(false)}>
        <aside className="store-cart-drawer" onClick={(event) => event.stopPropagation()} aria-label="Shopping bag">
          <div className="store-drawer-header"><div><span className="store-eyebrow">YOUR BAG</span><h2>A few good things.</h2></div><button onClick={() => setCartOpen(false)} aria-label="Close bag"><X size={21} /></button></div>
          {!cartItems.length ? <div className="store-cart-empty"><ShoppingBag size={32} /><h3>Your bag is taking a breather.</h3><p>Find a useful thing or two for everyday living.</p><Button variant="brand" className="store-primary-button" onClick={() => { setCartOpen(false); document.getElementById('shop')?.scrollIntoView({ behavior: 'smooth' }) }}>Explore the collection <ArrowRight size={16} /></Button></div> : <>
            <div className="store-cart-items">{cartItems.map((product) => <div className="store-cart-item" key={product.id}><div className={`store-cart-thumb art-${product.color}`}><ProductArt color={product.color} index={0} /></div><div className="store-cart-item-info"><h3>{product.name}</h3><span>{money(product.priceCents)}</span><div className="store-quantity"><button onClick={() => updateQuantity(product.id, -1)} aria-label={`Remove one ${product.name}`}><Minus size={13} /></button><span>{cart[product.id]}</span><button onClick={() => updateQuantity(product.id, 1)} aria-label={`Add one ${product.name}`}><Plus size={13} /></button></div></div><strong>{money(product.priceCents * cart[product.id])}</strong></div>)}</div>
            <div className="store-cart-summary"><p><span>Subtotal</span><strong>{money(subtotal)}</strong></p><small>Shipping and taxes are shown for demo purposes only.</small><Button variant="brand" className="store-primary-button" onClick={checkout} disabled={checkoutPending}>{checkoutPending ? 'Placing order...' : 'Place demo order'} <ArrowRight size={17} /></Button><div className="store-demo-callout"><ShieldCheck size={16} /> Demo checkout only. No payment is collected.</div></div>
          </>}
        </aside>
      </div>}
    </div>
  )
}

function ProductArt({ color, index }: { color: string; index: number }) {
  return <span className={`product-illustration illustration-${index % 6} object-${color}`} aria-hidden="true"><i className="object-base" /><i className="object-shape" /><i className="object-detail" /><i className="object-shadow" /></span>
}

export default Store
