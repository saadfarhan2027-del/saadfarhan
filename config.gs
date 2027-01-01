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
