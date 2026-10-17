/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 *
 * Import LC Master User Event Script - PO Linking
 * Deployment: Import LC Master (customrecord_import_lc_master)
 *
 * PURPOSE:
 * - Links Import LC Master to corresponding Purchase Order
 * - Updates PO custom body fields with LC Master reference and LC Number
 *
 * FEATURES:
 * ✅ Auto-links PO when Import LC Master is created
 * ✅ Updates PO when LC Master is edited (if PO or LC Number changes)
 * ✅ Handles errors gracefully with detailed logging
 * ✅ Prevents infinite loops by checking if update is needed
 *
 * Version: 1.0
 * Date: January 2025
 */
define(['N/record', 'N/search', 'N/log', 'N/runtime'],
    function (record, search, log, runtime) {

        // ===========================
        // CONFIGURATION
        // ===========================
        const CONFIG = {
            RECORDS: {
                IMPORT_LC_MASTER: 'customrecord_import_lc_master',
                LC_MASTER_ITEMS: 'customrecord_items_lc_master',
                PURCHASE_ORDER: 'purchaseorder'
            },
            LC_MASTER_FIELDS: {
                PO_NUMBER: 'custrecord_lc_po_ref',
                LC_NUMBER: 'custrecord_lc_number'
            },
            PO_FIELDS: {
                LC_MASTER_REF: 'custbody_po_lc_master_ref',
                LC_NUMBER: 'custbody_lc_number'
            },
            SUBLISTS: {
                ITEMS: 'recmachcustrecord_lc_item_parent'
            },
            ITEM_FIELDS: {
                QTY_RECEIVED: 'custrecord_qty_received_lc_master',
                QTY_EXPECTED: 'custrecord_qty_expected_lc_master',
                ITEM_RECEIPT_REF: 'custrecord_lc_item_receipt_ref',
                PO_RATE: 'custrecord_po_rate_lc_master',
                UNIT_LANDED_COST: 'custrecord_unit_landed_cost_lc_master',
                TOTAL_UNIT_COST: 'custrecord_total_unit_cost_lc_master',
                AMOUNT: 'custrecord_amount_lc_master'
            },
            LANDED_COST_FIELDS: {
                PARENT: 'custrecord_lc_master_landed_cost',
                AMOUNT: 'custrecord_lc_cost_amount'
            },
            TOTAL_LANDED_COST: 'custrecord_lc_master_total_landed_cost',
            PO_VALUE: 'custrecord_lc_master_po_value',
            FINAL_AMOUNT: 'custrecord_lc_master_final_amount'
        };

        // ===========================
        // BEFORE SUBMIT HANDLER
        // ===========================

        function beforeSubmit(context) {
            if (context.type === context.UserEventType.DELETE) return;

            try {
                recalculateItemCosts(context.newRecord);
            } catch (e) {
                log.error('beforeSubmit', 'Could not recalculate Import LC Master item costs: ' + e.message);
            }
        }

        function toNumber(value) {
            if (value === null || value === undefined || value === '') return 0;
            const parsed = Number(String(value).replace(/,/g, ''));
            return Number.isFinite(parsed) ? parsed : 0;
        }

        function recalculateItemCosts(lcMasterRecord) {
            const itemSublist = CONFIG.SUBLISTS.ITEMS;
            const lineCount = lcMasterRecord.getLineCount({ sublistId: itemSublist });
            const parentId = String(lcMasterRecord.id || '').trim();
            let totalLandedCost = 0;

            if (parentId) {
                search.create({
                    type: 'customrecord_lc_master_landed_cost',
                    filters: [[CONFIG.LANDED_COST_FIELDS.PARENT, 'anyof', parentId]],
                    columns: [CONFIG.LANDED_COST_FIELDS.AMOUNT]
                }).run().each(function (result) {
                    totalLandedCost += toNumber(result.getValue({ name: CONFIG.LANDED_COST_FIELDS.AMOUNT }));
                    return true;
                });
            }

            const poValue = toNumber(lcMasterRecord.getValue({ fieldId: CONFIG.PO_VALUE }));
            lcMasterRecord.setValue({ fieldId: CONFIG.TOTAL_LANDED_COST, value: totalLandedCost });
            lcMasterRecord.setValue({ fieldId: CONFIG.FINAL_AMOUNT, value: poValue + totalLandedCost });

            const lines = [];
            let totalPrice = 0;
            for (let line = 0; line < lineCount; line += 1) {
                const quantityReceived = toNumber(lcMasterRecord.getSublistValue({
                    sublistId: itemSublist,
                    fieldId: CONFIG.ITEM_FIELDS.QTY_RECEIVED,
                    line
                }));
                const quantityExpected = toNumber(lcMasterRecord.getSublistValue({
                    sublistId: itemSublist,
                    fieldId: CONFIG.ITEM_FIELDS.QTY_EXPECTED,
                    line
                }));
                const quantity = quantityReceived || quantityExpected;
                const poRate = toNumber(lcMasterRecord.getSublistValue({
                    sublistId: itemSublist,
                    fieldId: CONFIG.ITEM_FIELDS.PO_RATE,
                    line
                }));
                lines.push({ line, quantity, poRate });
                totalPrice += quantity * poRate;
            }

            lines.forEach(function (itemLine) {
                const unitLandedCost = totalPrice > 0 ? (totalLandedCost / totalPrice) * itemLine.poRate : 0;
                const totalUnitCost = itemLine.poRate + unitLandedCost;
                const amount = totalUnitCost * itemLine.quantity;

                lcMasterRecord.setSublistValue({
                    sublistId: itemSublist,
                    fieldId: CONFIG.ITEM_FIELDS.UNIT_LANDED_COST,
                    line: itemLine.line,
                    value: unitLandedCost
                });
                lcMasterRecord.setSublistValue({
                    sublistId: itemSublist,
                    fieldId: CONFIG.ITEM_FIELDS.TOTAL_UNIT_COST,
                    line: itemLine.line,
                    value: totalUnitCost
                });
                lcMasterRecord.setSublistValue({
                    sublistId: itemSublist,
                    fieldId: CONFIG.ITEM_FIELDS.AMOUNT,
                    line: itemLine.line,
                    value: amount
                });
            });
        }

        // ===========================
        // AFTER SUBMIT HANDLER
        // ===========================

        /**
         * After Submit Event Handler
         * Links Import LC Master to Purchase Order by updating PO custom fields
         * @param {Object} context
         */
        function afterSubmit(context) {
            try {
                const newRecord = context.newRecord;
                const oldRecord = context.oldRecord;
                const eventType = context.type;

                log.audit('afterSubmit', 'Event Type: ' + eventType + ', Record ID: ' + newRecord.id);

                // Only process on CREATE and EDIT
                if (eventType !== context.UserEventType.CREATE &&
                    eventType !== context.UserEventType.EDIT) {
                    log.debug('afterSubmit', 'Skipping - Event type is ' + eventType);
                    return;
                }

                // Parent sublist setters do not persist these related child records.
                persistItemCosts(newRecord.id);

                // Get LC Master fields
                const lcMasterId = newRecord.id;
                const poId = newRecord.getValue({ fieldId: CONFIG.LC_MASTER_FIELDS.PO_NUMBER });
                const lcNumberId = newRecord.getValue({ fieldId: CONFIG.LC_MASTER_FIELDS.LC_NUMBER });

                log.debug('afterSubmit',
                    'LC Master ID: ' + lcMasterId +
                    ', PO ID: ' + poId +
                    ', LC Number ID: ' + lcNumberId
                );

                // Validate required fields
                if (!poId) {
                    log.debug('afterSubmit', 'No PO Number set - skipping PO update');
                    return;
                }

                // ENHANCED: LC Number is now optional - still update PO with LC Master ref
                if (!lcNumberId) {
                    log.debug('afterSubmit', 'No LC Number set - will update PO with LC Master ref only');
                }

                // Check if PO or LC Number changed (for EDIT mode)
                let needsUpdate = false;
                if (eventType === context.UserEventType.CREATE) {
                    needsUpdate = true;
                    log.debug('afterSubmit', 'CREATE mode - will update PO');
                } else if (eventType === context.UserEventType.EDIT) {
                    const oldPoId = oldRecord.getValue({ fieldId: CONFIG.LC_MASTER_FIELDS.PO_NUMBER });
                    const oldLcNumberId = oldRecord.getValue({ fieldId: CONFIG.LC_MASTER_FIELDS.LC_NUMBER });

                    if (oldPoId !== poId || oldLcNumberId !== lcNumberId) {
                        needsUpdate = true;
                        log.debug('afterSubmit',
                            'EDIT mode - PO or LC Number changed. ' +
                            'Old PO: ' + oldPoId + ' -> New PO: ' + poId + ', ' +
                            'Old LC: ' + oldLcNumberId + ' -> New LC: ' + lcNumberId
                        );
                    } else {
                        log.debug('afterSubmit', 'EDIT mode - PO and LC Number unchanged, skipping update');
                        return;
                    }
                }

                if (!needsUpdate) {
                    log.debug('afterSubmit', 'No update needed');
                    return;
                }

                // Update Purchase Order
                updatePurchaseOrder(lcMasterId, poId, lcNumberId);

                log.audit('afterSubmit', 'Successfully completed PO linking for LC Master: ' + lcMasterId);

            } catch (e) {
                log.error('afterSubmit', 'Error: ' + e.message + '\nStack: ' + e.stack);
                // Don't throw - allow LC Master to save even if PO update fails
            }
        }

        function persistItemCosts(lcMasterId) {
            log.audit('persistItemCosts', 'Starting child-row cost persistence for Import LC Master ' + lcMasterId);
            try {
                const totalLandedCost = getLandedCostTotal(lcMasterId);
                log.audit('persistItemCosts', 'Landed cost total for Import LC Master ' + lcMasterId + ': ' + totalLandedCost);
                const itemRows = [];
                let totalPrice = 0;

                const itemSearch = search.create({
                    type: CONFIG.RECORDS.LC_MASTER_ITEMS,
                    filters: [['custrecord_lc_item_parent', 'anyof', lcMasterId]],
                    columns: [
                        search.createColumn({ name: 'internalid' }),
                        search.createColumn({ name: CONFIG.ITEM_FIELDS.QTY_RECEIVED }),
                        search.createColumn({ name: CONFIG.ITEM_FIELDS.QTY_EXPECTED }),
                        search.createColumn({ name: CONFIG.ITEM_FIELDS.PO_RATE })
                    ]
                });
                log.audit('persistItemCosts', 'Searching child rows for Import LC Master ' + lcMasterId);
                itemSearch.run().each(function (result) {
                    const quantityReceived = toNumber(result.getValue({ name: CONFIG.ITEM_FIELDS.QTY_RECEIVED }));
                    const quantityExpected = toNumber(result.getValue({ name: CONFIG.ITEM_FIELDS.QTY_EXPECTED }));
                    const quantity = quantityReceived || quantityExpected;
                    const poRate = toNumber(result.getValue({ name: CONFIG.ITEM_FIELDS.PO_RATE }));
                    itemRows.push({ id: result.id, quantity: quantity, poRate: poRate });
                    totalPrice += quantity * poRate;
                    return true;
                });

                log.audit('persistItemCosts', 'Found ' + itemRows.length + ' child item row(s), total PO price ' + totalPrice);
                if (totalPrice <= 0) return;

                itemRows.forEach(function (itemRow) {
                    const unitLandedCost = (totalLandedCost / totalPrice) * itemRow.poRate;
                    const totalUnitCost = itemRow.poRate + unitLandedCost;
                    record.submitFields({
                        type: CONFIG.RECORDS.LC_MASTER_ITEMS,
                        id: itemRow.id,
                        values: {
                            [CONFIG.ITEM_FIELDS.UNIT_LANDED_COST]: unitLandedCost,
                            [CONFIG.ITEM_FIELDS.TOTAL_UNIT_COST]: totalUnitCost,
                            [CONFIG.ITEM_FIELDS.AMOUNT]: totalUnitCost * itemRow.quantity
                        },
                        options: { enableSourcing: false, ignoreMandatoryFields: true }
                    });
                });

                log.audit('persistItemCosts', 'Persisted calculated costs for ' + itemRows.length + ' Import LC Master item row(s) on ' + lcMasterId);
            } catch (e) {
                log.error('persistItemCosts', 'Could not persist Import LC Master item costs: ' + e.message);
            }
        }

        function getLandedCostTotal(lcMasterId) {
            let total = 0;
            search.create({
                type: 'customrecord_lc_master_landed_cost',
                filters: [[CONFIG.LANDED_COST_FIELDS.PARENT, 'anyof', lcMasterId]],
                columns: [CONFIG.LANDED_COST_FIELDS.AMOUNT]
            }).run().each(function (result) {
                total += toNumber(result.getValue({ name: CONFIG.LANDED_COST_FIELDS.AMOUNT }));
                return true;
            });
            return total;
        }

        // ===========================
        // HELPER FUNCTIONS
        // ===========================

        /**
         * Updates Purchase Order with LC Master reference and LC Number
         * ENHANCED: LC Number is optional - will update LC Master ref even without LC Number
         * @param {String|Number} lcMasterId - Import LC Master internal ID
         * @param {String|Number} poId - Purchase Order internal ID
         * @param {String|Number} lcNumberId - LC Number internal ID (optional)
         */
        function updatePurchaseOrder(lcMasterId, poId, lcNumberId) {
            try {
                log.audit('updatePurchaseOrder',
                    'Updating PO ' + poId + ' with LC Master: ' + lcMasterId + ', LC Number: ' + (lcNumberId || 'N/A')
                );

                // Check if PO already has the correct values (prevent unnecessary updates)
                const currentPO = record.load({
                    type: CONFIG.RECORDS.PURCHASE_ORDER,
                    id: poId,
                    isDynamic: false
                });

                const currentLcMasterRef = currentPO.getValue({ fieldId: CONFIG.PO_FIELDS.LC_MASTER_REF });
                const currentLcNumber = currentPO.getValue({ fieldId: CONFIG.PO_FIELDS.LC_NUMBER });

                log.debug('updatePurchaseOrder',
                    'Current PO values - LC Master Ref: ' + currentLcMasterRef + ', LC Number: ' + currentLcNumber
                );

                // Check if update is needed
                const lcMasterNeedsUpdate = currentLcMasterRef != lcMasterId;
                const lcNumberNeedsUpdate = lcNumberId && (currentLcNumber != lcNumberId);

                if (!lcMasterNeedsUpdate && !lcNumberNeedsUpdate) {
                    log.debug('updatePurchaseOrder', 'PO already has correct values - no update needed');
                    return;
                }

                // Set LC Master reference (always)
                currentPO.setValue({
                    fieldId: CONFIG.PO_FIELDS.LC_MASTER_REF,
                    value: lcMasterId
                });

                // Set LC Number (only if provided)
                if (lcNumberId) {
                    currentPO.setValue({
                        fieldId: CONFIG.PO_FIELDS.LC_NUMBER,
                        value: lcNumberId
                    });
                    log.debug('updatePurchaseOrder', 'Setting LC Number: ' + lcNumberId);
                } else {
                    log.debug('updatePurchaseOrder', 'No LC Number to set - skipping LC Number field');
                }

                // Save the PO
                const savedPoId = currentPO.save({
                    enableSourcing: false,
                    ignoreMandatoryFields: true
                });

                log.audit('updatePurchaseOrder',
                    'Successfully updated PO ' + savedPoId + ' with:' +
                    '\n  - LC Master Ref: ' + lcMasterId +
                    '\n  - LC Number: ' + (lcNumberId || 'N/A (not provided)')
                );

            } catch (e) {
                log.error('updatePurchaseOrder',
                    'Error updating PO ' + poId + ': ' + e.message + '\nStack: ' + e.stack
                );
                throw e;
            }
        }

        // ===========================
        // EXPORTS
        // ===========================

        return {
            beforeSubmit: beforeSubmit,
            afterSubmit: afterSubmit
        };
    });
