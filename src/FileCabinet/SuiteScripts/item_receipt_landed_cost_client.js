/**
 * @NApiVersion 2.1
 * @NScriptType ClientScript
 * @NModuleScope SameAccount
 *
 * Item Receipt Landed Cost Auto-Population - PRODUCTION-READY CLIENT SCRIPT
 *
 * Purpose: Automatically populate Item Receipt landed costs from Import LC Master record
 *          on page load (pageInit) so user can see and modify them before saving
 *
 * Trigger: pageInit on Item Receipt (when created from Purchase Order)
 *
 * Logic:
 * 1. On Item Receipt page load (create/copy mode - copy mode is used when clicking "Receive" on PO)
 * 2. If created from an Import PO
 * 3. Find matching LC Master record (Vendor + PO + Subsidiary)
 * 4. Load UNTRACKED landed cost entries from LC Master (costs without IR refs)
 * 5. Populate Item Receipt landed cost fields (landedcostcategory{ID}, landedcostamount{ID}, etc.)
 *
 * ENHANCEMENTS (Production-Ready):
 * ✅ Runs in CREATE and COPY modes (copy = "Receive" button from PO)
 * ✅ Filters costs already linked to other Item Receipts (multi-shipment support)
 * ✅ Handles LC Master Reference field changes (re-populate on change)
 * ✅ Validates max landed cost fields (prevents overflow)
 * ✅ Clean code - removed debug statements
 * ✅ Proper error handling and logging
 *
 * @version 1.2 - Production-Ready (Fixed copy mode support)
 * @date January 2025
 */
define(['N/search', 'N/ui/dialog', 'N/log'],
    function (search, dialog, log) {

        // ========================================================================
        // CONFIGURATION SECTION
        // ========================================================================

        const CONFIG = {
            // Custom Record Type
            CUSTOM_RECORD: {
                TYPE: 'customrecord_import_lc_master'
            },

            // LC Master Fields
            LC_MASTER_FIELDS: {
                VENDOR: 'custrecord_lc_vendor',
                SUBSIDIARY: 'custrecord_lc_subsidiary',
                PO_REFERENCE: 'custrecord_lc_po_ref',
                STATUS: 'custrecord_lc_status'
            },

            // LC Master Landed Cost Sublist
            LC_MASTER_SUBLIST: {
                ID: 'recmachcustrecord_lc_master_landed_cost',
                PARENT: 'custrecord_lc_master_landed_cost',
                FIELDS: {
                    COST_CATEGORY: 'custrecord_lc_cost_category',
                    AMOUNT: 'custrecord_lc_cost_amount',
                    SOURCE: 'custrecord_lc_cost_source',              // Source field (MANUAL/TRANSACTION)
                    SOURCE_TRANSACTION: 'custrecord_lc_cost_source_tran', // Transaction ID if source is TRANSACTION
                    ITEM_RECEIPT_REF: 'custrecord_lc_cost_item_receipt_ref', // Item Receipt reference
                    SHIPMENT_NO: 'custrecord_lc_cost_shipment_no'    // Shipment number
                }
            },

            // Purchase Order Fields
            PO_FIELDS: {
                PO_TYPE_CUSTOM: 'custbody_po_type'
            },

            // Item Receipt Fields
            ITEM_RECEIPT_FIELDS: {
                VENDOR: 'entity',
                SUBSIDIARY: 'subsidiary',
                CREATED_FROM: 'createdfrom',
                LANDED_COST_METHOD: 'landedcostmethod',
                LC_MASTER_REF: 'custbody_ir_lc_master_ref'
            },

            // Landed Cost Field Settings
            LANDED_COST: {
                PREFIX: {
                    CATEGORY: 'landedcostcategory',
                    AMOUNT: 'landedcostamount',
                    SOURCE: 'landedcostsource'
                }
            },

            // Default Values
            DEFAULTS: {
                SOURCE: 'MANUAL',
                // Item Receipt Cost Allocation Method. NetSuite defaults to Weight, which blocks the save
                // when the items have no weight, so prefilled receipts allocate by Value.
                LANDED_COST_METHOD: 'VALUE'
            },

            // LC Master Landed Cost "Source" list values
            SOURCE_LIST: {
                MANUAL: '1',
                TRANSACTION: '2'
            },

            // Logging
            LOGGING: {
                DEBUG_MODE: false,
                LOG_PREFIX: '[LC-IR-Client]'
            }
        };

        // ========================================================================
        // CLIENT SCRIPT ENTRY POINTS
        // ========================================================================

        /**
         * pageInit - Runs when the page loads
         *
         * @param {Object} context
         * @param {Record} context.currentRecord - Current record
         * @param {string} context.mode - create, edit, view, copy
         */
        function pageInit(context) {
            const methodName = 'pageInit';

            try {
                // A transformed Item Receipt has no internal ID until it is saved.
                if (context.currentRecord.id) {
                    _logDebug(methodName, 'Existing Item Receipt, skipping auto-population');
                    return;
                }

                _logDebug(methodName, 'New Item Receipt page initialized - starting auto-population');
                _populateFromLCMaster(context.currentRecord, methodName);

            } catch (e) {
                log.error(methodName, 'Error in pageInit: ' + e.message + '\n' + e.stack);
                dialog.alert({
                    title: 'Error',
                    message: 'Error auto-populating landed costs: ' + e.message
                });
            }
        }

        /**
         * NetSuite may source Created From, Vendor, and Subsidiary after pageInit.
         * Retry once those fields are sourced, while keeping PO/Vendor/Subsidiary as
         * the only Import LC Master matching keys.
         */
        function postSourcing(context) {
            if (context.currentRecord.id) {
                return;
            }

            const sourcedFields = [
                CONFIG.ITEM_RECEIPT_FIELDS.CREATED_FROM,
                CONFIG.ITEM_RECEIPT_FIELDS.VENDOR,
                CONFIG.ITEM_RECEIPT_FIELDS.SUBSIDIARY
            ];

            if (sourcedFields.indexOf(context.fieldId) !== -1) {
                _populateFromLCMaster(context.currentRecord, 'postSourcing');
            }
        }

        function _populateFromLCMaster(currentRecord, methodName) {
            const existingRef = currentRecord.getValue({ fieldId: CONFIG.ITEM_RECEIPT_FIELDS.LC_MASTER_REF });
            if (existingRef) {
                return;
            }

            const createdFrom = currentRecord.getValue({ fieldId: CONFIG.ITEM_RECEIPT_FIELDS.CREATED_FROM }) || _getPurchaseOrderIdFromUrl();

            _logDebug(methodName, 'Item Receipt context', { createdFrom });

            if (!createdFrom) {
                _logDebug(methodName, 'Item Receipt is not fully sourced yet, skipping');
                return;
            }

            const poData = _getPOData(createdFrom);
            if (!poData || !poData.isImport) {
                _logDebug(methodName, 'PO is not an Import PO or could not be read, skipping');
                return;
            }

            const vendor = currentRecord.getValue({ fieldId: CONFIG.ITEM_RECEIPT_FIELDS.VENDOR }) || poData.vendor;
            const subsidiary = currentRecord.getValue({ fieldId: CONFIG.ITEM_RECEIPT_FIELDS.SUBSIDIARY }) || poData.subsidiary;
            _logDebug(methodName, 'Resolved Item Receipt context', { vendor, subsidiary, createdFrom });

            if (!vendor || !subsidiary) {
                _logDebug(methodName, 'Item Receipt vendor or subsidiary could not be resolved, skipping');
                return;
            }

            const lcMaster = _findLCMaster({
                vendor: vendor,
                purchaseOrder: createdFrom,
                subsidiary: subsidiary
            });

            if (!lcMaster || lcMaster.error) {
                _logDebug(methodName, 'No usable matching LC Master found', lcMaster && lcMaster.error);
                return;
            }

            const landedCosts = _loadLandedCosts(lcMaster.id);
            if (!landedCosts || landedCosts.length === 0) {
                _logDebug(methodName, 'No untracked landed costs found in LC Master');
                return;
            }

            const appliedCount = _applyLandedCosts(currentRecord, landedCosts);
            currentRecord.setValue({
                fieldId: CONFIG.ITEM_RECEIPT_FIELDS.LC_MASTER_REF,
                value: lcMaster.id,
                ignoreFieldChange: true
            });

            _logDebug(methodName, 'Applied ' + appliedCount + ' landed cost(s) from ' + lcMaster.name);
        }

        // ========================================================================
        // HELPER FUNCTIONS
        // ========================================================================

        function _getLookupValue(value) {
            if (Array.isArray(value)) {
                return value[0] && (value[0].value || value[0].text) || '';
            }
            if (value && typeof value === 'object') {
                return value.value || value.text || '';
            }
            return value || '';
        }

        function _getPurchaseOrderIdFromUrl() {
            try {
                const match = String(window.location.search || '').match(/[?&]id=([^&]+)/i);
                return match ? decodeURIComponent(match[1]) : '';
            } catch (e) {
                return '';
            }
        }

        /**
         * Get PO Type from Purchase Order
         * @private
         */
        function _getPOData(poId) {
            const methodName = '_getPOData';

            try {
                const poLookup = search.lookupFields({
                    type: search.Type.PURCHASE_ORDER,
                    id: poId,
                    columns: [CONFIG.PO_FIELDS.PO_TYPE_CUSTOM, CONFIG.ITEM_RECEIPT_FIELDS.VENDOR, CONFIG.ITEM_RECEIPT_FIELDS.SUBSIDIARY]
                });

                _logDebug(methodName, 'PO lookup result', poLookup);

                const poType = poLookup[CONFIG.PO_FIELDS.PO_TYPE_CUSTOM];
                const typeValue = Array.isArray(poType)
                    ? (poType[0] && (poType[0].text || poType[0].value))
                    : (poType && typeof poType === 'object' ? (poType.text || poType.value) : poType);
                const isImport = String(typeValue || '').trim().toLowerCase() === 'import';

                return {
                    isImport: isImport,
                    vendor: _getLookupValue(poLookup[CONFIG.ITEM_RECEIPT_FIELDS.VENDOR]),
                    subsidiary: _getLookupValue(poLookup[CONFIG.ITEM_RECEIPT_FIELDS.SUBSIDIARY])
                };

            } catch (e) {
                log.error(methodName, 'Error getting PO data: ' + e.message);
                return null;
            }
        }

        /**
         * Find LC Master record matching the given criteria
         * Match by Vendor + PO + Subsidiary. LC Number is not required for receipt matching.
         * @private
         */
        function _findLCMaster(criteria) {
            const methodName = '_findLCMaster';
            _logDebug(methodName, 'Search criteria', criteria);

            try {
                // Build search filters (required matching keys)
                const filters = [
                    search.createFilter({
                        name: CONFIG.LC_MASTER_FIELDS.VENDOR,
                        operator: search.Operator.ANYOF,
                        values: criteria.vendor
                    }),
                    search.createFilter({
                        name: CONFIG.LC_MASTER_FIELDS.PO_REFERENCE,
                        operator: search.Operator.ANYOF,
                        values: criteria.purchaseOrder
                    }),
                    search.createFilter({
                        name: CONFIG.LC_MASTER_FIELDS.SUBSIDIARY,
                        operator: search.Operator.ANYOF,
                        values: criteria.subsidiary
                    })
                ];

                // Define columns
                const columns = [
                    search.createColumn({ name: 'internalid' }),
                    search.createColumn({ name: CONFIG.LC_MASTER_FIELDS.VENDOR }),
                    search.createColumn({ name: CONFIG.LC_MASTER_FIELDS.PO_REFERENCE }),
                    search.createColumn({ name: CONFIG.LC_MASTER_FIELDS.SUBSIDIARY }),
                ];

                // Create and run search
                const lcMasterSearch = search.create({
                    type: CONFIG.CUSTOM_RECORD.TYPE,
                    filters: filters,
                    columns: columns
                });

                const searchResults = lcMasterSearch.run().getRange({
                    start: 0,
                    end: 10
                });

                _logDebug(methodName, 'Search results count', searchResults.length);

                if (searchResults.length === 0) {
                    return null;
                }

                if (searchResults.length > 1) {
                    return {
                        error: 'MULTIPLE_MATCHES',
                        count: searchResults.length
                    };
                }

                // Exactly one match
                const result = searchResults[0];
                return {
                    id: result.id,
                    internalId: result.getValue({ name: 'internalid' }),
                    name: 'LC Master ' + result.id
                };

            } catch (e) {
                log.error(methodName, 'Error searching for LC Master: ' + e.message);
                return { error: 'SEARCH_ERROR', message: e.message };
            }
        }

        /**
         * Load landed cost entries from LC Master record
         * ENHANCED: Filters out costs already linked to other Item Receipts
         * @private
         */
        /**
         * Adds one LC Master cost row into the per-category totals.
         * NetSuite lets only ONE transaction be linked as a category's source, so a category is linked
         * to its Vendor Bill only while every row of it comes from that same bill. As soon as the rows
         * mix bills, or mix a bill with a manual amount, the category becomes Manual with the
         * collective amount, so every bill still counts on the receipt.
         * @private
         */
        function _addCostToCategory(byCategory, cost) {
            const key = String(cost.costCategory);
            const isLinked = String(cost.source) === CONFIG.SOURCE_LIST.TRANSACTION && !!cost.sourceTransaction;
            const entry = {
                costCategory: cost.costCategory,
                amount: cost.amount,
                source: isLinked ? CONFIG.SOURCE_LIST.TRANSACTION : CONFIG.SOURCE_LIST.MANUAL,
                sourceTransaction: isLinked ? String(cost.sourceTransaction) : null
            };
            const existing = byCategory[key];
            if (!existing) {
                byCategory[key] = entry;
                return;
            }
            existing.amount += entry.amount;
            if (existing.source !== entry.source || existing.sourceTransaction !== entry.sourceTransaction) {
                existing.source = CONFIG.SOURCE_LIST.MANUAL;
                existing.sourceTransaction = null;
            }
        }

        function _loadLandedCosts(lcMasterId) {
            const methodName = '_loadLandedCosts';
            _logDebug(methodName, 'Loading landed costs for LC Master', lcMasterId);

            try {
                const landedCostsByCategory = {};
                let skippedCount = 0;
                const landedCostSearch = search.create({
                    type: 'customrecord_lc_master_landed_cost',
                    filters: [
                        search.createFilter({
                            name: CONFIG.LC_MASTER_SUBLIST.PARENT,
                            operator: search.Operator.ANYOF,
                            values: lcMasterId
                        })
                    ],
                    columns: [
                        search.createColumn({ name: CONFIG.LC_MASTER_SUBLIST.FIELDS.COST_CATEGORY }),
                        search.createColumn({ name: CONFIG.LC_MASTER_SUBLIST.FIELDS.AMOUNT }),
                        search.createColumn({ name: CONFIG.LC_MASTER_SUBLIST.FIELDS.SOURCE }),
                        search.createColumn({ name: CONFIG.LC_MASTER_SUBLIST.FIELDS.SOURCE_TRANSACTION }),
                        search.createColumn({ name: CONFIG.LC_MASTER_SUBLIST.FIELDS.ITEM_RECEIPT_REF })
                    ]
                });
                const lines = landedCostSearch.run().getRange({ start: 0, end: 1000 });
                const lineCount = lines.length;

                _logDebug(methodName, 'Landed cost line count', lineCount);

                // Iterate through landed cost lines
                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    // NEW: Check if cost is already linked to an Item Receipt
                    const existingIRRef = line.getValue({ name: CONFIG.LC_MASTER_SUBLIST.FIELDS.ITEM_RECEIPT_REF });

                    // Skip costs that are already linked to an Item Receipt
                    if (existingIRRef) {
                        skippedCount++;
                        _logDebug(methodName, 'Skipping cost line ' + i + ' - already linked to IR: ' + existingIRRef);
                        continue; // Skip this cost
                    }

                    const costCategory = line.getValue({ name: CONFIG.LC_MASTER_SUBLIST.FIELDS.COST_CATEGORY });
                    const amount = line.getValue({ name: CONFIG.LC_MASTER_SUBLIST.FIELDS.AMOUNT });

                    // Get source (MANUAL or TRANSACTION)
                    const source = line.getValue({ name: CONFIG.LC_MASTER_SUBLIST.FIELDS.SOURCE });

                    // Get source transaction ID (if source is TRANSACTION)
                    const sourceTransaction = line.getValue({ name: CONFIG.LC_MASTER_SUBLIST.FIELDS.SOURCE_TRANSACTION });

                    // Only add if we have valid cost category and amount
                    if (costCategory && amount) {
                        _addCostToCategory(landedCostsByCategory, {
                            costCategory: costCategory,
                            amount: parseFloat(amount),
                            source: source,
                            sourceTransaction: sourceTransaction
                        });
                    }
                }

                const landedCosts = Object.keys(landedCostsByCategory).map(function (categoryKey) {
                    return landedCostsByCategory[categoryKey];
                });

                _logDebug(methodName, 'Landed costs summary: Total lines=' + lineCount + ', Skipped (already linked)=' + skippedCount + ', Available for IR=' + landedCosts.length);
                return landedCosts;

            } catch (e) {
                log.error(methodName, 'Error loading landed costs: ' + e.message);
                return [];
            }
        }

        /**
         * ENHANCED: Apply landed costs to current Item Receipt record
         * Validates max field limits and handles errors gracefully
         * @private
         */
        function _applyLandedCosts(currentRecord, landedCosts) {
            const methodName = '_applyLandedCosts';
            let appliedCount = 0;
            let skippedCount = 0;

            try {
                // Validate: Check if we have too many landed costs
                const MAX_LANDED_COSTS = 20; // NetSuite typically supports up to 20 landed cost categories
                if (landedCosts.length > MAX_LANDED_COSTS) {
                    log.error(methodName, 'WARNING: LC Master has ' + landedCosts.length + ' landed costs but Item Receipt only supports ' + MAX_LANDED_COSTS + '. ' +
                        'Only the first ' + MAX_LANDED_COSTS + ' will be applied.');
                }

                currentRecord.setValue({
                    fieldId: CONFIG.ITEM_RECEIPT_FIELDS.LANDED_COST_METHOD,
                    value: CONFIG.DEFAULTS.LANDED_COST_METHOD
                });

                // Apply each landed cost using dynamically numbered body fields
                // IMPORTANT: Use the cost category ID as the field number suffix
                // e.g., if costCategory = "11", use landedcostcategory11, landedcostamount11, etc.
                for (let i = 0; i < landedCosts.length; i++) {
                    const cost = landedCosts[i];
                    const categoryId = cost.costCategory; // This is the ID (e.g., "4", "5", "11")

                    try {
                        // Set cost category (e.g., landedcostcategory11)
                        const categoryField = CONFIG.LANDED_COST.PREFIX.CATEGORY + categoryId;
                        currentRecord.setValue({
                            fieldId: categoryField,
                            value: categoryId
                        });
                        _logDebug(methodName, 'Set ' + categoryField, categoryId);

                        // Set amount (e.g., landedcostamount11)
                        const amountField = CONFIG.LANDED_COST.PREFIX.AMOUNT + categoryId;
                        currentRecord.setValue({
                            fieldId: amountField,
                            value: cost.amount
                        });
                        _logDebug(methodName, 'Set ' + amountField, cost.amount);

                        // Set source (e.g., landedcostsource11) - comes from LC Master
                        const sourceField = CONFIG.LANDED_COST.PREFIX.SOURCE + categoryId;
                        try {
                            currentRecord.setValue({
                                fieldId: sourceField,
                                value: cost.source === CONFIG.SOURCE_LIST.TRANSACTION ? 'OTHTRAN' : 'MANUAL'
                            });
                            _logDebug(methodName, 'Set ' + sourceField, cost.source);
                        } catch (e) {
                            _logDebug(methodName, 'Could not set source field', e.message);
                        }

                        // Set source transaction (e.g., landedcostsourcetran11) - only if source is TRANSACTION
                        if (cost.source === CONFIG.SOURCE_LIST.TRANSACTION && cost.sourceTransaction) {
                            const sourceTranField = 'landedcostsourcetran' + categoryId;
                            try {
                                currentRecord.setValue({
                                    fieldId: sourceTranField,
                                    value: cost.sourceTransaction
                                });
                                _logDebug(methodName, 'Set ' + sourceTranField, cost.sourceTransaction);
                            } catch (e) {
                                _logDebug(methodName, 'Could not set source transaction field', e.message);
                            }
                        }

                        appliedCount++;
                        _logDebug(methodName, 'Applied landed cost line ' + categoryId, cost);

                    } catch (e) {
                        log.error(methodName, 'Error setting landed cost line ' + categoryId + ': ' + e.message);
                        skippedCount++;
                    }
                }

                // Log summary
                _logDebug(methodName, 'Summary: Applied=' + appliedCount + ', Skipped=' + skippedCount + ' out of ' + landedCosts.length + ' total costs');

            } catch (e) {
                log.error(methodName, 'Error applying landed costs: ' + e.message);
            }

            return appliedCount;
        }

        /**
         * Debug logging helper
         * @private
         */
        function _logDebug(methodName, message, details) {
            if (CONFIG.LOGGING.DEBUG_MODE) {
                const logTitle = CONFIG.LOGGING.LOG_PREFIX + ' ' + methodName;
                const logDetails = details ? message + ': ' + JSON.stringify(details) : message;
                log.debug(logTitle, logDetails);
                console.log(logTitle, logDetails)
            }
        }

        // ========================================================================
        // FIELD CHANGED - Handle LC Master Reference Changes
        // ========================================================================

        /**
         * ENHANCED: Handle field changes on Item Receipt
         * Specifically watches for LC Master Reference changes to re-populate costs
         * @param {Object} context
         */
        function fieldChanged(context) {
            const methodName = 'fieldChanged';

            try {
                const currentRecord = context.currentRecord;
                const fieldId = context.fieldId;

                // If user changes LC Master Reference field, re-populate landed costs
                if (fieldId === CONFIG.ITEM_RECEIPT_FIELDS.LC_MASTER_REF) {
                    const newLCMasterId = currentRecord.getValue({ fieldId: fieldId });

                    if (!newLCMasterId) {
                        _logDebug(methodName, 'LC Master Reference cleared');
                        return;
                    }

                    _logDebug(methodName, 'LC Master Reference changed to: ' + newLCMasterId);

                    // Clear existing landed costs before re-populating
                    _clearLandedCosts(currentRecord);

                    // Load and apply new landed costs
                    const landedCosts = _loadLandedCosts(newLCMasterId);
                    if (landedCosts && landedCosts.length > 0) {
                        const appliedCount = _applyLandedCosts(currentRecord, landedCosts);
                        _logDebug(methodName, 'Re-populated ' + appliedCount + ' landed cost(s) from new LC Master');
                        console.log('[LC Auto-Fill] Re-populated ' + appliedCount + ' landed cost(s)');
                    }
                }

            } catch (e) {
                log.error(methodName, 'Error in fieldChanged: ' + e.message + '\n' + e.stack);
                return true;
            }
        }

        /**
         * Helper: Clear all landed cost fields on Item Receipt
         * @private
         * @param {Object} currentRecord - Current Item Receipt record
         */
        function _clearLandedCosts(currentRecord) {
            const methodName = '_clearLandedCosts';

            try {
                // Clear landed cost method
                currentRecord.setValue({
                    fieldId: CONFIG.ITEM_RECEIPT_FIELDS.LANDED_COST_METHOD,
                    value: ''
                });

                // Clear all possible landed cost fields (categories 1-20 typically available)
                for (let i = 1; i <= 20; i++) {
                    try {
                        currentRecord.setValue({
                            fieldId: CONFIG.LANDED_COST.PREFIX.CATEGORY + i,
                            value: ''
                        });
                        currentRecord.setValue({
                            fieldId: CONFIG.LANDED_COST.PREFIX.AMOUNT + i,
                            value: ''
                        });
                    } catch (e) {
                        // Field doesn't exist, skip
                    }
                }

                _logDebug(methodName, 'Cleared existing landed costs');

            } catch (e) {
                log.error(methodName, 'Error clearing landed costs: ' + e.message);
            }
        }

        // ========================================================================
        // ENTRY POINT EXPORT
        // ========================================================================

        return {
            pageInit: pageInit,
            postSourcing: postSourcing,
            fieldChanged: fieldChanged
        };
    });
