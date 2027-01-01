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
