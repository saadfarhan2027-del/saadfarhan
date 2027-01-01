/** حسابات المحل — ملف موحد ALL-IN-ONE v3
 * الإصدار v3: معرّف OAuth من تبويب settings مباشرة + قراءة JSON متسامحة + نوافذ التهيئة
 */


// ═══════════════════ config.gs ═══════════════════

/** ============================================================
 * نظام «حسابات المحل» — M2 الأساس
 * config.gs — الثوابت، تعريف كل جداول النظام، أدوات عامة
 * قواعد عامة:
 *  - كل الأرقام القابلة للضبط (شرائح/نسب/حدود) تُقرأ من جدول settings — لا قواعد مثبتة في الكود.
 *  - التواريخ تُخزّن نصًا 'YYYY-MM-DD' والطوابع الزمنية ISO كنص، لتجنب التحويل التلقائي في Sheets.
 *  - الدوال هنا لا تمسك الأقفال؛ القفل يُمسك في router.gs حول كل عملية كتابة.
 * ============================================================ */

var CFG = {
  APP: 'حسابات المحل',
  VERSION: 'M2',
  BASE_CURRENCY_DEFAULT: 'YER', // عملة الدفاتر الافتراضية — تُقرأ من الإعدادات بعد التهيئة
  PROTECTED_APPEND_ONLY: ['audit_log', 'change_log', 'idempotency_keys'], // لا تعديل ولا حذف عبر update
  NO_CHANGE_LOG: ['change_log', 'idempotency_keys'], // لا تُسجَّل في سجل التغييرات (منع العودية/التضخم)
  SESSION_HOURS: 8,
  IDEMPOTENCY_KEEP_DAYS: 90,
  PAGE_SIZE: 50
};

/**
 * تعريف كل جداول النظام: اسم التبويب → [العمود، النوع]
 * الأنواع: text | number | bool | json | ts (تُخزّن كنص)
 * المخطط الكامل موثق في وثيقة التصميم 1 (docs/01).
 */
var TABLES = {
  // G1 — الإعدادات والمرجعية
  settings: [['key','text'],['value','json'],['updated_by','text'],['updated_at','ts']],
  currencies: [['id','text'],['code','text'],['name_ar','text'],['symbol','text'],['decimals','number'],['is_base','bool'],['is_active','bool']],
  fx_rates: [['id','text'],['date','text'],['currency_code','text'],['rate_to_base','number'],['source','text'],['entered_by','text'],['created_at','ts']],
  sequences: [['id','text'],['name','text'],['year','number'],['last_number','number']],
  periods: [['id','text'],['year','number'],['month','number'],['start_date','text'],['end_date','text'],['status','text'],['closed_by','text'],['closed_at','ts'],['reopen_reason','text']],
  change_log: [['id','text'],['entity','text'],['entity_id','text'],['op','text'],['version','number'],['updated_at','ts'],['updated_by','text']],

  // G2 — المستخدمون والرقابة
  users: [['id','text'],['email','text'],['google_sub','text'],['name','text'],['role_id','text'],['is_active','bool'],['default_shift','text'],['created_at','ts']],
  roles: [['id','text'],['code','text'],['name_ar','text'],['is_system','bool']],
  permissions: [['code','text'],['module','text'],['name_ar','text'],['risk_level','text']],
  role_permissions: [['id','text'],['role_id','text'],['permission_code','text'],['allowed','bool']],
  user_permission_overrides: [['id','text'],['user_id','text'],['permission_code','text'],['effect','text'],['granted_by','text'],['expires_at','text'],['reason','text'],['created_at','ts']],
  shifts: [['id','text'],['user_id','text'],['opened_at','ts'],['closed_at','ts'],['opening_float','json'],['status','text']],
  audit_log: [['id','text'],['ts','ts'],['user_id','text'],['device_id','text'],['action','text'],['entity','text'],['entity_id','text'],['before','json'],['after','json'],['reason','text']],
  attachments: [['id','text'],['entity_type','text'],['entity_id','text'],['drive_file_id','text'],['filename','text'],['mime','text'],['uploaded_by','text'],['uploaded_at','ts']],
  approvals: [['id','text'],['approval_type','text'],['entity_type','text'],['entity_id','text'],['payload','json'],['requested_by','text'],['requested_at','ts'],['status','text'],['decided_by','text'],['decided_at','ts'],['note','text']],
  devices: [['id','text'],['name','text'],['platform','text'],['secret_ref_name','text'],['status','text'],['allowed_wallet_ids','json'],['last_heartbeat_at','ts'],['registered_by','text']],

  // G3 — العملاء والموردون
  customers: [['id','text'],['code','text'],['name','text'],['phone','text'],['address','text'],['type','text'],['default_currency','text'],['price_level','text'],['credit_limit','json'],['credit_days','number'],['is_active','bool'],['credit_blocked','bool'],['blocked_reason','text'],['blocked_at','ts']],
  suppliers: [['id','text'],['code','text'],['name','text'],['phone','text'],['default_currency','text'],['payment_terms_days','number'],['priority_weight','number'],['is_active','bool']],
  party_balances: [['id','text'],['party_type','text'],['party_id','text'],['currency_code','text'],['balance','number'],['version','number'],['updated_at','ts']],

  // G4 — المخزون
  categories: [['id','text'],['parent_id','text'],['name_ar','text'],['is_active','bool']],
  units: [['id','text'],['name_ar','text'],['symbol','text']],
  items: [['id','text'],['sku','text'],['name_ar','text'],['name_en','text'],['category_id','text'],['base_unit_id','text'],['cost_method','text'],['reorder_point_base','number'],['reorder_qty_base','number'],['is_active','bool'],['notes','text']],
  item_units: [['id','text'],['item_id','text'],['unit_id','text'],['conversion_to_base','number'],['barcode','text'],['is_default_sale','bool'],['is_default_purchase','bool']],
  prices: [['id','text'],['item_id','text'],['unit_id','text'],['price_level','text'],['currency_code','text'],['price','number'],['valid_from','text']],
  warehouses: [['id','text'],['name','text'],['is_active','bool']],
  stock_moves: [['id','text'],['ts','ts'],['doc_type','text'],['doc_id','text'],['line_ref','text'],['item_id','text'],['unit_id','text'],['qty_base','number'],['unit_cost_base','number'],['currency','text'],['fx_rate','number'],['warehouse_id','text'],['user_id','text'],['class','text']],
  item_stock: [['id','text'],['item_id','text'],['warehouse_id','text'],['qty_base','number'],['avg_cost_base','number'],['version','number'],['updated_at','ts']],
  cost_layers: [['id','text'],['item_id','text'],['warehouse_id','text'],['qty_in','number'],['remaining','number'],['unit_cost_base','number'],['doc_ref','text']],
  stock_counts: [['id','text'],['count_no','text'],['warehouse_id','text'],['date','text'],['status','text'],['created_by','text'],['posted_at','ts'],['journal_id','text']],
  stock_count_lines: [['id','text'],['count_id','text'],['item_id','text'],['unit_id','text'],['counted_qty_base','number'],['system_qty_base','number'],['diff_qty_base','number'],['cost_base','number']],

  // G5 — الخزينة والبنوك والمحافظ
  cash_accounts: [['id','text'],['code','text'],['name','text'],['type','text'],['wallet_id','text'],['currency','text'],['gl_account_id','text'],['is_active','bool']],
  cash_balances: [['id','text'],['cash_account_id','text'],['currency_code','text'],['balance','number'],['version','number'],['updated_at','ts']],
  transfers: [['id','text'],['transfer_no','text'],['date','text'],['from_account','text'],['from_ccy','text'],['amount_from','number'],['to_account','text'],['to_ccy','text'],['amount_to','number'],['fx_rate','number'],['fee_amount','number'],['fee_ccy','text'],['fee_account','text'],['status','text'],['journal_id','text'],['created_by','text'],['client_op_id','text']],
  wallets: [['id','text'],['code','text'],['name','text'],['status','text'],['supported_currencies','json'],['gl_cash_account_id','text'],['channels','json'],['per_txn_limit','json'],['daily_limit','json'],['fees','json'],['activated_at','ts'],['activated_by','text'],['activation_reason','text'],['suspended_at','ts'],['suspended_reason','text'],['archived_at','ts']],
  wallet_channels: [['id','text'],['wallet_id','text'],['channel','text'],['status','text'],['config','json'],['approved_senders','json'],['template_id','text'],['last_event_at','ts']],
  wallet_templates: [['id','text'],['wallet_id','text'],['channel','text'],['version','number'],['pattern','text'],['field_map','json'],['is_active','bool']],
  wallet_notifications: [['id','text'],['received_at','ts'],['channel','text'],['device_id','text'],['wallet_id','text'],['sender_raw','text'],['raw_text','text'],['body_hash','text'],['external_id','text'],['status','text'],['parse_result','json'],['confidence','number'],['reject_reason','text'],['matched_payment_id','text'],['processed_by','text'],['posted_journal_id','text']],
  wallet_scores: [['id','text'],['wallet_id','text'],['period_month','text'],['metrics','json'],['weights','json'],['score','number'],['recommendation','text'],['computed_at','ts'],['decided_by','text'],['decision','text'],['decision_note','text']],

  // G6 — المبيعات والمشتريات والمدفوعات
  invoices: [['id','text'],['invoice_no','text'],['doc_class','text'],['date','text'],['party_type','text'],['party_id','text'],['sale_type','text'],['currency','text'],['fx_rate','number'],['subtotal','number'],['discount_total','number'],['total','number'],['paid_total','number'],['status','text'],['due_date','text'],['price_level','text'],['shift_id','text'],['created_by','text'],['device_id','text'],['client_op_id','text'],['original_invoice_id','text'],['return_reason','text'],['journal_id','text'],['cogs_base','number'],['posted_at','ts'],['version','number']],
  invoice_lines: [['id','text'],['invoice_id','text'],['item_id','text'],['unit_id','text'],['qty','number'],['qty_base','number'],['unit_price','number'],['discount_pct','number'],['discount_amount','number'],['line_total','number'],['cost_base_total','number'],['move_ids','json']],
  payment_schedules: [['id','text'],['invoice_id','text'],['seq','number'],['due_date','text'],['amount','number'],['currency','text'],['status','text']],
  payments: [['id','text'],['payment_no','text'],['date','text'],['class','text'],['party_type','text'],['party_id','text'],['method','text'],['cash_account_id','text'],['currency','text'],['fx_rate','number'],['amount','number'],['allocated_total','number'],['unallocated','number'],['wallet_notification_id','text'],['reference','text'],['note','text'],['status','text'],['journal_id','text'],['created_by','text'],['shift_id','text'],['client_op_id','text']],
  payment_allocations: [['id','text'],['payment_id','text'],['invoice_id','text'],['amount','number'],['fx_rate_at_alloc','number'],['realized_fx_base','number'],['note','text']],

  // G7 — المحاسبة
  accounts: [['id','text'],['code','text'],['name_ar','text'],['name_en','text'],['type','text'],['subtype','text'],['parent_id','text'],['is_leaf','bool'],['currency_mode','text'],['is_monetary_fx','bool'],['is_active','bool']],
  journal_entries: [['id','text'],['entry_no','text'],['date','text'],['memo','text'],['source_type','text'],['source_id','text'],['currency','text'],['fx_rate','number'],['status','text'],['reversal_of','text'],['period_id','text'],['created_by','text'],['posted_at','ts'],['client_op_id','text']],
  journal_lines: [['id','text'],['entry_id','text'],['line_no','number'],['account_id','text'],['debit','number'],['credit','number'],['currency','text'],['fx_rate','number'],['debit_base','number'],['credit_base','number'],['party_type','text'],['party_id','text'],['cash_account_id','text'],['item_id','text'],['memo','text']],
  fx_revaluations: [['id','text'],['run_date','text'],['scope','text'],['period_id','text'],['details','json'],['method','text'],['rates_snapshot','json'],['journal_id','text'],['created_by','text']],
  bad_debt_provisions: [['id','text'],['run_date','text'],['method','text'],['parameters','json'],['base_amounts','json'],['provision_amount','number'],['previous_balance','number'],['adjustment','number'],['journal_id','text'],['created_by','text'],['status','text']],

  // G8 — الديون الهالكة
  debt_cases: [['id','text'],['case_no','text'],['party_type','text'],['party_id','text'],['currency','text'],['original_amount','number'],['outstanding','number'],['oldest_invoice_date','text'],['days_overdue','number'],['bucket','text'],['status','text'],['assigned_to','text'],['notes','text'],['opened_at','ts']],
  write_offs: [['id','text'],['writeoff_no','text'],['debt_case_id','text'],['party_id','text'],['currency','text'],['fx_rate','number'],['amount','number'],['amount_base','number'],['reason','text'],['provision_available_base','number'],['provision_used_base','number'],['expense_base','number'],['status','text'],['journal_id','text'],['requested_by','text'],['requested_at','ts'],['posted_at','ts']],
  recoveries: [['id','text'],['recovery_no','text'],['write_off_id','text'],['payment_id','text'],['date','text'],['currency','text'],['fx_rate','number'],['amount','number'],['amount_base','number'],['journal_id','text'],['created_by','text'],['note','text']],

  // G9 — التنبيهات والمزامنة
  alerts: [['id','text'],['created_at','ts'],['type','text'],['severity','text'],['entity_type','text'],['entity_id','text'],['message_ar','text'],['data','json'],['status','text'],['resolved_by','text']],
  idempotency_keys: [['client_op_id','text'],['device_id','text'],['user_id','text'],['endpoint','text'],['request_hash','text'],['result','json'],['status','text'],['created_at','ts']],
  device_sync_state: [['device_id','text'],['pull_cursor','text'],['last_sync_at','ts']]
};

/* ————— أدوات عامة ————— */

function todayISO_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}
function nowISO_() { return new Date().toISOString(); }

function num_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  var n = parseFloat(String(v === null || v === undefined ? '' : v).replace(/[,\s]/g, ''));
  return isFinite(n) ? n : 0;
}
/** تقريب بالمنازل العشرية مع تصحيح خطأ الفاصلة العائمة */
function round_(n, d) {
  var f = Math.pow(10, d);
  return Math.round((n + Number.EPSILON) * f) / f;
}
function truthy_(v) {
  if (v === true || v === 1) return true;
  if (v === false || v === null || v === undefined || v === '') return false;
  return String(v).trim().toLowerCase() === 'true';
}
function str_(v) { return (v === null || v === undefined) ? '' : String(v); }
function uuid_() { return Utilities.getUuid(); }
function pad_(n, w) { var s = String(n); while (s.length < w) s = '0' + s; return s; }
function isValidDateStr_(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }
function ymOf_(dateStr) { var p = String(dateStr).split('-'); return { year: parseInt(p[0], 10), month: parseInt(p[1], 10) }; }
function lastDayOfMonth_(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function pad2_(n) { return pad_(n, 2); }

function colLetter_(n) { // 1 → A
  var s = '';
  while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
function jsonParseSafe_(s, dflt) {
  if (s === null || s === undefined || s === '') return dflt;
  if (typeof s === 'object') return s;
  try { return JSON.parse(s); } catch (e) { return dflt; }
}
/** إنشاء خطأ موسوم بكود يفهمه Router والواجهة */
function err_(code, msg, detail) {
  var e = new Error(msg);
  e.code = code;
  if (detail !== undefined) e.detail = detail;
  return e;
}

// ═══════════════════ db.gs ═══════════════════

/** ============================================================
 * db.gs — طبقة الوصول إلى Google Sheets
 * قراءة/كتابة مجمّعة بكائنات JS، كاش لكل تنفيذ، سجل تغييرات للمزامنة، تسلسل ترقيم، أقفال.
 * ملاحظة: دوال الكتابة هنا تفترض أن Router يمسك قفل السكربت (لا تُستدعى خارج Router/Init).
 * ============================================================ */

var DB = (function () {
  var _ss = null;
  var _sheet = {};   // name → Sheet
  var _hdr = {};     // name → [columns]
  var _rows = {};    // name → [objects] (كاش لكل تنفيذ)
  var _rowIdx = {};  // name → { id → رقم الصف في التبويب }

  function ss_() {
    if (!_ss) _ss = SpreadsheetApp.getActiveSpreadsheet();
    return _ss;
  }
  function sheet_(name) {
    if (_sheet[name]) return _sheet[name];
    var s = ss_().getSheetByName(name);
    if (!s) throw err_('DB_NO_TABLE', 'جدول غير موجود: ' + name + ' — شغّل init.gs → initializeDatabase أولًا');
    _sheet[name] = s;
    return s;
  }
  function headers_(name) {
    if (_hdr[name]) return _hdr[name];
    var spec = TABLES[name];
    if (!spec) throw err_('DB_UNKNOWN', 'جدول غير معرّف في TABLES: ' + name);
    _hdr[name] = spec.map(function (c) { return c[0]; });
    return _hdr[name];
  }
  function typeOf_(name, col) {
    var spec = TABLES[name];
    for (var i = 0; i < spec.length; i++) if (spec[i][0] === col) return spec[i][1];
    return 'text';
  }
  function invalidate_(name) { delete _rows[name]; delete _rowIdx[name]; }
  function clearCache() { _rows = {}; _rowIdx = {}; }

  function convertRead_(name, colName, v) {
    var t = typeOf_(name, colName);
    if (t === 'json') {
      // تحليل متسامح: JSON صحيح يُحلَّل؛ ونص خام كتبه المستخدم يدويًا في التبويب يُعاد كما هو
      if (v === null || v === undefined || v === '') return null;
      if (typeof v === 'object') return v;
      var p = jsonParseSafe_(v, undefined);
      return p === undefined ? str_(v) : p;
    }
    if (t === 'number') return num_(v);
    if (t === 'bool') return truthy_(v);
    return str_(v);
  }

  /** قراءة كل صفوف الجدول ككائنات (كاش لكل تنفيذ) — رقم الصف خاصية غير معدودة __row */
  function readAll(name) {
    if (_rows[name]) return _rows[name];
    var s = sheet_(name);
    var hdr = headers_(name);
    var out = [];
    var last = s.getLastRow();
    if (last > 1) {
      var vals = s.getRange(2, 1, last - 1, hdr.length).getValues();
      for (var i = 0; i < vals.length; i++) {
        var r = vals[i];
        if (str_(r[0]) === '') continue; // صف فارغ
        var o = {};
        for (var c = 0; c < hdr.length; c++) o[hdr[c]] = convertRead_(name, hdr[c], r[c]);
        Object.defineProperty(o, '__row', { value: i + 2, enumerable: false, writable: false });
        out.push(o);
      }
    }
    _rows[name] = out;
    return out;
  }

  function find(name, fn) { return readAll(name).filter(fn); }
  function byId(name, id) {
    var hit = find(name, function (x) { return str_(x.id) === str_(id); });
    return hit.length ? hit[0] : null;
  }

  function toRow_(name, obj) {
    var hdr = headers_(name);
    return hdr.map(function (h) {
      var t = typeOf_(name, h);
      var v = obj[h];
      if (t === 'json') return (v === undefined || v === null) ? '' : (typeof v === 'string' ? v : JSON.stringify(v));
      if (t === 'number') return (v === undefined || v === null || v === '') ? '' : num_(v);
      if (t === 'bool') return truthy_(v) ? 'true' : 'false';
      return str_(v);
    });
  }

  function logChange_(entity, id, op, ctx) {
    if (CFG.NO_CHANGE_LOG.indexOf(entity) >= 0) return;
    insert('change_log', {
      id: uuid_(), entity: entity, entity_id: str_(id), op: op,
      version: Date.now(), updated_at: nowISO_(), updated_by: ctx ? str_(ctx.user_id) : ''
    }, null);
  }

  function insert(name, obj, ctx) {
    if (!TABLES[name]) throw err_('DB_UNKNOWN', 'جدول غير معرّف: ' + name);
    var row = toRow_(name, obj);
    sheet_(name).appendRow(row);
    invalidate_(name);
    if (obj.id) logChange_(name, obj.id, 'insert', ctx);
    return obj;
  }

  function update(name, id, patch, ctx) {
    if (CFG.PROTECTED_APPEND_ONLY.indexOf(name) >= 0)
      throw err_('DB_PROTECTED', 'جدول للقراءة فقط لا يُعدَّل: ' + name);
    if (str_(id) === '')
      throw err_('DB_NO_ID', 'الجدول ' + name + ' بلا عمود id — استخدم updateWhere بدل update');
    var rows = readAll(name);
    var obj = null;
    for (var i = 0; i < rows.length; i++) {
      if (str_(rows[i].id) === str_(id)) { obj = rows[i]; break; }
    }
    if (!obj) throw err_('NOT_FOUND', 'سجل غير موجود: ' + name + '/' + id);
    var hdr = headers_(name);
    for (var k in patch) if (hdr.indexOf(k) >= 0) obj[k] = patch[k];
    sheet_(name).getRange(obj.__row, 1, 1, hdr.length).setValues([toRow_(name, obj)]);
    invalidate_(name);
    logChange_(name, id, 'update', ctx);
    return obj;
  }

  /** تحديث أول صف يطابق شرطًا (للجداول بلا عمود id مثل settings/idempotency_keys) */
  function updateWhere(name, matchFn, patch, ctx) {
    if (CFG.PROTECTED_APPEND_ONLY.indexOf(name) >= 0)
      throw err_('DB_PROTECTED', 'جدول للقراءة فقط لا يُعدَّل: ' + name);
    var rows = readAll(name);
    for (var i = 0; i < rows.length; i++) {
      if (matchFn(rows[i])) {
        var obj = rows[i];
        var hdr = headers_(name);
        for (var k in patch) if (hdr.indexOf(k) >= 0) obj[k] = patch[k];
        sheet_(name).getRange(obj.__row, 1, 1, hdr.length).setValues([toRow_(name, obj)]);
        invalidate_(name);
        logChange_(name, str_(obj.id || ''), 'update', ctx);
        return obj;
      }
    }
    return null;
  }

  /** تحديث إن وجد مطابقًا وإلا إدراج */
  function upsert(name, matchFn, obj, ctx) {
    var hit = find(name, matchFn);
    if (hit.length) return update(name, hit[0].id, obj, ctx);
    return insert(name, obj, ctx);
  }

  /** إدراج دفعة واحدة (أسرع بكثير من الإدراج الفردي في مولدات البيانات الكبيرة) */
  function insertMany(name, objs, ctx) {
    if (!TABLES[name]) throw err_('DB_UNKNOWN', 'جدول غير معرّف: ' + name);
    if (!objs || !objs.length) return;
    var hdr = headers_(name);
    var rows = objs.map(function (o) { return toRow_(name, o); });
    var s = sheet_(name);
    s.getRange(s.getLastRow() + 1, 1, rows.length, hdr.length).setValues(rows);
    invalidate_(name);
    if (CFG.NO_CHANGE_LOG.indexOf(name) < 0) {
      var clRows = objs.filter(function (o) { return o.id; }).map(function (o) {
        return { id: uuid_(), entity: name, entity_id: str_(o.id), op: 'insert', version: Date.now(), updated_at: nowISO_(), updated_by: ctx ? str_(ctx.user_id) : '' };
      });
      if (clRows.length) insertMany('change_log', clRows, null);
    }
  }

  /** رقم تسلسلي لكل (اسم، سنة) — يُستدعى داخل قفل */
  function nextSeq(name, year) {
    var rows = readAll('sequences');
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (str_(r.name) === str_(name) && num_(r.year) === num_(year)) {
        var n = num_(r.last_number) + 1;
        update('sequences', r.id, { last_number: n }, null);
        return n;
      }
    }
    insert('sequences', { id: uuid_(), name: str_(name), year: num_(year), last_number: 1 }, null);
    return 1;
  }

  /** قفل السكربت — لا تداخل أبدًا (Router فقط يمسكه) */
  function withLock(fn) {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(30000)) throw err_('BUSY', 'النظام مشغول الآن — أعد المحاولة بعد لحظات');
    try { return fn(); } finally { try { lock.releaseLock(); } catch (e) {} }
  }

  /**
   * تنفيذ بتفرّد (منع تكرار العمليات عند المزامنة لاحقًا).
   * يعيد نتيجة العملية الأصلية عند إعادة الإرسال بنفس client_op_id.
   */
  function withIdempotency(key, endpoint, params, ctx, fn) {
    if (!key) return fn();
    return withLock(function () {
      var existing = find('idempotency_keys', function (r) { return str_(r.client_op_id) === str_(key); });
      if (existing.length && str_(existing[0].status) === 'done') {
        return { __duplicate: true, result: existing[0].result };
      }
      var result = fn();
      var record = {
        client_op_id: str_(key), device_id: ctx ? str_(ctx.device_id) : '',
        user_id: ctx ? str_(ctx.user_id) : '', endpoint: str_(endpoint),
        request_hash: '', result: result, status: 'done', created_at: nowISO_()
      };
      if (existing.length) updateWhere('idempotency_keys', function (r) { return str_(r.client_op_id) === str_(key); }, record, ctx);
      else insert('idempotency_keys', record, ctx);
      maybeCleanup_();
      return result;
    });
  }

  /** تنظيف كسول لمفاتيح التفرّد الأقدم من مدة الاستبقاء */
  function maybeCleanup_() {
    if (Math.random() > 0.05) return;
    var cutoff = Date.now() - CFG.IDEMPOTENCY_KEEP_DAYS * 86400000;
    var rows = readAll('idempotency_keys');
    var s = sheet_('idempotency_keys');
    var removed = 0;
    for (var i = rows.length - 1; i >= 0; i--) {
      var t = Date.parse(str_(rows[i].created_at));
      if (isFinite(t) && t < cutoff) {
        s.deleteRow(i + 2); // الصف i + 2 (الأول للعناوين)
        removed++;
        invalidate_('idempotency_keys');
        readAll('idempotency_keys');
      }
    }
    if (removed) Logger.log('idempotency cleanup: ' + removed);
  }

  return {
    readAll: readAll, find: find, byId: byId, insert: insert, update: update, updateWhere: updateWhere, upsert: upsert, insertMany: insertMany,
    nextSeq: nextSeq, withLock: withLock, withIdempotency: withIdempotency, clearCache: clearCache,
    headers: headers_
  };
})();

// ═══════════════════ permissions.gs ═══════════════════

/** ============================================================
 * permissions.gs — فهرس الصلاحيات، الأدوار الافتراضية، ومحرك الفرض في الخادم
 * القاعدة: الدور 'admin' يتجاوز كل الفحوص؛ التجاوزات الفردية (deny تسبق grant).
 * ============================================================ */

/** [code, module, name_ar, risk] — يُزرع في جدول permissions عند التهيئة */
var PERMISSION_SEED = [
  ['pos.sell', 'المبيعات', 'إنشاء فاتورة بيع', 'medium'],
  ['pos.below_cost', 'المبيعات', 'بيع بأقل من التكلفة', 'high'],
  ['pos.oversell', 'المبيعات', 'بيع كمية أكبر من المتاح', 'high'],
  ['pos.discount_threshold', 'المبيعات', 'خصم يتجاوز الحد المضبوط', 'high'],
  ['pos.credit_override', 'المبيعات', 'تجاوز حد الائتمان', 'high'],
  ['invoices.void', 'المبيعات', 'إلغاء فاتورة مرحّلة', 'high'],
  ['invoices.return', 'المبيعات', 'إنشاء مرتجع', 'medium'],
  ['purchases.manage', 'المشتريات', 'إنشاء/تعديل فواتير الشراء', 'medium'],
  ['inventory.items', 'المخزون', 'إدارة الأصناف والفئات والأسعار', 'medium'],
  ['inventory.count_post', 'المخزون', 'ترحيل الجرد وتعديلاته', 'high'],
  ['cash.receipt', 'الصندوق', 'سند قبض', 'medium'],
  ['cash.payment', 'الصندوق', 'سند صرف', 'high'],
  ['cash.transfer', 'الصندوق', 'تحويل بين الحسابات', 'medium'],
  ['cash.shift_close', 'الصندوق', 'إقفال الوردية', 'medium'],
  ['customers.manage', 'الذمم', 'إدارة العملاء', 'medium'],
  ['suppliers.manage', 'الذمم', 'إدارة الموردين', 'medium'],
  ['credit.limits', 'الذمم', 'تعديل حدود الائتمان', 'high'],
  ['debts.case_manage', 'الديون', 'إدارة حالات الديون', 'medium'],
  ['debts.provision_run', 'الديون', 'تشغيل المخصص', 'high'],
  ['debts.writeoff_request', 'الديون', 'طلب إعدام دين', 'high'],
  ['debts.writeoff_approve', 'الديون', 'اعتماد الإعدام', 'critical'],
  ['debts.recovery', 'الديون', 'استرداد دين معدوم', 'high'],
  ['wallets.manage', 'المحافظ', 'إدارة المحافظ والقنوات', 'critical'],
  ['wallets.notifications_view', 'المحافظ', 'رؤية الإشعارات الخام', 'low'],
  ['wallets.match', 'المحافظ', 'المطابقة اليدوية', 'medium'],
  ['wallets.post_approve', 'المحافظ', 'اعتماد التحصيل وترحيله', 'high'],
  ['wallets.devices', 'المحافظ', 'إدارة أجهزة الالتقاط', 'high'],
  ['accounting.manual_journal', 'المحاسبة', 'إنشاء قيد يدوي', 'high'],
  ['accounting.post', 'المحاسبة', 'ترحيل القيود', 'high'],
  ['accounting.reverse', 'المحاسبة', 'عكس قيد مرحّل', 'critical'],
  ['accounting.fx_rates', 'المحاسبة', 'إدخال/تحديث أسعار الصرف', 'high'],
  ['accounting.period_close', 'المحاسبة', 'إقفال فترة', 'critical'],
  ['accounting.period_reopen', 'المحاسبة', 'فتح فترة مقفلة', 'critical'],
  ['reports.financial', 'التقارير', 'التقارير المالية (ميزان/أستاذ)', 'medium'],
  ['reports.sales', 'التقارير', 'تقارير المبيعات', 'low'],
  ['audit.view', 'الرقابة', 'قراءة سجل التدقيق', 'low'],
  ['admin.users', 'الإدارة', 'إدارة المستخدمين والأدوار والصلاحيات', 'critical'],
  ['admin.settings', 'الإدارة', 'إعدادات النظام وشجرة الحسابات', 'critical']
];

/** [code, name_ar] */
var ROLE_SEED = [
  ['admin', 'مدير'],
  ['accountant', 'محاسب'],
  ['cashier', 'أمين صندوق'],
  ['storekeeper', 'أمين مخزن'],
  ['sales', 'مبيعات']
];

/** صلاحيات الأدوار الافتراضية — '*' يعني كل الفهرس (admin فقط) */
var ROLE_DEFAULT_PERMISSIONS = {
  admin: '*',
  accountant: [
    'cash.receipt', 'cash.payment', 'cash.transfer',
    'accounting.manual_journal', 'accounting.post', 'accounting.reverse', 'accounting.fx_rates',
    'accounting.period_close', 'accounting.period_reopen',
    'reports.financial', 'reports.sales', 'audit.view',
    'customers.manage', 'suppliers.manage', 'credit.limits',
    'debts.case_manage', 'debts.provision_run', 'debts.writeoff_request',
    'wallets.notifications_view', 'wallets.match', 'wallets.post_approve',
    'inventory.items', 'invoices.return', 'purchases.manage'
  ],
  cashier: [
    'pos.sell', 'cash.receipt', 'cash.payment', 'cash.transfer', 'cash.shift_close',
    'reports.sales', 'wallets.notifications_view', 'wallets.match', 'wallets.post_approve'
  ],
  storekeeper: ['inventory.items', 'inventory.count_post', 'purchases.manage', 'reports.sales'],
  sales: ['pos.sell', 'invoices.return', 'reports.sales']
};

var PERMS = (function () {
  function roleOf(user) {
    if (!user) return null;
    return DB.byId('roles', user.role_id);
  }

  /** الفرض النهائي: دور مدير → true؛ وإلا صلاحية الدور ثم التجاوزات الفردية */
  function has(user, code) {
    if (!user || !truthy_(user.is_active)) return false;
    var role = roleOf(user);
    if (!role) return false;
    if (str_(role.code) === 'admin') return true;

    var allowed = false;
    var rp = DB.find('role_permissions', function (r) {
      return str_(r.role_id) === str_(role.id) && str_(r.permission_code) === code;
    });
    for (var i = 0; i < rp.length; i++) if (truthy_(rp[i].allowed)) { allowed = true; break; }

    var ov = DB.find('user_permission_overrides', function (r) {
      return str_(r.user_id) === str_(user.id) && str_(r.permission_code) === code;
    });
    var today = todayISO_();
    for (var j = 0; j < ov.length; j++) {
      var exp = str_(ov[j].expires_at);
      if (exp && exp < today) continue; // تجاوز منتهي
      if (str_(ov[j].effect) === 'deny') return false; // المنع يتقدم على المنح
      if (str_(ov[j].effect) === 'grant') allowed = true;
    }
    return allowed;
  }

  /** كل الأكواد الممنوحة للمستخدم (ترسل للواجهة لإخفاء العناصر — الفرض الفعلي في الخادم) */
  function listFor(user) {
    var catalog = DB.readAll('permissions');
    var out = [];
    for (var i = 0; i < catalog.length; i++) {
      if (has(user, catalog[i].code)) out.push(catalog[i].code);
    }
    return out;
  }

  return { has: has, listFor: listFor, roleOf: roleOf };
})();

// ═══════════════════ audit.gs ═══════════════════

/** ============================================================
 * audit.gs — سجل التدقيق (append-only: إدراج فقط عبر DB، والتعديل محظور في db.gs)
 * ============================================================ */

/**
 * ctx: { user_id, device_id } — قد يكون null في التهيئة
 * before/after: كائنات تُخزَّن JSON
 */
function writeAudit_(ctx, action, entity, entityId, before, after, reason) {
  DB.insert('audit_log', {
    id: uuid_(),
    ts: nowISO_(),
    user_id: ctx ? str_(ctx.user_id) : '',
    device_id: ctx ? str_(ctx.device_id) : '',
    action: str_(action),
    entity: str_(entity),
    entity_id: str_(entityId || ''),
    before: before || null,
    after: after || null,
    reason: str_(reason || '')
  }, null);
}

var AUDIT = (function () {
  /** قائمة مع فلاتر: from/to (بالتاريخ)، user_id، q (بحث حر في action/entity/entity_id/reason) */
  function list(p) {
    var from = str_(p.from), to = str_(p.to);
    var uid = str_(p.user_id), q = str_(p.q).toLowerCase();
    var page = Math.max(1, num_(p.page) || 1);
    var size = CFG.PAGE_SIZE;

    var rows = DB.readAll('audit_log').filter(function (r) {
      var d = str_(r.ts).slice(0, 10);
      if (from && d < from) return false;
      if (to && d > to) return false;
      if (uid && str_(r.user_id) !== uid) return false;
      if (q) {
        var hay = (str_(r.action) + ' ' + str_(r.entity) + ' ' + str_(r.entity_id) + ' ' + str_(r.reason)).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    rows.sort(function (a, b) { return str_(b.ts).localeCompare(str_(a.ts)); });

    var start = (page - 1) * size;
    var pageRows = rows.slice(start, start + size).map(function (r) {
      var u = DB.byId('users', r.user_id);
      return {
        id: r.id, ts: r.ts, user: u ? u.name : str_(r.user_id),
        device_id: r.device_id, action: r.action, entity: r.entity, entity_id: r.entity_id,
        before: r.before, after: r.after, reason: r.reason
      };
    });
    return { rows: pageRows, page: page, total: rows.length, has_more: (start + size) < rows.length };
  }
  return { list: list };
})();

// ═══════════════════ auth.gs ═══════════════════

/** ============================================================
 * auth.gs — الدخول بحساب Google (Google Identity Services)
 * التحقق من رمز الهوية (ID Token) عبر نقطة tokeninfo الرسمية، ثم إصدار جلسة موقّعة HMAC-SHA256.
 * المرجع: https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
 * الأسرار في Script Properties فقط (خارج ملفات البيانات).
 * ============================================================ */

var AUTH = (function () {
  function props_() { return PropertiesService.getScriptProperties(); }

  function secret_() {
    var s = props_().getProperty('SESSION_SECRET');
    if (!s) {
      s = uuid_() + uuid_() + uuid_();
      props_().setProperty('SESSION_SECRET', s);
    }
    return s;
  }

  function b64u_(data) {
    return Utilities.base64EncodeWebSafe(data).replace(/=+$/, '');
  }
  function hmac_(payload) {
    var sig = Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_256, payload, secret_());
    return b64u_(sig);
  }

  /** إصدار جلسة موقعة لمدة CFG.SESSION_HOURS — التوقيع على نص body المرمّز نفسه */
  function issue(user) {
    var now = Date.now();
    var payload = JSON.stringify({
      uid: user.id, email: user.email, iat: now, exp: now + CFG.SESSION_HOURS * 3600 * 1000
    });
    var body = b64u_(payload);
    return { token: body + '.' + hmac_(body), exp: now + CFG.SESSION_HOURS * 3600 * 1000 };
  }

  /** التحقق من رمز الجلسة — يعيد الحمولة أو يرمي AUTH / AUTH_EXPIRED */
  function verifyToken(token) {
    var parts = str_(token).split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw err_('AUTH', 'جلسة غير صالحة');
    var expected = hmac_(parts[0]);
    if (expected !== parts[1]) throw err_('AUTH', 'جلسة غير صالحة (توقيع)');
    var b64 = parts[0];
    while (b64.length % 4 !== 0) b64 += '=';
    var payload = jsonParseSafe_(Utilities.newBlob(Utilities.base64DecodeWebSafe(b64)).getDataAsString(), null);
    if (!payload || !payload.uid) throw err_('AUTH', 'جلسة غير صالحة (حمولة)');
    if (!payload.exp || Number(payload.exp) < Date.now()) throw err_('AUTH_EXPIRED', 'انتهت صلاحية الجلسة — سجّل الدخول من جديد');
    return payload;
  }

  /**
   * الدخول: التحقق من ID Token الصادر من Google Identity Services في الواجهة.
   * 1) tokeninfo: aud يجب أن يساوي OAUTH_CLIENT_ID، والبريد موثق، وغير منتهٍ.
   * 2) البريد يجب أن يكون مستخدمًا نشطًا في النظام.
   * 3) أول دخول يربط google_sub بحساب المستخدم.
   */
  function login(idToken, deviceId) {
    var clientId = props_().getProperty('OAUTH_CLIENT_ID');
    if (!clientId) clientId = str_(SETTINGS.get('oauth_client_id', ''));
    if (!clientId) throw err_('CONFIG', 'لم يُضبط معرّف عميل OAuth. الطريقة الأسهل بلا أي كود: افتح تبويب settings في ملف Sheet وأضف صفًا جديدًا: المفتاح oauth_client_id والقيمة معرّفك المنتهي بـ apps.googleusercontent.com، ثم أعد الدخول فورًا. أو شغّل setOAuthClientId مع ورقة مفتوحة');
    if (!idToken) throw err_('AUTH', 'رمز الدخول مفقود');

    var resp = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), { muteHttpExceptions: true });
    if (resp.getResponseCode() !== 200) throw err_('AUTH', 'رمز الدخول غير صالح');
    var info = jsonParseSafe_(resp.getContentText(), null);
    if (!info || str_(info.aud) !== clientId) throw err_('AUTH', 'رمز الدخول غير موجّه لهذا التطبيق (aud)');
    if (str_(info.email_verified).toLowerCase() !== 'true') throw err_('AUTH', 'بريد غير موثق من Google');
    if (!info.exp || Number(info.exp) * 1000 < Date.now()) throw err_('AUTH_EXPIRED', 'رمز الدخول منتهٍ');
    if (!info.email) throw err_('AUTH', 'رمز بلا بريد إلكتروني');

    var hits = DB.find('users', function (u) {
      return str_(u.email).toLowerCase() === str_(info.email).toLowerCase() && truthy_(u.is_active);
    });
    if (!hits.length) throw err_('AUTH', 'هذا البريد غير مسجل في النظام — أضفه من شاشة المستخدمين أولًا');
    var user = hits[0];

    if (!str_(user.google_sub)) {
      DB.update('users', user.id, { google_sub: str_(info.sub) }, { user_id: user.id });
    }

    var session = issue(user);
    var role = DB.byId('roles', user.role_id);
    writeAudit_({ user_id: user.id, device_id: deviceId }, 'auth.login', 'users', user.id, null, { email: user.email }, '');

    return {
      token: session.token,
      expires_at: new Date(session.exp).toISOString(),
      user: {
        id: user.id, name: user.name, email: user.email,
        role: role ? str_(role.code) : '', role_name: role ? str_(role.name_ar) : ''
      },
      permissions: PERMS.listFor(user)
    };
  }

  /** بناء سياق الطلب من رمز الجلسة (يُستدعى في Router لكل عملية محمية) */
  function contextFromToken(token, deviceId) {
    var payload = verifyToken(token);
    var user = DB.byId('users', payload.uid);
    if (!user || !truthy_(user.is_active)) throw err_('AUTH', 'المستخدم غير موجود أو موقوف');
    return { user: user, user_id: user.id, device_id: str_(deviceId || ''), email: user.email };
  }

  return { login: login, contextFromToken: contextFromToken, verifyToken: verifyToken };
})();

// ═══════════════════ settings.gs ═══════════════════

/** ============================================================
 * settings.gs — الإعدادات (مفتاح → قيمة JSON): كل الأرقام القابلة للضبط هنا
 * ============================================================ */

var SETTINGS = (function () {
  function all() {
    var rows = DB.readAll('settings');
    var o = {};
    rows.forEach(function (r) { o[str_(r.key)] = r.value; });
    return o;
  }

  function get(key, dflt) {
    var hit = DB.find('settings', function (x) { return str_(x.key) === str_(key); });
    if (!hit.length) return dflt;
    var v = hit[0].value;
    return (v === null || v === undefined) ? dflt : v;
  }

  function getNum(key, dflt) { return num_(get(key, dflt)); }

  function set(key, value, ctx, reason) {
    if (!str_(key)) throw err_('VALIDATION', 'مفتاح الإعداد مطلوب');
    var before = get(key, null);
    // جدول settings بلا عمود id — التحديث عبر شرط المفتاح حصرًا
    var updated = DB.updateWhere('settings',
      function (r) { return str_(r.key) === str_(key); },
      { key: str_(key), value: value, updated_by: ctx.user_id, updated_at: nowISO_() },
      ctx
    );
    if (!updated) {
      DB.insert('settings', { key: str_(key), value: value, updated_by: ctx.user_id, updated_at: nowISO_() }, ctx);
    }
    writeAudit_(ctx, 'settings.set', 'settings', key, before, value, str_(reason || ''));
    return value;
  }

  function baseCurrency() { return str_(get('base_currency', CFG.BASE_CURRENCY_DEFAULT)); }

  return { all: all, get: get, getNum: getNum, set: set, baseCurrency: baseCurrency };
})();

// ═══════════════════ accounts.gs ═══════════════════

/** ============================================================
 * accounts.gs — شجرة الحسابات: إنشاء/تعديل محدود/أرشفة (لا حذف نهائي)
 * القاعدة: القيد على الحسابات الورقية فقط؛ النوع يجب أن يطابق الأب.
 * ============================================================ */

var ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'revenue', 'expense'];

var ACCOUNTS = (function () {
  function list() {
    var rows = DB.readAll('accounts').slice();
    rows.sort(function (a, b) { return str_(a.code).localeCompare(str_(b.code), 'en'); });
    return rows.map(function (a) {
      return {
        id: a.id, code: a.code, name_ar: a.name_ar, name_en: a.name_en,
        type: a.type, subtype: a.subtype, parent_id: a.parent_id,
        is_leaf: a.is_leaf, currency_mode: a.currency_mode,
        is_monetary_fx: a.is_monetary_fx, is_active: a.is_active
      };
    });
  }

  function byCode(code) {
    var hit = DB.find('accounts', function (a) { return str_(a.code) === str_(code); });
    return hit.length ? hit[0] : null;
  }

  function assertValidParent_(parentId, type) {
    if (!str_(parentId)) return; // جذر بلا أب مسموح للمجموعات الرئيسية
    var parent = DB.byId('accounts', parentId);
    if (!parent) throw err_('VALIDATION', 'الحساب الأب غير موجود');
    if (truthy_(parent.is_leaf)) throw err_('VALIDATION', 'لا يمكن وضع حساب تحت حساب ورقي — اختر مجموعة');
    if (str_(parent.type) !== str_(type)) throw err_('VALIDATION', 'نوع الحساب يجب أن يطابق نوع الأب');
    return parent;
  }

  function create(p, ctx) {
    var code = str_(p.code).trim();
    var nameAr = str_(p.name_ar).trim();
    if (!code || !nameAr) throw err_('VALIDATION', 'الكود والاسم مطلوبان');
    if (ACCOUNT_TYPES.indexOf(str_(p.type)) < 0) throw err_('VALIDATION', 'نوع حساب غير صالح');
    if (byCode(code)) throw err_('VALIDATION', 'الكود مستخدم مسبقًا: ' + code);
    assertValidParent_(p.parent_id, p.type);
    var hasParent = !!str_(p.parent_id);
    var row = {
      id: uuid_(), code: code, name_ar: nameAr, name_en: str_(p.name_en || ''),
      type: str_(p.type), subtype: str_(p.subtype || ''),
      parent_id: str_(p.parent_id || ''),
      is_leaf: truthy_(p.is_leaf === undefined ? true : p.is_leaf),
      currency_mode: str_(p.currency_mode || 'multi'),
      is_monetary_fx: truthy_(p.is_monetary_fx), is_active: true
    };
    if (!hasParent && row.is_leaf) throw err_('VALIDATION', 'حساب جذري يجب أن يكون مجموعة');
    DB.insert('accounts', row, ctx);
    writeAudit_(ctx, 'accounts.create', 'accounts', row.id, null, row, str_(p.reason || ''));
    return row;
  }

  /** تعديل محدود: الأسماء والنوع الفرعي وخصائص العملات — الكود غير قابل للتغيير */
  function update(id, patch, ctx) {
    var acc = DB.byId('accounts', id);
    if (!acc) throw err_('NOT_FOUND', 'حساب غير موجود');
    var before = { name_ar: acc.name_ar, name_en: acc.name_en, subtype: acc.subtype, is_monetary_fx: acc.is_monetary_fx };
    var after = {};
    ['name_ar', 'name_en', 'subtype'].forEach(function (k) {
      if (patch[k] !== undefined) { after[k] = str_(patch[k]); }
    });
    if (patch.is_monetary_fx !== undefined) after.is_monetary_fx = truthy_(patch.is_monetary_fx);
    DB.update('accounts', id, after, ctx);
    writeAudit_(ctx, 'accounts.update', 'accounts', id, before, after, str_(patch.reason || ''));
    return DB.byId('accounts', id);
  }

  /** أرشفة (لا حذف نهائي): يشترط لا أبناء نشطين ولا قيود مرتبطة */
  function archive(id, reason, ctx) {
    var acc = DB.byId('accounts', id);
    if (!acc) throw err_('NOT_FOUND', 'حساب غير موجود');
    var children = DB.find('accounts', function (a) {
      return str_(a.parent_id) === str_(id) && truthy_(a.is_active);
    });
    if (children.length) throw err_('VALIDATION', 'لا يمكن أرشفة حساب له أبناء نشطون');
    var used = DB.find('journal_lines', function (l) { return str_(l.account_id) === str_(id); });
    if (used.length) throw err_('VALIDATION', 'الحساب له قيود مرتبطة — لا يمكن أرشفته');
    DB.update('accounts', id, { is_active: false }, ctx);
    writeAudit_(ctx, 'accounts.archive', 'accounts', id, { is_active: true }, { is_active: false }, str_(reason || ''));
    return true;
  }

  /** تحقق يُستخدم في محرك القيود: حساب ورقي نشط */
  function assertLeafActive(id) {
    var acc = DB.byId('accounts', id);
    if (!acc) throw err_('VALIDATION', 'حساب غير موجود: ' + id);
    if (!truthy_(acc.is_active)) throw err_('VALIDATION', 'حساب مؤرشف: ' + acc.code + ' ' + acc.name_ar);
    if (!truthy_(acc.is_leaf)) throw err_('VALIDATION', 'لا يجوز القيد على مجموعة — اختر حسابًا ورقيًا: ' + acc.code);
    return acc;
  }

  return { list: list, byCode: byCode, create: create, update: update, archive: archive, assertLeafActive: assertLeafActive };
})();

// ═══════════════════ fx.gs ═══════════════════

/** ============================================================
 * fx.gs — أسعار الصرف: إدخال يدوي بتاريخ (سعر واحد لكل عملة/يوم)
 * rate_to_base = كم من عملة الأساس (YER) مقابل 1 من العملة الأجنبية.
 * الغياب لا يُفترض بصمت: getRateOrThrow يرفض المستند عند غياب سعر التاريخ.
 * ============================================================ */

var FX = (function () {

  function currenciesActive_() {
    return DB.find('currencies', function (c) { return truthy_(c.is_active); });
  }
  function currencyByCode_(code) {
    var hit = DB.find('currencies', function (c) { return str_(c.code) === str_(code); });
    return hit.length ? hit[0] : null;
  }

  function list(limit) {
    var rows = DB.readAll('fx_rates').slice();
    rows.sort(function (a, b) {
      var d = str_(b.date).localeCompare(str_(a.date));
      if (d !== 0) return d;
      return str_(b.created_at).localeCompare(str_(a.created_at));
    });
    return rows.slice(0, num_(limit) || 100).map(function (r) {
      var u = DB.byId('users', r.entered_by);
      return {
        id: r.id, date: r.date, currency_code: r.currency_code,
        rate_to_base: r.rate_to_base, source: r.source,
        entered_by: u ? u.name : str_(r.entered_by), created_at: r.created_at
      };
    });
  }

  /** سعر تاريخ معين — الأساس يعيد 1 دائمًا؛ غير موجود → null */
  function getRate(date, currency) {
    if (str_(currency) === SETTINGS.baseCurrency()) return { rate_to_base: 1, source: 'base', date: str_(date) };
    var hit = DB.find('fx_rates', function (r) {
      return str_(r.date) === str_(date) && str_(r.currency_code) === str_(currency);
    });
    return hit.length ? hit[0] : null;
  }

  function getRateOrThrow(date, currency) {
    var r = getRate(date, currency);
    if (!r) throw err_('FX_MISSING', 'لا يوجد سعر صرف لعملة ' + currency + ' بتاريخ ' + date + ' — أدخله من شاشة أسعار الصرف');
    return r;
  }

  function latestFor(currency) {
    var rows = DB.find('fx_rates', function (r) { return str_(r.currency_code) === str_(currency); });
    if (!rows.length) return null;
    rows.sort(function (a, b) { return str_(b.date).localeCompare(str_(a.date)); });
    return rows[0];
  }

  /** إضافة/تحديث سعر يوم — كل تغيير يُسجَّل في التدقيق بالقيمة قبل/بعد */
  function setRate(p, ctx) {
    var date = str_(p.date);
    var code = str_(p.currency_code);
    var rate = num_(p.rate_to_base);
    if (!isValidDateStr_(date)) throw err_('VALIDATION', 'تاريخ غير صالح: ' + date);
    if (!code) throw err_('VALIDATION', 'العملة مطلوبة');
    if (!(rate > 0)) throw err_('VALIDATION', 'السعر يجب أن يكون رقمًا موجبًا');
    var base = SETTINGS.baseCurrency();
    if (code === base) throw err_('VALIDATION', 'عملة الأساس ' + base + ' لا تحتاج سعرًا');
    var cur = currencyByCode_(code);
    if (!cur || !truthy_(cur.is_active)) throw err_('VALIDATION', 'عملة غير موجودة أو موقوفة: ' + code);

    var before = getRate(date, code);
    var obj = {
      date: date, currency_code: code, rate_to_base: rate,
      source: str_(p.source || 'manual'), entered_by: ctx.user_id, created_at: nowISO_()
    };
    var row;
    if (before) {
      row = DB.update('fx_rates', before.id, obj, ctx);
    } else {
      obj.id = uuid_();
      row = DB.insert('fx_rates', obj, ctx);
    }
    writeAudit_(ctx, 'fx.set_rate', 'fx_rates', row.id,
      before ? { date: before.date, currency: code, rate: before.rate_to_base } : null,
      { date: date, currency: code, rate: rate }, str_(p.reason || ''));
    return row;
  }

  return { list: list, getRate: getRate, getRateOrThrow: getRateOrThrow, latestFor: latestFor, setRate: setRate };
})();

// ═══════════════════ periods.gs ═══════════════════

/** ============================================================
 * periods.gs — الفترات المحاسبية والإقفال
 * إنشاء الفترة تلقائيًا عند أول مستند بتاريخها؛ الإقفال يمنع الترحيل؛
 * إعادة الفتح بصلاحية خاصة وسبب إلزامي ويسجَّل في التدقيق.
 * ============================================================ */

var PERIODS = (function () {

  function list() {
    var rows = DB.readAll('periods').slice();
    rows.sort(function (a, b) {
      var d = num_(b.year) - num_(a.year);
      if (d !== 0) return d;
      return num_(b.month) - num_(a.month);
    });
    return rows;
  }

  function ensureForDate(date) {
    var ym = ymOf_(date);
    var id = 'p-' + ym.year + '-' + pad2_(ym.month);
    var hit = DB.byId('periods', id);
    if (hit) return hit;
    var row = {
      id: id, year: ym.year, month: ym.month,
      start_date: ym.year + '-' + pad2_(ym.month) + '-01',
      end_date: ym.year + '-' + pad2_(ym.month) + '-' + pad2_(lastDayOfMonth_(ym.year, ym.month)),
      status: 'open', closed_by: '', closed_at: '', reopen_reason: ''
    };
    DB.insert('periods', row, null);
    return row;
  }

  /** يرفض أي مستند بتاريخ فترة مقفلة — لا افتراضات صامتة */
  function assertDateOpen(date) {
    var p = ensureForDate(date);
    if (str_(p.status) !== 'open') {
      throw err_('PERIOD_CLOSED', 'الفترة ' + p.year + '-' + pad2_(p.month) + ' مقفلة — لا يمكن الترحيل بتاريخ ' + date);
    }
    return p;
  }

  function find_(year, month) {
    var id = 'p-' + num_(year) + '-' + pad2_(num_(month));
    var hit = DB.byId('periods', id);
    return hit || ensureForDate(year + '-' + pad2_(month) + '-01');
  }

  /** الإقفال مع قائمة تحقق: توازن الميزان + سلامة تطابق المخزون (+ تقييم عملات اختياري) */
  function close(year, month, opts, ctx) {
    var o = opts || {};
    var tb = JOURNAL.trialBalance({ from: '0000-01-01', to: '9999-12-31' });
    if (!tb.balanced) throw err_('VALIDATION', 'لا يمكن الإقفال: ميزان المراجعة غير متوازن (فرق ' + round_(tb.totals.debit - tb.totals.credit, 2) + ')');
    var integ = INVENTORY.integrityCheck();
    if (!integ.ok) throw err_('VALIDATION', 'لا يمكن الإقفال: مشاكل تطابق مخزون — ' + JSON.stringify(integ.problems));
    var reval = null;
    if (truthy_(o.run_reval)) reval = REVAL.run({}, ctx);
    var p = find_(year, month);
    if (str_(p.status) === 'closed') throw err_('VALIDATION', 'الفترة مقفلة مسبقًا');
    DB.update('periods', p.id, { status: 'closed', closed_by: ctx.user_id, closed_at: nowISO_() }, ctx);
    writeAudit_(ctx, 'periods.close', 'periods', p.id, { status: 'open' }, { status: 'closed', reval: reval ? reval.journal_id : null }, str_(o.reason || ''));
    return { period: DB.byId('periods', p.id), reval: reval };
  }

  /** فتح فترة مقفلة: صلاحية خاصة + سبب إلزامي + تدقيق (متطلب الرقابة) */
  function reopen(year, month, reason, ctx) {
    if (!str_(reason)) throw err_('VALIDATION', 'سبب إعادة فتح الفترة إلزامي');
    var p = find_(year, month);
    DB.update('periods', p.id, { status: 'open', reopen_reason: str_(reason) }, ctx);
    writeAudit_(ctx, 'periods.reopen', 'periods', p.id, { status: 'closed' }, { status: 'open' }, str_(reason));
    return DB.byId('periods', p.id);
  }

  return { list: list, ensureForDate: ensureForDate, assertDateOpen: assertDateOpen, close: close, reopen: reopen };
})();

// ═══════════════════ journal.gs ═══════════════════

/** ============================================================
 * journal.gs — محرك القيود: القيد الموحد، التوازن بالعملة الأساس، العكس، الأستاذ، الميزان
 * قواعد الوثيقة 2:
 *  - كل سطر يحفظ العملة وسعر الصرف والمبلغ الأصلي والمبلغ بالأساس.
 *  - التوازن إلزامي بالأساس؛ فرق تقريب صغير (ضمن إعداد rounding_tolerance) يُقفل بحساب 5503.
 *  - لا تعديل بعد الترحيل؛ التصحيح بقيد عكسي؛ الفتح المفقود من الفترات المقفلة مرفوض.
 * ملاحظة: تُستدعى هذه الدوال من Router وهو يمسك قفل السكربت.
 * ============================================================ */

var JOURNAL = (function () {

  /* ————— أدوات العملات ————— */
  var _curMap = null;
  function currencyMap() {
    if (_curMap) return _curMap;
    _curMap = {};
    DB.readAll('currencies').forEach(function (c) {
      _curMap[str_(c.code)] = { code: str_(c.code), decimals: num_(c.decimals), active: truthy_(c.is_active) };
    });
    return _curMap;
  }
  function baseDecimals_() {
    var c = currencyMap()[SETTINGS.baseCurrency()];
    return c ? c.decimals : 0;
  }
  function assertCurrency_(code) {
    var c = currencyMap()[str_(code)];
    if (!c || !c.active) throw err_('VALIDATION', 'عملة غير موجودة أو موقوفة: ' + code);
    return c;
  }
  function invalidateCurMap_() { _curMap = null; }

  /* ————— تحقق وتسوية سطر ————— */
  function normalizeLine_(ln, idx, entryDate) {
    var acc = ACCOUNTS.assertLeafActive(ln.account_id);
    var debit = num_(ln.debit), credit = num_(ln.credit);
    if ((debit > 0) === (credit > 0)) {
      throw err_('VALIDATION', 'سطر ' + (idx + 1) + ': أدخل مدين أو دائن (لا كليهما ولا صفر) — ' + acc.code);
    }
    var currency = str_(ln.currency) || SETTINGS.baseCurrency();
    assertCurrency_(currency);
    var fx = (ln.fx_rate !== undefined && ln.fx_rate !== null && str_(ln.fx_rate) !== '')
      ? num_(ln.fx_rate)
      : FX.getRateOrThrow(entryDate, currency).rate_to_base;
    if (!(fx > 0)) throw err_('VALIDATION', 'سطر ' + (idx + 1) + ': سعر صرف غير صالح');
    var bd = baseDecimals_();
    var debitBase = round_(debit * fx, bd);
    var creditBase = round_(credit * fx, bd);
    if (debit > 0 && debitBase <= 0) throw err_('VALIDATION', 'سطر ' + (idx + 1) + ': المبلغ أصغر من أدنى قيمة بالعملة الأساس');
    if (credit > 0 && creditBase <= 0) throw err_('VALIDATION', 'سطر ' + (idx + 1) + ': المبلغ أصغر من أدنى قيمة بالعملة الأساس');
    return {
      account_id: acc.id,
      debit: debit, credit: credit,
      currency: currency, fx_rate: fx,
      debit_base: debitBase, credit_base: creditBase,
      party_type: str_(ln.party_type || ''),
      party_id: str_(ln.party_id || ''),
      cash_account_id: str_(ln.cash_account_id || ''),
      item_id: str_(ln.item_id || ''),
      memo: str_(ln.memo || '')
    };
  }

  /** سطر تقريب يُضاف آليًا عند فرق ≤ الإعداد المسموح */
  function roundingLine_(diffAbs, side) {
    var code = str_(SETTINGS.get('rounding_account_code', '5503'));
    var acc = ACCOUNTS.byCode(code);
    if (!acc) throw err_('CONFIG', 'حساب فروق التقريب غير موجود (الإعداد rounding_account_code=' + code + ')');
    var line = {
      account_id: acc.id, debit: 0, credit: 0,
      currency: SETTINGS.baseCurrency(), fx_rate: 1,
      debit_base: 0, credit_base: 0,
      party_type: '', party_id: '', cash_account_id: '', item_id: '',
      memo: 'تسوية فروق تقريب'
    };
    if (side === 'dr') { line.debit = diffAbs; line.debit_base = diffAbs; }
    else { line.credit = diffAbs; line.credit_base = diffAbs; }
    return line;
  }

  /* ————— إنشاء قيد ————— */
  /**
   * p = { date, memo, lines:[{account_id, debit, credit, currency?, fx_rate?, party_*, memo}], post, source_type, source_id, reversal_of, client_op_id, reason }
   */
  function create(p, ctx) {
    var date = isValidDateStr_(p.date) ? str_(p.date) : todayISO_();
    PERIODS.assertDateOpen(date);
    if (!p.lines || p.lines.length < 2) throw err_('VALIDATION', 'القيد يحتاج سطرين على الأقل');

    var lines = [];
    for (var i = 0; i < p.lines.length; i++) lines.push(normalizeLine_(p.lines[i], i, date));

    var bd = baseDecimals_();
    var d = 0, c = 0;
    lines.forEach(function (l) { d += l.debit_base; c += l.credit_base; });
    var diff = round_(d - c, bd);
    var tol = SETTINGS.getNum('rounding_tolerance', 1);
    if (Math.abs(diff) > tol) {
      throw err_('UNBALANCED', 'القيد غير متوازن بالعملة الأساس — الفرق: ' + diff);
    }
    if (diff !== 0) {
      // diff>0: المدين أكبر → نضيف دائنًا بالفرق؛ diff<0: العكس
      lines.push(roundingLine_(round_(Math.abs(diff), bd), diff > 0 ? 'cr' : 'dr'));
    }

    var period = PERIODS.ensureForDate(date);
    var entry = {
      id: uuid_(), entry_no: '', date: date, memo: str_(p.memo || ''),
      source_type: str_(p.source_type || 'manual'), source_id: str_(p.source_id || ''),
      currency: lines[0].currency, fx_rate: lines[0].fx_rate,
      status: 'draft', reversal_of: str_(p.reversal_of || ''),
      period_id: period.id, created_by: ctx.user_id, posted_at: '',
      client_op_id: str_(p.client_op_id || '')
    };
    DB.insert('journal_entries', entry, ctx);
    lines.forEach(function (l, i2) {
      l.id = uuid_(); l.entry_id = entry.id; l.line_no = i2 + 1;
      DB.insert('journal_lines', l, ctx);
    });

    var saved = DB.byId('journal_entries', entry.id);
    if (truthy_(p.post)) saved = post_(saved, ctx);
    writeAudit_(ctx, 'journal.create', 'journal_entries', entry.id, null,
      { date: date, memo: entry.memo, status: saved.status, lines: lines.length, total_base: round_(d, bd) },
      str_(p.reason || ''));
    return { entry: saved, lines: lines };
  }

  /** الترحيل: مسودة → مرحّل مع رقم نهائي JE-YYYY-#### */
  function post_(entry, ctx) {
    if (str_(entry.status) !== 'draft') throw err_('VALIDATION', 'القيد مرحّل مسبقًا: ' + entry.entry_no);
    PERIODS.assertDateOpen(entry.date);
    var y = ymOf_(entry.date).year;
    var no = 'JE-' + y + '-' + pad_(DB.nextSeq('JE', y), 4);
    DB.update('journal_entries', entry.id, { status: 'posted', entry_no: no, posted_at: nowISO_() }, ctx);
    return DB.byId('journal_entries', entry.id);
  }

  function post(entryId, ctx) {
    var e = DB.byId('journal_entries', entryId);
    if (!e) throw err_('NOT_FOUND', 'قيد غير موجود');
    var saved = post_(e, ctx);
    writeAudit_(ctx, 'journal.post', 'journal_entries', entryId, { status: 'draft' }, { status: 'posted', entry_no: saved.entry_no }, '');
    return saved;
  }

  /** العكس: قيد جديد معكوس التاريخ اليوم، مرتبط بالأصل — سبب إلزامي، ولا عكس مزدوج */
  function reverse(entryId, reason, ctx) {
    if (!str_(reason)) throw err_('VALIDATION', 'سبب العكس إلزامي');
    var e = DB.byId('journal_entries', entryId);
    if (!e) throw err_('NOT_FOUND', 'قيد غير موجود');
    if (str_(e.status) !== 'posted') throw err_('VALIDATION', 'يُعكس القيد المرحّل فقط');
    var existing = DB.find('journal_entries', function (x) {
      return str_(x.reversal_of) === str_(entryId) && str_(x.status) !== 'void';
    });
    if (existing.length) throw err_('VALIDATION', 'القيد معكوس مسبقًا: ' + existing[0].entry_no);
    PERIODS.assertDateOpen(todayISO_());

    var srcLines = DB.find('journal_lines', function (l) { return str_(l.entry_id) === str_(entryId); });
    srcLines.sort(function (a, b) { return num_(a.line_no) - num_(b.line_no); });
    var lines = srcLines.map(function (l) {
      return {
        account_id: l.account_id, debit: num_(l.credit), credit: num_(l.debit),
        currency: l.currency, fx_rate: l.fx_rate,
        party_type: l.party_type, party_id: l.party_id,
        cash_account_id: l.cash_account_id, item_id: l.item_id,
        memo: 'عكس: ' + str_(l.memo)
      };
    });
    var res = create({
      date: todayISO_(),
      memo: 'عكس القيد ' + str_(e.entry_no) + ' — ' + str_(reason),
      source_type: 'reversal', source_id: e.id, reversal_of: e.id,
      lines: lines, post: true, client_op_id: str_(ctx.client_op_id || '')
    }, ctx);
    writeAudit_(ctx, 'journal.reverse', 'journal_entries', entryId,
      { entry_no: e.entry_no }, { reversal_entry: res.entry.id, reversal_no: res.entry.entry_no }, str_(reason));
    return res;
  }

  /* ————— القراءة ————— */
  function accountMap_() {
    var m = {};
    DB.readAll('accounts').forEach(function (a) {
      m[a.id] = { id: a.id, code: a.code, name_ar: a.name_ar, type: a.type };
    });
    return m;
  }

  function get(entryId) {
    var e = DB.byId('journal_entries', entryId);
    if (!e) throw err_('NOT_FOUND', 'قيد غير موجود');
    var accMap = accountMap_();
    var creator = DB.byId('users', e.created_by);
    var lines = DB.find('journal_lines', function (l) { return str_(l.entry_id) === str_(entryId); });
    lines.sort(function (a, b) { return num_(a.line_no) - num_(b.line_no); });
    return {
      entry: {
        id: e.id, entry_no: e.entry_no, date: e.date, memo: e.memo,
        source_type: e.source_type, source_id: e.source_id,
        currency: e.currency, fx_rate: e.fx_rate, status: e.status,
        reversal_of: e.reversal_of, period_id: e.period_id,
        created_by: creator ? creator.name : str_(e.created_by), posted_at: e.posted_at
      },
      lines: lines.map(function (l) {
        var a = accMap[l.account_id] || {};
        return {
          line_no: l.line_no, account_id: l.account_id, account_code: a.code, account_name: a.name_ar,
          debit: l.debit, credit: l.credit, currency: l.currency, fx_rate: l.fx_rate,
          debit_base: l.debit_base, credit_base: l.credit_base,
          party_type: l.party_type, party_id: l.party_id, memo: l.memo
        };
      })
    };
  }

  /** قائمة القيود مع فلاتر — الأحدث أولًا */
  function list(p) {
    var from = str_(p.from), to = str_(p.to);
    var status = str_(p.status);
    var page = Math.max(1, num_(p.page) || 1);
    var size = CFG.PAGE_SIZE;

    var entries = DB.find('journal_entries', function (e) {
      if (from && str_(e.date) < from) return false;
      if (to && str_(e.date) > to) return false;
      if (status && str_(e.status) !== status) return false;
      return true;
    });
    entries.sort(function (a, b) {
      var d = str_(b.date).localeCompare(str_(a.date));
      if (d !== 0) return d;
      return str_(b.entry_no).localeCompare(str_(a.entry_no));
    });

    var linesByEntry = {};
    DB.readAll('journal_lines').forEach(function (l) {
      var k = str_(l.entry_id);
      if (!linesByEntry[k]) linesByEntry[k] = { n: 0, d: 0, c: 0 };
      linesByEntry[k].n++;
      linesByEntry[k].d += num_(l.debit_base);
      linesByEntry[k].c += num_(l.credit_base);
    });

    var start = (page - 1) * size;
    var rows = entries.slice(start, start + size).map(function (e) {
      var agg = linesByEntry[str_(e.id)] || { n: 0, d: 0, c: 0 };
      return {
        id: e.id, entry_no: e.entry_no, date: e.date, memo: e.memo,
        source_type: e.source_type, status: e.status, currency: e.currency,
        lines_count: agg.n, debit_base: round_(agg.d, 10), credit_base: round_(agg.c, 10)
      };
    });
    return { rows: rows, page: page, total: entries.length, has_more: (start + size) < entries.length };
  }

  /** ميزان المراجعة: افتتاحي + حركة + ختامي لكل حساب، بالعملة الأساس */
  function trialBalance(p) {
    var from = isValidDateStr_(p.from) ? str_(p.from) : '0000-01-01';
    var to = isValidDateStr_(p.to) ? str_(p.to) : '9999-12-31';

    var accMap = accountMap_();
    var agg = {}; // account_id → {od, oc, d, c}
    function bump_(aid, key, val) {
      if (!agg[aid]) agg[aid] = { od: 0, oc: 0, d: 0, c: 0 };
      agg[aid][key] += val;
    }
    var entryDate = {};
    DB.find('journal_entries', function (e) { return str_(e.status) === 'posted'; })
      .forEach(function (e) { entryDate[str_(e.id)] = str_(e.date); });

    DB.readAll('journal_lines').forEach(function (l) {
      var d = entryDate[str_(l.entry_id)];
      if (!d) return; // سطر لقيد غير مرحّل أو محذوف
      var aid = str_(l.account_id);
      if (d < from) { bump_(aid, 'od', num_(l.debit_base)); bump_(aid, 'oc', num_(l.credit_base)); }
      else if (d <= to) { bump_(aid, 'd', num_(l.debit_base)); bump_(aid, 'c', num_(l.credit_base)); }
    });

    var bd = baseDecimals_();
    var rows = [];
    Object.keys(agg).forEach(function (aid) {
      var a = accMap[aid];
      if (!a) return;
      var g = agg[aid];
      var openNet = round_(g.od - g.oc, bd);
      var closeNet = round_(openNet + g.d - g.c, bd);
      if (openNet === 0 && g.d === 0 && g.c === 0) return;
      rows.push({
        account_id: aid, code: a.code, name_ar: a.name_ar, type: a.type,
        opening_debit: openNet > 0 ? openNet : 0, opening_credit: openNet < 0 ? -openNet : 0,
        period_debit: round_(g.d, bd), period_credit: round_(g.c, bd),
        closing_debit: closeNet > 0 ? closeNet : 0, closing_credit: closeNet < 0 ? -closeNet : 0
      });
    });
    rows.sort(function (x, y) { return str_(x.code).localeCompare(str_(y.code), 'en'); });

    var td = 0, tc = 0;
    rows.forEach(function (r) { td += r.closing_debit; tc += r.closing_credit; });
    td = round_(td, bd); tc = round_(tc, bd);
    return {
      from: from, to: to, rows: rows,
      totals: { debit: td, credit: tc },
      balanced: Math.abs(td - tc) <= SETTINGS.getNum('rounding_tolerance', 1)
    };
  }

  /** دفتر الأستاذ لحساب واحد مع الرصيد الجاري */
  function ledger(p) {
    var acc = DB.byId('accounts', str_(p.account_id));
    if (!acc) throw err_('VALIDATION', 'اختر حسابًا');
    var from = isValidDateStr_(p.from) ? str_(p.from) : '0000-01-01';
    var to = isValidDateStr_(p.to) ? str_(p.to) : '9999-12-31';

    var entryDate = {}, entryMeta = {};
    DB.find('journal_entries', function (e) { return str_(e.status) === 'posted'; })
      .forEach(function (e) {
        entryDate[str_(e.id)] = str_(e.date);
        entryMeta[str_(e.id)] = { entry_no: e.entry_no, memo: e.memo, date: e.date };
      });

    var bd = baseDecimals_();
    var opening = 0;
    var moves = [];
    DB.readAll('journal_lines').forEach(function (l) {
      if (str_(l.account_id) !== str_(acc.id)) return;
      var d = entryDate[str_(l.entry_id)];
      if (!d) return;
      var net = num_(l.debit_base) - num_(l.credit_base);
      if (d < from) { opening += net; return; }
      if (d > to) return;
      var em = entryMeta[str_(l.entry_id)];
      moves.push({
        date: em.date, entry_no: em.entry_no, memo: em.memo, line_memo: l.memo,
        party_type: l.party_type, party_id: l.party_id,
        debit_base: num_(l.debit_base), credit_base: num_(l.credit_base)
      });
    });
    moves.sort(function (a, b) {
      var d = str_(a.date).localeCompare(str_(b.date));
      if (d !== 0) return d;
      return str_(a.entry_no).localeCompare(str_(b.entry_no));
    });
    var running = round_(opening, bd);
    moves.forEach(function (m) {
      running = round_(running + m.debit_base - m.credit_base, bd);
      m.running = running;
    });
    return {
      account: { id: acc.id, code: acc.code, name_ar: acc.name_ar },
      from: from, to: to,
      opening: round_(opening, bd), rows: moves, closing: running
    };
  }

  return {
    create: create, post: post, reverse: reverse,
    get: get, list: list, trialBalance: trialBalance, ledger: ledger,
    invalidateCurMap: invalidateCurMap_,
    baseDecimals: function () { return baseDecimals_(); }
  };
})();

// ═══════════════════ users.gs ═══════════════════

/** ============================================================
 * users.gs — المستخدمون والأدوار والصلاحيات والتجاوزات الفردية
 * الدخول بحساب Google فقط — لا كلمات مرور في النظام.
 * ============================================================ */

var USERS = (function () {

  function mask_(u) {
    var role = DB.byId('roles', u.role_id);
    return {
      id: u.id, email: u.email, name: u.name,
      role_id: u.role_id, role: role ? str_(role.code) : '', role_name: role ? str_(role.name_ar) : '',
      is_active: truthy_(u.is_active), google_sub_masked: str_(u.google_sub) ? 'ربط Google ✓' : 'لم يربط بعد',
      created_at: u.created_at
    };
  }

  function list() {
    var rows = DB.readAll('users').slice();
    rows.sort(function (a, b) { return str_(a.email).localeCompare(str_(b.email)); });
    return rows.map(mask_);
  }

  function create(p, ctx) {
    var email = str_(p.email).trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw err_('VALIDATION', 'بريد إلكتروني غير صالح');
    var dupe = DB.find('users', function (u) { return str_(u.email).toLowerCase() === email; });
    if (dupe.length) throw err_('VALIDATION', 'البريد مسجل مسبقًا');
    var role = DB.byId('roles', str_(p.role_id));
    if (!role) throw err_('VALIDATION', 'الدور غير موجود');
    var row = {
      id: uuid_(), email: email, google_sub: '', name: str_(p.name || email),
      role_id: role.id, is_active: truthy_(p.is_active === undefined ? true : p.is_active),
      default_shift: '', created_at: nowISO_()
    };
    DB.insert('users', row, ctx);
    writeAudit_(ctx, 'users.create', 'users', row.id, null, { email: email, role: role.code }, str_(p.reason || ''));
    return mask_(row);
  }

  function update(id, patch, ctx) {
    var u = DB.byId('users', id);
    if (!u) throw err_('NOT_FOUND', 'مستخدم غير موجود');
    var before = { name: u.name, role_id: u.role_id, is_active: truthy_(u.is_active) };
    var after = {};
    if (patch.name !== undefined) after.name = str_(patch.name);
    if (patch.role_id !== undefined) {
      var role = DB.byId('roles', str_(patch.role_id));
      if (!role) throw err_('VALIDATION', 'الدور غير موجود');
      after.role_id = role.id;
    }
    if (patch.is_active !== undefined) after.is_active = truthy_(patch.is_active);
    DB.update('users', id, after, ctx);
    writeAudit_(ctx, 'users.update', 'users', id, before, after, str_(patch.reason || ''));
    return mask_(DB.byId('users', id));
  }

  function rolesList() {
    var roles = DB.readAll('roles').map(function (r) {
      var count = DB.find('users', function (u) { return str_(u.role_id) === str_(r.id); }).length;
      return { id: r.id, code: r.code, name_ar: r.name_ar, is_system: truthy_(r.is_system), users: count };
    });
    return roles;
  }

  function rolePermissions(roleId) {
    var role = DB.byId('roles', roleId);
    if (!role) throw err_('NOT_FOUND', 'دور غير موجود');
    if (str_(role.code) === 'admin') {
      return { role_id: role.id, code: role.code, permissions: DB.readAll('permissions').map(function (p) { return str_(p.code); }), is_admin: true };
    }
    var codes = DB.find('role_permissions', function (r) {
      return str_(r.role_id) === str_(roleId) && truthy_(r.allowed);
    }).map(function (r) { return str_(r.permission_code); });
    return { role_id: role.id, code: role.code, permissions: codes, is_admin: false };
  }

  /** حفظ صلاحيات دور: upsert لكل كود في الفهرس (بلا حذف صفوف) */
  function setRolePermissions(p, ctx) {
    var role = DB.byId('roles', str_(p.role_id));
    if (!role) throw err_('NOT_FOUND', 'دور غير موجود');
    if (str_(role.code) === 'admin') throw err_('VALIDATION', 'صلاحيات المدير كاملة بالتصميم ولا تُعدل');
    var codes = (p.permissions || []).map(function (c) { return str_(c); });
    var catalog = DB.readAll('permissions');
    catalog.forEach(function (pc) {
      var code = str_(pc.code);
      DB.upsert('role_permissions',
        function (r) { return str_(r.role_id) === str_(role.id) && str_(r.permission_code) === code; },
        { id: uuid_(), role_id: role.id, permission_code: code, allowed: codes.indexOf(code) >= 0 },
        ctx
      );
    });
    writeAudit_(ctx, 'roles.set_permissions', 'roles', role.id, null, { permissions: codes }, str_(p.reason || ''));
    return rolePermissions(role.id);
  }

  function catalog() { return DB.readAll('permissions'); }

  /* ————— التجاوزات الفردية ————— */
  function overridesList(p) {
    var uid = str_(p.user_id);
    return DB.find('user_permission_overrides', function (r) {
      return !uid || str_(r.user_id) === uid;
    }).map(function (r) {
      var u = DB.byId('users', r.user_id);
      return {
        id: r.id, user_id: r.user_id, user: u ? u.email : str_(r.user_id),
        permission_code: r.permission_code, effect: r.effect,
        granted_by: r.granted_by, expires_at: r.expires_at, reason: r.reason
      };
    });
  }

  function overrideSet(p, ctx) {
    var u = DB.byId('users', str_(p.user_id));
    if (!u) throw err_('NOT_FOUND', 'مستخدم غير موجود');
    var code = str_(p.permission_code);
    var known = DB.find('permissions', function (x) { return str_(x.code) === code; });
    if (!known.length) throw err_('VALIDATION', 'صلاحية غير معروفة: ' + code);
    var effect = str_(p.effect);
    if (effect !== 'grant' && effect !== 'deny') throw err_('VALIDATION', 'التأثير يجب أن يكون grant أو deny');
    if (!str_(p.reason)) throw err_('VALIDATION', 'سبب التجاوز إلزامي');
    var expires = str_(p.expires_at);
    if (expires && !isValidDateStr_(expires)) throw err_('VALIDATION', 'تاريخ انتهاء غير صالح');
    var before = DB.find('user_permission_overrides', function (r) {
      return str_(r.user_id) === str_(u.id) && str_(r.permission_code) === code;
    });
    var row = DB.upsert('user_permission_overrides',
      function (r) { return str_(r.user_id) === str_(u.id) && str_(r.permission_code) === code; },
      {
        id: uuid_(), user_id: u.id, permission_code: code, effect: effect,
        granted_by: ctx.user_id, expires_at: expires, reason: str_(p.reason), created_at: nowISO_()
      }, ctx);
    writeAudit_(ctx, 'users.override_set', 'users', u.id,
      before.length ? { permission: code, effect: before[0].effect } : null,
      { permission: code, effect: effect, expires_at: expires }, str_(p.reason));
    return row;
  }

  return {
    list: list, create: create, update: update,
    rolesList: rolesList, rolePermissions: rolePermissions, setRolePermissions: setRolePermissions,
    catalog: catalog, overridesList: overridesList, overrideSet: overrideSet
  };
})();

// ═══════════════════ inventory.gs ═══════════════════

/** ============================================================
 * inventory.gs — المخزون: الأصناف/الفئات/الوحدات/الأسعار/الباركود، محرك الحركات
 * (WAC افتراضيًا أو FIFO لكل صنف)، الجرد، فحوص التطابق، حدود إعادة الطلب.
 * التكلفة تُحفظ بالعملة الأساس (YER) وقت الحركة.
 * ============================================================ */

var INVENTORY = (function () {

  var DEFAULT_WH = 'wh-main';

  function baseDecimals_() { return JOURNAL.baseDecimals(); }

  function ensureDefaults_() {
    if (!DB.byId('warehouses', DEFAULT_WH)) {
      DB.insert('warehouses', { id: DEFAULT_WH, name: 'المحل الرئيسي', is_active: true }, null);
    }
    if (!DB.find('units', function (u) { return str_(u.symbol) === 'حبة'; }).length) {
      DB.insert('units', { id: uuid_(), name_ar: 'حبة', symbol: 'حبة' }, null);
    }
    // صندوق نقدي افتراضي مرتبط بحساب 1101 (لنقاط البيع)
    if (!DB.readAll('cash_accounts').length) {
      var gl = ACCOUNTS.byCode('1101');
      if (gl) {
        DB.insert('cash_accounts', {
          id: uuid_(), code: 'BOX-YER', name: 'الصندوق الرئيسي (YER)', type: 'cash',
          wallet_id: '', currency: SETTINGS.baseCurrency(), gl_account_id: gl.id, is_active: true
        }, null);
      }
    }
  }

  /* ————— الفئات والوحدات ————— */
  function categoriesList() { return DB.readAll('categories'); }
  function categoryCreate(p, ctx) {
    var name = str_(p.name_ar).trim();
    if (!name) throw err_('VALIDATION', 'اسم الفئة مطلوب');
    if (str_(p.parent_id)) {
      var parent = DB.byId('categories', p.parent_id);
      if (!parent) throw err_('VALIDATION', 'الفئة الأب غير موجودة');
    }
    var row = { id: uuid_(), parent_id: str_(p.parent_id || ''), name_ar: name, is_active: true };
    DB.insert('categories', row, ctx);
    writeAudit_(ctx, 'inventory.category_create', 'categories', row.id, null, row, '');
    return row;
  }
  function unitsList() { ensureDefaults_(); return DB.readAll('units'); }
  function unitCreate(p, ctx) {
    var row = { id: uuid_(), name_ar: str_(p.name_ar).trim(), symbol: str_(p.symbol || p.name_ar).trim() };
    if (!row.name_ar) throw err_('VALIDATION', 'اسم الوحدة مطلوب');
    DB.insert('units', row, ctx);
    return row;
  }

  /* ————— الأصناف ————— */
  function itemsList(p) {
    var q = str_(p && p.q).toLowerCase();
    return DB.find('items', function (it) {
      if (!truthy_(it.is_active)) return false;
      if (q && (str_(it.name_ar) + ' ' + str_(it.sku)).toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).map(function (it) {
      return {
        id: it.id, sku: it.sku, name_ar: it.name_ar, name_en: it.name_en,
        category_id: it.category_id, base_unit_id: it.base_unit_id,
        cost_method: it.cost_method, reorder_point_base: it.reorder_point_base,
        reorder_qty_base: it.reorder_qty_base, notes: it.notes
      };
    });
  }

  function itemCreate(p, ctx) {
    ensureDefaults_();
    var name = str_(p.name_ar).trim();
    if (!name) throw err_('VALIDATION', 'اسم الصنف مطلوب');
    if (DB.find('items', function (x) { return str_(x.sku) === str_(p.sku) && str_(p.sku) !== ''; }).length)
      throw err_('VALIDATION', 'رمز الصنف (SKU) مستخدم مسبقًا');
    var baseUnit = DB.byId('units', str_(p.base_unit_id));
    if (!baseUnit) throw err_('VALIDATION', 'الوحدة الأساسية غير موجودة');
    var costMethod = str_(p.cost_method || 'WAC');
    if (costMethod !== 'WAC' && costMethod !== 'FIFO') throw err_('VALIDATION', 'طريقة التكلفة يجب أن تكون WAC أو FIFO');
    var row = {
      id: uuid_(), sku: str_(p.sku || ('ITM-' + Date.now().toString(36).toUpperCase())),
      name_ar: name, name_en: str_(p.name_en || ''),
      category_id: str_(p.category_id || ''), base_unit_id: baseUnit.id,
      cost_method: costMethod,
      reorder_point_base: num_(p.reorder_point_base),
      reorder_qty_base: num_(p.reorder_qty_base),
      is_active: true, notes: str_(p.notes || '')
    };
    DB.insert('items', row, ctx);
    writeAudit_(ctx, 'inventory.item_create', 'items', row.id, null, { sku: row.sku, name: row.name_ar }, '');
    return row;
  }

  function itemUpdate(id, p, ctx) {
    var it = DB.byId('items', id);
    if (!it) throw err_('NOT_FOUND', 'صنف غير موجود');
    var after = {};
    ['name_ar', 'name_en', 'category_id', 'notes'].forEach(function (k) {
      if (p[k] !== undefined) after[k] = str_(p[k]);
    });
    if (p.reorder_point_base !== undefined) after.reorder_point_base = num_(p.reorder_point_base);
    if (p.reorder_qty_base !== undefined) after.reorder_qty_base = num_(p.reorder_qty_base);
    if (p.cost_method !== undefined) {
      var used = DB.find('stock_moves', function (m) { return str_(m.item_id) === str_(id); });
      if (used.length && str_(p.cost_method) !== str_(it.cost_method))
        throw err_('VALIDATION', 'لا تغيير طريقة التكلفة بعد وجود حركات للصنف');
      if (str_(p.cost_method) !== 'WAC' && str_(p.cost_method) !== 'FIFO') throw err_('VALIDATION', 'طريقة تكلفة غير صالحة');
      after.cost_method = str_(p.cost_method);
    }
    DB.update('items', id, after, ctx);
    writeAudit_(ctx, 'inventory.item_update', 'items', id, null, after, str_(p.reason || ''));
    return DB.byId('items', id);
  }

  /** وحدات الصنف + الباركود: استبدال كامل للقائمة */
  function itemUnitsSet(p, ctx) {
    var it = DB.byId('items', str_(p.item_id));
    if (!it) throw err_('NOT_FOUND', 'صنف غير موجود');
    var list = p.units || [];
    if (!list.length) throw err_('VALIDATION', 'أضف وحدة واحدة على الأقل');
    var hasBase = list.some(function (u) { return truthy_(u.is_base); });
    if (!hasBase) throw err_('VALIDATION', 'حدد الوحدة الأساسية للصنف');
    // التحقق من الباركود الفريد
    var bcs = {};
    list.forEach(function (u) {
      var bc = str_(u.barcode).trim();
      if (!bc) return;
      if (bcs[bc]) throw err_('VALIDATION', 'باركود مكرر: ' + bc);
      bcs[bc] = true;
      var other = DB.find('item_units', function (x) { return str_(x.barcode) === bc && str_(x.item_id) !== str_(it.id); });
      if (other.length) throw err_('VALIDATION', 'الباركود مستخدم لصنف آخر: ' + bc);
    });
    // حذف القديم بإعادة كتابة الجدول (جدول صغير خاص بالصنف)
    var old = DB.find('item_units', function (x) { return str_(x.item_id) === str_(it.id); });
    var sheet = DB !== null ? SpreadsheetApp.getActiveSpreadsheet().getSheetByName('item_units') : null;
    if (sheet && old.length) {
      var keep = DB.find('item_units', function (x) { return str_(x.item_id) !== str_(it.id); });
      var hdr = TABLES.item_units.map(function (c) { return c[0]; });
      var rows = keep.map(function (k) { return rowOf_(k, hdr, 'item_units'); });
      sheet.clearContents();
      sheet.getRange(1, 1, 1, hdr.length).setValues([hdr]);
      if (rows.length) sheet.getRange(2, 1, rows.length, hdr.length).setValues(rows);
    }
    list.forEach(function (u) {
      var unit = DB.byId('units', str_(u.unit_id));
      if (!unit) throw err_('VALIDATION', 'وحدة غير موجودة في قائمة وحدات الصنف');
      var conv = num_(u.conversion_to_base);
      if (truthy_(u.is_base)) conv = 1;
      if (!(conv > 0)) throw err_('VALIDATION', 'معامل تحويل يجب أن يكون أكبر من صفر: ' + unit.name_ar);
      DB.insert('item_units', {
        id: uuid_(), item_id: it.id, unit_id: unit.id, conversion_to_base: conv,
        barcode: str_(u.barcode || ''), is_default_sale: truthy_(u.is_default_sale),
        is_default_purchase: truthy_(u.is_default_purchase)
      }, ctx);
    });
    writeAudit_(ctx, 'inventory.item_units_set', 'items', it.id, null, { units: list.length }, '');
    return itemUnits(it.id);
  }

  function rowOf_(obj, hdr, name) {
    return hdr.map(function (h) {
      var spec = TABLES[name];
      var t = 'text';
      for (var i = 0; i < spec.length; i++) if (spec[i][0] === h) t = spec[i][1];
      var v = obj[h];
      if (t === 'json') return v == null ? '' : JSON.stringify(v);
      if (t === 'number') return (v === undefined || v === null || v === '') ? '' : num_(v);
      if (t === 'bool') return truthy_(v) ? 'true' : 'false';
      return str_(v);
    });
  }

  function itemUnits(itemId) {
    var us = DB.find('item_units', function (x) { return str_(x.item_id) === str_(itemId); });
    var unitMap = {};
    DB.readAll('units').forEach(function (u) { unitMap[u.id] = u; });
    return us.map(function (x) {
      var u = unitMap[x.unit_id] || {};
      return {
        id: x.id, unit_id: x.unit_id, unit_name: str_(u.name_ar), symbol: str_(u.symbol),
        conversion_to_base: x.conversion_to_base, barcode: x.barcode,
        is_base: num_(x.conversion_to_base) === 1 && str_(x.barcode) === '' ? null : truthy_(x.is_default_sale) && num_(x.conversion_to_base) === 1,
        is_default_sale: truthy_(x.is_default_sale), is_default_purchase: truthy_(x.is_default_purchase)
      };
    });
  }

  /** أسعار الصنف حسب المستوى والعملة والوحدة */
  function pricesList(itemId) { return DB.find('prices', function (p) { return str_(p.item_id) === str_(itemId); }); }
  function priceSet(p, ctx) {
    var it = DB.byId('items', str_(p.item_id));
    if (!it) throw err_('NOT_FOUND', 'صنف غير موجود');
    var iu = DB.find('item_units', function (x) {
      return str_(x.item_id) === str_(it.id) && str_(x.unit_id) === str_(p.unit_id);
    });
    if (!iu.length) throw err_('VALIDATION', 'الوحدة ليست من وحدات الصنف');
    var level = str_(p.price_level);
    if (level !== 'retail' && level !== 'wholesale') throw err_('VALIDATION', 'المستوى يجب أن يكون retail أو wholesale');
    var cur = DB.find('currencies', function (c) { return str_(c.code) === str_(p.currency_code) && truthy_(c.is_active); });
    if (!cur.length) throw err_('VALIDATION', 'عملة غير صالحة');
    var price = num_(p.price);
    if (!(price >= 0)) throw err_('VALIDATION', 'السعر غير صالح');
    var before = DB.find('prices', function (x) {
      return str_(x.item_id) === str_(it.id) && str_(x.unit_id) === str_(p.unit_id)
        && str_(x.price_level) === level && str_(x.currency_code) === str_(p.currency_code);
    });
    var row = {
      item_id: it.id, unit_id: str_(p.unit_id), price_level: level,
      currency_code: str_(p.currency_code), price: price, valid_from: isValidDateStr_(p.valid_from) ? str_(p.valid_from) : todayISO_()
    };
    if (before.length) DB.update('prices', before[0].id, row, ctx);
    else { row.id = uuid_(); DB.insert('prices', row, ctx); }
    return row;
  }

  /** بحث بالباركود → صنف + وحدة + سعر حسب المستوى والعملة (لنقاط البيع) */
  function lookupBarcode(barcode, priceLevel, currency) {
    var hits = DB.find('item_units', function (x) { return str_(x.barcode) === str_(barcode); });
    if (!hits.length) return null;
    var x = hits[0];
    var it = DB.byId('items', x.item_id);
    if (!it || !truthy_(it.is_active)) return null;
    var prices = DB.find('prices', function (pr) {
      return str_(pr.item_id) === str_(it.id) && str_(pr.unit_id) === str_(x.unit_id)
        && (!currency || str_(pr.currency_code) === str_(currency));
    });
    var best = null;
    prices.forEach(function (pr) {
      if (str_(pr.price_level) === str_(priceLevel)) best = pr;
      if (!best && !currency) best = pr;
    });
    return {
      item_id: it.id, sku: it.sku, name_ar: it.name_ar, unit_id: x.unit_id,
      conversion_to_base: x.conversion_to_base, price: best ? best.price : null,
      price_currency: best ? best.currency_code : null
    };
  }

  /* ————— محرك حركات المخزون ————— */
  function getStockRow_(itemId, whId) {
    var hit = DB.find('item_stock', function (s) {
      return str_(s.item_id) === str_(itemId) && str_(s.warehouse_id) === str_(whId);
    });
    if (hit.length) return hit[0];
    return { id: null, item_id: itemId, warehouse_id: whId, qty_base: 0, avg_cost_base: 0 };
  }

  function saveStock_(row, ctx) {
    if (row.id) DB.update('item_stock', row.id, { qty_base: row.qty_base, avg_cost_base: row.avg_cost_base }, ctx);
    else {
      row.id = uuid_(); row.version = Date.now(); row.updated_at = nowISO_();
      DB.insert('item_stock', row, ctx);
    }
    return row;
  }

  /** إدخال (شراء/مرتجع بيع/زيادة جرد): يحدّث المتوسط المرجح */
  function moveIn(itemId, whId, qtyBase, unitCostBase, docType, docId, lineRef, ctx) {
    var bd = baseDecimals_();
    qtyBase = round_(qtyBase, 4);
    unitCostBase = round_(unitCostBase, bd);
    if (!(qtyBase > 0)) throw err_('VALIDATION', 'كمية الإدخال يجب أن تكون موجبة');
    var st = getStockRow_(itemId, whId);
    var oldQty = num_(st.qty_base), oldAvg = num_(st.avg_cost_base);
    var newQty = round_(oldQty + qtyBase, 4);
    var newAvg = newQty > 0 ? round_((oldQty * oldAvg + qtyBase * unitCostBase) / newQty, bd) : unitCostBase;
    st.qty_base = newQty; st.avg_cost_base = newAvg;
    saveStock_(st, ctx);
    if (str_(DB.byId('items', itemId).cost_method) === 'FIFO') {
      DB.insert('cost_layers', { id: uuid_(), item_id: itemId, warehouse_id: whId, qty_in: qtyBase, remaining: qtyBase, unit_cost_base: unitCostBase, doc_ref: docType + '/' + docId }, ctx);
    }
    var mv = {
      id: uuid_(), ts: nowISO_(), doc_type: docType, doc_id: str_(docId), line_ref: str_(lineRef || ''),
      item_id: itemId, unit_id: '', qty_base: qtyBase, unit_cost_base: unitCostBase,
      currency: '', fx_rate: 0, warehouse_id: whId, user_id: ctx.user_id, class: ''
    };
    DB.insert('stock_moves', mv, ctx);
    return { move: mv, avg_cost_base: newAvg };
  }

  /** إخراج (بيع/مرتجع شراء/عجز جرد): WAC أو استهلاك طبقات FIFO
   *  opts.allowNegative: يسمح بالسالب بعد صلاحية بيع فوق المتاح (يُسجّل كسطر حراسة في فحص التطابق) */
  function moveOut(itemId, whId, qtyBase, docType, docId, lineRef, ctx, opts) {
    qtyBase = round_(qtyBase, 4);
    if (!(qtyBase > 0)) throw err_('VALIDATION', 'كمية الإخراج يجب أن تكون موجبة');
    var st = getStockRow_(itemId, whId);
    if (round_(num_(st.qty_base), 4) < qtyBase && !(opts && opts.allowNegative)) {
      throw err_('OVERSTOCK', 'الكمية غير كافية في المخزون: المتاح ' + num_(st.qty_base) + ' والمطلوب ' + qtyBase);
    }
    var it = DB.byId('items', itemId);
    var unitCost = num_(st.avg_cost_base);
    if (str_(it.cost_method) === 'FIFO') {
      var layers = DB.find('cost_layers', function (l) {
        return str_(l.item_id) === str_(itemId) && str_(l.warehouse_id) === str_(whId) && num_(l.remaining) > 0;
      });
      var need = qtyBase, costSum = 0;
      layers.forEach(function (l) {
        if (need <= 0) return;
        var take = Math.min(num_(l.remaining), need);
        costSum += take * num_(l.unit_cost_base);
        DB.update('cost_layers', l.id, { remaining: round_(num_(l.remaining) - take, 4) }, ctx);
        need = round_(need - take, 4);
      });
      if (need > 0.0001) costSum += need * num_(st.avg_cost_base); // احتياط لطبقات ناقصة
      unitCost = round_(costSum / qtyBase, baseDecimals_());
    }
    st.qty_base = round_(num_(st.qty_base) - qtyBase, 4);
    saveStock_(st, ctx);
    var mv = {
      id: uuid_(), ts: nowISO_(), doc_type: docType, doc_id: str_(docId), line_ref: str_(lineRef || ''),
      item_id: itemId, unit_id: '', qty_base: -qtyBase, unit_cost_base: unitCost,
      currency: '', fx_rate: 0, warehouse_id: whId, user_id: ctx.user_id, class: ''
    };
    DB.insert('stock_moves', mv, ctx);
    return { move: mv, unit_cost_base: unitCost };
  }

  function movesList(p) {
    var from = str_(p.from), to = str_(p.to);
    return DB.find('stock_moves', function (m) {
      var d = str_(m.ts).slice(0, 10);
      if (from && d < from) return false;
      if (to && d > to) return false;
      if (str_(p.item_id) && str_(m.item_id) !== str_(p.item_id)) return false;
      return true;
    }).slice(-500).reverse().map(function (m) {
      var it = DB.byId('items', m.item_id);
      var u = DB.byId('users', m.user_id);
      return {
        ts: m.ts, doc_type: m.doc_type, doc_id: m.doc_id,
        item: it ? it.name_ar : str_(m.item_id),
        qty_base: m.qty_base, unit_cost_base: m.unit_cost_base, class: m.class, user: u ? u.name : ''
      };
    });
  }

  /** تقرير تحت حد إعادة الطلب */
  function reorderReport() {
    var out = [];
    DB.find('items', function (i) { return truthy_(i.is_active) && num_(i.reorder_point_base) > 0; }).forEach(function (it) {
      var qty = 0;
      DB.find('item_stock', function (s) { return str_(s.item_id) === str_(it.id); }).forEach(function (s) { qty += num_(s.qty_base); });
      if (qty < num_(it.reorder_point_base)) {
        out.push({
          item: it.name_ar, sku: it.sku, qty_base: qty,
          reorder_point_base: it.reorder_point_base,
          suggested_order_base: round_(Math.max(num_(it.reorder_qty_base), num_(it.reorder_point_base) - qty), 2)
        });
      }
    });
    return out;
  }

  /* ————— الجرد ————— */
  function countCreate(p, ctx) {
    ensureDefaults_();
    var wh = str_(p.warehouse_id || DEFAULT_WH);
    var row = {
      id: uuid_(), count_no: 'CNT-' + pad_(DB.nextSeq('CNT', ymOf_(todayISO_()).year), 4),
      warehouse_id: wh, date: todayISO_(), status: 'draft',
      created_by: ctx.user_id, posted_at: '', journal_id: ''
    };
    DB.insert('stock_counts', row, ctx);
    DB.find('item_stock', function (s) { return str_(s.warehouse_id) === wh && num_(s.qty_base) !== 0; })
      .forEach(function (s) {
        DB.insert('stock_count_lines', {
          id: uuid_(), count_id: row.id, item_id: s.item_id, unit_id: '',
          counted_qty_base: num_(s.qty_base), system_qty_base: num_(s.qty_base),
          diff_qty_base: 0, cost_base: num_(s.avg_cost_base)
        }, ctx);
      });
    writeAudit_(ctx, 'inventory.count_create', 'stock_counts', row.id, null, { no: row.count_no, wh: wh }, '');
    return row;
  }

  /** تسجيل العدّ الفعلي لسطور محددة */
  function countSetLines(p, ctx) {
    var c = DB.byId('stock_counts', str_(p.count_id));
    if (!c) throw err_('NOT_FOUND', 'جرد غير موجود');
    if (str_(c.status) !== 'draft') throw err_('VALIDATION', 'الجرد مرحّل — لا تعديل');
    (p.lines || []).forEach(function (l) {
      var hit = DB.find('stock_count_lines', function (x) {
        return str_(x.count_id) === str_(c.id) && str_(x.item_id) === str_(l.item_id);
      });
      if (!hit.length) {
        var st = getStockRow_(l.item_id, c.warehouse_id);
        hit = [{ id: uuid_(), count_id: c.id, item_id: l.item_id, unit_id: '', counted_qty_base: 0, system_qty_base: num_(st.qty_base), diff_qty_base: 0, cost_base: num_(st.avg_cost_base) }];
        DB.insert(hit[0], null, ctx);
      }
      var counted = num_(l.counted_qty_base);
      var sys = num_(hit[0].system_qty_base);
      DB.update('stock_count_lines', hit[0].id, {
        counted_qty_base: counted,
        diff_qty_base: round_(counted - sys, 4)
      }, ctx);
    });
    return { ok: true };
  }

  /** ترحيل الجرد: حركات تسوية + قيد T20 (عجز 5201 / زيادة 4501) — القفل لدى Router */
  function countPost(p, ctx) {
    {
      var c = DB.byId('stock_counts', str_(p.count_id));
      if (!c) throw err_('NOT_FOUND', 'جرد غير موجود');
      if (str_(c.status) !== 'draft') throw err_('VALIDATION', 'الجرد مرحّل مسبقًا');
      PERIODS.assertDateOpen(str_(c.date));
      var lines = DB.find('stock_count_lines', function (x) { return str_(x.count_id) === str_(c.id); });
      var shortageAcc = ACCOUNTS.byCode('5201');
      var surplusAcc = ACCOUNTS.byCode('4501');
      var invAcc = ACCOUNTS.byCode('1141');
      if (!shortageAcc || !surplusAcc || !invAcc) throw err_('CONFIG', 'حسابات الجرد (1141/4501/5201) غير موجودة');

      var jl = [], shortage = 0, surplus = 0;
      lines.forEach(function (l) {
        var diff = num_(l.diff_qty_base);
        if (Math.abs(diff) < 0.0001) return;
        var cost = num_(l.cost_base);
        var val = round_(Math.abs(diff) * cost, baseDecimals_());
        if (val <= 0) return;
        if (diff < 0) { moveOut(l.item_id, c.warehouse_id, -diff, 'count', c.id, l.item_id, ctx); shortage += val; jl.push({ account_id: shortageAcc.id, debit: val, credit: 0, currency: SETTINGS.baseCurrency(), memo: 'عجز جرد ' + c.count_no }); jl.push({ account_id: invAcc.id, debit: 0, credit: val, currency: SETTINGS.baseCurrency(), memo: 'عجز جرد ' + c.count_no }); }
        else { moveIn(l.item_id, c.warehouse_id, diff, cost, 'count', c.id, l.item_id, ctx); surplus += val; jl.push({ account_id: invAcc.id, debit: val, credit: 0, currency: SETTINGS.baseCurrency(), memo: 'زيادة جرد ' + c.count_no }); jl.push({ account_id: surplusAcc.id, debit: 0, credit: val, currency: SETTINGS.baseCurrency(), memo: 'زيادة جرد ' + c.count_no }); }
      });
      var jid = '';
      if (jl.length >= 2) {
        var res = JOURNAL.create({
          date: str_(c.date), memo: 'تسوية جرد ' + c.count_no,
          source_type: 'count', source_id: c.id, lines: jl, post: true
        }, ctx);
        jid = res.entry.id;
      }
      DB.update('stock_counts', c.id, { status: 'posted', posted_at: nowISO_(), journal_id: jid }, ctx);
      writeAudit_(ctx, 'inventory.count_post', 'stock_counts', c.id, { status: 'draft' }, { status: 'posted', shortage: shortage, surplus: surplus }, str_(p.reason || ''));
      return { count_id: c.id, shortage_base: shortage, surplus_base: surplus, journal_id: jid };
    }
  }

  /* ————— فحوص التطابق (تُستخدم في الاختبار ومن الشاشة) ————— */
  function integrityCheck() {
    var problems = [], warnings = [];
    // 1) أرصدة المخزون = مجموع الحركات
    DB.readAll('item_stock').forEach(function (s) {
      var sum = 0;
      DB.find('stock_moves', function (m) {
        return str_(m.item_id) === str_(s.item_id) && str_(m.warehouse_id) === str_(s.warehouse_id);
      }).forEach(function (m) { sum += num_(m.qty_base); });
      if (Math.abs(sum - num_(s.qty_base)) > 0.001) {
        problems.push({ type: 'stock_vs_moves', item: s.item_id, wh: s.warehouse_id, moves_sum: sum, stock_row: s.qty_base });
      }
    });
    // 2) رصيد حساب المخزون 1141 = Σ (كمية × تكلفة) بكل الحركات
    var invAcc = ACCOUNTS.byCode('1141');
    if (invAcc) {
      var gl = 0;
      DB.find('journal_lines', function (l) { return str_(l.account_id) === str_(invAcc.id); }).forEach(function (l) { gl += num_(l.debit_base) - num_(l.credit_base); });
      var moves = 0;
      DB.readAll('stock_moves').forEach(function (m) { moves += num_(m.qty_base) * num_(m.unit_cost_base); });
      moves = round_(moves, baseDecimals_());
      if (Math.abs(gl - moves) > SETTINGS.getNum('rounding_tolerance', 1)) {
        problems.push({ type: 'gl_vs_moves', gl_1141: gl, moves_value: moves, diff: round_(gl - moves, 2) });
      }
    }
    // 3) أرصدة سالبة = تحذير (مصرح به بعد صلاحية بيع فوق المتاح) وليس عطلًا
    DB.readAll('item_stock').forEach(function (s) {
      if (num_(s.qty_base) < -0.0001) warnings.push({ type: 'negative_stock', item: s.item_id, qty: s.qty_base });
    });
    return { ok: problems.length === 0, problems: problems, warnings: warnings };
  }

  return {
    categoriesList: categoriesList, categoryCreate: categoryCreate,
    unitsList: unitsList, unitCreate: unitCreate,
    itemsList: itemsList, itemCreate: itemCreate, itemUpdate: itemUpdate,
    itemUnits: itemUnits, itemUnitsSet: itemUnitsSet,
    pricesList: pricesList, priceSet: priceSet, lookupBarcode: lookupBarcode,
    getStock: getStockRow_, moveIn: moveIn, moveOut: moveOut,
    movesList: movesList, reorderReport: reorderReport,
    countCreate: countCreate, countSetLines: countSetLines, countPost: countPost,
    integrityCheck: integrityCheck, ensureDefaults: ensureDefaults_, DEFAULT_WH: DEFAULT_WH
  };
})();

// ═══════════════════ parties.gs ═══════════════════

/** ============================================================
 * parties.gs — العملاء والموردون: أرصدة مجسّدة، حدود الائتمان والحظر الآلي،
 * كشوف الحساب (من أبعاد القيود فتطابق دفتر الأستاذ)، أعمار الديون.
 * ============================================================ */

var PARTIES = (function () {

  function baseDecimals_() { return JOURNAL.baseDecimals(); }

  /* ————— أرصدة مجسّدة ————— */
  function balanceKey_(pt, pid, ccy) { return str_(pt) + '|' + str_(pid) + '|' + str_(ccy); }

  function getBalance(partyType, partyId, currency) {
    var hit = DB.find('party_balances', function (b) {
      return b.party_type === str_(partyType) && str_(b.party_id) === str_(partyId) && str_(b.currency_code) === str_(currency);
    });
    return hit.length ? num_(hit[0].balance) : 0;
  }

  /** تعديل رصيد الطرف (دلتا): موجب = مدين للعميل / دائن للمورد */
  function adjustBalance(partyType, partyId, currency, delta, ctx) {
    delta = round_(delta, baseDecimals_());
    if (delta === 0) return null;
    var hit = DB.find('party_balances', function (b) {
      return b.party_type === str_(partyType) && str_(b.party_id) === str_(partyId) && str_(b.currency_code) === str_(currency);
    });
    if (hit.length) {
      return DB.update('party_balances', hit[0].id, {
        balance: round_(num_(hit[0].balance) + delta, baseDecimals_()),
        version: Date.now(), updated_at: nowISO_()
      }, ctx);
    }
    return DB.insert('party_balances', {
      id: uuid_(), party_type: str_(partyType), party_id: str_(partyId),
      currency_code: str_(currency), balance: delta,
      version: Date.now(), updated_at: nowISO_()
    }, ctx);
  }

  /** إعادة بناء رصيد طرف من القيود مباشرة (تحقق وتصحيح) */
  function rebuildBalance(partyType, partyId, ctx) {
    var sums = {};
    DB.find('journal_lines', function (l) {
      return str_(l.party_type) === str_(partyType) && str_(l.party_id) === str_(partyId);
    }).forEach(function (l) {
      var k = str_(l.currency);
      sums[k] = (sums[k] || 0) + num_(l.debit_base) - num_(l.credit_base);
      // للأطراف: صافي الحركة بالعملة (مدين − دائن) يمثل الذمم بالعملة نفسها
    });
    Object.keys(sums).forEach(function (ccy) {
      adjustBalance(partyType, partyId, ccy, round_(sums[ccy], 10), ctx); // دلتا نسبيّة — استخدم reset بدلها
    });
    return sums;
  }

  /** تصفير وإعادة بناء كامل من القيود (استخدام الاختبار والإصلاح) */
  function resetAndRebuild(partyType, partyId, ctx) {
    var existing = DB.find('party_balances', function (b) {
      return b.party_type === str_(partyType) && str_(b.party_id) === str_(partyId);
    });
    existing.forEach(function (b) {
      DB.update('party_balances', b.id, { balance: 0 }, ctx);
    });
    var sums = {};
    DB.find('journal_lines', function (l) {
      return str_(l.party_type) === str_(partyType) && str_(l.party_id) === str_(partyId);
    }).forEach(function (l) {
      var k = str_(l.currency);
      sums[k] = round_((sums[k] || 0) + num_(l.debit_base) - num_(l.credit_base), baseDecimals_());
    });
    Object.keys(sums).forEach(function (ccy) {
      var hit = DB.find('party_balances', function (b) {
        return b.party_type === str_(partyType) && str_(b.party_id) === str_(partyId) && str_(b.currency_code) === ccy;
      });
      if (hit.length) DB.update('party_balances', hit[0].id, { balance: sums[ccy], version: Date.now() }, ctx);
      else DB.insert('party_balances', { id: uuid_(), party_type: str_(partyType), party_id: str_(partyId), currency_code: ccy, balance: sums[ccy], version: Date.now(), updated_at: nowISO_() }, ctx);
    });
    return sums;
  }

  /* ————— العملاء ————— */
  function customersList(p) {
    var q = str_(p && p.q).toLowerCase();
    return DB.find('customers', function (c) {
      if (!truthy_(c.is_active)) return false;
      if (q && (str_(c.name) + ' ' + str_(c.code) + ' ' + str_(c.phone)).toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).map(function (c) {
      return {
        id: c.id, code: c.code, name: c.name, phone: c.phone, type: c.type,
        default_currency: c.default_currency, price_level: c.price_level,
        credit_limit: c.credit_limit, credit_days: c.credit_days,
        credit_blocked: truthy_(c.credit_blocked), blocked_reason: c.blocked_reason,
        balances: balancesOf_('customer', c.id)
      };
    });
  }

  function balancesOf_(pt, pid) {
    var out = {};
    DB.find('party_balances', function (b) {
      return b.party_type === pt && str_(b.party_id) === str_(pid) && num_(b.balance) !== 0;
    }).forEach(function (b) { out[str_(b.currency_code)] = num_(b.balance); });
    return out;
  }

  function customerCreate(p, ctx) {
    var name = str_(p.name).trim();
    if (!name) throw err_('VALIDATION', 'اسم العميل مطلوب');
    var code = str_(p.code || ('C-' + pad_(DB.nextSeq('CUST', ymOf_(todayISO_()).year), 4)));
    if (DB.find('customers', function (x) { return str_(x.code) === code; }).length)
      throw err_('VALIDATION', 'كود العميل مستخدم مسبقًا');
    var type = str_(p.type) === 'wholesale' ? 'wholesale' : 'retail';
    var level = type === 'wholesale' ? 'wholesale' : 'retail';
    var row = {
      id: uuid_(), code: code, name: name, phone: str_(p.phone || ''), address: str_(p.address || ''),
      type: type, default_currency: str_(p.default_currency || SETTINGS.baseCurrency()),
      price_level: str_(p.price_level || level),
      credit_limit: p.credit_limit || null, credit_days: num_(p.credit_days || 0),
      is_active: true, credit_blocked: false, blocked_reason: '', blocked_at: ''
    };
    DB.insert('customers', row, ctx);
    writeAudit_(ctx, 'parties.customer_create', 'customers', row.id, null, { code: code, name: name }, '');
    return row;
  }

  function customerUpdate(id, p, ctx) {
    var c = DB.byId('customers', id);
    if (!c) throw err_('NOT_FOUND', 'عميل غير موجود');
    var after = {};
    ['name', 'phone', 'address', 'type', 'default_currency', 'price_level'].forEach(function (k) {
      if (p[k] !== undefined) after[k] = str_(p[k]);
    });
    if (p.credit_days !== undefined) after.credit_days = num_(p.credit_days);
    DB.update('customers', id, after, ctx);
    if (p.credit_limit !== undefined) {
      writeAudit_(ctx, 'credit.limit_set', 'customers', id, { limit: c.credit_limit }, { limit: p.credit_limit }, str_(p.reason || ''));
      after.credit_limit = p.credit_limit;
      DB.update('customers', id, { credit_limit: p.credit_limit }, ctx);
    }
    writeAudit_(ctx, 'parties.customer_update', 'customers', id, null, after, str_(p.reason || ''));
    return DB.byId('customers', id);
  }

  /* ————— الموردون ————— */
  function suppliersList(p) {
    var q = str_(p && p.q).toLowerCase();
    return DB.find('suppliers', function (s) {
      if (!truthy_(s.is_active)) return false;
      if (q && (str_(s.name) + ' ' + str_(s.code)).toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).map(function (s) {
      return {
        id: s.id, code: s.code, name: s.name, phone: s.phone,
        default_currency: s.default_currency, payment_terms_days: s.payment_terms_days,
        priority_weight: s.priority_weight, balances: balancesOf_('supplier', s.id)
      };
    });
  }

  function supplierCreate(p, ctx) {
    var name = str_(p.name).trim();
    if (!name) throw err_('VALIDATION', 'اسم المورد مطلوب');
    var code = str_(p.code || ('S-' + pad_(DB.nextSeq('SUPP', ymOf_(todayISO_()).year), 4)));
    var row = {
      id: uuid_(), code: code, name: name, phone: str_(p.phone || ''),
      default_currency: str_(p.default_currency || SETTINGS.baseCurrency()),
      payment_terms_days: num_(p.payment_terms_days || 0),
      priority_weight: num_(p.priority_weight || 5), is_active: true
    };
    DB.insert('suppliers', row, ctx);
    writeAudit_(ctx, 'parties.supplier_create', 'suppliers', row.id, null, { code: code, name: name }, '');
    return row;
  }

  function supplierUpdate(id, p, ctx) {
    var s = DB.byId('suppliers', id);
    if (!s) throw err_('NOT_FOUND', 'مورد غير موجود');
    var after = {};
    ['name', 'phone', 'default_currency'].forEach(function (k) { if (p[k] !== undefined) after[k] = str_(p[k]); });
    if (p.payment_terms_days !== undefined) after.payment_terms_days = num_(p.payment_terms_days);
    if (p.priority_weight !== undefined) after.priority_weight = num_(p.priority_weight);
    DB.update('suppliers', id, after, ctx);
    writeAudit_(ctx, 'parties.supplier_update', 'suppliers', id, null, after, str_(p.reason || ''));
    return DB.byId('suppliers', id);
  }

  function partyById_(pt, pid) {
    return str_(pt) === 'customer' ? DB.byId('customers', pid) : DB.byId('suppliers', pid);
  }

  /* ————— الحظر الآلي للائتمان (قواعد الإعدادات) ————— */
  function evaluateCredit(customerId, ctx, triggerNote) {
    var c = DB.byId('customers', customerId);
    if (!c) return null;
    var rules = SETTINGS.get('credit_block_rules', { over_limit: true, overdue_days: 60, written_off_unrecovered: true });
    var reasons = [];

    if (rules.over_limit) {
      var limits = c.credit_limit || {};
      Object.keys(limits).forEach(function (ccy) {
        var limit = num_(limits[ccy]);
        if (limit > 0 && getBalance('customer', customerId, ccy) > limit) {
          reasons.push('تجاوز حد الائتمان بعملة ' + ccy);
        }
      });
    }
    if (rules.overdue_days) {
      var oldest = oldestOverdueDays_(customerId);
      if (oldest > num_(rules.overdue_days)) {
        reasons.push('تأخر سداد ' + oldest + ' يومًا (الحد ' + num_(rules.overdue_days) + ')');
      }
    }
    if (rules.written_off_unrecovered) {
      var wo = DB.find('debt_cases', function (c) {
        return str_(c.party_id) === str_(customerId) && str_(c.status) === 'written_off';
      });
      if (wo.length) reasons.push('لديه دين معدوم غير مسترد: ' + wo[0].case_no);
    }
    var shouldBlock = reasons.length > 0;
    if (shouldBlock !== truthy_(c.credit_blocked)) {
      DB.update('customers', customerId, {
        credit_blocked: shouldBlock,
        blocked_reason: reasons.join('؛ '),
        blocked_at: shouldBlock ? nowISO_() : ''
      }, ctx);
      writeAudit_(ctx, 'credit.auto_block', 'customers', customerId, { blocked: !shouldBlock }, { blocked: shouldBlock, reasons: reasons }, str_(triggerNote || ''));
      if (shouldBlock) {
        DB.insert('alerts', {
          id: uuid_(), created_at: nowISO_(), type: 'credit_over', severity: 'high',
          entity_type: 'customers', entity_id: customerId,
          message_ar: 'حظر بيع آجل للعميل ' + c.name + ': ' + reasons.join('؛ '),
          data: { reasons: reasons }, status: 'new', resolved_by: ''
        }, null);
      }
    }
    return { blocked: shouldBlock, reasons: reasons };
  }

  function oldestOverdueDays_(customerId) {
    var today = todayISO_();
    var oldest = 0;
    var invIds = {};
    DB.find('invoices', function (i) {
      return i.doc_class === 'sales' && str_(i.party_id) === str_(customerId) && str_(i.status) !== 'draft' && str_(i.status) !== 'void';
    }).forEach(function (i) { invIds[str_(i.id)] = true; });
    DB.find('payment_schedules', function (s) {
      return invIds[str_(s.invoice_id)] && (str_(s.status) === 'open' || str_(s.status) === 'overdue');
    }).forEach(function (s) {
      if (str_(s.due_date) < today) {
        var days = Math.floor((Date.parse(today) - Date.parse(str_(s.due_date))) / 86400000);
        if (days > oldest) oldest = days;
      }
    });
    return oldest;
  }

  /* ————— كشف حساب من أبعاد القيود ————— */
  function statement(p) {
    var pt = str_(p.party_type), pid = str_(p.party_id);
    var party = partyById_(pt, pid);
    if (!party) throw err_('NOT_FOUND', 'الطرف غير موجود');
    var from = isValidDateStr_(p.from) ? str_(p.from) : '0000-01-01';
    var to = isValidDateStr_(p.to) ? str_(p.to) : '9999-12-31';

    var entryDate = {}, entryMeta = {};
    DB.find('journal_entries', function (e) { return str_(e.status) === 'posted'; }).forEach(function (e) {
      entryDate[str_(e.id)] = str_(e.date);
      entryMeta[str_(e.id)] = { entry_no: e.entry_no, memo: e.memo, date: e.date };
    });
    // أرصدة بالعملة الأصلية عبر مبلغ السطر الأصلي (debit/credit قبل التحويل)
    var byCcy = {};
    DB.find('journal_lines', function (l) {
      return str_(l.party_type) === pt && str_(l.party_id) === pid;
    }).forEach(function (l) {
      var e = entryDate[str_(l.entry_id)];
      if (!e) return;
      var ccy = str_(l.currency);
      if (!byCcy[ccy]) byCcy[ccy] = { opening: 0, rows: [] };
      var net = num_(l.debit) - num_(l.credit); // بعلامة العملة الأصلية
      if (e < from) { byCcy[ccy].opening = round_(byCcy[ccy].opening + net, 10); return; }
      if (e > to) return;
      var em = entryMeta[str_(l.entry_id)];
      byCcy[ccy].rows.push({
        date: em.date, entry_no: em.entry_no, memo: em.memo,
        line_memo: str_(l.memo || ''),
        debit: num_(l.debit), credit: num_(l.credit), currency: ccy
      });
    });
    var out = { party: { type: pt, id: pid, name: party.name, code: party.code }, from: from, to: to, currencies: [] };
    Object.keys(byCcy).forEach(function (ccy) {
      var rows = byCcy[ccy].rows;
      rows.sort(function (a, b) { return str_(a.date).localeCompare(str_(b.date)); });
      var running = byCcy[ccy].opening;
      rows.forEach(function (r) { running = round_(running + r.debit - r.credit, 10); r.running = running; });
      out.currencies.push({ currency: ccy, opening: byCcy[ccy].opening, rows: rows, closing: running });
    });
    return out;
  }

  /* ————— أعمار الديون (شرائح الإعدادات) ————— */
  function aging(p) {
    var pt = str_(p.party_type || 'customer');
    var today = todayISO_();
    var bands = SETTINGS.get('aging_bands', []);
    var invMap = {};
    DB.find('invoices', function (i) {
      var ok = (pt === 'customer') ? i.doc_class === 'sales' : i.doc_class === 'purchase';
      return ok && str_(i.status) !== 'draft' && str_(i.status) !== 'void';
    }).forEach(function (i) { invMap[str_(i.id)] = i; });

    var byParty = {};
    DB.find('payment_schedules', function (s) {
      var inv = invMap[str_(s.invoice_id)];
      if (!inv) return false;
      return str_(s.status) === 'open' || str_(s.status) === 'overdue';
    }).forEach(function (s) {
      var inv = invMap[str_(s.invoice_id)];
      var pid = str_(inv.party_id);
      var ccy = str_(s.currency);
      var key = pid + '|' + ccy;
      if (!byParty[key]) byParty[key] = { party_type: pt, party_id: pid, currency: ccy, buckets: {}, total: 0, oldest_days: 0 };
      var overdue = str_(s.due_date) < today;
      var days = overdue ? Math.floor((Date.parse(today) - Date.parse(str_(s.due_date))) / 86400000) : 0;
      var bucket = overdue ? bucketFor_(days, bands) : 'غير مستحق';
      byParty[key].buckets[bucket] = round_((byParty[key].buckets[bucket] || 0) + num_(s.amount), 10);
      byParty[key].total = round_(byParty[key].total + num_(s.amount), 10);
      if (days > byParty[key].oldest_days) byParty[key].oldest_days = days;
    });

    var rows = Object.keys(byParty).map(function (k) {
      var b = byParty[k];
      var party = partyById_(pt, b.party_id);
      b.party_name = party ? party.name : b.party_id;
      b.party_code = party ? party.code : '';
      return b;
    });
    rows.sort(function (a, b2) { return b2.oldest_days - a.oldest_days; });
    return { party_type: pt, bands: bands, rows: rows };
  }

  function bucketFor_(days, bands) {
    for (var i = 0; i < bands.length; i++) {
      if (days <= num_(bands[i].max_days)) {
        var lo = i === 0 ? 0 : num_(bands[i - 1].max_days);
        return (lo + 1) + '-' + num_(bands[i].max_days) + ' يوم';
      }
    }
    return 'أكثر من ' + num_(bands[bands.length - 1].max_days) + ' يوم';
  }

  return {
    customersList: customersList, customerCreate: customerCreate, customerUpdate: customerUpdate,
    suppliersList: suppliersList, supplierCreate: supplierCreate, supplierUpdate: supplierUpdate,
    getBalance: getBalance, adjustBalance: adjustBalance, resetAndRebuild: resetAndRebuild,
    evaluateCredit: evaluateCredit, statement: statement, aging: aging
  };
})();

/* ————— الموافقات العامة (خصم، تجاوز ائتمان، إعدام لاحقًا…) ————— */

var APPROVAL_TYPES = {
  discount_override: { perm: 'pos.discount_threshold', name: 'خصم يتجاوز الحد' },
  credit_override: { perm: 'pos.credit_override', name: 'تجاوز حد الائتمان' },
  below_cost: { perm: 'pos.below_cost', name: 'بيع بأقل من التكلفة' },
  oversell: { perm: 'pos.oversell', name: 'بيع فوق المتاح' },
  writeoff: { perm: 'debts.writeoff_approve', name: 'إعدام دين' }
};

var APPROVALS = (function () {
  function request(p, ctx) {
    var type = str_(p.approval_type);
    if (!APPROVAL_TYPES[type]) throw err_('VALIDATION', 'نوع موافقة غير معروف: ' + type);
    var row = {
      id: uuid_(), approval_type: type,
      entity_type: str_(p.entity_type || ''), entity_id: str_(p.entity_id || ''),
      payload: p.payload || {}, requested_by: ctx.user_id, requested_at: nowISO_(),
      status: 'pending', decided_by: '', decided_at: '', note: ''
    };
    DB.insert('approvals', row, ctx);
    writeAudit_(ctx, 'approvals.request', 'approvals', row.id, null, { type: type, payload: row.payload }, '');
    return row;
  }

  function list(p) {
    return DB.find('approvals', function (a) {
      if (str_(p.status) && str_(a.status) !== str_(p.status)) return false;
      return true;
    }).map(function (a) {
      var u = DB.byId('users', a.requested_by);
      return {
        id: a.id, approval_type: a.approval_type, entity_type: a.entity_type, entity_id: a.entity_id,
        payload: a.payload, requested_by: u ? u.name : str_(a.requested_by),
        requested_at: a.requested_at, status: a.status, note: a.note
      };
    });
  }

  function decide(p, ctx, newStatus) {
    var a = DB.byId('approvals', str_(p.id));
    if (!a) throw err_('NOT_FOUND', 'طلب موافقة غير موجود');
    if (str_(a.status) !== 'pending') throw err_('VALIDATION', 'الطلب حُسم مسبقًا');
    var spec = APPROVAL_TYPES[str_(a.approval_type)];
    if (!spec || !PERMS.has(ctx.user, spec.perm))
      throw err_('PERMISSION_DENIED', 'لا تملك صلاحية اعتماد هذا النوع: ' + str_(a.approval_type));
    if (str_(a.requested_by) === str_(ctx.user_id))
      throw err_('VALIDATION', 'لا يجوز اعتماد طلب طلبه نفس المستخدم');
    DB.update('approvals', a.id, { status: newStatus, decided_by: ctx.user_id, decided_at: nowISO_(), note: str_(p.note || '') }, ctx);
    writeAudit_(ctx, 'approvals.' + newStatus, 'approvals', a.id, { status: 'pending' }, { status: newStatus }, str_(p.note || ''));
    return DB.byId('approvals', a.id);
  }

  function approve(p, ctx) { return decide(p, ctx, 'approved'); }
  function reject(p, ctx) { return decide(p, ctx, 'rejected'); }

  /** تحقق صلاحية موافقة معتمدة عند إعادة إرسال العملية */
  function assertApproved(approvalId, type, requesterId) {
    var a = DB.byId('approvals', str_(approvalId));
    if (!a || str_(a.status) !== 'approved') throw err_('APPROVAL_REQUIRED', 'الموافقة غير معتمدة أو غير موجودة');
    if (str_(a.approval_type) !== str_(type)) throw err_('VALIDATION', 'نوع الموافقة لا يطابق');
    return a;
  }

  return { request: request, list: list, approve: approve, reject: reject, assertApproved: assertApproved, types: APPROVAL_TYPES };
})();

// ═══════════════════ invoices.gs ═══════════════════

/** ============================================================
 * invoices.gs — الفواتير: بيع (نقد/آجل/مختلط)، مرتجعات من الفاتورة الأصلية،
 * مشتريات ومردودها، الإلغاء. قيد واحد موحد لكل فاتورة (إيراد + صندوق/ذمم + تكلفة + مخزون).
 * قواعد الحماية: بيع أقل من التكلفة / فوق المتاح / خصم فوق الحد / تجاوز الائتمان —
 * كلها بصلاحية أو موافقة معتمدة (جدول approvals) وتُسجل في التدقيق.
 * ============================================================ */

var INVOICES = (function () {

  function bd_() { return JOURNAL.baseDecimals(); }
  function accByCode_(code) {
    var a = ACCOUNTS.byCode(code);
    if (!a) throw err_('CONFIG', 'حساب مفقود من شجرة الحسابات: ' + code);
    return a;
  }
  function activeCurrency_(code) {
    var hit = DB.find('currencies', function (c) { return str_(c.code) === str_(code) && truthy_(c.is_active); });
    if (!hit.length) throw err_('VALIDATION', 'عملة غير صالحة: ' + code);
    return hit[0];
  }
  function rateFor_(date, ccy) {
    return num_(FX.getRateOrThrow(date, ccy).rate_to_base);
  }
  function seqNo_(name, prefix, date) {
    return prefix + '-' + ymOf_(date).year + '-' + pad_(DB.nextSeq(name, ymOf_(date).year), 4);
  }

  function priceFor_(itemId, unitId, level, ccy) {
    var hit = DB.find('prices', function (pr) {
      return str_(pr.item_id) === str_(itemId) && str_(pr.unit_id) === str_(unitId)
        && str_(pr.price_level) === level && str_(pr.currency_code) === str_(ccy);
    });
    return hit.length ? num_(hit[0].price) : null;
  }

  function itemUnit_(itemId, unitId) {
    var hit = DB.find('item_units', function (x) {
      return str_(x.item_id) === str_(itemId) && str_(x.unit_id) === str_(unitId);
    });
    if (!hit.length) throw err_('VALIDATION', 'الوحدة ليست من وحدات الصنف');
    return hit[0];
  }

  function approxCost_(itemId, whId) {
    var st = INVENTORY.getStock(itemId, whId);
    return num_(st.avg_cost_base);
  }

  function recalcStatus_(inv) {
    var total = num_(inv.total), paid = num_(inv.paid_total);
    var status = 'posted';
    if (paid >= total - 0.0001) status = 'paid';
    else if (paid > 0.0001) status = 'partial';
    DB.update('invoices', inv.id, { paid_total: round_(paid, 10), status: status }, null);
    return status;
  }

  /** تخفيض جدولات الاستحقاق أقدم أولًا بمبلغ (بعملة الفاتورة) */
  function reduceSchedules_(invoiceId, amount) {
    var rows = DB.find('payment_schedules', function (s) {
      return str_(s.invoice_id) === str_(invoiceId) && (str_(s.status) === 'open' || str_(s.status) === 'overdue');
    });
    rows.sort(function (a, b) { return str_(a.due_date).localeCompare(str_(b.due_date)); });
    var left = amount;
    rows.forEach(function (s) {
      if (left <= 0.0001) return;
      var amt = num_(s.amount);
      var take = Math.min(amt, left);
      var remain = round_(amt - take, 10);
      DB.update('payment_schedules', s.id, {
        amount: remain,
        status: remain <= 0.0001 ? 'paid' : 'open'
      }, null);
      left = round_(left - take, 10);
    });
    return round_(amount - left, 10);
  }

  function hasPerm_(ctx, code) { return PERMS.has(ctx.user, code); }

  /* ================= البيع ================= */
  /**
   * p = { date, party_id?, sale_type?, currency, fx_rate?, warehouse_id?,
   *       lines:[{item_id, unit_id, qty, unit_price?, discount_pct?, discount_amount?}],
   *       payments:[{method:'cash'|'credit', cash_account_id?, amount}],
   *       due_date?, installments?:[{due_date, amount}],
   *       approval_id?, override_reason?, client_op_id }
   * المدفوعات في M3 بعملة الفاتورة نفسها؛ التسديد بعملة مختلفة لاحقًا عبر السندات (مع فرق الصرف المحقق).
   */
  function createSale(p, ctx) {
    var date = isValidDateStr_(p.date) ? str_(p.date) : todayISO_();
    PERIODS.assertDateOpen(date);
    var ccy = str_(p.currency) || SETTINGS.baseCurrency();
    activeCurrency_(ccy);
    var fx = p.fx_rate !== undefined && str_(p.fx_rate) !== '' ? num_(p.fx_rate) : rateFor_(date, ccy);
    if (!(fx > 0)) throw err_('VALIDATION', 'سعر الصرف غير صالح');
    var wh = str_(p.warehouse_id || INVENTORY.DEFAULT_WH);
    INVENTORY.ensureDefaults();

    var party = null, saleType = str_(p.sale_type);
    if (str_(p.party_id)) {
      party = DB.byId('customers', str_(p.party_id));
      if (!party || !truthy_(p_allActive_(party))) throw err_('VALIDATION', 'العميل غير موجود أو موقوف');
      if (!saleType) saleType = str_(party.type) === 'wholesale' ? 'wholesale' : 'retail';
    }
    if (saleType !== 'wholesale' && saleType !== 'retail') saleType = 'retail';
    var level = saleType === 'wholesale' ? 'wholesale' : 'retail';

    if (!p.lines || !p.lines.length) throw err_('VALIDATION', 'الفاتورة بلا أصناف');

    /* — خطوط الفاتورة — */
    var lines = [], subtotal = 0, discountTotal = 0, maxPct = 0;
    for (var i = 0; i < p.lines.length; i++) {
      var L = p.lines[i];
      var it = DB.byId('items', str_(L.item_id));
      if (!it || !truthy_(it.is_active)) throw err_('VALIDATION', 'صنف غير موجود أو موقوف (سطر ' + (i + 1) + ')');
      var iu = itemUnit_(it.id, str_(L.unit_id || it.base_unit_id));
      var qty = num_(L.qty);
      if (!(qty > 0)) throw err_('VALIDATION', 'كمية غير صالحة (سطر ' + (i + 1) + ')');
      var price = (L.unit_price !== undefined && str_(L.unit_price) !== '') ? num_(L.unit_price) : priceFor_(it.id, iu.unit_id, level, ccy);
      if (price === null || !(price > 0)) throw err_('VALIDATION', 'لا سعر معتمد للصنف ' + it.name_ar + ' بمستوى ' + level + ' وعملة ' + ccy + ' — أدخل السعر يدويًا أو عرّفه في جدول الأسعار');
      var pct = num_(L.discount_pct || 0);
      var discAmt = (L.discount_amount !== undefined && str_(L.discount_amount) !== '') ? num_(L.discount_amount) : round_(qty * price * pct / 100, 10);
      var lineTotal = round_(qty * price - discAmt, 10);
      if (lineTotal < 0) throw err_('VALIDATION', 'الخصم يتجاوز قيمة السطر');
      var qtyBase = round_(qty * num_(iu.conversion_to_base), 4);
      subtotal = round_(subtotal + qty * price, 10);
      discountTotal = round_(discountTotal + discAmt, 10);
      if (qty * price > 0) maxPct = Math.max(maxPct, round_(discAmt / (qty * price) * 100, 2));
      lines.push({
        item_id: it.id, item_name: it.name_ar, unit_id: iu.unit_id, conversion: num_(iu.conversion_to_base),
        qty: qty, qty_base: qtyBase, unit_price: price, discount_pct: pct, discount_amount: discAmt,
        line_total: lineTotal, original_ref: str_(L.original_line_id || '')
      });
    }
    var total = round_(subtotal - discountTotal, 10);
    if (!(total > 0)) throw err_('VALIDATION', 'إجمالي الفاتورة يجب أن يكون أكبر من صفر');

    /* — بوابات الحماية — */
    var blocked = [];
    // 1) أقل من التكلفة
    for (var j = 0; j < lines.length; j++) {
      var ln = lines[j];
      var cost = approxCost_(ln.item_id, wh);
      var priceBasePerUnit = round_(ln.unit_price * fx, bd_());
      if (cost > 0 && priceBasePerUnit < cost) {
        if (!hasPerm_(ctx, 'pos.below_cost') && !str_(p.approval_id)) {
          blocked.push('السطر ' + (j + 1) + ' (' + ln.item_name + ') أقل من التكلفة (' + priceBasePerUnit + ' < ' + cost + ' ' + SETTINGS.baseCurrency() + ')');
        }
      }
    }
    // 2) الخصم فوق الحد
    var thr = SETTINGS.getNum('discount_approval_threshold_pct', 5);
    if (maxPct > thr && !hasPerm_(ctx, 'pos.discount_threshold') && !str_(p.approval_id)) {
      blocked.push('الخصم ' + maxPct + '% يتجاوز الحد ' + thr + '%');
    }
    if (blocked.length && !str_(p.approval_id)) {
      var approvalType = blocked[0].indexOf('أقل من التكلفة') >= 0 ? 'below_cost' : 'discount_override';
      var req = APPROVALS.request({
        approval_type: approvalType,
        entity_type: 'invoices', payload: { reasons: blocked, total: total, date: date }
      }, ctx);
      throw err_('APPROVAL_REQUIRED', 'يتطلب موافقة: ' + blocked.join('؛ '), { approval_id: req.id, approval_type: approvalType, reasons: blocked });
    }
    if (str_(p.approval_id) && blocked.length) {
      APPROVALS.assertApproved(p.approval_id, blocked[0].indexOf('أقل من التكلفة') >= 0 ? 'below_cost' : 'discount_override', ctx.user_id);
    }

    // 3) فوق المتاح
    var needByItem = {};
    lines.forEach(function (l) { needByItem[l.item_id] = round_((needByItem[l.item_id] || 0) + l.qty_base, 4); });
    var allowOversell = hasPerm_(ctx, 'pos.oversell') || truthy_(p.oversell_approved);
    var shortages = [];
    Object.keys(needByItem).forEach(function (iid) {
      var st = INVENTORY.getStock(iid, wh);
      if (num_(st.qty_base) < needByItem[iid] - 0.0001) {
        var it2 = DB.byId('items', iid);
        shortages.push((it2 ? it2.name_ar : iid) + ': المتاح ' + num_(st.qty_base) + ' والمطلوب ' + needByItem[iid]);
      }
    });
    if (shortages.length && !allowOversell) {
      if (str_(p.approval_id)) {
        APPROVALS.assertApproved(p.approval_id, 'oversell', ctx.user_id);
        allowOversell = true;
      } else {
        var req2 = APPROVALS.request({ approval_type: 'oversell', entity_type: 'invoices', payload: { reasons: shortages, date: date } }, ctx);
        throw err_('APPROVAL_REQUIRED', 'كمية أكبر من المتاح: ' + shortages.join('؛ '), { approval_id: req2.id, approval_type: 'oversell', reasons: shortages });
      }
    }

    /* — الدفع — */
    var payments = p.payments || [];
    var cashTotal = 0;
    var cashLines = [];
    payments.forEach(function (pm) {
      var method = str_(pm.method);
      var amt = num_(pm.amount);
      if (!(amt > 0)) return;
      if (method === 'credit') return;
      var box = DB.byId('cash_accounts', str_(pm.cash_account_id));
      if (!box || !truthy_(box.is_active)) throw err_('VALIDATION', 'اختر صندوقًا صالحًا لسطر الدفع النقدي');
      if (str_(box.currency) !== ccy) throw err_('VALIDATION', 'الصندوق ' + box.name + ' يعمل بعملة ' + box.currency + ' بينما الفاتورة بـ' + ccy + ' — اختر صندوقًا بنفس العملة');
      cashTotal = round_(cashTotal + amt, 10);
      cashLines.push({ amount: amt, box: box });
    });
    var creditPortion = round_(total - cashTotal, 10);
    if (creditPortion < -0.0001) throw err_('VALIDATION', 'المدفوع أكبر من الإجمالي');
    if (creditPortion > 0.0001) {
      if (!party) throw err_('VALIDATION', 'البيع الآجل يتطلب عميلًا');
      if (truthy_(party.credit_blocked) && !hasPerm_(ctx, 'pos.credit_override')) {
        throw err_('CREDIT_BLOCKED', 'العميل محجوب آجلًا: ' + str_(party.blocked_reason || '—') + ' — يلزم صلاحية تجاوز', { reasons: party.blocked_reason });
      }
      var limits = party.credit_limit || {};
      var limit = num_(limits[ccy] || 0);
      var curBal = PARTIES.getBalance('customer', party.id, ccy);
      if (limit > 0 && curBal + creditPortion > limit && !hasPerm_(ctx, 'pos.credit_override') && !str_(p.approval_id)) {
        var req3 = APPROVALS.request({
          approval_type: 'credit_override', entity_type: 'customers', entity_id: party.id,
          payload: { balance: curBal, limit: limit, new_credit: creditPortion, currency: ccy }
        }, ctx);
        throw err_('APPROVAL_REQUIRED', 'تجاوز حد الائتمان: الرصيد ' + curBal + ' + ' + creditPortion + ' > الحد ' + limit,
          { approval_id: req3.id, approval_type: 'credit_override' });
      }
      if (str_(p.approval_id)) APPROVALS.assertApproved(p.approval_id, 'credit_override', ctx.user_id);
    }

    /* — تنفيذ — */
    var invId = uuid_();
    // حركات المخزون + التكلفة (قبل القيد لضمان صحة COGS)
    var cogsBase = 0;
    lines.forEach(function (l, idx) {
      var res = INVENTORY.moveOut(l.item_id, wh, l.qty_base, 'sale', invId, String(idx + 1), ctx, { allowNegative: allowOversell });
      l.cost_base_total = round_(res.unit_cost_base * l.qty_base, bd_());
      l.move_id = res.move.id;
      cogsBase = round_(cogsBase + l.cost_base_total, bd_());
    });

    // القيد الموحد
    var revAcc = accByCode_(saleType === 'wholesale' ? '4101' : '4102');
    var arAcc = accByCode_('1131');
    var cogsAcc = accByCode_('5101');
    var invAcc = accByCode_('1141');
    var jl = [];
    cashLines.forEach(function (cl) {
      jl.push({ account_id: cl.box.gl_account_id, debit: cl.amount, credit: 0, currency: ccy, fx_rate: fx, cash_account_id: cl.box.id, memo: 'تحصيل نقدي' });
    });
    if (creditPortion > 0.0001) {
      jl.push({ account_id: arAcc.id, debit: creditPortion, credit: 0, currency: ccy, fx_rate: fx, party_type: 'customer', party_id: party.id, memo: 'آجل — ' + party.name });
    }
    jl.push({ account_id: revAcc.id, debit: 0, credit: total, currency: ccy, fx_rate: fx, memo: (saleType === 'wholesale' ? 'مبيعات جملة' : 'مبيعات تجزئة') });
    if (cogsBase > 0) {
      jl.push({ account_id: cogsAcc.id, debit: cogsBase, credit: 0, currency: SETTINGS.baseCurrency(), fx_rate: 1, memo: 'تكلفة البضاعة المباعة' });
      jl.push({ account_id: invAcc.id, debit: 0, credit: cogsBase, currency: SETTINGS.baseCurrency(), fx_rate: 1, memo: 'إخراج مخزون' });
    }
    var jres = JOURNAL.create({ date: date, memo: 'فاتورة بيع — ' + (party ? party.name : 'نقدي'), source_type: 'invoice', source_id: invId, lines: jl, post: true }, ctx);

    // الجدولة
    var schedules = [];
    if (creditPortion > 0.0001) {
      var insts = (p.installments && p.installments.length) ? p.installments : [{ due_date: str_(p.due_date) || addDays_(date, party && num_(party.credit_days) ? num_(party.credit_days) : 30), amount: creditPortion }];
      var sumInst = 0;
      insts.forEach(function (s2) { sumInst = round_(sumInst + num_(s2.amount), 10); });
      if (Math.abs(sumInst - creditPortion) > 0.0001) throw err_('VALIDATION', 'مجموع الدفعات المجدولة لا يطابق المبلغ الآجل');
      insts.forEach(function (s2, k) {
        var row = {
          id: uuid_(), invoice_id: invId, seq: k + 1, due_date: str_(s2.due_date),
          amount: round_(num_(s2.amount), 10), currency: ccy, status: 'open'
        };
        DB.insert('payment_schedules', row, ctx);
        schedules.push(row);
      });
    }

    // حفظ الفاتورة والسطور
    var inv = {
      id: invId, invoice_no: seqNo_('INV-S', 'INV-S', date), doc_class: 'sales', date: date,
      party_type: 'customer', party_id: party ? party.id : '',
      sale_type: saleType, currency: ccy, fx_rate: fx,
      subtotal: subtotal, discount_total: discountTotal, total: total,
      paid_total: cashTotal, status: creditPortion > 0.0001 ? 'posted' : 'paid',
      due_date: str_(p.due_date || ''), price_level: level,
      shift_id: '', created_by: ctx.user_id, device_id: str_(ctx.device_id || ''),
      client_op_id: str_(p.client_op_id || ''), original_invoice_id: '', return_reason: '',
      journal_id: jres.entry.id, cogs_base: cogsBase, posted_at: nowISO_(), version: 1
    };
    DB.insert('invoices', inv, ctx);
    lines.forEach(function (l, idx) {
      DB.insert('invoice_lines', {
        id: uuid_(), invoice_id: invId, item_id: l.item_id, unit_id: l.unit_id,
        qty: l.qty, qty_base: l.qty_base, unit_price: l.unit_price,
        discount_pct: l.discount_pct, discount_amount: l.discount_amount,
        line_total: l.line_total, cost_base_total: l.cost_base_total,
        move_ids: [l.move_id], original_line_id: ''
      }, ctx);
    });
    if (party && creditPortion > 0.0001) {
      PARTIES.adjustBalance('customer', party.id, ccy, creditPortion, ctx);
      PARTIES.evaluateCredit(party.id, ctx, 'بعد فاتورة آجل ' + inv.invoice_no);
    }
    writeAudit_(ctx, 'invoice.sale', 'invoices', invId, null,
      { no: inv.invoice_no, total: total, currency: ccy, fx: fx, credit: creditPortion, cogs: cogsBase }, str_(p.override_reason || ''));
    return { invoice: inv, lines: lines, schedules: schedules, journal_id: jres.entry.id, cogs_base: cogsBase };
  }

  function p_allActive_(c) { return truthy_(c.is_active); }
  function addDays_(dateStr, days) {
    var d = new Date(Date.parse(dateStr + 'T00:00:00Z') + num_(days) * 86400000);
    return d.toISOString().slice(0, 10);
  }

  /* ================= مرتجع البيع (من الفاتورة الأصلية) ================= */
  /**
   * p = { original_invoice_id, lines:[{invoice_line_id, qty_return}], restock?, refund_method:'credit_note'|'cash_refund', cash_account_id?, reason }
   */
  function createSaleReturn(p, ctx) {
    var date = isValidDateStr_(p.date) ? str_(p.date) : todayISO_();
    PERIODS.assertDateOpen(date);
    var orig = DB.byId('invoices', str_(p.original_invoice_id));
    if (!orig || str_(orig.doc_class) !== 'sales' || str_(orig.status) === 'draft' || str_(orig.status) === 'void')
      throw err_('VALIDATION', 'الفاتورة الأصلية غير صالحة للمرتجع');
    if (!str_(p.reason)) throw err_('VALIDATION', 'سبب المرتجع إلزامي');
    var origLines = DB.find('invoice_lines', function (l) { return str_(l.invoice_id) === str_(orig.id); });
    var rets = DB.find('invoices', function (r) {
      return str_(r.doc_class) === 'sales_return' && str_(r.original_invoice_id) === str_(orig.id) && str_(r.status) !== 'void';
    });
    var returnedByLine = {};
    rets.forEach(function (r) {
      DB.find('invoice_lines', function (l) { return str_(l.invoice_id) === str_(r.id); }).forEach(function (l) {
        returnedByLine[str_(l.original_line_id)] = round_((returnedByLine[str_(l.original_line_id)] || 0) + num_(l.qty_base), 4);
      });
    });

    var restock = p.restock === undefined ? true : truthy_(p.restock);
    var refundMethod = str_(p.refund_method || 'credit_note');
    if (refundMethod !== 'credit_note' && refundMethod !== 'cash_refund') throw err_('VALIDATION', 'طريقة الرد يجب أن تكون credit_note أو cash_refund');
    var refundBox = null;
    if (refundMethod === 'cash_refund') {
      refundBox = DB.byId('cash_accounts', str_(p.cash_account_id));
      if (!refundBox) throw err_('VALIDATION', 'اختر صندوق رد النقد');
    }

    var jl = [], returnTotal = 0, cogsRev = 0;
    var revAcc = accByCode_('4201'), arAcc = accByCode_('1131'), cogsAcc = accByCode_('5101'), invAcc = accByCode_('1141');
    var retId = uuid_();
    var retLineRows = [];

    (p.lines || []).forEach(function (rl) {
      var ol = null;
      origLines.forEach(function (x) { if (str_(x.id) === str_(rl.invoice_line_id)) ol = x; });
      if (!ol) throw err_('VALIDATION', 'سطر أصلي غير موجود: ' + rl.invoice_line_id);
      var soldQty = num_(ol.qty_base);
      var already = num_(returnedByLine[str_(ol.id)] || 0);
      var effPrice = round_(num_(ol.line_total) / num_(ol.qty), 10); // سعر الوحدة بعد الخصم
      var qRet = num_(rl.qty_return);
      if (!(qRet > 0)) throw err_('VALIDATION', 'كمية مرتجعة غير صالحة');
      var qRetBase = round_(qRet * num_(ol.qty_base) / num_(ol.qty), 4);
      if (qRetBase > soldQty - already + 0.0001) throw err_('VALIDATION', 'الكمية المردودة تتجاوز المتبقي من السطر');
      var lineAmt = round_(effPrice * qRet, 10);
      returnTotal = round_(returnTotal + lineAmt, 10);

      jl.push({ account_id: revAcc.id, debit: lineAmt, credit: 0, currency: orig.currency, fx_rate: num_(orig.fx_rate), memo: 'مرتجع مبيعات' });

      var moveId = '';
      if (restock) {
        var unitCost = num_(ol.qty_base) > 0 ? num_(ol.cost_base_total) / num_(ol.qty_base) : 0;
        var mv = INVENTORY.moveIn(ol.item_id, INVENTORY.DEFAULT_WH, qRetBase, unitCost, 'sale_return', retId, ol.id, ctx);
        moveId = mv.move.id;
        var cogsPart = round_(unitCost * qRetBase, bd_());
        cogsRev = round_(cogsRev + cogsPart, bd_());
        jl.push({ account_id: invAcc.id, debit: cogsPart, credit: 0, currency: SETTINGS.baseCurrency(), fx_rate: 1, memo: 'إعادة المخزون بتكلفة الأصل' });
        jl.push({ account_id: cogsAcc.id, debit: 0, credit: cogsPart, currency: SETTINGS.baseCurrency(), fx_rate: 1, memo: 'عكس تكلفة المردود' });
      }
      retLineRows.push({ ol: ol, qRet: qRet, qRetBase: qRetBase, effPrice: effPrice, moveId: moveId, restock: restock });
    });
    if (!(returnTotal > 0)) throw err_('VALIDATION', 'لا كميات مردودة صالحة');

    if (refundMethod === 'credit_note') {
      jl.push({ account_id: arAcc.id, debit: 0, credit: returnTotal, currency: orig.currency, fx_rate: num_(orig.fx_rate), party_type: 'customer', party_id: orig.party_id, memo: 'خفض ذمم بالمرتجع' });
    } else {
      jl.push({ account_id: refundBox.gl_account_id, debit: 0, credit: returnTotal, currency: orig.currency, fx_rate: num_(orig.fx_rate), cash_account_id: refundBox.id, memo: 'رد نقدي' });
    }

    var jres = JOURNAL.create({ date: date, memo: 'مرتجع بيع من ' + orig.invoice_no + ' — ' + str_(p.reason), source_type: 'invoice', source_id: retId, lines: jl, post: true }, ctx);

    var inv = {
      id: retId, invoice_no: seqNo_('INV-SR', 'INV-SR', date), doc_class: 'sales_return',
      date: date, party_type: 'customer', party_id: orig.party_id, sale_type: orig.sale_type,
      currency: orig.currency, fx_rate: orig.fx_rate,
      subtotal: returnTotal, discount_total: 0, total: returnTotal,
      paid_total: refundMethod === 'cash_refund' ? returnTotal : 0,
      status: 'posted', due_date: '', price_level: orig.price_level,
      shift_id: '', created_by: ctx.user_id, device_id: '', client_op_id: str_(p.client_op_id || ''),
      original_invoice_id: orig.id, return_reason: str_(p.reason),
      journal_id: jres.entry.id, cogs_base: cogsRev, posted_at: nowISO_(), version: 1
    };
    DB.insert('invoices', inv, ctx);
    retLineRows.forEach(function (r2) {
      DB.insert('invoice_lines', {
        id: uuid_(), invoice_id: retId, item_id: r2.ol.item_id, unit_id: r2.ol.unit_id,
        qty: r2.qRet, qty_base: r2.qRetBase,
        unit_price: r2.effPrice,
        discount_pct: 0, discount_amount: 0,
        line_total: round_(r2.effPrice * r2.qRet, 10),
        cost_base_total: r2.restock ? round_(r2.qRetBase * num_(r2.ol.cost_base_total) / num_(r2.ol.qty_base), bd_()) : 0,
        move_ids: r2.moveId ? [r2.moveId] : [], original_line_id: str_(r2.ol.id)
      }, ctx);
    });

    if (refundMethod === 'credit_note') {
      PARTIES.adjustBalance('customer', orig.party_id, orig.currency, -returnTotal, ctx);
      reduceSchedules_(orig.id, returnTotal);
      PARTIES.evaluateCredit(orig.party_id, ctx, 'بعد مرتجع ' + inv.invoice_no);
    } else if (num_(orig.paid_total) > 0) {
      DB.update('invoices', orig.id, { paid_total: round_(Math.max(0, num_(orig.paid_total) - returnTotal), 10) }, ctx);
      recalcStatus_(DB.byId('invoices', orig.id));
    }
    writeAudit_(ctx, 'invoice.sale_return', 'invoices', retId, null,
      { original: orig.invoice_no, total: returnTotal, restock: restock, refund: refundMethod }, str_(p.reason));
    return { invoice: inv, journal_id: jres.entry.id };
  }

  /* ================= الشراء ================= */
  /**
   * p = { date, supplier_id, currency, fx_rate?, lines:[{item_id, unit_id, qty, unit_cost}],
   *       payments:[{cash_account_id, amount}], due_date?, client_op_id }
   */
  function createPurchase(p, ctx) {
    var date = isValidDateStr_(p.date) ? str_(p.date) : todayISO_();
    PERIODS.assertDateOpen(date);
    INVENTORY.ensureDefaults();
    var sup = DB.byId('suppliers', str_(p.supplier_id));
    if (!sup || !truthy_(sup.is_active)) throw err_('VALIDATION', 'المورد غير موجود أو موقوف');
    var ccy = str_(p.currency) || str_(sup.default_currency) || SETTINGS.baseCurrency();
    activeCurrency_(ccy);
    var fx = p.fx_rate !== undefined && str_(p.fx_rate) !== '' ? num_(p.fx_rate) : rateFor_(date, ccy);
    var wh = str_(p.warehouse_id || INVENTORY.DEFAULT_WH);

    var invAcc = accByCode_('1141'), apAcc = accByCode_('2111');
    var total = 0, cogs = 0;
    var lines = [], jl = [];
    var pid = uuid_();
    (p.lines || []).forEach(function (L, i) {
      var it = DB.byId('items', str_(L.item_id));
      if (!it || !truthy_(it.is_active)) throw err_('VALIDATION', 'صنف غير موجود (سطر ' + (i + 1) + ')');
      var iu = itemUnit_(it.id, str_(L.unit_id || it.base_unit_id));
      var qty = num_(L.qty), cost = num_(L.unit_cost);
      if (!(qty > 0) || !(cost >= 0)) throw err_('VALIDATION', 'كمية أو تكلفة غير صالحة (سطر ' + (i + 1) + ')');
      var qtyBase = round_(qty * num_(iu.conversion_to_base), 4);
      var lineTotal = round_(qty * cost, 10);
      total = round_(total + lineTotal, 10);
      var res = INVENTORY.moveIn(it.id, wh, qtyBase, round_(cost * fx, bd_()), 'purchase', pid, String(i + 1), ctx);
      cogs = round_(cogs + res.move.qty_base * res.move.unit_cost_base, bd_()); // = قيمة الإدخال بالأساس
      lines.push({ item_id: it.id, item_name: it.name_ar, unit_id: iu.unit_id, qty: qty, qty_base: qtyBase, unit_cost: cost, line_total: lineTotal });
      jl.push({ account_id: invAcc.id, debit: lineTotal, credit: 0, currency: ccy, fx_rate: fx, item_id: it.id, memo: 'شراء ' + it.name_ar });
    });
    if (!(total > 0)) throw err_('VALIDATION', 'الفاتورة بلا قيمة');

    var cashTotal = 0;
    (p.payments || []).forEach(function (pm) {
      var box = DB.byId('cash_accounts', str_(pm.cash_account_id));
      if (!box || !truthy_(box.is_active)) throw err_('VALIDATION', 'صندوق دفع غير صالح');
      var amt = num_(pm.amount);
      if (!(amt > 0)) return;
      cashTotal = round_(cashTotal + amt, 10);
      jl.push({ account_id: box.gl_account_id, debit: 0, credit: amt, currency: ccy, fx_rate: fx, cash_account_id: box.id, memo: 'دفع نقدي للمورد' });
    });
    var creditPortion = round_(total - cashTotal, 10);
    if (creditPortion < -0.0001) throw err_('VALIDATION', 'المدفوع أكبر من الإجمالي');
    if (creditPortion > 0.0001) {
      jl.push({ account_id: apAcc.id, debit: 0, credit: creditPortion, currency: ccy, fx_rate: fx, party_type: 'supplier', party_id: sup.id, memo: 'آجل — ' + sup.name });
    }

    var jres = JOURNAL.create({ date: date, memo: 'فاتورة شراء — ' + sup.name, source_type: 'invoice', source_id: pid, lines: jl, post: true }, ctx);

    var inv = {
      id: pid, invoice_no: seqNo_('INV-P', 'INV-P', date), doc_class: 'purchase',
      date: date, party_type: 'supplier', party_id: sup.id, sale_type: '',
      currency: ccy, fx_rate: fx, subtotal: total, discount_total: 0, total: total,
      paid_total: cashTotal, status: creditPortion_status_(creditPortion),
      due_date: str_(p.due_date || addDays_(date, num_(sup.payment_terms_days) || 30)),
      price_level: '', shift_id: '', created_by: ctx.user_id, device_id: '',
      client_op_id: str_(p.client_op_id || ''), original_invoice_id: '', return_reason: '',
      journal_id: jres.entry.id, cogs_base: cogs, posted_at: nowISO_(), version: 1
    };
    DB.insert('invoices', inv, ctx);
    lines.forEach(function (l, i2) {
      DB.insert('invoice_lines', {
        id: uuid_(), invoice_id: pid, item_id: l.item_id, unit_id: l.unit_id,
        qty: l.qty, qty_base: l.qty_base, unit_price: l.unit_cost,
        discount_pct: 0, discount_amount: 0, line_total: l.line_total,
        cost_base_total: round_(l.qty_base * l.unit_cost * fx, bd_()), move_ids: [], original_line_id: ''
      }, ctx);
    });
    if (creditPortion > 0.0001) {
      DB.insert('payment_schedules', {
        id: uuid_(), invoice_id: pid, seq: 1, due_date: inv.due_date,
        amount: creditPortion, currency: ccy, status: 'open'
      }, ctx);
      PARTIES.adjustBalance('supplier', sup.id, ccy, creditPortion, ctx);
    }
    writeAudit_(ctx, 'invoice.purchase', 'invoices', pid, null,
      { no: inv.invoice_no, total: total, currency: ccy, fx: fx, credit: creditPortion }, '');
    return { invoice: inv, lines: lines, journal_id: jres.entry.id };
  }

  function creditPortion_status_(credit) { return credit > 0.0001 ? 'posted' : 'paid'; }

  /* ================= مردود الشراء ================= */
  function createPurchaseReturn(p, ctx) {
    var date = isValidDateStr_(p.date) ? str_(p.date) : todayISO_();
    PERIODS.assertDateOpen(date);
    var orig = DB.byId('invoices', str_(p.original_invoice_id));
    if (!orig || str_(orig.doc_class) !== 'purchase' || str_(orig.status) === 'void')
      throw err_('VALIDATION', 'فاتورة الشراء الأصلية غير صالحة');
    if (!str_(p.reason)) throw err_('VALIDATION', 'سبب المردود إلزامي');
    var origLines = DB.find('invoice_lines', function (l) { return str_(l.invoice_id) === str_(orig.id); });
    var apAcc = accByCode_('2111'), invAcc = accByCode_('1141');
    var retId = uuid_(), jl = [], returnTotal = 0;

    (p.lines || []).forEach(function (rl) {
      var ol = null;
      origLines.forEach(function (x) { if (str_(x.id) === str_(rl.invoice_line_id)) ol = x; });
      if (!ol) throw err_('VALIDATION', 'سطر أصلي غير موجود');
      var q = num_(rl.qty_return);
      if (!(q > 0) || q > num_(ol.qty) + 0.0001) throw err_('VALIDATION', 'كمية مردودة غير صالحة');
      var qBase = round_(q * num_(ol.qty_base) / num_(ol.qty), 4);
      var amt = round_(q * num_(ol.unit_price), 10);
      returnTotal = round_(returnTotal + amt, 10);
      var unitCost = num_(ol.qty_base) > 0 ? num_(ol.cost_base_total) / num_(ol.qty_base) : 0;
      INVENTORY.moveOut(ol.item_id, INVENTORY.DEFAULT_WH, qBase, 'purchase_return', retId, ol.id, ctx, { allowNegative: false });
      var val = round_(unitCost * qBase, bd_());
      jl.push({ account_id: apAcc.id, debit: amt, credit: 0, currency: orig.currency, fx_rate: num_(orig.fx_rate), party_type: 'supplier', party_id: orig.party_id, memo: 'مردود مشتريات' });
      jl.push({ account_id: invAcc.id, debit: 0, credit: val, currency: SETTINGS.baseCurrency(), fx_rate: 1, memo: 'خروج مخزون بتكلفة الأصل' });
    });
    if (!(returnTotal > 0)) throw err_('VALIDATION', 'لا كميات صالحة');
    var jres = JOURNAL.create({ date: date, memo: 'مردود شراء من ' + orig.invoice_no + ' — ' + str_(p.reason), source_type: 'invoice', source_id: retId, lines: jl, post: true }, ctx);

    var inv = {
      id: retId, invoice_no: seqNo_('INV-PR', 'INV-PR', date), doc_class: 'purchase_return',
      date: date, party_type: 'supplier', party_id: orig.party_id, sale_type: '',
      currency: orig.currency, fx_rate: orig.fx_rate, subtotal: returnTotal, discount_total: 0,
      total: returnTotal, paid_total: 0, status: 'posted', due_date: '', price_level: '',
      shift_id: '', created_by: ctx.user_id, device_id: '', client_op_id: '',
      original_invoice_id: orig.id, return_reason: str_(p.reason),
      journal_id: jres.entry.id, cogs_base: 0, posted_at: nowISO_(), version: 1
    };
    DB.insert('invoices', inv, ctx);
    PARTIES.adjustBalance('supplier', orig.party_id, orig.currency, -returnTotal, ctx);
    writeAudit_(ctx, 'invoice.purchase_return', 'invoices', retId, null, { original: orig.invoice_no, total: returnTotal }, str_(p.reason));
    return { invoice: inv, journal_id: jres.entry.id };
  }

  /* ================= إلغاء فاتورة بيع غير محصلة ================= */
  function voidSale(id, reason, ctx) {
    if (!str_(reason)) throw err_('VALIDATION', 'سبب الإلغاء إلزامي');
    var inv = DB.byId('invoices', str_(id));
    if (!inv || str_(inv.doc_class) !== 'sales') throw err_('VALIDATION', 'فاتورة بيع غير موجودة');
    if (str_(inv.status) === 'void') throw err_('VALIDATION', 'ملغاة مسبقًا');
    if (str_(inv.status) === 'draft') {
      DB.update('invoices', id, { status: 'void' }, ctx);
      writeAudit_(ctx, 'invoice.void_draft', 'invoices', id, null, { status: 'void' }, reason);
      return { voided: true, mode: 'draft' };
    }
    if (num_(inv.paid_total) > 0.0001) {
      throw err_('VALIDATION', 'الفاتورة عليها تحصيل — استخدم المرتجع والسندات بدل الإلغاء');
    }
    // إرجاع كامل المخزون وعكس الإيراد والذمم
    var lines = DB.find('invoice_lines', function (l) { return str_(l.invoice_id) === str_(id); });
    var pl = lines.map(function (l) {
      return { invoice_line_id: l.id, qty_return: num_(l.qty) };
    });
    createSaleReturn({
      original_invoice_id: id, lines: pl, restock: true, refund_method: 'credit_note',
      reason: 'إلغاء فاتورة: ' + str_(reason), date: todayISO_()
    }, ctx);
    DB.update('invoices', id, { status: 'void' }, ctx);
    DB.find('payment_schedules', function (s) { return str_(s.invoice_id) === str_(id) && str_(s.status) !== 'paid'; })
      .forEach(function (s) { DB.update('payment_schedules', s.id, { status: 'cancelled' }, ctx); });
    writeAudit_(ctx, 'invoice.void', 'invoices', id, { status: inv.status }, { status: 'void' }, reason);
    return { voided: true, mode: 'posted_via_return' };
  }

  /* ================= القراءة ================= */
  function list(p) {
    var from = str_(p.from), to = str_(p.to);
    return DB.find('invoices', function (i) {
      if (str_(p.doc_class) && str_(i.doc_class) !== str_(p.doc_class)) return false;
      if (from && str_(i.date) < from) return false;
      if (to && str_(i.date) > to) return false;
      if (str_(p.party_id) && str_(i.party_id) !== str_(p.party_id)) return false;
      if (str_(p.status) && str_(i.status) !== str_(p.status)) return false;
      return true;
    }).slice(-300).reverse().map(function (i) {
      var party = i.party_type === 'customer' ? DB.byId('customers', i.party_id) : DB.byId('suppliers', i.party_id);
      return {
        id: i.id, invoice_no: i.invoice_no, doc_class: i.doc_class, date: i.date,
        party: party ? party.name : '', sale_type: i.sale_type,
        currency: i.currency, fx_rate: i.fx_rate, total: i.total, paid_total: i.paid_total,
        status: i.status, due_date: i.due_date, return_reason: i.return_reason,
        original_invoice_id: i.original_invoice_id
      };
    });
  }

  function get(id) {
    var i = DB.byId('invoices', str_(id));
    if (!i) throw err_('NOT_FOUND', 'فاتورة غير موجودة');
    var party = i.party_type === 'customer' ? DB.byId('customers', i.party_id) : DB.byId('suppliers', i.party_id);
    var itemMap = {};
    DB.readAll('items').forEach(function (it) { itemMap[it.id] = it; });
    var lines = DB.find('invoice_lines', function (l) { return str_(l.invoice_id) === str_(i.id); });
    var schedules = DB.find('payment_schedules', function (s) { return str_(s.invoice_id) === str_(i.id); });
    return {
      invoice: {
        id: i.id, invoice_no: i.invoice_no, doc_class: i.doc_class, date: i.date,
        party: party ? party.name : '', party_id: i.party_id, sale_type: i.sale_type,
        currency: i.currency, fx_rate: i.fx_rate, subtotal: i.subtotal,
        discount_total: i.discount_total, total: i.total, paid_total: i.paid_total,
        status: i.status, due_date: i.due_date, return_reason: i.return_reason,
        original_invoice_id: i.original_invoice_id, journal_id: i.journal_id, cogs_base: i.cogs_base
      },
      lines: lines.map(function (l) {
        var it = itemMap[l.item_id];
        return {
          id: l.id, item: it ? it.name_ar : l.item_id, item_id: l.item_id, unit_id: l.unit_id,
          qty: l.qty, qty_base: l.qty_base, unit_price: l.unit_price,
          discount_amount: l.discount_amount, line_total: l.line_total,
          cost_base_total: l.cost_base_total, original_line_id: l.original_line_id
        };
      }),
      schedules: schedules.map(function (s) {
        return { seq: s.seq, due_date: s.due_date, amount: s.amount, currency: s.currency, status: s.status };
      })
    };
  }

  return {
    createSale: createSale, createSaleReturn: createSaleReturn,
    createPurchase: createPurchase, createPurchaseReturn: createPurchaseReturn,
    voidSale: voidSale, list: list, get: get, recalcStatus: recalcStatus_
  };
})();

// ═══════════════════ payments.gs ═══════════════════

/** ============================================================
 * payments.gs — السندات: قبض من العملاء وصرف للموردين.
 * - التسوية بالفواتير عبر allocations (بمبلغ عملة الفاتورة) مع فرق الصرف المحقق تلقائيًا (T05/T06).
 * - قاعدة الفرق المحقق = المبلغ المُسوّى بسعر اليوم − قيمته المحجوزة بسعر الفاتورة.
 * - الباقي غير المُسوّى = دفعة على الحساب (بأبعاد الطرف).
 * - لا صرف خارجي من الإشعارات هنا (المحافظ M5)؛ method=wallet مرفوض في هذه المرحلة.
 * ============================================================ */

var PAYMENTS = (function () {

  function bd_() { return JOURNAL.baseDecimals(); }
  function accByCode_(code) {
    var a = ACCOUNTS.byCode(code);
    if (!a) throw err_('CONFIG', 'حساب مفقود: ' + code);
    return a;
  }

  /**
   * p = { class:'receipt'|'payment', date, party_id, method:'cash'|'bank'|'other',
   *       cash_account_id, currency, fx_rate?, amount, note?,
   *       allocations:[{invoice_id, amount}] }  — amounts بعملة الفاتورة
   */
  function create(p, ctx) {
    /* ملاحظة: القفل يمسكه Router (المسار idem) — لا قفل متداخل هنا */
    {
      var date = isValidDateStr_(p.date) ? str_(p.date) : todayISO_();
      PERIODS.assertDateOpen(date);
      var klass = str_(p.class) === 'payment' ? 'payment' : 'receipt';
      var partyType = klass === 'receipt' ? 'customer' : 'supplier';
      var party = DB.byId(partyType === 'customer' ? 'customers' : 'suppliers', str_(p.party_id));
      if (!party || !truthy_(party.is_active)) throw err_('VALIDATION', 'الطرف غير موجود أو موقوف');

      var method = str_(p.method || 'cash');
      var box = DB.byId('cash_accounts', str_(p.cash_account_id));
      if (!box || !truthy_(box.is_active)) throw err_('VALIDATION', 'اختر صندوقًا/حسابًا صالحًا');

      var payCcy = str_(p.currency) || str_(box.currency) || SETTINGS.baseCurrency();
      if (str_(box.currency) !== payCcy) throw err_('VALIDATION', 'الصندوق ' + box.name + ' يعمل بعملة ' + box.currency + ' — السند بعملة ' + payCcy + ': استخدم صندوقًا بنفس العملة (أو رحّل تحويلًا أولًا)');
      var payFx = p.fx_rate !== undefined && str_(p.fx_rate) !== '' ? num_(p.fx_rate) : num_(FX.getRateOrThrow(date, payCcy).rate_to_base);
      var amount = num_(p.amount);
      if (!(amount > 0)) throw err_('VALIDATION', 'المبلغ يجب أن يكون موجبًا');
      var cashBase = round_(amount * payFx, bd_());

      var arAcc = accByCode_('1131'), apAcc = accByCode_('2111');
      var fxGainAcc = accByCode_('4401'), fxLossAcc = accByCode_('5401');
      var partyAcc = klass === 'receipt' ? arAcc : apAcc;

      var jl = [];
      if (klass === 'receipt') {
        jl.push({ account_id: box.gl_account_id, debit: amount, credit: 0, currency: payCcy, fx_rate: payFx, cash_account_id: box.id, memo: 'قبض' });
      } else {
        jl.push({ account_id: box.gl_account_id, debit: 0, credit: amount, currency: payCcy, fx_rate: payFx, cash_account_id: box.id, memo: 'صرف' });
      }

      var allocatedInvoiceCcy = 0;   // مجموع المُسوّى بعملة الفاتورة (لتحديث الفاتورة)
      var settledBase = 0;           // مجموع قيمة المُسوّى بسعر اليوم
      var allocatedBase = 0;         // مجموع المحجوز بسعر الفاتورة
      var invoiceCcySet = null;

      (p.allocations || []).forEach(function (al) {
        var inv = DB.byId('invoices', str_(al.invoice_id));
        if (!inv || str_(inv.status) === 'void' || str_(inv.status) === 'draft')
          throw err_('VALIDATION', 'فاتورة غير صالحة للتسوية: ' + str_(al.invoice_id));
        var invCcy = str_(inv.currency);
        var invFx = num_(inv.fx_rate);
        if (invoiceCcySet === null) invoiceCcySet = invCcy;
        var allocAmt = num_(al.amount);
        if (!(allocAmt > 0)) return;
        // لا تجاوز للمتبقي على الفاتورة
        var remaining = round_(num_(inv.total) - num_(inv.paid_total), 10);
        if (allocAmt > remaining + 0.0001) throw err_('VALIDATION', 'التسوية تتجاوز المتبقي على ' + inv.invoice_no + ' (المتبقي ' + remaining + ' ' + invCcy + ')');
        // قيمة المبلغ المُسوّى بسعر اليوم (عملة الفاتورة)
        var curRate = num_(FX.getRateOrThrow(date, invCcy).rate_to_base);
        var sBase = round_(allocAmt * curRate, bd_());
        var bookedBase = round_(allocAmt * invFx, bd_());
        settledBase = round_(settledBase + sBase, bd_());
        allocatedBase = round_(allocatedBase + bookedBase, bd_());
        allocatedInvoiceCcy = round_(allocatedInvoiceCcy + allocAmt, 10);
        // سطر الذمم بقيمة المحجوزة (عملة الفاتورة وسعرها)
        if (klass === 'receipt') {
          jl.push({ account_id: arAcc.id, debit: 0, credit: allocAmt, currency: invCcy, fx_rate: invFx, party_type: 'customer', party_id: party.id, memo: 'تسوية ' + inv.invoice_no });
        } else {
          jl.push({ account_id: apAcc.id, debit: allocAmt, credit: 0, currency: invCcy, fx_rate: invFx, party_type: 'supplier', party_id: party.id, memo: 'تسوية ' + inv.invoice_no });
        }
        // فرق الصرف المحقق لهذه التسوية — الاتجاه يعكس نوع السند:
        // قبض: سُدّد بأكثر من قيمة الذمم → ربح. صرف: دُفع بأكثر من قيمة المستحق → خسارة.
        var diff = round_(sBase - bookedBase, bd_());
        if (klass === 'payment') diff = -diff;
        if (diff > 0) jl.push({ account_id: fxGainAcc.id, debit: 0, credit: diff, currency: SETTINGS.baseCurrency(), fx_rate: 1, memo: 'ربح فرق صرف محقق — ' + inv.invoice_no });
        else if (diff < 0) jl.push({ account_id: fxLossAcc.id, debit: -diff, credit: 0, currency: SETTINGS.baseCurrency(), fx_rate: 1, memo: 'خسارة فرق صرف محقق — ' + inv.invoice_no });

        // تحديث الفاتورة وجدولتها
        DB.update('invoices', inv.id, { paid_total: round_(num_(inv.paid_total) + allocAmt, 10) }, ctx);
        INVOICES.recalcStatus(DB.byId('invoices', inv.id));
        reduceSchedules_(inv.id, allocAmt);
      });

      // الباقي على الحساب (بعملة الدفع)
      var remainderBase = round_(cashBase - settledBase, bd_());
      if (remainderBase < -0.01) throw err_('VALIDATION', 'التسويات تتجاوز قيمة السند');
      var remCcyAmt = 0;
      if (remainderBase > 0.0001) {
        remCcyAmt = round_(amount - round_(settledBase / payFx, 10), 10);
        if (klass === 'receipt') {
          jl.push({ account_id: arAcc.id, debit: 0, credit: remCcyAmt, currency: payCcy, fx_rate: payFx, party_type: 'customer', party_id: party.id, memo: 'دفعة على الحساب' });
        } else {
          jl.push({ account_id: apAcc.id, debit: remCcyAmt, credit: 0, currency: payCcy, fx_rate: payFx, party_type: 'supplier', party_id: party.id, memo: 'دفعة على الحساب' });
        }
      }

      var seq = DB.nextSeq(klass === 'receipt' ? 'PAY-R' : 'PAY-P', ymOf_(date).year);
      var payId = uuid_();
      var row = {
        id: payId, payment_no: (klass === 'receipt' ? 'PAY-R' : 'PAY-P') + '-' + ymOf_(date).year + '-' + pad_(seq, 4),
        date: date, class: klass, party_type: partyType, party_id: party.id,
        method: method, cash_account_id: box.id, currency: payCcy, fx_rate: payFx,
        amount: amount, allocated_total: allocatedInvoiceCcy, unallocated: remCcyAmt,
        wallet_notification_id: '', reference: str_(p.reference || ''), note: str_(p.note || ''),
        status: 'posted', journal_id: '', created_by: ctx.user_id, shift_id: '', client_op_id: str_(p.client_op_id || '')
      };
      var jres = JOURNAL.create({
        date: date, memo: (klass === 'receipt' ? 'سند قبض من ' : 'سند صرف إلى ') + party.name,
        source_type: 'payment', source_id: payId, lines: jl, post: true
      }, ctx);
      row.journal_id = jres.entry.id;
      DB.insert('payments', row, ctx);

      // أرصدة الطرف
      if (allocatedInvoiceCcy > 0 && invoiceCcySet) {
        PARTIES.adjustBalance(partyType, party.id, invoiceCcySet, klass === 'receipt' ? -allocatedInvoiceCcy : allocatedInvoiceCcy, ctx);
      }
      if (remCcyAmt > 0) {
        PARTIES.adjustBalance(partyType, party.id, payCcy, klass === 'receipt' ? -remCcyAmt : remCcyAmt, ctx);
      }
      if (partyType === 'customer') PARTIES.evaluateCredit(party.id, ctx, 'بعد سند ' + row.payment_no);

      writeAudit_(ctx, 'payments.' + klass, 'payments', payId, null,
        { no: row.payment_no, amount: amount, ccy: payCcy, fx: payFx, allocated: allocatedInvoiceCcy, remainder: remCcyAmt }, str_(p.note || ''));
      return { payment: row, journal_id: jres.entry.id, realized_fx_note: allocatedBase !== settledBase ? 'قيد فرق صرف محقق ضمن القيد' : '' };
    }
  }

  /** المبلغ المستهلك من السند بعملة الدفع = قيمة المُسوّى بسعر اليوم ÷ سعر عملة الدفع */

  function reduceSchedules_(invoiceId, amount) {
    var rows = DB.find('payment_schedules', function (s) {
      return str_(s.invoice_id) === str_(invoiceId) && (str_(s.status) === 'open' || str_(s.status) === 'overdue');
    });
    rows.sort(function (a, b) { return str_(a.due_date).localeCompare(str_(b.due_date)); });
    var left = amount;
    rows.forEach(function (s) {
      if (left <= 0.0001) return;
      var amt = num_(s.amount);
      var take = Math.min(amt, left);
      var remain = round_(amt - take, 10);
      DB.update('payment_schedules', s.id, { amount: remain, status: remain <= 0.0001 ? 'paid' : 'open' }, null);
      left = round_(left - take, 10);
    });
  }

  function list(p) {
    return DB.find('payments', function (r) {
      if (str_(p.class) && str_(r.class) !== str_(p.class)) return false;
      if (str_(p.party_id) && str_(r.party_id) !== str_(p.party_id)) return false;
      return true;
    }).slice(-300).reverse().map(function (r) {
      var party = DB.byId(r.party_type === 'customer' ? 'customers' : 'suppliers', r.party_id);
      var box = DB.byId('cash_accounts', r.cash_account_id);
      return {
        id: r.id, payment_no: r.payment_no, class: r.class, date: r.date,
        party: party ? party.name : '', method: r.method,
        cash_account: box ? box.name : '', currency: r.currency, fx_rate: r.fx_rate,
        amount: r.amount, allocated_total: r.allocated_total, unallocated: r.unallocated,
        status: r.status, journal_id: r.journal_id
      };
    });
  }

  function get(id) {
    var r = DB.byId('payments', str_(id));
    if (!r) throw err_('NOT_FOUND', 'سند غير موجود');
    var party = DB.byId(r.party_type === 'customer' ? 'customers' : 'suppliers', r.party_id);
    return {
      payment: {
        id: r.id, payment_no: r.payment_no, class: r.class, date: r.date,
        party: party ? party.name : r.party_id, method: r.method, currency: r.currency,
        fx_rate: r.fx_rate, amount: r.amount, allocated_total: r.allocated_total,
        unallocated: r.unallocated, status: r.status, journal_id: r.journal_id, note: r.note
      },
      // التسويات تُستنتج من قيود السند (سطور الطرف المرتبطة بنفس entry)
      journal_id: r.journal_id
    };
  }

  return { create: create, list: list, get: get };
})();

// ═══════════════════ reports.gs ═══════════════════

/** ============================================================
 * reports.gs — تقارير M3 السريعة: مبيعات يومية، أرصدة الصناديق، تنبيهات مخزون
 * (التقارير الكاملة المالية تأتي في M4)
 * ============================================================ */

var REPORTS = (function () {

  /** ملخص مبيعات: لكل يوم/نوع بيع/عملة: عدد الفواتير والإجمالي والتحصيل النقدي والآجل */
  function salesDaily(p) {
    var from = str_(p.from), to = str_(p.to || p.from);
    var agg = {};
    DB.find('invoices', function (i) {
      if (str_(i.doc_class) !== 'sales') return false;
      if (str_(i.status) === 'draft' || str_(i.status) === 'void') return false;
      var d = str_(i.date);
      if (from && d < from) return false;
      if (to && d > to) return false;
      return true;
    }).forEach(function (i) {
      var k = str_(i.date) + '|' + str_(i.sale_type) + '|' + str_(i.currency);
      if (!agg[k]) agg[k] = { date: str_(i.date), sale_type: str_(i.sale_type), currency: str_(i.currency), count: 0, total: 0, cash: 0, credit: 0 };
      agg[k].count++;
      agg[k].total = round_(agg[k].total + num_(i.total), 10);
      agg[k].cash = round_(agg[k].cash + Math.min(num_(i.paid_total), num_(i.total)), 10);
      agg[k].credit = round_(agg[k].credit + Math.max(0, num_(i.total) - num_(i.paid_total)), 10);
    });
    var rows = Object.keys(agg).map(function (k) { return agg[k]; });
    rows.sort(function (a, b) { return str_(b.date).localeCompare(str_(a.date)); });
    return { from: from, to: to, rows: rows };
  }

  /** أرصدة الصناديق بكل عملة (من حسابات الدفتر المرتبطة) */
  function cashBalances() {
    var out = [];
    DB.readAll('cash_accounts').forEach(function (box) {
      if (!truthy_(box.is_active)) return;
      var bal = 0;
      DB.find('journal_lines', function (l) { return str_(l.account_id) === str_(box.gl_account_id); })
        .forEach(function (l) { bal += num_(l.debit_base) - num_(l.credit_base); });
      out.push({ id: box.id, code: box.code, name: box.name, type: box.type, currency: box.currency, balance_base: bal });
    });
    return out;
  }

  /** لقطة بيانات نقاط البيع: أصناف بأسعارها ووحداتها وتوفرها + العملاء + الصناديق */
  function posSnapshot() {
    INVENTORY.ensureDefaults();
    var wh = INVENTORY.DEFAULT_WH;
    var unitMap = {};
    DB.readAll('units').forEach(function (u) { unitMap[u.id] = u; });
    var stockMap = {};
    DB.find('item_stock', function (s) { return str_(s.warehouse_id) === wh; })
      .forEach(function (s) { stockMap[str_(s.item_id)] = { qty: num_(s.qty_base), avg: num_(s.avg_cost_base) }; });

    var items = DB.find('items', function (i) { return truthy_(i.is_active); }).map(function (it) {
      var units = DB.find('item_units', function (x) { return str_(x.item_id) === str_(it.id); }).map(function (x) {
        var u = unitMap[x.unit_id] || {};
        var prices = {};
        DB.find('prices', function (pr) {
          return str_(pr.item_id) === str_(it.id) && str_(pr.unit_id) === str_(x.unit_id);
        }).forEach(function (pr) { prices[str_(pr.price_level) + '_' + str_(pr.currency_code)] = num_(pr.price); });
        return {
          unit_id: x.unit_id, unit_name: str_(u.name_ar), conversion: num_(x.conversion_to_base),
          barcode: str_(x.barcode), is_default_sale: truthy_(x.is_default_sale), prices: prices
        };
      });
      var st = stockMap[str_(it.id)] || { qty: 0, avg: 0 };
      return {
        id: it.id, sku: it.sku, name_ar: it.name_ar, category_id: str_(it.category_id),
        base_unit_id: it.base_unit_id, units: units,
        qty_base: st.qty, avg_cost_base: st.avg,
        under_reorder: num_(it.reorder_point_base) > 0 && st.qty < num_(it.reorder_point_base)
      };
    });
    var customers = DB.find('customers', function (c) { return truthy_(c.is_active); }).map(function (c) {
      var balances = {};
      DB.find('party_balances', function (b) { return b.party_type === 'customer' && str_(b.party_id) === str_(c.id) && num_(b.balance) !== 0; })
        .forEach(function (b) { balances[str_(b.currency_code)] = num_(b.balance); });
      return {
        id: c.id, code: c.code, name: c.name, type: c.type, price_level: c.price_level,
        credit_limit: c.credit_limit || {}, credit_days: num_(c.credit_days),
        credit_blocked: truthy_(c.credit_blocked), blocked_reason: c.blocked_reason,
        balances: balances
      };
    });
    var boxes = DB.find('cash_accounts', function (b) { return truthy_(b.is_active); }).map(function (b) {
      return { id: b.id, name: b.name, type: b.type, currency: str_(b.currency) };
    });
    var wallets = DB.find('wallets', function (w) { return str_(w.status) === 'active' || str_(w.status) === 'limited'; })
      .map(function (w) {
        var box = DB.byId('cash_accounts', w.gl_cash_account_id);
        return {
          id: w.id, name: w.name, status: w.status,
          cash_account_id: w.gl_cash_account_id,
          currency: box ? str_(box.currency) : '',
          supported_currencies: w.supported_currencies,
          per_txn_limit: w.per_txn_limit, daily_limit: w.daily_limit, fees: w.fees
        };
      });
    return { warehouse: wh, items: items, customers: customers, cash_accounts: boxes, wallets: wallets };
  }

  return { salesDaily: salesDaily, cashBalances: cashBalances, posSnapshot: posSnapshot };
})();

/* ————— الصناديق والبنوك والمحافظ (سجلات — لا أسماء ثابتة في الكود) ————— */

var CASH = (function () {
  function list() { return DB.readAll('cash_accounts'); }

  /** إنشاء صندوق/بنك مرتبط بحساب دفتر موجود (بالكود أو المعرّف) */
  function create(p, ctx) {
    var code = str_(p.code).trim();
    var name = str_(p.name).trim();
    if (!code || !name) throw err_('VALIDATION', 'كود واسم الصندوق مطلوبان');
    if (DB.find('cash_accounts', function (x) { return str_(x.code) === code; }).length)
      throw err_('VALIDATION', 'كود الصندوق مستخدم مسبقًا');
    var cur = DB.find('currencies', function (c) { return str_(c.code) === str_(p.currency) && truthy_(c.is_active); });
    if (!cur.length) throw err_('VALIDATION', 'عملة غير صالحة');
    var gl = null;
    if (str_(p.gl_account_id)) gl = DB.byId('accounts', str_(p.gl_account_id));
    else if (str_(p.gl_account_code)) gl = ACCOUNTS.byCode(str_(p.gl_account_code));
    if (!gl || !truthy_(gl.is_leaf)) throw err_('VALIDATION', 'حساب الدفتر غير موجود أو ليس ورقيًا (مثال: 1101/1102/1103)');
    var row = {
      id: uuid_(), code: code, name: name, type: str_(p.type || 'cash'),
      wallet_id: '', currency: str_(p.currency), gl_account_id: gl.id, is_active: true
    };
    DB.insert('cash_accounts', row, ctx);
    writeAudit_(ctx, 'cash.account_create', 'cash_accounts', row.id, null, row, str_(p.reason || ''));
    return row;
  }

  /** أرشفة — يشترط عدم وجود قيود على حسابه (فحص عبر تحويلات لاحقًا؛ الآن بالارتباط فقط) */
  function archive(id, reason, ctx) {
    var box = DB.byId('cash_accounts', str_(id));
    if (!box) throw err_('NOT_FOUND', 'صندوق غير موجود');
    var used = DB.find('journal_lines', function (l) { return str_(l.cash_account_id) === str_(id); });
    if (used.length) throw err_('VALIDATION', 'الصندوق له سندات سابقة — لا حذف، أرشفة معطلة للحفاظ على الارتباط');
    DB.update('cash_accounts', id, { is_active: false }, ctx);
    writeAudit_(ctx, 'cash.account_archive', 'cash_accounts', id, null, { is_active: false }, str_(reason || ''));
    return true;
  }

  return { list: list, create: create, archive: archive };
})();

// ═══════════════════ fxreval.gs ═══════════════════

/** ============================================================
 * fxreval.gs — تقييم فروقات العملة غير المحققة (T15)
 * يعيد قيمة الحسابات النقدية الماركة بعلم is_monetary_fx (صناديق/بنوك/محافظ + الذمم)
 * بسعر الإقفال: الفرق يقفل في 4402/5402، وقيد التقييم السابق يُعكس آليًا قبل القيد الجديد
 * حتى لا تتراكم الفروقات في كل تشغيل. سياسة المعكوس قابلة للإيقاف من الإعدادات.
 * ============================================================ */

var REVAL = (function () {

  function bd_() { return JOURNAL.baseDecimals(); }

  /** لكل حساب نقدي: صافي كل عملة أصلية + الرصيد المحجوز الكلي (شامل سطور تقييم سابقة) */
  function monetaryBalances(date) {
    var accs = DB.find('accounts', function (a) { return truthy_(a.is_monetary_fx) && truthy_(a.is_active); });
    var accIds = {};
    accs.forEach(function (a) { accIds[str_(a.id)] = a; });
    var entryDate = {};
    DB.find('journal_entries', function (e) { return str_(e.status) === 'posted' && str_(e.date) <= str_(date); })
      .forEach(function (e) { entryDate[str_(e.id)] = str_(e.date); });
    var agg = {};
    DB.readAll('journal_lines').forEach(function (l) {
      var acc = accIds[str_(l.account_id)];
      if (!acc) return;
      var d = entryDate[str_(l.entry_id)];
      if (!d) return;
      var k = str_(acc.id);
      if (!agg[k]) agg[k] = { account_id: acc.id, code: acc.code, name_ar: acc.name_ar, by_ccy: {}, booked_base: 0 };
      agg[k].booked_base = round_(agg[k].booked_base + num_(l.debit_base) - num_(l.credit_base), bd_());
      var ccy = str_(l.currency);
      if (ccy === SETTINGS.baseCurrency()) return; // سطور التسوية بالأساس لا تدخل صافي العملات
      agg[k].by_ccy[ccy] = round_((agg[k].by_ccy[ccy] || 0) + num_(l.debit) - num_(l.credit), 10);
    });
    return Object.keys(agg).map(function (k) { return agg[k]; });
  }

  /**
   * تشغيل التقييم (طريقة تراكمية): الهدف = Σ صافي كل عملة × سعر التاريخ،
   * والفرق = الهدف − الرصيد المحجوز الحالي (شامل تقييمات سابقة) — بلا حاجة لعكس سابق.
   * الفروق تقفل في 4402/5402 بسطر موازنة واحد لكل قيد.
   */
  function run(p, ctx) {
    return DB.withLock(function () {
      var date = isValidDateStr_(p && p.date) ? str_(p.date) : todayISO_();
      PERIODS.assertDateOpen(date);
      var balances = monetaryBalances(date);
      var details = [], jl = [];
      var gainAcc = ACCOUNTS.byCode('4402'), lossAcc = ACCOUNTS.byCode('5402');
      if (!gainAcc || !lossAcc) throw err_('CONFIG', 'حسابات فروق التقييم 4402/5402 غير موجودة');

      balances.forEach(function (b) {
        var target = 0;
        Object.keys(b.by_ccy).forEach(function (ccy) {
          if (Math.abs(b.by_ccy[ccy]) < 0.0001) return;
          var rate = num_(FX.getRateOrThrow(date, ccy).rate_to_base);
          target = round_(target + b.by_ccy[ccy] * rate, bd_());
        });
        var diff = round_(target - b.booked_base, bd_());
        if (diff === 0) return;
        details.push({ account: b.code, currencies: b.by_ccy, booked_base: b.booked_base, target: target, diff: diff });
        jl.push({ account_id: b.account_id, debit: diff > 0 ? diff : 0, credit: diff < 0 ? -diff : 0, currency: SETTINGS.baseCurrency(), fx_rate: 1, memo: 'تقييم ' + b.code + ' (تراكمي) — ' + date });
      });

      // سطر موازنة الربح/الخسارة غير المحققة
      var netDiff = round_(details.reduce(function (a, d) { return a + d.diff; }, 0), bd_());
      if (netDiff > 0) jl.push({ account_id: gainAcc.id, debit: 0, credit: netDiff, currency: SETTINGS.baseCurrency(), fx_rate: 1, memo: 'ربح فروق عملة غير محققة' });
      else if (netDiff < 0) jl.push({ account_id: lossAcc.id, debit: -netDiff, credit: 0, currency: SETTINGS.baseCurrency(), fx_rate: 1, memo: 'خسارة فروق عملة غير محققة' });

      var jid = '', detailsRows = details;
      if (jl.length >= 2) {
        var res = JOURNAL.create({
          date: date, memo: 'تقييم فروقات عملات غير محققة — ' + date,
          source_type: 'revaluation', source_id: '', lines: jl, post: true
        }, ctx);
        jid = res.entry.id;
        var row = {
          id: uuid_(), run_date: date, scope: 'monetary_accounts', period_id: PERIODS.ensureForDate(date).id,
          details: detailsRows, method: 'closing_rate_cumulative',
          rates_snapshot: FX.list(20).map(function (r) { return { date: r.date, ccy: r.currency_code, rate: r.rate_to_base }; }),
          journal_id: jid, created_by: ctx.user_id
        };
        DB.insert('fx_revaluations', row, ctx);
        writeAudit_(ctx, 'fx.reval', 'fx_revaluations', row.id, null, { diffs: detailsRows }, '');
      }

      return {
        revalued: detailsRows.length, reversal_entry: '', journal_id: jid,
        details: detailsRows,
        total_gain: round_(detailsRows.reduce(function (a, d) { return a + (d.diff > 0 ? d.diff : 0); }, 0), 2),
        total_loss: round_(detailsRows.reduce(function (a, d) { return a + (d.diff < 0 ? -d.diff : 0); }, 0), 2)
      };
    });
  }

  function list() {
    return DB.readAll('fx_revaluations').map(function (r) {
      return { id: r.id, run_date: r.run_date, journal_id: r.journal_id, details: r.details, created_by: r.created_by };
    });
  }

  return { run: run, list: list, monetaryBalances: monetaryBalances };
})();

// ═══════════════════ debts.gs ═══════════════════

/** ============================================================
 * debts.gs — الديون الهالكة: الحالات، المخصص (طرق قابلة للضبط)،
 * الإعدام (سبب إلزامي + مرفقات + اعتمادات)، والاسترداد بقيد عكسي.
 * كل النسب والشرائح من الإعدادات — لا قيم ثابتة في الكود.
 * ============================================================ */

var DEBTS = (function () {

  function bd_() { return JOURNAL.baseDecimals(); }
  function accByCode_(c) {
    var a = ACCOUNTS.byCode(c);
    if (!a) throw err_('CONFIG', 'حساب مفقود: ' + c);
    return a;
  }
  function bucketFor_(days) {
    var bands = SETTINGS.get('aging_bands', []);
    for (var i = 0; i < bands.length; i++) {
      if (days <= num_(bands[i].max_days)) {
        var lo = i === 0 ? 0 : num_(bands[i - 1].max_days);
        return { label: (lo + 1) + '-' + num_(bands[i].max_days), rate: num_(bands[i].rate), days: days };
      }
    }
    return { label: '+' + num_(bands[bands.length - 1].max_days), rate: num_(bands[bands.length - 1].rate), days: days };
  }

  /* ————— الحالات: توليد من الجداول المتأخرة ————— */
  function scanCases(ctx) {
    var today = todayISO_();
    var invMap = {};
    DB.find('invoices', function (i) {
      return i.doc_class === 'sales' && str_(i.status) !== 'draft' && str_(i.status) !== 'void';
    }).forEach(function (i) { invMap[str_(i.id)] = i; });
    var open = {};
    DB.find('payment_schedules', function (s) {
      var inv = invMap[str_(s.invoice_id)];
      if (!inv) return false;
      return (str_(s.status) === 'open' || str_(s.status) === 'overdue') && str_(s.due_date) < today;
    }).forEach(function (s) {
      var inv = invMap[str_(s.invoice_id)];
      var key = str_(inv.party_id) + '|' + str_(s.currency);
      if (!open[key]) open[key] = { party_id: inv.party_id, currency: s.currency, outstanding: 0, oldest: str_(s.due_date) };
      open[key].outstanding = round_(open[key].outstanding + num_(s.amount), 10);
      if (str_(s.due_date) < open[key].oldest) open[key].oldest = str_(s.due_date);
    });
    var created = 0, updated = 0;
    Object.keys(open).forEach(function (key) {
      var o = open[key];
      var days = Math.floor((Date.parse(today) - Date.parse(o.oldest)) / 86400000);
      var b = bucketFor_(days);
      var hit = DB.find('debt_cases', function (c) {
        return str_(c.party_id) === str_(o.party_id) && str_(c.currency) === str_(o.currency)
          && str_(c.status) !== 'written_off' && str_(c.status) !== 'closed';
      });
      if (hit.length) {
        DB.update('debt_cases', hit[0].id, {
          outstanding: o.outstanding, oldest_invoice_date: o.oldest,
          days_overdue: days, bucket: b.label
        }, ctx);
        updated++;
      } else {
        DB.insert('debt_cases', {
          id: uuid_(), case_no: 'DBT-' + pad_(DB.nextSeq('DBT', ymOf_(today).year), 4),
          party_type: 'customer', party_id: o.party_id, currency: o.currency,
          original_amount: o.outstanding, outstanding: o.outstanding,
          oldest_invoice_date: o.oldest, days_overdue: days, bucket: b.label,
          status: 'open', assigned_to: '', notes: '', opened_at: nowISO_()
        }, ctx);
        created++;
      }
    });
    writeAudit_(ctx, 'debts.cases_scan', 'debt_cases', '', null, { created: created, updated: updated }, '');
    return { created: created, updated: updated };
  }

  function casesList() {
    return DB.find('debt_cases', function (c) { return true; }).map(function (c) {
      var cust = DB.byId('customers', c.party_id);
      return {
        id: c.id, case_no: c.case_no, party: cust ? cust.name : str_(c.party_id),
        currency: c.currency, outstanding: c.outstanding,
        oldest_invoice_date: c.oldest_invoice_date, days_overdue: c.days_overdue,
        bucket: c.bucket, status: c.status, notes: c.notes, opened_at: c.opened_at
      };
    });
  }

  /* ————— تشغيل المخصص ————— */
  /**
   * p.method: 'percent' (p.rate) | 'aging' (شرائح الإعدادات على الذمم) | 'specific' (p.specific_cases)
   */
  function provisionRun(p, ctx) {
    return DB.withLock(function () {
      var date = todayISO_();
      PERIODS.assertDateOpen(date);
      var method = str_(p.method || SETTINGS.get('provision_default_method', 'aging'));
      var provAcc = accByCode_('1132'), expAcc = accByCode_('5501');
      var target = 0, base = { bands: [] };

      if (method === 'aging') {
        var ag = PARTIES.aging({ party_type: 'customer' });
        ag.rows.forEach(function (r) {
          var rate = num_(FX.getRateOrThrow(date, r.currency).rate_to_base);
          Object.keys(r.buckets).forEach(function (bLabel) {
            var band = SETTINGS.get('aging_bands', []).filter(function (x) { return bLabel.indexOf(String(num_(x.max_days))) >= 0; })[0];
            var bRate = band ? num_(band.rate) : 0;
            var amtCcy = num_(r.buckets[bLabel]);
            var amtBase = round_(amtCcy * rate, bd_());
            var prov = round_(amtBase * bRate, bd_());
            if (prov > 0) base.bands.push({ party: r.party_name, currency: r.currency, bucket: bLabel, amount_ccy: amtCcy, base: amtBase, rate: bRate, provision: prov });
            target = round_(target + prov, bd_());
          });
        });
      } else if (method === 'percent') {
        var ratePct = num_(p.rate);
        if (!(ratePct >= 0 && ratePct <= 100)) throw err_('VALIDATION', 'النسبة يجب أن تكون 0–100');
        var arAcc = accByCode_('1131');
        var rows = DB.find('journal_lines', function (l) { return str_(l.account_id) === str_(arAcc.id); });
        var netCcy = {}, netBase = 0;
        rows.forEach(function (l) {
          var ccy = str_(l.currency);
          netCcy[ccy] = round_((netCcy[ccy] || 0) + num_(l.debit) - num_(l.credit), 10);
          netBase = round_(netBase + num_(l.debit_base) - num_(l.credit_base), bd_());
        });
        target = round_(Math.max(0, netBase) * ratePct / 100, bd_());
        base.percent_of_ar = { rate: ratePct, ar_base: Math.max(0, netBase), per_currency: netCcy };
      } else if (method === 'specific') {
        (p.specific_cases || []).forEach(function (sp) {
          var c = DB.byId('debt_cases', str_(sp.case_id));
          if (!c) throw err_('VALIDATION', 'حالة غير موجودة: ' + sp.case_id);
          var rate = num_(FX.getRateOrThrow(date, c.currency).rate_to_base);
          var amt = round_(num_(sp.amount) * rate, bd_());
          target = round_(target + amt, bd_());
          base.bands.push({ case: c.case_no, amount_ccy: num_(sp.amount), base: amt, rate: rate, provision: amt });
        });
      } else {
        throw err_('VALIDATION', 'طريقة غير مدعومة: ' + method);
      }

      var previous = provisionBalance_();
      var adjustment = round_(target - previous, bd_());
      var jid = '';
      if (adjustment !== 0) {
        var jl = [];
        if (adjustment > 0) {
          jl.push({ account_id: expAcc.id, debit: adjustment, credit: 0, currency: SETTINGS.baseCurrency(), fx_rate: 1, memo: 'مخصص ديون بطرقة ' + method });
          jl.push({ account_id: provAcc.id, debit: 0, credit: adjustment, currency: SETTINGS.baseCurrency(), fx_rate: 1, memo: 'زيادة المخصص' });
        } else {
          jl.push({ account_id: provAcc.id, debit: -adjustment, credit: 0, currency: SETTINGS.baseCurrency(), fx_rate: 1, memo: 'تخفيض المخصص' });
          jl.push({ account_id: expAcc.id, debit: 0, credit: -adjustment, currency: SETTINGS.baseCurrency(), fx_rate: 1, memo: 'رد مصروف مخصص' });
        }
        var res = JOURNAL.create({ date: date, memo: 'تشغيل مخصص الديون المشكوك فيها (' + method + ')', source_type: 'provision', source_id: '', lines: jl, post: true }, ctx);
        jid = res.entry.id;
      }
      var row = {
        id: uuid_(), run_date: date, method: method,
        parameters: { rate: num_(p.rate), specific_cases: p.specific_cases || null },
        base_amounts: base, provision_amount: target,
        previous_balance: previous, adjustment: adjustment,
        journal_id: jid, created_by: ctx.user_id, status: adjustment !== 0 ? 'posted' : 'no_change'
      };
      DB.insert('bad_debt_provisions', row, ctx);
      writeAudit_(ctx, 'debts.provision_run', 'bad_debt_provisions', row.id, { previous: previous }, { target: target, adjustment: adjustment }, str_(p.reason || ''));
      return { provision: row, target: target, previous: previous, adjustment: adjustment, journal_id: jid };
    });
  }

  function provisionBalance_() {
    var acc = accByCode_('1132');
    var bal = 0;
    DB.find('journal_lines', function (l) { return str_(l.account_id) === str_(acc.id); })
      .forEach(function (l) { bal += num_(l.credit_base) - num_(l.debit_base); });
    return round_(Math.max(0, bal), bd_());
  }

  function provisionsList() {
    return DB.readAll('bad_debt_provisions').map(function (r) {
      return { id: r.id, run_date: r.run_date, method: r.method, provision_amount: r.provision_amount, previous_balance: r.previous_balance, adjustment: r.adjustment, journal_id: r.journal_id, status: r.status };
    });
  }

  /* ————— الإعدام ————— */
  function writeoffRequest(p, ctx) {
    var c = DB.byId('debt_cases', str_(p.debt_case_id));
    if (!c) throw err_('NOT_FOUND', 'حالة دين غير موجودة');
    if (str_(c.status) === 'written_off') throw err_('VALIDATION', 'الحالة معدومة مسبقًا');
    if (!str_(p.reason)) throw err_('VALIDATION', 'سبب الإعدام إلزامي');
    var amount = num_(p.amount) || num_(c.outstanding);
    if (!(amount > 0) || amount > num_(c.outstanding) + 0.0001) throw err_('VALIDATION', 'المبلغ يجب أن يكون بين صفر والمستحق على الحالة');
    var rate = num_(FX.getRateOrThrow(todayISO_(), c.currency).rate_to_base);
    var row = {
      id: uuid_(), writeoff_no: 'WO-' + pad_(DB.nextSeq('WO', ymOf_(todayISO_()).year), 4),
      debt_case_id: c.id, party_id: c.party_id, currency: c.currency, fx_rate: rate,
      amount: amount, amount_base: round_(amount * rate, bd_()),
      reason: str_(p.reason), attachments: p.attachment_ids || [],
      provision_available_base: provisionBalance_(), provision_used_base: 0, expense_base: 0,
      status: 'pending_approval', journal_id: '', requested_by: ctx.user_id, requested_at: nowISO_(), posted_at: ''
    };
    DB.insert('write_offs', row, ctx);
    var ap = APPROVALS.request({
      approval_type: 'writeoff', entity_type: 'write_offs', entity_id: row.id,
      payload: { writeoff_no: row.writeoff_no, amount: amount, currency: c.currency, amount_base: row.amount_base, reason: row.reason, attachments: row.attachments }
    }, ctx);
    writeAudit_(ctx, 'debts.writeoff_request', 'write_offs', row.id, null, { no: row.writeoff_no, amount: amount }, str_(p.reason));
    return { writeoff: row, approval_id: ap.id };
  }

  function writeoffsList() {
    return DB.find('write_offs', function () { return true; }).map(function (w) {
      var cust = DB.byId('customers', w.party_id);
      var c = DB.byId('debt_cases', w.debt_case_id);
      return {
        id: w.id, writeoff_no: w.writeoff_no, case_no: c ? c.case_no : '', party: cust ? cust.name : '',
        currency: w.currency, amount: w.amount, amount_base: w.amount_base, reason: w.reason,
        attachments: w.attachments, status: w.status, provision_used_base: w.provision_used_base,
        expense_base: w.expense_base, journal_id: w.journal_id, requested_at: w.requested_at
      };
    });
  }

  /** ترحيل الإعدام بعد اعتماد الموافقة: المخصص المتاح أولًا ثم مصروف الفرق (T17/T18) */
  function writeoffPost(p, ctx) {
    return DB.withLock(function () {
      var date = todayISO_();
      PERIODS.assertDateOpen(date);
      var w = DB.byId('write_offs', str_(p.writeoff_id));
      if (!w) throw err_('NOT_FOUND', 'طلب إعدام غير موجود');
      if (str_(w.status) === 'posted') throw err_('VALIDATION', 'مُرّحل مسبقًا');
      if (str_(w.status) === 'rejected') throw err_('VALIDATION', 'الطلب مرفوض');
      var approved = DB.find('approvals', function (a) {
        return str_(a.entity_type) === 'write_offs' && str_(a.entity_id) === str_(w.id) && str_(a.status) === 'approved';
      });
      if (!approved.length) throw err_('APPROVAL_REQUIRED', 'لم تُعتمد موافقة الإعدام بعد', { writeoff_id: w.id });

      var arAcc = accByCode_('1131'), provAcc = accByCode_('1132'), expAcc = accByCode_('5502');
      var bookedBase = partyArBase_(w.party_id, w.currency);
      if (bookedBase <= 0) throw err_('VALIDATION', 'لا رصيد ذمم محجوز لهذا الطرف بهذه العملة');
      var rate = num_(FX.getRateOrThrow(date, w.currency).rate_to_base);
      var ccyAmount = round_(bookedBase / rate, 10);
      var amountBase = bookedBase; // نُعدم كامل المحجوز للطرف بالعملة
      var available = provisionBalance_();
      var used = round_(Math.min(available, amountBase), bd_());
      var expense = round_(amountBase - used, bd_());

      var jl = [];
      if (used > 0) jl.push({ account_id: provAcc.id, debit: used, credit: 0, currency: SETTINGS.baseCurrency(), fx_rate: 1, memo: 'استخدام مخصص الإعدام ' + w.writeoff_no });
      if (expense > 0) jl.push({ account_id: expAcc.id, debit: expense, credit: 0, currency: SETTINGS.baseCurrency(), fx_rate: 1, memo: 'مصروف ديون معدومة (نقص المخصص)' });
      jl.push({ account_id: arAcc.id, debit: 0, credit: ccyAmount, currency: w.currency, fx_rate: rate, party_type: 'customer', party_id: w.party_id, memo: 'إعدام دين ' + w.writeoff_no });

      var res = JOURNAL.create({ date: date, memo: 'إعدام دين ' + w.writeoff_no + ' — ' + str_(w.reason), source_type: 'writeoff', source_id: w.id, lines: jl, post: true }, ctx);
      DB.update('write_offs', w.id, {
        status: 'posted', provision_used_base: used, expense_base: expense,
        amount_base: amountBase, journal_id: res.entry.id, posted_at: nowISO_()
      }, ctx);
      var c = DB.byId('debt_cases', w.debt_case_id);
      if (c) DB.update('debt_cases', c.id, { status: 'written_off', outstanding: 0 }, ctx);
      PARTIES.adjustBalance('customer', w.party_id, w.currency, -ccyAmount, ctx);
      PARTIES.evaluateCredit(w.party_id, ctx, 'بعد إعدام ' + w.writeoff_no);
      writeAudit_(ctx, 'debts.writeoff_post', 'write_offs', w.id, { status: 'pending_approval' }, { used: used, expense: expense }, str_(w.reason));
      return { writeoff: DB.byId('write_offs', w.id), journal_id: res.entry.id };
    });
  }

  function partyArBase_(partyId, ccy) {
    var arAcc = accByCode_('1131');
    var bal = 0;
    DB.find('journal_lines', function (l) {
      return str_(l.account_id) === str_(arAcc.id) && str_(l.party_id) === str_(partyId) && str_(l.currency) === str_(ccy);
    }).forEach(function (l) { bal += num_(l.debit_base) - num_(l.credit_base); });
    return round_(bal, bd_());
  }

  /* ————— الاسترداد بقيد عكسي ————— */
  function recoveryCreate(p, ctx) {
    return DB.withLock(function () {
      var date = isValidDateStr_(p.date) ? str_(p.date) : todayISO_();
      PERIODS.assertDateOpen(date);
      var w = DB.byId('write_offs', str_(p.writeoff_id));
      if (!w || str_(w.status) !== 'posted') throw err_('VALIDATION', 'الاسترداد يتم على إعدام مُرحّل فقط');
      var case_ = DB.byId('debt_cases', w.debt_case_id);
      if (case_ && str_(case_.status) === 'closed') throw err_('VALIDATION', 'الحالة مغلقة (مستردة) مسبقًا');
      var reversal = JOURNAL.reverse(w.journal_id, 'استرداد دين معدوم ' + w.writeoff_no + ' — ' + str_(p.note || ''), ctx);
      if (case_) DB.update('debt_cases', case_.id, { status: 'open', outstanding: w.amount }, ctx);
      var rate = num_(FX.getRateOrThrow(date, w.currency).rate_to_base);
      var ccyAmount = round_(num_(w.amount_base) / rate, 10);
      PARTIES.adjustBalance('customer', w.party_id, w.currency, ccyAmount, ctx);
      PARTIES.evaluateCredit(w.party_id, ctx, 'بعد استرداد ' + w.writeoff_no);
      var row = {
        id: uuid_(), recovery_no: 'RCV-' + pad_(DB.nextSeq('RCV', ymOf_(date).year), 4),
        write_off_id: w.id, payment_id: str_(p.payment_id || ''), date: date,
        currency: w.currency, fx_rate: rate, amount: ccyAmount,
        amount_base: num_(w.amount_base), journal_id: reversal.entry.id,
        created_by: ctx.user_id, note: str_(p.note || '')
      };
      DB.insert('recoveries', row, ctx);
      writeAudit_(ctx, 'debts.recovery', 'recoveries', row.id, null, { no: row.recovery_no, writeoff: w.writeoff_no }, str_(p.note || ''));
      return { recovery: row, journal_id: reversal.entry.id, hint: 'سجّل سند القبض العادي من شاشة السندات لتسوية الذمم المستردة' };
    });
  }

  function recoveriesList() {
    return DB.readAll('recoveries').map(function (r) {
      var w = DB.byId('write_offs', r.write_off_id);
      return { id: r.id, recovery_no: r.recovery_no, writeoff_no: w ? w.writeoff_no : '', date: r.date, amount: r.amount, currency: r.currency, journal_id: r.journal_id };
    });
  }

  return {
    scanCases: scanCases, casesList: casesList,
    provisionRun: provisionRun, provisionsList: provisionsList,
    writeoffRequest: writeoffRequest, writeoffsList: writeoffsList, writeoffPost: writeoffPost,
    recoveryCreate: recoveryCreate, recoveriesList: recoveriesList
  };
})();

/* ————— المرفقات (Google Drive — خارج ملفات البيانات) ————— */

var ATTACH = (function () {
  function folder_() {
    var it = DriveApp.getFoldersByName('ERP-Attachments');
    return it.hasNext() ? it.next() : DriveApp.createFolder('ERP-Attachments');
  }
  function add(p, ctx) {
    if (!str_(p.entity_type) || !str_(p.entity_id)) throw err_('VALIDATION', 'الكيان مطلوب');
    if (!str_(p.filename) || !str_(p.content)) throw err_('VALIDATION', 'الملف والمحتوى مطلوبان');
    var bytes = Utilities.base64Decode(str_(p.content));
    var blob = Utilities.newBlob(bytes, str_(p.mime || 'application/octet-stream'), str_(p.filename));
    var file = folder_().createFile(blob);
    var row = {
      id: uuid_(), entity_type: str_(p.entity_type), entity_id: str_(p.entity_id),
      drive_file_id: file.getId(), filename: str_(p.filename), mime: str_(p.mime || ''),
      uploaded_by: ctx.user_id, uploaded_at: nowISO_()
    };
    DB.insert('attachments', row, ctx);
    writeAudit_(ctx, 'attachments.add', 'attachments', row.id, null, { entity: row.entity_type + '/' + row.entity_id, filename: row.filename }, '');
    return row;
  }
  function list(p) {
    return DB.find('attachments', function (a) {
      return str_(a.entity_type) === str_(p.entity_type) && str_(a.entity_id) === str_(p.entity_id);
    }).map(function (a) {
      return { id: a.id, filename: a.filename, mime: a.mime, drive_file_id: a.drive_file_id, uploaded_at: a.uploaded_at };
    });
  }
  return { add: add, list: list };
})();

// ═══════════════════ reports2.gs ═══════════════════

/** ============================================================
 * reports2.gs — تقارير M4: قائمة الدخل، الميزانية، الربحية، الرقابة،
 * السيولة الذكية (توقع + تنبيهات + اقتراحات)، أولوية سداد الموردين، فروقات الصرف.
 * ============================================================ */

var REPORTS2 = (function () {

  function bd_() { return JOURNAL.baseDecimals(); }

  /** قائمة الدخل (بالأساس): إيرادات ومصروفات الفترة والصافي */
  function incomeStatement(p) {
    var from = isValidDateStr_(p.from) ? str_(p.from) : '0000-01-01';
    var to = isValidDateStr_(p.to) ? str_(p.to) : '9999-12-31';
    var entryDate = {};
    DB.find('journal_entries', function (e) { return str_(e.status) === 'posted'; })
      .forEach(function (e) { entryDate[str_(e.id)] = str_(e.date); });
    var accs = {};
    DB.readAll('accounts').forEach(function (a) { accs[str_(a.id)] = a; });
    var rev = {}, exp = {};
    DB.readAll('journal_lines').forEach(function (l) {
      var d = entryDate[str_(l.entry_id)];
      if (!d || d < from || d > to) return;
      var a = accs[str_(l.account_id)];
      if (!a) return;
      var net = num_(l.debit_base) - num_(l.credit_base);
      if (str_(a.type) === 'revenue') rev[str_(a.id)] = round_((rev[str_(a.id)] || 0) - net, bd_());
      else if (str_(a.type) === 'expense') exp[str_(a.id)] = round_((exp[str_(a.id)] || 0) + net, bd_());
    });
    function rowsOf(o) {
      return Object.keys(o).map(function (id) {
        return { code: accs[id].code, name_ar: accs[id].name_ar, amount: o[id] };
      }).filter(function (r) { return r.amount !== 0; })
        .sort(function (a, b) { return str_(a.code).localeCompare(str_(b.code), 'en'); });
    }
    var revRows = rowsOf(rev), expRows = rowsOf(exp);
    var revTotal = round_(revRows.reduce(function (a, r) { return a + r.amount; }, 0), bd_());
    var expTotal = round_(expRows.reduce(function (a, r) { return a + r.amount; }, 0), bd_());
    return { from: from, to: to, revenues: revRows, expenses: expRows, revenue_total: revTotal, expense_total: expTotal, net_income: round_(revTotal - expTotal, bd_()) };
  }

  /** الميزانية حتى تاريخ: أصول = التزامات + ملكية + نتيجة الفترة */
  function balanceSheet(p) {
    var to = isValidDateStr_(p.to) ? str_(p.to) : '9999-12-31';
    var entryDate = {};
    DB.find('journal_entries', function (e) { return str_(e.status) === 'posted'; })
      .forEach(function (e) { entryDate[str_(e.id)] = str_(e.date); });
    var accs = {};
    DB.readAll('accounts').forEach(function (a) { accs[str_(a.id)] = a; });
    var agg = {};
    DB.readAll('journal_lines').forEach(function (l) {
      var d = entryDate[str_(l.entry_id)];
      if (!d || d > to) return;
      var a = accs[str_(l.account_id)];
      if (!a) return;
      var net = num_(l.debit_base) - num_(l.credit_base);
      agg[str_(a.id)] = round_((agg[str_(a.id)] || 0) + net, bd_());
    });
    var assets = [], liabs = [], equity = [];
    Object.keys(agg).forEach(function (id) {
      var a = accs[id];
      var v = agg[id];
      if (v === 0) return;
      if (str_(a.type) === 'asset') assets.push({ code: a.code, name_ar: a.name_ar, amount: v });
      else if (str_(a.type) === 'liability') liabs.push({ code: a.code, name_ar: a.name_ar, amount: -v });
      else if (str_(a.type) === 'equity') equity.push({ code: a.code, name_ar: a.name_ar, amount: -v });
    });
    var inc = incomeStatement({ from: '0000-01-01', to: to });
    function cmp(a, b) { return str_(a.code).localeCompare(str_(b.code), 'en'); }
    assets.sort(cmp); liabs.sort(cmp); equity.sort(cmp);
    var aTotal = round_(assets.reduce(function (x, r) { return x + r.amount; }, 0), bd_());
    var lTotal = round_(liabs.reduce(function (x, r) { return x + r.amount; }, 0), bd_());
    var eTotal = round_(equity.reduce(function (x, r) { return x + r.amount; }, 0), bd_());
    var net = inc.net_income;
    return {
      to: to, assets: assets, liabilities: liabs, equity: equity,
      asset_total: aTotal, liability_total: lTotal, equity_total: eTotal,
      net_income: net, retained_with_income: round_(eTotal + net, bd_()),
      balanced: Math.abs(aTotal - (lTotal + eTotal + net)) <= SETTINGS.getNum('rounding_tolerance', 1)
    };
  }

  /** الربحية: هامش لكل فاتورة ولكل صنف */
  function profitability(p) {
    var from = str_(p.from), to = str_(p.to || p.from);
    var invoices = DB.find('invoices', function (i) {
      if (str_(i.doc_class) !== 'sales' || str_(i.status) === 'draft' || str_(i.status) === 'void') return false;
      var d = str_(i.date);
      return (!from || d >= from) && (!to || d <= to);
    });
    var rows = invoices.map(function (i) {
      var totalBase = round_(num_(i.total) * num_(i.fx_rate), bd_());
      var cogs = num_(i.cogs_base);
      return {
        invoice_no: i.invoice_no, date: i.date, currency: i.currency, total_base: totalBase,
        cogs_base: cogs, margin_base: round_(totalBase - cogs, bd_()),
        margin_pct: totalBase > 0 ? round_((totalBase - cogs) / totalBase * 100, 1) : 0
      };
    });
    var byItem = {};
    invoices.forEach(function (i) {
      DB.find('invoice_lines', function (l) { return str_(l.invoice_id) === str_(i.id); }).forEach(function (l) {
        var it = DB.byId('items', l.item_id);
        var k = str_(l.item_id);
        if (!byItem[k]) byItem[k] = { item: it ? it.name_ar : k, revenue_base: 0, cost_base: 0 };
        byItem[k].revenue_base = round_(byItem[k].revenue_base + num_(l.line_total) * num_(i.fx_rate), bd_());
        byItem[k].cost_base = round_(byItem[k].cost_base + num_(l.cost_base_total), bd_());
      });
    });
    var items = Object.keys(byItem).map(function (k) {
      var r = byItem[k];
      r.margin_base = round_(r.revenue_base - r.cost_base, bd_());
      r.margin_pct = r.revenue_base > 0 ? round_(r.margin_base / r.revenue_base * 100, 1) : 0;
      return r;
    }).sort(function (a, b) { return b.margin_base - a.margin_base; });
    return { from: from, to: to, invoices: rows, items: items };
  }

  /** الرقابة: المعلقات والعكسيات والتحصيلات غير المطابقة */
  function control() {
    var pendingApprovals = DB.find('approvals', function (a) { return str_(a.status) === 'pending'; }).length;
    var draftInvoices = DB.find('invoices', function (i) { return str_(i.status) === 'draft'; }).length;
    var draftJournals = DB.find('journal_entries', function (e) { return str_(e.status) === 'draft'; }).length;
    var unallocated = DB.find('payments', function (r) { return num_(r.unallocated) > 0.0001; })
      .map(function (r) { return { payment_no: r.payment_no, amount: r.amount, currency: r.currency, unallocated: r.unallocated }; });
    var reversed = DB.find('journal_entries', function (e) { return str_(e.reversal_of) !== ''; })
      .slice(-50).reverse().map(function (e) {
        var orig = DB.byId('journal_entries', e.reversal_of);
        return { reversal_no: e.entry_no, date: e.date, original_no: orig ? orig.entry_no : '' };
      });
    return { pending_approvals: pendingApprovals, draft_invoices: draftInvoices, draft_journals: draftJournals, unallocated_receipts: unallocated, reversed_entries: reversed };
  }

  /** السيولة الذكية: توقع التدفقات + تنبيهات + اقتراحات توزيع */
  function liquidity(p) {
    var horizon = num_(p && p.horizon_days) || 30;
    var today = todayISO_();
    var limit = new Date(Date.parse(today) + horizon * 86400000).toISOString().slice(0, 10);
    // نقد الآن لكل عملة (من سطور الصناديق المرتبطة)
    var cash = {};
    DB.readAll('journal_lines').forEach(function (l) {
      if (!str_(l.cash_account_id)) return;
      var ccy = str_(l.currency);
      cash[ccy] = round_((cash[ccy] || 0) + num_(l.debit) - num_(l.credit), 10);
    });
    var invMap = {};
    DB.readAll('invoices').forEach(function (i) { invMap[str_(i.id)] = i; });
    var inflow = {}, outflow = {};
    DB.find('payment_schedules', function (s) {
      return (str_(s.status) === 'open' || str_(s.status) === 'overdue')
        && str_(s.due_date) <= limit && num_(s.amount) > 0;
    }).forEach(function (s) {
      var inv = invMap[str_(s.invoice_id)];
      if (!inv) return;
      var ccy = str_(s.currency);
      if (inv.doc_class === 'sales') inflow[ccy] = round_((inflow[ccy] || 0) + num_(s.amount), 10);
      else if (inv.doc_class === 'purchase') outflow[ccy] = round_((outflow[ccy] || 0) + num_(s.amount), 10);
    });
    var thresholds = SETTINGS.get('liquidity_alerts', {});
    var rows = [], suggestions = [];
    var allCcy = {};
    Object.keys(cash).forEach(function (c) { allCcy[c] = 1; });
    Object.keys(inflow).forEach(function (c) { allCcy[c] = 1; });
    Object.keys(outflow).forEach(function (c) { allCcy[c] = 1; });
    Object.keys(allCcy).forEach(function (ccy) {
      var now = cash[ccy] || 0;
      var inF = inflow[ccy] || 0, outF = outflow[ccy] || 0;
      var projected = round_(now + inF - outF, 10);
      var thr = num_(thresholds[ccy] || 0);
      var alert = thr > 0 && projected < thr;
      rows.push({ currency: ccy, cash_now: now, inflows: inF, outflows: outF, projected: projected, threshold: thr, alert: alert });
      if (alert) {
        DB.insert('alerts', {
          id: uuid_(), created_at: nowISO_(), type: 'low_liquidity', severity: 'high',
          entity_type: 'currency', entity_id: ccy,
          message_ar: 'سيولة متوقعة منخفضة بعملة ' + ccy + ': المتوقع ' + projected + ' أقل من الحد ' + thr,
          data: { projected: projected, threshold: thr, horizon: horizon }, status: 'new', resolved_by: ''
        }, null);
        // اقتراح: تحويل من عملة فائضة
        var surplus = rows.filter(function (r2) { return r2.projected > r2.threshold * 2 && r2.currency !== ccy; });
        if (surplus.length) {
          suggestions.push('عملة ' + ccy + ' تحت الحد — يمكن التحويل من ' + surplus[0].currency + ' (فائض متوقع ' + fmtSafe_(surplus[0].projected) + ') عبر شاشة التحويلات، أو تقديم تحصيلات العملة ' + ccy + ' أولاً');
        } else {
          suggestions.push('عملة ' + ccy + ' تحت الحد ولا توجد عملة فائضة واضحة — قرّب تحصيلات العملة ' + ccy + ' أو راجع أولويات صرف الموردين بالعملة الأخرى');
        }
      }
    });
    return { horizon_days: horizon, until: limit, rows: rows, suggestions: suggestions };
  }
  function fmtSafe_(v) { return Math.round(v * 100) / 100; }

  /** أولوية سداد الموردين: وزن التأخر + الحجم + الأهمية (أوزان من الإعدادات) */
  function supplierPriority() {
    var w = SETTINGS.get('supplier_priority_weights', { overdue: 50, amount: 30, importance: 20 });
    var today = todayISO_();
    var invMap = {};
    DB.find('invoices', function (i) { return i.doc_class === 'purchase' && str_(i.status) !== 'draft' && str_(i.status) !== 'void'; })
      .forEach(function (i) { invMap[str_(i.id)] = i; });
    var bySup = {};
    DB.find('payment_schedules', function (s) {
      var inv = invMap[str_(s.invoice_id)];
      if (!inv) return false;
      return (str_(s.status) === 'open' || str_(s.status) === 'overdue') && num_(s.amount) > 0;
    }).forEach(function (s) {
      var inv = invMap[str_(s.invoice_id)];
      var k = str_(inv.party_id) + '|' + str_(s.currency);
      if (!bySup[k]) bySup[k] = { supplier_id: inv.party_id, currency: s.currency, amount: 0, oldest_due: str_(s.due_date) };
      bySup[k].amount = round_(bySup[k].amount + num_(s.amount), 10);
      if (str_(s.due_date) < bySup[k].oldest_due) bySup[k].oldest_due = str_(s.due_date);
    });
    var rows = Object.keys(bySup).map(function (k) {
      var r = bySup[k];
      var sup = DB.byId('suppliers', r.supplier_id);
      r.supplier = sup ? sup.name : r.supplier_id;
      r.importance = sup ? num_(sup.priority_weight || 5) : 5;
      r.overdue_days = Math.max(0, Math.floor((Date.parse(today) - Date.parse(r.oldest_due)) / 86400000));
      return r;
    });
    var maxAmt = Math.max.apply(null, rows.map(function (r) { return r.amount; }).concat([1]));
    rows.forEach(function (r) {
      r.score = round_(
        num_(w.overdue) * Math.min(r.overdue_days / 90, 1) +
        num_(w.amount) * (r.amount / maxAmt) +
        num_(w.importance) * (r.importance / 10), 1);
    });
    rows.sort(function (a, b) { return b.score - a.score; });
    return { weights: w, rows: rows };
  }

  /** فروقات الصرف: أرصدة حسابات الفروقات + آخر تشغيل تقييم */
  function fxGains() {
    function accBal(code) {
      var a = ACCOUNTS.byCode(code);
      if (!a) return 0;
      var bal = 0;
      DB.find('journal_lines', function (l) { return str_(l.account_id) === str_(a.id); })
        .forEach(function (l) { bal += num_(l.credit_base) - num_(l.debit_base); });
      return round_(bal, bd_());
    }
    return {
      realized_gains: accBal('4401'), realized_losses: -accBal('5401'),
      unrealized_gains: accBal('4402'), unrealized_losses: -accBal('5402'),
      last_revaluations: REVAL.list().slice(-5).reverse(),
      rates_history: FX.list(30)
    };
  }

  return {
    incomeStatement: incomeStatement, balanceSheet: balanceSheet,
    profitability: profitability, control: control,
    liquidity: liquidity, supplierPriority: supplierPriority, fxGains: fxGains
  };
})();

// ═══════════════════ wallets.gs ═══════════════════

/** ============================================================
 * wallets.gs — المحافظ الإلكترونية: سجل المحافظ (بلا أسماء في الكود)، القنوات الثلاث،
 * أنبوب الإشعارات (استقبال خام → منع تكرار → تحليل → تحقق → مطابقة → مقترح → اعتماد → ترحيل)،
 * الأجهزة الموقعة HMAC، التقييم الدوري. الأسرار في Script Properties فقط.
 * ملاحظة صريحة: تطبيقات ويب Apps Script لا تُظهر ترويسات HTTP — لذا توقيع واتساب الرسمي
 * (X-Hub-Signature-256) غير قابل للتحقق هنا؛ البديل المنفذ: رمز سري في رابط الويب هوك
 * (token) يُضبط في لوحة ميتا. للتحقق الصارم بالترويسة يلزم وسيط (Cloud Function) لاحقًا.
 * ============================================================ */

var WALLETS = (function () {

  function bd_() { return JOURNAL.baseDecimals(); }
  function hex_(bytes) {
    // حلقة صريحة (لا .map) لأن سلوك Buffer.map يضغط القيم لأرقام في بعض البيئات
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      var s = (bytes[i] & 0xFF).toString(16);
      out += s.length < 2 ? '0' + s : s;
    }
    return out;
  }
  function sha256_(text) {
    return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, str_(text), Utilities.Charset.UTF_8));
  }
  function props_() { return PropertiesService.getScriptProperties(); }

  /* ============ سجل المحافظ ============ */

  function list() {
    return DB.readAll('wallets').map(function (w) {
      var box = DB.byId('cash_accounts', w.gl_cash_account_id);
      var balance = 0;
      if (box) DB.find('journal_lines', function (l) { return str_(l.account_id) === str_(box.gl_account_id); })
        .forEach(function (l) { balance += num_(l.debit_base) - num_(l.credit_base); });
      return {
        id: w.id, code: w.code, name: w.name, status: w.status,
        supported_currencies: w.supported_currencies, cash_account_id: w.gl_cash_account_id,
        cash_account_name: box ? box.name : '',
        channels: w.channels, per_txn_limit: w.per_txn_limit, daily_limit: w.daily_limit,
        fees: w.fees, liquidity_rating: num_(w.liquidity_rating), support_rating: num_(w.support_rating),
        balance_base: round_(balance, bd_()),
        activated_at: w.activated_at, activated_by: w.activated_by, activation_reason: w.activation_reason,
        suspended_at: w.suspended_at, suspended_reason: w.suspended_reason, archived_at: w.archived_at
      };
    });
  }

  function byId_(id) { return DB.byId('wallets', id); }
  function assertActive_(w) {
    if (!w || str_(w.status) !== 'active') throw err_('WALLET_INACTIVE', 'المحفظة غير مفعّلة (الحالة: ' + (w ? w.status : '—') + ')');
  }

  /** إنشاء محفظة: ينشئ حساب دفتر تحت 1120 + صندوق من نوع wallet تلقائيًا */
  function create(p, ctx) {
    var code = str_(p.code).trim(), name = str_(p.name).trim();
    if (!code || !name) throw err_('VALIDATION', 'كود واسم المحفظة مطلوبان');
    if (DB.find('wallets', function (w) { return str_(w.code) === code; }).length)
      throw err_('VALIDATION', 'كود المحفظة مستخدم مسبقًا');
    var ccys = p.supported_currencies || [SETTINGS.baseCurrency()];
    ccys.forEach(function (c) {
      if (!DB.find('currencies', function (x) { return str_(x.code) === str_(c) && truthy_(x.is_active); }).length)
        throw err_('VALIDATION', 'عملة غير صالحة: ' + c);
    });
    // مجموعة 1120 عند غيابها
    var group = ACCOUNTS.byCode('1120');
    if (!group) {
      var parent = ACCOUNTS.byCode('11');
      if (!parent) throw err_('CONFIG', 'المجموعة 11 غير موجودة');
      group = ACCOUNTS.create({ code: '1120', name_ar: 'المحافظ الإلكترونية', type: 'asset', parent_id: parent.id, is_leaf: false }, ctx);
    }
    var seq = 1;
    DB.readAll('accounts').forEach(function (a) {
      if (/^112\d$/.test(str_(a.code))) seq = Math.max(seq, parseInt(str_(a.code).charAt(3), 10) + 1);
    });
    var glCode = '112' + seq;
    var gl = ACCOUNTS.create({ code: glCode, name_ar: 'محفظة ' + name, type: 'asset', parent_id: group.id, is_leaf: true, is_monetary_fx: true }, ctx);
    var box = DB.insert('cash_accounts', {
      id: uuid_(), code: 'WAL-' + code, name: 'محفظة ' + name, type: 'wallet',
      wallet_id: '', currency: str_(ccys[0]), gl_account_id: gl.id, is_active: true
    }, ctx);

    var row = {
      id: uuid_(), code: code, name: name, status: 'trial',
      supported_currencies: ccys, gl_cash_account_id: box.id,
      channels: { sms: 'unconfigured', whatsapp: 'unconfigured', api: 'unconfigured' },
      per_txn_limit: p.per_txn_limit || null, daily_limit: p.daily_limit || null,
      fees: p.fees || null,
      activated_at: '', activated_by: '', activation_reason: '',
      suspended_at: '', suspended_reason: '', archived_at: '',
      liquidity_rating: 5, support_rating: 5
    };
    DB.insert('wallets', row, ctx);
    DB.update('cash_accounts', box.id, { wallet_id: row.id }, ctx);
    writeAudit_(ctx, 'wallets.create', 'wallets', row.id, null, { code: code, name: name, gl: glCode }, str_(p.reason || ''));
    return row;
  }

  function update(id, p, ctx) {
    var w = byId_(id);
    if (!w) throw err_('NOT_FOUND', 'محفظة غير موجودة');
    var after = {};
    if (p.name !== undefined) after.name = str_(p.name);
    if (p.per_txn_limit !== undefined) after.per_txn_limit = p.per_txn_limit;
    if (p.daily_limit !== undefined) after.daily_limit = p.daily_limit;
    if (p.fees !== undefined) after.fees = p.fees;
    if (p.liquidity_rating !== undefined) after.liquidity_rating = num_(p.liquidity_rating);
    if (p.support_rating !== undefined) after.support_rating = num_(p.support_rating);
    DB.update('wallets', id, after, ctx);
    writeAudit_(ctx, 'wallets.update', 'wallets', id, null, after, str_(p.reason || ''));
    return DB.byId('wallets', id);
  }

  /** تغيير الحالة: تجريبية/مفعّلة/محدودة/موقوفة/مؤرشفة — لا حذف نهائي أبدًا */
  function setStatus(id, status, reason, ctx) {
    var w = byId_(id);
    if (!w) throw err_('NOT_FOUND', 'محفظة غير موجودة');
    var allowed = ['trial', 'active', 'limited', 'suspended', 'archived'];
    if (allowed.indexOf(status) < 0) throw err_('VALIDATION', 'حالة غير صالحة: ' + status);
    if (status === 'active' && str_(w.status) === 'archived')
      throw err_('VALIDATION', 'محفظة مؤرشفة لا تُعاد للتفعيل — أنشئ سجلًا جديدًا');
    if ((status === 'active' || status === 'limited') && !str_(reason))
      throw err_('VALIDATION', 'سبب التفعيل إلزامي (يُسجل في التدقيق)');
    var after = { status: status };
    if (status === 'active') { after.activated_at = nowISO_(); after.activated_by = ctx.user_id; after.activation_reason = str_(reason); }
    if (status === 'suspended') { after.suspended_at = nowISO_(); after.suspended_reason = str_(reason); }
    if (status === 'archived') after.archived_at = nowISO_();
    DB.update('wallets', id, after, ctx);
    if (status === 'suspended') {
      var box = DB.byId('cash_accounts', w.gl_cash_account_id);
      var bal = 0;
      if (box) DB.find('journal_lines', function (l) { return str_(l.account_id) === str_(box.gl_account_id); })
        .forEach(function (l) { bal += num_(l.debit_base) - num_(l.credit_base); });
      if (Math.abs(bal) > 0.01) {
        DB.insert('alerts', {
          id: uuid_(), created_at: nowISO_(), type: 'wallet_suspended_balance', severity: 'high',
          entity_type: 'wallets', entity_id: id,
          message_ar: 'المحفظة ' + w.name + ' موقوفة وبرصيد متبقٍ: ' + bal + ' — راجع السحب',
          data: { balance: bal }, status: 'new', resolved_by: ''
        }, null);
      }
    }
    writeAudit_(ctx, 'wallets.set_status', 'wallets', id, { status: w.status }, { status: status }, str_(reason || ''));
    return DB.byId('wallets', id);
  }

  /* ============ القنوات والقوالب ============ */

  function setChannel(p, ctx) {
    var w = byId_(str_(p.wallet_id));
    if (!w) throw err_('NOT_FOUND', 'محفظة غير موجودة');
    var ch = str_(p.channel);
    if (['sms', 'whatsapp', 'api'].indexOf(ch) < 0) throw err_('VALIDATION', 'قناة غير صالحة');
    var channels = w.channels || {};
    channels[ch] = str_(p.status || 'active'); // unconfigured | active | disabled
    var patch = { channels: channels };
    if (p.approved_senders !== undefined) patch['approved_senders_' + ch] = p.approved_senders;
    DB.update('wallets', w.id, patch, ctx);
    // المرسلون المعتمدون والتهيئة في جدول القنوات التفصيلي
    var hit = DB.find('wallet_channels', function (c) {
      return str_(c.wallet_id) === str_(w.id) && str_(c.channel) === ch;
    });
    var row = {
      wallet_id: w.id, channel: ch, status: str_(p.status || 'active'),
      config: p.config || {}, approved_senders: p.approved_senders || [],
      template_id: str_(p.template_id || ''), last_event_at: nowISO_()
    };
    if (hit.length) DB.update('wallet_channels', hit[0].id, row, ctx);
    else { row.id = uuid_(); DB.insert('wallet_channels', row, ctx); }
    writeAudit_(ctx, 'wallets.channel_set', 'wallet_channels', w.id + '/' + ch, null, row, str_(p.reason || ''));
    return row;
  }

  function channelsList(walletId) {
    return DB.find('wallet_channels', function (c) { return str_(c.wallet_id) === str_(walletId); });
  }

  function templatesList(p) {
    return DB.find('wallet_templates', function (t) { return !str_(p.wallet_id) || str_(t.wallet_id) === str_(p.wallet_id); });
  }

  function templateSet(p, ctx) {
    var w = byId_(str_(p.wallet_id));
    if (!w) throw err_('NOT_FOUND', 'محفظة غير موجودة');
    var ch = str_(p.channel);
    if (['sms', 'whatsapp', 'api', 'manual'].indexOf(ch) < 0) throw err_('VALIDATION', 'قناة غير صالحة');
    // فحص صحة النمط
    try { new RegExp(str_(p.pattern)); } catch (e) { throw err_('VALIDATION', 'نمط Regex غير صالح: ' + e.message); }
    var hit = DB.find('wallet_templates', function (t) {
      return str_(t.wallet_id) === str_(w.id) && str_(t.channel) === ch && truthy_(t.is_active);
    });
    hit.forEach(function (t) { DB.update('wallet_templates', t.id, { is_active: false }, ctx); }); // إصدار جديد يلغي القديم
    var row = {
      id: uuid_(), wallet_id: w.id, channel: ch,
      version: num_(p.version) || (hit.length ? num_(hit[0].version) + 1 : 1),
      pattern: str_(p.pattern), field_map: p.field_map || {},
      currency_code: str_(p.currency_code || ''), is_active: true
    };
    DB.insert('wallet_templates', row, ctx);
    writeAudit_(ctx, 'wallets.template_set', 'wallet_templates', row.id, null, { pattern: row.pattern, version: row.version }, str_(p.reason || ''));
    return row;
  }

  /** تطبيق قالب على نص: يعيد الحقول المستخرجة أو null */
  function parseWithTemplate_(tpl, rawText) {
    var re = new RegExp(str_(tpl.pattern), 'i');
    var m = str_(rawText).match(re);
    if (!m) return null;
    var fm = tpl.field_map || {};
    function val(key) {
      var spec = str_(fm[key] || '');
      if (/^g\d+$/.test(spec)) { var idx = parseInt(spec.slice(1), 10); return m[idx] !== undefined ? str_(m[idx]).trim() : ''; }
      if (/^literal:/.test(spec)) return spec.slice('literal:'.length); // قيمة حرفية
      return spec;
    }
    var amount = num_(val('amount'));
    if (!(amount > 0)) return null;
    return {
      amount: amount,
      currency: str_(val('currency')) || str_(tpl.currency_code) || SETTINGS.baseCurrency(),
      reference: str_(val('reference')),
      sender_phone: str_(val('sender_phone')),
      ts: str_(val('ts'))
    };
  }

  /* ============ الأجهزة (التقاط SMS) ============ */

  function devicesList() {
    return DB.readAll('devices').map(function (d) {
      return {
        id: d.id, name: d.name, platform: d.platform, status: d.status,
        allowed_wallet_ids: d.allowed_wallet_ids, last_heartbeat_at: d.last_heartbeat_at,
        secret_ref: d.secret_ref_name
      };
    });
  }

  /** تسجيل جهاز: سر عشوائي يُخزن في Properties ويُعاد مرة واحدة فقط */
  function deviceCreate(p, ctx) {
    var name = str_(p.name).trim();
    if (!name) throw err_('VALIDATION', 'اسم الجهاز مطلوب');
    var secret = 'dk_' + uuid_() + uuid_();
    var row = {
      id: uuid_(), name: name, platform: str_(p.platform || 'android'),
      secret_ref_name: 'DEV_SECRET_' + uuid_(), status: 'active',
      allowed_wallet_ids: p.allowed_wallet_ids || [], last_heartbeat_at: '', registered_by: ctx.user_id
    };
    DB.insert('devices', row, ctx);
    props_().setProperty(row.secret_ref_name, secret);
    writeAudit_(ctx, 'wallets.device_create', 'devices', row.id, null, { name: name }, '');
    return { device: row, secret: secret };
  }

  /** نبضة الجهاز: موقعة مثل الاستقبال (HMAC على النص 'hb') */
  function deviceHeartbeat(p) {
    verifyDevice_(str_(p.device_id), 'hb', str_(p.signature));
    DB.update('devices', str_(p.device_id), { last_heartbeat_at: nowISO_() }, null);
    return { ok: true };
  }

  /** التحقق من توقيع الجهاز: HMAC-SHA256(نص الحمولة، السر) */
  function verifyDevice_(deviceId, payloadText, signature) {
    var d = DB.byId('devices', str_(deviceId));
    if (!d || str_(d.status) !== 'active') throw err_('AUTH', 'جهاز غير مسجل أو موقوف: ' + deviceId);
    var secret = props_().getProperty(d.secret_ref_name);
    if (!secret) throw err_('AUTH', 'سر الجهاز مفقود');
    var expected = hex_(Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_256, str_(payloadText), secret));
    if (expected !== str_(signature)) throw err_('AUTH', 'توقيع الجهاز غير صالح');
    return d;
  }

  /* ============ أنبوب الإشعارات ============ */

  function insertAlertOnce_(type, entity, msg, data) {
    var existing = DB.find('alerts', function (a) {
      return str_(a.type) === type && str_(a.entity_id) === str_(entity) && str_(a.status) === 'new';
    });
    if (existing.length) return;
    DB.insert('alerts', {
      id: uuid_(), created_at: nowISO_(), type: type, severity: 'high',
      entity_type: 'wallets', entity_id: str_(entity), message_ar: msg, data: data || {}, status: 'new', resolved_by: ''
    }, null);
  }

  /**
   * الاستقبال الموحد — ثلاثة مصادر:
   * - جهاز SMS: auth Device (HMAC) — channel 'sms'
   * - واتساب: رمز سري في رابط الويب هوك — channel 'whatsapp'
   * - يدوي: جلسة مستخدم بصلاحية الاستقبال — channel 'manual' (مصنّف ومظلل كيدوي)
   */
  function receive(p, ctx, channel) {
    return DB.withLock(function () {
      var raw = str_(p.raw_text || '').trim();
      var sender = str_(p.sender_raw || '');
      if (!raw) throw err_('VALIDATION', 'النص الخام مطلوب');

      // 1) تحديد المحفظة: صريحًا أو عبر قائمة المرسلين المعتمدين
      var wallet = null;
      if (str_(p.wallet_id)) wallet = byId_(str_(p.wallet_id));
      if (!wallet && sender) {
        var chans = DB.find('wallet_channels', function (c) {
          return (c.approved_senders || []).some(function (s) { return str_(s) === sender; });
        });
        if (chans.length) wallet = byId_(chans[0].wallet_id);
      }

      var row = {
        id: uuid_(), received_at: nowISO_(), channel: channel,
        device_id: ctx && ctx.device_id ? str_(ctx.device_id) : '',
        wallet_id: wallet ? wallet.id : '',
        sender_raw: sender, raw_text: raw,
        body_hash: sha256_(channel + '|' + sender + '|' + raw + '|' + str_(p.device_ts || '')),
        external_id: str_(p.external_id || ''),
        status: 'received', parse_result: {}, confidence: 0,
        reject_reason: '', matched_payment_id: '', processed_by: '', posted_journal_id: ''
      };

      // 2) منع التكرار
      var dupe = DB.find('wallet_notifications', function (n) { return str_(n.body_hash) === row.body_hash; });
      if (dupe.length) {
        row.status = 'duplicate';
        row.reject_reason = 'مكرر — نفس بصمة الرسالة';
        DB.insert('wallet_notifications', row, ctx);
        insertAlertOnce_('wallet_duplicates', wallet ? wallet.id : 'unknown', 'إشعارات مكررة متكررة — مؤشر خطر', { sender: sender });
        return { status: 'duplicate', notification_id: row.id };
      }
      DB.insert('wallet_notifications', row, ctx);

      // 3) التحقق من المحفظة
      if (!wallet) {
        DB.update('wallet_notifications', row.id, { status: 'invalid', reject_reason: 'لم تُعرَّف المحفظة — المرسل غير مسجل' }, ctx);
        return { status: 'invalid', notification_id: row.id };
      }
      if (str_(wallet.status) !== 'active') {
        DB.update('wallet_notifications', row.id, { status: 'invalid', reject_reason: 'المحفظة غير مفعّلة (الحالة: ' + wallet.status + ')' }, ctx);
        return { status: 'invalid', notification_id: row.id };
      }
      var chanStatus = (wallet.channels || {})[channel];
      if (chanStatus && chanStatus !== 'active') {
        DB.update('wallet_notifications', row.id, { status: 'invalid', reject_reason: 'قناة ' + channel + ' غير مفعلة لهذه المحفظة' }, ctx);
        return { status: 'invalid', notification_id: row.id };
      }

      // 4) التحليل بالقالب — قناة manual تسقط على أي قالب نشط للمحفظة (نص ملصوق من SMS)
      var tpl = DB.find('wallet_templates', function (t) {
        return str_(t.wallet_id) === str_(wallet.id) && str_(t.channel) === channel && truthy_(t.is_active);
      })[0];
      if (!tpl && channel === 'manual') {
        tpl = DB.find('wallet_templates', function (t) {
          return str_(t.wallet_id) === str_(wallet.id) && truthy_(t.is_active);
        })[0];
      }
      var parsed = tpl ? parseWithTemplate_(tpl, raw) : null;
      if (!parsed) {
        DB.update('wallet_notifications', row.id, {
          status: 'unparseable',
          reject_reason: tpl ? 'النص لا يطابق القالب v' + tpl.version : 'لا يوجد قالب معرف لهذه القناة'
        }, ctx);
        return { status: 'unparseable', notification_id: row.id };
      }

      // 5) التحقق (المرسل/الحدود/العملة)
      var chanRow = DB.find('wallet_channels', function (c) {
        return str_(c.wallet_id) === str_(wallet.id) && str_(c.channel) === channel;
      })[0];
      var senderApproved = chanRow && chanRow.approved_senders && chanRow.approved_senders.length
        ? chanRow.approved_senders.some(function (s) { return str_(s) === sender; })
        : false;
      // القناة اليدوية ترث اعتماد المرسلين من أي قناة مضبوطة للمحفظة
      if (channel === 'manual' && !senderApproved) {
        senderApproved = DB.find('wallet_channels', function (c) {
          return str_(c.wallet_id) === str_(wallet.id) && (c.approved_senders || []).some(function (s) { return str_(s) === sender; });
        }).length > 0;
      }
      var deviceTrusted = channel === 'sms' || channel === 'whatsapp' || channel === 'api';
      var confidence = (senderApproved ? 0.5 : 0) + 0.3 + (parsed.amount > 0 ? 0.1 : 0) + (deviceTrusted ? 0.1 : 0);
      var conf = SETTINGS.get('wallet_confidence', { auto_approve: 0.9, review: 0.6 });
      var ccy = parsed.currency;
      if (!DB.find('currencies', function (c) { return str_(c.code) === ccy && truthy_(c.is_active); }).length) {
        DB.update('wallet_notifications', row.id, { status: 'invalid', reject_reason: 'عملة غير صالحة في الرسالة: ' + ccy }, ctx);
        return { status: 'invalid', notification_id: row.id };
      }
      var limits = wallet.per_txn_limit || {};
      var txnLimit = num_(limits[ccy] || 0);
      if (txnLimit > 0 && parsed.amount > txnLimit) {
        DB.update('wallet_notifications', row.id, { status: 'invalid', reject_reason: 'المبلغ يتجاوز حد العملية (' + txnLimit + ' ' + ccy + ')' }, ctx);
        return { status: 'invalid', notification_id: row.id };
      }
      var usedToday = walletUsedToday_(wallet.id, ccy);
      var daily = wallet.daily_limit || {};
      var dailyLimit = num_(daily[ccy] || 0);
      if (dailyLimit > 0 && usedToday + parsed.amount > dailyLimit) {
        DB.update('wallet_notifications', row.id, { status: 'invalid', reject_reason: 'تجاوز الحد اليومي (' + dailyLimit + ' ' + ccy + '، المستخدم ' + usedToday + ')' }, ctx);
        insertAlertOnce_('wallet_daily_limit', wallet.id, 'المحفظة ' + wallet.name + ' بلغت/اقتربت من الحد اليومي بعملة ' + ccy, {});
        return { status: 'invalid', notification_id: row.id };
      }
      if (dailyLimit > 0 && usedToday + parsed.amount > dailyLimit * 0.8) {
        insertAlertOnce_('wallet_daily_limit', wallet.id, 'اقتراب الحد اليومي للمحفظة ' + wallet.name + ' (' + ccy + ')', {});
      }
      if (!senderApproved && conf.review > 0.5) {
        DB.update('wallet_notifications', row.id, {
          status: 'invalid',
          reject_reason: 'المرسل غير معتمد لهذه المحفظة — يلزم إضافته لقائمة المعتمدين',
          parse_result: parsed, confidence: confidence
        }, ctx);
        return { status: 'invalid', notification_id: row.id };
      }

      // 6) المطابقة: مرجع → فاتورة، أو هاتف المرسل → عميل
      var party = matchParty_(parsed, wallet);
      var proposal = null;
      if (party) {
        proposal = buildProposal_(wallet, party, parsed);
      }
      DB.update('wallet_notifications', row.id, {
        status: party ? 'proposed' : 'unmatched',
        parse_result: { parsed: parsed, proposal: proposal },
        confidence: confidence,
        reject_reason: party ? '' : 'لم تُطابق للعميل — يحتاج ربطًا يدويًا'
      }, ctx);
      writeAudit_(ctx || { user_id: '' }, 'wallets.receive', 'wallet_notifications', row.id, null, { status: party ? 'proposed' : 'unmatched', amount: parsed.amount, ccy: ccy, channel: channel }, '');
      return { status: party ? 'proposed' : 'unmatched', notification_id: row.id, confidence: confidence };
    });
  }

  function walletUsedToday_(walletId, ccy) {
    var w = byId_(walletId);
    var box = DB.byId('cash_accounts', w.gl_cash_account_id);
    if (!box) return 0;
    var today = todayISO_();
    var sum = 0;
    DB.find('payments', function (r) {
      return str_(r.cash_account_id) === str_(box.id) && str_(r.currency) === ccy
        && str_(r.class) === 'receipt' && str_(r.status) === 'posted' && str_(r.date) === today;
    }).forEach(function (r) { sum += num_(r.amount); });
    return sum;
  }

  function matchParty_(parsed, wallet) {
    var custs = DB.find('customers', function (c) { return truthy_(c.is_active); });
    if (parsed.sender_phone) {
      var hit = custs.filter(function (c) { return str_(c.phone) === parsed.sender_phone; });
      if (hit.length) return hit[0];
    }
    if (parsed.reference) {
      // مرجع برقم فاتورة مفتوحة → عميلها
      var inv = DB.find('invoices', function (i) {
        return str_(i.invoice_no) === parsed.reference && str_(i.doc_class) === 'sales'
          && (str_(i.status) === 'posted' || str_(i.status) === 'partial');
      })[0];
      if (inv) return DB.byId('customers', inv.party_id);
    }
    return null;
  }

  /** بناء مقترح التحصيل: تخصيص تلقائي بالأقدم أولًا على فواتير العميل المفتوحة */
  function buildProposal_(wallet, party, parsed) {
    var box = DB.byId('cash_accounts', wallet.gl_cash_account_id);
    var open = DB.find('invoices', function (i) {
      return str_(i.party_id) === str_(party.id) && str_(i.doc_class) === 'sales'
        && (str_(i.status) === 'posted' || str_(i.status) === 'partial');
    });
    open.sort(function (a, b) { return str_(a.date).localeCompare(str_(b.date)); });
    var ccy = parsed.currency;
    var allocations = [], left = parsed.amount;
    // فواتير بنفس العملة أولًا
    open.filter(function (i) { return str_(i.currency) === ccy; }).forEach(function (i) {
      if (left <= 0) return;
      var remaining = round_(num_(i.total) - num_(i.paid_total), 10);
      var take = Math.min(remaining, left);
      if (take > 0) { allocations.push({ invoice_id: i.id, amount: round_(take, 10) }); left = round_(left - take, 10); }
    });
    return {
      party_id: party.id, party_name: party.name,
      cash_account_id: box ? box.id : '',
      currency: ccy, amount: parsed.amount,
      allocations: allocations, on_account: left
    };
  }

  /** ربط يدوي لإشعار غير مطابق → بناء مقترح للعميل المختار */
  function manualMatch(p, ctx) {
    var n = DB.byId('wallet_notifications', str_(p.notification_id));
    if (!n) throw err_('NOT_FOUND', 'إشعار غير موجود');
    if (['unmatched', 'proposed', 'invalid'].indexOf(str_(n.status)) < 0)
      throw err_('VALIDATION', 'الإشعار ليس في حالة قابلة للربط');
    var party = DB.byId('customers', str_(p.party_id));
    if (!party) throw err_('VALIDATION', 'العميل غير موجود');
    var w = n.wallet_id ? byId_(n.wallet_id) : null;
    if (!w) throw err_('VALIDATION', 'المحفظة غير معروفة لهذا الإشعار');
    var parsed = (n.parse_result || {}).parsed;
    if (!parsed) throw err_('VALIDATION', 'الإشعار غير محلول — أصلح القالب أولًا');
    var proposal = buildProposal_(w, party, parsed);
    DB.update('wallet_notifications', n.id, { status: 'proposed', parse_result: { parsed: parsed, proposal: proposal }, processed_by: ctx.user_id }, ctx);
    writeAudit_(ctx, 'wallets.manual_match', 'wallet_notifications', n.id, { status: n.status }, { party: party.name }, '');
    return { ok: true, proposal: proposal };
  }

  /** اعتماد وترحيل: صلاحية منفصلة عن الاستقبال — ينشئ سند القبض فعليًا */
  function approveNotification(p, ctx) {
    return DB.withLock(function () {
      var n = DB.byId('wallet_notifications', str_(p.notification_id));
      if (!n) throw err_('NOT_FOUND', 'إشعار غير موجود');
      if (str_(n.status) !== 'proposed') throw err_('VALIDATION', 'الإشعار ليس في حالة مقترح (الحالة: ' + n.status + ')');
      var proposal = (n.parse_result || {}).proposal;
      if (!proposal) throw err_('VALIDATION', 'لا يوجد مقترح تحصيل');
      var w = byId_(n.wallet_id);
      assertActive_(w);
      var parsed = (n.parse_result || {}).parsed;
      var usedToday = walletUsedToday_(w.id, parsed.currency);
      var daily = w.daily_limit || {};
      var dailyLimit = num_(daily[parsed.currency] || 0);
      if (dailyLimit > 0 && usedToday + parsed.amount > dailyLimit)
        throw err_('VALIDATION', 'تجاوز الحد اليومي عند الاعتماد');

      var res = PAYMENTS.create({
        class: 'receipt', party_id: proposal.party_id, method: 'wallet',
        cash_account_id: proposal.cash_account_id, currency: parsed.currency,
        amount: parsed.amount, allocations: proposal.allocations,
        reference: parsed.reference || str_(n.external_id),
        note: 'تحصيل محفظة ' + w.name + ' — إشعار ' + str_(n.id).slice(0, 8),
        wallet_notification_id: n.id
      }, ctx);

      DB.update('wallet_notifications', n.id, {
        status: 'posted', matched_payment_id: res.payment.id,
        posted_journal_id: res.journal_id, processed_by: ctx.user_id
      }, ctx);
      writeAudit_(ctx, 'wallets.approve', 'wallet_notifications', n.id, { status: 'proposed' }, { payment: res.payment.payment_no }, '');
      return { payment: res.payment, journal_id: res.journal_id };
    });
  }

  function rejectNotification(p, ctx) {
    var n = DB.byId('wallet_notifications', str_(p.notification_id));
    if (!n) throw err_('NOT_FOUND', 'إشعار غير موجود');
    if (str_(n.status) === 'posted') throw err_('VALIDATION', 'الإشعار مُرحّل — لا رفض');
    if (!str_(p.reason)) throw err_('VALIDATION', 'سبب الرفض إلزامي');
    DB.update('wallet_notifications', n.id, { status: 'rejected', reject_reason: str_(p.reason), processed_by: ctx.user_id }, ctx);
    writeAudit_(ctx, 'wallets.reject', 'wallet_notifications', n.id, { status: n.status }, { status: 'rejected' }, str_(p.reason));
    return { ok: true };
  }

  /** قائمة الإشعارات مع فلاتر الحالة + فحص نبضة الأجهزة */
  function notificationsList(p) {
    var staleMin = SETTINGS.getNum('device_stale_minutes', 30);
    DB.readAll('devices').forEach(function (d) {
      if (str_(d.status) !== 'active' || !str_(d.last_heartbeat_at)) return;
      var mins = (Date.now() - Date.parse(str_(d.last_heartbeat_at))) / 60000;
      if (mins > staleMin) {
        insertAlertOnce_('device_down', d.id, 'توقف جهاز الالتقاط «' + d.name + '» — آخر نبضة قبل ' + Math.floor(mins) + ' دقيقة', {});
      }
    });
    return DB.find('wallet_notifications', function (n) {
      if (str_(p.status) && str_(n.status) !== str_(p.status)) return false;
      if (str_(p.wallet_id) && str_(n.wallet_id) !== str_(p.wallet_id)) return false;
      return true;
    }).slice(-200).reverse().map(function (n) {
      var w = n.wallet_id ? byId_(n.wallet_id) : null;
      var pr = n.parse_result || {};
      return {
        id: n.id, received_at: n.received_at, channel: n.channel, wallet: w ? w.name : '',
        sender_raw: n.sender_raw, raw_text: n.raw_text, status: n.status,
        amount: pr.parsed ? pr.parsed.amount : null,
        currency: pr.parsed ? pr.parsed.currency : null,
        reference: pr.parsed ? pr.parsed.reference : '',
        proposal: pr.proposal || null,
        confidence: n.confidence, reject_reason: n.reject_reason,
        matched_payment_id: n.matched_payment_id
      };
    });
  }

  /* ============ التقييم الدوري ============ */

  /** درجة من 100 بأوزان الإعدادات — توصية لا تُنفذ إلا باعتماد مدير */
  function scoreRun(p, ctx) {
    return DB.withLock(function () {
      var month = isValidDateStr_(p && p.period) ? str_(p.period).slice(0, 7) : todayISO_().slice(0, 7);
      var weights = SETTINGS.get('wallet_score_weights', { reliability: 25, speed: 15, cost: 15, liquidity: 15, risk: 20, usage: 5, support: 5 });
      var wallets_ = str_(p.wallet_id) ? [byId_(p.wallet_id)] : DB.readAll('wallets').filter(function (w) { return str_(w.status) !== 'archived'; });
      var out = [];
      // إجمالي التحصيلات (لنصيب الاستخدام)
      var totalVol = {};
      DB.find('payments', function (r) { return r.class === 'receipt' && str_(r.status) === 'posted' && str_(r.date).slice(0, 7) === month; })
        .forEach(function (r) { totalVol[str_(r.currency)] = round_((totalVol[str_(r.currency)] || 0) + num_(r.amount), 2); });
      var grandTotal = Object.keys(totalVol).reduce(function (a, k) { return a + totalVol[k]; }, 0);

      wallets_.forEach(function (w) {
        if (!w) return;
        var box = DB.byId('cash_accounts', w.gl_cash_account_id);
        var notes = DB.find('wallet_notifications', function (n) {
          return str_(n.wallet_id) === str_(w.id) && str_(n.received_at).slice(0, 7) === month;
        });
        var parsedN = notes.filter(function (n) { return ['proposed', 'posted', 'unmatched', 'invalid'].indexOf(str_(n.status)) >= 0; });
        var postedN = notes.filter(function (n) { return str_(n.status) === 'posted'; });
        var dupN = notes.filter(function (n) { return str_(n.status) === 'duplicate'; });
        var latency = postedN.map(function (n) {
          var t = Date.parse(str_(n.posted_at || n.received_at)) - Date.parse(str_(n.received_at));
          return isFinite(t) ? t / 60000 : 60;
        });
        var avgLat = latency.length ? latency.reduce(function (a, b) { return a + b; }, 0) / latency.length : 120;
        var vol = {};
        if (box) DB.find('payments', function (r) {
          return str_(r.cash_account_id) === str_(box.id) && r.class === 'receipt' && str_(r.status) === 'posted' && str_(r.date).slice(0, 7) === month;
        }).forEach(function (r) { vol[str_(r.currency)] = round_((vol[str_(r.currency)] || 0) + num_(r.amount), 2); });
        var wVol = Object.keys(vol).reduce(function (a, k) { return a + vol[k]; }, 0);

        var fees = w.fees || {};
        var maxFeePct = 0;
        Object.keys(fees).forEach(function (k) { if (typeof fees[k] === 'number') maxFeePct = Math.max(maxFeePct, fees[k]); });

        var metrics = {
          reliability: parsedN.length ? round_(postedN.length / parsedN.length * 100, 1) : 100,
          speed: round_(Math.max(0, 100 - (avgLat - 10) / 110 * 100), 1),
          cost: round_(Math.max(0, 100 - maxFeePct / 3 * 100), 1),
          liquidity: num_(w.liquidity_rating) * 10,
          risk: round_(Math.max(0, 100 - (parsedN.length ? dupN.length / parsedN.length * 200 : 0)), 1),
          usage: grandTotal > 0 ? round_(wVol / grandTotal * 100, 1) : 0,
          support: num_(w.support_rating) * 10
        };
        var score = round_(
          metrics.reliability * num_(weights.reliability) / 100 +
          metrics.speed * num_(weights.speed) / 100 +
          metrics.cost * num_(weights.cost) / 100 +
          metrics.liquidity * num_(weights.liquidity) / 100 +
          metrics.risk * num_(weights.risk) / 100 +
          metrics.usage * num_(weights.usage) / 100 +
          metrics.support * num_(weights.support) / 100, 1);
        var rec = SETTINGS.get('wallet_score_recommendations', { upgrade: 80, review: 60, suspend: 40 });
        var recommendation = score >= num_(rec.upgrade) ? 'ترقية الاستخدام (رفع الحدود)'
          : score >= num_(rec.review) ? 'مستوى مقبول — متابعة'
          : score >= num_(rec.suspend) ? 'تقليل الحدود ومراجعة'
          : 'اقتراح إيقاف';
        var row = {
          id: uuid_(), wallet_id: w.id, period_month: month,
          metrics: metrics, weights: weights, score: score,
          recommendation: recommendation, computed_at: nowISO_(),
          decided_by: '', decision: '', decision_note: ''
        };
        DB.insert('wallet_scores', row, ctx);
        if (score < num_(rec.suspend)) {
          insertAlertOnce_('wallet_score_low', w.id, 'درجة المحفظة ' + w.name + ' منخفضة (' + score + ') — يوصى بمراجعتها', { score: score });
        }
        out.push({ wallet: w.name, wallet_id: w.id, score: score, metrics: metrics, recommendation: recommendation, score_id: row.id });
      });
      writeAudit_(ctx, 'wallets.score_run', 'wallet_scores', month, null, { wallets: out.length }, '');
      return { period: month, results: out };
    });
  }

  function scoresList(p) {
    return DB.find('wallet_scores', function (s) {
      return !str_(p.wallet_id) || str_(s.wallet_id) === str_(p.wallet_id);
    }).slice(-100).reverse().map(function (s) {
      var w = byId_(s.wallet_id);
      return {
        id: s.id, wallet: w ? w.name : s.wallet_id, period_month: s.period_month,
        metrics: s.metrics, weights: s.weights, score: s.score,
        recommendation: s.recommendation, decided_by: s.decided_by,
        decision: s.decision, decision_note: s.decision_note
      };
    });
  }

  /** قرار المدير على التوصية: ترقية/تخفيض/إيقاف — لا يُنفذ إلا باعتماده */
  function scoreDecide(p, ctx) {
    var s = DB.byId('wallet_scores', str_(p.score_id));
    if (!s) throw err_('NOT_FOUND', 'تقييم غير موجود');
    if (str_(s.decision)) throw err_('VALIDATION', 'التقييم حُسم مسبقًا');
    var decision = str_(p.decision);
    var w = byId_(s.wallet_id);
    if (!w) throw err_('NOT_FOUND', 'محفظة غير موجودة');
    if (decision === 'approve_suspend') setStatus(w.id, 'suspended', str_(p.note || 'قرار تقييم ' + s.period_month), ctx);
    else if (decision === 'approve_limit') setStatus(w.id, 'limited', str_(p.note || 'قرار تقييم ' + s.period_month), ctx);
    else if (decision === 'approve_upgrade') setStatus(w.id, 'active', str_(p.note || 'قرار تقييم ' + s.period_month), ctx);
    else if (decision !== 'reject') throw err_('VALIDATION', 'قرار غير معروف: ' + decision);
    DB.update('wallet_scores', s.id, { decided_by: ctx.user_id, decision: decision, decision_note: str_(p.note || '') }, ctx);
    writeAudit_(ctx, 'wallets.score_decide', 'wallet_scores', s.id, null, { decision: decision }, str_(p.note || ''));
    return { ok: true };
  }

  /* ============ ويب هوك واتساب (رمز سري في الرابط — بديل الترويسة غير المتاحة) ============ */

  function webhookToken_() {
    var t = props_().getProperty('WHATSAPP_WEBHOOK_TOKEN');
    if (!t) { t = uuid_(); props_().setProperty('WHATSAPP_WEBHOOK_TOKEN', t); }
    return t;
  }
  function webhookReceive(p, ctx) {
    var t = webhookToken_();
    if (str_(p.token) !== t) throw err_('AUTH', 'رمز الويب هوك غير صالح');
    // رسائل واتساب الرسمية تصل بصيغة ميتا؛ المستخدم يدخل نص الرسالة الخام عبر القوالب نفسها
    return receive({ raw_text: str_(p.raw_text || ''), sender_raw: str_(p.sender_raw || ''), external_id: str_(p.external_id || ''), device_ts: str_(p.device_ts || '') }, null, 'whatsapp');
  }

  /** استقبال يدوي (تحويل/لصق) — مصنّف يدوي ويظهر مظللًا في التدقيق */
  function manualReceive(p, ctx) {
    return receive({ raw_text: str_(p.raw_text || ''), sender_raw: str_(p.sender_raw || ''), wallet_id: str_(p.wallet_id || ''), external_id: str_(p.external_id || '') }, ctx, 'manual');
  }

  /** استقبال من جهاز موقّع */
  function deviceReceive(p) {
    var payloadText = str_(p.payload_text || '');
    var d = verifyDevice_(str_(p.device_id), payloadText, str_(p.signature));
    var payload = jsonParseSafe_(payloadText, null);
    if (!payload) throw err_('VALIDATION', 'حمولة غير صالحة');
    return receive({
      raw_text: payload.raw_text, sender_raw: payload.sender_raw,
      wallet_id: payload.wallet_id || '', external_id: payload.external_id || '',
      device_ts: payload.device_ts || ''
    }, { device_id: d.id }, 'sms');
  }

  return {
    list: list, create: create, update: update, setStatus: setStatus,
    setChannel: setChannel, channelsList: channelsList,
    templatesList: templatesList, templateSet: templateSet,
    devicesList: devicesList, deviceCreate: deviceCreate, deviceHeartbeat: deviceHeartbeat,
    receive: receive, deviceReceive: deviceReceive, webhookReceive: webhookReceive, manualReceive: manualReceive,
    notificationsList: notificationsList, manualMatch: manualMatch,
    approveNotification: approveNotification, rejectNotification: rejectNotification,
    scoreRun: scoreRun, scoresList: scoresList, scoreDecide: scoreDecide,
    webhookToken: webhookToken_
  };
})();

// ═══════════════════ sync.gs ═══════════════════

/** ============================================================
 * sync.gs — طبقة المزامنة للعمل دون اتصال (M6)
 * - pull: سحب تزايدي من change_log بمؤشر لكل جهاز (device_sync_state).
 * - push: دفع دفعة عمليات من طابور الجهاز؛ كل عملية تمر عبر route_ الكامل
 *   (جلسة + صلاحية + قفل + idempotency) فلا تكرار ولا تجاوز صلاحيات دون اتصال.
 * - التعارض: إن أرسل الجهاز عملية مع "_gv" (آخر نسخة رآها للكيان) ووصل تعديل
 *   أحدث بعدها → حالة conflict لحل يدوي — المستندات المالية المرحّلة لا تُعدل
 *   أصلًا (تصحيح بقيد عكسي) فلا تعارض ماليًا.
 * ============================================================ */

var SYNC = (function () {

  function lastVersionFor_(entity, entityId) {
    var max = 0;
    DB.find('change_log', function (r) {
      return str_(r.entity) === str_(entity) && str_(r.entity_id) === str_(entityId);
    }).forEach(function (r) { if (num_(r.version) > max) max = num_(r.version); });
    return max;
  }

  /** سحب التغييرات منذ المؤشر — العميل يحدّث لقطاته عند وجود تغييرات */
  function pull(p, ctx) {
    var cursor = num_(p && p.cursor) || 0;
    var rows = DB.find('change_log', function (r) { return num_(r.version) > cursor; });
    var maxV = cursor;
    rows.forEach(function (r) { if (num_(r.version) > maxV) maxV = num_(r.version); });
    if (str_(ctx.device_id)) {
      var hit = DB.find('device_sync_state', function (r) { return str_(r.device_id) === str_(ctx.device_id); });
      var state = { device_id: str_(ctx.device_id), pull_cursor: String(maxV), last_sync_at: nowISO_() };
      if (hit.length) DB.updateWhere('device_sync_state', function (r) { return str_(r.device_id) === str_(ctx.device_id); }, state, ctx);
      else { state.id = ''; DB.insert('device_sync_state', state, ctx); }
    }
    var slice = rows.length > 500 ? rows.slice(rows.length - 500) : rows;
    return {
      cursor: maxV,
      changes: slice.map(function (r) {
        return { entity: r.entity, entity_id: r.entity_id, op: r.op, version: num_(r.version) };
      }),
      total: rows.length
    };
  }

  /**
   * دفع دفعة من الطابور: p.ops = [{client_op_id, action, params, _entity?, _entity_id?, _gv?}]
   * كل عملية تعيد: applied | duplicate | rejected(+error) | conflict(+server_version)
   * قطع الاتصال أثناء الدفع آمن: المطبق يعود duplicate عند الإعادة.
   */
  function pushBatch(p, ctx) {
    var ops = (p && p.ops) || [];
    if (ops.length > 50) throw err_('VALIDATION', 'الحد 50 عملية في الدفعة');
    var results = [];
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i];
      var opId = str_(op.client_op_id);
      if (!opId) { results.push({ status: 'rejected', error: { code: 'VALIDATION', message_ar: 'عملية بلا معرّف تفرّد' } }); continue; }
      if (op._entity && op._entity_id && num_(op._gv) > 0) {
        var serverV = lastVersionFor_(op._entity, op._entity_id);
        if (serverV > num_(op._gv)) {
          results.push({ client_op_id: opId, status: 'conflict', entity: op._entity, entity_id: op._entity_id, server_version: serverV });
          continue;
        }
      }
      var res = route_({
        action: str_(op.action),
        params: op.params || {},
        session_token: str_(p.session_token || ''),
        device_id: str_(ctx.device_id || ''),
        client_op_id: opId
      });
      if (res.ok) {
        results.push({ client_op_id: opId, status: res.duplicate ? 'duplicate' : 'applied', data: res.data });
      } else {
        results.push({ client_op_id: opId, status: 'rejected', error: res.error });
      }
    }
    return { results: results };
  }

  /** ملخص حالة المزامنة للرأس العلوي */
  function status(p, ctx) {
    var pendingApprovals = DB.find('approvals', function (a) { return str_(a.status) === 'pending'; }).length;
    var newAlerts = DB.find('alerts', function (a) { return str_(a.status) === 'new'; }).length;
    var mine = null;
    if (str_(ctx.device_id)) {
      var hit = DB.find('device_sync_state', function (r) { return str_(r.device_id) === str_(ctx.device_id); });
      mine = hit.length ? num_(hit[0].pull_cursor) : 0;
    }
    return { pending_approvals: pendingApprovals, new_alerts: newAlerts, my_cursor: mine, server_time: nowISO_() };
  }

  return { pull: pull, pushBatch: pushBatch, status: status, lastVersionFor: lastVersionFor_ };
})();

// ═══════════════════ triggers.gs ═══════════════════

/** ============================================================
 * triggers.gs — مهام التشغيل اليومية (M7 عمليًا)
 * 1) جدولة يومية: فحص قبول 23:00 + نسخة احتياطية 23:30 + تذكير أسعار الصرف 07:00
 * 2) تذكير صباحي بالبريد إن غاب سعر اليوم لعملة مستخدمة
 * 3) ترحيل صريح لأسعار الأمس إلى اليوم (بديل اختياري للتذكير — مصدره مسجل بالتدقيق)
 * 4) تنظيف النسخ الاحتياطية القديمة (يحتفظ بآخر 30 افتراضيًا)
 * كلها واجهات رسمية: ScriptApp (Triggers) + MailApp + DriveApp.
 * ============================================================ */

var TRIGGER_FUNCS = ['runAcceptanceChecks', 'backupNow', 'fxMorningCheck'];

/** يشغَّل مرة واحدة (أو من القائمة) — ينشئ المهام اليومية الثلاث ويزيل التكرارات */
function setupM7Triggers() {
  removeM7Triggers();
  ScriptApp.newTrigger('runAcceptanceChecks').timeBased().atHour(23).everyDays(1).create();
  ScriptApp.newTrigger('backupNow').timeBased().atHour(23).everyDays(1).create();
  ScriptApp.newTrigger('fxMorningCheck').timeBased().atHour(7).everyDays(1).create();
  Logger.log('✅ المهام اليومية: فحص قبول 23:00 · نسخة احتياطية 23:30 · تذكير أسعار الصرف 07:00');
  return 'تم إنشاء 3 مهام يومية';
}

function removeM7Triggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (TRIGGER_FUNCS.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  return 'أُلغيت المهام القديمة';
}

/** 07:00 صباحًا: إن غاب سعر اليوم لعملة غير الأساس المستخدمة → بريد للمدير + تنبيه في النظام */
function fxMorningCheck() {
  var today = todayISO_();
  var base = SETTINGS.baseCurrency();
  var used = {};
  DB.find('currencies', function (c) { return truthy_(c.is_active) && str_(c.code) !== base; })
    .forEach(function (c) { used[str_(c.code)] = true; });
  var missing = [];
  Object.keys(used).forEach(function (ccy) {
    if (!FX.getRate(today, ccy)) missing.push(ccy);
  });
  if (!missing.length) return { ok: true, note: 'أسعار اليوم كاملة' };
  var owner = DB.readAll('users').filter(function (u) { return truthy_(u.is_active); })
    .map(function (u) { return str_(u.email); })[0] || '';
  var msg = 'تذكير: أدخل أسعار صرف اليوم ' + today + ' للعملات: ' + missing.join('، ')
    + ' — النظام يرفض مستندات هذه العملات حتى إدخال سعرها.';
  if (owner) MailApp.sendEmail(owner, 'حسابات المحل — أسعار صرف اليوم مطلوبة', msg);
  DB.insert('alerts', {
    id: uuid_(), created_at: nowISO_(), type: 'fx_missing', severity: 'high',
    entity_type: 'currencies', entity_id: missing.join(','),
    message_ar: msg, data: { missing: missing }, status: 'new', resolved_by: ''
  }, null);
  return { ok: false, missing: missing, emailed: owner };
}

/**
 * خيار اختياري بدل التذكير: يرحّل آخر سعر معروف (أو الأمس) إلى اليوم
 * — ترحيل صريح مصدره 'carry_forward' ومسجل في التدقيق، لا افتراض صامت.
 */
function fxCarryFromYesterday() {
  var today = todayISO_();
  var base = SETTINGS.baseCurrency();
  var out = [];
  DB.find('currencies', function (c) { return truthy_(c.is_active) && str_(c.code) !== base; })
    .forEach(function (c) {
      var ccy = str_(c.code);
      if (FX.getRate(today, ccy)) return; // سعر اليوم موجود — لا شيء
      var latest = FX.latestFor(ccy);
      if (!latest || str_(latest.date) === today) return;
      var ctx = { user_id: '' };
      var row = FX.setRate({
        date: today, currency_code: ccy, rate_to_base: num_(latest.rate_to_base),
        source: 'carry_forward', reason: 'ترحيل صريح لسعر ' + str_(latest.date) + ' إلى اليوم — راجعه وحدّثه إن تغيّر'
      }, ctx);
      out.push({ currency: ccy, rate: row.rate_to_base, from: latest.date });
    });
  if (out.length) writeAudit_({ user_id: '' }, 'fx.carry_forward', 'fx_rates', today, null, out, 'ترحيل صريح بمصدر معروف');
  return { carried: out };
}

/** نسخة احتياطية تُسجل هويتها لتنظيم التنظيف (تستدعى بالمجدول 23:30) */
function backupNow() {
  var name = CFG.APP + '-نسخة-' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd_HH-mm');
  var file = DriveApp.getFileById(SpreadsheetApp.getActiveSpreadsheet().getId());
  var copy = file.makeCopy(name);
  var ids = SETTINGS.get('backup_ids', []);
  ids.unshift(copy.getId());
  SETTINGS.set('backup_ids', ids, { user_id: '' }, 'نسخة احتياطية مجدولة/يدوية');
  Logger.log('✅ نسخة احتياطية: ' + name + ' (id: ' + copy.getId() + ')');
  DB.insert('audit_log', {
    id: uuid_(), ts: nowISO_(), user_id: '', device_id: '', action: 'system.backup',
    entity: 'system', entity_id: copy.getId(), before: null, after: { name: name }, reason: ''
  }, null);
  return copy.getId();
}

/** تنظيف النسخ الأقدم من العدد المسموح (افتراضي 30) — يرسلها لسلة المحذوفات لا حذف نهائي */
function pruneBackups(keep) {
  var keepN = num_(keep) || 30;
  var ids = SETTINGS.get('backup_ids', []);
  var trashed = [];
  while (ids.length > keepN) {
    var oldId = ids.pop();
    try {
      DriveApp.getFileById(str_(oldId)).setTrashed(true);
      trashed.push(oldId);
    } catch (e) { /* نسخة حُذفت يدويًا — تجاوز */ }
  }
  SETTINGS.set('backup_ids', ids, { user_id: '' }, 'تنظيف النسخ القديمة');
  return { kept: ids.length, trashed: trashed.length };
}

function pruneBackupsMenu() {
  var r = pruneBackups(30);
  Logger.log('✅ أُبقيت آخر ' + r.kept + ' نسخة وأُرسلت ' + r.trashed + ' للسلة');
  return r;
}

// ═══════════════════ router.gs ═══════════════════

/** ============================================================
 * router.gs — نقطة API واحدة: doPost/doGet + سجل العمليات + الجلسة + الصلاحية + القفل + التفرّد
 * كل عملية كتابة داخل قفل سكربت واحد؛ عمليات الترحيل تحمل client_op_id لمنع التكرار.
 * ============================================================ */

function doPost(e) {
  var body = {};
  try {
    body = jsonParseSafe_(e && e.postData ? e.postData.contents : '{}', {});
  } catch (err) {
    body = {};
  }
  var out;
  try { out = route_(body); }
  catch (err) { out = envelopeErr_(err); }
  return ContentService.createTextOutput(JSON.stringify(out))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  var ok = true;
  var note = '';
  try { DB.readAll('currencies'); } catch (err) { ok = false; note = String(err && err.message || err); }
  return ContentService.createTextOutput(JSON.stringify({
    ok: ok, app: CFG.APP, phase: CFG.VERSION, time: nowISO_(), note: note
  })).setMimeType(ContentService.MimeType.JSON);
}

function envelopeErr_(err) {
  var code = err && err.code ? String(err.code) : 'SERVER';
  var msg = err && err.message ? String(err.message) : 'خطأ غير متوقع';
  try { Logger.log(code + ': ' + msg + (err && err.stack ? '\n' + err.stack : '')); } catch (e2) {}
  var out = { ok: false, error: { code: code, message_ar: msg } };
  if (err && err.detail !== undefined) out.error.detail = err.detail;
  return out;
}

/** بناء سجل العمليات المتاحة — دالة وليست كائنًا علويًا لتفادي ترتيب تحميل الملفات */
function apiRegistry_() {
  return {
    // الدخول
    'auth.login':    { auth: false, fn: function (p, ctx) { return AUTH.login(p.id_token, p.device_id); } },
    'auth.logout':   { auth: true, lock: false, fn: function () { return { done: true }; } },

    // لقطة إقلاع الواجهة
    'meta.snapshot': { auth: true, lock: false, fn: function (p, ctx) { return META.snapshot(); } },

    // المستخدمون والصلاحيات
    'users.list':              { perm: 'admin.users', lock: false, fn: function () { return USERS.list(); } },
    'users.create':            { perm: 'admin.users', fn: function (p, ctx) { return USERS.create(p, ctx); } },
    'users.update':            { perm: 'admin.users', fn: function (p, ctx) { return USERS.update(p.id, p, ctx); } },
    'roles.list':              { perm: 'admin.users', lock: false, fn: function () { return USERS.rolesList(); } },
    'roles.permissions':       { perm: 'admin.users', lock: false, fn: function (p) { return USERS.rolePermissions(p.role_id); } },
    'roles.setPermissions':    { perm: 'admin.users', fn: function (p, ctx) { return USERS.setRolePermissions(p, ctx); } },
    'permissions.catalog':     { auth: true, lock: false, fn: function () { return USERS.catalog(); } },
    'users.overrides.list':    { perm: 'admin.users', lock: false, fn: function (p) { return USERS.overridesList(p); } },
    'users.overrides.set':     { perm: 'admin.users', fn: function (p, ctx) { return USERS.overrideSet(p, ctx); } },

    // الإعدادات
    'settings.all':            { auth: true, lock: false, fn: function () { return SETTINGS.all(); } },
    'settings.set':            { perm: 'admin.settings', fn: function (p, ctx) { return SETTINGS.set(p.key, p.value, ctx, p.reason); } },

    // شجرة الحسابات
    'accounts.list':           { auth: true, lock: false, fn: function () { return ACCOUNTS.list(); } },
    'accounts.create':         { perm: 'admin.settings', fn: function (p, ctx) { return ACCOUNTS.create(p, ctx); } },
    'accounts.update':         { perm: 'admin.settings', fn: function (p, ctx) { return ACCOUNTS.update(p.id, p, ctx); } },
    'accounts.archive':        { perm: 'admin.settings', fn: function (p, ctx) { return ACCOUNTS.archive(p.id, p.reason, ctx); } },

    // أسعار الصرف
    'fx.list':                 { auth: true, lock: false, fn: function (p) { return FX.list(p.limit); } },
    'fx.setRate':              { perm: 'accounting.fx_rates', fn: function (p, ctx) { return FX.setRate(p, ctx); } },

    // القيود والتقارير
    'journal.list':            { auth: true, lock: false, fn: function (p) { return JOURNAL.list(p); } },
    'journal.get':             { auth: true, lock: false, fn: function (p) { return JOURNAL.get(p.entry_id); } },
    'journal.create':          { perm: 'accounting.manual_journal', idem: true, fn: function (p, ctx) { ctx.client_op_id = p.client_op_id; return JOURNAL.create(p, ctx); } },
    'journal.post':            { perm: 'accounting.post', fn: function (p, ctx) { return JOURNAL.post(p.entry_id, ctx); } },
    'journal.reverse':         { perm: 'accounting.reverse', fn: function (p, ctx) { return JOURNAL.reverse(p.entry_id, p.reason, ctx); } },
    'journal.trialBalance':    { perm: 'reports.financial', lock: false, fn: function (p) { return JOURNAL.trialBalance(p); } },
    'journal.ledger':          { perm: 'reports.financial', lock: false, fn: function (p) { return JOURNAL.ledger(p); } },

    // الفترات
    'periods.list':            { auth: true, lock: false, fn: function () { return PERIODS.list(); } },
    'periods.close':           { perm: 'accounting.period_close', fn: function (p, ctx) { return PERIODS.close(p.year, p.month, p, ctx); } },
    'periods.reopen':          { perm: 'accounting.period_reopen', fn: function (p, ctx) { return PERIODS.reopen(p.year, p.month, p.reason, ctx); } },

    /* ====== M4: تقييم العملات، الديون الهالكة، التقارير الكاملة، التنبيهات ====== */
    'fx.reval.run':            { perm: 'accounting.period_close', fn: function (p, ctx) { return REVAL.run(p, ctx); } },
    'fx.reval.list':           { perm: 'reports.financial', lock: false, fn: function () { return REVAL.list(); } },

    'debts.cases.scan':        { perm: 'debts.case_manage', fn: function (p, ctx) { return DEBTS.scanCases(ctx); } },
    'debts.cases.list':        { perm: 'debts.case_manage', lock: false, fn: function () { return DEBTS.casesList(); } },
    'debts.provision.run':     { perm: 'debts.provision_run', fn: function (p, ctx) { return DEBTS.provisionRun(p, ctx); } },
    'debts.provision.list':    { perm: 'debts.case_manage', lock: false, fn: function () { return DEBTS.provisionsList(); } },
    'debts.writeoffs.request': { perm: 'debts.writeoff_request', fn: function (p, ctx) { return DEBTS.writeoffRequest(p, ctx); } },
    'debts.writeoffs.list':    { perm: 'debts.case_manage', lock: false, fn: function () { return DEBTS.writeoffsList(); } },
    'debts.writeoffs.post':    { perm: 'debts.writeoff_approve', fn: function (p, ctx) { return DEBTS.writeoffPost(p, ctx); } },
    'debts.recoveries.create': { perm: 'debts.recovery', fn: function (p, ctx) { return DEBTS.recoveryCreate(p, ctx); } },
    'debts.recoveries.list':   { perm: 'debts.case_manage', lock: false, fn: function () { return DEBTS.recoveriesList(); } },

    'attachments.add':         { perm: 'debts.writeoff_request', fn: function (p, ctx) { return ATTACH.add(p, ctx); } },
    'attachments.list':        { auth: true, lock: false, fn: function (p) { return ATTACH.list(p); } },

    'reports.income':          { perm: 'reports.financial', lock: false, fn: function (p) { return REPORTS2.incomeStatement(p); } },
    'reports.balance':         { perm: 'reports.financial', lock: false, fn: function (p) { return REPORTS2.balanceSheet(p); } },
    'reports.profitability':   { perm: 'reports.financial', lock: false, fn: function (p) { return REPORTS2.profitability(p); } },
    'reports.control':         { perm: 'audit.view', lock: false, fn: function () { return REPORTS2.control(); } },
    'reports.liquidity':       { perm: 'reports.financial', lock: false, fn: function (p) { return REPORTS2.liquidity(p); } },
    'reports.supplierPriority':{ perm: 'reports.financial', lock: false, fn: function () { return REPORTS2.supplierPriority(); } },
    'reports.fxGains':         { perm: 'reports.financial', lock: false, fn: function () { return REPORTS2.fxGains(); } },

    'alerts.list':             { auth: true, lock: false, fn: function () { return DB.readAll('alerts').slice(-100).reverse(); } },
    'alerts.resolve':          { perm: 'admin.settings', fn: function (p, ctx) { return DB.update('alerts', p.id, { status: 'resolved', resolved_by: ctx.user_id }, ctx); } },

    /* ====== M5: المحافظ الإلكترونية ====== */
    'wallets.list':            { auth: true, lock: false, fn: function () { return WALLETS.list(); } },
    'wallets.create':          { perm: 'wallets.manage', fn: function (p, ctx) { return WALLETS.create(p, ctx); } },
    'wallets.update':          { perm: 'wallets.manage', fn: function (p, ctx) { return WALLETS.update(p.id, p, ctx); } },
    'wallets.setStatus':       { perm: 'wallets.manage', fn: function (p, ctx) { return WALLETS.setStatus(p.id, p.status, p.reason, ctx); } },
    'wallets.channels.set':    { perm: 'wallets.manage', fn: function (p, ctx) { return WALLETS.setChannel(p, ctx); } },
    'wallets.channels.list':   { auth: true, lock: false, fn: function (p) { return WALLETS.channelsList(p.wallet_id); } },
    'wallets.templates.list':  { auth: true, lock: false, fn: function (p) { return WALLETS.templatesList(p); } },
    'wallets.templates.set':   { perm: 'wallets.manage', fn: function (p, ctx) { return WALLETS.templateSet(p, ctx); } },
    'wallets.devices.list':    { perm: 'wallets.devices', lock: false, fn: function () { return WALLETS.devicesList(); } },
    'wallets.devices.create':  { perm: 'wallets.devices', fn: function (p, ctx) { return WALLETS.deviceCreate(p, ctx); } },
    'wallets.deviceHeartbeat': { auth: false, fn: function (p) { return WALLETS.deviceHeartbeat(p); } },
    'wallets.receive.device':  { auth: false, lock: false, fn: function (p) { return WALLETS.deviceReceive(p); } },
    'wallets.receive.webhook': { auth: false, lock: false, fn: function (p) { return WALLETS.webhookReceive(p); } },
    'wallets.receive.manual':  { perm: 'wallets.notifications_view', lock: false, fn: function (p, ctx) { return WALLETS.manualReceive(p, ctx); } },
    'wallets.notifications.list': { perm: 'wallets.notifications_view', lock: false, fn: function (p) { return WALLETS.notificationsList(p); } },
    'wallets.notifications.match': { perm: 'wallets.match', fn: function (p, ctx) { return WALLETS.manualMatch(p, ctx); } },
    'wallets.notifications.approve': { perm: 'wallets.post_approve', lock: false, fn: function (p, ctx) { return WALLETS.approveNotification(p, ctx); } },
    'wallets.notifications.reject': { perm: 'wallets.match', fn: function (p, ctx) { return WALLETS.rejectNotification(p, ctx); } },
    'wallets.scores.run':      { perm: 'wallets.manage', lock: false, fn: function (p, ctx) { return WALLETS.scoreRun(p, ctx); } },
    'wallets.scores.list':     { auth: true, lock: false, fn: function (p) { return WALLETS.scoresList(p); } },
    'wallets.scores.decide':   { perm: 'wallets.manage', fn: function (p, ctx) { return WALLETS.scoreDecide(p, ctx); } },
    'wallets.webhookToken':    { perm: 'wallets.devices', lock: false, fn: function () { return { token: WALLETS.webhookToken() }; } },

    /* ====== M6: المزامنة للعمل دون اتصال ====== */
    'sync.pull':               { auth: true, lock: false, fn: function (p, ctx) { return SYNC.pull(p, ctx); } },
    'sync.push':               { auth: true, lock: false, fn: function (p, ctx) { return SYNC.pushBatch(p, ctx); } },
    'sync.status':             { auth: true, lock: false, fn: function (p, ctx) { return SYNC.status(p, ctx); } },

    // سجل التدقيق
    'audit.list':              { perm: 'audit.view', lock: false, fn: function (p) { return AUDIT.list(p); } },

    /* ====== M3: المخزون والفواتير والسندات والأطراف والموافقات ====== */
    'inventory.categories.list': { auth: true, lock: false, fn: function () { return INVENTORY.categoriesList(); } },
    'inventory.categories.create': { perm: 'inventory.items', fn: function (p, ctx) { return INVENTORY.categoryCreate(p, ctx); } },
    'inventory.units.list':      { auth: true, lock: false, fn: function () { return INVENTORY.unitsList(); } },
    'inventory.units.create':    { perm: 'inventory.items', fn: function (p, ctx) { return INVENTORY.unitCreate(p, ctx); } },
    'inventory.items.list':      { auth: true, lock: false, fn: function (p) { return INVENTORY.itemsList(p); } },
    'inventory.items.create':    { perm: 'inventory.items', fn: function (p, ctx) { return INVENTORY.itemCreate(p, ctx); } },
    'inventory.items.update':    { perm: 'inventory.items', fn: function (p, ctx) { return INVENTORY.itemUpdate(p.id, p, ctx); } },
    'inventory.itemUnits.set':   { perm: 'inventory.items', fn: function (p, ctx) { return INVENTORY.itemUnitsSet(p, ctx); } },
    'inventory.itemUnits.get':   { auth: true, lock: false, fn: function (p) { return INVENTORY.itemUnits(p.item_id); } },
    'inventory.prices.set':      { perm: 'inventory.items', fn: function (p, ctx) { return INVENTORY.priceSet(p, ctx); } },
    'inventory.prices.list':     { auth: true, lock: false, fn: function (p) { return INVENTORY.pricesList(p.item_id); } },
    'inventory.lookupBarcode':   { auth: true, lock: false, fn: function (p) { return INVENTORY.lookupBarcode(p.barcode, p.price_level, p.currency); } },
    'inventory.moves.list':      { auth: true, lock: false, fn: function (p) { return INVENTORY.movesList(p); } },
    'inventory.reorderReport':   { auth: true, lock: false, fn: function () { return INVENTORY.reorderReport(); } },
    'inventory.counts.create':   { perm: 'inventory.items', fn: function (p, ctx) { return INVENTORY.countCreate(p, ctx); } },
    'inventory.counts.setLines': { perm: 'inventory.items', fn: function (p, ctx) { return INVENTORY.countSetLines(p, ctx); } },
    'inventory.counts.post':     { perm: 'inventory.count_post', fn: function (p, ctx) { return INVENTORY.countPost(p, ctx); } },
    'inventory.integrityCheck':  { perm: 'inventory.count_post', lock: false, fn: function () { return INVENTORY.integrityCheck(); } },

    'parties.customers.list':    { auth: true, lock: false, fn: function (p) { return PARTIES.customersList(p); } },
    'parties.customers.create':  { perm: 'customers.manage', fn: function (p, ctx) { return PARTIES.customerCreate(p, ctx); } },
    'parties.customers.update':  { perm: 'customers.manage', fn: function (p, ctx) { return PARTIES.customerUpdate(p.id, p, ctx); } },
    'parties.suppliers.list':    { auth: true, lock: false, fn: function (p) { return PARTIES.suppliersList(p); } },
    'parties.suppliers.create':  { perm: 'suppliers.manage', fn: function (p, ctx) { return PARTIES.supplierCreate(p, ctx); } },
    'parties.suppliers.update':  { perm: 'suppliers.manage', fn: function (p, ctx) { return PARTIES.supplierUpdate(p.id, p, ctx); } },
    'parties.statement':         { perm: 'reports.financial', lock: false, fn: function (p) { return PARTIES.statement(p); } },
    'parties.aging':             { perm: 'reports.financial', lock: false, fn: function (p) { return PARTIES.aging(p); } },

    'approvals.list':            { auth: true, lock: false, fn: function (p) { return APPROVALS.list(p); } },
    'approvals.approve':         { auth: true, fn: function (p, ctx) { return APPROVALS.approve(p, ctx); } },
    'approvals.reject':          { auth: true, fn: function (p, ctx) { return APPROVALS.reject(p, ctx); } },

    'invoices.create':           { perm: 'pos.sell', idem: true, fn: function (p, ctx) { ctx.client_op_id = p.client_op_id; return INVOICES.createSale(p, ctx); } },
    'invoices.returns.create':   { perm: 'invoices.return', idem: true, fn: function (p, ctx) { return INVOICES.createSaleReturn(p, ctx); } },
    'purchases.create':          { perm: 'purchases.manage', idem: true, fn: function (p, ctx) { return INVOICES.createPurchase(p, ctx); } },
    'purchases.returns.create':  { perm: 'purchases.manage', idem: true, fn: function (p, ctx) { return INVOICES.createPurchaseReturn(p, ctx); } },
    'invoices.void':             { perm: 'invoices.void', fn: function (p, ctx) { return INVOICES.voidSale(p.id, p.reason, ctx); } },
    'invoices.list':             { auth: true, lock: false, fn: function (p) { return INVOICES.list(p); } },
    'invoices.get':              { auth: true, lock: false, fn: function (p) { return INVOICES.get(p.id); } },

    'payments.create':           { perm: 'cash.receipt', idem: true, fn: function (p, ctx) { if (str_(p.class) === 'payment' && !PERMS.has(ctx.user, 'cash.payment')) throw err_('PERMISSION_DENIED', 'لا تملك صلاحية سند صرف'); return PAYMENTS.create(p, ctx); } },
    'payments.list':             { auth: true, lock: false, fn: function (p) { return PAYMENTS.list(p); } },
    'payments.get':              { auth: true, lock: false, fn: function (p) { return PAYMENTS.get(p.id); } },

    'reports.salesDaily':        { perm: 'reports.sales', lock: false, fn: function (p) { return REPORTS.salesDaily(p); } },
    'reports.cashBalances':      { auth: true, lock: false, fn: function () { return REPORTS.cashBalances(); } },
    'reports.posSnapshot':       { auth: true, lock: false, fn: function () { return REPORTS.posSnapshot(); } },
    'cash.accounts.list':        { auth: true, lock: false, fn: function () { return CASH.list(); } },
    'cash.accounts.create':      { perm: 'admin.settings', fn: function (p, ctx) { return CASH.create(p, ctx); } },
    'cash.accounts.archive':     { perm: 'admin.settings', fn: function (p, ctx) { return CASH.archive(p.id, p.reason, ctx); } }
  };
}

function route_(body) {
  try {
    var reg = apiRegistry_();
    var spec = reg[str_(body.action)];
    if (!spec) return { ok: false, error: { code: 'NO_ACTION', message_ar: 'عملية غير معروفة: ' + str_(body.action) } };

    var ctx = null;
    if (spec.auth !== false) {
      ctx = AUTH.contextFromToken(body.session_token, body.device_id);
    } else {
      ctx = { user_id: '', device_id: str_(body.device_id || '') };
    }

    if (spec.perm && !PERMS.has(ctx.user, spec.perm)) {
      if (ctx.user_id) writeAudit_(ctx, 'denied', str_(body.action), '', null, null, '');
      return { ok: false, error: { code: 'PERMISSION_DENIED', message_ar: 'لا تملك صلاحية: ' + spec.perm, permission: spec.perm } };
    }

    var result;
    if (spec.idem && str_(body.client_op_id)) {
      result = DB.withIdempotency(str_(body.client_op_id), str_(body.action), body.params, ctx, function () {
        return spec.fn(body.params || {}, ctx);
      });
      if (result && result.__duplicate) {
        return { ok: true, duplicate: true, data: result.result };
      }
    } else if (spec.lock === false) {
      result = spec.fn(body.params || {}, ctx);
    } else {
      result = DB.withLock(function () { return spec.fn(body.params || {}, ctx); });
    }
    return { ok: true, data: result };
  } catch (err) {
    return envelopeErr_(err);
  }
}

/* ————— لقطة إقلاع الواجهة ————— */

var META = (function () {
  function snapshot() {
    var base = SETTINGS.baseCurrency();
    var currencies = DB.find('currencies', function (c) { return truthy_(c.is_active); })
      .map(function (c) { return { code: str_(c.code), name_ar: c.name_ar, symbol: c.symbol, decimals: num_(c.decimals), is_base: str_(c.code) === base }; });
    var fxLatest = {};
    currencies.forEach(function (c) {
      if (str_(c.code) === base) return;
      var l = FX.latestFor(str_(c.code));
      if (l) fxLatest[str_(c.code)] = { date: l.date, rate_to_base: l.rate_to_base };
    });
    var accounts = DB.find('accounts', function (a) { return truthy_(a.is_active) && truthy_(a.is_leaf); })
      .map(function (a) { return { id: a.id, code: a.code, name_ar: a.name_ar, type: a.type }; });
    accounts.sort(function (a, b) { return str_(a.code).localeCompare(str_(b.code), 'en'); });
    var periods = PERIODS.list().slice(0, 24);
    return {
      server_time: nowISO_(),
      today: todayISO_(),
      app: CFG.APP, version: CFG.VERSION,
      base_currency: base,
      currencies: currencies,
      fx_latest: fxLatest,
      accounts: accounts,
      periods: periods,
      settings: SETTINGS.all(),
      counts: {
        users: DB.readAll('users').length,
        accounts: DB.readAll('accounts').length,
        entries: DB.readAll('journal_entries').length
      }
    };
  }
  return { snapshot: snapshot };
})();

// ═══════════════════ init.gs ═══════════════════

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
