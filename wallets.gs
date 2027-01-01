/** ============================================================
 * wallets.gs — المحافظ الإلكترونية: سجل المحافظ (بلا أسماء في الكود)، القنوات الثلاث،
 * أنبوب الإشعارات (استقبال خام → منع تكرار → تحليل → تحقق → مطابقة → مقترح → اعتماد → ترحيل)،
 * الأجهزة الموقعة HMAC، التقييم الدوري. الأسرار في Script Properties فقط.
 * ملاحظة صريحة: تطبيقات ويب Apps Script لا تُظهر ترويسات HTTP — لذا توقيع واتساب الرسمي
 * (X-Hub-Signature-256) غير قابل للتحقق هنا؛ البديل المنفذ: رمز سري في رابط الويب هوك
 * (token) يُضبط في لوحة ميتا. للتحقق الصارم بالترويسة يلزم وسيط (Cloud Function) لاحقًا.
 * ============================================================ */

var WALLETS = (function () {

  function bd_() { return JOURNAL.baseDecimals(); }
  function hex_(bytes) {
    // حلقة صريحة (لا .map) لأن سلوك Buffer.map يضغط القيم لأرقام في بعض البيئات
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      var s = (bytes[i] & 0xFF).toString(16);
      out += s.length < 2 ? '0' + s : s;
    }
    return out;
  }
  function sha256_(text) {
    return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, str_(text), Utilities.Charset.UTF_8));
  }
  function props_() { return PropertiesService.getScriptProperties(); }

  /* ============ سجل المحافظ ============ */

  function list() {
    return DB.readAll('wallets').map(function (w) {
      var box = DB.byId('cash_accounts', w.gl_cash_account_id);
      var balance = 0;
      if (box) DB.find('journal_lines', function (l) { return str_(l.account_id) === str_(box.gl_account_id); })
        .forEach(function (l) { balance += num_(l.debit_base) - num_(l.credit_base); });
      return {
        id: w.id, code: w.code, name: w.name, status: w.status,
        supported_currencies: w.supported_currencies, cash_account_id: w.gl_cash_account_id,
        cash_account_name: box ? box.name : '',
        channels: w.channels, per_txn_limit: w.per_txn_limit, daily_limit: w.daily_limit,
        fees: w.fees, liquidity_rating: num_(w.liquidity_rating), support_rating: num_(w.support_rating),
        balance_base: round_(balance, bd_()),
        activated_at: w.activated_at, activated_by: w.activated_by, activation_reason: w.activation_reason,
        suspended_at: w.suspended_at, suspended_reason: w.suspended_reason, archived_at: w.archived_at
      };
    });
  }

  function byId_(id) { return DB.byId('wallets', id); }
  function assertActive_(w) {
    if (!w || str_(w.status) !== 'active') throw err_('WALLET_INACTIVE', 'المحفظة غير مفعّلة (الحالة: ' + (w ? w.status : '—') + ')');
  }

  /** إنشاء محفظة: ينشئ حساب دفتر تحت 1120 + صندوق من نوع wallet تلقائيًا */
  function create(p, ctx) {
    var code = str_(p.code).trim(), name = str_(p.name).trim();
    if (!code || !name) throw err_('VALIDATION', 'كود واسم المحفظة مطلوبان');
    if (DB.find('wallets', function (w) { return str_(w.code) === code; }).length)
      throw err_('VALIDATION', 'كود المحفظة مستخدم مسبقًا');
    var ccys = p.supported_currencies || [SETTINGS.baseCurrency()];
    ccys.forEach(function (c) {
      if (!DB.find('currencies', function (x) { return str_(x.code) === str_(c) && truthy_(x.is_active); }).length)
        throw err_('VALIDATION', 'عملة غير صالحة: ' + c);
    });
    // مجموعة 1120 عند غيابها
    var group = ACCOUNTS.byCode('1120');
    if (!group) {
      var parent = ACCOUNTS.byCode('11');
      if (!parent) throw err_('CONFIG', 'المجموعة 11 غير موجودة');
      group = ACCOUNTS.create({ code: '1120', name_ar: 'المحافظ الإلكترونية', type: 'asset', parent_id: parent.id, is_leaf: false }, ctx);
    }
    var seq = 1;
    DB.readAll('accounts').forEach(function (a) {
      if (/^112\d$/.test(str_(a.code))) seq = Math.max(seq, parseInt(str_(a.code).charAt(3), 10) + 1);
    });
    var glCode = '112' + seq;
    var gl = ACCOUNTS.create({ code: glCode, name_ar: 'محفظة ' + name, type: 'asset', parent_id: group.id, is_leaf: true, is_monetary_fx: true }, ctx);
    var box = DB.insert('cash_accounts', {
      id: uuid_(), code: 'WAL-' + code, name: 'محفظة ' + name, type: 'wallet',
      wallet_id: '', currency: str_(ccys[0]), gl_account_id: gl.id, is_active: true
    }, ctx);

    var row = {
      id: uuid_(), code: code, name: name, status: 'trial',
      supported_currencies: ccys, gl_cash_account_id: box.id,
      channels: { sms: 'unconfigured', whatsapp: 'unconfigured', api: 'unconfigured' },
      per_txn_limit: p.per_txn_limit || null, daily_limit: p.daily_limit || null,
      fees: p.fees || null,
      activated_at: '', activated_by: '', activation_reason: '',
      suspended_at: '', suspended_reason: '', archived_at: '',
      liquidity_rating: 5, support_rating: 5
    };
    DB.insert('wallets', row, ctx);
    DB.update('cash_accounts', box.id, { wallet_id: row.id }, ctx);
    writeAudit_(ctx, 'wallets.create', 'wallets', row.id, null, { code: code, name: name, gl: glCode }, str_(p.reason || ''));
    return row;
  }

  function update(id, p, ctx) {
    var w = byId_(id);
    if (!w) throw err_('NOT_FOUND', 'محفظة غير موجودة');
    var after = {};
    if (p.name !== undefined) after.name = str_(p.name);
    if (p.per_txn_limit !== undefined) after.per_txn_limit = p.per_txn_limit;
    if (p.daily_limit !== undefined) after.daily_limit = p.daily_limit;
    if (p.fees !== undefined) after.fees = p.fees;
    if (p.liquidity_rating !== undefined) after.liquidity_rating = num_(p.liquidity_rating);
    if (p.support_rating !== undefined) after.support_rating = num_(p.support_rating);
    DB.update('wallets', id, after, ctx);
    writeAudit_(ctx, 'wallets.update', 'wallets', id, null, after, str_(p.reason || ''));
    return DB.byId('wallets', id);
  }

  /** تغيير الحالة: تجريبية/مفعّلة/محدودة/موقوفة/مؤرشفة — لا حذف نهائي أبدًا */
  function setStatus(id, status, reason, ctx) {
    var w = byId_(id);
    if (!w) throw err_('NOT_FOUND', 'محفظة غير موجودة');
    var allowed = ['trial', 'active', 'limited', 'suspended', 'archived'];
    if (allowed.indexOf(status) < 0) throw err_('VALIDATION', 'حالة غير صالحة: ' + status);
    if (status === 'active' && str_(w.status) === 'archived')
      throw err_('VALIDATION', 'محفظة مؤرشفة لا تُعاد للتفعيل — أنشئ سجلًا جديدًا');
    if ((status === 'active' || status === 'limited') && !str_(reason))
      throw err_('VALIDATION', 'سبب التفعيل إلزامي (يُسجل في التدقيق)');
    var after = { status: status };
    if (status === 'active') { after.activated_at = nowISO_(); after.activated_by = ctx.user_id; after.activation_reason = str_(reason); }
    if (status === 'suspended') { after.suspended_at = nowISO_(); after.suspended_reason = str_(reason); }
    if (status === 'archived') after.archived_at = nowISO_();
    DB.update('wallets', id, after, ctx);
    if (status === 'suspended') {
      var box = DB.byId('cash_accounts', w.gl_cash_account_id);
      var bal = 0;
      if (box) DB.find('journal_lines', function (l) { return str_(l.account_id) === str_(box.gl_account_id); })
        .forEach(function (l) { bal += num_(l.debit_base) - num_(l.credit_base); });
      if (Math.abs(bal) > 0.01) {
        DB.insert('alerts', {
          id: uuid_(), created_at: nowISO_(), type: 'wallet_suspended_balance', severity: 'high',
          entity_type: 'wallets', entity_id: id,
          message_ar: 'المحفظة ' + w.name + ' موقوفة وبرصيد متبقٍ: ' + bal + ' — راجع السحب',
          data: { balance: bal }, status: 'new', resolved_by: ''
        }, null);
      }
    }
    writeAudit_(ctx, 'wallets.set_status', 'wallets', id, { status: w.status }, { status: status }, str_(reason || ''));
    return DB.byId('wallets', id);
  }

  /* ============ القنوات والقوالب ============ */

  function setChannel(p, ctx) {
    var w = byId_(str_(p.wallet_id));
    if (!w) throw err_('NOT_FOUND', 'محفظة غير موجودة');
    var ch = str_(p.channel);
    if (['sms', 'whatsapp', 'api'].indexOf(ch) < 0) throw err_('VALIDATION', 'قناة غير صالحة');
    var channels = w.channels || {};
    channels[ch] = str_(p.status || 'active'); // unconfigured | active | disabled
    var patch = { channels: channels };
    if (p.approved_senders !== undefined) patch['approved_senders_' + ch] = p.approved_senders;
    DB.update('wallets', w.id, patch, ctx);
    // المرسلون المعتمدون والتهيئة في جدول القنوات التفصيلي
    var hit = DB.find('wallet_channels', function (c) {
      return str_(c.wallet_id) === str_(w.id) && str_(c.channel) === ch;
    });
    var row = {
      wallet_id: w.id, channel: ch, status: str_(p.status || 'active'),
      config: p.config || {}, approved_senders: p.approved_senders || [],
      template_id: str_(p.template_id || ''), last_event_at: nowISO_()
    };
    if (hit.length) DB.update('wallet_channels', hit[0].id, row, ctx);
    else { row.id = uuid_(); DB.insert('wallet_channels', row, ctx); }
    writeAudit_(ctx, 'wallets.channel_set', 'wallet_channels', w.id + '/' + ch, null, row, str_(p.reason || ''));
    return row;
  }

  function channelsList(walletId) {
    return DB.find('wallet_channels', function (c) { return str_(c.wallet_id) === str_(walletId); });
  }

  function templatesList(p) {
    return DB.find('wallet_templates', function (t) { return !str_(p.wallet_id) || str_(t.wallet_id) === str_(p.wallet_id); });
  }

  function templateSet(p, ctx) {
    var w = byId_(str_(p.wallet_id));
    if (!w) throw err_('NOT_FOUND', 'محفظة غير موجودة');
    var ch = str_(p.channel);
    if (['sms', 'whatsapp', 'api', 'manual'].indexOf(ch) < 0) throw err_('VALIDATION', 'قناة غير صالحة');
    // فحص صحة النمط
    try { new RegExp(str_(p.pattern)); } catch (e) { throw err_('VALIDATION', 'نمط Regex غير صالح: ' + e.message); }
    var hit = DB.find('wallet_templates', function (t) {
      return str_(t.wallet_id) === str_(w.id) && str_(t.channel) === ch && truthy_(t.is_active);
    });
    hit.forEach(function (t) { DB.update('wallet_templates', t.id, { is_active: false }, ctx); }); // إصدار جديد يلغي القديم
    var row = {
      id: uuid_(), wallet_id: w.id, channel: ch,
      version: num_(p.version) || (hit.length ? num_(hit[0].version) + 1 : 1),
      pattern: str_(p.pattern), field_map: p.field_map || {},
      currency_code: str_(p.currency_code || ''), is_active: true
    };
    DB.insert('wallet_templates', row, ctx);
    writeAudit_(ctx, 'wallets.template_set', 'wallet_templates', row.id, null, { pattern: row.pattern, version: row.version }, str_(p.reason || ''));
    return row;
  }

  /** تطبيق قالب على نص: يعيد الحقول المستخرجة أو null */
  function parseWithTemplate_(tpl, rawText) {
    var re = new RegExp(str_(tpl.pattern), 'i');
    var m = str_(rawText).match(re);
    if (!m) return null;
    var fm = tpl.field_map || {};
    function val(key) {
      var spec = str_(fm[key] || '');
      if (/^g\d+$/.test(spec)) { var idx = parseInt(spec.slice(1), 10); return m[idx] !== undefined ? str_(m[idx]).trim() : ''; }
      if (/^literal:/.test(spec)) return spec.slice('literal:'.length); // قيمة حرفية
      return spec;
    }
    var amount = num_(val('amount'));
    if (!(amount > 0)) return null;
    return {
      amount: amount,
      currency: str_(val('currency')) || str_(tpl.currency_code) || SETTINGS.baseCurrency(),
      reference: str_(val('reference')),
      sender_phone: str_(val('sender_phone')),
      ts: str_(val('ts'))
    };
  }

  /* ============ الأجهزة (التقاط SMS) ============ */

  function devicesList() {
    return DB.readAll('devices').map(function (d) {
      return {
        id: d.id, name: d.name, platform: d.platform, status: d.status,
        allowed_wallet_ids: d.allowed_wallet_ids, last_heartbeat_at: d.last_heartbeat_at,
        secret_ref: d.secret_ref_name
      };
    });
  }

  /** تسجيل جهاز: سر عشوائي يُخزن في Properties ويُعاد مرة واحدة فقط */
  function deviceCreate(p, ctx) {
    var name = str_(p.name).trim();
    if (!name) throw err_('VALIDATION', 'اسم الجهاز مطلوب');
    var secret = 'dk_' + uuid_() + uuid_();
    var row = {
      id: uuid_(), name: name, platform: str_(p.platform || 'android'),
      secret_ref_name: 'DEV_SECRET_' + uuid_(), status: 'active',
      allowed_wallet_ids: p.allowed_wallet_ids || [], last_heartbeat_at: '', registered_by: ctx.user_id
    };
    DB.insert('devices', row, ctx);
    props_().setProperty(row.secret_ref_name, secret);
    writeAudit_(ctx, 'wallets.device_create', 'devices', row.id, null, { name: name }, '');
    return { device: row, secret: secret };
  }

  /** نبضة الجهاز: موقعة مثل الاستقبال (HMAC على النص 'hb') */
  function deviceHeartbeat(p) {
    verifyDevice_(str_(p.device_id), 'hb', str_(p.signature));
    DB.update('devices', str_(p.device_id), { last_heartbeat_at: nowISO_() }, null);
    return { ok: true };
  }

  /** التحقق من توقيع الجهاز: HMAC-SHA256(نص الحمولة، السر) */
  function verifyDevice_(deviceId, payloadText, signature) {
    var d = DB.byId('devices', str_(deviceId));
    if (!d || str_(d.status) !== 'active') throw err_('AUTH', 'جهاز غير مسجل أو موقوف: ' + deviceId);
    var secret = props_().getProperty(d.secret_ref_name);
    if (!secret) throw err_('AUTH', 'سر الجهاز مفقود');
    var expected = hex_(Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_256, str_(payloadText), secret));
    if (expected !== str_(signature)) throw err_('AUTH', 'توقيع الجهاز غير صالح');
    return d;
  }

  /* ============ أنبوب الإشعارات ============ */

  function insertAlertOnce_(type, entity, msg, data) {
    var existing = DB.find('alerts', function (a) {
      return str_(a.type) === type && str_(a.entity_id) === str_(entity) && str_(a.status) === 'new';
    });
    if (existing.length) return;
    DB.insert('alerts', {
      id: uuid_(), created_at: nowISO_(), type: type, severity: 'high',
      entity_type: 'wallets', entity_id: str_(entity), message_ar: msg, data: data || {}, status: 'new', resolved_by: ''
    }, null);
  }

  /**
   * الاستقبال الموحد — ثلاثة مصادر:
   * - جهاز SMS: auth Device (HMAC) — channel 'sms'
   * - واتساب: رمز سري في رابط الويب هوك — channel 'whatsapp'
   * - يدوي: جلسة مستخدم بصلاحية الاستقبال — channel 'manual' (مصنّف ومظلل كيدوي)
   */
  function receive(p, ctx, channel) {
    return DB.withLock(function () {
      var raw = str_(p.raw_text || '').trim();
      var sender = str_(p.sender_raw || '');
      if (!raw) throw err_('VALIDATION', 'النص الخام مطلوب');

      // 1) تحديد المحفظة: صريحًا أو عبر قائمة المرسلين المعتمدين
      var wallet = null;
      if (str_(p.wallet_id)) wallet = byId_(str_(p.wallet_id));
      if (!wallet && sender) {
        var chans = DB.find('wallet_channels', function (c) {
          return (c.approved_senders || []).some(function (s) { return str_(s) === sender; });
        });
        if (chans.length) wallet = byId_(chans[0].wallet_id);
      }

      var row = {
        id: uuid_(), received_at: nowISO_(), channel: channel,
        device_id: ctx && ctx.device_id ? str_(ctx.device_id) : '',
        wallet_id: wallet ? wallet.id : '',
        sender_raw: sender, raw_text: raw,
        body_hash: sha256_(channel + '|' + sender + '|' + raw + '|' + str_(p.device_ts || '')),
        external_id: str_(p.external_id || ''),
        status: 'received', parse_result: {}, confidence: 0,
        reject_reason: '', matched_payment_id: '', processed_by: '', posted_journal_id: ''
      };

      // 2) منع التكرار
      var dupe = DB.find('wallet_notifications', function (n) { return str_(n.body_hash) === row.body_hash; });
      if (dupe.length) {
        row.status = 'duplicate';
        row.reject_reason = 'مكرر — نفس بصمة الرسالة';
        DB.insert('wallet_notifications', row, ctx);
        insertAlertOnce_('wallet_duplicates', wallet ? wallet.id : 'unknown', 'إشعارات مكررة متكررة — مؤشر خطر', { sender: sender });
        return { status: 'duplicate', notification_id: row.id };
      }
      DB.insert('wallet_notifications', row, ctx);

      // 3) التحقق من المحفظة
      if (!wallet) {
        DB.update('wallet_notifications', row.id, { status: 'invalid', reject_reason: 'لم تُعرَّف المحفظة — المرسل غير مسجل' }, ctx);
        return { status: 'invalid', notification_id: row.id };
      }
      if (str_(wallet.status) !== 'active') {
        DB.update('wallet_notifications', row.id, { status: 'invalid', reject_reason: 'المحفظة غير مفعّلة (الحالة: ' + wallet.status + ')' }, ctx);
        return { status: 'invalid', notification_id: row.id };
      }
      var chanStatus = (wallet.channels || {})[channel];
      if (chanStatus && chanStatus !== 'active') {
        DB.update('wallet_notifications', row.id, { status: 'invalid', reject_reason: 'قناة ' + channel + ' غير مفعلة لهذه المحفظة' }, ctx);
        return { status: 'invalid', notification_id: row.id };
      }

      // 4) التحليل بالقالب — قناة manual تسقط على أي قالب نشط للمحفظة (نص ملصوق من SMS)
      var tpl = DB.find('wallet_templates', function (t) {
        return str_(t.wallet_id) === str_(wallet.id) && str_(t.channel) === channel && truthy_(t.is_active);
      })[0];
      if (!tpl && channel === 'manual') {
        tpl = DB.find('wallet_templates', function (t) {
          return str_(t.wallet_id) === str_(wallet.id) && truthy_(t.is_active);
        })[0];
      }
      var parsed = tpl ? parseWithTemplate_(tpl, raw) : null;
      if (!parsed) {
        DB.update('wallet_notifications', row.id, {
          status: 'unparseable',
          reject_reason: tpl ? 'النص لا يطابق القالب v' + tpl.version : 'لا يوجد قالب معرف لهذه القناة'
        }, ctx);
        return { status: 'unparseable', notification_id: row.id };
      }

      // 5) التحقق (المرسل/الحدود/العملة)
      var chanRow = DB.find('wallet_channels', function (c) {
        return str_(c.wallet_id) === str_(wallet.id) && str_(c.channel) === channel;
      })[0];
      var senderApproved = chanRow && chanRow.approved_senders && chanRow.approved_senders.length
        ? chanRow.approved_senders.some(function (s) { return str_(s) === sender; })
        : false;
      // القناة اليدوية ترث اعتماد المرسلين من أي قناة مضبوطة للمحفظة
      if (channel === 'manual' && !senderApproved) {
        senderApproved = DB.find('wallet_channels', function (c) {
          return str_(c.wallet_id) === str_(wallet.id) && (c.approved_senders || []).some(function (s) { return str_(s) === sender; });
        }).length > 0;
      }
      var deviceTrusted = channel === 'sms' || channel === 'whatsapp' || channel === 'api';
      var confidence = (senderApproved ? 0.5 : 0) + 0.3 + (parsed.amount > 0 ? 0.1 : 0) + (deviceTrusted ? 0.1 : 0);
      var conf = SETTINGS.get('wallet_confidence', { auto_approve: 0.9, review: 0.6 });
      var ccy = parsed.currency;
      if (!DB.find('currencies', function (c) { return str_(c.code) === ccy && truthy_(c.is_active); }).length) {
        DB.update('wallet_notifications', row.id, { status: 'invalid', reject_reason: 'عملة غير صالحة في الرسالة: ' + ccy }, ctx);
        return { status: 'invalid', notification_id: row.id };
      }
      var limits = wallet.per_txn_limit || {};
      var txnLimit = num_(limits[ccy] || 0);
      if (txnLimit > 0 && parsed.amount > txnLimit) {
        DB.update('wallet_notifications', row.id, { status: 'invalid', reject_reason: 'المبلغ يتجاوز حد العملية (' + txnLimit + ' ' + ccy + ')' }, ctx);
        return { status: 'invalid', notification_id: row.id };
      }
      var usedToday = walletUsedToday_(wallet.id, ccy);
      var daily = wallet.daily_limit || {};
      var dailyLimit = num_(daily[ccy] || 0);
      if (dailyLimit > 0 && usedToday + parsed.amount > dailyLimit) {
        DB.update('wallet_notifications', row.id, { status: 'invalid', reject_reason: 'تجاوز الحد اليومي (' + dailyLimit + ' ' + ccy + '، المستخدم ' + usedToday + ')' }, ctx);
        insertAlertOnce_('wallet_daily_limit', wallet.id, 'المحفظة ' + wallet.name + ' بلغت/اقتربت من الحد اليومي بعملة ' + ccy, {});
        return { status: 'invalid', notification_id: row.id };
      }
      if (dailyLimit > 0 && usedToday + parsed.amount > dailyLimit * 0.8) {
        insertAlertOnce_('wallet_daily_limit', wallet.id, 'اقتراب الحد اليومي للمحفظة ' + wallet.name + ' (' + ccy + ')', {});
      }
      if (!senderApproved && conf.review > 0.5) {
        DB.update('wallet_notifications', row.id, {
          status: 'invalid',
          reject_reason: 'المرسل غير معتمد لهذه المحفظة — يلزم إضافته لقائمة المعتمدين',
          parse_result: parsed, confidence: confidence
        }, ctx);
        return { status: 'invalid', notification_id: row.id };
      }

      // 6) المطابقة: مرجع → فاتورة، أو هاتف المرسل → عميل
      var party = matchParty_(parsed, wallet);
      var proposal = null;
      if (party) {
        proposal = buildProposal_(wallet, party, parsed);
      }
      DB.update('wallet_notifications', row.id, {
        status: party ? 'proposed' : 'unmatched',
        parse_result: { parsed: parsed, proposal: proposal },
        confidence: confidence,
        reject_reason: party ? '' : 'لم تُطابق للعميل — يحتاج ربطًا يدويًا'
      }, ctx);
      writeAudit_(ctx || { user_id: '' }, 'wallets.receive', 'wallet_notifications', row.id, null, { status: party ? 'proposed' : 'unmatched', amount: parsed.amount, ccy: ccy, channel: channel }, '');
      return { status: party ? 'proposed' : 'unmatched', notification_id: row.id, confidence: confidence };
    });
  }

  function walletUsedToday_(walletId, ccy) {
    var w = byId_(walletId);
    var box = DB.byId('cash_accounts', w.gl_cash_account_id);
    if (!box) return 0;
    var today = todayISO_();
    var sum = 0;
    DB.find('payments', function (r) {
      return str_(r.cash_account_id) === str_(box.id) && str_(r.currency) === ccy
        && str_(r.class) === 'receipt' && str_(r.status) === 'posted' && str_(r.date) === today;
    }).forEach(function (r) { sum += num_(r.amount); });
    return sum;
  }

  function matchParty_(parsed, wallet) {
    var custs = DB.find('customers', function (c) { return truthy_(c.is_active); });
    if (parsed.sender_phone) {
      var hit = custs.filter(function (c) { return str_(c.phone) === parsed.sender_phone; });
      if (hit.length) return hit[0];
    }
    if (parsed.reference) {
      // مرجع برقم فاتورة مفتوحة → عميلها
      var inv = DB.find('invoices', function (i) {
        return str_(i.invoice_no) === parsed.reference && str_(i.doc_class) === 'sales'
          && (str_(i.status) === 'posted' || str_(i.status) === 'partial');
      })[0];
      if (inv) return DB.byId('customers', inv.party_id);
    }
    return null;
  }

  /** بناء مقترح التحصيل: تخصيص تلقائي بالأقدم أولًا على فواتير العميل المفتوحة */
  function buildProposal_(wallet, party, parsed) {
    var box = DB.byId('cash_accounts', wallet.gl_cash_account_id);
    var open = DB.find('invoices', function (i) {
      return str_(i.party_id) === str_(party.id) && str_(i.doc_class) === 'sales'
        && (str_(i.status) === 'posted' || str_(i.status) === 'partial');
    });
    open.sort(function (a, b) { return str_(a.date).localeCompare(str_(b.date)); });
    var ccy = parsed.currency;
    var allocations = [], left = parsed.amount;
    // فواتير بنفس العملة أولًا
    open.filter(function (i) { return str_(i.currency) === ccy; }).forEach(function (i) {
      if (left <= 0) return;
      var remaining = round_(num_(i.total) - num_(i.paid_total), 10);
      var take = Math.min(remaining, left);
      if (take > 0) { allocations.push({ invoice_id: i.id, amount: round_(take, 10) }); left = round_(left - take, 10); }
    });
    return {
      party_id: party.id, party_name: party.name,
      cash_account_id: box ? box.id : '',
      currency: ccy, amount: parsed.amount,
      allocations: allocations, on_account: left
    };
  }

  /** ربط يدوي لإشعار غير مطابق → بناء مقترح للعميل المختار */
  function manualMatch(p, ctx) {
    var n = DB.byId('wallet_notifications', str_(p.notification_id));
    if (!n) throw err_('NOT_FOUND', 'إشعار غير موجود');
    if (['unmatched', 'proposed', 'invalid'].indexOf(str_(n.status)) < 0)
      throw err_('VALIDATION', 'الإشعار ليس في حالة قابلة للربط');
    var party = DB.byId('customers', str_(p.party_id));
    if (!party) throw err_('VALIDATION', 'العميل غير موجود');
    var w = n.wallet_id ? byId_(n.wallet_id) : null;
    if (!w) throw err_('VALIDATION', 'المحفظة غير معروفة لهذا الإشعار');
    var parsed = (n.parse_result || {}).parsed;
    if (!parsed) throw err_('VALIDATION', 'الإشعار غير محلول — أصلح القالب أولًا');
    var proposal = buildProposal_(w, party, parsed);
    DB.update('wallet_notifications', n.id, { status: 'proposed', parse_result: { parsed: parsed, proposal: proposal }, processed_by: ctx.user_id }, ctx);
    writeAudit_(ctx, 'wallets.manual_match', 'wallet_notifications', n.id, { status: n.status }, { party: party.name }, '');
    return { ok: true, proposal: proposal };
  }

  /** اعتماد وترحيل: صلاحية منفصلة عن الاستقبال — ينشئ سند القبض فعليًا */
  function approveNotification(p, ctx) {
    return DB.withLock(function () {
      var n = DB.byId('wallet_notifications', str_(p.notification_id));
      if (!n) throw err_('NOT_FOUND', 'إشعار غير موجود');
      if (str_(n.status) !== 'proposed') throw err_('VALIDATION', 'الإشعار ليس في حالة مقترح (الحالة: ' + n.status + ')');
      var proposal = (n.parse_result || {}).proposal;
      if (!proposal) throw err_('VALIDATION', 'لا يوجد مقترح تحصيل');
      var w = byId_(n.wallet_id);
      assertActive_(w);
      var parsed = (n.parse_result || {}).parsed;
      var usedToday = walletUsedToday_(w.id, parsed.currency);
      var daily = w.daily_limit || {};
      var dailyLimit = num_(daily[parsed.currency] || 0);
      if (dailyLimit > 0 && usedToday + parsed.amount > dailyLimit)
        throw err_('VALIDATION', 'تجاوز الحد اليومي عند الاعتماد');

      var res = PAYMENTS.create({
        class: 'receipt', party_id: proposal.party_id, method: 'wallet',
        cash_account_id: proposal.cash_account_id, currency: parsed.currency,
        amount: parsed.amount, allocations: proposal.allocations,
        reference: parsed.reference || str_(n.external_id),
        note: 'تحصيل محفظة ' + w.name + ' — إشعار ' + str_(n.id).slice(0, 8),
        wallet_notification_id: n.id
      }, ctx);

      DB.update('wallet_notifications', n.id, {
        status: 'posted', matched_payment_id: res.payment.id,
        posted_journal_id: res.journal_id, processed_by: ctx.user_id
      }, ctx);
      writeAudit_(ctx, 'wallets.approve', 'wallet_notifications', n.id, { status: 'proposed' }, { payment: res.payment.payment_no }, '');
      return { payment: res.payment, journal_id: res.journal_id };
    });
  }

  function rejectNotification(p, ctx) {
    var n = DB.byId('wallet_notifications', str_(p.notification_id));
    if (!n) throw err_('NOT_FOUND', 'إشعار غير موجود');
    if (str_(n.status) === 'posted') throw err_('VALIDATION', 'الإشعار مُرحّل — لا رفض');
    if (!str_(p.reason)) throw err_('VALIDATION', 'سبب الرفض إلزامي');
    DB.update('wallet_notifications', n.id, { status: 'rejected', reject_reason: str_(p.reason), processed_by: ctx.user_id }, ctx);
    writeAudit_(ctx, 'wallets.reject', 'wallet_notifications', n.id, { status: n.status }, { status: 'rejected' }, str_(p.reason));
    return { ok: true };
  }

  /** قائمة الإشعارات مع فلاتر الحالة + فحص نبضة الأجهزة */
  function notificationsList(p) {
    var staleMin = SETTINGS.getNum('device_stale_minutes', 30);
    DB.readAll('devices').forEach(function (d) {
      if (str_(d.status) !== 'active' || !str_(d.last_heartbeat_at)) return;
      var mins = (Date.now() - Date.parse(str_(d.last_heartbeat_at))) / 60000;
      if (mins > staleMin) {
        insertAlertOnce_('device_down', d.id, 'توقف جهاز الالتقاط «' + d.name + '» — آخر نبضة قبل ' + Math.floor(mins) + ' دقيقة', {});
      }
    });
    return DB.find('wallet_notifications', function (n) {
      if (str_(p.status) && str_(n.status) !== str_(p.status)) return false;
      if (str_(p.wallet_id) && str_(n.wallet_id) !== str_(p.wallet_id)) return false;
      return true;
    }).slice(-200).reverse().map(function (n) {
      var w = n.wallet_id ? byId_(n.wallet_id) : null;
      var pr = n.parse_result || {};
      return {
        id: n.id, received_at: n.received_at, channel: n.channel, wallet: w ? w.name : '',
        sender_raw: n.sender_raw, raw_text: n.raw_text, status: n.status,
        amount: pr.parsed ? pr.parsed.amount : null,
        currency: pr.parsed ? pr.parsed.currency : null,
        reference: pr.parsed ? pr.parsed.reference : '',
        proposal: pr.proposal || null,
        confidence: n.confidence, reject_reason: n.reject_reason,
        matched_payment_id: n.matched_payment_id
      };
    });
  }

  /* ============ التقييم الدوري ============ */

  /** درجة من 100 بأوزان الإعدادات — توصية لا تُنفذ إلا باعتماد مدير */
  function scoreRun(p, ctx) {
    return DB.withLock(function () {
      var month = isValidDateStr_(p && p.period) ? str_(p.period).slice(0, 7) : todayISO_().slice(0, 7);
      var weights = SETTINGS.get('wallet_score_weights', { reliability: 25, speed: 15, cost: 15, liquidity: 15, risk: 20, usage: 5, support: 5 });
      var wallets_ = str_(p.wallet_id) ? [byId_(p.wallet_id)] : DB.readAll('wallets').filter(function (w) { return str_(w.status) !== 'archived'; });
      var out = [];
      // إجمالي التحصيلات (لنصيب الاستخدام)
      var totalVol = {};
      DB.find('payments', function (r) { return r.class === 'receipt' && str_(r.status) === 'posted' && str_(r.date).slice(0, 7) === month; })
        .forEach(function (r) { totalVol[str_(r.currency)] = round_((totalVol[str_(r.currency)] || 0) + num_(r.amount), 2); });
      var grandTotal = Object.keys(totalVol).reduce(function (a, k) { return a + totalVol[k]; }, 0);

      wallets_.forEach(function (w) {
        if (!w) return;
        var box = DB.byId('cash_accounts', w.gl_cash_account_id);
        var notes = DB.find('wallet_notifications', function (n) {
          return str_(n.wallet_id) === str_(w.id) && str_(n.received_at).slice(0, 7) === month;
        });
        var parsedN = notes.filter(function (n) { return ['proposed', 'posted', 'unmatched', 'invalid'].indexOf(str_(n.status)) >= 0; });
        var postedN = notes.filter(function (n) { return str_(n.status) === 'posted'; });
        var dupN = notes.filter(function (n) { return str_(n.status) === 'duplicate'; });
        var latency = postedN.map(function (n) {
          var t = Date.parse(str_(n.posted_at || n.received_at)) - Date.parse(str_(n.received_at));
          return isFinite(t) ? t / 60000 : 60;
        });
        var avgLat = latency.length ? latency.reduce(function (a, b) { return a + b; }, 0) / latency.length : 120;
        var vol = {};
        if (box) DB.find('payments', function (r) {
          return str_(r.cash_account_id) === str_(box.id) && r.class === 'receipt' && str_(r.status) === 'posted' && str_(r.date).slice(0, 7) === month;
        }).forEach(function (r) { vol[str_(r.currency)] = round_((vol[str_(r.currency)] || 0) + num_(r.amount), 2); });
        var wVol = Object.keys(vol).reduce(function (a, k) { return a + vol[k]; }, 0);

        var fees = w.fees || {};
        var maxFeePct = 0;
        Object.keys(fees).forEach(function (k) { if (typeof fees[k] === 'number') maxFeePct = Math.max(maxFeePct, fees[k]); });

        var metrics = {
          reliability: parsedN.length ? round_(postedN.length / parsedN.length * 100, 1) : 100,
          speed: round_(Math.max(0, 100 - (avgLat - 10) / 110 * 100), 1),
          cost: round_(Math.max(0, 100 - maxFeePct / 3 * 100), 1),
          liquidity: num_(w.liquidity_rating) * 10,
          risk: round_(Math.max(0, 100 - (parsedN.length ? dupN.length / parsedN.length * 200 : 0)), 1),
          usage: grandTotal > 0 ? round_(wVol / grandTotal * 100, 1) : 0,
          support: num_(w.support_rating) * 10
        };
        var score = round_(
          metrics.reliability * num_(weights.reliability) / 100 +
          metrics.speed * num_(weights.speed) / 100 +
          metrics.cost * num_(weights.cost) / 100 +
          metrics.liquidity * num_(weights.liquidity) / 100 +
          metrics.risk * num_(weights.risk) / 100 +
          metrics.usage * num_(weights.usage) / 100 +
          metrics.support * num_(weights.support) / 100, 1);
        var rec = SETTINGS.get('wallet_score_recommendations', { upgrade: 80, review: 60, suspend: 40 });
        var recommendation = score >= num_(rec.upgrade) ? 'ترقية الاستخدام (رفع الحدود)'
          : score >= num_(rec.review) ? 'مستوى مقبول — متابعة'
          : score >= num_(rec.suspend) ? 'تقليل الحدود ومراجعة'
          : 'اقتراح إيقاف';
        var row = {
          id: uuid_(), wallet_id: w.id, period_month: month,
          metrics: metrics, weights: weights, score: score,
          recommendation: recommendation, computed_at: nowISO_(),
          decided_by: '', decision: '', decision_note: ''
        };
        DB.insert('wallet_scores', row, ctx);
        if (score < num_(rec.suspend)) {
          insertAlertOnce_('wallet_score_low', w.id, 'درجة المحفظة ' + w.name + ' منخفضة (' + score + ') — يوصى بمراجعتها', { score: score });
        }
        out.push({ wallet: w.name, wallet_id: w.id, score: score, metrics: metrics, recommendation: recommendation, score_id: row.id });
      });
      writeAudit_(ctx, 'wallets.score_run', 'wallet_scores', month, null, { wallets: out.length }, '');
      return { period: month, results: out };
    });
  }

  function scoresList(p) {
    return DB.find('wallet_scores', function (s) {
      return !str_(p.wallet_id) || str_(s.wallet_id) === str_(p.wallet_id);
    }).slice(-100).reverse().map(function (s) {
      var w = byId_(s.wallet_id);
      return {
        id: s.id, wallet: w ? w.name : s.wallet_id, period_month: s.period_month,
        metrics: s.metrics, weights: s.weights, score: s.score,
        recommendation: s.recommendation, decided_by: s.decided_by,
        decision: s.decision, decision_note: s.decision_note
      };
    });
  }

  /** قرار المدير على التوصية: ترقية/تخفيض/إيقاف — لا يُنفذ إلا باعتماده */
  function scoreDecide(p, ctx) {
    var s = DB.byId('wallet_scores', str_(p.score_id));
    if (!s) throw err_('NOT_FOUND', 'تقييم غير موجود');
    if (str_(s.decision)) throw err_('VALIDATION', 'التقييم حُسم مسبقًا');
    var decision = str_(p.decision);
    var w = byId_(s.wallet_id);
    if (!w) throw err_('NOT_FOUND', 'محفظة غير موجودة');
    if (decision === 'approve_suspend') setStatus(w.id, 'suspended', str_(p.note || 'قرار تقييم ' + s.period_month), ctx);
    else if (decision === 'approve_limit') setStatus(w.id, 'limited', str_(p.note || 'قرار تقييم ' + s.period_month), ctx);
    else if (decision === 'approve_upgrade') setStatus(w.id, 'active', str_(p.note || 'قرار تقييم ' + s.period_month), ctx);
    else if (decision !== 'reject') throw err_('VALIDATION', 'قرار غير معروف: ' + decision);
    DB.update('wallet_scores', s.id, { decided_by: ctx.user_id, decision: decision, decision_note: str_(p.note || '') }, ctx);
    writeAudit_(ctx, 'wallets.score_decide', 'wallet_scores', s.id, null, { decision: decision }, str_(p.note || ''));
    return { ok: true };
  }

  /* ============ ويب هوك واتساب (رمز سري في الرابط — بديل الترويسة غير المتاحة) ============ */

  function webhookToken_() {
    var t = props_().getProperty('WHATSAPP_WEBHOOK_TOKEN');
    if (!t) { t = uuid_(); props_().setProperty('WHATSAPP_WEBHOOK_TOKEN', t); }
    return t;
  }
  function webhookReceive(p, ctx) {
    var t = webhookToken_();
    if (str_(p.token) !== t) throw err_('AUTH', 'رمز الويب هوك غير صالح');
    // رسائل واتساب الرسمية تصل بصيغة ميتا؛ المستخدم يدخل نص الرسالة الخام عبر القوالب نفسها
    return receive({ raw_text: str_(p.raw_text || ''), sender_raw: str_(p.sender_raw || ''), external_id: str_(p.external_id || ''), device_ts: str_(p.device_ts || '') }, null, 'whatsapp');
  }

  /** استقبال يدوي (تحويل/لصق) — مصنّف يدوي ويظهر مظللًا في التدقيق */
  function manualReceive(p, ctx) {
    return receive({ raw_text: str_(p.raw_text || ''), sender_raw: str_(p.sender_raw || ''), wallet_id: str_(p.wallet_id || ''), external_id: str_(p.external_id || '') }, ctx, 'manual');
  }

  /** استقبال من جهاز موقّع */
  function deviceReceive(p) {
    var payloadText = str_(p.payload_text || '');
    var d = verifyDevice_(str_(p.device_id), payloadText, str_(p.signature));
    var payload = jsonParseSafe_(payloadText, null);
    if (!payload) throw err_('VALIDATION', 'حمولة غير صالحة');
    return receive({
      raw_text: payload.raw_text, sender_raw: payload.sender_raw,
      wallet_id: payload.wallet_id || '', external_id: payload.external_id || '',
      device_ts: payload.device_ts || ''
    }, { device_id: d.id }, 'sms');
  }

  return {
    list: list, create: create, update: update, setStatus: setStatus,
    setChannel: setChannel, channelsList: channelsList,
    templatesList: templatesList, templateSet: templateSet,
    devicesList: devicesList, deviceCreate: deviceCreate, deviceHeartbeat: deviceHeartbeat,
    receive: receive, deviceReceive: deviceReceive, webhookReceive: webhookReceive, manualReceive: manualReceive,
    notificationsList: notificationsList, manualMatch: manualMatch,
    approveNotification: approveNotification, rejectNotification: rejectNotification,
    scoreRun: scoreRun, scoresList: scoresList, scoreDecide: scoreDecide,
    webhookToken: webhookToken_
  };
})();
