// The join page: live member counter, prices, and the three choices.
// Talks to /.netlify/functions/join-api. No login, no app needed.
(function () {
  var API = '/.netlify/functions/join-api'
  var params = new URLSearchParams(location.search), arrived = window.arrivedFor || location.hash.slice(1)
  var ref = params.get('r') || ''
  var info = null, plan = params.get('plan') || '', checkout = null, busy = false
  var $ = function (id) { return document.getElementById(id) }
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches

  function money(minor) { return '£' + (minor % 100 ? (minor / 100).toFixed(2) : String(minor / 100)) }
  function per(p) { return p.interval === 'annual' ? 'year' : 'month' }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] }) }
  function post(action, body) {
    return fetch(API + '?action=' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || 'Something went wrong.'); return j }) })
  }
  function showErr(el, msg) { el.textContent = msg; el.hidden = !msg }

  var WHAT = { gym: 'Unlimited gym, 1 class a week', gym_plus: 'Unlimited gym and classes', annual: 'Gym for a year' }

  // ---------- Counter ----------
  // Never shows the total: just the places left before we are full.
  var shownLeft = null, wasFull = false
  function renderCount(d) {
    var left = d.left, full = Boolean(d.full || left <= 0), pct = Math.min(100, Math.round(d.members / d.target * 100))
    $('bar').setAttribute('aria-valuenow', pct)
    $('barFill').style.width = pct + '%'
    setFull(full)
    if (full) { shownLeft = 0; return }
    $('leftWords').textContent = (left === 1 ? 'place' : 'places') + ' left before we’re full'
    var el = $('left')
    if (shownLeft === null || reduce || !window.gsap) el.textContent = left
    else if (left !== shownLeft) {
      var o = { v: shownLeft }
      gsap.to(o, { v: left, duration: 1.2, ease: 'power2.out', onUpdate: function () { el.textContent = Math.round(o.v) } })
      gsap.fromTo(el, { color: '#A9CF3A' }, { color: '#ffffff', duration: 2, delay: .4 })
    }
    shownLeft = left
  }
  // At capacity joining locks: a big "Full" and the waiting list instead.
  function setFull(full) {
    if (full === wasFull) return
    wasFull = full
    $('countBox').classList.toggle('full', full)
    $('left').textContent = full ? 'Full' : (shownLeft || '')
    $('countLbl').textContent = full ? 'Sorry' : 'Filling up'
    $('leftWords').textContent = full ? 'We’re at capacity. Joining is closed.' : ''
    $('countLive').textContent = full ? 'Waiting list open' : 'Once we’re full, joining closes'
    $('fullBox').hidden = !full; $('openBox').hidden = full
    $('offerLine').hidden = full || !(info && info.offer.live)
    document.querySelector('.choice.one h3').textContent = full ? 'Join the waiting list' : 'Join now'
    $('joinBlurb').textContent = full ? 'We’re full right now. Be first in when a place comes up.' : $('joinBlurb').textContent
    var words = full ? 'Join the waiting list ' : 'Join now '
    $('heroJoin').innerHTML = words + '<span>→</span>'; $('stickyBtn').innerHTML = words + '<span>→</span>'
    if (full) resetCheckout()
  }

  // ---------- Offer wording ----------
  function renderOffer(d) {
    var o = d.offer
    if (o.live) {
      if (d.full) $('offerLine').textContent = ''; else $('offerLine').textContent = 'This month: ' + money(o.depositMinor) + ' today, then nothing more until ' + o.firstPaymentLabel + '.'
      $('offerLine').hidden = Boolean(d.full)
      $('joinNote').textContent = 'Tap one and pay ' + money(o.depositMinor) + ' on the spot. Your card is then billed for your membership from ' + o.firstPaymentLabel + '. That is it: you are a member.'
      $('faqFive').textContent = 'Everything your membership includes, from today until ' + o.firstPaymentLabel + '. Your card is then billed for your membership from that day.'
    } else {
      $('joinBlurb').textContent = 'Pick a membership, pay your first month on the spot, start this week.'
      var faq = $('faqFiveWrap'); if (faq) faq.hidden = true
    }
    var gym = d.plans.filter(function (p) { return p.id === 'gym' })[0]
    if (gym) $('fromPrice').textContent = money(gym.priceMinor) + ' a month'
  }

  // ---------- Plans ----------
  // On a phone the button can sit just below the screen once a plan is picked: bring it up.
  function showJoinBtn() {
    setTimeout(function () {
      var btn = $('joinBtn'), r = btn.getBoundingClientRect()
      if (r.bottom > window.innerHeight - 24 || r.top < 0) btn.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
    }, 60)
  }
  function renderPlans(d) {
    var box = $('plans'); box.innerHTML = ''
    var gymPlan = d.plans.filter(function (x) { return x.id === 'gym' })[0]
    d.plans.forEach(function (p) {
      var lab = document.createElement('label'); lab.className = 'plan'
      lab.innerHTML = (p.id === 'annual' ? '<span class="flag">Best value</span>' : '') +
        '<input type="radio" name="plan" value="' + esc(p.id) + '"' + (p.id === plan ? ' checked' : '') + '>' +
        '<span class="box"><span class="name">' + esc(p.name) + '</span><span class="price">' + money(p.priceMinor) + '<small>/ ' + per(p) + '</small></span><span class="what">' + esc((WHAT[p.id] || '') + (p.id === 'annual' && gymPlan ? ', save ' + money(12 * gymPlan.priceMinor - p.priceMinor) : '')) + '</span></span>'
      box.appendChild(lab)
    })
    box.addEventListener('change', function (e) { if (e.target.name === 'plan') { plan = e.target.value; resetCheckout(); renderSum(); showJoinBtn() } })
    renderSum()
  }
  function renderSum() {
    var p = info && info.plans.filter(function (x) { return x.id === plan })[0], o = info && info.offer
    var btn = $('joinBtn'), sum = $('sum')
    if (!p) { sum.hidden = true; btn.disabled = true; btn.textContent = 'Choose a membership above'; return }
    sum.innerHTML = o.live
      ? '<b>Today: ' + money(o.depositMinor) + '.</b> Then ' + money(p.priceMinor) + ' a ' + per(p) + ' on the same card from ' + esc(o.firstPaymentLabel) + '. Cancel any time.'
      : '<b>Today: ' + money(p.priceMinor) + '</b>, then the same each ' + per(p) + '. Cancel any time.'
    sum.hidden = false
    btn.disabled = false
    btn.textContent = 'Join now: pay ' + money(o.live ? o.depositMinor : p.priceMinor) + ' →'
  }
  function resetCheckout() {
    if (checkout) { try { checkout.destroy() } catch (e) {} checkout = null }
    $('checkout').hidden = true; $('checkout').innerHTML = ''; $('joinBtn').hidden = false
  }
  $('joinBtn').addEventListener('click', function () {
    if (!plan || busy) return
    busy = true; var btn = $('joinBtn'), label = btn.textContent
    btn.disabled = true; btn.textContent = 'Opening the card payment…'; showErr($('joinErr'), '')
    var canEmbed = Boolean(info && info.stripeKey && window.Stripe)
    if (window.ryfTrack) ryfTrack('begin_checkout', { plan: plan })
    post('join', { plan: plan, ref: ref, embedded: canEmbed })
      .then(function (res) {
        if (canEmbed && res.clientSecret) {
          var stripe = Stripe(info.stripeKey)
          return stripe.initEmbeddedCheckout({ fetchClientSecret: function () { return Promise.resolve(res.clientSecret) } }).then(function (c) {
            checkout = c; $('checkout').hidden = false; btn.hidden = true; c.mount('#checkout')
            $('checkout').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
          })
        }
        if (res.url) { location.href = res.url; return }
        throw new Error('The card payment would not open. Please try again.')
      })
      .catch(function (e) { showErr($('joinErr'), e.message); btn.textContent = label; btn.disabled = false })
      .then(function () { busy = false })
  })

  // ---------- Look rounds ----------
  function renderSlots(d) {
    var box = $('slots'); box.innerHTML = ''
    if (!d.slots.length) { box.innerHTML = '<p class="small">No times up just now. Ring or text 07868 306736.</p>'; return }
    d.slots.forEach(function (s, i) {
      var lab = document.createElement('label'); lab.className = 'slot'
      lab.innerHTML = '<input type="radio" name="slot" value="' + s.at + '"' + (s.left ? '' : ' disabled') + '><span>' + esc(s.label) + '<small>' + (s.left ? (s.left === 1 ? '1 space left' : s.left + ' spaces') : 'Full') + '</small></span>'
      box.appendChild(lab)
    })
  }
  $('visitForm').addEventListener('submit', function (e) {
    e.preventDefault()
    var f = e.target, slot = f.querySelector('input[name=slot]:checked'), err = $('visitErr')
    if (!slot) return showErr(err, 'Please pick a time.')
    if (!f.firstName.value.trim() || !f.email.value.trim() || !f.phone.value.trim()) return showErr(err, 'Please give your name, email and mobile.')
    var btn = $('visitBtn'); btn.disabled = true; showErr(err, '')
    if (window.ryfTrack) ryfTrack('lead', { type: 'look round' })
    post('visit', { at: Number(slot.value), firstName: f.firstName.value, lastName: f.lastName.value, email: f.email.value, phone: f.phone.value, ref: ref, website: f.website.value })
      .then(function (res) {
        f.hidden = true
        var ok = $('visitOk'); ok.hidden = false
        ok.innerHTML = '<h4>See you ' + esc(res.when || 'soon') + '</h4><p>We have emailed you the details and will send a reminder the day before. Can’t see it? Check your junk folder and mark it as not junk. Ryfields Village, Orford, Warrington WA2 7GB.</p>' +
          '<div class="after"><a class="btn" href="/.netlify/functions/look-round-ics?at=' + Number(slot.value) + '">Add to my calendar</a>' +
          '<a class="btn ghost" href="https://www.google.com/maps/search/?api=1&query=Ryfields+Gym+WA2+7GB" target="_blank" rel="noopener">Get directions</a></div>'
      })
      .catch(function (e2) { showErr(err, e2.message); btn.disabled = false })
  })

  // ---------- Call back and waiting list ----------
  ;[$('callForm'), $('waitForm')].forEach(function (f) {
    f.addEventListener('submit', function (e) {
      e.preventDefault()
      var err = f.querySelector('.err'), btn = f.querySelector('button')
      if (!f.firstName.value.trim() || f.phone.value.replace(/D/g, '').length < 10) return showErr(err, 'Please give your first name and mobile number.')
      btn.disabled = true; showErr(err, '')
      post(f.dataset.kind, { firstName: f.firstName.value, phone: f.phone.value, email: f.email.value, ref: ref, website: f.website.value })
        .then(function () {
          f.innerHTML = f.dataset.kind === 'callback'
            ? '<h4>Thanks, ' + esc(f.firstName.value.trim()) + '</h4><p style="margin:0">Paul will ring you soon, usually the same day.</p>'
            : '<h4>You’re on the list</h4><p style="margin:0">We’ll ring you as soon as a place comes up.</p>'
        })
        .catch(function (e2) { showErr(err, e2.message); btn.disabled = false })
    })
  })

  // ---------- Not for me ----------
  var saidNo = false
  function notForMe() {
    if (saidNo) return; saidNo = true
    if (ref) post('notforme', { ref: ref }).catch(function () {})
  }

  // ---------- Choices ----------
  var panels = { join: $('joinPanel'), visit: $('visitPanel'), no: $('noPanel') }
  function open(which, scroll) {
    Object.keys(panels).forEach(function (k) { panels[k].hidden = k !== which })
    document.querySelectorAll('.choice').forEach(function (b) { b.setAttribute('aria-expanded', String(b.dataset.choice === which)) })
    if (which === 'no') notForMe()
    var target = panels[which]
    if (scroll !== false) setTimeout(function () { target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }) }, 30)
    if (window.gsap && !reduce) gsap.from(target, { y: 18, autoAlpha: 0, duration: .5, ease: 'power3.out' })
  }
  document.querySelectorAll('.choice').forEach(function (b) { b.addEventListener('click', function () { open(b.dataset.choice) }) })
  document.querySelectorAll('[data-open]').forEach(function (a) { a.addEventListener('click', function (e) { e.preventDefault(); open(a.dataset.open) }) })

  // ---------- Load ----------
  function load(withRef) {
    return fetch(API + '?action=info' + (withRef && ref ? '&r=' + encodeURIComponent(ref) : ''))
      .then(function (r) { if (!r.ok) throw new Error('info'); return r.json() })
  }
  load(true).then(function (d) {
    info = d
    renderCount(d); renderOffer(d); renderPlans(d); renderSlots(d)
    if (d.lead) {
      var v = $('visitForm')
      v.firstName.value = d.lead.firstName || ''; v.lastName.value = d.lead.lastName || ''; v.email.value = d.lead.email || ''; v.phone.value = d.lead.phone || ''
      ;[$('callForm'), $('waitForm')].forEach(function (f) { f.firstName.value = d.lead.firstName || ''; f.phone.value = d.lead.phone || ''; f.email.value = d.lead.email || '' })
    }
    if (plan || arrived === 'choose' && params.get('plan')) open('join', true)
    else if (arrived === 'visit') open('visit', true)
    else if (arrived === 'join') open('join', true)
    // The counter keeps itself up to date while the page is open.
    setInterval(function () { if (!document.hidden) load(false).then(renderCount).catch(function () {}) }, 30000)
  }).catch(function () {
    $('leftWords').textContent = 'places left before we’re full'
    showErr($('joinErr'), 'We could not load the prices just now. Refresh, or ring 07868 306736.')
  })

  // Sticky "Join now" on phones, once past the top and before the choices.
  var sticky = $('sticky'), hero = document.querySelector('.hero'), choose = $('choose')
  function onScroll() {
    var y = window.scrollY, past = y > hero.offsetHeight * 0.8, r = choose.getBoundingClientRect()
    var inChoices = r.top < window.innerHeight && r.bottom > 0
    sticky.classList.toggle('show', past && !inChoices)
  }
  window.addEventListener('scroll', onScroll, { passive: true })

  // A calm entrance.
  if (window.gsap && !reduce) gsap.from('.hi', { y: 22, autoAlpha: 0, duration: .9, ease: 'power3.out', stagger: .08 })
})()
