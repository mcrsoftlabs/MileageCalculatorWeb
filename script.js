(() => {
  'use strict';

  /* ==========================================================
     Helpers & storage
     ========================================================== */
  const $ = (sel, root = document) => root.querySelector(sel);

  const KEYS = {
    vehicles: 'vmc.vehicles',
    last: 'vmc.lastVehicle',
    theme: 'vmc.theme'
  };

  const store = {
    getRaw(k) { try { return localStorage.getItem(k); } catch { return null; } },
    setRaw(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
    remove(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
    getJSON(k, fallback) {
      try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; }
      catch { return fallback; }
    },
    setJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } }
  };

  /** Parse a numeric text input. Returns {empty} | {invalid} | {value}. */
  function parseNum(raw) {
    const s = String(raw ?? '').trim().replace(',', '.');
    if (s === '') return { empty: true };
    if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return { invalid: true };
    const n = Number(s);
    return Number.isFinite(n) ? { value: n } : { invalid: true };
  }

  const pad = n => String(n).padStart(2, '0');
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function fmtDateTime(d) {
    let h = d.getHours();
    const ap = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(h)}:${pad(d.getMinutes())} ${ap}`;
  }
  const fmtFileDate = d => `${pad(d.getDate())}_${MONTHS[d.getMonth()]}_${d.getFullYear()}`;

  const f0 = n => Number(n).toFixed(0);
  // Avoids showing "-0.00" for tiny negative floating-point noise
  const f2 = n => Number(Math.abs(n) < 0.005 ? 0 : n).toFixed(2);
  const round3 = n => Math.round(n * 1000) / 1000;

  /** "2026-09-15" -> "15/09/2026" (string based, no timezone issues) */
  const dmy = iso => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };

  function isValidISODate(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!m) return false;
    const y = +m[1], mo = +m[2], d = +m[3];
    if (y < 1900 || y > 2100) return false;
    const dt = new Date(y, mo - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d;
  }

  // Differences smaller than half of the 2-decimal display precision are ignored
  const EPS = 0.005;

  /* ==========================================================
     DOM references
     ========================================================== */
  const form = $('#calcForm');
  const vehicleSelect = $('#vehicleSelect');
  const resultCard = $('#resultCard');
  const summaryList = $('#summaryList');

  const refuelToggle = $('#refuelToggle');
  const refuelSwitchRow = $('#refuelSwitchRow');
  const refuelPanel = $('#refuelPanel');
  const refuelList = $('#refuelList');
  const refuelEmpty = $('#refuelEmpty');
  const refuelTotalEl = $('#refuelTotal');
  const fuelPurchasedEl = $('#fuelPurchased');
  const fpField = fuelPurchasedEl.closest('.field');
  const fpHint = $('#fuelPurchased-hint');

  const FIELDS = [
    { id: 'officialMileage', name: 'Official Mileage',        rule: 'positive' },
    { id: 'tankCapacity',    name: 'Fuel Tank Capacity',      rule: 'positive' },
    { id: 'openingKm',       name: 'Opening Km Reading',      rule: 'nonneg' },
    { id: 'closingKm',       name: 'Closing Km Reading',      rule: 'nonneg' },
    { id: 'openingFuel',     name: 'Opening Fuel Balance',    rule: 'nonneg' },
    { id: 'fuelPurchased',   name: 'Fuel Purchased',          rule: 'nonneg' },
    { id: 'avgMileage',      name: 'Current Average Mileage', rule: 'positive' }
  ];
  const MONTHLY_IDS = ['openingKm', 'closingKm', 'openingFuel', 'fuelPurchased', 'avgMileage'];

  const state = { vehicles: [], result: null, refuelOn: false };

  /* ==========================================================
     Icons & Toasts
     ========================================================== */
  const ICONS = {
    success: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/></svg>',
    error:   '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v5M12 16h.01"/></svg>',
    warning: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/></svg>',
    info:    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>'
  };

  function toast(message, type = 'info', duration = 3800) {
    const wrap = $('#toasts');
    while (wrap.children.length >= 3) wrap.firstElementChild.remove();

    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.setAttribute('role', type === 'error' || type === 'warning' ? 'alert' : 'status');
    el.innerHTML = ICONS[type] || ICONS.info;
    const span = document.createElement('span');
    span.textContent = message;
    el.appendChild(span);
    wrap.appendChild(el);

    requestAnimationFrame(() => el.classList.add('show'));
    let gone = false;
    const dismiss = () => {
      if (gone) return; gone = true;
      el.classList.remove('show');
      setTimeout(() => el.remove(), 300);
    };
    el.addEventListener('click', dismiss);
    setTimeout(dismiss, duration);
  }

  /* ==========================================================
     Field error helpers
     ========================================================== */
  function setError(id, message) {
    const input = document.getElementById(id);
    if (!input) return;
    const field = input.closest('.field');
    const err = document.getElementById(`${id}-err`);
    if (message) {
      field.classList.add('invalid');
      input.setAttribute('aria-invalid', 'true');
      if (err) err.textContent = message;
    } else {
      field.classList.remove('invalid');
      input.removeAttribute('aria-invalid');
      if (err) err.textContent = '';
    }
  }

  function shake(id) {
    const c = document.getElementById(id).closest('.control');
    c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake');
  }

  /* ==========================================================
     Theme: Match Device (default) / Light / Dark
     Stored in localStorage 'vmc.theme' as 'system' | 'light' | 'dark'
     ========================================================== */
  const THEME_PREFS = ['system', 'light', 'dark'];
  const THEME_LABELS = { system: 'Match Device', light: 'Light', dark: 'Dark' };
  const themeSeg = $('#themeSeg');
  const themeBtns = [...themeSeg.querySelectorAll('[data-theme-opt]')];
  const metaTheme = $('meta[name="theme-color"]');
  const mqDark = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;

  function getThemePref() {
    const saved = store.getRaw(KEYS.theme);
    return THEME_PREFS.includes(saved) ? saved : 'system';     // default: Match Device
  }

  function resolveTheme(pref) {
    if (pref === 'system') return mqDark && mqDark.matches ? 'dark' : 'light';
    return pref;
  }

  function applyTheme(pref) {
    const theme = resolveTheme(pref);
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-theme-pref', pref);
    if (metaTheme) metaTheme.setAttribute('content', theme === 'dark' ? '#0a111e' : '#f4f6fb');
    themeBtns.forEach(b => {
      const on = b.dataset.themeOpt === pref;
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
    });
  }

  function setThemePref(pref, announce) {
    store.setRaw(KEYS.theme, pref);
    applyTheme(pref);
    if (announce) {
      const note = pref === 'system' ? ` (currently ${resolveTheme(pref)})` : '';
      toast(`Theme: ${THEME_LABELS[pref]}${note}`, 'info', 1800);
    }
  }

  function initTheme() {
    applyTheme(getThemePref());

    themeBtns.forEach(btn => btn.addEventListener('click', () => {
      setThemePref(btn.dataset.themeOpt, true);
    }));

    // Arrow-key navigation inside the radiogroup
    themeSeg.addEventListener('keydown', e => {
      const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
      if (!keys.includes(e.key)) return;
      e.preventDefault();
      const cur = Math.max(0, themeBtns.findIndex(b => b.getAttribute('aria-checked') === 'true'));
      let next = cur;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (cur + themeBtns.length - 1) % themeBtns.length;
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (cur + 1) % themeBtns.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = themeBtns.length - 1;
      themeBtns[next].focus();
      setThemePref(themeBtns[next].dataset.themeOpt, false);
    });

    // Live-follow OS / browser theme changes while in Match Device mode
    if (mqDark) {
      const onChange = () => { if (getThemePref() === 'system') applyTheme('system'); };
      if (mqDark.addEventListener) mqDark.addEventListener('change', onChange);
      else if (mqDark.addListener) mqDark.addListener(onChange);
    }

    // Re-sync when the tab becomes visible again (covers missed events)
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && getThemePref() === 'system') applyTheme('system');
    });
  }

  /* ==========================================================
     Vehicles
     ========================================================== */
  function loadVehicles() {
    const list = store.getJSON(KEYS.vehicles, []);
    state.vehicles = Array.isArray(list)
      ? list.filter(v => v && typeof v.reg === 'string' && v.mileage > 0 && v.capacity > 0)
      : [];
  }

  function renderVehicleOptions(selectedReg = '') {
    vehicleSelect.innerHTML = '';
    const ph = document.createElement('option');
    ph.value = '';
    ph.textContent = state.vehicles.length ? 'Select vehicle…' : 'No vehicles saved — tap "+ Add"';
    vehicleSelect.appendChild(ph);

    [...state.vehicles]
      .sort((a, b) => a.reg.localeCompare(b.reg))
      .forEach(v => {
        const o = document.createElement('option');
        o.value = v.reg;
        o.textContent = v.reg;
        vehicleSelect.appendChild(o);
      });
    vehicleSelect.value = state.vehicles.some(v => v.reg === selectedReg) ? selectedReg : '';
  }

  function applyVehicle(reg) {
    const v = state.vehicles.find(x => x.reg === reg);
    if (!v) return;
    $('#officialMileage').value = String(v.mileage);
    $('#tankCapacity').value = String(v.capacity);
    setError('officialMileage', '');
    setError('tankCapacity', '');
  }

  vehicleSelect.addEventListener('change', () => {
    const reg = vehicleSelect.value;
    if (reg) {
      store.setRaw(KEYS.last, reg);
      applyVehicle(reg);
    } else {
      store.remove(KEYS.last);
    }
  });

  /* ==========================================================
     Generic modal / overlay handling (Add Vehicle + About)
     ========================================================== */
  let activeOverlay = null;
  let lastFocused = null;

  function showOverlay(el, focusEl) {
    if (activeOverlay) return;
    lastFocused = document.activeElement;
    activeOverlay = el;
    el.classList.add('open');
    el.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    if (focusEl) setTimeout(() => focusEl.focus(), 120);
  }

  function hideOverlay(el) {
    el.classList.remove('open');
    el.setAttribute('aria-hidden', 'true');
    if (activeOverlay === el) activeOverlay = null;
    document.body.classList.remove('modal-open');
    if (lastFocused && lastFocused.focus) lastFocused.focus({ preventScroll: true });
    lastFocused = null;
  }

  /** Close on backdrop click (only when the press started on the backdrop) */
  function bindBackdropClose(el, closeFn) {
    let downOnBackdrop = false;
    el.addEventListener('mousedown', e => { downOnBackdrop = e.target === el; });
    el.addEventListener('touchstart', e => { downOnBackdrop = e.target === el; }, { passive: true });
    el.addEventListener('click', e => { if (e.target === el && downOnBackdrop) closeFn(); });
  }

  // One keydown handler: Esc closes, Tab is trapped inside the open dialog
  document.addEventListener('keydown', e => {
    if (!activeOverlay) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (activeOverlay === overlay) closeModal();
      else if (activeOverlay === aboutOverlay) closeAbout();
      return;
    }
    if (e.key === 'Tab') {
      const nodes = [...activeOverlay.querySelectorAll('button, input, select, [href], [tabindex]:not([tabindex="-1"])')]
        .filter(n => !n.disabled && n.offsetParent !== null);
      if (!nodes.length) return;
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });

  /* ==========================================================
     Add Vehicle modal
     ========================================================== */
  const overlay = $('#vehicleModal');
  const vForm = $('#vehicleForm');
  const mReg = $('#mReg');

  function openModal() {
    if (activeOverlay) return;
    vForm.reset();
    ['mReg', 'mMileage', 'mCapacity'].forEach(id => setError(id, ''));
    showOverlay(overlay, mReg);
  }

  function closeModal() { hideOverlay(overlay); }

  $('#addVehicleBtn').addEventListener('click', openModal);
  $('#modalCloseBtn').addEventListener('click', closeModal);
  $('#modalCancelBtn').addEventListener('click', closeModal);
  bindBackdropClose(overlay, closeModal);

  // Auto-uppercase the registration number (keeps the caret in place)
  mReg.addEventListener('input', () => {
    const { selectionStart: s, selectionEnd: e } = mReg;
    mReg.value = mReg.value.toUpperCase();
    try { mReg.setSelectionRange(s, e); } catch { /* ignore */ }
    setError('mReg', '');
  });
  ['mMileage', 'mCapacity'].forEach(id => $('#' + id).addEventListener('input', () => setError(id, '')));

  vForm.addEventListener('submit', e => {
    e.preventDefault();

    const reg = mReg.value.trim().replace(/\s+/g, ' ').toUpperCase();
    const mileage = parseNum($('#mMileage').value);
    const capacity = parseNum($('#mCapacity').value);
    const errors = {};

    if (!reg) errors.mReg = 'Registration number is required.';

    if (mileage.empty) errors.mMileage = 'Official mileage is required.';
    else if (mileage.invalid) errors.mMileage = 'Enter a valid number.';
    else if (mileage.value <= 0) errors.mMileage = 'Mileage must be greater than 0.';

    if (capacity.empty) errors.mCapacity = 'Fuel tank capacity is required.';
    else if (capacity.invalid) errors.mCapacity = 'Enter a valid number.';
    else if (capacity.value <= 0) errors.mCapacity = 'Capacity must be greater than 0.';

    ['mReg', 'mMileage', 'mCapacity'].forEach(id => setError(id, errors[id] || ''));
    const firstBad = ['mReg', 'mMileage', 'mCapacity'].find(id => errors[id]);
    if (firstBad) {                                  // keep the modal open
      $('#' + firstBad).focus();
      shake(firstBad);
      return;
    }

    const idx = state.vehicles.findIndex(v => v.reg === reg);
    const record = { reg, mileage: mileage.value, capacity: capacity.value };
    const updated = idx >= 0;
    if (updated) state.vehicles[idx] = record; else state.vehicles.push(record);

    store.setJSON(KEYS.vehicles, state.vehicles);
    store.setRaw(KEYS.last, reg);
    renderVehicleOptions(reg);
    applyVehicle(reg);
    closeModal();
    toast(updated ? `Vehicle ${reg} updated.` : `Vehicle ${reg} added.`, 'success');
  });

  /* ==========================================================
     About modal
     ========================================================== */
  const aboutOverlay = $('#aboutModal');

  function openAbout() {
    if (activeOverlay) return;
    showOverlay(aboutOverlay, $('#aboutCloseBtn'));
  }
  function closeAbout() { hideOverlay(aboutOverlay); }

  $('#aboutBtn').addEventListener('click', openAbout);
  $('#aboutCloseBtn').addEventListener('click', closeAbout);
  $('#aboutDoneBtn').addEventListener('click', closeAbout);
  bindBackdropClose(aboutOverlay, closeAbout);

  /* ==========================================================
     Date-wise refuel log (optional)
     ========================================================== */
  let rowSeq = 0;
  const TRASH_ICON = '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v5M14 11v5"/></svg>';

  const getRows = () => [...refuelList.querySelectorAll('.refuel-item:not(.removing)')];
  const rowIds = item => {
    const rid = item.dataset.rid;
    return { date: `rf${rid}-date`, km: `rf${rid}-km`, ltr: `rf${rid}-ltr` };
  };

  /** Sum of all rows whose "Fuel Filled" is a valid positive number */
  function getRefuelTotal() {
    let total = 0, count = 0;
    getRows().forEach(item => {
      const p = parseNum($('#' + rowIds(item).ltr).value);
      if (p.value !== undefined && p.value > 0) { total += p.value; count++; }
    });
    return { total, count };
  }

  /** Renumber rows, toggle empty state, update the live total + Fuel Purchased field */
  function refreshRefuelUI() {
    const items = getRows();
    items.forEach((it, i) => {
      it.querySelector('.refuel-num').textContent = i + 1;
      it.querySelector('.refuel-remove').setAttribute('aria-label', `Remove refuel entry ${i + 1}`);
    });
    refuelEmpty.hidden = items.length > 0;

    const { total, count } = getRefuelTotal();
    refuelTotalEl.textContent = `${f2(total)} Ltr`;
    if (state.refuelOn) fuelPurchasedEl.value = count ? String(round3(total)) : '';
  }

  function createField(id, label, attrs, unit) {
    return `
      <div class="field">
        <div class="control">
          <input id="${id}" ${attrs} placeholder=" " aria-describedby="${id}-err" />
          <label for="${id}">${label}</label>
          ${unit ? `<span class="unit">${unit}</span>` : ''}
        </div>
        <p class="error-msg" id="${id}-err"></p>
      </div>`;
  }

  function addRefuelRow(focus = true) {
    const rid = ++rowSeq;
    const item = document.createElement('div');
    item.className = 'refuel-item';
    item.dataset.rid = rid;
    item.innerHTML = `
      <div class="refuel-item-head">
        <span class="refuel-badge">Refuel <span class="refuel-num"></span></span>
        <button type="button" class="icon-btn icon-btn-danger refuel-remove" aria-label="Remove refuel entry" title="Remove this entry">${TRASH_ICON}</button>
      </div>
      <div class="refuel-fields">
        ${createField(`rf${rid}-date`, 'Date', 'type="date" data-k="date"', '')}
        ${createField(`rf${rid}-km`, 'Km Reading at Refuel', 'type="text" inputmode="decimal" data-k="km"', 'Km')}
        ${createField(`rf${rid}-ltr`, 'Fuel Filled (Ltr)', 'type="text" inputmode="decimal" data-k="liters"', 'Ltr')}
      </div>`;
    refuelList.appendChild(item);
    refreshRefuelUI();

    if (focus) {
      const first = item.querySelector('input');
      first.focus({ preventScroll: true });
      item.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    return item;
  }

  function removeRow(item) {
    if (!item || item.classList.contains('removing')) return;
    item.classList.add('removing');
    $('#addRefuelBtn').focus({ preventScroll: true });
    refreshRefuelUI();                       // excludes the row being removed
    setTimeout(() => { item.remove(); refreshRefuelUI(); }, 180);
  }

  function setRefuelMode(on) {
    state.refuelOn = on;
    refuelToggle.checked = on;
    refuelSwitchRow.classList.toggle('is-on', on);
    refuelPanel.hidden = !on;
    fuelPurchasedEl.readOnly = on;
    fpField.classList.toggle('is-auto', on);
    fpHint.hidden = !on;
    setError('fuelPurchased', '');
    if (on) refreshRefuelUI();               // Fuel Purchased = sum of entries
  }

  refuelToggle.addEventListener('change', () => setRefuelMode(refuelToggle.checked));
  $('#addRefuelBtn').addEventListener('click', () => addRefuelRow(true));

  function onRowInput(e) {
    const t = e.target;
    if (!t.matches || !t.matches('input')) return;
    setError(t.id, '');
    if (t.dataset.k === 'liters') refreshRefuelUI();
  }
  refuelList.addEventListener('input', onRowInput);
  refuelList.addEventListener('change', onRowInput);
  refuelList.addEventListener('click', e => {
    const btn = e.target.closest('.refuel-remove');
    if (btn) removeRow(btn.closest('.refuel-item'));
  });

  /** Validate every refuel row. Returns {errors, entries} (entries = fully valid rows). */
  function validateRefuelRows(v) {
    const errors = {};
    const entries = [];
    const dated = [];                                // rows with valid date + km (ordering check)
    const rangeOk = 'openingKm' in v && 'closingKm' in v && v.closingKm >= v.openingKm;

    getRows().forEach(item => {
      const ids = rowIds(item);
      const dateStr = $('#' + ids.date).value;
      const km = parseNum($('#' + ids.km).value);
      const ltr = parseNum($('#' + ids.ltr).value);
      let dateOk = false, kmOk = false, ltrOk = false;

      if (!dateStr) errors[ids.date] = 'Date is required.';
      else if (!isValidISODate(dateStr)) errors[ids.date] = 'Enter a valid date.';
      else dateOk = true;

      if (km.empty) errors[ids.km] = 'Km reading is required.';
      else if (km.invalid) errors[ids.km] = 'Enter a valid number.';
      else if (km.value < 0) errors[ids.km] = 'Km reading cannot be negative.';
      else if (rangeOk && km.value < v.openingKm) errors[ids.km] = `Km must be ≥ Opening Km (${f0(v.openingKm)}).`;
      else if (rangeOk && km.value > v.closingKm) errors[ids.km] = `Km must be ≤ Closing Km (${f0(v.closingKm)}).`;
      else kmOk = true;

      if (ltr.empty) errors[ids.ltr] = 'Fuel filled is required.';
      else if (ltr.invalid) errors[ids.ltr] = 'Enter a valid number.';
      else if (ltr.value <= 0) errors[ids.ltr] = 'Fuel filled must be greater than 0.';
      else ltrOk = true;

      const rec = { item, dateISO: dateStr, km: km.value, liters: ltr.value, kmId: ids.km };
      if (dateOk && kmOk) dated.push(rec);
      if (dateOk && kmOk && ltrOk) entries.push(rec);
    });

    // Km readings must not decrease as dates advance
    const sorted = sortEntries(dated);
    let peak = null;
    sorted.forEach(cur => {
      if (peak && cur.km < peak.km && !errors[cur.kmId]) {
        errors[cur.kmId] = `Km must not decrease: ${f0(peak.km)} Km was logged on ${dmy(peak.dateISO)}.`;
      }
      if (!peak || cur.km > peak.km) peak = cur;
    });

    return { errors, entries };
  }

  const sortEntries = list =>
    [...list].sort((a, b) => a.dateISO.localeCompare(b.dateISO) || a.km - b.km);

  /**
   * Step-by-step tank audit.
   * entries must already be sorted (date, then km).
   */
  function auditRefuels(entries, { openKm, openFuel, avg, capacity, closeKm }) {
    let prevKm = openKm;
    let prevBalance = openFuel;

    const rows = entries.map(en => {
      const kmRun = en.km - prevKm;
      const fuelUsed = kmRun / avg;
      const before = prevBalance - fuelUsed;
      const after = before + en.liters;
      const excess = after - capacity;

      const row = {
        dateISO: en.dateISO,
        km: en.km,
        liters: en.liters,
        before,
        after,
        overflow: excess > EPS,
        excess: excess > EPS ? excess : 0,
        dry: before < -EPS
      };
      prevKm = en.km;
      prevBalance = after;
      return row;
    });

    // Month-end balance up to Closing Km
    const monthEnd = prevBalance - (closeKm - prevKm) / avg;
    return { rows, monthEnd };
  }

  /* ==========================================================
     Validation + calculation
     ========================================================== */
  FIELDS.forEach(f => $('#' + f.id).addEventListener('input', () => setError(f.id, '')));

  function validate() {
    const values = {};
    const errors = {};
    const refuelTotal = round3(getRefuelTotal().total);

    FIELDS.forEach(f => {
      if (f.id === 'fuelPurchased' && state.refuelOn) {   // derived field
        values.fuelPurchased = refuelTotal;
        return;
      }
      const p = parseNum($('#' + f.id).value);
      if (p.empty) errors[f.id] = `${f.name} is required.`;
      else if (p.invalid) errors[f.id] = 'Enter a valid number.';
      else if (f.rule === 'positive' && p.value <= 0) errors[f.id] = `${f.name} must be greater than 0.`;
      else if (f.rule === 'nonneg' && p.value < 0) errors[f.id] = `${f.name} cannot be negative.`;
      else values[f.id] = p.value;
    });

    // Cross-field rules (only when both sides are individually valid)
    if ('openingKm' in values && 'closingKm' in values && values.closingKm < values.openingKm) {
      errors.closingKm = `Closing Km must be ≥ Opening Km (${f0(values.openingKm)}).`;
    }
    if ('openingFuel' in values && 'tankCapacity' in values && values.openingFuel > values.tankCapacity) {
      errors.openingFuel = `Opening fuel cannot exceed tank capacity (${f2(values.tankCapacity)} Ltr).`;
    }

    let entries = [];
    if (state.refuelOn) {
      const res = validateRefuelRows(values);
      Object.assign(errors, res.errors);
      entries = res.entries;
    }
    return { values, errors, entries };
  }

  /** All validatable field ids in on-screen order */
  function orderedIds() {
    const ids = FIELDS.map(f => f.id);
    if (state.refuelOn) {
      getRows().forEach(item => { const r = rowIds(item); ids.push(r.date, r.km, r.ltr); });
    }
    return ids;
  }

  function summaryRows(r) {
    return [
      { key: 'official',  label: 'Official Certificate Mileage (Km/Ltr)', value: f2(r.official) },
      { key: 'capacity',  label: 'Fuel Tank Capacity (Ltr)',              value: f2(r.capacity) },
      { key: 'openKm',    label: 'Opening Km reading',                    value: f0(r.openKm) },
      { key: 'closeKm',   label: 'Closing Km reading',                    value: f0(r.closeKm) },
      { key: 'totalKm',   label: 'Total Km Covered (Km)',                 value: f0(r.totalKm) },
      { key: 'openFuel',  label: 'Opening fuel balance (Ltr)',            value: f2(r.openFuel) },
      { key: 'purchased', label: 'Fuel purchased during month (Ltr)',     value: f2(r.purchased) },
      { key: 'consumed',  label: 'Fuel consumed during month (Ltr)',      value: f2(r.consumed) },
      { key: 'avg',       label: 'Current Average mileage (Km/Ltr)',      value: f2(r.avg) },
      { key: 'balance',   label: 'Fuel balance in the tank (Ltr)',        value: f2(r.balance) }
    ];
  }

  function onCalculate(e) {
    e.preventDefault();
    const { values: v, errors, entries } = validate();

    const ids = orderedIds();
    ids.forEach(id => setError(id, errors[id] || ''));
    const firstBad = ids.find(id => errors[id]);
    if (firstBad) {
      $('#' + firstBad).focus();
      shake(firstBad);
      toast('Please correct the highlighted fields.', 'error');
      return;
    }

    const totalKm = v.closingKm - v.openingKm;
    const consumed = totalKm / v.avgMileage;
    let balance = (v.openingFuel + v.fuelPurchased) - consumed;
    if (Math.abs(balance) < 0.005) balance = 0;      // avoid "-0.00"

    // Optional date-wise audit
    let log = null;
    if (state.refuelOn && entries.length) {
      const sorted = sortEntries(entries);
      sorted.forEach(en => refuelList.appendChild(en.item));   // show rows in audited order
      refreshRefuelUI();

      const audit = auditRefuels(sorted, {
        openKm: v.openingKm, openFuel: v.openingFuel, avg: v.avgMileage,
        capacity: v.tankCapacity, closeKm: v.closingKm
      });
      log = { rows: audit.rows, monthEnd: audit.monthEnd };
    }

    state.result = {
      vehicle: vehicleSelect.value || '',
      official: v.officialMileage,
      capacity: v.tankCapacity,
      openKm: v.openingKm,
      closeKm: v.closingKm,
      totalKm,
      openFuel: v.openingFuel,
      purchased: v.fuelPurchased,
      consumed,
      avg: v.avgMileage,
      balance,
      log
    };

    renderResult(state.result);

    // Notifications
    if (log) {
      const over = log.rows.filter(x => x.overflow);
      if (over.length === 1) {
        toast(`Warning: Tank capacity exceeded on ${dmy(over[0].dateISO)} by ${f2(over[0].excess)} Ltr!`, 'warning', 7000);
      } else if (over.length > 1) {
        toast(`Warning: Tank capacity exceeded on ${over.length} refuel dates!`, 'warning', 7000);
      }
    } else if (state.refuelOn) {
      toast('No refuel entries added. Fuel Purchased is taken as 0.00 Ltr.', 'info', 4500);
    }
    if (balance < 0) toast('Warning: Fuel balance is negative!', 'warning', 6000);
  }

  function renderResult(r) {
    const negative = r.balance < 0;
    summaryList.innerHTML = '';

    summaryRows(r).forEach(row => {
      const wrap = document.createElement('div');
      wrap.className = 'row' + (row.key === 'balance' ? ` row-balance ${negative ? 'neg' : 'pos'}` : '');
      const dt = document.createElement('dt'); dt.textContent = row.label;
      const dd = document.createElement('dd'); dd.textContent = row.value;
      wrap.append(dt, dd);
      summaryList.appendChild(wrap);
    });

    const chip = $('#vehicleChip');
    chip.hidden = !r.vehicle;
    chip.textContent = r.vehicle;
    $('#resultMeta').textContent = `Calculated on ${fmtDateTime(new Date())}`;
    $('#negAlert').hidden = !negative;

    renderAudit(r);

    resultCard.hidden = false;
    resultCard.classList.remove('reveal');
    void resultCard.offsetWidth;                      // restart animation
    resultCard.classList.add('reveal');
    requestAnimationFrame(() => resultCard.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  function renderAudit(r) {
    const log = r.log;
    const has = !!(log && log.rows.length);
    const section = $('#auditSection');
    const overflowAlert = $('#overflowAlert');
    const dryAlert = $('#dryAlert');
    const body = $('#auditBody');

    body.innerHTML = '';
    $('#overflowList').innerHTML = '';
    $('#dryList').innerHTML = '';
    section.hidden = !has;
    overflowAlert.hidden = true;
    dryAlert.hidden = true;
    if (!has) return;

    const li = (list, text) => {
      const el = document.createElement('li'); el.textContent = text; $(list).appendChild(el);
    };

    log.rows.forEach(row => {
      if (row.overflow) li('#overflowList', `Tank capacity exceeded on ${dmy(row.dateISO)} by ${f2(row.excess)} Ltr`);
      if (row.dry) li('#dryList', `Tank balance was negative (${f2(row.before)} Ltr) before the refuel on ${dmy(row.dateISO)}.`);

      const tr = document.createElement('tr');
      tr.setAttribute('role', 'row');
      if (row.overflow) tr.className = 'is-overflow';
      else if (row.dry) tr.className = 'is-dry';

      const cell = (label, text, cls) => {
        const td = document.createElement('td');
        td.setAttribute('role', 'cell');
        td.dataset.label = label;
        td.textContent = text;
        if (cls) td.className = cls;
        tr.appendChild(td);
      };
      cell('Date', dmy(row.dateISO));
      cell('Km Reading', f0(row.km));
      cell('Fuel Filled (Ltr)', f2(row.liters));
      cell('Balance Before (Ltr)', f2(row.before), row.dry ? 'neg' : '');
      cell('Balance After (Ltr)', f2(row.after), row.overflow ? 'neg' : '');

      const td = document.createElement('td');
      td.setAttribute('role', 'cell');
      td.dataset.label = 'Status';
      const badges = document.createElement('div');
      badges.className = 'badges';
      const badge = (text, cls) => {
        const b = document.createElement('span'); b.className = `badge ${cls}`; b.textContent = text; badges.appendChild(b);
      };
      if (row.overflow) badge(`Overflow (+${f2(row.excess)} Ltr)`, 'badge-over');
      if (row.dry) badge('Low/Neg Before', 'badge-warn');
      if (!row.overflow && !row.dry) badge('OK', 'badge-ok');
      td.appendChild(badges);
      tr.appendChild(td);

      body.appendChild(tr);
    });

    overflowAlert.hidden = !$('#overflowList').children.length;
    dryAlert.hidden = !$('#dryList').children.length;

    $('#auditNote').textContent =
      `Tank capacity ${f2(r.capacity)} Ltr · Average mileage ${f2(r.avg)} Km/Ltr · Sorted by date and Km.`;
    $('#auditFoot').textContent =
      `Month-end balance at Closing Km (${f0(r.closeKm)}): ${f2(log.monthEnd)} Ltr`;
  }

  form.addEventListener('submit', onCalculate);

  /* ==========================================================
     Clear (monthly fields + refuel rows; keeps vehicle specs)
     ========================================================== */
  $('#clearBtn').addEventListener('click', () => {
    MONTHLY_IDS.forEach(id => { $('#' + id).value = ''; });
    refuelList.innerHTML = '';
    refreshRefuelUI();
    orderedIds().forEach(id => setError(id, ''));
    FIELDS.forEach(f => setError(f.id, ''));
    resultCard.hidden = true;
    resultCard.classList.remove('reveal');
    state.result = null;
    $('#openingKm').focus();
  });

  /* ==========================================================
     PDF export
     ========================================================== */
  const PDF_DARK = [20, 20, 20];
  const PDF_RED = [200, 0, 0];
  const PDF_AMBER = [180, 83, 9];

  function drawAuditPdf(doc, r, startY) {
    const W = doc.internal.pageSize.getWidth();
    const H = doc.internal.pageSize.getHeight();
    const M = 20, LIMIT = H - 20, FULL = W - 2 * M;
    const log = r.log;
    const overflows = log.rows.filter(x => x.overflow);
    let y = startY;

    const color = c => doc.setTextColor(c[0], c[1], c[2]);

    const cols = [
      { head: ['Date'],                    w: 24, align: 'left'  },
      { head: ['Km', 'Reading'],           w: 24, align: 'right' },
      { head: ['Fuel Filled', '(Ltr)'],    w: 27, align: 'right' },
      { head: ['Balance', 'Before (Ltr)'], w: 30, align: 'right' },
      { head: ['Balance', 'After (Ltr)'],  w: 30, align: 'right' },
      { head: ['Status'],                  w: 35, align: 'left'  }
    ];
    let cx = M;
    cols.forEach(c => { c.x = cx; cx += c.w; });
    const textX = c => c.align === 'right' ? c.x + c.w - 2 : c.x + 3;

    const drawHead = () => {
      doc.setFillColor(236, 239, 244);
      doc.rect(M, y, FULL, 11, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      color(PDF_DARK);
      cols.forEach(c => c.head.forEach((line, i) => {
        const ty = y + (c.head.length === 1 ? 6.6 : 4.6 + i * 3.8);
        doc.text(line, textX(c), ty, { align: c.align });
      }));
      y += 11;
      doc.setDrawColor(60, 60, 60);
      doc.setLineWidth(0.3);
      doc.line(M, y, W - M, y);
    };

    const ensure = (h, redraw) => {
      if (y + h <= LIMIT) return;
      doc.addPage();
      y = 22;
      if (redraw) drawHead();
    };

    // Keep heading + first rows together
    const need = Math.min(12 + 6 + overflows.length * 5 + 11 + 9, LIMIT - 22);
    if (y + need > LIMIT) { doc.addPage(); y = 22; }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    color(PDF_DARK);
    doc.text('DATE-WISE REFUEL AUDIT', M, y);
    y += 6;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(80, 80, 80);
    doc.text(`Tank capacity: ${f2(r.capacity)} Ltr   |   Average mileage used: ${f2(r.avg)} Km/Ltr`, M, y);
    y += 6;

    if (overflows.length) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      color(PDF_RED);
      overflows.forEach(o => {
        ensure(5);
        doc.text(`Warning: Tank capacity exceeded on ${dmy(o.dateISO)} by ${f2(o.excess)} Ltr`, M, y);
        y += 5;
      });
      y += 2;
    }

    ensure(11 + 9);
    drawHead();

    log.rows.forEach(row => {
      const status = [];
      if (row.overflow) status.push({ t: `OVERFLOW +${f2(row.excess)} Ltr`, c: PDF_RED, b: true });
      if (row.dry) status.push({ t: 'Low/Neg Before', c: row.overflow ? PDF_RED : PDF_AMBER, b: true });
      if (!status.length) status.push({ t: 'OK', c: PDF_DARK, b: false });

      const rowH = Math.max(8, status.length * 4.4 + 3.6);
      ensure(rowH, true);

      if (row.overflow) {
        doc.setFillColor(253, 232, 232);
        doc.rect(M, y, FULL, rowH, 'F');
      }

      const base = y + 5.4;
      const rowColor = row.overflow ? PDF_RED : PDF_DARK;
      const rowFont = row.overflow ? 'bold' : 'normal';
      doc.setFontSize(9.5);

      const put = (text, c, font, col) => {
        doc.setFont('helvetica', font);
        color(c);
        doc.text(text, textX(col), base, { align: col.align });
      };
      put(dmy(row.dateISO), rowColor, rowFont, cols[0]);
      put(f0(row.km), rowColor, rowFont, cols[1]);
      put(f2(row.liters), rowColor, rowFont, cols[2]);
      if (row.dry && !row.overflow) put(f2(row.before), PDF_AMBER, 'bold', cols[3]);
      else put(f2(row.before), rowColor, rowFont, cols[3]);
      put(f2(row.after), rowColor, rowFont, cols[4]);

      status.forEach((s, i) => {
        doc.setFont('helvetica', s.b ? 'bold' : 'normal');
        color(s.c);
        doc.text(s.t, textX(cols[5]), base + i * 4.4);
      });

      doc.setDrawColor(215, 215, 215);
      doc.setLineWidth(0.2);
      doc.line(M, y + rowH, W - M, y + rowH);
      y += rowH;
    });

    ensure(8);
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(80, 80, 80);
    doc.text(`Month-end balance at Closing Km (${f0(r.closeKm)}): ${f2(log.monthEnd)} Ltr`, M, y);
    color(PDF_DARK);
  }

  $('#pdfBtn').addEventListener('click', () => {
    const r = state.result;
    if (!r) { toast('Please calculate first, then save the PDF.', 'error'); return; }

    const ctor = window.jspdf && window.jspdf.jsPDF;
    if (!ctor) { toast('PDF library could not be loaded. Check your internet connection.', 'error', 5000); return; }

    const now = new Date();
    const doc = new ctor({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    const W = doc.internal.pageSize.getWidth();
    const H = doc.internal.pageSize.getHeight();
    const M = 20;

    doc.setTextColor(20, 20, 20);

    // Title
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.text('MILEAGE CALCULATION REPORT', W / 2, 26, { align: 'center' });

    // Subtitle
    let y = 26;
    if (r.vehicle) {
      y += 9;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(12);
      doc.text(`Vehicle: ${r.vehicle}`, W / 2, y, { align: 'center' });
    }

    // Date (right aligned)
    y += 11;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text(fmtDateTime(now), W - M, y, { align: 'right' });

    // Rule
    y += 4;
    doc.setDrawColor(60, 60, 60);
    doc.setLineWidth(0.4);
    doc.line(M, y, W - M, y);

    // Summary rows
    y += 13;
    const rows = summaryRows(r);
    rows.forEach((row, i) => {
      const isLast = i === rows.length - 1;
      if (isLast) {
        y += 2;
        doc.setDrawColor(20, 20, 20);
        doc.setLineWidth(0.6);
        doc.line(M, y - 7, W - M, y - 7);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13);
      } else {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(11.5);
      }
      doc.text(row.label, M, y);
      doc.text(row.value, W - M, y, { align: 'right' });

      if (!isLast) {
        doc.setDrawColor(215, 215, 215);
        doc.setLineWidth(0.2);
        doc.line(M, y + 3.5, W - M, y + 3.5);
      }
      y += 10;
    });

    // Date-wise refuel audit (only when enabled and entries exist)
    if (r.log && r.log.rows.length) drawAuditPdf(doc, r, y + 2);

    // Page numbers for multi-page reports
    const pages = doc.getNumberOfPages();
    if (pages > 1) {
      for (let i = 1; i <= pages; i++) {
        doc.setPage(i);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(110, 110, 110);
        doc.text(`Page ${i} of ${pages}`, W / 2, H - 10, { align: 'center' });
      }
    }

    const safeReg = (r.vehicle || 'Vehicle').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'Vehicle';
    doc.save(`Mileage_Report_${safeReg}_${fmtFileDate(now)}.pdf`);
    toast('PDF report saved.', 'success');
  });

  /* ==========================================================
     Init
     ========================================================== */
  function init() {
    initTheme();
    loadVehicles();

    const last = store.getRaw(KEYS.last) || '';
    renderVehicleOptions(last);
    if (vehicleSelect.value) applyVehicle(vehicleSelect.value);

    setRefuelMode(false);        // OFF by default (also resets browser-restored state)
    refreshRefuelUI();
  }
  init();
})();

/* ==========================================================
   PWA: register the service worker (HTTPS or localhost only)
   ========================================================== */
if ('serviceWorker' in navigator &&
    (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js')
      .catch(err => console.warn('Service worker registration failed:', err));
  });
}