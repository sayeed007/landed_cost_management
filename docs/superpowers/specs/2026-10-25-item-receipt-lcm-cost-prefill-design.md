# Item Receipt LCM Cost Prefill

## Intent

When a user selects an eligible Landed Cost Management record in the Item Receipt body field `custbody_lcm_ir_management`, the Item Receipt should immediately show the matching LCM landed-cost categories, amounts, source type, and generated Vendor Bills. The selected LCM becomes authoritative for the receipt.

## Goals

- Keep the existing Import LC Master flow working when no LCM is selected.
- On LCM selection, clear the legacy Import LC Master reference `custbody_ir_lc_master_ref` and its native landed-cost values.
- Populate the native Item Receipt landed-cost method and category fields from the selected LCM's created Bill rows.
- Link a category to its Vendor Bill when exactly one created Bill supplies that category; use Manual with the calculated amount when the category spans multiple Bills.
- Revalidate the selected LCM during save and reject mismatched PO, vendor, subsidiary, receipt lines, pending Bills, duplicate receipt links, or changed native LCM-controlled costs.
- Preserve existing LCM item-receipt creation, allocation, shipment-status, and legacy Import LC Master behavior.

## Non-goals

- Do not create Vendor Bills from the Item Receipt.
- Do not change the independent Bulk Receive scripts.
- Do not modify physical inventory detail, serial numbers, bins, or receiving locations beyond existing Item Receipt validation.
- Do not allow Import LC Master and LCM landed costs to coexist on one receipt.

## Approaches

1. Extend the legacy Import LC Master client script with an LCM branch. This is a small file diff, but mixes two record models and increases regression risk.
2. Add a dedicated LCM Item Receipt client path backed by the existing LCM accounting library, with User Event validation/application as the server authority. This keeps the legacy flow isolated and gives immediate field-change feedback. **Selected.**
3. Apply only in User Event before save. This avoids client code but does not show the Bill/source values when the user selects the LCM.

## Design

### Client selection

The Item Receipt field `custbody_lcm_ir_management` remains the visible selector. A dedicated client entry point handles its `fieldChanged` event. It requests the selected LCM's validated receipt allocation, clears `custbody_ir_lc_master_ref` and existing landed-cost fields, then writes the allocation method, category, source, source transaction, and manual amount fields.

The client does not decide eligibility or invent values. It only renders the server response and displays a clear error if the LCM is not eligible.

### Server prefill and validation

The shared LCM accounting library will expose a small read/apply helper for the current Item Receipt and selected LCM. It will reuse the existing LCM source loading and `buildReceiptLandedCostAllocations` logic.

On `CREATE` or when an unmanaged receipt first receives an LCM reference, the Item Receipt User Event will:

1. Validate the PO, vendor, subsidiary, Import LCM type, shipment status, created Bill rows, positive LCM Items, receipt line plan, and one-LCM-per-PO rule.
2. Clear the legacy Import LC Master reference and native landed-cost fields.
3. Apply the same LCM landed-cost values to `context.newRecord` before NetSuite saves it.
4. Stamp the LCM source marker and preserve the visible LCM reference.
5. Reject any conflicting manual changes instead of silently accepting them.

After save, the existing LCM finalization behavior will link the matching LCM Item rows, recalculate item landed cost, mark Bill rows allocated only after successful receipt linkage, and refresh Shipment Status.

### Source rules

- One created Vendor Bill for a category: source `Other Transaction`, source transaction = that Bill; NetSuite derives the category amount.
- Multiple created Vendor Bills for a category: source `Manual`, amount = the calculated current-PO receipt share.
- Different categories remain separate native landed-cost fields.
- Allocation method is the selected LCM's effective method and must match the native Item Receipt.

## Files and surfaces to touch

- `lcm_accounting_lib.js`: shared LCM receipt prefill/apply response and save-time finalization helper.
- `lcm_item_receipt_user_event.js`: create-time apply, legacy reference clearing, and validation/finalization hooks.
- New dedicated Item Receipt client module and its SDF deployment, unless the existing deployment model requires attaching the entry point to the current Item Receipt client deployment.
- Existing LCM Item Receipt Suitelet only if the client needs a JSON prefill endpoint; no new transaction creation flow.
- `custbody_lcm_ir_management.xml` only if field visibility or sourcing requires correction.
- LCM requirements/deployment docs and `AGENTS.md` after implementation.

## Deployment boundary

- `customscript_lcm_item_receipt_ue` / `customdeploy_lcm_item_receipt_ue` deploy `lcm_item_receipt_user_event.js` on Item Receipt.
- `customscript_lcm_ir_cost_prefill_cs` / `customdeploy_lcm_ir_cost_prefill_cs` deploy the dedicated `lcm_item_receipt_lcm_cost_prefill_client.js` on Item Receipt.
- Existing `customscript_lcm_ir_lcm_sl` exposes the read-only `prefillLandedCosts` action in addition to its picker/create flow.
- Neither new path sets `form.clientScriptModulePath`; the legacy Import LC Master client and independent Bulk Receive deployments remain separate.

## Verification

- `node --check` on changed JavaScript files.
- `npm run validate`.
- Deploy to the configured NetSuite test account.
- Manual test: PO -> eligible LCM -> created Bills -> Item Receipt -> select LCM; confirm category/source/Bill values appear immediately, legacy Import LC Master values are cleared, and save links/finalizes the receipt.
- Regression test: Item Receipt with Import LC Master and no LCM selection continues to use the existing legacy flow.

