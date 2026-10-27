const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function loadAccountingLibrary() {
  const source = fs.readFileSync(
    'src/FileCabinet/SuiteScripts/landed-cost-management/lcm_accounting_lib.js',
    'utf8'
  );
  let exported;
  const context = {
    define: (dependencies, factory) => {
      exported = factory({}, {}, {}, {}, {
        RECORDS: {},
        FIELDS: { landedCostManagement: {}, lcmItems: {}, lcmLandedCosts: {}, lcmCostItemMap: {} },
        TRANSACTION_FIELDS: { vendorBill: {}, vendorBillLine: {}, itemReceipt: {}, purchaseOrder: {} },
        ACCOUNT_CONSTANTS: {},
        DEFAULTS: {},
        SHIPMENT_STATUS: {},
      }, {});
    },
  };
  vm.runInNewContext(source, context, { filename: 'lcm_accounting_lib.js' });
  return exported;
}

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
