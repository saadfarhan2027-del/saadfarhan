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
