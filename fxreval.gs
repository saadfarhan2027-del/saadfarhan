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
