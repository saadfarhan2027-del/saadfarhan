/** ============================================================
 * inventory.gs — المخزون: الأصناف/الفئات/الوحدات/الأسعار/الباركود، محرك الحركات
 * (WAC افتراضيًا أو FIFO لكل صنف)، الجرد، فحوص التطابق، حدود إعادة الطلب.
 * التكلفة تُحفظ بالعملة الأساس (YER) وقت الحركة.
 * ============================================================ */

var INVENTORY = (function () {

  var DEFAULT_WH = 'wh-main';

  function baseDecimals_() { return JOURNAL.baseDecimals(); }

  function ensureDefaults_() {
    if (!DB.byId('warehouses', DEFAULT_WH)) {
      DB.insert('warehouses', { id: DEFAULT_WH, name: 'المحل الرئيسي', is_active: true }, null);
    }
    if (!DB.find('units', function (u) { return str_(u.symbol) === 'حبة'; }).length) {
      DB.insert('units', { id: uuid_(), name_ar: 'حبة', symbol: 'حبة' }, null);
    }
    // صندوق نقدي افتراضي مرتبط بحساب 1101 (لنقاط البيع)
    if (!DB.readAll('cash_accounts').length) {
      var gl = ACCOUNTS.byCode('1101');
      if (gl) {
        DB.insert('cash_accounts', {
          id: uuid_(), code: 'BOX-YER', name: 'الصندوق الرئيسي (YER)', type: 'cash',
          wallet_id: '', currency: SETTINGS.baseCurrency(), gl_account_id: gl.id, is_active: true
        }, null);
      }
    }
  }

  /* ————— الفئات والوحدات ————— */
  function categoriesList() { return DB.readAll('categories'); }
  function categoryCreate(p, ctx) {
    var name = str_(p.name_ar).trim();
    if (!name) throw err_('VALIDATION', 'اسم الفئة مطلوب');
    if (str_(p.parent_id)) {
      var parent = DB.byId('categories', p.parent_id);
      if (!parent) throw err_('VALIDATION', 'الفئة الأب غير موجودة');
    }
    var row = { id: uuid_(), parent_id: str_(p.parent_id || ''), name_ar: name, is_active: true };
    DB.insert('categories', row, ctx);
    writeAudit_(ctx, 'inventory.category_create', 'categories', row.id, null, row, '');
    return row;
  }
  function unitsList() { ensureDefaults_(); return DB.readAll('units'); }
  function unitCreate(p, ctx) {
    var row = { id: uuid_(), name_ar: str_(p.name_ar).trim(), symbol: str_(p.symbol || p.name_ar).trim() };
    if (!row.name_ar) throw err_('VALIDATION', 'اسم الوحدة مطلوب');
    DB.insert('units', row, ctx);
    return row;
  }

  /* ————— الأصناف ————— */
  function itemsList(p) {
    var q = str_(p && p.q).toLowerCase();
    return DB.find('items', function (it) {
      if (!truthy_(it.is_active)) return false;
      if (q && (str_(it.name_ar) + ' ' + str_(it.sku)).toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).map(function (it) {
      return {
        id: it.id, sku: it.sku, name_ar: it.name_ar, name_en: it.name_en,
        category_id: it.category_id, base_unit_id: it.base_unit_id,
        cost_method: it.cost_method, reorder_point_base: it.reorder_point_base,
        reorder_qty_base: it.reorder_qty_base, notes: it.notes
      };
    });
  }

  function itemCreate(p, ctx) {
    ensureDefaults_();
    var name = str_(p.name_ar).trim();
    if (!name) throw err_('VALIDATION', 'اسم الصنف مطلوب');
    if (DB.find('items', function (x) { return str_(x.sku) === str_(p.sku) && str_(p.sku) !== ''; }).length)
      throw err_('VALIDATION', 'رمز الصنف (SKU) مستخدم مسبقًا');
    var baseUnit = DB.byId('units', str_(p.base_unit_id));
    if (!baseUnit) throw err_('VALIDATION', 'الوحدة الأساسية غير موجودة');
    var costMethod = str_(p.cost_method || 'WAC');
    if (costMethod !== 'WAC' && costMethod !== 'FIFO') throw err_('VALIDATION', 'طريقة التكلفة يجب أن تكون WAC أو FIFO');
    var row = {
      id: uuid_(), sku: str_(p.sku || ('ITM-' + Date.now().toString(36).toUpperCase())),
      name_ar: name, name_en: str_(p.name_en || ''),
      category_id: str_(p.category_id || ''), base_unit_id: baseUnit.id,
      cost_method: costMethod,
      reorder_point_base: num_(p.reorder_point_base),
      reorder_qty_base: num_(p.reorder_qty_base),
      is_active: true, notes: str_(p.notes || '')
    };
    DB.insert('items', row, ctx);
    writeAudit_(ctx, 'inventory.item_create', 'items', row.id, null, { sku: row.sku, name: row.name_ar }, '');
    return row;
  }

  function itemUpdate(id, p, ctx) {
    var it = DB.byId('items', id);
    if (!it) throw err_('NOT_FOUND', 'صنف غير موجود');
    var after = {};
    ['name_ar', 'name_en', 'category_id', 'notes'].forEach(function (k) {
      if (p[k] !== undefined) after[k] = str_(p[k]);
    });
    if (p.reorder_point_base !== undefined) after.reorder_point_base = num_(p.reorder_point_base);
    if (p.reorder_qty_base !== undefined) after.reorder_qty_base = num_(p.reorder_qty_base);
    if (p.cost_method !== undefined) {
      var used = DB.find('stock_moves', function (m) { return str_(m.item_id) === str_(id); });
      if (used.length && str_(p.cost_method) !== str_(it.cost_method))
        throw err_('VALIDATION', 'لا تغيير طريقة التكلفة بعد وجود حركات للصنف');
      if (str_(p.cost_method) !== 'WAC' && str_(p.cost_method) !== 'FIFO') throw err_('VALIDATION', 'طريقة تكلفة غير صالحة');
      after.cost_method = str_(p.cost_method);
    }
    DB.update('items', id, after, ctx);
    writeAudit_(ctx, 'inventory.item_update', 'items', id, null, after, str_(p.reason || ''));
    return DB.byId('items', id);
  }

  /** وحدات الصنف + الباركود: استبدال كامل للقائمة */
  function itemUnitsSet(p, ctx) {
    var it = DB.byId('items', str_(p.item_id));
    if (!it) throw err_('NOT_FOUND', 'صنف غير موجود');
    var list = p.units || [];
    if (!list.length) throw err_('VALIDATION', 'أضف وحدة واحدة على الأقل');
    var hasBase = list.some(function (u) { return truthy_(u.is_base); });
    if (!hasBase) throw err_('VALIDATION', 'حدد الوحدة الأساسية للصنف');
    // التحقق من الباركود الفريد
    var bcs = {};
    list.forEach(function (u) {
      var bc = str_(u.barcode).trim();
      if (!bc) return;
      if (bcs[bc]) throw err_('VALIDATION', 'باركود مكرر: ' + bc);
      bcs[bc] = true;
      var other = DB.find('item_units', function (x) { return str_(x.barcode) === bc && str_(x.item_id) !== str_(it.id); });
      if (other.length) throw err_('VALIDATION', 'الباركود مستخدم لصنف آخر: ' + bc);
    });
    // حذف القديم بإعادة كتابة الجدول (جدول صغير خاص بالصنف)
    var old = DB.find('item_units', function (x) { return str_(x.item_id) === str_(it.id); });
    var sheet = DB !== null ? SpreadsheetApp.getActiveSpreadsheet().getSheetByName('item_units') : null;
    if (sheet && old.length) {
      var keep = DB.find('item_units', function (x) { return str_(x.item_id) !== str_(it.id); });
      var hdr = TABLES.item_units.map(function (c) { return c[0]; });
      var rows = keep.map(function (k) { return rowOf_(k, hdr, 'item_units'); });
      sheet.clearContents();
      sheet.getRange(1, 1, 1, hdr.length).setValues([hdr]);
      if (rows.length) sheet.getRange(2, 1, rows.length, hdr.length).setValues(rows);
    }
    list.forEach(function (u) {
      var unit = DB.byId('units', str_(u.unit_id));
      if (!unit) throw err_('VALIDATION', 'وحدة غير موجودة في قائمة وحدات الصنف');
      var conv = num_(u.conversion_to_base);
      if (truthy_(u.is_base)) conv = 1;
      if (!(conv > 0)) throw err_('VALIDATION', 'معامل تحويل يجب أن يكون أكبر من صفر: ' + unit.name_ar);
      DB.insert('item_units', {
        id: uuid_(), item_id: it.id, unit_id: unit.id, conversion_to_base: conv,
        barcode: str_(u.barcode || ''), is_default_sale: truthy_(u.is_default_sale),
        is_default_purchase: truthy_(u.is_default_purchase)
      }, ctx);
    });
    writeAudit_(ctx, 'inventory.item_units_set', 'items', it.id, null, { units: list.length }, '');
    return itemUnits(it.id);
  }

  function rowOf_(obj, hdr, name) {
    return hdr.map(function (h) {
      var spec = TABLES[name];
      var t = 'text';
      for (var i = 0; i < spec.length; i++) if (spec[i][0] === h) t = spec[i][1];
      var v = obj[h];
      if (t === 'json') return v == null ? '' : JSON.stringify(v);
      if (t === 'number') return (v === undefined || v === null || v === '') ? '' : num_(v);
      if (t === 'bool') return truthy_(v) ? 'true' : 'false';
      return str_(v);
    });
  }

  function itemUnits(itemId) {
    var us = DB.find('item_units', function (x) { return str_(x.item_id) === str_(itemId); });
    var unitMap = {};
    DB.readAll('units').forEach(function (u) { unitMap[u.id] = u; });
    return us.map(function (x) {
      var u = unitMap[x.unit_id] || {};
      return {
        id: x.id, unit_id: x.unit_id, unit_name: str_(u.name_ar), symbol: str_(u.symbol),
        conversion_to_base: x.conversion_to_base, barcode: x.barcode,
        is_base: num_(x.conversion_to_base) === 1 && str_(x.barcode) === '' ? null : truthy_(x.is_default_sale) && num_(x.conversion_to_base) === 1,
        is_default_sale: truthy_(x.is_default_sale), is_default_purchase: truthy_(x.is_default_purchase)
      };
    });
  }

  /** أسعار الصنف حسب المستوى والعملة والوحدة */
  function pricesList(itemId) { return DB.find('prices', function (p) { return str_(p.item_id) === str_(itemId); }); }
  function priceSet(p, ctx) {
    var it = DB.byId('items', str_(p.item_id));
    if (!it) throw err_('NOT_FOUND', 'صنف غير موجود');
    var iu = DB.find('item_units', function (x) {
      return str_(x.item_id) === str_(it.id) && str_(x.unit_id) === str_(p.unit_id);
    });
    if (!iu.length) throw err_('VALIDATION', 'الوحدة ليست من وحدات الصنف');
    var level = str_(p.price_level);
    if (level !== 'retail' && level !== 'wholesale') throw err_('VALIDATION', 'المستوى يجب أن يكون retail أو wholesale');
    var cur = DB.find('currencies', function (c) { return str_(c.code) === str_(p.currency_code) && truthy_(c.is_active); });
    if (!cur.length) throw err_('VALIDATION', 'عملة غير صالحة');
    var price = num_(p.price);
    if (!(price >= 0)) throw err_('VALIDATION', 'السعر غير صالح');
    var before = DB.find('prices', function (x) {
      return str_(x.item_id) === str_(it.id) && str_(x.unit_id) === str_(p.unit_id)
        && str_(x.price_level) === level && str_(x.currency_code) === str_(p.currency_code);
    });
    var row = {
      item_id: it.id, unit_id: str_(p.unit_id), price_level: level,
      currency_code: str_(p.currency_code), price: price, valid_from: isValidDateStr_(p.valid_from) ? str_(p.valid_from) : todayISO_()
    };
    if (before.length) DB.update('prices', before[0].id, row, ctx);
    else { row.id = uuid_(); DB.insert('prices', row, ctx); }
    return row;
  }

  /** بحث بالباركود → صنف + وحدة + سعر حسب المستوى والعملة (لنقاط البيع) */
  function lookupBarcode(barcode, priceLevel, currency) {
    var hits = DB.find('item_units', function (x) { return str_(x.barcode) === str_(barcode); });
    if (!hits.length) return null;
    var x = hits[0];
    var it = DB.byId('items', x.item_id);
    if (!it || !truthy_(it.is_active)) return null;
    var prices = DB.find('prices', function (pr) {
      return str_(pr.item_id) === str_(it.id) && str_(pr.unit_id) === str_(x.unit_id)
        && (!currency || str_(pr.currency_code) === str_(currency));
    });
    var best = null;
    prices.forEach(function (pr) {
      if (str_(pr.price_level) === str_(priceLevel)) best = pr;
      if (!best && !currency) best = pr;
    });
    return {
      item_id: it.id, sku: it.sku, name_ar: it.name_ar, unit_id: x.unit_id,
      conversion_to_base: x.conversion_to_base, price: best ? best.price : null,
      price_currency: best ? best.currency_code : null
    };
  }

  /* ————— محرك حركات المخزون ————— */
  function getStockRow_(itemId, whId) {
    var hit = DB.find('item_stock', function (s) {
      return str_(s.item_id) === str_(itemId) && str_(s.warehouse_id) === str_(whId);
    });
    if (hit.length) return hit[0];
    return { id: null, item_id: itemId, warehouse_id: whId, qty_base: 0, avg_cost_base: 0 };
  }

  function saveStock_(row, ctx) {
    if (row.id) DB.update('item_stock', row.id, { qty_base: row.qty_base, avg_cost_base: row.avg_cost_base }, ctx);
    else {
      row.id = uuid_(); row.version = Date.now(); row.updated_at = nowISO_();
      DB.insert('item_stock', row, ctx);
    }
    return row;
  }

  /** إدخال (شراء/مرتجع بيع/زيادة جرد): يحدّث المتوسط المرجح */
  function moveIn(itemId, whId, qtyBase, unitCostBase, docType, docId, lineRef, ctx) {
    var bd = baseDecimals_();
    qtyBase = round_(qtyBase, 4);
    unitCostBase = round_(unitCostBase, bd);
    if (!(qtyBase > 0)) throw err_('VALIDATION', 'كمية الإدخال يجب أن تكون موجبة');
    var st = getStockRow_(itemId, whId);
    var oldQty = num_(st.qty_base), oldAvg = num_(st.avg_cost_base);
    var newQty = round_(oldQty + qtyBase, 4);
    var newAvg = newQty > 0 ? round_((oldQty * oldAvg + qtyBase * unitCostBase) / newQty, bd) : unitCostBase;
    st.qty_base = newQty; st.avg_cost_base = newAvg;
    saveStock_(st, ctx);
    if (str_(DB.byId('items', itemId).cost_method) === 'FIFO') {
      DB.insert('cost_layers', { id: uuid_(), item_id: itemId, warehouse_id: whId, qty_in: qtyBase, remaining: qtyBase, unit_cost_base: unitCostBase, doc_ref: docType + '/' + docId }, ctx);
    }
    var mv = {
      id: uuid_(), ts: nowISO_(), doc_type: docType, doc_id: str_(docId), line_ref: str_(lineRef || ''),
      item_id: itemId, unit_id: '', qty_base: qtyBase, unit_cost_base: unitCostBase,
      currency: '', fx_rate: 0, warehouse_id: whId, user_id: ctx.user_id, class: ''
    };
    DB.insert('stock_moves', mv, ctx);
    return { move: mv, avg_cost_base: newAvg };
  }

  /** إخراج (بيع/مرتجع شراء/عجز جرد): WAC أو استهلاك طبقات FIFO
   *  opts.allowNegative: يسمح بالسالب بعد صلاحية بيع فوق المتاح (يُسجّل كسطر حراسة في فحص التطابق) */
  function moveOut(itemId, whId, qtyBase, docType, docId, lineRef, ctx, opts) {
    qtyBase = round_(qtyBase, 4);
    if (!(qtyBase > 0)) throw err_('VALIDATION', 'كمية الإخراج يجب أن تكون موجبة');
    var st = getStockRow_(itemId, whId);
    if (round_(num_(st.qty_base), 4) < qtyBase && !(opts && opts.allowNegative)) {
      throw err_('OVERSTOCK', 'الكمية غير كافية في المخزون: المتاح ' + num_(st.qty_base) + ' والمطلوب ' + qtyBase);
    }
    var it = DB.byId('items', itemId);
    var unitCost = num_(st.avg_cost_base);
    if (str_(it.cost_method) === 'FIFO') {
      var layers = DB.find('cost_layers', function (l) {
        return str_(l.item_id) === str_(itemId) && str_(l.warehouse_id) === str_(whId) && num_(l.remaining) > 0;
      });
      var need = qtyBase, costSum = 0;
      layers.forEach(function (l) {
        if (need <= 0) return;
        var take = Math.min(num_(l.remaining), need);
        costSum += take * num_(l.unit_cost_base);
        DB.update('cost_layers', l.id, { remaining: round_(num_(l.remaining) - take, 4) }, ctx);
        need = round_(need - take, 4);
      });
      if (need > 0.0001) costSum += need * num_(st.avg_cost_base); // احتياط لطبقات ناقصة
      unitCost = round_(costSum / qtyBase, baseDecimals_());
    }
    st.qty_base = round_(num_(st.qty_base) - qtyBase, 4);
    saveStock_(st, ctx);
    var mv = {
      id: uuid_(), ts: nowISO_(), doc_type: docType, doc_id: str_(docId), line_ref: str_(lineRef || ''),
      item_id: itemId, unit_id: '', qty_base: -qtyBase, unit_cost_base: unitCost,
      currency: '', fx_rate: 0, warehouse_id: whId, user_id: ctx.user_id, class: ''
    };
    DB.insert('stock_moves', mv, ctx);
    return { move: mv, unit_cost_base: unitCost };
  }

  function movesList(p) {
    var from = str_(p.from), to = str_(p.to);
    return DB.find('stock_moves', function (m) {
      var d = str_(m.ts).slice(0, 10);
      if (from && d < from) return false;
      if (to && d > to) return false;
      if (str_(p.item_id) && str_(m.item_id) !== str_(p.item_id)) return false;
      return true;
    }).slice(-500).reverse().map(function (m) {
      var it = DB.byId('items', m.item_id);
      var u = DB.byId('users', m.user_id);
      return {
        ts: m.ts, doc_type: m.doc_type, doc_id: m.doc_id,
        item: it ? it.name_ar : str_(m.item_id),
        qty_base: m.qty_base, unit_cost_base: m.unit_cost_base, class: m.class, user: u ? u.name : ''
      };
    });
  }

  /** تقرير تحت حد إعادة الطلب */
  function reorderReport() {
    var out = [];
    DB.find('items', function (i) { return truthy_(i.is_active) && num_(i.reorder_point_base) > 0; }).forEach(function (it) {
      var qty = 0;
      DB.find('item_stock', function (s) { return str_(s.item_id) === str_(it.id); }).forEach(function (s) { qty += num_(s.qty_base); });
      if (qty < num_(it.reorder_point_base)) {
        out.push({
          item: it.name_ar, sku: it.sku, qty_base: qty,
          reorder_point_base: it.reorder_point_base,
          suggested_order_base: round_(Math.max(num_(it.reorder_qty_base), num_(it.reorder_point_base) - qty), 2)
        });
      }
    });
    return out;
  }

  /* ————— الجرد ————— */
  function countCreate(p, ctx) {
    ensureDefaults_();
    var wh = str_(p.warehouse_id || DEFAULT_WH);
    var row = {
      id: uuid_(), count_no: 'CNT-' + pad_(DB.nextSeq('CNT', ymOf_(todayISO_()).year), 4),
      warehouse_id: wh, date: todayISO_(), status: 'draft',
      created_by: ctx.user_id, posted_at: '', journal_id: ''
    };
    DB.insert('stock_counts', row, ctx);
    DB.find('item_stock', function (s) { return str_(s.warehouse_id) === wh && num_(s.qty_base) !== 0; })
      .forEach(function (s) {
        DB.insert('stock_count_lines', {
          id: uuid_(), count_id: row.id, item_id: s.item_id, unit_id: '',
          counted_qty_base: num_(s.qty_base), system_qty_base: num_(s.qty_base),
          diff_qty_base: 0, cost_base: num_(s.avg_cost_base)
        }, ctx);
      });
    writeAudit_(ctx, 'inventory.count_create', 'stock_counts', row.id, null, { no: row.count_no, wh: wh }, '');
    return row;
  }

  /** تسجيل العدّ الفعلي لسطور محددة */
  function countSetLines(p, ctx) {
    var c = DB.byId('stock_counts', str_(p.count_id));
    if (!c) throw err_('NOT_FOUND', 'جرد غير موجود');
    if (str_(c.status) !== 'draft') throw err_('VALIDATION', 'الجرد مرحّل — لا تعديل');
    (p.lines || []).forEach(function (l) {
      var hit = DB.find('stock_count_lines', function (x) {
        return str_(x.count_id) === str_(c.id) && str_(x.item_id) === str_(l.item_id);
      });
      if (!hit.length) {
        var st = getStockRow_(l.item_id, c.warehouse_id);
        hit = [{ id: uuid_(), count_id: c.id, item_id: l.item_id, unit_id: '', counted_qty_base: 0, system_qty_base: num_(st.qty_base), diff_qty_base: 0, cost_base: num_(st.avg_cost_base) }];
        DB.insert(hit[0], null, ctx);
      }
      var counted = num_(l.counted_qty_base);
      var sys = num_(hit[0].system_qty_base);
      DB.update('stock_count_lines', hit[0].id, {
        counted_qty_base: counted,
        diff_qty_base: round_(counted - sys, 4)
      }, ctx);
    });
    return { ok: true };
  }

  /** ترحيل الجرد: حركات تسوية + قيد T20 (عجز 5201 / زيادة 4501) — القفل لدى Router */
  function countPost(p, ctx) {
    {
      var c = DB.byId('stock_counts', str_(p.count_id));
      if (!c) throw err_('NOT_FOUND', 'جرد غير موجود');
      if (str_(c.status) !== 'draft') throw err_('VALIDATION', 'الجرد مرحّل مسبقًا');
      PERIODS.assertDateOpen(str_(c.date));
      var lines = DB.find('stock_count_lines', function (x) { return str_(x.count_id) === str_(c.id); });
      var shortageAcc = ACCOUNTS.byCode('5201');
      var surplusAcc = ACCOUNTS.byCode('4501');
      var invAcc = ACCOUNTS.byCode('1141');
      if (!shortageAcc || !surplusAcc || !invAcc) throw err_('CONFIG', 'حسابات الجرد (1141/4501/5201) غير موجودة');

      var jl = [], shortage = 0, surplus = 0;
      lines.forEach(function (l) {
        var diff = num_(l.diff_qty_base);
        if (Math.abs(diff) < 0.0001) return;
        var cost = num_(l.cost_base);
        var val = round_(Math.abs(diff) * cost, baseDecimals_());
        if (val <= 0) return;
        if (diff < 0) { moveOut(l.item_id, c.warehouse_id, -diff, 'count', c.id, l.item_id, ctx); shortage += val; jl.push({ account_id: shortageAcc.id, debit: val, credit: 0, currency: SETTINGS.baseCurrency(), memo: 'عجز جرد ' + c.count_no }); jl.push({ account_id: invAcc.id, debit: 0, credit: val, currency: SETTINGS.baseCurrency(), memo: 'عجز جرد ' + c.count_no }); }
        else { moveIn(l.item_id, c.warehouse_id, diff, cost, 'count', c.id, l.item_id, ctx); surplus += val; jl.push({ account_id: invAcc.id, debit: val, credit: 0, currency: SETTINGS.baseCurrency(), memo: 'زيادة جرد ' + c.count_no }); jl.push({ account_id: surplusAcc.id, debit: 0, credit: val, currency: SETTINGS.baseCurrency(), memo: 'زيادة جرد ' + c.count_no }); }
      });
      var jid = '';
      if (jl.length >= 2) {
        var res = JOURNAL.create({
          date: str_(c.date), memo: 'تسوية جرد ' + c.count_no,
          source_type: 'count', source_id: c.id, lines: jl, post: true
        }, ctx);
        jid = res.entry.id;
      }
      DB.update('stock_counts', c.id, { status: 'posted', posted_at: nowISO_(), journal_id: jid }, ctx);
      writeAudit_(ctx, 'inventory.count_post', 'stock_counts', c.id, { status: 'draft' }, { status: 'posted', shortage: shortage, surplus: surplus }, str_(p.reason || ''));
      return { count_id: c.id, shortage_base: shortage, surplus_base: surplus, journal_id: jid };
    }
  }

  /* ————— فحوص التطابق (تُستخدم في الاختبار ومن الشاشة) ————— */
  function integrityCheck() {
    var problems = [], warnings = [];
    // 1) أرصدة المخزون = مجموع الحركات
    DB.readAll('item_stock').forEach(function (s) {
      var sum = 0;
      DB.find('stock_moves', function (m) {
        return str_(m.item_id) === str_(s.item_id) && str_(m.warehouse_id) === str_(s.warehouse_id);
      }).forEach(function (m) { sum += num_(m.qty_base); });
      if (Math.abs(sum - num_(s.qty_base)) > 0.001) {
        problems.push({ type: 'stock_vs_moves', item: s.item_id, wh: s.warehouse_id, moves_sum: sum, stock_row: s.qty_base });
      }
    });
    // 2) رصيد حساب المخزون 1141 = Σ (كمية × تكلفة) بكل الحركات
    var invAcc = ACCOUNTS.byCode('1141');
    if (invAcc) {
      var gl = 0;
      DB.find('journal_lines', function (l) { return str_(l.account_id) === str_(invAcc.id); }).forEach(function (l) { gl += num_(l.debit_base) - num_(l.credit_base); });
      var moves = 0;
      DB.readAll('stock_moves').forEach(function (m) { moves += num_(m.qty_base) * num_(m.unit_cost_base); });
      moves = round_(moves, baseDecimals_());
      if (Math.abs(gl - moves) > SETTINGS.getNum('rounding_tolerance', 1)) {
        problems.push({ type: 'gl_vs_moves', gl_1141: gl, moves_value: moves, diff: round_(gl - moves, 2) });
      }
    }
    // 3) أرصدة سالبة = تحذير (مصرح به بعد صلاحية بيع فوق المتاح) وليس عطلًا
    DB.readAll('item_stock').forEach(function (s) {
      if (num_(s.qty_base) < -0.0001) warnings.push({ type: 'negative_stock', item: s.item_id, qty: s.qty_base });
    });
    return { ok: problems.length === 0, problems: problems, warnings: warnings };
  }

  return {
    categoriesList: categoriesList, categoryCreate: categoryCreate,
    unitsList: unitsList, unitCreate: unitCreate,
    itemsList: itemsList, itemCreate: itemCreate, itemUpdate: itemUpdate,
    itemUnits: itemUnits, itemUnitsSet: itemUnitsSet,
    pricesList: pricesList, priceSet: priceSet, lookupBarcode: lookupBarcode,
    getStock: getStockRow_, moveIn: moveIn, moveOut: moveOut,
    movesList: movesList, reorderReport: reorderReport,
    countCreate: countCreate, countSetLines: countSetLines, countPost: countPost,
    integrityCheck: integrityCheck, ensureDefaults: ensureDefaults_, DEFAULT_WH: DEFAULT_WH
  };
})();
