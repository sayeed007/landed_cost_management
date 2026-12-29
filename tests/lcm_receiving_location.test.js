const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function fakeRecord(values, lines = []) {
  return {
    getValue: ({ fieldId }) => values[fieldId] ?? '',
    getText: () => '',
    getLineCount: () => lines.length,
    getSublistValue: ({ line, fieldId }) => lines[line][fieldId] ?? '',
    setSublistValue: ({ line, fieldId, value }) => { lines[line][fieldId] = value; },
  };
}

function fixture(location = '8', plannedLocation = '', persistedReceiptId = '') {
  const row = {
    id: '165', purchaseOrderId: '100', itemId: '207', poLineKey: '100:501',
    quantity: 5, receivingLocation: plannedLocation, itemReceiptId: '',
  };
  const line = { item: '207', orderline: '1', quantity: 5, itemreceive: true, location };
  const receipt = fakeRecord({ createdfrom: '100', management: '60', marker: 'LCM60::PO100' }, [line]);
  const po = fakeRecord({}, [{ item: '207', lineuniquekey: '501', line: '1' }]);
  const writes = [];
  let accounting;
  let source = fs.readFileSync('src/FileCabinet/SuiteScripts/landed-cost-management/lcm_accounting_lib.js', 'utf8');
  source = source.replace('    MODES,\n', '    configureItemReceiptLines, validateItemReceiptLinePlan, linkLcmItemsToItemReceipt,\n    MODES,\n');
  vm.runInNewContext(source, {
    define: (deps, factory) => {
      accounting = factory({}, { error: () => {} }, {
        Type: { PURCHASE_ORDER: 'purchaseorder', ITEM_RECEIPT: 'itemreceipt' },
        load: ({ type }) => type === 'purchaseorder' ? po : receipt,
        submitFields: ({ id, values }) => { writes.push({ id, values }); },
      }, {
        lookupFields: () => ({ receipt: persistedReceiptId ? [{ value: persistedReceiptId }] : [] }),
      }, {
        RECORDS: { lcmItems: 'lcmitem' },
        FIELDS: { lcmItems: { itemReceipt: 'receipt', receivingLocation: 'location' } },
        TRANSACTION_FIELDS: { itemReceipt: { lcmManagement: 'management', sourceKey: 'marker' } },
        DEFAULTS: {},
      }, {});
    },
  });
  return { accounting, receipt, row, line, writes };
}

test('native receipt accepts a supplied location when the PO/LCM location is missing', () => {
  const { accounting, receipt, row, line } = fixture();
  accounting.configureItemReceiptLines(receipt, { purchaseOrderId: '100', rows: [row] }, { useReceiptLocation: true });
  assert.equal(line.location, '8');
});

test('native receipt preserves a user location override until successful finalization', () => {
  const { accounting, receipt, row, line } = fixture('8', '5');
  accounting.configureItemReceiptLines(receipt, { purchaseOrderId: '100', rows: [row] }, { useReceiptLocation: true });
  assert.equal(line.location, '8');
  assert.equal(accounting.validateItemReceiptLinePlan(receipt, '100', [row]).length, 0);
});

test('missing final receipt location is rejected even when LCM has a PO default', () => {
  const { accounting, receipt, row } = fixture('', '5');
  assert.throws(() => accounting.configureItemReceiptLines(
    receipt, { purchaseOrderId: '100', rows: [row] }, { useReceiptLocation: true }
  ), /Receiving Location/);
});

test('saved receipt location and link are written together to the matching LCM row', () => {
  const { accounting, row, writes } = fixture('8', '5');
  accounting.linkLcmItemsToItemReceipt([row], '200');
  assert.equal(JSON.stringify(writes), JSON.stringify([
    { id: '165', values: { receipt: '200', location: '8' } },
  ]));
});

test('a stale caller does not relink a row that the receipt afterSubmit already linked', () => {
  const { accounting, row, writes } = fixture('8', '5', '200');
  accounting.linkLcmItemsToItemReceipt([row], '200');
  assert.equal(writes.length, 0);
});

test('location stays locked after linking and during saved-receipt finalization retries', () => {
  const { accounting, receipt, row } = fixture('8', '5');
  row.itemReceiptId = '200';
  assert.match(accounting.validateItemReceiptLinePlan(receipt, '100', [row]).join('\n'), /location must match/);
  row.itemReceiptId = '';
  row.receivingLocation = '';
  const previous = fakeRecord({}, [{ item: '207', orderline: '1', location: '5' }]);
  assert.match(accounting.validateItemReceiptLinePlan(receipt, '100', [row], previous).join('\n'), /location must match/);
});

test('PO value refresh preserves the receipt location after linking but still fills unreceived rows', () => {
  let config;
  vm.runInNewContext(fs.readFileSync('src/FileCabinet/SuiteScripts/landed-cost-management/lcm_po_selection_config.js', 'utf8'), {
    define: (deps, factory) => { config = factory(); },
  });
  const f = config.FIELDS.lcmItems;
  const writes = [];
  const result = (values) => ({ getValue: ({ name }) => values[name] ?? '', getText: () => '' });
  let selection;
  vm.runInNewContext(fs.readFileSync('src/FileCabinet/SuiteScripts/landed-cost-management/lcm_po_selection_lib.js', 'utf8'), {
    define: (deps, factory) => {
      selection = factory({ submitFields: (args) => writes.push(args) }, {
        Type: { PURCHASE_ORDER: 'purchaseorder' },
        create: ({ type, columns }) => ({ run: () => ({ each: (visit) => {
          if (type === config.RECORDS.lcmItems) {
            visit(result({ internalid: '165', [f.purchaseOrder]: '100', [f.receivingLocation]: '8', [f.itemReceipt]: '200' }));
            visit(result({ internalid: '166', [f.purchaseOrder]: '100', [f.receivingLocation]: '' }));
          } else if (columns.includes('currency')) visit(result({ internalid: '100', location: '5' }));
        } }) }),
      }, config);
    },
  });
  selection.recalculatePersistedItemValues('60');
  assert.ok(writes.filter((write) => write.id === '165').every((write) => !(f.receivingLocation in write.values)));
  assert.equal(writes.find((write) => write.id === '166').values[f.receivingLocation], '5');
});

test('Suitelet finalization can synchronize location and receipt together only for the matching LCM marker', () => {
  const f = { parent: 'parent', purchaseOrder: 'po', item: 'item', receivingLocation: 'location', itemReceipt: 'receipt' };
  const original = fakeRecord({ parent: '60', po: '100', item: '207' });
  original.id = '165';
  let marker = 'LCM60::PO100';
  let userEvent;
  const source = fs.readFileSync('src/FileCabinet/SuiteScripts/landed-cost-management/lcm_items_user_event.js', 'utf8')
    .replace('return { beforeSubmit, afterSubmit };', 'return { isLcmSynchronization };');
  vm.runInNewContext(source, {
    define: (deps, factory) => {
      userEvent = factory({}, {
        Type: { ITEM_RECEIPT: 'itemreceipt' },
        load: ({ type }) => type === 'itemreceipt'
          ? fakeRecord({ marker }, [{ item: '207', location: '8' }]) : original,
      }, { executionContext: 'SUITELET', ContextType: { USEREVENT: 'USEREVENT' } }, {
        FIELDS: { lcmItems: f }, TRANSACTION_FIELDS: { itemReceipt: { sourceKey: 'marker' } },
      }, {}, {});
    },
  });
  const pending = fakeRecord({ location: '8', receipt: '200' });
  pending.id = '165';
  const context = { type: 'xedit', UserEventType: { XEDIT: 'xedit' }, newRecord: pending, oldRecord: original };
  assert.equal(userEvent.isLcmSynchronization(context, f, { location: true, receipt: true }), true);
  marker = 'LCM99::PO100';
  assert.equal(userEvent.isLcmSynchronization(context, f, { location: true, receipt: true }), false);
});
