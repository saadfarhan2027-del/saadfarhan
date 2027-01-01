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
