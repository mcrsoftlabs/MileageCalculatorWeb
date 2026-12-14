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
  const f2 = n => Number(n).toFixed(2);

  /* ==========================================================
     DOM references
     ========================================================== */
  const form = $('#calcForm');
  const vehicleSelect = $('#vehicleSelect');
  const resultCard = $('#resultCard');
  const summaryList = $('#summaryList');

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

  const state = { vehicles: [], result: null };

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
    const field = input.closest('.field');
    const err = document.getElementById(`${id}-err`);
    if (message) {
      field.classList.add('invalid');
      input.setAttribute('aria-invalid', 'true');
      err.textContent = message;
    } else {
      field.classList.remove('invalid');
      input.removeAttribute('aria-invalid');
      err.textContent = '';
    }
  }

  function shake(id) {
    const c = document.getElementById(id).closest('.control');
    c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake');
  }

  /* ==========================================================
     Theme
     ========================================================== */
  const themeBtn = $('#themeToggle');
  const metaTheme = $('meta[name="theme-color"]');

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    themeBtn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
    if (metaTheme) metaTheme.setAttribute('content', theme === 'dark' ? '#0a111e' : '#f4f6fb');
  }

  function initTheme() {
    applyTheme(document.documentElement.getAttribute('data-theme') || 'light');
    themeBtn.addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      store.setRaw(KEYS.theme, next);
      applyTheme(next);
    });
    // Follow OS changes only while the user hasn't chosen manually
    if (window.matchMedia) {
      const mq = matchMedia('(prefers-color-scheme: dark)');
      const onChange = e => { if (!store.getRaw(KEYS.theme)) applyTheme(e.matches ? 'dark' : 'light'); };
      mq.addEventListener ? mq.addEventListener('change', onChange) : mq.addListener && mq.addListener(onChange);
    }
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
     Add Vehicle modal
     ========================================================== */
  const overlay = $('#vehicleModal');
  const vForm = $('#vehicleForm');
  const mReg = $('#mReg');
  let lastFocused = null;

  function openModal() {
    lastFocused = document.activeElement;
    vForm.reset();
    ['mReg', 'mMileage', 'mCapacity'].forEach(id => setError(id, ''));
    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    setTimeout(() => mReg.focus(), 120);
  }

  function closeModal() {
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('modal-open');
    if (lastFocused && lastFocused.focus) lastFocused.focus({ preventScroll: true });
  }

  $('#addVehicleBtn').addEventListener('click', openModal);
  $('#modalCloseBtn').addEventListener('click', closeModal);
  $('#modalCancelBtn').addEventListener('click', closeModal);

  // Close on backdrop click (only when the press started on the backdrop)
  let downOnBackdrop = false;
  overlay.addEventListener('mousedown', e => { downOnBackdrop = e.target === overlay; });
  overlay.addEventListener('touchstart', e => { downOnBackdrop = e.target === overlay; }, { passive: true });
  overlay.addEventListener('click', e => { if (e.target === overlay && downOnBackdrop) closeModal(); });

  document.addEventListener('keydown', e => {
    if (!overlay.classList.contains('open')) return;
    if (e.key === 'Escape') { e.preventDefault(); closeModal(); return; }
    if (e.key === 'Tab') {                                   // simple focus trap
      const nodes = [...overlay.querySelectorAll('button, input, select, [href], [tabindex]:not([tabindex="-1"])')]
        .filter(n => !n.disabled && n.offsetParent !== null);
      if (!nodes.length) return;
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });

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
     Validation + calculation
     ========================================================== */
  FIELDS.forEach(f => $('#' + f.id).addEventListener('input', () => setError(f.id, '')));

  function validate() {
    const values = {};
    const errors = {};

    FIELDS.forEach(f => {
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
    return { values, errors };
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
    const { values: v, errors } = validate();

    FIELDS.forEach(f => setError(f.id, errors[f.id] || ''));
    const firstBad = FIELDS.find(f => errors[f.id]);
    if (firstBad) {
      const el = $('#' + firstBad.id);
      el.focus();
      shake(firstBad.id);
      toast('Please correct the highlighted fields.', 'error');
      return;
    }

    const totalKm = v.closingKm - v.openingKm;
    const consumed = totalKm / v.avgMileage;
    let balance = (v.openingFuel + v.fuelPurchased) - consumed;
    if (Math.abs(balance) < 0.005) balance = 0;      // avoid "-0.00"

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
      balance
    };

    renderResult(state.result);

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

    resultCard.hidden = false;
    resultCard.classList.remove('reveal');
    void resultCard.offsetWidth;                      // restart animation
    resultCard.classList.add('reveal');
    requestAnimationFrame(() => resultCard.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  form.addEventListener('submit', onCalculate);

  /* ==========================================================
     Clear (monthly fields only)
     ========================================================== */
  $('#clearBtn').addEventListener('click', () => {
    MONTHLY_IDS.forEach(id => { $('#' + id).value = ''; });
    FIELDS.forEach(f => setError(f.id, ''));
    resultCard.hidden = true;
    resultCard.classList.remove('reveal');
    state.result = null;
    $('#openingKm').focus();
  });

  /* ==========================================================
     PDF export
     ========================================================== */
  $('#pdfBtn').addEventListener('click', () => {
    const r = state.result;
    if (!r) { toast('Please calculate first, then save the PDF.', 'error'); return; }

    const ctor = window.jspdf && window.jspdf.jsPDF;
    if (!ctor) { toast('PDF library could not be loaded. Check your internet connection.', 'error', 5000); return; }

    const now = new Date();
    const doc = new ctor({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    const W = doc.internal.pageSize.getWidth();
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

    // Rows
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
  }
  init();
})();