/**
 * Zakladka "Punkty eventowe". Ladowana po app.js - korzysta z jego globalnych helperow
 * (fetchWithCsrf, showToast, formatTimestampInWarsaw, currentDashboardRole) i t() z i18n.
 *
 * Kazda trasa /api/points/* jest chroniona po stronie serwera (sekcja event-points,
 * sezony tylko owner) - ukrycie przyciskow to wylacznie wygoda.
 * Nicki i powody trafiaja do DOM wylacznie przez textContent.
 */
(function initEventPointsSection(global) {
  'use strict'

  var SNOWFLAKE = /^\d{17,20}$/
  var MEDALS = ['🥇', '🥈', '🥉']
  var SOURCE_ICONS = { game: '🎮', admin_dashboard: '🖥️', admin_command: '⌨️' }

  var activeTab = 'ranking'
  var initialized = false
  var busy = false
  var seasons = { active: null, seasons: [] }
  var lbPage = 1
  var lbPageCount = 1
  var ledgerPage = 1
  var ledgerPageCount = 1

  function byId(id) {
    return document.getElementById(id)
  }

  function el(tag, options, children) {
    var node = document.createElement(tag)
    var opts = options || {}
    if (opts.className) node.className = opts.className
    if (opts.text !== undefined) node.textContent = opts.text
    if (opts.title) node.title = opts.title
    if (opts.onClick) node.addEventListener('click', opts.onClick)
    ;(children || []).forEach(function (child) {
      if (child) node.appendChild(child)
    })
    return node
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild)
  }

  function isOwner() {
    return typeof currentDashboardRole !== 'undefined' && currentDashboardRole === 'owner'
  }

  async function requestJson(url, options) {
    var response = await fetchWithCsrf(url, options)
    if (response.status === 401) {
      global.location.href = '/auth/login'
      throw new Error(t('eventPoints.blad'))
    }
    var body = await response.json().catch(function () { return {} })
    if (!response.ok) throw new Error(body.error || t('eventPoints.blad'))
    return body
  }

  function sendJson(url, payload) {
    return requestJson(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
    })
  }

  async function withBusy(operation) {
    if (busy) return
    busy = true
    try {
      await operation()
    } catch (error) {
      showToast(error.message || t('eventPoints.blad'), 'error')
    } finally {
      busy = false
    }
  }

  function userLabel(userId, displayName) {
    return displayName ? displayName + ' (' + userId + ')' : userId
  }

  function placeLabel(place) {
    return place <= MEDALS.length ? MEDALS[place - 1] : '#' + place
  }

  function emptyItem(key) {
    return el('li', { className: 'pts-empty', text: t(key) })
  }

  // ─── Zakladki ────────────────────────────────────────────────────────────────

  function switchTab(tab) {
    activeTab = tab
    document.querySelectorAll('[data-pts-tab]').forEach(function (button) {
      var isActive = button.dataset.ptsTab === tab
      button.classList.toggle('is-active', isActive)
      button.setAttribute('aria-selected', String(isActive))
    })
    document.querySelectorAll('[data-pts-panel]').forEach(function (panel) {
      panel.hidden = panel.dataset.ptsPanel !== tab
    })
    void refreshActiveTab()
  }

  async function refreshActiveTab() {
    try {
      await loadSeasons()
      if (activeTab === 'ranking') await loadLeaderboard()
      if (activeTab === 'ledger') await loadLedger()
      if (activeTab === 'seasons') renderSeasons()
    } catch (error) {
      showToast(error.message || t('eventPoints.blad'), 'error')
    }
  }

  // ─── Sezony ─────────────────────────────────────────────────────────────────

  async function loadSeasons() {
    seasons = await requestJson('/api/points/seasons')
    byId('pts-active-season').textContent = seasons.active ? seasons.active.name : t('eventPoints.brak_sezonu')
    renderScopeOptions()
  }

  function renderScopeOptions() {
    var select = byId('pts-scope')
    var previous = select.value || 'season'
    clear(select)
    var options = [
      { value: 'season', label: t('eventPoints.zakres_sezon') },
      { value: 'alltime', label: t('eventPoints.zakres_wszech_czasow') },
    ].concat(seasons.seasons.filter(function (season) { return season.status === 'closed' }).map(function (season) {
      return { value: String(season.id), label: t('eventPoints.zakres_archiwum', { name: season.name }) }
    }))
    options.forEach(function (option) {
      var node = el('option', { text: option.label })
      node.value = option.value
      select.appendChild(node)
    })
    select.value = options.some(function (option) { return option.value === previous }) ? previous : 'season'
  }

  function renderSeasons() {
    byId('pts-season-owner').hidden = !isOwner()
    byId('pts-season-note').hidden = isOwner()
    byId('pts-season-close').disabled = !seasons.active
    var list = byId('pts-season-list')
    clear(list)
    if (seasons.seasons.length === 0) {
      list.appendChild(emptyItem('eventPoints.brak_sezonow'))
      return
    }
    seasons.seasons.forEach(function (season) {
      var period = formatTimestampInWarsaw(season.startedAt) + ' → '
        + (season.endedAt ? formatTimestampInWarsaw(season.endedAt) : t('eventPoints.trwa'))
      var item = el('li', { className: 'pts-item' }, [
        el('span', { className: 'pts-item-main', text: (season.status === 'active' ? '🟢 ' : '🏁 ') + season.name }),
        el('span', { className: 'pts-item-meta', text: period }),
      ])
      if (season.status === 'closed') {
        item.appendChild(el('button', {
          className: 'tasks-icon-btn',
          text: '🏆',
          title: t('eventPoints.pokaz_wyniki'),
          onClick: function () {
            byId('pts-scope').value = String(season.id)
            lbPage = 1
            switchTab('ranking')
          },
        }))
      }
      list.appendChild(item)
    })
  }

  function startSeason() {
    var name = byId('pts-season-name').value.trim()
    if (!name) {
      showToast(t('eventPoints.podaj_nazwe_sezonu'), 'error')
      return
    }
    return withBusy(async function () {
      await sendJson('/api/points/seasons/start', { name: name })
      byId('pts-season-name').value = ''
      showToast(t('eventPoints.sezon_rozpoczety'), 'success')
      await refreshActiveTab()
    })
  }

  function closeSeason() {
    if (!seasons.active) return
    if (!global.confirm(t('eventPoints.potwierdz_zamkniecie', { name: seasons.active.name }))) return
    return withBusy(async function () {
      await sendJson('/api/points/seasons/close', { confirm: true })
      showToast(t('eventPoints.sezon_zamkniety'), 'success')
      await refreshActiveTab()
    })
  }

  // ─── Ranking ────────────────────────────────────────────────────────────────

  async function loadLeaderboard() {
    var scope = byId('pts-scope').value || 'season'
    var data = await requestJson('/api/points/leaderboard?scope=' + encodeURIComponent(scope) + '&page=' + lbPage)
    lbPage = data.page
    lbPageCount = data.pageCount
    if (scope === 'season') byId('pts-season-players').textContent = String(data.total)
    var list = byId('pts-leaderboard')
    clear(list)
    if (data.entries.length === 0) list.appendChild(emptyItem('eventPoints.brak_punktow'))
    data.entries.forEach(function (entry) {
      list.appendChild(el('li', { className: 'pts-item' }, [
        el('span', { className: 'pts-place', text: placeLabel(entry.place) }),
        el('span', { className: 'pts-item-main', text: userLabel(entry.userId, entry.displayName) }),
        el('span', { className: 'pts-points', text: t('eventPoints.pkt', { count: entry.points }) }),
      ]))
    })
    byId('pts-lb-page').textContent = t('eventPoints.strona', { page: data.page, pages: data.pageCount })
    byId('pts-lb-prev').disabled = data.page <= 1
    byId('pts-lb-next').disabled = data.page >= data.pageCount
  }

  // ─── Korekta ────────────────────────────────────────────────────────────────

  async function previewUser() {
    var userId = byId('pts-adjust-user').value.trim()
    var preview = byId('pts-adjust-preview')
    if (!SNOWFLAKE.test(userId)) {
      preview.textContent = ''
      return
    }
    try {
      var data = await requestJson('/api/points/user/' + userId)
      preview.textContent = t('eventPoints.podglad_uzytkownika', {
        user: userLabel(userId, data.profile && data.profile.displayName),
        season: data.points.seasonPoints,
        alltime: data.points.alltimePoints,
      })
    } catch (error) {
      preview.textContent = error.message
    }
  }

  function adjust(sign) {
    var userId = byId('pts-adjust-user').value.trim()
    var amount = Number(byId('pts-adjust-amount').value)
    if (!SNOWFLAKE.test(userId)) {
      showToast(t('eventPoints.bledne_id'), 'error')
      return
    }
    if (!Number.isInteger(amount) || amount <= 0) {
      showToast(t('eventPoints.bledna_ilosc'), 'error')
      return
    }
    return withBusy(async function () {
      await sendJson('/api/points/adjust', {
        userId: userId,
        amount: sign * amount,
        reason: byId('pts-adjust-reason').value.trim() || null,
      })
      showToast(t(sign > 0 ? 'eventPoints.dodano' : 'eventPoints.odjeto', { count: amount }), 'success')
      byId('pts-adjust-amount').value = ''
      byId('pts-adjust-reason').value = ''
      await previewUser()
    })
  }

  // ─── Historia ───────────────────────────────────────────────────────────────

  async function loadLedger() {
    var userFilter = byId('pts-ledger-user').value.trim()
    if (userFilter && !SNOWFLAKE.test(userFilter)) {
      showToast(t('eventPoints.bledne_id'), 'error')
      return
    }
    var query = '?page=' + ledgerPage + (userFilter ? '&userId=' + userFilter : '')
    var data = await requestJson('/api/points/ledger' + query)
    ledgerPageCount = Math.max(1, Math.ceil(data.total / data.pageSize))
    var list = byId('pts-ledger')
    clear(list)
    if (data.entries.length === 0) list.appendChild(emptyItem('eventPoints.brak_historii'))
    data.entries.forEach(function (entry) {
      var amount = (entry.amount > 0 ? '+' : '') + entry.amount
      var who = entry.actorId ? userLabel(entry.actorId, entry.actorName) : t('eventPoints.system')
      list.appendChild(el('li', { className: 'pts-item' }, [
        el('span', { className: 'pts-place', text: SOURCE_ICONS[entry.source] || '•' }),
        el('span', { className: 'pts-item-main', text: userLabel(entry.userId, entry.displayName) }),
        el('span', { className: entry.amount > 0 ? 'pts-points is-plus' : 'pts-points is-minus', text: t('eventPoints.pkt', { count: amount }) }),
        el('span', {
          className: 'pts-item-meta',
          text: formatTimestampInWarsaw(entry.createdAt) + ' · ' + who + (entry.reason ? ' · ' + entry.reason : ''),
        }),
      ]))
    })
    byId('pts-ledger-page').textContent = t('eventPoints.strona', { page: ledgerPage, pages: ledgerPageCount })
    byId('pts-ledger-prev').disabled = ledgerPage <= 1
    byId('pts-ledger-next').disabled = ledgerPage >= ledgerPageCount
  }

  // ─── Zdarzenia ──────────────────────────────────────────────────────────────

  function changePage(kind, delta) {
    if (kind === 'lb') {
      lbPage = Math.min(Math.max(1, lbPage + delta), lbPageCount)
      void loadLeaderboard().catch(function (error) { showToast(error.message, 'error') })
      return
    }
    ledgerPage = Math.min(Math.max(1, ledgerPage + delta), ledgerPageCount)
    void loadLedger().catch(function (error) { showToast(error.message, 'error') })
  }

  function bindEvents() {
    document.querySelectorAll('[data-pts-tab]').forEach(function (button) {
      button.addEventListener('click', function () { switchTab(button.dataset.ptsTab) })
    })
    byId('pts-refresh-btn').addEventListener('click', function () { void refreshActiveTab() })
    byId('pts-scope').addEventListener('change', function () {
      lbPage = 1
      void loadLeaderboard().catch(function (error) { showToast(error.message, 'error') })
    })
    byId('pts-lb-prev').addEventListener('click', function () { changePage('lb', -1) })
    byId('pts-lb-next').addEventListener('click', function () { changePage('lb', 1) })
    byId('pts-ledger-prev').addEventListener('click', function () { changePage('ledger', -1) })
    byId('pts-ledger-next').addEventListener('click', function () { changePage('ledger', 1) })
    byId('pts-ledger-user').addEventListener('change', function () {
      ledgerPage = 1
      void loadLedger().catch(function (error) { showToast(error.message, 'error') })
    })
    byId('pts-adjust-user').addEventListener('change', function () { void previewUser() })
    byId('pts-adjust-add').addEventListener('click', function () { void adjust(1) })
    byId('pts-adjust-remove').addEventListener('click', function () { void adjust(-1) })
    byId('pts-season-start').addEventListener('click', function () { void startSeason() })
    byId('pts-season-close').addEventListener('click', function () { void closeSeason() })
  }

  global.loadEventPointsSection = function loadEventPointsSection() {
    if (!byId('section-event-points')) return
    if (!initialized) {
      initialized = true
      bindEvents()
    }
    return refreshActiveTab()
  }
})(window)
