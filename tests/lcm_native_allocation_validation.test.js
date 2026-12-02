const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function fixture({ enabled = true, lookupError, existing = true, linked = false, finalizationError } = {}) {
  const rows = [
    { id: '172', itemId: '3558', itemText: 'Item A', purchaseOrderId: '17275', trackItem: true, quantity: 2, itemReceiptId: linked ? '17277' : '' },
    { id: '173', itemId: '3543', itemText: 'Item B', purchaseOrderId: '17275', trackItem: true, quantity: 2, itemReceiptId: linked ? '17277' : '' },
  ];
  const calls = { lookups: [], searches: [], finalized: [], allocations: 0 };
  let accounting;
  let source = fs.readFileSync('src/FileCabinet/SuiteScripts/landed-cost-management/lcm_accounting_lib.js', 'utf8');
  source = source.replace('  return {\n    MODES,\n', `
  buildAllocationPreview = () => ({ ok: true, mode: 'allocation', modeText: 'Landed Cost Recalculation', createdBillRows: [{}], unallocatedCreatedRows: [{}], allocationTargetCount: 2 });
  fetchLcmReceiptItems = () => fixtureRows;
  finalizeSelectedLcmItemReceipt = finalizeExisting;
  allocateCreatedCosts = () => { fixtureCalls.allocations += 1; };
  finalizeCostAllocationAfterReceipts = () => ({ allocatedRowCount: fixtureRows.every(row => row.itemReceiptId) ? 2 : 0 });
  return {
    validateLandedCostItemSetup: typeof validateLandedCostItemSetup === 'function' ? validateLandedCostItemSetup : undefined,
    MODES,
`);
  vm.runInNewContext(source, {
    fixtureRows: rows, fixtureCalls: calls,
    finalizeExisting: (receiptId, parentId) => {
      calls.finalized.push({ receiptId, parentId });
      if (finalizationError) throw new Error(finalizationError);
      rows.forEach(row => { row.itemReceiptId = receiptId; });
    },
    define: (deps, factory) => {
      accounting = factory({}, {}, {
        create: () => { throw new Error('Recovery must not create a transaction'); },
        transform: () => { throw new Error('Recovery must not transform a PO'); },
      }, {
        Type: { ITEM_RECEIPT: 'itemreceipt' },
        lookupFields: ({ id }) => {
          calls.lookups.push(id);
          if (lookupError) throw new Error(lookupError);
          return { tracklandedcost: enabled };
        },
        create: (options) => {
          calls.searches.push(options);
          return { run: () => ({ each: visit => {
            if (existing) visit({ getValue: ({ name }) => name === 'internalid' ? '17277' : 'IR-TEST' });
          } }) };
        },
      }, {
        RECORDS: {}, FIELDS: {}, DEFAULTS: {},
        TRANSACTION_FIELDS: { itemReceipt: { sourceKey: 'custbody_lcm_ir_source_key' } },
      }, { recalculate: () => {} });
    },
  });
  return { accounting, rows, calls };
}

test('tracked receipt items require native Track Landed Cost before receipt save', () => {
  const { accounting, rows } = fixture({ enabled: false });
  assert.equal(typeof accounting.validateLandedCostItemSetup, 'function', 'missing native item eligibility validation');
  const errors = accounting.validateLandedCostItemSetup(rows);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /LCM Item 172.*Item A.*Track Landed Cost/);
});

test('native eligibility lookup accepts enabled items, skips untracked rows and deduplicates item IDs', () => {
  const { accounting, rows, calls } = fixture();
  assert.equal(typeof accounting.validateLandedCostItemSetup, 'function');
  assert.equal(accounting.validateLandedCostItemSetup([
    rows[0], { ...rows[0], id: '174' }, { ...rows[1], trackItem: false },
  ]).length, 0);
  assert.deepEqual(calls.lookups, ['3558']);
});

test('native item setup lookup failures stop validation instead of assuming eligibility', () => {
  const { accounting, rows } = fixture({ lookupError: 'Permission denied' });
  assert.equal(typeof accounting.validateLandedCostItemSetup, 'function');
  assert.match(accounting.validateLandedCostItemSetup(rows).join('\n'), /Cannot verify.*Permission denied/);
});

test('Recalculate finalizes the saved marked receipt once and never creates a replacement', () => {
  const { accounting, calls } = fixture();
  const result = accounting.recalculateAllocatedCosts('62');
  assert.deepEqual(calls.finalized, [{ receiptId: '17277', parentId: '62' }]);
  assert.equal(calls.searches.length, 1);
  assert.match(JSON.stringify(calls.searches[0].filters), /LCM62::PO17275/);
  assert.equal(result.allocatedRowCount, 2);
  assert.equal(result.created.length, 0);
  assert.equal(result.recoveredReceipts[0].id, '17277');
});

test('Recalculate leaves unreceived POs and already-linked receipts alone', () => {
  for (const options of [{ existing: false }, { linked: true }]) {
    const { accounting, calls } = fixture(options);
    accounting.recalculateAllocatedCosts('62');
    assert.equal(calls.finalized.length, 0);
  }
});

test('failed recovery identifies the saved receipt and does not mark allocation complete', () => {
  const { accounting, calls } = fixture({ finalizationError: 'Track Landed Cost is disabled' });
  assert.throws(() => accounting.recalculateAllocatedCosts('62'), /Item Receipt 17277.*already saved.*Do not create another receipt/);
  assert.equal(calls.allocations, 0);
});
