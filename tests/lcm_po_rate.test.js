const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync('src/FileCabinet/SuiteScripts/landed-cost-management/lcm_po_selection_lib.js', 'utf8');

function poUnitRate(...args) {
  const start = source.indexOf('  function getForeignUnitRate(');
  const end = source.indexOf('  function getLineValue(');
  return vm.runInNewContext(`${source.slice(start, end)}\ngetForeignUnitRate(...args)`, { args });
}

test('PO rate stays in the PO currency, using live account values', () => {
  assert.equal(poUnitRate(1000, 1, 1007.63532718), 1000); // PO 17254: base value is 124,550, not 15,631,147
  assert.equal(poUnitRate(1000, 100, 9.64630225), 10); // PO 17228
  assert.equal(poUnitRate(100, 1, 0), 100); // PO 17238: zero rate with an entered amount
  assert.equal(poUnitRate(1200, 40, 30), 30); // PO 17672: base-currency PO is unchanged
  assert.equal(poUnitRate(null, 5, 7), 7);
});

test('the PO line search never reads the base-currency rate column', () => {
  assert.doesNotMatch(source, /(?:name: )?'rate'/);
});
