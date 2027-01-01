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
