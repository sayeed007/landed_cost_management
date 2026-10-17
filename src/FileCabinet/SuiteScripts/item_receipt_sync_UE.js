/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 *
 * Item Receipt User Event Script - PRODUCTION-READY ENHANCED VERSION
 * Deployment: Item Receipt (itemreceipt)
 *
 * This script handles:
 * BEFORE SUBMIT:
 * - Auto-generating shipment sequence number when Item Receipt is created
 * - Validating linked transactions to prevent errors
 *
 * AFTER SUBMIT:
 * - Detecting when Item Receipt items or landed costs are modified
 * - Syncing changes back to Import LC Master record (BOTH Items and Landed Costs)
 * - Multi-shipment support: Same item appears multiple times (once per shipment)
 * - Smart orphaned item handling: Claims PO-populated items without IR refs
 * - Smart landed cost sync: Matches by category, updates in place (not remove+recreate)
 * - Extracts from BOTH Expense tab AND Landed Cost tab (landedcostamount1-20)
 * - Preserves manually-entered costs in LC Master (only syncs Source=1 from IR)
 * - Fetches PO quantities for accurate qty_expected (not IR qty)
 * - Recalculating LC Master item costs after sync (shipment-wise)
 * - Maintaining data integrity between IR and LC Master
 *
 * ENHANCEMENTS (Production-Ready):
 * ✅ Change detection for BOTH items AND costs (qty, location, rate, costs)
 * ✅ Item Receipts multiselect field automatically updated
 * ✅ Complete field sync: Description, Units, Currency, Exchange Rate
 * ✅ Smart landed cost sync: UPDATE existing costs (not remove+recreate)
 * ✅ Landed Cost tab support: Syncs both Expense tab AND Landed Cost tab
 * ✅ Extracts from landedcostamount1-20 and landedcostcategory1-20 fields
 * ✅ Preserves manually-entered LC Master costs (no tagging/overwriting)
 * ✅ Qty Expected from PO (not IR) for accurate tracking
 * ✅ Qty Remaining recalculates across ALL shipments on any IR update
 * ✅ Receiving Location syncs from Item Receipt to LC Master
 * ✅ Orphaned item claiming (prevents duplicates from PO population)
 * ✅ Multi-shipment item creation (same item, different shipments)
 * ✅ Comprehensive logging and validation warnings
 * ✅ Error handling for billed/linked transactions
 *
 * Version: 2.8 - Code Optimization & Bug Fixes
 * Date: January 2025
 *
 * Latest Changes (v2.8):
 * - Fixed extractLandedCosts to use field index as category ID (no separate category field exists)
 * - Added record reload for accurate field reading (context.newRecord missing body fields)
 * - Fixed checkIfCostsChanged to only detect actual landed cost changes
 * - Added orphaned cost claiming logic (prevents duplicates on CREATE)
 * - Wrapped optional transaction reference field in try-catch
 * - Code optimization: Extracted helper functions (setCostFieldsOnLine, trySetTransactionReference)
 * - Reduced code duplication by ~120 lines while maintaining functionality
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
                LC_MASTER_LANDED_COST: 'customrecord_lc_master_landed_cost'
            },
            LC_MASTER_FIELDS: {
                PO_VALUE: 'custrecord_lc_master_po_value',  // Purchase Order Total
                TOTAL_LANDED_COST: 'custrecord_lc_master_total_landed_cost',
                FINAL_AMOUNT: 'custrecord_lc_master_final_amount',  // Final Cost = PO_VALUE + TOTAL_LANDED_COST
                SUBSIDIARY: 'custrecord_lc_subsidiary',
                ITEM_RECEIPTS: 'custrecord_lc_item_receipts' // Multiselect field
            },
            SUBLISTS: {
                ITEMS: 'recmachcustrecord_lc_item_parent',
                LANDED_COST: 'recmachcustrecord_lc_master_landed_cost'
            },
            ITEMS_FIELDS: {
                ITEM: 'custrecord_lc_item_item',
                DESCRIPTION: 'custrecord_lc_item_description',
                UNITS_TYPE: 'custrecord_lc_item_units',
                QTY_RECEIVED: 'custrecord_qty_received_lc_master',
                QTY_EXPECTED: 'custrecord_qty_expected_lc_master',
                QTY_REMAINING: 'custrecord_qty_remaining_lc_master',
                RECEIVING_LOCATION: 'custrecord_receiving_location_lc_master',
                PO_RATE: 'custrecord_po_rate_lc_master',
                UNIT_LANDED_COST: 'custrecord_unit_landed_cost_lc_master',
                TOTAL_UNIT_COST: 'custrecord_total_unit_cost_lc_master',
                AMOUNT: 'custrecord_amount_lc_master',
                CURRENCY: 'custrecord_lc_item_currency',
                EXCHANGE_RATE: 'custrecord_lc_item_exchange_rate',
                ITEM_RECEIPT_REF: 'custrecord_lc_item_receipt_ref',
                SHIPMENT_NO: 'custrecord_lc_item_shipment_no'
            },
            LANDED_COST_FIELDS: {
                COST_CATEGORY: 'custrecord_lc_cost_category',
                COST_SOURCE: 'custrecord_lc_cost_source',
                TRANSACTION_NUMBER: 'custrecord_lc_cost_source_tran',
                AMOUNT: 'custrecord_lc_cost_amount',
                CURRENCY: 'custrecord_currency_lc_master_lcm',
                EXCHANGE_RATE: 'custrecord_exchange_rate_lc_master',
                EFFECTIVE_DATE: 'custrecord_effective_date_lc_master',
                ITEM_RECEIPT_REF: 'custrecord_lc_cost_item_receipt_ref',
                SHIPMENT_NO: 'custrecord_lc_cost_shipment_no'
            },
            ITEM_RECEIPT: {
                LC_MASTER_REF: 'custbody_ir_lc_master_ref',
                SHIPMENT_SEQUENCE: 'custbody_ir_shipment_sequence'
            }
        };

        // ===========================
        // BEFORE SUBMIT EVENT HANDLER
        // ===========================

        /**
         * Before Submit - Auto-generate shipment sequence and validate linked transactions
         * @param {Object} context
         */
        function beforeSubmit(context) {
            try {
                const newRecord = context.newRecord;

                // LOG SUBSIDIARY INFORMATION (helps debug subsidiary mismatch issues in OneWorld)
                try {
                    const irSubsidiary = newRecord.getValue({ fieldId: 'subsidiary' });
                    const vendor = newRecord.getValue({ fieldId: 'entity' });
                    const createdFrom = newRecord.getValue({ fieldId: 'createdfrom' });
                    const lcMasterRef = newRecord.getValue({ fieldId: CONFIG.ITEM_RECEIPT.LC_MASTER_REF });

                    log.audit('SUBSIDIARY-INFO', 'Item Receipt Subsidiary: ' + irSubsidiary +
                        ' | Vendor: ' + vendor +
                        ' | Created From PO: ' + createdFrom +
                        ' | LC Master Ref: ' + lcMasterRef);

                    // If LC Master is linked, check for subsidiary mismatch
                    if (lcMasterRef) {
                        try {
                            const lcMasterRec = record.load({
                                type: CONFIG.RECORDS.IMPORT_LC_MASTER,
                                id: lcMasterRef
                            });
                            const lcMasterSubsidiary = lcMasterRec.getValue({
                                fieldId: CONFIG.LC_MASTER_FIELDS.SUBSIDIARY
                            });

                            log.audit('SUBSIDIARY-CHECK',
                                'IR Subsidiary: ' + irSubsidiary +
                                ' | LC Master Subsidiary: ' + lcMasterSubsidiary);

                            if (irSubsidiary != lcMasterSubsidiary) {
                                log.error('SUBSIDIARY-MISMATCH',
                                    'WARNING: Subsidiary mismatch detected! ' +
                                    'Item Receipt subsidiary (' + irSubsidiary + ') ' +
                                    'does not match LC Master subsidiary (' + lcMasterSubsidiary + '). ' +
                                    'This may cause "cannot edit account of linked line" errors in OneWorld accounts.');
                            }
                        } catch (lcLoadError) {
                            log.debug('SUBSIDIARY-CHECK', 'Could not load LC Master for subsidiary check: ' + lcLoadError.message);
                        }
                    }
                } catch (subCheckError) {
                    log.debug('SUBSIDIARY-INFO', 'Error logging subsidiary info: ' + subCheckError.message);
                }

                // FOR EDIT/XEDIT: Check if this IR has linked transactions (is billed)
                // This prevents NetSuite's cryptic "cannot edit account of linked line" error
                if (context.type === context.UserEventType.EDIT || context.type === context.UserEventType.XEDIT) {
                    // Check if there are expense lines
                    const expenseCount = newRecord.getLineCount({ sublistId: 'expense' });

                    if (expenseCount > 0) {
                        // Log expense line details (for subsidiary debugging)
                        for (let i = 0; i < Math.min(expenseCount, 5); i++) { // Log first 5 lines only
                            try {
                                const account = newRecord.getSublistValue({
                                    sublistId: 'expense',
                                    fieldId: 'account',
                                    line: i
                                });
                                const amount = newRecord.getSublistValue({
                                    sublistId: 'expense',
                                    fieldId: 'amount',
                                    line: i
                                });
                                const category = newRecord.getSublistValue({
                                    sublistId: 'expense',
                                    fieldId: 'category',
                                    line: i
                                });
                                log.debug('EXPENSE-LINE-' + i,
                                    'Account: ' + account +
                                    ' | Amount: ' + amount +
                                    ' | Category: ' + category);
                            } catch (expLineError) {
                                log.error('EXPENSE-LINE-' + i + '-ERROR',
                                    'Could not read expense line ' + i + ': ' + expLineError.message);

                                // If we can't read expense lines, it might be the linked transaction error
                                if (expLineError.message &&
                                    (expLineError.message.indexOf('linked') > -1 ||
                                        expLineError.message.indexOf('account') > -1)) {
                                    log.error('LINKED-DETECTED-IN-EXPENSE-LOOP',
                                        'Detected linked transaction error while reading expense line ' + i);
                                    throw {
                                        name: 'LINKED_TRANSACTION_ERROR',
                                        message: 'This Item Receipt cannot be saved because it has linked transactions (possibly billed). ' +
                                            'Error occurred on expense line ' + i + ': ' + expLineError.message
                                    };
                                }
                            }
                        }

                        // Try to access the first expense line's account
                        // If this throws a "linked" error, the IR is billed and cannot be edited
                        try {
                            const testAccount = newRecord.getSublistValue({
                                sublistId: 'expense',
                                fieldId: 'account',
                                line: 0
                            });
                        } catch (linkedError) {

                            // If we detect a linked transaction error, block the save with a clear message
                            if (linkedError.message &&
                                (linkedError.message.indexOf('linked') > -1 ||
                                    linkedError.message.indexOf('account') > -1)) {

                                log.audit('beforeSubmit', 'Item Receipt has been billed and cannot be edited due to linked transactions');

                                // Throw a user-friendly error
                                throw {
                                    name: 'LINKED_TRANSACTION_ERROR',
                                    message: 'This Item Receipt cannot be edited because it has been billed. ' +
                                        'Vendor Bills are linked to this receipt. ' +
                                        'Please edit the Vendor Bill instead, or delete the bill first if you need to modify this receipt.'
                                };
                            }
                        }
                    }
                }

                // SHIPMENT SEQUENCE GENERATION (for CREATE only)
                if (context.type !== context.UserEventType.CREATE) {
                    return;
                }

                const createdFrom = newRecord.getValue({ fieldId: 'createdfrom' });

                if (!createdFrom) {
                    log.debug('beforeSubmit', 'Item Receipt not created from PO, skipping sequence generation');
                    return;
                }

                // Check if sequence already set (user might have manually set it)
                const existingSeq = newRecord.getValue({ fieldId: CONFIG.ITEM_RECEIPT.SHIPMENT_SEQUENCE });
                if (existingSeq) {
                    log.debug('beforeSubmit', 'Shipment sequence already set: ' + existingSeq);
                    return;
                }

                // Generate sequence number
                const sequenceNumber = getNextShipmentSequence(createdFrom);

                newRecord.setValue({
                    fieldId: CONFIG.ITEM_RECEIPT.SHIPMENT_SEQUENCE,
                    value: sequenceNumber
                });

                log.audit('beforeSubmit', 'Set shipment sequence to: ' + sequenceNumber + ' for PO: ' + createdFrom);

            } catch (e) {
                log.error('beforeSubmit', 'Error: ' + e.name + ' - ' + e.message + '\n' + e.stack);

                // If this is our LINKED_TRANSACTION_ERROR, rethrow it to block the save
                if (e.name === 'LINKED_TRANSACTION_ERROR') {
                    throw e;
                }

                // For other errors, don't throw - allow IR to save even if sequence generation fails
            }
        }

        /**
         * Gets the next shipment sequence number for a Purchase Order
         * @param {Number} poId - Purchase Order internal ID
         * @returns {Number} Next sequence number (1-based)
         */
        function getNextShipmentSequence(poId) {
            try {
                log.debug('getNextShipmentSequence', 'Finding existing IRs for PO: ' + poId);

                // Search for existing Item Receipts from this PO
                const irSearch = search.create({
                    type: search.Type.ITEM_RECEIPT,
                    filters: [
                        ['type', search.Operator.ANYOF, 'ItemRcpt'],
                        'AND',
                        ['createdfrom', search.Operator.ANYOF, poId],
                        'AND',
                        ['mainline', search.Operator.IS, 'T']
                    ],
                    columns: [
                        search.createColumn({
                            name: CONFIG.ITEM_RECEIPT.SHIPMENT_SEQUENCE,
                            sort: search.Sort.DESC // Get highest sequence first
                        })
                    ]
                });

                // Get the highest existing sequence number
                let maxSequence = 0;
                const results = irSearch.run().getRange({ start: 0, end: 1 });

                if (results.length > 0) {
                    const highestSeq = results[0].getValue({ name: CONFIG.ITEM_RECEIPT.SHIPMENT_SEQUENCE });
                    if (highestSeq) {
                        maxSequence = parseInt(highestSeq, 10) || 0;
                    }
                }

                log.debug('getNextShipmentSequence', 'Highest existing sequence: ' + maxSequence);

                // Return next sequence
                return maxSequence + 1;

            } catch (e) {
                log.error('getNextShipmentSequence', 'Error: ' + e.message);
                // Default to 1 if error
                return 1;
            }
        }

        // ===========================
        // AFTER SUBMIT EVENT HANDLER
        // ===========================

        /**
         * After Submit - Syncs Item Receipt changes back to LC Master
         * @param {Object} context
         */
        function afterSubmit(context) {
            try {
                // Skip on delete
                if (context.type === context.UserEventType.DELETE) {
                    log.debug('afterSubmit', 'Delete event - skipping sync');
                    return;
                }

                const irRecord = context.newRecord;
                const irId = irRecord.id;
                const irNumber = irRecord.getValue({ fieldId: 'tranid' });

                log.audit('afterSubmit', 'Processing Item Receipt: ' + irNumber + ' (ID: ' + irId + ')');

                // Get LC Master reference
                const lcMasterId = irRecord.getValue({ fieldId: CONFIG.ITEM_RECEIPT.LC_MASTER_REF });

                if (!lcMasterId) {
                    log.debug('afterSubmit', 'No LC Master linked to IR ' + irNumber + ' - skipping sync');
                    return;
                }

                log.debug('afterSubmit', 'LC Master ID: ' + lcMasterId);

                // Check if IR is billed (has linked transactions)
                // This check prevents errors when trying to access expense lines
                if (isItemReceiptBilled(irRecord)) {
                    log.audit('afterSubmit', 'Item Receipt ' + irNumber + ' is billed (has linked transactions). Skipping sync to avoid errors.');
                    return;
                }

                // Check if IR changed (items OR costs) - only for edit/xedit, not create
                let irChanged = true; // Always sync on create

                if (context.type !== context.UserEventType.CREATE) {
                    const oldRecord = context.oldRecord;
                    if (oldRecord) {
                        irChanged = checkIfIRChanged(irRecord, oldRecord);
                    }
                }

                if (!irChanged) {
                    log.debug('afterSubmit', 'No changes detected in items or costs - skipping sync');
                    return;
                }

                log.audit('afterSubmit', 'Changes detected in IR - syncing to LC Master ' + lcMasterId);

                // Perform sync (pass irRecord from context to avoid reloading)
                syncIRToLCMaster(irId, lcMasterId, irNumber, irRecord);

                log.audit('afterSubmit', 'Successfully synced IR ' + irNumber + ' to LC Master');

            } catch (e) {
                log.error('DEBUG-ERROR-LOCATION', 'Error occurred in afterSubmit. Last successful checkpoint should indicate location.');

                // Check if this is a "linked transaction" error
                if (e.message && (e.message.indexOf('linked') > -1 || e.message.indexOf('account') > -1)) {
                    log.audit('afterSubmit', 'Item Receipt has linked transactions (billed). Cannot sync: ' + e.message);
                    return; // Exit gracefully
                }

                log.error('afterSubmit', 'Error: ' + e.name + ' - ' + e.message + '\n' + e.stack);
                // Don't throw - allow IR to save even if sync fails
            }
        }

        // ===========================
        // COST CHANGE DETECTION
        // ===========================

        /**
         * Checks if Item Receipt has been billed (has linked vendor bills)
         * This helps avoid "cannot edit account of linked line" errors
         * @param {Object} irRecord - Item Receipt record
         * @returns {Boolean} True if IR is billed
         */
        function isItemReceiptBilled(irRecord) {
            try {
                // Try to safely check if there are any expense lines
                // If we can't access them, it likely means they're linked
                const expenseCount = irRecord.getLineCount({ sublistId: 'expense' });

                if (expenseCount === 0) {
                    return false; // No expense lines = not billed
                }

                // Try to access the first expense line
                // If this throws a "linked" error, the IR is billed
                try {
                    irRecord.getSublistValue({
                        sublistId: 'expense',
                        fieldId: 'account',
                        line: 0
                    });
                    return false; // Successfully accessed = not billed
                } catch (accessError) {
                    // If we get a "linked" or "account" error, it's billed
                    if (accessError.message &&
                        (accessError.message.indexOf('linked') > -1 ||
                            accessError.message.indexOf('account') > -1)) {
                        log.audit('isItemReceiptBilled', 'Detected linked transactions: ' + accessError.message);
                        return true;
                    }
                    // For other errors, assume not billed
                    return false;
                }

            } catch (e) {
                log.error('isItemReceiptBilled', 'Error checking bill status: ' + e.message);
                // If we can't determine, assume it's safe to proceed
                return false;
            }
        }

        /**
         * ENHANCED: Checks if ITEMS or COSTS changed between old and new Item Receipt
         * @param {Object} newRecord - New Item Receipt record
         * @param {Object} oldRecord - Old Item Receipt record
         * @returns {Boolean} True if anything changed
         */
        function checkIfIRChanged(newRecord, oldRecord) {
            try {
                log.debug('checkIfIRChanged', 'Comparing Item Receipt changes (items + costs + header)');

                // CHECK 1: Header-level fields (currency, exchange rate)
                const newCurrency = newRecord.getValue({ fieldId: 'currency' });
                const oldCurrency = oldRecord.getValue({ fieldId: 'currency' });
                const newExchangeRate = newRecord.getValue({ fieldId: 'exchangerate' });
                const oldExchangeRate = oldRecord.getValue({ fieldId: 'exchangerate' });

                if (newCurrency != oldCurrency || parseFloat(newExchangeRate) !== parseFloat(oldExchangeRate)) {
                    log.audit('checkIfIRChanged', 'Header fields changed - Currency: ' + oldCurrency + '->' + newCurrency + ', Rate: ' + oldExchangeRate + '->' + newExchangeRate);
                    return true;
                }

                // CHECK 2: Item sublist changes
                const itemsChanged = checkIfItemsChanged(newRecord, oldRecord);
                if (itemsChanged) {
                    log.audit('checkIfIRChanged', 'Items changed - sync required');
                    return true;
                }

                // CHECK 3: Expense/landed cost changes
                const costsChanged = checkIfCostsChanged(newRecord, oldRecord);
                if (costsChanged) {
                    log.audit('checkIfIRChanged', 'Costs changed - sync required');
                    return true;
                }

                log.debug('checkIfIRChanged', 'No changes detected');
                return false;

            } catch (e) {
                log.error('checkIfIRChanged', 'Error: ' + e.message);
                // If error, assume changed to be safe
                return true;
            }
        }

        /**
         * Helper: Checks if item lines changed
         * @param {Object} newRecord - New Item Receipt record
         * @param {Object} oldRecord - Old Item Receipt record
         * @returns {Boolean} True if items changed
         */
        function checkIfItemsChanged(newRecord, oldRecord) {
            try {
                const newItemCount = newRecord.getLineCount({ sublistId: 'item' });
                const oldItemCount = oldRecord.getLineCount({ sublistId: 'item' });

                // Different number of lines = changed
                if (newItemCount !== oldItemCount) {
                    log.debug('checkIfItemsChanged', 'Item line count changed: ' + oldItemCount + ' -> ' + newItemCount);
                    return true;
                }

                // Compare each item line
                for (let i = 0; i < newItemCount; i++) {
                    const newItem = newRecord.getSublistValue({ sublistId: 'item', fieldId: 'item', line: i });
                    const newQty = newRecord.getSublistValue({ sublistId: 'item', fieldId: 'quantity', line: i });
                    const newLocation = newRecord.getSublistValue({ sublistId: 'item', fieldId: 'location', line: i });
                    const newRate = newRecord.getSublistValue({ sublistId: 'item', fieldId: 'rate', line: i });

                    const oldItem = oldRecord.getSublistValue({ sublistId: 'item', fieldId: 'item', line: i });
                    const oldQty = oldRecord.getSublistValue({ sublistId: 'item', fieldId: 'quantity', line: i });
                    const oldLocation = oldRecord.getSublistValue({ sublistId: 'item', fieldId: 'location', line: i });
                    const oldRate = oldRecord.getSublistValue({ sublistId: 'item', fieldId: 'rate', line: i });

                    // Check if any field changed
                    if (newItem != oldItem ||
                        parseFloat(newQty) !== parseFloat(oldQty) ||
                        newLocation != oldLocation ||
                        parseFloat(newRate) !== parseFloat(oldRate)) {
                        log.debug('checkIfItemsChanged', 'Line ' + i + ' changed: Item=' + newItem + ', Qty=' + newQty + ', Loc=' + newLocation);
                        return true;
                    }
                }

                return false;

            } catch (e) {
                log.error('checkIfItemsChanged', 'Error: ' + e.message);
                return true; // Assume changed if error
            }
        }

        /**
         * Helper: Checks if landed costs changed (BOTH Expense tab AND Landed Cost tab)
         * @param {Object} newRecord - New Item Receipt record
         * @param {Object} oldRecord - Old Item Receipt record
         * @returns {Boolean} True if costs changed
         */
        function checkIfCostsChanged(newRecord, oldRecord) {
            try {
                // CHECK 1: Expense tab lines (only check LANDED COST expenses)
                const newExpenseCount = newRecord.getLineCount({ sublistId: 'expense' });
                const oldExpenseCount = oldRecord.getLineCount({ sublistId: 'expense' });

                // Count ONLY expense lines that are landed costs (have landedcostcategory)
                let newLCExpenseCount = 0;
                let oldLCExpenseCount = 0;

                for (let i = 0; i < newExpenseCount; i++) {
                    const lcCat = newRecord.getSublistValue({
                        sublistId: 'expense',
                        fieldId: 'landedcostcategory',
                        line: i
                    });
                    if (lcCat) newLCExpenseCount++;
                }

                for (let i = 0; i < oldExpenseCount; i++) {
                    const lcCat = oldRecord.getSublistValue({
                        sublistId: 'expense',
                        fieldId: 'landedcostcategory',
                        line: i
                    });
                    if (lcCat) oldLCExpenseCount++;
                }

                // Different number of LANDED COST lines = changed
                if (newLCExpenseCount !== oldLCExpenseCount) {
                    log.debug('checkIfCostsChanged', 'Landed cost expense count changed: ' + oldLCExpenseCount + ' -> ' + newLCExpenseCount);
                    return true;
                }

                // Compare each expense line (ONLY those with landed cost categories)
                for (let i = 0; i < newExpenseCount; i++) {
                    try {
                        const newLCCategory = newRecord.getSublistValue({
                            sublistId: 'expense',
                            fieldId: 'landedcostcategory',
                            line: i
                        });

                        const oldLCCategory = oldRecord.getSublistValue({
                            sublistId: 'expense',
                            fieldId: 'landedcostcategory',
                            line: i
                        });

                        // IMPORTANT: Only check lines that are actually landed costs
                        // Skip regular expense lines (those without landedcostcategory)
                        if (!newLCCategory && !oldLCCategory) {
                            continue; // Not a landed cost, skip this line
                        }

                        // Now check if landed cost fields changed
                        const newCategory = newRecord.getSublistValue({
                            sublistId: 'expense',
                            fieldId: 'category',
                            line: i
                        });

                        const newAmount = newRecord.getSublistValue({
                            sublistId: 'expense',
                            fieldId: 'amount',
                            line: i
                        });

                        const oldCategory = oldRecord.getSublistValue({
                            sublistId: 'expense',
                            fieldId: 'category',
                            line: i
                        });

                        const oldAmount = oldRecord.getSublistValue({
                            sublistId: 'expense',
                            fieldId: 'amount',
                            line: i
                        });

                        // Check if any field changed
                        if (newCategory !== oldCategory ||
                            parseFloat(newAmount) !== parseFloat(oldAmount) ||
                            newLCCategory !== oldLCCategory) {
                            log.debug('checkIfCostsChanged', 'Landed cost expense line ' + i + ' changed');
                            return true;
                        }
                    } catch (lineError) {
                        // If we get an error reading a line (e.g., "cannot edit account of linked line"),
                        // it means this IR is billed and lines are locked. Skip sync.
                        if (lineError.message && lineError.message.indexOf('linked') > -1) {
                            log.audit('checkIfCostsChanged',
                                'Item Receipt has linked transactions (billed). Skipping sync to avoid errors.');
                            return false; // Don't sync if already billed
                        }
                        // For other errors, rethrow
                        throw lineError;
                    }
                }

                // CHECK 2: Landed Cost tab fields (landedcostamount1-20, landedcostcategory1-20)
                for (let i = 1; i <= 20; i++) {
                    try {
                        const categoryFieldId = 'landedcostcategory' + i;
                        const amountFieldId = 'landedcostamount' + i;

                        const newCategory = newRecord.getValue({ fieldId: categoryFieldId });
                        const oldCategory = oldRecord.getValue({ fieldId: categoryFieldId });
                        const newAmount = newRecord.getValue({ fieldId: amountFieldId });
                        const oldAmount = oldRecord.getValue({ fieldId: amountFieldId });

                        // Check if category or amount changed
                        if (newCategory != oldCategory || parseFloat(newAmount || 0) !== parseFloat(oldAmount || 0)) {
                            log.debug('checkIfCostsChanged', 'Landed Cost field ' + i + ' changed: Category=' + oldCategory + '->' + newCategory + ', Amount=' + oldAmount + '->' + newAmount);
                            return true;
                        }
                    } catch (fieldError) {
                        // Field doesn't exist or error reading, skip silently
                    }
                }

                return false;

            } catch (e) {
                // Check if this is a "linked transaction" error
                if (e.message && (e.message.indexOf('linked') > -1 || e.message.indexOf('account') > -1)) {
                    log.audit('checkIfCostsChanged',
                        'Item Receipt has linked transactions (billed). Skipping sync: ' + e.message);
                    return false; // Don't sync if already billed
                }

                log.error('checkIfCostsChanged', 'Unexpected error: ' + e.message + '\n' + e.stack);
                return false; // Don't sync if we can't determine changes safely
            }
        }

        // ===========================
        // SYNC FUNCTIONS
        // ===========================

        /**
         * ENHANCED: Syncs Item Receipt to LC Master (BOTH Items and Landed Costs)
         * @param {Number} irId - Item Receipt internal ID
         * @param {Number} lcMasterId - LC Master internal ID
         * @param {String} irNumber - Item Receipt transaction number
         * @param {Object} irRecord - Item Receipt record (from context, to avoid reloading)
         */
        function syncIRToLCMaster(irId, lcMasterId, irNumber, irRecord) {
            try {
                log.debug('syncIRToLCMaster', 'Starting sync - IR: ' + irId + ', LC Master: ' + lcMasterId);

                // IMPORTANT: We need to RELOAD the IR record to get accurate field values
                // context.newRecord doesn't always have body fields (like landedcostcategory4) populated
                // The "cannot edit account of linked line" error only happens when WRITING to expense lines,
                // not when READING body fields or item sublist, so reloading is safe
                let irRecordForReading = irRecord; // Default to context.newRecord

                try {
                    // Try to reload IR record for accurate reading
                    irRecordForReading = record.load({
                        type: record.Type.ITEM_RECEIPT,
                        id: irId,
                        isDynamic: false
                    });
                } catch (loadError) {
                    log.audit('syncIRToLCMaster', 'Could not reload IR, using context.newRecord: ' + loadError.message);
                }

                // Extract data from IR
                const irCosts = extractLandedCosts(irRecordForReading);
                const irItems = extractItems(irRecordForReading);

                // Skip if no data extracted
                if (irItems.length === 0 && irCosts.length === 0) {
                    log.audit('syncIRToLCMaster', 'No data extracted from IR. Skipping sync.');
                    return;
                }

                // Load LC Master and perform sync
                const lcMasterRecord = record.load({
                    type: CONFIG.RECORDS.IMPORT_LC_MASTER,
                    id: lcMasterId,
                    isDynamic: true
                });

                updateItemsSublist(lcMasterRecord, irId, irItems, irRecordForReading);
                updateLandedCostsSublist(lcMasterRecord, irId, irCosts, irRecordForReading);

                // Execute batch removal of item lines (if any were marked for removal)
                executeBatchRemoval(lcMasterRecord, CONFIG.SUBLISTS.ITEMS);

                // Recalculate total landed cost
                recalculateTotalLandedCost(lcMasterRecord);

                // Recalculate item costs (server-side)
                recalculateItemCosts(lcMasterRecord);

                // Update Item Receipts multiselect field
                updateItemReceiptsField(lcMasterRecord, irId);

                // Save LC Master
                const savedId = lcMasterRecord.save({
                    enableSourcing: false,
                    ignoreMandatoryFields: true
                });

                log.audit('syncIRToLCMaster', 'Successfully saved LC Master ' + savedId);

            } catch (e) {
                // Check if this is a "linked transaction" error
                if (e.message && (e.message.indexOf('linked') > -1 || e.message.indexOf('account') > -1)) {
                    log.audit('syncIRToLCMaster', 'Cannot sync - Item Receipt has linked transactions: ' + e.message);
                    return; // Exit gracefully instead of throwing
                }

                log.error('syncIRToLCMaster', 'Error: ' + e.name + ' - ' + e.message + '\n' + e.stack);
                throw e;
            }
        }

        /**
         * CRITICAL: Updates the Item Receipts multiselect field on LC Master
         * Adds the current IR to the list if not already present
         * @param {Object} lcMasterRecord - LC Master record
         * @param {Number} irId - Item Receipt internal ID
         */
        function updateItemReceiptsField(lcMasterRecord, irId) {
            try {
                log.debug('updateItemReceiptsField', 'Adding IR ' + irId + ' to multiselect');

                // Get current IR list (multiselect returns array)
                const currentIRs = lcMasterRecord.getValue({
                    fieldId: CONFIG.LC_MASTER_FIELDS.ITEM_RECEIPTS
                }) || [];

                log.debug('updateItemReceiptsField', 'Current IRs: ' + JSON.stringify(currentIRs));

                // Check if this IR is already in the list
                const irIdStr = irId.toString();
                const alreadyExists = currentIRs.some(function (id) {
                    return id.toString() === irIdStr;
                });

                if (alreadyExists) {
                    log.debug('updateItemReceiptsField', 'IR ' + irId + ' already in list - skipping');
                    return;
                }

                // Add this IR to the list
                const updatedIRs = currentIRs.concat([irId]);

                lcMasterRecord.setValue({
                    fieldId: CONFIG.LC_MASTER_FIELDS.ITEM_RECEIPTS,
                    value: updatedIRs
                });

                log.audit('updateItemReceiptsField', 'Added IR ' + irId + ' to Item Receipts multiselect. Total IRs: ' + updatedIRs.length);

            } catch (e) {
                log.error('updateItemReceiptsField', 'Error updating multiselect: ' + e.message);
                // Don't throw - allow sync to continue even if multiselect update fails
            }
        }

        /**
         * ENHANCED: Extracts items from Item Receipt with PO quantities
         * @param {Object} irRecord - Item Receipt record
         * @returns {Array} Array of item objects with PO quantity data
         */
        function extractItems(irRecord) {
            try {
                const items = [];
                const itemCount = irRecord.getLineCount({ sublistId: 'item' });
                const poId = irRecord.getValue({ fieldId: 'createdfrom' });

                log.debug('extractItems', 'Processing ' + itemCount + ' item line(s) from IR, PO: ' + poId);

                // Get header-level fields (currency and exchange rate)
                const currency = irRecord.getValue({ fieldId: 'currency' });
                const exchangeRate = irRecord.getValue({ fieldId: 'exchangerate' });

                log.debug('extractItems', 'Currency: ' + currency + ', Exchange Rate: ' + exchangeRate);

                // Fetch PO quantities for all items (if PO exists)
                const poQuantities = poId ? fetchPOQuantities(poId) : {};

                for (let i = 0; i < itemCount; i++) {
                    try {
                        const itemId = irRecord.getSublistValue({
                            sublistId: 'item',
                            fieldId: 'item',
                            line: i
                        });

                        const quantity = irRecord.getSublistValue({
                            sublistId: 'item',
                            fieldId: 'quantity',
                            line: i
                        });

                        const rate = irRecord.getSublistValue({
                            sublistId: 'item',
                            fieldId: 'rate',
                            line: i
                        });

                        const location = irRecord.getSublistValue({
                            sublistId: 'item',
                            fieldId: 'location',
                            line: i
                        });

                        const description = irRecord.getSublistText({
                            sublistId: 'item',
                            fieldId: 'item',
                            line: i
                        });

                        const units = irRecord.getSublistValue({
                            sublistId: 'item',
                            fieldId: 'units',
                            line: i
                        });

                        // Get PO quantity for this item (fallback to IR quantity if not found)
                        const poQuantity = poQuantities[itemId] || quantity;

                        items.push({
                            item: itemId,
                            quantity: quantity,
                            rate: rate,
                            location: location,
                            description: description,
                            units: units,
                            currency: currency,
                            exchangeRate: exchangeRate,
                            poQuantity: poQuantity
                        });

                        log.debug('extractItems', 'Line ' + i + ': Item=' + itemId + ', IR Qty=' + quantity + ', PO Qty=' + poQuantity + ', Rate=' + rate + ', Location=' + location + ', Desc=' + description + ', Units=' + units);
                    } catch (lineError) {
                        // If we get an error reading a line, log and skip it
                        if (lineError.message && lineError.message.indexOf('linked') > -1) {
                            log.audit('extractItems', 'Skipping line ' + i + ' - linked to bill: ' + lineError.message);
                            continue;
                        }
                        // For other errors, log and skip
                        log.error('extractItems', 'Error reading line ' + i + ': ' + lineError.message);
                    }
                }

                log.debug('extractItems', 'Extracted ' + items.length + ' item line(s)');
                return items;

            } catch (e) {
                // Check if this is a "linked transaction" error
                if (e.message && (e.message.indexOf('linked') > -1 || e.message.indexOf('account') > -1)) {
                    log.audit('extractItems', 'Cannot extract items - Item Receipt has linked transactions: ' + e.message);
                    return [];
                }

                log.error('extractItems', 'Error: ' + e.message);
                return [];
            }
        }

        /**
         * Helper: Fetches PO line quantities for items
         * @param {Number} poId - Purchase Order ID
         * @returns {Object} Map of itemId → quantity
         */
        function fetchPOQuantities(poId) {
            try {
                const poQuantities = {};

                log.debug('fetchPOQuantities', 'Fetching quantities from PO: ' + poId);

                const poRecord = record.load({
                    type: record.Type.PURCHASE_ORDER,
                    id: poId,
                    isDynamic: false
                });

                const lineCount = poRecord.getLineCount({ sublistId: 'item' });

                for (let i = 0; i < lineCount; i++) {
                    const itemId = poRecord.getSublistValue({
                        sublistId: 'item',
                        fieldId: 'item',
                        line: i
                    });

                    const quantity = poRecord.getSublistValue({
                        sublistId: 'item',
                        fieldId: 'quantity',
                        line: i
                    });

                    // Store the PO quantity for this item
                    // Note: If same item appears multiple times, this takes the last occurrence
                    // Could be enhanced to sum quantities or handle line-specific matching
                    poQuantities[itemId] = quantity;
                }

                log.debug('fetchPOQuantities', 'Fetched quantities for ' + Object.keys(poQuantities).length + ' item(s)');
                return poQuantities;

            } catch (e) {
                log.error('fetchPOQuantities', 'Error fetching PO quantities: ' + e.message);
                return {};
            }
        }

        /**
         * ENHANCED: Updates Items Sublist for Multi-Shipment
         * Strategy: Each shipment creates NEW item records (same item can appear multiple times)
         * - For CREATE: Create new item records for this shipment (or claim orphaned PO items)
         * - For UPDATE: Update existing items linked to this IR, create new ones if needed, remove stale ones
         * @param {Object} lcMasterRecord - LC Master record (dynamic mode)
         * @param {Number} irId - Item Receipt internal ID
         * @param {Array} irItems - Array of item objects from IR
         * @param {Object} irRecord - Item Receipt record for metadata
         */
        function updateItemsSublist(lcMasterRecord, irId, irItems, irRecord) {
            try {
                log.audit('updateItemsSublist', 'Multi-shipment sync for IR: ' + irId);

                const sublistId = CONFIG.SUBLISTS.ITEMS;
                const shipmentSeq = irRecord.getValue({ fieldId: CONFIG.ITEM_RECEIPT.SHIPMENT_SEQUENCE });
                const shipmentNo = shipmentSeq ? 'Shipment ' + shipmentSeq : 'Shipment 1';

                log.audit('updateItemsSublist', 'Shipment: ' + shipmentNo + ' | IR Items: ' + irItems.length);

                // STEP 0: Find orphaned items (items without IR reference) - first shipment can claim these
                const orphanedItems = findOrphanedItems(lcMasterRecord, sublistId);
                log.audit('updateItemsSublist', 'Found ' + orphanedItems.length + ' orphaned item(s) without IR reference');

                // STEP 1: Find existing LC Master Items that belong to THIS IR
                const existingItemsForThisIR = findItemsForIR(lcMasterRecord, irId, sublistId);
                log.audit('updateItemsSublist', 'Found ' + existingItemsForThisIR.length + ' existing item(s) for this IR');

                // STEP 2: Build maps for matching
                // Map of IR items: itemId → array of items with that ID
                const irItemsMap = {};
                irItems.forEach(function (item) {
                    if (!irItemsMap[item.item]) {
                        irItemsMap[item.item] = [];
                    }
                    irItemsMap[item.item].push(item);
                });

                // Map of existing LC items for this IR: itemId → array of {lineIndex, qty, ...}
                const lcItemsMap = {};
                existingItemsForThisIR.forEach(function (lcItem) {
                    if (!lcItemsMap[lcItem.itemId]) {
                        lcItemsMap[lcItem.itemId] = [];
                    }
                    lcItemsMap[lcItem.itemId].push(lcItem);
                });

                // Map of orphaned items: itemId → array of orphaned items
                const orphanedItemsMap = {};
                orphanedItems.forEach(function (orphanedItem) {
                    if (!orphanedItemsMap[orphanedItem.itemId]) {
                        orphanedItemsMap[orphanedItem.itemId] = [];
                    }
                    orphanedItemsMap[orphanedItem.itemId].push(orphanedItem);
                });

                let createdCount = 0;
                let updatedCount = 0;
                let claimedCount = 0;
                let removedCount = 0;

                // STEP 3: Process each item from IR
                Object.keys(irItemsMap).forEach(function (itemId) {
                    const irItemsForThisId = irItemsMap[itemId];
                    const lcItemsForThisId = lcItemsMap[itemId] || [];
                    const orphanedForThisId = orphanedItemsMap[itemId] || [];

                    log.debug('updateItemsSublist', 'Processing Item ' + itemId + ': IR has ' + irItemsForThisId.length + ', LC has ' + lcItemsForThisId.length + ', Orphaned: ' + orphanedForThisId.length);

                    // Match IR items to existing LC items (by quantity if possible)
                    irItemsForThisId.forEach(function (irItem) {
                        // Priority 1: Try to find matching LC item that already belongs to this IR
                        let matchedLCItem = null;
                        for (let i = 0; i < lcItemsForThisId.length; i++) {
                            if (!lcItemsForThisId[i].matched) {
                                matchedLCItem = lcItemsForThisId[i];
                                matchedLCItem.matched = true;
                                break;
                            }
                        }

                        if (matchedLCItem) {
                            // UPDATE existing record
                            updateItemLine(lcMasterRecord, sublistId, matchedLCItem.lineIndex, irItem, irId, shipmentNo);
                            updatedCount++;
                            log.audit('updateItemsSublist', 'Updated existing line ' + matchedLCItem.lineIndex + ' - Item: ' + itemId + ', Qty: ' + irItem.quantity);
                        } else {
                            // Priority 2: Try to claim an orphaned item (from initial PO population)
                            let orphanedItem = null;
                            for (let i = 0; i < orphanedForThisId.length; i++) {
                                if (!orphanedForThisId[i].matched) {
                                    orphanedItem = orphanedForThisId[i];
                                    orphanedItem.matched = true;
                                    break;
                                }
                            }

                            if (orphanedItem) {
                                // CLAIM orphaned item by updating it with IR reference
                                updateItemLine(lcMasterRecord, sublistId, orphanedItem.lineIndex, irItem, irId, shipmentNo);
                                claimedCount++;
                                log.audit('updateItemsSublist', 'Claimed orphaned line ' + orphanedItem.lineIndex + ' - Item: ' + itemId + ', Qty: ' + irItem.quantity + ', Shipment: ' + shipmentNo);
                            } else {
                                // Priority 3: CREATE new record
                                createItemLine(lcMasterRecord, sublistId, irItem, irId, shipmentNo);
                                createdCount++;
                                log.audit('updateItemsSublist', 'Created new line - Item: ' + itemId + ', Qty: ' + irItem.quantity + ', Shipment: ' + shipmentNo);
                            }
                        }
                    });
                });

                // STEP 4: Remove unmatched LC items (items that were in LC for this IR but not in current IR)
                // This handles the case where user removes items from IR
                Object.keys(lcItemsMap).forEach(function (itemId) {
                    lcItemsMap[itemId].forEach(function (lcItem) {
                        if (!lcItem.matched) {
                            // Remove this line (reverse order to avoid index issues handled later)
                            removeItemLine(lcMasterRecord, sublistId, lcItem.lineIndex);
                            removedCount++;
                            log.audit('updateItemsSublist', 'Removed stale line ' + lcItem.lineIndex + ' - Item: ' + itemId + ' (no longer in IR)');
                        }
                    });
                });

                log.audit('updateItemsSublist',
                    'Summary for IR ' + irId + ': ' +
                    'Created=' + createdCount +
                    ', Updated=' + updatedCount +
                    ', Claimed=' + claimedCount +
                    ', Removed=' + removedCount);

                // STEP 5: Check for unclaimed orphaned items and log warning
                const unclaimedOrphans = orphanedItems.filter(function (item) {
                    return !item.matched;
                });

                if (unclaimedOrphans.length > 0) {
                    const orphanedItemIds = unclaimedOrphans.map(function (item) {
                        return item.itemId;
                    }).join(', ');
                    log.error('updateItemsSublist',
                        'WARNING: ' + unclaimedOrphans.length + ' orphaned item(s) remain without IR reference after sync. ' +
                        'These items were likely populated from PO but do not match items in this IR. ' +
                        'Item IDs: ' + orphanedItemIds + '. ' +
                        'Consider creating additional IRs or manually cleaning up these items.');
                }

            } catch (e) {
                log.error('updateItemsSublist', 'Error: ' + e.message + '\n' + e.stack);
                throw e;
            }
        }

        /**
         * Helper: Find all LC Master Items that belong to a specific IR
         * @param {Object} lcMasterRecord - LC Master record
         * @param {Number} irId - Item Receipt ID
         * @param {String} sublistId - Sublist ID
         * @returns {Array} Array of {lineIndex, itemId, qty, ...}
         */
        function findItemsForIR(lcMasterRecord, irId, sublistId) {
            const items = [];
            const lineCount = lcMasterRecord.getLineCount({ sublistId: sublistId });

            for (let i = 0; i < lineCount; i++) {
                const existingIRRef = lcMasterRecord.getSublistValue({
                    sublistId: sublistId,
                    fieldId: CONFIG.ITEMS_FIELDS.ITEM_RECEIPT_REF,
                    line: i
                });

                if (existingIRRef == irId) {
                    const itemId = lcMasterRecord.getSublistValue({
                        sublistId: sublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.ITEM,
                        line: i
                    });

                    const qtyReceived = parseFloat(lcMasterRecord.getSublistValue({
                        sublistId: sublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.QTY_RECEIVED,
                        line: i
                    })) || 0;

                    items.push({
                        lineIndex: i,
                        itemId: itemId,
                        qtyReceived: qtyReceived,
                        matched: false
                    });
                }
            }

            return items;
        }

        /**
         * Helper: Find orphaned items (items without IR reference)
         * These are typically from initial PO population before any IRs were created
         * @param {Object} lcMasterRecord - LC Master record
         * @param {String} sublistId - Sublist ID
         * @returns {Array} Array of {lineIndex, itemId, ...}
         */
        function findOrphanedItems(lcMasterRecord, sublistId) {
            const orphanedItems = [];
            const lineCount = lcMasterRecord.getLineCount({ sublistId: sublistId });

            for (let i = 0; i < lineCount; i++) {
                const existingIRRef = lcMasterRecord.getSublistValue({
                    sublistId: sublistId,
                    fieldId: CONFIG.ITEMS_FIELDS.ITEM_RECEIPT_REF,
                    line: i
                });

                // Item has no IR reference - it's orphaned
                if (!existingIRRef) {
                    const itemId = lcMasterRecord.getSublistValue({
                        sublistId: sublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.ITEM,
                        line: i
                    });

                    orphanedItems.push({
                        lineIndex: i,
                        itemId: itemId,
                        matched: false
                    });
                }
            }

            return orphanedItems;
        }

        /**
         * Helper: Find orphaned costs (costs without IR reference)
         * These are typically from initial population before any IRs were created
         * @param {Object} lcMasterRecord - LC Master record
         * @param {String} sublistId - Sublist ID (landed cost sublist)
         * @returns {Array} Array of {lineIndex, category, amount, ...}
         */
        function findOrphanedCosts(lcMasterRecord, sublistId) {
            const orphanedCosts = [];
            const lineCount = lcMasterRecord.getLineCount({ sublistId: sublistId });

            for (let i = 0; i < lineCount; i++) {
                const existingIRRef = lcMasterRecord.getSublistValue({
                    sublistId: sublistId,
                    fieldId: CONFIG.LANDED_COST_FIELDS.ITEM_RECEIPT_REF,
                    line: i
                });

                // Cost has no IR reference - it's orphaned (available to be claimed)
                if (!existingIRRef) {
                    const category = lcMasterRecord.getSublistValue({
                        sublistId: sublistId,
                        fieldId: CONFIG.LANDED_COST_FIELDS.COST_CATEGORY,
                        line: i
                    });

                    const amount = lcMasterRecord.getSublistValue({
                        sublistId: sublistId,
                        fieldId: CONFIG.LANDED_COST_FIELDS.AMOUNT,
                        line: i
                    });

                    orphanedCosts.push({
                        lineIndex: i,
                        category: category,
                        amount: amount,
                        matched: false
                    });
                }
            }

            return orphanedCosts;
        }

        /**
         * Helper: Set common cost fields on current line (amount, currency, exchange rate, date, shipment)
         * Reduces duplication across update/claim/create operations
         * @param {Object} lcMasterRecord - LC Master record
         * @param {String} sublistId - Sublist ID
         * @param {Object} costData - Cost data object {amount, currency, exchangeRate, date}
         * @param {String} shipmentNo - Shipment number
         *
         * MODIFIED: Only sets SHIPMENT_NO and ITEM_RECEIPT_REF now
         * Amount, Currency, Exchange Rate, and Effective Date are preserved from original Vendor Bill
         */
        function setCostFieldsOnLine(lcMasterRecord, sublistId, costData, shipmentNo) {
            // COMMENTED OUT: Set amount
            // User requirement: Preserve original amount from Vendor Bill (don't overwrite with IR amount)
            // lcMasterRecord.setCurrentSublistValue({
            //     sublistId: sublistId,
            //     fieldId: CONFIG.LANDED_COST_FIELDS.AMOUNT,
            //     value: costData.amount || 0
            // });

            // COMMENTED OUT: Set currency (if available)
            // User requirement: Preserve original currency from Vendor Bill (e.g., Taka/BDT, don't change to Dollar/USD)
            // if (costData.currency) {
            //     lcMasterRecord.setCurrentSublistValue({
            //         sublistId: sublistId,
            //         fieldId: CONFIG.LANDED_COST_FIELDS.CURRENCY,
            //         value: costData.currency
            //     });
            // }

            // COMMENTED OUT: Set exchange rate (if available)
            // User requirement: Preserve original exchange rate from Vendor Bill
            // if (costData.exchangeRate) {
            //     lcMasterRecord.setCurrentSublistValue({
            //         sublistId: sublistId,
            //         fieldId: CONFIG.LANDED_COST_FIELDS.EXCHANGE_RATE,
            //         value: costData.exchangeRate
            //     });
            // }

            // COMMENTED OUT: Set effective date (if available)
            // User requirement: Preserve original date from Vendor Bill
            // if (costData.date) {
            //     lcMasterRecord.setCurrentSublistValue({
            //         sublistId: sublistId,
            //         fieldId: CONFIG.LANDED_COST_FIELDS.EFFECTIVE_DATE,
            //         value: costData.date
            //     });
            // }

            // ACTIVE: Set shipment number
            // This is the main purpose now - tag costs to shipments without modifying bill data
            lcMasterRecord.setCurrentSublistValue({
                sublistId: sublistId,
                fieldId: CONFIG.LANDED_COST_FIELDS.SHIPMENT_NO,
                value: shipmentNo
            });
        }

        /**
         * Helper: Try to set transaction reference field (optional, may not accept Item Receipt type)
         * @param {Object} lcMasterRecord - LC Master record
         * @param {String} sublistId - Sublist ID
         * @param {Number} irId - Item Receipt ID
         */
        function trySetTransactionReference(lcMasterRecord, sublistId, irId) {
            // NOTE: custrecord_lc_cost_source_tran may be configured to only accept PO/VB
            // We track IR separately in custrecord_lc_cost_item_receipt_ref, so this is optional
            try {
                lcMasterRecord.setCurrentSublistValue({
                    sublistId: sublistId,
                    fieldId: CONFIG.LANDED_COST_FIELDS.TRANSACTION_NUMBER,
                    value: irId
                });
            } catch (tranRefError) {
                // Skip silently if field doesn't accept Item Receipt type
            }
        }

        /**
         * Helper: Calculate cumulative received quantity for an item across ALL shipments
         * Used for qty_remaining calculation: Expected - Total Received across all shipments
         * @param {Object} lcMasterRecord - LC Master record
         * @param {String} sublistId - Sublist ID
         * @param {Number} itemId - Item internal ID
         * @param {Number} currentLineIndex - Current line index (to exclude from calculation)
         * @returns {Number} Total quantity received across all shipments for this item
         */
        function getCumulativeReceivedQty(lcMasterRecord, sublistId, itemId, currentLineIndex) {
            let totalReceived = 0;
            const lineCount = lcMasterRecord.getLineCount({ sublistId: sublistId });

            for (let i = 0; i < lineCount; i++) {
                // Skip current line (we'll add current qty separately)
                if (i === currentLineIndex) {
                    continue;
                }

                const lineItemId = lcMasterRecord.getSublistValue({
                    sublistId: sublistId,
                    fieldId: CONFIG.ITEMS_FIELDS.ITEM,
                    line: i
                });

                // Only sum quantities for the same item
                if (lineItemId == itemId) {
                    const qtyReceived = parseFloat(lcMasterRecord.getSublistValue({
                        sublistId: sublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.QTY_RECEIVED,
                        line: i
                    })) || 0;

                    totalReceived += qtyReceived;
                }
            }

            return totalReceived;
        }

        /**
         * DEPRECATED: DO NOT USE - This function causes incorrect behavior
         *
         * ISSUE: Recalculating qty_remaining for all lines when one IR is processed causes
         * incorrect values. Each Item Receipt should only modify its own lines, not lines
         * from other Item Receipts.
         *
         * CORRECT BEHAVIOR: Quantity remaining should be calculated only when a line is
         * created/updated for that specific Item Receipt, based on the cumulative quantity
         * received UP TO that point. Once set, it should not be recalculated when other
         * Item Receipts are processed.
         *
         * This function is kept for reference only and should NOT be called.
         *
         * @param {Object} lcMasterRecord - LC Master record
         * @param {String} sublistId - Sublist ID
         * @param {Array} itemIds - Array of item internal IDs to recalculate
         * @returns {Number} Count of lines updated
         */
        function recalculateRemainingForItems(lcMasterRecord, sublistId, itemIds) {
            let updatedCount = 0;
            const lineCount = lcMasterRecord.getLineCount({ sublistId: sublistId });

            // Create a set for faster lookup
            const itemIdSet = {};
            itemIds.forEach(function (id) {
                itemIdSet[id] = true;
            });

            for (let i = 0; i < lineCount; i++) {
                const lineItemId = lcMasterRecord.getSublistValue({
                    sublistId: sublistId,
                    fieldId: CONFIG.ITEMS_FIELDS.ITEM,
                    line: i
                });

                // Only process lines for the affected items
                if (itemIdSet[lineItemId]) {
                    const qtyExpected = parseFloat(lcMasterRecord.getSublistValue({
                        sublistId: sublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.QTY_EXPECTED,
                        line: i
                    })) || 0;

                    const qtyReceived = parseFloat(lcMasterRecord.getSublistValue({
                        sublistId: sublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.QTY_RECEIVED,
                        line: i
                    })) || 0;

                    // Get cumulative from other shipments (excluding this line)
                    const cumulativeOtherShipments = getCumulativeReceivedQty(lcMasterRecord, sublistId, lineItemId, i);

                    // Calculate remaining: Expected - (Other shipments + This line)
                    const qtyRemaining = Math.max(0, qtyExpected - cumulativeOtherShipments - qtyReceived);

                    // Update the line
                    lcMasterRecord.selectLine({
                        sublistId: sublistId,
                        line: i
                    });

                    lcMasterRecord.setCurrentSublistValue({
                        sublistId: sublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.QTY_REMAINING,
                        value: qtyRemaining
                    });

                    lcMasterRecord.commitLine({ sublistId: sublistId });

                    updatedCount++;
                    log.debug('recalculateRemainingForItems',
                        'Line ' + i + ': Item=' + lineItemId +
                        ', Expected=' + qtyExpected +
                        ', Received=' + qtyReceived +
                        ', Cumulative Other=' + cumulativeOtherShipments +
                        ', Remaining=' + qtyRemaining);
                }
            }

            return updatedCount;
        }

        /**
         * ENHANCED: Update an existing item line with location and qty remaining
         * @param {Object} lcMasterRecord - LC Master record
         * @param {String} sublistId - Sublist ID
         * @param {Number} lineIndex - Line index to update
         * @param {Object} irItem - IR item data {item, quantity, rate, location, poQuantity}
         * @param {Number} irId - Item Receipt ID
         * @param {String} shipmentNo - Shipment number
         */
        function updateItemLine(lcMasterRecord, sublistId, lineIndex, irItem, irId, shipmentNo) {
            lcMasterRecord.selectLine({
                sublistId: sublistId,
                line: lineIndex
            });

            // Update description
            if (irItem.description) {
                lcMasterRecord.setCurrentSublistValue({
                    sublistId: sublistId,
                    fieldId: CONFIG.ITEMS_FIELDS.DESCRIPTION,
                    value: irItem.description
                });
            }

            // Update units type
            if (irItem.units) {
                lcMasterRecord.setCurrentSublistValue({
                    sublistId: sublistId,
                    fieldId: CONFIG.ITEMS_FIELDS.UNITS_TYPE,
                    value: irItem.units
                });
            }

            // Update quantity received
            lcMasterRecord.setCurrentSublistValue({
                sublistId: sublistId,
                fieldId: CONFIG.ITEMS_FIELDS.QTY_RECEIVED,
                value: irItem.quantity
            });

            // Calculate qty remaining: Expected - (Cumulative from other shipments + Current qty)
            const qtyExpected = irItem.poQuantity || irItem.quantity;
            const cumulativeOtherShipments = getCumulativeReceivedQty(lcMasterRecord, sublistId, irItem.item, lineIndex);
            const currentQty = parseFloat(irItem.quantity) || 0;
            const qtyRemaining = Math.max(0, qtyExpected - cumulativeOtherShipments - currentQty);

            lcMasterRecord.setCurrentSublistValue({
                sublistId: sublistId,
                fieldId: CONFIG.ITEMS_FIELDS.QTY_REMAINING,
                value: qtyRemaining
            });

            // Update location
            if (irItem.location) {
                lcMasterRecord.setCurrentSublistValue({
                    sublistId: sublistId,
                    fieldId: CONFIG.ITEMS_FIELDS.RECEIVING_LOCATION,
                    value: irItem.location
                });
            }

            // Update rate (in case it changed)
            lcMasterRecord.setCurrentSublistValue({
                sublistId: sublistId,
                fieldId: CONFIG.ITEMS_FIELDS.PO_RATE,
                value: irItem.rate
            });

            // Update currency
            if (irItem.currency) {
                lcMasterRecord.setCurrentSublistValue({
                    sublistId: sublistId,
                    fieldId: CONFIG.ITEMS_FIELDS.CURRENCY,
                    value: irItem.currency
                });
            }

            // Update exchange rate
            if (irItem.exchangeRate) {
                lcMasterRecord.setCurrentSublistValue({
                    sublistId: sublistId,
                    fieldId: CONFIG.ITEMS_FIELDS.EXCHANGE_RATE,
                    value: irItem.exchangeRate
                });
            }

            // Ensure IR reference and shipment are set
            lcMasterRecord.setCurrentSublistValue({
                sublistId: sublistId,
                fieldId: CONFIG.ITEMS_FIELDS.ITEM_RECEIPT_REF,
                value: irId
            });

            lcMasterRecord.setCurrentSublistValue({
                sublistId: sublistId,
                fieldId: CONFIG.ITEMS_FIELDS.SHIPMENT_NO,
                value: shipmentNo
            });

            lcMasterRecord.commitLine({ sublistId: sublistId });
        }

        /**
         * ENHANCED: Create a new item line with location and qty remaining
         * Fetches qty_expected from PO (not from IR) and calculates remaining across all shipments
         * @param {Object} lcMasterRecord - LC Master record
         * @param {String} sublistId - Sublist ID
         * @param {Object} irItem - IR item data {item, quantity, rate, location, poQuantity}
         * @param {Number} irId - Item Receipt ID
         * @param {String} shipmentNo - Shipment number
         */
        function createItemLine(lcMasterRecord, sublistId, irItem, irId, shipmentNo) {
            lcMasterRecord.selectNewLine({ sublistId: sublistId });

            // Set item
            lcMasterRecord.setCurrentSublistValue({
                sublistId: sublistId,
                fieldId: CONFIG.ITEMS_FIELDS.ITEM,
                value: irItem.item
            });

            // Set description
            if (irItem.description) {
                lcMasterRecord.setCurrentSublistValue({
                    sublistId: sublistId,
                    fieldId: CONFIG.ITEMS_FIELDS.DESCRIPTION,
                    value: irItem.description
                });
            }

            // Set units type
            if (irItem.units) {
                lcMasterRecord.setCurrentSublistValue({
                    sublistId: sublistId,
                    fieldId: CONFIG.ITEMS_FIELDS.UNITS_TYPE,
                    value: irItem.units
                });
            }

            // Set quantity received
            lcMasterRecord.setCurrentSublistValue({
                sublistId: sublistId,
                fieldId: CONFIG.ITEMS_FIELDS.QTY_RECEIVED,
                value: irItem.quantity
            });

            // Set quantity expected from PO (not IR quantity)
            const qtyExpected = irItem.poQuantity || irItem.quantity;
            lcMasterRecord.setCurrentSublistValue({
                sublistId: sublistId,
                fieldId: CONFIG.ITEMS_FIELDS.QTY_EXPECTED,
                value: qtyExpected
            });

            // Calculate qty remaining: Expected - (Cumulative from other shipments + Current qty)
            // Pass -1 for lineIndex since this is a new line (doesn't exist yet)
            const cumulativeOtherShipments = getCumulativeReceivedQty(lcMasterRecord, sublistId, irItem.item, -1);
            const currentQty = parseFloat(irItem.quantity) || 0;
            const qtyRemaining = Math.max(0, qtyExpected - cumulativeOtherShipments - currentQty);

            lcMasterRecord.setCurrentSublistValue({
                sublistId: sublistId,
                fieldId: CONFIG.ITEMS_FIELDS.QTY_REMAINING,
                value: qtyRemaining
            });

            // Set receiving location
            if (irItem.location) {
                lcMasterRecord.setCurrentSublistValue({
                    sublistId: sublistId,
                    fieldId: CONFIG.ITEMS_FIELDS.RECEIVING_LOCATION,
                    value: irItem.location
                });
            }

            // Set PO rate
            lcMasterRecord.setCurrentSublistValue({
                sublistId: sublistId,
                fieldId: CONFIG.ITEMS_FIELDS.PO_RATE,
                value: irItem.rate
            });

            // Set currency
            if (irItem.currency) {
                lcMasterRecord.setCurrentSublistValue({
                    sublistId: sublistId,
                    fieldId: CONFIG.ITEMS_FIELDS.CURRENCY,
                    value: irItem.currency
                });
            }

            // Set exchange rate
            if (irItem.exchangeRate) {
                lcMasterRecord.setCurrentSublistValue({
                    sublistId: sublistId,
                    fieldId: CONFIG.ITEMS_FIELDS.EXCHANGE_RATE,
                    value: irItem.exchangeRate
                });
            }

            // Set IR reference
            lcMasterRecord.setCurrentSublistValue({
                sublistId: sublistId,
                fieldId: CONFIG.ITEMS_FIELDS.ITEM_RECEIPT_REF,
                value: irId
            });

            // Set shipment number
            lcMasterRecord.setCurrentSublistValue({
                sublistId: sublistId,
                fieldId: CONFIG.ITEMS_FIELDS.SHIPMENT_NO,
                value: shipmentNo
            });

            lcMasterRecord.commitLine({ sublistId: sublistId });
        }

        /**
         * Helper: Mark a line for removal (will be handled in batch)
         * Note: We store removal indices and process in reverse order after all updates
         * @param {Object} lcMasterRecord - LC Master record
         * @param {String} sublistId - Sublist ID
         * @param {Number} lineIndex - Line index to remove
         */
        function removeItemLine(lcMasterRecord, sublistId, lineIndex) {
            // Store for later batch removal
            if (!lcMasterRecord._itemLinesToRemove) {
                lcMasterRecord._itemLinesToRemove = [];
            }
            lcMasterRecord._itemLinesToRemove.push(lineIndex);
        }

        /**
         * Helper: Execute batch removal of marked lines
         * Removes lines in reverse order to avoid index shifting issues
         * @param {Object} lcMasterRecord - LC Master record
         * @param {String} sublistId - Sublist ID
         */
        function executeBatchRemoval(lcMasterRecord, sublistId) {
            try {
                if (!lcMasterRecord._itemLinesToRemove || lcMasterRecord._itemLinesToRemove.length === 0) {
                    return; // Nothing to remove
                }

                // Sort in descending order (highest index first)
                const indicesToRemove = lcMasterRecord._itemLinesToRemove.sort(function (a, b) {
                    return b - a;
                });

                log.audit('executeBatchRemoval', 'Removing ' + indicesToRemove.length + ' item line(s)');

                // Remove lines in reverse order
                indicesToRemove.forEach(function (lineIndex) {
                    try {
                        lcMasterRecord.removeLine({
                            sublistId: sublistId,
                            line: lineIndex
                        });
                        log.debug('executeBatchRemoval', 'Removed line ' + lineIndex);
                    } catch (removeError) {
                        log.error('executeBatchRemoval', 'Failed to remove line ' + lineIndex + ': ' + removeError.message);
                    }
                });

                // Clear the removal queue
                lcMasterRecord._itemLinesToRemove = [];

            } catch (e) {
                log.error('executeBatchRemoval', 'Error: ' + e.message);
            }
        }

        /**
         * Updates Landed Cost Sublist - ENHANCED with smart matching, orphaned cost claiming, and update logic
         *
         * This function syncs IR landed costs to LC Master using a priority-based approach:
         * - STEP 0: Find orphaned costs (costs without IR refs) - can be claimed
         * - STEP 1: Find existing LC Master costs for this IR (costs with IR refs)
         * - STEP 2: Match IR costs with existing costs and UPDATE them
         * - STEP 3: For unmatched IR costs, try to CLAIM orphaned costs
         * - STEP 4: REMOVE unmatched existing costs (costs removed from IR)
         * - STEP 5: ADD remaining new costs that couldn't be matched or claimed
         *
         * Benefits:
         * - Prevents duplicate costs on CREATE by claiming orphaned costs
         * - Preserves manually-entered LC Master costs (they don't have Source=1 or IR ref)
         * - Updates costs in place instead of removing and recreating
         * - More efficient and maintains audit trail
         *
         * @param {Object} lcMasterRecord - LC Master record (dynamic mode)
         * @param {Number} irId - Item Receipt internal ID
         * @param {Array} irCosts - Array of cost objects from IR
         * @param {Object} irRecord - Item Receipt record (for shipment info)
         */
        function updateLandedCostsSublist(lcMasterRecord, irId, irCosts, irRecord) {
            try {
                const sublistId = CONFIG.SUBLISTS.LANDED_COST;
                const lineCount = lcMasterRecord.getLineCount({ sublistId: sublistId });
                const shipmentSeq = irRecord.getValue({ fieldId: CONFIG.ITEM_RECEIPT.SHIPMENT_SEQUENCE });
                const shipmentNo = shipmentSeq ? 'Shipment ' + shipmentSeq : 'Shipment 1';

                log.audit('updateLandedCostsSublist', 'Syncing ' + irCosts.length + ' cost(s) for IR ' + irId + ' (' + shipmentNo + ') to LC Master (' + lineCount + ' existing)');

                // STEP 0: Find orphaned costs (costs without IR reference) - can be claimed
                const orphanedCosts = findOrphanedCosts(lcMasterRecord, sublistId);

                // STEP 1: Find existing LC Master costs for this IR (costs with IR refs)
                const existingCosts = [];
                for (let i = 0; i < lineCount; i++) {
                    const lineIRRef = lcMasterRecord.getSublistValue({
                        sublistId: sublistId,
                        fieldId: CONFIG.LANDED_COST_FIELDS.ITEM_RECEIPT_REF,
                        line: i
                    });

                    // Only process costs that belong to THIS IR
                    if (lineIRRef == irId) {
                        const category = lcMasterRecord.getSublistValue({
                            sublistId: sublistId,
                            fieldId: CONFIG.LANDED_COST_FIELDS.COST_CATEGORY,
                            line: i
                        });

                        existingCosts.push({
                            lineIndex: i,
                            category: category,
                            matched: false
                        });
                    }
                }

                // Build maps for easier matching
                // Map of orphaned costs: category → array of orphaned costs
                const orphanedCostsMap = {};
                orphanedCosts.forEach(function (orphanedCost) {
                    if (!orphanedCostsMap[orphanedCost.category]) {
                        orphanedCostsMap[orphanedCost.category] = [];
                    }
                    orphanedCostsMap[orphanedCost.category].push(orphanedCost);
                });

                let updatedCount = 0;
                let claimedCount = 0;
                let removedCount = 0;
                const costsToAdd = [];

                // STEP 2 & 3: Process each IR cost - try to UPDATE existing or CLAIM orphaned
                irCosts.forEach(function (irCost) {
                    let matchFound = false;

                    // Priority 1: Try to find matching existing cost (same category, already linked to this IR)
                    for (let i = 0; i < existingCosts.length; i++) {
                        if (!existingCosts[i].matched && existingCosts[i].category == irCost.landedCostCategory) {
                            // Match found - UPDATE this cost
                            matchFound = true;
                            existingCosts[i].matched = true;

                            lcMasterRecord.selectLine({
                                sublistId: sublistId,
                                line: existingCosts[i].lineIndex
                            });

                            // Update cost source based on IR's landedcostsource field
                            const costSourceValue = (irCost.landedCostSource === 'OTHTRAN') ? '2' : '1';
                            lcMasterRecord.setCurrentSublistValue({
                                sublistId: sublistId,
                                fieldId: CONFIG.LANDED_COST_FIELDS.COST_SOURCE,
                                value: costSourceValue
                            });

                            // Update all cost fields using helper
                            setCostFieldsOnLine(lcMasterRecord, sublistId, irCost, shipmentNo);

                            lcMasterRecord.commitLine({ sublistId: sublistId });
                            updatedCount++;
                            break;
                        }
                    }

                    // Priority 2: If no existing match, try to CLAIM an orphaned cost (same category)
                    if (!matchFound) {
                        const orphanedForCategory = orphanedCostsMap[irCost.landedCostCategory] || [];
                        let orphanedCost = null;

                        for (let i = 0; i < orphanedForCategory.length; i++) {
                            if (!orphanedForCategory[i].matched) {
                                orphanedCost = orphanedForCategory[i];
                                orphanedCost.matched = true;
                                break;
                            }
                        }

                        if (orphanedCost) {
                            // CLAIM orphaned cost by setting IR reference and updating values
                            matchFound = true;

                            lcMasterRecord.selectLine({
                                sublistId: sublistId,
                                line: orphanedCost.lineIndex
                            });

                            // Set IR reference to claim this cost
                            lcMasterRecord.setCurrentSublistValue({
                                sublistId: sublistId,
                                fieldId: CONFIG.LANDED_COST_FIELDS.ITEM_RECEIPT_REF,
                                value: irId
                            });

                            // Set cost source based on IR's landedcostsource field
                            // If landedcostsource = 'OTHTRAN', set to '2' (Vendor Bill/Other Transaction)
                            // Otherwise (MANUAL or null), set to '1' (Item Receipt)
                            const costSourceValue = (irCost.landedCostSource === 'OTHTRAN') ? '2' : '1';
                            lcMasterRecord.setCurrentSublistValue({
                                sublistId: sublistId,
                                fieldId: CONFIG.LANDED_COST_FIELDS.COST_SOURCE,
                                value: costSourceValue
                            });

                            // Try to set transaction reference (optional)
                            trySetTransactionReference(lcMasterRecord, sublistId, irId);

                            // Update all cost fields using helper
                            setCostFieldsOnLine(lcMasterRecord, sublistId, irCost, shipmentNo);

                            lcMasterRecord.commitLine({ sublistId: sublistId });
                            claimedCount++;
                        }
                    }

                    // Priority 3: If no match or claim, mark for addition
                    if (!matchFound) {
                        costsToAdd.push(irCost);
                    }
                });

                // STEP 4: Remove unmatched existing costs (costs that were removed from IR)
                for (let i = existingCosts.length - 1; i >= 0; i--) {
                    if (!existingCosts[i].matched) {
                        lcMasterRecord.removeLine({
                            sublistId: sublistId,
                            line: existingCosts[i].lineIndex
                        });
                        removedCount++;
                    }
                }

                // STEP 5: Add new costs from IR that couldn't be matched or claimed
                costsToAdd.forEach(function (cost, index) {
                    lcMasterRecord.selectNewLine({ sublistId: sublistId });

                    // Set cost source based on IR's landedcostsource field
                    // If landedcostsource = 'OTHTRAN', set to '2' (Vendor Bill/Other Transaction)
                    // Otherwise (MANUAL or null), set to '1' (Item Receipt)
                    const costSourceValue = (cost.landedCostSource === 'OTHTRAN') ? '2' : '1';
                    lcMasterRecord.setCurrentSublistValue({
                        sublistId: sublistId,
                        fieldId: CONFIG.LANDED_COST_FIELDS.COST_SOURCE,
                        value: costSourceValue // 1 = Item Receipt, 2 = Vendor Bill/Other Transaction
                    });

                    // Try to set transaction reference (optional)
                    trySetTransactionReference(lcMasterRecord, sublistId, cost.irId);

                    // Set Item Receipt reference
                    lcMasterRecord.setCurrentSublistValue({
                        sublistId: sublistId,
                        fieldId: CONFIG.LANDED_COST_FIELDS.ITEM_RECEIPT_REF,
                        value: cost.irId
                    });

                    // Set cost category
                    if (cost.landedCostCategory) {
                        lcMasterRecord.setCurrentSublistValue({
                            sublistId: sublistId,
                            fieldId: CONFIG.LANDED_COST_FIELDS.COST_CATEGORY,
                            value: cost.landedCostCategory
                        });
                    }

                    // Set all cost fields using helper
                    setCostFieldsOnLine(lcMasterRecord, sublistId, cost, shipmentNo);

                    lcMasterRecord.commitLine({ sublistId: sublistId });
                });

                log.audit('updateLandedCostsSublist',
                    'Summary for IR ' + irId + ': ' +
                    'Updated=' + updatedCount +
                    ', Claimed=' + claimedCount +
                    ', Removed=' + removedCount +
                    ', Added NEW=' + costsToAdd.length);

                // STEP 6: Check for unclaimed orphaned costs and log warning
                const unclaimedOrphans = orphanedCosts.filter(function (cost) {
                    return !cost.matched;
                });

                if (unclaimedOrphans.length > 0) {
                    const orphanedCategories = unclaimedOrphans.map(function (cost) {
                        return cost.category;
                    }).join(', ');
                    log.error('updateLandedCostsSublist',
                        'WARNING: ' + unclaimedOrphans.length + ' orphaned cost(s) remain without IR reference after sync. ' +
                        'These costs were likely populated initially but do not match costs in this IR. ' +
                        'Categories: ' + orphanedCategories + '. ' +
                        'Consider creating additional IRs or manually cleaning up these costs.');
                }

            } catch (e) {
                log.error('updateLandedCostsSublist', 'Error: ' + e.message + '\n' + e.stack);
                throw e;
            }
        }

        /**
         * Extracts landed costs from Item Receipt (BOTH Expense tab AND Landed Cost tab)
         * @param {Object} irRecord - Item Receipt record
         * @returns {Array} Array of cost objects
         */
        function extractLandedCosts(irRecord) {
            try {
                const costs = [];
                const currency = irRecord.getValue({ fieldId: 'currency' });
                const exchangeRate = irRecord.getValue({ fieldId: 'exchangerate' });
                const tranDate = irRecord.getValue({ fieldId: 'trandate' });
                const shipmentSeq = irRecord.getValue({ fieldId: CONFIG.ITEM_RECEIPT.SHIPMENT_SEQUENCE });
                const irId = irRecord.id;

                // PART 1: Extract from Expense tab (sublist)
                const expenseCount = irRecord.getLineCount({ sublistId: 'expense' });
                log.debug('extractLandedCosts', 'Processing ' + expenseCount + ' expense line(s)');

                for (let i = 0; i < expenseCount; i++) {
                    try {
                        const landedCostCategory = irRecord.getSublistValue({
                            sublistId: 'expense',
                            fieldId: 'landedcostcategory',
                            line: i
                        });

                        // Only include lines with landed cost category
                        if (landedCostCategory) {
                            const category = irRecord.getSublistValue({
                                sublistId: 'expense',
                                fieldId: 'category',
                                line: i
                            });

                            const amount = irRecord.getSublistValue({
                                sublistId: 'expense',
                                fieldId: 'amount',
                                line: i
                            });

                            // Note: Expense tab doesn't have landedcostsource field
                            // Source determination is based on Landed Cost tab fields only
                            costs.push({
                                irId: irId,
                                category: category,
                                landedCostCategory: landedCostCategory,
                                amount: amount,
                                currency: currency,
                                exchangeRate: exchangeRate,
                                date: tranDate,
                                shipmentNo: shipmentSeq ? 'Shipment ' + shipmentSeq : null,
                                source: 'expense_tab',
                                landedCostSource: null // Expense tab doesn't have source field
                            });

                            log.debug('extractLandedCosts', 'Expense Line ' + i + ': Category=' + landedCostCategory + ', Amount=' + amount);
                        }
                    } catch (lineError) {
                        // If we get an error reading a line (linked to bill), log and skip it
                        if (lineError.message && lineError.message.indexOf('linked') > -1) {
                            log.audit('extractLandedCosts',
                                'Skipping expense line ' + i + ' - linked to bill: ' + lineError.message);
                            continue;
                        }
                        // For other errors, log and skip
                        log.error('extractLandedCosts', 'Error reading expense line ' + i + ': ' + lineError.message);
                    }
                }

                // PART 2: Extract from Landed Cost tab (header fields)
                // NetSuite has fields like landedcostamount1-20
                // IMPORTANT: The field suffix (e.g., "4" in landedcostamount4) IS the category ID itself!
                // There is NO separate landedcostcategory4 field - NetSuite uses the index as the category
                log.debug('extractLandedCosts', 'Checking Landed Cost tab fields (landedcostamount1-20)');

                for (let i = 1; i <= 20; i++) {
                    try {
                        const amountFieldId = 'landedcostamount' + i;
                        const amount = irRecord.getValue({ fieldId: amountFieldId });

                        // Only include if amount is present and non-zero
                        if (amount && parseFloat(amount) !== 0) {
                            // The category IS the field suffix itself!
                            // landedcostamount4 = 25.00 means Category 4 with amount 25.00
                            const landedCostCategory = i.toString();

                            // Read landedcostsource field (e.g., landedcostsource4)
                            // Values: 'MANUAL' or 'OTHTRAN'
                            let landedCostSource = null;
                            try {
                                const sourceFieldId = 'landedcostsource' + i;
                                landedCostSource = irRecord.getValue({ fieldId: sourceFieldId });
                            } catch (sourceError) {
                                // Field may not exist or not readable
                                log.debug('extractLandedCosts', 'Could not read landedcostsource' + i);
                            }

                            costs.push({
                                irId: irId,
                                category: null, // Landed Cost tab doesn't have a separate expense category
                                landedCostCategory: landedCostCategory, // Use the field index as category
                                amount: amount,
                                currency: currency,
                                exchangeRate: exchangeRate,
                                date: tranDate,
                                shipmentNo: shipmentSeq ? 'Shipment ' + shipmentSeq : null,
                                source: 'landedcost_tab',
                                landedCostSource: landedCostSource // 'MANUAL', 'OTHTRAN', or null
                            });

                            log.debug('extractLandedCosts', 'Added LC Tab cost - Field ' + i + ' (Category=' + landedCostCategory + ', Amount=' + amount + ', Source=' + landedCostSource + ')');
                        }
                    } catch (fieldError) {
                        // If field doesn't exist or error reading, skip silently
                        // (not all NetSuite accounts have all 20 fields)
                    }
                }

                log.audit('extractLandedCosts', 'Extracted ' + costs.length + ' landed cost line(s) total' +
                    (costs.length > 0 ? ' - Categories: ' + costs.map(function (c) { return c.landedCostCategory + '=' + c.amount + '(' + c.source + ')'; }).join(', ') : ''));
                return costs;

            } catch (e) {
                // Check if this is a "linked transaction" error
                if (e.message && (e.message.indexOf('linked') > -1 || e.message.indexOf('account') > -1)) {
                    log.audit('extractLandedCosts',
                        'Cannot extract costs - Item Receipt has linked transactions: ' + e.message);
                    return [];
                }

                log.error('extractLandedCosts', 'Error: ' + e.message);
                return [];
            }
        }

        // ===========================
        // COST CALCULATION FUNCTIONS (Server-Side)
        // ===========================

        /**
         * Recalculates total landed cost on LC Master
         * @param {Object} lcMasterRecord - LC Master record (dynamic mode)
         */
        function recalculateTotalLandedCost(lcMasterRecord) {
            try {
                log.debug('recalculateTotalLandedCost', 'Calculating total landed cost');

                const sublistId = CONFIG.SUBLISTS.LANDED_COST;
                const lineCount = lcMasterRecord.getLineCount({ sublistId: sublistId });
                let totalLandedCost = 0;

                for (let i = 0; i < lineCount; i++) {
                    const amount = lcMasterRecord.getSublistValue({
                        sublistId: sublistId,
                        fieldId: CONFIG.LANDED_COST_FIELDS.AMOUNT,
                        line: i
                    });

                    totalLandedCost += parseFloat(amount) || 0;
                }

                log.debug('recalculateTotalLandedCost', 'Total: ' + totalLandedCost + ' from ' + lineCount + ' line(s)');

                lcMasterRecord.setValue({
                    fieldId: CONFIG.LC_MASTER_FIELDS.TOTAL_LANDED_COST,
                    value: totalLandedCost
                });

                // Calculate and set FINAL_AMOUNT = PO_VALUE + TOTAL_LANDED_COST
                const poValue = lcMasterRecord.getValue({
                    fieldId: CONFIG.LC_MASTER_FIELDS.PO_VALUE
                });
                const finalAmount = (parseFloat(poValue) || 0) + totalLandedCost;

                lcMasterRecord.setValue({
                    fieldId: CONFIG.LC_MASTER_FIELDS.FINAL_AMOUNT,
                    value: finalAmount
                });

                log.debug('recalculateTotalLandedCost', 'PO Value: ' + poValue + ', Total Landed Cost: ' + totalLandedCost + ', Final Amount: ' + finalAmount);

            } catch (e) {
                log.error('recalculateTotalLandedCost', 'Error: ' + e.message);
            }
        }

        /**
         * Recalculates item costs on LC Master (server-side version)
         * Intelligently detects multi-shipment vs single-shipment mode
         * @param {Object} lcMasterRecord - LC Master record (dynamic mode)
         */
        function recalculateItemCosts(lcMasterRecord) {
            try {
                log.debug('recalculateItemCosts', 'Starting item cost calculation');

                const totalLandedCost = parseFloat(lcMasterRecord.getValue({
                    fieldId: CONFIG.LC_MASTER_FIELDS.TOTAL_LANDED_COST
                })) || 0;

                if (totalLandedCost === 0) {
                    log.debug('recalculateItemCosts', 'Total landed cost is 0, skipping calculation');
                    return;
                }

                const itemsSublistId = CONFIG.SUBLISTS.ITEMS;
                const itemLineCount = lcMasterRecord.getLineCount({ sublistId: itemsSublistId });

                if (itemLineCount === 0) {
                    log.debug('recalculateItemCosts', 'No items to calculate');
                    return;
                }

                // Check if we have Item Receipt references (multi-shipment mode)
                let hasIRReferences = false;
                const uniqueIRs = {};

                for (let i = 0; i < itemLineCount; i++) {
                    const irRef = lcMasterRecord.getSublistValue({
                        sublistId: itemsSublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.ITEM_RECEIPT_REF,
                        line: i
                    });

                    if (irRef) {
                        hasIRReferences = true;
                        uniqueIRs[irRef] = true;
                    }
                }

                if (hasIRReferences) {
                    log.debug('recalculateItemCosts', 'Multi-shipment mode detected');
                    calculateShipmentWiseCosts(lcMasterRecord, uniqueIRs);
                } else {
                    log.debug('recalculateItemCosts', 'Single-shipment mode detected');
                    calculateSingleShipmentCosts(lcMasterRecord);
                }

            } catch (e) {
                log.error('recalculateItemCosts', 'Error: ' + e.message);
            }
        }

        /**
         * Calculates costs separately for each shipment (server-side)
         * @param {Object} lcMasterRecord - LC Master record
         * @param {Object} uniqueIRs - Object with IR IDs as keys
         */
        function calculateShipmentWiseCosts(lcMasterRecord, uniqueIRs) {
            try {
                const irIds = Object.keys(uniqueIRs);
                log.debug('calculateShipmentWiseCosts', 'Calculating for ' + irIds.length + ' shipment(s)');

                const itemsSublistId = CONFIG.SUBLISTS.ITEMS;
                const costsSublistId = CONFIG.SUBLISTS.LANDED_COST;
                const itemLineCount = lcMasterRecord.getLineCount({ sublistId: itemsSublistId });
                const costLineCount = lcMasterRecord.getLineCount({ sublistId: costsSublistId });

                irIds.forEach(function (irId) {
                    log.debug('calculateShipmentWiseCosts', 'Processing shipment IR: ' + irId);

                    // Calculate total landed cost for this shipment
                    let shipmentLandedCost = 0;

                    for (let i = 0; i < costLineCount; i++) {
                        const costIRRef = lcMasterRecord.getSublistValue({
                            sublistId: costsSublistId,
                            fieldId: CONFIG.LANDED_COST_FIELDS.ITEM_RECEIPT_REF,
                            line: i
                        });

                        if (costIRRef == irId) {
                            const amount = parseFloat(lcMasterRecord.getSublistValue({
                                sublistId: costsSublistId,
                                fieldId: CONFIG.LANDED_COST_FIELDS.AMOUNT,
                                line: i
                            })) || 0;

                            shipmentLandedCost += amount;
                        }
                    }

                    // Calculate total price for this shipment
                    let shipmentTotalPrice = 0;

                    for (let i = 0; i < itemLineCount; i++) {
                        const itemIRRef = lcMasterRecord.getSublistValue({
                            sublistId: itemsSublistId,
                            fieldId: CONFIG.ITEMS_FIELDS.ITEM_RECEIPT_REF,
                            line: i
                        });

                        if (itemIRRef == irId) {
                            const poRate = parseFloat(lcMasterRecord.getSublistValue({
                                sublistId: itemsSublistId,
                                fieldId: CONFIG.ITEMS_FIELDS.PO_RATE,
                                line: i
                            })) || 0;

                            const qtyReceived = parseFloat(lcMasterRecord.getSublistValue({
                                sublistId: itemsSublistId,
                                fieldId: CONFIG.ITEMS_FIELDS.QTY_RECEIVED,
                                line: i
                            })) || 0;

                            shipmentTotalPrice += (qtyReceived * poRate);
                        }
                    }

                    if (shipmentTotalPrice === 0) {
                        log.debug('calculateShipmentWiseCosts', 'Shipment ' + irId + ' has 0 total price, skipping');
                        return;
                    }

                    // Calculate landed cost ratio for this shipment
                    const landedCostRatio = shipmentLandedCost / shipmentTotalPrice;

                    log.debug('calculateShipmentWiseCosts',
                        'Shipment ' + irId +
                        ': LC=' + shipmentLandedCost +
                        ', Price=' + shipmentTotalPrice +
                        ', Ratio=' + landedCostRatio.toFixed(4)
                    );

                    // Apply costs to items in this shipment
                    for (let i = 0; i < itemLineCount; i++) {
                        const itemIRRef = lcMasterRecord.getSublistValue({
                            sublistId: itemsSublistId,
                            fieldId: CONFIG.ITEMS_FIELDS.ITEM_RECEIPT_REF,
                            line: i
                        });

                        if (itemIRRef == irId) {
                            const poRate = parseFloat(lcMasterRecord.getSublistValue({
                                sublistId: itemsSublistId,
                                fieldId: CONFIG.ITEMS_FIELDS.PO_RATE,
                                line: i
                            })) || 0;

                            const qtyReceived = parseFloat(lcMasterRecord.getSublistValue({
                                sublistId: itemsSublistId,
                                fieldId: CONFIG.ITEMS_FIELDS.QTY_RECEIVED,
                                line: i
                            })) || 0;

                            const unitLandedCost = poRate * landedCostRatio;
                            const totalUnitCost = poRate + unitLandedCost;
                            const amount = totalUnitCost * qtyReceived;

                            lcMasterRecord.selectLine({
                                sublistId: itemsSublistId,
                                line: i
                            });

                            lcMasterRecord.setCurrentSublistValue({
                                sublistId: itemsSublistId,
                                fieldId: CONFIG.ITEMS_FIELDS.UNIT_LANDED_COST,
                                value: unitLandedCost
                            });

                            lcMasterRecord.setCurrentSublistValue({
                                sublistId: itemsSublistId,
                                fieldId: CONFIG.ITEMS_FIELDS.TOTAL_UNIT_COST,
                                value: totalUnitCost
                            });

                            lcMasterRecord.setCurrentSublistValue({
                                sublistId: itemsSublistId,
                                fieldId: CONFIG.ITEMS_FIELDS.AMOUNT,
                                value: amount
                            });

                            lcMasterRecord.commitLine({
                                sublistId: itemsSublistId
                            });

                            log.debug('calculateShipmentWiseCosts',
                                'Line ' + i +
                                ': Rate=' + poRate +
                                ', Qty=' + qtyReceived +
                                ', ULC=' + unitLandedCost.toFixed(2) +
                                ', TUC=' + totalUnitCost.toFixed(2)
                            );
                        }
                    }
                });

                log.audit('calculateShipmentWiseCosts', 'Successfully calculated costs for ' + irIds.length + ' shipment(s)');

            } catch (e) {
                log.error('calculateShipmentWiseCosts', 'Error: ' + e.message);
            }
        }

        /**
         * Calculates costs for single shipment (server-side)
         * @param {Object} lcMasterRecord - LC Master record
         */
        function calculateSingleShipmentCosts(lcMasterRecord) {
            try {
                const totalLandedCost = parseFloat(lcMasterRecord.getValue({
                    fieldId: CONFIG.LC_MASTER_FIELDS.TOTAL_LANDED_COST
                })) || 0;

                const itemsSublistId = CONFIG.SUBLISTS.ITEMS;
                const lineCount = lcMasterRecord.getLineCount({ sublistId: itemsSublistId });

                // Calculate total price
                let totalPrice = 0;

                for (let i = 0; i < lineCount; i++) {
                    const poRate = parseFloat(lcMasterRecord.getSublistValue({
                        sublistId: itemsSublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.PO_RATE,
                        line: i
                    })) || 0;

                    const qtyReceived = parseFloat(lcMasterRecord.getSublistValue({
                        sublistId: itemsSublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.QTY_RECEIVED,
                        line: i
                    })) || 0;

                    totalPrice += (qtyReceived * poRate);
                }

                if (totalPrice === 0) {
                    log.debug('calculateSingleShipmentCosts', 'Total price is 0, cannot calculate');
                    return;
                }

                log.debug('calculateSingleShipmentCosts', 'Total LC: ' + totalLandedCost + ', Total Price: ' + totalPrice);

                // Apply costs to all items
                for (let i = 0; i < lineCount; i++) {
                    const poRate = parseFloat(lcMasterRecord.getSublistValue({
                        sublistId: itemsSublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.PO_RATE,
                        line: i
                    })) || 0;

                    const qtyReceived = parseFloat(lcMasterRecord.getSublistValue({
                        sublistId: itemsSublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.QTY_RECEIVED,
                        line: i
                    })) || 0;

                    const unitLandedCost = (totalLandedCost / totalPrice) * poRate;
                    const totalUnitCost = unitLandedCost + poRate;
                    const amount = totalUnitCost * qtyReceived;

                    lcMasterRecord.selectLine({
                        sublistId: itemsSublistId,
                        line: i
                    });

                    lcMasterRecord.setCurrentSublistValue({
                        sublistId: itemsSublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.UNIT_LANDED_COST,
                        value: unitLandedCost
                    });

                    lcMasterRecord.setCurrentSublistValue({
                        sublistId: itemsSublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.TOTAL_UNIT_COST,
                        value: totalUnitCost
                    });

                    lcMasterRecord.setCurrentSublistValue({
                        sublistId: itemsSublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.AMOUNT,
                        value: amount
                    });

                    lcMasterRecord.commitLine({
                        sublistId: itemsSublistId
                    });

                    log.debug('calculateSingleShipmentCosts',
                        'Line ' + i +
                        ': Rate=' + poRate +
                        ', Qty=' + qtyReceived +
                        ', ULC=' + unitLandedCost.toFixed(2) +
                        ', TUC=' + totalUnitCost.toFixed(2)
                    );
                }

                log.audit('calculateSingleShipmentCosts', 'Successfully calculated costs for ' + lineCount + ' item(s)');

            } catch (e) {
                log.error('calculateSingleShipmentCosts', 'Error: ' + e.message);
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
