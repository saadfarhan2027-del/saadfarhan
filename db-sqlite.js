/** ============================================================
 * db-sqlite.js — محوّل التخزين: نفس واجهة DB لكن فوق SQLite (node:sqlite / better-sqlite3)
 * يثبت أن منطق النظام محمول على أي بيئة: الواجهة والمنطق لا يتغيران — يتغير المحوّل فقط.
 * يُحمَّل داخل سياق vm بعد config.gs (يستخدم TABLES/CFG/الدوال المساعدة) وبعد db.gs أو بدله.
 * المخطط يُبنى آليًا من TABLES — نفس عقود البيانات بالضبط.
 * ============================================================ */

var DB = (function () {
  var Sqlite = require_('node:sqlite');
  var file = (typeof SQLITE_FILE !== 'undefined' && SQLITE_FILE) ? SQLITE_FILE : ':memory:';
  var db = new Sqlite.DatabaseSync(file);

  function pkCol_(name) { return TABLES[name].some(function (c) { return c[0] === 'id'; }) ? 'id' : TABLES[name][0][0]; }
  function headers_(name) { return TABLES[name].map(function (c) { return c[0]; }); }
  function typeOf_(name, col) {
    var spec = TABLES[name];
    for (var i = 0; i < spec.length; i++) if (spec[i][0] === col) return spec[i][1];
    return 'text';
  }

  /** بناء المخطط من TABLES — CREATE TABLE IF NOT EXISTS لكل جدول */
  function ensureSchema() {
    Object.keys(TABLES).forEach(function (name) {
      var cols = TABLES[name].map(function (c) {
        var sqlType = (c[1] === 'number') ? 'REAL' : 'TEXT';
        var pk = (c[0] === pkCol_(name)) ? ' PRIMARY KEY' : '';
        return '"' + c[0] + '" ' + sqlType + pk;
      });
      db.exec('CREATE TABLE IF NOT EXISTS "' + name + '" (' + cols.join(', ') + ')');
    });
  }

  function convertRead_(name, colName, v) {
    if (v === null || v === undefined) v = '';
    var t = typeOf_(name, colName);
    if (t === 'json') {
      if (v === null || v === undefined || v === '') return null;
      if (typeof v === 'object') return v;
      var p = jsonParseSafe_(v, undefined);
      return p === undefined ? str_(v) : p;
    }
    if (t === 'number') return num_(v);
    if (t === 'bool') return truthy_(v);
    return str_(v);
  }
  function toRow_(name, obj) {
    return headers_(name).map(function (h) {
      var t = typeOf_(name, h);
      var v = obj[h];
      if (t === 'json') return (v === undefined || v === null) ? '' : (typeof v === 'string' ? v : JSON.stringify(v));
      if (t === 'number') return (v === undefined || v === null || v === '') ? '' : num_(v);
      if (t === 'bool') return truthy_(v) ? 'true' : 'false';
      return str_(v);
    });
  }

  var _rows = {}; // كاش لكل استدعاء — يُبطل عند الكتابة (نفس دلالات db.gs)
  function invalidate_(name) { delete _rows[name]; }

  function readAll(name) {
    if (_rows[name]) return _rows[name];
    var hdr = headers_(name);
    var res = db.prepare('SELECT * FROM "' + name + '"').all();
    var out = res.map(function (r) {
      var o = {};
      hdr.forEach(function (h) { o[h] = convertRead_(name, h, r[h]); });
      return o;
    });
    _rows[name] = out;
    return out;
  }
  function find(name, fn) { return readAll(name).filter(fn); }
  function byId(name, id) {
    var hit = find(name, function (x) { return str_(x.id) === str_(id); });
    return hit.length ? hit[0] : null;
  }

  function logChange_(entity, id, op, ctx) {
    if (CFG.NO_CHANGE_LOG.indexOf(entity) >= 0) return;
    insert('change_log', {
      id: uuid_(), entity: entity, entity_id: str_(id), op: op,
      version: Date.now(), updated_at: nowISO_(), updated_by: ctx ? str_(ctx.user_id) : ''
    }, null);
  }

  function insert(name, obj, ctx) {
    if (!TABLES[name]) throw err_('DB_UNKNOWN', 'جدول غير معرف: ' + name);
    var hdr = headers_(name);
    var row = toRow_(name, obj);
    var stmt = db.prepare('INSERT INTO "' + name + '" (' + hdr.map(function (h) { return '"' + h + '"'; }).join(',') + ') VALUES (' + hdr.map(function () { return '?'; }).join(',') + ')');
    stmt.run.apply(stmt, row);
    invalidate_(name);
    if (obj.id) logChange_(name, obj.id, 'insert', ctx);
    return obj;
  }

  function update(name, id, patch, ctx) {
    if (CFG.PROTECTED_APPEND_ONLY.indexOf(name) >= 0) throw err_('DB_PROTECTED', 'جدول للقراءة فقط: ' + name);
    if (str_(id) === '') throw err_('DB_NO_ID', 'الجدول ' + name + ' بلا عمود id — استخدم updateWhere');
    var obj = byId(name, id);
    if (!obj) throw err_('NOT_FOUND', 'سجل غير موجود: ' + name + '/' + id);
    var hdr = headers_(name);
    var sets = [], vals = [];
    for (var k in patch) if (hdr.indexOf(k) >= 0) { sets.push('"' + k + '" = ?'); vals.push(toRow_(name, Object.assign({}, obj, patch))[hdr.indexOf(k)]); }
    vals.push(str_(id));
    var us = db.prepare('UPDATE "' + name + '" SET ' + sets.join(', ') + ' WHERE "' + pkCol_(name) + '" = ?');
    us.run.apply(us, vals);
    invalidate_(name);
    logChange_(name, id, 'update', ctx);
    return byId(name, id);
  }

  function updateWhere(name, matchFn, patch, ctx) {
    if (CFG.PROTECTED_APPEND_ONLY.indexOf(name) >= 0) throw err_('DB_PROTECTED', 'جدول للقراءة فقط: ' + name);
    var rows = readAll(name);
    for (var i = 0; i < rows.length; i++) {
      if (matchFn(rows[i])) {
        var obj = rows[i];
        var hdr = headers_(name);
        var sets = [], vals = [];
        for (var k in patch) if (hdr.indexOf(k) >= 0) { sets.push('"' + k + '" = ?'); vals.push(toRow_(name, Object.assign({}, obj, patch))[hdr.indexOf(k)]); }
        vals.push(str_(obj[pkCol_(name)]));
        db.prepare('UPDATE "' + name + '" SET ' + sets.join(', ') + ' WHERE "' + pkCol_(name) + '" = ?').run.apply(null, vals);
        invalidate_(name);
        logChange_(name, str_(obj.id || ''), 'update', ctx);
        return byId(name, obj[pkCol_(name)]);
      }
    }
    return null;
  }

  function upsert(name, matchFn, obj, ctx) {
    var hit = find(name, matchFn);
    if (hit.length) return update(name, hit[0].id, obj, ctx);
    return insert(name, obj, ctx);
  }

  function insertMany(name, objs, ctx) {
    if (!objs || !objs.length) return;
    var hdr = headers_(name);
    var stmt = db.prepare('INSERT INTO "' + name + '" (' + hdr.map(function (h) { return '"' + h + '"'; }).join(',') + ') VALUES (' + hdr.map(function () { return '?'; }).join(',') + ')');
    objs.forEach(function (o) { stmt.run.apply(null, [toRow_(name, o)]); });
    invalidate_(name);
    if (CFG.NO_CHANGE_LOG.indexOf(name) < 0) {
      var cl = objs.filter(function (o) { return o.id; }).map(function (o) {
        return { id: uuid_(), entity: name, entity_id: str_(o.id), op: 'insert', version: Date.now(), updated_at: nowISO_(), updated_by: ctx ? str_(ctx.user_id) : '' };
      });
      if (cl.length) insertMany('change_log', cl, null);
    }
  }

  function nextSeq(name, year) {
    var rows = readAll('sequences');
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (str_(r.name) === str_(name) && num_(r.year) === num_(year)) {
        var nn = num_(r.last_number) + 1;
        update('sequences', r.id, { last_number: nn }, null);
        return nn;
      }
    }
    insert('sequences', { id: uuid_(), name: str_(name), year: num_(year), last_number: 1 }, null);
    return 1;
  }

  function withLock(fn) { return fn(); } // Node أحادي الخيط — SQLite ذرّي لكل عملية

  function withIdempotency(key, endpoint, params, ctx, fn) {
    if (!key) return fn();
    var existing = find('idempotency_keys', function (r) { return str_(r.client_op_id) === str_(key); });
    if (existing.length && str_(existing[0].status) === 'done') return { __duplicate: true, result: existing[0].result };
    var result = fn();
    var record = {
      client_op_id: str_(key), device_id: ctx ? str_(ctx.device_id) : '',
      user_id: ctx ? str_(ctx.user_id) : '', endpoint: str_(endpoint),
      request_hash: '', result: result, status: 'done', created_at: nowISO_()
    };
    if (existing.length) updateWhere('idempotency_keys', function (r) { return str_(r.client_op_id) === str_(key); }, record, ctx);
    else insert('idempotency_keys', record, ctx);
    return result;
  }

  function clearCache() { _rows = {}; }

  return {
    readAll: readAll, find: find, byId: byId, insert: insert, update: update,
    updateWhere: updateWhere, upsert: upsert, insertMany: insertMany,
    nextSeq: nextSeq, withLock: withLock, withIdempotency: withIdempotency,
    clearCache: clearCache, headers: headers_, ensureSchema: ensureSchema, _db: db
  };
})();
