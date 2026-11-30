// خياس الذهب (بشار 2026-11-30) — Project doc claude/gold-loss-khayas-spec.md
// A piece sold at a weight different from its stock weight:
//   sold below its ACCOUNTING weight → loss  = accounting − sold   (grams > 0)
//   sold above its GROSS weight      → gain  = sold − gross        (grams < 0)
//   between the two                  → nothing (the gross extra is not gold the shop paid for)
// The seller confirms; the row goes to the «خياس الذهب» log only — never on the customer's invoice.

function gmGoldLossGrams(gross, acc, sold) {
  var g = Number(gross), a = Number(acc), s = Number(sold);
  if (!(s > 0)) return 0;
  if (!(a > 0)) a = g;
  if (!(g > 0)) g = a;
  var r = function (n) { return Math.round(n * 1000) / 1000; };
  if (a > 0 && s < a - 0.0005) return r(a - s);
  if (g > 0 && s > g + 0.0005) return -r(s - g);
  return 0;
}
// ponytail: self-check — acc 15 / gross 16: 15.85 → nothing, 14.90 → loss 0.1, 16.10 → gain 0.1
console.assert(gmGoldLossGrams(16, 15, 15.85) === 0 && gmGoldLossGrams(16, 15, 14.9) === 0.1 && gmGoldLossGrams(16, 15, 16.1) === -0.1, 'gmGoldLossGrams');

function gmGoldLossQuestion(grams, barcode) {
  var w = Math.abs(grams).toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  return grams > 0
    ? 'وزن القطعة ' + (barcode || '') + ' نزل عن وزنها المحاسبي بـ ' + w + ' غ.\nاحتساب الفرق خياس ذهب؟\n(موافق = خياس يُخصم من الربح · إلغاء = تصحيح وزن فقط)'
    : 'وزن القطعة ' + (barcode || '') + ' زاد عن وزنها القائم بـ ' + w + ' غ.\nاحتساب الفرق زيادة ذهب؟\n(موافق = زيادة تُضاف للربح · إلغاء = تصحيح وزن فقط)';
}

// After the invoice is saved: one log row per line the seller confirmed. lines: [{ pieceId, grams }]
// Returns the barcodes that could not be recorded (the sale itself is already saved).
async function gmRecordGoldLosses(invoiceId, lines) {
  var todo = (lines || []).filter(function (l) { return l.pieceId && l.grams; });
  if (!todo.length) return [];
  var failed = [];
  var res = await goldmindClient.from('invoice_items').select('id, piece_id').eq('invoice_id', invoiceId)
    .in('piece_id', todo.map(function (l) { return l.pieceId; }));
  var byPiece = {};
  (res.data || []).forEach(function (it) { byPiece[it.piece_id] = it.id; });
  for (var i = 0; i < todo.length; i++) {
    var l = todo[i], itemId = byPiece[l.pieceId];
    var r = itemId ? await goldmindClient.rpc('record_sale_gold_loss', { p_item: itemId, p_grams: l.grams, p_notes: null }) : { error: { message: 'no line' } };
    if (r.error) failed.push(l.barcode || '');
  }
  return failed;
}
