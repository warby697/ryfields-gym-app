// Jump links scroll smoothly and never leave "#something" in the address bar.
// Arriving from another page with a #section: scroll to it, then tidy the address.
(function () {
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches
  function go(id) {
    setTimeout(function () {
      if (id === 'top') return window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' })
      var el = document.getElementById(id)
      if (el && !el.hidden) el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
    }, 40)
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href^="#"]')
    if (!a || a.hasAttribute('data-open') || e.defaultPrevented) return
    var id = a.getAttribute('href').slice(1)
    if (id && (id === 'top' || document.getElementById(id))) { e.preventDefault(); go(id) }
  })
  if (location.hash) {
    var id = location.hash.slice(1)
    window.arrivedFor = id
    history.replaceState(null, '', location.pathname + location.search)
    if (document.readyState === 'complete') go(id)
    else window.addEventListener('load', function () { go(id) })
  }
})()
