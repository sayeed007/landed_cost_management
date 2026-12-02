# Item Receipt + Landed Cost Management

## Purpose

Define the required create-time behavior when a standard NetSuite Item Receipt is created from a Purchase Order and the user selects an eligible Landed Cost Management (LCM) record.

The LCM must be the authoritative source for the receipt plan and landed cost. The user must not need to correct the native Item Receipt manually after selecting the LCM.

## Reproduced problem

Example:

- Purchase Order: `PO-0000000321` / internal ID `16842`
- Landed Cost Management: `SHIP-00048` / internal ID `48`
- PO quantity: `10`
- LCM `Quantity Receipt`: `5`

Observed behavior:

- The native Item Receipt line displays quantity `5`.
- NetSuite Inventory Detail still contains an assignment quantity of `10`.
- Save fails with:

```text
The total inventory detail quantity must be 10.
```

This is invalid. When the selected LCM says to receive `5`, the Item Receipt line and the total Inventory Detail assignment quantity must both equal `5`.

## Scope

This requirement applies only to the create-time flow:

```text
Purchase Order -> native Item Receipt form -> Select Eligible LCM -> native Item Receipt prefill -> user Inventory Detail -> Save

The same native form also exposes a separate `Create Item Receipt from LCM` action that follows the full Suitelet path: `Select Eligible LCM -> Receipt Details -> Create Item Receipt`.
```

The existing flows remain independent:

- LCM -> Item Receipt through the existing LCM Item Receipt Suitelet.
- Import LC Master -> Item Receipt landed-cost prefilling when no LCM is selected.
- Item Receipt Bulk Receive scripts when no LCM is selected.

Do not replace or alter the legacy Import LC Master or Bulk Receive scripts for this feature.

## Functional requirements

### 1. LCM selection

1. The Item Receipt must be created from a Purchase Order.
2. The `Landed Cost Management` body field is visible but disabled/read-only.
3. The user selects an LCM only through `Select Eligible LCM`.
4. `Select Eligible LCM` opens the filtered picker and returns to the native Item Receipt with the selected LCM ID.
5. The native prefill applies LCM quantities and landed costs; the user enters Inventory Detail and saves the native receipt.
6. `Create Item Receipt from LCM` remains a separate full Suitelet path with Receipt Details and server-side PO transform/save.
7. The selected LCM must be validated again on the server before native save or Suitelet creation.

An eligible LCM must:

- include the current Purchase Order;
- have LC Type `Import`;
- have Shipment Status `In Transit` or `Partially Received`;
- have all Bill-type Landed Cost rows in `Created` status;
- have at least one positive LCM Item row for the current Purchase Order;
- have no existing Item Receipt link or source marker for this LCM/PO pair.

### 2. Receipt line selection and quantity

The selected LCM controls which PO lines are received.

For every positive LCM Item row for the current PO:

- match the native Item Receipt line by PO Line Key/order line and item;
- set `itemreceive = true`;
- set native Item Receipt `quantity = Quantity Receipt`;
- prefill the receiving location from the LCM Item row; users may fill or override it before the first receipt save;
- keep all other PO lines unselected (`itemreceive = false`).

The system must never use the original PO quantity when the LCM contains a smaller `Quantity Receipt`.

Example:

| PO quantity | LCM Quantity Receipt | Item Receipt quantity | Total Inventory Detail quantity |
|---:|---:|---:|---:|
| 10 | 5 | 5 | 5 |

The server must reject a save if the submitted Item Receipt line quantity differs from the LCM plan.

### 3. Inventory Detail quantity synchronization

This is the most important requirement.

After the PO is transformed into an Item Receipt and after the LCM quantity is applied, Inventory Detail must be synchronized before NetSuite validates the transaction.

For each selected inventory-controlled line:

1. Open the line Inventory Detail subrecord.
2. If NetSuite created exactly one automatic Inventory Detail assignment, update that assignment quantity to the LCM `Quantity Receipt`.
3. Commit the assignment and the parent Item Receipt line.
4. Validate that the sum of all Inventory Detail assignment quantities equals the native Item Receipt line quantity.
5. Reject the save with a clear LCM validation message if the totals do not match.

Do not leave a stale transformed assignment such as quantity `10` when the Item Receipt line is quantity `5`.

For multiple assignments:

- preserve user-entered lot/bin/status values;
- require the assignment quantities to sum exactly to the LCM quantity;
- for serial items, require one quantity-1 assignment per serial number;
- do not invent supplier expiration dates or real serial numbers;
- allow the existing Bulk Receive/Inventory Detail UI to remain responsible for physical assignment data.

### 4. Landed-cost prefill

When an LCM is selected:

1. Clear `custbody_ir_lc_master_ref`.
2. Clear exposed legacy Import LC Master landed-cost fields.
3. Populate native Item Receipt landed-cost method and category values from the selected LCM.
4. Populate each category amount from the LCM allocation for the current PO.
5. If one created Vendor Bill is the source for a category, use `Other Transaction` and link that Bill.
6. If a category represents multiple Bills or cannot use one source transaction, use `Manual` with the cumulative allocated amount.
7. Do not allow Import LC Master and LCM landed costs to coexist on the same receipt.
8. Preserve native landed-cost category definitions during cleanup. Reset old amounts to numeric zero, clear old source transaction references, and set source selectors to Manual; never submit blank native category/source controls for unused categories.
9. Copy LC Number according to the transaction field type. For a Select field, resolve an existing option by label with `setText`; if no option matches, leave the optional field unchanged and retain LC Number on the linked LCM. Never write the LC text as an internal ID or create list options automatically.

### 5. Relationship and finalization

Native item setup and save boundary (10 November 2026):

- Every received LCM allocation target must have `Track Landed Cost` enabled on the NetSuite item master. LCM `Track Item` is a separate allocation choice. Refuse an ineligible item before the receipt saves; do not enable its master setting automatically or change the allocation method to bypass it.
- All native landed-cost inputs must be present before the user's Save. NetSuite performs inventory valuation and GL costing during that save. Do not clear those inputs and save the receipt a second time from `afterSubmit`.
- After save, validate the saved native costs and update only LCM linkage/history/derived values and status. Recalculate may retry missing history links on the already-marked receipt, without rewriting native receipt costing or receiving the PO again.
- For a receipt produced by the retired deferred flow (zero native landed costs and no LCM child links), fix native item setup, then explicitly Edit/Save that same receipt. Its `beforeSubmit` may prepare missing LCM cost inputs; `afterSubmit` only synchronizes history. Already-linked receipts retain their cost locks.

On successful save:

- require a final Receiving Location on every received line, even when PO/LCM location was blank;
- copy each actual saved receipt location back to the matching LCM Item together with its receipt link;
- preserve that location during later LCM form loads/PO refreshes and reject location changes after linking;
- write `custbody_lcm_ir_management` to the selected LCM;
- write `custbody_lcm_ir_source_key` as `LCM<LCM ID>::PO<PO ID>`;
- link matching LCM Item rows through `custrecord_lcmitems_item_receipt`;
- refresh landed-cost allocation and `Cost Allocated In GRN`;
- refresh the LCM GRN number and Shipment Status.

The same LCM/PO combination must not create or link a second Item Receipt.

### 6. Client/server responsibility

Client-side code is only for immediate user experience:

- apply the visible receipt plan;
- populate landed-cost fields;
- synchronize a single existing automatic Inventory Detail assignment immediately before Save;
- write the hidden LCM/source controls immediately before Save.

Server-side User Event code is authoritative:

- re-read and validate the LCM;
- reapply the LCM line/quantity plan;
- synchronize Inventory Detail quantities;
- validate landed cost and relationship fields;
- reject invalid or stale client data.

The create flow must work for both full and partial receipts without relying on native transformed-receipt mutation. The server Suitelet validates the LCM, transforms the PO, applies the LCM `Quantity Receipt` values and submitted inventory detail, applies native landed cost, and saves one receipt. The old native prefill path remains only for compatibility with already-open legacy create URLs.

## Required error messages

Errors must identify the affected LCM Item and expected value. Examples:

- `LCM Item 87 requires receipt quantity 5, but the Item Receipt contains 10.`
- `LCM Item 87 Inventory Detail totals 10, but the required quantity is 5.`
- `LCM Item 87 could not be matched to an Item Receipt line by PO Line Key and Item.`
- `LCM 48 is not eligible for this Purchase Order.`
- `The Item Receipt cannot contain both Import LC Master and LCM landed costs.`

Never expose a raw NetSuite error when a more useful LCM-specific message can be produced first.

## Files/components to review

The implementation should use the existing project structure:

- `src/FileCabinet/SuiteScripts/landed-cost-management/lcm_item_receipt_lcm_cost_prefill_client.js`
  - create-time LCM selection response;
  - receipt line quantity prefill;
  - final client-side Inventory Detail quantity synchronization;
  - hidden LCM/source field submission.
- `src/FileCabinet/SuiteScripts/landed-cost-management/lcm_item_receipt_user_event.js`
  - create-time server entry point;
  - authoritative beforeSubmit validation/application;
  - afterSubmit linking/finalization.
- `src/FileCabinet/SuiteScripts/landed-cost-management/lcm_accounting_lib.js`
  - `applySelectedLcmToItemReceipt`;
  - `configureItemReceiptLines`;
  - `synchronizeItemReceiptInventoryDetails`;
  - `getItemReceiptLinkState`;
  - `validateManagedItemReceipt`.
- `src/FileCabinet/SuiteScripts/landed-cost-management/lcm_item_receipt_lcm_suitelet.js`
  - eligible LCM picker;
  - read-only `prefillLandedCosts` response.
- `src/Objects/customscript_lcm_ir_cost_prefill_cs.xml`
  - Item Receipt client deployment.
- `src/Objects/customscript_lcm_item_receipt_ue.xml`
  - Item Receipt User Event deployment.

Do not add a second Item Receipt User Event deployment for the same logic.

## Acceptance tests

### Quantity and Inventory Detail

- PO quantity `10`, LCM quantity `5` -> Item Receipt quantity `5`, Inventory Detail total `5`, save succeeds.
- PO quantity `10`, LCM quantity `10` -> Item Receipt quantity `10`, Inventory Detail total `10`, save succeeds.
- A non-selected PO line remains unchecked and contributes no Inventory Detail.
- A stale automatic assignment quantity is corrected before save.
- A manually split multi-assignment detail is accepted only when its total equals the LCM quantity.
- A serial item requires one valid quantity-1 assignment per serial.

### Selection and validation

- Eligible Import LCM appears in `Select Eligible LCM`.
- Wrong PO, non-Import LCM, invalid Shipment Status, pending Bill row, or already-linked LCM does not appear.
- Direct editing of the disabled LCM field is not accepted as a bypass.
- Clearing/changing the LCM reference or source marker after linking is rejected.
- Client changes are revalidated and corrected/rejected server-side.

### Landed cost and relationship

- Existing Import LC Master reference and values are cleared when LCM is selected.
- One-Bill category uses `Other Transaction`.
- Multi-Bill category uses cumulative `Manual` amount.
- Successful save links the Item Receipt to the LCM and LCM Item rows.
- LCM GRN/Shipment Status updates after finalization.
- Existing LCM -> Item Receipt, Import LC Master, and Bulk Receive flows remain unchanged when no LCM is selected.

## Verification and release

Run:

```text
node --check <changed JavaScript files>
node --test tests/lcm_item_receipt_search.test.js tests/lcm_item_receipt_prefill_client.test.js
npm run validate
npm run deploy
```

Verify the deployment in the configured NetSuite test account before reporting completion. A successful SDF deployment alone is not proof that the native Item Receipt transaction can be saved; perform at least one real end-to-end test with a reduced LCM quantity.

