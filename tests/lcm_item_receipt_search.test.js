const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function loadAccountingLibrary() {
  const source = fs.readFileSync(
    'src/FileCabinet/SuiteScripts/landed-cost-management/lcm_accounting_lib.js',
    'utf8'
  ).replace('    MODES,\n', '    clearLegacyItemReceiptLandedCostData, setOptionalTransactionLcNumber,\n    MODES,\n');
  let exported;
  const context = {
    define: (dependencies, factory) => {
      exported = factory({}, {}, {}, {}, {
        RECORDS: {},
        FIELDS: { landedCostManagement: {}, lcmItems: {}, lcmLandedCosts: {}, lcmCostItemMap: {} },
        TRANSACTION_FIELDS: { vendorBill: {}, vendorBillLine: {}, itemReceipt: { lcNumber: 'custbody_lc_number' }, purchaseOrder: {} },
        ACCOUNT_CONSTANTS: {},
        DEFAULTS: {},
        SHIPMENT_STATUS: {},
      }, {});
    },
  };
  vm.runInNewContext(source, context, { filename: 'lcm_accounting_lib.js' });
  return exported;
}

test('server LC Number compatibility field accepts a matching select label without writing arbitrary IDs', () => {
  const accounting = loadAccountingLibrary();
  let value = '';
  const receipt = {
    getField: () => ({ type: 'select' }),
    getValue: () => value,
    setValue: ({ value: next }) => { value = next; },
    setText: ({ text }) => {
      if (text !== 'LC-1234') throw new Error('Unknown list option');
      value = '1';
    },
  };
  accounting.setOptionalTransactionLcNumber(receipt, 'LC-253647360345');
  assert.equal(value, '');
  accounting.setOptionalTransactionLcNumber(receipt, 'LC-1234');
  assert.equal(value, '1');
  receipt.getField = () => ({ type: 'text' });
  accounting.setOptionalTransactionLcNumber(receipt, 'LC-253647360345');
  assert.equal(value, 'LC-253647360345');
});

test('server legacy cleanup preserves native category definitions and resets every exposed source to Manual', () => {
  const values = {
    custbody_ir_lc_master_ref: '29',
    landedcostcategory1: '1', landedcostamount1: 500, landedcostsource1: 'OTHTRAN', landedcostsourcetran1: '123',
    landedcostcategory7: '7', landedcostamount7: 2000, landedcostsource7: 'MANUAL', landedcostsourcetran7: '',
  };
  const receipt = {
    getFields: () => Object.keys(values),
    getValue: ({ fieldId }) => values[fieldId] ?? '',
    getText: ({ fieldId }) => values[fieldId] === 'MANUAL' ? 'Manual' : '',
    setValue: ({ fieldId, value }) => { values[fieldId] = value; },
    setText: ({ fieldId, text }) => { values[fieldId] = text === 'Manual' ? 'MANUAL' : text; },
  };
  loadAccountingLibrary().clearLegacyItemReceiptLandedCostData(receipt);
  assert.equal(values.custbody_ir_lc_master_ref, '');
  for (const id of [1, 7]) {
    assert.equal(values[`landedcostcategory${id}`], String(id));
    assert.equal(values[`landedcostsource${id}`], 'MANUAL');
    assert.equal(values[`landedcostamount${id}`], 0);
    assert.equal(values[`landedcostsourcetran${id}`], '');
  }
});

test('item receipt search results are unique by transaction id', () => {
  const accounting = loadAccountingLibrary();
  assert.equal(
    JSON.stringify(accounting.uniqueItemReceiptMatches([
      { id: '16714', tranid: 'IR-0000000235' },
      { id: '16714', tranid: 'IR-0000000235' },
      { id: '16715', tranid: 'IR-0000000236' },
    ])),
    JSON.stringify([
      { id: '16714', tranid: 'IR-0000000235' },
      { id: '16715', tranid: 'IR-0000000236' },
    ])
  );
});

test('item receipt prefill exposes the selected PO quantity from LCM Items', () => {
  const accounting = loadAccountingLibrary();
  assert.equal(
    JSON.stringify(
    accounting.buildItemReceiptPrefillPlan([
      { id: '87', purchaseOrderId: '16718', itemId: '10', itemText: 'RM-01', poLineKey: '16718:501', quantity: 5 },
      { id: '88', purchaseOrderId: '16718', itemId: '11', itemText: 'RM-02', poLineKey: '16718:502', quantity: 10 },
      { id: '89', purchaseOrderId: '16719', itemId: '12', itemText: 'RM-03', poLineKey: '16719:601', quantity: 20 },
    ],
    '16718')
    ),
    JSON.stringify([
      { id: '87', itemId: '10', itemText: 'RM-01', poLineKey: '16718:501', lineUniqueKey: '501', quantity: 5, receivingLocation: '' },
      { id: '88', itemId: '11', itemText: 'RM-02', poLineKey: '16718:502', lineUniqueKey: '502', quantity: 10, receivingLocation: '' },
    ])
  );
});

test('item receipt prefill resolves legacy LCM rows by a unique PO item', () => {
  const accounting = loadAccountingLibrary();
  assert.equal(
    JSON.stringify(accounting.buildItemReceiptPrefillPlan(
      [{ id: '123', purchaseOrderId: '16718', itemId: '10', itemText: 'RM-01', poLineKey: '', quantity: 5 }],
      '16718',
      {
        '501': { lineUniqueKey: '501', itemId: '10', orderLineCandidates: ['1', '501'] },
      }
    )),
    JSON.stringify([{
      id: '123',
      itemId: '10',
      itemText: 'RM-01',
      poLineKey: '',
      lineUniqueKey: '',
      quantity: 5,
      receivingLocation: '',
      orderLineCandidates: ['1', '501'],
    }])
  );
});

test('item receipt prefill exposes transformed order-line candidates', () => {
  const accounting = loadAccountingLibrary();
  assert.equal(
    JSON.stringify(accounting.buildItemReceiptPrefillPlan(
      [{ id: '124', purchaseOrderId: '16718', itemId: '11', itemText: 'RM-02', poLineKey: '16718:502', quantity: 10 }],
      '16718',
      {
        '502': { lineUniqueKey: '502', itemId: '11', orderLineCandidates: ['2', '502'] },
      }
    )),
    JSON.stringify([{
      id: '124',
      itemId: '11',
      itemText: 'RM-02',
      poLineKey: '16718:502',
      lineUniqueKey: '502',
      quantity: 10,
      receivingLocation: '',
      orderLineCandidates: ['2', '502'],
    }])
  );
});

test('item receipt uses Manual for a category-specific amount from a multi-category Vendor Bill', () => {
  const accounting = loadAccountingLibrary();
  const allocation = accounting.buildReceiptLandedCostAllocations(
    [{
      id: '87',
      purchaseOrderId: '16842',
      itemId: '207',
      trackItem: true,
      quantity: 5,
      poRate: 30,
      exchangeRate: 1,
    }],
    [
      {
        id: '101',
        costCategory: '7',
        costCategoryText: 'LC Opening Charge',
        amount: 3000,
        exchangeRate: 1,
        allocationMethodText: 'Value',
        createdTransactionId: '17084',
      },
      {
        id: '102',
        costCategory: '20',
        costCategoryText: 'LC Advanced Income Tax',
        amount: 2000,
        exchangeRate: 1,
        allocationMethodText: 'Value',
        createdTransactionId: '17084',
      },
    ]
  );

  assert.equal(allocation.errors.length, 0);
  assert.equal(
    JSON.stringify(allocation.byPurchaseOrder['16842'].landedCosts.map((entry) => ({
      category: entry.costCategory,
      sourceBillId: entry.sourceBillId,
      linkBillId: entry.linkBillId,
    }))),
    JSON.stringify([
      { category: '7', sourceBillId: '', linkBillId: '' },
      { category: '20', sourceBillId: '', linkBillId: '' },
    ])
  );

  const singleCategory = accounting.buildReceiptLandedCostAllocations(
    [{
      id: '87',
      purchaseOrderId: '16842',
      itemId: '207',
      trackItem: true,
      quantity: 5,
      poRate: 30,
      exchangeRate: 1,
    }],
    [{
      id: '101',
      costCategory: '7',
      costCategoryText: 'LC Opening Charge',
      amount: 3000,
      exchangeRate: 1,
      allocationMethodText: 'Value',
      createdTransactionId: '17084',
    }]
  );
  assert.equal(singleCategory.byPurchaseOrder['16842'].landedCosts[0].sourceBillId, '17084');
  assert.equal(singleCategory.byPurchaseOrder['16842'].landedCosts[0].linkBillId, '17084');
});
