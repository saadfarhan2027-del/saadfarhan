/** ============================================================
 * init.gs — التهيئة: تُشغَّل مرة واحدة من محرر Apps Script (راجع docs/05 خطوات النشر)
 *   initializeDatabase('بريد المالك@gmail.com')
 *   setOAuthClientId('xxxx.apps.googleusercontent.com')
 * تنشئ التبويبات بصيغ أعمدة مضبوطة (نص/رقم) وتزرع: العملات، الصلاحيات، الأدوار،
 * شجرة الحسابات، الإعدادات الافتراضية، فترة الشهر الحالي، ومستخدم مدير لبريد المالك.
 * ============================================================ */

/** نافذة إدخال من واجهة ملف Sheets عند التشغيل من المحرر — لا حاجة لدالة تشغيل وسيطة */
function uiPrompt_(title) {
  try {
    var ui = SpreadsheetApp.getUi();
    var res = ui.prompt(title);
    if (res.getSelectedButton() !== ui.Button.OK) return '';
    return String(res.getResponseText() || '').trim();
  } catch (e) {
    return ''; // بيئة بلا واجهة (تشغيل برمجي/محاكي)
  }
}

function initializeDatabase(ownerEmail) {
  if (!ownerEmail) {
    ownerEmail = uiPrompt_('التهيئة (خطوة 1/1): أدخل بريد المالك — حساب Google الذي سيدخل للنظام كمدير');
  }
  return DB.withLock(function () {
    var usersSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('users');
    if (usersSheet && usersSheet.getLastRow() > 1) throw new Error('النظام مهيأ مسبقًا — لا تكرر التهيئة');
    if (!ownerEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(ownerEmail))) {
      throw new Error('لم يُدخل بريد المالك. شغّل initializeDatabase من تبويب ملف Sheets المفتوح لتظهر نافذة الإدخال، أو مرّر البريد هكذا: initializeDatabase("you@gmail.com")');
    }

    createSheets_();
    seedCurrencies_();
    seedPermissionsAndRoles_();
    seedAccounts_();
    seedSettings_();
    PERIODS.ensureForDate(todayISO_());

    var adminRole = DB.find('roles', function (r) { return str_(r.code) === 'admin'; })[0];
    DB.insert('users', {
      id: uuid_(), email: String(ownerEmail).toLowerCase(), google_sub: '',
      name: 'المدير', role_id: adminRole.id, is_active: true,
      default_shift: '', created_at: nowISO_()
    }, null);

    var props = PropertiesService.getScriptProperties();
    if (!props.getProperty('SESSION_SECRET')) props.setProperty('SESSION_SECRET', uuid_() + uuid_());

    DB.insert('audit_log', {
      id: uuid_(), ts: nowISO_(), user_id: '', device_id: '', action: 'init.run',
      entity: 'system', entity_id: '', before: null, after: { owner: ownerEmail, version: CFG.VERSION }, reason: ''
    }, null);

    Logger.log('✅ تمت التهيئة. الخطوة التالية: setOAuthClientId(...) ثم سجّل الدخول من الواجهة ببريد: ' + ownerEmail);
    return 'تمت التهيئة بنجاح';
  });
}

function setOAuthClientId(clientId) {
  if (!clientId) {
    clientId = uiPrompt_('ضبط معرّف عميل OAuth: ألصق المعرّف المنتهي بـ apps.googleusercontent.com');
  }
  if (!clientId) throw new Error('لم يُدخل المعرّف (النافذة تظهر فقط وورقة Sheets مفتوحة بتبويب آخر). الأسهل بلا نوافذ: افتح تبويب settings في الملف وأضف صفًا: المفتاح oauth_client_id والقيمة معرّفك الكامل، ثم أعد الدخول. أو مرّره هكذا: setOAuthClientId("xxxx.apps.googleusercontent.com")');
  PropertiesService.getScriptProperties().setProperty('OAUTH_CLIENT_ID', String(clientId).trim());
  return 'تم حفظ OAUTH_CLIENT_ID';
}

function healthCheck() {
  return {
    users: DB.readAll('users').length,
    accounts: DB.readAll('accounts').length,
    currencies: DB.readAll('currencies').length,
    entries: DB.readAll('journal_entries').length,
    periods: DB.readAll('periods').length,
    oauth_set: !!PropertiesService.getScriptProperties().getProperty('OAUTH_CLIENT_ID')
  };
}

/* ============================================================
 * أدوات M7 — القبول والتشغيل الموازي (تشغيل من المحرر أو قائمة مخصصة)
 * ============================================================ */

/** نسخة احتياطية فورية للملف قبل أي اختبار — متطلب خطة القبول */
function backupNow() {
  var name = CFG.APP + '-نسخة-' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd_HH-mm');
  var file = DriveApp.getFileById(SpreadsheetApp.getActiveSpreadsheet().getId());
  var copy = file.makeCopy(name);
  Logger.log('✅ نسخة احتياطية: ' + name + ' (id: ' + copy.getId() + ')');
  DB.insert('audit_log', {
    id: uuid_(), ts: nowISO_(), user_id: '', device_id: '', action: 'system.backup',
    entity: 'system', entity_id: copy.getId(), before: null, after: { name: name }, reason: ''
  }, null);
  return copy.getId();
}

/** مدقق القبول الآلي: يعيد تقريرًا بطباعة كاملة — يشغَّل قبل الإقفال وبالتشغيل الموازي يوميًا */
function runAcceptanceChecks() {
  var out = { ok: true, checks: [] };
  function check(name, okFlag, detail) {
    out.checks.push({ name: name, ok: okFlag, detail: detail });
    if (!okFlag) out.ok = false;
    Logger.log((okFlag ? '✅ ' : '❌ ') + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : ''));
  }

  // 1) توازن الميزان الكلي
  var tb = JOURNAL.trialBalance({ from: '0000-01-01', to: '9999-12-31' });
  check('توازن ميزان المراجعة', tb.balanced, { debit: tb.totals.debit, credit: tb.totals.credit });

  // 2) كل قيد مرحّل متوازن منفردًا
  var badEntries = DB.find('journal_entries', function (e) { return str_(e.status) === 'posted'; })
    .map(function (e) { return JOURNAL.get(e.id); })
    .filter(function (x) {
      var d = 0, c = 0;
      x.lines.forEach(function (l) { d += num_(l.debit_base); c += num_(l.credit_base); });
      return Math.abs(d - c) > SETTINGS.getNum('rounding_tolerance', 1);
    }).length;
  check('توازن القيود منفردة', badEntries === 0, { unbalanced_entries: badEntries });

  // 3) تطابق المخزون مع الحركات وحساب 1141
  var integ = INVENTORY.integrityCheck();
  check('تطابق المخزون (رصيد=حركات، 1141=قيمة)', integ.ok, { problems: integ.problems, warnings: integ.warnings.length });

  // 4) تطابق كشوف الأطراف مع الرصيد المجسّد
  var parties = DB.readAll('customers').filter(function (c) { return truthy_(c.is_active); });
  var mism = 0, scanned = 0;
  parties.forEach(function (c) {
    var stmt = PARTIES.statement({ party_type: 'customer', party_id: c.id, from: '0000-01-01', to: '9999-12-31' });
    stmt.currencies.forEach(function (cc) {
      scanned++;
      var bookBal = PARTIES.getBalance('customer', c.id, cc.currency);
      if (Math.abs(cc.closing - bookBal) > SETTINGS.getNum('rounding_tolerance', 1)) mism++;
    });
  });
  check('كشوف العملاء مطابقة للأستاذ', mism === 0, { scanned: scanned, mismatches: mism });

  // 5) القيود المعلقة (مسودات) والتحصيلات على الحساب — معلوماتية
  var drafts = DB.find('journal_entries', function (e) { return str_(e.status) === 'draft'; }).length;
  var onAccount = DB.find('payments', function (r) { return num_(r.unallocated) > 0.0001; }).length;
  check('لا قيود مسودة عالقة (معلومة)', true, { draft_entries: drafts, on_account_payments: onAccount });

  Logger.log('النتيجة العامة: ' + (out.ok ? '✅ سليم — جاهز للإقفال/التشغيل' : '❌ توجد ملاحظات أعلاه'));
  return out;
}

/**
 * مولّد بيانات الأداء (للاختبار فقط — لا يُشغَّل في الإنتاج):
 * generateDemoData(300) يولّد فواتير موزعة على آخر 90 يومًا عبر محرك القيود الحقيقي.
 * حد واحد للتنفيذ ≈ 400 فاتورة (زمن Apps Script)؛ كرّر التنفيذ لتجميع حجم أكبر.
 */
function generateDemoData(invoicesCount) {
  return DB.withLock(function () {
    var n = Math.min(num_(invoicesCount) || 200, 400);
    INVENTORY.ensureDefaults();
    var today = todayISO_();
    if (!FX.getRate(today, 'USD')) FX.setRate({ date: today, currency_code: 'USD', rate_to_base: 260 }, { user_id: '' });
    if (!FX.getRate(today, 'SAR')) FX.setRate({ date: today, currency_code: 'SAR', rate_to_base: 69 }, { user_id: '' });

    // بذور أساسية إن كانت شبه فارغة
    var items = DB.find('items', function (i) { return truthy_(i.is_active); });
    if (items.length < 3) {
      var unitId = DB.readAll('units')[0].id;
      var boxId = DB.readAll('cash_accounts')[0].id;
      ['دراجة جبلية', 'دراجة أطفال', 'دمية قطيفة', 'مجموعة مكعبات'].forEach(function (nm, idx) {
        var it = INVENTORY.itemCreate({ name_ar: nm, base_unit_id: unitId, cost_method: 'WAC', reorder_point_base: 5, reorder_qty_base: 10 }, null);
        INVENTORY.itemUnitsSet({ item_id: it.id, units: [{ unit_id: unitId, conversion_to_base: 1, is_base: true, barcode: 'DEM' + (1000 + idx) }] }, null);
        INVENTORY.priceSet({ item_id: it.id, unit_id: unitId, price_level: 'retail', currency_code: 'YER', price: 20000 + idx * 5000 }, null);
        INVENTORY.priceSet({ item_id: it.id, unit_id: unitId, price_level: 'wholesale', currency_code: 'YER', price: 17000 + idx * 5000 }, null);
      });
      DB.insert('cash_accounts', {
        id: uuid_(), code: 'BOX-USD', name: 'صندوق الدولار', type: 'cash',
        wallet_id: '', currency: 'USD', gl_account_id: ACCOUNTS.byCode('1102').id, is_active: true
      }, null);
      items = DB.find('items', function (i) { return truthy_(i.is_active); });
    }
    var custs = DB.find('customers', function (c) { return truthy_(c.is_active); });
    if (custs.length < 20) {
      for (var ci = custs.length; ci < 20; ci++) {
        PARTIES.customerCreate({
          name: 'عميل تجريبي ' + (ci + 1), type: ci % 2 ? 'wholesale' : 'retail',
          phone: '7770000' + pad_(ci, 2), credit_limit: { YER: 2000000, USD: 5000 }, credit_days: 30
        }, null);
      }
      custs = DB.find('customers', function (c) { return truthy_(c.is_active); });
    }

    var boxYer = DB.find('cash_accounts', function (b) { return str_(b.currency) === 'YER'; })[0];
    var supp = DB.find('suppliers', function (s) { return truthy_(s.is_active); })[0];
    if (!supp) supp = PARTIES.supplierCreate({ name: 'مورد تجريبي', payment_terms_days: 30 }, null);

    function pickDate() {
      var dayOffset = Math.floor(Math.random() * 90);
      return new Date(Date.parse(today) - dayOffset * 86400000).toISOString().slice(0, 10);
    }

    // 1) مشتريات تملأ المخزون (ربع عدد الفواتير المطلوب)
    var purchased = 0;
    for (var pk = 0; pk < Math.ceil(n / 4); pk++) {
      var pit = items[Math.floor(Math.random() * items.length)];
      var piu = DB.find('item_units', function (x) { return str_(x.item_id) === str_(pit.id); })[0];
      try {
        INVOICES.createPurchase({
          supplier_id: supp.id, currency: 'YER', date: pickDate(),
          lines: [{ item_id: pit.id, unit_id: piu.unit_id, qty: 20, unit_cost: 10000 + Math.floor(Math.random() * 3000) }],
          payments: []
        }, { user_id: '' });
        purchased++;
      } catch (e) { Logger.log('تخطي شراء: ' + e.message); }
    }

    // 2) مبيعات عبر المحرك الحقيقي (نقدية وآجلة) — تنتج حركات مخزون وتكلفة وقيودًا صحيحة
    var created = 0;
    for (var k = 0; k < n; k++) {
      var party = custs[Math.floor(Math.random() * custs.length)];
      var it = items[Math.floor(Math.random() * items.length)];
      var iu = DB.find('item_units', function (x) { return str_(x.item_id) === str_(it.id); })[0];
      var level = str_(party.type) === 'wholesale' ? 'wholesale' : 'retail';
      var price = DB.find('prices', function (pr) {
        return str_(pr.item_id) === str_(it.id) && str_(pr.price_level) === level && str_(pr.currency_code) === 'YER';
      });
      if (!price.length) continue;
      var qty = 1 + Math.floor(Math.random() * 3);
      var total = qty * num_(price[0].price);
      var credit = Math.random() < 0.5;
      try {
        INVOICES.createSale({
          party_id: party.id, sale_type: level, currency: 'YER', date: pickDate(), due_date: pickDate(),
          lines: [{ item_id: it.id, unit_id: iu.unit_id, qty: qty, unit_price: num_(price[0].price) }],
          payments: credit ? [] : [{ method: 'cash', cash_account_id: boxYer.id, amount: total }]
        }, { user_id: '' });
        created++;
      } catch (e) { Logger.log('تخطي فاتورة: ' + e.message); }
    }
    Logger.log('✅ توليد: ' + purchased + ' شراء و' + created + ' فاتورة بيع على آخر 90 يومًا عبر المحرك الحقيقي. كرر التنفيذ لتجميع حجم أكبر.');
    return { purchases: purchased, sales: created };
  });
}

/** قائمة مخصصة في ملف Sheets لتشغيل أدوات M7 من الواجهة مباشرة */
function onOpen() {
  try {
    SpreadsheetApp.getUi().createMenu('حسابات المحل')
      .addItem('نسخة احتياطية الآن', 'backupNow')
      .addItem('فحص القبول الآلي', 'runAcceptanceChecks')
      .addSeparator()
      .addItem('تفعيل المهام والتذكيرات اليومية', 'setupM7Triggers')
      .addItem('إلغاء المهام المجدولة', 'removeM7Triggers')
      .addItem('سعر الصرف من الأمس (ترحيل صريح)', 'fxCarryFromYesterday')
      .addItem('تنظيف النسخ الاحتياطية القديمة (آخر 30)', 'pruneBackupsMenu')
      .addSeparator()
      .addItem('توليد بيانات أداء (200)', 'seedDemo200')
      .addToUi();
  } catch (e) { /* عند التشغيل من محرك الخدمات لا توجد واجهة */ }
}
function seedDemo200() { generateDemoData(200); }

/* ————— بناء التبويبات ————— */

function createSheets_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(TABLES).forEach(function (name) {
    var s = ss.getSheetByName(name);
    if (!s) s = ss.insertSheet(name);
    var cols = TABLES[name].map(function (c) { return c[0]; });
    if (s.getLastRow() === 0) {
      s.getRange(1, 1, 1, cols.length).setValues([cols]);
      s.setFrozenRows(1);
      s.getRange(1, 1, 1, cols.length).setFontWeight('bold');
    }
    // ضبط الصيغ: نص للتواريخ والمعرفات والJSON — رقم للأموال والكميات
    for (var i = 0; i < TABLES[name].length; i++) {
      var type = TABLES[name][i][1];
      var letter = colLetter_(i + 1);
      var fmt = (type === 'number') ? '0.########' : '@';
      s.getRange(letter + ':' + letter).setNumberFormat(fmt);
    }
  });
}

/* ————— البذور ————— */

function seedCurrencies_() {
  [['YER', 'الريال اليمني', 'ر.ي', 0, true], ['USD', 'الدولار الأمريكي', '$', 2, false], ['SAR', 'الريال السعودي', 'ر.س', 2, false]]
    .forEach(function (c) {
      DB.insert('currencies', {
        id: uuid_(), code: c[0], name_ar: c[1], symbol: c[2],
        decimals: c[3], is_base: c[4], is_active: true
      }, null);
    });
}

function seedPermissionsAndRoles_() {
  PERMISSION_SEED.forEach(function (p) {
    DB.insert('permissions', { code: p[0], module: p[1], name_ar: p[2], risk_level: p[3] }, null);
  });
  var roleIdByCode = {};
  ROLE_SEED.forEach(function (r) {
    var row = { id: uuid_(), code: r[0], name_ar: r[1], is_system: true };
    DB.insert('roles', row, null);
    roleIdByCode[r[0]] = row.id;
  });
  Object.keys(ROLE_DEFAULT_PERMISSIONS).forEach(function (roleCode) {
    var roleId = roleIdByCode[roleCode];
    var list = ROLE_DEFAULT_PERMISSIONS[roleCode];
    PERMISSION_SEED.forEach(function (p) {
      var allowed = (list === '*') ? true : (list.indexOf(p[0]) >= 0);
      DB.insert('role_permissions', {
        id: uuid_(), role_id: roleId, permission_code: p[0], allowed: allowed
      }, null);
    });
  });
}

/** شجرة الحسابات الافتراضية (وثيقة التصميم 2) — fx: يشارك في تقييم فروق العملة لاحقًا */
var ACCOUNT_SEED = [
  { code: '1', name_ar: 'الأصول', type: 'asset', parent: '', leaf: false },
  { code: '11', name_ar: 'الأصول المتداولة', type: 'asset', parent: '1', leaf: false },
  { code: '1101', name_ar: 'الصندوق الرئيسي (YER)', type: 'asset', parent: '11', leaf: true, fx: true },
  { code: '1102', name_ar: 'صندوق الدولار (USD)', type: 'asset', parent: '11', leaf: true, fx: true },
  { code: '1103', name_ar: 'صندوق الريال السعودي (SAR)', type: 'asset', parent: '11', leaf: true, fx: true },
  { code: '1131', name_ar: 'العملاء (ذمم مدينة)', type: 'asset', parent: '11', leaf: true, fx: true },
  { code: '1132', name_ar: 'مخصص الديون المشكوك في تحصيلها', type: 'asset', parent: '11', leaf: true },
  { code: '1141', name_ar: 'المخزون', type: 'asset', parent: '11', leaf: true },
  { code: '1151', name_ar: 'مصاريف مقدمة', type: 'asset', parent: '11', leaf: true },
  { code: '1161', name_ar: 'دفعات مقدمة للموردين', type: 'asset', parent: '11', leaf: true },
  { code: '1171', name_ar: 'ذمم مدينة أخرى', type: 'asset', parent: '11', leaf: true },
  { code: '2', name_ar: 'الالتزامات', type: 'liability', parent: '', leaf: false },
  { code: '2111', name_ar: 'الموردون (ذمم دائنة)', type: 'liability', parent: '2', leaf: true, fx: true },
  { code: '2112', name_ar: 'دفعات مقدمة من العملاء', type: 'liability', parent: '2', leaf: true },
  { code: '2121', name_ar: 'رواتب مستحقة', type: 'liability', parent: '2', leaf: true },
  { code: '2122', name_ar: 'مصاريف مستحقة', type: 'liability', parent: '2', leaf: true },
  { code: '2191', name_ar: 'ذمم دائنة أخرى', type: 'liability', parent: '2', leaf: true },
  { code: '3', name_ar: 'حقوق الملكية', type: 'equity', parent: '', leaf: false },
  { code: '3111', name_ar: 'رأس المال', type: 'equity', parent: '3', leaf: true },
  { code: '3121', name_ar: 'الأرباح المحتجزة', type: 'equity', parent: '3', leaf: true },
  { code: '3131', name_ar: 'مسحوبات المالك', type: 'equity', parent: '3', leaf: true },
  { code: '3901', name_ar: 'ملخص الدخل', type: 'equity', parent: '3', leaf: true },
  { code: '4', name_ar: 'الإيرادات', type: 'revenue', parent: '', leaf: false },
  { code: '4101', name_ar: 'مبيعات الجملة', type: 'revenue', parent: '4', leaf: true },
  { code: '4102', name_ar: 'مبيعات التجزئة', type: 'revenue', parent: '4', leaf: true },
  { code: '4201', name_ar: 'مردودات المبيعات', type: 'revenue', parent: '4', leaf: true },
  { code: '4301', name_ar: 'خصم مسموح به', type: 'revenue', parent: '4', leaf: true },
  { code: '4401', name_ar: 'أرباح فروق صرف محققة', type: 'revenue', parent: '4', leaf: true },
  { code: '4402', name_ar: 'أرباح فروق صرف غير محققة', type: 'revenue', parent: '4', leaf: true },
  { code: '4501', name_ar: 'إيرادات أخرى', type: 'revenue', parent: '4', leaf: true },
  { code: '5', name_ar: 'التكاليف والمصروفات', type: 'expense', parent: '', leaf: false },
  { code: '5101', name_ar: 'تكلفة البضاعة المباعة', type: 'expense', parent: '5', leaf: true },
  { code: '5201', name_ar: 'عجز الجرد', type: 'expense', parent: '5', leaf: true },
  { code: '5301', name_ar: 'الرواتب والأجور', type: 'expense', parent: '5', leaf: true },
  { code: '5302', name_ar: 'الإيجار', type: 'expense', parent: '5', leaf: true },
  { code: '5303', name_ar: 'كهرباء ومياه واتصالات', type: 'expense', parent: '5', leaf: true },
  { code: '5304', name_ar: 'نقل وشحن وتغليف', type: 'expense', parent: '5', leaf: true },
  { code: '5305', name_ar: 'رسوم وخدمات (تشمل رسوم المحافظ)', type: 'expense', parent: '5', leaf: true },
  { code: '5306', name_ar: 'إهلاك', type: 'expense', parent: '5', leaf: true },
  { code: '5401', name_ar: 'خسائر فروق صرف محققة', type: 'expense', parent: '5', leaf: true },
  { code: '5402', name_ar: 'خسائر فروق صرف غير محققة', type: 'expense', parent: '5', leaf: true },
  { code: '5501', name_ar: 'مصروف مخصص الديون المشكوك فيها', type: 'expense', parent: '5', leaf: true },
  { code: '5502', name_ar: 'مصروف الديون المعدومة', type: 'expense', parent: '5', leaf: true },
  { code: '5503', name_ar: 'فروق تقريب', type: 'expense', parent: '5', leaf: true },
  { code: '5901', name_ar: 'مصروفات أخرى', type: 'expense', parent: '5', leaf: true }
];

function seedAccounts_() {
  var idByCode = {};
  ACCOUNT_SEED.forEach(function (a) {
    var row = {
      id: uuid_(), code: a.code, name_ar: a.name_ar, name_en: '',
      type: a.type, subtype: '', parent_id: a.parent ? idByCode[a.parent] : '',
      is_leaf: a.leaf, currency_mode: 'multi', is_monetary_fx: !!a.fx, is_active: true
    };
    DB.insert('accounts', row, null);
    idByCode[a.code] = row.id;
  });
}

/** قيم افتراضية قابلة للتعديل من شاشة الإعدادات — لا تُعتبر قرارات نهائية */
var SETTINGS_SEED = {
  base_currency: 'YER',
  costing_method: 'WAC',
  rounding_tolerance: 1,
  rounding_account_code: '5503',
  aging_bands: [
    { max_days: 30, rate: 0 }, { max_days: 60, rate: 0.05 }, { max_days: 90, rate: 0.10 },
    { max_days: 180, rate: 0.25 }, { max_days: 99999, rate: 0.50 }
  ],
  provision_default_method: 'aging',
  writeoff_approval_levels: 2,
  credit_block_rules: { over_limit: true, overdue_days: 60, written_off_unrecovered: true },
  discount_approval_threshold_pct: 5,
  wallet_confidence: { auto_approve: 0.9, review: 0.6 },
  wallet_score_recommendations: { upgrade: 80, review: 60, suspend: 40 },
  device_stale_minutes: 30,
  wallet_score_weights: { reliability: 25, speed: 15, cost: 15, liquidity: 15, risk: 20, usage: 5, support: 5 },
  liquidity_alerts: { YER: 2000000, USD: 500, SAR: 2000 },
  fx_missing_policy: 'reject',
  unrealized_fx_reversal: true,
  offline_queue_enabled: true
};

function seedSettings_() {
  Object.keys(SETTINGS_SEED).forEach(function (k) {
    DB.insert('settings', { key: k, value: SETTINGS_SEED[k], updated_by: '', updated_at: nowISO_() }, null);
  });
}
