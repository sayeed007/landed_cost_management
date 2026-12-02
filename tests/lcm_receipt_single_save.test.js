const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

test('native beforeSubmit prepares all LCM inputs without deferring costs to afterSubmit', () => {
  const calls = [];
  let userEvent;
  vm.runInNewContext(fs.readFileSync('src/FileCabinet/SuiteScripts/landed-cost-management/lcm_item_receipt_user_event.js', 'utf8'), {
    define: (deps, factory) => {
      userEvent = factory({ create: options => new Error(options.message) }, { error: () => {} }, {}, {},
        { TRANSACTION_FIELDS: {} }, {
          getItemReceiptLinkState: () => ({ parentId: '62', sourceKey: 'LCM62::PO17275' }),
          applySelectedLcmToItemReceipt: (...args) => calls.push(['apply', args]),
          validateManagedItemReceipt: (...args) => calls.push(['validate', args]),
        });
    },
  });
  userEvent.beforeSubmit({ type: 'create', UserEventType: { CREATE: 'create' }, newRecord: {} });
  assert.equal(Boolean(calls[0][1][2]?.deferLandedCosts), false);
  assert.equal(Boolean(calls[1][1][3]?.skipLandedCostValidation), false);
});

function accountingFixture({ linked = false } = {}) {
  let accounting;
  const values = { management: '62', marker: 'LCM62::PO17275', createdfrom: '17275', landedcostamount7: 0 };
  const previous = { ...values };
  const record = data => ({
    id: '17277', getFields: () => Object.keys(data),
    getValue: ({ fieldId }) => data[fieldId] ?? '', getText: () => '',
    save: () => { calls.saved += 1; return '17277'; },
  });
  const calls = { saved: 0, costWrites: 0 };
  const current = record(values);
  const old = record(previous);
  let source = fs.readFileSync('src/FileCabinet/SuiteScripts/landed-cost-management/lcm_accounting_lib.js', 'utf8');
  source = source.replace('  return {\n    MODES,\n', `
  buildItemReceiptLinkData = (id, parentId, options) => ({
    errors: options && options.skipLandedCostValidation ? [] : ['Landed Cost amount must match LCM'],
    receipt: testReceipt, lcmItems: [{ itemReceiptId: testLinked ? '17277' : '' }],
    group: { allocationMethodText: 'Value', landedCosts: [{ amount: 2000 }] }
  });
  applyItemReceiptLandedCosts = () => { testCalls.costWrites += 1; testValues.landedcostamount7 = 2000; };
  validateItemReceiptLandedCostPlan = () => testValues.landedcostamount7 === 2000 ? [] : ['Landed Cost amount must match LCM'];
  return {
    MODES,
`);
  vm.runInNewContext(source, {
    testReceipt: current, testValues: values, testCalls: calls, testLinked: linked,
    define: (deps, factory) => {
      accounting = factory({}, {}, {}, {}, {
        RECORDS: {}, FIELDS: {}, DEFAULTS: {},
        TRANSACTION_FIELDS: { itemReceipt: { lcmManagement: 'management', sourceKey: 'marker' } },
      }, {});
    },
  });
  return { accounting, current, old, calls };
}

test('afterSubmit finalization refuses missing native cost without changing or resaving the receipt', () => {
  const { accounting, calls } = accountingFixture();
  assert.throws(() => accounting.finalizeSelectedLcmItemReceipt('17277', '62'), /Landed Cost/);
  assert.equal(calls.costWrites, 0);
  assert.equal(calls.saved, 0);
});

test('an old deferred receipt can prepare missing LCM cost on its own native edit Save', () => {
  const { accounting, current, old, calls } = accountingFixture();
  assert.equal(accounting.validateManagedItemReceipt(current, old, 'edit').managed, true);
  assert.equal(calls.costWrites, 1);
  assert.equal(calls.saved, 0);
});

test('an already-linked receipt never has its native cost silently repaired', () => {
  const { accounting, current, old, calls } = accountingFixture({ linked: true });
  assert.throws(() => accounting.validateManagedItemReceipt(current, old, 'edit'), /Landed Cost/);
  assert.equal(calls.costWrites, 0);
  assert.equal(calls.saved, 0);
});
