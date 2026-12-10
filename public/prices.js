// Every price on the website comes from one list on the server (the same list the app uses).
// The numbers typed into the page are only what shows for a moment, or if the list cannot be reached.
// To change a price: edit it in the app's Memberships page, and the whole site follows.
(function () {
  function money(minor) { return '£' + (minor % 100 ? (minor / 100).toFixed(2) : String(minor / 100)) }
  var KEYS = {
    gym: function (p) { return p.plans.gym }, gym_plus: function (p) { return p.plans.gym_plus },
    annual: function (p) { return p.plans.annual }, family: function (p) { return p.plans.family },
    family_plus: function (p) { return p.plans.family_plus }, drop: function (p) { return p.dropInMinor },
    pt: function (p) { return p.personalTrainingMinor }, pt5: function (p) { return p.ptBlock5Minor },
    pt10: function (p) { return p.ptBlock10Minor }, pt5each: function (p) { return p.ptBlock5Minor / 5 },
    pt10each: function (p) { return p.ptBlock10Minor / 10 }, deposit: function (p) { return p.depositMinor },
    saving: function (p) { return 12 * p.plans.gym - p.plans.annual }
  }
  var R = window.RYF = { prices: null, fmt: function (key) { return R.prices && KEYS[key] ? money(KEYS[key](R.prices)) : '' }, ready: null }
  function paint() {
    var els = document.querySelectorAll('[data-price]')
    for (var i = 0; i < els.length; i++) { var t = R.fmt(els[i].getAttribute('data-price')); if (t) els[i].textContent = t }
  }
  R.ready = fetch('/.netlify/functions/join-api?action=prices').then(function (r) { return r.ok ? r.json() : null }).then(function (p) {
    if (!p || !p.plans) return
    R.prices = p
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', paint); else paint()
  }).catch(function () {})
})()
