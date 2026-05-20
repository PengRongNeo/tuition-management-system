/**
 * Proxy /api/* on the **frontend** Vercel project to the real Express backend.
 * Without this, /api/... hits the static SPA and returns 404 (Telegram webhooks
 * must not use the frontend-only URL unless this proxy is active).
 *
 * **BACKEND_API_URL** (recommended on Vercel): Express backend origin only.
 * **VITE_API_BASE_URL** is used only as a fallback when it is **not** the same host
 * as this frontend (avoiding an infinite proxy loop).
 */
import { buffer } from 'node:stream/consumers'

function normalizeBackendOrigin (req) {
  const trimEnv = (val) => {
    if (!val) return ''
    let s = String(val).trim().replace(/\/$/, '')
    if (s.toLowerCase().endsWith('/api')) s = s.slice(0, -4)
    if (!s) return ''
    if (!/^https?:\/\//i.test(s)) s = `https://${s}`
    return s
  }

  const explicit = trimEnv(process.env.BACKEND_API_URL)
  if (explicit) return explicit

  const fromVite = trimEnv(process.env.VITE_API_BASE_URL)
  if (!fromVite) return ''

  const requestHost = String(
    req.headers['x-forwarded-host'] || req.headers.host || ''
  )
    .split(',')[0]
    .trim()
    .replace(/:\d+$/, '')
  try {
    const u = new URL(fromVite)
    if (requestHost && u.hostname === requestHost) {
      return ''
    }
  } catch (_) {
    return ''
  }
  return fromVite
}

export default async function handler (req, res) {
  const base = normalizeBackendOrigin(req)
  if (!base) {
    res.status(503).json({
      error: 'Backend proxy not configured',
      hint:
        'On this frontend Vercel project set BACKEND_API_URL to your Express backend origin only (e.g. https://your-api.vercel.app, no /api suffix). ' +
        'Do not use the frontend URL here — that causes a proxy loop. ' +
        'Alternatively set VITE_API_BASE_URL at build time to the backend URL so the browser calls the API directly (and set FRONTEND_ORIGIN on the backend for CORS).'
    })
    return
  }

  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost'
  const proto = req.headers['x-forwarded-proto'] || 'https'
  const incoming = new URL(req.url || '/', `${proto}://${host}`)
  const destUrl = `${base}${incoming.pathname}${incoming.search}`

  let bodyBuf
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    try {
      bodyBuf = await buffer(req)
    } catch (_) {
      bodyBuf = undefined
    }
  }

  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) {
    if (v == null) continue
    const lk = k.toLowerCase()
    if (['host', 'connection', 'content-length'].includes(lk)) continue
    if (Array.isArray(v)) v.forEach((x) => headers.append(k, x))
    else headers.set(k, v)
  }

  const init = { method: req.method, headers, redirect: 'manual' }
  if (bodyBuf && bodyBuf.length) init.body = bodyBuf

  let r
  try {
    r = await fetch(destUrl, init)
  } catch (e) {
    res.status(502).json({ error: 'Proxy fetch failed', detail: String(e?.message || e) })
    return
  }

  res.status(r.status)
  r.headers.forEach((value, key) => {
    if (key.toLowerCase() === 'transfer-encoding') return
    res.setHeader(key, value)
  })
  const out = Buffer.from(await r.arrayBuffer())
  res.send(out)
}
