import puppeteer from 'puppeteer-core'
import { writeFileSync } from 'fs'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const CLASS_ID = 'M76tkfnbpaAxsGBaupbi'

const median = (arr) => {
  const a = [...arr].sort((x, y) => x - y)
  const m = Math.floor(a.length / 2)
  return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2)
}

async function measureOnce(browser, url, readyFn, mode) {
  const page = await browser.newPage()
  if (mode === 'cold') await page.setCacheEnabled(false)
  else await page.setCacheEnabled(true)

  const navStart = Date.now()
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  let meaningfulMs = null
  const t0 = Date.now()
  try {
    await page.waitForFunction(readyFn, { timeout: 30000 })
    meaningfulMs = Date.now() - t0
  } catch {
    meaningfulMs = null
  }
  // Allow async API/firestore calls after first paint
  await new Promise((r) => setTimeout(r, 2500))

  const metrics = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0]
    const resources = performance.getEntriesByType('resource')
    const apiRes = resources.filter((r) => /\/api\//.test(r.name))
    const fsRes = resources.filter((r) =>
      /firestore\.googleapis|identitytoolkit|securetoken\.googleapis/.test(r.name)
    )
    const js = resources.filter(
      (r) => r.initiatorType === 'script' || /\.m?js(\?|$)/.test(r.name)
    )
    const sum = (a, k) => a.reduce((x, y) => x + (y[k] || 0), 0)
    const fcp = (performance.getEntriesByName('first-contentful-paint')[0] || {}).startTime
    const lcp = (performance.getEntriesByType('largest-contentful-paint').slice(-1)[0] || {})
      .startTime
    return {
      navDurationMs: nav ? Math.round(nav.duration) : null,
      dclMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
      loadMs: nav ? Math.round(nav.loadEventEnd) : null,
      ttfbMs: nav ? Math.round(nav.responseStart - nav.requestStart) : null,
      fcpMs: fcp != null ? Math.round(fcp) : null,
      lcpMs: lcp != null ? Math.round(lcp) : null,
      apiFromPerf: apiRes.map((r) => ({
        path: r.name.replace(location.origin, '').split('?')[0],
        ms: Math.round(r.duration),
        bytes: r.transferSize || 0
      })),
      apiCalls: apiRes.length,
      apiTotalMs: Math.round(sum(apiRes, 'duration')),
      firestoreRequests: fsRes.length,
      firestoreTotalMs: Math.round(sum(fsRes, 'duration')),
      firestoreBytes: sum(fsRes, 'transferSize'),
      jsTransferKB: Math.round(sum(js, 'transferSize') / 1024),
      resourceCount: resources.length,
      hasToken: !!localStorage.getItem('tms_token'),
      bodyLen: (document.body?.innerText || '').length
    }
  })

  const dataFetchMs = (metrics.apiTotalMs || 0) + (metrics.firestoreTotalMs || 0)
  await page.close()
  return {
    wallNavMs: Date.now() - navStart,
    meaningfulWaitMs: meaningfulMs,
    dataFetchMs,
    ...metrics
  }
}

const scenarios = [
  {
    page: 'Login',
    build: 'dev',
    url: 'http://localhost:3000/login',
    ready: () => /Admin Login/i.test(document.body?.innerText || '')
  },
  {
    page: 'Login',
    build: 'prod-preview',
    url: 'http://127.0.0.1:4173/login',
    ready: () => /Admin Login/i.test(document.body?.innerText || '')
  },
  {
    page: 'Public Lesson Submission',
    build: 'dev',
    url: `http://localhost:3000/lesson/${CLASS_ID}`,
    ready: () => !!document.querySelector('form') && (document.body?.innerText || '').length > 100
  },
  {
    page: 'Public Lesson Submission',
    build: 'prod-preview',
    url: `http://127.0.0.1:4173/lesson/${CLASS_ID}`,
    ready: () => !!document.querySelector('form') && (document.body?.innerText || '').length > 100
  }
]

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage']
})

const all = []
for (const s of scenarios) {
  for (const mode of ['cold', 'warm']) {
    const runs = []
    for (let i = 1; i <= 3; i++) {
      const sep = s.url.includes('?') ? '&' : '?'
      const r = await measureOnce(browser, `${s.url}${sep}r=${mode}${i}`, s.ready, mode)
      runs.push(r)
      console.log(
        s.page,
        s.build,
        mode,
        i,
        'loadMs',
        r.loadMs,
        'fcp',
        r.fcpMs,
        'meaningfulWait',
        r.meaningfulWaitMs,
        'api',
        r.apiCalls,
        'fsReq',
        r.firestoreRequests,
        'jsKB',
        r.jsTransferKB
      )
    }
    const pick = (key) => runs.map((r) => r[key]).filter((v) => typeof v === 'number')
    const med = (key) => {
      const a = pick(key)
      return a.length ? median(a) : null
    }
    all.push({
      page: s.page,
      build: s.build,
      mode,
      median: {
        loadMs: med('loadMs'),
        fcpMs: med('fcpMs'),
        lcpMs: med('lcpMs'),
        meaningfulWaitMs: med('meaningfulWaitMs'),
        dataFetchMs: med('dataFetchMs'),
        apiCalls: med('apiCalls'),
        apiTotalMs: med('apiTotalMs'),
        firestoreRequests: med('firestoreRequests'),
        firestoreTotalMs: med('firestoreTotalMs'),
        firestoreBytes: med('firestoreBytes'),
        jsTransferKB: med('jsTransferKB'),
        wallNavMs: med('wallNavMs')
      },
      sampleApiPaths: runs[0].apiFromPerf,
      runs
    })
  }
}

await browser.close()
writeFileSync('./puppeteer-unauth.json', JSON.stringify(all, null, 2))
console.log('WROTE puppeteer-unauth.json')
