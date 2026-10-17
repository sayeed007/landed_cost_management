/**
 * @NApiVersion 2.1
 * @NScriptType ClientScript
 * @NModuleScope SameAccount
 *
 * Import LC Master Client Script - WITH SYNC ITEM RECEIPTS BUTTON
 * Deployment: Import LC Master (customrecord_import_lc_master)
 *
 * ENHANCED FEATURES:
 * ✅ NEW: "Sync Item Receipts" button that pushes landed costs to Item Receipts
 * ✅ Multi-shipment support with Item Receipt tagging
 * ✅ Auto-population of items and costs from Item Receipts
 * ✅ Auto-recalculation when landed costs change
 * ✅ Comprehensive cost calculation (shipment-wise)
 * 
 * Version: 3.0 - Added Sync Item Receipts functionality
 * Date: Nov 2025
 */
define(['N/currentRecord', 'N/record', 'N/search', 'N/log', 'N/ui/dialog', 'N/url', 'N/https'],
    function (currentRecord, record, search, log, dialog, url, https) {

        // ===========================
        // CONFIGURATION
        // ===========================
        const CONFIG = {
            RECORDS: {
                IMPORT_LC_MASTER: 'customrecord_import_lc_master',
                LC_MASTER_ITEMS: 'customrecord_items_lc_master',
                LC_MASTER_LANDED_COST: 'customrecord_lc_master_landed_cost'
            },
            FIELDS: {
                PO_NUMBER: 'custrecord_lc_po_ref',
                LC_NUMBER: 'custrecord_lc_number',
                VENDOR: 'custrecord_lc_vendor',
                PO_VALUE: 'custrecord_lc_master_po_value',  // Purchase Order Total 
                TOTAL_LANDED_COST: 'custrecord_lc_master_total_landed_cost', // Sum Of all landed cost from LC Master Landed Cost Child 
                FINAL_AMOUNT: 'custrecord_lc_master_final_amount',  // Final Cost = PO_VALUE + ADDITIONAL_COST
                ITEM_RECEIPTS: 'custrecord_lc_item_receipts'
            },
            SUBLISTS: {
                ITEMS: 'recmachcustrecord_lc_item_parent',
                LANDED_COST: 'recmachcustrecord_lc_master_landed_cost'
            },
            ITEMS_FIELDS: {
                ITEM: 'custrecord_lc_item_item',
                DESCRIPTION: 'custrecord_description_lc_master',
                UNITS_TYPE: 'custrecord_units_lc_master',
                RECEIVING_LOCATION: 'custrecord_receiving_location_lc_master',
                QTY_RECEIVED: 'custrecord_qty_received_lc_master',
                QTY_REMAINING: 'custrecord_qty_remaining_lc_master',
                QTY_BILLED: 'custrecord_qty_billed_lc_master',
                QTY_EXPECTED: 'custrecord_qty_expected_lc_master',
                PO_RATE: 'custrecord_po_rate_lc_master',
                CURRENCY: 'custrecord_currency_lc_master',
                EXCHANGE_RATE: 'custrecord_exchange_rate_lc_mas_lcm',
                UNIT_LANDED_COST: 'custrecord_unit_landed_cost_lc_master',
                TOTAL_UNIT_COST: 'custrecord_total_unit_cost_lc_master',
                AMOUNT: 'custrecord_amount_lc_master',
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
            VENDOR_BILL: {
                LC_NUMBER: 'custbody_lc_number',
                PO_NUMBER: 'custbody_purchase_order_no' // For bills without LC Number
            },
            ITEM_RECEIPT: {
                LC_MASTER_REF: 'custbody_ir_lc_master_ref',
                SHIPMENT_SEQUENCE: 'custbody_ir_shipment_sequence'
            },
            SUITELET: {
                SCRIPT_ID: 'customscript_lc_master_sync_ir_sl',
                DEPLOYMENT_ID: 'customdeploy_lc_master_sync_ir_sl'
            },
            POPULATE_SUITELET: {
                SCRIPT_ID: 'customscript_lc_populate_items_sl',
                DEPLOYMENT_ID: 'customdeploy_lc_populate_items_sl'
            },
            // Performance settings
            PERFORMANCE: {
                ITEM_COUNT_THRESHOLD: 100  // Use suitelet if item count >= this value
            }
        };

        // ===========================
        // EVENT HANDLERS
        // ===========================

        /**
         * Page Init - Called when record is loaded
         * ENHANCED: Now checks for untracked bills with LC Number OR PO Number (LC Number optional)
         * @param {Object} context
         */
        function pageInit(context) {
            try {
                log.debug('Import LC Master Client Script', 'Loaded - Mode: ' + context.mode + ' (v3.0 with Sync IR Button)');

                // Auto-populate untracked bills if PO Number is set
                if (context.mode === 'edit') {
                    const rec = context.currentRecord;
                    const vendorId = rec.getValue({ fieldId: CONFIG.FIELDS.VENDOR });
                    const poId = rec.getValue({ fieldId: CONFIG.FIELDS.PO_NUMBER });

                    // Check if we have vendor AND PO Number
                    if (vendorId && poId) {
                        log.audit('pageInit', 'Edit mode detected with PO Number set. Checking for untracked bills...');

                        setTimeout(function () {
                            try {
                                checkAndAddUntrackedBills(rec, vendorId, poId);
                            } catch (e) {
                                log.error('pageInit', 'Error checking untracked bills: ' + e.message);
                            }
                        }, 500);
                    }
                }
            } catch (e) {
                log.error('pageInit', 'Error: ' + e.message);
            }
        }

        /**
         * Field Changed - Called when a field value changes
         * @param {Object} context
         */
        function fieldChanged(context) {
            try {
                const rec = context.currentRecord;
                const fieldId = context.fieldId;

                if (fieldId === CONFIG.FIELDS.PO_NUMBER) {
                    handlePONumberChange(rec);
                }

                // LC Number is now read-only reference field - no action needed

                // Trigger recalc when Item Receipt reference changes on sublist
                if (fieldId === CONFIG.ITEMS_FIELDS.ITEM_RECEIPT_REF ||
                    fieldId === CONFIG.LANDED_COST_FIELDS.ITEM_RECEIPT_REF) {
                    log.debug('fieldChanged', 'Item Receipt reference changed');
                }

            } catch (e) {
                log.error('fieldChanged', 'Error: ' + e.message);
            }
        }

        /**
         * Sublist Changed - Called when sublist is modified
         * @param {Object} context
         */
        function sublistChanged(context) {
            try {
                const rec = context.currentRecord;
                const sublistId = context.sublistId;

                // Auto-recalc when landed costs sublist changes
                if (sublistId === CONFIG.SUBLISTS.LANDED_COST) {
                    log.debug('sublistChanged', 'Landed costs changed, auto-recalculating...');

                    setTimeout(function () {
                        try {
                            manuallyCalculateCosts(rec);
                            log.audit('sublistChanged', 'Auto-recalculation completed');
                        } catch (calcError) {
                            log.error('sublistChanged', 'Auto-recalc error: ' + calcError.message);
                        }
                    }, 100);
                }

            } catch (e) {
                log.error('sublistChanged', 'Error: ' + e.message);
            }
        }

        /**
         * Validate Line - Called before a line is committed
         * @param {Object} context
         * @returns {Boolean} true to allow line commit
         */
        function validateLine(context) {
            try {
                const rec = context.currentRecord;
                const sublistId = context.sublistId;

                // Validate landed cost lines
                if (sublistId === CONFIG.SUBLISTS.LANDED_COST) {
                    const amount = rec.getCurrentSublistValue({
                        sublistId: sublistId,
                        fieldId: CONFIG.LANDED_COST_FIELDS.AMOUNT
                    });

                    if (!amount || parseFloat(amount) <= 0) {
                        dialog.alert({
                            title: 'Validation Error',
                            message: 'Landed cost amount must be greater than 0'
                        });
                        return false;
                    }

                    const costCategory = rec.getCurrentSublistValue({
                        sublistId: sublistId,
                        fieldId: CONFIG.LANDED_COST_FIELDS.COST_CATEGORY
                    });

                    if (!costCategory) {
                        dialog.alert({
                            title: 'Validation Error',
                            message: 'Cost category is required'
                        });
                        return false;
                    }
                }

                return true;

            } catch (e) {
                log.error('validateLine', 'Error: ' + e.message);
                return true;
            }
        }

        /**
         * Line Init - Called when a line is selected
         * @param {Object} context
         */
        function lineInit(context) {
            try {
                const rec = context.currentRecord;
                const sublistId = context.sublistId;

                // Set default values for new landed cost lines
                if (sublistId === CONFIG.SUBLISTS.LANDED_COST && rec.getCurrentSublistIndex({ sublistId: sublistId }) === -1) {
                    // Set default cost source to Manual
                    rec.setCurrentSublistValue({
                        sublistId: sublistId,
                        fieldId: CONFIG.LANDED_COST_FIELDS.COST_SOURCE,
                        value: '1' // Manual
                    });
                }

            } catch (e) {
                log.error('lineInit', 'Error: ' + e.message);
            }
        }

        /**
         * Save Record - No validation needed (LC Number is now multi-select reference only)
         * @returns {Boolean} true to allow save
         */
        function saveRecord() {
            // Persist derived item costs even when the user only changes the source bill/PO data.
            try {
                manuallyCalculateCosts(currentRecord.get());
            } catch (e) {
                log.error('saveRecord', 'Could not recalculate item costs before save: ' + e.message);
            }
            return true;
        }


        // ===========================
        // PO HANDLING FUNCTIONS
        // ===========================

        /**
         * Handle PO Number change
         * Auto-populates items and landed costs from Vendor Bills (using PO Number only)
         * @param {Object} rec - Current record
         */
        function handlePONumberChange(rec) {
            const poId = rec.getValue({ fieldId: CONFIG.FIELDS.PO_NUMBER });

            if (!poId) {
                log.debug('handlePONumberChange', 'PO Number cleared');
                return;
            }

            log.audit('handlePONumberChange', 'PO Number changed to: ' + poId);

            // Auto-populate items from PO/Item Receipts
            populateFromPurchaseOrder(rec, poId);

            // Auto-populate Landed Costs from Vendor Bills (using PO Number only)
            const vendorId = rec.getValue({ fieldId: CONFIG.FIELDS.VENDOR });

            if (vendorId) {
                log.audit('handlePONumberChange', 'Vendor found, populating Landed Costs from Vendor Bills using PO Number');
                populateLandedCostsFromBills(rec, vendorId);
            } else {
                log.debug('handlePONumberChange', 'No vendor set, skipping Landed Cost population');
            }

            // dialog.confirm({
            //     title: 'Auto-Populate Items',
            //     message: 'Do you want to auto-populate items from the Purchase Order and its Item Receipts?'
            // }).then(function (confirmed) {
            //     if (confirmed) {
            //         populateFromPurchaseOrder(rec, poId);
            //     }
            // });
        }

        /**
        * ENHANCED: Fetches all Item Receipts created from a Purchase Order with PO quantities
        * @param {Number} poId - Purchase Order internal ID
        * @returns {Array} Array of Item Receipt data with items including PO quantities
        */
        function fetchItemReceiptsFromPO(poId) {
            try {
                log.debug('fetchItemReceiptsFromPO', 'Fetching IRs for PO: ' + poId);

                // First, fetch PO quantities for all items
                const poQuantities = fetchPOQuantitiesForCS(poId);

                // Search for Item Receipts created from this PO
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
                        search.createColumn({ name: 'internalid' }),
                        search.createColumn({ name: 'tranid' }),
                        search.createColumn({ name: 'trandate' }),
                        search.createColumn({ name: CONFIG.ITEM_RECEIPT.SHIPMENT_SEQUENCE })
                    ]
                });

                const itemReceipts = [];
                let shipmentCounter = 0;

                irSearch.run().each(function (result) {
                    shipmentCounter++;
                    const irId = result.getValue({ name: 'internalid' });
                    const shipmentSeq = result.getValue({ name: CONFIG.ITEM_RECEIPT.SHIPMENT_SEQUENCE }) || shipmentCounter;

                    log.debug('fetchItemReceiptsFromPO', 'Loading IR: ' + result.getValue({ name: 'tranid' }));

                    // Load Item Receipt to get items
                    const irRecord = record.load({
                        type: record.Type.ITEM_RECEIPT,
                        id: irId,
                        isDynamic: false
                    });

                    const items = [];
                    const lineCount = irRecord.getLineCount({ sublistId: 'item' });

                    for (let i = 0; i < lineCount; i++) {
                        const itemId = irRecord.getSublistValue({ sublistId: 'item', fieldId: 'item', line: i });
                        const irQuantity = irRecord.getSublistValue({ sublistId: 'item', fieldId: 'quantity', line: i });

                        items.push({
                            item: itemId,
                            description: irRecord.getSublistValue({ sublistId: 'item', fieldId: 'description', line: i }),
                            quantity: irQuantity,
                            poQuantity: poQuantities[itemId] || irQuantity, // Use PO qty or fallback to IR qty
                            rate: irRecord.getSublistValue({ sublistId: 'item', fieldId: 'rate', line: i }),
                            location: irRecord.getSublistValue({ sublistId: 'item', fieldId: 'location', line: i }),
                            units: irRecord.getSublistValue({ sublistId: 'item', fieldId: 'units', line: i }),
                            currency: irRecord.getValue({ fieldId: 'currency' }),
                            exchangeRate: irRecord.getValue({ fieldId: 'exchangerate' })
                        });
                    }

                    itemReceipts.push({
                        irId: irId,
                        irNumber: result.getValue({ name: 'tranid' }),
                        irDate: result.getValue({ name: 'trandate' }),
                        shipmentSeq: shipmentSeq,
                        items: items
                    });

                    return true;
                });

                log.debug('fetchItemReceiptsFromPO', 'Found ' + itemReceipts.length + ' Item Receipt(s)');
                return itemReceipts;

            } catch (e) {
                log.error('fetchItemReceiptsFromPO', 'Error: ' + e.message);
                return [];
            }
        }

        /**
        * Helper: Fetches PO quantities for Client Script
        * @param {Number} poId - Purchase Order ID
        * @returns {Object} Map of itemId → quantity
        */
        function fetchPOQuantitiesForCS(poId) {
            try {
                const poQuantities = {};
                log.debug('fetchPOQuantitiesForCS', 'Fetching PO quantities for PO: ' + poId);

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

                    poQuantities[itemId] = quantity;
                }

                log.debug('fetchPOQuantitiesForCS', 'Fetched quantities for ' + Object.keys(poQuantities).length + ' items');
                return poQuantities;

            } catch (e) {
                log.error('fetchPOQuantitiesForCS', 'Error: ' + e.message);
                return {};
            }
        }

        /**
        * NEW: Populates Items sublist from multiple Item Receipts
        * Each item line is tagged with its Item Receipt reference and shipment number
        * @param {Object} rec - Current record
        * @param {Array} itemReceiptsData - Array of Item Receipt data
        */
        function populateItemsFromItemReceipts(rec, itemReceiptsData) {
            try {
                log.debug('populateItemsFromItemReceipts', 'Populating from ' + itemReceiptsData.length + ' IR(s)');

                // Clear existing items
                const lineCount = rec.getLineCount({ sublistId: CONFIG.SUBLISTS.ITEMS });
                for (let i = lineCount - 1; i >= 0; i--) {
                    rec.removeLine({
                        sublistId: CONFIG.SUBLISTS.ITEMS,
                        line: i,
                        ignoreRecalc: true
                    });
                }

                // Populate items from each Item Receipt
                itemReceiptsData.forEach(function (irData) {
                    const shipmentNo = 'Shipment ' + irData.shipmentSeq;

                    irData.items.forEach(function (item) {
                        rec.selectNewLine({
                            sublistId: CONFIG.SUBLISTS.ITEMS
                        });

                        // Set item details
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.ITEMS,
                            fieldId: CONFIG.ITEMS_FIELDS.ITEM,
                            value: item.item,
                            ignoreFieldChange: true
                        });

                        if (item.description) {
                            rec.setCurrentSublistValue({
                                sublistId: CONFIG.SUBLISTS.ITEMS,
                                fieldId: CONFIG.ITEMS_FIELDS.DESCRIPTION,
                                value: item.description,
                                ignoreFieldChange: true
                            });
                        }

                        if (item.units) {
                            rec.setCurrentSublistValue({
                                sublistId: CONFIG.SUBLISTS.ITEMS,
                                fieldId: CONFIG.ITEMS_FIELDS.UNITS_TYPE,
                                value: item.units,
                                ignoreFieldChange: true
                            });
                        }

                        if (item.location) {
                            rec.setCurrentSublistValue({
                                sublistId: CONFIG.SUBLISTS.ITEMS,
                                fieldId: CONFIG.ITEMS_FIELDS.RECEIVING_LOCATION,
                                value: item.location,
                                ignoreFieldChange: true
                            });
                        }

                        // Set quantities (from Item Receipt, quantity = received, poQuantity = expected)
                        const qtyReceived = parseFloat(item.quantity) || 0;
                        const qtyExpected = parseFloat(item.poQuantity) || parseFloat(item.quantity) || 0;
                        const qtyRemaining = qtyExpected - qtyReceived;

                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.ITEMS,
                            fieldId: CONFIG.ITEMS_FIELDS.QTY_RECEIVED,
                            value: qtyReceived,
                            ignoreFieldChange: true
                        });

                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.ITEMS,
                            fieldId: CONFIG.ITEMS_FIELDS.QTY_EXPECTED,
                            value: qtyExpected,
                            ignoreFieldChange: true
                        });

                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.ITEMS,
                            fieldId: CONFIG.ITEMS_FIELDS.QTY_REMAINING,
                            value: qtyRemaining,
                            ignoreFieldChange: true
                        });

                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.ITEMS,
                            fieldId: CONFIG.ITEMS_FIELDS.PO_RATE,
                            value: item.rate || 0,
                            ignoreFieldChange: true
                        });

                        // Calculate amount (reuse qtyReceived from line 510)
                        const poRate = parseFloat(item.rate) || 0;
                        const calculatedAmount = poRate * qtyReceived;

                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.ITEMS,
                            fieldId: CONFIG.ITEMS_FIELDS.AMOUNT,
                            value: calculatedAmount,
                            ignoreFieldChange: true
                        });

                        if (item.currency) {
                            rec.setCurrentSublistValue({
                                sublistId: CONFIG.SUBLISTS.ITEMS,
                                fieldId: CONFIG.ITEMS_FIELDS.CURRENCY,
                                value: item.currency,
                                ignoreFieldChange: true
                            });
                        }

                        if (item.exchangeRate) {
                            rec.setCurrentSublistValue({
                                sublistId: CONFIG.SUBLISTS.ITEMS,
                                fieldId: CONFIG.ITEMS_FIELDS.EXCHANGE_RATE,
                                value: item.exchangeRate,
                                ignoreFieldChange: true
                            });
                        }

                        // NEW: Set Item Receipt reference and shipment number
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.ITEMS,
                            fieldId: CONFIG.ITEMS_FIELDS.ITEM_RECEIPT_REF,
                            value: irData.irId,
                            ignoreFieldChange: true
                        });

                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.ITEMS,
                            fieldId: CONFIG.ITEMS_FIELDS.SHIPMENT_NO,
                            value: shipmentNo,
                            ignoreFieldChange: true
                        });

                        rec.commitLine({
                            sublistId: CONFIG.SUBLISTS.ITEMS
                        });
                    });
                });

                log.audit('populateItemsFromItemReceipts', 'Successfully populated items from ' + itemReceiptsData.length + ' shipment(s)');

            } catch (e) {
                log.error('populateItemsFromItemReceipts', 'Error: ' + e.message);
                throw new Error('Failed to populate items from Item Receipts: ' + e.message);
            }
        }

        /**
         * Fetches items from Purchase Order (LEGACY MODE)
         * @param {Number} poId - Purchase Order internal ID
         * @returns {Object} PO data with items array
         */
        function fetchPOItems(poId) {
            try {
                const poRecord = record.load({
                    type: record.Type.PURCHASE_ORDER,
                    id: poId,
                    isDynamic: false
                });

                const itemCount = poRecord.getLineCount({ sublistId: 'item' });
                const items = [];

                for (let i = 0; i < itemCount; i++) {
                    const itemData = {
                        item: poRecord.getSublistValue({ sublistId: 'item', fieldId: 'item', line: i }),
                        description: poRecord.getSublistValue({ sublistId: 'item', fieldId: 'description', line: i }),
                        quantity: poRecord.getSublistValue({ sublistId: 'item', fieldId: 'quantity', line: i }),
                        quantityReceived: poRecord.getSublistValue({ sublistId: 'item', fieldId: 'quantityreceived', line: i }),
                        quantityBilled: poRecord.getSublistValue({ sublistId: 'item', fieldId: 'quantitybilled', line: i }),
                        rate: poRecord.getSublistValue({ sublistId: 'item', fieldId: 'rate', line: i }),
                        amount: poRecord.getSublistValue({ sublistId: 'item', fieldId: 'amount', line: i }),
                        location: poRecord.getSublistValue({ sublistId: 'item', fieldId: 'location', line: i }),
                        units: poRecord.getSublistValue({ sublistId: 'item', fieldId: 'units', line: i })
                    };

                    const qtyReceived = parseFloat(itemData.quantityReceived) || 0;
                    const qtyExpected = parseFloat(itemData.quantity) || 0;
                    itemData.quantityRemaining = qtyExpected - qtyReceived;

                    items.push(itemData);
                }

                const currency = poRecord.getValue({ fieldId: 'currency' });
                const exchangeRate = poRecord.getValue({ fieldId: 'exchangerate' });

                return {
                    items: items,
                    currency: currency,
                    exchangeRate: exchangeRate
                };

            } catch (e) {
                log.error('fetchPOItems', 'Error: ' + e.message);
                throw new Error('Failed to fetch PO items: ' + e.message);
            }
        }

        /**
         * Populates Items sublist with PO data (LEGACY MODE)
         * @param {Object} rec - Current record
         * @param {Object} poData - PO data object
         */
        function populatePOItems(rec, poData) {
            try {
                const items = poData.items || [];
                const currency = poData.currency;
                const exchangeRate = poData.exchangeRate;

                const lineCount = rec.getLineCount({ sublistId: CONFIG.SUBLISTS.ITEMS });

                for (let i = lineCount - 1; i >= 0; i--) {
                    rec.removeLine({
                        sublistId: CONFIG.SUBLISTS.ITEMS,
                        line: i,
                        ignoreRecalc: true
                    });
                }

                for (let i = 0; i < items.length; i++) {
                    const item = items[i];

                    rec.selectNewLine({
                        sublistId: CONFIG.SUBLISTS.ITEMS
                    });

                    rec.setCurrentSublistValue({
                        sublistId: CONFIG.SUBLISTS.ITEMS,
                        fieldId: CONFIG.ITEMS_FIELDS.ITEM,
                        value: item.item,
                        ignoreFieldChange: true
                    });

                    if (item.description) {
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.ITEMS,
                            fieldId: CONFIG.ITEMS_FIELDS.DESCRIPTION,
                            value: item.description,
                            ignoreFieldChange: true
                        });
                    }

                    if (item.units) {
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.ITEMS,
                            fieldId: CONFIG.ITEMS_FIELDS.UNITS_TYPE,
                            value: item.units,
                            ignoreFieldChange: true
                        });
                    }

                    if (item.location) {
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.ITEMS,
                            fieldId: CONFIG.ITEMS_FIELDS.RECEIVING_LOCATION,
                            value: item.location,
                            ignoreFieldChange: true
                        });
                    }

                    rec.setCurrentSublistValue({
                        sublistId: CONFIG.SUBLISTS.ITEMS,
                        fieldId: CONFIG.ITEMS_FIELDS.QTY_EXPECTED,
                        value: item.quantity || 0,
                        ignoreFieldChange: true
                    });

                    rec.setCurrentSublistValue({
                        sublistId: CONFIG.SUBLISTS.ITEMS,
                        fieldId: CONFIG.ITEMS_FIELDS.QTY_RECEIVED,
                        value: item.quantityReceived || 0,
                        ignoreFieldChange: true
                    });

                    rec.setCurrentSublistValue({
                        sublistId: CONFIG.SUBLISTS.ITEMS,
                        fieldId: CONFIG.ITEMS_FIELDS.QTY_REMAINING,
                        value: item.quantityRemaining || 0,
                        ignoreFieldChange: true
                    });

                    rec.setCurrentSublistValue({
                        sublistId: CONFIG.SUBLISTS.ITEMS,
                        fieldId: CONFIG.ITEMS_FIELDS.QTY_BILLED,
                        value: item.quantityBilled || 0,
                        ignoreFieldChange: true
                    });

                    rec.setCurrentSublistValue({
                        sublistId: CONFIG.SUBLISTS.ITEMS,
                        fieldId: CONFIG.ITEMS_FIELDS.PO_RATE,
                        value: item.rate || 0,
                        ignoreFieldChange: true
                    });

                    const qtyReceived = parseFloat(item.quantityReceived) || 0;
                    const poRate = parseFloat(item.rate) || 0;
                    const calculatedAmount = poRate * qtyReceived;

                    rec.setCurrentSublistValue({
                        sublistId: CONFIG.SUBLISTS.ITEMS,
                        fieldId: CONFIG.ITEMS_FIELDS.AMOUNT,
                        value: calculatedAmount,
                        ignoreFieldChange: true
                    });

                    if (currency) {
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.ITEMS,
                            fieldId: CONFIG.ITEMS_FIELDS.CURRENCY,
                            value: currency,
                            ignoreFieldChange: true
                        });
                    }

                    if (exchangeRate) {
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.ITEMS,
                            fieldId: CONFIG.ITEMS_FIELDS.EXCHANGE_RATE,
                            value: exchangeRate,
                            ignoreFieldChange: true
                        });
                    }

                    rec.commitLine({
                        sublistId: CONFIG.SUBLISTS.ITEMS
                    });
                }

                log.debug('populatePOItems', 'Successfully populated ' + items.length + ' items');

            } catch (e) {
                log.error('populatePOItems', 'Error: ' + e.message);
                throw new Error('Failed to populate items: ' + e.message);
            }
        }


        // ===========================
        // LC NUMBER HANDLING FUNCTIONS - REMOVED
        // LC Number is now a multi-select reference field with no script logic
        // ===========================

        /**
         * NEW: Matches Vendor Bills to Item Receipts
         * Uses heuristic matching based on bill date proximity to IR date
         * @param {Array} vendorBills - Array of vendor bill data
         * @param {Array} itemReceipts - Array of item receipt data
         * @returns {Array} Bills with IR references assigned
         */
        function matchBillsToItemReceipts(vendorBills, itemReceipts) {
            try {
                log.debug('matchBillsToItemReceipts', 'Matching ' + vendorBills.length + ' bills to ' + itemReceipts.length + ' IRs');

                if (!itemReceipts || itemReceipts.length === 0) {
                    // No IRs to match, return bills as-is
                    return vendorBills;
                }

                vendorBills.forEach(function (bill) {
                    // Heuristic matching: Find closest IR by date
                    let closestIR = null;
                    let minDateDiff = Infinity;

                    const billDate = new Date(bill.tranDate);

                    itemReceipts.forEach(function (ir) {
                        const irDate = new Date(ir.irDate);
                        const dateDiff = Math.abs(billDate - irDate);

                        if (dateDiff < minDateDiff) {
                            minDateDiff = dateDiff;
                            closestIR = ir;
                        }
                    });

                    if (closestIR) {
                        bill.matchedIRId = closestIR.irId;
                        bill.matchedIRNumber = closestIR.irNumber;
                        bill.matchedShipmentSeq = closestIR.shipmentSeq;
                        bill.matchedShipmentNo = 'Shipment ' + closestIR.shipmentSeq;
                        log.debug('matchBillsToItemReceipts', 'Bill ' + bill.tranId + ' matched to IR ' + closestIR.irNumber);
                    } else {
                        log.debug('matchBillsToItemReceipts', 'Bill ' + bill.tranId + ' not matched to any IR');
                    }
                });

                return vendorBills;

            } catch (e) {
                log.error('matchBillsToItemReceipts', 'Error: ' + e.message);
                return vendorBills;
            }
        }

        /**
         * Fetches vendor bills with landed costs
         * Uses PO Number only (LC Number removed from matching logic)
         * @param {Number} vendorId - Vendor internal ID (unused but kept for compatibility)
         * @param {Number} poId - Purchase Order internal ID
         * @returns {Array} Array of landed cost data
         */
        function fetchVendorBills(vendorId, poId) {
            try {
                log.debug('fetchVendorBills', 'Starting - Vendor: ' + vendorId + ', PO: ' + poId);

                // Build filter: PO Number only
                const billFilters = [
                    ['type', search.Operator.ANYOF, 'VendBill'],
                    'AND',
                    ['mainline', search.Operator.IS, 'T'],
                    'AND'
                ];

                // Add PO Number condition
                if (poId) {
                    billFilters.push([CONFIG.VENDOR_BILL.PO_NUMBER, search.Operator.ANYOF, poId]);
                } else {
                    // No PO Number - return empty
                    log.debug('fetchVendorBills', 'No PO Number provided');
                    return [];
                }

                const vendorBillSearch = search.create({
                    type: search.Type.VENDOR_BILL,
                    filters: billFilters,
                    columns: [
                        search.createColumn({ name: 'internalid' }),
                        search.createColumn({ name: 'tranid' }),
                        search.createColumn({ name: 'trandate' }),
                        search.createColumn({ name: 'currency' }),
                        search.createColumn({ name: 'exchangerate' })
                    ]
                });

                const billIds = [];
                vendorBillSearch.run().each(function (result) {
                    billIds.push({
                        billId: result.getValue({ name: 'internalid' }),
                        tranId: result.getValue({ name: 'tranid' }),
                        tranDate: result.getValue({ name: 'trandate' }),
                        currency: result.getValue({ name: 'currency' }),
                        exchangeRate: result.getValue({ name: 'exchangerate' })
                    });
                    return true;
                });

                if (billIds.length === 0) {
                    log.debug('fetchVendorBills', 'No matching vendor bills found');
                    return [];
                }

                log.debug('fetchVendorBills', 'Found ' + billIds.length + ' vendor bill(s). Loading details...');

                const allLandedCosts = [];
                let processedCount = 0;

                billIds.forEach(function (billInfo) {
                    try {
                        processedCount++;
                        log.debug('fetchVendorBills', 'Processing bill ' + processedCount + ' of ' + billIds.length + ': ' + billInfo.tranId);

                        const billRecord = record.load({
                            type: record.Type.VENDOR_BILL,
                            id: billInfo.billId,
                            isDynamic: false
                        });

                        const expenseCount = billRecord.getLineCount({ sublistId: 'expense' });
                        log.debug('fetchVendorBills', 'Bill ' + billInfo.tranId + ' has ' + expenseCount + ' expense line(s)');

                        for (let i = 0; i < expenseCount; i++) {
                            const landedCostCategory = billRecord.getSublistValue({
                                sublistId: 'expense',
                                fieldId: 'landedcostcategory',
                                line: i
                            });

                            if (landedCostCategory) {
                                const category = billRecord.getSublistValue({
                                    sublistId: 'expense',
                                    fieldId: 'category',
                                    line: i
                                });

                                const amount = billRecord.getSublistValue({
                                    sublistId: 'expense',
                                    fieldId: 'amount',
                                    line: i
                                });

                                allLandedCosts.push({
                                    billId: billInfo.billId,
                                    tranId: billInfo.tranId,
                                    tranDate: billInfo.tranDate,
                                    currency: billInfo.currency,
                                    exchangeRate: billInfo.exchangeRate,
                                    category: category,
                                    costCategory: landedCostCategory,
                                    amount: amount
                                });
                            }
                        }

                        const itemCount = billRecord.getLineCount({ sublistId: 'item' });
                        log.debug('fetchVendorBills', 'Bill ' + billInfo.tranId + ' has ' + itemCount + ' item line(s)');

                        for (let i = 0; i < itemCount; i++) {
                            const landedCostCategory = billRecord.getSublistValue({
                                sublistId: 'item',
                                fieldId: 'landedcostcategory',
                                line: i
                            });

                            if (landedCostCategory) {
                                const itemId = billRecord.getSublistValue({
                                    sublistId: 'item',
                                    fieldId: 'item',
                                    line: i
                                });

                                const amount = billRecord.getSublistValue({
                                    sublistId: 'item',
                                    fieldId: 'amount',
                                    line: i
                                });

                                allLandedCosts.push({
                                    billId: billInfo.billId,
                                    tranId: billInfo.tranId,
                                    tranDate: billInfo.tranDate,
                                    currency: billInfo.currency,
                                    exchangeRate: billInfo.exchangeRate,
                                    item: itemId,
                                    costCategory: landedCostCategory,
                                    amount: amount
                                });
                            }
                        }

                    } catch (loadError) {
                        log.error('fetchVendorBills', 'Error loading bill ' + billInfo.billId + ': ' + loadError.message);
                    }
                });

                log.debug('fetchVendorBills', 'Total landed cost lines extracted: ' + allLandedCosts.length);

                const landedCosts = groupByCostCategory(allLandedCosts);
                log.debug('fetchVendorBills', 'Grouped into ' + landedCosts.length + ' cost categories');

                return landedCosts;

            } catch (e) {
                log.error('fetchVendorBills', 'Error: ' + e.message);
                throw new Error('Failed to fetch vendor bills: ' + e.message);
            }
        }

        /**
         * Groups bill lines by cost category
         * ENHANCED: Only takes FIRST occurrence of each cost category per bill
         * @param {Array} billLines - Array of bill line data
         * @returns {Array} Grouped landed costs
         */
        function groupByCostCategory(billLines) {
            const categoryMap = {};
            const seenCategories = {}; // Track bill + category combinations

            billLines.forEach(function (line) {
                const key = line.billId + '_' + (line.costCategory || 'NO_CATEGORY');

                // ONLY process if this (bill + category) combination hasn't been seen yet
                if (!seenCategories[key]) {
                    seenCategories[key] = true;

                    // Store FIRST occurrence only
                    categoryMap[key] = {
                        billId: line.billId,
                        tranId: line.tranId,
                        tranDate: line.tranDate,
                        currency: line.currency,
                        exchangeRate: line.exchangeRate,
                        costCategory: line.costCategory,
                        totalAmount: parseFloat(line.amount) || 0,  // Use first amount only
                        items: [line]  // Keep first line only
                    };

                    log.debug('groupByCostCategory',
                        'Added first occurrence - Bill: ' + line.tranId +
                        ', Category: ' + line.costCategory +
                        ', Amount: ' + line.amount);
                } else {
                    // Ignore duplicate cost category from same bill
                    log.debug('groupByCostCategory',
                        'SKIPPED duplicate - Bill: ' + line.tranId +
                        ', Category: ' + line.costCategory +
                        ', Amount: ' + line.amount +
                        ' (first occurrence takes priority)');
                }
            });

            const landedCosts = [];
            for (const key in categoryMap) {
                landedCosts.push(categoryMap[key]);
            }

            return landedCosts;
        }

        /**
         * Populates Landed Cost sublist
         * ENHANCED v2.1: INCREMENTAL UPDATE - Only adds NEW bills, preserves existing bills with IR references
         * @param {Object} rec - Current record
         * @param {Array} landedCosts - Array of landed cost data
         * @param {Number} poId - Purchase Order ID
         */
        function populateLandedCosts(rec, landedCosts, poId) {
            try {
                // NEW: Build set of existing bill IDs to avoid duplicates
                const existingBillIds = new Set();
                const existingSourceTypes = {}; // Track source type for each bill
                const lineCount = rec.getLineCount({ sublistId: CONFIG.SUBLISTS.LANDED_COST });

                for (let i = 0; i < lineCount; i++) {
                    const tranNum = rec.getSublistValue({
                        sublistId: CONFIG.SUBLISTS.LANDED_COST,
                        fieldId: CONFIG.LANDED_COST_FIELDS.TRANSACTION_NUMBER,
                        line: i
                    });

                    const sourceType = rec.getSublistValue({
                        sublistId: CONFIG.SUBLISTS.LANDED_COST,
                        fieldId: CONFIG.LANDED_COST_FIELDS.COST_SOURCE,
                        line: i
                    });

                    if (tranNum) {
                        const key = tranNum.toString();
                        existingBillIds.add(key);
                        existingSourceTypes[key] = sourceType;
                        log.debug('populateLandedCosts', 'Existing entry: TranNum=' + key + ', Source=' + sourceType);
                    }
                }

                log.debug('populateLandedCosts', 'Found ' + existingBillIds.size + ' existing bill(s) in LC Master');

                // Filter to only NEW bills (bills from vendor bills, not from Item Receipts)
                const newBills = landedCosts.filter(function (cost) {
                    const billKey = cost.billId ? cost.billId.toString() : null;
                    if (!billKey) return false;

                    // Check if bill already exists
                    if (existingBillIds.has(billKey)) {
                        const existingSource = existingSourceTypes[billKey];
                        // If existing entry is from Vendor Bill (source=2), skip adding again
                        // If existing entry is from Item Receipt (source=1), it means IR was saved first
                        // We should NOT replace IR-sourced entries with Vendor Bill entries
                        if (existingSource === '2' || existingSource === 2) {
                            log.debug('populateLandedCosts', 'Bill ' + billKey + ' already exists (from Vendor Bill), skipping');
                            return false;
                        } else if (existingSource === '1' || existingSource === 1) {
                            log.debug('populateLandedCosts', 'Bill ' + billKey + ' exists from Item Receipt, skipping Vendor Bill version');
                            return false;
                        }
                    }
                    return true;
                });

                log.debug('populateLandedCosts', 'Incoming: ' + landedCosts.length + ' bill(s), New to add: ' + newBills.length);

                // Add only NEW bills (don't clear existing!)
                for (let i = 0; i < newBills.length; i++) {
                    const cost = newBills[i];

                    rec.selectNewLine({
                        sublistId: CONFIG.SUBLISTS.LANDED_COST
                    });

                    // Set cost source = Vendor Bill (2)
                    rec.setCurrentSublistValue({
                        sublistId: CONFIG.SUBLISTS.LANDED_COST,
                        fieldId: CONFIG.LANDED_COST_FIELDS.COST_SOURCE,
                        value: '2', // 2 = Vendor Bill, 1 = Item Receipt
                        ignoreFieldChange: true
                    });

                    if (cost.billId) {
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.LANDED_COST,
                            fieldId: CONFIG.LANDED_COST_FIELDS.TRANSACTION_NUMBER,
                            value: cost.billId,
                            ignoreFieldChange: true
                        });
                    }

                    if (cost.costCategory) {
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.LANDED_COST,
                            fieldId: CONFIG.LANDED_COST_FIELDS.COST_CATEGORY,
                            value: cost.costCategory,
                            ignoreFieldChange: true
                        });
                    }

                    rec.setCurrentSublistValue({
                        sublistId: CONFIG.SUBLISTS.LANDED_COST,
                        fieldId: CONFIG.LANDED_COST_FIELDS.AMOUNT,
                        value: cost.totalAmount || 0,
                        ignoreFieldChange: true
                    });

                    if (cost.currency) {
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.LANDED_COST,
                            fieldId: CONFIG.LANDED_COST_FIELDS.CURRENCY,
                            value: cost.currency,
                            ignoreFieldChange: true
                        });
                    }

                    if (cost.exchangeRate) {
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.LANDED_COST,
                            fieldId: CONFIG.LANDED_COST_FIELDS.EXCHANGE_RATE,
                            value: cost.exchangeRate,
                            ignoreFieldChange: true
                        });
                    }

                    if (cost.tranDate) {
                        try {
                            const dateValue = parseDateString(cost.tranDate);
                            rec.setCurrentSublistValue({
                                sublistId: CONFIG.SUBLISTS.LANDED_COST,
                                fieldId: CONFIG.LANDED_COST_FIELDS.EFFECTIVE_DATE,
                                value: dateValue,
                                ignoreFieldChange: true
                            });
                        } catch (dateError) {
                            log.debug('populateLandedCosts', 'Could not parse date: ' + cost.tranDate);
                        }
                    }

                    // NEW: Set Item Receipt reference and shipment number if matched
                    // Note: For NEW vendor bills, IR matching may not work yet
                    // IR references will be set later by item_receipt_sync_UE.js when IR is saved
                    if (cost.matchedIRId) {
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.LANDED_COST,
                            fieldId: CONFIG.LANDED_COST_FIELDS.ITEM_RECEIPT_REF,
                            value: cost.matchedIRId,
                            ignoreFieldChange: true
                        });
                    }

                    if (cost.matchedShipmentNo) {
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.LANDED_COST,
                            fieldId: CONFIG.LANDED_COST_FIELDS.SHIPMENT_NO,
                            value: cost.matchedShipmentNo,
                            ignoreFieldChange: true
                        });
                    }

                    rec.commitLine({
                        sublistId: CONFIG.SUBLISTS.LANDED_COST
                    });

                    log.debug('populateLandedCosts', 'Added new bill: ' + cost.billId + ' (' + cost.tranId + ')');
                }

                const finalCount = rec.getLineCount({ sublistId: CONFIG.SUBLISTS.LANDED_COST });
                log.audit('populateLandedCosts',
                    'Incremental update complete. Added ' + newBills.length + ' new bill(s). ' +
                    'Total landed cost lines: ' + finalCount + ' (was ' + lineCount + ')');

            } catch (e) {
                log.error('populateLandedCosts', 'Error: ' + e.message);
                throw new Error('Failed to populate landed costs: ' + e.message);
            }
        }

        /**
         * Clears all lines from the Landed Cost sublist
         * @param {Object} rec - Current record object
         */
        function clearLandedCostSublist(rec) {
            const lineCount = rec.getLineCount({ sublistId: CONFIG.SUBLISTS.LANDED_COST });

            for (let i = lineCount - 1; i >= 0; i--) {
                rec.removeLine({
                    sublistId: CONFIG.SUBLISTS.LANDED_COST,
                    line: i,
                    ignoreRecalc: true
                });
            }
        }

        // ===========================
        // COST CALCULATION FUNCTIONS
        // ===========================

        /**
         * Calculates total landed cost from all cost lines
         * @param {Object} rec - Current record
         */
        function calculateTotalLandedCost(rec) {
            try {
                log.debug('calculateTotalLandedCost', 'Starting calculation');

                const lineCount = rec.getLineCount({ sublistId: CONFIG.SUBLISTS.LANDED_COST });
                let totalLandedCost = 0;

                for (let i = 0; i < lineCount; i++) {
                    const amount = rec.getSublistValue({
                        sublistId: CONFIG.SUBLISTS.LANDED_COST,
                        fieldId: CONFIG.LANDED_COST_FIELDS.AMOUNT,
                        line: i
                    });

                    totalLandedCost += parseFloat(amount) || 0;
                }

                log.debug('calculateTotalLandedCost', 'Total: ' + totalLandedCost + ' from ' + lineCount + ' lines');

                rec.setValue({
                    fieldId: CONFIG.FIELDS.TOTAL_LANDED_COST,
                    value: totalLandedCost
                });

                // Calculate and set FINAL_AMOUNT = PO_VALUE + TOTAL_LANDED_COST
                const poValue = rec.getValue({
                    fieldId: CONFIG.FIELDS.PO_VALUE
                });
                const finalAmount = (parseFloat(poValue) || 0) + totalLandedCost;

                rec.setValue({
                    fieldId: CONFIG.FIELDS.FINAL_AMOUNT,
                    value: finalAmount
                });

                log.debug('calculateTotalLandedCost', 'PO Value: ' + poValue + ', Total Landed Cost: ' + totalLandedCost + ', Final Amount: ' + finalAmount);

            } catch (e) {
                log.error('calculateTotalLandedCost', 'Error: ' + e.message);
            }
        }

        /**
         * NEW: Calculates costs separately for each shipment/Item Receipt
         * Formula per shipment:
         * - Shipment Total Landed Cost = SUM(Landed Cost WHERE IR Ref = shipment IR)
         * - Shipment Total Price = SUM(PO Rate × Qty Received WHERE IR Ref = shipment IR)
         * - Landed Cost Ratio = Shipment Total Landed Cost / Shipment Total Price
         * - Unit Landed Cost = PO Rate × Landed Cost Ratio
         * - Total Unit Cost = PO Rate + Unit Landed Cost
         * - Amount = Total Unit Cost × Qty Received
         *
         * @param {Object} rec - Current record
         */
        function calculateShipmentWiseCosts(rec) {
            try {
                log.debug('calculateShipmentWiseCosts', 'Starting shipment-wise calculation');

                const totalLandedCost = parseFloat(rec.getValue({
                    fieldId: CONFIG.FIELDS.TOTAL_LANDED_COST
                })) || 0;

                if (totalLandedCost === 0) {
                    log.debug('calculateShipmentWiseCosts', 'Total Landed Cost is 0, skipping calculations');
                    return;
                }

                const itemLineCount = rec.getLineCount({ sublistId: CONFIG.SUBLISTS.ITEMS });

                if (itemLineCount === 0) {
                    log.debug('calculateShipmentWiseCosts', 'No items to calculate');
                    return;
                }

                // Step 1: Identify unique Item Receipts
                const uniqueIRs = {};
                for (let i = 0; i < itemLineCount; i++) {
                    const irRef = rec.getSublistValue({
                        sublistId: CONFIG.SUBLISTS.ITEMS,
                        fieldId: CONFIG.ITEMS_FIELDS.ITEM_RECEIPT_REF,
                        line: i
                    });

                    if (irRef) {
                        uniqueIRs[irRef] = true;
                    }
                }

                const irIds = Object.keys(uniqueIRs);
                log.debug('calculateShipmentWiseCosts', 'Found ' + irIds.length + ' unique Item Receipt(s)');

                // If no IR references, fall back to single-shipment calculation
                if (irIds.length === 0) {
                    log.debug('calculateShipmentWiseCosts', 'No IR references found, using single-shipment calculation');
                    calculateItemCosts(rec);
                    return;
                }

                // Step 2: Calculate costs for each shipment
                irIds.forEach(function (irId) {
                    log.debug('calculateShipmentWiseCosts', 'Processing shipment IR: ' + irId);

                    // Calculate total landed cost for this shipment
                    let shipmentLandedCost = 0;
                    const costLineCount = rec.getLineCount({ sublistId: CONFIG.SUBLISTS.LANDED_COST });

                    for (let i = 0; i < costLineCount; i++) {
                        const costIRRef = rec.getSublistValue({
                            sublistId: CONFIG.SUBLISTS.LANDED_COST,
                            fieldId: CONFIG.LANDED_COST_FIELDS.ITEM_RECEIPT_REF,
                            line: i
                        });

                        if (costIRRef == irId) {
                            const amount = parseFloat(rec.getSublistValue({
                                sublistId: CONFIG.SUBLISTS.LANDED_COST,
                                fieldId: CONFIG.LANDED_COST_FIELDS.AMOUNT,
                                line: i
                            })) || 0;

                            shipmentLandedCost += amount;
                        }
                    }

                    // Calculate total price for this shipment
                    let shipmentTotalPrice = 0;

                    for (let i = 0; i < itemLineCount; i++) {
                        const itemIRRef = rec.getSublistValue({
                            sublistId: CONFIG.SUBLISTS.ITEMS,
                            fieldId: CONFIG.ITEMS_FIELDS.ITEM_RECEIPT_REF,
                            line: i
                        });

                        if (itemIRRef == irId) {
                            const poRate = parseFloat(rec.getSublistValue({
                                sublistId: CONFIG.SUBLISTS.ITEMS,
                                fieldId: CONFIG.ITEMS_FIELDS.PO_RATE,
                                line: i
                            })) || 0;

                            const qtyReceived = parseFloat(rec.getSublistValue({
                                sublistId: CONFIG.SUBLISTS.ITEMS,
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
                        ': Landed Cost=' + shipmentLandedCost +
                        ', Total Price=' + shipmentTotalPrice +
                        ', Ratio=' + landedCostRatio.toFixed(4)
                    );

                    // Apply costs to items in this shipment
                    for (let i = 0; i < itemLineCount; i++) {
                        const itemIRRef = rec.getSublistValue({
                            sublistId: CONFIG.SUBLISTS.ITEMS,
                            fieldId: CONFIG.ITEMS_FIELDS.ITEM_RECEIPT_REF,
                            line: i
                        });

                        if (itemIRRef == irId) {
                            const poRate = parseFloat(rec.getSublistValue({
                                sublistId: CONFIG.SUBLISTS.ITEMS,
                                fieldId: CONFIG.ITEMS_FIELDS.PO_RATE,
                                line: i
                            })) || 0;

                            const qtyReceived = parseFloat(rec.getSublistValue({
                                sublistId: CONFIG.SUBLISTS.ITEMS,
                                fieldId: CONFIG.ITEMS_FIELDS.QTY_RECEIVED,
                                line: i
                            })) || 0;

                            const unitLandedCost = poRate * landedCostRatio;
                            const totalUnitCost = poRate + unitLandedCost;
                            const amount = totalUnitCost * qtyReceived;

                            log.debug('calculateShipmentWiseCosts',
                                'Line ' + i +
                                ': PO_RATE=' + poRate +
                                ', QTY=' + qtyReceived +
                                ', ULC=' + unitLandedCost.toFixed(2) +
                                ', TUC=' + totalUnitCost.toFixed(2) +
                                ', Amount=' + amount.toFixed(2)
                            );

                            rec.selectLine({
                                sublistId: CONFIG.SUBLISTS.ITEMS,
                                line: i
                            });

                            rec.setCurrentSublistValue({
                                sublistId: CONFIG.SUBLISTS.ITEMS,
                                fieldId: CONFIG.ITEMS_FIELDS.UNIT_LANDED_COST,
                                value: unitLandedCost
                            });

                            rec.setCurrentSublistValue({
                                sublistId: CONFIG.SUBLISTS.ITEMS,
                                fieldId: CONFIG.ITEMS_FIELDS.TOTAL_UNIT_COST,
                                value: totalUnitCost
                            });

                            rec.setCurrentSublistValue({
                                sublistId: CONFIG.SUBLISTS.ITEMS,
                                fieldId: CONFIG.ITEMS_FIELDS.AMOUNT,
                                value: amount
                            });

                            rec.commitLine({
                                sublistId: CONFIG.SUBLISTS.ITEMS
                            });
                        }
                    }
                });

                log.audit('calculateShipmentWiseCosts', 'Successfully calculated costs for ' + irIds.length + ' shipment(s)');

            } catch (e) {
                log.error('calculateShipmentWiseCosts', 'Error: ' + e.message);
            }
        }

        /**
         * Calculates and distributes landed costs to items (LEGACY - Single Shipment)
         * Used when no Item Receipt references are present
         * @param {Object} rec - Current record
         */
        function calculateItemCosts(rec) {
            try {
                log.debug('calculateItemCosts', 'Starting single-shipment calculation');

                const totalLandedCost = parseFloat(rec.getValue({
                    fieldId: CONFIG.FIELDS.TOTAL_LANDED_COST
                })) || 0;

                if (totalLandedCost === 0) {
                    log.debug('calculateItemCosts', 'Total Landed Cost is 0, skipping calculations');
                    return;
                }

                const lineCount = rec.getLineCount({ sublistId: CONFIG.SUBLISTS.ITEMS });

                if (lineCount === 0) {
                    log.debug('calculateItemCosts', 'No items to calculate');
                    return;
                }

                let totalPrice = 0;

                for (let i = 0; i < lineCount; i++) {
                    const poRate = parseFloat(rec.getSublistValue({
                        sublistId: CONFIG.SUBLISTS.ITEMS,
                        fieldId: CONFIG.ITEMS_FIELDS.PO_RATE,
                        line: i
                    })) || 0;

                    const qtyReceived = getAllocationQuantity(rec, i);

                    totalPrice += (qtyReceived * poRate);
                }

                if (totalPrice === 0) {
                    log.debug('calculateItemCosts', 'Total Price is 0, cannot calculate');
                    return;
                }

                log.debug('calculateItemCosts', 'Total Landed Cost: ' + totalLandedCost + ', Total Price: ' + totalPrice);

                for (let i = 0; i < lineCount; i++) {
                    const poRate = parseFloat(rec.getSublistValue({
                        sublistId: CONFIG.SUBLISTS.ITEMS,
                        fieldId: CONFIG.ITEMS_FIELDS.PO_RATE,
                        line: i
                    })) || 0;

                    const qtyReceived = getAllocationQuantity(rec, i);

                    const unitLandedCost = (totalLandedCost / totalPrice) * poRate;
                    const totalUnitCost = unitLandedCost + poRate;
                    const amount = totalUnitCost * qtyReceived;

                    log.debug('calculateItemCosts', 'Line ' + i + ': PO_RATE=' + poRate + ', QTY=' + qtyReceived + ', ULC=' + unitLandedCost.toFixed(2) + ', TUC=' + totalUnitCost.toFixed(2) + ', Amount=' + amount.toFixed(2));

                    rec.selectLine({
                        sublistId: CONFIG.SUBLISTS.ITEMS,
                        line: i
                    });

                    rec.setCurrentSublistValue({
                        sublistId: CONFIG.SUBLISTS.ITEMS,
                        fieldId: CONFIG.ITEMS_FIELDS.UNIT_LANDED_COST,
                        value: unitLandedCost
                    });

                    rec.setCurrentSublistValue({
                        sublistId: CONFIG.SUBLISTS.ITEMS,
                        fieldId: CONFIG.ITEMS_FIELDS.TOTAL_UNIT_COST,
                        value: totalUnitCost
                    });

                    rec.setCurrentSublistValue({
                        sublistId: CONFIG.SUBLISTS.ITEMS,
                        fieldId: CONFIG.ITEMS_FIELDS.AMOUNT,
                        value: amount
                    });

                    rec.commitLine({
                        sublistId: CONFIG.SUBLISTS.ITEMS
                    });
                }

                log.debug('calculateItemCosts', 'Successfully calculated costs for ' + lineCount + ' items');

            } catch (e) {
                log.error('calculateItemCosts', 'Error: ' + e.message);
            }
        }

        function getAllocationQuantity(rec, line) {
            const qtyReceived = parseFloat(rec.getSublistValue({
                sublistId: CONFIG.SUBLISTS.ITEMS,
                fieldId: CONFIG.ITEMS_FIELDS.QTY_RECEIVED,
                line: line
            })) || 0;
            const receiptRef = rec.getSublistValue({
                sublistId: CONFIG.SUBLISTS.ITEMS,
                fieldId: CONFIG.ITEMS_FIELDS.ITEM_RECEIPT_REF,
                line: line
            });
            if (receiptRef) return qtyReceived;
            return parseFloat(rec.getSublistValue({
                sublistId: CONFIG.SUBLISTS.ITEMS,
                fieldId: CONFIG.ITEMS_FIELDS.QTY_EXPECTED,
                line: line
            })) || qtyReceived;
        }

        /**
         * Main calculation function - Intelligently chooses between shipment-wise or single calculation
         * @param {Object} rec - Current record (optional, will get current if not provided)
         */
        function manuallyCalculateCosts(rec) {
            try {
                if (!rec) {
                    rec = currentRecord.get();
                }

                console.log('=== MANUAL CALCULATION STARTED ===');
                console.log('Step 1: Calculating Total Landed Cost...');
                calculateTotalLandedCost(rec);

                console.log('Step 2: Calculating Item Costs...');

                // Check if we have Item Receipt references
                const itemLineCount = rec.getLineCount({ sublistId: CONFIG.SUBLISTS.ITEMS });
                let hasIRReferences = false;

                for (let i = 0; i < itemLineCount; i++) {
                    const irRef = rec.getSublistValue({
                        sublistId: CONFIG.SUBLISTS.ITEMS,
                        fieldId: CONFIG.ITEMS_FIELDS.ITEM_RECEIPT_REF,
                        line: i
                    });

                    if (irRef) {
                        hasIRReferences = true;
                        break;
                    }
                }

                if (hasIRReferences) {
                    console.log('Multi-shipment mode detected - calculating costs per shipment...');
                    calculateShipmentWiseCosts(rec);
                } else {
                    console.log('Single-shipment mode - calculating costs for all items together...');
                    calculateItemCosts(rec);
                }

                console.log('=== CALCULATION COMPLETED ===');

            } catch (e) {
                log.error('manuallyCalculateCosts', 'Error: ' + e.message);
                alert('Error during calculation: ' + e.message);
            }
        }

        /**
         * Wrapper function for recalculation button
         */
        function recalc() {
            try {
                const rec = currentRecord.get();
                manuallyCalculateCosts(rec);
            } catch (e) {
                console.error('Recalculation error:', e.message);
                alert('Recalculation error: ' + e.message);
            }
        }

        // Make functions available globally for custom buttons
        if (typeof window !== 'undefined') {
            window.recalc = recalc;
            window.syncItemReceiptsNew = syncItemReceiptsNew;
            window.manuallyCalculateCosts = function () {
                try {
                    const rec = currentRecord.get();
                    manuallyCalculateCosts(rec);
                } catch (e) {
                    console.error('Manual calculation error:', e.message);
                    alert('Error: ' + e.message);
                }
            };
            window.syncItemReceipts = syncItemReceipts;
        }

        // ===========================
        // SYNC FUNCTIONS (Custom Button Handlers)
        // ===========================

        /**
         * NEW: Syncs Item Receipts - finds new IRs and adds them to LC Master
         * Called from custom button
         */
        /**
         * Legacy sync function (backwards compatibility)
         */
        function syncItemReceipts() {
            // Redirect to new sync function
            syncItemReceiptsNew();
        }


        /**
         * NEW FUNCTION: Sync Item Receipts - Main handler for the button
         * Calls Suitelet to sync landed costs to Item Receipts
         */
        function syncItemReceiptsNew() {
            try {
                log.audit('syncItemReceiptsNew', 'Starting Item Receipt sync process');

                const rec = currentRecord.get();
                const lcMasterId = rec.id;

                if (!lcMasterId) {
                    dialog.alert({
                        title: 'Error',
                        message: 'Please save the LC Master record before syncing Item Receipts.'
                    });
                    return;
                }

                // Check if there are any landed costs with Item Receipt references
                const landedCostSublistId = CONFIG.SUBLISTS.LANDED_COST;
                const lineCount = rec.getLineCount({ sublistId: landedCostSublistId });
                let hasTaggedCosts = false;

                for (let i = 0; i < lineCount; i++) {
                    const irRef = rec.getSublistValue({
                        sublistId: landedCostSublistId,
                        fieldId: CONFIG.LANDED_COST_FIELDS.ITEM_RECEIPT_REF,
                        line: i
                    });

                    if (irRef) {
                        hasTaggedCosts = true;
                        break;
                    }
                }

                if (!hasTaggedCosts) {
                    dialog.alert({
                        title: 'No Costs to Sync',
                        message: 'No landed costs are tagged to Item Receipts. Please tag costs to Item Receipts before syncing.'
                    });
                    return;
                }

                // 1) Confirm — this dialog auto-closes on user action
                // Show confirmation dialog
                dialog.confirm({
                    title: 'Sync Item Receipts',
                    message: 'This will push all landed costs tagged to Item Receipts back to those receipts and recalculate costs.\n\n' +
                        'This may take a moment. Continue?'
                }).then(function (confirmed) {
                    if (!confirmed) return;
                    // 2) Run the Suitelet with a loader banner
                    return executeSyncToItemReceipts(lcMasterId);
                }).catch(function (error) {
                    log.error('syncItemReceiptsNew', 'Dialog error: ' + error);
                });

            } catch (e) {
                log.error('syncItemReceiptsNew', 'Error: ' + e.message);
                dialog.alert({
                    title: 'Error',
                    message: 'An error occurred: ' + e.message
                });
            }
        }

        // ===========================
        // UNTRACKED BILLS DETECTION
        // ===========================

        /**
         * NEW: Checks for untracked bills and adds them to Landed Cost sublist
         * Called on pageInit in edit mode
         * Logic: Get all bills based on PO Number, skip bills that are already in sublist, add the rest
         * @param {Object} rec - Current record
         * @param {Number} vendorId - Vendor internal ID
         * @param {Number} poId - Purchase Order internal ID
         */
        function checkAndAddUntrackedBills(rec, vendorId, poId) {
            try {
                log.audit('checkAndAddUntrackedBills', 'Starting untracked bills detection...');

                // Step 1: Fetch ALL vendor bills for this PO Number
                const allVendorBills = fetchVendorBills(vendorId, poId);

                if (!allVendorBills || allVendorBills.length === 0) {
                    log.audit('checkAndAddUntrackedBills', 'No vendor bills found for PO Number');
                    return;
                }

                log.audit('checkAndAddUntrackedBills', 'Found ' + allVendorBills.length + ' total bill(s) from vendor bill search');

                // Step 2: Get existing bills from the sublist
                const existingBillIds = new Set();
                const lineCount = rec.getLineCount({ sublistId: CONFIG.SUBLISTS.LANDED_COST });

                for (let i = 0; i < lineCount; i++) {
                    const tranNum = rec.getSublistValue({
                        sublistId: CONFIG.SUBLISTS.LANDED_COST,
                        fieldId: CONFIG.LANDED_COST_FIELDS.TRANSACTION_NUMBER,
                        line: i
                    });

                    if (tranNum) {
                        existingBillIds.add(tranNum.toString());
                    }
                }

                log.audit('checkAndAddUntrackedBills', 'Found ' + existingBillIds.size + ' existing bill(s) in sublist');

                // Step 3: Filter to ONLY untracked bills (bills not in sublist)
                const untrackedBills = allVendorBills.filter(function (bill) {
                    const billKey = bill.billId ? bill.billId.toString() : null;
                    if (!billKey) return false;

                    // If bill is NOT in sublist, it's untracked
                    const isUntracked = !existingBillIds.has(billKey);

                    if (isUntracked) {
                        log.audit('checkAndAddUntrackedBills', 'Untracked bill found: ' + bill.tranId + ' (ID: ' + billKey + ')');
                    }

                    return isUntracked;
                });

                if (untrackedBills.length === 0) {
                    log.audit('checkAndAddUntrackedBills', 'No untracked bills found. All bills are already in the sublist.');
                    return;
                }

                log.audit('checkAndAddUntrackedBills', 'Found ' + untrackedBills.length + ' untracked bill(s) to add');

                // Step 4: Match untracked bills to Item Receipts (if PO exists)
                let itemReceipts = [];
                if (poId) {
                    itemReceipts = fetchItemReceiptsFromPO(poId);
                }

                const matchedUntrackedBills = matchBillsToItemReceipts(untrackedBills, itemReceipts);

                // Step 5: Add untracked bills to sublist
                for (let i = 0; i < matchedUntrackedBills.length; i++) {
                    const cost = matchedUntrackedBills[i];

                    rec.selectNewLine({
                        sublistId: CONFIG.SUBLISTS.LANDED_COST
                    });

                    // Set cost source = Vendor Bill (2)
                    rec.setCurrentSublistValue({
                        sublistId: CONFIG.SUBLISTS.LANDED_COST,
                        fieldId: CONFIG.LANDED_COST_FIELDS.COST_SOURCE,
                        value: '2', // 2 = Vendor Bill, 1 = Item Receipt
                        ignoreFieldChange: true
                    });

                    if (cost.billId) {
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.LANDED_COST,
                            fieldId: CONFIG.LANDED_COST_FIELDS.TRANSACTION_NUMBER,
                            value: cost.billId,
                            ignoreFieldChange: true
                        });
                    }

                    if (cost.costCategory) {
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.LANDED_COST,
                            fieldId: CONFIG.LANDED_COST_FIELDS.COST_CATEGORY,
                            value: cost.costCategory,
                            ignoreFieldChange: true
                        });
                    }

                    rec.setCurrentSublistValue({
                        sublistId: CONFIG.SUBLISTS.LANDED_COST,
                        fieldId: CONFIG.LANDED_COST_FIELDS.AMOUNT,
                        value: cost.totalAmount || 0,
                        ignoreFieldChange: true
                    });

                    if (cost.currency) {
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.LANDED_COST,
                            fieldId: CONFIG.LANDED_COST_FIELDS.CURRENCY,
                            value: cost.currency,
                            ignoreFieldChange: true
                        });
                    }

                    if (cost.exchangeRate) {
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.LANDED_COST,
                            fieldId: CONFIG.LANDED_COST_FIELDS.EXCHANGE_RATE,
                            value: cost.exchangeRate,
                            ignoreFieldChange: true
                        });
                    }

                    // Set Effective Date
                    if (cost.tranDate) {
                        try {
                            const dateValue = parseDateString(cost.tranDate);
                            rec.setCurrentSublistValue({
                                sublistId: CONFIG.SUBLISTS.LANDED_COST,
                                fieldId: CONFIG.LANDED_COST_FIELDS.EFFECTIVE_DATE,
                                value: dateValue,
                                ignoreFieldChange: true
                            });
                        } catch (dateError) {
                            log.debug('checkAndAddUntrackedBills', 'Could not parse date: ' + cost.tranDate);
                        }
                    }

                    // NEW: Set matched IR reference and shipment (if matched)
                    if (cost.matchedIRId) {
                        rec.setCurrentSublistValue({
                            sublistId: CONFIG.SUBLISTS.LANDED_COST,
                            fieldId: CONFIG.LANDED_COST_FIELDS.ITEM_RECEIPT_REF,
                            value: cost.matchedIRId,
                            ignoreFieldChange: true
                        });

                        if (cost.matchedShipmentNo) {
                            rec.setCurrentSublistValue({
                                sublistId: CONFIG.SUBLISTS.LANDED_COST,
                                fieldId: CONFIG.LANDED_COST_FIELDS.SHIPMENT_NO,
                                value: cost.matchedShipmentNo,
                                ignoreFieldChange: true
                            });
                        }
                    }

                    rec.commitLine({
                        sublistId: CONFIG.SUBLISTS.LANDED_COST
                    });

                    log.audit('checkAndAddUntrackedBills', 'Added untracked bill: ' + cost.tranId +
                        ' (Category: ' + (cost.costCategory || 'N/A') +
                        ', Amount: ' + (cost.totalAmount || 0) +
                        ', Matched IR: ' + (cost.matchedIRNumber || 'None') + ')');
                }

                log.audit('checkAndAddUntrackedBills', 'Successfully added ' + matchedUntrackedBills.length + ' untracked bill(s)');

                // Show notification to user
                dialog.alert({
                    title: 'Untracked Bills Added',
                    message: 'Found and added ' + matchedUntrackedBills.length + ' untracked bill(s) to Landed Cost sublist. Please review and save.'
                });

            } catch (e) {
                log.error('checkAndAddUntrackedBills', 'Error: ' + e.message + '\n' + e.stack);
                // Don't throw - allow page to load even if this fails
                console.error('Error checking untracked bills: ' + e.message);
            }
        }

        // ===========================
        // UTILITY FUNCTIONS
        // ===========================

        /**
         * Parses date string to Date object
         * @param {String} dateString - Date string to parse
         * @returns {Date|null} Parsed date or null
         */
        function parseDateString(dateString) {
            if (!dateString) {
                return null;
            }

            // Check if it's in DD/MM/YYYY format
            const ddmmyyyyPattern = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
            const match = dateString.match(ddmmyyyyPattern);

            if (match) {
                const day = parseInt(match[1], 10);
                const month = parseInt(match[2], 10) - 1; // Month is 0-indexed in Date()
                const year = parseInt(match[3], 10);

                // Create Date object in local timezone to avoid date shifts
                const dateObj = new Date(year, month, day);

                if (!isNaN(dateObj.getTime())) {
                    return dateObj;
                }
            }

            // Try to parse ISO format or other date strings
            const parsed = new Date(dateString);
            if (!isNaN(parsed.getTime())) {
                return parsed;
            }

            return null;
        }

        // ===========================
        // HELPER FUNCTIONS
        // ===========================

        /**
         * Execute the sync by calling the Suitelet
         * @param {String} lcMasterId - LC Master record ID
         */
        function executeSyncToItemReceipts(lcMasterId) {
            try {
                log.audit('executeSyncToItemReceipts', 'Calling Suitelet for LC Master: ' + lcMasterId);

                // Get Suitelet URL
                const suiteletUrl = url.resolveScript({
                    scriptId: CONFIG.SUITELET.SCRIPT_ID,
                    deploymentId: CONFIG.SUITELET.DEPLOYMENT_ID,
                    params: {
                        lcMasterId: lcMasterId
                    }
                });

                // Call the Suitelet
                const response = https.get({
                    url: suiteletUrl
                });

                // Parse response
                const result = JSON.parse(response.body);

                if (result.success) {
                    // Check if there were any failures
                    if (result.failedCount > 0) {
                        // Show detailed error message for failures using HTML
                        let errorMessage = '<div style="font-family: Arial, sans-serif; line-height: 1.6;">';
                        errorMessage += '<h3 style="color: #d9534f; margin-bottom: 10px;">⚠️ SYNC FAILED - DUPLICATE COST CATEGORIES DETECTED</h3>';
                        errorMessage += '<p><strong>❌ Problem:</strong> You are trying to sync cost categories that already exist on Item Receipts.</p>';

                        // Show which Item Receipts failed and why
                        if (result.details && result.details.length > 0) {
                            const duplicateErrors = result.details.filter(d => d.status === 'failed' && d.duplicates);

                            if (duplicateErrors.length > 0) {
                                errorMessage += '<hr style="border: 1px solid #ddd; margin: 15px 0;">';
                                errorMessage += '<h4 style="color: #333;">📋 AFFECTED ITEM RECEIPTS:</h4>';

                                duplicateErrors.forEach(function (detail) {
                                    errorMessage += '<div style="background-color: #fff3cd; padding: 10px; margin: 10px 0; border-left: 4px solid #ffc107;">';
                                    errorMessage += '<p style="margin: 5px 0;"><strong>📦 Item Receipt ID: ' + detail.itemReceiptId + '</strong></p>';

                                    if (detail.duplicates && detail.duplicates.length > 0) {
                                        detail.duplicates.forEach(function (dup) {
                                            // Show category name if available, otherwise just ID
                                            const categoryDisplay = dup.categoryName ?
                                                dup.categoryName + ' (ID: ' + dup.categoryId + ')' :
                                                'Category ' + dup.categoryId;

                                            errorMessage += '<div style="margin-left: 15px; margin-top: 8px;">';
                                            errorMessage += '<p style="margin: 3px 0;"><strong>⚡ Cost Category:</strong> ' + categoryDisplay + '</p>';
                                            if (dup.existingAmount) {
                                                errorMessage += '<p style="margin: 3px 0; margin-left: 20px;">• Already Synced Amount: <strong>$' + dup.existingAmount + '</strong></p>';
                                            }
                                            if (dup.newAmount) {
                                                errorMessage += '<p style="margin: 3px 0; margin-left: 20px;">• New Amount (trying to sync): <strong>$' + dup.newAmount + '</strong></p>';
                                            }
                                            errorMessage += '<p style="margin: 3px 0; margin-left: 20px; color: #d9534f;">• Problem: ' + dup.message + '</p>';
                                            errorMessage += '</div>';
                                        });
                                    }
                                    errorMessage += '</div>';
                                });

                                errorMessage += '<hr style="border: 1px solid #ddd; margin: 15px 0;">';
                                errorMessage += '<h4 style="color: #5cb85c;">✅ SOLUTION:</h4>';
                                errorMessage += '<ol style="line-height: 1.8;">';
                                errorMessage += '<li>Go to <strong>LC Master Landed Cost sublist</strong></li>';
                                errorMessage += '<li>Find the duplicate cost categories listed above</li>';
                                errorMessage += '<li>Either:<ul><li>Remove the duplicate lines, OR</li><li>Change the cost category to a different one</li></ul></li>';
                                errorMessage += '<li>Save the record</li>';
                                errorMessage += '<li>Click "Sync Item Receipts" again</li>';
                                errorMessage += '</ol>';
                            }
                        }

                        errorMessage += '<hr style="border: 1px solid #ddd; margin: 15px 0;">';
                        errorMessage += '<h4 style="color: #333;">📊 SYNC RESULTS:</h4>';
                        errorMessage += '<p>✓ Successfully Synced: <strong>' + result.syncedCount + '</strong> Item Receipt(s)</p>';
                        errorMessage += '<p>✗ Failed: <strong style="color: #d9534f;">' + result.failedCount + '</strong> Item Receipt(s)</p>';
                        errorMessage += '</div>';

                        dialog.alert({
                            title: 'Sync Failed - Duplicate Cost Categories',
                            message: errorMessage
                        });

                    } else {
                        // All successful - show success message using HTML
                        let successMessage = '<div style="font-family: Arial, sans-serif; line-height: 1.6;">';
                        successMessage += '<h3 style="color: #5cb85c; margin-bottom: 10px;">✅ SYNC COMPLETED SUCCESSFULLY!</h3>';
                        successMessage += '<hr style="border: 1px solid #ddd; margin: 10px 0;">';
                        successMessage += '<h4 style="color: #333;">📊 Results:</h4>';
                        successMessage += '<p>✓ Successfully synced <strong>' + result.syncedCount + '</strong> Item Receipt(s)</p>';
                        successMessage += '<p>✓ All landed costs have been pushed to Item Receipts</p>';
                        successMessage += '<p>✓ LC Master costs have been recalculated</p>';
                        successMessage += '<hr style="border: 1px solid #ddd; margin: 10px 0;">';
                        successMessage += '<p style="color: #0275d8;"><em>The page will now reload to show updated data.</em></p>';
                        successMessage += '</div>';

                        dialog.alert({
                            title: 'Sync Complete',
                            message: successMessage
                        }).then(function () {
                            // Reload the page to show updated data
                            location.reload();
                        });
                    }
                } else {
                    // Show error message using HTML
                    let generalError = '<div style="font-family: Arial, sans-serif; line-height: 1.6;">';
                    generalError += '<h3 style="color: #d9534f; margin-bottom: 10px;">❌ Sync Failed</h3>';
                    generalError += '<p><strong>⚠️ An error occurred during sync:</strong></p>';
                    generalError += '<div style="background-color: #f8d7da; padding: 10px; margin: 10px 0; border-left: 4px solid #d9534f;">';
                    generalError += '<p style="margin: 5px 0; color: #721c24;">' + result.error + '</p>';
                    generalError += '</div>';
                    generalError += '<p><em>Please contact your administrator if this issue persists.</em></p>';
                    generalError += '</div>';

                    dialog.alert({
                        title: 'Sync Failed',
                        message: generalError
                    });
                }

            } catch (e) {
                log.error('executeSyncToItemReceipts', 'Error calling Suitelet: ' + e.message);
                dialog.alert({
                    title: 'Error',
                    message: 'Failed to sync Item Receipts: ' + e.message
                });
            }
        }

        /**
         * Populate items from Purchase Order and Item Receipts
         * @param {Object} rec - Current record
         * @param {String} poId - Purchase Order ID
         */
        /**
         * Helper: Count total items across all Item Receipts or PO
         * @param {Array} itemReceipts - Array of Item Receipt data
         * @param {Object} poData - PO data (if no IRs)
         * @returns {Number} Total item count
         */
        function countTotalItems(itemReceipts, poData) {
            if (itemReceipts && itemReceipts.length > 0) {
                // Count items across all IRs
                return itemReceipts.reduce(function (total, ir) {
                    return total + (ir.items ? ir.items.length : 0);
                }, 0);
            } else if (poData && poData.items) {
                // Count items in PO
                return poData.items.length;
            }
            return 0;
        }

        /**
         * Call Suitelet to populate items server-side (for large POs)
         * @param {Object} rec - Current record
         * @param {Number} poId - Purchase Order ID
         * @param {Array} itemReceipts - Array of Item Receipt data
         * @param {String} mode - 'ir' for Item Receipts, 'po' for PO only
         */
        function callPopulateSuitelet(rec, poId, itemReceipts, mode) {
            try {
                const lcMasterId = rec.id;

                if (!lcMasterId) {
                    throw new Error('Please save the LC Master record first before populating large item lists.');
                }

                log.audit('callPopulateSuitelet', 'Calling suitelet for LC Master: ' + lcMasterId + ', PO: ' + poId + ', Mode: ' + mode);

                // Show progress message
                dialog.alert({
                    title: 'Processing Items',
                    message: 'Processing items server-side. This may take 10-30 seconds.\n\nThe page will reload automatically when complete.'
                });

                // Build suitelet URL
                const suiteletUrl = url.resolveScript({
                    scriptId: CONFIG.POPULATE_SUITELET.SCRIPT_ID,
                    deploymentId: CONFIG.POPULATE_SUITELET.DEPLOYMENT_ID,
                    returnExternalUrl: false,
                    params: {
                        lcMasterId: lcMasterId,
                        poId: poId,
                        mode: mode,
                        itemReceipts: mode === 'ir' ? JSON.stringify(itemReceipts) : null
                    }
                });

                log.debug('callPopulateSuitelet', 'Suitelet URL: ' + suiteletUrl);

                // Call suitelet via HTTPS
                const response = https.get({
                    url: suiteletUrl
                });

                log.debug('callPopulateSuitelet', 'Response code: ' + response.code);

                if (response.code === 200) {
                    const result = JSON.parse(response.body);

                    if (result.success) {
                        log.audit('callPopulateSuitelet', 'Success: ' + result.message);

                        // Show success dialog and reload
                        dialog.alert({
                            title: 'Success',
                            message: result.message
                        }).then(function () {
                            // Reload the page to show populated items
                            window.location.reload();
                        });
                    } else {
                        throw new Error(result.message || 'Suitelet returned error');
                    }
                } else {
                    throw new Error('Suitelet request failed with status: ' + response.code);
                }

            } catch (e) {
                log.error('callPopulateSuitelet', 'Error: ' + e.message);
                dialog.alert({
                    title: 'Error',
                    message: 'Failed to populate items via suitelet: ' + e.message
                });
            }
        }

        /**
         * ENHANCED: Populate from Purchase Order with smart routing
         * - Small POs (<100 items): Client-side processing (instant)
         * - Large POs (>=100 items): Server-side processing via suitelet
         * @param {Object} rec - Current record
         * @param {Number} poId - Purchase Order ID
         */
        function populateFromPurchaseOrder(rec, poId) {
            try {
                // Check if Item Receipts exist for this PO
                const itemReceipts = fetchItemReceiptsFromPO(poId);
                let mode = 'po'; // Default to PO mode
                let useItemReceipts = false;

                if (itemReceipts && itemReceipts.length > 0) {
                    // Ask user which method to use
                    const message = 'Found ' + itemReceipts.length + ' Item Receipt(s) for this PO.\n\n' +
                        'How do you want to populate items?\n\n' +
                        'OK = Use Item Receipts (recommended for partial shipments)\n' +
                        'Cancel = Use full PO (legacy mode)';

                    useItemReceipts = confirm(message);
                    mode = useItemReceipts ? 'ir' : 'po';
                }

                // Count total items
                let totalItemCount = 0;
                let poData = null;

                if (useItemReceipts && itemReceipts.length > 0) {
                    totalItemCount = countTotalItems(itemReceipts, null);
                } else {
                    poData = fetchPOItems(poId);
                    totalItemCount = countTotalItems(null, poData);
                }

                log.audit('populateFromPurchaseOrder', 'Total item count: ' + totalItemCount);

                // SMART ROUTING: Check item count threshold
                if (totalItemCount >= CONFIG.PERFORMANCE.ITEM_COUNT_THRESHOLD) {
                    log.audit('populateFromPurchaseOrder', 'Large PO detected (' + totalItemCount + ' items). Using server-side processing.');

                    // Confirm with user
                    const confirmMessage = 'This PO has ' + totalItemCount + ' items.\n\n' +
                        'To prevent browser freezing, items will be processed on the server.\n\n' +
                        'This will take approximately ' + Math.ceil(totalItemCount / 100) + '-' + Math.ceil(totalItemCount / 50) + ' seconds.\n\n' +
                        'Continue?';

                    const confirmed = confirm(confirmMessage);

                    if (confirmed) {
                        // Use suitelet for large POs
                        callPopulateSuitelet(rec, poId, itemReceipts, mode);
                    }
                } else {
                    // Small PO - use client-side processing (instant)
                    log.audit('populateFromPurchaseOrder', 'Small PO detected (' + totalItemCount + ' items). Using client-side processing.');

                    if (useItemReceipts && itemReceipts.length > 0) {
                        populateItemsFromItemReceipts(rec, itemReceipts);
                        log.audit('populateFromPurchaseOrder', 'Populated from ' + itemReceipts.length + ' Item Receipt(s)');
                    } else {
                        populatePOItems(rec, poData);
                        log.audit('populateFromPurchaseOrder', 'Populated from PO (legacy mode)');
                    }
                }

            } catch (e) {
                log.error('populateFromPurchaseOrder', 'Error: ' + e.message);
                dialog.alert({
                    title: 'Error',
                    message: 'Failed to populate items: ' + e.message
                });
            }
        }

        /**
         * Populate landed costs from vendor bills
         * Uses PO Number only (LC Number removed)
         * @param {Object} rec - Current record
         * @param {String} vendorId - Vendor ID
         */
        function populateLandedCostsFromBills(rec, vendorId) {
            try {
                // Get PO ID
                const poId = rec.getValue({ fieldId: CONFIG.FIELDS.PO_NUMBER });

                // Fetch vendor bills (PO Number only)
                const vendorBills = fetchVendorBills(vendorId, poId);

                if (!vendorBills || vendorBills.length === 0) {
                    log.debug('populateLandedCostsFromBills', 'No vendor bills found');
                    clearLandedCostSublist(rec);
                    console.log('No vendor bills with landed costs found.');
                    return;
                }

                // NEW: Get Item Receipts for matching
                let itemReceipts = [];
                if (poId) {
                    itemReceipts = fetchItemReceiptsFromPO(poId);
                }

                // NEW: Match bills to Item Receipts
                const matchedBills = matchBillsToItemReceipts(vendorBills, itemReceipts);

                populateLandedCosts(rec, matchedBills, poId);
                manuallyCalculateCosts(rec);
                log.debug('populateLandedCostsFromBills', 'Successfully loaded ' + matchedBills.length + ' landed cost entries');
                console.log('Successfully loaded ' + matchedBills.length + ' landed cost entries.');


            } catch (e) {
                log.error('populateLandedCostsFromBills', 'Error: ' + e.message);
                dialog.alert({
                    title: 'Error',
                    message: 'Failed to populate costs: ' + e.message
                });
            }
        }


        // ===========================
        // EXPORTS
        // ===========================

        return {
            pageInit: pageInit,
            fieldChanged: fieldChanged,
            sublistChanged: sublistChanged,
            validateLine: validateLine,
            lineInit: lineInit,
            saveRecord: saveRecord,
            syncItemReceipts: syncItemReceipts,
            syncItemReceiptsNew: syncItemReceiptsNew
        };
    });
