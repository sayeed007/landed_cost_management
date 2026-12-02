/**
 * @NApiVersion 2.1
 * @NScriptType ClientScript
 * @NModuleScope SameAccount
 */
define(['N/currentRecord', 'N/https', 'N/ui/dialog', 'N/url', './lcm_po_selection_config'], (
  currentRecord,
  https,
  dialog,
  url,
  config
) => {
  const { SCRIPTS } = config;
  let loading = false;
  let legacySnapshot = null;
  let receiptPlan = [];
  let selectedLcmId = '';
  let selectedPurchaseOrderId = '';

  // Inventory Detail is read-only in client scripts; beforeSubmit synchronizes it on the server.
  function saveRecord(context) {
    const receipt = context.currentRecord || currentRecord.get();
    if (!receiptPlan.length) return true;

    const lcmId = selectedLcmId || getQueryParameter('custparam_lcm_id');
    const purchaseOrderId = selectedPurchaseOrderId || getValue(receipt, 'createdfrom');
    if (lcmId && purchaseOrderId) {
      setLcmManagementValue(receipt, lcmId);
      setLcmSourceKey(receipt, `LCM${lcmId}::PO${purchaseOrderId}`);
    }
    return true;
  }

  function pageInit(context) {
    const lcmId = getQueryParameter('custparam_lcm_id');
    if (!lcmId) return;
    const receipt = context.currentRecord || currentRecord.get();
    const currentLcmId = getValue(receipt, config.TRANSACTION_FIELDS.itemReceipt.lcmManagement);
    if (currentLcmId && String(currentLcmId) !== String(lcmId)) return;
    selectedLcmId = lcmId;
    selectedPurchaseOrderId = getValue(receipt, 'createdfrom');
    try {
      if (!currentLcmId) setLcmManagementValue(receipt, lcmId);
      fieldChanged({ currentRecord: receipt, fieldId: config.TRANSACTION_FIELDS.itemReceipt.lcmManagement, lcmId });
    } catch (error) {
      dialog.alert({ title: 'LCM selection failed', message: error.message || String(error) });
    }
  }

  function fieldChanged(context) {
    if (loading || context.fieldId !== config.TRANSACTION_FIELDS.itemReceipt.lcmManagement) return;

    const receipt = context.currentRecord || currentRecord.get();
    const lcmId = getValue(receipt, config.TRANSACTION_FIELDS.itemReceipt.lcmManagement) || context.lcmId || '';
    if (!lcmId) {
      receiptPlan = [];
      selectedLcmId = '';
      selectedPurchaseOrderId = '';
      restoreLegacyLandedCosts(receipt);
      return;
    }

    loading = true;
    try {
      if (!legacySnapshot) legacySnapshot = captureLegacyLandedCosts(receipt);
      clearLegacyLandedCosts(receipt);
      const purchaseOrderId = getValue(receipt, 'createdfrom');
      if (!purchaseOrderId) throw new Error('Select an LCM only on an Item Receipt created from a Purchase Order.');
      selectedLcmId = String(lcmId).trim();
      selectedPurchaseOrderId = String(purchaseOrderId).trim();

      const endpoint = url.resolveScript({
        scriptId: SCRIPTS.itemReceiptLcmSuitelet.scriptId,
        deploymentId: SCRIPTS.itemReceiptLcmSuitelet.deploymentId,
        params: {
          action: 'prefillLandedCosts',
          lcmId,
          purchaseOrderId,
          purchaseOrderText: getText(receipt, 'createdfrom'),
          vendorId: getValue(receipt, 'entity'),
          subsidiaryId: getValue(receipt, 'subsidiary'),
        },
      });
      const response = https.get({ url: endpoint });
      const payload = JSON.parse(response.body || '{}');
      if (!payload.ok) throw new Error((payload.errors || [payload.message || 'LCM landed cost prefill failed.']).join('\n'));

      selectedLcmId = String(payload.lcmId || lcmId).trim();
      selectedPurchaseOrderId = String(payload.purchaseOrderId || purchaseOrderId).trim();
      applyPrefill(receipt, payload);
    } catch (error) {
      receiptPlan = [];
      selectedLcmId = '';
      selectedPurchaseOrderId = '';
      restoreLegacyLandedCosts(receipt);
      dialog.alert({
        title: 'LCM landed cost prefill failed',
        message: error.message || String(error),
      });
    } finally {
      loading = false;
    }
  }

  function applyPrefill(receipt, payload) {
    receiptPlan = payload.receiptItems || [];
    applyReceiptPlan(receipt, receiptPlan);
    const lcmId = String(payload.lcmId || selectedLcmId || getQueryParameter('custparam_lcm_id') || '').trim();
    const purchaseOrderId = String(payload.purchaseOrderId || selectedPurchaseOrderId || getValue(receipt, 'createdfrom') || '').trim();
    if (lcmId && purchaseOrderId) {
      selectedLcmId = lcmId;
      selectedPurchaseOrderId = purchaseOrderId;
      setLcmManagementValue(receipt, lcmId);
      setLcmSourceKey(receipt, `LCM${lcmId}::PO${purchaseOrderId}`);
    }
    if (payload.lcNumber) setOptionalValueOrText(receipt, config.TRANSACTION_FIELDS.itemReceipt.lcNumber, payload.lcNumber);
    setTextOrValue(receipt, 'landedcostmethod', payload.allocationMethodText || 'Value');
    (payload.costs || []).forEach((cost) => {
      const categoryId = String(cost.costCategory || '').trim();
      if (!categoryId) throw new Error(`LCM returned a landed cost without a Cost Category (${cost.costCategoryText || 'blank'}).`);

      setValueOrText(receipt, `landedcostcategory${categoryId}`, categoryId, cost.costCategoryText);
      // NetSuite disables the amount field after Other Transaction is selected.
      // Set the amount first, matching the working Import LC Master flow.
      setValue(receipt, `landedcostamount${categoryId}`, Number(cost.amount) || 0);
      const sourceField = `landedcostsource${categoryId}`;
      if (String(cost.source || '').toUpperCase() === 'OTHTRAN') {
        setTextOrValue(receipt, sourceField, 'Other Transaction', 'OTHTRAN');
        if (!cost.sourceBillId) throw new Error(`LCM Cost Category ${cost.costCategoryText || categoryId} has no source Vendor Bill.`);
        setValue(receipt, `landedcostsourcetran${categoryId}`, cost.sourceBillId);
        return;
      }

      setTextOrValue(receipt, sourceField, 'Manual', 'MANUAL');
    });
  }

  function applyReceiptPlan(receipt, rows) {
    if (!rows.length) throw new Error('The selected LCM has no positive Quantity Receipt rows for this Purchase Order.');

    const lineByRow = rows.map((row) => ({ row, line: findReceiptLine(receipt, row) }));
    const missing = lineByRow.filter((entry) => entry.line < 0);
    if (missing.length) {
      throw new Error(`Could not match LCM Item line(s) on the Item Receipt: ${missing.map((entry) => entry.row.id).join(', ')}.`);
    }

    const selectedLines = new Set(lineByRow.map((entry) => entry.line));
    const lineCount = receipt.getLineCount({ sublistId: 'item' });
    for (let line = 0; line < lineCount; line += 1) {
      receipt.selectLine({ sublistId: 'item', line });
      setCurrentSublistValue(receipt, 'itemreceive', selectedLines.has(line));
      const entry = lineByRow.find((candidate) => candidate.line === line);
      if (entry) {
        if (entry.row.receivingLocation) setCurrentSublistValue(receipt, 'location', entry.row.receivingLocation);
        // Do not suppress native sourcing here. On a partial receipt NetSuite must refresh the
        // transformed Inventory Detail quantity from the LCM quantity before the user opens it.
        setCurrentSublistValue(receipt, 'quantity', entry.row.quantity);
      }
      receipt.commitLine({ sublistId: 'item' });
    }
  }

  function findReceiptLine(receipt, row) {
    const lineCount = receipt.getLineCount({ sublistId: 'item' });
    const orderLineCandidates = (row.orderLineCandidates || []).map((value) => String(value));
    const itemMatches = [];
    for (let line = 0; line < lineCount; line += 1) {
      const itemId = String(receipt.getSublistValue({ sublistId: 'item', fieldId: 'item', line }) || '');
      if (itemId !== String(row.itemId)) continue;
      itemMatches.push(line);
      const lineUniqueKey = String(receipt.getSublistValue({ sublistId: 'item', fieldId: 'lineuniquekey', line }) || '');
      const orderLine = String(receipt.getSublistValue({ sublistId: 'item', fieldId: 'orderline', line }) || '');
      if (
        (row.lineUniqueKey && lineUniqueKey === String(row.lineUniqueKey)) ||
        orderLineCandidates.indexOf(orderLine) >= 0
      ) {
        return line;
      }
    }
    return itemMatches.length === 1 ? itemMatches[0] : -1;
  }

  function setCurrentSublistValue(receipt, fieldId, value) {
    const sourceDependentField = fieldId === 'quantity' || fieldId === 'location';
    receipt.setCurrentSublistValue({
      sublistId: 'item',
      fieldId,
      value,
      ignoreFieldChange: !sourceDependentField,
      forceSyncSourcing: sourceDependentField,
    });
  }

  function clearLegacyLandedCosts(receipt) {
    getLegacyLandedCostFieldIds(receipt).forEach((fieldId) => {
      try {
        // Native category definitions and source selectors must stay valid on the submitted form.
        if (fieldId === 'custbody_ir_lc_master_ref' || /^landedcostsourcetran/i.test(fieldId)) {
          setValue(receipt, fieldId, '');
        } else if (/^landedcostamount/i.test(fieldId)) {
          setValue(receipt, fieldId, 0);
        } else if (/^landedcostsource/i.test(fieldId)) {
          setTextOrValue(receipt, fieldId, 'Manual', 'MANUAL');
        }
      } catch (error) {
        // Optional account fields are skipped; the server validates the final plan.
      }
    });
  }

  function captureLegacyLandedCosts(receipt) {
    const values = {};
    getLegacyLandedCostFieldIds(receipt).forEach((fieldId) => {
      try {
        values[fieldId] = getValue(receipt, fieldId);
      } catch (error) {
        // Optional account fields are omitted from the restore snapshot.
      }
    });
    return values;
  }

  function restoreLegacyLandedCosts(receipt) {
    if (!legacySnapshot) return;
    Object.keys(legacySnapshot).forEach((fieldId) => {
      try {
        setValue(receipt, fieldId, legacySnapshot[fieldId]);
      } catch (error) {
        // Optional account fields are skipped; the server remains authoritative.
      }
    });
    legacySnapshot = null;
  }

  function getLegacyLandedCostFieldIds(receipt) {
    const fieldIds = ['custbody_ir_lc_master_ref', 'landedcostmethod'];
    try {
      (receipt.getFields() || []).forEach((fieldId) => {
        if (/^landedcost(?:category|amount|source|sourcetran)/i.test(String(fieldId))) fieldIds.push(fieldId);
      });
    } catch (error) {
      // Use the standard 20 category slots below when getFields is unavailable.
    }
    for (let index = 1; index <= 20; index += 1) {
      ['landedcostcategory', 'landedcostamount', 'landedcostsource', 'landedcostsourcetran'].forEach((prefix) => {
        fieldIds.push(`${prefix}${index}`);
      });
    }
    return Array.from(new Set(fieldIds));
  }

  function getValue(rec, fieldId) {
    return rec.getValue({ fieldId }) || '';
  }

  function getText(rec, fieldId) {
    try {
      return rec.getText({ fieldId }) || '';
    } catch (error) {
      return '';
    }
  }

  function setValue(rec, fieldId, value) {
    rec.setValue({ fieldId, value, ignoreFieldChange: true });
  }

  function setLcmSourceKey(receipt, sourceKey) {
    const fieldId = config.TRANSACTION_FIELDS.itemReceipt.sourceKey;
    try {
      setValue(receipt, fieldId, sourceKey);
    } catch (error) {
      // The hidden form control below is the final create-time fallback.
    }
    setNativeFieldControls(fieldId, sourceKey);
  }

  function setLcmManagementValue(receipt, lcmId) {
    const fieldId = config.TRANSACTION_FIELDS.itemReceipt.lcmManagement;
    try {
      setValue(receipt, fieldId, String(lcmId));
    } catch (error) {
      // The hidden form control below is the final create-time fallback.
    }
    setNativeFieldControls(fieldId, String(lcmId));
  }

  function setNativeFieldControls(fieldId, value) {
    try {
      document.querySelectorAll(`input[name="${fieldId}"]`).forEach((input) => {
        input.value = value;
        input.disabled = false;
      });
      document.querySelectorAll(`input[id^="hddn_${fieldId}_"], input[name="${fieldId}_send"]`).forEach((input) => {
        input.value = value;
        input.disabled = false;
      });
    } catch (error) {
      // The server-side marker/link validation remains authoritative.
    }
  }

  function setTextOrValue(rec, fieldId, text, value) {
    try {
      rec.setText({ fieldId, text, ignoreFieldChange: true });
    } catch (error) {
      setValue(rec, fieldId, value || text);
    }
  }

  function setOptionalValueOrText(rec, fieldId, value) {
    try {
      const field = rec.getField({ fieldId });
      if (!field) return;
      // LC Number may be a custom-list selector; its label is not an internal ID.
      if (String(field.type).toLowerCase() === 'select') {
        rec.setText({ fieldId, text: String(value), ignoreFieldChange: true });
      } else {
        setValue(rec, fieldId, value);
      }
    } catch (ignored) {
      // No matching optional field/list option: keep the LC Number on the source LCM.
    }
  }

  function getQueryParameter(name) {
    try {
      return new URLSearchParams(window.location.search).get(name) || '';
    } catch (error) {
      return '';
    }
  }

  function setValueOrText(rec, fieldId, value, text) {
    try {
      setValue(rec, fieldId, value);
    } catch (error) {
      if (!text) throw error;
      rec.setText({ fieldId, text, ignoreFieldChange: true });
    }
  }

  return { pageInit, fieldChanged, saveRecord };
});
