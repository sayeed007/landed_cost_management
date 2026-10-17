/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 * @NModuleScope SameAccount
 *
 * LC Master - Sync Item Receipts Suitelet
 * 
 * Purpose: Handles the "Sync Item Receipts" button action from LC Master record
 * 
 * This Suitelet:
 * 1. Receives LC Master ID from client script
 * 2. Finds all edited landed cost lines tagged to Item Receipts
 * 3. Pushes the landed costs to their corresponding Item Receipts
 * 4. Recalculates costs on LC Master after sync
 * 5. Returns status to client for user feedback
 * 
 * Version: 1.0
 * Date: January 2025
 */

define(['N/record', 'N/search', 'N/log', 'N/runtime', 'N/redirect'],
    function (record, search, log, runtime, redirect) {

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
                ITEM_RECEIPTS: 'custrecord_lc_item_receipts'
            },
            SUBLISTS: {
                ITEMS: 'recmachcustrecord_lc_item_parent',
                LANDED_COST: 'recmachcustrecord_lc_master_landed_cost'
            },
            ITEMS_FIELDS: {
                ITEM: 'custrecord_lc_item_item',
                QTY_RECEIVED: 'custrecord_qty_received_lc_master',
                QTY_EXPECTED: 'custrecord_qty_expected_lc_master',
                PO_RATE: 'custrecord_po_rate_lc_master',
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
                SHIPMENT_NO: 'custrecord_lc_cost_shipment_no',
            },
            ITEM_RECEIPT: {
                LC_MASTER_REF: 'custbody_ir_lc_master_ref',
                LANDED_COST_METHOD: 'landedcostmethod'
            }
        };

        /**
         * Main entry point for Suitelet
         * @param {Object} context
         */
        function onRequest(context) {
            const methodName = 'onRequest';

            try {
                const lcMasterId = context.request.parameters.lcMasterId;

                if (!lcMasterId) {
                    log.error(methodName, 'No LC Master ID provided');
                    context.response.write(JSON.stringify({
                        success: false,
                        error: 'No LC Master ID provided'
                    }));
                    return;
                }

                log.audit(methodName, 'Starting sync for LC Master ID: ' + lcMasterId);

                // Load the LC Master record
                const lcMasterRecord = record.load({
                    type: CONFIG.RECORDS.IMPORT_LC_MASTER,
                    id: lcMasterId,
                    isDynamic: false
                });

                // Step 1: Get all landed costs with Item Receipt references
                const landedCostsToSync = getLandedCostsWithIRReferences(lcMasterRecord);

                if (landedCostsToSync.length === 0) {
                    log.audit(methodName, 'No landed costs with Item Receipt references found');
                    context.response.write(JSON.stringify({
                        success: true,
                        message: 'No landed costs to sync - no costs are tagged to Item Receipts',
                        syncedCount: 0
                    }));
                    return;
                }

                log.audit(methodName, 'Found ' + landedCostsToSync.length + ' landed cost(s) to sync');

                // Step 2: Group costs by Item Receipt
                const costsByItemReceipt = groupCostsByItemReceipt(landedCostsToSync);

                // Step 3: Sync costs to each Item Receipt
                const syncResults = syncCostsToItemReceipts(costsByItemReceipt, lcMasterId);

                // >>> NEW: reload LC Master to avoid "Record has been changed"
                let lcMasterRecordFresh = record.load({
                    type: CONFIG.RECORDS.IMPORT_LC_MASTER,
                    id: lcMasterId,
                    isDynamic: false
                });

                // Step 4: Recalculate costs on fresh LC Master
                recalculateLCMasterCosts(lcMasterRecordFresh, landedCostsToSync);

                // Step 5: Save LC Master with retry on optimistic lock
                let savedId;
                for (let attempt = 0; attempt < 2; attempt++) {
                    try {
                        savedId = lcMasterRecordFresh.save({ enableSourcing: false, ignoreMandatoryFields: true });
                        break; // success
                    } catch (e) {
                        // If someone changed it between reload and save, reload once more and retry
                        if ((e.name || '').toUpperCase() === 'RCRD_HAS_BEEN_CHANGED' || /Record has been changed/i.test(e.message || '')) {
                            if (attempt === 0) {
                                lcMasterRecordFresh = record.load({
                                    type: CONFIG.RECORDS.IMPORT_LC_MASTER,
                                    id: lcMasterId,
                                    isDynamic: false
                                });
                                // re-run your recalculation to repopulate fields before retry if needed
                                recalculateLCMasterCosts(lcMasterRecordFresh, landedCostsToSync);
                                continue;
                            }
                        }
                        throw e; // bubble up other errors or second failure
                    }
                }

                log.audit(methodName, 'Sync completed successfully. LC Master saved with ID: ' + savedId);

                // Prepare detailed response message
                let responseMessage = '';
                if (syncResults.successCount > 0 && syncResults.failedCount === 0) {
                    responseMessage = 'All Item Receipts synced successfully!';
                } else if (syncResults.successCount > 0 && syncResults.failedCount > 0) {
                    responseMessage = 'Partial sync completed - some Item Receipts failed due to duplicate cost categories';
                } else if (syncResults.failedCount > 0) {
                    responseMessage = 'Sync failed - all Item Receipts have duplicate cost categories';
                }

                // Return success response with detailed information
                context.response.write(JSON.stringify({
                    success: true,
                    message: responseMessage,
                    syncedCount: syncResults.successCount,
                    failedCount: syncResults.failedCount,
                    skippedCount: syncResults.skippedCount || 0,
                    details: syncResults.details
                }));

            } catch (e) {
                log.error(methodName, 'Error: ' + e.message + '\n' + e.stack);
                context.response.write(JSON.stringify({
                    success: false,
                    error: e.message
                }));
            }
        }

        /**
         * Get all landed costs that have Item Receipt references
         * @param {Object} lcMasterRecord - LC Master record
         * @returns {Array} Array of landed cost objects
         */
        function getLandedCostsWithIRReferences(lcMasterRecord) {
            const methodName = 'getLandedCostsWithIRReferences';
            const costsToSync = [];

            try {
                const landedCostSublistId = CONFIG.SUBLISTS.LANDED_COST;
                const lineCount = lcMasterRecord.getLineCount({ sublistId: landedCostSublistId });

                for (let i = 0; i < lineCount; i++) {
                    const irRef = lcMasterRecord.getSublistValue({
                        sublistId: landedCostSublistId,
                        fieldId: CONFIG.LANDED_COST_FIELDS.ITEM_RECEIPT_REF,
                        line: i
                    });

                    // Only process costs that are tagged to an Item Receipt
                    if (irRef) {
                        const costData = {
                            lineIndex: i,
                            itemReceiptId: irRef,
                            shipmentNo: lcMasterRecord.getSublistValue({
                                sublistId: landedCostSublistId,
                                fieldId: CONFIG.LANDED_COST_FIELDS.SHIPMENT_NO,
                                line: i
                            }),
                            costCategory: lcMasterRecord.getSublistValue({
                                sublistId: landedCostSublistId,
                                fieldId: CONFIG.LANDED_COST_FIELDS.COST_CATEGORY,
                                line: i
                            }),
                            amount: parseFloat(lcMasterRecord.getSublistValue({
                                sublistId: landedCostSublistId,
                                fieldId: CONFIG.LANDED_COST_FIELDS.AMOUNT,
                                line: i
                            })) || 0,
                            costSource: lcMasterRecord.getSublistValue({
                                sublistId: landedCostSublistId,
                                fieldId: CONFIG.LANDED_COST_FIELDS.COST_SOURCE,
                                line: i
                            }),
                            sourceTransaction: lcMasterRecord.getSublistValue({
                                sublistId: landedCostSublistId,
                                fieldId: CONFIG.LANDED_COST_FIELDS.TRANSACTION_NUMBER,
                                line: i
                            }),
                            currency: lcMasterRecord.getSublistValue({
                                sublistId: landedCostSublistId,
                                fieldId: CONFIG.LANDED_COST_FIELDS.CURRENCY,
                                line: i
                            }),
                            exchangeRate: lcMasterRecord.getSublistValue({
                                sublistId: landedCostSublistId,
                                fieldId: CONFIG.LANDED_COST_FIELDS.EXCHANGE_RATE,
                                line: i
                            }),
                            effectiveDate: lcMasterRecord.getSublistValue({
                                sublistId: landedCostSublistId,
                                fieldId: CONFIG.LANDED_COST_FIELDS.EFFECTIVE_DATE,
                                line: i
                            }),
                            // The Import LC Master child record has no allocation-method field.
                            // Item Receipt sync uses the native default when the source row does not provide one.
                            allocationMethod: 'VALUE'
                        };

                        costsToSync.push(costData);

                        log.debug(methodName,
                            'Cost line ' + i + ' tagged to IR ' + irRef +
                            ' (Category: ' + costData.costCategory +
                            ', Amount: ' + costData.amount + ')');
                    }
                }

            } catch (e) {
                log.error(methodName, 'Error getting landed costs: ' + e.message);
            }

            return costsToSync;
        }

        /**
         * Group costs by Item Receipt for efficient syncing
         * @param {Array} costs - Array of cost objects
         * @returns {Object} Costs grouped by Item Receipt ID
         */
        function groupCostsByItemReceipt(costs) {
            const grouped = {};

            costs.forEach(function (cost) {
                const irId = cost.itemReceiptId;
                if (!grouped[irId]) {
                    grouped[irId] = [];
                }
                grouped[irId].push(cost);
            });

            return grouped;
        }

        /**
         * Sync costs to Item Receipts
         * ENHANCED: Now checks for duplicate cost categories to prevent overwriting
         * @param {Object} costsByItemReceipt - Costs grouped by IR ID
         * @param {String} lcMasterId - LC Master ID for reference
         * @returns {Object} Sync results
         */
        function syncCostsToItemReceipts(costsByItemReceipt, lcMasterId) {
            const methodName = 'syncCostsToItemReceipts';
            const results = {
                successCount: 0,
                failedCount: 0,
                skippedCount: 0,
                details: []
            };

            for (const irId in costsByItemReceipt) {
                try {
                    log.audit(methodName, 'Syncing to Item Receipt: ' + irId);

                    // Load the Item Receipt
                    const irRecord = record.load({
                        type: record.Type.ITEM_RECEIPT,
                        id: irId,
                        isDynamic: false
                    });

                    // Ensure LC Master reference is set
                    irRecord.setValue({
                        fieldId: CONFIG.ITEM_RECEIPT.LC_MASTER_REF,
                        value: lcMasterId
                    });

                    // Get the costs to sync for this IR
                    const costsToSync = costsByItemReceipt[irId];

                    // NEW: Read existing costs BEFORE clearing
                    const existingCosts = readExistingLandedCosts(irRecord);

                    // NEW: Validate costs for duplicates
                    const validation = validateCostsForDuplicates(costsToSync, existingCosts);

                    if (validation.hasDuplicates) {
                        // Enhance duplicates with category names
                        const enhancedDuplicates = enhanceDuplicatesWithCategoryNames(validation.duplicates);

                        log.error(methodName,
                            'Duplicate cost categories detected on IR ' + irId + ':\n' +
                            enhancedDuplicates.map(d => '- ' + d.categoryName + ' (ID: ' + d.categoryId + '): ' + d.message).join('\n'));

                        results.failedCount++;
                        results.details.push({
                            itemReceiptId: irId,
                            status: 'failed',
                            error: 'Duplicate cost categories detected: ' +
                                enhancedDuplicates.map(d => d.categoryName + ' (ID: ' + d.categoryId + ')').join(', '),
                            duplicates: enhancedDuplicates
                        });
                        continue; // Skip this Item Receipt
                    }

                    // Clear existing landed costs on IR
                    clearItemReceiptLandedCosts(irRecord);

                    // Apply the new landed costs
                    applyLandedCostsToItemReceipt(irRecord, costsToSync);

                    // Save the Item Receipt
                    const savedIrId = irRecord.save({
                        enableSourcing: false,
                        ignoreMandatoryFields: true
                    });

                    log.audit(methodName,
                        'Successfully synced ' + costsToSync.length +
                        ' cost(s) to Item Receipt: ' + savedIrId);

                    results.successCount++;
                    results.details.push({
                        itemReceiptId: savedIrId,
                        status: 'success',
                        costsApplied: costsToSync.length
                    });

                } catch (e) {
                    log.error(methodName,
                        'Failed to sync to Item Receipt ' + irId + ': ' + e.message);

                    results.failedCount++;
                    results.details.push({
                        itemReceiptId: irId,
                        status: 'failed',
                        error: e.message
                    });
                }
            }

            return results;
        }

        /**
         * NEW: Read existing landed costs from Item Receipt
         * @param {Object} irRecord - Item Receipt record
         * @returns {Object} Map of categoryId -> cost data
         */
        function readExistingLandedCosts(irRecord) {
            const methodName = 'readExistingLandedCosts';
            const existingCosts = {};

            try {
                // Read all possible landed cost fields (categories 1-20)
                for (let i = 1; i <= 20; i++) {
                    try {
                        const categoryId = irRecord.getValue({
                            fieldId: 'landedcostcategory' + i
                        });

                        if (categoryId) {
                            const amount = irRecord.getValue({
                                fieldId: 'landedcostamount' + i
                            });

                            const source = irRecord.getValue({
                                fieldId: 'landedcostsource' + i
                            });

                            const sourceTran = irRecord.getValue({
                                fieldId: 'landedcostsourcetran' + i
                            });

                            existingCosts[categoryId] = {
                                categoryId: categoryId,
                                amount: amount,
                                source: source,
                                sourceTran: sourceTran,
                                slotIndex: i
                            };

                            log.debug(methodName,
                                'Found existing cost - Category: ' + categoryId +
                                ', Amount: ' + amount +
                                ', Source: ' + source +
                                ', Slot: ' + i);
                        }
                    } catch (e) {
                        // Field doesn't exist or error reading, continue
                    }
                }

                log.debug(methodName, 'Found ' + Object.keys(existingCosts).length + ' existing cost(s)');

            } catch (e) {
                log.error(methodName, 'Error reading existing costs: ' + e.message);
            }

            return existingCosts;
        }

        /**
         * NEW: Validate costs for duplicates
         * Checks if any of the costs to sync would create duplicate cost categories
         * @param {Array} costsToSync - Costs to sync
         * @param {Object} existingCosts - Existing costs on IR (from readExistingLandedCosts)
         * @returns {Object} Validation result with hasDuplicates flag and duplicate details
         */
        function validateCostsForDuplicates(costsToSync, existingCosts) {
            const methodName = 'validateCostsForDuplicates';
            const duplicates = [];
            const categoryMap = {}; // Track categories being synced

            try {
                // Check each cost to sync
                costsToSync.forEach(function (cost) {
                    const categoryId = cost.costCategory;

                    if (!categoryId) {
                        return; // Skip costs without category
                    }

                    // Check for duplicates within the costs being synced
                    if (categoryMap[categoryId]) {
                        duplicates.push({
                            categoryId: categoryId,
                            message: 'Multiple costs with same category in sync batch',
                            existingAmount: categoryMap[categoryId].amount,
                            newAmount: cost.amount
                        });
                        log.error(methodName,
                            'Duplicate in sync batch - Category: ' + categoryId +
                            ', First Amount: ' + categoryMap[categoryId].amount +
                            ', Second Amount: ' + cost.amount);
                    } else {
                        categoryMap[categoryId] = cost;
                    }

                    // Check if this category already exists on the Item Receipt
                    if (existingCosts[categoryId]) {
                        duplicates.push({
                            categoryId: categoryId,
                            message: 'Cost category already exists on Item Receipt',
                            existingAmount: existingCosts[categoryId].amount,
                            existingSource: existingCosts[categoryId].source,
                            existingSlot: existingCosts[categoryId].slotIndex,
                            newAmount: cost.amount
                        });
                        log.error(methodName,
                            'Duplicate detected - Category: ' + categoryId +
                            ' already exists on IR (Amount: ' + existingCosts[categoryId].amount +
                            ', Slot: ' + existingCosts[categoryId].slotIndex + ')' +
                            ' - Cannot overwrite with new cost (Amount: ' + cost.amount + ')');
                    }
                });

            } catch (e) {
                log.error(methodName, 'Error validating costs: ' + e.message);
            }

            return {
                hasDuplicates: duplicates.length > 0,
                duplicates: duplicates
            };
        }

        /**
         * NEW: Enhance duplicates with cost category names
         * @param {Array} duplicates - Array of duplicate objects
         * @returns {Array} Enhanced duplicates with category names
         */
        function enhanceDuplicatesWithCategoryNames(duplicates) {
            const methodName = 'enhanceDuplicatesWithCategoryNames';

            try {
                // Get unique category IDs
                const categoryIds = [...new Set(duplicates.map(d => d.categoryId))];

                if (categoryIds.length === 0) {
                    return duplicates;
                }

                // Lookup category names
                const categoryNames = {};
                categoryIds.forEach(function (catId) {
                    try {
                        const categoryRecord = search.lookupFields({
                            type: 'landedcostcategory',
                            id: catId,
                            columns: ['name']
                        });

                        categoryNames[catId] = categoryRecord.name || 'Unknown Category';
                    } catch (e) {
                        log.debug(methodName, 'Could not lookup category ' + catId + ': ' + e.message);
                        categoryNames[catId] = 'Category ' + catId;
                    }
                });

                // Enhance duplicates with names
                return duplicates.map(function (dup) {
                    return {
                        categoryId: dup.categoryId,
                        categoryName: categoryNames[dup.categoryId] || 'Category ' + dup.categoryId,
                        message: dup.message,
                        existingAmount: dup.existingAmount,
                        newAmount: dup.newAmount,
                        existingSource: dup.existingSource,
                        existingSlot: dup.existingSlot
                    };
                });

            } catch (e) {
                log.error(methodName, 'Error enhancing duplicates: ' + e.message);
                // Return original duplicates if enhancement fails
                return duplicates.map(function (dup) {
                    return {
                        categoryId: dup.categoryId,
                        categoryName: 'Category ' + dup.categoryId,
                        message: dup.message,
                        existingAmount: dup.existingAmount,
                        newAmount: dup.newAmount,
                        existingSource: dup.existingSource,
                        existingSlot: dup.existingSlot
                    };
                });
            }
        }

        /**
         * Clear existing landed costs on Item Receipt
         * @param {Object} irRecord - Item Receipt record
         */
        function clearItemReceiptLandedCosts(irRecord) {
            const methodName = 'clearItemReceiptLandedCosts';

            try {
                // Clear all possible landed cost fields (categories 1-20)
                for (let i = 1; i <= 20; i++) {
                    try {
                        // Clear category
                        irRecord.setValue({
                            fieldId: 'landedcostcategory' + i,
                            value: ''
                        });

                        // Clear amount
                        irRecord.setValue({
                            fieldId: 'landedcostamount' + i,
                            value: ''
                        });

                        // Clear source
                        irRecord.setValue({
                            fieldId: 'landedcostsource' + i,
                            value: ''
                        });

                        // Clear source transaction
                        irRecord.setValue({
                            fieldId: 'landedcostsourcetran' + i,
                            value: ''
                        });

                    } catch (e) {
                        // Field doesn't exist, continue
                    }
                }

                log.debug(methodName, 'Cleared existing landed costs on Item Receipt');

            } catch (e) {
                log.error(methodName, 'Error clearing landed costs: ' + e.message);
            }
        }

        /**
         * Apply landed costs to Item Receipt
         * ENHANCED: Handles currency conversion for foreign currency costs
         * @param {Object} irRecord - Item Receipt record
         * @param {Array} costs - Array of cost objects to apply
         */
        function applyLandedCostsToItemReceipt(irRecord, costs) {
            const methodName = 'applyLandedCostsToItemReceipt';

            try {
                // Get Item Receipt currency for conversion check
                const irCurrency = irRecord.getValue({ fieldId: 'currency' });

                log.debug(methodName, 'Item Receipt Currency: ' + irCurrency);

                // Set the landed cost method if we have costs
                if (costs.length > 0 && costs[0].allocationMethod) {
                    const allocationMethod = mapAllocationMethod(costs[0].allocationMethod);
                    irRecord.setValue({
                        fieldId: CONFIG.ITEM_RECEIPT.LANDED_COST_METHOD,
                        value: allocationMethod
                    });
                    log.debug(methodName, 'Set landed cost method to: ' + allocationMethod);
                }

                // Apply each cost using the category ID as the field suffix
                costs.forEach(function (cost) {
                    const categoryId = cost.costCategory;

                    if (!categoryId) {
                        log.error(methodName, 'No category ID for cost, skipping');
                        return;
                    }

                    try {
                        // Set category
                        irRecord.setValue({
                            fieldId: 'landedcostcategory' + categoryId,
                            value: categoryId
                        });

                        // ===== CURRENCY CONVERSION LOGIC =====
                        // Get Item Receipt's exchange rate
                        const irExchangeRate = irRecord.getValue({ fieldId: 'exchangerate' });
                        const lcExchangeRate = cost.exchangeRate;
                        let amountToSet = cost.amount;


                        // OPTION A: Prioritize LC Master Exchange Rate (if not 1)
                        // Use LC Master's exchange rate if available and not 1, otherwise fallback to IR's rate
                        // if (lcExchangeRate && parseFloat(lcExchangeRate) !== 1) {
                        //     // Use LC Master's exchange rate (from bill time)
                        //     amountToSet = cost.amount / parseFloat(lcExchangeRate);
                        //     log.audit(methodName,
                        //         'Currency conversion (Option A - LC Master Rate) - Category: ' + categoryId +
                        //         ', Original: ' + cost.amount +
                        //         ', LC Exchange Rate: ' + lcExchangeRate +
                        //         ', Converted: ' + amountToSet);
                        // } else if (irExchangeRate && parseFloat(irExchangeRate) !== 1) {
                        //     // Fallback to IR's exchange rate
                        //     amountToSet = cost.amount / parseFloat(irExchangeRate);
                        //     log.audit(methodName,
                        //         'Currency conversion (Option A - IR Rate Fallback) - Category: ' + categoryId +
                        //         ', Original: ' + cost.amount +
                        //         ', IR Exchange Rate: ' + irExchangeRate +
                        //         ', Converted: ' + amountToSet);
                        // } else {
                        //     // No conversion needed
                        //     amountToSet = cost.amount;
                        // }


                        // OPTION B: Always Use LC Master Exchange Rate (even if 1)
                        // Always use LC Master's exchange rate
                        // const lcRate = parseFloat(lcExchangeRate) || 1;
                        // amountToSet = cost.amount / lcRate;
                        // log.audit(methodName,
                        //     'Currency conversion (Option B) - Category: ' + categoryId +
                        //     ', Original: ' + cost.amount +
                        //     ', LC Exchange Rate: ' + lcRate +
                        //     ', Converted: ' + amountToSet);


                        // OPTION C: Use Item Receipt Exchange Rate (ACTIVE)
                        // Simple approach: Convert using IR's exchange rate only
                        // if (irExchangeRate && parseFloat(irExchangeRate) !== 1) {
                        //     amountToSet = cost.amount / parseFloat(irExchangeRate);
                        //     log.audit(methodName,
                        //         'Currency conversion (Option C) - Category: ' + categoryId +
                        //         ', Original: ' + cost.amount + ' (from LC Master)' +
                        //         ', IR Exchange Rate: ' + irExchangeRate +
                        //         ', Converted: ' + amountToSet + ' (' + irCurrency + ')');
                        // } else {
                        //     amountToSet = cost.amount;
                        // }

                        // OPTION D: Combined Exchange Rate Ratio
                        // Use ratio of IR exchange rate to LC Master exchange rate
                        // Formula: amount / (IR_rate / LC_rate)
                        const lcRate = parseFloat(lcExchangeRate) || 1;
                        const irRate = parseFloat(irExchangeRate) || 1;
                        if (irRate !== 1 || lcRate !== 1) {
                            amountToSet = cost.amount / (irRate / lcRate);
                            log.audit(methodName,
                                'Currency conversion (Option D - Ratio) - Category: ' + categoryId +
                                ', Original: ' + cost.amount +
                                ', LC Rate: ' + lcRate +
                                ', IR Rate: ' + irRate +
                                ', Ratio: ' + (irRate / lcRate).toFixed(4) +
                                ', Converted: ' + amountToSet);
                        } else {
                            amountToSet = cost.amount;
                        }

                        // Set amount (converted)
                        irRecord.setValue({
                            fieldId: 'landedcostamount' + categoryId,
                            value: amountToSet
                        });

                        // Set source (1=MANUAL from IR, 2=OTHTRAN from Bill)
                        const sourceValue = cost.costSource === '1' ? 'MANUAL' : 'OTHTRAN';
                        irRecord.setValue({
                            fieldId: 'landedcostsource' + categoryId,
                            value: sourceValue
                        });

                        // Set source transaction if applicable
                        if (cost.costSource === '2' && cost.sourceTransaction) {
                            try {
                                irRecord.setValue({
                                    fieldId: 'landedcostsourcetran' + categoryId,
                                    value: cost.sourceTransaction
                                });
                            } catch (e) {
                                log.debug(methodName, 'Could not set source transaction: ' + e.message);
                            }
                        }

                        log.debug(methodName,
                            'Applied cost - Category: ' + categoryId +
                            ', Amount: ' + cost.amount +
                            ', Source: ' + sourceValue);

                    } catch (e) {
                        log.error(methodName,
                            'Error applying cost for category ' + categoryId + ': ' + e.message);
                    }
                });

            } catch (e) {
                log.error(methodName, 'Error applying landed costs: ' + e.message);
                throw e;
            }
        }

        /**
         * Map allocation method from LC Master to Item Receipt format
         * @param {String} lcAllocationMethod - Allocation method from LC Master
         * @returns {String} Mapped allocation method for Item Receipt
         */
        function mapAllocationMethod(lcAllocationMethod) {
            const methodMap = {
                'VALUE': 'VALUE',
                'QUANTITY': 'QUANTITY',
                'WEIGHT': 'WEIGHT',
                'LINE': 'LINE',
                'TARIFF': 'TARIFF'
            };

            return methodMap[lcAllocationMethod] || 'VALUE';
        }

        /**
         * Recalculate costs on LC Master after sync
         * @param {Object} lcMasterRecord - LC Master record
         * @param {Array} syncedCosts - Array of synced cost objects
         */
        function recalculateLCMasterCosts(lcMasterRecord, syncedCosts) {
            const methodName = 'recalculateLCMasterCosts';

            try {
                // Get unique Item Receipt IDs from synced costs
                const uniqueIRIds = [...new Set(syncedCosts.map(cost => cost.itemReceiptId))];

                log.audit(methodName,
                    'Recalculating costs for ' + uniqueIRIds.length + ' Item Receipt(s)');

                // Calculate total landed cost from all costs
                let totalLandedCost = 0;
                const landedCostSublistId = CONFIG.SUBLISTS.LANDED_COST;
                const lineCount = lcMasterRecord.getLineCount({ sublistId: landedCostSublistId });

                for (let i = 0; i < lineCount; i++) {
                    const amount = parseFloat(lcMasterRecord.getSublistValue({
                        sublistId: landedCostSublistId,
                        fieldId: CONFIG.LANDED_COST_FIELDS.AMOUNT,
                        line: i
                    })) || 0;
                    totalLandedCost += amount;
                }

                // Update total landed cost field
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

                log.debug(methodName, 'Total landed cost: ' + totalLandedCost + ', PO Value: ' + poValue + ', Final Amount: ' + finalAmount);

                // Recalculate item costs based on shipments
                if (uniqueIRIds.length > 1) {
                    // Multi-shipment calculation
                    calculateMultiShipmentCosts(lcMasterRecord, uniqueIRIds, totalLandedCost);
                } else {
                    // Single shipment calculation
                    calculateSingleShipmentCosts(lcMasterRecord, totalLandedCost);
                }

                log.audit(methodName, 'Cost recalculation completed');

            } catch (e) {
                log.error(methodName, 'Error recalculating costs: ' + e.message);
            }
        }

        /**
         * Calculate costs for multiple shipments
         * @param {Object} lcMasterRecord - LC Master record
         * @param {Array} irIds - Array of Item Receipt IDs
         * @param {Number} totalLandedCost - Total landed cost
         */
        function calculateMultiShipmentCosts(lcMasterRecord, irIds, totalLandedCost) {
            const methodName = 'calculateMultiShipmentCosts';

            try {
                const itemsSublistId = CONFIG.SUBLISTS.ITEMS;
                const landedCostSublistId = CONFIG.SUBLISTS.LANDED_COST;

                // Process each shipment
                irIds.forEach(function (irId) {
                    // Get landed costs for this shipment
                    let shipmentLandedCost = 0;
                    const costLineCount = lcMasterRecord.getLineCount({ sublistId: landedCostSublistId });

                    for (let i = 0; i < costLineCount; i++) {
                        const costIrRef = lcMasterRecord.getSublistValue({
                            sublistId: landedCostSublistId,
                            fieldId: CONFIG.LANDED_COST_FIELDS.ITEM_RECEIPT_REF,
                            line: i
                        });

                        if (costIrRef == irId) {
                            const amount = parseFloat(lcMasterRecord.getSublistValue({
                                sublistId: landedCostSublistId,
                                fieldId: CONFIG.LANDED_COST_FIELDS.AMOUNT,
                                line: i
                            })) || 0;
                            shipmentLandedCost += amount;
                        }
                    }

                    log.debug(methodName,
                        'Shipment ' + irId + ' landed cost: ' + shipmentLandedCost);

                    // Calculate total price for this shipment's items
                    let shipmentTotalPrice = 0;
                    const itemLineCount = lcMasterRecord.getLineCount({ sublistId: itemsSublistId });

                    for (let i = 0; i < itemLineCount; i++) {
                        const itemIrRef = lcMasterRecord.getSublistValue({
                            sublistId: itemsSublistId,
                            fieldId: CONFIG.ITEMS_FIELDS.ITEM_RECEIPT_REF,
                            line: i
                        });

                        if (itemIrRef == irId) {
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
                        log.debug(methodName,
                            'Shipment ' + irId + ' has no value, skipping cost allocation');
                        return;
                    }

                    const landedCostRatio = shipmentLandedCost / shipmentTotalPrice;

                    log.debug(methodName,
                        'Shipment ' + irId + ' - Total Price: ' + shipmentTotalPrice +
                        ', LC Ratio: ' + landedCostRatio.toFixed(4));

                    // Apply costs to items in this shipment
                    for (let i = 0; i < itemLineCount; i++) {
                        const itemIrRef = lcMasterRecord.getSublistValue({
                            sublistId: itemsSublistId,
                            fieldId: CONFIG.ITEMS_FIELDS.ITEM_RECEIPT_REF,
                            line: i
                        });

                        if (itemIrRef == irId) {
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

                            lcMasterRecord.setSublistValue({
                                sublistId: itemsSublistId,
                                fieldId: CONFIG.ITEMS_FIELDS.UNIT_LANDED_COST,
                                value: unitLandedCost,
                                line: i
                            });

                            lcMasterRecord.setSublistValue({
                                sublistId: itemsSublistId,
                                fieldId: CONFIG.ITEMS_FIELDS.TOTAL_UNIT_COST,
                                value: totalUnitCost,
                                line: i
                            });

                            lcMasterRecord.setSublistValue({
                                sublistId: itemsSublistId,
                                fieldId: CONFIG.ITEMS_FIELDS.AMOUNT,
                                value: amount,
                                line: i
                            });

                            log.debug(methodName,
                                'Item line ' + i +
                                ' - ULC: ' + unitLandedCost.toFixed(2) +
                                ', TUC: ' + totalUnitCost.toFixed(2));
                        }
                    }
                });

            } catch (e) {
                log.error(methodName, 'Error: ' + e.message);
            }
        }

        /**
         * Calculate costs for single shipment
         * @param {Object} lcMasterRecord - LC Master record
         * @param {Number} totalLandedCost - Total landed cost
         */
        function calculateSingleShipmentCosts(lcMasterRecord, totalLandedCost) {
            const methodName = 'calculateSingleShipmentCosts';

            try {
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
                    log.debug(methodName, 'Total price is 0, cannot calculate');
                    return;
                }

                log.debug(methodName,
                    'Single shipment - Total LC: ' + totalLandedCost +
                    ', Total Price: ' + totalPrice);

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

                    lcMasterRecord.setSublistValue({
                        sublistId: itemsSublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.UNIT_LANDED_COST,
                        value: unitLandedCost,
                        line: i
                    });

                    lcMasterRecord.setSublistValue({
                        sublistId: itemsSublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.TOTAL_UNIT_COST,
                        value: totalUnitCost,
                        line: i
                    });

                    lcMasterRecord.setSublistValue({
                        sublistId: itemsSublistId,
                        fieldId: CONFIG.ITEMS_FIELDS.AMOUNT,
                        value: amount,
                        line: i
                    });

                    log.debug(methodName,
                        'Item line ' + i +
                        ' - ULC: ' + unitLandedCost.toFixed(2) +
                        ', TUC: ' + totalUnitCost.toFixed(2));
                }

                log.audit(methodName,
                    'Successfully calculated costs for ' + lineCount + ' item(s)');

            } catch (e) {
                log.error(methodName, 'Error: ' + e.message);
            }
        }

        return {
            onRequest: onRequest
        };
    });
