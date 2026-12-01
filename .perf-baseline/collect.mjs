// Helper evaluated in-page after navigation. Usage:
// await window.__collectPerf('Login','dev','cold',1)
export const COLLECT_SRC = `
window.__collectPerf = async function(page, build, mode, run){
  await new Promise(r => setTimeout(r, 800));
  const nav = performance.getEntriesByType('navigation')[0];
  const resources = performance.getEntriesByType('resource');
  const api = resources.filter(r => /\\/api\\//.test(r.name));
  const fs = resources.filter(r => /firestore\\.googleapis|identitytoolkit|securetoken\\.googleapis/.test(r.name));
  const js = resources.filter(r => r.initiatorType==='script' || /\\.m?js(\\?|$)/.test(r.name));
  const sum = (a,k)=>a.reduce((x,y)=>x+(y[k]||0),0);
  const fcp = (performance.getEntriesByName('first-contentful-paint')[0]||{}).startTime;
  const lcp = (performance.getEntriesByType('largest-contentful-paint').slice(-1)[0]||{}).startTime;
  const text = document.body ? document.body.innerText : '';
  const loading = /\\bLoading\\b/i.test(text);
  return {
    page, build, mode, run,
    href: location.href,
    meaningfulDataMs: window.__meaningfulAt != null ? Math.round(window.__meaningfulAt) : (fcp!=null?Math.round(fcp):null),
    meaningfulSource: window.__meaningfulAt != null ? 'observer' : 'fcp-fallback',
    navDurationMs: nav ? Math.round(nav.duration) : null,
    dclMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
    loadMs: nav ? Math.round(nav.loadEventEnd) : null,
    ttfbMs: nav ? Math.round(nav.responseStart - nav.requestStart) : null,
    fcpMs: fcp!=null?Math.round(fcp):null,
    lcpMs: lcp!=null?Math.round(lcp):null,
    apiCalls: api.length,
    apiTotalMs: Math.round(sum(api,'duration')),
    apiMaxMs: api.length ? Math.round(Math.max(...api.map(r=>r.duration))) : 0,
    apiPaths: api.map(r => ({path: r.name.replace(location.origin,'').split('?')[0], ms: Math.round(r.duration), bytes: r.transferSize||0})),
    firestoreRequests: fs.length,
    firestoreTotalMs: Math.round(sum(fs,'duration')),
    firestoreBytes: sum(fs,'transferSize'),
    dataFetchMs: Math.round(sum(api,'duration') + sum(fs,'duration')),
    jsTransferKB: Math.round(sum(js,'transferSize')/1024),
    resourceCount: resources.length,
    loadingTextPresent: loading,
    bodyChars: text.length,
    hasToken: !!localStorage.getItem('tms_token')
  };
};
true;
`
