# Landed Cost Management - Record Reference

Last updated: 2026-11-10

This document is the working record and field reference for the Landed Cost Management customization. It captures the current NetSuite custom records, field usage, and parent-child relationships. For implemented behavior and requirement chunks, see [lcm_implemented_requirements.md](./lcm_implemented_requirements.md).

### 10 November 2026 receipt payload correction

Native costing boundary: LCM supplies receipt inputs; NetSuite performs valuation/GL costing on the native save. After-submit LCM work is limited to validation, custom linkage/history, derived LCM values and status, with no second native receipt save. NetSuite item `Track Landed Cost` is required for positive tracked allocation targets and is separate from LCM `Track Item`. Recalculate can retry missing history links against an existing source marker without changing native receipt costs or creating another receipt. A legacy deferred zero-cost receipt must be repaired through its own explicit Edit/Save.

- Native receipt cleanup preserves NetSuite's category definitions and valid Manual sources; it clears legacy source Bill references and resets amounts to numeric zero before applying LCM costs.
- `custbody_lc_number` is account-dependent. On account `9385847` it is a Select to `customlist466`; LCM 61's LC Number `LC-253647360345` has no matching option. Client and server resolve existing list labels with `setText` and skip unmatched optional values. They never submit LC text as a list internal ID. The LCM's own LC Number remains authoritative.
- Four regressions reproduced invalid cleanup/Select writes before the fix. These findings are verified in code and account metadata; the exact native save failure remains unconfirmed without execution logs or an end-to-end receipt save.

## 1. Root Custom Record

| Property | Value |
| --- | --- |
| Record name | Landed Cost Management |
| Script ID | `customrecord_landed_cost_management` |
| Internal type ID | `2517` |
| SDF object | `src/Objects/customrecord_landed_cost_management.xml` |
| Purpose | Header/root record for landed cost processing. It stores LC, port, incoterm, selected PO context, and owns child item and landed-cost rows. Shipment numbering is record auto-numbered. |
| UI tabs | `Items`, `Landed Cost`, plus standard notes/files tabs |
| Main customization added | Header-level receivable PO selector supports the generated `LCM Items` child sublist. |

### Root Field Reference

| Name | Field ID | Type | What this is for |
| --- | --- | --- | --- |
| Purchase Order Vendor | `custrecord_lcm_vendor` | Select, Vendor (`-3`) | Header vendor used only for selected PO filtering and validation. Landed Cost row `Vendor Name` drives generated Vendor Bills. |
| Subsidiary | `custrecord_lcm_subsidiary` | Select, `-117` | Subsidiary context sourced from Vendor and disabled on the form. |
| Selected Purchase Orders | `custrecord_lcm_selected_pos` | Multi-select, Purchase Order (`-30`) | Stored PO selection field. The form makes it read-only and users populate it through the `Select Receivable POs` Suitelet, which lists only POs for the selected Purchase Order Vendor with `custbody_po_type = Import` and at least one receivable open item line. Changing this field regenerates the `LCM Items` child sublist from selected PO item lines. |
| Shipment Status | `custrecord_lcm_shipment_status` | Select, `customlist2527` | Dynamic shipment state: `To Be Shipped` before any Landed Cost row exists; `In Transit` until every Bill row is allocated and every positive-quantity LCM Item is linked to a generated Item Receipt; then `Partially Received` or `Received` from the Items tab Receive Status values. |
| Shipment Number | `custrecord_lcm_shipment_number` | Text | Legacy hidden shipment number text field. Shipment numbering now uses the custom record auto-number/name with `SHIP-` prefix and 5 minimum digits. |
| Shipment Date | `custrecord_lcm_shipment_date` | Date | Shipment date for the landed cost record. |
| LC Loan Number | `custrecord_lcm_lc_laon_number` | Text | LC loan number. Existing spelling in NetSuite is `laon`. |
| Master PI Number | `custrecord_lcm_master_pi_number` | Text | Master PI reference. |
| LC Number | `custrecord_lcm_lc_number` | Text | Letter of Credit number. |
| LC Value | `custrecord_lcm_lc_value` | Currency | LC value amount. |
| LC Margin Amount | `custrecord_lcm_lc_margin_amount` | Currency | LC margin amount. |
| LC Type | `custrecord_lcm_lc_type` | Select, `customlist_lc_type` | Defaults to `Import`, is enforced on save, and is disabled on the form. Legacy `LC Bill (Import)` is accepted for compatibility. This LCM customization processes Import Purchase Orders only. |
| LC Status | `custrecord_lcm_lc_status` | Select, `customlist_lc_status` | LC status classification. |
| Loading Port | `custrecord_lcm_loading_port` | Select, `customlist_wmsse_ports` | Loading port. |
| Shipment Mode | `custrecord_lcm_shipment_mode` | Select, `-192` | Shipment mode. |
| External Document No. | `custrecord_lcm_external_doc_no` | Text | External document reference. |
| Incoterm | `custrecord_lcm_incoterm` | Select, `-324` | Incoterm selection. |
| LC Open Date | `custrecord_lcm_lc_open_date` | Date | LC opening date. |
| LC Expire Date | `custrecord_lcm_lc_expire_date` | Date | LC expiry date. |
| LC Amendment Date | `custrecord_lcm_lc_amendment_date` | Date | LC amendment date. |
| LC Amendment No. | `custrecord_lcm_lc_amendment_no` | Text | LC amendment number. |
| LC Cover Note No. | `custrecord_lc_cover_note_no` | Text | LC cover note number. |
| IRC NO. | `custrecord_lcm_irc_no` | Text | IRC reference number. |
| Air/ Vassel Name | `custrecord_lcm_air_vassel_name` | Text | Vessel/air carrier name. Existing label spelling is `Vassel`. |
| Unused PO Line Key | `custrecord_lcmitems_po_line_key` | Hidden text | Accidental parent-scoped field from an early deployment attempt. It is hidden and not used by scripts. Correct child line key is `custrecord_lcmitems_source_line_key`. |

## 2. Child Custom Record: LCM Items

| Property | Value |
| --- | --- |
| Record name | LCM Items |
| Script ID | `customrecord_lcmitems` |
| Internal type ID | `2518` |
| SDF object | `src/Objects/customrecord_lcmitems.xml` |
| Parent link | `custrecord_lcm_lcm_hidden_lcm_item` |
| Parent subtab | `Items` tab on Landed Cost Management |
| Purpose | Generated item-level rows from selected receivable Purchase Order item lines that still have quantity open to receive. These rows provide the item, PO, editable receipt quantity, rate, landed-cost allocation context, and the generated Item Receipt (GRN) audit link. |

### LCM Items Field Reference

| Name | Field ID | Type | What this is for |
| --- | --- | --- | --- |
| Track Item | `custrecord_lcmitems_track_item` | Checkbox | Line-level marker for future processing. Placed first in the field order so it appears at the beginning of the child sublist when form layout follows record field order. |
| PO | `custrecord_lcmitems_po` | Select, Purchase Order (`-30`) | Read-only reference to the PO that produced the item line. Script sets this from the PO internal ID; NetSuite displays the PO number (`tranid`). |
| Vendor Name | `custrecord_lcmitems_vendor` | Hidden select, Vendor (`-3`) | Hidden compatibility/reference value sourced from the source PO header. Users do not edit this on item rows. |
| Item | `custrecord_lcmitems_item` | Select, Item (`-10`) | Item from the PO item line. |
| Description | `custrecord_lcmitems_description` | Text Area | Item/line description from the PO line; falls back to item text if memo is empty. |
| Unit Type | `custrecord_lcmitems_unit_type` | Text | Unit text from the PO line. |
| Receiving Location | `custrecord_lcmitems_receiving_location` | Select, Location (`-103`) | Read-only PO line/header default until receipt creation. Users may fill or override it on the receipt. Successful receipt finalization copies the actual saved location to this item with the receipt link. Linked locations are locked and excluded from PO refresh/backfill. |
| Expected Quantity Receipt | `custrecord_lcmitem_ex_receipt` | Text | PO line quantity still open for receipt: remaining quantity when partially received, otherwise PO quantity. |
| Quantity Receipt | `custrecord_lcmitems_receipt` | Text | Editable quantity that this LCM record is going to receive and bill. Defaults to Expected Quantity Receipt. |
| Quantity Remaining | `custrecord_lcmitems_quantity_remaining` | Text | Computed as Expected Quantity Receipt minus Quantity Receipt. |
| Receive Status | `custrecord_lcmitems_bill_status` | Text | `full` when Expected Quantity Receipt equals Quantity Receipt; otherwise `partial`. Existing field ID is retained for compatibility. |
| PO Currency | `custrecord_lcmitems_po_currency_text` | Text | PO transaction currency text. |
| Exchange Rate | `custrecord_lcmitems_exchange_rate` | Text | Exchange rate from the PO line/header search result. |
| PO Rate | `custrecord_lcmitems_po_rate` | Currency | PO line unit price in the PO currency: foreign line amount divided by quantity, falling back to the foreign rate. Never the search column `rate`, which is already in base currency. |
| PO Value | `custrecord_lcmitems_po_value` | Currency | PO Rate multiplied by PO Exchange Rate and editable Quantity Receipt. Stored in base currency for allocation comparison. |
| Unit Landed Cost | `custrecord_lcmitems_unit_landed_cost` | Currency | Result field for Bill landed-cost allocation per unit. Journal Entry amounts are not included in this calculation. |
| Total Unit Cost | `custrecord_lcmitems_total_unit_cost` | Currency | Result field for converted PO rate plus Bill allocated landed cost per unit. Journal Entry amounts are not included in this calculation. |
| Total Value | `custrecord_lcmitems_total_value` | Currency | Total Unit Cost multiplied by editable Quantity Receipt. Stored in base currency. |
| Item Receipt | `custrecord_lcmitems_item_receipt` | Select, Transaction (`-30`) | Script-managed reference to the Item Receipt/GRN transformed from this row's Purchase Order. It prevents duplicate receiving and is locked after creation. |
| Hidden LCM Item | `custrecord_lcm_lcm_hidden_lcm_item` | Parent select to `customrecord_landed_cost_management` | Parent-child link back to the root Landed Cost Management record. This creates the `Items` child sublist. |
| PO Line Key | `custrecord_lcmitems_source_line_key` | Hidden text | Internal generated key from PO ID and PO line unique key. It reconciles persisted LCM item rows and precisely matches the source PO line when its Item Receipt is transformed. |

## 3. Child Custom Record: Landed Cost

| Property | Value |
| --- | --- |
| Record name | Landed Cost |
| Script ID | `customrecord_lcm_landed_cost` |
| Internal type ID | `2519` |
| SDF object | `src/Objects/customrecord_lcm_landed_cost.xml` |
| Parent link | `custrecord_lcm_lcm_hidden_landed_cost` |
| Parent subtab | `Landed Cost` tab on Landed Cost Management |
| Purpose | Stores landed-cost charge rows, accounting target details, allocation settings, amount, currency, and created Bill/Journal references against the root Landed Cost Management record. |

### Landed Cost Field Reference

| Name | Field ID | Type | What this is for |
| --- | --- | --- | --- |
| Document Type | `custrecord_lcm_lcm_target_type` | Select, `customlist_lcm_acct_target_type` | Chooses whether this cost row is processed by `Create Bill` or `Create Journal`. Mandatory; defaults to `Bill`. Existing field ID is retained for compatibility. |
| Vendor Name | `custrecord_lcm_lcm_vendor` | Select, Vendor (`-3`) | Required line-level landed-cost vendor. With no append target, all uncreated Bill rows that share Vendor, Subsidiary, Currency, and effective Allocation Method create one new Vendor Bill. Compatible rows inside that chosen Bill merge into one item line when category, cost item, and allocation method also match. |
| LC Cost Category | `custrecord_lcm_lcm_cost_item_map` | Select, `customrecord_lcm_cost_item_map` | User-facing selector. Only active mapping records appear as options, so users can pick only configured LC Cost Category and LC Cost Item combinations. |
| Bill Line Type | `custrecord_lcm_lcm_bill_line_type` | Hidden select, `customlist_lcm_bill_line_type` | Fixed hidden value. Landed-cost bills always create Vendor Bill item lines. |
| Bill Type | `custrecord_lcm_lcm_cost_bill_type` | Hidden select, `customlist_bill_type` | Fixed hidden Vendor Bill body Bill Type source. Generated Vendor Bills use `LC Bill` through `custbody12`. |
| Subsidiary | `custrecord_lcm_lcm_subsidiary` | Hidden select, Subsidiary (`-117`) | Reference field sourced from the Landed Cost row Vendor Name, with parent subsidiary as fallback. |
| Cost Category | `custrecord_lcm_lcm_cost_category` | Hidden select/list | Hidden native Cost Category derived from the selected mapping record. NetSuite metadata identifies the target as internal record/list `-155`; generated Vendor Bills use this to tag item lines. |
| Amount | `custrecord_lcm_lcm_amout` | Currency | Landed-cost amount. Existing field ID spelling is `amout`. |
| Currency | `custrecord_lcm_lcm_currency` | Select/List | Editable currency context for the landed-cost amount and generated transaction. Defaults from the line Vendor Name when possible. |
| Exchange Rate | `custrecord_lcm_lcm_exchange_rate` | Currency/number | Editable exchange rate for landed-cost allocation/base amount calculations. Defaults from the line Vendor Name and refreshes when Currency changes. |
| Effective Date | `custrecord_lcm_lcm_effective_date` | Date | Mandatory effective date for landed-cost allocation/accounting. Defaults to today's date. |
| Allocation Method | `custrecord_lcm_lcm_allo_method` | Select, `customlist_lcm_allocation_method` | Allocation method for distributing landed cost to checked item rows. Defaults to `Value`; generated Vendor Bills copy it to `Landed Cost > Cost Allocation Method`. |
| LC Cost Item | `custrecord_lcm_lcm_cost_item` | Hidden select, Item (`-10`) | Hidden item used when creating Vendor Bill item lines; sourced from the selected `LCM Cost Category Item Map` row. |
| Department | `custrecord_lcm_lcm_department` | Hidden select, Department (`-102`) | Deprecated hidden classification. Removed from the user-facing Landed Cost sublist. |
| Class | `custrecord_lcm_lcm_class` | Hidden select, Class (`-101`) | Deprecated hidden classification. Removed from the user-facing Landed Cost sublist. |
| Memo | `custrecord_lcm_lcm_memo` | Text Area | Memo copied to generated transaction lines. |
| Append to Existing Bill | `custrecord_lcm_lcm_append_existing_bill` | Checkbox | Defaults to clear. When checked, Target Vendor Bill is mandatory. When clear, the row follows automatic new-Vendor-Bill routing. |
| Target Vendor Bill | `custrecord_lcm_lcm_target_vendor_bill` | Select, Transaction (`-30`) | Explicit append destination. It must be an editable Vendor Bill already created by this LCM with matching Vendor, Subsidiary, Currency, and effective Allocation Method. Category and item need not match. |
| Bill Group | `custrecord_lcm_lcm_bill_group` | Text | Retired hidden legacy field. Its value is ignored; it is retained only to preserve historical records. |
| Processing Status | `custrecord_lcm_lcm_status` | Text | Script-managed status. `Created` blocks duplicate accounting creation. |
| Created Transaction ID | `custrecord_lcm_lcm_created_tran_id` | Hidden text | Internal ID of the generated Vendor Bill or Journal Entry. |
| Created Transaction | `custrecord_lcm_lcm_created_tran_ref` | Select, Transaction (`-30`) | Visible transaction reference to the generated Vendor Bill or Journal Entry. |
| Created Transaction Type | `custrecord_lcm_lcm_created_tran_type` | Text | Generated transaction type label, such as Vendor Bill or Journal Entry. |
| Cost Allocated In GRN | `custrecord_lcm_lcm_cost_allocation_grn` | Checkbox | Indicates whether the created Bill cost has been allocated to the generated GRN(s). It is checked only after every positive-quantity LCM Item is linked to an Item Receipt and the item-level allocation succeeds. `Recalculate Landed Cost` refreshes the item values but does not mark a cost allocated before a GRN exists. |
| GRN Number | `custrecord_lcm_lcm_grn_number` | Text | Script-managed comma-separated Item Receipt number(s) created for the LCM record. |

Field lifecycle: `Vendor Name` (`custrecord_lcm_lcm_vendor`), `Bill Type` (`custrecord_lcm_lcm_cost_bill_type`), `LC Cost Item` (`custrecord_lcm_lcm_cost_item`), and `Created Transaction` (`custrecord_lcm_lcm_created_tran_ref`) are the canonical fields used by the current workflow. The duplicate legacy Vendor Name, Deprecated Bill Type, Expense Account, Bill Item, Debit Account, Credit Account, Transaction Number, and Created Date fields are retired and must not be reintroduced. Hidden native `Cost Category` (`custrecord_lcm_lcm_cost_category`) remains for Vendor Bill tagging and GRN allocation; `Legacy LC Cost Category` (`custrecord_lcm_lcm_cost_profile`) is retired. Landed Cost Location is retired: it is represented instead by the read-only PO-sourced `Receiving Location` on LCM Items. Journal accounts are script-configured rather than stored on each Landed Cost row.
| Hidden Landed Cost | `custrecord_lcm_lcm_hidden_landed_cost` | Parent select to `customrecord_landed_cost_management` | Parent-child link back to the root Landed Cost Management record. This creates the `Landed Cost` child sublist. |

## 4. Item Receipt (GRN) Creation

The LCM View screen does not expose a `Create Item Receipt` button. A native PO-created Item Receipt exposes two independent LCM actions: `Select Eligible LCM` returns to the native receipt for quantity/cost prefill and user Inventory Detail entry, while `Create Item Receipt from LCM` opens the full Receipt Details Suitelet path.

1. All Bill-type Landed Cost rows must already be `Created`. New landed-cost Bills are intentionally blocked once an Item Receipt exists on the LCM record; use a new LCM record for later charges.
2. The Suitelet groups positive `Quantity Receipt` LCM Items by Purchase Order and transforms one NetSuite `Item Receipt` from each PO. Only the exact source PO lines represented by LCM Items are received, with their configured quantities.
3. The transformed Item Receipt is stamped with `custbody_lcm_ir_source_key` (`LCM<root id>::PO<PO id>`). If the transaction is saved but the LCM Item reference write fails, the next run finds this marker and relinks the rows instead of receiving inventory twice.
4. Generated landed-cost Bills can be selected as an `Other Transaction` source on only one Item Receipt in NetSuite. Because one LCM can span multiple POs, this flow calculates each receipt's share in base currency using the existing tracked-item allocation, converts it into that PO's receipt currency, and writes the category values as `Manual` landed cost on the Item Receipt.
5. All created Bill rows must have one effective allocation method (`Value`, `Quantity`, or `Weight`) for a native Item Receipt posting. The preview rejects mixed methods instead of posting a different native allocation from the LCM item calculation.
6. The create Suitelet shows one Receipt Details field set per LCM Item with `Receiving Location`, `Lot/Serial Number`, and `Bin Number (Optional)` prefilled from the LCM and automatic defaults. Receiving Location is editable as a location selector; active bins for that location are offered in a filtered selector, with an internal-ID text fallback only when the bin search returns no options. User edits are submitted with confirmation. Before Inventory Detail is opened, each selected Item Receipt line is assigned the submitted Receiving Location; a missing location stops creation with a clear validation message. The preview then inspects every line where NetSuite requires `Inventory Detail`. For a nonserialized lot item, the Item Receipt creates one assignment for the LCM Item receipt quantity and defaults to `Shipment Number + Item` as the Receipt Inventory Number, while a user-entered Lot/Serial Number overrides it. A required Bin preserves the location default that NetSuite sources on the transformed receipt, then uses the configured location bin, the item preferred bin, or the first active bin at that location; a user-entered Bin overrides it. A required Inventory Status uses the active standard NetSuite default status when the transformed receipt does not expose one, then uses the optional `DEFAULTS.itemReceipt` fallback only if that account lookup is unavailable. Serialized items need one serial number per unit. The Receipt Details row for a serialized item offers `Autogenerate Numbers` (Prefix, Starting Number, Minimum Digits) or `Express Entry` (a pasted list or ranges such as `SN001-SN010`), mirroring NetSuite's Inventory Detail tools. The user chooses and confirms the values; LCM writes one quantity-1 assignment per serial and rejects a wrong count, duplicates, or a fractional quantity. Items that require an Expiration Date remain blocked because supplier expiry data must not be invented.
7. After every positive-quantity LCM Item is linked to an Item Receipt, the flow refreshes `Unit Landed Cost`, `Total Unit Cost`, and `Total Value`, marks Bill rows `Cost Allocated In GRN`, writes the GRN number(s), and recalculates Shipment Status. `Track Item` is locked once LCM accounting exists because it controls landed-cost distribution; after an Item Receipt exists, the PO, item, PO Line Key, Quantity Receipt, Track Item, and Item Receipt reference are locked in both the parent form and direct child-record saves.

The Item Receipt marker is a hidden transaction body field deployed by `src/Objects/custbody_lcm_ir_source_key.xml`; it applies to Item Receipts only and must remain deployed for rerun safety.

## 5. Item Receipt Creation from LCM

An Item Receipt create form opened from a Purchase Order exposes `Select Eligible LCM` and `Create Item Receipt from LCM`. They are implemented by `customscript_lcm_item_receipt_ue` and `customscript_lcm_ir_lcm_sl`; account `9385847` accepts the standard `itemreceipt` record type in the SDF deployment XML, so the deployment is repeatable through the project deploy. The matching `docs/sdf/` templates remain as an account-portability reference. Neither action replaces or attaches the existing Item Receipt Bulk Receive client script.

- The create-time picker lists only Import LCM records whose selected PO is the current PO, Shipment Status is `In Transit` or `Partially Received`, every Bill-type Landed Cost row is `Created`, positive LCM Items exist for the PO, and the LCM/PO pair has no existing receipt link or source marker.
- POST revalidates the PO, vendor, subsidiary, LCM status, bill rows, existing receipt markers, PO line keys, item, receive flag, quantity, and Receiving Location. It does not use a manually saved receipt as the source of the plan.
- For `Select Eligible LCM`, the selected LCM is authoritative for the native receipt plan. The picker returns to the native PO-transformed receipt, applies matching LCM Item `Quantity Receipt` and landed-cost values, and leaves Inventory Detail entry and native Save to the user. For `Create Item Receipt from LCM`, the separate Suitelet opens Receipt Details with editable `Receiving Location`, `Lot/Serial Number`, and `Bin Number (Optional)` values, transforms the PO, receives only the LCM Items, applies submitted quantities/locations/inventory detail and per-PO native Manual landed-cost allocation, and saves server-side.
- After save, the visible relationship `custbody_lcm_ir_management` and hidden idempotency marker `custbody_lcm_ir_source_key` (`LCM<lcm id>::PO<po id>`) are written, LCM Items are linked, allocation and Shipment Status are refreshed, and the receipt is locked against LCM-controlled changes. The create step accepts the submitted lot, serial, and bin values; later physical edits remain subject to the managed Item Receipt validation rules.

The PO-side picker auto-submits when an eligible LCM is selected, so Receipt Details opens without an extra Review click. The visible submit button remains as a no-JavaScript fallback.
The selector and Receipt Details remain on the same Suitelet form; the details are rendered as one table row per LCM Item.

The visible relationship field is deployed by `src/Objects/custbody_lcm_ir_management.xml`; the hidden marker remains deployed by `src/Objects/custbody_lcm_ir_source_key.xml`.

## 6. Standard Item Receipt LCM Cost Prefill

An Item Receipt created from an Import Purchase Order may use the visible `custbody_lcm_ir_management` selector to choose an eligible LCM before the receipt is saved. The dedicated client deployment `customscript_lcm_ir_cost_prefill_cs` calls the read-only `prefillLandedCosts` action on `customscript_lcm_ir_lcm_sl` and immediately displays the LCM allocation method, native Cost Category fields, Vendor Bill source, or calculated Manual amount.

- Selecting an LCM clears the legacy Import LC Master reference `custbody_ir_lc_master_ref` and all exposed native landed-cost values. The selected LCM is authoritative; Import LC Master and LCM landed costs do not coexist on one receipt.
- The visible LCM field is disabled on the native Item Receipt form; users select it only through `Select Eligible LCM`. That picker returns to the native form, where the client/server prefill applies the selected LCM Item `Quantity Receipt` and landed-cost plan. `Create Item Receipt from LCM` is the separate full Suitelet path that renders Receipt Details and transforms the PO server-side. Both paths revalidate the PO, vendor, subsidiary, Import LCM type, shipment status, created Bill rows, positive current-PO LCM Items, PO line/item/quantity/receiving-location plan, and the one-LCM-per-PO rule.
- A category supplied by exactly one created Vendor Bill uses `Other Transaction` plus that Bill only when the Bill contains no other LCM Cost Category. A category supplied by multiple Bills, or by a shared Bill containing multiple categories, uses `Manual` plus the calculated current-PO amount. Different categories remain separate native fields.
- After save, the User Event links LCM Items, recalculates allocation, marks Bill rows allocated only after successful links, and refreshes Shipment Status. Managed receipts reject changes to LCM-controlled receipt and landed-cost values; physical inventory detail remains NetSuite-owned.
- The legacy Import LC Master client and independent Bulk Receive scripts remain unchanged when no LCM is selected.

## 7. Mapping Custom Record: LCM Cost Category Item Map

| Property | Value |
| --- | --- |
| Record name | LCM Cost Category Item Map |
| Script ID | `customrecord_lcm_cost_item_map` |
| SDF object | `src/Objects/customrecord_lcm_cost_item_map.xml` |
| Purpose | Admin-maintained mapping from native NetSuite landed cost categories to the item used on generated Vendor Bill item lines. Active rows become the user-facing `LC Cost Category` options on Landed Cost rows. |

### Mapping Field Reference

| Name | Field ID | Type | What this is for |
| --- | --- | --- | --- |
| LC Cost Category | `custrecord_lcm_ccim_category` | Select, native Cost Category (`-155`) | Category selected on the Landed Cost row. |
| LC Cost Item | `custrecord_lcm_ccim_item` | Select, Item (`-10`) | Active item to use on the generated Vendor Bill item line for that category. |
| Memo | `custrecord_lcm_ccim_memo` | Text Area | Optional implementation note for admins. |

Mapping behavior:

- Each active LC Cost Category should have exactly one active mapping row.
- `customscript_lcm_cost_item_map_ue` blocks duplicate active mappings for the same category.
- The mapping User Event also names each mapping record from the selected LC Cost Category so the Landed Cost dropdown displays the category text.
- Inactivating a mapping row removes it from the user-facing Landed Cost options.

## 7. Related Documents

- [Implemented requirements](./lcm_implemented_requirements.md)
- [PO selection deployment notes](./lcm_po_selection_deployment.md)

## 8. Current Item Receipt correction

- `Select Eligible LCM` is a create-time action on PO Item Receipts. It filters by the current PO, returns the selected LCM to the native receipt, and prefills LCM quantities and landed-cost values; the user enters Inventory Detail and saves. `Create Item Receipt from LCM` is the separate full Suitelet action that renders Receipt Details and creates the native receipt server-side.
- Generated Vendor Bills and Item Receipts copy `custrecord_lcm_lc_number` to `custbody_lc_number` only when the optional account field accepts the value.
- The generated-receipt lookup is mainline-only and ID-deduplicated; one receipt with several item lines is not a duplicate receipt.
- Import LC Master bill costs are grouped by Item Receipt and Cost Category and written as one cumulative Manual amount per category.
