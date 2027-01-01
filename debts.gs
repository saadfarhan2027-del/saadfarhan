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
