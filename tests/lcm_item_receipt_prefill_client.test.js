const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function loadClient(httpsResponse, queryString = '', domInputs = [], managementInputs = []) {
  const source = fs.readFileSync(
    'src/FileCabinet/SuiteScripts/landed-cost-management/lcm_item_receipt_lcm_cost_prefill_client.js',
    'utf8'
  );
  let exported;
  const config = {
    SCRIPTS: { itemReceiptLcmSuitelet: { scriptId: 'customscript_lcm_ir_lcm_sl', deploymentId: 'customdeploy_lcm_ir_lcm_sl' } },
    TRANSACTION_FIELDS: {
      itemReceipt: {
        lcmManagement: 'custbody_lcm_ir_management',
        sourceKey: 'custbody_lcm_ir_source_key',
        lcNumber: 'custbody_lc_number',
      },
    },
  };
  vm.runInNewContext(source, {
    define: (dependencies, factory) => {
      exported = factory(
        {},
        { get: () => ({ body: JSON.stringify(httpsResponse) }) },
        { alert: () => {} },
        { resolveScript: () => '/prefill' },
        config
      );
    },
    window: { location: { search: queryString } },
    URLSearchParams,
    document: {
      querySelectorAll: (selector) =>
        selector.includes('custbody_lcm_ir_management') ? managementInputs : domInputs,
    },
  }, { filename: 'lcm_item_receipt_lcm_cost_prefill_client.js' });
  return exported;
}

test('LCM prefill sets receipt quantity and leaves read-only Inventory Detail to the server', () => {
  let receiptQuantity = 10;
  let quantityOptions;
  // NetSuite client scripts expose Inventory Detail read-only; writes throw.
  const detail = {
    getLineCount: () => 1,
    selectLine: () => {},
    setCurrentSublistValue: () => {
      throw new Error('Not supported on current subrecord: CurrentSubrecord.setCurrentSublistValue.');
    },
    commitLine: () => {},
  };
  const receipt = {
    getValue: ({ fieldId }) => ({
      custbody_lcm_ir_management: '48',
      createdfrom: '16842',
      entity: '1',
      subsidiary: '1',
    }[fieldId] || ''),
    getText: ({ fieldId }) => (fieldId === 'createdfrom' ? 'Purchase Order #PO-0000000321' : ''),
    getFields: () => [],
    setValue: () => {},
    setText: () => {},
    getLineCount: () => 1,
    getSublistValue: ({ fieldId }) => ({ item: '10', lineuniquekey: '501', orderline: '1' }[fieldId] || ''),
    selectLine: () => {},
    setCurrentSublistValue: (options) => {
      if (options.fieldId === 'quantity') {
        receiptQuantity = options.value;
        quantityOptions = options;
      }
    },
    getCurrentSublistValue: ({ fieldId }) => (fieldId === 'quantity' ? receiptQuantity : ''),
    getCurrentSublistSubrecord: () => detail,
    commitLine: () => {},
  };

  const client = loadClient({
    ok: true,
    receiptItems: [{ id: '87', itemId: '10', lineUniqueKey: '501', quantity: 5 }],
    costs: [],
  });
  client.fieldChanged({ currentRecord: receipt, fieldId: 'custbody_lcm_ir_management' });

  assert.equal(receiptQuantity, 5);
  assert.equal(quantityOptions.ignoreFieldChange, false);
  assert.equal(quantityOptions.forceSyncSourcing, true);
  assert.equal(client.saveRecord({ currentRecord: receipt }), true);
});

test('LCM URL selection writes hidden LCM fields without touching Inventory Detail', () => {
  let receiptQuantity = 10;
  let sourceKey = '';
  const sourceInputs = [{ value: '', disabled: false }, { value: '', disabled: false }];
  const managementInputs = [
    { value: '', disabled: true },
    { value: '', disabled: true },
  ];
  // NetSuite client scripts expose Inventory Detail read-only; writes throw.
  const detail = {
    getLineCount: () => 1,
    selectLine: () => {},
    setCurrentSublistValue: () => {
      throw new Error('Not supported on current subrecord: CurrentSubrecord.setCurrentSublistValue.');
    },
    commitLine: () => {},
  };
  const receipt = {
    getValue: ({ fieldId }) => ({ createdfrom: '16842', entity: '1', subsidiary: '1' }[fieldId] || ''),
    getText: ({ fieldId }) => (fieldId === 'createdfrom' ? 'Purchase Order #PO-0000000321' : ''),
    getFields: () => [],
    setValue: ({ fieldId, value }) => {
      if (fieldId === 'custbody_lcm_ir_source_key') sourceKey = value;
    },
    setText: () => {},
    getLineCount: () => 1,
    getSublistValue: ({ fieldId }) => ({ item: '10', lineuniquekey: '501', orderline: '1' }[fieldId] || ''),
    selectLine: () => {},
    setCurrentSublistValue: ({ fieldId, value }) => {
      if (fieldId === 'quantity') receiptQuantity = value;
    },
    getCurrentSublistValue: ({ fieldId }) => (fieldId === 'quantity' ? receiptQuantity : ''),
    getCurrentSublistSubrecord: () => detail,
    commitLine: () => {},
  };

  const client = loadClient(
    {
      ok: true,
      receiptItems: [{ id: '87', itemId: '10', lineUniqueKey: '501', quantity: 5 }],
      costs: [],
    },
    '?custparam_lcm_id=48',
    sourceInputs,
    managementInputs
  );

  client.pageInit({ currentRecord: receipt });

  assert.equal(receiptQuantity, 5);
  assert.equal(sourceKey, 'LCM48::PO16842');
  assert.deepEqual(managementInputs, [
    { value: '48', disabled: false },
    { value: '48', disabled: false },
  ]);
  assert.deepEqual(sourceInputs, [
    { value: 'LCM48::PO16842', disabled: false },
    { value: 'LCM48::PO16842', disabled: false },
  ]);
  assert.equal(client.saveRecord({ currentRecord: receipt }), true);
});
