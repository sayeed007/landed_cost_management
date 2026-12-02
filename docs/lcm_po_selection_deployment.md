# Landed Cost Management PO Selection SuiteScript

Last updated: 2026-11-10

## Requirement Implemented

Move Purchase Order Vendor and PO selection to the `Landed Cost Management` header. Header LC Type (`custrecord_lcm_lc_type`) defaults to `Import`, is enforced on save, and is disabled on the form because this customization processes Import Purchase Orders only. Users choose POs through the `Select Receivable POs` Suitelet button, which only lists Purchase Orders that match the header Purchase Order Vendor, have `custbody_po_type` equal to `Import`, and have at least one receivable open item line. The selected IDs are stored in the header PO multi-select. When that selection changes, the `LCM Items` subtab is refreshed from selected receivable PO item lines. Removing a PO from the header selection removes/deletes the generated item rows tied to that PO.

## NetSuite Records Found

- Parent: `CUSTOMRECORD_LANDED_COST_MANAGEMENT`, internal type ID `2517`
- Items child: `CUSTOMRECORD_LCMITEMS`, internal type ID `2518`
- Parent link on child: `CUSTRECORD_LCM_LCM_HIDDEN_LCM_ITEM`
- Existing child PO field: `CUSTRECORD_LCMITEMS_PO`

## Required Custom Fields

Create these before deploying the scripts:

1. Parent field on `Landed Cost Management`
   - Label: `Purchase Order Vendor`
   - ID: `custrecord_lcm_vendor`
   - Type: `List/Record`
   - List/Record: `Vendor`
   - Show on form header.

2. Parent field on `Landed Cost Management`
   - Label: `Selected Purchase Orders`
   - ID: `custrecord_lcm_selected_pos`
   - Type: `Multiple Select`
   - List/Record: `Purchase Order`
   - Filter: `Purchase Order Vendor` equals `custrecord_lcm_vendor`.
   - Show on form header as a read-only stored selection field.
   - Users populate this through the `Select Receivable POs` button instead of directly opening the native multi-select options.

3. Child field on `LCM Items`
   - Label: `PO Line Key`
   - ID: `custrecord_lcmitems_source_line_key`
   - Type: `Free-Form Text`
   - Store Value: checked
   - Display Type: hidden/disabled
   - Purpose: duplicate guard using `parent LCM + PO + PO line unique key`.

4. Child field on `LCM Items`
   - Label: `Track Item`
   - ID: `custrecord_lcmitems_track_item`
   - Type: `Check Box`
   - Purpose: line-level flag for future processing work.

5. Child field on `Landed Cost`
   - Label: `LC Cost Category`
   - ID: `custrecord_lcm_lcm_cost_item_map`
   - Type: `List/Record`
   - List/Record: `LCM Cost Category Item Map` (`customrecord_lcm_cost_item_map`)
   - Purpose: visible mapped-category selector. Active mapping rows are the only user-facing category options.

6. Child field on `LCM Items`
   - Label: `Receive Status`
   - ID: `custrecord_lcmitems_bill_status`
   - Type: `Free-Form Text`
   - Purpose: `full` when Expected Quantity Receipt equals Quantity Receipt; otherwise `partial`.

7. Child field on `LCM Items`
   - Label: `PO Value`
   - ID: `custrecord_lcmitems_po_value`
   - Type: `Currency`
   - Purpose: PO Rate multiplied by PO Exchange Rate and Quantity Receipt.

8. Child field on `LCM Items`
   - Label: `Total Value`
   - ID: `custrecord_lcmitems_total_value`
   - Type: `Currency`
   - Purpose: Total Unit Cost multiplied by Quantity Receipt.

9. Child field on `LCM Items`
   - Label: `PO Currency`
   - ID: `custrecord_lcmitems_po_currency_text`
   - Type: `Free-Form Text`
   - Purpose: visible PO transaction currency text.

10. Child field on `LCM Items`
   - Label: `Item Receipt`
   - ID: `custrecord_lcmitems_item_receipt`
   - Type: `List/Record`, Transaction (`-30`)
   - Purpose: script-managed generated GRN reference for the exact LCM item row.

11. Transaction body field
   - Label: `LCM Item Receipt Source Key`
   - ID: `custbody_lcm_ir_source_key`
   - Type: `Free-Form Text`, hidden, applies to Item Receipt only
   - Purpose: idempotency marker `LCM<root id>::PO<PO id>` that lets a rerun relink a receipt rather than receive inventory twice.

12. Transaction body field
   - Label: `Landed Cost Management`
   - ID: `custbody_lcm_ir_management`
   - Type: `List/Record`, `customrecord_landed_cost_management`, applies to Item Receipt only
   - Purpose: user-selected authoritative LCM source for standard PO-created Item Receipt landed-cost prefill.

10. Child field on `Landed Cost`
   - Label: `Vendor Name`
   - ID: `custrecord_lcm_lcm_vendor`
   - Type: `List/Record`
   - List/Record: `Vendor`
   - Mandatory: checked
   - Purpose: row-level landed-cost vendor used to group and create one or more Vendor Bills from one LCM record.

11. Custom record `LCM Cost Category Item Map`
   - ID: `customrecord_lcm_cost_item_map`
   - Purpose: explicit admin mapping from LC Cost Category to LC Cost Item.
   - Include Name: enabled; mapping User Event auto-names each row from the selected category.
   - Field: `custrecord_lcm_ccim_category` (`LC Cost Category`, native Cost Category `-155`, mandatory)
   - Field: `custrecord_lcm_ccim_item` (`LC Cost Item`, Item `-10`, mandatory)
   - Field: `custrecord_lcm_ccim_memo` (`Memo`, optional)

12. Child fields on `Landed Cost`
   - `Append to Existing Bill` (`custrecord_lcm_lcm_append_existing_bill`), Check Box, default clear.
   - `Target Vendor Bill` (`custrecord_lcm_lcm_target_vendor_bill`), List/Record Transaction (`-30`), required only when Append to Existing Bill is checked.
   - `Bill Group` (`custrecord_lcm_lcm_bill_group`) is retired and hidden. Existing values are ignored to preserve historical records without affecting current routing.

## Files

- `lcm_po_selection_config.js`
- `lcm_po_selection_lib.js`
- `lcm_po_lines_suitelet.js`
- `lcm_po_selector_suitelet.js`
- `lcm_po_selection_client.js`
- `lcm_po_selection_user_event.js`
- `lcm_items_user_event.js`
- `lcm_accounting_lib.js`
- `lcm_accounting_suitelet.js`
- `lcm_cost_item_map_user_event.js`

Upload all files into the same File Cabinet folder so the relative module imports resolve.

## Script Records

1. Suitelet
   - File: `lcm_po_lines_suitelet.js`
   - Script ID: `customscript_lcm_po_lines_sl`
   - Deployment ID: `customdeploy_lcm_po_lines_sl`
   - Audience: same users who edit Landed Cost Management.

2. Suitelet
   - File: `lcm_po_selector_suitelet.js`
   - Script ID: `customscript_lcm_po_selector_sl`
   - Deployment ID: `customdeploy_lcm_po_selector_sl`
   - Audience: same users who edit Landed Cost Management.
   - Purpose: lists only eligible receivable POs for the current Purchase Order Vendor and applies the checked selection back to `custrecord_lcm_selected_pos`.

3. Client Script
   - File: `lcm_po_selection_client.js`
   - Attach to the `Landed Cost Management` custom record form.
   - Trigger: `lineInit` on the Landed Cost sublist and `fieldChanged` on `custrecord_lcm_vendor`, `custrecord_lcm_selected_pos`, `custrecord_lcmitems_receipt`, `custrecord_lcm_lcm_vendor`, `custrecord_lcm_lcm_currency`, and `custrecord_lcm_lcm_cost_item_map`.
   - Button handler: `openReceivablePoSelector()` opens the selector Suitelet.
   - Popup callback: `applyReceivablePoSelection()` writes selected IDs to `custrecord_lcm_selected_pos` and refreshes the item sublist.

4. User Event
   - File: `lcm_po_selection_user_event.js`
   - Deploy on `CUSTOMRECORD_LANDED_COST_MANAGEMENT`.
   - `beforeLoad`: disables sourced parent/sublist fields as read-only references and adds `Select Receivable POs`.
   - `afterSubmit`: server-side safety sync and deletion for removed POs.

5. User Event
   - File: `lcm_items_user_event.js`
   - Deploy on `CUSTOMRECORD_LCMITEMS`.
   - `beforeSubmit`: recalculates item derived fields and validates editable `Quantity Receipt`.

6. User Event
   - File: `lcm_cost_item_map_user_event.js`
   - Deploy on `CUSTOMRECORD_LCM_COST_ITEM_MAP`.
   - `beforeSubmit`: auto-names mapping rows, validates active item selection, and blocks duplicate active mappings for the same LC Cost Category.

7. User Event
   - File: `lcm_item_receipt_user_event.js`
   - Script ID: `customscript_lcm_item_receipt_ue`
   - Deployment ID: `customdeploy_lcm_item_receipt_ue`
   - Deploy on `Item Receipt`.
   - `beforeSubmit`: validates and applies a newly selected LCM; `afterSubmit`: links LCM Items, recalculates allocation, and finalizes GRN allocation.

8. Client Script
   - File: `lcm_item_receipt_lcm_cost_prefill_client.js`
   - Script ID: `customscript_lcm_ir_cost_prefill_cs`
   - Deployment ID: `customdeploy_lcm_ir_cost_prefill_cs`
   - Deploy on `Item Receipt`.
   - `fieldChanged`: calls the read-only `prefillLandedCosts` action when `custbody_lcm_ir_management` changes. It clears legacy Import LC Master costs, applies the LCM quantities to matching Item Receipt lines, and on save synchronizes a single existing Inventory Detail assignment with that quantity; the User Event repeats the authoritative server-side correction.

## Behavior

On header Purchase Order Vendor/PO change:

- Source parent Subsidiary from the selected Purchase Order Vendor.
- Enforce LC Type `Import` on every save and disable it on the form.
- Open the `Select Receivable POs` picker from the parent form.
- List only Purchase Orders that have at least one receivable item line with positive open receipt quantity.
- Apply checked eligible PO IDs into the stored `Selected Purchase Orders` field.
- Validate selected POs against the header Purchase Order Vendor.
- If any Landed Cost row already created a Bill or Journal Entry, keep the selector button visible but show the lock reason instead of opening the picker.
- Fetch selected PO item lines through the Suitelet.
- Exclude closed/non-receivable PO lines and lines whose open receipt quantity is zero or below.
- Remove existing item subtab rows whose PO is no longer selected.
- Add missing item rows for newly selected PO lines.
- Keep existing rows for still-selected POs by matching `PO Line Key`.
- Keep PO-derived fields as read-only references, except `Quantity Receipt`, which remains editable.
- Recalculate `Receive Status`, `Quantity Remaining`, `PO Value`, and `Total Value` when `Quantity Receipt` changes.
- `PO Value` is recalculated in base currency as `PO Rate * PO Exchange Rate * Quantity Receipt`.
- `Total Value` is recalculated in base currency as `Total Unit Cost * Quantity Receipt`.

On Landed Cost row Vendor Name change:

- Source subsidiary, currency, exchange rate, fixed hidden Bill Type, and fixed hidden Bill Line Type from the selected row vendor where available.
- Rename Target Type to Document Type and default it to Bill.
- Keep Currency and Exchange Rate editable after defaulting; refresh Exchange Rate when Currency changes.
- Make Effective Date mandatory and default it to today's date.
- Do not store Location on Landed Cost rows. Display the read-only `Receiving Location` on each LCM Item from the PO line Location, with the PO header Location as fallback. Write both the location ID and text in the PO selector so it displays before first save, then backfill any pre-existing blank LCM Item value when the LCM form loads.

On Landed Cost row LC Cost Category change:

- The visible selector is `custrecord_lcm_lcm_cost_item_map`, so only active `LCM Cost Category Item Map` rows appear as options.
- Source hidden native `Cost Category` from the selected mapping row.
- Resolve hidden `LC Cost Item` from the selected mapping row.
- If the selected mapping is inactive, missing, or points to an inactive item, leave `LC Cost Item` blank and report the mapping reason.

On Create Bill:

- Route Bill rows by destination. Append to Existing Bill requires Target Vendor Bill, so the script never selects an earlier compatible Bill implicitly. All unappended rows sharing Vendor, Subsidiary, Currency, and effective Allocation Method create one new Vendor Bill.
- Target Vendor Bill must be editable, created by the same LCM record, and match Vendor, Subsidiary, Currency, and effective Allocation Method. LC Cost Category and item may differ so an Amendment Charge can join an Opening Charge Bill. Exchange Rate does not split a deliberately shared same-vendor/same-currency Bill; the first Bill header rate is retained while each source row's rate remains authoritative for base-currency allocation.
- Within each deliberately routed Vendor Bill, merge rows into one Vendor Bill item line when Vendor, Subsidiary, Currency, LC Cost Category, LC Cost Item, and Allocation Method all match. Effective Date, Department, and Class do not split the merge group; if they differ, the generated Bill line uses the first source row's values.
- Build the merge identity from internal IDs first, falling back to normalized display text only for a value that has no internal ID. Key the Allocation Method on the effective NetSuite method instead, so a blank or non-NetSuite list value merges with the Value rows it will be allocated alongside. Rehydrate the hidden native Cost Category and LC Cost Item from the selected mapping record before validating the row and before building the key, so stale or blank hidden values cannot split equivalent lines. Never decide a merge on display text alone.
- When appending to an existing generated Vendor Bill, match existing cost lines by the same ID-first identity - item strictly, then category - consolidate them into one line, and re-stamp the Cost Category after writing rate and amount.
- Do not merge different LC Cost Categories, different LC Cost Items, or different Allocation Methods.
- Refuse an explicit Bill target whose Landed Cost rows disagree about the Allocation Method. `Cost Allocation Method` is a Vendor Bill body field, so one Bill can only carry one; default routing already separates different methods. Report both methods and the rows asking for each.
- Verify the native Vendor Bill Cost Allocation Method immediately after setting it and again as the final in-memory header write before save. Do not save a Bill that retains the transaction-form default instead of the LCM method. An append can correct a stale default only when the existing Bill is entirely composed of this LCM's marked lines and all of those source rows use the same effective method; manual and foreign lines still make the mismatch a blocking error.
- Refuse a Landed Cost row whose LC Cost Category mapping does not resolve to a Cost Category and an active LC Cost Item. Never fall back to the hidden native values that mapping was supposed to derive.
- Stamp every generated landed-cost line with the hidden ownership marker `custcol_lcm_source_key` (`LCM<record id>::<merge key>`), and rewrite or remove only lines whose marker matches. Never infer ownership from amounts: a 600 generated line beside a 400 manual line reconciles against a 1,000 total while identifying neither.
- Apply the Cost Category and then the marker as the last writes on a line, and read both back before committing. Cancel the line if either did not take.
- Do not merge into a marked line whose item no longer matches the Landed Cost row; report it and leave it alone.
- Build every transaction in the run before saving any of them, so a line that cannot be tagged or marked aborts with nothing saved. When a save fails after earlier ones succeeded, report exactly which transactions were written and that remaining rows will follow their explicit Bill target or matching new-Vendor-Bill route on rerun.
- Never let an append touch an unmarked line; add a new line instead. There is no adoption path for unmarked lines.
- Abort the run when a new cost line cannot be tagged with its Cost Category. Do not save a Bill and mark rows `Created` around a line that can never act as a landed cost source.
- Abandon a consolidation whose surviving line cannot be tagged with its Cost Category, checking before the commit so the Bill is never left inflated or collapsed into an untagged line.
- `Recalculate Landed Cost` remains an allocation repair action and does not rewrite an already-created Vendor Bill. Appending compatible new rows is the only thing that edits one.
- Use one merged item line with quantity `1`, summed amount as rate/amount, mapped LC Cost Item, shared LC Cost Category, and distinct row memos joined as the description.
- Keep all original Landed Cost rows separate on the LCM record and mark each source row `Created` with the same generated Bill reference.
- Calculate item values after Bill creation, but mark `Cost Allocated In GRN` only after every positive-quantity LCM Item is linked to a generated Item Receipt.
- After confirmation, show a `Back to Landed Cost Management` link to return to the source LCM record.

On Recalculate Landed Cost:

- Do not create or append Vendor Bills.
- Recalculate item landed cost fresh from all created Bill-type Landed Cost rows on the LCM record.
- Update tracked `LCM Items` rows with recalculated `Unit Landed Cost`, `Total Unit Cost`, and `Total Value`.
- Do not mark `Cost Allocated In GRN` before a generated Item Receipt exists.
- Use this to repair created-but-unallocated rows when a prior create attempt partially failed and there are no new Bills to create.

On Create Item Receipt:

- The LCM View screen does not show a Create Item Receipt button; start from the native PO-created Item Receipt form through `Select Eligible LCM`.
- Require every Bill-type Landed Cost row to be Created before receipt confirmation.
- Transform one Item Receipt from each selected PO and receive only the positive-quantity LCM Items matched by PO Line Key.
- Inspect each transformed receipt in the preview. The create Suitelet shows editable `Receiving Location`, `Lot/Serial Number`, and `Bin Number (Optional)` values per LCM Item, prefilled from the LCM and automatic defaults. Receiving Location is a location selector; active bins for that location are offered as a filtered selector, with an internal-ID text fallback when no bins are returned. Apply those submitted values before creating Inventory Detail. Nonserialized lot items default to Receipt Inventory Number `Shipment Number + Item`; required receiving bins preserve NetSuite's transformed-receipt location default, with `DEFAULTS.itemReceipt` as fallback, while a user-entered Bin overrides it. A required Inventory Status resolves the active standard NetSuite default when not sourced by the transformed record, then uses the optional `DEFAULTS.itemReceipt` location fallback only if account lookup cannot resolve it. Offer Autogenerate Numbers or Express Entry for serialized items (one serial per unit, user-confirmed) and reject items requiring Expiration Date because LCM cannot generate supplier expiry data.
- Stamp each Item Receipt with `custbody_lcm_ir_source_key`, then link each LCM Item through `custrecord_lcmitems_item_receipt`.
- Calculate the PO-specific landed-cost share in base currency from tracked items, convert it to the PO receipt currency, and write it as Manual landed cost by category. Do not source the Vendor Bill as Other Transaction when one Bill spans multiple Item Receipts; NetSuite permits that source on one receipt only.
- Reject mixed effective allocation methods across the created Bill rows.
- After LCM accounting is created, lock `Track Item` because it controls bill allocation. After a receipt is linked, reject direct LCM Item changes to PO, item, PO Line Key, Quantity Receipt, Track Item, or the Item Receipt reference; derived cost fields remain script-managed.
- After all links are written, refresh item values, mark created Bill rows `Cost Allocated In GRN`, write GRN number(s), and refresh Shipment Status.

On save:

- Re-read selected header POs.
- Delete persisted `LCM Items` rows for deselected POs.
- Create missing `LCM Items` rows for selected PO lines.
- Update matched PO-derived fields by `custrecord_lcmitems_source_line_key`.
- If a just-saved inline child row is missing that hidden key, match it once by PO + Item, write the generated key, and preserve the user's `Track Item` selection.
- Preserve matched row values that are not sourced from the PO, including `Track Item`, editable `Quantity Receipt`, `Unit Landed Cost`, `Total Unit Cost`, and derived values.
- Avoid duplicates using `custrecord_lcmitems_source_line_key`.
- On each `LCM Items` row save, validate that `Quantity Receipt` is not negative or greater than `Expected Quantity Receipt`, then recalculate `Receive Status`, `Quantity Remaining`, `PO Value`, and `Total Value`.

## Field Mapping

- PO -> `custrecord_lcmitems_po`
- Item -> `custrecord_lcmitems_item`
- Memo/Item text -> `custrecord_lcmitems_description`
- Vendor -> `custrecord_lcmitems_vendor` hidden compatibility/reference field
- PO open receipt quantity -> `custrecord_lcmitem_ex_receipt`
- Default open receipt quantity -> `custrecord_lcmitems_receipt`
- Expected minus receipt quantity -> `custrecord_lcmitems_quantity_remaining`
- Derived full/partial status -> `custrecord_lcmitems_bill_status`
- Unit -> `custrecord_lcmitems_unit_type`
- PO rate -> `custrecord_lcmitems_po_rate`
- PO currency text -> `custrecord_lcmitems_po_currency_text`
- PO rate x PO exchange rate x receipt quantity -> `custrecord_lcmitems_po_value`
- Total unit cost x receipt quantity -> `custrecord_lcmitems_total_value`
- Exchange rate -> `custrecord_lcmitems_exchange_rate`
- Generated key -> `custrecord_lcmitems_source_line_key`

## Notes

The legacy amount-type PO Currency field was removed. Visible PO currency text is stored in `custrecord_lcmitems_po_currency_text`.

If the child sublist is not editable through `currentRecord`, keep the User Event deployed; the item lines will still be corrected after save, but the immediate on-change UX will need a custom Suitelet form or an editable child-record sublist configuration.

## Standalone Item Receipt to LCM Linking

For a concise handoff specification and acceptance checklist, see [`item_receipt_lcm_authoritative_receive_requirements.md`](item_receipt_lcm_authoritative_receive_requirements.md).

Deploy these transaction field/Suitelet SDF objects with the LCM project:

- `custbody_lcm_ir_management.xml`: visible Item Receipt body select to `customrecord_landed_cost_management`.
- `customscript_lcm_ir_lcm_sl.xml`: `customscript_lcm_ir_lcm_sl` / `customdeploy_lcm_ir_lcm_sl`, the filtered picker Suitelet and read-only `prefillLandedCosts` JSON endpoint.
- `docs/sdf/customscript_lcm_item_receipt_ue.xml`: account-portability reference for the `customscript_lcm_item_receipt_ue` / `customdeploy_lcm_item_receipt_ue` Item Receipt deployment.
- `docs/sdf/customscript_lcm_ir_cost_prefill_cs.xml`: account-portability reference for the `customscript_lcm_ir_cost_prefill_cs` / `customdeploy_lcm_ir_cost_prefill_cs` Item Receipt client deployment.

Files:

- `lcm_item_receipt_user_event.js`
- `lcm_item_receipt_lcm_suitelet.js`
- `lcm_item_receipt_lcm_cost_prefill_client.js`

The account accepts the standard `itemreceipt` record type in these two SDF script deployments. They are therefore kept in `src/Objects` and deployed repeatably with the project; the matching `docs/sdf/` templates are retained only as an account-portability reference. This is deployment metadata, not a runtime dependency.

The Item Receipt User Event intentionally does not set `form.clientScriptModulePath`; the existing Item Receipt Bulk Receive scripts remain separate and unchanged. On PO Item Receipt create forms it renders two separate LCM actions. `Select Eligible LCM` opens the filtered picker and returns to the native Item Receipt for user Inventory Detail entry; `Create Item Receipt from LCM` opens the separate full Suitelet path. Both paths accept only an Import LCM with status `In Transit` or `Partially Received`, created Bill rows, positive item rows for the current PO, and no existing LCM/PO receipt link.

On a normal PO-created Item Receipt, the user clicks `Select Eligible LCM`. The picker revalidates the selected LCM, redirects back to the native transformed receipt with `custparam_lcm_id`, and the LCM prefill client/server validation applies the LCM Item `Quantity Receipt` and landed costs. The user enters Inventory Detail and saves the native receipt. The separate `Create Item Receipt from LCM` button remains the full Suitelet path with Receipt Details and server-side PO transform. A category is linked as `Other Transaction` only when exactly one Bill supplies it and that Bill contains no other LCM Cost Category; categories spanning multiple Bills or a shared multi-category Bill use calculated Manual amounts.

The PO-side picker has its own client script and auto-submits when the LCM selector changes, removing the extra Review click. The visible submit button remains as a fallback.
The same form then renders a table with `Item`, `Receiving Location`, `Lot/Serial Number`, and `Bin Number (Optional)` columns.

After linking, server validation locks the LCM-controlled Item Receipt plan and landed-cost fields while leaving physical inventory detail available for warehouse correction. Run `node --check` on all three Item Receipt scripts, then `npm run validate` and `npm run deploy`.

### 2026-11-10 native costing boundary

- Removed deferred cost clearing on first receipt creation and all native landed-cost writes/saves from after-submit finalization. Receipt inputs are prepared before native Save; after-submit validates native data and synchronizes LCM records only.
- Added item-master `Track Landed Cost` validation before native receipt save and in the full Suitelet preview. Recalculate retries history synchronization only for an already-marked receipt with missing child links. It never creates a new receipt or rewrites native costs. A legacy zero-cost deferred receipt can prepare missing LCM inputs during its own explicit Edit/Save.
- Regression verification: 28/28 Node tests and syntax checks pass. User confirmed native item tracking is disabled for the LCM 62 items; receipt 17277 already exists. Live recovery needs corrected item setup followed by Edit/Save of that same receipt. No inventory item configuration was changed by script.
- Release verified on 10 November 2026: SDF validation passed 59/59 at 1:22:48 PM GMT+6, with 0 errors and 23 existing warnings. Targeted upload updated `lcm_accounting_lib.js`, `lcm_accounting_suitelet.js` and `lcm_item_receipt_user_event.js` in account `9385847`; reimport/readback matched all three local files. The full-project File Cabinet permission limitation remains, so no successful full SDF deployment is claimed. Existing receipt 17277 has not been edited by the agent.

### 2026-11-10 native receipt payload correction

- Client prefill and server legacy cleanup preserve native category/source definitions, reset legacy amounts to numeric zero, and clear old source transaction links.
- Optional LC Number writes inspect the field type. Select fields use an existing option label; unmatched labels are skipped instead of being submitted as internal IDs. Text fields retain the previous LC text behavior.
- Regression verification: 18/18 Node tests and changed-script syntax checks pass. Four new tests reproduced the unsafe cleanup and Select writes before the fix. Live receipt save for PO 17270 / LCM 61 remains pending; current role subsidiary restrictions still prevent transaction/item inspection.
- Release: SDF validation passed 59/59 at 11:48:01 AM GMT+6, with 0 errors and 23 existing warnings. Full project deployment failed at BEGIN_DEPLOYMENT with `PermissionDeniedFileCabinetException: Access denied` before object/file update steps. Targeted `suitecloud file:upload` then successfully updated only `lcm_accounting_lib.js` and `lcm_item_receipt_lcm_cost_prefill_client.js` in their existing deployed folder. Both files were reimported into the ignored review workspace and matched local content. Reopen the native PO receipt before selecting LCM 61 so the old client payload is not retained. No SDF object changes were required by this fix.

### 2026-11-10 connector role access

- Connector role `customrole1826` is **Digital Developer**. Its existing PO, Vendor Bill and Item permissions are Full; subsidiary access was `OWN` with cross-subsidiary viewing disabled.
- Added only `TRAN_FIND = VIEW` (Transactions > Find Transaction), required by `/SuiteScripts/saved_search_ue.js` during PO beforeLoad. Validation passed 17/17; targeted role deployment passed 19/19 at 11:36:29 AM GMT+6, account `9385847`, 0 errors and 6 warnings (one feature declaration and five unsupported custom role fields ignored). Reimport confirmed the permission was retained.
- The isolated role snapshot, original backup and deployment log are under ignored `logs/role-access-review-20261110/`; no role object was added to the LCM application's wildcard deployment.
- PO `17270` now passes the missing Find Transaction check, but record access is still blocked by role restrictions. Subsidiary 11 (Electronics Distribution Ltd.) needs to be added to the role's allowed subsidiary selection in NetSuite UI while preserving existing selections. SDF does not support the Subsidiaries selection field; do not widen access to every subsidiary as a workaround.
- This access change does not diagnose or fix the intermittent Item Receipt save error for LCM 61.

### 2026-11-08 receiving-location correction

- Native receipt save accepts the final user-selected location instead of requiring or reapplying the PO-sourced LCM location. Missing final locations fail with a receipt-specific message.
- Receipt finalization synchronizes each actual saved line location together with its LCM Item receipt link. This applies to native and full Suitelet receipt creation.
- Linked LCM locations are protected from PO refresh/backfill and direct edits. Test blank PO/LCM locations, changed receipt locations, and refreshes after linking.
- Release verification: 14/14 Node tests pass; SDF validation succeeded (59/59 steps, 0 errors, 23 warnings). Deployed to Digital Ltd. account `9385847` on 8 November 2026 at 11:07:53 AM GMT+6 (178/178 steps, 0 errors, 23 bundle/audience warnings). Live receipt-save verification remains pending.

### 2026-10-27 correction checkpoint

- The Item Receipt create form now exposes two independent actions: `Select Eligible LCM` returns to the native receipt for user Inventory Detail entry, while `Create Item Receipt from LCM` uses the full Suitelet Receipt Details path. The native selection route does not create a receipt until the user saves the native form.
- `findGeneratedItemReceipt` must use a mainline transaction search and unique transaction IDs. Without this, a receipt with two item lines produces two search rows and triggers a false duplicate-source-key error during `afterSubmit`.
- LCM number propagation is optional and account-safe: `custrecord_lcm_lc_number` is copied to `custbody_lc_number` where present.
- Legacy Import LC Master synchronization is cumulative per cost category and always uses Manual source when multiple bill rows are represented on one Item Receipt.
