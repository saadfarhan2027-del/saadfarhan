/** ============================================================
 * db.gs — طبقة الوصول إلى Google Sheets
 * قراءة/كتابة مجمّعة بكائنات JS، كاش لكل تنفيذ، سجل تغييرات للمزامنة، تسلسل ترقيم، أقفال.
 * ملاحظة: دوال الكتابة هنا تفترض أن Router يمسك قفل السكربت (لا تُستدعى خارج Router/Init).
 * ============================================================ */

var DB = (function () {
  var _ss = null;
  var _sheet = {};   // name → Sheet
  var _hdr = {};     // name → [columns]
  var _rows = {};    // name → [objects] (كاش لكل تنفيذ)
  var _rowIdx = {};  // name → { id → رقم الصف في التبويب }

  function ss_() {
    if (!_ss) _ss = SpreadsheetApp.getActiveSpreadsheet();
    return _ss;
  }
  function sheet_(name) {
    if (_sheet[name]) return _sheet[name];
    var s = ss_().getSheetByName(name);
    if (!s) throw err_('DB_NO_TABLE', 'جدول غير موجود: ' + name + ' — شغّل init.gs → initializeDatabase أولًا');
    _sheet[name] = s;
    return s;
  }
  function headers_(name) {
    if (_hdr[name]) return _hdr[name];
    var spec = TABLES[name];
    if (!spec) throw err_('DB_UNKNOWN', 'جدول غير معرّف في TABLES: ' + name);
    _hdr[name] = spec.map(function (c) { return c[0]; });
    return _hdr[name];
  }
  function typeOf_(name, col) {
    var spec = TABLES[name];
    for (var i = 0; i < spec.length; i++) if (spec[i][0] === col) return spec[i][1];
    return 'text';
  }
  function invalidate_(name) { delete _rows[name]; delete _rowIdx[name]; }
  function clearCache() { _rows = {}; _rowIdx = {}; }

  function convertRead_(name, colName, v) {
    var t = typeOf_(name, colName);
    if (t === 'json') {
      // تحليل متسامح: JSON صحيح يُحلَّل؛ ونص خام كتبه المستخدم يدويًا في التبويب يُعاد كما هو
      if (v === null || v === undefined || v === '') return null;
      if (typeof v === 'object') return v;
      var p = jsonParseSafe_(v, undefined);
      return p === undefined ? str_(v) : p;
    }
    if (t === 'number') return num_(v);
    if (t === 'bool') return truthy_(v);
    return str_(v);
  }

  /** قراءة كل صفوف الجدول ككائنات (كاش لكل تنفيذ) — رقم الصف خاصية غير معدودة __row */
  function readAll(name) {
    if (_rows[name]) return _rows[name];
    var s = sheet_(name);
    var hdr = headers_(name);
    var out = [];
    var last = s.getLastRow();
    if (last > 1) {
      var vals = s.getRange(2, 1, last - 1, hdr.length).getValues();
      for (var i = 0; i < vals.length; i++) {
        var r = vals[i];
        if (str_(r[0]) === '') continue; // صف فارغ
        var o = {};
        for (var c = 0; c < hdr.length; c++) o[hdr[c]] = convertRead_(name, hdr[c], r[c]);
        Object.defineProperty(o, '__row', { value: i + 2, enumerable: false, writable: false });
        out.push(o);
      }
    }
    _rows[name] = out;
    return out;
  }

  function find(name, fn) { return readAll(name).filter(fn); }
  function byId(name, id) {
    var hit = find(name, function (x) { return str_(x.id) === str_(id); });
    return hit.length ? hit[0] : null;
  }

  function toRow_(name, obj) {
    var hdr = headers_(name);
    return hdr.map(function (h) {
      var t = typeOf_(name, h);
      var v = obj[h];
      if (t === 'json') return (v === undefined || v === null) ? '' : (typeof v === 'string' ? v : JSON.stringify(v));
      if (t === 'number') return (v === undefined || v === null || v === '') ? '' : num_(v);
      if (t === 'bool') return truthy_(v) ? 'true' : 'false';
      return str_(v);
    });
  }

  function logChange_(entity, id, op, ctx) {
    if (CFG.NO_CHANGE_LOG.indexOf(entity) >= 0) return;
    insert('change_log', {
      id: uuid_(), entity: entity, entity_id: str_(id), op: op,
      version: Date.now(), updated_at: nowISO_(), updated_by: ctx ? str_(ctx.user_id) : ''
    }, null);
  }

  function insert(name, obj, ctx) {
    if (!TABLES[name]) throw err_('DB_UNKNOWN', 'جدول غير معرّف: ' + name);
    var row = toRow_(name, obj);
    sheet_(name).appendRow(row);
    invalidate_(name);
    if (obj.id) logChange_(name, obj.id, 'insert', ctx);
    return obj;
  }

  function update(name, id, patch, ctx) {
    if (CFG.PROTECTED_APPEND_ONLY.indexOf(name) >= 0)
      throw err_('DB_PROTECTED', 'جدول للقراءة فقط لا يُعدَّل: ' + name);
    if (str_(id) === '')
      throw err_('DB_NO_ID', 'الجدول ' + name + ' بلا عمود id — استخدم updateWhere بدل update');
    var rows = readAll(name);
    var obj = null;
    for (var i = 0; i < rows.length; i++) {
      if (str_(rows[i].id) === str_(id)) { obj = rows[i]; break; }
    }
    if (!obj) throw err_('NOT_FOUND', 'سجل غير موجود: ' + name + '/' + id);
    var hdr = headers_(name);
    for (var k in patch) if (hdr.indexOf(k) >= 0) obj[k] = patch[k];
    sheet_(name).getRange(obj.__row, 1, 1, hdr.length).setValues([toRow_(name, obj)]);
    invalidate_(name);
    logChange_(name, id, 'update', ctx);
    return obj;
  }

  /** تحديث أول صف يطابق شرطًا (للجداول بلا عمود id مثل settings/idempotency_keys) */
  function updateWhere(name, matchFn, patch, ctx) {
    if (CFG.PROTECTED_APPEND_ONLY.indexOf(name) >= 0)
      throw err_('DB_PROTECTED', 'جدول للقراءة فقط لا يُعدَّل: ' + name);
    var rows = readAll(name);
    for (var i = 0; i < rows.length; i++) {
      if (matchFn(rows[i])) {
        var obj = rows[i];
        var hdr = headers_(name);
        for (var k in patch) if (hdr.indexOf(k) >= 0) obj[k] = patch[k];
        sheet_(name).getRange(obj.__row, 1, 1, hdr.length).setValues([toRow_(name, obj)]);
        invalidate_(name);
        logChange_(name, str_(obj.id || ''), 'update', ctx);
        return obj;
      }
    }
    return null;
  }

  /** تحديث إن وجد مطابقًا وإلا إدراج */
  function upsert(name, matchFn, obj, ctx) {
    var hit = find(name, matchFn);
    if (hit.length) return update(name, hit[0].id, obj, ctx);
    return insert(name, obj, ctx);
  }

  /** إدراج دفعة واحدة (أسرع بكثير من الإدراج الفردي في مولدات البيانات الكبيرة) */
  function insertMany(name, objs, ctx) {
    if (!TABLES[name]) throw err_('DB_UNKNOWN', 'جدول غير معرّف: ' + name);
    if (!objs || !objs.length) return;
    var hdr = headers_(name);
    var rows = objs.map(function (o) { return toRow_(name, o); });
    var s = sheet_(name);
    s.getRange(s.getLastRow() + 1, 1, rows.length, hdr.length).setValues(rows);
    invalidate_(name);
    if (CFG.NO_CHANGE_LOG.indexOf(name) < 0) {
      var clRows = objs.filter(function (o) { return o.id; }).map(function (o) {
        return { id: uuid_(), entity: name, entity_id: str_(o.id), op: 'insert', version: Date.now(), updated_at: nowISO_(), updated_by: ctx ? str_(ctx.user_id) : '' };
      });
      if (clRows.length) insertMany('change_log', clRows, null);
    }
  }

  /** رقم تسلسلي لكل (اسم، سنة) — يُستدعى داخل قفل */
  function nextSeq(name, year) {
    var rows = readAll('sequences');
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (str_(r.name) === str_(name) && num_(r.year) === num_(year)) {
        var n = num_(r.last_number) + 1;
        update('sequences', r.id, { last_number: n }, null);
        return n;
      }
    }
    insert('sequences', { id: uuid_(), name: str_(name), year: num_(year), last_number: 1 }, null);
    return 1;
  }

  /** قفل السكربت — لا تداخل أبدًا (Router فقط يمسكه) */
  function withLock(fn) {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(30000)) throw err_('BUSY', 'النظام مشغول الآن — أعد المحاولة بعد لحظات');
    try { return fn(); } finally { try { lock.releaseLock(); } catch (e) {} }
  }

  /**
   * تنفيذ بتفرّد (منع تكرار العمليات عند المزامنة لاحقًا).
   * يعيد نتيجة العملية الأصلية عند إعادة الإرسال بنفس client_op_id.
   */
  function withIdempotency(key, endpoint, params, ctx, fn) {
    if (!key) return fn();
    return withLock(function () {
      var existing = find('idempotency_keys', function (r) { return str_(r.client_op_id) === str_(key); });
      if (existing.length && str_(existing[0].status) === 'done') {
        return { __duplicate: true, result: existing[0].result };
      }
      var result = fn();
      var record = {
        client_op_id: str_(key), device_id: ctx ? str_(ctx.device_id) : '',
        user_id: ctx ? str_(ctx.user_id) : '', endpoint: str_(endpoint),
        request_hash: '', result: result, status: 'done', created_at: nowISO_()
      };
      if (existing.length) updateWhere('idempotency_keys', function (r) { return str_(r.client_op_id) === str_(key); }, record, ctx);
      else insert('idempotency_keys', record, ctx);
      maybeCleanup_();
      return result;
    });
  }

  /** تنظيف كسول لمفاتيح التفرّد الأقدم من مدة الاستبقاء */
  function maybeCleanup_() {
    if (Math.random() > 0.05) return;
    var cutoff = Date.now() - CFG.IDEMPOTENCY_KEEP_DAYS * 86400000;
    var rows = readAll('idempotency_keys');
    var s = sheet_('idempotency_keys');
    var removed = 0;
    for (var i = rows.length - 1; i >= 0; i--) {
      var t = Date.parse(str_(rows[i].created_at));
      if (isFinite(t) && t < cutoff) {
        s.deleteRow(i + 2); // الصف i + 2 (الأول للعناوين)
        removed++;
        invalidate_('idempotency_keys');
        readAll('idempotency_keys');
      }
    }
    if (removed) Logger.log('idempotency cleanup: ' + removed);
  }

  return {
    readAll: readAll, find: find, byId: byId, insert: insert, update: update, updateWhere: updateWhere, upsert: upsert, insertMany: insertMany,
    nextSeq: nextSeq, withLock: withLock, withIdempotency: withIdempotency, clearCache: clearCache,
    headers: headers_
  };
})();
