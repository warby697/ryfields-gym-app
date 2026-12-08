// Website analytics, only after the visitor says yes.
// Google Analytics (visits and where they came from), Microsoft Clarity (clicks, scrolling,
// recordings) and the Meta Pixel (advert results). Nothing loads until Accept is pressed.
// Fill in the IDs below; any left blank is skipped. With all three blank the bar never shows.
(function () {
  var IDS = {
    ga: 'G-JYW0HX8418',      // Google Analytics (Ryfields Gym account, ryfieldsgym.com property)
    clarity: 'znyj7podaj',   // Microsoft Clarity project "Ryfields Gym website"
    pixel: '1780669710370863', // Meta dataset "RyfieldsGymWebsite"
  }
  var KEY = 'ryf-consent'
  var queue = [], loaded = false
  var any = IDS.ga || IDS.clarity || IDS.pixel

  // Pages call this for the moments that matter (joined, booked a class...).
  // Held until consent, dropped if the visitor said no.
  window.ryfTrack = function (name, params) {
    if (!loaded) { queue.push([name, params || {}]); return }
    send(name, params || {})
  }
  function send(name, p) {
    if (window.gtag) gtag('event', name, p)
    if (window.fbq) {
      var meta = { sign_up: 'CompleteRegistration', purchase: 'Purchase', lead: 'Lead', begin_checkout: 'InitiateCheckout' }[name]
      if (meta) fbq('track', meta, p.value ? { value: p.value, currency: 'GBP' } : {})
    }
    if (window.clarity) clarity('event', name)
  }
  function addScript(src) { var s = document.createElement('script'); s.async = true; s.src = src; document.head.appendChild(s) }

  function load() {
    if (loaded || !any) return
    loaded = true
    if (IDS.ga) {
      window.dataLayer = window.dataLayer || []
      window.gtag = function () { dataLayer.push(arguments) }
      gtag('js', new Date()); gtag('config', IDS.ga)
      addScript('https://www.googletagmanager.com/gtag/js?id=' + IDS.ga)
    }
    if (IDS.clarity) {
      window.clarity = window.clarity || function () { (window.clarity.q = window.clarity.q || []).push(arguments) }
      addScript('https://www.clarity.ms/tag/' + IDS.clarity)
      // Tell Clarity the visitor said yes, so it records with cookies (UK/EU consent rules).
      clarity('consentv2', { ad_Storage: 'granted', analytics_Storage: 'granted' })
    }
    if (IDS.pixel) {
      var n = window.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments) }
      if (!window._fbq) window._fbq = n
      n.push = n; n.loaded = true; n.version = '2.0'; n.queue = []
      addScript('https://connect.facebook.net/en_US/fbevents.js')
      // Page visits and the events below only: stop Meta reading buttons and form fields by itself.
      fbq('set', 'autoConfig', false, IDS.pixel)
      fbq('init', IDS.pixel); fbq('track', 'PageView')
    }
    queue.splice(0).forEach(function (e) { send(e[0], e[1]) })
  }

  function choose(yes) {
    try { localStorage.setItem(KEY, yes ? 'yes' : 'no') } catch (e) {}
    var dom = /(^|.)ryfieldsgym.com$/.test(location.hostname) ? '; domain=.ryfieldsgym.com' : ''
    document.cookie = KEY + '=' + (yes ? 'yes' : 'no') + '; max-age=31536000; path=/; SameSite=Lax' + dom
    var bar = document.getElementById('ryf-consent'); if (bar) bar.remove()
    if (yes) load(); else if (loaded) location.reload()
  }

  function bar() {
    if (document.getElementById('ryf-consent')) return
    var css = document.createElement('style')
    css.textContent = '#ryf-consent{position:fixed;left:16px;right:16px;bottom:16px;z-index:9999;max-width:560px;margin:0 auto;background:#0C2E12;color:#fff;border:1px solid rgba(169,207,58,.45);border-radius:0 24px;padding:18px 20px;box-shadow:0 18px 40px rgba(0,0,0,.35);font:15px/1.5 Inter,"Helvetica Neue",Arial,sans-serif}' +
      '#ryf-consent b{display:block;font-family:Figtree,"Helvetica Neue",Arial,sans-serif;font-style:italic;font-weight:800;font-size:19px;margin-bottom:4px}' +
      '#ryf-consent p{margin:0 0 14px;color:rgba(255,255,255,.85)}#ryf-consent a{color:#A9CF3A}' +
      '#ryf-consent .r{display:flex;gap:10px;flex-wrap:wrap}#ryf-consent button{flex:1;min-width:120px;cursor:pointer;font-family:Figtree,"Helvetica Neue",Arial,sans-serif;font-style:italic;font-weight:800;font-size:16px;padding:12px 18px;border-radius:0 14px;border:2px solid #A9CF3A}' +
      '#ryf-consent .y{background:#A9CF3A;color:#0C2E12}#ryf-consent .n{background:transparent;color:#fff;border-color:rgba(255,255,255,.35)}'
    document.head.appendChild(css)
    var d = document.createElement('div')
    d.id = 'ryf-consent'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'Cookies')
    d.innerHTML = '<b>Help us improve our website?</b><p>We\'d like to use cookies to see how people use our site, how our adverts are doing, and to show you our adverts on Facebook and Instagram later. Nothing is used unless you say yes. <a href="https://app.ryfieldsgym.com/privacy">More info</a></p>' +
      '<div class="r"><button type="button" class="n">No thanks</button><button type="button" class="y">Accept</button></div>'
    d.querySelector('.y').onclick = function () { choose(true) }
    d.querySelector('.n').onclick = function () { choose(false) }
    document.body.appendChild(d)
  }

  // "Cookie settings" next to Privacy in the footer, to change your mind later.
  function footerLink() {
    var f = document.querySelector('footer a[href*="/privacy"]')
    if (!f || document.getElementById('ryf-cookie-link')) return
    var a = document.createElement('a'); a.href = '#'; a.id = 'ryf-cookie-link'; a.textContent = 'Cookie settings'
    a.onclick = function (e) { e.preventDefault(); bar() }
    f.parentNode.insertBefore(document.createTextNode(' · '), f.nextSibling)
    f.parentNode.insertBefore(a, f.nextSibling.nextSibling)
  }

  function start() {
    if (!any) return
    footerLink()
    var m = document.cookie.match(/(?:^|; )ryf-consent=(yes|no)/), c = m ? m[1] : null
    if (!c) try { c = localStorage.getItem(KEY) } catch (e) {}
    if (c === 'yes') load(); else if (c !== 'no') bar()
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start()
})()
