# Import LC Master System Reference

## Document Status

- **Purpose:** Working reference for the existing Import LC Master functionality.
- **Scope:** Separate from the current Landed Cost Management (LCM) project.
- **Account inspected:** NetSuite account `9385847`.
- **Root record inspected:** Import LC Master, internal ID `1165`.
- **Root script ID:** `customrecord_import_lc_master`.
- **Snapshot date:** 2026-10-11.
- **Evidence:** NetSuite record type/script UI inspection plus local reference copies and local documentation.

This document describes the system as discovered. It is not a deployment guide and it does not make any NetSuite or source-code changes. Account-side deployment status is only marked as confirmed where it was directly inspected.

## Evidence And Confidence

| Source | What it establishes | Confidence |
| --- | --- | --- |
| NetSuite custom record UI | Record IDs, field IDs, child records, labels, field types, and selected script metadata | Account-confirmed for the inspected pages |
| NetSuite script list | Script names, script IDs, types, API versions, and file names surfaced by the account search | Account-confirmed for surfaced rows; inventory is not yet exhaustive |
| `D:\\netsuite\\Laxfo-Phase Four\\import_lc_master_production - Copy` | Local implementation reference and seven JavaScript files | Local reference only |
| `docs\\SYSTEM_DOCUMENTATION.md` in the local reference | Intended design, formulas, workflows, and deployment notes | Design/reference; some details conflict with current account/local code |
| `LC_NUMBER_DEPENDENCY_ANALYSIS.md` and `LC_NUMBER_DATA_FLOW_DIAGRAM.md` | LC Number dependency and matching strategy | Local reference only |

The NetSuite connector required reauthentication during this discovery, so API-backed record export and a complete deployment audit were not available. The account UI was used for the record and script pages that were inspected.

## Record Model

```mermaid
erDiagram
    PURCHASE_ORDER ||--o{ ITEM_RECEIPT : receives
    PURCHASE_ORDER ||--o| IMPORT_LC_MASTER : "referenced by"
    IMPORT_LC_MASTER ||--o{ LC_MASTER_ITEMS : contains
    IMPORT_LC_MASTER ||--o{ LC_MASTER_LANDED_COST : contains
    VENDOR_BILL }o--o{ LC_MASTER_LANDED_COST : "cost source"
    ITEM_RECEIPT }o--o{ LC_MASTER_ITEMS : "item source"
    ITEM_RECEIPT }o--o{ LC_MASTER_LANDED_COST : "cost allocation"

    PURCHASE_ORDER {
        string custbody_po_type
        string custbody_lc_number
        int custbody_po_lc_master_ref
    }
    IMPORT_LC_MASTER {
        int internalid
        int custrecord_lc_po_ref
        string custrecord_lc_number
        int custrecord_lc_vendor
        int custrecord_lc_subsidiary
        decimal custrecord_lc_master_po_value
        decimal custrecord_lc_master_total_landed_cost
        decimal custrecord_lc_master_final_amount
    }
    LC_MASTER_ITEMS {
        int custrecord_lc_item_parent
        int custrecord_lc_item_item
        int custrecord_grn_number_lc_master
        decimal custrecord_qty_received_lc_master
        decimal custrecord_unit_landed_cost_lc_master
        decimal custrecord_total_unit_cost_lc_master
    }
    LC_MASTER_LANDED_COST {
        int custrecord_lc_master_landed_cost
        int custrecord_lc_cost_category
        int custrecord_lc_cost_source_tran
        decimal custrecord_lc_cost_amount
        int custrecord_lc_cost_item_receipt_ref
    }
    VENDOR_BILL {
        string custbody_purchase_order_no
        string tranid
    }
    ITEM_RECEIPT {
        int custbody_ir_lc_master_ref
        int custbody_ir_shipment_sequence
        string landedcostcategory1_20
        decimal landedcostamount1_20
    }
```

### Parent: Import LC Master

| Script ID | Label | Type | Source/list |
| --- | --- | --- | --- |
| `custrecord_lc_subsidiary` | Subsidiary | List/Record | Subsidiary |
| `custrecord_lc_vendor` | Source Vendor | List/Record | Vendor |
| `custrecord_lc_po_ref` | PO Number | List/Record | Transaction |
| `custrecord_bank_name_lc_master` | Bank Name | List/Record | Bank Name |
| `custrecord_branch_name_lc_master` | Branch Name | List/Record | Branch Name |
| `custrecord_lc_number` | LC Number | Multiple Select | LC NUMBER |
| `custrecord_lc_value_lc_master` | LC Value | Currency | - |
| `custrecord_margin_amount_lc_master` | LC Margin Amount | Currency | - |
| `custrecord_lc_type_lc_master` | LC Type | List/Record | LC Type |
| `custrecord_lc_status_lc_master` | LC Status | List/Record | LC Status |
| `custrecord_lc_last_shipment_date_lc_mast` | LC Last Shipment | Date | - |
| `custrecord_lc_expire_date_lc_master` | LC Expire Date | Date | - |
| `custrecord_lc_amendment_date_lc_master` | LC Amendment Date | Date | - |
| `custrecord_lc_amendment_no_lc_master` | LC Amendment NO. | Free-Form Text | - |
| `custrecord_lc_issue_date_lc_master` | LC Issue Date | Date | - |
| `custrecord_incoterms_lc_master` | Incoterm | List/Record | Incoterm |
| `custrecord125` | Bill Of Lading | Free-Form Text | - |
| `custrecord_external_document_no_lc_mast` | External Document No. | Free-Form Text | - |
| `custrecord_internal_doc_number` | Internal DOC Number | Free-Form Text | - |
| `custrecord_shipment_mode_lc_master` | Shipment Mode | List/Record | Shipment Mode |
| `custrecord_loading_port_lc_master` | Loading Port | Free-Form Text | - |
| `custrecord_irc_no_lc_master` | IRC NO. | Free-Form Text | - |
| `custrecord_cover_note_no_lc_master` | Cover Note No. | Free-Form Text | - |
| `custrecord_psi_number_lc_master` | PSI Number | Free-Form Text | - |
| `custrecord_air_vassel_name_lc_master` | Air/ Vassel Name | Free-Form Text | - |
| `custrecord_proforma_invoice_lc_master` | Pro- Forma Invoice | Free-Form Text | - |
| `custrecord_lc_master_po_value` | PO Value | Currency | - |
| `custrecord_lc_master_total_landed_cost` | Landed Cost | Currency | - |
| `custrecord_lc_master_final_amount` | Final Amount | Currency | - |
| `custrecord_lc_item_receipts` | LC Item Receipts | Multiple Select | Transaction |

Account settings observed on the parent include `Show ID`, creation/last-modified fields, UI/mobile/attachments/notes, inline editing/deletion, global search/menu visibility, and optimistic locking. Access is configured to require custom record entry permission.

### Child: LC Master Items

- **Internal ID:** `1166`
- **Script ID:** `customrecord_items_lc_master`
- **Parent sublist:** `recmachcustrecord_lc_item_parent`
- **Parent field:** `custrecord_lc_item_parent`

| Script ID | Label | Type | Source/list |
| --- | --- | --- | --- |
| `custrecord_grn_number_lc_master` | LC Item Receipt Ref | List/Record | Transaction |
| `custrecord_lc_item_shipment_no` | LC Item Shipment No | Free-Form Text | - |
| `custrecord_lc_item_item` | Items | List/Record | Item |
| `custrecord_description_lc_master` | Description | Text Area | - |
| `custrecord_receiving_location_lc_master` | Receiving Location | List/Record | Location |
| `custrecord_qty_received_lc_master` | Quantity Received | Free-Form Text | - |
| `custrecord_qty_billed_lc_master` | Quantity Billed | Free-Form Text | - |
| `custrecord_qty_expected_lc_master` | Quantity Expected | Free-Form Text | - |
| `custrecord_qty_remaining_lc_master` | Quantity Remaining | Free-Form Text | - |
| `custrecord_units_lc_master` | Units Type | List/Record | Units Type |
| `custrecord_po_rate_lc_master` | PO Rate | Currency | - |
| `custrecord_currency_lc_master` | Currency | List/Record | Currency |
| `custrecord_exchange_rate_lc_mas_lcm` | Exchange Rate | Currency | - |
| `custrecord_unit_landed_cost_lc_master` | Unit Landed Cost | Currency | - |
| `custrecord_total_unit_cost_lc_master` | Total Unit Cost | Currency | - |
| `custrecord_amount_lc_master` | Amount | Currency | - |
| `custrecord_lc_item_parent` | Hidden LC Master | List/Record | Import LC Master |

The child record allows inline editing and inline deletion in the inspected account. The parent link is hidden from list display.

### Child: LC Master Landed Cost

- **Internal ID:** `1167`
- **Script ID:** `customrecord_lc_master_landed_cost`
- **Parent sublist:** `recmachcustrecord_lc_master_landed_cost`
- **Parent field:** `custrecord_lc_master_landed_cost`

| Script ID | Label | Type | Source/list |
| --- | --- | --- | --- |
| `custrecord_lc_master_landed_cost` | Hidden Landed Cost | List/Record | Import LC Master |
| `custrecord_lc_cost_item_receipt_ref` | LC Cost Item Receipt Ref | List/Record | Transaction |
| `custrecord_lc_cost_category` | Cost Category | List/Record | Cost Category |
| `custrecord_lc_cost_source` | Cost Source | List/Record | Cost Source Type |
| `custrecord_lc_cost_source_tran` | Transaction Number | List/Record | Transaction |
| `custrecord_lc_cost_amount` | Amount | Currency | - |
| `custrecord_currency_lc_master_lcm` | Currency | List/Record | Currency |
| `custrecord_exchange_rate_lc_master` | Exchange Rate | Currency | - |
| `custrecord_effective_date_lc_master` | Transaction Date | Date | - |
| `custrecord_lc_cost_allocation` | Allocation Method | List/Record | Allocation Method |
| `custrecord_lc_cost_shipment_no` | LC Cost Shipment No | Free-Form Text | - |

The child record also allows inline editing and deletion in the inspected account.

## Account-Side Script Inventory

The following rows were surfaced while filtering the account script list for Import LC Master, item receipt, landed cost, and LC-related names. This is an observed inventory, not yet a complete deployment export.

| Account script name | Script ID | Type | API | File |
| --- | --- | --- | --- | --- |
| Import LC Master - PO Linking | `customscript_lc_master_po_link_ue` | User Event | 2.1 | `import_lc_master_po_link_ue.js` |
| Import LC Master CS | `customscript_import_lc_master_cs_enhance` | Client | 2.1 | `import_lc_master_CS_enhanced.js` |
| IR Landed Cost for LC Type PO CS | `customscript_item_receipt_cs` | Client | 2.1 | `item_reciept_cs.js` |
| Item Receipt Landed Cost CS | `customscript_item_receipt_landed_cost_cs` | Client | 2.1 | `item_receipt_landed_cost_client.js` |
| Item Receipt PDF Generator | `customscript_item_receipt_pdf` | Suitelet | 2.1 | `item-receipt-sl.js` |
| Item Receipt Sync UE | `customscript_item_receipt_sync_ue` | User Event | 2.1 | `item_receipt_sync_UE.js` |
| LC Item Receipt CS | `customscript_lc_item_receipt_cs` | Client | 2.1 | `lc_item_reciept_cs.js` |
| LC Master - Sync Item Receipts SL | `customscript_lc_master_sync_ir_sl` | Suitelet | 2.1 | `lc_master_sync_ir_suitelet.js` |
| LC Master Populate Items SL | `customscript_lc_populate_items_sl` | Suitelet | 2.1 | `lc_master_populate_items_sl.js` |
| LC Number in Memo CS | `customscript_lc_number_in_memo_cs` | Client | 2.1 | `lc_number_in_memo_cs.js` |

### Directly confirmed deployment

The account page for script internal ID `1660` was inspected:

- Script: `customscript_import_lc_master_cs_enhance`
- Deployment: `customdeploy_import_lc_master_cs_enhance`
- Applies to: Import LC Master
- Deployed: Yes
- Status: Released
- Log level: Debug

The following deployment was also confirmed during the cleanup audit:

- Script: `customscript_vendor_bill_sync_lc_ue` (internal ID `1882`)
- Deployment: `customdeploy_vendor_bill_sync_lc_ue`
- Applies to: Vendor Bill
- Deployed: Yes
- Status: Released
- Event: After Submit

The Item Receipt record had three deployed Client Scripts. `customscript_item_receipt_landed_cost_cs` (internal ID `1661`) is the functional Import LC Master cost-population script. `customscript_item_receipt_cs` (internal ID `1879`) and `customscript_lc_item_receipt_cs` (internal ID `1664`) were legacy `saveRecord` validators that independently inspected old native landed-cost fields. They overlapped on the same record but did not populate or synchronize the LC Master. On 2026-10-11 their deployments were disabled reversibly: `customdeploy_item_receipt_cs` and `customdeploy_lc_item_receipt_cs` now have `Deployed = No`. The script records and source files remain available for rollback until post-disable testing is complete.

The resulting Item Receipt deployment set is now singular by responsibility: `customdeploy_item_receipt_landed_cost_cs` remains `Deployed = Yes` for client-side LC Master cost population, and `customdeploy_item_receipt_sync_ue` remains `Deployed = Yes` for server-side receipt/LC Master synchronization. The disabled validator deployments must not be re-enabled unless a replacement validation requirement is documented and tested.

## Local Reference Files

Reference folder:

`D:\\netsuite\\Laxfo-Phase Four\\import_lc_master_production - Copy`

| Local file | Role | Main responsibility |
| --- | --- | --- |
| `import_lc_master_cs_enhanced.js` | Client Script | Populate items/costs, validate lines, calculate costs, trigger sync actions |
| `import_lc_master_po_link_ue.js` | User Event | Write the LCM reference back to the selected PO |
| `item_receipt_landed_cost_client.js` | Client Script | Find the LCM for a new Item Receipt and prefill landed cost fields |
| `item_receipt_sync_UE.js` | User Event | Shipment sequence, Item Receipt validation, sync items/costs back to LCM |
| `lc_master_populate_items_sl.js` | Suitelet | Server-side item population for large PO/Item Receipt sets |
| `lc_master_sync_ir_suitelet.js` | Suitelet | Push LCM landed costs back to linked Item Receipts |
| `vendor_bill_sync_to_lc_master_ue.js` | User Event | Vendor Bill reference handling and bill-to-LCM synchronization |

All seven local JavaScript files in this reference folder passed `node --check` during discovery. This confirms syntax only, not account deployment or functional correctness.

There is also an older local folder:

`D:\\netsuite\\Laxfo-Phase Four\\import_lc_master_production`

The two folders are not identical. The newer `- Copy` folder contains `lc_master_populate_items_sl.js` and `vendor_bill_sync_to_lc_master_ue.js`, while the older folder does not. Several shared files have different hashes and line counts. Do not assume either folder is the account's exact production source.

## Script Responsibilities And Entry Points

### 1. `import_lc_master_cs_enhanced.js`

**Type:** Client Script on `customrecord_import_lc_master`.

This is the main UI and calculation controller.

Observed entry points:

- `pageInit`
- `fieldChanged`
- `sublistChanged`
- `validateLine`
- `lineInit`
- `saveRecord`

Important operations:

1. On edit, checks for untracked Vendor Bills after a short delay when Vendor and PO are available.
2. When the PO changes, fetches Item Receipts and/or PO lines and populates `LC Master Items`.
3. When the LC Number changes, fetches matching Vendor Bills and builds Landed Cost rows.
4. Validates Landed Cost lines, including positive amount and Cost Category.
5. Calculates total landed cost, final amount, shipment-wise cost, unit landed cost, and total unit cost.
6. Claims orphaned item rows when later Item Receipt synchronization finds a matching existing row.
7. Calls the Item Receipt sync Suitelet for the UI action that pushes cost rows back to receipts.
8. Uses a threshold of 100 items to choose between client-side and Suitelet item population; local configuration also records a maximum of 5000 items for the large-PO path.

Local function landmarks include `fetchItemReceiptsFromPO`, `fetchPOItems`, `populateItemsFromItemReceipts`, `populatePOItems`, `fetchVendorBills`, `populateLandedCosts`, `calculateShipmentWiseCosts`, `calculateItemCosts`, `manuallyCalculateCosts`, `syncItemReceiptsNew`, and `checkAndAddUntrackedBills`.

### 2. `import_lc_master_po_link_ue.js`

**Type:** User Event on `customrecord_import_lc_master`.

On `CREATE` and relevant `EDIT` events it:

1. Reads the selected PO from `custrecord_lc_po_ref`.
2. Loads the PO.
3. Writes the LCM internal ID to `custbody_po_lc_master_ref`.
4. The newer local copy writes only `custbody_po_lc_master_ref`; it does not copy LC Number to the PO.
5. Saves the PO only when values need updating.

The older local folder contains the retired LC Number copy behavior. The PO reference is the canonical relationship key; LC Number should remain optional display/reference data and should not be required for Vendor Bill discovery.

### 3. `item_receipt_landed_cost_client.js`

**Type:** Client Script on Item Receipt.

It runs on `CREATE` and `COPY` rather than ordinary edit mode.

Main path:

1. Read `Created From` and verify it is a Purchase Order.
2. Read the PO Vendor, Subsidiary, PO reference, and `custbody_po_type`.
3. Exit for non-Import PO types.
4. Search for the matching Import LC Master using Vendor, PO, and Subsidiary. Do not add an optional `custbody_lc_number` search filter when that field is unavailable on the account.
5. Load Landed Cost child rows that do not yet have an Item Receipt reference.
6. Populate native Item Receipt landed-cost category/amount/source fields.
7. Set the Item Receipt LCM reference, using the local field configured in the script.

The search is client-side and raises an error if multiple LCM matches are found. The intended reason for filtering untracked costs is to avoid assigning the same cost to multiple shipments.

### 4. `item_receipt_sync_UE.js`

**Type:** User Event on Item Receipt.

#### `beforeSubmit`

- Reads the LCM reference, PO, Vendor, and Subsidiary.
- On `CREATE`, calculates the next shipment sequence for the same PO and writes `custbody_ir_shipment_sequence`.
- On `EDIT`/`XEDIT`, checks whether linked/billed transactions make the change unsafe.
- Logs or validates subsidiary alignment.

#### `afterSubmit`

The event exits when no LCM reference is present. For linked receipts it:

1. Detects item and landed-cost changes.
2. Synchronizes receipt item lines to LCM Items.
3. Claims or creates matching LCM item rows.
4. Synchronizes landed-cost rows to LCM Landed Cost rows.
5. Updates receipt references, shipment numbers, quantities, locations, sources, and dates.
6. Recalculates LCM totals and item costs.
7. Uses retry/reload logic for optimistic-lock or record-changed conditions.

The local script contains a configuration mismatch described later in this document: some item field IDs in this User Event are older names than the current UI field IDs.

### 5. `lc_master_populate_items_sl.js`

**Type:** Suitelet for large item population.

It receives a saved LCM ID, PO ID, mode, and optionally serialized Item Receipt data. It can populate from:

- PO lines, or
- Item Receipts linked to the PO.

Local configuration records a 5000 item maximum, 500 item batches, and a 240000 ms execution budget. The Suitelet exists to move heavy searches and record writes out of the browser Client Script.

### 6. `lc_master_sync_ir_suitelet.js`

**Type:** Suitelet called by the LCM Client Script.

Main flow:

1. Receive `lcMasterId`.
2. Load the Import LC Master.
3. Find Landed Cost rows with `custrecord_lc_cost_item_receipt_ref` populated.
4. Group costs by Item Receipt.
5. Load each Item Receipt.
6. Read current landed-cost values and detect duplicate category conflicts.
7. Clear the existing native landed-cost category/amount/source slots.
8. Apply the LCM category, amount, source, and source transaction values.
9. Save each Item Receipt.
10. Reload the LCM to avoid stale-record conflicts.
11. Recalculate LCM totals and item costs.
12. Return a JSON result with successful, failed, and skipped receipts.

This is a destructive synchronization of the native landed-cost slots: it can replace manually entered/native values on the targeted receipts. That behavior must be considered before using the Sync action as a repair tool.

### 7. `vendor_bill_sync_to_lc_master_ue.js`

**Type:** User Event on Vendor Bill in the local reference.

Intended responsibilities:

- On `CREATE`, auto-fill a reference number using the Vendor Bill transaction number.
- On `EDIT`, detect changed, added, or removed landed-cost lines.
- On `DELETE`, remove the corresponding LCM cost rows.
- Find related LCM records by Landed Cost child transaction reference and PO fallback.
- Recalculate LCM totals and item costs after synchronization.

The local implementation catches synchronization errors rather than preventing the Vendor Bill save. This means an LCM can become stale when the sync fails unless the logs or a later repair flow are checked.

The local documentation says the generated reference should be `VENDBILL{number}`. The newer local code instead reads the transaction number and writes that value to `tranid` under certain conditions. This must be verified against the live account before relying on the prefix behavior.

## Main Data Flow

```mermaid
flowchart TD
    A[Create Import Purchase Order] --> B{PO Type is Import?}
    B -->|No| Z1[Import LC flow stops]
    B -->|Yes| C[Set PO vendor, subsidiary, LC number and PO data]
    C --> D[Create Import LC Master]
    D --> E[PO Linking User Event]
    E --> F[Write custbody_po_lc_master_ref on PO]
    F --> G[Select PO on LC Master]
    G --> H{PO/item count below threshold?}
    H -->|Yes| I[Client Script reads PO/IR data]
    H -->|No| J[Populate Items Suitelet reads PO/IR data]
    I --> K[Write LC Master Items]
    J --> K
    K --> L[Find matching Vendor Bills]
    L --> M[Write LC Master Landed Cost rows]
    M --> N[Calculate totals and unit costs]
    N --> O[Create or edit Item Receipt from PO]
    O --> P[Item Receipt Client Script]
    P --> Q[Find untracked LCM costs]
    Q --> R[Prefill native Item Receipt landed costs]
    R --> S[Item Receipt User Event]
    S --> T[Write shipment sequence]
    T --> U[Sync receipt items and costs back to LCM]
    U --> V[Recalculate LCM]
    V --> W{Bill or receipt cost changed?}
    W -->|Vendor Bill change| X[Vendor Bill User Event syncs LCM]
    W -->|Need push to receipts| Y[Sync Item Receipts action]
    X --> V
    Y --> AA[Sync Item Receipts Suitelet]
    AA --> AB[Rewrite targeted receipt landed-cost slots]
    AB --> V
```

## End-To-End Workflow

### Step 1: Purchase Order

The PO is the transaction anchor. The relevant custom fields are:

- `custbody_po_type` - determines whether the PO is an Import PO.
- `custbody_lc_number` - optional LC Number reference in the documented design.
- `custbody_po_lc_master_ref` - back-reference to the Import LC Master.

The PO also supplies Vendor, Subsidiary, body Location, line item, line Location, quantity, units, rate, currency, exchange rate, and line-level receipt history.

### Step 2: Create Or Link Import LC Master

The user creates the parent record and selects the source PO. The PO Linking User Event updates the PO with the LCM internal ID. The local variants differ on whether the PO LC Number is also copied.

The parent record is the business container for:

- Import LC identity and banking/shipping data.
- Selected PO reference.
- Summary PO Value, Landed Cost, and Final Amount.
- Item detail rows.
- Landed Cost detail rows.
- Item Receipt reference summary.

### Step 3: Populate LC Master Items

The Client Script first tries Item Receipts for the PO. It can fall back to PO line data. For larger sets it calls the Populate Items Suitelet.

The item rows carry:

- Item and description.
- Receiving Location.
- Expected, received, billed, and remaining quantities.
- Units, PO rate, currency, and exchange rate.
- Unit landed cost, total unit cost, and amount.
- Item Receipt and shipment references.

The design supports partial and multiple shipments. A row can represent quantity received in a particular Item Receipt while the remaining quantity is recalculated against the PO.

### Step 4: Discover Landed Costs From Vendor Bills

Vendor Bills are matched using a combination of:

- Vendor.
- PO reference.
- Subsidiary.
- LC Number where available.
- Landed Cost child transaction reference when a row has already been synchronized.

The Client Script groups or deduplicates cost information by Cost Category and tracks whether a Vendor Bill or Item Receipt already contributed the cost. On later LCM edits it checks for untracked bills and adds only new cost rows.

### Step 5: Create Or Edit Item Receipt

On a new Item Receipt from an Import PO, the Item Receipt Client Script searches for the matching LCM. It loads only Landed Cost rows that are not already assigned to an Item Receipt and populates native landed-cost fields.

When the Item Receipt is saved, the Item Receipt User Event:

- Generates a shipment sequence.
- Synchronizes receipt item quantities and locations.
- Links matching LCM item rows.
- Synchronizes landed-cost source/category/amount data.
- Recalculates the LCM.

The Item Receipt is therefore both a consumer of LCM costs and a source of shipment/receipt detail back into the LCM.

### Step 6: Vendor Bill Changes

The local Vendor Bill User Event is intended to keep the LCM current when a bill is edited or deleted. It extracts landed-cost lines, finds their LCM, updates/adds/removes child cost rows, then recalculates LCM totals and item costs.

The current local behavior catches errors instead of failing the Bill transaction. Operationally, this favors saving the Bill but creates a stale-LCM risk.

### Step 7: Sync Item Receipts

The LCM Client Script invokes `lc_master_sync_ir_suitelet.js` when the user chooses Sync Item Receipts. The Suitelet groups LCM Landed Cost rows by linked Item Receipt and rewrites the native receipt landed-cost slots for each target receipt.

This is intended for propagation after cost assignment or correction. It is not a no-op refresh: it clears targeted landed-cost fields first and then writes the LCM-derived values.

## Cost Calculation

The documented shipment-wise formula is:

```text
Shipment Total Landed Cost = SUM(costs where IR Ref = this Item Receipt)
Shipment Total Price = SUM(PO Rate * Quantity for this shipment)
LC Ratio = Shipment Total Landed Cost / Shipment Total Price
Unit Landed Cost = PO Rate * LC Ratio
Total Unit Cost = PO Rate + Unit Landed Cost
Amount = Total Unit Cost * Quantity Received
```

The Client Script uses shipment-aware calculations when Item Receipt references exist and a single calculation path when they do not. The final fields written to LC Master Items are `Unit Landed Cost`, `Total Unit Cost`, and `Amount`.

## Multi-Shipment Behavior

Example:

1. PO quantity is 100.
2. Item Receipt 1 receives 50 and gets shipment sequence 1.
3. Item Receipt 2 receives the remaining 50 and gets shipment sequence 2.
4. LCM Item rows are linked to each receipt through the GRN/Item Receipt reference.
5. Landed Costs assigned to receipt 1 are calculated against receipt 1's tracked items.
6. Remaining quantities are recalculated as later receipts are saved.
7. Untracked Landed Cost rows remain available for later receipt assignment.

The design goal is to avoid allocating the same cost to every shipment. The main control is the Item Receipt reference on the Landed Cost child row.

```mermaid
sequenceDiagram
    participant PO as Purchase Order
    participant LCM as Import LC Master
    participant IR1 as Item Receipt 1
    participant IR2 as Item Receipt 2
    participant VB as Vendor Bill

    PO->>LCM: Link PO and populate item plan
    VB->>LCM: Add untracked cost rows
    PO->>IR1: Receive partial quantity
    IR1->>LCM: Link item rows and shipment 1
    LCM->>LCM: Calculate shipment 1 cost ratio
    PO->>IR2: Receive remaining quantity
    IR2->>LCM: Link item rows and shipment 2
    LCM->>LCM: Recalculate remaining and shipment 2 costs
    LCM->>IR1: Optional Sync Item Receipts action
    LCM->>IR2: Optional Sync Item Receipts action
```

## Matching And Deduplication Rules

The local reference describes two complementary matching strategies:

1. Match Vendor Bills to Item Receipts by date proximity and PO context.
2. Match LCM/Vendor Bill/Item Receipt relationships by internal IDs and direct transaction references where available.

LC Number is intended as an optional refinement, not the only key, according to `LC_NUMBER_DEPENDENCY_ANALYSIS.md`. The fallback is generally Vendor + PO + Subsidiary.

Important consequences:

- Missing LC Number should not necessarily stop the flow in the documented design.
- Multiple matching LCMs can cause the Item Receipt Client Script to stop with a multiple-match error.
- Cost rows already linked to an Item Receipt are treated as tracked and should not be duplicated on another receipt.
- The parent multi-select `custrecord_lc_item_receipts` and child-row direct references can diverge if one is updated without the other.

## Native Item Receipt Landed Cost Mapping

The local design writes NetSuite landed-cost slots using category-derived suffixes:

- `landedcostcategory1` through `landedcostcategory20`
- `landedcostamount1` through `landedcostamount20`
- matching source and source-transaction fields

The sync Suitelet treats the Cost Category internal ID as the suffix in the local implementation. This is account-sensitive and should be verified against the exact native landed-cost field model before changing it.

## Separate Bulk Receive Functionality

The local Bulk Receive reference is separate from Import LC Master:

`D:\\netsuite\\Laxfo-Phase Four\\po_to_receive\\item_receipt_automation`

Scripts:

- `item_receipt_bulk_automation_cs.js`
- `item_receipt_bulk_automation_sl.js`
- `item_receipt_bulk_automation_ue.js`

Fields used by that flow:

- `custbody_bulk_to_location`
- `custbody_bulk_lot_serial`
- `custbody_bulk_bin_number`

The Bulk Receive flow generally requires the Item Receipt to be saved first, then the user runs the Suitelet action to create inventory detail. The local search found no `lc_master`, `import_lc`, `custbody_ir_lc`, or landed-cost references in that folder. Therefore it should be treated as an independent Item Receipt automation, not as part of the Import LC Master relationship, unless account deployment inspection proves otherwise.

## Known Mismatches And Risks

These are the highest-value areas to inspect when fixing an issue in this system.

### 1. Local source variants are divergent

The older production folder and the newer `- Copy` folder have different hashes and line counts. The newer folder adds the Populate Items Suitelet and Vendor Bill User Event. Neither folder is proven to be the exact account source.

### 2. Item field IDs differ between live UI and local scripts

Live UI fields observed:

- Description: `custrecord_description_lc_master`
- Units: `custrecord_units_lc_master`
- Currency: `custrecord_currency_lc_master`
- Exchange Rate: `custrecord_exchange_rate_lc_mas_lcm`

Some local User Event/Suitelet configuration uses older names:

- `custrecord_lc_item_description`
- `custrecord_lc_item_units`
- `custrecord_lc_item_currency`
- `custrecord_lc_item_exchange_rate`

This can cause one script to write/read different fields from the UI or from another script. It is the first code-level mismatch to check for missing item data.

### 3. PO Linking behavior differs

The current local copy writes the PO LCM reference but does not copy LC Number. The older local variant has LC Number logic. Documentation describes both behaviors in different sections. Confirm the deployed file before changing matching logic.

### 4. Vendor Bill reference behavior differs

Documentation describes a `VENDBILL` prefix. The newer local Vendor Bill code sets the transaction number value to `tranid` under its condition. Confirm the actual deployed script and a live Vendor Bill before assuming a prefix exists.

### 5. Vendor Bill sync is live, but source parity still needs confirmation

The account has `customdeploy_vendor_bill_sync_lc_ue` deployed and released on Vendor Bill after submit. The local newer copy contains the matching `vendor_bill_sync_to_lc_master_ue.js`. The account source media could not be read in the browser because the media URL was blocked by the browser, so exact source parity remains unverified. Do not disable this deployment as part of the Item Receipt duplicate cleanup.

### 6. Import LC Master cost-population source was corrected

The reported error was caused by the live `customscript_import_lc_master_cs_enhance` source searching Vendor Bills with the unavailable `custbody_lc_number` field. The corrected `/SuiteScripts/import_lc_master_CS_enhanced.js` now uses `fetchVendorBills(vendorId, poId)` and filters Vendor Bills only by `custbody_purchase_order_no`. The same File Cabinet path was uploaded through SuiteCloud CLI and re-imported from the account to verify the live source. The remaining `custbody_lc_number` configuration entry is unused by the Vendor Bill search and is retained only for legacy/root-record compatibility.

### 6a. Item Receipt landed-cost prefill uses the actual child schema

The saved Import LC Master record `26` for PO `PO-0000000302` has two unallocated `LC Opening Charge` rows totaling `60,000.00`. The child record does not contain `custrecord_lc_cost_allocation`; its visible fields are the cost category, source, source transaction, amount, currency, exchange rate, transaction date, shipment number, and Item Receipt reference. The Item Receipt client script must not read the removed/nonexistent allocation field, because that exception causes the whole child-row loader to return no costs. The corrected script leaves the Item Receipt's native allocation method unchanged and applies the valid child data to the matching native category amount/source/source-transaction fields.

During live verification, Master `26` initially did not match because its subsidiary was `DBL Digital Limited : Digital Electronics Limited` while PO `16646` used `DBL Digital Limited : Electronics Distribution Ltd.`. The Master record was corrected to the PO's subsidiary. A fresh transformed Item Receipt then reached the `applied` path and showed `60,000.00` in the native `LC Opening Charge` amount field, proving that duplicate child rows for the same category are aggregated before prefill.

### 6b. 17 October 2026 client observations and flow boundary

The Import LC Master flow and the separate Landed Cost Management flow must not be mixed:

1. Import LC Master discovers Vendor Bills through the PO body field `custbody_purchase_order_no`. A Bill generated by the separate LCM accounting Suitelet is not automatically discoverable by Import LC Master because that Bill is not created from a single PO and the LCM flow does not set that Import LC Master reference field.
2. The supported Import LC Master sequence is `Import PO -> Vendor Bill with PO reference -> Import LC Master -> Item Receipt`. The Item Receipt client script pre-fills native landed cost when Vendor, PO, and Subsidiary match; the Sync Item Receipts action is used only after child cost rows have Item Receipt references.
3. The Import LC Master sync Suitelet previously attempted to read `custrecord_lc_cost_allocation`, but the live child record does not contain that field. The local script now uses the native `VALUE` default instead of reading the removed field.
4. Serialized inventory still requires actual serial numbers supplied by the user. The LCM-created receipt flow cannot invent supplier serials; a failed serialized receipt should be checked for serial/inventory-detail input rather than treated as a landed-cost calculation failure.
5. The LCM Accounting error `Please choose an item to add` means the mapped `LC Cost Item` was not accepted on the Vendor Bill item line. The LCM accounting code now reads the selected item back before commit and reports the affected row and mapping instead of allowing NetSuite's generic error.
6. Import LC Master item-level landed-cost values are recalculated after Vendor Bill cost rows are populated and again before the parent record saves, so the header total and child Unit Landed Cost/Total Unit Cost/Amount values persist together. Before an Item Receipt exists, the calculation uses Quantity Expected as the allocation base; after a child row has an Item Receipt reference, it uses Quantity Received.

### 6. Quantity fields are Free-Form Text

The live child UI reports quantity fields as Free-Form Text while the scripts treat them as numeric quantities. Parsing, blank handling, decimal precision, and comparisons should be checked before changing quantity logic.

### 7. Inline edit/delete weakens source integrity

Both child records allow inline edit/delete in the inspected account. Unless the User Events enforce all invariants, users can change or remove rows without the parent Client Script lifecycle running.

### 8. Client-only matching can fail at runtime

The Item Receipt Client Script performs the LCM search in the browser and stops when it finds multiple matches. It is not a complete server-side uniqueness guarantee.

### 9. Sync can overwrite native receipt costs

The Sync Item Receipts Suitelet clears and rewrites targeted native landed-cost slots. Manual changes on the Item Receipt can be lost when the action is run.

### 10. Sync errors may not block the source transaction

The local Vendor Bill sync catches many errors and logs them. This avoids blocking the Bill but can leave the LCM stale. The same risk should be checked in the Item Receipt sync error paths.

## Issue Investigation Checklist

When a reported issue is raised, trace the flow in this order:

1. **Identify the record and event:** PO, Import LC Master, Vendor Bill, Item Receipt, or Sync Suitelet.
2. **Confirm the deployed script:** script ID, deployment ID, Applies To, status, event type, and file cabinet path.
3. **Confirm exact field IDs:** especially the four Item field ID mismatches listed above.
4. **Confirm matching keys:** Vendor, PO, Subsidiary, LC Number, and direct child transaction references.
5. **Check row state:** whether the Landed Cost row already has an Item Receipt reference or source transaction.
6. **Check quantity types:** blank text, zero, decimal, and formatted numeric strings.
7. **Check source record permissions:** custom record entry permission, transaction permission, and inline edit/delete access.
8. **Check logs:** Client Script browser console, User Event execution log, and Suitelet execution log.
9. **Check stale-record handling:** reload/retry behavior after another script has saved the same record.
10. **Reproduce with one PO, one LCM, one Bill, and one Item Receipt** before testing multiple shipments.

## Recommended Live Verification Before Fixing Code

The next read-only account audit should confirm:

1. All deployments for the ten surfaced scripts and the expected Vendor Bill sync deployment.
2. The active Client Script attached to Import LC Master.
3. The active Client/User Event scripts attached to Item Receipt.
4. The active User Event attached to Vendor Bill.
5. The exact custom field IDs on the deployed forms and sublists.
6. One complete record chain: PO -> Import LC Master 1165-style record -> Vendor Bill -> Item Receipt.
7. Whether the account uses the older or newer PO Linking behavior.
8. Whether the account uses `VENDBILL`-prefixed reference numbers.
9. Whether the account's native landed-cost field suffixes are category IDs.
10. Whether the Bulk Receive scripts are deployed on the same Item Receipt form and can conflict with the Import LC scripts.

## Local Reference Paths

- `D:\\netsuite\\Laxfo-Phase Four\\import_lc_master_production - Copy\\docs\\SYSTEM_DOCUMENTATION.md`
- `D:\\netsuite\\Laxfo-Phase Four\\import_lc_master_production - Copy\\LC_NUMBER_DEPENDENCY_ANALYSIS.md`
- `D:\\netsuite\\Laxfo-Phase Four\\import_lc_master_production - Copy\\LC_NUMBER_DATA_FLOW_DIAGRAM.md`
- `D:\\netsuite\\Laxfo-Phase Four\\import_lc_master_production - Copy\\import_lc_master_cs_enhanced.js`
- `D:\\netsuite\\Laxfo-Phase Four\\import_lc_master_production - Copy\\import_lc_master_po_link_ue.js`
- `D:\\netsuite\\Laxfo-Phase Four\\import_lc_master_production - Copy\\item_receipt_landed_cost_client.js`
- `D:\\netsuite\\Laxfo-Phase Four\\import_lc_master_production - Copy\\item_receipt_sync_UE.js`
- `D:\\netsuite\\Laxfo-Phase Four\\import_lc_master_production - Copy\\lc_master_populate_items_sl.js`
- `D:\\netsuite\\Laxfo-Phase Four\\import_lc_master_production - Copy\\lc_master_sync_ir_suitelet.js`
- `D:\\netsuite\\Laxfo-Phase Four\\import_lc_master_production - Copy\\vendor_bill_sync_to_lc_master_ue.js`

## Discovery Limitations

- No NetSuite data was edited, saved, deleted, or deployed during this documentation task.
- A complete account deployment export was not completed because the NetSuite connector required reauthentication and the browser deployment audit was interrupted.
- The local references contain conflicting versions, so live account behavior must win over local documentation when debugging.

