// Saving an edit of a posted invoice — shared by the invoice edit page and the
// sale screen (new-sale-ar.html?edit=<id>), so the money rules live in one place.
//
// s = {
//   invoice,            the invoices row as loaded
//   items,              lines after editing (existing ones keep .id, new ones have _new: true)
//   removedItems,       existing lines the user removed
//   method,             new payment method: cash | bank | credit | mixed
//   mixed: {cash, bank} paid now at the sale for "mixed" (shop currency, incl. other currencies)
//   newBreakdown,       pay_breakdown for mixed with other currencies (or null)
//   newCustomer,        {id} when the sale's customer changes
//   FX, FX_CUR, fxLineSum   sale priced in another currency (invoice page only)
//   counterparty        seller name (buyRetail)
// }
// Returns { error } on failure, {} when saved.

// Payments taken from the customer's account after the sale (later payments,
// deposits) that were allocated to this invoice. They stay paid whatever the edit.
// A mixed invoice also carries it as amount_paid − what was paid at the sale (older invoices have no allocation rows).
async function gmInvoiceLaterPaid(invoice) {
  if (invoice.type !== 'sale') return 0;
  const { data } = await goldmindClient.from('customer_debts').select('movement_type, cash_amount')
    .eq('invoice_id', invoice.id).eq('source', 'allocation');
  const r2 = v => Math.round(v * 100) / 100;
  const alloc = r2((data || []).reduce((t, r) => t + (r.movement_type === 'debt_decrease' ? 1 : -1) * Number(r.cash_amount || 0), 0));
  return Math.max(alloc, invoice.payment_method === 'mixed'
    ? r2(Number(invoice.amount_paid || 0) - Number(invoice.cash_paid_amount || 0) - Number(invoice.bank_paid_amount || 0)) : 0);
}
// same split of currencies? (jsonb hands keys back in its own order, so compare the values)
function gmSameBreakdown(a, b) {
  const norm = x => JSON.stringify((Array.isArray(x) && x.length ? x : []).map(r => [String(r.currency).toUpperCase(), Math.round(Number(r.amount) * 100), Number(r.rate), r.method]));
  return norm(a) === norm(b);
}

async function gmPostEditLedger(invoice, paymentMethod, amount, mode, description, editDelta) {
  const invoiceType = invoice.type;
  const isTraderInvoice = invoiceType === 'buyTrader' || invoiceType === 'buyRetail';
  const isAdding = mode === 'add';
  if (paymentMethod === 'cash' || paymentMethod === 'bank') {
    // Sale: adding money in means direction 'in'; purchase: adding means 'out'.
    const direction = invoiceType === 'sale' ? (isAdding ? 'in' : 'out') : (isAdding ? 'out' : 'in');
    await goldmindClient.from('cash_movements').insert({
      store_id: GOLDMIND_STORE_ID, box: 'main', direction, amount,
      description, created_by: GOLDMIND_STAFF_ID, invoice_id: invoice.id, edit_delta: !!editDelta
    });
  } else if (paymentMethod === 'credit' && invoiceType === 'sale') {
    await goldmindClient.from('customer_debts').insert({
      store_id: GOLDMIND_STORE_ID, customer_id: invoice.customer_id, invoice_id: invoice.id,
      movement_type: isAdding ? 'debt_increase' : 'debt_decrease',
      cash_amount: amount, gold_grams_24k: 0,
      notes: description, created_by: GOLDMIND_STAFF_ID
    });
  } else if (paymentMethod === 'credit' && isTraderInvoice) {
    await goldmindClient.from('trader_movements').insert({
      store_id: GOLDMIND_STORE_ID, trader_id: invoice.trader_id, invoice_id: invoice.id,
      movement_type: isAdding ? 'debt_increase' : 'debt_decrease',
      weight_grams: 0, karat: null, gold_24k_equivalent: 0, fab_fee_amount: amount,
      notes: description
    });
  }
}

async function gmSaveInvoiceEdit(s) {
  const invoice = s.invoice, items = s.items, removedItems = s.removedItems || [];
  const FX = s.FX || 0, FX_CUR = s.FX_CUR || '';
  const newPaymentMethod = s.method;
  const r2 = v => Math.round(v * 100) / 100;
  const newTotal = r2(items.reduce((t, it) => t + Number(it.line_total || 0), 0));
  const oldTotal = Number(invoice.total_amount);
  let later = await gmInvoiceLaterPaid(invoice);
  const mixCash = (s.mixed && s.mixed.cash) || 0, mixBank = (s.mixed && s.mixed.bank) || 0;

  if (invoice.type === 'sale') {
    if (later > newTotal + 0.009) return { error: 'دُفع على هذه الفاتورة لاحقاً ' + gmFormatNumber(later) + ' من حساب الزبون، وهو أكبر من الإجمالي الجديد. أعد الدفعة للزبون أولاً.' };
    if (newPaymentMethod === 'mixed' && mixCash + mixBank + later > newTotal + 0.009) return { error: 'المبلغ المدفوع (نقدي + فيزا) أكبر من إجمالي الفاتورة' };
  }

  // Reason first, before any write, so a cancel never leaves a half-saved edit.
  if (typeof gmAskReason === 'function' && typeof document !== 'undefined') {
    const reason = await gmAskReason('سبب تعديل الفاتورة');
    if (!reason) return { error: 'لم يُحفظ التعديل — يجب كتابة سبب التعديل.' };
    gmSetReason(reason);
  }

  // customer first (with the invoice's old amounts), so its remaining debt moves
  // to the new customer and any difference below is posted on the new one
  if (invoice.type === 'sale' && s.newCustomer && s.newCustomer.id && s.newCustomer.id !== invoice.customer_id) {
    // ponytail: a plain confirm(); a two-button dialog would read better if staff find OK/Cancel unclear
    const movePayments = later > 0.009 && typeof confirm === 'function' && confirm(
      'دُفع على هذه الفاتورة لاحقاً ' + gmFormatNumber(later) + ' من حساب الزبون السابق.\n\n'
      + 'اضغط «موافق» إذا كانت هذه الدفعات من الزبون الجديد أيضاً (تصحيح اسم): تبقى الفاتورة مدفوعة ولا يتغيّر رصيد أيٍّ منهما.\n\n'
      + 'اضغط «إلغاء» إذا كانت من الزبون السابق: تعود رصيداً له، وينتقل المبلغ إلى الزبون الجديد ديناً عليه.');
    const { error } = await goldmindClient.rpc('sale_invoice_change_customer', { p_invoice: invoice.id, p_customer: s.newCustomer.id, p_move_payments: movePayments });
    if (error) return { error: 'تعذّر تغيير الزبون: ' + error.message };
    invoice.customer_id = s.newCustomer.id;
    {
      // the server may have changed what is paid (payments returned, the new customer's credit applied):
      // carry on from its amounts, not the ones loaded with the page
      const { data: fresh } = await goldmindClient.from('invoices').select('amount_paid, status').eq('id', invoice.id).maybeSingle();
      if (fresh) { invoice.amount_paid = fresh.amount_paid; invoice.status = fresh.status; }
      later = await gmInvoiceLaterPaid(invoice);
    }
  }

  const isTrader = invoice.type === 'buyTrader' || invoice.type === 'buyRetail';
  // purchase lines bought as bulk scrap: the batch (and so the «كسر NN» box) follows the line's weight
  // and karat (بشار 2026-11-30 — PINV-2026-000048 edited 72→75 g, the box stayed at 72). The change is
  // measured against the batch itself, so re-saving an invoice also heals a batch left behind earlier.
  // Checked before anything is written: a batch can't drop below what was already taken out of it.
  const lotFixes = [];
  if (isTrader) {
    const lotIds = items.filter(i => !i._new && i.gold_stock_lot_id).map(i => i.gold_stock_lot_id);
    const { data: lots, error: lotsErr } = lotIds.length
      ? await goldmindClient.from('gold_stock_lots').select('id, karat, box_name, weight_grams_total, weight_grams_remaining, source_invoice_id').in('id', lotIds)
      : { data: [] };
    if (lotsErr) return { error: 'تعذّر قراءة الكسر المرتبط بالفاتورة: ' + lotsErr.message };
    for (const it of items.filter(i => !i._new && i.gold_stock_lot_id)) {
      const lot = (lots || []).find(l => l.id === it.gold_stock_lot_id);
      if (!lot || lot.source_invoice_id !== invoice.id) continue; // only the batch this invoice created
      const w = Number(it.weight_grams), k = Number(it.karat);
      if (!(w > 0)) return { error: 'وزن غير صحيح في أحد سطور الفاتورة.' };
      const delta = Math.round((w - Number(lot.weight_grams_total)) * 1000) / 1000;
      const remaining = Math.round((Number(lot.weight_grams_remaining) + delta) * 1000) / 1000;
      if (remaining < -0.0005) {
        return { error: 'خرج من كسر هذا السطر ' + gmFormatNumber(Number(lot.weight_grams_total) - Number(lot.weight_grams_remaining)) + ' غ، فلا يمكن أن يصبح وزنه ' + gmFormatNumber(w) + ' غ.' };
      }
      const patch = {};
      if (Math.abs(delta) > 0.0005) { patch.weight_grams_total = w; patch.weight_grams_remaining = Math.max(0, remaining); }
      if (k && k !== Number(lot.karat)) {
        patch.karat = k;
        if (lot.box_name === 'كسر ' + lot.karat) patch.box_name = 'كسر ' + k; // a scrap box moves with its karat
      }
      it.accounting_weight_grams = w; // scrap is bought by its weight: no separate accounting weight
      if (Object.keys(patch).length) lotFixes.push({ id: lot.id, patch });
    }
  }
  const updatePayload = {
    payment_method: newPaymentMethod,
    total_amount: newTotal,
    amount_paid: (newPaymentMethod === 'credit') ? 0 : newTotal
  };
  // Sale invoices: money already received stays received. Only a fully paid
  // invoice settles the difference in cash; otherwise the difference goes to
  // the customer's debt on this invoice (and a total below what was paid is refunded).
  let saleMoney = null;
  if (invoice.type === 'sale') {
    const oldPaid = Number(invoice.amount_paid || 0);
    const oldRem = oldTotal - oldPaid;
    // a debt invoice switched to cash / card: the rest is collected now (today), the debt is cleared
    const collectNow = oldRem > 0.009 && (newPaymentMethod === 'cash' || newPaymentMethod === 'bank') && newPaymentMethod !== invoice.payment_method;
    if (collectNow && typeof confirm === 'function' && !confirm('سيُسجَّل تحصيل ' + gmFormatNumber(r2(newTotal - oldPaid)) + (newPaymentMethod === 'bank' ? ' فيزا/تحويل' : ' نقداً') + ' اليوم، ويُلغى دين هذه الفاتورة على الزبون. متابعة؟')) {
      return { error: 'لم تُحفظ التعديلات.' };
    }
    const newPaid = newPaymentMethod === 'mixed' ? r2(mixCash + mixBank + later)
      : newPaymentMethod === 'credit' ? later : (oldRem <= 0.009 || collectNow) ? newTotal : Math.max(later, Math.min(oldPaid, newTotal));
    saleMoney = { cashDelta: newPaid - oldPaid, debtDelta: (newTotal - newPaid) - oldRem };
    if (FX && newTotal > 0) {
      // keep the typed amounts exact: new rate = total typed ÷ invoice total
      const newRate = s.fxLineSum / newTotal;
      updatePayload.pay_fx_rate = newRate;
      saleMoney.fxDelta = r2(newPaid * newRate - oldPaid * FX);
    }
    updatePayload.amount_paid = newPaid;
    updatePayload.status = newTotal - newPaid > 0.009 ? 'unpaid' : 'paid';
    if (oldRem > 0.009 && !collectNow && newPaymentMethod !== 'credit' && newPaymentMethod !== 'mixed') updatePayload.payment_method = invoice.payment_method;
    updatePayload.cash_paid_amount = newPaymentMethod === 'mixed' ? mixCash : null;
    updatePayload.bank_paid_amount = newPaymentMethod === 'mixed' ? mixBank : null;
    // The currencies paid changed: take the invoice's old money out of the box (in the old
    // currencies) and put the new payment in (in the new ones), instead of one net delta.
    const newBD = s.newBreakdown || null;
    if (!FX && !gmSameBreakdown(invoice.pay_breakdown, newBD)) {
      updatePayload.pay_breakdown = newBD;
      saleMoney.replace = { newIn: Math.max(0, r2(newPaid - later)) };
    }
  } else if (invoice.type === 'buyRetail') {
    updatePayload.counterparty_name = s.counterparty || null;
  }

  // currency switch: what the invoice holds in the main box now (the difference is booked after the update)
  if (saleMoney && saleMoney.replace) {
    const { data: cms } = await goldmindClient.from('cash_movements').select('direction, amount').eq('invoice_id', invoice.id);
    saleMoney.replace.inBox = r2((cms || []).reduce((t, m) => t + (m.direction === 'in' ? 1 : -1) * Number(m.amount || 0), 0));
  }
  const { error: invUpdateError } = await goldmindClient.from('invoices').update(updatePayload).eq('id', invoice.id);
  if (invUpdateError) return { error: 'تعذّر حفظ الفاتورة: ' + invUpdateError.message };

  // fields on lines that already existed
  for (const it of items.filter(i => !i._new)) {
    const patch = { description: it.description, weight_grams: it.weight_grams, accounting_weight_grams: it.accounting_weight_grams ?? null, karat: it.karat, line_total: it.line_total };
    // karat changed: the purchase-day price follows the karat (gold price is proportional to karat),
    // never today's price (بشار 2026-11-30)
    const k0 = Number(it._origKarat), k1 = Number(it.karat);
    if (it.gold_price_per_gram != null && k0 > 0 && k1 > 0 && k0 !== k1) patch.gold_price_per_gram = Math.round(Number(it.gold_price_per_gram) * k1 / k0 * 100) / 100;
    await goldmindClient.from('invoice_items').update(patch).eq('id', it.id);
  }

  // a piece bought on this invoice and still in stock: its weight follows the edited line (gross and accounting)
  if (isTrader) {
    for (const it of items.filter(i => !i._new && i.piece_id && i._origWeight != null && Math.abs(Number(i.weight_grams) - Number(i._origWeight)) > 0.0005)) {
      const w = Number(it.weight_grams);
      if (!(w > 0)) continue;
      await goldmindClient.from('pieces').update({ weight_grams: w, accounting_weight_grams: w }).eq('id', it.piece_id).eq('status', 'available');
    }
  }
  for (const fx of lotFixes) {
    const { error: lotUpdErr } = await goldmindClient.from('gold_stock_lots').update(fx.patch).eq('id', fx.id);
    if (lotUpdErr) return { error: 'حُفظت الفاتورة لكن تعذّر تحديث صندوق الكسر: ' + lotUpdErr.message };
  }

  // brand-new lines (a purchase gets a new piece in stock; a sale line reuses a
  // piece found by barcode, or stays unlinked like a manual sale line)
  // scrap added on edit needs the shop's gold price saved on the line, or its purchase profit is lost
  // (PINV-2026-000048, بشار 2026-11-30): a line of the same karat on this invoice, else today's price
  let todayPrices = null;
  if (invoice.type === 'buyRetail' && items.some(i => i._new && i.gold_price_per_gram == null)) {
    const { data: gp } = await goldmindClient.from('gold_prices').select('karat, price_per_gram').eq('store_id', GOLDMIND_STORE_ID);
    todayPrices = {}; (gp || []).forEach(p => { todayPrices[p.karat] = Number(p.price_per_gram) || null; });
  }
  for (const it of items.filter(i => i._new)) {
    let pieceId = it.piece_id, lotId = null;
    if (todayPrices && it.gold_price_per_gram == null) {
      const same = items.find(o => !o._new && Number(o.karat) === Number(it.karat) && o.gold_price_per_gram != null);
      it.gold_price_per_gram = same ? same.gold_price_per_gram : (todayPrices[it.karat] || null);
    }
    if (!pieceId && invoice.type === 'buyRetail') {
      // a purchase from a person is scrap: it goes to the «كسر NN» bulk stock like the original lines,
      // not to a nameless piece (بشار 2026-11-24 — barcode 001297 had no history and no source)
      const { data: lot, error: lotErr } = await goldmindClient.from('gold_stock_lots').insert({
        store_id: GOLDMIND_STORE_ID, karat: it.karat, weight_grams_total: it.weight_grams, weight_grams_remaining: it.weight_grams,
        cost_fabrication_per_gram: 0, source_invoice_id: invoice.id, box_name: 'كسر ' + it.karat,
        notes: it.description || ('ذهب كسر عيار ' + it.karat + ' — أُضيف عند تعديل ' + invoice.invoice_number), created_by: GOLDMIND_STAFF_ID
      }).select('id').single();
      if (lotErr) return { error: 'تعذّر إضافة الكسر للمخزون: ' + lotErr.message };
      lotId = lot.id;
    } else if (!pieceId && isTrader) {
      const { data: barcode, error: bcError } = await goldmindClient.rpc('next_piece_barcode', { target_store_id: GOLDMIND_STORE_ID, category: 'gold' });
      const { data: newPiece } = await goldmindClient.from('pieces').insert({
        store_id: GOLDMIND_STORE_ID, barcode: bcError ? null : barcode,
        weight_grams: it.weight_grams, karat: it.karat, description_ar: it.description,
        status: 'available', created_by: GOLDMIND_STAFF_ID
      }).select().single();
      pieceId = newPiece ? newPiece.id : null;
      if (pieceId) await goldmindClient.from('piece_movements').insert({ store_id: GOLDMIND_STORE_ID, piece_id: pieceId, event_type: 'created',
        note: 'دخلت المخزن بفاتورة الشراء ' + invoice.invoice_number + ' (أُضيفت عند تعديل الفاتورة)', created_by: GOLDMIND_STAFF_ID });
    } else if (pieceId && invoice.type === 'sale') {
      await goldmindClient.from('pieces').update({ status: 'sold' }).eq('id', pieceId);
      await goldmindClient.from('piece_movements').insert({ store_id: GOLDMIND_STORE_ID, piece_id: pieceId, event_type: 'sold', note: 'بيع بفاتورة ' + invoice.invoice_number + ' (أُضيفت عند تعديل الفاتورة)', created_by: GOLDMIND_STAFF_ID });
    }
    await goldmindClient.from('invoice_items').insert({
      invoice_id: invoice.id, piece_id: pieceId, gold_stock_lot_id: lotId, barcode: it.barcode,
      karat: it.karat, weight_grams: it.weight_grams, accounting_weight_grams: it.accounting_weight_grams,
      fabrication_fee: pieceId ? 0 : Math.max(0, Number(it.fabrication_fee) || 0), line_total: it.line_total,
      description: it.description, description_en: it.description_en,
      gold_price_per_gram: it.gold_price_per_gram
    });
  }

  // removed lines: pieces / diamonds / bulk-lot weight go back to stock
  const bulkRestoreByLot = {};
  for (const it of removedItems) {
    await goldmindClient.from('invoice_items').delete().eq('id', it.id);
    if (it.piece_id) {
      await goldmindClient.from('pieces').update({ status: invoice.type === 'sale' ? 'available' : 'cancelled' }).eq('id', it.piece_id);
      await goldmindClient.from('piece_movements').insert({ store_id: GOLDMIND_STORE_ID, piece_id: it.piece_id, event_type: invoice.type === 'sale' ? 'returned' : 'status_changed',
        note: 'حُذفت من الفاتورة ' + invoice.invoice_number + ' عند التعديل' + (invoice.type === 'sale' ? ' فعادت متوفرة' : ''), created_by: GOLDMIND_STAFF_ID });
    }
    if (it.diamond_piece_id) {
      await goldmindClient.from('diamond_pieces').update({ status: invoice.type === 'sale' ? 'available' : 'cancelled' }).eq('id', it.diamond_piece_id);
    }
    if (it.gold_stock_lot_id && it.weight_grams && invoice.type === 'sale') {
      bulkRestoreByLot[it.gold_stock_lot_id] = (bulkRestoreByLot[it.gold_stock_lot_id] || 0) + Number(it.weight_grams);
    }
    // a purchase line removed: its scrap weight leaves stock again
    if (it.gold_stock_lot_id && it.weight_grams && isTrader) {
      bulkRestoreByLot[it.gold_stock_lot_id] = (bulkRestoreByLot[it.gold_stock_lot_id] || 0) - Number(it.weight_grams);
    }
  }
  for (const lotId of Object.keys(bulkRestoreByLot)) {
    const { data: lot } = await goldmindClient.from('gold_stock_lots').select('weight_grams_remaining').eq('id', lotId).maybeSingle();
    if (lot) await goldmindClient.from('gold_stock_lots').update({ weight_grams_remaining: Math.max(0, Number(lot.weight_grams_remaining) + bulkRestoreByLot[lotId]) }).eq('id', lotId);
  }

  // the money / debt effect, dated today
  if (saleMoney) {
    if (saleMoney.replace) {
      // main box: only the difference; daily box: the invoice's own rows are rewritten in place
      // (same day, one row per currency) — no "out old / in new" rows
      const diff = r2(saleMoney.replace.newIn - saleMoney.replace.inBox);
      if (Math.abs(diff) > 0.009) await goldmindClient.from('cash_movements').insert({
        store_id: GOLDMIND_STORE_ID, box: 'main', direction: diff > 0 ? 'in' : 'out', amount: Math.abs(diff), invoice_id: invoice.id, created_by: GOLDMIND_STAFF_ID,
        edit_delta: true, description: 'تعديل عملات الدفع — فرق الفاتورة ' + invoice.invoice_number
      });
      const { error: rwErr } = await goldmindClient.rpc('gm_invoice_daily_rewrite', { p_invoice: invoice.id });
      if (rwErr) console.warn('daily box rewrite', rwErr.message);
    } else if (Math.abs(saleMoney.cashDelta) > 0.009) {
      await goldmindClient.from('cash_movements').insert({
        store_id: GOLDMIND_STORE_ID, box: 'main', direction: saleMoney.cashDelta > 0 ? 'in' : 'out', amount: r2(Math.abs(saleMoney.cashDelta)),
        description: (saleMoney.cashDelta > 0 ? 'تحصيل فرق تعديل فاتورة ' : 'رد فرق تعديل فاتورة ') + invoice.invoice_number,
        created_by: GOLDMIND_STAFF_ID, invoice_id: invoice.id, edit_delta: true, // changes the invoice's own row in the daily box
        ...(saleMoney.fxDelta ? { fx_amount: Math.abs(saleMoney.fxDelta), fx_currency: FX_CUR } : {})
      });
    }
    if (Math.abs(saleMoney.debtDelta) > 0.009 && invoice.customer_id) {
      await goldmindClient.from('customer_debts').insert({
        store_id: GOLDMIND_STORE_ID, customer_id: invoice.customer_id, invoice_id: invoice.id,
        movement_type: saleMoney.debtDelta > 0 ? 'debt_increase' : 'debt_decrease',
        cash_amount: r2(Math.abs(saleMoney.debtDelta)), gold_grams_24k: 0, source: 'invoice_edit',
        notes: 'تعديل فاتورة ' + invoice.invoice_number, created_by: GOLDMIND_STAFF_ID
      });
    }
  } else if (invoice.payment_method === newPaymentMethod) {
    // same way of paying: post only the difference, so the box shows the invoice once with its final value
    const delta = r2(newTotal - oldTotal);
    if (Math.abs(delta) > 0.009) {
      await gmPostEditLedger(invoice, newPaymentMethod, Math.abs(delta), delta > 0 ? 'add' : 'remove',
        (delta > 0 ? 'زيادة' : 'نقص') + ' قيمة فاتورة ' + invoice.invoice_number + ' بعد التعديل', true);
    }
  } else {
    // way of paying changed (e.g. cash → on the trader's account): undo it in the old place, post it in the new one
    if (oldTotal > 0) await gmPostEditLedger(invoice, invoice.payment_method, oldTotal, 'remove', 'حذف قيمة فاتورة ' + invoice.invoice_number + ' (قبل التعديل)');
    if (newTotal > 0) await gmPostEditLedger(invoice, newPaymentMethod, newTotal, 'add', 'إضافة قيمة فاتورة ' + invoice.invoice_number + ' (بعد التعديل)');
  }
  return {};
}

// After saving, go back to where the invoice was opened from (accounting check,
// daily box, invoice list…), skipping the invoice view; else the invoice view.
function gmAfterInvoiceEdit(id) {
  try {
    const stack = JSON.parse(sessionStorage.getItem('gm_nav_stack') || '[]');
    while (stack.length && /(invoice-(edit|print)-ar|new-sale-ar)\.html/.test(stack[stack.length - 1])) stack.pop();
    if (stack.length) {
      sessionStorage.setItem('gm_nav_stack', JSON.stringify(stack));
      sessionStorage.setItem('gm_nav_going_back', '1');
      window.location.replace(stack[stack.length - 1]);
      return;
    }
  } catch (e) { /* storage unavailable → the invoice view */ }
  window.location.replace('invoice-print-ar.html?id=' + id);
}
