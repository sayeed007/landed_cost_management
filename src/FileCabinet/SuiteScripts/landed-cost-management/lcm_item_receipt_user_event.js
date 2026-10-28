/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 */
define(['N/error', 'N/log', 'N/ui/serverWidget', 'N/url', './lcm_po_selection_config', './lcm_accounting_lib'], (
  error,
  log,
  serverWidget,
  url,
  config,
  accounting
) => {
  const { TRANSACTION_FIELDS } = config;

  function beforeLoad(context) {
    if (!context.form || !context.newRecord) return;

    const requestedLcmId =
      context.type === context.UserEventType.CREATE && context.request && context.request.parameters
        ? String(context.request.parameters.custparam_lcm_id || '').trim()
        : '';
    if (requestedLcmId) {
      setBodyFieldDefault(context.form, TRANSACTION_FIELDS.itemReceipt.lcmManagement, requestedLcmId);
      // Keep the native create form writable. beforeSubmit reapplies and validates the LCM plan;
      // disabling transformed Item Receipt controls here can corrupt NetSuite's submit payload.
    }
    disableBodyField(
      context.form,
      TRANSACTION_FIELDS.itemReceipt.lcmManagement,
      requestedLcmId ? serverWidget.FieldDisplayType.READONLY : serverWidget.FieldDisplayType.DISABLED
    );

    const state = accounting.getItemReceiptLinkState(context.newRecord);
    // A create-time LCM selection is not a saved managed receipt yet. Do not lock the
    // transformed PO lines before NetSuite accepts the native Item Receipt submission.
    if ((state.parentId || state.sourceKey) && !requestedLcmId) {
      disableManagedFields(context.form);
      hideBulkReceiveButton(context.form);
      addStatus(context.form, 'This Item Receipt is controlled by Landed Cost Management. LCM-controlled changes are locked.');
      return;
    }

    const receiptId = String(context.newRecord.id || '').trim();
    const purchaseOrderId = String(context.newRecord.getValue({ fieldId: 'createdfrom' }) || '').trim();
    if (!purchaseOrderId) return;

    if (!receiptId && context.type === context.UserEventType.CREATE) {
      const createReceiptLink = url.resolveScript({
        scriptId: config.SCRIPTS.itemReceiptLcmSuitelet.scriptId,
        deploymentId: config.SCRIPTS.itemReceiptLcmSuitelet.deploymentId,
        params: { purchaseOrderId },
      });
      context.form.addButton({
        id: 'custpage_lcm_ir_create_receipt',
        label: 'Create Item Receipt from LCM',
        functionName: `window.location.assign.bind(window.location, '${escapeJavaScript(createReceiptLink)}')`,
      });

      const selectReceiptLink = url.resolveScript({
        scriptId: config.SCRIPTS.itemReceiptLcmSuitelet.scriptId,
        deploymentId: config.SCRIPTS.itemReceiptLcmSuitelet.deploymentId,
        params: {
          purchaseOrderId,
          pickerMode: 'receiptField',
          returnUrl: `/app/accounting/transactions/itemrcpt.nl?e=T&memdoc=0&whence=&transform=purchord&id=${encodeURIComponent(
            purchaseOrderId
          )}&targetsub=-1`,
        },
      });
      context.form.addButton({
        id: 'custpage_lcm_ir_select_eligible_lcm',
        label: 'Select Eligible LCM',
        functionName: `window.location.assign.bind(window.location, '${escapeJavaScript(selectReceiptLink)}')`,
      });
    }
  }

  function beforeSubmit(context) {
    try {
      const current = accounting.getItemReceiptLinkState(context.newRecord);
      const previous = context.oldRecord
        ? accounting.getItemReceiptLinkState(context.oldRecord)
        : { parentId: '', sourceKey: '' };
      const requestLcmId =
        context.request && context.request.parameters
          ? String(context.request.parameters.custparam_lcm_id || '').trim()
          : '';
      const selectedParentId = current.parentId || current.sourceParentId || requestLcmId;
      const firstCreateLink =
        String(context.type || '').toLowerCase() === String(context.UserEventType.CREATE || 'create').toLowerCase() &&
        selectedParentId &&
        !previous.parentId &&
        !previous.sourceKey;
      if (selectedParentId && !previous.parentId && !previous.sourceKey) {
        accounting.applySelectedLcmToItemReceipt(context.newRecord, selectedParentId, {
          deferLandedCosts: Boolean(firstCreateLink),
        });
      }
      accounting.validateManagedItemReceipt(
        context.newRecord,
        context.oldRecord,
        String(context.type || '').toLowerCase(),
        { skipLandedCostValidation: Boolean(firstCreateLink) }
      );
    } catch (validationError) {
      log.error({ title: 'LCM Item Receipt beforeSubmit failed', details: validationError.stack || String(validationError) });
      throw error.create({
        name: 'LCM_ITEM_RECEIPT_VALIDATION',
        message: validationError.message || String(validationError),
        notifyOff: false,
      });
    }
  }

  function afterSubmit(context) {
    if (context.type === context.UserEventType.DELETE || !context.newRecord || !context.newRecord.id) return;
    const state = accounting.getItemReceiptLinkState(context.newRecord);
    const parentId = state.parentId || state.sourceParentId;
    if (!parentId) return;

    try {
      accounting.finalizeSelectedLcmItemReceipt(context.newRecord.id, parentId);
    } catch (finalizationError) {
      log.error({
        title: 'LCM Item Receipt finalization failed',
        details: `Item Receipt ${context.newRecord.id}, LCM ${parentId}: ${finalizationError.message || finalizationError}`,
      });
      throw error.create({
        name: 'LCM_ITEM_RECEIPT_FINALIZATION',
        message: finalizationError.message || String(finalizationError),
        notifyOff: false,
      });
    }
  }

  function disableManagedFields(form) {
    disableBodyField(form, TRANSACTION_FIELDS.itemReceipt.lcmManagement);
    ['itemreceive', 'item', 'quantity', 'location'].forEach((fieldId) => disableSublistField(form, 'item', fieldId));
    [TRANSACTION_FIELDS.itemReceipt.landedCostMethod].forEach((fieldId) => disableBodyField(form, fieldId));

    try {
      (form.getFields() || [])
        .filter((fieldId) => /^landedcost(?:source|amount|category)/i.test(String(fieldId)))
        .forEach((fieldId) => disableBodyField(form, fieldId));
    } catch (ignored) {
      // Server validation remains authoritative if a form field is unavailable.
    }
  }

  function disableBodyField(form, fieldId, displayType = serverWidget.FieldDisplayType.DISABLED) {
    try {
      const field = form.getField({ id: fieldId });
      field.updateDisplayType({ displayType });
    } catch (ignored) {
      // Some account forms omit optional landed-cost fields.
    }
  }

  function setBodyFieldDefault(form, fieldId, value) {
    try {
      form.getField({ id: fieldId }).defaultValue = value;
    } catch (ignored) {
      // The client and beforeSubmit validation remain authoritative if the field is unavailable.
    }
  }

  function disableSublistField(form, sublistId, fieldId) {
    try {
      const field = form.getSublist({ id: sublistId }).getField({ id: fieldId });
      field.updateDisplayType({ displayType: serverWidget.FieldDisplayType.DISABLED });
    } catch (ignored) {
      // Server validation remains authoritative for fields NetSuite does not expose.
    }
  }

  function hideBulkReceiveButton(form) {
    try {
      const button = form.getButton({ id: 'custpage_bulk_receive_all' });
      if (button) button.isHidden = true;
    } catch (ignored) {
      // The independent bulk script may not have added its button yet.
    }
  }

  function addStatus(form, message) {
    try {
      const field = form.addField({
        id: 'custpage_lcm_ir_status',
        label: 'Landed Cost Management',
        type: serverWidget.FieldType.INLINEHTML,
      });
      field.defaultValue = `<div style="padding:6px 0;color:#555">${escapeHtml(message)}</div>`;
    } catch (ignored) {
      // Do not block the native form when an account form already has this field.
    }
  }

  function escapeJavaScript(value) {
    return String(value)
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/\r/g, '\\r')
      .replace(/\n/g, '\\n');
  }

  return { beforeLoad, beforeSubmit, afterSubmit };
});
