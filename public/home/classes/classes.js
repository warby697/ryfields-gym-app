// The classes page: a month calendar of real classes from the gym system.
// Tap a class: non-members pay £5 on the page and are booked; members go to the app
// and book with their class credits.
(function () {
  var FEED = '/.netlify/functions/public-timetable?format=json', API = '/.netlify/functions/join-api'
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  var $ = function (id) { return document.getElementById(id) }
  var rm = matchMedia('(prefers-reduced-motion: reduce)').matches, G = window.gsap && !rm ? window.gsap : null
  var grid = $('grid'), legend = $('legend'), pop = $('pop'), agenda = $('agenda')
  var byDay = {}, all = [], kinds = {}, about = {}, months = [], mi = 0, filter = null, sel = null, today = '', stripeKey = null, priceMinor = 500

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] }) }
  function pound(m) { return '£' + (m % 100 ? (m / 100).toFixed(2) : m / 100) }
  // London date and time for a moment, whatever the visitor's own clock says.
  var fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  function london(ms) { var p = {}; fmt.formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value }); return { date: p.year + '-' + p.month + '-' + p.day, time: p.hour + ':' + p.minute } }
  function parse(d) { var p = d.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]) }
  function iso(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2) }
  function nice(d) { var x = parse(d); return DAYS[x.getDay()] + ' ' + x.getDate() + ' ' + MONTHS[x.getMonth()] }
  function short(name) { return name.split(' (')[0].replace(/ Weekly$/i, '').replace(/\s[–-]\s.*$/, '') }
  function keyOf(name) { return short(name).toLowerCase().replace(/[^a-z0-9]+/g, '-') }
  function spacesText(e) {
    if (e.cancelled) return 'Cancelled'
    if (e.ticketed) return 'Special event: tickets in the app'
    if (e.spaces === null) return 'Spaces available'
    if (e.spaces === 0) return 'Full'
    return e.spaces <= 3 ? 'Only ' + e.spaces + (e.spaces === 1 ? ' space left' : ' spaces left') : 'Spaces available'
  }
  var low = function (e) { return !e.cancelled && e.spaces !== null && e.spaces <= 3 }

  // ---------- Calendar ----------
  function render(dir) {
    var y = months[mi][0], m = months[mi][1], first = new Date(y, m, 1), lead = (first.getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate(), h = '', count = 0
    for (var b = 0; b < lead; b++) h += '<div class="day blank"></div>'
    for (var d = 1; d <= n; d++) {
      var key = iso(new Date(y, m, d)), ev = byDay[key] || [], cls = 'day' + (key < today ? ' past' : '') + (key === today ? ' today' : '')
      h += '<div class="' + cls + '" data-d="' + key + '"><span class="n">' + d + '</span>'
      ev.forEach(function (e) {
        if (!e.cancelled) count++
        h += '<button class="chip' + (e.cancelled ? ' off' : low(e) ? ' low' : '') + '" data-k="' + e.k + '" data-i="' + e.i + '" aria-label="' + esc(e.name + ', ' + nice(key) + ' at ' + e.time + ', ' + spacesText(e)) + '"><time>' + e.time + '</time><span>' + esc(short(e.name)) + '</span></button>'
      })
      h += '<span class="dots">' + ev.map(function (e) { return '<i' + (e.cancelled ? ' class="off"' : '') + '></i>' }).join('') + '</span></div>'
    }
    grid.innerHTML = h
    $('mname').textContent = MONTHS[m] + ' ' + y
    $('count').textContent = count + (count === 1 ? ' class' : ' classes') + ' on the timetable'
    $('prev').disabled = mi === 0; $('next').disabled = mi === months.length - 1
    var monthKey = iso(first).slice(0, 7)
    sel = today.slice(0, 7) === monthKey ? today : (Object.keys(byDay).sort().filter(function (k) { return k.slice(0, 7) === monthKey })[0] || iso(first))
    applyFilter(); markSel(); hide(true)
    if (G) {
      G.from(grid.querySelectorAll('.day:not(.blank)'), { y: 18, autoAlpha: 0, duration: .5, ease: 'power3.out', stagger: { each: .018, from: dir < 0 ? 'end' : 'start' }, clearProps: 'all' })
      G.from(grid.querySelectorAll('.chip'), { x: -10, autoAlpha: 0, duration: .45, ease: 'power3.out', stagger: .012, delay: .25, clearProps: 'all' })
    }
  }
  function markSel() { [].forEach.call(grid.querySelectorAll('.day'), function (d) { d.classList.toggle('sel', d.dataset.d === sel) }) }
  function mark(k) {
    [].forEach.call(grid.querySelectorAll('.chip'), function (c) { c.classList.toggle('match', !!k && c.dataset.k === k) });
    [].forEach.call(grid.querySelectorAll('.day'), function (d) { d.classList.toggle('has-match', !!k && !!d.querySelector('.chip[data-k="' + k + '"]')) })
  }
  function applyFilter() { grid.classList.remove('hl'); grid.classList.toggle('filtered', !!filter); mark(filter); renderAgenda(); markStrip() }

  // ---------- Phones: day strip ----------
  var strip = $('strip'), SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  function renderStrip() {
    var dates = Object.keys(byDay).sort(), last = dates[dates.length - 1] || today, h = '', d = parse(today)
    while (iso(d) <= last) {
      var key = iso(d), ev = byDay[key] || []
      h += '<button class="sd' + (key === today ? ' today' : '') + '" role="tab" data-d="' + key + '" aria-label="' + nice(key) + ', ' + ev.length + (ev.length === 1 ? ' class' : ' classes') + '"><small>' + (key === today ? 'Today' : SHORT[d.getDay()]) + '</small><b>' + d.getDate() + '</b><i>' + ev.map(function () { return '<span></span>' }).join('') + '</i></button>'
      d.setDate(d.getDate() + 1)
    }
    strip.innerHTML = h
    // Start on today, or the next day that has a class on.
    if (!(byDay[today] || []).some(function (e) { return !e.cancelled })) sel = dates.filter(function (k) { return k >= today && byDay[k].some(function (e) { return !e.cancelled }) })[0] || today
    else sel = today
    markStrip(); renderAgenda()
  }
  function markStrip() {
    [].forEach.call(strip.children, function (b) {
      var ev = (byDay[b.dataset.d] || []).filter(function (e) { return !filter || e.k === filter })
      b.setAttribute('aria-selected', String(b.dataset.d === sel)); b.classList.toggle('none', !ev.length)
    })
    var on = strip.querySelector('[aria-selected="true"]')
    if (on && strip.offsetParent) strip.scrollTo({ left: Math.max(0, on.offsetLeft - 24), behavior: rm ? 'auto' : 'smooth' })
    if (sel) $('mname').textContent = MONTHS[parse(sel).getMonth()] + ' ' + parse(sel).getFullYear()
    if (typeof stripSteps === 'function') stripSteps()
  }
  strip.addEventListener('click', function (e) {
    var b = e.target.closest('.sd'); if (!b) return
    sel = b.dataset.d; markStrip(); renderAgenda(); markSel()
    if (G) G.from(agenda.children, { y: 14, autoAlpha: 0, duration: .35, ease: 'power3.out', stagger: .05, clearProps: 'all' })
  })
  function bookButton(e, cls) {
    if (e.cancelled) return '<span></span>'
    return '<button class="btn' + (cls || '') + '" type="button" data-book="' + e.i + '">' + (e.ticketed ? 'Tickets' : e.spaces === 0 ? 'Full' : 'Book') + '</button>'
  }
  function renderAgenda() {
    var ev = (byDay[sel] || []).filter(function (e) { return !filter || e.k === filter })
    var h = '<h3>' + nice(sel) + '</h3>'
    if (!ev.length) h += '<p class="none">No ' + (filter ? esc(kinds[filter].s) + ' ' : '') + 'classes on this day.</p>'
    ev.forEach(function (e) {
      h += '<div class="item' + (e.cancelled ? ' off' : '') + '"><time>' + e.time + '</time><div><b>' + esc(e.name) + '</b><small>' + esc(e.location) + (e.instructor ? ' · ' + esc(e.instructor) : '') + '</small><br><small' + (e.cancelled || low(e) ? ' class="low"' : '') + '>' + spacesText(e) + '</small></div>' + bookButton(e) + '</div>'
    })
    agenda.innerHTML = h
  }

  // ---------- Desktop hover card ----------
  var timer = null, cur = null
  function show(chip) {
    clearTimeout(timer); if (cur === chip && pop.classList.contains('on')) return
    if (cur) cur.classList.remove('open'); cur = chip; chip.classList.add('open')
    var e = all[+chip.dataset.i]
    pop.innerHTML = '<h3>' + esc(e.name) + '</h3><p class="when">' + nice(e.date) + ' · ' + e.time + '</p>' +
      '<dl><dt>Where</dt><dd>' + esc(e.location) + '</dd>' + (e.instructor ? '<dt>With</dt><dd>' + esc(e.instructor) + '</dd>' : '') + '<dt>Spaces</dt><dd' + (e.cancelled || low(e) ? ' class="low"' : '') + '>' + spacesText(e) + '</dd></dl>' +
      (e.cancelled ? '<p class="off">This class is not running.</p>'
        : e.ticketed ? '<button class="btn light" type="button" data-book="' + e.i + '">Get tickets <span class="arr">→</span></button>'
        : e.spaces === 0 ? '<p class="off">This class is full.</p>'
        : '<p class="price">' + pound(priceMinor) + ' drop-in, booked in a minute. Members book free with their class credits.</p><button class="btn light" type="button" data-book="' + e.i + '">Book this class <span class="arr">→</span></button>')
    var r = chip.getBoundingClientRect(), pw = 310, ph = pop.offsetHeight, x = r.right + 12
    if (x + pw > window.innerWidth - 10) x = r.left - pw - 12
    if (x < 10) x = Math.max(10, Math.min(window.innerWidth - pw - 10, r.left))
    var y = Math.max(10, Math.min(window.innerHeight - ph - 10, r.top - 24))
    pop.style.left = x + 'px'; pop.style.top = y + 'px'; pop.classList.add('on')
    if (G) { G.killTweensOf(pop); G.fromTo(pop, { opacity: 0, scale: .94, y: 8, transformOrigin: (x > r.left ? '0%' : '100%') + ' 20%' }, { opacity: 1, scale: 1, y: 0, duration: .28, ease: 'power3.out' }) }
  }
  function hide(now) { clearTimeout(timer); timer = setTimeout(function () { pop.classList.remove('on'); if (cur) { cur.classList.remove('open'); cur = null } }, now ? 0 : 160) }

  // ---------- Booking sheet ----------
  var current = null, checkout = null, busy = false
  function openSheet(e) {
    hide(true)
    // Ticketed events have their own ticket page in the app.
    if (e.ticketed && e.book) { location.href = e.book; return }
    current = e
    $('sheetWhen').textContent = nice(e.date) + ' · ' + e.time
    $('sheetTitle').textContent = e.name
    $('sheetMeta').innerHTML = esc(e.location) + (e.instructor ? ' · with ' + esc(e.instructor) : '') + ' · <span' + (low(e) ? ' class="low"' : '') + '>' + spacesText(e) + '</span>'
    var text = about[e.name]
    $('sheetAbout').hidden = !text
    if (text) $('sheetAboutText').innerHTML = text.split(/\n\s*\n/).map(function (p) { return '<p>' + esc(p) + '</p>' }).join('')
    var problem = e.cancelled ? 'This class is not running.' : e.spaces === 0 ? 'Sorry, this class is full. Members can join the waiting list in the app.' : ''
    $('sheetOff').hidden = !problem; $('sheetOff').textContent = problem
    $('dropForm').hidden = !!problem
    $('sheetMember').href = e.member || 'https://app.ryfieldsgym.com/'
    $('sheetMember').textContent = e.spaces === 0 ? 'Members: join the waiting list in the app →' : 'Already a member? Book with your class credits in the app →'
    $('sheetMember').hidden = e.cancelled
    $('dropBtn').innerHTML = 'Pay ' + pound(priceMinor) + ' and book <span class="arr">→</span>'
    resetPay()
    $('sheetBg').hidden = false; $('sheet').hidden = false
    document.body.style.overflow = 'hidden'
    if (G) G.from('#sheet', { y: 30, autoAlpha: 0, duration: .35, ease: 'power3.out', clearProps: 'transform,opacity,visibility' })
    setTimeout(function () { var f = $('dropForm').firstName; if (!problem && f && matchMedia('(min-width:861px)').matches) f.focus() }, 50)
  }
  function closeSheet() { resetPay(); $('sheetBg').hidden = true; $('sheet').hidden = true; document.body.style.overflow = ''; current = null }
  function resetPay() {
    if (checkout) { try { checkout.destroy() } catch (x) {} checkout = null }
    $('dropPay').hidden = true; $('dropPay').innerHTML = ''; $('dropErr').hidden = true
    $('dropBtn').disabled = false
    if (current && !current.cancelled && current.spaces !== 0) $('dropForm').hidden = false
  }
  $('sheetX').addEventListener('click', closeSheet)
  $('sheetBg').addEventListener('click', closeSheet)
  $('dropForm').addEventListener('submit', function (ev) {
    ev.preventDefault()
    if (!current || busy) return
    var f = ev.target, err = $('dropErr'), btn = $('dropBtn')
    if (!f.firstName.value.trim() || !f.lastName.value.trim()) { err.textContent = 'Please give your first and last name.'; err.hidden = false; return }
    busy = true; btn.disabled = true; btn.textContent = 'Opening the card payment…'; err.hidden = true
    var canEmbed = Boolean(stripeKey && window.Stripe)
    if (window.ryfTrack) ryfTrack('begin_checkout', { item: 'drop-in class' })
    fetch(API + '?action=dropin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: current.id, firstName: f.firstName.value, lastName: f.lastName.value, embedded: canEmbed }) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || 'Something went wrong.'); return j }) })
      .then(function (res) {
        if (canEmbed && res.clientSecret) {
          return Stripe(stripeKey).initEmbeddedCheckout({ fetchClientSecret: function () { return Promise.resolve(res.clientSecret) } }).then(function (c) {
            checkout = c; f.hidden = true; $('dropPay').hidden = false; c.mount('#dropPay')
          })
        }
        if (res.url) { location.href = res.url; return }
        throw new Error('The card payment would not open. Please try again.')
      })
      .catch(function (e2) { err.textContent = e2.message; err.hidden = false; btn.disabled = false; btn.innerHTML = 'Pay ' + pound(priceMinor) + ' and book <span class="arr">→</span>' })
      .then(function () { busy = false })
  })
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { if (!$('sheet').hidden) closeSheet(); else hide(true) } })
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-book]'); if (b) { openSheet(all[+b.dataset.book]); return }
    if (!e.target.closest('.chip') && !pop.contains(e.target)) hide(true)
  })

  // ---------- Events ----------
  legend.addEventListener('click', function (e) {
    var b = e.target.closest('.lg'); if (!b) return; filter = b.dataset.k || null;
    [].forEach.call(legend.children, function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false') }); applyFilter()
  })
  legend.addEventListener('mouseover', function (e) { var b = e.target.closest('.lg'); if (!b || filter || !b.dataset.k) return; mark(b.dataset.k); grid.classList.add('hl') })
  legend.addEventListener('mouseout', function () { if (filter) return; grid.classList.remove('hl'); mark(null) })
  grid.addEventListener('click', function (e) {
    var chip = e.target.closest('.chip')
    if (chip) { openSheet(all[+chip.dataset.i]); return }
    var d = e.target.closest('.day'); if (!d || d.classList.contains('blank')) return
    sel = d.dataset.d; markSel(); renderAgenda()
    if (G) G.from(agenda.children, { y: 14, autoAlpha: 0, duration: .4, ease: 'power3.out', stagger: .05, clearProps: 'all' })
  })
  grid.addEventListener('mouseover', function (e) { var c = e.target.closest('.chip'); if (c) show(c) })
  grid.addEventListener('mouseout', function (e) { if (e.target.closest('.chip')) hide() })
  grid.addEventListener('focusin', function (e) { var c = e.target.closest('.chip'); if (c) show(c) })
  pop.addEventListener('mouseenter', function () { clearTimeout(timer) })
  pop.addEventListener('mouseleave', function () { hide() })
  window.addEventListener('scroll', function () { if (pop.classList.contains('on')) hide(true) }, { passive: true })
  var phone = matchMedia('(max-width:860px)')
  // Phones: the arrows jump the day strip to the start of the month before or after.
  function stripMonth(step) {
    var at = (sel || today).slice(0, 7), keys = [].map.call(strip.children, function (b) { return b.dataset.d })
    var months2 = keys.map(function (k) { return k.slice(0, 7) }).filter(function (m, i, a) { return a.indexOf(m) === i })
    var want = months2[months2.indexOf(at) + step]; if (!want) return
    var inMonth = keys.filter(function (k) { return k.slice(0, 7) === want })
    sel = inMonth.filter(function (k) { return (byDay[k] || []).some(function (e) { return !e.cancelled && (!filter || e.k === filter) }) })[0] || inMonth[0]
    markStrip(); renderAgenda()
    if (G) G.from(agenda.children, { y: 14, autoAlpha: 0, duration: .35, ease: 'power3.out', stagger: .05, clearProps: 'all' })
  }
  function stripSteps() {
    if (!phone.matches || !strip.children.length) return
    var at = (sel || today).slice(0, 7), first = strip.firstElementChild.dataset.d.slice(0, 7), last = strip.lastElementChild.dataset.d.slice(0, 7)
    $('prev').disabled = at <= first; $('next').disabled = at >= last
  }
  $('prev').addEventListener('click', function () { if (phone.matches) return stripMonth(-1); if (mi > 0) { mi--; render(-1) } })
  $('next').addEventListener('click', function () { if (phone.matches) return stripMonth(1); if (mi < months.length - 1) { mi++; render(1) } })

  // ---------- Load ----------
  today = london(Date.now()).date
  fetch(API + '?action=info').then(function (r) { return r.json() }).then(function (d) { stripeKey = d.stripeKey || null }).catch(function () {})
  fetch(FEED).then(function (r) { if (!r.ok) throw new Error('feed'); return r.json() }).then(function (data) {
    priceMinor = data.dropInMinor || 500
    ;(data.weekly || []).forEach(function (w) { if (w.description) about[w.name] = w.description })
    data.sessions.forEach(function (s, i) {
      var t = london(s.at), k = keyOf(s.name)
      var e = { i: i, id: s.id, date: t.date, time: t.time, name: s.name, k: k, location: s.location, instructor: s.instructor, spaces: s.spaces, cancelled: s.cancelled, ticketed: s.ticketed, book: s.book, member: s.member }
      all.push(e); (byDay[t.date] = byDay[t.date] || []).push(e)
      if (!kinds[k]) kinds[k] = { s: short(s.name), by: s.instructor }
    })
    var lg = '<button class="lg" data-k="" aria-pressed="true">All classes</button>'
    Object.keys(kinds).forEach(function (k) { lg += '<button class="lg" data-k="' + k + '" aria-pressed="false">' + esc(kinds[k].s) + (kinds[k].by && kinds[k].by !== 'Becky' ? '<small>with ' + esc(kinds[k].by) + '</small>' : '') + '</button>' })
    legend.innerHTML = lg
    // Phones get a simple drop-down instead of the row of buttons.
    $('kindSel').innerHTML = '<option value="">All classes</option>' + Object.keys(kinds).map(function (k) { return '<option value="' + k + '">' + esc(kinds[k].s) + (kinds[k].by && kinds[k].by !== 'Becky' ? ' (with ' + esc(kinds[k].by) + ')' : '') + '</option>' }).join('')
    $('kindSel').addEventListener('change', function () {
      filter = this.value || null;
      [].forEach.call(legend.children, function (x) { x.setAttribute('aria-pressed', String((x.dataset.k || '') === (filter || ''))) })
      // Jump to the next day that class is on, rather than showing an empty day.
      var has = function (k) { return (byDay[k] || []).some(function (e) { return !filter || e.k === filter }) }
      if (filter && !has(sel)) sel = Object.keys(byDay).sort().filter(function (k) { return k >= today && has(k) })[0] || sel
      applyFilter(); markSel()
    })
    // This month, plus next month if classes are already up for it.
    var start = parse(today), last = all.length ? all[all.length - 1].date : today
    months = [[start.getFullYear(), start.getMonth()]]
    if (last.slice(0, 7) > today.slice(0, 7)) months.push(start.getMonth() === 11 ? [start.getFullYear() + 1, 0] : [start.getFullYear(), start.getMonth() + 1])
    $('asof').textContent = 'Live from our booking system. Spaces update as people book.'
    render(1)
    if (matchMedia('(max-width:860px)').matches) renderStrip()
    // Linked from the homepage's "classes this week": open that class ready to book.
    var want = new URLSearchParams(location.search).get('book')
    var hit = want && all.filter(function (e) { return e.id === want })[0]
    if (hit) setTimeout(function () { openSheet(hit) }, 300)
  }).catch(function () {
    grid.innerHTML = ''; agenda.innerHTML = '<p class="none">We could not load the timetable just now. Refresh, or ring 07868 306736.</p>'; agenda.style.display = 'block'
  })
  if (G) G.from('.band h1, .band .eyebrow, .band p, .band .facts span', { y: 24, autoAlpha: 0, duration: .8, ease: 'power3.out', stagger: .07 })
})()
