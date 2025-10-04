import { Hono } from 'hono'
import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { serveStatic } from 'hono/cloudflare-workers'
import { deleteCookie, setCookie } from 'hono/cookie'

type Bindings = {
  DB: D1Database
}

type SessionUser = {
  id: number
  username: string
  role: 'admin' | 'user'
  credits: number
}

type Variables = {
  sessionUser: SessionUser | null
  sessionId: string | null
}

type UserRecord = {
  id: number
  username: string
  password_hash: string
  role: 'admin' | 'user'
  credits: number
}

type ServiceRecord = {
  id: number
  name: string
  description: string | null
  type: 'free' | 'paid'
  price: number
  created_at?: string
  updated_at?: string
}

const SESSION_COOKIE = 'sessionId'
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7 // 7 days

const textEncoder = new TextEncoder()

type AppEnv = { Bindings: Bindings; Variables: Variables }

type AppContext = Context<AppEnv>

const app = new Hono<AppEnv>()

const toHex = (buffer: ArrayBuffer) => {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

const hashPassword = async (password: string) => {
  const data = textEncoder.encode(password)
  const hashBuffer = await crypto.subtle.digest('SHA-256', data)
  return toHex(hashBuffer)
}

const parseJsonBody = async <T>(req: Request): Promise<T> => {
  try {
    return (await req.json()) as T
  } catch {
    throw new HTTPException(400, { message: 'Невалиден JSON' })
  }
}

const extractCookie = (cookieHeader: string, name: string) => {
  const parts = cookieHeader.split(';')
  for (const part of parts) {
    const [key, ...rest] = part.trim().split('=')
    if (!key) continue
    if (key === name) {
      return rest.join('=')
    }
  }
  return null
}

const attachFrameHeaders = async (c: AppContext, next: () => Promise<void>) => {
  await next()
  c.res.headers.set('X-Frame-Options', 'ALLOWALL')
  c.res.headers.set('Content-Security-Policy', 'frame-ancestors *')
}

const sessionMiddleware = async (c: AppContext, next: () => Promise<void>) => {
  const cookieHeader = c.req.header('Cookie') || ''
  const sessionId = extractCookie(cookieHeader, SESSION_COOKIE)

  c.set('sessionUser', null)
  c.set('sessionId', null)

  if (!sessionId) {
    await next()
    return
  }

  const sessionRow = await c.env.DB.prepare(
    `SELECT s.id, s.expires_at, u.id as user_id, u.username, u.role, u.credits
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.id = ?`
  )
    .bind(sessionId)
    .first<{ id: string; expires_at: string; user_id: number; username: string; role: 'admin' | 'user'; credits: number }>()

  if (!sessionRow) {
    await deleteServerSession(c, sessionId)
    await next()
    return
  }

  const isExpired = Date.parse(sessionRow.expires_at) <= Date.now()
  if (isExpired) {
    await deleteServerSession(c, sessionId)
    await next()
    return
  }

  c.set('sessionUser', {
    id: sessionRow.user_id,
    username: sessionRow.username,
    role: sessionRow.role,
    credits: sessionRow.credits
  })
  c.set('sessionId', sessionRow.id)

  await next()
}

const requireAuth = (c: AppContext) => {
  const user = c.get('sessionUser')
  if (!user) {
    throw new HTTPException(401, { message: 'Не сте логнати.' })
  }

  return user
}

const requireAdmin = (c: AppContext) => {
  const user = requireAuth(c)
  if (user.role !== 'admin') {
    throw new HTTPException(403, { message: 'Нямате права за тази операция.' })
  }

  return user
}

const createSession = async (env: Bindings, userId: number) => {
  const sessionId = crypto.randomUUID()
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000).toISOString()

  await env.DB.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(sessionId, userId, expiresAt)
    .run()

  return { sessionId, expiresAt }
}

const deleteServerSession = async (c: AppContext, sessionId: string) => {
  await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionId).run()
  deleteCookie(c, SESSION_COOKIE, {
    secure: true,
    httpOnly: true,
    sameSite: 'none',
    path: '/',
    expires: new Date(0)
  })
}

const setSessionCookie = (c: AppContext, sessionId: string) => {
  setCookie(c, SESSION_COOKIE, sessionId, {
    secure: true,
    httpOnly: true,
    sameSite: 'none',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS
  })
}

const listServices = async (env: Bindings) => {
  const results = await env.DB.prepare(
    'SELECT id, name, description, type, price FROM services ORDER BY type, id'
  ).all<ServiceRecord>()

  const free: ServiceRecord[] = []
  const paid: ServiceRecord[] = []

  for (const row of results.results ?? []) {
    if (row.type === 'free') {
      free.push(row)
    } else {
      paid.push(row)
    }
  }

  return { free, paid }
}

app.use('*', attachFrameHeaders)
app.use('*', sessionMiddleware)
app.use('/static/*', serveStatic({ root: './public' }))

app.get('/', (c) => {
  return c.html(`<!DOCTYPE html>
<html lang="bg">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Без-Депресия</title>
  <link rel="stylesheet" href="/static/style.css" />
  <script defer src="/static/app.js"></script>
</head>
<body>
  <div id="app-root"></div>
</body>
</html>`)
})

app.get('/api/me', (c) => {
  const user = c.get('sessionUser')
  if (!user) {
    return c.json({ authenticated: false })
  }

  return c.json({
    authenticated: true,
    user
  })
})

app.post('/api/auth/register', async (c) => {
  const body = await parseJsonBody<{ username?: string; password?: string }>(c.req.raw)
  const username = body.username?.trim()
  const password = body.password ?? ''

  if (!username || username.length < 3) {
    throw new HTTPException(400, { message: 'Потребителското име трябва да е поне 3 символа.' })
  }

  if (password.length < 6) {
    throw new HTTPException(400, { message: 'Паролата трябва да е поне 6 символа.' })
  }

  const existing = await c.env.DB.prepare(
    'SELECT id FROM users WHERE LOWER(username) = LOWER(?)'
  )
    .bind(username)
    .first<{ id: number }>()

  if (existing) {
    throw new HTTPException(409, { message: 'Потребител с това име вече съществува.' })
  }

  const passwordHash = await hashPassword(password)

  const insertResult = await c.env.DB.prepare(
    'INSERT INTO users (username, password_hash, role, credits) VALUES (?, ?, ?, ?)' 
  )
    .bind(username, passwordHash, 'user', 10)
    .run()

  const userId = Number(insertResult.meta.last_row_id)

  const { sessionId } = await createSession(c.env, userId)
  setSessionCookie(c, sessionId)

  return c.json({
    message: 'Регистрацията е успешна.',
    user: {
      id: userId,
      username,
      role: 'user' as const,
      credits: 10
    }
  })
})

app.post('/api/auth/login', async (c) => {
  const body = await parseJsonBody<{ username?: string; password?: string }>(c.req.raw)
  const username = body.username?.trim() ?? ''
  const password = body.password ?? ''

  if (!username || !password) {
    throw new HTTPException(400, { message: 'Моля, попълнете потребител и парола.' })
  }

  const user = await c.env.DB.prepare(
    'SELECT id, username, password_hash, role, credits FROM users WHERE LOWER(username) = LOWER(?)'
  )
    .bind(username)
    .first<UserRecord>()

  if (!user) {
    throw new HTTPException(401, { message: 'Невалидни данни за вход.' })
  }

  const passwordHash = await hashPassword(password)
  if (passwordHash !== user.password_hash) {
    throw new HTTPException(401, { message: 'Невалидни данни за вход.' })
  }

  const { sessionId } = await createSession(c.env, user.id)
  setSessionCookie(c, sessionId)

  return c.json({
    message: 'Успешен вход.',
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
      credits: user.credits
    }
  })
})

app.post('/api/auth/logout', async (c) => {
  const sessionId = c.get('sessionId')
  if (sessionId) {
    await deleteServerSession(c, sessionId)
  } else {
    deleteCookie(c, SESSION_COOKIE, {
      secure: true,
      httpOnly: true,
      sameSite: 'none',
      path: '/',
      expires: new Date(0)
    })
  }

  return c.json({ message: 'Излязохте успешно.' })
})

app.get('/api/services', async (c) => {
  const user = requireAuth(c)
  const services = await listServices(c.env)

  return c.json({
    services,
    credits: user.credits,
    role: user.role
  })
})

app.get('/api/notes', async (c) => {
  const user = requireAuth(c)
  const results = await c.env.DB.prepare(
    `SELECT n.id, n.content, n.created_at, n.service_id, s.name AS service_name, s.type AS service_type
     FROM notes n
     LEFT JOIN services s ON s.id = n.service_id
     WHERE n.user_id = ?
     ORDER BY n.created_at DESC`
  )
    .bind(user.id)
    .all<{
      id: number
      content: string
      created_at: string
      service_id: number | null
      service_name: string | null
      service_type: 'free' | 'paid' | null
    }>()

  return c.json({
    notes: (results.results ?? []).map((row) => ({
      id: row.id,
      content: row.content,
      createdAt: row.created_at,
      serviceId: row.service_id,
      serviceName: row.service_name,
      serviceType: row.service_type
    }))
  })
})

app.post('/api/notes', async (c) => {
  const user = requireAuth(c)
  const body = await parseJsonBody<{ serviceId?: number; content?: string }>(c.req.raw)
  const serviceId = Number(body.serviceId)
  const content = (body.content ?? '').trim()

  if (Number.isNaN(serviceId)) {
    throw new HTTPException(400, { message: 'Невалидна услуга.' })
  }

  if (!content) {
    throw new HTTPException(400, { message: 'Бележката не може да бъде празна.' })
  }

  const service = await c.env.DB.prepare(
    'SELECT id, type, price, name FROM services WHERE id = ?'
  )
    .bind(serviceId)
    .first<{ id: number; type: 'free' | 'paid'; price: number; name: string }>()

  if (!service) {
    throw new HTTPException(404, { message: 'Услугата не е намерена.' })
  }

  let creditsDeducted = false

  try {
    if (service.type === 'paid') {
      const updateResult = await c.env.DB.prepare(
        'UPDATE users SET credits = credits - ? WHERE id = ? AND credits >= ?'
      )
        .bind(service.price, user.id, service.price)
        .run()

      if ((updateResult.meta.changes ?? 0) === 0) {
        throw new HTTPException(400, { message: 'Недостатъчно кредит.' })
      }
      creditsDeducted = true
    }

    const now = new Date().toISOString()
    await c.env.DB.prepare(
      'INSERT INTO notes (user_id, service_id, content, created_at) VALUES (?, ?, ?, ?)'
    )
      .bind(user.id, service.id, content, now)
      .run()

    const refreshedUser = await c.env.DB.prepare(
      'SELECT credits FROM users WHERE id = ?'
    )
      .bind(user.id)
      .first<{ credits: number }>()

    return c.json({
      message: 'Бележката е записана успешно.',
      service,
      credits: refreshedUser?.credits ?? user.credits
    })
  } catch (error) {
    if (creditsDeducted) {
      try {
        await c.env.DB.prepare('UPDATE users SET credits = credits + ? WHERE id = ?')
          .bind(service.price, user.id)
          .run()
      } catch (compensationError) {
        console.error('Неуспешно компенсиране на кредитите', compensationError)
      }
    }
    throw error
  }
})

app.post('/api/wallet/topup', async (c) => {
  const user = requireAuth(c)
  const body = await parseJsonBody<{ amount?: number }>(c.req.raw)
  const amount = Number(body.amount)

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new HTTPException(400, { message: 'Въведете валиден брой кредити.' })
  }

  await c.env.DB.prepare('UPDATE users SET credits = credits + ? WHERE id = ?')
    .bind(amount, user.id)
    .run()

  const updated = await c.env.DB.prepare('SELECT credits FROM users WHERE id = ?')
    .bind(user.id)
    .first<{ credits: number }>()

  return c.json({
    message: 'Кредитите са добавени успешно.',
    credits: updated?.credits ?? user.credits + amount
  })
})

app.get('/api/admin/services', async (c) => {
  requireAdmin(c)
  const services = await listServices(c.env)
  return c.json(services)
})

app.post('/api/admin/services', async (c) => {
  requireAdmin(c)
  const body = await parseJsonBody<{
    name?: string
    description?: string
    type?: string
    price?: number
  }>(c.req.raw)

  const name = (body.name ?? '').trim()
  const description = (body.description ?? '').trim() || null
  const type = body.type === 'paid' ? 'paid' : 'free'
  let price = Number(body.price ?? 0)

  if (!name) {
    throw new HTTPException(400, { message: 'Името е задължително.' })
  }

  if (type === 'paid') {
    if (!Number.isFinite(price) || price < 1) {
      throw new HTTPException(400, { message: 'Цената трябва да бъде положително число.' })
    }
  } else {
    price = 0
  }

  const result = await c.env.DB.prepare(
    'INSERT INTO services (name, description, type, price) VALUES (?, ?, ?, ?)'
  )
    .bind(name, description, type, price)
    .run()

  const id = Number(result.meta.last_row_id)

  return c.json({
    message: 'Услугата е създадена успешно.',
    service: { id, name, description, type, price }
  })
})

app.put('/api/admin/services/:id', async (c) => {
  requireAdmin(c)
  const id = Number(c.req.param('id'))

  if (Number.isNaN(id)) {
    throw new HTTPException(400, { message: 'Невалиден идентификатор.' })
  }

  const body = await parseJsonBody<{
    name?: string
    description?: string
    type?: string
    price?: number
  }>(c.req.raw)

  const name = (body.name ?? '').trim()
  const description = (body.description ?? '').trim() || null
  const type = body.type === 'paid' ? 'paid' : 'free'
  let price = Number(body.price ?? 0)

  if (!name) {
    throw new HTTPException(400, { message: 'Името е задължително.' })
  }

  if (type === 'paid') {
    if (!Number.isFinite(price) || price < 1) {
      throw new HTTPException(400, { message: 'Цената трябва да бъде положително число.' })
    }
  } else {
    price = 0
  }

  const existing = await c.env.DB.prepare('SELECT id FROM services WHERE id = ?')
    .bind(id)
    .first<{ id: number }>()

  if (!existing) {
    throw new HTTPException(404, { message: 'Услугата не е намерена.' })
  }

  await c.env.DB.prepare(
    'UPDATE services SET name = ?, description = ?, type = ?, price = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
  )
    .bind(name, description, type, price, id)
    .run()

  return c.json({
    message: 'Услугата е обновена успешно.',
    service: { id, name, description, type, price }
  })
})

app.delete('/api/admin/services/:id', async (c) => {
  requireAdmin(c)
  const id = Number(c.req.param('id'))

  if (Number.isNaN(id)) {
    throw new HTTPException(400, { message: 'Невалиден идентификатор.' })
  }

  await c.env.DB.prepare('DELETE FROM services WHERE id = ?').bind(id).run()
  return c.json({ message: 'Услугата е изтрита.' })
})

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return err.getResponse()
  }

  console.error(err)
  return c.json({ message: 'Възникна грешка на сървъра.' }, 500)
})

export default app
