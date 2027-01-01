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
