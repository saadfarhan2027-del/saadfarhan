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
