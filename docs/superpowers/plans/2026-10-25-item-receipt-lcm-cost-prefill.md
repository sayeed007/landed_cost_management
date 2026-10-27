# Item Receipt LCM Cost Prefill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `custbody_lcm_ir_management` authoritative on a PO-created Item Receipt so selecting an eligible LCM immediately fills native landed-cost Bill/source/amount fields and the server applies and finalizes the same plan on save.

**Architecture:** Keep the legacy Import LC Master client and sync User Event behavior intact when no LCM is selected. Add a dedicated LCM Item Receipt client script that calls a read-only action on the existing LCM picker Suitelet, while `lcm_accounting_lib.js` remains the single source of truth for eligibility, current-PO allocation, Bill-source selection, and finalization. Extend the LCM Item Receipt User Event to apply the selected plan before save and link/allocate the LCM after save.

**Tech Stack:** NetSuite SuiteScript 2.1, `N/record`, `N/search`, `N/url`, `N/https`, `N/ui/serverWidget`, SDF XML, Node syntax checks, SuiteCloud CLI.

**Spec:** `docs/superpowers/specs/2026-10-25-item-receipt-lcm-cost-prefill-design.md`

## Global Constraints

- The selected LCM is authoritative; clear `custbody_ir_lc_master_ref` and its native landed-cost values before applying LCM values.
- Existing Import LC Master behavior remains unchanged when no LCM is selected.
- Do not modify or replace the independent Bulk Receive scripts.
- Use the existing LCM source loading and `buildReceiptLandedCostAllocations` logic; do not duplicate allocation rules in the client.
- Only created Bill-type LCM rows are eligible; one Bill per category uses `Other Transaction`, multiple Bills per category use `Manual` with the current-PO amount.
- Server validation remains authoritative when the client script is absent, bypassed, or stale.
- Do not invent account-specific internal IDs; use existing script IDs and configurable SDF IDs.

## Review Focus

- A PO has both an Import LC Master and an LCM: LCM selection must clear the legacy reference and costs, and the legacy sync must not re-add them.
- One LCM category comes from multiple Vendor Bills: the receipt must use one Manual amount, not an arbitrary source Bill.
- A selected LCM is pending, wrong PO/vendor/subsidiary, already linked, or has no positive current-PO items: selection and save must fail without applying partial costs.
- The client request fails or returns stale data: the form must show a safe error and the User Event must still validate/apply or reject the save.
- Existing LCM-created receipts and already-managed receipts: finalization must be idempotent and must not duplicate child links or rewrite controlled costs.

---

### Task 1: Add the shared LCM receipt prefill/finalization contract

**Files:**
- Modify: `src/FileCabinet/SuiteScripts/landed-cost-management/lcm_accounting_lib.js`
- Test/verify: `node --check src/FileCabinet/SuiteScripts/landed-cost-management/lcm_accounting_lib.js`

**Interfaces:**
- Produces `getItemReceiptLcmPrefill(parentId, context)` for the client endpoint, where `context` contains `purchaseOrderId`, `purchaseOrderText`, `vendorId`, and `subsidiaryId`; it returns the validated current-PO allocation method, category rows, amounts, `linkBillId` values, and user-facing validation errors without mutating records.
- Produces `applySelectedLcmToItemReceipt(receipt, parentId)` for `beforeSubmit`; it clears the legacy Import LC Master reference and native landed-cost fields, applies the validated LCM plan, stamps the visible LCM link/source marker, and verifies the plan.
- Produces `finalizeSelectedLcmItemReceipt(itemReceiptId, parentId)` for `afterSubmit`; it links matching LCM Item rows, recalculates item landed cost, marks created Bill rows allocated only after all links succeed, and recalculates Shipment Status. Repeated calls are no-ops for already-correct links.

- [ ] **Step 1: Add a read-only prefill result built from existing source/allocation helpers.**

Use `loadLcmReceiptSource(..., { requireReadyStatus: true, requireUnassigned: true })`, `buildReceiptLandedCostAllocations(...)`, and the current-PO group selection. Return only the native field data needed by the client: normalized method text, category ID/text, receipt amount, source (`MANUAL` or `OTHTRAN`), and source Bill ID when available.

- [ ] **Step 2: Add a server-side apply helper for unsaved and edited Item Receipt records.**

Build link data with `{ receipt, requireUnassigned: true }`, clear `custbody_ir_lc_master_ref` and all exposed `landedcostcategory*`, `landedcostamount*`, `landedcostsource*`, and `landedcostsourcetran*` fields, call the existing `applyItemReceiptLandedCosts`, set the LCM relationship/source marker, then run the existing line and landed-cost plan validation.

- [ ] **Step 3: Add an idempotent after-submit finalizer.**

Load the saved receipt, verify the selected LCM/source marker and current PO, link only matching unlinked LCM Item rows, call existing `allocateCreatedCosts`, call `finalizeCostAllocationAfterReceipts`, and recalculate Shipment Status. Do not create or append Vendor Bills.

- [ ] **Step 4: Syntax-check the library and inspect the diff.**

Run `node --check` and confirm no legacy Import LC Master or Bulk Receive code was changed in this task.

### Task 2: Expose the read-only prefill action and add the dedicated client script

**Files:**
- Modify: `src/FileCabinet/SuiteScripts/landed-cost-management/lcm_item_receipt_lcm_suitelet.js`
- Create: `src/FileCabinet/SuiteScripts/landed-cost-management/lcm_item_receipt_lcm_cost_prefill_client.js`
- Test/verify: `node --check` on both files

**Interfaces:**
- Suitelet action `prefillLandedCosts` accepts `lcmId`, `purchaseOrderId`, `purchaseOrderText`, `vendorId`, and `subsidiaryId`; it returns JSON `{ ok, allocationMethodText, costs, errors }` and performs no mutation.
- Client entry point `fieldChanged(context)` watches only `custbody_lcm_ir_management`; it clears the legacy reference/native costs, calls the prefill action, and writes the response to the current Item Receipt.

- [ ] **Step 1: Add the JSON Suitelet action before the existing picker/attach routing.**

Set a JSON content type, call the shared read-only helper, and return a safe serialized response. Never return stack traces or save records from this action.

- [ ] **Step 2: Implement the client selection handler.**

Use `N/currentRecord`, `N/https`, `N/url`, and `N/ui/dialog`. On LCM selection, clear `custbody_ir_lc_master_ref` and native landed-cost fields, request the server result, set the effective allocation method, then set each category/source/transaction and Manual amount. Show one clear dialog on failure and leave the selected LCM for server validation.

- [ ] **Step 3: Keep the client limited to prefill.**

Do not change item quantities, receive flags, locations, inventory detail, or any Bulk Receive behavior. Do not add automatic LCM searching on page load; the user explicitly selects the LCM.

- [ ] **Step 4: Syntax-check both scripts.**

Run `node --check` for the Suitelet and client script.

### Task 3: Wire Item Receipt User Event and SDF deployments

**Files:**
- Modify: `src/FileCabinet/SuiteScripts/landed-cost-management/lcm_item_receipt_user_event.js`
- Create: `docs/sdf/customscript_lcm_item_receipt_ue.xml`
- Create: `docs/sdf/customscript_lcm_ir_cost_prefill_cs.xml`

**Interfaces:**
- User Event `beforeSubmit` applies the selected LCM only when the record is newly linked; existing managed receipts continue through strict validation.
- User Event `afterSubmit` calls `finalizeSelectedLcmItemReceipt` for an LCM-linked receipt.
- Deployment templates use `customscript_lcm_item_receipt_ue` / `customdeploy_lcm_item_receipt_ue` and `customscript_lcm_ir_cost_prefill_cs` / `customdeploy_lcm_ir_cost_prefill_cs`, both deployed to `ITEM_RECEIPT`, released, and available to all roles. Account `9385847` does not expose standard `itemreceipt` as an SDF dependency, so these templates are kept under `docs/sdf` for manual NetSuite setup instead of `src/Objects`.

- [ ] **Step 1: Add create-time server application.**

Read the current and previous LCM link state. When the current record has a new LCM reference and the previous record has none, call `applySelectedLcmToItemReceipt` before `validateManagedItemReceipt`. Preserve the legacy path when no LCM is selected.

- [ ] **Step 2: Add after-submit finalization.**

When the saved record carries the LCM relationship/source marker, call the idempotent finalizer. Log failures with the LCM and Item Receipt IDs; do not silently mark rows allocated when child links fail.

- [ ] **Step 3: Add SDF objects without setting a form client path.**

The new client is a record deployment so it does not replace the legacy Import LC Master client or the independent Bulk Receive client. The User Event continues to add the existing create-time button and managed-record locks.

- [ ] **Step 4: Run `node --check` on all changed/new JavaScript files.**

### Task 4: Update requirements and release documentation

**Files:**
- Modify: `AGENTS.md`
- Modify: `docs/lcm_implemented_requirements.md`
- Modify: `docs/lcm_record_reference_and_requirements.md`
- Modify: `docs/lcm_po_selection_deployment.md`
- Modify: `docs/superpowers/specs/2026-10-25-item-receipt-lcm-cost-prefill-design.md`

- [ ] **Step 1: Document the authoritative-selection rule.**

State that selecting `custbody_lcm_ir_management` clears `custbody_ir_lc_master_ref` and legacy native costs, and that LCM Bill rows populate the Item Receipt using the existing one-Bill-per-category versus Manual-multi-Bill rule.

- [ ] **Step 2: Document deployment dependencies and regression boundaries.**

Record the new User Event/client SDF objects, the JSON prefill action, and that Bulk Receive and legacy Import LC Master behavior remain independent.

- [ ] **Step 3: Run documentation diff review.**

Confirm all three current LCM requirement/deployment documents and `AGENTS.md` reflect the same field IDs and source rules.

### Task 5: Validate, deploy, and manually verify

**Files:**
- Verify: all changed JavaScript and SDF files

- [ ] **Step 1: Run syntax checks.**

Run `node --check` on every changed JavaScript file.

- [ ] **Step 2: Run SDF validation.**

Run `npm run validate`; expected result is successful project validation with no missing script/object references.

- [ ] **Step 3: Deploy to the configured NetSuite test account.**

Run `npm run deploy`; record the exact result and deployed object count.

- [ ] **Step 4: Verify the end-to-end flow in NetSuite.**

Use a PO-created Item Receipt with an eligible Import LCM whose Bill rows are Created. Select the LCM and confirm the form immediately shows the LCM allocation method, category amounts, and Vendor Bill sources; confirm `custbody_ir_lc_master_ref` and old costs are cleared. Save and confirm the receipt links to the LCM, matching LCM Items link to the receipt, Bill rows become GRN-allocated only after linking, and Shipment Status updates.

- [ ] **Step 5: Verify regression cases.**

Confirm an Item Receipt without LCM selection still follows the Import LC Master flow, a pending/wrong/already-linked LCM is rejected, and Bulk Receive remains unchanged.

