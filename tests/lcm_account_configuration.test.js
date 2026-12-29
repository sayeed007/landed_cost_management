const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = 'src/FileCabinet/SuiteScripts/landed-cost-management/';

function load(file, expose, deps) {
  let exported;
  const source = fs.readFileSync(ROOT + file, 'utf8').replace(/\n  return \{/g, (match, offset, all) =>
    offset === all.lastIndexOf('\n  return {') ? `\n  return { ${expose}` : match
  );
  vm.runInNewContext(source, { define: (names, factory) => { exported = factory(...deps); } });
  return exported;
}

const config = load('lcm_po_selection_config.js', '', []);

function accounting(parameters) {
  const runtime = { getCurrentScript: () => ({ getParameter: ({ name }) => parameters[name] }) };
  return load('lcm_accounting_lib.js', 'validateRow, setJournalLineAccount,', [
    {}, {}, {}, {}, config, {}, runtime,
  ]);
}

const row = { targetTypeText: 'Journal', amount: 10, subsidiary: '1' };
const debit = 'custscript_lcm_journal_debit_account';
const credit = 'custscript_lcm_journal_credit_account';

test('Journal rows are blocked until both posting accounts are configured and differ', () => {
  assert.equal(accounting({}).validateRow(row, 'journal').length, 2);
  assert.equal(accounting({ [debit]: '10', [credit]: '10' }).validateRow(row, 'journal').length, 1);
  assert.equal(accounting({ [debit]: '10', [credit]: '20' }).validateRow(row, 'journal').length, 0);
});

test('a rejected Journal account fails without trying another account', () => {
  const tried = [];
  const journal = { setCurrentSublistValue: ({ value }) => { tried.push(value); throw new Error('rejected'); } };
  const lib = accounting({ [debit]: '10', [credit]: '20' });
  assert.throws(() => lib.setJournalLineAccount(journal, row, 'debit'), /debit account 10 was not accepted/);
  assert.deepEqual(tried, ['10']);
});

function userEvent(options) {
  const search = { create: () => ({ run: () => ({ each: (visit) => options.forEach(([id, name]) => visit({ id, getValue: () => name })) }) }) };
  return load('lcm_po_selection_user_event.js', 'applyInitialLcType, setImportLcType,', [
    { create: ({ message }) => new Error(message) }, {}, { audit() {} }, {}, config, {}, {}, search,
  ]);
}

function lcRecord(value = '') {
  return { getValue: () => value, setValue: (o) => { value = o.value; }, setText() { throw new Error('no option'); }, getText: () => '' };
}

test('Import LC Type is resolved by name in whichever account runs the script', () => {
  assert.equal(userEvent([['4', 'Local'], ['9', 'LC Bill (Import)']]).setImportLcType(lcRecord()).value, '9');
  assert.throws(() => userEvent([['4', 'Local']]).setImportLcType(lcRecord()), /must be configured/);
});

test('the LC Type form default never blanks an existing value', () => {
  const field = { defaultValue: 'untouched' };
  const context = (newRecord) => ({ newRecord, form: { getField: () => field } });
  const ue = userEvent([['9', 'Import']]);
  ue.applyInitialLcType(context(lcRecord('9')));
  assert.equal(field.defaultValue, 'untouched');
  ue.applyInitialLcType(context(lcRecord()));
  assert.equal(field.defaultValue, '9');
});

function costCategoryLine(options) {
  const line = {};
  const bill = {
    setCurrentSublistValue: ({ fieldId, value }) => {
      if (!options) throw new Error('field not on form');
      line[fieldId] = value;
    },
    getCurrentSublistText: ({ fieldId }) => options[line[fieldId]] || '',
  };
  const lib = load('lcm_accounting_lib.js', 'setOptionalVendorBillLineCostCategory,', [{}, {}, {}, {}, config, {}, {}]);
  lib.setOptionalVendorBillLineCostCategory(bill, { costCategory: '19', costCategoryText: 'LC Amendment Charge' });
  return line.custcol38;
}

test('the account Cost Category column is filled only when it lists the same category', () => {
  assert.equal(costCategoryLine({ 19: 'LC Amendment Charge' }), '19');
  assert.equal(costCategoryLine({ 19: 'Something Else' }), '');
  assert.equal(costCategoryLine(null), undefined);
});
