# Landed Cost Management

SuiteScript customization for `CUSTOMRECORD_LANDED_COST_MANAGEMENT`.

## Purpose

Users select Vendor and one or more Purchase Orders from the Landed Cost
Management header. Purchase Orders are filtered and validated by Vendor. The
`LCM Items` subtab is populated from the selected PO item lines immediately on
change. When a PO is removed from the header selection, the matching item lines
are removed from the UI and deleted on save.

Landed Cost rows use one visible `LC Cost Profile` selector. Scripts map that
profile to hidden native Cost Category and Bill Item references before creating
Vendor Bills.

## Structure

- `SuiteScripts/landed-cost-management/` - SuiteScript source files.
- `src/Objects/` - SDF script object/deployment XML.
- `docs/lcm_po_selection_deployment.md` - NetSuite field and deployment steps.

## Required NetSuite Fields

- Parent vendor field: `custrecord_lcm_vendor`
- Parent body field: `custrecord_lcm_selected_pos`
- Child hidden field: `custrecord_lcmitems_source_line_key`
- Child checkbox field: `custrecord_lcmitems_track_item`
- Landed Cost profile field: `custrecord_lcm_lcm_cost_profile`

## Account Setup

Internal IDs differ between accounts, so none are hardcoded. In each account:

1. Before deploying, confirm that these existing objects are present and mean the
   same thing: `customlist_wmsse_ports` (locked, so SDF cannot export it),
   `custbody12` (Vendor Bill `Bill Type`) and `custbody_po_type` (PO type, with
   `Import`).
   The project ships `customlist_lc_type`, `customlist_bill_type` and
   `customlist_lc_status`. If the target account already has any of them, compare
   the values first: deploying overwrites the existing list. To keep the account's
   list, remove that file from `src/Objects` and add the ID to the manifest
   dependencies for that deployment.
2. Confirm that `customlist2527` is unused or is already the LCM Shipment Status
   list. Its ID is auto-generated, so another account may use it for another list.
3. `custbody_lc_number` and `custbody_ir_lc_master_ref` are optional.
4. After deploying, set `LCM Journal Debit Account` and `LCM Journal Credit Account`
   under Setup > Company > General Preferences > Custom Preferences. `Create Journal`
   is blocked until both are set.
5. Create the `LCM Cost Category Item Map` rows. SDF does not move record data.

`npm run deploy` sends only the `landed-cost-management` script folder and
`src/Objects`. The Import LC Master and invoice email scripts are uploaded
separately with `suitecloud file:upload`.

See `docs/lcm_po_selection_deployment.md` for complete deployment notes.

## Deployment

Install dependencies once:

```powershell
npm install
```

Validate:

```powershell
npm run validate
```

Preview deployment:

```powershell
npm run preview
```

Deploy:

```powershell
npm run deploy
```
