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
